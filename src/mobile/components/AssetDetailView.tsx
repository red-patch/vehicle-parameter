import React, { useEffect, useMemo, useState } from 'react';
import { fetchAssetDetail, MobileApiError } from '../api';
import {
    formatParamValue,
    generateSingleVehicleCardHtml,
    shareOrDownloadHtmlReport,
} from '../compareReport';
import { formatSnapshotClock } from '../storage';
import type {
    MobileAssetDetail,
    MobileAssetParam,
    MobileAssetSummary,
    MobileFieldGroup,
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
    summary?: MobileAssetSummary;
    fieldGroups: MobileFieldGroup[];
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

function pickQuickMetric(params: MobileAssetParam[], keywords: string[]): string {
    for (const kw of keywords) {
        const hit = params.find((p) => (p.name || '').includes(kw) && formatParamValue(p.value));
        if (hit) {
            const val = formatParamValue(hit.value);
            // 若参数值本身不含单位，自动从参数名括号中提取单位（如「（km）」「（m³）」）
            const unitMatch = (hit.name || '').match(/[（(]([^）)]{1,8})[）)]/);
            if (unitMatch && !val.includes(unitMatch[1])) {
                return `${val} ${unitMatch[1]}`;
            }
            return val;
        }
    }
    return '—';
}

const AssetDetailView: React.FC<AssetDetailViewProps> = ({
    fileName,
    summary,
    fieldGroups,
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
    const [selectedGroupId, setSelectedGroupId] = useState<string>('');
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

    const productName =
        detail?.productName ||
        summary?.productName ||
        snapshot?.productName ||
        fileName.replace(/\.json$/i, '');

    const quickMetrics = useMemo(() => {
        const params = detail?.parameters ?? [];
        return [
            { label: '车辆型号', value: summary?.vehicleModel || pickQuickMetric(params, ['车辆型号']) },
            { label: '电池电量', value: summary?.capacityRaw || pickQuickMetric(params, ['电池包电量', '电量']) },
            { label: '工况续航 / 容积', value: pickQuickMetric(params, ['续航', '货厢容积']) },
            { label: '整车生产企业', value: summary?.manufacturerRaw || pickQuickMetric(params, ['整车生产企业', '生产企业']) },
        ];
    }, [detail, summary]);

    const activeFieldGroup = useMemo(
        () => fieldGroups.find((g) => g.id === selectedGroupId) ?? null,
        [fieldGroups, selectedGroupId],
    );

    const grouped = useMemo(() => {
        const params = detail?.parameters ?? [];
        const q = query.trim().toLowerCase();
        const allowFields = activeFieldGroup ? new Set(activeFieldGroup.fields) : null;
        const groups = new Map<string, MobileAssetParam[]>();

        for (const p of params) {
            const val = formatParamValue(p.value);
            if (hideEmpty && !val) continue;
            const name = (p.name || '').trim();
            if (allowFields && !allowFields.has(name)) continue;
            const group = (p.group || '基本参数').trim() || '基本参数';
            if (
                q &&
                !name.toLowerCase().includes(q) &&
                !val.toLowerCase().includes(q) &&
                !group.toLowerCase().includes(q)
            ) {
                continue;
            }
            const list = groups.get(group);
            if (list) list.push(p);
            else groups.set(group, [p]);
        }
        return [...groups.entries()];
    }, [detail, query, hideEmpty, activeFieldGroup]);

    const handleShareCard = async () => {
        if (!detail) return;
        const html = generateSingleVehicleCardHtml(productName, detail, activeFieldGroup);
        const mode = await shareOrDownloadHtmlReport(html, `${productName}_参数名片`);
        onNotify(mode === 'shared' ? '已调起系统分享（参数名片）' : '已下载单车参数名片 HTML');
    };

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
                <div className="m-header-row" style={{ marginBottom: 10 }}>
                    <button type="button" className="m-btn m-btn-sm" onClick={onBack}>
                        <IconChevronLeft size={16} />
                        <span>返回</span>
                    </button>
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className={`m-icon-btn ${isStarred ? 'm-icon-btn-star' : ''}`}
                            onClick={() => onToggleStar(fileName)}
                        >
                            <IconStar size={16} filled={isStarred} />
                            <span>{isStarred ? '已收藏' : '收藏'}</span>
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

                <h1 className="m-title" style={{ whiteSpace: 'normal', fontSize: 16, lineHeight: 1.4 }}>
                    {productName}
                </h1>
                <div className="m-subtitle" style={{ marginTop: 4 }}>
                    {detail ? `共 ${detail.parameters.length} 项参数` : '加载中…'}
                    {detail?.updatedAt ? ` · 更新于 ${detail.updatedAt.slice(0, 10)}` : ''}
                </div>

                {offlineEnabled && detail && !fromOffline && (
                    <div
                        style={{
                            marginTop: 10,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                        }}
                    >
                        <span className="m-subtitle">
                            {snapshot
                                ? `已存离线 · ${formatSnapshotClock(snapshot.savedAtMs)}`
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
                                className="m-btn m-btn-sm m-btn-soft"
                                onClick={() => onSaveSnapshot(fileName, productName, detail)}
                            >
                                离线保留
                            </button>
                        )}
                    </div>
                )}

                <div className="m-search-box" style={{ marginTop: 10 }}>
                    <span className="m-search-icon">
                        <IconSearch size={16} />
                    </span>
                    <input
                        className="m-input m-search-input"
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
                            <IconClose size={12} />
                        </button>
                    )}
                </div>

                <div
                    style={{
                        marginTop: 8,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                    }}
                >
                    <div className="m-actions-row">
                        <button
                            type="button"
                            className={`m-chip ${hideEmpty ? 'm-chip-active' : ''}`}
                            onClick={() => setHideEmpty((v) => !v)}
                        >
                            {hideEmpty && <IconCheck size={13} />}
                            <span>{hideEmpty ? '已隐藏空值' : '含空值项'}</span>
                        </button>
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
                    </div>
                    <span className="m-hint-inline">
                        <IconCopy size={13} />
                        <span>轻点行复制</span>
                    </span>
                </div>

                {fieldGroups.length > 0 && (
                    <div className="m-chips-wrap">
                        <div className="m-chips">
                            <button
                                type="button"
                                className={`m-chip ${selectedGroupId === '' ? 'm-chip-active' : ''}`}
                                onClick={() => setSelectedGroupId('')}
                            >
                                全部参数
                            </button>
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
                )}
            </header>

            {fromOffline && snapshot && (
                <div className="m-banner">
                    <span>当前处于离线快照（只读）· 同步于 {formatSnapshotClock(snapshot.savedAtMs)}</span>
                </div>
            )}

            <main className="m-content">
                {detail && !query && (
                    <section className="m-kpi-grid" aria-label="核心指标速览">
                        {quickMetrics.map((m) => (
                            <div key={m.label} className="m-kpi-item">
                                <div className="m-kpi-label">{m.label}</div>
                                <div className="m-kpi-val" title={m.value}>
                                    {m.value}
                                </div>
                            </div>
                        ))}
                    </section>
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
                                    <span className="m-actions-row">
                                        <span className="m-subtitle">{items.length} 项</span>
                                        <span
                                            className={`m-group-chevron ${isCollapsed ? 'm-group-chevron-closed' : ''}`}
                                        >
                                            <IconChevronDown size={15} />
                                        </span>
                                    </span>
                                </button>
                                {!isCollapsed &&
                                    items.map((p, idx) => {
                                        const val = formatParamValue(p.value);
                                        return (
                                            <button
                                                key={p.id || `${group}-${p.name}-${idx}`}
                                                type="button"
                                                className="m-param-row"
                                                disabled={!val}
                                                onClick={() => void copyValue(p.name, val)}
                                            >
                                                <span className="m-param-name">{p.name}</span>
                                                <span className="m-param-val-wrap">
                                                    <span className={`m-param-val ${val ? '' : 'm-param-empty'}`}>
                                                        {val || '—'}
                                                    </span>
                                                    {val && (
                                                        <span className="m-param-copy-hint">
                                                            <IconCopy size={13} />
                                                        </span>
                                                    )}
                                                </span>
                                            </button>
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
