import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { MobileApiError } from '../api';
import {
    fetchAssetHistoryCached,
    fetchAssetHistorySnapshotCached,
    fetchMobileAssetDetailCached,
    getCachedMobileAssetDetail,
} from '../searchHelpers';
import {
    diffParamsAgainstSnapshot,
    formatHistorySourceLabel,
    type ResolvedMobileAsset,
    type SnapshotDiffRow,
} from '../assetHelpers';
import { VehicleMetrics } from './VehicleMetrics';
import { VehicleGroups } from './VehicleGroups';
import { copyMobileText } from '../clipboard';
import {
    formatParamValue,
    generateSingleVehicleCardHtml,
    shareOrDownloadHtmlReport,
} from '../compareReport';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { loadSessionSnapshot, patchAssetDetailSession } from '../sessionContinuity';
import { formatSnapshotClock, type MobileLabId } from '../storage';
import { AssetLabMenu } from './AssetLabMenu';
import type {
    MobileAssetDetail,
    MobileAssetParam,
    MobileFieldGroup,
    MobileHistoryEntry,
    OfflineSnapshot,
} from '../types';
import {
    IconCard,
    IconCheck,
    IconChevronDown,
    IconChevronLeft,
    IconClose,
    IconCopy,
    IconPlus,
    IconSearch,
    IconStar,
} from './Icons';

interface AssetDetailViewProps {
    fileName: string;
    resolved?: ResolvedMobileAsset;
    fieldGroups: MobileFieldGroup[];
    isStarred: boolean;
    inCompare: boolean;
    offlineEnabled: boolean;
    snapshot?: OfflineSnapshot;
    embedded?: boolean;
    onBack: () => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onSaveSnapshot: (fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onSendToLab?: (labId: MobileLabId, fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const AssetDetailView: React.FC<AssetDetailViewProps> = ({
    fileName,
    resolved,
    fieldGroups,
    isStarred,
    inCompare,
    offlineEnabled,
    snapshot,
    embedded = false,
    onBack,
    onToggleStar,
    onToggleCompare,
    onSaveSnapshot,
    onRemoveSnapshot,
    onSendToLab,
    onAuthRevoked,
    onNotify,
}) => {
    const summary = resolved?.asset;
    const [initialSession] = useState(() => loadSessionSnapshot().assetDetail);
    const [detailTab, setDetailTab] = useState<'params' | 'history'>(initialSession.tab);
    const [detailTools, setDetailTools] = useState(false);
    const [loadState, setLoadState] = useState<{
        file: string;
        detail: MobileAssetDetail | null;
        fromOffline: boolean;
        loading: boolean;
        error: string | null;
    }>(() => {
        const cached = getCachedMobileAssetDetail(fileName);
        if (cached) {
            return {
                file: fileName,
                detail: cached,
                fromOffline: false,
                loading: false,
                error: null,
            };
        }
        return {
            file: fileName,
            detail: snapshot?.detail ?? null,
            fromOffline: false,
            loading: true,
            error: null,
        };
    });
    const [query, setQuery] = useState(initialSession.query);
    const deferredQuery = useDeferredValue(query);
    const [hideEmpty, setHideEmpty] = useState(initialSession.hideEmpty);
    const [selectedGroupId, setSelectedGroupId] = useState<string>(initialSession.selectedGroupId);

    useEffect(() => {
        patchAssetDetailSession({
            tab: detailTab,
            query,
            hideEmpty,
            selectedGroupId,
        });
    }, [detailTab, query, hideEmpty, selectedGroupId]);

    // 只读版本历史状态（ADR-0004：仅查时间线与差异，无任何写操作）
    const [historyState, setHistoryState] = useState<{
        file: string;
        loaded: boolean;
        loading: boolean;
        entries: MobileHistoryEntry[];
        error: string | null;
    }>({ file: '', loaded: false, loading: false, entries: [], error: null });
    const [expandedSnapId, setExpandedSnapId] = useState<string | null>(null);
    const [expandedDiffAllIds, setExpandedDiffAllIds] = useState<Set<string>>(() => new Set());
    const [snapDiffs, setSnapDiffs] = useState<
        Record<string, { loading: boolean; rows?: SnapshotDiffRow[]; error?: string }>
    >({});

    // 左栏连续切换车型时重置历史展开状态，避免旧车快照展开残留
    useEffect(() => {
        setExpandedSnapId(null);
        setSnapDiffs({});
    }, [fileName]);

    useEffect(() => {
        let cancelled = false;
        const cached = getCachedMobileAssetDetail(fileName);
        if (cached) {
            setLoadState({
                file: fileName,
                detail: cached,
                fromOffline: false,
                loading: false,
                error: null,
            });
            return;
        }
        const run = async () => {
            setLoadState((prev) => ({
                file: fileName,
                detail: prev.file === fileName ? prev.detail : (snapshot?.detail ?? null),
                fromOffline: false,
                loading: true,
                error: null,
            }));
            try {
                const data = await fetchMobileAssetDetailCached(fileName);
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

    // 切到「版本历史」时按需拉取只读时间线
    useEffect(() => {
        if (detailTab !== 'history') return;
        if (historyState.file === fileName && (historyState.loaded || historyState.loading)) return;
        let cancelled = false;
        const run = async () => {
            setHistoryState({ file: fileName, loaded: false, loading: true, entries: [], error: null });
            try {
                const entries = await fetchAssetHistoryCached(fileName);
                if (cancelled) return;
                setHistoryState({ file: fileName, loaded: true, loading: false, entries, error: null });
            } catch (err) {
                if (cancelled) return;
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    onAuthRevoked();
                    return;
                }
                setHistoryState({
                    file: fileName,
                    loaded: true,
                    loading: false,
                    entries: [],
                    error: err instanceof Error ? err.message : '加载版本历史失败',
                });
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [detailTab, fileName, historyState.file, historyState.loaded, historyState.loading, onAuthRevoked]);

    const { detail, fromOffline, loading, error } = loadState;
    const scrollRef = useScrollRestore<HTMLElement>(`mobile:asset-detail:${fileName}:${detailTab}`, {
        ready:
            detailTab === 'params'
                ? Boolean(detail) && !loading
                : historyState.loaded && !historyState.loading,
    });

    const displayName =
        resolved?.displayName ||
        detail?.productName ||
        summary?.productName ||
        snapshot?.productName ||
        fileName.replace(/\.json$/i, '');

    const revCount = detail?.revisionCount ?? summary?.revisionCount ?? 1;
    const primaryAnnounceNo = summary?.announceNos[0] || '';

    const model = summary?.vehicleModel;
    const title = model && !resolved?.isAliased
        ? displayName.split(/\s+/).filter(word => word !== model).join(' ') || displayName
        : displayName;
    const manufacturer = resolved?.manufacturer || summary?.manufacturerRaw;
    const activeFieldGroup = useMemo(
        () => fieldGroups.find((g) => g.id === selectedGroupId) ?? null,
        [fieldGroups, selectedGroupId],
    );

    // 预计算每个参数行的小写检索文本与格式化值，减少输入过滤时的重复计算
    const indexedParams = useMemo(() => {
        const params = detail?.parameters ?? [];
        return params.map((p) => {
            const val = formatParamValue(p.value);
            const name = (p.name || '').trim();
            const group = (p.group || '基本参数').trim() || '基本参数';
            const lowerHay = `${name}\n${val}\n${group}`.toLowerCase();
            return { param: p, val, name, group, lowerHay };
        });
    }, [detail]);

    const grouped = useMemo(() => {
        const q = deferredQuery.trim().toLowerCase();
        const allowFields = activeFieldGroup ? new Set(activeFieldGroup.fields) : null;
        const groups = new Map<string, Array<{ param: MobileAssetParam; val: string }>>();

        for (const item of indexedParams) {
            if (hideEmpty && !item.val) continue;
            if (allowFields && !allowFields.has(item.name)) continue;
            if (q && !item.lowerHay.includes(q)) continue;
            const entry = { param: item.param, val: item.val };
            const list = groups.get(item.group);
            if (list) list.push(entry);
            else groups.set(item.group, [entry]);
        }
        return [...groups.entries()];
    }, [indexedParams, deferredQuery, hideEmpty, activeFieldGroup]);

    const handleShareCard = async () => {
        if (!detail) return;
        const html = generateSingleVehicleCardHtml(displayName, detail, activeFieldGroup);
        const mode = await shareOrDownloadHtmlReport(html, `${displayName}_参数名片`);
        onNotify(mode === 'shared' ? '已调起系统分享（参数名片）' : '已下载单车参数名片 HTML');
    };

    const copyValue = async (name: string, value: string) => {
        if (!value) return;
        const ok = await copyMobileText(value);
        onNotify(ok ? `已复制「${name}」` : '复制失败，请长按文本复制');
    };

    const handleToggleSnapshotDiff = async (entry: MobileHistoryEntry) => {
        if (expandedSnapId === entry.id) {
            setExpandedSnapId(null);
            return;
        }
        setExpandedSnapId(entry.id);
        if (snapDiffs[entry.id]?.rows || snapDiffs[entry.id]?.loading) return;

        setSnapDiffs((prev) => ({ ...prev, [entry.id]: { loading: true } }));
        try {
            const snapDetail = await fetchAssetHistorySnapshotCached(fileName, entry.id);
            const rows = diffParamsAgainstSnapshot(detail?.parameters ?? [], snapDetail.parameters ?? []);
            setSnapDiffs((prev) => ({ ...prev, [entry.id]: { loading: false, rows } }));
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                onAuthRevoked();
                return;
            }
            setSnapDiffs((prev) => ({
                ...prev,
                [entry.id]: {
                    loading: false,
                    error: err instanceof Error ? err.message : '读取历史快照失败',
                },
            }));
        }
    };

    const subMetaParts = [
        resolved?.vehicleFamily,
        resolved?.modelYear,
        summary?.variant,
        resolved?.admissionLevel ? `${resolved.admissionLevel}级` : null,
        revCount > 1 ? `v${revCount}` : null,
        detail ? `${detail.parameters.length} 项` : null,
        detail?.updatedAt ? detail.updatedAt.slice(0, 10) : null,
    ].filter(Boolean) as string[];

    return (
        <div className={embedded ? 'm-vehicle-detail m-pane-inner' : 'm-vehicle-detail'}>
            <header className={`m-detail-tools ${embedded ? 'm-pane-header' : 'm-header'}`} data-open={detailTools || detailTab === 'history'}>
                <div className="m-header-row">
                    {!embedded && (
                        <button type="button" className="m-btn m-btn-sm" onClick={onBack}>
                            <IconChevronLeft size={16} />
                            <span>返回</span>
                        </button>
                    )}
                    <div className="m-actions-row">
                        {onSendToLab && detail && (
                            <AssetLabMenu key={fileName} onSend={id => onSendToLab(id, fileName, displayName, detail)} />
                        )}
                        <button
                            type="button"
                            className={`m-icon-btn ${isStarred ? 'm-icon-btn-star' : ''}`}
                            aria-label={isStarred ? '取消收藏' : '收藏'}
                            onClick={() => onToggleStar(fileName)}
                        >
                            <IconStar size={15} filled={isStarred} />
                        </button>
                        <button
                            type="button"
                            className={`m-btn m-btn-sm ${inCompare ? 'm-btn-primary' : ''}`}
                            onClick={() => onToggleCompare(fileName)}
                        >
                            {inCompare ? <IconCheck size={14} /> : <IconPlus size={14} />}
                            <span>{inCompare ? '已选对比' : '对比'}</span>
                        </button>
                    </div>
                </div>

                <div className="m-vehicle-heading">
                    <h1 title={displayName}>{title}</h1>
                    <div>{[model, manufacturer].filter(Boolean).join(' · ')}</div>
                </div>
                {resolved?.isAliased && (
                    <div className="m-subtitle" style={{ marginTop: 2 }}>
                        原名：{resolved.asset.productName}
                    </div>
                )}
                <div className="m-subtitle" style={{ marginTop: 3 }}>
                    {subMetaParts.length > 0 ? subMetaParts.join(' · ') : '加载中…'}
                </div>

                {/* 参数明细 / 版本历史（只读）切换 */}
                {!fromOffline && (
                    <div className="m-seg m-seg-full m-seg-2" role="tablist" style={{ marginTop: 9 }}>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={detailTab === 'params'}
                            className={`m-seg-btn ${detailTab === 'params' ? 'm-seg-btn-active' : ''}`}
                            onClick={() => setDetailTab('params')}
                        >
                            参数明细
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={detailTab === 'history'}
                            className={`m-seg-btn ${detailTab === 'history' ? 'm-seg-btn-active' : ''}`}
                            onClick={() => setDetailTab('history')}
                        >
                            版本历史{revCount > 1 ? ` (v${revCount})` : ''}
                        </button>
                    </div>
                )}

                {detailTab === 'params' && (
                    <>
                        <div className="m-detail-search">
                        <div className="m-search-box">
                            <span className="m-search-icon">
                                <IconSearch size={16} />
                            </span>
                            <input
                                className="m-input m-search-input"
                                aria-label="搜索参数名或参数值"
                                placeholder="搜参数名或数值"
                                value={query}
                                onChange={(e) => {
                                    setQuery(e.target.value);
                                    if (scrollRef.current) scrollRef.current.scrollTop = 0;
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

                        <button type="button" className="m-detail-options"
                            aria-expanded={detailTools} onClick={() => setDetailTools(v => !v)}>
                            {detailTools ? '收起' : selectedGroupId ? '已筛选' : fromOffline ? '筛选' : '筛选与版本'}
                        </button>
                        </div>
                        <div className="m-chips-wrap">
                            <div className="m-chips">
                                <button
                                    type="button"
                                    className={`m-chip ${hideEmpty ? 'm-chip-active' : ''}`}
                                    onClick={() => setHideEmpty((v) => !v)}
                                >
                                    {hideEmpty && <IconCheck size={13} />}
                                    <span>{hideEmpty ? '仅看已填' : '含空值'}</span>
                                </button>
                                {primaryAnnounceNo && (
                                    <button
                                        type="button"
                                        className="m-chip"
                                        onClick={() => void copyValue('公告号', primaryAnnounceNo)}
                                    >
                                        <IconCopy size={12} />
                                        <span>{primaryAnnounceNo}</span>
                                    </button>
                                )}
                                {detail && (
                                    <button
                                        type="button"
                                        className="m-chip"
                                        onClick={() => void handleShareCard()}
                                    >
                                        <IconCard size={13} />
                                        <span>参数名片</span>
                                    </button>
                                )}
                                {offlineEnabled && detail && !fromOffline && (
                                    <button
                                        type="button"
                                        className={`m-chip ${snapshot ? 'm-chip-active' : ''}`}
                                        onClick={() =>
                                            snapshot
                                                ? onRemoveSnapshot(fileName)
                                                : onSaveSnapshot(fileName, displayName, detail)
                                        }
                                    >
                                        <span>{snapshot ? '移除离线' : '离线保留'}</span>
                                    </button>
                                )}
                                {fieldGroups.map((g) => (
                                    <button
                                        key={g.id}
                                        type="button"
                                        className={`m-chip ${selectedGroupId === g.id ? 'm-chip-active' : ''}`}
                                        onClick={() => setSelectedGroupId((prev) => (prev === g.id ? '' : g.id))}
                                    >
                                        <span>{g.name} ({g.fields.length})</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </>
                )}
            </header>

            {fromOffline && snapshot && (
                <div className="m-banner">
                    <span>当前处于离线快照（只读）· 同步于 {formatSnapshotClock(snapshot.savedAtMs)}</span>
                </div>
            )}

            <main ref={scrollRef} className="m-content m-vehicle-content">
                {detailTab === 'history' ? (
                    historyState.loading ? (
                        <div className="m-empty">正在读取版本历史时间线…</div>
                    ) : historyState.error ? (
                        <div className="m-error-box">{historyState.error}</div>
                    ) : historyState.entries.length === 0 ? (
                        <div className="m-empty">
                            该车型当前仅有 1 个活体版本，尚未产生历史修订快照。
                        </div>
                    ) : (
                        <div className="m-history-list">
                            <div className="m-subtitle" style={{ padding: '0 2px 2px' }}>
                                共 {historyState.entries.length} 条历史快照（只读 · 轻点查看与当前活体差异）
                            </div>
                            {historyState.entries.map((entry) => {
                                const isOpen = expandedSnapId === entry.id;
                                const diffInfo = snapDiffs[entry.id];
                                return (
                                    <section key={entry.id} className="m-history-card">
                                        <button
                                            type="button"
                                            className="m-history-head"
                                            onClick={() => void handleToggleSnapshotDiff(entry)}
                                        >
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                                    <span className="m-tag-mini m-tag-mini-brand">
                                                        {formatHistorySourceLabel(entry.source)}
                                                    </span>
                                                    <span style={{ fontSize: "var(--fs-body)", fontWeight: 600 }}>
                                                        {entry.capturedAt.replace('T', ' ').slice(0, 16)}
                                                    </span>
                                                </div>
                                                {(entry.note || entry.sourceFile) && (
                                                    <div className="m-subtitle" style={{ marginTop: 3 }}>
                                                        {entry.note || entry.sourceFile}
                                                    </div>
                                                )}
                                                {entry.diffSummary && (
                                                    <div className="m-subtitle" style={{ marginTop: 2 }}>
                                                        当时变更：+{entry.diffSummary.added} 新增 · ~{entry.diffSummary.modified} 修改
                                                    </div>
                                                )}
                                            </div>
                                            <span className={`m-group-chevron ${isOpen ? '' : 'm-group-chevron-closed'}`}>
                                                <IconChevronDown size={15} />
                                            </span>
                                        </button>

                                        {isOpen && (
                                            <div className="m-history-diff-list">
                                                {diffInfo?.loading ? (
                                                    <div className="m-subtitle" style={{ padding: '8px 0', textAlign: 'center' }}>
                                                        正在对比该历史快照与当前活体…
                                                    </div>
                                                ) : diffInfo?.error ? (
                                                    <div className="m-error-box">{diffInfo.error}</div>
                                                ) : !diffInfo?.rows || diffInfo.rows.length === 0 ? (
                                                    <div className="m-subtitle" style={{ padding: '6px 0', textAlign: 'center' }}>
                                                        该历史快照与当前活体参数内容一致。
                                                    </div>
                                                ) : (
                                                    <>
                                                        <div className="m-subtitle">
                                                            与当前活体共有 {diffInfo.rows.length} 项差异（旧快照 → 当前）
                                                        </div>
                                                        {(expandedDiffAllIds.has(entry.id)
                                                            ? diffInfo.rows
                                                            : diffInfo.rows.slice(0, 80)
                                                        ).map((row) => (
                                                            <div key={row.key} className="m-history-diff-row">
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                                                                    <span className={`m-diff-badge m-diff-badge-${row.kind}`}>
                                                                        {row.kind === 'added' ? '新增' : row.kind === 'removed' ? '移除' : '变更'}
                                                                    </span>
                                                                    <span className="m-history-diff-name">{row.name}</span>
                                                                    <span className="m-subtitle" style={{ marginLeft: 'auto' }}>{row.group}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                                                    {row.before && (
                                                                        <div className="m-history-diff-old">
                                                                            旧：{row.before}
                                                                        </div>
                                                                    )}
                                                                    {row.after && (
                                                                        <div className="m-history-diff-new">
                                                                            现：{row.after}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        ))}
                                                        {diffInfo.rows.length > 80 && (
                                                            <div style={{ textAlign: 'center', paddingTop: 6 }}>
                                                                <button
                                                                    type="button"
                                                                    className="m-btn m-btn-sm m-btn-soft"
                                                                    onClick={() => {
                                                                        setExpandedDiffAllIds((prev) => {
                                                                            const next = new Set(prev);
                                                                            if (next.has(entry.id)) next.delete(entry.id);
                                                                            else next.add(entry.id);
                                                                            return next;
                                                                        });
                                                                    }}
                                                                >
                                                                    {expandedDiffAllIds.has(entry.id)
                                                                        ? '收起至前 80 项'
                                                                        : `展开全部 ${diffInfo.rows.length} 项差异`}
                                                                </button>
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        )}
                                    </section>
                                );
                            })}
                        </div>
                    )
                ) : (
                    <>
                        {detail && !query.trim() && !activeFieldGroup && (
                            <VehicleMetrics params={detail.parameters} capacity={resolved?.capacityLabel || summary?.capacityRaw} onCopy={copyValue} />
                        )}

                        {loading && !detail ? (
                            <div className="m-empty">正在拉取车型参数详情…</div>
                        ) : error ? (
                            <div className="m-empty">
                                <div className="m-error-box" style={{ maxWidth: 340, margin: '0 auto' }}>
                                    {error}
                                </div>
                            </div>
                        ) : grouped.length === 0 ? (
                            <div className="m-empty m-vehicle-empty">
                                没有匹配的参数项
                                {query && <button type="button" className="m-btn m-btn-soft" onClick={() => setQuery('')}>清空搜索</button>}
                            </div>
                        ) : (
                            <VehicleGroups
                                key={JSON.stringify([fileName, deferredQuery, selectedGroupId, hideEmpty])}
                                groups={grouped}
                                onCopy={copyValue}
                            />
                        )}
                    </>
                )}
            </main>
        </div>
    );
};

export default React.memo(AssetDetailView);
