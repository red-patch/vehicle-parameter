import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { loadSessionSnapshot, patchAssetListSession } from '../sessionContinuity';
import {
    clearRecentSearches,
    deleteFilterPreset,
    loadFilterPresets,
    loadRecentSearches,
    pushRecentSearch,
    removeRecentSearch,
    saveFilterPreset,
    type MobileAssetFilterPreset,
    type RecentAssetEntry,
} from '../storage';
import { vehicleListTitle } from './vehicleReading';
import { compactMobileCompareLabel, type ResolvedMobileAsset } from '../assetHelpers';
import { compareZhCN, matchesLowercaseTokens, tokenizeSearchQuery } from '../searchHelpers';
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
    resolvedByFile?: Map<string, ResolvedMobileAsset>;
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    starred: Set<string>;
    compareList: string[];
    recentAssets: RecentAssetEntry[];
    workspaceFiles: string[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    loading: boolean;
    embedded?: boolean;
    selectedFileName?: string | null;
    hideCompareDock?: boolean;
    onRefresh: () => void;
    onOpenDetail: (asset: MobileAssetSummary) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onBatchAddCompare: (fileNames: string[]) => void;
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

interface AssetRowProps {
    asset: MobileAssetSummary;
    fullDisplayName: string;
    compactTitle: string;
    capacity: string | null;
    metaText: string;
    rev: number;
    isKeyVehicle: boolean;
    hasSnap: boolean;
    isLegacy: boolean;
    isStar: boolean;
    inCompare: boolean;
    isActive: boolean;
    onOpen: (asset: MobileAssetSummary) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
}

const AssetRow: React.FC<AssetRowProps> = React.memo(({
    asset,
    fullDisplayName,
    compactTitle,
    capacity,
    metaText,
    rev,
    isKeyVehicle,
    hasSnap,
    isLegacy,
    isStar,
    inCompare,
    isActive,
    onOpen,
    onToggleStar,
    onToggleCompare,
}) => (
    <article
        className={`m-asset-row ${inCompare ? 'm-asset-row-selected' : ''} ${isActive ? 'm-asset-row-active' : ''}`}
    >
        <button
            type="button"
            className="m-asset-row-main"
            aria-current={isActive || undefined}
            aria-label={fullDisplayName}
            onClick={() => onOpen(asset)}
        >
            <div className="m-asset-row-title-line">
                <span className="m-asset-row-title">{compactTitle}</span>
                {rev > 1 && <span className="m-tag-mini m-tag-mini-brand">v{rev}</span>}
                {isKeyVehicle && <span className="m-tag-mini m-tag-mini-warn">关键</span>}
                {hasSnap && <span className="m-tag-mini">离线</span>}
                {isLegacy && <span className="m-tag-mini m-tag-mini-warn">旧版</span>}
            </div>
            <div className="m-asset-row-meta">
                {capacity && <strong className="m-asset-capacity">{capacity}</strong>}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{metaText}</span>
            </div>
            {asset.vehicleModel && <span className="m-asset-model">{asset.vehicleModel}</span>}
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
                aria-pressed={inCompare}
                onClick={() => onToggleCompare(asset.fileName)}
            >
                {inCompare ? <IconCheck size={12} /> : <IconPlus size={12} />}
                <span>{inCompare ? '已选' : '对比'}</span>
            </button>
        </div>
    </article>
));

const AssetListView: React.FC<AssetListViewProps> = ({
    resolvedAssets,
    resolvedByFile: externalResolvedByFile,
    meta,
    tags,
    starred,
    compareList,
    recentAssets,
    workspaceFiles,
    offlineSnapshots,
    loading,
    embedded = false,
    selectedFileName = null,
    hideCompareDock = false,
    onRefresh,
    onOpenDetail,
    onToggleStar,
    onToggleCompare,
    onBatchAddCompare,
    onClearCompare,
    onGoCompare,
    onApplyWorkspaceCompare,
}) => {
    const [initialSession] = useState(() => loadSessionSnapshot().assetList);
    const [query, setQuery] = useState(initialSession.query);
    const [onlyStarred, setOnlyStarred] = useState(initialSession.onlyStarred);
    const [onlyKeyVehicle, setOnlyKeyVehicle] = useState(initialSession.onlyKeyVehicle);
    const [includeSuperseded, setIncludeSuperseded] = useState(initialSession.includeSuperseded);
    const [familyFilter, setFamilyFilter] = useState<string>(initialSession.familyFilter);
    const [mfrFilter, setMfrFilter] = useState<string>(initialSession.mfrFilter);
    const [batteryFilter, setBatteryFilter] = useState<string>(initialSession.batteryFilter);
    const [levelFilter, setLevelFilter] = useState<string>(initialSession.levelFilter);
    const [filterPanelOpen, setFilterPanelOpen] = useState(false);
    const [sortBy, setSortBy] = useState<SortMode>(initialSession.sortBy);
    const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

    useEffect(() => {
        patchAssetListSession({
            query,
            onlyStarred,
            onlyKeyVehicle,
            includeSuperseded,
            familyFilter,
            mfrFilter,
            batteryFilter,
            levelFilter,
            sortBy,
        });
    }, [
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

    const scrollRef = useScrollRestore<HTMLElement>('mobile:assets-list', {
        ready: resolvedAssets.length > 0,
    });
    const [recentTerms, setRecentTerms] = useState<string[]>(() => loadRecentSearches('assets'));
    const [presets, setPresets] = useState<MobileAssetFilterPreset[]>(() => loadFilterPresets());
    const [savingPreset, setSavingPreset] = useState(false);
    const [presetNameDraft, setPresetNameDraft] = useState('');
    const [showAllFamilies, setShowAllFamilies] = useState(false);
    const [showAllMfrs, setShowAllMfrs] = useState(false);
    const [showAllBatteries, setShowAllBatteries] = useState(false);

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

    // 高频客观筛选维度选项（保留全量，默认紧凑展示并支持展开全部）
    const { allFamilies, allManufacturers, allBatteries, admissionLevels } = useMemo(() => {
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

        const sortDesc = (m: Map<string, number>) =>
            [...m.entries()].sort((a, b) => b[1] - a[1] || compareZhCN(a[0], b[0]));

        const levelOrder = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅲ1', 'Ⅲ2', 'Ⅲ3', 'Ⅳ'];
        const sortedLevels = [...levelSet].sort((a, b) => {
            const ia = levelOrder.indexOf(a);
            const ib = levelOrder.indexOf(b);
            return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || compareZhCN(a, b);
        });

        return {
            allFamilies: sortDesc(famCounts),
            allManufacturers: sortDesc(mfrCounts).map(([name]) => name),
            allBatteries: sortDesc(batCounts).map(([name]) => name),
            admissionLevels: sortedLevels,
        };
    }, [liveAssets]);

    const topFamilies = showAllFamilies ? allFamilies : allFamilies.slice(0, 10);
    const topManufacturers = showAllMfrs ? allManufacturers : allManufacturers.slice(0, 12);
    const topBatteries = showAllBatteries ? allBatteries : allBatteries.slice(0, 10);

    const extraFilterCount = (mfrFilter ? 1 : 0) + (batteryFilter ? 1 : 0) + (levelFilter ? 1 : 0);
    const hasAnyFilter = Boolean(
        query.trim() || onlyStarred || onlyKeyVehicle || familyFilter || extraFilterCount > 0,
    );

    const deferredQuery = useDeferredValue(query);

    // 预计算每台车的小写检索串，避免输入搜索词时重复拼接和 .toLowerCase()
    const searchHaystackByFile = useMemo(() => {
        const map = new Map<string, string>();
        for (const r of resolvedAssets) {
            const { asset } = r;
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
                ...asset.admissionNos,
                ...itemTags,
            ]
                .join(' ')
                .toLowerCase();
            map.set(asset.fileName, hay);
        }
        return map;
    }, [resolvedAssets, tags]);

    const filtered = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredQuery);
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
            if (tokens.length === 0) return true;

            const hay = searchHaystackByFile.get(asset.fileName) ?? '';
            return matchesLowercaseTokens(hay, tokens);
        });

        return [...list].sort((a, b) => {
            if (sortBy === 'name') {
                return compareZhCN(a.displayName, b.displayName);
            }
            if (sortBy === 'completeness') {
                return (
                    b.completenessPct - a.completenessPct ||
                    b.asset.filledParams - a.asset.filledParams ||
                    compareZhCN(a.displayName, b.displayName)
                );
            }
            const ta = a.asset.updatedAt ?? '';
            const tb = b.asset.updatedAt ?? '';
            return tb.localeCompare(ta) || compareZhCN(a.displayName, b.displayName);
        });
    }, [
        resolvedAssets,
        meta,
        searchHaystackByFile,
        starred,
        deferredQuery,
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
    const unaddedFilteredCount = useMemo(
        () => filtered.reduce((acc, r) => acc + (compareSet.has(r.asset.fileName) ? 0 : 1), 0),
        [filtered, compareSet],
    );
    const resolvedByFile = useMemo(
        () => externalResolvedByFile ?? new Map(resolvedAssets.map((r) => [r.asset.fileName, r])),
        [externalResolvedByFile, resolvedAssets],
    );
    const recentViewedRows = useMemo(
        () =>
            recentAssets
                .map((entry) => resolvedByFile.get(entry.fileName))
                .filter((r): r is ResolvedMobileAsset => Boolean(r) && r?.asset.fileName !== selectedFileName)
                .slice(0, 6),
        [recentAssets, resolvedByFile, selectedFileName],
    );

    const rememberCurrentQuery = () => {
        if (query.trim()) {
            setRecentTerms(pushRecentSearch('assets', query));
        }
    };

    const suggestPresetName = () => {
        const parts = [
            familyFilter,
            mfrFilter,
            batteryFilter,
            levelFilter ? `${levelFilter}级` : '',
            onlyKeyVehicle ? '关键车' : '',
            onlyStarred ? '收藏' : '',
            query.trim(),
        ].filter(Boolean);
        return parts.join(' · ').slice(0, 24) || '常用筛选';
    };

    const applyPreset = (preset: MobileAssetFilterPreset) => {
        setQuery(preset.query);
        setOnlyStarred(preset.onlyStarred);
        setOnlyKeyVehicle(preset.onlyKeyVehicle);
        setFamilyFilter(preset.familyFilter);
        setMfrFilter(preset.mfrFilter);
        setBatteryFilter(preset.batteryFilter);
        setLevelFilter(preset.levelFilter);
        setIncludeSuperseded(Boolean(preset.includeSuperseded));
        setVisibleCount(PAGE_STEP);
    };

    const handleConfirmSavePreset = () => {
        const name = presetNameDraft.trim() || suggestPresetName();
        setPresets(
            saveFilterPreset({
                name,
                query,
                onlyStarred,
                onlyKeyVehicle,
                familyFilter,
                mfrFilter,
                batteryFilter,
                levelFilter,
                includeSuperseded,
            }),
        );
        setSavingPreset(false);
        setPresetNameDraft('');
    };

    const handleOpenRow = React.useCallback(
        (asset: MobileAssetSummary) => {
            rememberCurrentQuery();
            onOpenDetail(asset);
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [onOpenDetail, query],
    );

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
        <div className={embedded ? 'm-pane-inner' : undefined}>
            <header className={embedded ? 'm-pane-header' : 'm-header'}>
                {!embedded && <h1 className="m-title">车型资产</h1>}
                <div className="m-asset-search">
                    <div className="m-search-box">
                        <span className="m-search-icon">
                            <IconSearch size={16} />
                        </span>
                        <input
                            className="m-input m-search-input"
                            aria-label="搜索车型、族群或主机厂，空格分隔多个关键词"
                            placeholder="搜车型或厂商"
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value);
                                setVisibleCount(PAGE_STEP);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') rememberCurrentQuery();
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
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className="m-btn m-btn-sm"
                            onClick={() => setSortBy((prev) => NEXT_SORT[prev])}
                        >
                            <IconSort size={14} />
                            <span>{SORT_LABELS[sortBy]}</span>
                        </button>
                        {!embedded && (
                            <button
                                type="button"
                                className="m-icon-btn"
                                aria-label="刷新资产列表"
                                disabled={loading}
                                onClick={onRefresh}
                            >
                                <IconRefresh size={16} />
                            </button>
                        )}
                    </div>
                </div>

                {/* 最近搜索词快捷条（无输入时显示，一键免重打） */}
                {!query.trim() && recentTerms.length > 0 && (
                    <div className="m-recent-bar" aria-label="最近搜索词">
                        <span className="m-recent-label">最近</span>
                        <div className="m-recent-scroll">
                            {recentTerms.map((term) => (
                                <span key={term} className="m-recent-chip">
                                    <button
                                        type="button"
                                        className="m-recent-chip-btn"
                                        onClick={() => {
                                            setQuery(term);
                                            setVisibleCount(PAGE_STEP);
                                        }}
                                    >
                                        {term}
                                    </button>
                                    <button
                                        type="button"
                                        className="m-recent-chip-del"
                                        aria-label={`删除搜索词 ${term}`}
                                        onClick={() => setRecentTerms(removeRecentSearch('assets', term))}
                                    >
                                        <IconClose size={10} />
                                    </button>
                                </span>
                            ))}
                        </div>
                        <button
                            type="button"
                            className="m-inline-link-btn"
                            onClick={() => {
                                clearRecentSearches('assets');
                                setRecentTerms([]);
                            }}
                        >
                            清空
                        </button>
                    </div>
                )}

                {/* 收藏、筛选靠前，避免被大量族群挤出首屏 */}
                <div className="m-chips-wrap m-asset-facets">
                    {!filterPanelOpen && !hasAnyFilter && <span className="m-asset-total">{liveAssets.length} 款车型</span>}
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
                        {(allManufacturers.length > 0 || allBatteries.length > 0 || admissionLevels.length > 0 || presets.length > 0 || hasAnyFilter) && (
                            <button
                                type="button"
                                className={`m-chip ${filterPanelOpen || extraFilterCount > 0 ? 'm-chip-active' : ''}`}
                                aria-expanded={filterPanelOpen}
                                onClick={() => setFilterPanelOpen((v) => !v)}
                            >
                                <span>
                                    筛选{extraFilterCount > 0 ? ` · ${extraFilterCount}` : ''}
                                    {presets.length > 0 ? ` (${presets.length}预设)` : ''}
                                </span>
                            </button>
                        )}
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
                        {allFamilies.length > 10 && (
                            <button
                                type="button"
                                className="m-chip"
                                onClick={() => setShowAllFamilies((v) => !v)}
                            >
                                <span>{showAllFamilies ? '收起族群' : `展开全部 (+${allFamilies.length - 10})`}</span>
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

                {/* 可折叠精细筛选：常用预设 / 主机厂 / 电池品牌 / 准入等级 */}
                {filterPanelOpen && (
                    <div className="m-filter-panel">
                        {presets.length > 0 && (
                            <div className="m-preset-bar">
                                <div className="m-filter-group-label">常用筛选预设</div>
                                <div className="m-filter-wrap-chips">
                                    {presets.map((preset) => (
                                        <span key={preset.id} className="m-recent-chip m-preset-chip">
                                            <button
                                                type="button"
                                                className="m-recent-chip-btn"
                                                onClick={() => applyPreset(preset)}
                                            >
                                                {preset.name}
                                            </button>
                                            <button
                                                type="button"
                                                className="m-recent-chip-del"
                                                aria-label={`删除预设 ${preset.name}`}
                                                onClick={() => setPresets(deleteFilterPreset(preset.id))}
                                            >
                                                <IconClose size={10} />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}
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
                                    {allManufacturers.length > 12 && (
                                        <button
                                            type="button"
                                            className="m-chip"
                                            onClick={() => setShowAllMfrs((v) => !v)}
                                        >
                                            <span>{showAllMfrs ? '收起' : `展开全部 (+${allManufacturers.length - 12})`}</span>
                                        </button>
                                    )}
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
                                    {allBatteries.length > 10 && (
                                        <button
                                            type="button"
                                            className="m-chip"
                                            onClick={() => setShowAllBatteries((v) => !v)}
                                        >
                                            <span>{showAllBatteries ? '收起' : `展开全部 (+${allBatteries.length - 10})`}</span>
                                        </button>
                                    )}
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
                        {(hasAnyFilter || extraFilterCount > 0) && (
                            <div className="m-filter-panel-foot">
                                {!savingPreset ? (
                                    <button
                                        type="button"
                                        className="m-btn m-btn-sm m-btn-soft"
                                        style={{ height: 28, fontSize: 'var(--fs-aux)' }}
                                        onClick={() => {
                                            setPresetNameDraft(suggestPresetName());
                                            setSavingPreset(true);
                                        }}
                                    >
                                        <IconPlus size={11} />
                                        <span>保存当前筛选</span>
                                    </button>
                                ) : (
                                    <div className="m-preset-inline-form">
                                        <input
                                            className="m-input m-preset-input"
                                            value={presetNameDraft}
                                            maxLength={24}
                                            placeholder="输入预设名（如：轻卡宁德）"
                                            onChange={(e) => setPresetNameDraft(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handleConfirmSavePreset();
                                                if (e.key === 'Escape') setSavingPreset(false);
                                            }}
                                        />
                                        <button
                                            type="button"
                                            className="m-btn m-btn-sm m-btn-primary"
                                            onClick={handleConfirmSavePreset}
                                        >
                                            保存
                                        </button>
                                        <button
                                            type="button"
                                            className="m-btn m-btn-sm"
                                            onClick={() => setSavingPreset(false)}
                                        >
                                            取消
                                        </button>
                                    </div>
                                )}
                                {extraFilterCount > 0 && (
                                    <button
                                        type="button"
                                        className="m-btn m-btn-sm"
                                        style={{ height: 28, fontSize: 'var(--fs-aux)' }}
                                        onClick={() => {
                                            setMfrFilter('');
                                            setBatteryFilter('');
                                            setLevelFilter('');
                                        }}
                                    >
                                        清空精细筛选
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                )}
                {(filterPanelOpen || hasAnyFilter) && (
                    <div className="m-asset-results">
                        <span>{filtered.length === liveAssets.length ? liveAssets.length : `${filtered.length} / ${liveAssets.length}`} 款车型</span>
                        {filterPanelOpen ? (
                            <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={() => setFilterPanelOpen(false)}>
                                查看结果
                            </button>
                        ) : hasAnyFilter && filtered.length > 0 && unaddedFilteredCount > 0 && (
                            <button
                                type="button"
                                className="m-btn m-btn-sm m-btn-soft"
                                onClick={() => {
                                    rememberCurrentQuery();
                                    onBatchAddCompare(filtered.map((r) => r.asset.fileName));
                                }}
                            >
                                <IconPlus size={12} />
                                <span>批量对比 {unaddedFilteredCount}</span>
                            </button>
                        )}
                    </div>
                )}
            </header>

            <main ref={scrollRef} className={embedded ? 'm-pane-scroll' : 'm-content'}>
                {workspaceFiles.length >= 2 && (
                    <div className="m-workspace-bar" role="region" aria-label="桌面端当前工作集">
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>
                                桌面工作集 · {workspaceFiles.length} 台
                            </div>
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

                {!hasAnyFilter && recentViewedRows.length > 0 && (
                    <div className="m-recent-bar m-recent-assets-bar" aria-label="最近看过车型">
                        <span className="m-recent-label">看过</span>
                        <div className="m-recent-scroll">
                            {recentViewedRows.map((r) => (
                                <button
                                    key={r.asset.fileName}
                                    type="button"
                                    className="m-recent-asset-chip"
                                    onClick={() => onOpenDetail(r.asset)}
                                >
                                    {r.capacityLabel && !r.isAliased ? r.capacityLabel + ' · ' : ''}{vehicleListTitle(r)}
                                </button>
                            ))}
                        </div>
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
                            const status = meta[asset.fileName]?.status;
                            const zrShort = asset.admissionNos[0]
                                ? `ZR…${asset.admissionNos[0].slice(-4)}`
                                : null;
                            const metaText = [
                                r.batteryBrand ? compactMobileCompareLabel(r.batteryBrand) : null,
                                sortBy === 'completeness' ? `完整度 ${r.completenessPct}%` : asset.announceNos[0],
                                r.modelYear,
                                r.vehicleFamily,
                                r.manufacturer ? compactMobileCompareLabel(r.manufacturer) : null,
                                r.admissionLevel ? `${r.admissionLevel}级` : null,
                                zrShort,
                                `${r.completenessPct}%`,
                            ]
                                .filter(Boolean)
                                .slice(0, 2)
                                .join(' · ');

                            return (
                                <AssetRow
                                    key={asset.fileName}
                                    asset={asset}
                                    fullDisplayName={r.displayName}
                                    compactTitle={vehicleListTitle(r)}
                                    capacity={r.capacityLabel}
                                    metaText={metaText}
                                    rev={asset.revisionCount ?? 1}
                                    isKeyVehicle={r.isKeyVehicle}
                                    hasSnap={Boolean(offlineSnapshots[asset.fileName])}
                                    isLegacy={status === 'superseded' || status === 'deprecated'}
                                    isStar={starred.has(asset.fileName)}
                                    inCompare={compareSet.has(asset.fileName)}
                                    isActive={selectedFileName === asset.fileName}
                                    onOpen={handleOpenRow}
                                    onToggleStar={onToggleStar}
                                    onToggleCompare={onToggleCompare}
                                />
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

            {!hideCompareDock && compareList.length >= 2 && (
                <div className={`m-compare-dock ${embedded ? 'm-compare-dock-inline' : ''}`} role="region" aria-label="快捷对比栏">
                    <div style={{ fontSize: "var(--fs-body)", fontWeight: 500 }}>
                        已选 {compareList.length} 台
                    </div>
                    <div className="m-actions-row">
                        <button type="button" className="m-dock-clear" onClick={onClearCompare}>
                            清空
                        </button>
                        <button type="button" className="m-dock-btn" onClick={onGoCompare}>
                            立即对比
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default React.memo(AssetListView);
