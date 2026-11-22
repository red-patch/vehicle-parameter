import React, { useEffect, useMemo, useState } from 'react';
import { fetchAssetDetail, MobileApiError } from '../api';
import {
    buildCompareMatrix,
    generateCompareTextSummary,
    generateStandaloneCompareHtml,
    shareOrDownloadHtmlReport,
    type CompareVehicleEntry,
} from '../compareReport';
import type { MobileAssetSummary, MobileFieldGroup, OfflineSnapshot } from '../types';
import { IconCheck, IconClose, IconCopy, IconSearch, IconShare } from './Icons';

interface CompareViewProps {
    compareList: string[];
    assetsByFile: Map<string, MobileAssetSummary>;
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
    assetsByFile,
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
    const [onlyDiff, setOnlyDiff] = useState(false);
    const [hideEmpty, setHideEmpty] = useState(true);
    const [selectedGroupId, setSelectedGroupId] = useState('');
    const [query, setQuery] = useState('');

    useEffect(() => {
        if (compareList.length === 0) return;
        let cancelled = false;
        const run = async () => {
            setFetchState((prev) => ({ ...prev, loading: true, error: null }));
            try {
                const results = await Promise.all(
                    compareList.map(async (fileName) => {
                        try {
                            const detail = await fetchAssetDetail(fileName);
                            const productName =
                                detail.productName ||
                                assetsByFile.get(fileName)?.productName ||
                                fileName.replace(/\.json$/i, '');
                            return { entry: { fileName, productName, detail }, offline: false };
                        } catch (err) {
                            if (err instanceof MobileApiError && err.kind === 'auth') {
                                throw err;
                            }
                            const snap = offlineSnapshots[fileName];
                            if (snap) {
                                return {
                                    entry: { fileName, productName: snap.productName, detail: snap.detail },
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
    }, [compareList, assetsByFile, offlineSnapshots, onAuthRevoked]);

    const entries = useMemo(
        () => (compareList.length === 0 ? [] : fetchState.entries),
        [compareList.length, fetchState.entries],
    );
    const loading = compareList.length === 0 ? false : fetchState.loading;
    const error = compareList.length === 0 ? null : fetchState.error;
    const usedOffline = compareList.length === 0 ? false : fetchState.usedOffline;

    const allRows = useMemo(() => buildCompareMatrix(entries), [entries]);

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
            if (onlyDiff && !r.hasDiff) return false;
            if (!q) return true;
            return (
                r.name.toLowerCase().includes(q) ||
                r.group.toLowerCase().includes(q) ||
                r.values.some((v) => v.toLowerCase().includes(q))
            );
        });
    }, [allRows, activeFieldGroup, hideEmpty, onlyDiff, query]);

    const diffCount = useMemo(
        () => allRows.filter((r) => !r.allEmpty && r.hasDiff).length,
        [allRows],
    );

    const handleShareHtml = async () => {
        if (entries.length < 2) return;
        const html = generateStandaloneCompareHtml(entries, allRows, onlyDiff);
        const title = `车型对比_${entries.map((e) => e.productName.slice(0, 10)).join('_VS_')}`;
        const mode = await shareOrDownloadHtmlReport(html, title);
        onNotify(mode === 'shared' ? '已调起系统分享（HTML 报告）' : '已下载独立 HTML 对比报告');
    };

    const handleCopySummary = async () => {
        if (entries.length < 2) return;
        const text = generateCompareTextSummary(entries, allRows);
        try {
            await navigator.clipboard.writeText(text);
            onNotify('已复制差异摘要，可直接粘贴发送');
        } catch {
            onNotify('复制失败，请检查剪贴板权限');
        }
    };

    return (
        <div>
            <header className="m-header">
                <div className="m-header-row" style={{ marginBottom: 8 }}>
                    <div>
                        <h1 className="m-title">横向对比</h1>
                        <div className="m-subtitle">
                            已选 {compareList.length} 台车
                            {entries.length >= 2 ? ` · 差异 ${diffCount} 项` : '（至少选 2 台开始对比）'}
                        </div>
                    </div>
                    {compareList.length > 0 && (
                        <button type="button" className="m-btn m-btn-sm m-btn-danger" onClick={onClearCompare}>
                            清空
                        </button>
                    )}
                </div>

                {compareList.length > 0 && (
                    <div className="m-chips-wrap" style={{ marginTop: 4 }}>
                        <div className="m-chips">
                            {compareList.map((fileName) => {
                                const item = assetsByFile.get(fileName);
                                const label =
                                    item?.productName ||
                                    offlineSnapshots[fileName]?.productName ||
                                    fileName.replace(/\.json$/i, '');
                                return (
                                    <button
                                        key={fileName}
                                        type="button"
                                        className="m-chip m-chip-active"
                                        title={label}
                                        onClick={() => onRemoveFromCompare(fileName)}
                                    >
                                        <span className="m-chip-label">{label}</span>
                                        <IconClose size={12} />
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {entries.length >= 2 && (
                    <>
                        <div className="m-search-box" style={{ marginTop: 8 }}>
                            <span className="m-search-icon">
                                <IconSearch size={16} />
                            </span>
                            <input
                                className="m-input m-search-input"
                                placeholder="筛选对比参数名或数值…"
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

                        <div className="m-chips-wrap">
                            <div className="m-chips">
                                <button
                                    type="button"
                                    className={`m-chip ${onlyDiff ? 'm-chip-active' : ''}`}
                                    onClick={() => setOnlyDiff((v) => !v)}
                                >
                                    {onlyDiff && <IconCheck size={13} />}
                                    <span>仅看差异 ({diffCount})</span>
                                </button>
                                <button
                                    type="button"
                                    className={`m-chip ${hideEmpty ? 'm-chip-active' : ''}`}
                                    onClick={() => setHideEmpty((v) => !v)}
                                >
                                    {hideEmpty && <IconCheck size={13} />}
                                    <span>隐藏全空</span>
                                </button>
                                {fieldGroups.map((g) => (
                                    <button
                                        key={g.id}
                                        type="button"
                                        className={`m-chip ${selectedGroupId === g.id ? 'm-chip-active' : ''}`}
                                        onClick={() => setSelectedGroupId((prev) => (prev === g.id ? '' : g.id))}
                                    >
                                        <span>{g.name}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="m-compare-actions">
                            <button
                                type="button"
                                className="m-btn m-btn-soft"
                                onClick={() => void handleShareHtml()}
                            >
                                <IconShare size={15} />
                                <span>分享 HTML 报告</span>
                            </button>
                            <button
                                type="button"
                                className="m-btn"
                                onClick={() => void handleCopySummary()}
                            >
                                <IconCopy size={14} />
                                <span>复制差异摘要</span>
                            </button>
                        </div>
                    </>
                )}
            </header>

            {usedOffline && (
                <div className="m-banner">
                    <span>部分车型数据来自本地只读离线快照</span>
                </div>
            )}

            <main className="m-content">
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
                ) : (
                    <div className="m-compare-wrap">
                        <table className="m-compare-table">
                            <thead>
                                <tr>
                                    <th>参数项</th>
                                    {entries.map((entry) => (
                                        <th key={entry.fileName}>{entry.productName}</th>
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
                                                <tr className={row.hasDiff ? 'm-compare-diff' : ''}>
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
