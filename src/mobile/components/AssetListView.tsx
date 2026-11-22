import React, { useMemo, useState } from 'react';
import { MAX_COMPARE_VEHICLES } from '../storage';
import type { MobileAssetMetaMap, MobileAssetSummary, OfflineSnapshot } from '../types';

interface AssetListViewProps {
    assets: MobileAssetSummary[];
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    starred: Set<string>;
    compareList: string[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    loading: boolean;
    onRefresh: () => void;
    onOpenDetail: (asset: MobileAssetSummary) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
}

const PAGE_STEP = 40;

function formatShortDate(iso: string | null): string {
    if (!iso) return '—';
    return iso.slice(0, 10);
}

const AssetListView: React.FC<AssetListViewProps> = ({
    assets,
    meta,
    tags,
    starred,
    compareList,
    offlineSnapshots,
    loading,
    onRefresh,
    onOpenDetail,
    onToggleStar,
    onToggleCompare,
}) => {
    const [query, setQuery] = useState('');
    const [onlyStarred, setOnlyStarred] = useState(false);
    const [includeSuperseded, setIncludeSuperseded] = useState(false);
    const [mfrFilter, setMfrFilter] = useState<string>('');
    const [sortBy, setSortBy] = useState<'updated' | 'name'>('updated');
    const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

    const topManufacturers = useMemo(() => {
        const counts = new Map<string, number>();
        for (const item of assets) {
            const mfr = item.manufacturerRaw?.trim();
            if (!mfr) continue;
            counts.set(mfr, (counts.get(mfr) ?? 0) + 1);
        }
        return [...counts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 8)
            .map(([name]) => name);
    }, [assets]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = assets.filter((item) => {
            const st = meta[item.fileName]?.status;
            if (!includeSuperseded && (st === 'superseded' || st === 'deprecated')) {
                return false;
            }
            if (onlyStarred && !starred.has(item.fileName)) {
                return false;
            }
            if (mfrFilter && item.manufacturerRaw?.trim() !== mfrFilter) {
                return false;
            }
            if (!q) return true;
            const itemTags = tags[item.fileName] ?? [];
            const hay = [
                item.productName,
                item.vehicleModel ?? '',
                item.manufacturerRaw ?? '',
                item.batteryBrandRaw ?? '',
                item.capacityRaw ?? '',
                ...item.announceNos,
                ...itemTags,
            ]
                .join(' ')
                .toLowerCase();
            return hay.includes(q);
        });

        return [...list].sort((a, b) => {
            if (sortBy === 'name') {
                return a.productName.localeCompare(b.productName, 'zh-CN');
            }
            const ta = a.updatedAt ?? '';
            const tb = b.updatedAt ?? '';
            return tb.localeCompare(ta) || a.productName.localeCompare(b.productName, 'zh-CN');
        });
    }, [assets, meta, tags, starred, query, onlyStarred, includeSuperseded, mfrFilter, sortBy]);

    const displayed = filtered.slice(0, visibleCount);
    const compareSet = useMemo(() => new Set(compareList), [compareList]);

    return (
        <div>
            <header className="m-header">
                <div className="m-header-row" style={{ marginBottom: 8 }}>
                    <div style={{ minWidth: 0 }}>
                        <h1 className="m-title">车型资产</h1>
                        <div className="m-subtitle">
                            显示 {filtered.length} / {assets.length} 款
                            {compareList.length > 0 ? ` · 已选对比 ${compareList.length}/${MAX_COMPARE_VEHICLES}` : ''}
                        </div>
                    </div>
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className="m-btn m-btn-sm"
                            onClick={() => setSortBy((prev) => (prev === 'updated' ? 'name' : 'updated'))}
                        >
                            {sortBy === 'updated' ? '按更新' : '按名称'}
                        </button>
                        <button type="button" className="m-btn m-btn-sm" disabled={loading} onClick={onRefresh}>
                            {loading ? '刷新中' : '刷新'}
                        </button>
                    </div>
                </div>

                <div className="m-search-box">
                    <input
                        className="m-input"
                        placeholder="搜索车型名、型号、公告号、主机厂或标签…"
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setVisibleCount(PAGE_STEP);
                        }}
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
                        className={`m-chip ${onlyStarred ? 'm-chip-active' : ''}`}
                        onClick={() => {
                            setOnlyStarred((v) => !v);
                            setVisibleCount(PAGE_STEP);
                        }}
                    >
                        ★ 仅看收藏 ({starred.size})
                    </button>
                    <button
                        type="button"
                        className={`m-chip ${includeSuperseded ? 'm-chip-active' : ''}`}
                        onClick={() => {
                            setIncludeSuperseded((v) => !v);
                            setVisibleCount(PAGE_STEP);
                        }}
                    >
                        含历史版本
                    </button>
                    {topManufacturers.map((mfr) => (
                        <button
                            key={mfr}
                            type="button"
                            className={`m-chip ${mfrFilter === mfr ? 'm-chip-active' : ''}`}
                            onClick={() => {
                                setMfrFilter((prev) => (prev === mfr ? '' : mfr));
                                setVisibleCount(PAGE_STEP);
                            }}
                        >
                            {mfr}
                        </button>
                    ))}
                </div>
            </header>

            <main className="m-content">
                {loading && assets.length === 0 ? (
                    <div className="m-empty">正在加载车型资产目录…</div>
                ) : displayed.length === 0 ? (
                    <div className="m-empty">
                        没有符合当前条件的车型。
                        {(query || onlyStarred || mfrFilter) && (
                            <div style={{ marginTop: 10 }}>
                                <button
                                    type="button"
                                    className="m-btn m-btn-sm"
                                    onClick={() => {
                                        setQuery('');
                                        setOnlyStarred(false);
                                        setMfrFilter('');
                                    }}
                                >
                                    重置筛选
                                </button>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="m-asset-list">
                        {displayed.map((item) => {
                            const isStar = starred.has(item.fileName);
                            const inCompare = compareSet.has(item.fileName);
                            const hasSnap = Boolean(offlineSnapshots[item.fileName]);
                            const pct = item.totalParams > 0
                                ? Math.round((item.filledParams / item.totalParams) * 100)
                                : 0;
                            const status = meta[item.fileName]?.status;
                            return (
                                <article key={item.fileName} className="m-asset-card">
                                    <div className="m-asset-card-top">
                                        <button
                                            type="button"
                                            className="m-asset-name"
                                            onClick={() => onOpenDetail(item)}
                                        >
                                            {item.productName}
                                        </button>
                                        <button
                                            type="button"
                                            className={`m-icon-btn ${isStar ? 'm-icon-btn-active' : ''}`}
                                            aria-label={isStar ? '取消收藏' : '收藏车型'}
                                            onClick={() => onToggleStar(item.fileName)}
                                        >
                                            {isStar ? '★' : '☆'}
                                        </button>
                                    </div>

                                    <div className="m-asset-meta">
                                        {item.vehicleModel && <span className="m-pill">{item.vehicleModel}</span>}
                                        {item.manufacturerRaw && <span className="m-pill">{item.manufacturerRaw}</span>}
                                        {item.capacityRaw && <span className="m-pill m-pill-brand">{item.capacityRaw}</span>}
                                        {item.announceNos[0] && <span className="m-pill">公告 {item.announceNos[0]}</span>}
                                        {hasSnap && <span className="m-pill m-pill-warn">已存离线</span>}
                                        {(status === 'superseded' || status === 'deprecated') && (
                                            <span className="m-pill m-pill-warn">历史版本</span>
                                        )}
                                    </div>

                                    <div className="m-asset-footer">
                                        <span>
                                            参数 {item.filledParams}/{item.totalParams}（{pct}%）· {formatShortDate(item.updatedAt)}
                                        </span>
                                        <div className="m-actions-row">
                                            <button
                                                type="button"
                                                className={`m-btn m-btn-sm ${inCompare ? 'm-btn-primary' : ''}`}
                                                onClick={() => onToggleCompare(item.fileName)}
                                            >
                                                {inCompare ? '✓ 已选对比' : '+ 对比'}
                                            </button>
                                            <button
                                                type="button"
                                                className="m-btn m-btn-sm"
                                                onClick={() => onOpenDetail(item)}
                                            >
                                                详情
                                            </button>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}

                        {visibleCount < filtered.length && (
                            <button
                                type="button"
                                className="m-btn m-btn-block"
                                onClick={() => setVisibleCount((n) => n + PAGE_STEP)}
                            >
                                加载更多（剩余 {filtered.length - visibleCount} 款）
                            </button>
                        )}
                    </div>
                )}
            </main>
        </div>
    );
};

export default AssetListView;
