import React, { useEffect, useState } from 'react';
import type { LayoutOverride } from '../hooks/useMobileViewport';
import {
    formatBytesMB,
    type LabsCacheStatus,
    type LabsPreloadProgress,
} from '../labs/labsCacheManager';
import { getRouteLabel, MOBILE_LABS } from '../navigation';
import { MOBILE_BUILD_ID, MOBILE_VERSION_BADGE, type RemoteVersionInfo } from '../version';
import type {
    MobileLabId,
    MobileRouteState,
    MobileSpace,
    MobileThemePref,
    RecentModuleEntry,
} from '../storage';
import {
    IconAssets,
    IconChevronDown,
    IconClose,
    IconFlask,
    IconGauge,
    IconGrid,
    IconLayoutSplit,
    IconLink,
    IconRefresh,
    IconSearch,
    IconSettings,
    IconSliders,
    IconSurvey,
} from './Icons';

export type ConnectionPhase = 'checking' | 'unpaired' | 'ready' | 'offline' | 'paused';

const PHASE_LABEL: Record<ConnectionPhase, string> = {
    ready: '桌面已连接',
    checking: '后台连接中',
    paused: '桌面已暂停',
    offline: '桌面未在线',
    unpaired: '未配对桌面',
};

interface ModuleSwitcherTriggerProps {
    route: MobileRouteState;
    isSplit: boolean;
    phase: ConnectionPhase;
    open?: boolean;
    compact?: boolean;
    onOpen: () => void;
}

export interface MobileVersionChipProps {
    wide?: boolean;
    hasNewBuild?: boolean;
    onClick: () => void;
}

export const MobileVersionChip: React.FC<MobileVersionChipProps> = ({
    wide = false,
    hasNewBuild = false,
    onClick,
}) => (
    <button
        type="button"
        className={`m-ver-chip ${hasNewBuild ? 'm-ver-chip-new' : ''}`}
        title={`移动端版本 ${MOBILE_VERSION_BADGE}${hasNewBuild ? '（有新版，点击更新）' : '（点击打开设置与版本）'}`}
        onClick={onClick}
    >
        {hasNewBuild && <span className="m-ver-chip-dot" aria-hidden="true" />}
        <span>{wide ? MOBILE_VERSION_BADGE : MOBILE_BUILD_ID}</span>
    </button>
);

export const ModuleSwitcherTrigger: React.FC<ModuleSwitcherTriggerProps> = ({
    route,
    isSplit,
    phase,
    open = false,
    compact = false,
    onOpen,
}) => {
    const label = getRouteLabel(route, isSplit);
    return (
        <button
            type="button"
            className={`m-switcher-pill ${compact ? 'm-switcher-pill-compact' : ''} ${open ? 'm-switcher-pill-open' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`切换模块，当前 ${label}，${PHASE_LABEL[phase]}`}
            onClick={onOpen}
        >
            <span className={`m-switcher-dot m-switcher-dot-${phase}`} aria-hidden="true" />
            <span className="m-switcher-pill-label">{route.space === 'lookup' ? '查数' : label}</span>
            <IconChevronDown size={14} className="m-switcher-pill-caret" />
        </button>
    );
};

const spaces = [
    ['lookup', '查数', IconAssets],
    ['survey', '调研', IconSurvey],
    ['labs', '仿真', IconFlask],
] as const;

export interface SpaceRailLabContext {
    activeLabLabel: string;
    showImport: boolean;
    showFullscreen: boolean;
    isFullscreen: boolean;
    showLayoutToggle?: boolean;
    layoutToggleLabel?: string;
    layoutToggleActive?: boolean;
    showResultToggle?: boolean;
    resultToggleLabel?: string;
    resultToggleActive?: boolean;
    onOpenSwitcher: () => void;
    onOpenImport: () => void;
    onToggleFullscreen: () => void;
    onToggleLayout?: () => void;
    onToggleResult?: () => void;
}

export function SpaceRail({
    active,
    phase = 'ready',
    hasNewBuild = false,
    onSelect,
    onSettings,
    onOpenQuickSearch,
    labContext = null,
}: {
    active: MobileSpace;
    phase?: ConnectionPhase;
    hasNewBuild?: boolean;
    onSelect: (space: MobileSpace) => void;
    onSettings: () => void;
    onOpenQuickSearch?: () => void;
    labContext?: SpaceRailLabContext | null;
}) {
    const [toolsOpen, setToolsOpen] = useState(false);
    const popoverVisible = Boolean(labContext && toolsOpen);

    useEffect(() => {
        if (!popoverVisible) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setToolsOpen(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [popoverVisible]);

    const runPopoverAction = (action: () => void) => {
        setToolsOpen(false);
        action();
    };

    return (
        <>
            {popoverVisible && labContext && (
                <>
                    <div
                        className="m-rail-popover-backdrop"
                        role="presentation"
                        onClick={() => setToolsOpen(false)}
                    />
                    <div
                        className="m-rail-popover"
                        role="menu"
                        aria-label={`${labContext.activeLabLabel} 工具`}
                    >
                        <div className="m-rail-popover-head">
                            <span>{labContext.activeLabLabel}</span>
                            <button
                                type="button"
                                className="m-rail-popover-close"
                                aria-label="关闭工具面板"
                                onClick={() => setToolsOpen(false)}
                            >
                                <IconClose size={13} />
                            </button>
                        </div>
                        <button
                            type="button"
                            role="menuitem"
                            className="m-rail-popover-item"
                            onClick={() => runPopoverAction(labContext.onOpenSwitcher)}
                        >
                            <IconGrid size={16} />
                            <span>切换实验室</span>
                        </button>
                        {labContext.showImport && !labContext.isFullscreen && (
                            <button
                                type="button"
                                role="menuitem"
                                className="m-rail-popover-item"
                                onClick={() => runPopoverAction(labContext.onOpenImport)}
                            >
                                <IconAssets size={16} />
                                <span>导入车型</span>
                            </button>
                        )}
                        {labContext.showLayoutToggle && labContext.layoutToggleLabel && labContext.onToggleLayout && (
                            <button
                                type="button"
                                role="menuitem"
                                aria-pressed={labContext.layoutToggleActive}
                                className="m-rail-popover-item"
                                onClick={() => runPopoverAction(labContext.onToggleLayout!)}
                            >
                                <IconLayoutSplit size={16} />
                                <span>{labContext.layoutToggleLabel}</span>
                            </button>
                        )}
                        {labContext.showResultToggle && labContext.resultToggleLabel && labContext.onToggleResult && (
                            <button
                                type="button"
                                role="menuitem"
                                aria-pressed={labContext.resultToggleActive}
                                className="m-rail-popover-item"
                                onClick={() => runPopoverAction(labContext.onToggleResult!)}
                            >
                                <IconGauge size={16} />
                                <span>{labContext.resultToggleLabel}</span>
                            </button>
                        )}
                        {labContext.showFullscreen && (
                            <button
                                type="button"
                                role="menuitem"
                                aria-pressed={labContext.isFullscreen}
                                className="m-rail-popover-item"
                                onClick={() => runPopoverAction(labContext.onToggleFullscreen)}
                            >
                                <IconLayoutSplit size={16} />
                                <span>{labContext.isFullscreen ? '退出全屏' : '全屏画布'}</span>
                            </button>
                        )}
                        {onOpenQuickSearch && (
                            <>
                                <span className="m-rail-popover-divider" aria-hidden="true" />
                                <button
                                    type="button"
                                    role="menuitem"
                                    className="m-rail-popover-item"
                                    onClick={() => runPopoverAction(onOpenQuickSearch)}
                                >
                                    <IconSearch size={16} />
                                    <span>全局快搜</span>
                                </button>
                            </>
                        )}
                    </div>
                </>
            )}
            <nav className="m-space-rail" aria-label="工作空间">
                <div className="m-rail-group">
                    {spaces.map(([space, name, Icon]) => (
                        <button
                            key={space}
                            type="button"
                            className="m-rail-btn"
                            aria-current={active === space ? 'page' : undefined}
                            onClick={() => {
                                setToolsOpen(false);
                                onSelect(space);
                            }}
                        >
                            <Icon size={19} />
                            <span>{name}</span>
                        </button>
                    ))}
                </div>
                <span className="m-space-rail-divider" aria-hidden="true" />
                <div className="m-rail-group m-rail-utils">
                    {labContext ? (
                        <button
                            type="button"
                            className="m-rail-btn m-rail-btn-util"
                            aria-haspopup="menu"
                            aria-expanded={popoverVisible}
                            aria-label={`实验室工具，当前 ${labContext.activeLabLabel}`}
                            onClick={() => setToolsOpen((v) => !v)}
                        >
                            <IconSliders size={18} />
                            <span>工具</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="m-rail-btn m-rail-btn-util"
                            aria-label="全局快搜"
                            onClick={() => onOpenQuickSearch?.()}
                        >
                            <IconSearch size={18} />
                            <span>快搜</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className="m-rail-btn m-rail-btn-util"
                        aria-label="设置"
                        onClick={() => {
                            setToolsOpen(false);
                            onSettings();
                        }}
                    >
                        <span className="m-rail-icon-wrap">
                            <IconSettings size={18} />
                            <span
                                className={`m-rail-status-dot ${hasNewBuild ? 'm-rail-status-dot-update' : `m-switcher-dot-${phase}`}`}
                                aria-hidden="true"
                            />
                        </span>
                        <span>设置</span>
                    </button>
                </div>
            </nav>
        </>
    );
}

interface ModuleSwitcherSheetProps {
    open: boolean;
    route: MobileRouteState;
    isSplit: boolean;
    phase: ConnectionPhase;
    recentModules: RecentModuleEntry[];
    compareCount: number;
    snapshotCount: number;
    themePref: MobileThemePref;
    layoutOverride: LayoutOverride;
    labsCacheStatus: LabsCacheStatus | null;
    labsPreloading: boolean;
    labsPreloadProgress: LabsPreloadProgress | null;
    remoteVersion?: RemoteVersionInfo | null;
    hasNewBuild?: boolean;
    onClose: () => void;
    onSelectSpace: (space: MobileSpace) => void;
    onSelectRecent: (entry: RecentModuleEntry) => void;
    onSelectLab: (labId: MobileLabId) => void;
    onChangeTheme: (pref: MobileThemePref) => void;
    onChangeLayoutOverride: (pref: LayoutOverride) => void;
    onPreloadAllLabs: () => void;
    onForceRefresh?: () => void;
    onReconnect: () => void;
    onOpenPairing: () => void;
    onOpenSettings: () => void;
    onOpenPerfDiagnostics: () => void;
}

export const ModuleSwitcherSheet: React.FC<ModuleSwitcherSheetProps> = ({
    open,
    route,
    isSplit,
    phase,
    recentModules,
    compareCount,
    snapshotCount,
    themePref,
    layoutOverride,
    labsCacheStatus,
    labsPreloading,
    labsPreloadProgress,
    remoteVersion = null,
    hasNewBuild = false,
    onClose,
    onSelectSpace,
    onSelectRecent,
    onSelectLab,
    onChangeTheme,
    onChangeLayoutOverride,
    onPreloadAllLabs,
    onForceRefresh,
    onReconnect,
    onOpenPairing,
    onOpenSettings,
    onOpenPerfDiagnostics,
}) => {
    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, onClose]);

    if (!open) return null;

    const designLabs = MOBILE_LABS.filter((l) => l.group === 'design');
    const engineeringLabs = MOBILE_LABS.filter((l) => l.group === 'engineering');
    const cachedLabSet = new Set<MobileLabId>(labsCacheStatus?.cachedLabIds ?? []);
    const showLabBadge = Boolean(labsCacheStatus?.manifestAvailable);
    const preloadPct =
        labsPreloadProgress && labsPreloadProgress.totalBytes > 0
            ? Math.min(100, Math.round((labsPreloadProgress.doneBytes / labsPreloadProgress.totalBytes) * 100))
            : 0;

    return (
        <div
            className="m-switcher-backdrop"
            role="presentation"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                className={`m-switcher-sheet ${isSplit ? 'm-switcher-sheet-wide' : 'm-switcher-sheet-compact'}`}
                role="dialog"
                aria-modal="true"
                aria-label="模块切换面板"
            >
                <div className="m-switcher-sheet-head">
                    <div>
                        <div className="m-switcher-sheet-title">切换模块</div>
                        <div className="m-subtitle">VPW · {MOBILE_VERSION_BADGE}</div>
                    </div>
                    <button
                        type="button"
                        className="m-icon-btn"
                        aria-label="关闭切换面板"
                        onClick={onClose}
                    >
                        <IconClose size={14} />
                    </button>
                </div>

                <div className="m-switcher-scroll">
                    <section className="m-switcher-section">

                        <div className="m-switcher-space-grid">
                            <button
                                type="button"
                                className={`m-switcher-space-card ${route.space === 'lookup' ? 'm-switcher-space-card-active' : ''}`}
                                onClick={() => {
                                    onSelectSpace('lookup');
                                    onClose();
                                }}
                            >
                                <span className="m-switcher-space-icon">
                                    <IconAssets size={17} />
                                </span>
                                <div className="m-switcher-space-text">
                                    <div className="m-switcher-space-name">
                                        查数与资料
                                        {compareCount > 0 && (
                                            <span className="m-tag-mini m-tag-mini-brand">
                                                对比 {compareCount}
                                            </span>
                                        )}
                                    </div>
                                    <div className="m-subtitle">车型 · 对比 · 公告 · 法规</div>
                                </div>
                            </button>

                            <button
                                type="button"
                                className={`m-switcher-space-card ${route.space === 'survey' ? 'm-switcher-space-card-active' : ''}`}
                                onClick={() => {
                                    onSelectSpace('survey');
                                    onClose();
                                }}
                            >
                                <span className="m-switcher-space-icon">
                                    <IconSurvey size={17} />
                                </span>
                                <div className="m-switcher-space-text">
                                    <div className="m-switcher-space-name">
                                        现场调研
                                        <span className="m-tag-mini m-tag-mini-ok">离线可用</span>
                                    </div>
                                    <div className="m-subtitle">拍照 · 录像 · 直录 · 时间轴</div>
                                </div>
                            </button>

                            <button
                                type="button"
                                className={`m-switcher-space-card ${route.space === 'labs' ? 'm-switcher-space-card-active' : ''}`}
                                onClick={() => {
                                    onSelectSpace('labs');
                                    onClose();
                                }}
                            >
                                <span className="m-switcher-space-icon">
                                    <IconFlask size={17} />
                                </span>
                                <div className="m-switcher-space-text">
                                    <div className="m-switcher-space-name">
                                        仿真与工程
                                        <span className="m-tag-mini">8 个工具</span>
                                    </div>
                                    <div className="m-subtitle">月台 · 动力 · 续航 · 设计 · BOM</div>
                                </div>
                            </button>
                        </div>
                    </section>

                    {recentModules.length > 0 && (
                        <section className="m-switcher-section">
                            <div className="m-switcher-sec-label">最近使用</div>
                            <div className="m-switcher-recent-row">
                                {recentModules.map((item) => (
                                    <button
                                        key={item.key}
                                        type="button"
                                        className="m-switcher-recent-chip"
                                        onClick={() => {
                                            onSelectRecent(item);
                                            onClose();
                                        }}
                                    >
                                        {item.label}
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    <section className="m-switcher-section">
                        <div className="m-switcher-sec-label">设计与仿真</div>
                        <div className="m-switcher-lab-grid">
                            {designLabs.map((lab) => {
                                const active = route.space === 'labs' && route.activeLab === lab.id;
                                return (
                                    <button
                                        key={lab.id}
                                        type="button"
                                        className={`m-switcher-lab-item ${active ? 'm-switcher-lab-item-active' : ''}`}
                                        onClick={() => {
                                            onSelectLab(lab.id);
                                            onClose();
                                        }}
                                    >
                                        <span className="m-switcher-lab-name">{lab.shortName}</span>
                                        {showLabBadge && (
                                            <span
                                                className={`m-tag-mini ${cachedLabSet.has(lab.id) ? 'm-tag-mini-ok' : ''}`}
                                            >
                                                {cachedLabSet.has(lab.id) ? '已离线' : '在线'}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </section>

                    <section className="m-switcher-section">
                        <div className="m-switcher-sec-label">工程与成本</div>
                        <div className="m-switcher-lab-grid">
                            {engineeringLabs.map((lab) => {
                                const active = route.space === 'labs' && route.activeLab === lab.id;
                                return (
                                    <button
                                        key={lab.id}
                                        type="button"
                                        className={`m-switcher-lab-item ${active ? 'm-switcher-lab-item-active' : ''}`}
                                        onClick={() => {
                                            onSelectLab(lab.id);
                                            onClose();
                                        }}
                                    >
                                        <span className="m-switcher-lab-name">{lab.shortName}</span>
                                        {showLabBadge && (
                                            <span
                                                className={`m-tag-mini ${cachedLabSet.has(lab.id) ? 'm-tag-mini-ok' : ''}`}
                                            >
                                                {cachedLabSet.has(lab.id) ? '已离线' : '在线'}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                </div>

                <details className="m-switcher-preferences">
                    <summary><IconSettings size={16} /> 连接与设置 <span>{hasNewBuild ? '有可用更新' : PHASE_LABEL[phase]}</span><IconChevronDown /></summary>
                    <footer className="m-switcher-sysbar">
                        <div className="m-switcher-conn-row">
                            <span className="m-switcher-conn-status">
                                <span className={`m-switcher-dot m-switcher-dot-${phase}`} />
                                <span>{PHASE_LABEL[phase]}</span>
                                {snapshotCount > 0 && (
                                    <span className="m-subtitle">· 快照 {snapshotCount} 台</span>
                                )}
                            </span>
                            <div className="m-actions-row">
                                {phase === 'unpaired' ? (
                                    <button
                                        type="button"
                                        className="m-btn m-btn-sm m-btn-primary"
                                        onClick={() => {
                                            onOpenPairing();
                                            onClose();
                                        }}
                                    >
                                        <IconLink size={13} />
                                        <span>扫码配对</span>
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        className="m-btn m-btn-sm"
                                        onClick={() => {
                                            onReconnect();
                                            onClose();
                                        }}
                                    >
                                        <IconRefresh size={13} />
                                        <span>重连</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="m-switcher-pref-row">
                            <span className="m-subtitle">外观</span>
                            <div className="m-seg" role="radiogroup" aria-label="界面外观">
                                {(['system', 'light', 'dark'] as const).map((opt) => (
                                    <button
                                        key={opt}
                                        type="button"
                                        role="radio"
                                        aria-checked={themePref === opt}
                                        className={`m-seg-btn ${themePref === opt ? 'm-seg-btn-active' : ''}`}
                                        onClick={() => onChangeTheme(opt)}
                                    >
                                        {opt === 'system' ? '自动' : opt === 'light' ? '亮色' : '暗色'}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="m-switcher-pref-row">
                            <span className="m-subtitle">布局</span>
                            <div className="m-seg" role="radiogroup" aria-label="折叠屏布局模式">
                                {(['auto', 'single', 'split'] as const).map((opt) => (
                                    <button
                                        key={opt}
                                        type="button"
                                        role="radio"
                                        aria-checked={layoutOverride === opt}
                                        className={`m-seg-btn ${layoutOverride === opt ? 'm-seg-btn-active' : ''}`}
                                        onClick={() => onChangeLayoutOverride(opt)}
                                    >
                                        {opt === 'auto' ? '自动' : opt === 'single' ? '单栏' : '双栏'}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {labsCacheStatus?.manifestAvailable && (
                            <div className="m-preload-bar">
                                {labsPreloading && labsPreloadProgress ? (
                                    <>
                                        <div className="m-switcher-conn-row">
                                            <span className="m-subtitle">
                                                正在预载全部实验室… {preloadPct}%（{labsPreloadProgress.done}/{labsPreloadProgress.total}）
                                            </span>
                                        </div>
                                        <div className="m-preload-track" role="progressbar" aria-valuenow={preloadPct} aria-valuemin={0} aria-valuemax={100}>
                                            <div className="m-preload-fill" style={{ width: `${preloadPct}%` }} />
                                        </div>
                                    </>
                                ) : labsCacheStatus.allCached ? (
                                    <div className="m-subtitle">
                                        全部实验室已离线可用（{formatBytesMB(labsCacheStatus.totalBytes)}）
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        className="m-btn m-btn-sm m-btn-soft m-btn-block"
                                        onClick={onPreloadAllLabs}
                                    >
                                        离线预载全部实验室（{formatBytesMB(labsCacheStatus.totalBytes)}）
                                    </button>
                                )}
                            </div>
                        )}

                        {onForceRefresh && (
                            <div className="m-switcher-conn-row">
                                <span className="m-subtitle">
                                    {hasNewBuild
                                        ? `发现新版${remoteVersion ? ` ${remoteVersion.buildId}` : ''}`
                                        : `当前 ${MOBILE_VERSION_BADGE}`}
                                </span>
                                <button
                                    type="button"
                                    className={`m-btn m-btn-sm ${hasNewBuild ? 'm-btn-primary' : ''}`}
                                    onClick={() => {
                                        onClose();
                                        onForceRefresh();
                                    }}
                                >
                                    <IconRefresh size={13} />
                                    <span>{hasNewBuild ? '立即更新' : '强制刷新'}</span>
                                </button>
                            </div>
                        )}

                        <div className="m-switcher-sys-actions">
                            <button
                                type="button"
                                className="m-btn m-btn-sm m-btn-soft"
                                onClick={() => {
                                    onOpenSettings();
                                    onClose();
                                }}
                            >
                                <IconSettings size={14} />
                                <span>设置与离线快照</span>
                            </button>
                            <button
                                type="button"
                                className="m-btn m-btn-sm"
                                onClick={() => {
                                    onOpenPerfDiagnostics();
                                    onClose();
                                }}
                            >
                                <IconGauge size={14} />
                                <span>性能诊断</span>
                            </button>
                        </div>
                    </footer>
                </details>
            </div>
        </div>
    );
};
