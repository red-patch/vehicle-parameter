import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { ConfigProvider, Empty, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useShallow } from 'zustand/react/shallow';
import { ModuleActiveContext } from '../../hooks/useModuleActive';
import { useThemeStore } from '../../store/themeStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { getThemeConfig } from '../../theme/themeConfig';
import { MobileApiError } from '../api';
import {
    fetchMobileAssetDetailCached,
    matchesSearchTokens,
    tokenizeSearchQuery,
} from '../searchHelpers';
import type { ResolvedMobileAsset } from '../assetHelpers';
import { IconAssets, IconClose, IconLayoutSplit, IconSearch } from '../components/Icons';
import type { ViewportTier } from '../hooks/useMobileViewport';
import { getLabMeta } from '../navigation';
import { loadSessionSnapshot, patchLabsSession } from '../sessionContinuity';
import type { MobileLabId, MobileSpace, MobileThemePref } from '../storage';
import type { OfflineSnapshot } from '../types';
import { dispatchMobileAssetToLab } from './mobileAssetBridge';
import './labHost.css';
import './touchLabs.css';

const DockFitLab = React.lazy(() => import('../../components/DockFitLab/DockFitLab'));
const DynamicsSelection = React.lazy(
    () => import('../../components/DynamicsSelection/DynamicsSelection'),
);
const BatteryRangeLab = React.lazy(
    () => import('../../components/BatteryRangeLab/BatteryRangeLab'),
);
const TurningRadiusLab = React.lazy(
    () => import('../../components/TurningRadiusLab/TurningRadiusLab'),
);
const VehicleDesigner = React.lazy(
    () => import('../../components/VehicleDesigner/VehicleDesigner'),
);
const CargoBoxLab = React.lazy(
    () => import('../../components/CargoBoxLab/CargoBoxLab'),
);
const AdasScenarioLab = React.lazy(
    () => import('../../components/AdasScenarioLab/AdasScenarioLab'),
);
const BomCostLab = React.lazy(() => import('../../components/BomCostLab/BomCostLab'));
const StructureProcessLab = React.lazy(
    () => import('../../components/StructureProcessLab/StructureProcessLab'),
);

const BUTTON_CONFIG = { autoInsertSpace: false } as const;
const EMPTY_CONFIG = { image: Empty.PRESENTED_IMAGE_SIMPLE };

const IMPORT_ENABLED_LABS = new Set<MobileLabId>([
    'dock-fit',
    'cargo-box',
    'dynamics',
    'battery',
    'turning',
    'designer',
    'adas-scenario',
]);

const LAYOUT_TOGGLE_LABS = new Set<MobileLabId>([
    'dynamics',
    'battery',
    'turning',
    'designer',
    'adas-scenario',
]);

function useResolvedDark(pref: MobileThemePref): boolean {
    const [sysDark, setSysDark] = useState<boolean>(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
            return false;
        }
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
    });

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onChange = (e: MediaQueryListEvent) => setSysDark(e.matches);
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    if (pref === 'dark') return true;
    if (pref === 'light') return false;
    return sysDark;
}

export interface MobileLabHostProps {
    activeLab: MobileLabId;
    hostActive: boolean;
    tier: ViewportTier;
    themePref: MobileThemePref;
    switcherTrigger: React.ReactNode;
    versionBadge?: React.ReactNode;
    desktopMode?: boolean;
    hasRightRail?: boolean;
    dockFullscreen?: boolean;
    onDockFullscreenChange?: (next: boolean) => void;
    importOpen?: boolean;
    onImportOpenChange?: (open: boolean) => void;
    layoutPref?: 'canvas' | 'params' | 'split' | 'result';
    onChangeLayoutPref?: (next: 'canvas' | 'params' | 'split' | 'result') => void;
    resolvedAssets: ResolvedMobileAsset[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    onSelectLab: (labId: MobileLabId) => void;
    onSelectSpace: (space: MobileSpace) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const MobileLabHost: React.FC<MobileLabHostProps> = ({
    activeLab,
    hostActive,
    tier,
    themePref,
    switcherTrigger,
    versionBadge: _versionBadge,
    desktopMode = false,
    hasRightRail = false,
    dockFullscreen,
    onDockFullscreenChange,
    importOpen,
    onImportOpenChange,
    layoutPref: controlledLayoutPref,
    onChangeLayoutPref,
    resolvedAssets,
    offlineSnapshots,
    onSelectLab,
    onSelectSpace,
    onAuthRevoked,
    onNotify,
}) => {
    const isDark = useResolvedDark(themePref);
    const meta = getLabMeta(activeLab);
    const [internalDockExpanded, setInternalDockExpanded] = useState(false);
    const dockExpanded = dockFullscreen ?? internalDockExpanded;
    const setDockExpanded = (next: boolean) => {
        setInternalDockExpanded(next);
        onDockFullscreenChange?.(next);
    };
    const fullscreen = activeLab === 'dock-fit' && dockExpanded;
    const effectiveTier: ViewportTier = desktopMode ? 'expanded' : tier;
    const railHosted = !desktopMode && hasRightRail;
    const [focusCargo, setFocusCargo] = useState(false);
    const compact = effectiveTier !== 'expanded';
    const showCargoFocus = activeLab === 'cargo-box' && !railHosted && !desktopMode;

    // 同步主题到桌面实验室依赖的 themeStore 与 .dark class
    useEffect(() => {
        useThemeStore.setState({ isDarkMode: isDark });
        if (typeof document !== 'undefined') {
            document.documentElement.classList.toggle('dark', isDark);
        }
    }, [isDark]);

    const themeConfig = useMemo(
        () => ({
            ...getThemeConfig(isDark, 14),
            cssVar: {},
            algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        }),
        [isDark],
    );

    // 按需挂载已访问过的实验室，切换时用 display:none 保活不丢状态
    const [mountedLabs, setMountedLabs] = useState<Set<MobileLabId>>(
        () => new Set([activeLab]),
    );

    useEffect(() => {
        setMountedLabs((prev) => (prev.has(activeLab) ? prev : new Set([...prev, activeLab])));
    }, [activeLab]);

    // 监听实验室间既有跳转信号（含 BOM → 结构工艺）
    const {
        pendingDesignerTransfer,
        pendingDynamicsTransfer,
        pendingBatteryTransfer,
        pendingTurningTransfer,
        pendingDockFitTransfer,
        pendingCargoBoxTransfer,
        pendingProcessGuideTransfer,
    } = useVehicleStore(
        useShallow((s) => ({
            pendingDesignerTransfer: s.pendingDesignerTransfer,
            pendingDynamicsTransfer: s.pendingDynamicsTransfer,
            pendingBatteryTransfer: s.pendingBatteryTransfer,
            pendingTurningTransfer: s.pendingTurningTransfer,
            pendingDockFitTransfer: s.pendingDockFitTransfer,
            pendingCargoBoxTransfer: s.pendingCargoBoxTransfer,
            pendingProcessGuideTransfer: s.pendingProcessGuideTransfer,
        })),
    );

    useEffect(() => {
        if (!hostActive) return;
        if (pendingDockFitTransfer && activeLab !== 'dock-fit') onSelectLab('dock-fit');
    }, [hostActive, pendingDockFitTransfer, activeLab, onSelectLab]);

    useEffect(() => {
        if (!hostActive) return;
        if (pendingCargoBoxTransfer && activeLab !== 'cargo-box') onSelectLab('cargo-box');
    }, [hostActive, pendingCargoBoxTransfer, activeLab, onSelectLab]);

    useEffect(() => {
        if (!hostActive) return;
        if (pendingDynamicsTransfer && activeLab !== 'dynamics') onSelectLab('dynamics');
    }, [hostActive, pendingDynamicsTransfer, activeLab, onSelectLab]);

    useEffect(() => {
        if (!hostActive) return;
        if (pendingBatteryTransfer && activeLab !== 'battery') onSelectLab('battery');
    }, [hostActive, pendingBatteryTransfer, activeLab, onSelectLab]);

    useEffect(() => {
        if (!hostActive) return;
        if (pendingTurningTransfer && activeLab !== 'turning') onSelectLab('turning');
    }, [hostActive, pendingTurningTransfer, activeLab, onSelectLab]);

    useEffect(() => {
        if (!hostActive) return;
        if (pendingDesignerTransfer && activeLab !== 'designer') onSelectLab('designer');
    }, [hostActive, pendingDesignerTransfer, activeLab, onSelectLab]);

    useEffect(() => {
        if (!hostActive) return;
        if (pendingProcessGuideTransfer && activeLab !== 'process') onSelectLab('process');
    }, [hostActive, pendingProcessGuideTransfer, activeLab, onSelectLab]);

    // 画布优先降维状态：expanded 默认双栏，compact/medium 默认专注画布并可切到参数视图
    const [internalLabLayoutPref, setInternalLabLayoutPref] = useState<'canvas' | 'params' | 'split' | 'result'>(() => {
        const saved = loadSessionSnapshot().labs.layoutPref;
        if (saved) return saved;
        return effectiveTier === 'expanded' ? 'split' : 'canvas';
    });
    const labLayoutPref = controlledLayoutPref ?? internalLabLayoutPref;
    const setLabLayoutPref = (
        next:
            | 'canvas'
            | 'params'
            | 'split'
            | 'result'
            | ((prev: 'canvas' | 'params' | 'split' | 'result') => 'canvas' | 'params' | 'split' | 'result'),
    ) => {
        const value = typeof next === 'function' ? next(labLayoutPref) : next;
        setInternalLabLayoutPref(value);
        if (onChangeLayoutPref) {
            onChangeLayoutPref(value);
        } else {
            patchLabsSession({ layoutPref: value });
        }
    };
    const narrowLayout = labLayoutPref === 'result' && activeLab === 'designer' && effectiveTier === 'medium'
        ? 'result'
        : labLayoutPref === 'params' ? 'params' : 'canvas';
    const effectiveLayout = effectiveTier === 'expanded'
        ? (labLayoutPref === 'canvas' ? 'canvas' : 'split')
        : narrowLayout;

    // 移动版「导入车型」选择器（支持已同步资产与本地只读快照，全库多词检索 + 分页展开）
    const [internalPickerOpen, setInternalPickerOpen] = useState(false);
    const pickerOpen = importOpen ?? internalPickerOpen;
    const setPickerOpen = (open: boolean) => {
        setInternalPickerOpen(open);
        onImportOpenChange?.(open);
    };
    const [pickerQuery, setPickerQuery] = useState('');
    const [pickerVisibleCount, setPickerVisibleCount] = useState(80);
    const [importingFile, setImportingFile] = useState<string | null>(null);

    const pickerAllItems = useMemo(() => {
        const list: Array<{ fileName: string; displayName: string; sub: string; hasOffline: boolean }> = [];
        const seen = new Set<string>();
        for (const r of resolvedAssets) {
            seen.add(r.asset.fileName);
            list.push({
                fileName: r.asset.fileName,
                displayName: r.displayName,
                sub: [r.vehicleFamily, r.capacityLabel, r.manufacturer].filter(Boolean).join(' · '),
                hasOffline: Boolean(offlineSnapshots[r.asset.fileName]),
            });
        }
        for (const snap of Object.values(offlineSnapshots)) {
            if (seen.has(snap.fileName)) continue;
            list.push({
                fileName: snap.fileName,
                displayName: snap.productName,
                sub: '本地离线快照',
                hasOffline: true,
            });
        }
        const tokens = tokenizeSearchQuery(pickerQuery);
        if (tokens.length === 0) return list;
        return list.filter((item) =>
            matchesSearchTokens(`${item.displayName} ${item.fileName} ${item.sub}`, tokens),
        );
    }, [resolvedAssets, offlineSnapshots, pickerQuery]);
    const pickerItems = pickerAllItems.slice(0, pickerVisibleCount);

    const handlePickVehicle = async (fileName: string, displayName: string) => {
        setImportingFile(fileName);
        try {
            let detail = offlineSnapshots[fileName]?.detail;
            try {
                detail = await fetchMobileAssetDetailCached(fileName);
            } catch (err) {
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    onAuthRevoked();
                    return;
                }
                if (!detail) {
                    throw err;
                }
            }
            const res = await dispatchMobileAssetToLab(activeLab, fileName, displayName, detail);
            setPickerOpen(false);
            setPickerQuery('');
            if (activeLab === 'adas-scenario') {
                onNotify(`已将「${displayName}」同步至智驾场景主车列表`);
            } else if (res && (!res.matchedCount || (!res.cargoBox && !res.dockFit))) {
                onNotify(
                    res.matchedCount > 0
                        ? `已只读导入「${displayName}」（匹配 ${res.matchedCount} 项参数）`
                        : `已导入「${displayName}」，未匹配到专属字段`,
                );
            }
        } catch {
            onNotify('读取车型参数失败，请确认桌面端在线或已保存离线快照');
        } finally {
            setImportingFile(null);
        }
    };

    const fallbackNode = (
        <div className="m-center-screen">
            <div className="m-empty">正在按需加载「{meta.shortName}」…</div>
        </div>
    );

    const showImportBtn = IMPORT_ENABLED_LABS.has(activeLab);
    const showLayoutBtn = LAYOUT_TOGGLE_LABS.has(activeLab);

    const layoutToggleLabel =
        effectiveTier === 'expanded'
            ? effectiveLayout === 'canvas'
                ? '展开双栏'
                : '专注画布'
            : labLayoutPref === 'params'
                ? '看画布'
                : '调参数';

    return (
        <ConfigProvider
            locale={zhCN}
            theme={themeConfig}
            button={BUTTON_CONFIG}
            empty={EMPTY_CONFIG}
        >
            <div
                className="m-lab-host"
                data-dock-fullscreen={fullscreen}
                data-cargo-focus={showCargoFocus && focusCargo}
                data-touch-lab={compact && (activeLab === 'cargo-box' || activeLab === 'dock-fit')}
                data-desktop-host={desktopMode ? 'true' : undefined}
                data-rail-hosted={railHosted ? 'true' : undefined}
            >
                <header className="m-lab-host-topbar">
                    <div className="m-lab-host-left">
                        {desktopMode ? (
                            <div className="d-lab-host-title-wrap">
                                <span className="d-lab-host-title">{meta.name}</span>
                                <span className="d-lab-host-desc">{meta.description}</span>
                            </div>
                        ) : (
                            <>{switcherTrigger}</>
                        )}
                    </div>
                    <div className="m-lab-host-right">
                        {!desktopMode && !railHosted && !fullscreen && (activeLab === 'cargo-box' || activeLab === 'dock-fit') && (
                            <button type="button" className="m-lab-host-ctrl-btn" onClick={() => onSelectSpace('lookup')}>
                                查数
                            </button>
                        )}
                        {activeLab === 'dock-fit' && (
                            <button
                                type="button"
                                className="m-lab-host-ctrl-btn m-dock-expand"
                                aria-pressed={fullscreen}
                                onClick={() => setDockExpanded(!fullscreen)}
                            >
                                {fullscreen ? '退出全屏' : '全屏'}
                            </button>
                        )}
                        {showCargoFocus && (
                            <button type="button" className="m-lab-host-ctrl-btn"
                                aria-pressed={focusCargo} onClick={() => setFocusCargo(value => !value)}>
                                {focusCargo ? '显示工具' : '专注画布'}
                            </button>
                        )}
                        {showImportBtn && !fullscreen && (!showCargoFocus || !focusCargo) && (
                            <button
                                type="button"
                                className="m-lab-host-ctrl-btn"
                                onClick={() => setPickerOpen(true)}
                            >
                                <IconAssets size={13} />
                                <span>{desktopMode ? '只读导入车型' : '导入车型'}</span>
                            </button>
                        )}
                        {activeLab === 'designer' && effectiveTier === 'medium' && (
                            <button type="button" className="m-lab-host-ctrl-btn"
                                onClick={() => setLabLayoutPref(effectiveLayout === 'result' ? 'canvas' : 'result')}>
                                {effectiveLayout === 'result' ? '看画布' : '看指标'}
                            </button>
                        )}
                        {showLayoutBtn && (
                            <button
                                type="button"
                                className={`m-lab-host-ctrl-btn ${effectiveLayout !== 'split' ? 'm-lab-host-ctrl-btn-active' : ''}`}
                                onClick={() => {
                                    if (effectiveTier === 'expanded') {
                                        setLabLayoutPref(effectiveLayout === 'canvas' ? 'split' : 'canvas');
                                    } else {
                                        setLabLayoutPref((p) => (p === 'params' ? 'canvas' : 'params'));
                                    }
                                }}
                            >
                                <IconLayoutSplit size={13} />
                                <span>{layoutToggleLabel}</span>
                            </button>
                        )}
                    </div>
                </header>

                {activeLab !== 'cargo-box' && activeLab !== 'dock-fit' && effectiveTier === 'compact' && meta.needsWideHint && (
                    <div className="m-status-strip m-status-strip-info" role="note">
                        <span>展开内屏可查看完整画布</span>
                    </div>
                )}

                <main className="m-lab-host-body">
                    {mountedLabs.has('dock-fit') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'dock-fit'}>
                            <div
                                className="m-lab-pane-wrap"
                                style={{ display: activeLab === 'dock-fit' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <DockFitLab compact={compact} active={hostActive && activeLab === 'dock-fit'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('dynamics') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'dynamics'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-layout={effectiveLayout}
                                style={{ display: activeLab === 'dynamics' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <DynamicsSelection active={hostActive && activeLab === 'dynamics'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('battery') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'battery'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-layout={effectiveLayout}
                                style={{ display: activeLab === 'battery' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <BatteryRangeLab active={hostActive && activeLab === 'battery'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('turning') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'turning'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-layout={effectiveLayout}
                                style={{ display: activeLab === 'turning' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <TurningRadiusLab active={hostActive && activeLab === 'turning'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('designer') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'designer'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-layout={effectiveLayout}
                                style={{ display: activeLab === 'designer' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <VehicleDesigner active={hostActive && activeLab === 'designer'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('cargo-box') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'cargo-box'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-scroll="y"
                                style={{ display: activeLab === 'cargo-box' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <CargoBoxLab compact={compact} active={hostActive && activeLab === 'cargo-box'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('adas-scenario') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'adas-scenario'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-layout={effectiveLayout}
                                style={{ display: activeLab === 'adas-scenario' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <AdasScenarioLab active={hostActive && activeLab === 'adas-scenario'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('bom') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'bom'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-scroll="y"
                                style={{ display: activeLab === 'bom' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <BomCostLab active={hostActive && activeLab === 'bom'} />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}

                    {mountedLabs.has('process') && (
                        <ModuleActiveContext.Provider value={hostActive && activeLab === 'process'}>
                            <div
                                className="m-lab-pane-wrap"
                                data-lab-scroll="y"
                                style={{ display: activeLab === 'process' ? 'flex' : 'none' }}
                            >
                                <Suspense fallback={fallbackNode}>
                                    <StructureProcessLab
                                        active={hostActive && activeLab === 'process'}
                                        onJumpToBom={() => onSelectLab('bom')}
                                    />
                                </Suspense>
                            </div>
                        </ModuleActiveContext.Provider>
                    )}
                </main>

                {pickerOpen && (
                    <div
                        className="m-lab-picker-backdrop"
                        role="presentation"
                        onClick={(e) => {
                            if (e.target === e.currentTarget) setPickerOpen(false);
                        }}
                    >
                        <div className="m-lab-picker-sheet" role="dialog" aria-modal="true" aria-label="导入车型资产">
                            <div className="m-lab-picker-head">
                                <div>
                                    <div className="m-switcher-sheet-title">导入车型到「{meta.shortName}」</div>
                                    <div className="m-subtitle">只读拉取参数，不回写桌面资产</div>
                                </div>
                                <button
                                    type="button"
                                    className="m-icon-btn"
                                    aria-label="关闭"
                                    onClick={() => setPickerOpen(false)}
                                >
                                    <IconClose size={14} />
                                </button>
                            </div>
                            <div style={{ padding: '10px 12px 4px' }}>
                                <div className="m-search-box">
                                    <span className="m-search-icon">
                                        <IconSearch size={15} />
                                    </span>
                                    <input
                                        className="m-input m-search-input m-qsearch-input"
                                        placeholder="搜索车型名称或型号（支持空格多词）…"
                                        value={pickerQuery}
                                        onChange={(e) => {
                                            setPickerQuery(e.target.value);
                                            setPickerVisibleCount(80);
                                        }}
                                    />
                                </div>
                            </div>
                            <div className="m-lab-picker-body">
                                {pickerItems.length === 0 ? (
                                    <div className="m-empty">暂无可导入的车型资产（请确认已配对桌面或已保存离线快照）。</div>
                                ) : (
                                    <>
                                        {pickerItems.map((item) => (
                                            <button
                                                key={item.fileName}
                                                type="button"
                                                className="m-qsearch-item"
                                                disabled={importingFile !== null}
                                                onClick={() => void handlePickVehicle(item.fileName, item.displayName)}
                                            >
                                                <div className="m-qsearch-item-title">
                                                    <span>{item.displayName}</span>
                                                    {item.hasOffline && <span className="m-tag-mini">离线</span>}
                                                    {importingFile === item.fileName && (
                                                        <span className="m-tag-mini m-tag-mini-brand">导入中…</span>
                                                    )}
                                                </div>
                                                {item.sub && <div className="m-qsearch-item-meta">{item.sub}</div>}
                                            </button>
                                        ))}
                                        {pickerVisibleCount < pickerAllItems.length && (
                                            <button
                                                type="button"
                                                className="m-btn m-btn-block"
                                                style={{ marginTop: 4 }}
                                                onClick={() => setPickerVisibleCount((n) => n + 80)}
                                            >
                                                加载更多（剩余 {pickerAllItems.length - pickerVisibleCount} 款）
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </ConfigProvider>
    );
};

export default MobileLabHost;
