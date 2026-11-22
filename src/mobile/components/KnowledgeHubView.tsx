import React, { useEffect, useMemo, useState } from 'react';
import {
    announcementPdfUrl,
    fetchAnnouncementDetail,
    fetchAnnouncements,
    fetchRegulations,
    MobileApiError,
} from '../api';
import { formatParamValue } from '../compareReport';
import type {
    MobileAnnouncementDetail,
    MobileAnnouncementInfo,
    MobileAssetMetaMap,
    MobileAssetSummary,
    MobileRegulationRecord,
} from '../types';
import {
    IconCheck,
    IconChevronLeft,
    IconClose,
    IconCopy,
    IconDocument,
    IconPlus,
    IconRefresh,
    IconSearch,
} from './Icons';

type HubSubTab = 'announcements' | 'regulations' | 'ranking';

interface KnowledgeHubViewProps {
    assets: MobileAssetSummary[];
    meta: MobileAssetMetaMap;
    compareList: string[];
    onOpenAsset: (asset: MobileAssetSummary) => void;
    onToggleCompare: (fileName: string) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

function parseCapacityKwh(raw: string | null): number | null {
    if (!raw) return null;
    const m = raw.match(/(\d+(?:\.\d+)?)/);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : null;
}

const KnowledgeHubView: React.FC<KnowledgeHubViewProps> = ({
    assets,
    meta,
    compareList,
    onOpenAsset,
    onToggleCompare,
    onAuthRevoked,
    onNotify,
}) => {
    const [subTab, setSubTab] = useState<HubSubTab>('announcements');
    const [query, setQuery] = useState('');

    // 公告数据
    const [annState, setAnnState] = useState<{
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    }>({ loaded: false, loading: false, items: [], error: null });

    const [activeAnn, setActiveAnn] = useState<MobileAnnouncementInfo | null>(null);
    const [annDetailState, setAnnDetailState] = useState<{
        loading: boolean;
        detail: MobileAnnouncementDetail | null;
        error: string | null;
    }>({ loading: false, detail: null, error: null });

    // 法规数据
    const [regState, setRegState] = useState<{
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    }>({ loaded: false, loading: false, configured: false, items: [], error: null });
    const [regStatusFilter, setRegStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

    // 指标排行维度
    const [rankMetric, setRankMetric] = useState<'capacity' | 'completeness'>('capacity');

    const loadAnnouncements = async () => {
        setAnnState((p) => ({ ...p, loading: true, error: null }));
        try {
            const list = await fetchAnnouncements();
            setAnnState({ loaded: true, loading: false, items: list, error: null });
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                onAuthRevoked();
                return;
            }
            setAnnState((p) => ({
                ...p,
                loaded: true,
                loading: false,
                error: err instanceof Error ? err.message : '加载公告记录失败',
            }));
        }
    };

    const loadRegulations = async () => {
        setRegState((p) => ({ ...p, loading: true, error: null }));
        try {
            const payload = await fetchRegulations();
            setRegState({
                loaded: true,
                loading: false,
                configured: payload.configured,
                items: payload.records,
                error: null,
            });
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                onAuthRevoked();
                return;
            }
            setRegState((p) => ({
                ...p,
                loaded: true,
                loading: false,
                error: err instanceof Error ? err.message : '加载法规标准失败',
            }));
        }
    };

    useEffect(() => {
        if (subTab === 'announcements' && !annState.loaded && !annState.loading) {
            void loadAnnouncements();
        } else if (subTab === 'regulations' && !regState.loaded && !regState.loading) {
            void loadRegulations();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [subTab]);

    const openAnnouncement = async (item: MobileAnnouncementInfo) => {
        setActiveAnn(item);
        if (!item.jsonFile) {
            setAnnDetailState({ loading: false, detail: null, error: null });
            return;
        }
        setAnnDetailState({ loading: true, detail: null, error: null });
        try {
            const detail = await fetchAnnouncementDetail(item.jsonFile);
            setAnnDetailState({ loading: false, detail, error: null });
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                onAuthRevoked();
                return;
            }
            setAnnDetailState({
                loading: false,
                detail: null,
                error: err instanceof Error ? err.message : '读取公告详情失败',
            });
        }
    };

    const filteredAnnouncements = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return annState.items;
        return annState.items.filter((a) =>
            [a.announceNo, a.batch ?? '', a.vehicleName ?? '', a.pdfFile ?? '']
                .join(' ')
                .toLowerCase()
                .includes(q),
        );
    }, [annState.items, query]);

    const filteredRegulations = useMemo(() => {
        const q = query.trim().toLowerCase();
        return regState.items.filter((r) => {
            if (regStatusFilter === 'active' && !['现行', '即将实施'].includes(r.status)) {
                return false;
            }
            if (regStatusFilter === 'inactive' && !['废止', '已被替代'].includes(r.status)) {
                return false;
            }
            if (!q) return true;
            return [r.standardNo, r.year ?? '', r.title, r.level, r.status, ...r.domains, ...r.replaces, r.note]
                .join(' ')
                .toLowerCase()
                .includes(q);
        });
    }, [regState.items, regStatusFilter, query]);

    const rankedAssets = useMemo(() => {
        const q = query.trim().toLowerCase();
        const activeList = assets.filter((a) => {
            const st = meta[a.fileName]?.status;
            if (st === 'superseded' || st === 'deprecated') return false;
            if (!q) return true;
            return [a.productName, a.manufacturerRaw ?? '', a.vehicleModel ?? '', a.capacityRaw ?? '']
                .join(' ')
                .toLowerCase()
                .includes(q);
        });

        const scored = activeList
            .map((asset) => {
                if (rankMetric === 'capacity') {
                    const kwh = parseCapacityKwh(asset.capacityRaw);
                    return { asset, score: kwh, display: kwh !== null ? `${kwh} kWh` : null };
                }
                const pct =
                    asset.totalParams > 0
                        ? Math.round((asset.filledParams / asset.totalParams) * 100)
                        : 0;
                return { asset, score: pct, display: `${pct}%（${asset.filledParams}/${asset.totalParams}）` };
            })
            .filter((x): x is { asset: MobileAssetSummary; score: number; display: string } => x.score !== null && x.display !== null)
            .sort((a, b) => b.score - a.score || a.asset.productName.localeCompare(b.asset.productName, 'zh-CN'));

        const maxScore = scored[0]?.score || 1;
        return { list: scored.slice(0, 50), maxScore };
    }, [assets, meta, rankMetric, query]);

    const compareSet = useMemo(() => new Set(compareList), [compareList]);

    const copyText = async (label: string, value: string) => {
        if (!value) return;
        try {
            await navigator.clipboard.writeText(value);
            onNotify(`已复制「${label}」`);
        } catch {
            onNotify('复制失败，请长按复制');
        }
    };

    // 公告详情二级视图
    if (activeAnn) {
        const params = (annDetailState.detail?.parameters ?? []).filter(
            (p) => (p.name || '').trim() && formatParamValue(p.value) !== '',
        );
        return (
            <div>
                <header className="m-header">
                    <div className="m-header-row" style={{ marginBottom: 8 }}>
                        <button type="button" className="m-btn m-btn-sm" onClick={() => setActiveAnn(null)}>
                            <IconChevronLeft size={16} />
                            <span>返回公告</span>
                        </button>
                        {activeAnn.hasPdf && activeAnn.pdfFile && (
                            <a
                                href={announcementPdfUrl(activeAnn.pdfFile)}
                                target="_blank"
                                rel="noreferrer"
                                className="m-btn m-btn-sm m-btn-primary"
                                style={{ textDecoration: 'none' }}
                            >
                                <IconDocument size={15} />
                                <span>预览原件 PDF</span>
                            </a>
                        )}
                    </div>
                    <h1 className="m-title" style={{ whiteSpace: 'normal' }}>
                        {activeAnn.vehicleName || activeAnn.announceNo}
                    </h1>
                    <div className="m-subtitle" style={{ marginTop: 4 }}>
                        公告号 {activeAnn.announceNo}
                        {activeAnn.batch ? ` · ${activeAnn.batch}` : ''}
                        {activeAnn.paramCount > 0 ? ` · ${activeAnn.paramCount} 项参数` : ''}
                    </div>
                </header>
                <main className="m-content">
                    {annDetailState.loading ? (
                        <div className="m-empty">正在读取公告参数明细…</div>
                    ) : annDetailState.error ? (
                        <div className="m-error-box">{annDetailState.error}</div>
                    ) : params.length === 0 ? (
                        <div className="m-empty">
                            {activeAnn.hasPdf && activeAnn.pdfFile
                                ? '该公告记录仅归档了 PDF 原件，可点右上角「预览原件 PDF」直接查阅。'
                                : '暂无结构化公告参数。'}
                        </div>
                    ) : (
                        <section className="m-group-box">
                            <div className="m-group-header">
                                <span>公告归档参数</span>
                                <span className="m-subtitle">{params.length} 项</span>
                            </div>
                            {params.map((p, idx) => {
                                const name = (p.name || '').trim();
                                const val = formatParamValue(p.value);
                                return (
                                    <button
                                        key={`${name}-${idx}`}
                                        type="button"
                                        className="m-param-row"
                                        onClick={() => void copyText(name, val)}
                                    >
                                        <span className="m-param-name">{name}</span>
                                        <span className="m-param-val-wrap">
                                            <span className="m-param-val">{val}</span>
                                            <span className="m-param-copy-hint">
                                                <IconCopy size={13} />
                                            </span>
                                        </span>
                                    </button>
                                );
                            })}
                        </section>
                    )}
                </main>
            </div>
        );
    }

    return (
        <div>
            <header className="m-header">
                <div className="m-header-row" style={{ marginBottom: 10 }}>
                    <div>
                        <h1 className="m-title">资料库与排行</h1>
                        <div className="m-subtitle">
                            {subTab === 'announcements'
                                ? `已归档公告 ${filteredAnnouncements.length} 条`
                                : subTab === 'regulations'
                                    ? `法规标准 ${filteredRegulations.length} 条`
                                    : `在用车型指标排行（前 ${rankedAssets.list.length} 款）`}
                        </div>
                    </div>
                    {subTab !== 'ranking' && (
                        <button
                            type="button"
                            className="m-icon-btn"
                            aria-label="刷新"
                            onClick={() => {
                                if (subTab === 'announcements') void loadAnnouncements();
                                else void loadRegulations();
                            }}
                        >
                            <IconRefresh size={16} />
                        </button>
                    )}
                </div>

                <div className="m-seg m-seg-full" role="tablist" aria-label="资料库切换" style={{ marginBottom: 10 }}>
                    {(
                        [
                            { key: 'announcements', label: '公告中心' },
                            { key: 'regulations', label: '法规标准' },
                            { key: 'ranking', label: '指标排行' },
                        ] as const
                    ).map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            role="tab"
                            aria-selected={subTab === item.key}
                            className={`m-seg-btn ${subTab === item.key ? 'm-seg-btn-active' : ''}`}
                            onClick={() => {
                                setSubTab(item.key);
                                setQuery('');
                            }}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>

                <div className="m-search-box">
                    <span className="m-search-icon">
                        <IconSearch size={16} />
                    </span>
                    <input
                        className="m-input m-search-input"
                        placeholder={
                            subTab === 'announcements'
                                ? '搜索公告号、批次或车型名称…'
                                : subTab === 'regulations'
                                    ? '搜索 GB/T 标准号、标题或主题域…'
                                    : '筛选参与排行的车型或主机厂…'
                        }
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

                {subTab === 'regulations' && (
                    <div className="m-chips-wrap">
                        <div className="m-chips">
                            {(
                                [
                                    { key: 'all', label: '全部状态' },
                                    { key: 'active', label: '现行 / 即将实施' },
                                    { key: 'inactive', label: '废止 / 已被替代' },
                                ] as const
                            ).map((opt) => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    className={`m-chip ${regStatusFilter === opt.key ? 'm-chip-active' : ''}`}
                                    onClick={() => setRegStatusFilter(opt.key)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {subTab === 'ranking' && (
                    <div className="m-chips-wrap">
                        <div className="m-chips">
                            <button
                                type="button"
                                className={`m-chip ${rankMetric === 'capacity' ? 'm-chip-active' : ''}`}
                                onClick={() => setRankMetric('capacity')}
                            >
                                电池电量排行（kWh）
                            </button>
                            <button
                                type="button"
                                className={`m-chip ${rankMetric === 'completeness' ? 'm-chip-active' : ''}`}
                                onClick={() => setRankMetric('completeness')}
                            >
                                参数完整度排行（%）
                            </button>
                        </div>
                    </div>
                )}
            </header>

            <main className="m-content">
                {subTab === 'announcements' ? (
                    annState.loading ? (
                        <div className="m-empty">正在加载已归档公告记录…</div>
                    ) : annState.error ? (
                        <div className="m-error-box">{annState.error}</div>
                    ) : filteredAnnouncements.length === 0 ? (
                        <div className="m-empty">暂无匹配的公告归档记录。</div>
                    ) : (
                        <div className="m-asset-list">
                            {filteredAnnouncements.map((item, idx) => (
                                <article key={`${item.announceNo}-${item.jsonFile || item.pdfFile || idx}`} className="m-asset-card">
                                    <button
                                        type="button"
                                        className="m-asset-name"
                                        onClick={() => void openAnnouncement(item)}
                                    >
                                        {item.vehicleName || item.announceNo}
                                    </button>
                                    <div className="m-asset-meta">
                                        <span className="m-pill m-pill-brand">{item.announceNo}</span>
                                        {item.batch && <span className="m-pill">{item.batch}</span>}
                                        {item.paramCount > 0 && <span className="m-pill">{item.paramCount} 项参数</span>}
                                        {item.hasPdf && <span className="m-pill m-pill-warn">含原件 PDF</span>}
                                    </div>
                                    <div className="m-asset-footer">
                                        <span>{item.importedAt ? item.importedAt.slice(0, 10) : '已归档'}</span>
                                        <div className="m-actions-row">
                                            {item.hasPdf && item.pdfFile && (
                                                <a
                                                    href={announcementPdfUrl(item.pdfFile)}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="m-btn m-btn-sm m-btn-soft"
                                                    style={{ textDecoration: 'none' }}
                                                >
                                                    <IconDocument size={14} />
                                                    <span>PDF</span>
                                                </a>
                                            )}
                                            <button
                                                type="button"
                                                className="m-btn m-btn-sm"
                                                onClick={() => void openAnnouncement(item)}
                                            >
                                                查看参数
                                            </button>
                                        </div>
                                    </div>
                                </article>
                            ))}
                        </div>
                    )
                ) : subTab === 'regulations' ? (
                    regState.loading ? (
                        <div className="m-empty">正在加载法规标准库…</div>
                    ) : regState.error ? (
                        <div className="m-error-box">{regState.error}</div>
                    ) : !regState.configured ? (
                        <div className="m-empty">
                            桌面端尚未设置法规标准库目录。在电脑端打开「法规标准」选定目录后，手机端即可自动同步只读查询。
                        </div>
                    ) : filteredRegulations.length === 0 ? (
                        <div className="m-empty">没有符合当前条件的法规标准。</div>
                    ) : (
                        <div className="m-asset-list">
                            {filteredRegulations.map((reg, idx) => {
                                const codeLabel = reg.year ? `${reg.standardNo}-${reg.year}` : reg.standardNo;
                                const isActive = reg.status === '现行' || reg.status === '即将实施';
                                return (
                                    <article key={`${codeLabel}-${idx}`} className="m-asset-card">
                                        <div className="m-asset-card-top">
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <div style={{ fontWeight: 650, fontSize: 15 }}>{codeLabel}</div>
                                                <div style={{ fontSize: 13.5, marginTop: 3, lineHeight: 1.4 }}>
                                                    {reg.title}
                                                </div>
                                            </div>
                                            <span
                                                className={`m-pill ${isActive ? 'm-pill-brand' : 'm-pill-warn'}`}
                                                style={{ flexShrink: 0 }}
                                            >
                                                {reg.status || '未标注'}
                                            </span>
                                        </div>
                                        <div className="m-asset-meta">
                                            {reg.level && <span className="m-pill">{reg.level}</span>}
                                            {reg.domains.slice(0, 3).map((d) => (
                                                <span key={d} className="m-pill">{d}</span>
                                            ))}
                                            {reg.effectiveAt && (
                                                <span className="m-pill">实施 {reg.effectiveAt}</span>
                                            )}
                                        </div>
                                        {reg.replaces.length > 0 && (
                                            <div className="m-subtitle">代替：{reg.replaces.join('、')}</div>
                                        )}
                                        {reg.note && <div className="m-subtitle">备注：{reg.note}</div>}
                                    </article>
                                );
                            })}
                        </div>
                    )
                ) : rankedAssets.list.length === 0 ? (
                    <div className="m-empty">暂无可用于当前指标排行的车型数据。</div>
                ) : (
                    <div className="m-asset-list">
                        {rankedAssets.list.map(({ asset, score, display }, idx) => {
                            const inCompare = compareSet.has(asset.fileName);
                            const barPct = Math.max(8, Math.round((score / rankedAssets.maxScore) * 100));
                            return (
                                <article key={asset.fileName} className="m-asset-card">
                                    <div className="m-asset-card-top">
                                        <span className={`m-rank-badge ${idx < 3 ? 'm-rank-top' : ''}`}>
                                            {idx + 1}
                                        </span>
                                        <button
                                            type="button"
                                            className="m-asset-name"
                                            onClick={() => onOpenAsset(asset)}
                                        >
                                            {asset.productName}
                                        </button>
                                    </div>
                                    <div className="m-header-row">
                                        <span className="m-subtitle" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {asset.manufacturerRaw || asset.vehicleModel || '—'}
                                        </span>
                                        <span className="m-pill m-pill-brand" style={{ flexShrink: 0 }}>
                                            {display}
                                        </span>
                                    </div>
                                    <div className="m-perf-progress">
                                        <span className="m-perf-progress-bar" style={{ width: `${barPct}%` }} />
                                    </div>
                                    <div className="m-asset-footer">
                                        <span>{asset.vehicleModel || '—'}</span>
                                        <div className="m-actions-row">
                                            <button
                                                type="button"
                                                className={`m-btn m-btn-sm ${inCompare ? 'm-btn-primary' : ''}`}
                                                onClick={() => onToggleCompare(asset.fileName)}
                                            >
                                                {inCompare ? <IconCheck size={14} /> : <IconPlus size={14} />}
                                                <span>{inCompare ? '已选对比' : '对比'}</span>
                                            </button>
                                            <button
                                                type="button"
                                                className="m-btn m-btn-sm"
                                                onClick={() => onOpenAsset(asset)}
                                            >
                                                详情
                                            </button>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                )}
            </main>
        </div>
    );
};

export default KnowledgeHubView;
