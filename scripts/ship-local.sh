#!/bin/bash

# ====================================================================
# 把「origin/main（或指定 ref）的干净代码」本地增量打包并安装到 /Applications。
#
# 设计要点：
# 1. 使用固定持久化 worktree（$HOME/.cache/vpw-ship/worktree），不碰主工作区、
#    当前分支或并行会话的未提交改动。
# 2. 复用主仓库 node_modules；若检测到 huacnlee/cargo，则取消 CARGO_TARGET_DIR
#    并交由其共享缓存与项目增量缓存管理，同时按 worktree/src-tauri/target 读取产物。
# 3. 打包已合入代码时默认跳过重复 tsc -b（VPW_SKIP_TYPECHECK=1），传 --check 可强制执行。
#
# 用法:
#   ./scripts/ship-local.sh              从 origin/main 打包并安装
#   ./scripts/ship-local.sh --branch X   改用指定分支 / tag / commit（如 HEAD、v4.18.0）
#   ./scripts/ship-local.sh --check      打包前强制执行 tsc -b 类型检查
#   ./scripts/ship-local.sh --no-install 只打包，不动 /Applications
#   ./scripts/ship-local.sh --clean      清空持久化 worktree 与 Cargo 缓存后重编
# ====================================================================

set -euo pipefail

GREEN='\033[0;32m'; BLUE='\033[0;34m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; NC='\033[0m'

REF="origin/main"
INSTALL=1
CLEAN=0
RUN_TYPECHECK=0

while [ $# -gt 0 ]; do
    case "$1" in
        --branch)     REF="$2"; shift 2 ;;
        --check)      RUN_TYPECHECK=1; shift ;;
        --no-install) INSTALL=0; shift ;;
        --clean)      CLEAN=1; shift ;;
        --keep)       shift ;; # 兼容旧参数：持久化 worktree 默认保留
        -h|--help)    sed -n '2,20p' "$0"; exit 0 ;;
        *)            echo -e "${RED}未知参数: $1${NC}"; exit 1 ;;
    esac
done

START_TS=$(date +%s)
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

CACHE_DIR="${VPW_SHIP_CACHE_DIR:-$HOME/.cache/vpw-ship}"
WORKTREE="$CACHE_DIR/worktree"

IS_HUACNLEE_CARGO=0
if cargo -V 2>/dev/null | grep -q 'huacnlee/cargo'; then
    IS_HUACNLEE_CARGO=1
fi

echo -e "\n${BLUE}=== 📦 本地增量打包安装：$REF ===${NC}\n"

# ---- 0. 可选清理缓存 ----
if [ "$CLEAN" = "1" ]; then
    echo -e "${YELLOW}---> 🧹 --clean：清理持久化 worktree 与 Cargo 缓存...${NC}"
    git -C "$REPO_ROOT" worktree remove --force "$WORKTREE" >/dev/null 2>&1 || true
    rm -rf "$CACHE_DIR"
    git -C "$REPO_ROOT" worktree prune
fi

# ---- 1. 取最新 ref ----
if [[ "$REF" == origin/* ]]; then
    echo -e "${BLUE}---> 🔄 拉取 $REF...${NC}"
    git fetch origin --quiet
else
    echo -e "${BLUE}---> 🔄 同步远端引用...${NC}"
    git fetch origin --tags --quiet 2>/dev/null || true
fi

if ! git rev-parse --verify --quiet "$REF" >/dev/null; then
    echo -e "${RED}错误: 找不到 ref: $REF${NC}"
    exit 1
fi
COMMIT=$(git rev-parse --short "$REF")
SUBJECT=$(git log -1 --format=%s "$REF")
echo -e "    将打包 ${GREEN}${COMMIT}${NC} ${SUBJECT}"

# ---- 2. 准备持久化干净 worktree ----
PREP_START_TS=$(date +%s)
mkdir -p "$CACHE_DIR"
if { [ -d "$WORKTREE/.git" ] || [ -f "$WORKTREE/.git" ]; } \
   && git -C "$WORKTREE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo -e "${BLUE}---> 🌿 复用持久化 worktree 并切换到 ${COMMIT}...${NC}"
    git -C "$WORKTREE" checkout --detach --force "$REF" >/dev/null 2>&1
    git -C "$WORKTREE" reset --hard "$REF" >/dev/null 2>&1
    if [ "$IS_HUACNLEE_CARGO" = "1" ]; then
        git -C "$WORKTREE" clean -fd -e node_modules -e src-tauri/target >/dev/null 2>&1
    else
        git -C "$WORKTREE" clean -fd -e node_modules >/dev/null 2>&1
    fi
else
    rm -rf "$WORKTREE"
    git -C "$REPO_ROOT" worktree prune
    echo -e "${BLUE}---> 🌿 创建持久化 worktree (${COMMIT})...${NC}"
    git -C "$REPO_ROOT" worktree add --detach "$WORKTREE" "$REF" >/dev/null
fi

# 复用主仓库 node_modules：省掉 npm ci，且跨 worktree 只读安全
if [ -d "$REPO_ROOT/node_modules" ]; then
    CURRENT_LINK=$(readlink "$WORKTREE/node_modules" 2>/dev/null || true)
    if [ "$CURRENT_LINK" != "$REPO_ROOT/node_modules" ]; then
        rm -rf "$WORKTREE/node_modules"
        ln -s "$REPO_ROOT/node_modules" "$WORKTREE/node_modules"
    fi
    echo -e "    ${GREEN}已复用主仓库 node_modules${NC}"
else
    echo -e "    主仓库没有 node_modules，安装中..."
    (cd "$WORKTREE" && npm ci)
fi

# 同步未入库的 Cargo.lock，避免持久化 worktree 残留旧锁文件触发 Tauri 版本失配
if ! git -C "$WORKTREE" ls-files --error-unmatch src-tauri/Cargo.lock >/dev/null 2>&1; then
    if [ -f "$REPO_ROOT/src-tauri/Cargo.lock" ]; then
        if ! cmp -s "$REPO_ROOT/src-tauri/Cargo.lock" "$WORKTREE/src-tauri/Cargo.lock" 2>/dev/null; then
            cp "$REPO_ROOT/src-tauri/Cargo.lock" "$WORKTREE/src-tauri/Cargo.lock"
            echo -e "    ${GREEN}已同步主仓库 src-tauri/Cargo.lock${NC}"
        fi
    elif [ -f "$WORKTREE/src-tauri/Cargo.lock" ]; then
        rm -f "$WORKTREE/src-tauri/Cargo.lock"
        echo -e "    ${YELLOW}已清理 worktree 残留的旧 Cargo.lock${NC}"
    fi
fi
PREP_ELAPSED=$(( $(date +%s) - PREP_START_TS ))

# ---- 3. 增量打包 ----
if [ "$IS_HUACNLEE_CARGO" = "1" ]; then
    unset CARGO_TARGET_DIR || true
    APP_PATH="$WORKTREE/src-tauri/target/release/bundle/macos"
    SHARED_RELEASE_CACHE="$HOME/.cargo/targets/shared-deps/release"
    echo -e "    ${GREEN}检测到 huacnlee/cargo：使用全局共享缓存（已取消 CARGO_TARGET_DIR）${NC}"
    if [ -d "$SHARED_RELEASE_CACHE" ]; then
        echo -e "\n${BLUE}---> 🔨 增量打包（命中 shared-deps release 缓存）...${NC}"
    else
        echo -e "\n${BLUE}---> 🔨 首次冷编译并建立 shared-deps release 缓存...${NC}"
    fi
else
    CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$CACHE_DIR/cargo-target}"
    export CARGO_TARGET_DIR
    mkdir -p "$CARGO_TARGET_DIR"
    APP_PATH="$CARGO_TARGET_DIR/release/bundle/macos"
    echo -e "    ${GREEN}复用 Cargo 缓存: ${CARGO_TARGET_DIR}${NC}"
    if [ -d "$CARGO_TARGET_DIR/release/deps" ]; then
        echo -e "\n${BLUE}---> 🔨 增量打包（约 30 秒 - 2 分钟）...${NC}"
    else
        echo -e "\n${BLUE}---> 🔨 首次冷编译并建立缓存（约 10-15 分钟，后续仅需 1 分钟左右）...${NC}"
    fi
fi

# 清理旧 .app 产物，防止 productName 变更时误选残留包
if [ -d "$APP_PATH" ]; then
    rm -rf "$APP_PATH"/*.app
fi

BUILD_START_TS=$(date +%s)
set +e
if [ "$RUN_TYPECHECK" = "0" ]; then
    echo -e "    ${YELLOW}默认跳过 tsc -b（已合入代码）；如需强制检查请加 --check${NC}"
    (cd "$WORKTREE" && VPW_SKIP_TYPECHECK=1 npx tauri build --bundles app)
else
    echo -e "    ${GREEN}--check：并行执行完整 tsc -b 类型检查${NC}"
    (cd "$WORKTREE" && npx tauri build --bundles app)
fi
BUILD_EXIT=$?
set -e
BUILD_ELAPSED=$(( $(date +%s) - BUILD_START_TS ))

APP=$(find "$APP_PATH" -maxdepth 1 -name '*.app' -print -quit 2>/dev/null || true)

if [ "$BUILD_EXIT" -ne 0 ] || [ -z "$APP" ] || [ ! -d "$APP" ]; then
    echo -e "${RED}错误: 打包失败或未产出 .app（退出码 ${BUILD_EXIT}）${NC}"
    echo -e "${YELLOW}排查目录: worktree=${WORKTREE}  app_path=${APP_PATH}${NC}"
    exit 1
fi
echo -e "${GREEN}✓ 产物: $(basename "$APP")（构建耗时 ${BUILD_ELAPSED}s）${NC}"

PRODUCT_NAME=$(node -p "require('$WORKTREE/src-tauri/tauri.conf.json').productName")
VERSION=$(node -p "require('$WORKTREE/package.json').version")
echo -e "    ${PRODUCT_NAME} v${VERSION} @ ${COMMIT}"

if [ "$INSTALL" = "0" ]; then
    ELAPSED=$(( $(date +%s) - START_TS ))
    echo -e "\n${BLUE}--no-install：产物在${NC} $APP"
    echo -e "    耗时明细：准备 worktree ${PREP_ELAPSED}s · tauri build ${BUILD_ELAPSED}s · 总计 ${ELAPSED}s"
    exit 0
fi

# ---- 4. 安装 ----
INSTALL_START_TS=$(date +%s)
echo -e "\n${BLUE}---> 📲 安装到 /Applications...${NC}"
INSTALLED="/Applications/${PRODUCT_NAME}.app"

# 先备份旧版再覆盖：装坏了能立刻回退
if [ -d "$INSTALLED" ]; then
    BACKUP="/Applications/${PRODUCT_NAME}.app.bak-$(date +%Y%m%d%H%M%S)"
    if mv "$INSTALLED" "$BACKUP" 2>/dev/null; then
        echo -e "${YELLOW}旧版已备份: $(basename "$BACKUP")${NC}"
    else
        echo -e "${RED}错误: 无法移走旧版（应用可能正在运行，先退出再试）${NC}"
        exit 1
    fi
fi

cp -R "$APP" "$INSTALLED"
xattr -dr com.apple.quarantine "$INSTALLED" 2>/dev/null || true

# 清理旧的移动端热覆盖目录，避免遮挡新版内置 mobile-dist 资源
APP_IDENTIFIER=$(node -p "require('$WORKTREE/src-tauri/tauri.conf.json').identifier")
OVERRIDE_DIR="$HOME/Library/Application Support/${APP_IDENTIFIER}/mobile-dist-override"
if [ -d "$OVERRIDE_DIR" ]; then
    rm -rf "$OVERRIDE_DIR"
    echo -e "    ${YELLOW}已清理旧的 mobile-dist-override（避免遮挡新版内置手机端资源）${NC}"
fi
INSTALL_ELAPSED=$(( $(date +%s) - INSTALL_START_TS ))

INSTALLED_VERSION=$(defaults read "$INSTALLED/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo '?')
ELAPSED=$(( $(date +%s) - START_TS ))
echo -e "${GREEN}✓ 已安装: ${INSTALLED}（v${INSTALLED_VERSION}）${NC}"

echo -e "\n${GREEN}✨ 完成：${COMMIT} ${SUBJECT}${NC}"
echo -e "   耗时明细：准备 worktree ${PREP_ELAPSED}s · tauri build ${BUILD_ELAPSED}s · 安装 ${INSTALL_ELAPSED}s · 总计 ${ELAPSED}s"
echo -e "   旧版备份仍在 /Applications/（需要时手动删）"
