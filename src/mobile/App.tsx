import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    fetchAssetMeta,
    fetchAssets,
    fetchAssetTags,
    getAuthStatus,
    MobileApiError,
} from './api';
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
    OfflineSnapshot,
} from './types';
import PairingView from './components/PairingView';
import AssetListView from './components/AssetListView';
import AssetDetailView from './components/AssetDetailView';
import CompareView from './components/CompareView';
import SettingsView from './components/SettingsView';

type TabKey = 'assets' | 'compare' | 'settings';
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

    const [assets, setAssets] = useState<MobileAssetSummary[]>([]);
    const [meta, setMeta] = useState<MobileAssetMetaMap>({});
    const [tags, setTags] = useState<Record<string, string[]>>({});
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
        // 桌面撤销本设备：立即清空本地只读快照，回到配对页
        purgeAllOfflineSnapshots();
        setSnapshots({});
        setDevice(null);
        setActiveFile(null);
        setAuthReason('当前设备凭证已失效或已在桌面端撤销，请重新扫码配对');
        setPhase('unpaired');
    }, []);

    const loadAllData = useCallback(async () => {
        setLoadingAssets(true);
        try {
            const auth = await getAuthStatus();
            setDevice(auth.device);
            const [assetList, metaMap, tagsPayload] = await Promise.all([
                fetchAssets(),
                fetchAssetMeta(),
                fetchAssetTags(),
            ]);
            setAssets(assetList);
            setMeta(metaMap);
            setTags(tagsPayload.tags ?? {});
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

    const toggleStar = useCallback(
        (fileName: string) => {
            setStarred((prev) => {
                const exists = prev.includes(fileName);
                const next = exists ? prev.filter((x) => x !== fileName) : [...prev, fileName];
                saveStarred(next);
                return next;
            });
        },
        [],
    );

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
            notify(enabled ? '已开启收藏车型离线只读快照' : '已关闭并清空本地离线快照');
        },
        [notify],
    );

    const handlePurgeAllSnapshots = useCallback(() => {
        purgeAllOfflineSnapshots();
        setSnapshots({});
        notify('已清空全部本地离线快照');
    }, [notify]);

    if (phase === 'checking') {
        return (
            <div className="m-app-no-tab">
                <div className="m-center-screen">
                    <div className="m-empty">正在连接整车产品工作台…</div>
                </div>
            </div>
        );
    }

    if (phase === 'unpaired') {
        return (
            <PairingView
                initialCode={initialPairCode}
                reasonMessage={authReason}
                onPaired={() => {
                    setAuthReason(null);
                    setPhase('checking');
                    void loadAllData();
                }}
            />
        );
    }

    const snapshotList = Object.values(snapshots).sort((a, b) => b.savedAtMs - a.savedAtMs);

    // 离线 / 暂停态：渲染优雅中文引导 + 已显式保存的收藏快照入口（ADR-0004）
    if ((phase === 'offline' || phase === 'paused') && !activeFile && tab === 'assets') {
        return (
            <div className="m-app">
                <header className="m-header">
                    <h1 className="m-title">整车产品工作台 VPW</h1>
                    <div className="m-subtitle">
                        {phase === 'paused' ? '桌面端已暂停对外开放' : '电脑端当前未在线'}
                    </div>
                </header>
                <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <section className="m-card" style={{ textAlign: 'center', padding: '24px 16px' }}>
                        <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>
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
                <nav className="m-tabbar" aria-label="移动端主导航">
                    <button
                        type="button"
                        className="m-tab-btn m-tab-btn-active"
                        onClick={() => setTab('assets')}
                    >
                        <span className="m-tab-icon">◫</span>
                        <span>车型资产</span>
                    </button>
                    <button
                        type="button"
                        className="m-tab-btn"
                        onClick={() => setTab('compare')}
                    >
                        <span className="m-tab-icon">⇄</span>
                        <span>对比</span>
                        {compareList.length > 0 && <span className="m-badge">{compareList.length}</span>}
                    </button>
                    <button
                        type="button"
                        className="m-tab-btn"
                        onClick={() => setTab('settings')}
                    >
                        <span className="m-tab-icon">⚙</span>
                        <span>我的</span>
                    </button>
                </nav>
                {toast && <div className="m-toast">{toast}</div>}
            </div>
        );
    }

    return (
        <div className="m-app">
            {activeFile ? (
                <AssetDetailView
                    fileName={activeFile}
                    summary={assetsByFile.get(activeFile)}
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
                    assets={assets}
                    meta={meta}
                    tags={tags}
                    starred={starredSet}
                    compareList={compareList}
                    offlineSnapshots={snapshots}
                    loading={loadingAssets}
                    onRefresh={() => void loadAllData()}
                    onOpenDetail={(asset) => setActiveFile(asset.fileName)}
                    onToggleStar={toggleStar}
                    onToggleCompare={toggleCompare}
                />
            ) : tab === 'compare' ? (
                <CompareView
                    compareList={compareList}
                    assetsByFile={assetsByFile}
                    offlineSnapshots={snapshots}
                    onRemoveFromCompare={toggleCompare}
                    onClearCompare={() => {
                        setCompareList([]);
                        saveCompareQueue([]);
                    }}
                    onGoAssets={() => setTab('assets')}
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
                />
            )}

            <nav className="m-tabbar" aria-label="移动端主导航">
                <button
                    type="button"
                    className={`m-tab-btn ${!activeFile && tab === 'assets' ? 'm-tab-btn-active' : ''}`}
                    onClick={() => {
                        setActiveFile(null);
                        setTab('assets');
                    }}
                >
                    <span className="m-tab-icon">◫</span>
                    <span>车型资产</span>
                </button>
                <button
                    type="button"
                    className={`m-tab-btn ${!activeFile && tab === 'compare' ? 'm-tab-btn-active' : ''}`}
                    onClick={() => {
                        setActiveFile(null);
                        setTab('compare');
                    }}
                >
                    <span className="m-tab-icon">⇄</span>
                    <span>对比</span>
                    {compareList.length > 0 && <span className="m-badge">{compareList.length}</span>}
                </button>
                <button
                    type="button"
                    className={`m-tab-btn ${!activeFile && tab === 'settings' ? 'm-tab-btn-active' : ''}`}
                    onClick={() => {
                        setActiveFile(null);
                        setTab('settings');
                    }}
                >
                    <span className="m-tab-icon">⚙</span>
                    <span>我的</span>
                </button>
            </nav>

            {toast && <div className="m-toast">{toast}</div>}
        </div>
    );
};

export default App;
