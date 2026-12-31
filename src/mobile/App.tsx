import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    fetchAssetFacets,
    fetchAssetMeta,
    fetchAssets,
    fetchAssetTags,
    fetchBootstrap,
    fetchFieldGroups,
    fetchWorkspace,
    fetchAnnouncements,
    fetchRegulations,
    getAuthStatus,
    MobileApiError,
} from './api';
import { resolveMobileAsset } from './assetHelpers';
import {
    useMobileViewport,
    useShellMode,
    type LayoutOverride,
    type RailOverride,
    type ShellModePreference,
} from './hooks/useMobileViewport';
import {
    clearLabsCache,
    inspectLabsCacheStatus,
    preloadAllLabs,
    type LabsCacheStatus,
    type LabsPreloadProgress,
} from './labs/labsCacheManager';
import {
    clearRemoteSessionState,
    installSessionFlushListeners,
    loadSessionSnapshot,
    patchLabsSession,
    patchSessionSnapshot,
} from './sessionContinuity';
import { getRouteRecentEntry } from './navigation';
import { clearMobileDetailCache } from './searchHelpers';
import {
    COMPARE_SOFT_WARN_THRESHOLD,
    createCompareGroupState,
    deleteCompareGroupState,
    getActiveCompareGroup,
    loadCompareState,
    loadLastRoute,
    loadLayoutOverride,
    loadRailOverride,
    loadOfflineEnabled,
    loadOfflineSnapshots,
    loadRecentAssets,
    loadRecentModules,
    loadShellModePref,
    loadStarred,
    loadThemePref,
    MAX_COMPARE_GROUPS,
    MAX_COMPARE_VEHICLES,
    pruneCompareStateStaleFiles,
    purgeAllOfflineSnapshots,
    pushRecentAsset,
    pushRecentModule,
    removeOfflineSnapshot,
    renameCompareGroupState,
    saveCompareState,
    saveLastRoute,
    saveLayoutOverride,
    saveRailOverride,
    saveOfflineEnabled,
    saveOfflineSnapshot,
    saveShellModePref,
    saveStarred,
    saveThemePref,
    switchCompareGroupState,
    toggleActiveGroupPinnedFile,
    updateActiveGroupFiles,
    type LookupSubView,
    type MobileCompareState,
    type MobileLabId,
    type MobileRouteState,
    type MobileSpace,
    type MobileThemePref,
    type RecentAssetEntry,
    type RecentModuleEntry,
} from './storage';
import type {
    MobileAnnouncementInfo,
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetSummary,
    MobileDeviceSession,
    MobileFacetsPayload,
    MobileFieldGroup,
    MobileRegulationRecord,
    OfflineSnapshot,
} from './types';
import LookupWorkspace from './components/LookupWorkspace';
import {
    SpaceRail,
    ModuleSwitcherSheet,
    ModuleSwitcherTrigger,
    type ConnectionPhase,
} from './components/ModuleSwitcher';
import PairingView from './components/PairingView';
import { getLabMeta } from './navigation';
import {
    inspectStorageHealth,
    requestPersistentStorageOnce,
    type StorageHealthSnapshot,
} from './storageHealth';
import {
    checkRemoteMobileVersion,
    forceRefreshMobileApp,
    isNewerRemoteBuild,
    MOBILE_BUILD_ID,
    shouldShowUpdateBanner,
    type RemoteVersionInfo,
} from './version';
import type { FieldRecorderStatus } from './survey/useFieldRecorder';
import RecordingReturn from './components/RecordingReturn';
import type { SurveyManifestV1, SurveySubject } from '../utils/fieldSurvey/types';

const FieldSurveyView = React.lazy(() => import('./components/FieldSurveyView'));
const MobileLabHost = React.lazy(() => import('./labs/MobileLabHost'));
const DesktopShell = React.lazy(() => import('./desktop/DesktopShell'));
const SettingsView = React.lazy(() => import('./components/SettingsView'));
const PerfDiagnosticsView = React.lazy(() => import('./components/PerfDiagnosticsView'));
const GlobalQuickSearch = React.lazy(() => import('./components/GlobalQuickSearch'));

interface MobileToastHostHandle {
    show: (msg: string) => void;
}

/** 独立 Toast 状态容器：每次轻提示不再触发 App 顶层重渲染 */
const MobileToastHost = React.forwardRef<MobileToastHostHandle>((_props, ref) => {
    const [message, setMessage] = useState<string | null>(null);
    const timerRef = useRef<number | null>(null);

    React.useImperativeHandle(
        ref,
        () => ({
            show(msg: string) {
                setMessage(msg);
                if (timerRef.current !== null) {
                    window.clearTimeout(timerRef.current);
                }
                timerRef.current = window.setTimeout(() => {
                    setMessage(null);
                    timerRef.current = null;
                }, 2200);
            },
        }),
        [],
    );

    useEffect(() => {
        return () => {
            if (timerRef.current !== null) {
                window.clearTimeout(timerRef.current);
            }
        };
    }, []);

    if (!message) return null;
    return <div className="m-toast">{message}</div>;
});

const LAB_IMPORT_ENABLED = new Set<MobileLabId>([
    'dock-fit',
    'cargo-box',
    'dynamics',
    'battery',
    'turning',
    'designer',
    'adas-scenario',
]);

const LAB_LAYOUT_TOGGLE_ENABLED = new Set<MobileLabId>([
    'dynamics',
    'battery',
    'turning',
    'designer',
    'adas-scenario',
]);

function readInitialPairCode(): string | null {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('pair');
    return code && code.trim() ? code.trim().toUpperCase() : null;
}

const App: React.FC = () => {
    const [initialPairCode] = useState<string | null>(() => readInitialPairCode());
    const [phase, setPhase] = useState<ConnectionPhase>(initialPairCode ? 'unpaired' : 'checking');
    const [authReason, setAuthReason] = useState<string | null>(null);
    const [device, setDevice] = useState<MobileDeviceSession | null>(null);

    const [route, setRoute] = useState<MobileRouteState>(() => loadLastRoute());
    const [recentModules, setRecentModules] = useState<RecentModuleEntry[]>(() =>
        loadRecentModules(),
    );
    const [layoutOverride, setLayoutOverride] = useState<LayoutOverride>(() =>
        loadLayoutOverride(),
    );
    const [railOverride, setRailOverride] = useState<RailOverride>(() =>
        loadRailOverride(),
    );
    const [labDockFullscreen, setLabDockFullscreen] = useState<boolean>(
        () => loadSessionSnapshot().labs.dockFullscreen,
    );
    const [labLayoutPref, setLabLayoutPref] = useState<'canvas' | 'params' | 'split' | 'result' | null>(
        () => loadSessionSnapshot().labs.layoutPref,
    );
    const [labImportOpen, setLabImportOpen] = useState(false);
    const [shellModePref, setShellModePref] = useState<ShellModePreference>(() =>
        loadShellModePref(),
    );
    const [surveyMounted, setSurveyMounted] = useState<boolean>(
        () => loadLastRoute().space === 'survey',
    );
    const [labsMounted, setLabsMounted] = useState<boolean>(
        () => loadLastRoute().space === 'labs',
    );
    const [knowledgeMounted, setKnowledgeMounted] = useState<boolean>(() => {
        const init = loadLastRoute();
        return init.lookupView === 'announcements' || init.lookupView === 'regulations';
    });
    const shellMode = useShellMode(shellModePref);
    const isDesktopShell = shellMode === 'desktop';
    const viewport = useMobileViewport(layoutOverride, !isDesktopShell, railOverride);

    const [activeAssetFile, setActiveAssetFile] = useState<string | null>(
        () => loadSessionSnapshot().activeAssetFile,
    );
    const [focusAnnouncementKey, setFocusAnnouncementKey] = useState<string | null>(
        () => loadSessionSnapshot().knowledge.activeAnnKey,
    );
    const [focusRegulationKey, setFocusRegulationKey] = useState<string | null>(
        () => loadSessionSnapshot().knowledge.activeRegKey,
    );

    const [recordingStatus, setRecordingStatus] = useState<FieldRecorderStatus>('idle');
    const [switcherOpen, setSwitcherOpen] = useState(false);
    const [quickSearchOpen, setQuickSearchOpen] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [showPerfDiagnostics, setShowPerfDiagnostics] = useState(false);
    const [showPairing, setShowPairing] = useState<boolean>(() => Boolean(initialPairCode));

    const [assets, setAssets] = useState<MobileAssetSummary[]>([]);
    const [meta, setMeta] = useState<MobileAssetMetaMap>({});
    const [tags, setTags] = useState<Record<string, string[]>>({});
    const [facets, setFacets] = useState<MobileFacetsPayload>({});
    const [fieldGroups, setFieldGroups] = useState<MobileFieldGroup[]>([]);
    const [workspaceProducts, setWorkspaceProducts] = useState<string[]>([]);
    const [loadingAssets, setLoadingAssets] = useState(false);

    const [announcementsState, setAnnouncementsState] = useState<{
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    }>({ loaded: false, loading: false, items: [], error: null });

    const [regulationsState, setRegulationsState] = useState<{
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    }>({ loaded: false, loading: false, configured: false, items: [], error: null });

    const [starred, setStarred] = useState<string[]>(() => loadStarred());
    const [compareState, setCompareState] = useState<MobileCompareState>(() => loadCompareState());
    const [recentAssets, setRecentAssets] = useState<RecentAssetEntry[]>(() => loadRecentAssets());
    const [themePref, setThemePref] = useState<MobileThemePref>(() => loadThemePref());
    const [offlineEnabled, setOfflineEnabled] = useState<boolean>(() => loadOfflineEnabled());
    const [snapshots, setSnapshots] = useState<Record<string, OfflineSnapshot>>(() =>
        loadOfflineSnapshots(),
    );
    const toastRef = useRef<MobileToastHostHandle | null>(null);
    const [labsCacheStatus, setLabsCacheStatus] = useState<LabsCacheStatus | null>(null);
    const [labsPreloading, setLabsPreloading] = useState(false);
    const [labsPreloadProgress, setLabsPreloadProgress] = useState<LabsPreloadProgress | null>(null);
    const [remoteVersion, setRemoteVersion] = useState<RemoteVersionInfo | null>(null);
    const [swUpdateAvailable, setSwUpdateAvailable] = useState(false);
    const [checkingUpdate, setCheckingUpdate] = useState(false);
    const [storageHealth, setStorageHealth] = useState<StorageHealthSnapshot | null>(null);

    const notify = useCallback((msg: string) => {
        toastRef.current?.show(msg);
    }, []);

    // 启动时静默申请持久化存储，并注册会话滚动锚点退后台刷盘监听
    useEffect(() => {
        void requestPersistentStorageOnce();
        return installSessionFlushListeners();
    }, []);

    // 静默探测服务端新构建（启动 + 回到前台 + 可见在线时每 2 分钟）+ 监听 SW controllerchange
    useEffect(() => {
        let alive = true;
        const probe = () => {
            void checkRemoteMobileVersion().then((info) => {
                if (alive && info) setRemoteVersion(info);
            });
            if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
                void navigator.serviceWorker
                    .getRegistration()
                    .then((reg) => reg?.update().catch(() => {}))
                    .catch(() => {});
            }
        };
        probe();

        const intervalId = window.setInterval(() => {
            if (
                document.visibilityState === 'visible' &&
                (typeof navigator === 'undefined' || navigator.onLine !== false)
            ) {
                probe();
            }
        }, 120_000);

        const onVis = () => {
            if (document.visibilityState === 'visible') probe();
        };
        document.addEventListener('visibilitychange', onVis);

        let onControllerChange: (() => void) | null = null;
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            let hadController = Boolean(navigator.serviceWorker.controller);
            onControllerChange = () => {
                if (!alive) return;
                // 强刷注销 SW 后，首次 clients.claim() 会把 controller 从 null 切到当前新 SW，不能误报新版
                if (!hadController) {
                    hadController = true;
                    return;
                }
                setSwUpdateAvailable(true);
                void checkRemoteMobileVersion().then((info) => {
                    if (alive && info) setRemoteVersion(info);
                });
            };
            navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
        }

        return () => {
            alive = false;
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', onVis);
            if (onControllerChange && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
                navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
            }
        };
    }, []);

    const hasNewBuild = shouldShowUpdateBanner({
        localBuildId: MOBILE_BUILD_ID,
        remote: remoteVersion,
        swControlledReplacement: swUpdateAvailable,
    });

    const handleCheckUpdate = useCallback(() => {
        if (checkingUpdate) return;
        setCheckingUpdate(true);
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            void navigator.serviceWorker
                .getRegistration()
                .then((reg) => reg?.update().catch(() => {}))
                .catch(() => {});
        }
        void checkRemoteMobileVersion()
            .then((info) => {
                if (!info) {
                    notify('无法连接到版本服务，请检查网络或桌面端状态');
                    return;
                }
                setRemoteVersion(info);
                if (isNewerRemoteBuild(MOBILE_BUILD_ID, info)) {
                    notify(`发现新版 ${info.buildId}，可点击「立即更新」`);
                } else {
                    notify(`当前已是最新版本（${MOBILE_BUILD_ID}）`);
                }
            })
            .finally(() => {
                setCheckingUpdate(false);
            });
    }, [checkingUpdate, notify]);

    const handleRequestPersistStorage = useCallback(() => {
        void requestPersistentStorageOnce().then((granted) => {
            void inspectStorageHealth().then(setStorageHealth);
            notify(
                granted
                    ? '已开启持久化存储保护'
                    : '浏览器未授予持久化（主屏幕独立 App 下成功率更高）',
            );
        });
    }, [notify]);

    const handleForceRefresh = useCallback(() => {
        notify('正在清理旧外壳缓存并更新…');
        void forceRefreshMobileApp();
    }, [notify]);

    const refreshLabsCacheStatus = useCallback(() => {
        void inspectLabsCacheStatus().then(setLabsCacheStatus);
    }, []);

    useEffect(() => {
        if (switcherOpen || showSettings) {
            refreshLabsCacheStatus();
        }
        if (showSettings) {
            void inspectStorageHealth().then(setStorageHealth);
        }
    }, [switcherOpen, showSettings, refreshLabsCacheStatus]);

    const handlePreloadAllLabs = useCallback(() => {
        if (labsPreloading) return;
        setLabsPreloading(true);
        setLabsPreloadProgress(null);
        void preloadAllLabs((progress) => {
            setLabsPreloadProgress(progress);
        })
            .then(({ status, failedCount }) => {
                setLabsCacheStatus(status);
                if (failedCount > 0) {
                    notify(`部分实验室缓存失败（${failedCount} 个），请检查网络后重试`);
                } else if (status.allCached) {
                    notify('已预载全部 8 个实验室，可断网离线使用');
                }
            })
            .finally(() => {
                setLabsPreloading(false);
            });
    }, [labsPreloading, notify]);

    const handleClearLabsCache = useCallback(() => {
        void clearLabsCache().then((status) => {
            setLabsCacheStatus(status);
            setLabsPreloadProgress(null);
            notify('已清理仿真实验室离线缓存');
        });
    }, [notify]);

    useEffect(() => {
        const root = document.documentElement;
        if (themePref === 'system') {
            root.removeAttribute('data-theme');
        } else {
            root.setAttribute('data-theme', themePref);
        }
        saveThemePref(themePref);

        const syncThemeColor = () => {
            const bg = getComputedStyle(root).getPropertyValue('--surface-2').trim();
            if (bg) {
                document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
            }
        };
        syncThemeColor();

        if (themePref === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            const mq = window.matchMedia('(prefers-color-scheme: dark)');
            mq.addEventListener('change', syncThemeColor);
            return () => mq.removeEventListener('change', syncThemeColor);
        }
        return undefined;
    }, [themePref]);

    useEffect(() => {
        patchSessionSnapshot({ activeAssetFile });
    }, [activeAssetFile]);

    useEffect(() => {
        patchLabsSession({ dockFullscreen: labDockFullscreen });
    }, [labDockFullscreen]);

    useEffect(() => {
        saveLayoutOverride(layoutOverride);
    }, [layoutOverride]);

    useEffect(() => {
        saveRailOverride(railOverride);
    }, [railOverride]);

    useEffect(() => {
        saveShellModePref(shellModePref);
    }, [shellModePref]);

    useEffect(() => {
        const root = document.documentElement;
        root.setAttribute('data-shell-mode', shellMode);
        document.title =
            shellMode === 'desktop'
                ? 'VPW · 远程桌面视图'
                : '手机查看 · VPW';
        return () => {
            root.removeAttribute('data-shell-mode');
        };
    }, [shellMode]);

    useEffect(() => {
        saveLastRoute(route);
        if (route.space === 'survey') {
            setSurveyMounted(true);
        } else if (route.space === 'labs') {
            setLabsMounted(true);
        }
        setRecentModules(pushRecentModule(getRouteRecentEntry(route)));
    }, [route]);

    // 硬件键盘快捷键：⌘K / Ctrl+K 打开全局快搜
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                setQuickSearchOpen((v) => !v);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    const closeAllOverlays = useCallback(() => {
        setShowSettings(false);
        setShowPerfDiagnostics(false);
        setShowPairing(false);
    }, []);

    // 收到 401 时静默降级为 unpaired 并清库，绝不踢出正在进行的现场调研或仿真空间
    const handleAuthRevoked = useCallback(() => {
        purgeAllOfflineSnapshots();
        clearMobileDetailCache();
        clearRemoteSessionState();
        setSnapshots({});
        setDevice(null);
        setAuthReason('当前设备凭证已失效或已在桌面端撤销，请重新扫码配对');
        setPhase('unpaired');
    }, []);

    const loadAllData = useCallback(async () => {
        clearMobileDetailCache();
        setLoadingAssets(true);
        try {
            let nextDevice: MobileDeviceSession;
            let assetList: MobileAssetSummary[];
            let metaMap: MobileAssetMetaMap;
            let nextTags: Record<string, string[]>;
            let facetsPayload: MobileFacetsPayload;
            let groups: MobileFieldGroup[];
            let wsProducts: string[];

            try {
                // 首选单 RTT 聚合端点 `/api/bootstrap`（省 6 个往返 + 共享 gzip 字典）
                const boot = await fetchBootstrap();
                nextDevice = boot.device;
                assetList = boot.assets;
                metaMap = boot.meta;
                nextTags = boot.tags;
                facetsPayload = boot.facets;
                groups = boot.fieldGroups;
                wsProducts = boot.workspace.products;
            } catch (bootErr) {
                if (bootErr instanceof MobileApiError && bootErr.status === 404) {
                    // 兼容旧版桌面端服务：回退 7 路并行只读拉取
                    const [auth, assetsRes, metaRes, tagsRes, facetsRes, groupsRes, wsRes] =
                        await Promise.all([
                            getAuthStatus(),
                            fetchAssets(),
                            fetchAssetMeta(),
                            fetchAssetTags(),
                            fetchAssetFacets(),
                            fetchFieldGroups(),
                            fetchWorkspace(),
                        ]);
                    nextDevice = auth.device;
                    assetList = assetsRes;
                    metaMap = metaRes;
                    nextTags = tagsRes.tags ?? {};
                    facetsPayload = facetsRes;
                    groups = groupsRes;
                    wsProducts = wsRes.products ?? [];
                } else {
                    throw bootErr;
                }
            }

            setDevice(nextDevice);
            setAssets(assetList);
            setMeta(metaMap);
            setTags(nextTags);
            setFacets(facetsPayload);
            setFieldGroups(groups);
            setWorkspaceProducts(wsProducts);

            const assetMap = new Map(assetList.map((a) => [a.fileName, a]));
            const currentSnapshots = loadOfflineSnapshots();
            setActiveAssetFile((prev) =>
                prev && !assetMap.has(prev) && !currentSnapshots[prev] ? null : prev,
            );
            setCompareState((prev) => {
                const { state: pruned, changed } = pruneCompareStateStaleFiles(
                    prev,
                    (fileName) => assetMap.has(fileName) || Boolean(currentSnapshots[fileName]),
                );
                if (changed) {
                    saveCompareState(pruned);
                    return pruned;
                }
                return prev;
            });
            setAuthReason(null);
            setPhase('ready');
        } catch (err) {
            if (err instanceof MobileApiError) {
                if (err.kind === 'auth') {
                    handleAuthRevoked();
                    return;
                }
                if (err.kind === 'paused') {
                    setPhase('paused');
                    return;
                }
                if (err.kind === 'offline') {
                    setPhase('offline');
                    return;
                }
            }
            setPhase('offline');
        } finally {
            setLoadingAssets(false);
        }
    }, [handleAuthRevoked]);

    const loadAnnouncements = useCallback(async () => {
        setAnnouncementsState((prev) => ({ ...prev, loading: true, error: null }));
        try {
            const items = await fetchAnnouncements();
            setAnnouncementsState({ loaded: true, loading: false, items, error: null });
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                handleAuthRevoked();
                return;
            }
            setAnnouncementsState((prev) => ({
                ...prev,
                loaded: true,
                loading: false,
                error: err instanceof Error ? err.message : '加载公告记录失败',
            }));
        }
    }, [handleAuthRevoked]);

    const loadRegulations = useCallback(async () => {
        setRegulationsState((prev) => ({ ...prev, loading: true, error: null }));
        try {
            const payload = await fetchRegulations();
            setRegulationsState({
                loaded: true,
                loading: false,
                configured: payload.configured,
                items: payload.records,
                error: null,
            });
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                handleAuthRevoked();
                return;
            }
            setRegulationsState((prev) => ({
                ...prev,
                loaded: true,
                loading: false,
                error: err instanceof Error ? err.message : '加载法规标准失败',
            }));
        }
    }, [handleAuthRevoked]);

    const ensureKnowledgeLoaded = useCallback(() => {
        if (phase !== 'ready') return;
        if (!announcementsState.loaded && !announcementsState.loading) {
            void loadAnnouncements();
        }
        if (!regulationsState.loaded && !regulationsState.loading) {
            void loadRegulations();
        }
    }, [
        phase,
        announcementsState.loaded,
        announcementsState.loading,
        regulationsState.loaded,
        regulationsState.loading,
        loadAnnouncements,
        loadRegulations,
    ]);

    // 后台静默连接检测：启动永不白屏阻塞任何空间
    useEffect(() => {
        if (initialPairCode) return;
        void loadAllData();
    }, [initialPairCode, loadAllData]);

    const starredSet = useMemo(() => new Set(starred), [starred]);
    const assetsByFile = useMemo(
        () => new Map(assets.map((a) => [a.fileName, a])),
        [assets],
    );
    const resolvedAssets = useMemo(
        () => assets.map((a) => resolveMobileAsset(a, meta, tags, facets)),
        [assets, meta, tags, facets],
    );
    const resolvedByFile = useMemo(
        () => new Map(resolvedAssets.map((r) => [r.asset.fileName, r])),
        [resolvedAssets],
    );

    const workspaceFiles = useMemo(() => {
        if (workspaceProducts.length === 0 || assets.length === 0) return [];
        const byProduct = new Map<string, string>();
        for (const a of assets) {
            if (!byProduct.has(a.productName)) {
                byProduct.set(a.productName, a.fileName);
            }
        }
        const matched: string[] = [];
        for (const name of workspaceProducts) {
            const file = byProduct.get(name) ?? (assetsByFile.has(name) ? name : undefined);
            if (file && !matched.includes(file)) {
                matched.push(file);
            }
            if (matched.length >= MAX_COMPARE_VEHICLES) break;
        }
        return matched;
    }, [workspaceProducts, assets, assetsByFile]);

    const activeCompareGroup = useMemo(
        () => getActiveCompareGroup(compareState),
        [compareState],
    );
    const compareList = activeCompareGroup.files;
    const pinnedCompareFile = activeCompareGroup.pinnedFile;

    const handleSelectAssetFile = useCallback(
        (fileName: string | null) => {
            setActiveAssetFile(fileName);
            if (fileName) {
                const displayName =
                    resolvedByFile.get(fileName)?.displayName ||
                    snapshots[fileName]?.productName ||
                    fileName.replace(/\.json$/i, '');
                setRecentAssets(pushRecentAsset(fileName, displayName));
            }
        },
        [resolvedByFile, snapshots],
    );

    const toggleStar = useCallback((fileName: string) => {
        setStarred((prev) => {
            const exists = prev.includes(fileName);
            const next = exists ? prev.filter((x) => x !== fileName) : [...prev, fileName];
            saveStarred(next);
            return next;
        });
    }, []);

    const toggleCompare = useCallback(
        (fileName: string) => {
            setCompareState((prev) => {
                const active = getActiveCompareGroup(prev);
                if (active.files.includes(fileName)) {
                    const next = updateActiveGroupFiles(prev, (files) => files.filter((x) => x !== fileName));
                    saveCompareState(next);
                    return next;
                }
                if (active.files.length >= MAX_COMPARE_VEHICLES) {
                    notify(`最多同时对比 ${MAX_COMPARE_VEHICLES} 台车`);
                    return prev;
                }
                const next = updateActiveGroupFiles(prev, (files) => [...files, fileName]);
                saveCompareState(next);
                const nextCount = getActiveCompareGroup(next).files.length;
                if (nextCount > COMPARE_SOFT_WARN_THRESHOLD) {
                    notify(
                        `已加入「${active.name}」（${nextCount}/${MAX_COMPARE_VEHICLES}）· 点表头可钉选基准车方便横滚对照`,
                    );
                } else {
                    notify(`已加入对比（${nextCount}/${MAX_COMPARE_VEHICLES}）`);
                }
                return next;
            });
        },
        [notify],
    );

    const batchAddCompare = useCallback(
        (fileNames: string[]) => {
            if (fileNames.length === 0) return;
            setCompareState((prev) => {
                const active = getActiveCompareGroup(prev);
                const existing = new Set(active.files);
                const remaining = MAX_COMPARE_VEHICLES - active.files.length;
                if (remaining <= 0) {
                    notify(`当前组已满 ${MAX_COMPARE_VEHICLES} 台车，可新建对比组继续添加`);
                    return prev;
                }
                const candidates = fileNames.filter((f) => !existing.has(f));
                if (candidates.length === 0) {
                    notify('当前筛选车型均已在对比组中');
                    return prev;
                }
                const toAdd = candidates.slice(0, remaining);
                const next = updateActiveGroupFiles(prev, (files) => [...files, ...toAdd]);
                saveCompareState(next);
                const skipped = candidates.length - toAdd.length;
                if (skipped > 0) {
                    notify(`已按当前排序补满 ${toAdd.length} 台（共 ${MAX_COMPARE_VEHICLES} 台，其余 ${skipped} 台未加入）`);
                } else {
                    notify(`已批量加入 ${toAdd.length} 台至「${active.name}」（共 ${active.files.length + toAdd.length}/${MAX_COMPARE_VEHICLES}）`);
                }
                return next;
            });
        },
        [notify],
    );

    const clearCompare = useCallback(() => {
        setCompareState((prev) => {
            const next = updateActiveGroupFiles(prev, () => []);
            saveCompareState(next);
            return next;
        });
    }, []);

    const handleCreateCompareGroup = useCallback(
        (name?: string) => {
            setCompareState((prev) => {
                const { state: next, created } = createCompareGroupState(prev, name);
                if (!created) {
                    notify(`最多创建 ${MAX_COMPARE_GROUPS} 个对比组`);
                    return prev;
                }
                saveCompareState(next);
                notify(`已新建并切换到「${created.name}」`);
                return next;
            });
        },
        [notify],
    );

    const handleSwitchCompareGroup = useCallback((groupId: string) => {
        setCompareState((prev) => {
            const next = switchCompareGroupState(prev, groupId);
            if (next !== prev) saveCompareState(next);
            return next;
        });
    }, []);

    const handleRenameCompareGroup = useCallback((groupId: string, newName: string) => {
        setCompareState((prev) => {
            const next = renameCompareGroupState(prev, groupId, newName);
            if (next !== prev) saveCompareState(next);
            return next;
        });
    }, []);

    const handleDeleteCompareGroup = useCallback(
        (groupId: string) => {
            setCompareState((prev) => {
                const wasLast = prev.groups.length <= 1;
                const next = deleteCompareGroupState(prev, groupId);
                saveCompareState(next);
                notify(wasLast ? '已清空当前对比组' : '已删除对比组');
                return next;
            });
        },
        [notify],
    );

    const handleTogglePinCompareFile = useCallback(
        (fileName: string) => {
            setCompareState((prev) => {
                const active = getActiveCompareGroup(prev);
                const next = toggleActiveGroupPinnedFile(prev, fileName);
                if (next !== prev) {
                    saveCompareState(next);
                    const pinned = active.pinnedFile !== fileName;
                    notify(pinned ? '已设为基准车' : '已取消基准车');
                }
                return next;
            });
        },
        [notify],
    );

    const applyWorkspaceCompare = useCallback(() => {
        if (workspaceFiles.length < 2) return;
        setCompareState((prev) => {
            const next = updateActiveGroupFiles(prev, () => workspaceFiles);
            saveCompareState(next);
            return next;
        });
        setActiveAssetFile(null);
        closeAllOverlays();
        setRoute((prev) => ({ ...prev, space: 'lookup', lookupView: 'compare' }));
        notify(`已载入桌面工作集（${workspaceFiles.length} 台车）`);
    }, [workspaceFiles, closeAllOverlays, notify]);

    const handleSaveSnapshot = useCallback(
        (fileName: string, productName: string, detail: MobileAssetDetail) => {
            const res = saveOfflineSnapshot(fileName, productName, detail);
            setSnapshots(res.snapshots);
            notify(res.ok ? '已保存只读离线快照' : (res.reason ?? '保存失败'));
        },
        [notify],
    );

    const handleRemoveSnapshot = useCallback(
        (fileName: string) => {
            const next = removeOfflineSnapshot(fileName);
            setSnapshots(next);
            notify('已移除离线快照');
        },
        [notify],
    );

    const handleToggleOfflineEnabled = useCallback(
        (enabled: boolean) => {
            saveOfflineEnabled(enabled);
            setOfflineEnabled(enabled);
            setSnapshots(enabled ? loadOfflineSnapshots() : {});
            notify(enabled ? '已开启离线快照' : '已关闭并清空离线快照');
        },
        [notify],
    );

    const handlePurgeAllSnapshots = useCallback(() => {
        purgeAllOfflineSnapshots();
        setSnapshots({});
        notify('已清空本地离线快照');
    }, [notify]);

    const selectSpace = useCallback(
        (space: MobileSpace) => {
            closeAllOverlays();
            setRoute((prev) => ({ ...prev, space }));
        },
        [closeAllOverlays],
    );

    const selectLookupView = useCallback(
        (lookupView: LookupSubView) => {
            closeAllOverlays();
            if (lookupView !== 'assets') {
                setActiveAssetFile(null);
            }
            if (lookupView === 'announcements' || lookupView === 'regulations') {
                setKnowledgeMounted(true);
            }
            setRoute((prev) => ({ ...prev, space: 'lookup', lookupView }));
        },
        [closeAllOverlays],
    );

    const selectLab = useCallback(
        (labId: MobileLabId) => {
            closeAllOverlays();
            setLabDockFullscreen(false);
            setRoute((prev) => ({ ...prev, space: 'labs', activeLab: labId }));
        },
        [closeAllOverlays],
    );

    const selectRecent = useCallback(
        (entry: RecentModuleEntry) => {
            closeAllOverlays();
            if (entry.lookupView === 'announcements' || entry.lookupView === 'regulations') {
                setKnowledgeMounted(true);
            }
            setRoute((prev) => ({
                space: entry.space,
                lookupView: entry.lookupView ?? prev.lookupView,
                activeLab: entry.labId ?? prev.activeLab,
            }));
        },
        [closeAllOverlays],
    );

    const handleSendAssetToLab = useCallback(
        (labId: MobileLabId, fileName: string, productName: string, detail: MobileAssetDetail) => {
            closeAllOverlays();
            setLabsMounted(true);
            setRoute((prev) => ({ ...prev, space: 'labs', activeLab: labId }));
            void import('./labs/mobileAssetBridge').then(async ({ dispatchMobileAssetToLab }) => {
                const res = await dispatchMobileAssetToLab(labId, fileName, productName, detail);
                // 货箱、月台在实际消费参数后已有成功提示，避免两端同时遮挡画布。
                if (res?.matchedCount && (res.cargoBox || res.dockFit)) return;
                const label = getLabMeta(labId).shortName;
                notify(
                    res && res.matchedCount > 0
                        ? `已将「${productName}」送入${label}（匹配 ${res.matchedCount} 项）`
                        : `已打开${label}，未匹配到专属参数`,
                );
            });
        },
        [closeAllOverlays, notify],
    );

    const handleSendSubjectToDockFit = useCallback(
        (project: SurveyManifestV1, subject: SurveySubject) => {
            closeAllOverlays();
            setLabsMounted(true);
            setRoute((prev) => ({ ...prev, space: 'labs', activeLab: 'dock-fit' }));
            void Promise.all([
                import('./labs/surveyDockBridge'),
                import('../store/vehicleStore'),
            ]).then(([{ extractDockFitTransferFromSurveySubject }, { useVehicleStore }]) => {
                const res = extractDockFitTransferFromSurveySubject(project, subject);
                useVehicleStore.getState().setPendingDockFitTransfer(res.payload);
                notify(
                    res.matchedCount > 0
                        ? `已将「${subject.name}」${res.matchedCount} 项实测尺寸送入月台适配`
                        : `已打开月台适配并带入「${subject.name}」（暂无可识别实测值）`,
                );
            });
        },
        [closeAllOverlays, notify],
    );

    const handleOpenSwitcher = useCallback(() => setSwitcherOpen(true), []);
    const handleOpenQuickSearch = useCallback(() => setQuickSearchOpen(true), []);
    const handleOpenPairingOverlay = useCallback(() => setShowPairing(true), []);
    const handleRefreshAll = useCallback(() => void loadAllData(), [loadAllData]);
    const handleRefreshAnnouncements = useCallback(() => void loadAnnouncements(), [loadAnnouncements]);
    const handleRefreshRegulations = useCallback(() => void loadRegulations(), [loadRegulations]);

    const switcherTrigger = useMemo(
        () => (
            <ModuleSwitcherTrigger
                route={route}
                isSplit={viewport.isSplit}
                phase={phase}
                open={switcherOpen}
                compact={route.space === 'survey' || route.space === 'labs'}
                onOpen={handleOpenSwitcher}
            />
        ),
        [route, viewport.isSplit, phase, switcherOpen, handleOpenSwitcher],
    );

    const handleChangeLabLayoutPref = useCallback(
        (next: 'canvas' | 'params' | 'split' | 'result') => {
            setLabLayoutPref(next);
            patchLabsSession({ layoutPref: next });
        },
        [],
    );

    const resolvedLabLayoutPref: 'canvas' | 'params' | 'split' | 'result' =
        labLayoutPref ?? (viewport.tier === 'expanded' ? 'split' : 'canvas');
    const narrowLabLayout =
        resolvedLabLayoutPref === 'result' &&
        route.activeLab === 'designer' &&
        viewport.tier === 'medium'
            ? 'result'
            : resolvedLabLayoutPref === 'params'
                ? 'params'
                : 'canvas';
    const effectiveLabLayout =
        viewport.tier === 'expanded'
            ? resolvedLabLayoutPref === 'canvas'
                ? 'canvas'
                : 'split'
            : narrowLabLayout;
    const labLayoutToggleLabel =
        viewport.tier === 'expanded'
            ? effectiveLabLayout === 'canvas'
                ? '展开双栏'
                : '专注画布'
            : effectiveLabLayout === 'params'
                ? '看画布'
                : '调参数';
    const labResultToggleLabel = effectiveLabLayout === 'result' ? '看画布' : '看指标';

    const snapshotCount = Object.keys(snapshots).length;
    const settingsConnectionState =
        phase === 'ready'
            ? 'online'
            : phase === 'paused'
                ? 'paused'
                : phase === 'unpaired'
                    ? 'unpaired'
                    : 'offline';

    const hasFullOverlay = showPairing || showSettings || showPerfDiagnostics;

    const quickSearchOverlay = quickSearchOpen ? (
        <React.Suspense fallback={null}>
            <GlobalQuickSearch
                open={quickSearchOpen}
                resolvedAssets={resolvedAssets}
                announcements={announcementsState.items}
                regulations={regulationsState.items}
                starred={starredSet}
                compareList={compareList}
                recentAssets={recentAssets}
                knowledgeLoading={announcementsState.loading || regulationsState.loading}
                onEnsureKnowledgeLoaded={ensureKnowledgeLoaded}
                onClose={() => setQuickSearchOpen(false)}
                onToggleCompare={toggleCompare}
                onSelectAsset={(fileName) => {
                    closeAllOverlays();
                    handleSelectAssetFile(fileName);
                    setRoute((prev) => ({ ...prev, space: 'lookup', lookupView: 'assets' }));
                }}
                onSelectAnnouncement={(item) => {
                    closeAllOverlays();
                    setKnowledgeMounted(true);
                    setFocusAnnouncementKey(item.jsonFile || item.announceNo);
                    setRoute((prev) => ({ ...prev, space: 'lookup', lookupView: 'announcements' }));
                }}
                onSelectRegulation={(reg) => {
                    closeAllOverlays();
                    setKnowledgeMounted(true);
                    setFocusRegulationKey(`${reg.standardNo}::${reg.year ?? ''}`);
                    setRoute((prev) => ({ ...prev, space: 'lookup', lookupView: 'regulations' }));
                }}
                onSelectLab={selectLab}
            />
        </React.Suspense>
    ) : null;

    if (isDesktopShell) {
        return (
            <>
                <React.Suspense
                    fallback={
                        <div className="m-center-screen">
                            <div className="m-empty">正在加载桌面完整视图…</div>
                        </div>
                    }
                >
                    <DesktopShell
                        route={route}
                        phase={phase}
                        device={device}
                        authReason={authReason}
                        initialPairCode={initialPairCode}
                        assets={assets}
                        resolvedAssets={resolvedAssets}
                        resolvedByFile={resolvedByFile}
                        meta={meta}
                        tags={tags}
                        fieldGroups={fieldGroups}
                        starred={starredSet}
                        compareList={compareList}
                        compareGroups={compareState.groups}
                        activeCompareGroupId={compareState.activeGroupId}
                        pinnedCompareFile={pinnedCompareFile}
                        recentAssets={recentAssets}
                        workspaceFiles={workspaceFiles}
                        offlineSnapshots={snapshots}
                        offlineEnabled={offlineEnabled}
                        loadingAssets={loadingAssets}
                        activeAssetFile={activeAssetFile}
                        knowledgeMounted={knowledgeMounted}
                        surveyMounted={surveyMounted}
                        labsMounted={labsMounted}
                        announcementsState={announcementsState}
                        regulationsState={regulationsState}
                        focusAnnouncementKey={focusAnnouncementKey}
                        focusRegulationKey={focusRegulationKey}
                        recordingStatus={recordingStatus}
                        showPairing={showPairing}
                        showSettings={showSettings}
                        showPerfDiagnostics={showPerfDiagnostics}
                        themePref={themePref}
                        layoutOverride={layoutOverride}
                        shellModePref={shellModePref}
                        labsCacheStatus={labsCacheStatus}
                        labsPreloading={labsPreloading}
                        labsPreloadProgress={labsPreloadProgress}
                        remoteVersion={remoteVersion}
                        hasNewBuild={hasNewBuild}
                        checkingUpdate={checkingUpdate}
                        storageHealth={storageHealth}
                        onSelectSpace={selectSpace}
                        onSelectLookupView={selectLookupView}
                        onSelectLab={selectLab}
                        onOpenQuickSearch={() => setQuickSearchOpen(true)}
                        onRefreshAssets={() => void loadAllData()}
                        onRefreshAnnouncements={() => void loadAnnouncements()}
                        onRefreshRegulations={() => void loadRegulations()}
                        onSelectAssetFile={handleSelectAssetFile}
                        onToggleStar={toggleStar}
                        onToggleCompare={toggleCompare}
                        onBatchAddCompare={batchAddCompare}
                        onClearCompare={clearCompare}
                        onCreateCompareGroup={handleCreateCompareGroup}
                        onSwitchCompareGroup={handleSwitchCompareGroup}
                        onRenameCompareGroup={handleRenameCompareGroup}
                        onDeleteCompareGroup={handleDeleteCompareGroup}
                        onTogglePinCompareFile={handleTogglePinCompareFile}
                        onApplyWorkspaceCompare={applyWorkspaceCompare}
                        onSaveSnapshot={handleSaveSnapshot}
                        onRemoveSnapshot={handleRemoveSnapshot}
                        onPurgeAllSnapshots={handlePurgeAllSnapshots}
                        onToggleOfflineEnabled={handleToggleOfflineEnabled}
                        onSendToLab={handleSendAssetToLab}
                        onSendSubjectToDockFit={handleSendSubjectToDockFit}
                        onRecorderStatus={setRecordingStatus}
                        onChangeTheme={setThemePref}
                        onChangeLayoutOverride={setLayoutOverride}
                        onChangeShellModePref={setShellModePref}
                        onPreloadAllLabs={handlePreloadAllLabs}
                        onClearLabsCache={handleClearLabsCache}
                        onCheckUpdate={handleCheckUpdate}
                        onRequestPersistStorage={handleRequestPersistStorage}
                        onForceRefresh={handleForceRefresh}
                        onOpenPairing={() => {
                            setShowSettings(false);
                            setShowPerfDiagnostics(false);
                            setShowPairing(true);
                        }}
                        onClosePairing={() => setShowPairing(false)}
                        onPaired={() => {
                            setAuthReason(null);
                            setShowPairing(false);
                            setPhase('checking');
                            void loadAllData();
                        }}
                        onOpenSettings={() => {
                            setShowPerfDiagnostics(false);
                            setShowPairing(false);
                            setShowSettings(true);
                        }}
                        onCloseSettings={() => setShowSettings(false)}
                        onOpenPerfDiagnostics={() => {
                            setShowSettings(false);
                            setShowPairing(false);
                            setShowPerfDiagnostics(true);
                        }}
                        onClosePerfDiagnostics={() => setShowPerfDiagnostics(false)}
                        onAuthRevoked={handleAuthRevoked}
                        onNotify={notify}
                    />
                </React.Suspense>
                {quickSearchOverlay}
                <MobileToastHost ref={toastRef} />
            </>
        );
    }

    return (
        <>
        {!hasFullOverlay && (
            <SpaceRail
                active={route.space}
                phase={phase}
                hasNewBuild={hasNewBuild}
                onSelect={space => {
                    if (space === route.space) setSwitcherOpen(true);
                    else selectSpace(space);
                }}
                onSettings={() => setShowSettings(true)}
                onOpenQuickSearch={handleOpenQuickSearch}
                labContext={
                    route.space === 'labs'
                        ? {
                              activeLabLabel: getLabMeta(route.activeLab).shortName,
                              showImport: LAB_IMPORT_ENABLED.has(route.activeLab),
                              showFullscreen: route.activeLab === 'dock-fit',
                              isFullscreen: route.activeLab === 'dock-fit' && labDockFullscreen,
                              showLayoutToggle: LAB_LAYOUT_TOGGLE_ENABLED.has(route.activeLab),
                              layoutToggleLabel: labLayoutToggleLabel,
                              layoutToggleActive:
                                  viewport.tier === 'expanded'
                                      ? effectiveLabLayout === 'canvas'
                                      : effectiveLabLayout === 'params',
                              showResultToggle: route.activeLab === 'designer' && viewport.tier === 'medium',
                              resultToggleLabel: labResultToggleLabel,
                              resultToggleActive: effectiveLabLayout === 'result',
                              onOpenSwitcher: () => setSwitcherOpen(true),
                              onOpenImport: () => setLabImportOpen(true),
                              onToggleFullscreen: () => setLabDockFullscreen((v) => !v),
                              onToggleLayout: () => {
                                  if (viewport.tier === 'expanded') {
                                      handleChangeLabLayoutPref(effectiveLabLayout === 'canvas' ? 'split' : 'canvas');
                                  } else {
                                      handleChangeLabLayoutPref(effectiveLabLayout === 'params' ? 'canvas' : 'params');
                                  }
                              },
                              onToggleResult: () => {
                                  handleChangeLabLayoutPref(effectiveLabLayout === 'result' ? 'canvas' : 'result');
                              },
                          }
                        : null
                }
            />
        )}
        <div className="m-app m-app-no-tab" data-space={hasFullOverlay ? undefined : route.space}>
            {route.space !== 'survey' && !hasFullOverlay && (
                <RecordingReturn status={recordingStatus} onReturn={() => selectSpace('survey')} />
            )}
            {hasNewBuild && (
                <div className="m-update-banner" role="status">
                    <span>
                        {remoteVersion && isNewerRemoteBuild(MOBILE_BUILD_ID, remoteVersion)
                            ? `发现新版 ${remoteVersion.buildId}（当前 ${MOBILE_BUILD_ID}）`
                            : '发现新版本，建议刷新以使用最新界面'}
                    </span>
                    <button
                        type="button"
                        className="m-btn m-btn-sm m-btn-primary m-strip-btn"
                        onClick={handleForceRefresh}
                    >
                        立即更新
                    </button>
                </div>
            )}
            {/* 空间 1：查数与资料（主视口隐藏时保留内部筛选与滚动现场） */}
            <div
                className="m-space-pane"
                style={{ display: !hasFullOverlay && route.space === 'lookup' ? 'flex' : 'none' }}
            >
                <LookupWorkspace
                    switcherTrigger={viewport.hasRail ? null : switcherTrigger}
                    hasRightRail={viewport.hasRail}
                    lookupView={route.lookupView}
                    isSplit={viewport.isSplit}
                    phase={phase}
                    resolvedAssets={resolvedAssets}
                    resolvedByFile={resolvedByFile}
                    meta={meta}
                    tags={tags}
                    fieldGroups={fieldGroups}
                    starred={starredSet}
                    compareList={compareList}
                    compareGroups={compareState.groups}
                    activeCompareGroupId={compareState.activeGroupId}
                    pinnedCompareFile={pinnedCompareFile}
                    recentAssets={recentAssets}
                    workspaceFiles={workspaceFiles}
                    offlineSnapshots={snapshots}
                    offlineEnabled={offlineEnabled}
                    loadingAssets={loadingAssets}
                    activeAssetFile={activeAssetFile}
                    knowledgeMounted={knowledgeMounted}
                    announcementsState={announcementsState}
                    regulationsState={regulationsState}
                    focusAnnouncementKey={focusAnnouncementKey}
                    focusRegulationKey={focusRegulationKey}
                    onChangeLookupView={selectLookupView}
                    onOpenQuickSearch={handleOpenQuickSearch}
                    onRefreshAssets={handleRefreshAll}
                    onRefreshAnnouncements={handleRefreshAnnouncements}
                    onRefreshRegulations={handleRefreshRegulations}
                    onOpenPairing={handleOpenPairingOverlay}
                    onSelectAssetFile={handleSelectAssetFile}
                    onToggleStar={toggleStar}
                    onToggleCompare={toggleCompare}
                    onBatchAddCompare={batchAddCompare}
                    onClearCompare={clearCompare}
                    onCreateCompareGroup={handleCreateCompareGroup}
                    onSwitchCompareGroup={handleSwitchCompareGroup}
                    onRenameCompareGroup={handleRenameCompareGroup}
                    onDeleteCompareGroup={handleDeleteCompareGroup}
                    onTogglePinCompareFile={handleTogglePinCompareFile}
                    onApplyWorkspaceCompare={applyWorkspaceCompare}
                    onSaveSnapshot={handleSaveSnapshot}
                    onRemoveSnapshot={handleRemoveSnapshot}
                    onSendToLab={handleSendAssetToLab}
                    onAuthRevoked={handleAuthRevoked}
                    onNotify={notify}
                />
            </div>

            {/* 空间 2：现场调研（首次进入才懒加载 chunk，之后保活） */}
            {surveyMounted && (
                <div
                    className="m-space-pane"
                    style={{ display: !hasFullOverlay && route.space === 'survey' ? 'flex' : 'none' }}
                >
                    <React.Suspense
                        fallback={
                            <div className="m-center-screen">
                                <div className="m-empty">正在加载现场调研…</div>
                            </div>
                        }
                    >
                        <FieldSurveyView
                            onRecorderStatus={setRecordingStatus}
                            switcherTrigger={viewport.hasRail ? null : switcherTrigger}
                            onSendSubjectToDockFit={handleSendSubjectToDockFit}
                            onNotify={notify}
                        />
                    </React.Suspense>
                </div>
            )}

            {/* 空间 3：仿真与工程（首次进入才懒加载 antd/three/实验室，之后保活） */}
            {labsMounted && (
                <div
                    className="m-space-pane"
                    style={{ display: !hasFullOverlay && route.space === 'labs' ? 'flex' : 'none' }}
                >
                    <React.Suspense
                        fallback={
                            <div className="m-center-screen">
                                <div className="m-empty">正在加载仿真工作台…</div>
                            </div>
                        }
                    >
                        <MobileLabHost
                            activeLab={route.activeLab}
                            hostActive={!hasFullOverlay && route.space === 'labs'}
                            tier={viewport.tier}
                            themePref={themePref}
                            switcherTrigger={switcherTrigger}
                            hasRightRail={viewport.hasRail}
                            dockFullscreen={labDockFullscreen}
                            onDockFullscreenChange={setLabDockFullscreen}
                            importOpen={labImportOpen}
                            onImportOpenChange={setLabImportOpen}
                            layoutPref={resolvedLabLayoutPref}
                            onChangeLayoutPref={handleChangeLabLayoutPref}
                            resolvedAssets={resolvedAssets}
                            offlineSnapshots={snapshots}
                            onSelectLab={selectLab}
                            onSelectSpace={selectSpace}
                            onAuthRevoked={handleAuthRevoked}
                            onNotify={notify}
                        />
                    </React.Suspense>
                </div>
            )}

            {/* 全屏覆层：配对 / 设置与离线 / 性能诊断 */}
            {showPairing && (
                <div className="m-space-pane" style={{ display: 'flex' }}>
                    <PairingView
                        initialCode={initialPairCode}
                        reasonMessage={authReason}
                        onBack={() => setShowPairing(false)}
                        onPaired={() => {
                            setAuthReason(null);
                            setShowPairing(false);
                            setPhase('checking');
                            void loadAllData();
                        }}
                    />
                </div>
            )}

            {!showPairing && showPerfDiagnostics && (
                <div className="m-space-pane" style={{ display: 'flex' }}>
                    <React.Suspense
                        fallback={
                            <div className="m-center-screen">
                                <div className="m-empty">正在加载性能诊断…</div>
                            </div>
                        }
                    >
                        <PerfDiagnosticsView
                            assets={assets}
                            onBack={() => setShowPerfDiagnostics(false)}
                            onAuthRevoked={handleAuthRevoked}
                            onNotify={notify}
                        />
                    </React.Suspense>
                </div>
            )}

            {!showPairing && !showPerfDiagnostics && showSettings && (
                <div className="m-space-pane" style={{ display: 'flex' }}>
                    <React.Suspense
                        fallback={
                            <div className="m-center-screen">
                                <div className="m-empty">正在加载设置…</div>
                            </div>
                        }
                    >
                        <SettingsView
                            device={device}
                            connectionState={settingsConnectionState}
                            themePref={themePref}
                            layoutOverride={layoutOverride}
                            railOverride={railOverride}
                            shellModePref={shellModePref}
                            offlineEnabled={offlineEnabled}
                            snapshots={snapshots}
                            labsCacheStatus={labsCacheStatus}
                            labsPreloading={labsPreloading}
                            labsPreloadProgress={labsPreloadProgress}
                            remoteVersion={remoteVersion}
                            hasNewBuild={hasNewBuild}
                            checkingUpdate={checkingUpdate}
                            storageHealth={storageHealth}
                            onBack={() => setShowSettings(false)}
                            onChangeTheme={setThemePref}
                            onChangeLayoutOverride={setLayoutOverride}
                            onChangeRailOverride={setRailOverride}
                            onChangeShellModePref={setShellModePref}
                            onToggleOfflineEnabled={handleToggleOfflineEnabled}
                            onOpenSnapshot={(snap) => {
                                setShowSettings(false);
                                handleSelectAssetFile(snap.fileName);
                                setRoute((prev) => ({ ...prev, space: 'lookup', lookupView: 'assets' }));
                            }}
                            onRemoveSnapshot={handleRemoveSnapshot}
                            onPurgeAllSnapshots={handlePurgeAllSnapshots}
                            onPreloadAllLabs={handlePreloadAllLabs}
                            onClearLabsCache={handleClearLabsCache}
                            onCheckUpdate={handleCheckUpdate}
                            onRequestPersistStorage={handleRequestPersistStorage}
                            onForceRefresh={handleForceRefresh}
                            onReconnect={() => void loadAllData()}
                            onOpenPairing={() => {
                                setShowSettings(false);
                                setShowPairing(true);
                            }}
                            onOpenPerfDiagnostics={() => {
                                setShowSettings(false);
                                setShowPairing(false);
                                setShowPerfDiagnostics(true);
                            }}
                        />
                    </React.Suspense>
                </div>
            )}

            {/* 左上角模块切换弹层 */}
            <ModuleSwitcherSheet
                open={switcherOpen}
                route={route}
                isSplit={viewport.isSplit}
                phase={phase}
                recentModules={recentModules}
                compareCount={compareList.length}
                snapshotCount={snapshotCount}
                themePref={themePref}
                layoutOverride={layoutOverride}
                labsCacheStatus={labsCacheStatus}
                labsPreloading={labsPreloading}
                labsPreloadProgress={labsPreloadProgress}
                remoteVersion={remoteVersion}
                hasNewBuild={hasNewBuild}
                onClose={() => setSwitcherOpen(false)}
                onSelectSpace={selectSpace}
                onSelectRecent={selectRecent}
                onSelectLab={selectLab}
                onChangeTheme={setThemePref}
                onChangeLayoutOverride={setLayoutOverride}
                onPreloadAllLabs={handlePreloadAllLabs}
                onForceRefresh={handleForceRefresh}
                onReconnect={() => void loadAllData()}
                onOpenPairing={() => setShowPairing(true)}
                onOpenSettings={() => {
                    setShowPerfDiagnostics(false);
                    setShowPairing(false);
                    setShowSettings(true);
                }}
                onOpenPerfDiagnostics={() => {
                    setShowSettings(false);
                    setShowPairing(false);
                    setShowPerfDiagnostics(true);
                }}
            />

            {/* 跨三域全局快搜 */}
            {quickSearchOverlay}

            <MobileToastHost ref={toastRef} />
        </div>
        </>
    );
};

export default App;
