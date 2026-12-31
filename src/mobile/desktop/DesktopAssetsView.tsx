import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
    fetchAssetHistory,
    fetchAssetHistorySnapshot,
    MobileApiError,
} from '../api';
import {
    compactMobileCompareLabel,
    diffParamsAgainstSnapshot,
    formatHistorySourceLabel,
    type ResolvedMobileAsset,
    type SnapshotDiffRow,
} from '../assetHelpers';
import { copyMobileText } from '../clipboard';
import {
    formatParamValue,
    generateSingleVehicleCardHtml,
    shareOrDownloadHtmlReport,
} from '../compareReport';
import {
    IconCard,
    IconCheck,
    IconChevronDown,
    IconClose,
    IconCopy,
    IconFlask,
    IconGrid,
    IconLayoutSplit,
    IconPlus,
    IconRefresh,
    IconSearch,
    IconStar,
} from '../components/Icons';
import type { ConnectionPhase } from '../components/ModuleSwitcher';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { loadSessionSnapshot, patchAssetDetailSession, patchAssetListSession } from '../sessionContinuity';
import {
    compareZhCN,
    fetchMobileAssetDetailCached,
    getCachedMobileAssetDetail,
    matchesLowercaseTokens,
    tokenizeSearchQuery,
} from '../searchHelpers';
import {
    deleteFilterPreset,
    formatSnapshotClock,
    loadFilterPresets,
    loadRecentSearches,
    pushRecentSearch,
    removeRecentSearch,
    saveFilterPreset,
    type MobileAssetFilterPreset,
    type MobileLabId,
    type RecentAssetEntry,
} from '../storage';
import type {
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetParam,
    MobileFieldGroup,
    MobileHistoryEntry,
    OfflineSnapshot,
} from '../types';

const PAGE_STEP = 80;

type SortMode = 'updated' | 'name' | 'completeness';
type DisplayMode = 'split' | 'table';

const DESKTOP_LAB_SEND_OPTIONS: ReadonlyArray<{ id: MobileLabId; label: string }> = [
    { id: 'dock-fit', label: '月台适配' },
    { id: 'cargo-box', label: '货箱设计' },
    { id: 'dynamics', label: '动力制动' },
    { id: 'battery', label: '电池续航' },
    { id: 'turning', label: '转弯半径' },
    { id: 'designer', label: '整车设计' },
    { id: 'adas-scenario', label: '智驾场景' },
];

function pickQuickMetric(params: MobileAssetParam[], keywords: string[]): string {
    for (const kw of keywords) {
        const hit = params.find((p) => (p.name || '').includes(kw) && formatParamValue(p.value));
        if (hit) {
            const val = formatParamValue(hit.value);
            const unitMatch = (hit.name || '').match(/[（(]([^）)]{1,8})[）)]/);
            if (unitMatch && !val.includes(unitMatch[1])) {
                return `${val} ${unitMatch[1]}`;
            }
            return val;
        }
    }
    return '—';
}

interface DesktopAssetInspectorProps {
    fileName: string;
    resolved?: ResolvedMobileAsset;
    tags: string[];
    fieldGroups: MobileFieldGroup[];
    isStarred: boolean;
    inCompare: boolean;
    offlineEnabled: boolean;
    snapshot?: OfflineSnapshot;
    showCloseButton?: boolean;
    onClose?: () => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onSaveSnapshot: (fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onSendToLab?: (labId: MobileLabId, fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const DesktopAssetInspector: React.FC<DesktopAssetInspectorProps> = ({
    fileName,
    resolved,
    tags,
    fieldGroups,
    isStarred,
    inCompare,
    offlineEnabled,
    snapshot,
    showCloseButton = false,
    onClose,
    onToggleStar,
    onToggleCompare,
    onSaveSnapshot,
    onRemoveSnapshot,
    onSendToLab,
    onAuthRevoked,
    onNotify,
}) => {
    const summary = resolved?.asset;
    const [initialDetailSession] = useState(() => loadSessionSnapshot().assetDetail);
    const [tab, setTab] = useState<'params' | 'history'>(initialDetailSession.tab);
    const [paramQuery, setParamQuery] = useState(initialDetailSession.query);
    const deferredQuery = useDeferredValue(paramQuery);
    const [hideEmpty, setHideEmpty] = useState(initialDetailSession.hideEmpty);
    const [paramCols, setParamCols] = useState<1 | 2>(2);
    const [selectedGroupId, setSelectedGroupId] = useState(initialDetailSession.selectedGroupId);
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
    const [labMenuOpen, setLabMenuOpen] = useState(false);

    useEffect(() => {
        patchAssetDetailSession({
            tab,
            query: paramQuery,
            hideEmpty,
            selectedGroupId,
        });
    }, [tab, paramQuery, hideEmpty, selectedGroupId]);

    const [loadState, setLoadState] = useState<{
        file: string;
        detail: MobileAssetDetail | null;
        fromOffline: boolean;
        loading: boolean;
        error: string | null;
    }>(() => {
        const cached = getCachedMobileAssetDetail(fileName);
        if (cached) {
            return { file: fileName, detail: cached, fromOffline: false, loading: false, error: null };
        }
        return {
            file: fileName,
            detail: snapshot?.detail ?? null,
            fromOffline: false,
            loading: true,
            error: null,
        };
    });

    const [historyState, setHistoryState] = useState<{
        file: string;
        loaded: boolean;
        loading: boolean;
        entries: MobileHistoryEntry[];
        error: string | null;
    }>({ file: '', loaded: false, loading: false, entries: [], error: null });
    const [expandedSnapId, setExpandedSnapId] = useState<string | null>(null);
    const [snapDiffs, setSnapDiffs] = useState<
        Record<string, { loading: boolean; rows?: SnapshotDiffRow[]; error?: string }>
    >({});

    useEffect(() => {
        setExpandedSnapId(null);
        setSnapDiffs({});
        setLabMenuOpen(false);
    }, [fileName]);

    useEffect(() => {
        let cancelled = false;
        const cached = getCachedMobileAssetDetail(fileName);
        if (cached) {
            setLoadState({ file: fileName, detail: cached, fromOffline: false, loading: false, error: null });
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
                setLoadState({ file: fileName, detail: data, fromOffline: false, loading: false, error: null });
            } catch (err) {
                if (cancelled) return;
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    onAuthRevoked();
                    return;
                }
                if (snapshot) {
                    setLoadState({ file: fileName, detail: snapshot.detail, fromOffline: true, loading: false, error: null });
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

    const loadedHistoryFileRef = React.useRef<string | null>(null);
    useEffect(() => {
        if (tab !== 'history') return;
        if (loadedHistoryFileRef.current === fileName) return;
        let cancelled = false;
        const run = async () => {
            setHistoryState({ file: fileName, loaded: false, loading: true, entries: [], error: null });
            try {
                const entries = await fetchAssetHistory(fileName);
                if (cancelled) return;
                loadedHistoryFileRef.current = fileName;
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
    }, [tab, fileName, onAuthRevoked]);

    const { detail, fromOffline, loading, error } = loadState;
    const displayName =
        resolved?.displayName ||
        detail?.productName ||
        summary?.productName ||
        snapshot?.productName ||
        fileName.replace(/\.json$/i, '');
    const revCount = detail?.revisionCount ?? summary?.revisionCount ?? 1;

    const kpis = useMemo(() => {
        const params = detail?.parameters ?? [];
        return [
            { label: '族群 / 型号', value: [resolved?.vehicleFamily, summary?.vehicleModel].filter(Boolean).join(' · ') || pickQuickMetric(params, ['车辆型号']) },
            { label: '电池电量', value: resolved?.capacityLabel || summary?.capacityRaw || pickQuickMetric(params, ['电池包电量', '电量']) },
            { label: '工况续航', value: pickQuickMetric(params, ['续航']) },
            { label: '货厢容积', value: pickQuickMetric(params, ['货厢容积']) },
            { label: '额定载质量 / 总质量', value: pickQuickMetric(params, ['额定载质量', '总质量']) },
            { label: '主机厂', value: resolved?.manufacturer || summary?.manufacturerRaw || pickQuickMetric(params, ['整车生产企业', '生产企业']) },
        ];
    }, [detail, summary, resolved]);

    const activeFieldGroup = useMemo(
        () => fieldGroups.find((g) => g.id === selectedGroupId) ?? null,
        [fieldGroups, selectedGroupId],
    );

    const indexedParams = useMemo(() => {
        const params = detail?.parameters ?? [];
        return params.map((p) => {
            const val = formatParamValue(p.value);
            const name = (p.name || '').trim();
            const group = (p.group || '基本参数').trim() || '基本参数';
            return { param: p, val, name, group, lowerHay: `${name}\n${val}\n${group}`.toLowerCase() };
        });
    }, [detail]);

    const grouped = useMemo(() => {
        const q = deferredQuery.trim().toLowerCase();
        const allowFields = activeFieldGroup ? new Set(activeFieldGroup.fields) : null;
        const groups = new Map<string, MobileAssetParam[]>();
        for (const item of indexedParams) {
            if (hideEmpty && !item.val) continue;
            if (allowFields && !allowFields.has(item.name)) continue;
            if (q && !item.lowerHay.includes(q)) continue;
            const list = groups.get(item.group);
            if (list) list.push(item.param);
            else groups.set(item.group, [item.param]);
        }
        return [...groups.entries()];
    }, [indexedParams, deferredQuery, hideEmpty, activeFieldGroup]);

    const visibleParamCount = useMemo(
        () => grouped.reduce((sum, [, items]) => sum + items.length, 0),
        [grouped],
    );

    const allCollapsed = grouped.length > 0 && grouped.every(([group]) => Boolean(collapsed[group]));

    const copyValue = async (name: string, value: string) => {
        if (!value) return;
        const ok = await copyMobileText(value);
        onNotify(ok ? `已复制「${name}」` : '复制失败，请手动选取复制');
    };

    const handleExportCard = async () => {
        if (!detail) return;
        const html = generateSingleVehicleCardHtml(displayName, detail, activeFieldGroup);
        const mode = await shareOrDownloadHtmlReport(html, `${displayName}_参数名片`);
        onNotify(mode === 'shared' ? '已调起系统分享（参数名片）' : '已下载单车参数名片 HTML');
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
            const snapDetail = await fetchAssetHistorySnapshot(fileName, entry.id);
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

    const toggleAllGroups = () => {
        if (allCollapsed) {
            setCollapsed({});
        } else {
            const next: Record<string, boolean> = {};
            for (const [group] of grouped) next[group] = true;
            setCollapsed(next);
        }
    };

    const detailScrollRef = useScrollRestore<HTMLDivElement>(
        `desktop:asset-detail:${fileName}:${tab}`,
        {
            ready:
                tab === 'params'
                    ? Boolean(loadState.detail) && !loadState.loading
                    : historyState.loaded && !historyState.loading,
        },
    );

    return (
        <div className="d-detail-pane">
            <header className="d-detail-header">
                <div className="d-detail-head-top">
                    <div style={{ minWidth: 0 }}>
                        <h2 className="d-detail-title">{displayName}</h2>
                        {resolved?.isAliased && (
                            <div className="d-muted">原名：{resolved.asset.productName}</div>
                        )}
                    </div>
                    <div className="d-detail-actions">
                        {onSendToLab && detail && (
                            <div className="d-dropdown-wrap">
                                <button
                                    type="button"
                                    className="d-btn d-btn-soft"
                                    aria-haspopup="menu"
                                    aria-expanded={labMenuOpen}
                                    onClick={() => setLabMenuOpen((v) => !v)}
                                >
                                    <IconFlask size={13} />
                                    <span>用于仿真</span>
                                    <IconChevronDown size={12} />
                                </button>
                                {labMenuOpen && (
                                    <div className="d-dropdown-menu" role="menu">
                                        {DESKTOP_LAB_SEND_OPTIONS.map((opt) => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                role="menuitem"
                                                className="d-dropdown-item"
                                                onClick={() => {
                                                    setLabMenuOpen(false);
                                                    onSendToLab(opt.id, fileName, displayName, detail);
                                                }}
                                            >
                                                {opt.label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                        {detail && (
                            <button type="button" className="d-btn" onClick={() => void handleExportCard()}>
                                <IconCard size={13} />
                                <span>导出名片</span>
                            </button>
                        )}
                        {offlineEnabled && detail && !fromOffline && (
                            <button
                                type="button"
                                className={`d-btn ${snapshot ? 'd-btn-soft' : ''}`}
                                onClick={() =>
                                    snapshot
                                        ? onRemoveSnapshot(fileName)
                                        : onSaveSnapshot(fileName, displayName, detail)
                                }
                            >
                                <span>{snapshot ? '移除离线' : '离线保留'}</span>
                            </button>
                        )}
                        <button
                            type="button"
                            className={`d-btn ${isStarred ? 'd-btn-star' : ''}`}
                            aria-label={isStarred ? '取消收藏' : '收藏'}
                            onClick={() => onToggleStar(fileName)}
                        >
                            <IconStar size={13} filled={isStarred} />
                        </button>
                        <button
                            type="button"
                            className={`d-btn ${inCompare ? 'd-btn-primary' : ''}`}
                            onClick={() => onToggleCompare(fileName)}
                        >
                            {inCompare ? <IconCheck size={13} /> : <IconPlus size={13} />}
                            <span>{inCompare ? '已选对比' : '加入对比'}</span>
                        </button>
                        {showCloseButton && onClose && (
                            <button type="button" className="d-icon-btn" aria-label="关闭详情" onClick={onClose}>
                                <IconClose size={14} />
                            </button>
                        )}
                    </div>
                </div>

                <div className="d-detail-meta-row">
                    {resolved?.vehicleFamily && <span className="d-tag d-tag-brand">{resolved.vehicleFamily}</span>}
                    {resolved?.modelYear && <span className="d-tag">{resolved.modelYear}</span>}
                    {summary?.variant && <span className="d-tag">{summary.variant}</span>}
                    {resolved?.admissionLevel && <span className="d-tag">{resolved.admissionLevel}级</span>}
                    {revCount > 1 && <span className="d-tag d-tag-brand">v{revCount}</span>}
                    {resolved?.isKeyVehicle && <span className="d-tag d-tag-warn">关键车型</span>}
                    {tags.map((t) => (
                        <span key={t} className="d-tag">{t}</span>
                    ))}
                    {summary?.announceNos.map((no) => (
                        <button
                            key={no}
                            type="button"
                            className="d-chip"
                            onClick={() => void copyValue('公告号', no)}
                        >
                            <IconCopy size={11} />
                            <span>{no}</span>
                        </button>
                    ))}
                    {summary?.admissionNos.slice(0, 2).map((no) => (
                        <button
                            key={no}
                            type="button"
                            className="d-chip"
                            onClick={() => void copyValue('准入编号', no)}
                        >
                            <span>{no}</span>
                        </button>
                    ))}
                    {detail?.updatedAt && (
                        <span className="d-muted d-mono">更新于 {detail.updatedAt.slice(0, 10)}</span>
                    )}
                </div>

                {!fromOffline && (
                    <div className="d-toolbar-group">
                        <div className="d-seg" role="tablist" aria-label="详情视图切换">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={tab === 'params'}
                                className={`d-seg-btn ${tab === 'params' ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setTab('params')}
                            >
                                参数明细 {detail ? `(${detail.parameters.length})` : ''}
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={tab === 'history'}
                                className={`d-seg-btn ${tab === 'history' ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setTab('history')}
                            >
                                版本历史{revCount > 1 ? ` (v${revCount})` : ''}
                            </button>
                        </div>
                        {tab === 'params' && detail && (
                            <span className="d-muted d-mono">当前显示 {visibleParamCount} 项参数</span>
                        )}
                    </div>
                )}
            </header>

            {fromOffline && snapshot && (
                <div className="d-banner d-banner-warn">
                    <span>当前展示本地只读离线快照 · 同步于 {formatSnapshotClock(snapshot.savedAtMs)}</span>
                </div>
            )}

            {tab === 'params' && (
                <div className="d-detail-toolbar">
                    <div className="d-detail-toolbar-row">
                        <div className="d-search-wrap" style={{ flex: '1 1 220px', maxWidth: 340 }}>
                            <span className="d-search-icon"><IconSearch size={13} /></span>
                            <input
                                className="d-input d-search-input"
                                placeholder="搜索参数名、分组或参数值…"
                                value={paramQuery}
                                onChange={(e) => setParamQuery(e.target.value)}
                            />
                            {paramQuery && (
                                <button
                                    type="button"
                                    className="d-search-clear"
                                    aria-label="清空参数搜索"
                                    onClick={() => setParamQuery('')}
                                >
                                    <IconClose size={11} />
                                </button>
                            )}
                        </div>
                        <button
                            type="button"
                            className={`d-chip ${hideEmpty ? 'd-chip-active' : ''}`}
                            onClick={() => setHideEmpty((v) => !v)}
                        >
                            {hideEmpty && <IconCheck size={11} />}
                            <span>{hideEmpty ? '仅看已填' : '含空值'}</span>
                        </button>
                        <div className="d-seg" role="radiogroup" aria-label="参数列数">
                            <button
                                type="button"
                                role="radio"
                                aria-checked={paramCols === 2}
                                className={`d-seg-btn ${paramCols === 2 ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setParamCols(2)}
                            >
                                双列
                            </button>
                            <button
                                type="button"
                                role="radio"
                                aria-checked={paramCols === 1}
                                className={`d-seg-btn ${paramCols === 1 ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setParamCols(1)}
                            >
                                单列
                            </button>
                        </div>
                        {grouped.length > 0 && (
                            <button type="button" className="d-btn d-btn-sm" onClick={toggleAllGroups}>
                                {allCollapsed ? '展开全部' : '折叠全部'}
                            </button>
                        )}
                    </div>
                    {fieldGroups.length > 0 && (
                        <div className="d-detail-toolbar-row">
                            <button
                                type="button"
                                className={`d-chip ${selectedGroupId === '' ? 'd-chip-active' : ''}`}
                                onClick={() => setSelectedGroupId('')}
                            >
                                全部参数
                            </button>
                            {fieldGroups.map((g) => (
                                <button
                                    key={g.id}
                                    type="button"
                                    className={`d-chip ${selectedGroupId === g.id ? 'd-chip-active' : ''}`}
                                    onClick={() => setSelectedGroupId((prev) => (prev === g.id ? '' : g.id))}
                                >
                                    {g.name} ({g.fields.length})
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}

            <div ref={detailScrollRef} className="d-detail-scroll">
                {tab === 'history' ? (
                    historyState.loading ? (
                        <div className="d-empty">正在读取版本历史时间线…</div>
                    ) : historyState.error ? (
                        <div className="d-error">{historyState.error}</div>
                    ) : historyState.entries.length === 0 ? (
                        <div className="d-empty">该车型当前仅有 1 个活体版本，尚未产生历史修订快照。</div>
                    ) : (
                        historyState.entries.map((entry) => {
                            const isOpen = expandedSnapId === entry.id;
                            const diffInfo = snapDiffs[entry.id];
                            return (
                                <section key={entry.id} className="d-history-card">
                                    <button
                                        type="button"
                                        className="d-history-head"
                                        onClick={() => void handleToggleSnapshotDiff(entry)}
                                    >
                                        <div style={{ minWidth: 0 }}>
                                            <div className="d-toolbar-group">
                                                <span className="d-tag d-tag-brand">
                                                    {formatHistorySourceLabel(entry.source)}
                                                </span>
                                                <span className="d-mono">
                                                    {entry.capturedAt.replace('T', ' ').slice(0, 16)}
                                                </span>
                                                {entry.diffSummary && (
                                                    <span className="d-muted">
                                                        +{entry.diffSummary.added} 新增 · ~{entry.diffSummary.modified} 修改
                                                    </span>
                                                )}
                                            </div>
                                            {(entry.note || entry.sourceFile) && (
                                                <div className="d-muted" style={{ marginTop: 3 }}>
                                                    {entry.note || entry.sourceFile}
                                                </div>
                                            )}
                                        </div>
                                        <IconChevronDown size={14} />
                                    </button>
                                    {isOpen && (
                                        <div className="d-history-diff-body">
                                            {diffInfo?.loading ? (
                                                <div className="d-muted">正在对比历史快照与当前活体…</div>
                                            ) : diffInfo?.error ? (
                                                <div className="d-error" style={{ margin: 0 }}>{diffInfo.error}</div>
                                            ) : !diffInfo?.rows || diffInfo.rows.length === 0 ? (
                                                <div className="d-muted">该历史快照与当前活体参数内容一致。</div>
                                            ) : (
                                                <div className="d-table-wrap">
                                                    <table className="d-table">
                                                        <thead>
                                                            <tr>
                                                                <th>类型</th>
                                                                <th>分组</th>
                                                                <th>参数项</th>
                                                                <th>旧快照值</th>
                                                                <th>当前活体值</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {diffInfo.rows.map((row) => (
                                                                <tr key={row.key}>
                                                                    <td className="d-table-nowrap">
                                                                        <span
                                                                            className={`d-tag ${
                                                                                row.kind === 'added'
                                                                                    ? 'd-tag-ok'
                                                                                    : row.kind === 'removed'
                                                                                        ? 'd-tag-danger'
                                                                                        : 'd-tag-warn'
                                                                            }`}
                                                                        >
                                                                            {row.kind === 'added' ? '新增' : row.kind === 'removed' ? '移除' : '变更'}
                                                                        </span>
                                                                    </td>
                                                                    <td className="d-table-nowrap d-muted">{row.group}</td>
                                                                    <td>{row.name}</td>
                                                                    <td>
                                                                        {row.before ? <span className="d-diff-old">{row.before}</span> : '—'}
                                                                    </td>
                                                                    <td>
                                                                        {row.after ? <span className="d-diff-new">{row.after}</span> : '—'}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </section>
                            );
                        })
                    )
                ) : (
                    <>
                        {detail && !paramQuery && (
                            <section className="d-kpi-strip" aria-label="核心指标速览">
                                {kpis.map((item) => (
                                    <div key={item.label} className="d-kpi-card">
                                        <div className="d-kpi-label">{item.label}</div>
                                        <div className="d-kpi-value" title={item.value}>{item.value}</div>
                                    </div>
                                ))}
                            </section>
                        )}
                        {loading && !detail ? (
                            <div className="d-empty">正在拉取车型参数详情…</div>
                        ) : error ? (
                            <div className="d-error">{error}</div>
                        ) : grouped.length === 0 ? (
                            <div className="d-empty">没有匹配的参数项。</div>
                        ) : (
                            grouped.map(([group, items]) => {
                                const isCollapsed = Boolean(collapsed[group]);
                                return (
                                    <section key={group} className="d-param-group">
                                        <button
                                            type="button"
                                            className="d-param-group-head"
                                            onClick={() =>
                                                setCollapsed((prev) => ({ ...prev, [group]: !prev[group] }))
                                            }
                                        >
                                            <span>{group}</span>
                                            <span className="d-muted d-mono">{items.length} 项</span>
                                        </button>
                                        {!isCollapsed && (
                                            <div className="d-param-grid" data-cols={paramCols}>
                                                {items.map((p, idx) => {
                                                    const val = formatParamValue(p.value);
                                                    return (
                                                        <button
                                                            key={p.id || `${group}-${p.name}-${idx}`}
                                                            type="button"
                                                            className="d-param-cell"
                                                            disabled={!val}
                                                            title={val ? '点击复制参数值' : undefined}
                                                            onClick={() => void copyValue(p.name, val)}
                                                        >
                                                            <span className="d-param-name">{p.name}</span>
                                                            <span className={`d-param-val ${val ? '' : 'd-param-val-empty'}`}>
                                                                {val || '—'}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </section>
                                );
                            })
                        )}
                    </>
                )}
            </div>
        </div>
    );
};

export interface DesktopAssetsViewProps {
    resolvedAssets: ResolvedMobileAsset[];
    resolvedByFile: Map<string, ResolvedMobileAsset>;
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    fieldGroups: MobileFieldGroup[];
    starred: Set<string>;
    compareList: string[];
    recentAssets: RecentAssetEntry[];
    workspaceFiles: string[];
    offlineSnapshots: Record<string, OfflineSnapshot>;
    offlineEnabled: boolean;
    loadingAssets: boolean;
    activeAssetFile: string | null;
    phase: ConnectionPhase;
    onSelectAssetFile: (fileName: string | null) => void;
    onToggleStar: (fileName: string) => void;
    onToggleCompare: (fileName: string) => void;
    onBatchAddCompare: (fileNames: string[]) => void;
    onClearCompare: () => void;
    onGoCompare: () => void;
    onApplyWorkspaceCompare: () => void;
    onSaveSnapshot: (fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onSendToLab?: (labId: MobileLabId, fileName: string, productName: string, detail: MobileAssetDetail) => void;
    onRefreshAssets: () => void;
    onOpenPairing: () => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const DesktopAssetsView: React.FC<DesktopAssetsViewProps> = ({
    resolvedAssets,
    resolvedByFile,
    meta,
    tags,
    fieldGroups,
    starred,
    compareList,
    recentAssets,
    workspaceFiles,
    offlineSnapshots,
    offlineEnabled,
    loadingAssets,
    activeAssetFile,
    phase,
    onSelectAssetFile,
    onToggleStar,
    onToggleCompare,
    onBatchAddCompare,
    onClearCompare,
    onGoCompare,
    onApplyWorkspaceCompare,
    onSaveSnapshot,
    onRemoveSnapshot,
    onSendToLab,
    onRefreshAssets,
    onOpenPairing,
    onAuthRevoked,
    onNotify,
}) => {
    const [initialListSession] = useState(() => loadSessionSnapshot().assetList);
    const [facetRailOpen, setFacetRailOpen] = useState(true);
    const [displayMode, setDisplayMode] = useState<DisplayMode>(initialListSession.displayMode);
    const [query, setQuery] = useState(initialListSession.query);
    const deferredQuery = useDeferredValue(query);
    const [onlyStarred, setOnlyStarred] = useState(initialListSession.onlyStarred);
    const [onlyKeyVehicle, setOnlyKeyVehicle] = useState(initialListSession.onlyKeyVehicle);
    const [includeSuperseded, setIncludeSuperseded] = useState(initialListSession.includeSuperseded);
    const [familyFilter, setFamilyFilter] = useState(initialListSession.familyFilter);
    const [mfrFilter, setMfrFilter] = useState(initialListSession.mfrFilter);
    const [batteryFilter, setBatteryFilter] = useState(initialListSession.batteryFilter);
    const [levelFilter, setLevelFilter] = useState(initialListSession.levelFilter);
    const [sortBy, setSortBy] = useState<SortMode>(initialListSession.sortBy);
    const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

    useEffect(() => {
        patchAssetListSession({
            displayMode,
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
        displayMode,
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

    const masterScrollRef = useScrollRestore<HTMLDivElement>('desktop:assets-list', {
        ready: resolvedAssets.length > 0 && displayMode === 'split',
    });
    const tableScrollRef = useScrollRestore<HTMLDivElement>('desktop:assets-table', {
        ready: resolvedAssets.length > 0 && displayMode === 'table',
    });
    const [tableDrawerOpen, setTableDrawerOpen] = useState(false);
    const [showAllFamilies, setShowAllFamilies] = useState(false);
    const [showAllMfrs, setShowAllMfrs] = useState(false);
    const [showAllBatteries, setShowAllBatteries] = useState(false);
    const [recentTerms, setRecentTerms] = useState<string[]>(() => loadRecentSearches('assets'));
    const [presets, setPresets] = useState<MobileAssetFilterPreset[]>(() => loadFilterPresets());
    const [savingPreset, setSavingPreset] = useState(false);
    const [presetNameDraft, setPresetNameDraft] = useState('');

    const compareSet = useMemo(() => new Set(compareList), [compareList]);

    const legacyCount = useMemo(() => {
        let count = 0;
        for (const r of resolvedAssets) {
            const st = meta[r.asset.fileName]?.status;
            if (st === 'superseded' || st === 'deprecated') count += 1;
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
            allManufacturers: sortDesc(mfrCounts),
            allBatteries: sortDesc(batCounts),
            admissionLevels: sortedLevels,
        };
    }, [liveAssets]);

    const searchHaystackByFile = useMemo(() => {
        const map = new Map<string, string>();
        for (const r of resolvedAssets) {
            const { asset } = r;
            const hay = [
                r.displayName,
                asset.productName,
                asset.vehicleModel,
                r.vehicleFamily,
                r.manufacturer,
                r.batteryBrand,
                r.capacityLabel,
                r.admissionLevel,
                r.modelYear,
                ...(tags[asset.fileName] ?? []),
                ...asset.announceNos,
                ...asset.admissionNos,
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            map.set(asset.fileName, hay);
        }
        return map;
    }, [resolvedAssets, tags]);

    const filtered = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredQuery);
        const list = resolvedAssets.filter((r) => {
            const st = meta[r.asset.fileName]?.status;
            if (!includeSuperseded && (st === 'superseded' || st === 'deprecated')) return false;
            if (onlyStarred && !starred.has(r.asset.fileName)) return false;
            if (onlyKeyVehicle && !r.isKeyVehicle) return false;
            if (familyFilter && r.vehicleFamily !== familyFilter) return false;
            if (mfrFilter && r.manufacturer !== mfrFilter) return false;
            if (batteryFilter && r.batteryBrand !== batteryFilter) return false;
            if (levelFilter && r.admissionLevel !== levelFilter) return false;
            if (tokens.length > 0) {
                const hay = searchHaystackByFile.get(r.asset.fileName) ?? '';
                if (!matchesLowercaseTokens(hay, tokens)) return false;
            }
            return true;
        });

        const sorted = [...list];
        if (sortBy === 'name') {
            sorted.sort((a, b) => compareZhCN(a.displayName, b.displayName));
        } else if (sortBy === 'completeness') {
            sorted.sort((a, b) => b.completenessPct - a.completenessPct || compareZhCN(a.displayName, b.displayName));
        } else {
            sorted.sort((a, b) => (b.asset.updatedAt ?? '').localeCompare(a.asset.updatedAt ?? ''));
        }
        return sorted;
    }, [
        resolvedAssets,
        meta,
        includeSuperseded,
        onlyStarred,
        starred,
        onlyKeyVehicle,
        familyFilter,
        mfrFilter,
        batteryFilter,
        levelFilter,
        deferredQuery,
        searchHaystackByFile,
        sortBy,
    ]);

    const displayed = filtered.slice(0, visibleCount);
    const hasAnyFilter = Boolean(
        query.trim() || onlyStarred || onlyKeyVehicle || familyFilter || mfrFilter || batteryFilter || levelFilter || includeSuperseded,
    );
    const unaddedFilteredCount = useMemo(
        () => filtered.filter((r) => !compareSet.has(r.asset.fileName)).length,
        [filtered, compareSet],
    );

    const recentViewedRows = useMemo(
        () =>
            recentAssets
                .map((entry) => resolvedByFile.get(entry.fileName))
                .filter((r): r is ResolvedMobileAsset => Boolean(r))
                .slice(0, 6),
        [recentAssets, resolvedByFile],
    );

    const selectedFile = activeAssetFile ?? filtered[0]?.asset.fileName ?? resolvedAssets[0]?.asset.fileName ?? null;
    const selectedResolved = selectedFile ? resolvedByFile.get(selectedFile) : undefined;

    const rememberCurrentQuery = () => {
        if (query.trim()) setRecentTerms(pushRecentSearch('assets', query));
    };

    const resetAllFilters = () => {
        setQuery('');
        setOnlyStarred(false);
        setOnlyKeyVehicle(false);
        setFamilyFilter('');
        setMfrFilter('');
        setBatteryFilter('');
        setLevelFilter('');
        setIncludeSuperseded(false);
        setVisibleCount(PAGE_STEP);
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
        const next = saveFilterPreset({
            name: presetNameDraft.trim() || [familyFilter, mfrFilter, batteryFilter, levelFilter, query.trim()].filter(Boolean).join(' ') || '常用筛选',
            query,
            onlyStarred,
            onlyKeyVehicle,
            familyFilter,
            mfrFilter,
            batteryFilter,
            levelFilter,
            includeSuperseded,
        });
        setPresets(next);
        setSavingPreset(false);
        setPresetNameDraft('');
    };

    const renderInspector = (showClose: boolean) =>
        selectedFile ? (
            <DesktopAssetInspector
                fileName={selectedFile}
                resolved={selectedResolved}
                tags={tags[selectedFile] ?? []}
                fieldGroups={fieldGroups}
                isStarred={starred.has(selectedFile)}
                inCompare={compareSet.has(selectedFile)}
                offlineEnabled={offlineEnabled}
                snapshot={offlineSnapshots[selectedFile]}
                showCloseButton={showClose}
                onClose={() => setTableDrawerOpen(false)}
                onToggleStar={onToggleStar}
                onToggleCompare={onToggleCompare}
                onSaveSnapshot={onSaveSnapshot}
                onRemoveSnapshot={onRemoveSnapshot}
                onSendToLab={onSendToLab}
                onAuthRevoked={onAuthRevoked}
                onNotify={onNotify}
            />
        ) : (
            <div className="d-empty">
                {phase === 'unpaired' ? (
                    <>
                        <div>尚未配对桌面端，绑定后即可浏览完整车型库与参数明细。</div>
                        <div style={{ marginTop: 12 }}>
                            <button type="button" className="d-btn d-btn-primary" onClick={onOpenPairing}>
                                配对桌面端
                            </button>
                        </div>
                    </>
                ) : (
                    '从左侧选择一款车型查看完整参数明细与版本历史。'
                )}
            </div>
        );

    return (
        <div className="d-assets-shell">
            {facetRailOpen && (
                <aside className="d-facet-rail" aria-label="车型筛选面板">
                    <div className="d-facet-scroll">
                        <div className="d-search-wrap">
                            <span className="d-search-icon"><IconSearch size={13} /></span>
                            <input
                                className="d-input d-search-input"
                                placeholder="搜车型、型号、公告号…"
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
                                    className="d-search-clear"
                                    aria-label="清空搜索"
                                    onClick={() => setQuery('')}
                                >
                                    <IconClose size={11} />
                                </button>
                            )}
                        </div>

                        {!query.trim() && recentTerms.length > 0 && (
                            <div className="d-facet-list">
                                {recentTerms.slice(0, 6).map((term) => (
                                    <span key={term} className="d-recent-chip">
                                        <button
                                            type="button"
                                            className="d-recent-chip-btn"
                                            onClick={() => setQuery(term)}
                                        >
                                            {term}
                                        </button>
                                        <button
                                            type="button"
                                            className="d-recent-chip-del"
                                            aria-label={`移除搜索词 ${term}`}
                                            onClick={() => setRecentTerms(removeRecentSearch('assets', term))}
                                        >
                                            <IconClose size={9} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}

                        <div className="d-facet-section">
                            <div className="d-facet-head">
                                <span>快捷视图</span>
                                {hasAnyFilter && (
                                    <button type="button" className="d-link-btn" onClick={resetAllFilters}>
                                        重置
                                    </button>
                                )}
                            </div>
                            <div className="d-facet-list">
                                <button
                                    type="button"
                                    className={`d-chip ${onlyStarred ? 'd-chip-active' : ''}`}
                                    onClick={() => setOnlyStarred((v) => !v)}
                                >
                                    <IconStar size={11} filled={onlyStarred} />
                                    <span>仅收藏</span>
                                </button>
                                <button
                                    type="button"
                                    className={`d-chip ${onlyKeyVehicle ? 'd-chip-active' : ''}`}
                                    onClick={() => setOnlyKeyVehicle((v) => !v)}
                                >
                                    <span>关键车型</span>
                                </button>
                                {legacyCount > 0 && (
                                    <button
                                        type="button"
                                        className={`d-chip ${includeSuperseded ? 'd-chip-active' : ''}`}
                                        onClick={() => setIncludeSuperseded((v) => !v)}
                                    >
                                        <span>含旧版 ({legacyCount})</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {workspaceFiles.length >= 2 && (
                            <div className="d-workspace-card">
                                <div className="d-muted" style={{ color: 'var(--brand)', fontWeight: 600 }}>
                                    桌面工作集 · {workspaceFiles.length} 台
                                </div>
                                <button type="button" className="d-btn d-btn-sm d-btn-primary" onClick={onApplyWorkspaceCompare}>
                                    一键载入对比
                                </button>
                            </div>
                        )}

                        {(presets.length > 0 || hasAnyFilter) && (
                            <div className="d-facet-section">
                                <div className="d-facet-head">
                                    <span>筛选预设</span>
                                    {hasAnyFilter && !savingPreset && (
                                        <button type="button" className="d-link-btn" onClick={() => setSavingPreset(true)}>
                                            保存当前
                                        </button>
                                    )}
                                </div>
                                {savingPreset && (
                                    <div className="d-preset-form">
                                        <input
                                            className="d-input"
                                            placeholder="预设名…"
                                            value={presetNameDraft}
                                            onChange={(e) => setPresetNameDraft(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') handleConfirmSavePreset();
                                                if (e.key === 'Escape') setSavingPreset(false);
                                            }}
                                        />
                                        <button type="button" className="d-btn d-btn-sm d-btn-primary" onClick={handleConfirmSavePreset}>
                                            存
                                        </button>
                                    </div>
                                )}
                                <div className="d-facet-list">
                                    {presets.map((preset) => (
                                        <span key={preset.id} className="d-recent-chip">
                                            <button
                                                type="button"
                                                className="d-recent-chip-btn"
                                                onClick={() => applyPreset(preset)}
                                            >
                                                {preset.name}
                                            </button>
                                            <button
                                                type="button"
                                                className="d-recent-chip-del"
                                                aria-label={`删除预设 ${preset.name}`}
                                                onClick={() => setPresets(deleteFilterPreset(preset.id))}
                                            >
                                                <IconClose size={9} />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}

                        {allFamilies.length > 0 && (
                            <div className="d-facet-section">
                                <div className="d-facet-head">
                                    <span>车型族群</span>
                                    {allFamilies.length > 8 && (
                                        <button type="button" className="d-link-btn" onClick={() => setShowAllFamilies((v) => !v)}>
                                            {showAllFamilies ? '收起' : `全部 (${allFamilies.length})`}
                                        </button>
                                    )}
                                </div>
                                <div className="d-facet-rows">
                                    {(showAllFamilies ? allFamilies : allFamilies.slice(0, 8)).map(([fam, count]) => (
                                        <button
                                            key={fam}
                                            type="button"
                                            className={`d-facet-row-btn ${familyFilter === fam ? 'd-facet-row-btn-active' : ''}`}
                                            onClick={() => {
                                                setFamilyFilter((prev) => (prev === fam ? '' : fam));
                                                setVisibleCount(PAGE_STEP);
                                            }}
                                        >
                                            <span className="d-facet-row-name">{fam}</span>
                                            <span className="d-facet-row-count">{count}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {allManufacturers.length > 0 && (
                            <div className="d-facet-section">
                                <div className="d-facet-head">
                                    <span>主机厂</span>
                                    {allManufacturers.length > 8 && (
                                        <button type="button" className="d-link-btn" onClick={() => setShowAllMfrs((v) => !v)}>
                                            {showAllMfrs ? '收起' : `全部 (${allManufacturers.length})`}
                                        </button>
                                    )}
                                </div>
                                <div className="d-facet-rows">
                                    {(showAllMfrs ? allManufacturers : allManufacturers.slice(0, 8)).map(([mfr, count]) => (
                                        <button
                                            key={mfr}
                                            type="button"
                                            className={`d-facet-row-btn ${mfrFilter === mfr ? 'd-facet-row-btn-active' : ''}`}
                                            onClick={() => {
                                                setMfrFilter((prev) => (prev === mfr ? '' : mfr));
                                                setVisibleCount(PAGE_STEP);
                                            }}
                                        >
                                            <span className="d-facet-row-name" title={mfr}>{mfr}</span>
                                            <span className="d-facet-row-count">{count}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {allBatteries.length > 0 && (
                            <div className="d-facet-section">
                                <div className="d-facet-head">
                                    <span>电池品牌</span>
                                    {allBatteries.length > 6 && (
                                        <button type="button" className="d-link-btn" onClick={() => setShowAllBatteries((v) => !v)}>
                                            {showAllBatteries ? '收起' : `全部 (${allBatteries.length})`}
                                        </button>
                                    )}
                                </div>
                                <div className="d-facet-rows">
                                    {(showAllBatteries ? allBatteries : allBatteries.slice(0, 6)).map(([bat, count]) => (
                                        <button
                                            key={bat}
                                            type="button"
                                            className={`d-facet-row-btn ${batteryFilter === bat ? 'd-facet-row-btn-active' : ''}`}
                                            onClick={() => {
                                                setBatteryFilter((prev) => (prev === bat ? '' : bat));
                                                setVisibleCount(PAGE_STEP);
                                            }}
                                        >
                                            <span className="d-facet-row-name" title={bat}>{bat}</span>
                                            <span className="d-facet-row-count">{count}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {admissionLevels.length > 0 && (
                            <div className="d-facet-section">
                                <div className="d-facet-head"><span>准入等级</span></div>
                                <div className="d-facet-list">
                                    {admissionLevels.map((lv) => (
                                        <button
                                            key={lv}
                                            type="button"
                                            className={`d-chip ${levelFilter === lv ? 'd-chip-active' : ''}`}
                                            onClick={() => {
                                                setLevelFilter((prev) => (prev === lv ? '' : lv));
                                                setVisibleCount(PAGE_STEP);
                                            }}
                                        >
                                            {lv}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </aside>
            )}

            <div className="d-assets-content">
                <header className="d-toolbar">
                    <div className="d-toolbar-group">
                        <button
                            type="button"
                            className={`d-btn d-btn-sm ${facetRailOpen ? 'd-btn-soft' : ''}`}
                            onClick={() => setFacetRailOpen((v) => !v)}
                        >
                            {facetRailOpen ? '收起筛选' : '展开筛选'}
                        </button>
                        <span className="d-muted d-mono">
                            共 {filtered.length} / {liveAssets.length} 款车型
                        </span>
                        {!hasAnyFilter && recentViewedRows.length > 0 && (
                            <>
                                <span className="d-muted">最近：</span>
                                {recentViewedRows.slice(0, 3).map((r) => (
                                    <button
                                        key={r.asset.fileName}
                                        type="button"
                                        className="d-chip"
                                        onClick={() => {
                                            onSelectAssetFile(r.asset.fileName);
                                            if (displayMode === 'table') setTableDrawerOpen(true);
                                        }}
                                    >
                                        <span className="d-chip-label">{compactMobileCompareLabel(r.displayName, r.isAliased)}</span>
                                    </button>
                                ))}
                            </>
                        )}
                    </div>
                    <div className="d-toolbar-group">
                        <select
                            className="d-select"
                            aria-label="排序方式"
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value as SortMode)}
                        >
                            <option value="updated">最新更新</option>
                            <option value="completeness">完整度降序</option>
                            <option value="name">名称排序</option>
                        </select>
                        <div className="d-seg" role="tablist" aria-label="列表布局模式">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={displayMode === 'split'}
                                className={`d-seg-btn ${displayMode === 'split' ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setDisplayMode('split')}
                            >
                                <IconLayoutSplit size={12} /> 分栏详情
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={displayMode === 'table'}
                                className={`d-seg-btn ${displayMode === 'table' ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setDisplayMode('table')}
                            >
                                <IconGrid size={12} /> 全宽表格
                            </button>
                        </div>
                        {hasAnyFilter && filtered.length > 0 && unaddedFilteredCount > 0 && (
                            <button
                                type="button"
                                className="d-btn d-btn-sm d-btn-soft"
                                onClick={() => {
                                    rememberCurrentQuery();
                                    onBatchAddCompare(filtered.map((r) => r.asset.fileName));
                                }}
                            >
                                <IconPlus size={12} />
                                <span>批量加入对比 ({unaddedFilteredCount})</span>
                            </button>
                        )}
                        <button
                            type="button"
                            className="d-btn d-btn-sm"
                            disabled={loadingAssets}
                            onClick={onRefreshAssets}
                        >
                            <IconRefresh size={12} />
                            <span>刷新</span>
                        </button>
                    </div>
                </header>

                {displayMode === 'split' ? (
                    <div className="d-split-pane">
                        <section className="d-master-pane" aria-label="车型列表">
                            <div ref={masterScrollRef} className="d-master-scroll">
                                {loadingAssets && resolvedAssets.length === 0 ? (
                                    <div className="d-empty">正在加载车型资产目录…</div>
                                ) : displayed.length === 0 ? (
                                    <div className="d-empty">
                                        没有符合当前条件的车型。
                                        {hasAnyFilter && (
                                            <div style={{ marginTop: 10 }}>
                                                <button type="button" className="d-btn d-btn-soft" onClick={resetAllFilters}>
                                                    重置筛选
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <>
                                        {displayed.map((r) => {
                                            const { asset } = r;
                                            const isActive = selectedFile === asset.fileName;
                                            const isStar = starred.has(asset.fileName);
                                            const inCompare = compareSet.has(asset.fileName);
                                            const st = meta[asset.fileName]?.status;
                                            const rev = asset.revisionCount ?? 1;
                                            const parts = [
                                                r.capacityLabel,
                                                r.manufacturer,
                                                asset.announceNos[0],
                                                `${r.completenessPct}%`,
                                            ].filter(Boolean);
                                            return (
                                                <div
                                                    key={asset.fileName}
                                                    className={`d-master-item ${isActive ? 'd-master-item-active' : ''}`}
                                                >
                                                    <button
                                                        type="button"
                                                        className="d-master-item-main"
                                                        aria-current={isActive ? 'true' : undefined}
                                                        onClick={() => {
                                                            rememberCurrentQuery();
                                                            onSelectAssetFile(asset.fileName);
                                                        }}
                                                    >
                                                        <div className="d-master-title-line">
                                                            <span className="d-master-title" title={r.displayName}>
                                                                {compactMobileCompareLabel(r.displayName, r.isAliased)}
                                                            </span>
                                                            {rev > 1 && <span className="d-tag d-tag-brand">v{rev}</span>}
                                                            {r.isKeyVehicle && <span className="d-tag d-tag-warn">关键</span>}
                                                            {offlineSnapshots[asset.fileName] && <span className="d-tag">离线</span>}
                                                            {(st === 'superseded' || st === 'deprecated') && (
                                                                <span className="d-tag d-tag-warn">旧版</span>
                                                            )}
                                                        </div>
                                                        <div className="d-master-meta">
                                                            {r.vehicleFamily && <span className="d-tag d-tag-brand">{r.vehicleFamily}</span>}
                                                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                {parts.join(' · ')}
                                                            </span>
                                                        </div>
                                                    </button>
                                                    <div className="d-master-actions">
                                                        <button
                                                            type="button"
                                                            className={`d-icon-btn ${isStar ? 'd-btn-star' : ''}`}
                                                            aria-label={isStar ? '取消收藏' : '收藏车型'}
                                                            onClick={() => onToggleStar(asset.fileName)}
                                                        >
                                                            <IconStar size={13} filled={isStar} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className={`d-btn d-btn-sm ${inCompare ? 'd-btn-primary' : ''}`}
                                                            aria-pressed={inCompare}
                                                            onClick={() => onToggleCompare(asset.fileName)}
                                                        >
                                                            {inCompare ? '已选' : '对比'}
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {visibleCount < filtered.length && (
                                            <div style={{ padding: 10 }}>
                                                <button
                                                    type="button"
                                                    className="d-btn"
                                                    style={{ width: '100%' }}
                                                    onClick={() => setVisibleCount((n) => n + PAGE_STEP)}
                                                >
                                                    加载更多（剩余 {filtered.length - visibleCount} 款）
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                            {compareList.length >= 2 && (
                                <div className="d-inline-compare-bar">
                                    <span className="d-muted d-mono">已选 {compareList.length} 台对比</span>
                                    <div className="d-toolbar-group">
                                        <button type="button" className="d-btn d-btn-sm" onClick={onClearCompare}>
                                            清空
                                        </button>
                                        <button type="button" className="d-btn d-btn-sm d-btn-primary" onClick={onGoCompare}>
                                            进入对比
                                        </button>
                                    </div>
                                </div>
                            )}
                        </section>

                        {renderInspector(false)}
                    </div>
                ) : (
                    <div className="d-split-pane">
                        <div ref={tableScrollRef} className="d-table-wrap">
                            {loadingAssets && resolvedAssets.length === 0 ? (
                                <div className="d-empty">正在加载车型资产目录…</div>
                            ) : displayed.length === 0 ? (
                                <div className="d-empty">没有符合当前条件的车型。</div>
                            ) : (
                                <table className="d-table">
                                    <thead>
                                        <tr>
                                            <th>车型名称</th>
                                            <th>族群</th>
                                            <th>主机厂</th>
                                            <th>电池品牌</th>
                                            <th className="d-table-num">电量</th>
                                            <th>公告号</th>
                                            <th>准入等级</th>
                                            <th className="d-table-num">完整度</th>
                                            <th>更新日期</th>
                                            <th>操作</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {displayed.map((r) => {
                                            const { asset } = r;
                                            const isActive = selectedFile === asset.fileName && tableDrawerOpen;
                                            const isStar = starred.has(asset.fileName);
                                            const inCompare = compareSet.has(asset.fileName);
                                            const rev = asset.revisionCount ?? 1;
                                            return (
                                                <tr key={asset.fileName} className={isActive ? 'd-row-active' : undefined}>
                                                    <td>
                                                        <button
                                                            type="button"
                                                            className="d-table-row-btn"
                                                            title={r.displayName}
                                                            onClick={() => {
                                                                onSelectAssetFile(asset.fileName);
                                                                setTableDrawerOpen(true);
                                                            }}
                                                        >
                                                            {compactMobileCompareLabel(r.displayName, r.isAliased)}
                                                        </button>{' '}
                                                        {rev > 1 && <span className="d-tag d-tag-brand">v{rev}</span>}{' '}
                                                        {r.isKeyVehicle && <span className="d-tag d-tag-warn">关键</span>}{' '}
                                                        {offlineSnapshots[asset.fileName] && <span className="d-tag">离线</span>}
                                                    </td>
                                                    <td className="d-table-nowrap">{r.vehicleFamily || '—'}</td>
                                                    <td className="d-table-nowrap">{r.manufacturer || '—'}</td>
                                                    <td className="d-table-nowrap">{r.batteryBrand || '—'}</td>
                                                    <td className="d-table-num">{r.capacityLabel || '—'}</td>
                                                    <td className="d-table-nowrap d-mono">{asset.announceNos[0] || '—'}</td>
                                                    <td className="d-table-nowrap">{r.admissionLevel || '—'}</td>
                                                    <td className="d-table-num">{r.completenessPct}%</td>
                                                    <td className="d-table-nowrap d-mono d-muted">
                                                        {asset.updatedAt ? asset.updatedAt.slice(0, 10) : '—'}
                                                    </td>
                                                    <td className="d-table-nowrap">
                                                        <div className="d-master-actions">
                                                            <button
                                                                type="button"
                                                                className={`d-icon-btn ${isStar ? 'd-btn-star' : ''}`}
                                                                aria-label={isStar ? '取消收藏' : '收藏车型'}
                                                                onClick={() => onToggleStar(asset.fileName)}
                                                            >
                                                                <IconStar size={13} filled={isStar} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={`d-btn d-btn-sm ${inCompare ? 'd-btn-primary' : ''}`}
                                                                onClick={() => onToggleCompare(asset.fileName)}
                                                            >
                                                                {inCompare ? '已选' : '对比'}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="d-btn d-btn-sm"
                                                                onClick={() => {
                                                                    onSelectAssetFile(asset.fileName);
                                                                    setTableDrawerOpen(true);
                                                                }}
                                                            >
                                                                详情
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            )}
                            {visibleCount < filtered.length && (
                                <div style={{ padding: 12 }}>
                                    <button
                                        type="button"
                                        className="d-btn"
                                        onClick={() => setVisibleCount((n) => n + PAGE_STEP)}
                                    >
                                        加载更多（剩余 {filtered.length - visibleCount} 款）
                                    </button>
                                </div>
                            )}
                        </div>
                        {tableDrawerOpen && (
                            <div className="d-table-drawer">
                                {renderInspector(true)}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default React.memo(DesktopAssetsView);
