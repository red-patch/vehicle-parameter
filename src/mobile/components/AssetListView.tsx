import React, { useMemo, useState } from 'react';
import { MAX_COMPARE_VEHICLES } from '../storage';
import { compactMobileCompareLabel, type ResolvedMobileAsset } from '../assetHelpers';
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
    resolvedAssets: ResolvedMobileAsset[];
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

const PAGE_STEP = 50;

type SortMode = 'updated' | 'name' | 'completeness';

const SORT_LABELS: Record<SortMode, string> = {
    updated: '最新',
    name: '名称',
    completeness: '完整度',
};

const NEXT_SORT: Record<SortMode, SortMode> = {
    updated: 'completeness',
    completeness: 'name',
    name: 'updated',
};

const AssetListView: React.FC<AssetListViewProps> = ({
    resolvedAssets,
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
    const [onlyKeyVehicle, setOnlyKeyVehicle] = useState(false);
    const [includeSuperseded, setIncludeSuperseded] = useState(false);
    const [familyFilter, setFamilyFilter] = useState<string>('');
    const [mfrFilter, setMfrFilter] = useState<string>('');
    const [batteryFilter, setBatteryFilter] = useState<string>('');
    const [levelFilter, setLevelFilter] = useState<string>('');
    const [filterPanelOpen, setFilterPanelOpen] = useState(false);
    const [sortBy, setSortBy] = useState<SortMode>('updated');
    const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

    // 仅当库里仍存在未迁移的旧历史/废弃平铺文件时才露出「含旧版」开关
    const legacyCount = useMemo(() => {
        let count = 0;
        for (const r of resolvedAssets) {
            const st = meta[r.asset.fileName]?.status;
            if (st === 'superseded' || st === 'deprecated') count++;
        }
        return count;
    }, [resolvedAssets, meta]);

    const liveAssets = useMemo(
        () =>
            resolvedAssets.filter((r) => {
                const st = meta[r.asset.fileName]?.status;
                return st !== 'superseded' && st !== 'deprecated';
            }),
        [resolvedAssets, meta],
    );

    const keyVehicleCount = useMemo(
        () => liveAssets.filter((r) => r.isKeyVehicle).length,
        [liveAssets],
    );

    // 高频客观筛选维度选项（均基于桌面端归一后的受控属性）
    const { topFamilies, topManufacturers, topBatteries, admissionLevels } = useMemo(() => {
        const famCounts = new Map<string, number>();
        const mfrCounts = new Map<string, number>();
        const batCounts = new Map<string, number>();
        const levelSet = new Set<string>();

        for (const r of liveAssets) {
            if (r.vehicleFamily) famCounts.set(r.vehicleFamily, (famCounts.get(r.vehicleFamily) ?? 0) + 1);
            if (r.manufacturer) mfrCounts.set(r.manufacturer, (mfrCounts.get(r.manufacturer) ?? 0) + 1);
            if (r.batteryBrand) batCounts.set(r.batteryBrand, (batCounts.get(r.batteryBrand) ?? 0) + 1);
            if (r.admissionLevel) levelSet.add(r.admissionLevel);
        }

        const sortDesc = (m: Map<string, number>, limit: number) =>
            [...m.entries()]
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
                .slice(0, limit);

        const levelOrder = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅲ1', 'Ⅲ2', 'Ⅲ3', 'Ⅳ'];
        const sortedLevels = [...levelSet].sort((a, b) => {
            const ia = levelOrder.indexOf(a);
            const ib = levelOrder.indexOf(b);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b, 'zh-CN');
        });

        return {
            topFamilies: sortDesc(famCounts, 10),
            topManufacturers: sortDesc(mfrCounts, 12).map(([name]) => name),
            topBatteries: sortDesc(batCounts, 10).map(([name]) => name),
            admissionLevels: sortedLevels,
        };
    }, [liveAssets]);

    const extraFilterCount = (mfrFilter ? 1 : 0) + (batteryFilter ? 1 : 0) + (levelFilter ? 1 : 0);
    const hasAnyFilter = Boolean(
        query.trim() || onlyStarred || onlyKeyVehicle || familyFilter || extraFilterCount > 0,
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = resolvedAssets.filter((r) => {
            const { asset } = r;
            const st = meta[asset.fileName]?.status;
            if (!includeSuperseded && (st === 'superseded' || st === 'deprecated')) {
                return false;
            }
            if (onlyStarred && !starred.has(asset.fileName)) return false;
            if (onlyKeyVehicle && !r.isKeyVehicle) return false;
            if (familyFilter && r.vehicleFamily !== familyFilter) return false;
            if (mfrFilter && r.manufacturer !== mfrFilter) return false;
            if (batteryFilter && r.batteryBrand !== batteryFilter) return false;
            if (levelFilter && r.admissionLevel !== levelFilter) return false;
            if (!q) return true;

            const itemTags = tags[asset.fileName] ?? [];
            const hay = [
                r.displayName,
                asset.productName,
                asset.vehicleModel ?? '',
                r.vehicleFamily ?? '',
                r.manufacturer ?? '',
                r.batteryBrand ?? '',
                r.capacityLabel ?? '',
                r.admissionLevel ?? '',
                r.modelYear ?? '',
                asset.variant ?? '',
                ...asset.announceNos,
                ...itemTags,
            ]
                .join(' ')
                .toLowerCase();
            return hay.includes(q);
        });

        return [...list].sort((a, b) => {
            if (sortBy === 'name') {
                return a.displayName.localeCompare(b.displayName, 'zh-CN');
            }
            if (sortBy === 'completeness') {
                return (
                    b.completenessPct - a.completenessPct ||
                    b.asset.filledParams - a.asset.filledParams ||
                    a.displayName.localeCompare(b.displayName, 'zh-CN')
                );
            }
            const ta = a.asset.updatedAt ?? '';
            const tb = b.asset.updatedAt ?? '';
            return tb.localeCompare(ta) || a.displayName.localeCompare(b.displayName, 'zh-CN');
        });
    }, [
        resolvedAssets,
        meta,
        tags,
        starred,
        query,
        onlyStarred,
        onlyKeyVehicle,
        includeSuperseded,
        familyFilter,
        mfrFilter,
        batteryFilter,
        levelFilter,
        sortBy,
    ]);

    const displayed = filtered.slice(0, visibleCount);
    const compareSet = useMemo(() => new Set(compareList), [compareList]);

    const resetAllFilters = () => {
        setQuery('');
        setOnlyStarred(false);
        setOnlyKeyVehicle(false);
        setFamilyFilter('');
        setMfrFilter('');
        setBatteryFilter('');
        setLevelFilter('');
        setVisibleCount(PAGE_STEP);
    };

    return (
        <div>
            <header className="m-header">
                <div className="m-header-row" style={{ marginBottom: 8 }}>
                    <div style={{ minWidth: 0 }}>
                        <h1 className="m-title">车型资产</h1>
                        <div className="m-subtitle">
                            {filtered.length} / {liveAssets.length} 款
                            {compareList.length > 0 ? ` · 已选对比 ${compareList.length}/${MAX_COMPARE_VEHICLES}` : ''}
                        </div>
                    </div>
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className="m-btn m-btn-sm"
                            onClick={() => setSortBy((prev) => NEXT_SORT[prev])}
                        >
                            <IconSort size={14} />
                            <span>{SORT_LABELS[sortBy]}</span>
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
                        placeholder="搜索车型、族群、公告号、主机厂或电池…"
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

                {/* 单行高频筛选条：收藏 · 关键车型 · 车型族群 · 更多筛选 */}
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
                            <IconStar size={13} filled={onlyStarred} />
                            <span>收藏{starred.size > 0 ? ` ${starred.size}` : ''}</span>
                        </button>
                        {keyVehicleCount > 0 && (
                            <button
                                type="button"
                                className={`m-chip ${onlyKeyVehicle ? 'm-chip-active' : ''}`}
                                onClick={() => {
                                    setOnlyKeyVehicle((v) => !v);
                                    setVisibleCount(PAGE_STEP);
                                }}
                            >
                                <span>关键车型 {keyVehicleCount}</span>
                            </button>
                        )}
                        {topFamilies.map(([fam, cnt]) => (
                            <button
                                key={fam}
                                type="button"
                                className={`m-chip ${familyFilter === fam ? 'm-chip-active' : ''}`}
                                onClick={() => {
                                    setFamilyFilter((prev) => (prev === fam ? '' : fam));
                                    setVisibleCount(PAGE_STEP);
                                }}
                            >
                                <span className="m-chip-label">{fam} {cnt}</span>
                            </button>
                        ))}
                        {(topManufacturers.length > 0 || topBatteries.length > 0 || admissionLevels.length > 0) && (
                            <button
                                type="button"
                                className={`m-chip ${filterPanelOpen || extraFilterCount > 0 ? 'm-chip-active' : ''}`}
                                onClick={() => setFilterPanelOpen((v) => !v)}
                            >
                                <span>筛选{extraFilterCount > 0 ? ` · ${extraFilterCount}` : ''}</span>
                            </button>
                        )}
                        {legacyCount > 0 && (
                            <button
                                type="button"
                                className={`m-chip ${includeSuperseded ? 'm-chip-active' : ''}`}
                                onClick={() => {
                                    setIncludeSuperseded((v) => !v);
                                    setVisibleCount(PAGE_STEP);
                                }}
                            >
                                含旧版 {legacyCount}
                            </button>
                        )}
                    </div>
                </div>

                {/* 可折叠精细筛选：主机厂 / 电池品牌 / 准入等级 */}
                {filterPanelOpen && (
                    <div className="m-filter-panel">
                        {topManufacturers.length > 0 && (
                            <div>
                                <div className="m-filter-group-label">主机厂</div>
                                <div className="m-filter-wrap-chips">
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
                        )}
                        {topBatteries.length > 0 && (
                            <div>
                                <div className="m-filter-group-label">电池品牌</div>
                                <div className="m-filter-wrap-chips">
                                    {topBatteries.map((bat) => (
                                        <button
                                            key={bat}
                                            type="button"
                                            className={`m-chip ${batteryFilter === bat ? 'm-chip-active' : ''}`}
                                            onClick={() => {
                                                setBatteryFilter((prev) => (prev === bat ? '' : bat));
                                                setVisibleCount(PAGE_STEP);
                                            }}
                                        >
                                            <span className="m-chip-label">{bat}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        {admissionLevels.length > 0 && (
                            <div>
                                <div className="m-filter-group-label">准入等级</div>
                                <div className="m-filter-wrap-chips">
                                    {admissionLevels.map((lv) => (
                                        <button
                                            key={lv}
                                            type="button"
                                            className={`m-chip ${levelFilter === lv ? 'm-chip-active' : ''}`}
                                            onClick={() => {
                                                setLevelFilter((prev) => (prev === lv ? '' : lv));
                                                setVisibleCount(PAGE_STEP);
                                            }}
                                        >
                                            <span>{lv}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        {extraFilterCount > 0 && (
                            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                    type="button"
                                    className="m-btn m-btn-sm"
                                    style={{ height: 28, fontSize: "var(--fs-aux)" }}
                                    onClick={() => {
                                        setMfrFilter('');
                                        setBatteryFilter('');
                                        setLevelFilter('');
                                    }}
                                >
                                    清空精细筛选
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </header>

            <main className="m-content">
                {workspaceFiles.length >= 2 && (
                    <div className="m-workspace-bar" role="region" aria-label="桌面端当前工作集">
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>
                                桌面工作集（{workspaceFiles.length} 台车）
                            </div>
                            <div className="m-subtitle">与电脑端已选车型同步，一键直达对比</div>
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

                {loading && resolvedAssets.length === 0 ? (
                    <div className="m-empty">正在加载车型资产目录…</div>
                ) : displayed.length === 0 ? (
                    <div className="m-empty">
                        没有符合当前条件的车型。
                        {hasAnyFilter && (
                            <div style={{ marginTop: 12 }}>
                                <button
                                    type="button"
                                    className="m-btn m-btn-soft"
                                    onClick={resetAllFilters}
                                >
                                    重置筛选
                                </button>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="m-asset-list-compact">
                        {displayed.map((r) => {
                            const { asset } = r;
                            const isStar = starred.has(asset.fileName);
                            const inCompare = compareSet.has(asset.fileName);
                            const hasSnap = Boolean(offlineSnapshots[asset.fileName]);
                            const status = meta[asset.fileName]?.status;
                            const rev = asset.revisionCount ?? 1;
                            const compactTitle = compactMobileCompareLabel(r.displayName, r.isAliased);
                            const zrShort = asset.admissionNos[0]
                                ? `ZR…${asset.admissionNos[0].slice(-4)}`
                                : null;
                            const metaParts = [
                                r.manufacturer,
                                r.capacityLabel,
                                r.admissionLevel ? `${r.admissionLevel}级` : null,
                                asset.announceNos[0],
                                zrShort,
                                `${r.completenessPct}%`,
                            ].filter(Boolean) as string[];

                            return (
                                <article
                                    key={asset.fileName}
                                    className={`m-asset-row ${inCompare ? 'm-asset-row-selected' : ''}`}
                                >
                                    <button
                                        type="button"
                                        className="m-asset-row-main"
                                        onClick={() => onOpenDetail(asset)}
                                    >
                                        <div className="m-asset-row-title-line">
                                            <span className="m-asset-row-title">{compactTitle}</span>
                                            {rev > 1 && (
                                                <span className="m-tag-mini m-tag-mini-brand">v{rev}</span>
                                            )}
                                            {r.isKeyVehicle && (
                                                <span className="m-tag-mini m-tag-mini-warn">关键</span>
                                            )}
                                            {hasSnap && (
                                                <span className="m-tag-mini">离线</span>
                                            )}
                                            {(status === 'superseded' || status === 'deprecated') && (
                                                <span className="m-tag-mini m-tag-mini-warn">旧版</span>
                                            )}
                                        </div>
                                        <div className="m-asset-row-meta">
                                            {r.vehicleFamily && (
                                                <span className="m-tag-mini m-tag-mini-brand">{r.vehicleFamily}</span>
                                            )}
                                            {r.modelYear && <span>{r.modelYear}</span>}
                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {metaParts.join(' · ')}
                                            </span>
                                        </div>
                                    </button>

                                    <div className="m-asset-row-actions">
                                        <button
                                            type="button"
                                            className={`m-mini-icon-btn ${isStar ? 'm-mini-icon-btn-star' : ''}`}
                                            aria-label={isStar ? '取消收藏' : '收藏车型'}
                                            onClick={() => onToggleStar(asset.fileName)}
                                        >
                                            <IconStar size={14} filled={isStar} />
                                        </button>
                                        <button
                                            type="button"
                                            className={`m-mini-compare-btn ${inCompare ? 'm-mini-compare-btn-active' : ''}`}
                                            onClick={() => onToggleCompare(asset.fileName)}
                                        >
                                            {inCompare ? <IconCheck size={12} /> : <IconPlus size={12} />}
                                            <span>{inCompare ? '已选' : '对比'}</span>
                                        </button>
                                    </div>
                                </article>
                            );
                        })}

                        {visibleCount < filtered.length && (
                            <button
                                type="button"
                                className="m-btn m-btn-block"
                                style={{ marginTop: 4 }}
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
                    <div style={{ fontSize: "var(--fs-body)", fontWeight: 500 }}>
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
