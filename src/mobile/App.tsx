import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    fetchAssetFacets,
    fetchAssetMeta,
    fetchAssets,
    fetchAssetTags,
    fetchFieldGroups,
    fetchWorkspace,
    getAuthStatus,
    MobileApiError,
} from './api';
import { pruneStaleCompareList, resolveMobileAsset } from './assetHelpers';
import {
    formatSnapshotClock,
    loadCompareQueue,
    loadOfflineEnabled,
    loadOfflineSnapshots,
    loadStarred,
    loadThemePref,
    MAX_COMPARE_VEHICLES,
    purgeAllOfflineSnapshots,
    removeOfflineSnapshot,
    saveCompareQueue,
    saveOfflineEnabled,
    saveOfflineSnapshot,
    saveStarred,
    saveThemePref,
    type MobileThemePref,
} from './storage';
import type {
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetSummary,
    MobileDeviceSession,
    MobileFacetsPayload,
    MobileFieldGroup,
    OfflineSnapshot,
} from './types';
import PairingView from './components/PairingView';
import AssetListView from './components/AssetListView';
import AssetDetailView from './components/AssetDetailView';
import CompareView from './components/CompareView';
import KnowledgeHubView from './components/KnowledgeHubView';
import PerfDiagnosticsView from './components/PerfDiagnosticsView';
import SettingsView from './components/SettingsView';
import { IconAssets, IconCompare, IconLibrary, IconSettings, IconSurvey } from './components/Icons';

const FieldSurveyView = React.lazy(() => import('./components/FieldSurveyView'));

type TabKey = 'assets' | 'compare' | 'library' | 'survey' | 'settings';
type AuthPhase = 'checking' | 'unpaired' | 'ready' | 'offline' | 'paused';

function readInitialPairCode(): string | null {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('pair');
    return code && code.trim() ? code.trim().toUpperCase() : null;
}

const App: React.FC = () => {
    const [initialPairCode] = useState<string | null>(() => readInitialPairCode());
    const [phase, setPhase] = useState<AuthPhase>(initialPairCode ? 'unpaired' : 'checking');
    const [authReason, setAuthReason] = useState<string | null>(null);
    const [device, setDevice] = useState<MobileDeviceSession | null>(null);

    const [tab, setTab] = useState<TabKey>('assets');
    const [activeFile, setActiveFile] = useState<string | null>(null);
    const [showPerfDiagnostics, setShowPerfDiagnostics] = useState(false);

    const [assets, setAssets] = useState<MobileAssetSummary[]>([]);
    const [meta, setMeta] = useState<MobileAssetMetaMap>({});
    const [tags, setTags] = useState<Record<string, string[]>>({});
    const [facets, setFacets] = useState<MobileFacetsPayload>({});
    const [fieldGroups, setFieldGroups] = useState<MobileFieldGroup[]>([]);
    const [workspaceProducts, setWorkspaceProducts] = useState<string[]>([]);
    const [loadingAssets, setLoadingAssets] = useState(false);

    const [starred, setStarred] = useState<string[]>(() => loadStarred());
    const [compareList, setCompareList] = useState<string[]>(() => loadCompareQueue());
    const [themePref, setThemePref] = useState<MobileThemePref>(() => loadThemePref());
    const [offlineEnabled, setOfflineEnabled] = useState<boolean>(() => loadOfflineEnabled());
    const [snapshots, setSnapshots] = useState<Record<string, OfflineSnapshot>>(() =>
        loadOfflineSnapshots(),
    );

    const [toast, setToast] = useState<string | null>(null);

    const notify = useCallback((msg: string) => {
        setToast(msg);
    }, []);

    useEffect(() => {
        if (!toast) return;
        const t = window.setTimeout(() => setToast(null), 2200);
        return () => window.clearTimeout(t);
    }, [toast]);

    useEffect(() => {
        const root = document.documentElement;
        if (themePref === 'system') {
            root.removeAttribute('data-theme');
        } else {
            root.setAttribute('data-theme', themePref);
        }
        saveThemePref(themePref);
    }, [themePref]);

    const handleAuthRevoked = useCallback(() => {
        purgeAllOfflineSnapshots();
        setSnapshots({});
        setDevice(null);
        setActiveFile(null);
        setShowPerfDiagnostics(false);
        setAuthReason('当前设备凭证已失效或已在桌面端撤销，请重新扫码配对');
        setPhase('unpaired');
    }, []);

    const loadAllData = useCallback(async () => {
        setLoadingAssets(true);
        try {
            const auth = await getAuthStatus();
            setDevice(auth.device);
            const [assetList, metaMap, tagsPayload, facetsPayload, groups, workspace] = await Promise.all([
                fetchAssets(),
                fetchAssetMeta(),
                fetchAssetTags(),
                fetchAssetFacets(),
                fetchFieldGroups(),
                fetchWorkspace(),
            ]);
            setAssets(assetList);
            setMeta(metaMap);
            setTags(tagsPayload.tags ?? {});
            setFacets(facetsPayload);
            setFieldGroups(groups);
            setWorkspaceProducts(workspace.products ?? []);

            // 自动清理本地对比队列中已被桌面端迁移/归档且无离线快照的旧文件名
            const assetMap = new Map(assetList.map((a) => [a.fileName, a]));
            const currentSnapshots = loadOfflineSnapshots();
            setCompareList((prev) => {
                const pruned = pruneStaleCompareList(prev, assetMap, currentSnapshots);
                if (pruned.length !== prev.length) {
                    saveCompareQueue(pruned);
                    return pruned;
                }
                return prev;
            });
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

    // 将桌面当前工作集车型名映射到资产库文件名，供一键对比直达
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
            setCompareList((prev) => {
                if (prev.includes(fileName)) {
                    const next = prev.filter((x) => x !== fileName);
                    saveCompareQueue(next);
                    return next;
                }
                if (prev.length >= MAX_COMPARE_VEHICLES) {
                    notify(`最多同时对比 ${MAX_COMPARE_VEHICLES} 台车`);
                    return prev;
                }
                const next = [...prev, fileName];
                saveCompareQueue(next);
                notify(`已加入对比（${next.length}/${MAX_COMPARE_VEHICLES}）`);
                return next;
            });
        },
        [notify],
    );

    const clearCompare = useCallback(() => {
        setCompareList([]);
        saveCompareQueue([]);
    }, []);

    const applyWorkspaceCompare = useCallback(() => {
        if (workspaceFiles.length < 2) return;
        setCompareList(workspaceFiles);
        saveCompareQueue(workspaceFiles);
        setActiveFile(null);
        setShowPerfDiagnostics(false);
        setTab('compare');
        notify(`已载入桌面工作集（${workspaceFiles.length} 台车）`);
    }, [workspaceFiles, notify]);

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

    const renderTabBar = (activeTabKey: TabKey | null) => (
        <nav className="m-tabbar" aria-label="移动端主导航">
            <button
                type="button"
                className={`m-tab-btn ${activeTabKey === 'assets' ? 'm-tab-btn-active' : ''}`}
                onClick={() => {
                    setActiveFile(null);
                    setShowPerfDiagnostics(false);
                    setTab('assets');
                }}
            >
                <span className="m-tab-icon">
                    <IconAssets size={20} />
                </span>
                <span>车型</span>
            </button>
            <button
                type="button"
                className={`m-tab-btn ${activeTabKey === 'compare' ? 'm-tab-btn-active' : ''}`}
                onClick={() => {
                    setActiveFile(null);
                    setShowPerfDiagnostics(false);
                    setTab('compare');
                }}
            >
                <span className="m-tab-icon">
                    <IconCompare size={20} />
                </span>
                <span>对比</span>
                {compareList.length > 0 && <span className="m-badge">{compareList.length}</span>}
            </button>
            <button
                type="button"
                className={`m-tab-btn ${activeTabKey === 'library' ? 'm-tab-btn-active' : ''}`}
                onClick={() => {
                    setActiveFile(null);
                    setShowPerfDiagnostics(false);
                    setTab('library');
                }}
            >
                <span className="m-tab-icon">
                    <IconLibrary size={20} />
                </span>
                <span>资料库</span>
            </button>
            <button
                type="button"
                className={`m-tab-btn ${activeTabKey === 'survey' ? 'm-tab-btn-active' : ''}`}
                onClick={() => {
                    setActiveFile(null);
                    setShowPerfDiagnostics(false);
                    setTab('survey');
                }}
            >
                <span className="m-tab-icon">
                    <IconSurvey size={20} />
                </span>
                <span>调研</span>
            </button>
            <button
                type="button"
                className={`m-tab-btn ${activeTabKey === 'settings' ? 'm-tab-btn-active' : ''}`}
                onClick={() => {
                    setActiveFile(null);
                    setShowPerfDiagnostics(false);
                    setTab('settings');
                }}
            >
                <span className="m-tab-icon">
                    <IconSettings size={20} />
                </span>
                <span>我的</span>
            </button>
        </nav>
    );

    // 「调研」Tab 永远免配对、断网直进，不受 checking / unpaired / offline 阻断
    if (tab === 'survey' && !activeFile && !showPerfDiagnostics) {
        return (
            <div className="m-app">
                <React.Suspense fallback={<div className="m-center-screen"><div className="m-empty">正在加载现场调研…</div></div>}>
                    <FieldSurveyView onNotify={notify} />
                </React.Suspense>
                {renderTabBar('survey')}
                {toast && <div className="m-toast">{toast}</div>}
            </div>
        );
    }

    if (phase === 'checking') {
        return (
            <div className="m-app">
                <div className="m-center-screen" style={{ flexDirection: 'column', gap: 12 }}>
                    <div className="m-empty" style={{ padding: 0 }}>正在连接整车产品工作台…</div>
                    <button
                        type="button"
                        className="m-btn m-btn-soft"
                        onClick={() => setTab('survey')}
                    >
                        先进入离线现场调研
                    </button>
                </div>
                {renderTabBar(tab)}
                {toast && <div className="m-toast">{toast}</div>}
            </div>
        );
    }

    if (phase === 'unpaired') {
        return (
            <div className="m-app">
                <PairingView
                    initialCode={initialPairCode}
                    reasonMessage={authReason}
                    onPaired={() => {
                        setAuthReason(null);
                        setPhase('checking');
                        void loadAllData();
                    }}
                />
                {renderTabBar(tab)}
                {toast && <div className="m-toast">{toast}</div>}
            </div>
        );
    }

    const snapshotList = Object.values(snapshots).sort((a, b) => b.savedAtMs - a.savedAtMs);

    if ((phase === 'offline' || phase === 'paused') && !activeFile && !showPerfDiagnostics && tab === 'assets') {
        return (
            <div className="m-app">
                <header className="m-header">
                    <h1 className="m-title">整车产品工作台 VPW</h1>
                    <div className="m-subtitle">
                        {phase === 'paused' ? '桌面端已暂停对外开放' : '电脑端当前未在线'}
                    </div>
                </header>
                <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <section className="m-card" style={{ textAlign: 'center', padding: '26px 16px' }}>
                        <div style={{ fontSize: "var(--fs-section)", fontWeight: 600, marginBottom: 6 }}>
                            {phase === 'paused' ? '手机访问已暂停' : '电脑端暂未在线'}
                        </div>
                        <p className="m-subtitle" style={{ margin: '0 0 16px' }}>
                            {phase === 'paused'
                                ? '请在电脑端顶栏「手机已暂停」或设置中重新开启对手机开放。'
                                : '请确认电脑处于唤醒状态且 VPW 已运行，然后点击下方重试。'}
                        </p>
                        <button
                            type="button"
                            className="m-btn m-btn-primary"
                            onClick={() => void loadAllData()}
                        >
                            重新连接
                        </button>
                    </section>

                    {offlineEnabled && snapshotList.length > 0 && (
                        <section className="m-card">
                            <div style={{ fontWeight: 600, marginBottom: 4 }}>
                                本地离线快照（只读 · {snapshotList.length} 台）
                            </div>
                            <div className="m-subtitle" style={{ marginBottom: 10 }}>
                                电脑离线期间仍可查阅以下已保存的收藏车型参数：
                            </div>
                            <div className="m-asset-list">
                                {snapshotList.map((snap) => (
                                    <button
                                        key={snap.fileName}
                                        type="button"
                                        className="m-asset-card"
                                        style={{ textAlign: 'left' }}
                                        onClick={() => setActiveFile(snap.fileName)}
                                    >
                                        <div style={{ fontWeight: 600 }}>{snap.productName}</div>
                                        <div className="m-subtitle">
                                            离线快照 · 同步于 {formatSnapshotClock(snap.savedAtMs)}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}
                </main>
                {renderTabBar('assets')}
                {toast && <div className="m-toast">{toast}</div>}
            </div>
        );
    }

    const showCompareDock = !activeFile && !showPerfDiagnostics && tab === 'assets' && compareList.length >= 2;

    return (
        <div className={`m-app ${showCompareDock ? 'm-app-has-dock' : ''}`}>
            {showPerfDiagnostics ? (
                <PerfDiagnosticsView
                    assets={assets}
                    onBack={() => setShowPerfDiagnostics(false)}
                    onAuthRevoked={handleAuthRevoked}
                    onNotify={notify}
                />
            ) : activeFile ? (
                <AssetDetailView
                    fileName={activeFile}
                    resolved={resolvedByFile.get(activeFile)}
                    fieldGroups={fieldGroups}
                    isStarred={starredSet.has(activeFile)}
                    inCompare={compareList.includes(activeFile)}
                    offlineEnabled={offlineEnabled}
                    snapshot={snapshots[activeFile]}
                    onBack={() => setActiveFile(null)}
                    onToggleStar={toggleStar}
                    onToggleCompare={toggleCompare}
                    onSaveSnapshot={handleSaveSnapshot}
                    onRemoveSnapshot={handleRemoveSnapshot}
                    onAuthRevoked={handleAuthRevoked}
                    onNotify={notify}
                />
            ) : tab === 'assets' ? (
                <AssetListView
                    resolvedAssets={resolvedAssets}
                    meta={meta}
                    tags={tags}
                    starred={starredSet}
                    compareList={compareList}
                    workspaceFiles={workspaceFiles}
                    offlineSnapshots={snapshots}
                    loading={loadingAssets}
                    onRefresh={() => void loadAllData()}
                    onOpenDetail={(asset) => setActiveFile(asset.fileName)}
                    onToggleStar={toggleStar}
                    onToggleCompare={toggleCompare}
                    onClearCompare={clearCompare}
                    onGoCompare={() => setTab('compare')}
                    onApplyWorkspaceCompare={applyWorkspaceCompare}
                />
            ) : tab === 'compare' ? (
                <CompareView
                    compareList={compareList}
                    resolvedByFile={resolvedByFile}
                    fieldGroups={fieldGroups}
                    offlineSnapshots={snapshots}
                    onRemoveFromCompare={toggleCompare}
                    onClearCompare={clearCompare}
                    onGoAssets={() => setTab('assets')}
                    onAuthRevoked={handleAuthRevoked}
                    onNotify={notify}
                />
            ) : tab === 'library' ? (
                <KnowledgeHubView
                    resolvedAssets={resolvedAssets}
                    meta={meta}
                    compareList={compareList}
                    onOpenAsset={(asset) => setActiveFile(asset.fileName)}
                    onToggleCompare={toggleCompare}
                    onAuthRevoked={handleAuthRevoked}
                    onNotify={notify}
                />
            ) : (
                <SettingsView
                    device={device}
                    connectionState={phase === 'ready' ? 'online' : phase === 'paused' ? 'paused' : 'offline'}
                    themePref={themePref}
                    offlineEnabled={offlineEnabled}
                    snapshots={snapshots}
                    onChangeTheme={setThemePref}
                    onToggleOfflineEnabled={handleToggleOfflineEnabled}
                    onOpenSnapshot={(snap) => setActiveFile(snap.fileName)}
                    onRemoveSnapshot={handleRemoveSnapshot}
                    onPurgeAllSnapshots={handlePurgeAllSnapshots}
                    onReconnect={() => void loadAllData()}
                    onOpenPerfDiagnostics={() => setShowPerfDiagnostics(true)}
                />
            )}

            {renderTabBar(activeFile || showPerfDiagnostics ? null : tab)}

            {toast && <div className="m-toast">{toast}</div>}
        </div>
    );
};

export default App;
