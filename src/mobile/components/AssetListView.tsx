import React, { useMemo, useState } from 'react';
import { MAX_COMPARE_VEHICLES } from '../storage';
import type { MobileAssetMetaMap, MobileAssetSummary, OfflineSnapshot } from '../types';
import {
    IconCheck,
    IconClose,
    IconPlus,
    IconRefresh,
    IconSearch,
    IconSort,
    IconStar,
} from './Icons';

interface AssetListViewProps {
    assets: MobileAssetSummary[];
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    starred: Set<string>;
    compareList: string[];
    workspaceFiles: string[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    loading: boolean;
    onRefresh: () => void;
    onOpenDetail: (asset: MobileAssetSummary) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onClearCompare: () => void;
    onGoCompare: () => void;
    onApplyWorkspaceCompare: () => void;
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
    workspaceFiles,
    offlineSnapshots,
    loading,
    onRefresh,
    onOpenDetail,
    onToggleStar,
    onToggleCompare,
    onClearCompare,
    onGoCompare,
    onApplyWorkspaceCompare,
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
                <div className="m-header-row" style={{ marginBottom: 10 }}>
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
                            <IconSort size={14} />
                            <span>{sortBy === 'updated' ? '最新' : '名称'}</span>
                        </button>
                        <button
                            type="button"
                            className="m-icon-btn"
                            aria-label="刷新资产列表"
                            disabled={loading}
                            onClick={onRefresh}
                        >
                            <IconRefresh size={16} />
                        </button>
                    </div>
                </div>

                <div className="m-search-box">
                    <span className="m-search-icon">
                        <IconSearch size={16} />
                    </span>
                    <input
                        className="m-input m-search-input"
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
                            <IconClose size={12} />
                        </button>
                    )}
                </div>

                <div className="m-chips-wrap">
                    <div className="m-chips">
                        <button
                            type="button"
                            className={`m-chip ${onlyStarred ? 'm-chip-active' : ''}`}
                            onClick={() => {
                                setOnlyStarred((v) => !v);
                                setVisibleCount(PAGE_STEP);
                            }}
                        >
                            <IconStar size={14} filled={onlyStarred} />
                            <span>收藏 ({starred.size})</span>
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
                                <span className="m-chip-label">{mfr}</span>
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            <main className="m-content">
                {workspaceFiles.length >= 2 && (
                    <div className="m-workspace-bar" role="region" aria-label="桌面端当前工作集">
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>
                                桌面当前工作集（{workspaceFiles.length} 台车）
                            </div>
                            <div className="m-subtitle">与电脑端已选车型同步，免重复查找</div>
                        </div>
                        <button
                            type="button"
                            className="m-btn m-btn-sm m-btn-primary"
                            onClick={onApplyWorkspaceCompare}
                        >
                            一键对比 →
                        </button>
                    </div>
                )}

                {loading && assets.length === 0 ? (
                    <div className="m-empty">正在加载车型资产目录…</div>
                ) : displayed.length === 0 ? (
                    <div className="m-empty">
                        没有符合当前条件的车型。
                        {(query || onlyStarred || mfrFilter) && (
                            <div style={{ marginTop: 12 }}>
                                <button
                                    type="button"
                                    className="m-btn m-btn-soft"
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
                            const itemTags = tags[item.fileName] ?? [];
                            const pct = item.totalParams > 0
                                ? Math.round((item.filledParams / item.totalParams) * 100)
                                : 0;
                            const status = meta[item.fileName]?.status;
                            return (
                                <article
                                    key={item.fileName}
                                    className={`m-asset-card ${inCompare ? 'm-asset-card-selected' : ''}`}
                                >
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
                                            className={`m-icon-btn ${isStar ? 'm-icon-btn-star' : ''}`}
                                            aria-label={isStar ? '取消收藏' : '收藏车型'}
                                            onClick={() => onToggleStar(item.fileName)}
                                        >
                                            <IconStar size={17} filled={isStar} />
                                        </button>
                                    </div>

                                    <div className="m-asset-meta">
                                        {item.capacityRaw && (
                                            <span className="m-pill m-pill-brand">{item.capacityRaw}</span>
                                        )}
                                        {item.manufacturerRaw && (
                                            <span className="m-pill">{item.manufacturerRaw}</span>
                                        )}
                                        {item.announceNos[0] && (
                                            <span className="m-pill">公告 {item.announceNos[0]}</span>
                                        )}
                                        {itemTags.slice(0, 2).map((t) => (
                                            <span key={t} className="m-pill m-pill-brand">{t}</span>
                                        ))}
                                        {hasSnap && <span className="m-pill m-pill-warn">已存离线</span>}
                                        {(status === 'superseded' || status === 'deprecated') && (
                                            <span className="m-pill m-pill-warn">历史版本</span>
                                        )}
                                    </div>

                                    <div className="m-asset-footer">
                                        <div className="m-progress-wrap">
                                            <span className="m-progress-track" aria-hidden="true">
                                                <span className="m-progress-bar" style={{ width: `${pct}%` }} />
                                            </span>
                                            <span style={{ whiteSpace: 'nowrap' }}>
                                                {pct}% · {formatShortDate(item.updatedAt)}
                                            </span>
                                        </div>
                                        <div className="m-actions-row">
                                            <button
                                                type="button"
                                                className={`m-btn m-btn-sm ${inCompare ? 'm-btn-primary' : ''}`}
                                                onClick={() => onToggleCompare(item.fileName)}
                                            >
                                                {inCompare ? <IconCheck size={14} /> : <IconPlus size={14} />}
                                                <span>{inCompare ? '已选对比' : '对比'}</span>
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

            {compareList.length >= 2 && (
                <div className="m-compare-dock" role="region" aria-label="快捷对比栏">
                    <div style={{ fontSize: 13, fontWeight: 500 }}>
                        已选 {compareList.length} 台车参与对比
                    </div>
                    <div className="m-actions-row">
                        <button type="button" className="m-dock-clear" onClick={onClearCompare}>
                            清空
                        </button>
                        <button type="button" className="m-dock-btn" onClick={onGoCompare}>
                            立即对比 →
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AssetListView;
