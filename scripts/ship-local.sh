#!/bin/bash

# ====================================================================
# 把「origin/main（或指定 ref）的干净代码」本地增量打包并安装到 /Applications。
#
# 设计要点：
# 1. 使用固定持久化 worktree（$HOME/.cache/vpw-ship/worktree），不碰主工作区、
#    当前分支或并行会话的未提交改动。
# 2. 复用主仓库 node_modules + 持久化 CARGO_TARGET_DIR（$HOME/.cache/vpw-ship/cargo-target），
#    避免每次重新冷编译 Rust（首次 10-15 分钟，后续增量约 30 秒 - 2 分钟）。
#
# 用法:
#   ./scripts/ship-local.sh              从 origin/main 打包并安装
#   ./scripts/ship-local.sh --branch X   改用指定分支 / tag / commit（如 HEAD、v4.18.0）
#   ./scripts/ship-local.sh --no-install 只打包，不动 /Applications
#   ./scripts/ship-local.sh --clean      清空持久化 worktree 与 Cargo 缓存后重编
# ====================================================================

set -euo pipefail

GREEN='\033[0;32m'; BLUE='\033[0;34m'; RED='\033[0;31m'; YELLOW='\033[0;33m'; NC='\033[0m'

REF="origin/main"
INSTALL=1
CLEAN=0

while [ $# -gt 0 ]; do
    case "$1" in
        --branch)     REF="$2"; shift 2 ;;
        --no-install) INSTALL=0; shift ;;
        --clean)      CLEAN=1; shift ;;
        --keep)       shift ;; # 兼容旧参数：持久化 worktree 默认保留
        -h|--help)    sed -n '2,18p' "$0"; exit 0 ;;
        *)            echo -e "${RED}未知参数: $1${NC}"; exit 1 ;;
    esac
done

START_TS=$(date +%s)
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

CACHE_DIR="${VPW_SHIP_CACHE_DIR:-$HOME/.cache/vpw-ship}"
WORKTREE="$CACHE_DIR/worktree"
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$CACHE_DIR/cargo-target}"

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
mkdir -p "$CACHE_DIR"
if { [ -d "$WORKTREE/.git" ] || [ -f "$WORKTREE/.git" ]; } \
   && git -C "$WORKTREE" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo -e "${BLUE}---> 🌿 复用持久化 worktree 并切换到 ${COMMIT}...${NC}"
    git -C "$WORKTREE" checkout --detach --force "$REF" >/dev/null 2>&1
    git -C "$WORKTREE" reset --hard "$REF" >/dev/null 2>&1
    git -C "$WORKTREE" clean -fd -e node_modules >/dev/null 2>&1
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

# ---- 3. 增量打包 ----
export CARGO_TARGET_DIR
mkdir -p "$CARGO_TARGET_DIR"
echo -e "    ${GREEN}复用 Cargo 缓存: ${CARGO_TARGET_DIR}${NC}"

if [ -d "$CARGO_TARGET_DIR/release/deps" ]; then
    echo -e "\n${BLUE}---> 🔨 增量打包（约 30 秒 - 2 分钟）...${NC}"
else
    echo -e "\n${BLUE}---> 🔨 首次冷编译并建立缓存（约 10-15 分钟，后续仅需 1 分钟左右）...${NC}"
fi

set +e
(cd "$WORKTREE" && npx tauri build --bundles app)
BUILD_EXIT=$?
set -e

APP_PATH="$CARGO_TARGET_DIR/release/bundle/macos"
APP=$(find "$APP_PATH" -maxdepth 1 -name '*.app' -print -quit 2>/dev/null || true)

if [ "$BUILD_EXIT" -ne 0 ] || [ -z "$APP" ] || [ ! -d "$APP" ]; then
    echo -e "${RED}错误: 打包失败或未产出 .app（退出码 ${BUILD_EXIT}）${NC}"
    echo -e "${YELLOW}排查目录: worktree=${WORKTREE}  target=${CARGO_TARGET_DIR}${NC}"
    exit 1
fi
echo -e "${GREEN}✓ 产物: $(basename "$APP")${NC}"

PRODUCT_NAME=$(node -p "require('$WORKTREE/src-tauri/tauri.conf.json').productName")
VERSION=$(node -p "require('$WORKTREE/package.json').version")
echo -e "    ${PRODUCT_NAME} v${VERSION} @ ${COMMIT}"

if [ "$INSTALL" = "0" ]; then
    ELAPSED=$(( $(date +%s) - START_TS ))
    echo -e "\n${BLUE}--no-install：产物在${NC} $APP（耗时 ${ELAPSED}s）"
    exit 0
fi

# ---- 4. 安装 ----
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

INSTALLED_VERSION=$(defaults read "$INSTALLED/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo '?')
ELAPSED=$(( $(date +%s) - START_TS ))
echo -e "${GREEN}✓ 已安装: ${INSTALLED}（v${INSTALLED_VERSION}）${NC}"

echo -e "\n${GREEN}✨ 完成：${COMMIT} ${SUBJECT}（总耗时 ${ELAPSED}s）${NC}"
echo -e "   旧版备份仍在 /Applications/（需要时手动删）"
