import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { MobileApiError } from '../api';
import { buildMobileDisambiguatedLabels, type ResolvedMobileAsset } from '../assetHelpers';
import { copyMobileText } from '../clipboard';
import {
    buildCompareMatrix,
    generateCompareTextSummary,
    generateStandaloneCompareHtml,
    shareOrDownloadHtmlReport,
    type CompareVehicleEntry,
} from '../compareReport';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { loadSessionSnapshot, patchCompareSession } from '../sessionContinuity';
import { fetchAssetDetailsBatched, matchesLowercaseTokens, tokenizeSearchQuery } from '../searchHelpers';
import {
    MAX_COMPARE_GROUPS,
    MAX_COMPARE_VEHICLES,
    type MobileCompareGroup,
    type RecentAssetEntry,
} from '../storage';
import type { MobileFieldGroup, OfflineSnapshot } from '../types';
import CompareReadingBar from './CompareReadingBar';
import CompareAddVehicleModal from './CompareAddVehicleModal';
import { IconCheck, IconClose, IconCopy, IconPlus, IconSearch, IconShare } from './Icons';

interface CompareViewProps {
    compareList: string[];
    compareGroups: MobileCompareGroup[];
    activeCompareGroupId: string;
    pinnedCompareFile: string | null;
    resolvedAssets: ResolvedMobileAsset[];
    resolvedByFile: Map<string, ResolvedMobileAsset>;
    starred: Set<string>;
    recentAssets: RecentAssetEntry[];
    fieldGroups: MobileFieldGroup[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    isSplit?: boolean;
    embedded?: boolean;
    desktopMode?: boolean;
    onToggleCompare: (fileName: string) => void;
    onRemoveFromCompare: (fileName: string) => void;
    onClearCompare: () => void;
    onCreateCompareGroup: (name?: string) => void;
    onSwitchCompareGroup: (groupId: string) => void;
    onRenameCompareGroup: (groupId: string, newName: string) => void;
    onDeleteCompareGroup: (groupId: string) => void;
    onTogglePinCompareFile: (fileName: string) => void;
    onOpenAsset: (fileName: string) => void;
    onGoAssets: () => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const COMPARE_ROW_STEP = 80;

interface DisplayCompareRow {
    key: string;
    group: string;
    name: string;
    values: string[];
    hasDiff: boolean;
    showGroup: boolean;
    diffMask: boolean[];
}

interface CompareCardsSectionProps {
    rows: DisplayCompareRow[];
    entries: CompareVehicleEntry[];
    compactLabels: string[];
    hasPinned: boolean;
    effectiveOnlyDiff: boolean;
}

const CompareCardsSection: React.FC<CompareCardsSectionProps> = React.memo(({
    rows,
    entries,
    compactLabels,
    hasPinned,
    effectiveOnlyDiff,
}) => (
    <div className="m-compare-card-list">
        {rows.map((row) => (
            <React.Fragment key={row.key}>
                {row.showGroup && <div className="m-compare-group-title">{row.group}</div>}
                <section className="m-compare-param-card">
                    <div className="m-compare-param-head">
                        <span>{row.name}</span>
                        {!effectiveOnlyDiff && row.hasDiff && (
                            <span className="m-tag-mini m-tag-mini-warn">差异</span>
                        )}
                    </div>
                    <div className="m-compare-param-vals">
                        {entries.map((entry, idx) => {
                            const val = row.values[idx];
                            const isPinned = hasPinned && idx === 0;
                            const isDiffCell = row.diffMask[idx];
                            return (
                                <div
                                    key={entry.fileName}
                                    className={`m-compare-param-line ${isPinned ? 'm-compare-param-line-pinned' : ''} ${isDiffCell ? 'm-compare-cell-diff' : ''}`}
                                >
                                    <span className="m-compare-param-car" title={entry.productName}>
                                        <span className={`m-compare-car-idx ${isPinned ? 'm-compare-car-idx-pinned' : ''}`}>
                                            {isPinned ? '基' : idx + 1}
                                        </span>
                                        <span className="m-compare-car-txt">{compactLabels[idx]}</span>
                                    </span>
                                    <span className={`m-compare-param-val ${val ? '' : 'm-compare-param-val-empty'}`}>
                                        {val || '—'}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </section>
            </React.Fragment>
        ))}
    </div>
));

interface CompareTableSectionProps {
    wrapRef?: React.RefObject<HTMLDivElement | null>;
    rows: DisplayCompareRow[];
    entries: CompareVehicleEntry[];
    compactLabels: string[];
    filledCountByIndex: number[];
    hasPinned: boolean;
    shouldFreezePinnedCol: boolean;
    effectiveOnlyDiff: boolean;
    onOpenColMenu: (fileName: string) => void;
}

const CompareTableSection: React.FC<CompareTableSectionProps> = React.memo(({
    wrapRef,
    rows,
    entries,
    compactLabels,
    filledCountByIndex,
    hasPinned,
    shouldFreezePinnedCol,
    effectiveOnlyDiff,
    onOpenColMenu,
}) => (
    <div ref={wrapRef} className="m-compare-wrap">
        <table className={`m-compare-table ${shouldFreezePinnedCol ? 'm-compare-table-has-pinned' : ''}`}>
            <thead>
                <tr>
                    <th>参数项</th>
                    {entries.map((entry, idx) => {
                        const isPinned = hasPinned && idx === 0;
                        return (
                            <th
                                key={entry.fileName}
                                className={isPinned ? 'm-compare-col-pinned' : undefined}
                            >
                                <button
                                    type="button"
                                    className="m-compare-th-btn"
                                    title={`${entry.productName}（有效 ${filledCountByIndex[idx]} 项，轻点操作）`}
                                    onClick={() => onOpenColMenu(entry.fileName)}
                                >
                                    <span className="m-compare-th-name">
                                        <span className={`m-compare-car-idx ${isPinned ? 'm-compare-car-idx-pinned' : ''}`}>
                                            {isPinned ? '基' : idx + 1}
                                        </span>
                                        <span>{compactLabels[idx]}</span>
                                    </span>
                                </button>
                            </th>
                        );
                    })}
                </tr>
            </thead>
            <tbody>
                {rows.map((row) => (
                    <React.Fragment key={row.key}>
                        {row.showGroup && (
                            <tr className="m-compare-group">
                                <td colSpan={entries.length + 1}>
                                    <span className="m-compare-group-label">{row.group}</span>
                                </td>
                            </tr>
                        )}
                        <tr className={!effectiveOnlyDiff && row.hasDiff ? 'm-compare-diff' : ''}>
                            <th>{row.name}</th>
                            {row.values.map((val, i) => {
                                const isPinned = hasPinned && i === 0;
                                const isDiffCell = row.diffMask[i];
                                return (
                                    <td
                                        key={i}
                                        className={[
                                            isPinned ? 'm-compare-col-pinned' : '',
                                            isDiffCell ? 'm-compare-cell-diff' : '',
                                        ]
                                            .filter(Boolean)
                                            .join(' ') || undefined}
                                    >
                                        {val || '—'}
                                    </td>
                                );
                            })}
                        </tr>
                    </React.Fragment>
                ))}
            </tbody>
        </table>
    </div>
));

const CompareView: React.FC<CompareViewProps> = ({
    compareList,
    compareGroups,
    activeCompareGroupId,
    pinnedCompareFile,
    resolvedAssets,
    resolvedByFile,
    starred,
    recentAssets,
    fieldGroups,
    offlineSnapshots,
    isSplit = false,
    embedded = false,
    desktopMode = false,
    onToggleCompare,
    onRemoveFromCompare,
    onClearCompare,
    onCreateCompareGroup,
    onSwitchCompareGroup,
    onRenameCompareGroup,
    onDeleteCompareGroup,
    onTogglePinCompareFile,
    onOpenAsset,
    onGoAssets,
    onAuthRevoked,
    onNotify,
}) => {
    const [fetchState, setFetchState] = useState<{
        entries: CompareVehicleEntry[];
        loading: boolean;
        error: string | null;
        usedOffline: boolean;
    }>({
        entries: [],
        loading: false,
        error: null,
        usedOffline: false,
    });
    const [initialSession] = useState(() => loadSessionSnapshot().compare);
    // 默认「仅看差异」（与桌面端一致，一眼直击核心差异）
    const [onlyDiff, setOnlyDiff] = useState(initialSession.onlyDiff);
    const [hideEmpty, setHideEmpty] = useState(initialSession.hideEmpty);
    const [selectedGroupId, setSelectedGroupId] = useState(initialSession.selectedGroupId);
    const [query, setQuery] = useState(initialSession.query);
    const deferredQuery = useDeferredValue(query);
    // 搜索、已选车型增删、导出报告收进可展开工具抽屉，默认释放 ~150px 顶部高度给对比正文
    const [expanded, setExpanded] = useState(initialSession.expanded);
    const reading = !desktopMode && compareList.length >= 2 && !expanded;

    useEffect(() => {
        patchCompareSession({
            onlyDiff,
            hideEmpty,
            selectedGroupId,
            query,
            expanded,
        });
    }, [onlyDiff, hideEmpty, selectedGroupId, query, expanded]);
    const [toolsOpen, setToolsOpen] = useState(false);
    // 展示模式：桌面或宽屏多车默认全宽横向表格；窄屏 2 车默认表格，3+ 车默认逐项卡片
    const [viewModeOverride, setViewModeOverride] = useState<{ count: number; mode: 'table' | 'cards' } | null>(null);
    const viewMode: 'table' | 'cards' =
        viewModeOverride?.count === compareList.length
            ? viewModeOverride.mode
            : (desktopMode || isSplit ? 'table' : compareList.length >= 3 ? 'cards' : 'table');

    // 对比页内「+ 加车」快搜弹窗
    const [addModalOpen, setAddModalOpen] = useState(false);
    // 对比组内联重命名（绑定当前组 ID，切组自动收起）
    const [managingGroupId, setManagingGroupId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');
    // 列头轻操作菜单（绑定当前组 ID，切组自动关闭）
    const [activeColMenu, setActiveColMenu] = useState<{ groupId: string; fileName: string } | null>(null);
    const managingGroup = managingGroupId === activeCompareGroupId;
    const activeColMenuFile = activeColMenu?.groupId === activeCompareGroupId ? activeColMenu.fileName : null;

    const setManagingGroup = (val: boolean | ((prev: boolean) => boolean)) => {
        setManagingGroupId((prev) => {
            const cur = prev === activeCompareGroupId;
            const next = typeof val === 'function' ? val(cur) : val;
            return next ? activeCompareGroupId : null;
        });
    };

    const setActiveColMenuFile = (fileName: string | null) => {
        setActiveColMenu(fileName ? { groupId: activeCompareGroupId, fileName } : null);
    };

    const activeGroup = useMemo(
        () => compareGroups.find((g) => g.id === activeCompareGroupId) ?? compareGroups[0],
        [compareGroups, activeCompareGroupId],
    );

    useEffect(() => {
        if (!activeColMenuFile) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setActiveColMenu(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [activeColMenuFile]);

    useEffect(() => {
        if (compareList.length === 0) return;
        let cancelled = false;
        const run = async () => {
            setFetchState((prev) => ({ ...prev, loading: true, error: null }));
            try {
                const results = await fetchAssetDetailsBatched(compareList, {
                    offlineSnapshots,
                });
                if (cancelled) return;
                setFetchState({
                    entries: results.map((r) => {
                        const resolved = resolvedByFile.get(r.fileName);
                        const snap = offlineSnapshots[r.fileName];
                        const productName =
                            resolved?.displayName ||
                            r.detail.productName ||
                            snap?.productName ||
                            r.fileName.replace(/\.json$/i, '');
                        return { fileName: r.fileName, productName, detail: r.detail };
                    }),
                    usedOffline: results.some((r) => r.offline),
                    loading: false,
                    error: null,
                });
            } catch (err) {
                if (cancelled) return;
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    onAuthRevoked();
                    return;
                }
                setFetchState({
                    entries: [],
                    usedOffline: false,
                    loading: false,
                    error: err instanceof Error ? err.message : '拉取对比车型参数失败',
                });
            }
        };
        void run();

        return () => {
            cancelled = true;
        };
    }, [compareList, resolvedByFile, offlineSnapshots, onAuthRevoked]);

    const entries = useMemo(() => {
        if (compareList.length === 0) return [];
        const list = fetchState.entries;
        if (!pinnedCompareFile) return list;
        const pinIdx = list.findIndex((e) => e.fileName === pinnedCompareFile);
        if (pinIdx <= 0) return list;
        return [list[pinIdx], ...list.slice(0, pinIdx), ...list.slice(pinIdx + 1)];
    }, [compareList.length, fetchState.entries, pinnedCompareFile]);

    const hasPinned = Boolean(
        pinnedCompareFile && entries.length >= 2 && entries[0]?.fileName === pinnedCompareFile,
    );
    const shouldFreezePinnedCol = hasPinned && isSplit;

    const loading = compareList.length === 0 ? false : fetchState.loading;
    const error = compareList.length === 0 ? null : fetchState.error;
    const usedOffline = compareList.length === 0 ? false : fetchState.usedOffline;

    const allRows = useMemo(() => {
        const baseRows = buildCompareMatrix(entries);
        if (!hasPinned) return baseRows;
        return baseRows.map((row) => {
            if (row.allEmpty) return row;
            const refNorm = row.values[0].toLowerCase();
            const hasDiffVsRef = row.values.slice(1).some((v) => v.toLowerCase() !== refNorm);
            return { ...row, hasDiff: hasDiffVsRef };
        });
    }, [entries, hasPinned]);

    const diffCount = useMemo(
        () => allRows.filter((r) => !r.allEmpty && r.hasDiff).length,
        [allRows],
    );

    const effectiveOnlyDiff = onlyDiff && diffCount > 0;

    const activeFieldGroup = useMemo(
        () => fieldGroups.find((g) => g.id === selectedGroupId) ?? null,
        [fieldGroups, selectedGroupId],
    );

    const indexedRows = useMemo(
        () =>
            allRows.map((row) => ({
                row,
                lowerHay: [row.name, row.group, ...row.values].join(' ').toLowerCase(),
            })),
        [allRows],
    );

    const visibleRows = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredQuery);
        const allowFields = activeFieldGroup ? new Set(activeFieldGroup.fields) : null;
        return indexedRows
            .filter(({ row, lowerHay }) => {
                if (allowFields && !allowFields.has(row.name)) return false;
                if (hideEmpty && row.allEmpty) return false;
                if (effectiveOnlyDiff && !row.hasDiff) return false;
                if (tokens.length === 0) return true;
                return matchesLowercaseTokens(lowerHay, tokens);
            })
            .map((item) => item.row);
    }, [indexedRows, activeFieldGroup, hideEmpty, effectiveOnlyDiff, deferredQuery]);

    // 预计算分组分隔与相对基准差异掩码，渲染期零 .toLowerCase() 分配
    const displayRows = useMemo<DisplayCompareRow[]>(() => {
        return visibleRows.map((row, rowIdx) => {
            const showGroup = rowIdx === 0 || visibleRows[rowIdx - 1].group !== row.group;
            const refNorm = hasPinned ? (row.values[0]?.toLowerCase() ?? '') : '';
            const diffMask = hasPinned
                ? row.values.map((v, i) => i > 0 && v.toLowerCase() !== refNorm)
                : row.values.map(() => false);
            return {
                key: row.key,
                group: row.group,
                name: row.name,
                values: row.values,
                hasDiff: row.hasDiff,
                showGroup,
                diffMask,
            };
        });
    }, [visibleRows, hasPinned]);

    const paginationKey = `${activeCompareGroupId}|${selectedGroupId}|${hideEmpty ? 1 : 0}|${effectiveOnlyDiff ? 1 : 0}|${deferredQuery}|${viewMode}`;
    const [rowLimitState, setRowLimitState] = useState<{ key: string; limit: number }>({
        key: paginationKey,
        limit: COMPARE_ROW_STEP,
    });
    const visibleRowLimit = rowLimitState.key === paginationKey ? rowLimitState.limit : COMPARE_ROW_STEP;
    const expandVisibleRows = React.useCallback(() => {
        setRowLimitState((prev) => ({
            key: paginationKey,
            limit: (prev.key === paginationKey ? prev.limit : COMPARE_ROW_STEP) + COMPARE_ROW_STEP,
        }));
    }, [paginationKey]);
    const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

    const hasMoreRows = displayRows.length > visibleRowLimit;
    const slicedDisplayRows = useMemo(
        () => (hasMoreRows ? displayRows.slice(0, visibleRowLimit) : displayRows),
        [displayRows, hasMoreRows, visibleRowLimit],
    );

    useEffect(() => {
        if (!hasMoreRows || typeof IntersectionObserver === 'undefined') return;
        const el = loadMoreSentinelRef.current;
        if (!el) return;
        const observer = new IntersectionObserver(
            (items) => {
                if (items.some((it) => it.isIntersecting)) {
                    expandVisibleRows();
                }
            },
            { rootMargin: '240px' },
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [hasMoreRows, slicedDisplayRows.length, expandVisibleRows]);

    const filledCountByIndex = useMemo(() => {
        return entries.map((_, idx) => allRows.reduce((acc, row) => acc + (row.values[idx] ? 1 : 0), 0));
    }, [entries, allRows]);

    // 组内差异化短标签：同车型多配置只保留区分维度（如 V8E · ZR…0001 vs V8E · ZR…0007），单车只保留主车型名（如 E6）
    const orderedCompareList = useMemo(() => {
        if (!pinnedCompareFile) return compareList;
        const idx = compareList.indexOf(pinnedCompareFile);
        if (idx <= 0) return compareList;
        return [compareList[idx], ...compareList.slice(0, idx), ...compareList.slice(idx + 1)];
    }, [compareList, pinnedCompareFile]);

    const compareChipLabels = useMemo(() => {
        return buildMobileDisambiguatedLabels(
            orderedCompareList.map((fileName) => {
                const resolved = resolvedByFile.get(fileName);
                const displayName =
                    resolved?.displayName ||
                    offlineSnapshots[fileName]?.productName ||
                    fileName.replace(/\.json$/i, '');
                return {
                    fileName,
                    displayName,
                    isAliased: resolved?.isAliased,
                    resolved,
                };
            }),
        );
    }, [orderedCompareList, resolvedByFile, offlineSnapshots]);

    const compactLabels = useMemo(() => {
        return buildMobileDisambiguatedLabels(
            entries.map((entry, idx) => {
                const resolved = resolvedByFile.get(entry.fileName);
                return {
                    fileName: entry.fileName,
                    displayName: entry.productName,
                    isAliased: resolved?.isAliased,
                    resolved,
                    filledCount: filledCountByIndex[idx],
                };
            }),
        );
    }, [entries, resolvedByFile, filledCountByIndex]);

    const activeMenuEntryIndex = useMemo(() => {
        if (!activeColMenuFile) return -1;
        return entries.findIndex((e) => e.fileName === activeColMenuFile);
    }, [entries, activeColMenuFile]);
    const activeMenuEntry = activeMenuEntryIndex >= 0 ? entries[activeMenuEntryIndex] : null;

    const handleShareHtml = async () => {
        if (entries.length < 2) return;
        const html = generateStandaloneCompareHtml(entries, allRows, effectiveOnlyDiff);
        const title = `车型对比_${entries.slice(0, 4).map((e) => e.productName.slice(0, 10)).join('_VS_')}`;
        const mode = await shareOrDownloadHtmlReport(html, title);
        onNotify(mode === 'shared' ? '已调起系统分享（HTML 报告）' : '已下载独立 HTML 对比报告');
    };

    const handleCopySummary = async () => {
        if (entries.length < 2) return;
        const text = generateCompareTextSummary(entries, allRows);
        const ok = await copyMobileText(text);
        onNotify(ok ? '已复制差异摘要，可直接粘贴发送' : '复制失败，请检查剪贴板权限');
    };

    const handleConfirmRename = () => {
        if (!activeGroup) return;
        const nextName = renameDraft.trim();
        if (nextName) {
            onRenameCompareGroup(activeGroup.id, nextName);
        }
        setManagingGroup(false);
    };

    const isTableFillMode =
        compareList.length >= 2 && !loading && !error && visibleRows.length > 0 && viewMode === 'table';

    const tableWrapRef = useScrollRestore<HTMLDivElement>(
        `compare:${activeCompareGroupId}:table`,
        { ready: isTableFillMode },
    );
    const cardsScrollRef = useScrollRestore<HTMLElement>(
        `compare:${activeCompareGroupId}:cards`,
        { ready: !loading && !error && visibleRows.length > 0 && viewMode === 'cards' },
    );

    return (
        <div className={`${isTableFillMode ? 'm-compare-page-table' : ''} ${embedded ? 'm-compare-embedded' : ''} ${desktopMode ? 'd-compare-view' : ''}`.trim() || undefined}>
            {reading && (
                <CompareReadingBar name={activeFieldGroup?.name || activeGroup?.name || '对比组'}
                    onToggle={() => setExpanded(true)} diff={diffCount} onlyDiff={effectiveOnlyDiff}
                    onDiff={() => setOnlyDiff(v => !v)} query={query} onQuery={setQuery}
                    onAdd={() => setAddModalOpen(true)} onShare={() => void handleShareHtml()} />
            )}
            {!reading && <header className={`${embedded ? 'm-pane-header' : 'm-header'} m-compare-header`}>
                {/* 多对比组标签栏 */}
                <div className="m-compare-groups-bar" role="tablist" aria-label="对比组切换">
                    {!desktopMode && compareList.length >= 2 && (
                        <button type="button" className="m-reading-done" onClick={() => setExpanded(false)}>完成</button>
                    )}
                    <div className="m-compare-groups-scroll">
                        {compareGroups.map((grp) => {
                            const active = grp.id === activeCompareGroupId;
                            return (
                                <button
                                    key={grp.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    className={`m-compare-group-tab ${active ? 'm-compare-group-tab-active' : ''}`}
                                    onClick={() => onSwitchCompareGroup(grp.id)}
                                >
                                    <span className="m-compare-group-tab-name">{grp.name}</span>
                                    <span className="m-compare-group-tab-count">{grp.files.length}</span>
                                </button>
                            );
                        })}
                        {compareGroups.length < MAX_COMPARE_GROUPS && (
                            <button
                                type="button"
                                className="m-compare-group-add"
                                aria-label="新建对比组"
                                onClick={() => onCreateCompareGroup()}
                            >
                                <IconPlus size={12} />
                                <span>新建组</span>
                            </button>
                        )}
                    </div>
                    {activeGroup && (
                        <button
                            type="button"
                            className={`m-inline-link-btn ${managingGroup ? 'm-inline-link-btn-active' : ''}`}
                            onClick={() => {
                                setRenameDraft(activeGroup.name);
                                setManagingGroup((v) => !v);
                            }}
                        >
                            管理
                        </button>
                    )}
                </div>

                {managingGroup && activeGroup && (
                    <div className="m-preset-inline-form m-compare-group-manage-row">
                        <input
                            className="m-input m-preset-input"
                            maxLength={24}
                            value={renameDraft}
                            placeholder="对比组名称…"
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleConfirmRename();
                                if (e.key === 'Escape') setManagingGroup(false);
                            }}
                        />
                        <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={handleConfirmRename}>
                            保存名称
                        </button>
                        <button
                            type="button"
                            className="m-btn m-btn-sm m-btn-danger"
                            onClick={() => {
                                setManagingGroup(false);
                                onDeleteCompareGroup(activeGroup.id);
                            }}
                        >
                            {compareGroups.length <= 1 ? '清空本组' : '删除本组'}
                        </button>
                    </div>
                )}

                {/* 极简第一行：标题计数 + 加车 + 搜索/管理开关 + 分享 + 清空 */}
                <div className="m-header-row" style={{ marginTop: 6 }}>
                    <div style={{ minWidth: 0 }}>
                        <h1 className="m-title" style={{ fontSize: 'var(--fs-section)' }}>
                            <span className="m-compare-caption">横向对比</span>
                            <span className="m-subtitle" style={{ fontWeight: 400, marginLeft: 6 }}>
                                {compareList.length}/{MAX_COMPARE_VEHICLES} 台
                                {entries.length >= 2
                                    ? diffCount > 0
                                        ? ` · ${hasPinned ? '相对基准差' : '差'} ${diffCount}`
                                        : ' · 全一致'
                                    : ''}
                            </span>
                        </h1>
                    </div>
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className="m-btn m-btn-sm m-btn-primary"
                            style={{ height: 30, padding: '0 10px', fontSize: 'var(--fs-aux)' }}
                            onClick={() => setAddModalOpen(true)}
                        >
                            <IconPlus size={12} />
                            <span>加车</span>
                        </button>
                        {compareList.length > 0 && !isSplit && (
                            <button
                                type="button"
                                className={`m-mini-icon-btn ${toolsOpen || query ? 'm-chip-active' : ''}`}
                                aria-label="搜索与管理车型"
                                aria-expanded={toolsOpen}
                                onClick={() => setToolsOpen((v) => !v)}
                            >
                                <IconSearch size={14} />
                            </button>
                        )}
                        {entries.length >= 2 && (
                            <button
                                type="button"
                                className="m-mini-icon-btn"
                                aria-label="分享对比报告"
                                onClick={() => void handleShareHtml()}
                            >
                                <IconShare size={14} />
                            </button>
                        )}
                        {compareList.length > 0 && (
                            <button
                                type="button"
                                className="m-btn m-btn-sm m-btn-danger"
                                style={{ height: 30, padding: '0 9px', fontSize: 'var(--fs-aux)' }}
                                onClick={onClearCompare}
                            >
                                清空
                            </button>
                        )}
                    </div>
                </div>

                {/* 极简第二行：视图切换（卡片/表格）+ 高频过滤 chips */}
                {entries.length >= 2 && (
                    <div className="m-chips-wrap" style={{ marginTop: 6 }}>
                        <div className="m-chips">
                            <div className="m-compare-mode-pill" role="tablist" aria-label="对比视图模式">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={viewMode === 'table'}
                                    className={`m-compare-mode-btn ${viewMode === 'table' ? 'm-compare-mode-btn-active' : ''}`}
                                    onClick={() => setViewModeOverride({ count: compareList.length, mode: 'table' })}
                                >
                                    表格
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={viewMode === 'cards'}
                                    className={`m-compare-mode-btn ${viewMode === 'cards' ? 'm-compare-mode-btn-active' : ''}`}
                                    onClick={() => setViewModeOverride({ count: compareList.length, mode: 'cards' })}
                                >
                                    卡片
                                </button>
                            </div>
                            <button
                                type="button"
                                className={`m-chip ${effectiveOnlyDiff ? 'm-chip-active' : ''}`}
                                style={{ height: 30, fontSize: 'var(--fs-aux)' }}
                                disabled={diffCount === 0}
                                onClick={() => setOnlyDiff((v) => !v)}
                            >
                                {effectiveOnlyDiff && <IconCheck size={12} />}
                                <span>{hasPinned ? '相对基准差异' : '仅差异'} {diffCount}</span>
                            </button>
                            <button
                                type="button"
                                className={`m-chip ${hideEmpty ? 'm-chip-active' : ''}`}
                                style={{ height: 30, fontSize: 'var(--fs-aux)' }}
                                onClick={() => setHideEmpty((v) => !v)}
                            >
                                {hideEmpty && <IconCheck size={12} />}
                                <span>隐藏空项</span>
                            </button>
                            {hasPinned && (
                                <button
                                    type="button"
                                    className="m-chip m-chip-active"
                                    style={{ height: 30, fontSize: 'var(--fs-aux)' }}
                                    onClick={() => onTogglePinCompareFile(pinnedCompareFile!)}
                                >
                                    <span>取消基准</span>
                                    <IconClose size={11} />
                                </button>
                            )}
                            {fieldGroups.map((g) => (
                                <button
                                    key={g.id}
                                    type="button"
                                    className={`m-chip ${selectedGroupId === g.id ? 'm-chip-active' : ''}`}
                                    style={{ height: 30, fontSize: 'var(--fs-aux)' }}
                                    onClick={() => setSelectedGroupId((prev) => (prev === g.id ? '' : g.id))}
                                >
                                    <span>{g.name}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {/* 宽屏下直接外露紧凑工具条；窄屏保持按需展开抽屉释放顶部空间 */}
                {(isSplit || toolsOpen || compareList.length === 1) && compareList.length > 0 && (
                    <div className={`m-compare-tools-drawer ${isSplit ? 'm-compare-tools-inline' : ''}`}>
                        <div className="m-chips-wrap" style={{ marginTop: 0 }}>
                            <div className="m-chips">
                                {orderedCompareList.map((fileName, idx) => {
                                    const resolved = resolvedByFile.get(fileName);
                                    const fullLabel =
                                        resolved?.displayName ||
                                        offlineSnapshots[fileName]?.productName ||
                                        fileName.replace(/\.json$/i, '');
                                    const shortLabel = compareChipLabels[idx] || fullLabel;
                                    const isPinned = pinnedCompareFile === fileName;
                                    return (
                                        <button
                                            key={fileName}
                                            type="button"
                                            className={`m-chip m-chip-active ${isPinned ? 'm-compare-chip-pinned' : ''}`}
                                            style={{ height: 28, fontSize: 'var(--fs-aux)' }}
                                            title={fullLabel}
                                            onClick={() => onRemoveFromCompare(fileName)}
                                        >
                                            <span className="m-compare-car-idx">{isPinned ? '基' : idx + 1}</span>
                                            <span className="m-chip-label">{shortLabel}</span>
                                            <IconClose size={11} />
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {entries.length >= 2 && (
                            <>
                                <div className="m-search-box">
                                    <span className="m-search-icon">
                                        <IconSearch size={15} />
                                    </span>
                                    <input
                                        className="m-input m-search-input"
                                        style={{ height: 36 }}
                                        placeholder="搜参数或数值"
                                        value={query}
                                        onChange={(e) => setQuery(e.target.value)}
                                    />
                                    {query && (
                                        <button
                                            type="button"
                                            className="m-search-clear"
                                            aria-label="清空"
                                            onClick={() => setQuery('')}
                                        >
                                            <IconClose size={12} />
                                        </button>
                                    )}
                                </div>

                                <div className="m-compare-actions">
                                    <button
                                        type="button"
                                        className="m-btn"
                                        style={{ height: 32, fontSize: 'var(--fs-body)' }}
                                        onClick={() => void handleCopySummary()}
                                    >
                                        <IconCopy size={13} />
                                        <span>复制差异摘要</span>
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                )}
            </header>}

            {usedOffline && (
                <div className="m-banner">
                    <span>部分车型数据来自本地只读离线快照</span>
                </div>
            )}

            <main ref={cardsScrollRef} className={`m-content ${isSplit ? 'm-content-wide' : ''}`} style={isTableFillMode ? undefined : { paddingTop: reading ? 2 : 8 }}>
                {compareList.length < 2 ? (
                    <div className="m-empty">
                        <p style={{ margin: '0 0 14px' }}>
                            当前组已选 {compareList.length} 台车，最多支持 2–{MAX_COMPARE_VEHICLES} 台横向对比。
                        </p>
                        <div className="m-actions-row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                className="m-btn m-btn-primary"
                                onClick={() => setAddModalOpen(true)}
                            >
                                <IconPlus size={14} />
                                <span>直接搜车加入</span>
                            </button>
                            <button type="button" className="m-btn" onClick={onGoAssets}>
                                去车型列表
                            </button>
                        </div>
                    </div>
                ) : loading ? (
                    <div className="m-empty">正在分批拉取 {compareList.length} 台车型参数…</div>
                ) : error ? (
                    <div className="m-error-box">{error}</div>
                ) : visibleRows.length === 0 ? (
                    <div className="m-empty">当前筛选条件下没有可展示的参数行。</div>
                ) : viewMode === 'cards' ? (
                    /* 逐项卡片视图：基准车置顶并高亮相对基准差异（渐进渲染防 500×20 卡顿） */
                    <>
                        <CompareCardsSection
                            rows={slicedDisplayRows}
                            entries={entries}
                            compactLabels={compactLabels}
                            hasPinned={hasPinned}
                            effectiveOnlyDiff={effectiveOnlyDiff}
                        />
                        {hasMoreRows && (
                            <div ref={loadMoreSentinelRef} style={{ textAlign: 'center', padding: '10px 0 14px' }}>
                                <button
                                    type="button"
                                    className="m-btn m-btn-soft"
                                    onClick={expandVisibleRows}
                                >
                                    显示剩余 {displayRows.length - slicedDisplayRows.length} 项参数
                                </button>
                            </div>
                        )}
                    </>
                ) : (
                    /* 紧凑表格视图：宽屏支持「参数项 + 基准车」双列冻结，窄屏自动退化为仅置顶 */
                    <>
                        <CompareTableSection
                            wrapRef={tableWrapRef}
                            rows={slicedDisplayRows}
                            entries={entries}
                            compactLabels={compactLabels}
                            filledCountByIndex={filledCountByIndex}
                            hasPinned={hasPinned}
                            shouldFreezePinnedCol={shouldFreezePinnedCol}
                            effectiveOnlyDiff={effectiveOnlyDiff}
                            onOpenColMenu={setActiveColMenuFile}
                        />
                        {hasMoreRows && (
                            <div ref={loadMoreSentinelRef} style={{ textAlign: 'center', padding: '10px 0 14px' }}>
                                <button
                                    type="button"
                                    className="m-btn m-btn-soft"
                                    onClick={expandVisibleRows}
                                >
                                    显示剩余 {displayRows.length - slicedDisplayRows.length} 项参数
                                </button>
                            </div>
                        )}
                    </>
                )}
            </main>

            {/* 列头轻操作浮层 */}
            {activeMenuEntry && (
                <div
                    className="m-qsearch-backdrop"
                    role="presentation"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) setActiveColMenuFile(null);
                    }}
                >
                    <div className="m-compare-col-menu" role="dialog" aria-modal="true" aria-label="车型列操作">
                        <div className="m-compare-col-menu-head">
                            <div style={{ minWidth: 0 }}>
                                <div className="m-switcher-sheet-title" style={{ fontSize: 'var(--fs-section)' }}>
                                    {activeMenuEntry.productName}
                                </div>
                                <div className="m-subtitle">
                                    有效参数 {filledCountByIndex[activeMenuEntryIndex]} 项
                                    {pinnedCompareFile === activeMenuEntry.fileName ? ' · 当前基准车' : ''}
                                </div>
                            </div>
                            <button
                                type="button"
                                className="m-icon-btn"
                                aria-label="关闭"
                                onClick={() => setActiveColMenuFile(null)}
                            >
                                <IconClose size={14} />
                            </button>
                        </div>
                        <div className="m-compare-col-menu-actions">
                            <button
                                type="button"
                                className="m-btn m-btn-soft m-btn-block"
                                onClick={() => {
                                    onTogglePinCompareFile(activeMenuEntry.fileName);
                                    setActiveColMenuFile(null);
                                }}
                            >
                                {pinnedCompareFile === activeMenuEntry.fileName
                                    ? '取消基准车钉选'
                                    : isSplit
                                        ? '设为基准车（冻结对照）'
                                        : '设为基准车（置顶对照）'}
                            </button>
                            <button
                                type="button"
                                className="m-btn m-btn-block"
                                onClick={() => {
                                    const file = activeMenuEntry.fileName;
                                    setActiveColMenuFile(null);
                                    onOpenAsset(file);
                                }}
                            >
                                查看完整参数详情
                            </button>
                            <button
                                type="button"
                                className="m-btn m-btn-danger m-btn-block"
                                onClick={() => {
                                    const file = activeMenuEntry.fileName;
                                    setActiveColMenuFile(null);
                                    onRemoveFromCompare(file);
                                }}
                            >
                                从当前组移出
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 对比页内「+ 加车」快搜弹窗 */}
            <CompareAddVehicleModal
                open={addModalOpen}
                groupName={activeGroup?.name ?? '当前对比组'}
                resolvedAssets={resolvedAssets}
                compareList={compareList}
                starred={starred}
                recentAssets={recentAssets}
                onClose={() => setAddModalOpen(false)}
                onToggleCompare={onToggleCompare}
            />
        </div>
    );
};

export default React.memo(CompareView);
