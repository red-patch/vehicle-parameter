import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * 设置面板状态（设计文档 §3.1）。
 *
 * 只掌管「面板开合 + 当前分类 + 界面字号」这三件事：
 * - 主题仍归 `themeStore`，路径仍归 `vehicleStore` / `regulationStore`——
 *   设置面板是这些状态的**视图**，不复制、不代理，避免两处真相。
 * - 三个入口（⌘, 快捷键 / macOS 菜单事件 / header 齿轮按钮）都只调 `open()`，
 *   开合有单一源。
 */

export type SettingsSection = 'appearance' | 'paths' | 'regulationOcr' | 'mobile' | 'agent' | 'shortcuts' | 'data';

/** 界面字号三档。`medium` 是不设置属性时的默认值（与 index.css 的 --fs-* 同源）。 */
export type FontScale = 'small' | 'medium' | 'large';

/**
 * 各档位的基础字号（px），喂给 antd 的 `token.fontSize`。
 * 与 `index.css` 的 `[data-font-scale]` 覆盖**同源**——改一处须改另一处。
 */
export const FONT_SCALE_PX: Record<FontScale, number> = {
    small: 12,
    medium: 13,
    large: 15,
};

interface SettingsState {
    isOpen: boolean;
    activeSection: SettingsSection;
    fontSize: FontScale;
    /** 左侧导航栏是否手动折叠为 56px 图标轨（宽屏默认展开，记住用户偏好） */
    sidebarCollapsed: boolean;
    /** 各工作页顶部上下文配置条的折叠记忆（按模块 key 存储，保护日常心流） */
    collapsedContextBars: Record<string, boolean>;
    /** VPW 项目本地仓库路径（仅用于生成其他 Agent 的 MCP/Skill 接入提示词） */
    mcpRepoPath: string;
    open: (section?: SettingsSection) => void;
    close: () => void;
    setActiveSection: (section: SettingsSection) => void;
    setFontSize: (size: FontScale) => void;
    setSidebarCollapsed: (collapsed: boolean) => void;
    toggleSidebar: () => void;
    setContextBarCollapsed: (key: string, collapsed: boolean) => void;
    setMcpRepoPath: (path: string) => void;
}

export const useSettingsStore = create<SettingsState>()(
    persist(
        (set) => ({
            isOpen: false,
            activeSection: 'appearance',
            fontSize: 'medium',
            sidebarCollapsed: false,
            collapsedContextBars: {},
            mcpRepoPath: '',
            open: (section) =>
                set((s) => ({
                    isOpen: true,
                    activeSection: section ?? s.activeSection,
                })),
            close: () => set({ isOpen: false }),
            setActiveSection: (activeSection) => set({ activeSection }),
            setFontSize: (fontSize) => set({ fontSize }),
            setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
            toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
            setContextBarCollapsed: (key, collapsed) =>
                set((s) => ({
                    collapsedContextBars: { ...s.collapsedContextBars, [key]: collapsed },
                })),
            setMcpRepoPath: (mcpRepoPath) => set({ mcpRepoPath }),
        }),
        {
            name: 'settings-storage',
            // isOpen / activeSection 是会话态，不该跨启动恢复——重开应用时不应该
            // 弹着一个设置面板。持久化字号、侧栏折展、各页配置条折叠偏好与 MCP 仓库路径。
            partialize: (s) => ({
                fontSize: s.fontSize,
                sidebarCollapsed: s.sidebarCollapsed,
                collapsedContextBars: s.collapsedContextBars,
                mcpRepoPath: s.mcpRepoPath,
            }),
        }
    )
);
