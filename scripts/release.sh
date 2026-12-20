#!/bin/bash

# ====================================================================
# Vehicle Parameter 单步本地发版脚本（GitHub 仅托管代码，本地增量编译自用）
#
# 流程（不碰当前工作区，基于 origin/main 临时 worktree）：
#   1. 同步 package.json / package-lock.json / src-tauri/Cargo.toml(.lock) 版本号
#   2. 提交 chore(release): v<版本号> 并打 tag v<版本号>
#   3. 推送 main 与 tag 到 GitHub（备份托管，不走 PR / GitHub Actions）
#   4. 调用 ship-local.sh --branch v<版本号> 本地增量编译并安装到 /Applications
#
# 用法:
#   ./scripts/release.sh <版本号>             一步完成：改版本 → push → 本地编译安装
#   ./scripts/release.sh <版本号> --no-push   仅本地提交并打 tag + 本地编译安装，不推 GitHub
#   ./scripts/release.sh <版本号> --no-local  只改版本并 push，跳过本地编译安装
#   ./scripts/release.sh <版本号> --check     发版前先在临时 worktree 跑一次 npm run check
# ====================================================================

set -euo pipefail

GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
YELLOW='\033[0;33m'
NC='\033[0m'

NO_PUSH=0
NO_LOCAL=0
RUN_CHECK=0
ARGS=()

for arg in "$@"; do
    case "$arg" in
        --no-push)  NO_PUSH=1 ;;
        --no-local) NO_LOCAL=1 ;;
        --check)    RUN_CHECK=1 ;;
        --finish)
            echo -e "${YELLOW}提示: 已切换为单步本地发版，无需 --finish，直接运行 ./scripts/release.sh <版本号> 即可${NC}"
            ;;
        -h|--help)  sed -n '3,16p' "$0"; exit 0 ;;
        *)          ARGS+=("$arg") ;;
    esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo -e "\n${BLUE}=== 🚀 Vehicle Parameter 本地发版脚本 ===${NC}\n"

NEW_VERSION="${ARGS[0]:-}"
NEW_VERSION="${NEW_VERSION#v}"

if [ -z "$NEW_VERSION" ]; then
    echo -e "${RED}错误: 请传入版本号，例如 ./scripts/release.sh 4.18.0${NC}"
    echo -e "      当前 package.json 版本: $(node -p "require('./package.json').version")"
    exit 1
fi

if ! echo "$NEW_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$'; then
    echo -e "${RED}错误: 非法版本号 '${NEW_VERSION}'（示例: 4.18.0）${NC}"
    exit 1
fi

TAG_NAME="v${NEW_VERSION}"

echo -e "${BLUE}---> 🔄 拉取最新 origin/main...${NC}"
git fetch origin --tags --quiet

# 提醒：如果本地 main 还有未推送的提交，提前提示以免漏发
if git show-ref --verify --quiet refs/heads/main; then
    AHEAD=$(git rev-list --count origin/main..main 2>/dev/null || echo 0)
    if [ "$AHEAD" -gt 0 ]; then
        echo -e "${YELLOW}提示: 本地 main 领先 origin/main ${AHEAD} 个提交；本次发版基于 origin/main，如需包含请先 git push origin main${NC}"
    fi
fi

CURRENT_VERSION=$(git show origin/main:package.json | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.version)")
echo -e "origin/main 当前版本: ${GREEN}${CURRENT_VERSION}${NC}"
echo -e "目标发布版本:         ${GREEN}${NEW_VERSION}${NC}"

if git rev-parse "$TAG_NAME" >/dev/null 2>&1 || git ls-remote --tags origin "refs/tags/${TAG_NAME}" | grep -q .; then
    echo -e "${RED}错误: tag ${TAG_NAME} 已存在于本地或远端${NC}"
    exit 1
fi

TMP_BASE="${TMPDIR:-/tmp}"; TMP_BASE="${TMP_BASE%/}"
WORKTREE=$(mktemp -d "${TMP_BASE}/vpw-release.XXXXXX")
cleanup() {
    git -C "$REPO_ROOT" worktree remove --force "$WORKTREE" >/dev/null 2>&1 || rm -rf "$WORKTREE"
}
trap cleanup EXIT

echo -e "${BLUE}---> 🌿 从 origin/main 创建临时 worktree...${NC}"
git worktree add --detach "$WORKTREE" origin/main >/dev/null

if [ "$RUN_CHECK" = "1" ]; then
    echo -e "${BLUE}---> 🔍 --check：运行本地质量检查...${NC}"
    if [ -d "$REPO_ROOT/node_modules" ]; then
        ln -s "$REPO_ROOT/node_modules" "$WORKTREE/node_modules"
    fi
    (cd "$WORKTREE" && npm run check)
fi

echo -e "${BLUE}---> 📦 同步版本号到 ${NEW_VERSION}...${NC}"
(
    cd "$WORKTREE"
    npm version "$NEW_VERSION" --no-git-tag-version >/dev/null
    node -e "
      const fs = require('fs');
      const p = 'src-tauri/Cargo.toml';
      const src = fs.readFileSync(p, 'utf8');
      const next = src.replace(/(\[package\][\s\S]*?^version\s*=\s*\")[^\"]+(\")/m, '\$1${NEW_VERSION}\$2');
      if (src === next && !src.includes('version = \"${NEW_VERSION}\"')) {
        throw new Error('未能更新 src-tauri/Cargo.toml 版本号');
      }
      fs.writeFileSync(p, next);
    "
    if command -v cargo >/dev/null 2>&1; then
        cargo update --workspace --offline --manifest-path src-tauri/Cargo.toml >/dev/null 2>&1 \
            || cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1 >/dev/null 2>&1 \
            || true
    fi
    git add package.json package-lock.json src-tauri/Cargo.toml
    if git ls-files --error-unmatch src-tauri/Cargo.lock >/dev/null 2>&1; then
        git add src-tauri/Cargo.lock
    fi
    git commit -m "chore(release): ${TAG_NAME}" >/dev/null
    git tag -a "$TAG_NAME" HEAD -m "Release ${TAG_NAME}"
)

RELEASE_SHA=$(git -C "$WORKTREE" rev-parse --short HEAD)
echo -e "${GREEN}✓ 已提交并打标签: ${TAG_NAME} (${RELEASE_SHA})${NC}"

if [ "$NO_PUSH" = "1" ]; then
    echo -e "${YELLOW}--no-push：跳过推送到 GitHub（本地 tag ${TAG_NAME} 已创建）${NC}"
else
    echo -e "${BLUE}---> 📤 推送 main 与 ${TAG_NAME} 到 GitHub...${NC}"
    git -C "$WORKTREE" push origin HEAD:refs/heads/main
    git -C "$WORKTREE" push origin "$TAG_NAME"
    echo -e "${GREEN}✓ 已推送到 GitHub（仅代码托管，不触发 Actions）${NC}"
fi

# 提前清理临时 worktree，避免 exec 后 trap 未触发
cleanup
trap - EXIT

if [ "$NO_LOCAL" = "1" ]; then
    echo -e "\n${YELLOW}--no-local：跳过本机编译安装${NC}"
    exit 0
fi

echo -e "\n${BLUE}---> 📲 调用 ship-local.sh 本地增量编译并安装 ${TAG_NAME}...${NC}"
exec "${REPO_ROOT}/scripts/ship-local.sh" --branch "$TAG_NAME"
