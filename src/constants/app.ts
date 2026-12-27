/**
 * 应用层常量。
 *
 * APP_NAME 是产品名的单一来源——界面标题、导出报告、页面 <title> 均引用它。
 *
 * 名字尾部刻意保留拉丁后缀「VPW」：macOS Spotlight 按整词注音索引，纯中文名
 * 只能被中文或全拼（zhengche）搜到，拼音首字母（zc / gzt）搜不到；带上字面
 * 拉丁字符后，中文、拉丁、全拼三条检索通道才能全通（实测结论）。
 *
 * 注意：Rust 侧（`src-tauri/src/lib.rs` 的 macOS 菜单）与构建配置
 * （`src-tauri/tauri.conf.json` 的 productName / 窗口 title）无法共享本常量，
 * 改名时须一并更新。完整落点清单见 AGENTS.md「产品名落点」。
 */
export const APP_NAME = '整车产品工作台 VPW';

/** 产品精简定位（用于关于区悬浮说明与文档单一事实源） */
export const APP_TAGLINE = '本地优先的整车产品工作台——覆盖车型参数治理、公告法规管理与正向设计仿真。';

declare const __APP_COMMIT__: string | undefined;
declare const __APP_BUILD_ID__: string | undefined;

/** 构建时由 Vite define 注入的 7 位短 commit 号；未注入环境（如单测）为空串 */
export const APP_COMMIT: string =
    typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__.trim() : '';

/** 构建时由 Vite define 注入的桌面端构建号（`MMDD-HHmm`）；未注入环境（如单测）为空串 */
export const APP_BUILD_ID: string =
    typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__.trim() : '';

/** 统一格式化展示版本号：带 commit 时为 `v4.16.0 (329a5ba)`，否则 `v4.16.0` */
export function formatAppVersion(version: string, commit: string = APP_COMMIT): string {
    const cleanCommit = commit.trim();
    return cleanCommit ? `v${version} (${cleanCommit})` : `v${version}`;
}

/** 格式化桌面端顶栏构建徽标：带构建号时为 `v4.17.0 · 1227-1600`，否则回退为 `v4.17.0` */
export function formatDesktopBuildBadge(version: string, buildId: string = APP_BUILD_ID): string {
    const cleanBuild = buildId.trim();
    return cleanBuild ? `v${version} · ${cleanBuild}` : `v${version}`;
}
