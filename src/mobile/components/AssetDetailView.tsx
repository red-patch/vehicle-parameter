import React, { useEffect, useMemo, useState } from 'react';
import { fetchAssetDetail, MobileApiError } from '../api';
import { formatParamValue } from '../compareReport';
import { formatSnapshotClock } from '../storage';
import type { MobileAssetDetail, MobileAssetParam, MobileAssetSummary, OfflineSnapshot } from '../types';

interface AssetDetailViewProps {
    fileName: string;
    summary?: MobileAssetSummary;
    isStarred: boolean;
    inCompare: boolean;
    offlineEnabled: boolean;
    snapshot?: OfflineSnapshot;
    onBack: () => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onSaveSnapshot: (fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const AssetDetailView: React.FC<AssetDetailViewProps> = ({
    fileName,
    summary,
    isStarred,
    inCompare,
    offlineEnabled,
    snapshot,
    onBack,
    onToggleStar,
    onToggleCompare,
    onSaveSnapshot,
    onRemoveSnapshot,
    onAuthRevoked,
    onNotify,
}) => {
    const [loadState, setLoadState] = useState<{
        file: string;
        detail: MobileAssetDetail | null;
        fromOffline: boolean;
        loading: boolean;
        error: string | null;
    }>(() => ({
        file: fileName,
        detail: snapshot?.detail ?? null,
        fromOffline: false,
        loading: true,
        error: null,
    }));
    const [query, setQuery] = useState('');
    const [hideEmpty, setHideEmpty] = useState(true);
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

    useEffect(() => {
        let cancelled = false;
        const run = async () => {
            setLoadState((prev) => ({
                file: fileName,
                detail: prev.file === fileName ? prev.detail : (snapshot?.detail ?? null),
                fromOffline: false,
                loading: true,
                error: null,
            }));
            try {
                const data = await fetchAssetDetail(fileName);
                if (cancelled) return;
                setLoadState({
                    file: fileName,
                    detail: data,
                    fromOffline: false,
                    loading: false,
                    error: null,
                });
            } catch (err) {
                if (cancelled) return;
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    onAuthRevoked();
                    return;
                }
                if (snapshot) {
                    setLoadState({
                        file: fileName,
                        detail: snapshot.detail,
                        fromOffline: true,
                        loading: false,
                        error: null,
                    });
                    return;
                }
                setLoadState({
                    file: fileName,
                    detail: null,
                    fromOffline: false,
                    loading: false,
                    error: err instanceof Error ? err.message : '加载车型参数失败',
                });
            }
        };
        void run();

        return () => {
            cancelled = true;
        };
    }, [fileName, snapshot, onAuthRevoked]);

    const { detail, fromOffline, loading, error } = loadState;

    const productName = detail?.productName || summary?.productName || snapshot?.productName || fileName.replace(/\.json$/i, '');

    const grouped = useMemo(() => {
        const params = detail?.parameters ?? [];
        const q = query.trim().toLowerCase();
        const groups = new Map<string, MobileAssetParam[]>();

        for (const p of params) {
            const val = formatParamValue(p.value);
            if (hideEmpty && !val) continue;
            const name = (p.name || '').trim();
            const group = (p.group || '基本参数').trim() || '基本参数';
            if (q && !name.toLowerCase().includes(q) && !val.toLowerCase().includes(q) && !group.toLowerCase().includes(q)) {
                continue;
            }
            const list = groups.get(group);
            if (list) list.push(p);
            else groups.set(group, [p]);
        }
        return [...groups.entries()];
    }, [detail, query, hideEmpty]);

    const copyValue = async (name: string, value: string) => {
        if (!value) return;
        try {
            await navigator.clipboard.writeText(value);
            onNotify(`已复制「${name}」`);
        } catch {
            onNotify('复制失败，请长按文本复制');
        }
    };

    return (
        <div>
            <header className="m-header">
                <div className="m-header-row" style={{ marginBottom: 8 }}>
                    <button type="button" className="m-btn m-btn-sm" onClick={onBack}>
                        ← 返回
                    </button>
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className={`m-icon-btn ${isStarred ? 'm-icon-btn-active' : ''}`}
                            onClick={() => onToggleStar(fileName)}
                        >
                            {isStarred ? '★ 已收藏' : '☆ 收藏'}
                        </button>
                        <button
                            type="button"
                            className={`m-btn m-btn-sm ${inCompare ? 'm-btn-primary' : ''}`}
                            onClick={() => onToggleCompare(fileName)}
                        >
                            {inCompare ? '✓ 已选对比' : '+ 对比'}
                        </button>
                    </div>
                </div>

                <h1 className="m-title" style={{ whiteSpace: 'normal', fontSize: 16 }}>
                    {productName}
                </h1>
                <div className="m-subtitle" style={{ marginTop: 4 }}>
                    {detail ? `共 ${detail.parameters.length} 项参数` : '加载中…'}
                    {detail?.updatedAt ? ` · 更新于 ${detail.updatedAt.slice(0, 10)}` : ''}
                </div>

                {offlineEnabled && detail && !fromOffline && (
                    <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className="m-subtitle">
                            {snapshot
                                ? `已存离线快照 · ${formatSnapshotClock(snapshot.savedAtMs)}`
                                : '可为此重点车保留只读离线快照'}
                        </span>
                        {snapshot ? (
                            <button
                                type="button"
                                className="m-btn m-btn-sm"
                                onClick={() => onRemoveSnapshot(fileName)}
                            >
                                移除离线
                            </button>
                        ) : (
                            <button
                                type="button"
                                className="m-btn m-btn-sm"
                                onClick={() => onSaveSnapshot(fileName, productName, detail)}
                            >
                                离线保留
                            </button>
                        )}
                    </div>
                )}

                <div className="m-search-box" style={{ marginTop: 8 }}>
                    <input
                        className="m-input"
                        placeholder="搜索参数名或参数值…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                    />
                    {query && (
                        <button
                            type="button"
                            className="m-search-clear"
                            aria-label="清空搜索"
                            onClick={() => setQuery('')}
                        >
                            ×
                        </button>
                    )}
                </div>

                <div className="m-chips">
                    <button
                        type="button"
                        className={`m-chip ${hideEmpty ? 'm-chip-active' : ''}`}
                        onClick={() => setHideEmpty((v) => !v)}
                    >
                        {hideEmpty ? '✓ 已隐藏空值' : '显示全部含空值'}
                    </button>
                    <span className="m-chip">点击任意参数值可复制</span>
                </div>
            </header>

            {fromOffline && snapshot && (
                <div className="m-banner">
                    <span>当前处于离线快照（只读）· 同步于 {formatSnapshotClock(snapshot.savedAtMs)}</span>
                </div>
            )}

            <main className="m-content">
                {loading && !detail ? (
                    <div className="m-empty">正在拉取车型参数详情…</div>
                ) : error ? (
                    <div className="m-empty">
                        <div className="m-error-box" style={{ maxWidth: 340, margin: '0 auto' }}>
                            {error}
                        </div>
                    </div>
                ) : grouped.length === 0 ? (
                    <div className="m-empty">没有匹配的参数项。</div>
                ) : (
                    grouped.map(([group, items]) => {
                        const isCollapsed = Boolean(collapsed[group]);
                        return (
                            <section key={group} className="m-group-box">
                                <button
                                    type="button"
                                    className="m-group-header"
                                    onClick={() =>
                                        setCollapsed((prev) => ({ ...prev, [group]: !prev[group] }))
                                    }
                                >
                                    <span>{group}</span>
                                    <span className="m-subtitle">
                                        {items.length} 项 {isCollapsed ? '▸' : '▾'}
                                    </span>
                                </button>
                                {!isCollapsed &&
                                    items.map((p, idx) => {
                                        const val = formatParamValue(p.value);
                                        return (
                                            <div key={p.id || `${group}-${p.name}-${idx}`} className="m-param-row">
                                                <div className="m-param-name">{p.name}</div>
                                                <button
                                                    type="button"
                                                    className={`m-param-val ${val ? '' : 'm-param-empty'}`}
                                                    onClick={() => void copyValue(p.name, val)}
                                                >
                                                    {val || '—'}
                                                </button>
                                            </div>
                                        );
                                    })}
                            </section>
                        );
                    })
                )}
            </main>
        </div>
    );
};

export default AssetDetailView;
