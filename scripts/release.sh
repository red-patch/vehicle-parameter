#!/bin/bash

# ====================================================================
# Vehicle Parameter 正式发版脚本（worktree 隔离版，兼容 macOS Bash 3.2）
#
# 用法:
#   scripts/release.sh <版本号>             基于 origin/main 临时 worktree 改版本号
#                                           → 推 release 分支 → 自动建 PR 并开 auto-merge
#   scripts/release.sh --finish <版本号>    PR 合入 origin/main 后收尾：
#                                           校验 origin/main 版本 → 打 tag → 推 tag
#                                           （触发 CI Draft → 双端打包 → 自动发布 Release）
#                                           → 调用 ship-local.sh --branch v<版本号> 本地安装
#   scripts/release.sh <版本号> --no-push   仅在临时分支提交试跑（不推、不开 PR）
#   scripts/release.sh --finish <版本号> --no-local  只打/推 tag，跳过本地编译安装
# ====================================================================

set -euo pipefail

GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
YELLOW='\033[0;33m'
NC='\033[0m'

NO_PUSH=0
FINISH=0
NO_LOCAL=0
ARGS=()

for arg in "$@"; do
    case "$arg" in
        --no-push)  NO_PUSH=1 ;;
        --finish)   FINISH=1 ;;
        --no-local) NO_LOCAL=1 ;;
        -h|--help)  sed -n '3,16p' "$0"; exit 0 ;;
        *)          ARGS+=("$arg") ;;
    esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo -e "\n${BLUE}=== 🚀 Vehicle Parameter 发布脚本 ===${NC}\n"

NEW_VERSION="${ARGS[0]:-}"
NEW_VERSION="${NEW_VERSION#v}"

if [ -z "$NEW_VERSION" ]; then
    echo -e "${RED}错误: 请传入版本号，例如 scripts/release.sh 4.16.0${NC}"
    echo -e "      当前 package.json 版本: $(node -p "require('./package.json').version")"
    exit 1
fi

if ! echo "$NEW_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$'; then
    echo -e "${RED}错误: 非法版本号 '${NEW_VERSION}'（示例: 4.16.0）${NC}"
    exit 1
fi

TAG_NAME="v${NEW_VERSION}"
RELEASE_BRANCH="chore/release-${TAG_NAME}"

if [ "$FINISH" = "1" ]; then
    # ====================================================================
    # 模式二：--finish（release PR 合入 origin/main 后打 tag + 本地安装）
    # ====================================================================
    echo -e "${BLUE}模式: --finish（基于 origin/main 打 tag + 触发 Release + 本地安装）${NC}\n"

    echo -e "${BLUE}---> 🔄 拉取 origin...${NC}"
    git fetch origin --tags --quiet

    ON_ORIGIN_VERSION=$(git show origin/main:package.json | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.version)")
    if [ "$ON_ORIGIN_VERSION" != "$NEW_VERSION" ]; then
        echo -e "${RED}错误: origin/main 上 package.json 版本是 ${ON_ORIGIN_VERSION}，不是 ${NEW_VERSION}${NC}"
        echo -e "      请确认 release PR 已合入 main"
        exit 1
    fi

    ON_ORIGIN_CARGO=$(git show origin/main:src-tauri/Cargo.toml | node -e "
      const s = require('fs').readFileSync(0,'utf8');
      const m = s.match(/\[package\][\s\S]*?^version\s*=\s*\"([^\"]+)\"/m);
      console.log(m ? m[1] : '');
    ")
    if [ "$ON_ORIGIN_CARGO" != "$NEW_VERSION" ]; then
        echo -e "${YELLOW}提示: origin/main src-tauri/Cargo.toml 版本为 ${ON_ORIGIN_CARGO}（与 ${NEW_VERSION} 不一致）${NC}"
    fi

    if git rev-parse "$TAG_NAME" >/dev/null 2>&1 || git ls-remote --tags origin "refs/tags/${TAG_NAME}" | grep -q .; then
        echo -e "${RED}错误: tag ${TAG_NAME} 已存在于本地或远端${NC}"
        exit 1
    fi

    TARGET_SHA=$(git rev-parse --short origin/main)
    echo -e "${BLUE}---> 🏷  对 origin/main (${TARGET_SHA}) 打 tag ${TAG_NAME} 并推送...${NC}"
    git tag -a "$TAG_NAME" origin/main -m "Release ${TAG_NAME}"
    git push origin "$TAG_NAME"
    echo -e "${GREEN}✓ tag ${TAG_NAME} 已推送，GitHub Actions 将构建双端包并在双端成功后自动发布 Release${NC}"

    if [ "$NO_LOCAL" = "1" ]; then
        echo -e "\n${YELLOW}--no-local：跳过本机编译安装${NC}"
        exit 0
    fi

    echo -e "\n${BLUE}---> 📲 复用 ship-local.sh 编译安装 ${TAG_NAME} 到 /Applications...${NC}"
    exec "${REPO_ROOT}/scripts/ship-local.sh" --branch "$TAG_NAME"
fi

# ====================================================================
# 模式一：基于 origin/main 临时 worktree bump 版本 → 推分支 → 自动 PR + auto-merge
# ====================================================================
echo -e "${BLUE}---> 🔄 拉取最新 origin/main...${NC}"
git fetch origin --quiet

CURRENT_VERSION=$(git show origin/main:package.json | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.version)")
echo -e "origin/main 当前版本: ${GREEN}${CURRENT_VERSION}${NC}"
echo -e "目标发布版本:         ${GREEN}${NEW_VERSION}${NC}"

if git show-ref --verify --quiet "refs/heads/${RELEASE_BRANCH}"; then
    echo -e "${RED}错误: 本地分支 ${RELEASE_BRANCH} 已存在，请先清理${NC}"
    exit 1
fi
if git ls-remote --heads origin "$RELEASE_BRANCH" | grep -q .; then
    echo -e "${RED}错误: 远端分支 origin/${RELEASE_BRANCH} 已存在${NC}"
    exit 1
fi

TMP_BASE="${TMPDIR:-/tmp}"; TMP_BASE="${TMP_BASE%/}"
WORKTREE=$(mktemp -d "${TMP_BASE}/vpw-release.XXXXXX")
cleanup() {
    git -C "$REPO_ROOT" worktree remove --force "$WORKTREE" >/dev/null 2>&1 || rm -rf "$WORKTREE"
    if [ "$NO_PUSH" = "0" ]; then
        git -C "$REPO_ROOT" branch -D "$RELEASE_BRANCH" >/dev/null 2>&1 || true
    fi
}
trap cleanup EXIT

echo -e "${BLUE}---> 🌿 从 origin/main 创建临时 worktree (${RELEASE_BRANCH})...${NC}"
git worktree add -b "$RELEASE_BRANCH" "$WORKTREE" origin/main >/dev/null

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
    git commit -m "chore(release): ${TAG_NAME}"
)

if [ "$NO_PUSH" = "1" ]; then
    echo -e "\n${YELLOW}--no-push：已在本地分支 ${RELEASE_BRANCH} 提交，未推送、未创建 PR${NC}"
    exit 0
fi

echo -e "\n${BLUE}---> 📤 推送分支并自动建 PR（开启 auto-merge）...${NC}"
git -C "$WORKTREE" push -u origin "$RELEASE_BRANCH"

PR_URL=$(gh pr create \
    --base main \
    --head "$RELEASE_BRANCH" \
    --title "chore(release): ${TAG_NAME}" \
    --body "发布版本号更新：\`${CURRENT_VERSION}\` → \`${NEW_VERSION}\`（同步更新 \`package.json\`、\`package-lock.json\` 与 \`src-tauri/Cargo.toml\`）。")

PR_NUM=$(echo "$PR_URL" | grep -Eo '[0-9]+$')
echo -e "${GREEN}✓ PR 已创建: ${PR_URL}${NC}"

gh pr merge "$PR_NUM" --squash --auto --delete-branch
echo -e "${GREEN}✓ 已开启自动 squash 合并，CI check 通过后将自动合入 main${NC}"

echo -e "\n${YELLOW}下一步：${NC}"
echo -e "  1. 等待 CI 通过并自动合入 main： ${BLUE}gh pr checks ${PR_NUM} --watch${NC}"
echo -e "  2. 合入后执行收尾（打 tag + 触发 Release + 本机安装）："
echo -e "     ${BLUE}./scripts/release.sh --finish ${NEW_VERSION}${NC}"
