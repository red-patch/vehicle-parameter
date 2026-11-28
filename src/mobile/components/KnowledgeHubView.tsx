import React, { useEffect, useMemo, useState } from 'react';
import {
    announcementPdfUrl,
    fetchAnnouncementDetail,
    fetchAnnouncements,
    fetchRegulations,
    MobileApiError,
} from '../api';
import type { ResolvedMobileAsset } from '../assetHelpers';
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

type HubSubTab = 'announcements' | 'regulations';

interface KnowledgeHubViewProps {
    resolvedAssets: ResolvedMobileAsset[];
    meta: MobileAssetMetaMap;
    compareList: string[];
    onOpenAsset: (asset: MobileAssetSummary) => void;
    onToggleCompare: (fileName: string) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const KnowledgeHubView: React.FC<KnowledgeHubViewProps> = ({
    resolvedAssets,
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

    // 公告号 → 关联活体资产（在公告详情里可一键跳车或加入对比）
    const linkedLiveAssets = useMemo(() => {
        if (!activeAnn) return [];
        const target = activeAnn.announceNo.trim().toLowerCase();
        if (!target) return [];
        return resolvedAssets.filter((r) => {
            const st = meta[r.asset.fileName]?.status;
            if (st === 'superseded' || st === 'deprecated') return false;
            return r.asset.announceNos.some((no) => no.trim().toLowerCase() === target);
        });
    }, [activeAnn, resolvedAssets, meta]);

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
                    {linkedLiveAssets.length > 0 && (
                        <section style={{ marginBottom: 12 }}>
                            <div className="m-subtitle" style={{ marginBottom: 6 }}>
                                关联活体车型（{linkedLiveAssets.length}）
                            </div>
                            <div className="m-asset-list-compact">
                                {linkedLiveAssets.map((r) => {
                                    const inCompare = compareSet.has(r.asset.fileName);
                                    return (
                                        <div key={r.asset.fileName} className="m-asset-row">
                                            <button
                                                type="button"
                                                className="m-asset-row-main"
                                                onClick={() => onOpenAsset(r.asset)}
                                            >
                                                <div className="m-asset-row-title-line">
                                                    <span className="m-asset-row-title">{r.displayName}</span>
                                                </div>
                                                <div className="m-asset-row-meta">
                                                    {[r.vehicleFamily, r.capacityLabel, r.batteryBrand].filter(Boolean).join(' · ') || '查看详情'}
                                                </div>
                                            </button>
                                            <button
                                                type="button"
                                                className={`m-mini-compare-btn ${inCompare ? 'm-mini-compare-btn-active' : ''}`}
                                                onClick={() => onToggleCompare(r.asset.fileName)}
                                            >
                                                {inCompare ? <IconCheck size={12} /> : <IconPlus size={12} />}
                                                <span>{inCompare ? '已选' : '对比'}</span>
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    )}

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
                <div className="m-header-row" style={{ marginBottom: 8 }}>
                    <div>
                        <h1 className="m-title">资料库</h1>
                        <div className="m-subtitle">
                            {subTab === 'announcements'
                                ? `已归档公告 ${filteredAnnouncements.length} 条`
                                : `法规标准 ${filteredRegulations.length} 条`}
                        </div>
                    </div>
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
                </div>

                <div className="m-seg m-seg-full m-seg-2" role="tablist" aria-label="资料库切换" style={{ marginBottom: 8 }}>
                    {(
                        [
                            { key: 'announcements', label: '公告中心' },
                            { key: 'regulations', label: '法规标准' },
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
                                : '搜索 GB/T 标准号、标题或主题域…'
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
                        <div className="m-asset-list-compact">
                            {filteredAnnouncements.map((item, idx) => (
                                <article
                                    key={`${item.announceNo}-${item.jsonFile || item.pdfFile || idx}`}
                                    className="m-asset-row"
                                >
                                    <button
                                        type="button"
                                        className="m-asset-row-main"
                                        onClick={() => void openAnnouncement(item)}
                                    >
                                        <div className="m-asset-row-title-line">
                                            <span className="m-asset-row-title">
                                                {item.vehicleName || item.announceNo}
                                            </span>
                                            {item.hasPdf && (
                                                <span className="m-tag-mini m-tag-mini-warn">PDF</span>
                                            )}
                                        </div>
                                        <div className="m-asset-row-meta">
                                            <span className="m-tag-mini m-tag-mini-brand">{item.announceNo}</span>
                                            <span>
                                                {[
                                                    item.batch,
                                                    item.paramCount > 0 ? `${item.paramCount} 项` : null,
                                                    item.importedAt ? item.importedAt.slice(0, 10) : null,
                                                ]
                                                    .filter(Boolean)
                                                    .join(' · ')}
                                            </span>
                                        </div>
                                    </button>
                                    {item.hasPdf && item.pdfFile && (
                                        <a
                                            href={announcementPdfUrl(item.pdfFile)}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="m-mini-compare-btn"
                                            style={{ textDecoration: 'none' }}
                                        >
                                            <IconDocument size={12} />
                                            <span>PDF</span>
                                        </a>
                                    )}
                                </article>
                            ))}
                        </div>
                    )
                ) : regState.loading ? (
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
                    <div className="m-asset-list-compact">
                        {filteredRegulations.map((reg, idx) => {
                            const codeLabel = reg.year ? `${reg.standardNo}-${reg.year}` : reg.standardNo;
                            const isActive = reg.status === '现行' || reg.status === '即将实施';
                            return (
                                <article key={`${codeLabel}-${idx}`} className="m-asset-row" style={{ alignItems: 'flex-start' }}>
                                    <div className="m-asset-row-main" style={{ cursor: 'default' }}>
                                        <div className="m-asset-row-title-line">
                                            <span className="m-asset-row-title">{codeLabel}</span>
                                            <span className={`m-tag-mini ${isActive ? 'm-tag-mini-brand' : 'm-tag-mini-warn'}`}>
                                                {reg.status || '未标注'}
                                            </span>
                                        </div>
                                        <div className="m-reg-title">
                                            {reg.title}
                                        </div>
                                        <div className="m-asset-row-meta">
                                            {[
                                                reg.level,
                                                ...reg.domains.slice(0, 2),
                                                reg.effectiveAt ? `实施 ${reg.effectiveAt}` : null,
                                            ]
                                                .filter(Boolean)
                                                .join(' · ')}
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
