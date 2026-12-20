import React, { useEffect, useMemo, useState } from 'react';
import { fetchAssetDetail, MobileApiError } from '../api';
import { buildMobileDisambiguatedLabels, type ResolvedMobileAsset } from '../assetHelpers';
import { copyMobileText } from '../clipboard';
import {
    buildCompareMatrix,
    generateCompareTextSummary,
    generateStandaloneCompareHtml,
    shareOrDownloadHtmlReport,
    type CompareVehicleEntry,
} from '../compareReport';
import type { MobileFieldGroup, OfflineSnapshot } from '../types';
import { IconCheck, IconClose, IconCopy, IconSearch, IconShare } from './Icons';

interface CompareViewProps {
    compareList: string[];
    resolvedByFile: Map<string, ResolvedMobileAsset>;
    fieldGroups: MobileFieldGroup[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    onRemoveFromCompare: (fileName: string) => void;
    onClearCompare: () => void;
    onGoAssets: () => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const CompareView: React.FC<CompareViewProps> = ({
    compareList,
    resolvedByFile,
    fieldGroups,
    offlineSnapshots,
    onRemoveFromCompare,
    onClearCompare,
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
    // 默认「仅看差异」（与桌面端一致，一眼直击核心差异）
    const [onlyDiff, setOnlyDiff] = useState(true);
    const [hideEmpty, setHideEmpty] = useState(true);
    const [selectedGroupId, setSelectedGroupId] = useState('');
    const [query, setQuery] = useState('');
    // 搜索、已选车型增删、导出报告收进可展开工具抽屉，默认释放 ~150px 顶部高度给对比正文
    const [toolsOpen, setToolsOpen] = useState(false);
    // 展示模式：2 车默认表格并排；3+ 车默认「逐项卡片」（免横滚、全宽可读），随时一键切换
    const [viewModeOverride, setViewModeOverride] = useState<{ count: number; mode: 'table' | 'cards' } | null>(null);
    const viewMode: 'table' | 'cards' =
        viewModeOverride?.count === compareList.length
            ? viewModeOverride.mode
            : (compareList.length >= 3 ? 'cards' : 'table');

    useEffect(() => {
        if (compareList.length === 0) return;
        let cancelled = false;
        const run = async () => {
            setFetchState((prev) => ({ ...prev, loading: true, error: null }));
            try {
                const results = await Promise.all(
                    compareList.map(async (fileName) => {
                        const resolved = resolvedByFile.get(fileName);
                        try {
                            const detail = await fetchAssetDetail(fileName);
                            const productName =
                                resolved?.displayName ||
                                detail.productName ||
                                fileName.replace(/\.json$/i, '');
                            return { entry: { fileName, productName, detail }, offline: false };
                        } catch (err) {
                            if (err instanceof MobileApiError && err.kind === 'auth') {
                                throw err;
                            }
                            const snap = offlineSnapshots[fileName];
                            if (snap) {
                                return {
                                    entry: {
                                        fileName,
                                        productName: resolved?.displayName || snap.productName,
                                        detail: snap.detail,
                                    },
                                    offline: true,
                                };
                            }
                            throw err;
                        }
                    }),
                );
                if (cancelled) return;
                setFetchState({
                    entries: results.map((r) => r.entry),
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

    const entries = useMemo(
        () => (compareList.length === 0 ? [] : fetchState.entries),
        [compareList.length, fetchState.entries],
    );
    const loading = compareList.length === 0 ? false : fetchState.loading;
    const error = compareList.length === 0 ? null : fetchState.error;
    const usedOffline = compareList.length === 0 ? false : fetchState.usedOffline;

    const allRows = useMemo(() => buildCompareMatrix(entries), [entries]);

    const diffCount = useMemo(
        () => allRows.filter((r) => !r.allEmpty && r.hasDiff).length,
        [allRows],
    );

    const effectiveOnlyDiff = onlyDiff && diffCount > 0;

    const activeFieldGroup = useMemo(
        () => fieldGroups.find((g) => g.id === selectedGroupId) ?? null,
        [fieldGroups, selectedGroupId],
    );

    const visibleRows = useMemo(() => {
        const q = query.trim().toLowerCase();
        const allowFields = activeFieldGroup ? new Set(activeFieldGroup.fields) : null;
        return allRows.filter((r) => {
            if (allowFields && !allowFields.has(r.name)) return false;
            if (hideEmpty && r.allEmpty) return false;
            if (effectiveOnlyDiff && !r.hasDiff) return false;
            if (!q) return true;
            return (
                r.name.toLowerCase().includes(q) ||
                r.group.toLowerCase().includes(q) ||
                r.values.some((v) => v.toLowerCase().includes(q))
            );
        });
    }, [allRows, activeFieldGroup, hideEmpty, effectiveOnlyDiff, query]);

    const filledCountByIndex = useMemo(() => {
        return entries.map((_, idx) => allRows.reduce((acc, row) => acc + (row.values[idx] ? 1 : 0), 0));
    }, [entries, allRows]);

    // 组内差异化短标签：同车型多配置只保留区分维度（如 V8E · ZR…0001 vs V8E · ZR…0007），单车只保留主车型名（如 E6）
    const compareChipLabels = useMemo(() => {
        return buildMobileDisambiguatedLabels(
            compareList.map((fileName) => {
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
    }, [compareList, resolvedByFile, offlineSnapshots]);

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

    const handleShareHtml = async () => {
        if (entries.length < 2) return;
        const html = generateStandaloneCompareHtml(entries, allRows, effectiveOnlyDiff);
        const title = `车型对比_${entries.map((e) => e.productName.slice(0, 10)).join('_VS_')}`;
        const mode = await shareOrDownloadHtmlReport(html, title);
        onNotify(mode === 'shared' ? '已调起系统分享（HTML 报告）' : '已下载独立 HTML 对比报告');
    };

    const handleCopySummary = async () => {
        if (entries.length < 2) return;
        const text = generateCompareTextSummary(entries, allRows);
        const ok = await copyMobileText(text);
        onNotify(ok ? '已复制差异摘要，可直接粘贴发送' : '复制失败，请检查剪贴板权限');
    };

    const isTableFillMode =
        compareList.length >= 2 && !loading && !error && visibleRows.length > 0 && viewMode === 'table';

    return (
        <div className={isTableFillMode ? 'm-compare-page-table' : undefined}>
            <header className="m-header m-compare-header">
                {/* 极简第一行：标题计数 + 搜索/管理开关 + 分享 + 清空 */}
                <div className="m-header-row">
                    <div style={{ minWidth: 0 }}>
                        <h1 className="m-title" style={{ fontSize: "var(--fs-section)" }}>
                            横向对比
                            <span className="m-subtitle" style={{ fontWeight: 400, marginLeft: 6 }}>
                                {compareList.length} 台
                                {entries.length >= 2 ? (diffCount > 0 ? ` · 差 ${diffCount}` : ' · 全一致') : ''}
                            </span>
                        </h1>
                    </div>
                    {compareList.length > 0 && (
                        <div className="m-actions-row">
                            <button
                                type="button"
                                className={`m-mini-icon-btn ${toolsOpen || query ? 'm-chip-active' : ''}`}
                                aria-label="搜索与管理车型"
                                onClick={() => setToolsOpen((v) => !v)}
                            >
                                <IconSearch size={14} />
                            </button>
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
                            <button
                                type="button"
                                className="m-btn m-btn-sm m-btn-danger"
                                style={{ height: 30, padding: '0 9px', fontSize: "var(--fs-aux)" }}
                                onClick={onClearCompare}
                            >
                                清空
                            </button>
                        </div>
                    )}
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
                                style={{ height: 30, fontSize: "var(--fs-aux)" }}
                                disabled={diffCount === 0}
                                onClick={() => setOnlyDiff((v) => !v)}
                            >
                                {effectiveOnlyDiff && <IconCheck size={12} />}
                                <span>仅差异 {diffCount}</span>
                            </button>
                            <button
                                type="button"
                                className={`m-chip ${hideEmpty ? 'm-chip-active' : ''}`}
                                style={{ height: 30, fontSize: "var(--fs-aux)" }}
                                onClick={() => setHideEmpty((v) => !v)}
                            >
                                {hideEmpty && <IconCheck size={12} />}
                                <span>藏全空</span>
                            </button>
                            {fieldGroups.map((g) => (
                                <button
                                    key={g.id}
                                    type="button"
                                    className={`m-chip ${selectedGroupId === g.id ? 'm-chip-active' : ''}`}
                                    style={{ height: 30, fontSize: "var(--fs-aux)" }}
                                    onClick={() => setSelectedGroupId((prev) => (prev === g.id ? '' : g.id))}
                                >
                                    <span>{g.name}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {/* 按需展开的工具抽屉：搜索 + 增删已选车型 + 导出/复制 */}
                {(toolsOpen || compareList.length === 1) && compareList.length > 0 && (
                    <div className="m-compare-tools-drawer">
                        <div className="m-chips-wrap" style={{ marginTop: 0 }}>
                            <div className="m-chips">
                                {compareList.map((fileName, idx) => {
                                    const resolved = resolvedByFile.get(fileName);
                                    const fullLabel =
                                        resolved?.displayName ||
                                        offlineSnapshots[fileName]?.productName ||
                                        fileName.replace(/\.json$/i, '');
                                    const shortLabel = compareChipLabels[idx] || fullLabel;
                                    return (
                                        <button
                                            key={fileName}
                                            type="button"
                                            className="m-chip m-chip-active"
                                            style={{ height: 28, fontSize: "var(--fs-aux)" }}
                                            title={fullLabel}
                                            onClick={() => onRemoveFromCompare(fileName)}
                                        >
                                            <span className="m-compare-car-idx">{idx + 1}</span>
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
                                        placeholder="搜索参数名或数值…"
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
                                        className="m-btn m-btn-soft"
                                        style={{ height: 32, fontSize: "var(--fs-body)" }}
                                        onClick={() => void handleShareHtml()}
                                    >
                                        <IconShare size={14} />
                                        <span>分享 HTML 报告</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="m-btn"
                                        style={{ height: 32, fontSize: "var(--fs-body)" }}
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
            </header>

            {usedOffline && (
                <div className="m-banner">
                    <span>部分车型数据来自本地只读离线快照</span>
                </div>
            )}

            <main className="m-content" style={isTableFillMode ? undefined : { paddingTop: 8 }}>
                {compareList.length < 2 ? (
                    <div className="m-empty">
                        <p style={{ margin: '0 0 14px' }}>
                            请先在「车型资产」中勾选 2–5 台车型加入对比。
                        </p>
                        <button type="button" className="m-btn m-btn-primary" onClick={onGoAssets}>
                            去选择车型
                        </button>
                    </div>
                ) : loading ? (
                    <div className="m-empty">正在并发拉取 {compareList.length} 台车型参数…</div>
                ) : error ? (
                    <div className="m-error-box">{error}</div>
                ) : visibleRows.length === 0 ? (
                    <div className="m-empty">当前筛选条件下没有可展示的参数行。</div>
                ) : viewMode === 'cards' ? (
                    /* 逐项卡片视图：3–5 车全宽纵排对照，彻底告别横滚与厚表头 */
                    <div className="m-compare-card-list">
                        {(() => {
                            let prevGroup = '';
                            return visibleRows.map((row) => {
                                const showGroup = row.group !== prevGroup;
                                prevGroup = row.group;
                                return (
                                    <React.Fragment key={row.key}>
                                        {showGroup && (
                                            <div className="m-compare-group-title">{row.group}</div>
                                        )}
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
                                                    return (
                                                        <div key={entry.fileName} className="m-compare-param-line">
                                                            <span className="m-compare-param-car" title={entry.productName}>
                                                                <span className="m-compare-car-idx">{idx + 1}</span>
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
                                );
                            });
                        })()}
                    </div>
                ) : (
                    /* 紧凑表格视图：单行粘性薄表头（轻点看全名与有效项数） */
                    <div className="m-compare-wrap">
                        <table className="m-compare-table">
                            <thead>
                                <tr>
                                    <th>参数项</th>
                                    {entries.map((entry, idx) => (
                                        <th key={entry.fileName}>
                                            <button
                                                type="button"
                                                className="m-compare-th-btn"
                                                title={`${entry.productName}（有效 ${filledCountByIndex[idx]} 项）`}
                                                onClick={() =>
                                                    onNotify(`#${idx + 1} ${entry.productName} · 有效 ${filledCountByIndex[idx]} 项`)
                                                }
                                            >
                                                <span className="m-compare-th-name">
                                                    <span className="m-compare-car-idx">{idx + 1}</span>
                                                    <span>{compactLabels[idx]}</span>
                                                </span>
                                            </button>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {(() => {
                                    let prevGroup = '';
                                    return visibleRows.map((row) => {
                                        const showGroup = row.group !== prevGroup;
                                        prevGroup = row.group;
                                        return (
                                            <React.Fragment key={row.key}>
                                                {showGroup && (
                                                    <tr className="m-compare-group">
                                                        <td colSpan={entries.length + 1}>
                                                            <span className="m-compare-group-label">{row.group}</span>
                                                        </td>
                                                    </tr>
                                                )}
                                                <tr className={!effectiveOnlyDiff && row.hasDiff ? 'm-compare-diff' : ''}>
                                                    <th>{row.name}</th>
                                                    {row.values.map((val, i) => (
                                                        <td key={i}>{val || '—'}</td>
                                                    ))}
                                                </tr>
                                            </React.Fragment>
                                        );
                                    });
                                })()}
                            </tbody>
                        </table>
                    </div>
                )}
            </main>
        </div>
    );
};

export default CompareView;
