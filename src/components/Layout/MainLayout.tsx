import React, { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Tooltip, Popover, Button } from 'antd';
import {
    SunOutlined,
    MoonOutlined,
    SettingOutlined,
    SearchOutlined,
    MenuFoldOutlined,
    MenuUnfoldOutlined,
    FolderOpenOutlined,
    ShoppingOutlined,
    CloseOutlined,
} from '@ant-design/icons';
import { CONFIG_NAV_ITEM, NAV_GROUPS } from './navigation';
import { NavigationHistory } from './NavigationHistory';
import { useThemeStore } from '../../store/themeStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useGlobalSearchStore } from '../../store/globalSearchStore';
import { formatShortcut } from '../../constants/shortcuts';
import { reloadCustomFields } from '../../utils/fieldLists';
import { reloadBidMappings } from '../../utils/bidFieldMapping';
import { preloadEnumData } from '../../utils/attributeEnums';
import { reloadCustomAssetTagGroups } from '../../utils/assetTagGroups';
import { getVehicleProductName, parseVehicleInstanceKey } from '../../utils/vehicleInstance';
import { useClearWorkspace } from '../ParameterWorkbench/AssetPool/useClearWorkspace';
import SettingsModal from '../Settings/SettingsModal';
import GlobalSearchModal from '../GlobalSearch/GlobalSearchModal';
import MobileStatusPill from './MobileStatusPill';
import { APP_COMMIT, APP_NAME, formatDesktopBuildBadge } from '../../constants/app';
import { useDesktopBuildId } from '../../hooks/useDesktopBuildId';
import { version as pkgVersion } from '../../../package.json';
import { findSaveButton, findSearchInput, findTopmostCloseButton, isInsideOverlay } from '../../utils/hotkeyScope';
import { useValueChanged } from '../../hooks/useValueChanged';

interface MainLayoutProps {
    children: ReactNode;
    activeTab?: string;
    onTabChange?: (key: string) => void;
}

const NARROW_BREAKPOINT = 1120;
const EMPTY_SELECTED: string[] = [];

const findNavMeta = (tabKey: string): { groupLabel: string; itemLabel: string } => {
    if (tabKey === CONFIG_NAV_ITEM.key) {
        return { groupLabel: '配置', itemLabel: CONFIG_NAV_ITEM.label };
    }
    for (const group of NAV_GROUPS) {
        const hit = group.items.find((i) => i.key === tabKey);
        if (hit) return { groupLabel: group.label, itemLabel: hit.label };
    }
    return { groupLabel: '工作台', itemLabel: APP_NAME };
};

const MainLayout: React.FC<MainLayoutProps> = ({ children, activeTab = 'pool', onTabChange }) => {
    const { isDarkMode, toggleDarkMode } = useThemeStore();
    const desktopBuildId = useDesktopBuildId();
    const assetLibraryPath = useVehicleStore((state) => state.assetLibraryPath);
    const selectedProductNames = useVehicleStore((state) => state.selectedProductNames) ?? EMPTY_SELECTED;
    const removeActiveAsset = useVehicleStore((state) => state.removeActiveAsset);
    const setSelectedProductNames = useVehicleStore((state) => state.setSelectedProductNames);
    const setCompareProducts = useVehicleStore((state) => state.setCompareProducts);
    const clearWorkspace = useClearWorkspace();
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

    const navRef = React.useRef<HTMLElement>(null);
    const toggleRef = React.useRef<HTMLButtonElement>(null);
    useEffect(() => {
        navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
    }, [activeTab, effectiveCollapsed]);

    const navigate = (tab: string) => {
        setNarrowExpanded(false);
        onTabChange?.(tab);
    };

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
                if (narrowExpanded && !findTopmostCloseButton()) {
                    setNarrowExpanded(false);
                    toggleRef.current?.focus();
                    return;
                }
                findTopmostCloseButton()?.click();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [handleToggleSidebar, narrowExpanded]);

    const { groupLabel, itemLabel } = useMemo(() => findNavMeta(activeTab), [activeTab]);
    const workspaceCount = selectedProductNames.length;
    const workspaceCountBump = useValueChanged(workspaceCount);

    const handleRemoveFromWorkspace = React.useCallback((instanceKey: string) => {
        const parsed = parseVehicleInstanceKey(instanceKey);
        if (parsed && parsed.source === 'asset' && parsed.fileName && removeActiveAsset) {
            removeActiveAsset(parsed.fileName, parsed.productName);
        } else {
            setSelectedProductNames?.(selectedProductNames.filter((k) => k !== instanceKey));
        }
    }, [removeActiveAsset, setSelectedProductNames, selectedProductNames]);

    const workspacePopoverContent = (
        <div className="w-[276px] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                    <span className="text-body font-medium text-1">当前工作集</span>
                    <span className="text-caption text-3 tabular-nums">{workspaceCount} 款车型</span>
                </div>
                {workspaceCount > 0 && (
                    <button
                        type="button"
                        onClick={() => {
                            clearWorkspace();
                            setWorkspacePopoverOpen(false);
                        }}
                        className="text-caption text-3 hover:text-danger-text transition-colors"
                    >
                        清空
                    </button>
                )}
            </div>
            {workspaceCount > 0 ? (
                <ul className="m-0 p-0 list-none max-h-[220px] overflow-y-auto space-y-1">
                    {selectedProductNames.slice(0, 12).map((key) => {
                        const name = getVehicleProductName(key);
                        return (
                            <li
                                key={key}
                                className="group flex items-center gap-1.5 pl-2 pr-1 py-1 rounded text-aux text-2 surface-inset"
                                title={name}
                            >
                                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--asset-active-dot)' }} />
                                <span className="flex-1 min-w-0 truncate">{name}</span>
                                <button
                                    type="button"
                                    aria-label={`移出 ${name}`}
                                    title="移出工作集"
                                    onClick={() => handleRemoveFromWorkspace(key)}
                                    className="w-5 h-5 rounded shrink-0 inline-flex items-center justify-center text-3 opacity-60 group-hover:opacity-100 hover:text-danger-text hover:bg-danger-weak transition-colors"
                                >
                                    <CloseOutlined className="text-[11px]" />
                                </button>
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
            <div className="flex items-center gap-1.5 pt-2 border-t border-default">
                {workspaceCount === 0 ? (
                    <Button
                        size="small"
                        className="flex-1"
                        onClick={() => {
                            setWorkspacePopoverOpen(false);
                            navigate('pool');
                        }}
                    >
                        前往车型资产
                    </Button>
                ) : (
                    <>
                        <Button
                            size="small"
                            className="flex-1"
                            onClick={() => {
                                setWorkspacePopoverOpen(false);
                                navigate('fill');
                            }}
                        >
                            去填报
                        </Button>
                        <Button
                            size="small"
                            type={workspaceCount >= 2 ? 'primary' : 'default'}
                            className="flex-1"
                            onClick={() => {
                                setCompareProducts?.(selectedProductNames);
                                setWorkspacePopoverOpen(false);
                                navigate('compare');
                            }}
                        >
                            去对比
                        </Button>
                    </>
                )}
            </div>
        </div>
    );

    const toggleLabel = effectiveCollapsed
        ? `展开导航栏（${formatShortcut('mod+\\')}）`
        : `折叠导航栏（${formatShortcut('mod+\\')}）`;

    return (
        <div className="h-screen w-screen overflow-hidden flex flex-col surface-layout text-1">
            {/* 全宽 40px 原生桌面顶栏：macOS 红绿灯自然落于最左 84px 拖拽区，
                彻底避免 56px 图标轨时绿灯压线，且折叠按钮位置恒定不跳动（Fitts 定律） */}
            <header
                data-tauri-drag-region
                className="app-header shrink-0 border-b border-default surface-container px-3 flex items-center gap-2.5 select-none"
                style={{
                    height: 'var(--topbar-height)',
                    zIndex: 'var(--z-topbar)' as unknown as number,
                }}
            >
                <Tooltip placement="bottom" title={narrowExpanded ? null : toggleLabel}>
                    <button
                        type="button"
                        ref={toggleRef}
                        data-testid="toggle-sidebar"
                        aria-expanded={!effectiveCollapsed}
                        aria-controls="vp-navigation"
                        aria-label={effectiveCollapsed ? '展开导航栏' : '折叠导航栏'}
                        onClick={handleToggleSidebar}
                        className="w-7 h-7 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover transition-colors shrink-0"
                    >
                        {effectiveCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                    </button>
                </Tooltip>

                <NavigationHistory activeTab={activeTab} onNavigate={navigate} />

                <img src="/app-icon.png" alt="" draggable={false} className="hidden lg:block w-5 h-5 shrink-0 pointer-events-none" />
                <span
                    data-testid="app-title"
                    data-tauri-drag-region
                    className="hidden lg:inline font-semibold text-body text-1 whitespace-nowrap tracking-tight"
                >
                    {APP_NAME}
                </span>
                <Tooltip
                    placement="bottom"
                    title={`桌面端 v${pkgVersion}${desktopBuildId ? ` · 构建 ${desktopBuildId}` : ''}${APP_COMMIT ? ` · Git ${APP_COMMIT}` : ''}`}
                >
                    <span
                        data-testid="desktop-version-badge"
                        className="hidden xl:inline font-mono text-caption text-3 tabular-nums whitespace-nowrap"
                    >
                        {formatDesktopBuildBadge(pkgVersion, desktopBuildId)}
                    </span>
                </Tooltip>

                <span data-tauri-drag-region className="hidden lg:inline h-3.5 w-px bg-[var(--border-default)] shrink-0" />

                {/* Trunk Test 页面定位面包屑 */}
                <div data-tauri-drag-region className="min-w-0 flex items-center gap-1.5">
                    <span data-tauri-drag-region className="hidden sm:inline text-aux text-3 whitespace-nowrap">
                        {groupLabel}
                    </span>
                    <span data-tauri-drag-region className="hidden sm:inline text-aux text-4">/</span>
                    <span
                        data-testid="active-module-title"
                        data-tauri-drag-region
                        className="text-body font-semibold text-1 truncate"
                    >
                        {itemLabel}
                    </span>
                </div>

                {/* 右侧高频桌面锚点：未设目录提示 + 手机开放态指示 + ⌘K 搜索胶囊 + 工作集快览 */}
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

                    <MobileStatusPill assetLibraryPath={assetLibraryPath} />

                    <Tooltip placement="bottom" mouseEnterDelay={0.5} title="查找功能、车型、公告和法规">
                        <button
                            type="button"
                            data-testid="open-global-search"
                            aria-label="全局搜索"
                            onClick={() => useGlobalSearchStore.getState().open()}
                            className="vp-topbar-pill h-7 px-2.5 rounded-md inline-flex items-center gap-2 border border-default surface-layout hover:border-line-hover text-aux text-3 hover:text-2 transition-colors"
                        >
                            <SearchOutlined className="text-3" />
                            <span className="hidden sm:inline">搜索功能与资料</span>
                            <kbd className="vp-kbd">{formatShortcut('mod+k')}</kbd>
                        </button>
                    </Tooltip>

                    <Popover
                        trigger="click"
                        placement="bottomRight"
                        open={workspacePopoverOpen}
                        onOpenChange={setWorkspacePopoverOpen}
                        content={workspacePopoverContent}
                    >
                        <Tooltip
                            placement="bottomRight"
                            mouseEnterDelay={0.5}
                            open={workspacePopoverOpen ? false : undefined}
                            title={workspaceCount > 0 ? '当前勾选的车型，可直接去对比或填报' : '勾选车型加入工作集，便于跨页对比或填报'}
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
                                <span className="hidden sm:inline">工作集</span>
                                <span
                                    key={workspaceCountBump}
                                    className={`font-mono tabular-nums font-medium ${
                                        workspaceCount > 0 ? 'text-brand' : 'text-3'
                                    } ${workspaceCountBump > 0 ? 'inline-block vp-count-bump' : ''}`}
                                >
                                    {workspaceCount}
                                </span>
                            </button>
                        </Tooltip>
                    </Popover>
                </div>
            </header>

            {/* 下半主体：左侧可折叠导航栏 + 右侧全高工作区 */}
            <div className="relative flex-1 min-h-0 flex overflow-hidden">
                {isNarrow && <div aria-hidden className="shrink-0 w-[var(--sidebar-rail-width)]" />}
                {narrowExpanded && (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label="收起临时导航"
                        onClick={() => setNarrowExpanded(false)}
                        className="absolute inset-0 bg-[var(--mask)] opacity-40 cursor-default"
                        style={{ zIndex: 'var(--z-sidebar)' }}
                    />
                )}
                <aside
                    id="vp-navigation"
                    data-testid="app-sidebar"
                    data-collapsed={effectiveCollapsed ? 'true' : 'false'}
                    className="vp-sidebar shrink-0 h-full flex flex-col border-r border-default surface-sidebar select-none"
                    style={{
                        position: isNarrow ? 'absolute' : undefined,
                        boxShadow: narrowExpanded ? 'var(--shadow-sticky-x)' : undefined,
                        width: effectiveCollapsed ? 'var(--sidebar-rail-width)' : 'var(--sidebar-width)',
                        zIndex: 'var(--z-sidebar)' as unknown as number,
                    }}
                >
                    {/* 分组主导航（纵向排布，永不溢出） */}
                    <nav
                        role="menu"
                        aria-label="主导航"
                        ref={navRef}
                        data-testid="sidebar-nav"
                        className={`flex-1 min-h-0 overflow-y-auto px-2 py-2.5 flex flex-col ${effectiveCollapsed ? 'gap-1' : 'gap-3'}`}
                    >
                        {NAV_GROUPS.map((group, groupIdx) => (
                            <div key={group.id} className={`flex flex-col ${effectiveCollapsed ? 'gap-0.5' : 'gap-1'}`}>
                                {!effectiveCollapsed ? (
                                    <div className="px-2 pb-1 text-caption font-medium text-3 tracking-wide whitespace-nowrap">
                                        {group.label}
                                    </div>
                                ) : (
                                    groupIdx > 0 && <div className="mx-2 my-0.5 border-t border-default" />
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
                                            onClick={() => navigate(item.key)}
                                            className={`vp-nav-item w-full flex items-center rounded-md text-body ${
                                                effectiveCollapsed
                                                    ? 'justify-center h-8 px-0'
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
                                                <span className="truncate whitespace-nowrap">{item.label}</span>
                                            )}
                                        </button>
                                    );

                                    const tooltipTitle = effectiveCollapsed ? (
                                        <div className="max-w-[220px]">
                                            <div className="font-medium">{item.label}</div>
                                            <div className="text-[11px] opacity-85">{item.description}</div>
                                        </div>
                                    ) : (
                                        item.description
                                    );

                                    return (
                                        <Tooltip
                                            key={item.key}
                                            placement="right"
                                            mouseEnterDelay={effectiveCollapsed ? 0.1 : 0.5}
                                            title={tooltipTitle}
                                        >
                                            {buttonNode}
                                        </Tooltip>
                                    );
                                })}
                            </div>
                        ))}
                    </nav>

                    {/* 侧栏底部固定操作区（字段与规则 + 主题 + 设置） */}
                    <div className="shrink-0 border-t border-default p-2 flex flex-col gap-1">
                        <Tooltip
                            placement="right"
                            mouseEnterDelay={effectiveCollapsed ? 0.1 : 0.5}
                            title={effectiveCollapsed ? (
                                <div className="max-w-[220px]">
                                    <div className="font-medium">{CONFIG_NAV_ITEM.label}</div>
                                    <div className="text-[11px] opacity-85">{CONFIG_NAV_ITEM.description}</div>
                                </div>
                            ) : CONFIG_NAV_ITEM.description}
                        >
                            <button
                                type="button"
                                role="menuitem"
                                aria-label={CONFIG_NAV_ITEM.label}
                                aria-current={activeTab === CONFIG_NAV_ITEM.key ? 'page' : undefined}
                                onClick={() => navigate(CONFIG_NAV_ITEM.key)}
                                className={`vp-nav-item w-full flex items-center rounded-md text-body ${
                                    effectiveCollapsed
                                        ? 'justify-center h-8 px-0'
                                        : 'gap-2.5 h-8 px-2.5 text-left'
                                } ${
                                    activeTab === CONFIG_NAV_ITEM.key
                                        ? 'bg-brand-weak text-1 font-medium'
                                        : 'text-2 hover:bg-surface-hover hover:text-1'
                                }`}
                            >
                                <span
                                    className={`inline-flex items-center justify-center text-[15px] shrink-0 ${
                                        activeTab === CONFIG_NAV_ITEM.key ? 'text-brand' : 'text-3'
                                    }`}
                                >
                                    {CONFIG_NAV_ITEM.icon}
                                </span>
                                {!effectiveCollapsed && (
                                    <span className="truncate whitespace-nowrap">{CONFIG_NAV_ITEM.label}</span>
                                )}
                            </button>
                        </Tooltip>
                        {effectiveCollapsed ? (
                            <>
                                <Tooltip placement="right" mouseEnterDelay={0.1} title={isDarkMode ? '切换亮色模式' : '切换暗色模式'}>
                                    <button
                                        type="button"
                                        aria-label={isDarkMode ? '亮色模式' : '暗色模式'}
                                        onClick={toggleDarkMode}
                                        className="vp-pressable w-full h-8 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover"
                                    >
                                        <span key={isDarkMode ? 'dark' : 'light'} className="vp-icon-spin-in inline-flex items-center justify-center">
                                            {isDarkMode ? <SunOutlined /> : <MoonOutlined />}
                                        </span>
                                    </button>
                                </Tooltip>
                                <Tooltip placement="right" mouseEnterDelay={0.1} title={`设置（${formatShortcut('mod+,')}）`}>
                                    <button
                                        type="button"
                                        data-testid="open-settings"
                                        aria-label="设置"
                                        onClick={() => openSettings()}
                                        className="vp-pressable w-full h-8 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover"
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
                                    className="vp-pressable w-full h-8 px-2.5 rounded-md flex items-center gap-2.5 text-body text-2 hover:text-1 hover:bg-surface-hover"
                                >
                                    <span key={isDarkMode ? 'dark' : 'light'} className="vp-icon-spin-in text-[15px] text-3 inline-flex items-center justify-center shrink-0">
                                        {isDarkMode ? <SunOutlined /> : <MoonOutlined />}
                                    </span>
                                    <span className="truncate whitespace-nowrap">{isDarkMode ? '亮色模式' : '暗色模式'}</span>
                                </button>
                                <button
                                    type="button"
                                    data-testid="open-settings"
                                    aria-label="设置"
                                    onClick={() => openSettings()}
                                    className="vp-pressable w-full h-8 px-2.5 rounded-md flex items-center justify-between text-body text-2 hover:text-1 hover:bg-surface-hover"
                                >
                                    <span className="flex items-center gap-2.5 min-w-0">
                                        <span className="text-[15px] text-3 inline-flex shrink-0">
                                            <SettingOutlined />
                                        </span>
                                        <span className="truncate whitespace-nowrap">设置</span>
                                    </span>
                                    <kbd className="vp-kbd">{formatShortcut('mod+,')}</kbd>
                                </button>
                            </>
                        )}
                    </div>
                </aside>

                <main inert={narrowExpanded} className="flex-1 min-w-0 h-full overflow-hidden surface-layout p-[var(--shell-gutter)] flex flex-col">
                    {children}
                </main>
            </div>

            {/* 设置面板与全局搜索面板常驻挂载（Portal 渲染，永不被 overflow-hidden 裁切） */}
            <SettingsModal />
            <GlobalSearchModal onNavigate={navigate} />
        </div>
    );
};

export default MainLayout;
