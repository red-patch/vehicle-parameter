import React, { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Tooltip, Popover, Button } from 'antd';
import {
    DatabaseOutlined,
    DiffOutlined,
    FormOutlined,
    SafetyCertificateOutlined,
    GlobalOutlined,
    BookOutlined,
    SunOutlined,
    MoonOutlined,
    SettingOutlined,
    CarOutlined,
    SearchOutlined,
    MenuFoldOutlined,
    MenuUnfoldOutlined,
    FolderOpenOutlined,
    ShoppingOutlined,
} from '@ant-design/icons';
import { useThemeStore } from '../../store/themeStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useGlobalSearchStore } from '../../store/globalSearchStore';
import { formatShortcut } from '../../constants/shortcuts';
import { reloadCustomFields } from '../../utils/fieldLists';
import { reloadBidMappings } from '../../utils/bidFieldMapping';
import { preloadEnumData } from '../../utils/attributeEnums';
import { reloadCustomAssetTagGroups } from '../../utils/assetTagGroups';
import { getVehicleProductName } from '../../utils/vehicleInstance';
import SettingsModal from '../Settings/SettingsModal';
import GlobalSearchModal from '../GlobalSearch/GlobalSearchModal';
import { APP_NAME } from '../../constants/app';
import { findSaveButton, findSearchInput, findTopmostCloseButton, isInsideOverlay } from '../../utils/hotkeyScope';

interface MainLayoutProps {
    children: ReactNode;
    activeTab?: string;
    onTabChange?: (key: string) => void;
}

interface NavItem {
    key: string;
    label: string;
    icon: ReactNode;
}

interface NavGroup {
    id: string;
    label: string;
    items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
    {
        id: 'workflow',
        label: '工作流',
        items: [
            { key: 'pool', icon: <DatabaseOutlined />, label: '车型资产' },
            { key: 'compare', icon: <DiffOutlined />, label: '版本对比' },
            { key: 'fill', icon: <FormOutlined />, label: '智能填报' },
            { key: 'purify', icon: <SafetyCertificateOutlined />, label: '数据体检与修复' },
        ],
    },
    {
        id: 'library',
        label: '资料库',
        items: [
            { key: 'announcement', icon: <GlobalOutlined />, label: '公告中心' },
            { key: 'regulation', icon: <BookOutlined />, label: '法规标准' },
        ],
    },
    {
        id: 'system',
        label: '配置与设计',
        items: [
            { key: 'dict', icon: <SettingOutlined />, label: '字段与词表' },
            { key: 'designer', icon: <CarOutlined />, label: '整车设计' },
        ],
    },
];

const NARROW_BREAKPOINT = 1120;

const findNavMeta = (tabKey: string): { groupLabel: string; itemLabel: string } => {
    for (const group of NAV_GROUPS) {
        const hit = group.items.find((i) => i.key === tabKey);
        if (hit) return { groupLabel: group.label, itemLabel: hit.label };
    }
    return { groupLabel: '工作台', itemLabel: APP_NAME };
};

const MainLayout: React.FC<MainLayoutProps> = ({ children, activeTab = 'pool', onTabChange }) => {
    const { isDarkMode, toggleDarkMode } = useThemeStore();
    const assetLibraryPath = useVehicleStore((state) => state.assetLibraryPath);
    const selectedProductNames = useVehicleStore((state) => state.selectedProductNames) ?? [];
    const openSettings = useSettingsStore((state) => state.open);
    const sidebarCollapsed = useSettingsStore((state) => state.sidebarCollapsed);
    const toggleSidebarPref = useSettingsStore((state) => state.toggleSidebar);

    const [isNarrow, setIsNarrow] = useState<boolean>(() =>
        typeof window !== 'undefined' ? window.innerWidth < NARROW_BREAKPOINT : false
    );
    const [narrowExpanded, setNarrowExpanded] = useState(false);
    const [workspacePopoverOpen, setWorkspacePopoverOpen] = useState(false);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onResize = () => {
            const narrow = window.innerWidth < NARROW_BREAKPOINT;
            setIsNarrow(narrow);
            if (!narrow) setNarrowExpanded(false);
        };
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    const effectiveCollapsed = isNarrow ? !narrowExpanded : sidebarCollapsed;

    const handleToggleSidebar = React.useCallback(() => {
        if (isNarrow) {
            setNarrowExpanded((prev) => !prev);
        } else {
            toggleSidebarPref();
        }
    }, [isNarrow, toggleSidebarPref]);

    // 监听本地资产路径挂载事件，触发字典与标准的同化刷新
    useEffect(() => {
        if (assetLibraryPath) {
            void reloadCustomFields(assetLibraryPath);
            void preloadEnumData(assetLibraryPath);
            void reloadCustomAssetTagGroups(assetLibraryPath);
            void reloadBidMappings(assetLibraryPath);
        } else {
            void reloadCustomAssetTagGroups('');
        }
    }, [assetLibraryPath]);

    // 全局键盘快捷键（注册表：constants/shortcuts.ts 的 global.*）
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            const isCmd = e.metaKey || e.ctrlKey;
            const key = e.key.toLowerCase();
            // Cmd/Ctrl + \：折叠 / 展开左侧导航栏
            if (isCmd && !e.shiftKey && !e.altKey && e.key === '\\') {
                e.preventDefault();
                handleToggleSidebar();
                return;
            }
            // Cmd/Ctrl + S：点当前可见的「保存」按钮
            if (isCmd && !e.shiftKey && key === 's') {
                e.preventDefault();
                findSaveButton()?.click();
                return;
            }
            // Cmd/Ctrl + F：聚焦当前页面（或最顶层弹层）的搜索框
            if (isCmd && !e.shiftKey && key === 'f') {
                e.preventDefault();
                const searchInput = findSearchInput();
                searchInput?.focus();
                searchInput?.select();
                return;
            }
            // Cmd/Ctrl + W：关闭最顶层的 Modal/Drawer
            if (isCmd && key === 'w') {
                e.preventDefault();
                findTopmostCloseButton()?.click();
                return;
            }
            // Escape：兜底「焦点不在弹层里」时只关最顶层一层
            if (e.key === 'Escape') {
                if (e.defaultPrevented || isInsideOverlay(e.target)) return;
                findTopmostCloseButton()?.click();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [handleToggleSidebar]);

    const { groupLabel, itemLabel } = useMemo(() => findNavMeta(activeTab), [activeTab]);
    const workspaceCount = selectedProductNames.length;

    const workspacePopoverContent = (
        <div className="w-[260px] space-y-2.5">
            <div className="flex items-center justify-between">
                <span className="text-body font-medium text-1">当前工作集</span>
                <span className="text-caption text-3 tabular-nums">{workspaceCount} 款车型</span>
            </div>
            {workspaceCount > 0 ? (
                <ul className="m-0 p-0 list-none max-h-[220px] overflow-y-auto space-y-1">
                    {selectedProductNames.slice(0, 12).map((key) => {
                        const name = getVehicleProductName(key);
                        return (
                            <li
                                key={key}
                                className="flex items-center gap-1.5 px-2 py-1 rounded text-aux text-2 surface-inset truncate"
                                title={name}
                            >
                                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--asset-active-dot)' }} />
                                <span className="truncate">{name}</span>
                            </li>
                        );
                    })}
                    {workspaceCount > 12 && (
                        <li className="px-2 py-0.5 text-caption text-3">
                            其余 {workspaceCount - 12} 款车型可在车型资产中查看
                        </li>
                    )}
                </ul>
            ) : (
                <div className="text-aux text-3 py-2">
                    尚未选择车型，可在「车型资产」中勾选加入工作集。
                </div>
            )}
            <div className="flex items-center gap-2 pt-2 border-t border-default">
                <Button
                    size="small"
                    className="flex-1"
                    onClick={() => {
                        setWorkspacePopoverOpen(false);
                        onTabChange?.('pool');
                    }}
                >
                    前往车型资产
                </Button>
                {workspaceCount >= 2 && (
                    <Button
                        size="small"
                        type="primary"
                        className="flex-1"
                        onClick={() => {
                            setWorkspacePopoverOpen(false);
                            onTabChange?.('compare');
                        }}
                    >
                        去版本对比
                    </Button>
                )}
            </div>
        </div>
    );

    const toggleLabel = effectiveCollapsed
        ? `展开导航栏（${formatShortcut('mod+\\')}）`
        : `折叠导航栏（${formatShortcut('mod+\\')}）`;

    return (
        <div className="h-screen w-screen overflow-hidden flex surface-layout text-1">
            {/* 左侧可折叠桌面导航栏（Operate 模式第二中性层） */}
            <aside
                data-testid="app-sidebar"
                data-collapsed={effectiveCollapsed ? 'true' : 'false'}
                className="vp-sidebar shrink-0 h-full flex flex-col border-r border-default surface-sidebar select-none"
                style={{
                    width: effectiveCollapsed ? 'var(--sidebar-rail-width)' : 'var(--sidebar-width)',
                    zIndex: 'var(--z-sidebar)' as unknown as number,
                }}
            >
                {/* 品牌头（macOS 下自动在上方预留红绿灯拖拽区） */}
                <div
                    data-tauri-drag-region
                    className={`vp-sidebar-head shrink-0 flex items-center border-b border-default ${
                        effectiveCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                    }`}
                    style={{ minHeight: 'var(--topbar-height)' }}
                >
                    {effectiveCollapsed ? (
                        <Tooltip placement="right" title={APP_NAME}>
                            <span
                                data-testid="app-title"
                                data-tauri-drag-region
                                className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-brand-weak text-brand font-semibold text-caption tracking-tight"
                            >
                                VPW
                            </span>
                        </Tooltip>
                    ) : (
                        <>
                            <div data-tauri-drag-region className="min-w-0 flex items-center gap-2">
                                <span
                                    data-tauri-drag-region
                                    className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-brand-weak text-brand font-semibold text-caption shrink-0"
                                >
                                    V
                                </span>
                                <span
                                    data-testid="app-title"
                                    data-tauri-drag-region
                                    className="truncate max-w-[120px] font-semibold text-body text-1"
                                    title={APP_NAME}
                                >
                                    {APP_NAME}
                                </span>
                            </div>
                            <Tooltip placement="right" title={toggleLabel}>
                                <button
                                    type="button"
                                    data-testid="toggle-sidebar"
                                    aria-label="折叠导航栏"
                                    onClick={handleToggleSidebar}
                                    className="vp-icon-btn w-7 h-7 rounded-md inline-flex items-center justify-center text-3 hover:text-1 hover:bg-surface-hover transition-colors shrink-0"
                                >
                                    <MenuFoldOutlined />
                                </button>
                            </Tooltip>
                        </>
                    )}
                </div>

                {/* 分组主导航（纵向排布，永不溢出） */}
                <nav
                    role="menu"
                    aria-label="主导航"
                    data-testid="sidebar-nav"
                    className="flex-1 min-h-0 overflow-y-auto px-2 py-2 flex flex-col gap-3"
                >
                    {NAV_GROUPS.map((group, groupIdx) => (
                        <div key={group.id} className="flex flex-col gap-1">
                            {!effectiveCollapsed ? (
                                <div className="px-2 pb-1 text-caption font-medium text-3 tracking-wide">
                                    {group.label}
                                </div>
                            ) : (
                                groupIdx > 0 && <div className="mx-2 my-1 border-t border-default" />
                            )}
                            {group.items.map((item) => {
                                const active = activeTab === item.key;
                                const buttonNode = (
                                    <button
                                        key={item.key}
                                        type="button"
                                        role="menuitem"
                                        aria-label={item.label}
                                        aria-current={active ? 'page' : undefined}
                                        onClick={() => onTabChange?.(item.key)}
                                        className={`vp-nav-item w-full flex items-center rounded-md text-body transition-colors ${
                                            effectiveCollapsed
                                                ? 'justify-center h-9 px-0'
                                                : 'gap-2.5 h-8 px-2.5 text-left'
                                        } ${
                                            active
                                                ? 'bg-brand-weak text-1 font-medium'
                                                : 'text-2 hover:bg-surface-hover hover:text-1'
                                        }`}
                                    >
                                        <span
                                            className={`inline-flex items-center justify-center text-[15px] shrink-0 ${
                                                active ? 'text-brand' : 'text-3'
                                            }`}
                                        >
                                            {item.icon}
                                        </span>
                                        {!effectiveCollapsed && (
                                            <span className="truncate">{item.label}</span>
                                        )}
                                    </button>
                                );

                                return effectiveCollapsed ? (
                                    <Tooltip key={item.key} placement="right" title={item.label}>
                                        {buttonNode}
                                    </Tooltip>
                                ) : (
                                    buttonNode
                                );
                            })}
                        </div>
                    ))}
                </nav>

                {/* 侧栏底部固定操作区（主题 + 设置） */}
                <div className="shrink-0 border-t border-default p-2 flex flex-col gap-1">
                    {effectiveCollapsed ? (
                        <>
                            <Tooltip placement="right" title={isDarkMode ? '切换亮色模式' : '切换暗色模式'}>
                                <button
                                    type="button"
                                    aria-label={isDarkMode ? '亮色模式' : '暗色模式'}
                                    onClick={toggleDarkMode}
                                    className="w-full h-8 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover transition-colors"
                                >
                                    {isDarkMode ? <SunOutlined /> : <MoonOutlined />}
                                </button>
                            </Tooltip>
                            <Tooltip placement="right" title={`设置（${formatShortcut('mod+,')}）`}>
                                <button
                                    type="button"
                                    data-testid="open-settings"
                                    aria-label="设置"
                                    onClick={() => openSettings()}
                                    className="w-full h-8 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover transition-colors"
                                >
                                    <SettingOutlined />
                                </button>
                            </Tooltip>
                        </>
                    ) : (
                        <>
                            <button
                                type="button"
                                aria-label={isDarkMode ? '亮色模式' : '暗色模式'}
                                onClick={toggleDarkMode}
                                className="w-full h-8 px-2.5 rounded-md flex items-center gap-2.5 text-body text-2 hover:text-1 hover:bg-surface-hover transition-colors"
                            >
                                <span className="text-[15px] text-3 inline-flex">
                                    {isDarkMode ? <SunOutlined /> : <MoonOutlined />}
                                </span>
                                <span className="truncate">{isDarkMode ? '亮色模式' : '暗色模式'}</span>
                            </button>
                            <button
                                type="button"
                                data-testid="open-settings"
                                aria-label="设置"
                                onClick={() => openSettings()}
                                className="w-full h-8 px-2.5 rounded-md flex items-center justify-between text-body text-2 hover:text-1 hover:bg-surface-hover transition-colors"
                            >
                                <span className="flex items-center gap-2.5 min-w-0">
                                    <span className="text-[15px] text-3 inline-flex">
                                        <SettingOutlined />
                                    </span>
                                    <span className="truncate">设置</span>
                                </span>
                                <kbd className="vp-kbd">{formatShortcut('mod+,')}</kbd>
                            </button>
                        </>
                    )}
                </div>
            </aside>

            {/* 右侧工作区主列：40px 极简顶栏 + 单层 12px 边距全高主视口 */}
            <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
                <header
                    data-tauri-drag-region
                    className={`app-header shrink-0 border-b border-default surface-container px-3 flex items-center gap-2.5 ${
                        effectiveCollapsed ? 'vp-topbar-after-rail' : ''
                    }`}
                    style={{
                        height: 'var(--topbar-height)',
                        zIndex: 'var(--z-topbar)' as unknown as number,
                    }}
                >
                    {effectiveCollapsed && (
                        <Tooltip placement="bottom" title={toggleLabel}>
                            <button
                                type="button"
                                data-testid="toggle-sidebar"
                                aria-label="展开导航栏"
                                onClick={handleToggleSidebar}
                                className="w-7 h-7 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover transition-colors shrink-0"
                            >
                                <MenuUnfoldOutlined />
                            </button>
                        </Tooltip>
                    )}

                    {/* Trunk Test 页面定位面包屑 */}
                    <div data-tauri-drag-region className="min-w-0 flex items-center gap-1.5">
                        <span data-tauri-drag-region className="hidden sm:inline text-aux text-3 whitespace-nowrap">
                            {groupLabel}
                        </span>
                        <span data-tauri-drag-region className="hidden sm:inline text-aux text-4">/</span>
                        <span
                            data-testid="active-module-title"
                            data-tauri-drag-region
                            className="text-title font-semibold text-1 truncate"
                        >
                            {itemLabel}
                        </span>
                    </div>

                    {/* 右侧高频桌面锚点：未设目录提示 + ⌘K 搜索胶囊 + 工作集快览 */}
                    <div className="ml-auto flex items-center gap-2 shrink-0">
                        {!assetLibraryPath && (
                            <Tooltip title="点击前往设置指定本地资产库目录">
                                <button
                                    type="button"
                                    onClick={() => openSettings('paths')}
                                    className="h-7 px-2 rounded-md inline-flex items-center gap-1.5 text-caption text-warning-text bg-warning-weak hover:opacity-90 transition-opacity"
                                >
                                    <FolderOpenOutlined />
                                    <span className="hidden md:inline">未设资产库</span>
                                </button>
                            </Tooltip>
                        )}

                        <button
                            type="button"
                            data-testid="open-global-search"
                            aria-label="全局搜索"
                            onClick={() => useGlobalSearchStore.getState().open()}
                            className="vp-topbar-pill h-7 px-2.5 rounded-md inline-flex items-center gap-2 border border-default surface-layout hover:border-line-hover text-aux text-3 hover:text-2 transition-colors"
                        >
                            <SearchOutlined className="text-3" />
                            <span className="hidden sm:inline">搜索资产、公告、法规…</span>
                            <kbd className="vp-kbd">{formatShortcut('mod+k')}</kbd>
                        </button>

                        <Popover
                            trigger="click"
                            placement="bottomRight"
                            open={workspacePopoverOpen}
                            onOpenChange={setWorkspacePopoverOpen}
                            content={workspacePopoverContent}
                        >
                            <button
                                type="button"
                                data-testid="workspace-status-pill"
                                aria-label={`当前工作集 ${workspaceCount} 款车型`}
                                className={`vp-topbar-pill h-7 px-2.5 rounded-md inline-flex items-center gap-1.5 border text-aux transition-colors ${
                                    workspaceCount > 0
                                        ? 'border-default surface-layout text-1 hover:border-line-hover'
                                        : 'border-default surface-layout text-3 hover:text-2 hover:border-line-hover'
                                }`}
                            >
                                <ShoppingOutlined className={workspaceCount > 0 ? 'text-brand' : 'text-3'} />
                                <span>工作集</span>
                                <span
                                    className={`font-mono tabular-nums font-medium ${
                                        workspaceCount > 0 ? 'text-brand' : 'text-3'
                                    }`}
                                >
                                    {workspaceCount}
                                </span>
                            </button>
                        </Popover>
                    </div>
                </header>

                <main className="flex-1 min-h-0 overflow-hidden surface-layout p-[var(--shell-gutter)] flex flex-col">
                    {children}
                </main>
            </div>

            {/* 设置面板与全局搜索面板常驻挂载（Portal 渲染，永不被 overflow-hidden 裁切） */}
            <SettingsModal />
            <GlobalSearchModal />
        </div>
    );
};

export default MainLayout;
