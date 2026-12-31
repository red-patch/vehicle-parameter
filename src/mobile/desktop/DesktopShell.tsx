import React, { useEffect, useMemo, useState } from 'react';
import type { ResolvedMobileAsset } from '../assetHelpers';
import CompareView from '../components/CompareView';
import {
    IconAssets,
    IconCompare,
    IconDocument,
    IconFlask,
    IconGauge,
    IconGrid,
    IconLayoutSplit,
    IconLibrary,
    IconLink,
    IconRefresh,
    IconSearch,
    IconSettings,
    IconSliders,
    IconSurvey,
} from '../components/Icons';
import type { ConnectionPhase } from '../components/ModuleSwitcher';
import PairingView from '../components/PairingView';
import PerfDiagnosticsView from '../components/PerfDiagnosticsView';
import SettingsView from '../components/SettingsView';
import type { LayoutOverride, ShellModePreference } from '../hooks/useMobileViewport';
import { useWindowControlsOverlay } from '../hooks/useWindowControlsOverlay';
import type { LabsCacheStatus, LabsPreloadProgress } from '../labs/labsCacheManager';
import { getLabMeta } from '../navigation';
import {
    loadDesktopSidebarCollapsed,
    saveDesktopSidebarCollapsed,
    type LookupSubView,
    type MobileCompareGroup,
    type MobileLabId,
    type MobileRouteState,
    type MobileSpace,
    type MobileThemePref,
    type RecentAssetEntry,
} from '../storage';
import type { StorageHealthSnapshot } from '../storageHealth';
import type { FieldRecorderStatus } from '../survey/useFieldRecorder';
import type {
    MobileAnnouncementInfo,
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetSummary,
    MobileDeviceSession,
    MobileFieldGroup,
    MobileRegulationRecord,
    OfflineSnapshot,
} from '../types';
import { isNewerRemoteBuild, MOBILE_BUILD_ID, MOBILE_VERSION_BADGE, type RemoteVersionInfo } from '../version';
import type { SurveyManifestV1, SurveySubject } from '../../utils/fieldSurvey/types';
import DesktopAnnouncementsView from './DesktopAnnouncementsView';
import DesktopAssetsView from './DesktopAssetsView';
import DesktopRegulationsView from './DesktopRegulationsView';
import './desktop.css';

const FieldSurveyView = React.lazy(() => import('../components/FieldSurveyView'));
const MobileLabHost = React.lazy(() => import('../labs/MobileLabHost'));

type NavKey =
    | 'assets'
    | 'compare'
    | 'announcements'
    | 'regulations'
    | 'survey'
    | MobileLabId;

interface NavItem {
    key: NavKey;
    label: string;
    icon: React.ReactNode;
    space: MobileSpace;
    lookupView?: LookupSubView;
    labId?: MobileLabId;
}

interface NavGroup {
    id: string;
    label: string;
    items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
    {
        id: 'assets',
        label: '参数与资产',
        items: [
            { key: 'assets', label: '车型资产', icon: <IconAssets size={15} />, space: 'lookup', lookupView: 'assets' },
            { key: 'compare', label: '参数对比', icon: <IconCompare size={15} />, space: 'lookup', lookupView: 'compare' },
        ],
    },
    {
        id: 'library',
        label: '合规资料',
        items: [
            { key: 'announcements', label: '公告中心', icon: <IconDocument size={15} />, space: 'lookup', lookupView: 'announcements' },
            { key: 'regulations', label: '法规标准', icon: <IconLibrary size={15} />, space: 'lookup', lookupView: 'regulations' },
            { key: 'survey', label: '现场调研', icon: <IconSurvey size={15} />, space: 'survey' },
        ],
    },
    {
        id: 'design',
        label: '设计与仿真',
        items: [
            { key: 'designer', label: '整车设计', icon: <IconGrid size={15} />, space: 'labs', labId: 'designer' },
            { key: 'cargo-box', label: '货箱设计', icon: <IconGrid size={15} />, space: 'labs', labId: 'cargo-box' },
            { key: 'dynamics', label: '动力制动', icon: <IconGauge size={15} />, space: 'labs', labId: 'dynamics' },
            { key: 'battery', label: '电池续航', icon: <IconFlask size={15} />, space: 'labs', labId: 'battery' },
            { key: 'turning', label: '转弯半径', icon: <IconFlask size={15} />, space: 'labs', labId: 'turning' },
            { key: 'dock-fit', label: '月台适配', icon: <IconLayoutSplit size={15} />, space: 'labs', labId: 'dock-fit' },
            { key: 'adas-scenario', label: '智驾场景', icon: <IconFlask size={15} />, space: 'labs', labId: 'adas-scenario' },
        ],
    },
    {
        id: 'engineering',
        label: '工程与成本',
        items: [
            { key: 'bom', label: '整车 BOM', icon: <IconSliders size={15} />, space: 'labs', labId: 'bom' },
            { key: 'process', label: '结构工艺', icon: <IconSliders size={15} />, space: 'labs', labId: 'process' },
        ],
    },
];

const THEME_LABEL: Record<MobileThemePref, string> = {
    system: '自动',
    light: '亮色',
    dark: '暗色',
};

const NEXT_THEME: Record<MobileThemePref, MobileThemePref> = {
    system: 'light',
    light: 'dark',
    dark: 'system',
};

function getActiveNavKey(route: MobileRouteState): NavKey {
    if (route.space === 'survey') return 'survey';
    if (route.space === 'labs') return route.activeLab;
    return route.lookupView;
}

function findBreadcrumb(route: MobileRouteState): { groupLabel: string; itemLabel: string } {
    const activeKey = getActiveNavKey(route);
    for (const group of NAV_GROUPS) {
        const hit = group.items.find((i) => i.key === activeKey);
        if (hit) return { groupLabel: group.label, itemLabel: hit.label };
    }
    if (route.space === 'labs') {
        return { groupLabel: '设计与仿真', itemLabel: getLabMeta(route.activeLab).shortName };
    }
    return { groupLabel: '参数与资产', itemLabel: '车型资产' };
}

export interface DesktopShellProps {
    route: MobileRouteState;
    phase: ConnectionPhase;
    device: MobileDeviceSession | null;
    authReason: string | null;
    initialPairCode: string | null;
    assets: MobileAssetSummary[];
    resolvedAssets: ResolvedMobileAsset[];
    resolvedByFile: Map<string, ResolvedMobileAsset>;
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    fieldGroups: MobileFieldGroup[];
    starred: Set<string>;
    compareList: string[];
    compareGroups: MobileCompareGroup[];
    activeCompareGroupId: string;
    pinnedCompareFile: string | null;
    recentAssets: RecentAssetEntry[];
    workspaceFiles: string[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    offlineEnabled: boolean;
    loadingAssets: boolean;
    activeAssetFile: string | null;
    knowledgeMounted: boolean;
    surveyMounted: boolean;
    labsMounted: boolean;
    announcementsState: {
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    };
    regulationsState: {
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    };
    focusAnnouncementKey: string | null;
    focusRegulationKey: string | null;
    recordingStatus: FieldRecorderStatus;
    showPairing: boolean;
    showSettings: boolean;
    showPerfDiagnostics: boolean;
    themePref: MobileThemePref;
    layoutOverride: LayoutOverride;
    shellModePref: ShellModePreference;
    labsCacheStatus: LabsCacheStatus | null;
    labsPreloading: boolean;
    labsPreloadProgress: LabsPreloadProgress | null;
    remoteVersion: RemoteVersionInfo | null;
    hasNewBuild: boolean;
    checkingUpdate: boolean;
    storageHealth: StorageHealthSnapshot | null;
    onSelectSpace: (space: MobileSpace) => void;
    onSelectLookupView: (view: LookupSubView) => void;
    onSelectLab: (labId: MobileLabId) => void;
    onOpenQuickSearch: () => void;
    onRefreshAssets: () => void;
    onRefreshAnnouncements: () => void;
    onRefreshRegulations: () => void;
    onSelectAssetFile: (fileName: string | null) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onBatchAddCompare: (fileNames: string[]) => void;
    onClearCompare: () => void;
    onCreateCompareGroup: (name?: string) => void;
    onSwitchCompareGroup: (groupId: string) => void;
    onRenameCompareGroup: (groupId: string, newName: string) => void;
    onDeleteCompareGroup: (groupId: string) => void;
    onTogglePinCompareFile: (fileName: string) => void;
    onApplyWorkspaceCompare: () => void;
    onSaveSnapshot: (fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onPurgeAllSnapshots: () => void;
    onToggleOfflineEnabled: (enabled: boolean) => void;
    onSendToLab: (labId: MobileLabId, fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onSendSubjectToDockFit: (project: SurveyManifestV1, subject: SurveySubject) => void;
    onRecorderStatus: (status: FieldRecorderStatus) => void;
    onChangeTheme: (pref: MobileThemePref) => void;
    onChangeLayoutOverride: (pref: LayoutOverride) => void;
    onChangeShellModePref: (pref: ShellModePreference) => void;
    onPreloadAllLabs: () => void;
    onClearLabsCache: () => void;
    onCheckUpdate: () => void;
    onRequestPersistStorage: () => void;
    onForceRefresh: () => void;
    onOpenPairing: () => void;
    onClosePairing: () => void;
    onPaired: () => void;
    onOpenSettings: () => void;
    onCloseSettings: () => void;
    onOpenPerfDiagnostics: () => void;
    onClosePerfDiagnostics: () => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const DesktopShell: React.FC<DesktopShellProps> = ({
    route,
    phase,
    device,
    authReason,
    initialPairCode,
    assets,
    resolvedAssets,
    resolvedByFile,
    meta,
    tags,
    fieldGroups,
    starred,
    compareList,
    compareGroups,
    activeCompareGroupId,
    pinnedCompareFile,
    recentAssets,
    workspaceFiles,
    offlineSnapshots,
    offlineEnabled,
    loadingAssets,
    activeAssetFile,
    knowledgeMounted,
    surveyMounted,
    labsMounted,
    announcementsState,
    regulationsState,
    focusAnnouncementKey,
    focusRegulationKey,
    recordingStatus,
    showPairing,
    showSettings,
    showPerfDiagnostics,
    themePref,
    layoutOverride,
    shellModePref,
    labsCacheStatus,
    labsPreloading,
    labsPreloadProgress,
    remoteVersion,
    hasNewBuild,
    checkingUpdate,
    storageHealth,
    onSelectSpace,
    onSelectLookupView,
    onSelectLab,
    onOpenQuickSearch,
    onRefreshAssets,
    onRefreshAnnouncements,
    onRefreshRegulations,
    onSelectAssetFile,
    onToggleStar,
    onToggleCompare,
    onBatchAddCompare,
    onClearCompare,
    onCreateCompareGroup,
    onSwitchCompareGroup,
    onRenameCompareGroup,
    onDeleteCompareGroup,
    onTogglePinCompareFile,
    onApplyWorkspaceCompare,
    onSaveSnapshot,
    onRemoveSnapshot,
    onPurgeAllSnapshots,
    onToggleOfflineEnabled,
    onSendToLab,
    onSendSubjectToDockFit,
    onRecorderStatus,
    onChangeTheme,
    onChangeLayoutOverride,
    onChangeShellModePref,
    onPreloadAllLabs,
    onClearLabsCache,
    onCheckUpdate,
    onRequestPersistStorage,
    onForceRefresh,
    onOpenPairing,
    onClosePairing,
    onPaired,
    onOpenSettings,
    onCloseSettings,
    onOpenPerfDiagnostics,
    onClosePerfDiagnostics,
    onAuthRevoked,
    onNotify,
}) => {
    const [collapsed, setCollapsed] = useState<boolean>(() => loadDesktopSidebarCollapsed());
    const wco = useWindowControlsOverlay();
    const hasOverlay = showPairing || showSettings || showPerfDiagnostics;
    const activeKey = getActiveNavKey(route);

    useEffect(() => {
        saveDesktopSidebarCollapsed(collapsed);
    }, [collapsed]);

    // 桌面快捷键：⌘\ 折叠侧栏、⌘, 打开设置
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
            if (e.key === '\\') {
                e.preventDefault();
                setCollapsed((v) => !v);
            } else if (e.key === ',') {
                e.preventDefault();
                if (showSettings) onCloseSettings();
                else onOpenSettings();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [showSettings, onCloseSettings, onOpenSettings]);

    const liveAssetCount = useMemo(
        () =>
            resolvedAssets.filter((r) => {
                const st = meta[r.asset.fileName]?.status;
                return st !== 'superseded' && st !== 'deprecated';
            }).length,
        [resolvedAssets, meta],
    );

    const { groupLabel, itemLabel } = findBreadcrumb(route);
    const breadcrumbGroup = showPairing
        ? '连接'
        : showPerfDiagnostics
            ? '设置'
            : showSettings
                ? '设置'
                : groupLabel;
    const breadcrumbItem = showPairing
        ? '设备配对'
        : showPerfDiagnostics
            ? '性能诊断'
            : showSettings
                ? '设置与离线'
                : itemLabel;

    const handleSelectNav = (item: NavItem) => {
        if (item.space === 'lookup' && item.lookupView) {
            onSelectLookupView(item.lookupView);
        } else if (item.space === 'survey') {
            onSelectSpace('survey');
        } else if (item.space === 'labs' && item.labId) {
            onSelectLab(item.labId);
        }
    };

    const getNavBadge = (key: NavKey): { text: string; brand?: boolean } | null => {
        if (key === 'assets' && liveAssetCount > 0) return { text: String(liveAssetCount) };
        if (key === 'compare' && compareList.length > 0) return { text: String(compareList.length), brand: true };
        if (key === 'announcements' && announcementsState.loaded) return { text: String(announcementsState.items.length) };
        if (key === 'regulations' && regulationsState.loaded) return { text: String(regulationsState.items.length) };
        return null;
    };

    const settingsConnectionState =
        phase === 'ready'
            ? 'online'
            : phase === 'paused'
                ? 'paused'
                : phase === 'unpaired'
                    ? 'unpaired'
                    : 'offline';

    const renderConnectionPill = () => {
        if (phase === 'ready') {
            return (
                <button type="button" className="d-pill" onClick={onOpenSettings} title="查看连接与设备状态">
                    <span className="d-status-dot d-status-dot-ready" aria-hidden="true" />
                    <span>{device?.name || '已连接'}</span>
                </button>
            );
        }
        if (phase === 'checking') {
            return (
                <button type="button" className="d-pill" onClick={onOpenSettings}>
                    <span className="d-status-dot d-status-dot-checking" aria-hidden="true" />
                    <span>连接中…</span>
                </button>
            );
        }
        if (phase === 'unpaired') {
            return (
                <button type="button" className="d-pill d-pill-brand" onClick={onOpenPairing}>
                    <IconLink size={12} />
                    <span>配对桌面端</span>
                </button>
            );
        }
        return (
            <button type="button" className="d-pill d-pill-warn" onClick={onRefreshAssets}>
                <IconRefresh size={12} />
                <span>{phase === 'paused' ? '桌面已暂停' : '重连'}</span>
            </button>
        );
    };

    const wcoStyle = wco.active
        ? ({
              '--d-wco-left': `${wco.leftInset}px`,
              '--d-wco-right': `${wco.rightInset}px`,
              '--d-wco-height': `${wco.height}px`,
          } as React.CSSProperties)
        : undefined;

    return (
        <div
            className="d-shell"
            data-shell="desktop"
            data-wco={wco.active ? 'true' : undefined}
            style={wcoStyle}
        >
            <header className="d-topbar">
                <div className="d-topbar-left">
                    <button
                        type="button"
                        className="d-icon-btn"
                        aria-label={collapsed ? '展开导航栏' : '折叠导航栏'}
                        title={collapsed ? '展开导航栏 (⌘\\)' : '折叠导航栏 (⌘\\)'}
                        onClick={() => setCollapsed((v) => !v)}
                    >
                        <IconLayoutSplit size={15} />
                    </button>

                    <div className="d-topbar-brand">
                        <img src="./icon.svg" alt="" className="d-topbar-brand-icon" draggable={false} />
                        <span className="d-topbar-brand-name">VPW</span>
                        <span className="d-readonly-badge">只读远程</span>
                    </div>

                    <button
                        type="button"
                        className={`d-version-btn ${hasNewBuild ? 'd-version-btn-new' : ''}`}
                        title={hasNewBuild ? '发现新版本，点击刷新更新' : `当前版本 ${MOBILE_VERSION_BADGE}`}
                        onClick={() => {
                            if (hasNewBuild) onForceRefresh();
                            else onOpenSettings();
                        }}
                    >
                        <span>{MOBILE_VERSION_BADGE}</span>
                    </button>

                    <span className="d-topbar-divider" aria-hidden="true" />

                    <div className="d-breadcrumb" aria-label="当前位置">
                        <span className="d-breadcrumb-group">{breadcrumbGroup}</span>
                        <span className="d-breadcrumb-sep">/</span>
                        <span className="d-breadcrumb-page">{breadcrumbItem}</span>
                    </div>
                </div>

                <div className="d-topbar-right">
                    {renderConnectionPill()}
                    <button
                        type="button"
                        className="d-pill d-pill-search"
                        aria-label="全局搜索"
                        onClick={onOpenQuickSearch}
                    >
                        <IconSearch size={13} />
                        <span>搜索车型、公告、法规、工具…</span>
                        <kbd className="d-kbd">⌘K</kbd>
                    </button>
                    <button
                        type="button"
                        className={`d-pill ${compareList.length > 0 ? 'd-pill-brand' : ''}`}
                        onClick={() => onSelectLookupView('compare')}
                    >
                        <IconCompare size={13} />
                        <span>对比</span>
                        <span className={`d-count-badge ${compareList.length > 0 ? 'd-count-badge-brand' : ''}`}>
                            {compareList.length}
                        </span>
                    </button>
                    <button
                        type="button"
                        className="d-pill"
                        onClick={() => onChangeShellModePref('mobile')}
                        title="切换回手机三空间精简视图"
                    >
                        <span>移动视图</span>
                    </button>
                </div>
            </header>

            <div className="d-body">
                <aside className="d-sidebar" data-collapsed={collapsed ? 'true' : 'false'}>
                    <nav className="d-sidebar-nav" aria-label="主导航">
                        {NAV_GROUPS.map((group, groupIdx) => (
                            <div key={group.id} className="d-nav-group">
                                {!collapsed ? (
                                    <div className="d-nav-group-label">{group.label}</div>
                                ) : (
                                    groupIdx > 0 && <div className="d-nav-group-sep" />
                                )}
                                {group.items.map((item) => {
                                    const active = !hasOverlay && activeKey === item.key;
                                    const badge = getNavBadge(item.key);
                                    return (
                                        <button
                                            key={item.key}
                                            type="button"
                                            title={collapsed ? item.label : undefined}
                                            aria-label={item.label}
                                            aria-current={active ? 'page' : undefined}
                                            className={`d-nav-item ${active ? 'd-nav-item-active' : ''}`}
                                            onClick={() => handleSelectNav(item)}
                                        >
                                            <span className="d-nav-item-icon">{item.icon}</span>
                                            {!collapsed && (
                                                <>
                                                    <span className="d-nav-item-label">{item.label}</span>
                                                    {badge && (
                                                        <span className={`d-nav-item-badge ${badge.brand ? 'd-nav-item-badge-brand' : ''}`}>
                                                            {badge.text}
                                                        </span>
                                                    )}
                                                </>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        ))}
                    </nav>

                    <div className="d-sidebar-footer">
                        <button
                            type="button"
                            className="d-nav-item"
                            title={collapsed ? `外观：${THEME_LABEL[themePref]}` : undefined}
                            onClick={() => onChangeTheme(NEXT_THEME[themePref])}
                        >
                            <span className="d-nav-item-icon"><IconSliders size={14} /></span>
                            {!collapsed && (
                                <>
                                    <span className="d-nav-item-label">外观主题</span>
                                    <span className="d-nav-item-meta">{THEME_LABEL[themePref]}</span>
                                </>
                            )}
                        </button>
                        <button
                            type="button"
                            className={`d-nav-item ${showPerfDiagnostics ? 'd-nav-item-active' : ''}`}
                            title={collapsed ? '性能诊断' : undefined}
                            onClick={onOpenPerfDiagnostics}
                        >
                            <span className="d-nav-item-icon"><IconGauge size={14} /></span>
                            {!collapsed && <span className="d-nav-item-label">性能诊断</span>}
                        </button>
                        <button
                            type="button"
                            className={`d-nav-item ${showSettings ? 'd-nav-item-active' : ''}`}
                            title={collapsed ? '设置与离线 (⌘,)' : undefined}
                            onClick={onOpenSettings}
                        >
                            <span className="d-nav-item-icon"><IconSettings size={14} /></span>
                            {!collapsed && (
                                <>
                                    <span className="d-nav-item-label">设置与离线</span>
                                    <kbd className="d-kbd">⌘,</kbd>
                                </>
                            )}
                        </button>
                    </div>
                </aside>

                <div className="d-main-col">
                    {hasNewBuild && (
                        <div className="d-banner d-banner-info" role="status">
                            <span>
                                {remoteVersion && isNewerRemoteBuild(MOBILE_BUILD_ID, remoteVersion)
                                    ? `发现新版本 ${remoteVersion.buildId}（当前 ${MOBILE_BUILD_ID}）`
                                    : '发现新版本，建议刷新以使用最新界面'}
                            </span>
                            <button type="button" className="d-btn d-btn-sm d-btn-primary" onClick={onForceRefresh}>
                                立即更新
                            </button>
                        </div>
                    )}

                    {recordingStatus !== 'idle' && route.space !== 'survey' && (
                        <div className="d-banner d-banner-danger" role="status">
                            <span>现场调研录音正在进行中</span>
                            <button type="button" className="d-btn d-btn-sm" onClick={() => onSelectSpace('survey')}>
                                返回录音
                            </button>
                        </div>
                    )}

                    {!hasOverlay && phase !== 'ready' && phase !== 'checking' && (
                        <div className="d-banner d-banner-warn" role="status">
                            <span>
                                {phase === 'unpaired'
                                    ? '尚未配对桌面端 · 离线功能与调研仍可使用，配对后可浏览实时资产库。'
                                    : phase === 'paused'
                                        ? '桌面端已暂停对远程设备开放只读访问。'
                                        : '桌面端当前未在线，可浏览已缓存的离线快照。'}
                            </span>
                            {phase === 'unpaired' ? (
                                <button type="button" className="d-btn d-btn-sm d-btn-primary" onClick={onOpenPairing}>
                                    扫码 / 输入配对码
                                </button>
                            ) : (
                                <button type="button" className="d-btn d-btn-sm" onClick={onRefreshAssets}>
                                    重连
                                </button>
                            )}
                        </div>
                    )}

                    <main className="d-main">
                        {/* 车型资产（常驻保活） */}
                        <div
                            className="d-pane"
                            style={{
                                display: !hasOverlay && route.space === 'lookup' && route.lookupView === 'assets'
                                    ? 'flex'
                                    : 'none',
                            }}
                        >
                            <DesktopAssetsView
                                resolvedAssets={resolvedAssets}
                                resolvedByFile={resolvedByFile}
                                meta={meta}
                                tags={tags}
                                fieldGroups={fieldGroups}
                                starred={starred}
                                compareList={compareList}
                                recentAssets={recentAssets}
                                workspaceFiles={workspaceFiles}
                                offlineSnapshots={offlineSnapshots}
                                offlineEnabled={offlineEnabled}
                                loadingAssets={loadingAssets}
                                activeAssetFile={activeAssetFile}
                                phase={phase}
                                onSelectAssetFile={onSelectAssetFile}
                                onToggleStar={onToggleStar}
                                onToggleCompare={onToggleCompare}
                                onBatchAddCompare={onBatchAddCompare}
                                onClearCompare={onClearCompare}
                                onGoCompare={() => onSelectLookupView('compare')}
                                onApplyWorkspaceCompare={onApplyWorkspaceCompare}
                                onSaveSnapshot={onSaveSnapshot}
                                onRemoveSnapshot={onRemoveSnapshot}
                                onSendToLab={onSendToLab}
                                onRefreshAssets={onRefreshAssets}
                                onOpenPairing={onOpenPairing}
                                onAuthRevoked={onAuthRevoked}
                                onNotify={onNotify}
                            />
                        </div>

                        {/* 参数对比 */}
                        {!hasOverlay && route.space === 'lookup' && route.lookupView === 'compare' && (
                            <div className="d-pane">
                                <CompareView
                                    compareList={compareList}
                                    compareGroups={compareGroups}
                                    activeCompareGroupId={activeCompareGroupId}
                                    pinnedCompareFile={pinnedCompareFile}
                                    resolvedAssets={resolvedAssets}
                                    resolvedByFile={resolvedByFile}
                                    starred={starred}
                                    recentAssets={recentAssets}
                                    fieldGroups={fieldGroups}
                                    offlineSnapshots={offlineSnapshots}
                                    isSplit
                                    embedded
                                    desktopMode
                                    onToggleCompare={onToggleCompare}
                                    onRemoveFromCompare={onToggleCompare}
                                    onClearCompare={onClearCompare}
                                    onCreateCompareGroup={onCreateCompareGroup}
                                    onSwitchCompareGroup={onSwitchCompareGroup}
                                    onRenameCompareGroup={onRenameCompareGroup}
                                    onDeleteCompareGroup={onDeleteCompareGroup}
                                    onTogglePinCompareFile={onTogglePinCompareFile}
                                    onOpenAsset={(fileName) => {
                                        onSelectAssetFile(fileName);
                                        onSelectLookupView('assets');
                                    }}
                                    onGoAssets={() => onSelectLookupView('assets')}
                                    onAuthRevoked={onAuthRevoked}
                                    onNotify={onNotify}
                                />
                            </div>
                        )}

                        {/* 公告中心（首次进入后保活） */}
                        {knowledgeMounted && (
                            <div
                                className="d-pane"
                                style={{
                                    display: !hasOverlay && route.space === 'lookup' && route.lookupView === 'announcements'
                                        ? 'flex'
                                        : 'none',
                                }}
                            >
                                <DesktopAnnouncementsView
                                    announcementsState={announcementsState}
                                    resolvedAssets={resolvedAssets}
                                    meta={meta}
                                    compareList={compareList}
                                    focusAnnouncementKey={focusAnnouncementKey}
                                    onRefresh={onRefreshAnnouncements}
                                    onOpenAsset={(asset) => {
                                        onSelectAssetFile(asset.fileName);
                                        onSelectLookupView('assets');
                                    }}
                                    onToggleCompare={onToggleCompare}
                                    onAuthRevoked={onAuthRevoked}
                                    onNotify={onNotify}
                                />
                            </div>
                        )}

                        {/* 法规标准（首次进入后保活） */}
                        {knowledgeMounted && (
                            <div
                                className="d-pane"
                                style={{
                                    display: !hasOverlay && route.space === 'lookup' && route.lookupView === 'regulations'
                                        ? 'flex'
                                        : 'none',
                                }}
                            >
                                <DesktopRegulationsView
                                    regulationsState={regulationsState}
                                    focusRegulationKey={focusRegulationKey}
                                    onRefresh={onRefreshRegulations}
                                    onNotify={onNotify}
                                />
                            </div>
                        )}

                        {/* 现场调研（懒加载并保活） */}
                        {surveyMounted && (
                            <div
                                className="d-survey-host"
                                style={{ display: !hasOverlay && route.space === 'survey' ? 'flex' : 'none' }}
                            >
                                <React.Suspense fallback={<div className="d-empty">正在加载现场调研…</div>}>
                                    <FieldSurveyView
                                        onRecorderStatus={onRecorderStatus}
                                        onSendSubjectToDockFit={onSendSubjectToDockFit}
                                        onNotify={onNotify}
                                    />
                                </React.Suspense>
                            </div>
                        )}

                        {/* 9 个仿真与工程实验室（懒加载并保活） */}
                        {labsMounted && (
                            <div
                                className="d-pane"
                                style={{ display: !hasOverlay && route.space === 'labs' ? 'flex' : 'none' }}
                            >
                                <React.Suspense fallback={<div className="d-empty">正在加载仿真工作台…</div>}>
                                    <MobileLabHost
                                        activeLab={route.activeLab}
                                        hostActive={!hasOverlay && route.space === 'labs'}
                                        tier="expanded"
                                        themePref={themePref}
                                        switcherTrigger={null}
                                        desktopMode
                                        resolvedAssets={resolvedAssets}
                                        offlineSnapshots={offlineSnapshots}
                                        onSelectLab={onSelectLab}
                                        onSelectSpace={onSelectSpace}
                                        onAuthRevoked={onAuthRevoked}
                                        onNotify={onNotify}
                                    />
                                </React.Suspense>
                            </div>
                        )}

                        {/* 覆层视图：配对 / 性能诊断 / 设置 */}
                        {showPairing && (
                            <div className="d-overlay-pane">
                                <PairingView
                                    initialCode={initialPairCode}
                                    reasonMessage={authReason}
                                    onBack={onClosePairing}
                                    onPaired={onPaired}
                                />
                            </div>
                        )}

                        {!showPairing && showPerfDiagnostics && (
                            <div className="d-overlay-pane">
                                <PerfDiagnosticsView
                                    assets={assets}
                                    onBack={onClosePerfDiagnostics}
                                    onAuthRevoked={onAuthRevoked}
                                    onNotify={onNotify}
                                />
                            </div>
                        )}

                        {!showPairing && !showPerfDiagnostics && showSettings && (
                            <div className="d-overlay-pane">
                                <SettingsView
                                    device={device}
                                    connectionState={settingsConnectionState}
                                    themePref={themePref}
                                    layoutOverride={layoutOverride}
                                    shellModePref={shellModePref}
                                    offlineEnabled={offlineEnabled}
                                    snapshots={offlineSnapshots}
                                    labsCacheStatus={labsCacheStatus}
                                    labsPreloading={labsPreloading}
                                    labsPreloadProgress={labsPreloadProgress}
                                    remoteVersion={remoteVersion}
                                    hasNewBuild={hasNewBuild}
                                    checkingUpdate={checkingUpdate}
                                    storageHealth={storageHealth}
                                    onBack={onCloseSettings}
                                    onChangeTheme={onChangeTheme}
                                    onChangeLayoutOverride={onChangeLayoutOverride}
                                    onChangeShellModePref={onChangeShellModePref}
                                    onToggleOfflineEnabled={onToggleOfflineEnabled}
                                    onOpenSnapshot={(snap) => {
                                        onCloseSettings();
                                        onSelectAssetFile(snap.fileName);
                                        onSelectLookupView('assets');
                                    }}
                                    onRemoveSnapshot={onRemoveSnapshot}
                                    onPurgeAllSnapshots={onPurgeAllSnapshots}
                                    onPreloadAllLabs={onPreloadAllLabs}
                                    onClearLabsCache={onClearLabsCache}
                                    onCheckUpdate={onCheckUpdate}
                                    onRequestPersistStorage={onRequestPersistStorage}
                                    onForceRefresh={onForceRefresh}
                                    onReconnect={onRefreshAssets}
                                    onOpenPairing={onOpenPairing}
                                    onOpenPerfDiagnostics={onOpenPerfDiagnostics}
                                />
                            </div>
                        )}
                    </main>
                </div>
            </div>
        </div>
    );
};

export default DesktopShell;
