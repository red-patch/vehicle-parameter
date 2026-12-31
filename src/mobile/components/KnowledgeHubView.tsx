import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
    announcementPdfUrl,
    fetchAnnouncements,
    fetchRegulations,
    MobileApiError,
} from '../api';
import type { ResolvedMobileAsset } from '../assetHelpers';
import { copyMobileText } from '../clipboard';
import { formatParamValue } from '../compareReport';
import {
    fetchAnnouncementDetailCached,
    matchesLowercaseTokens,
    tokenizeSearchQuery,
} from '../searchHelpers';
import { loadSessionSnapshot, patchKnowledgeSession } from '../sessionContinuity';
import {
    clearRecentSearches,
    loadRecentSearches,
    pushRecentSearch,
    removeRecentSearch,
    type MobileSearchScope,
} from '../storage';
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
    subTab?: HubSubTab;
    onSubTabChange?: (tab: HubSubTab) => void;
    hideSubTabBar?: boolean;
    isSplit?: boolean;
    embedded?: boolean;
    externalAnnouncements?: {
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    };
    externalRegulations?: {
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    };
    onRefreshAnnouncements?: () => void;
    onRefreshRegulations?: () => void;
    focusAnnouncementKey?: string | null;
    focusRegulationKey?: string | null;
    onOpenAsset: (asset: MobileAssetSummary) => void;
    onToggleCompare: (fileName: string) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const KnowledgeHubView: React.FC<KnowledgeHubViewProps> = ({
    resolvedAssets,
    meta,
    compareList,
    subTab: controlledSubTab,
    onSubTabChange,
    hideSubTabBar = false,
    isSplit = false,
    embedded = false,
    externalAnnouncements,
    externalRegulations,
    onRefreshAnnouncements,
    onRefreshRegulations,
    focusAnnouncementKey = null,
    focusRegulationKey = null,
    onOpenAsset,
    onToggleCompare,
    onAuthRevoked,
    onNotify,
}) => {
    const [innerSubTab, setInnerSubTab] = useState<HubSubTab>('announcements');
    const subTab: HubSubTab = controlledSubTab ?? innerSubTab;
    const setSubTab = (next: HubSubTab) => {
        if (onSubTabChange) onSubTabChange(next);
        else setInnerSubTab(next);
    };
    const [initialSession] = useState(() => loadSessionSnapshot().knowledge);
    const [annQuery, setAnnQuery] = useState(initialSession.annQuery);
    const [regQuery, setRegQuery] = useState(initialSession.regQuery);
    const deferredAnnQuery = useDeferredValue(annQuery);
    const deferredRegQuery = useDeferredValue(regQuery);
    const [annRecentTerms, setAnnRecentTerms] = useState<string[]>(() =>
        loadRecentSearches('announcements'),
    );
    const [regRecentTerms, setRegRecentTerms] = useState<string[]>(() =>
        loadRecentSearches('regulations'),
    );
    const query = subTab === 'announcements' ? annQuery : regQuery;
    const setQuery = (val: string) => {
        if (subTab === 'announcements') setAnnQuery(val);
        else setRegQuery(val);
    };
    const activeRecentTerms = subTab === 'announcements' ? annRecentTerms : regRecentTerms;
    const activeSearchScope: MobileSearchScope =
        subTab === 'announcements' ? 'announcements' : 'regulations';
    const setActiveRecentTerms = (terms: string[]) => {
        if (subTab === 'announcements') setAnnRecentTerms(terms);
        else setRegRecentTerms(terms);
    };
    const rememberActiveQuery = () => {
        if (!query.trim()) return;
        setActiveRecentTerms(pushRecentSearch(activeSearchScope, query));
    };

    // 公告数据（支持外部共享状态避免与全局快搜重复请求）
    const [innerAnnState, setInnerAnnState] = useState<{
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    }>({ loaded: false, loading: false, items: [], error: null });
    const annState = externalAnnouncements ?? innerAnnState;

    const [activeAnn, setActiveAnn] = useState<MobileAnnouncementInfo | null>(null);
    const [annDetailState, setAnnDetailState] = useState<{
        loading: boolean;
        detail: MobileAnnouncementDetail | null;
        error: string | null;
    }>({ loading: false, detail: null, error: null });

    // 法规数据
    const [innerRegState, setInnerRegState] = useState<{
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    }>({ loaded: false, loading: false, configured: false, items: [], error: null });
    const regState = externalRegulations ?? innerRegState;
    const [activeRegKey, setActiveRegKey] = useState<string | null>(initialSession.activeRegKey);
    const [regStatusFilter, setRegStatusFilter] = useState<'all' | 'active' | 'inactive'>(
        initialSession.regStatusFilter,
    );

    const activeAnnKey = activeAnn ? activeAnn.jsonFile || activeAnn.announceNo : null;
    useEffect(() => {
        patchKnowledgeSession({
            annQuery,
            regQuery,
            regStatusFilter,
            activeAnnKey,
            activeRegKey,
        });
    }, [annQuery, regQuery, regStatusFilter, activeAnnKey, activeRegKey]);

    const loadAnnouncements = async () => {
        if (onRefreshAnnouncements) {
            onRefreshAnnouncements();
            return;
        }
        setInnerAnnState((p) => ({ ...p, loading: true, error: null }));
        try {
            const list = await fetchAnnouncements();
            setInnerAnnState({ loaded: true, loading: false, items: list, error: null });
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                onAuthRevoked();
                return;
            }
            setInnerAnnState((p) => ({
                ...p,
                loaded: true,
                loading: false,
                error: err instanceof Error ? err.message : '加载公告记录失败',
            }));
        }
    };

    const loadRegulations = async () => {
        if (onRefreshRegulations) {
            onRefreshRegulations();
            return;
        }
        setInnerRegState((p) => ({ ...p, loading: true, error: null }));
        try {
            const payload = await fetchRegulations();
            setInnerRegState({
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
            setInnerRegState((p) => ({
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
            const detail = await fetchAnnouncementDetailCached(item.jsonFile);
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

    const indexedAnnouncements = useMemo(
        () =>
            annState.items.map((a) => ({
                item: a,
                lowerHay: [a.announceNo, a.batch ?? '', a.vehicleName ?? '', a.pdfFile ?? '']
                    .join(' ')
                    .toLowerCase(),
            })),
        [annState.items],
    );

    const filteredAnnouncements = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredAnnQuery);
        if (tokens.length === 0) return annState.items;
        return indexedAnnouncements
            .filter((x) => matchesLowercaseTokens(x.lowerHay, tokens))
            .map((x) => x.item);
    }, [annState.items, indexedAnnouncements, deferredAnnQuery]);

    const indexedRegulations = useMemo(
        () =>
            regState.items.map((r) => ({
                item: r,
                lowerHay: [
                    r.standardNo,
                    r.year ?? '',
                    r.title,
                    r.level,
                    r.status,
                    ...r.domains,
                    ...r.replaces,
                    r.note,
                ]
                    .join(' ')
                    .toLowerCase(),
            })),
        [regState.items],
    );

    const filteredRegulations = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredRegQuery);
        return indexedRegulations
            .filter(({ item: r, lowerHay }) => {
                if (regStatusFilter === 'active' && !['现行', '即将实施'].includes(r.status)) {
                    return false;
                }
                if (regStatusFilter === 'inactive' && !['废止', '已被替代'].includes(r.status)) {
                    return false;
                }
                if (tokens.length === 0) return true;
                return matchesLowercaseTokens(lowerHay, tokens);
            })
            .map((x) => x.item);
    }, [indexedRegulations, regStatusFilter, deferredRegQuery]);

    const compareSet = useMemo(() => new Set(compareList), [compareList]);

    const getRegKey = (reg: MobileRegulationRecord) =>
        `${reg.standardNo}::${reg.year ?? ''}`;

    const copyText = async (label: string, value: string) => {
        if (!value) return;
        const ok = await copyMobileText(value);
        onNotify(ok ? `已复制「${label}」` : '复制失败，请长按复制');
    };

    // 全局快搜或会话续接直达选中公告或法规
    useEffect(() => {
        const targetKey = focusAnnouncementKey ?? initialSession.activeAnnKey;
        if (!targetKey || annState.items.length === 0) return;
        if (!focusAnnouncementKey && activeAnn) return;
        const hit = annState.items.find(
            (a) => a.jsonFile === targetKey || a.announceNo === targetKey,
        );
        if (hit && hit.jsonFile !== activeAnn?.jsonFile) {
            void openAnnouncement(hit);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusAnnouncementKey, annState.items]);

    useEffect(() => {
        if (!focusRegulationKey) return;
        setActiveRegKey(focusRegulationKey);
    }, [focusRegulationKey]);

    // 宽屏下默认选中第一条公告 / 法规
    const effectiveActiveAnn =
        activeAnn ?? (isSplit && subTab === 'announcements' ? filteredAnnouncements[0] ?? null : null);

    useEffect(() => {
        if (!isSplit || subTab !== 'announcements' || !effectiveActiveAnn) return;
        if (activeAnn?.jsonFile === effectiveActiveAnn.jsonFile) return;
        void openAnnouncement(effectiveActiveAnn);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isSplit, subTab, effectiveActiveAnn?.jsonFile]);

    const activeReg = useMemo(() => {
        if (activeRegKey) {
            const hit = regState.items.find((r) => getRegKey(r) === activeRegKey);
            if (hit) return hit;
        }
        return isSplit && subTab === 'regulations' ? filteredRegulations[0] ?? null : null;
    }, [activeRegKey, regState.items, isSplit, subTab, filteredRegulations]);

    const renderAnnouncementDetailBody = (target: MobileAnnouncementInfo) => {
        const params = (annDetailState.detail?.parameters ?? []).filter(
            (p) => (p.name || '').trim() && formatParamValue(p.value) !== '',
        );
        const linked = resolvedAssets.filter((r) => {
            const st = meta[r.asset.fileName]?.status;
            if (st === 'superseded' || st === 'deprecated') return false;
            const no = target.announceNo.trim().toLowerCase();
            return Boolean(no) && r.asset.announceNos.some((x) => x.trim().toLowerCase() === no);
        });
        return (
            <>
                {linked.length > 0 && (
                    <section style={{ marginBottom: 12 }}>
                        <div className="m-subtitle" style={{ marginBottom: 6 }}>
                            关联活体车型（{linked.length}）
                        </div>
                        <div className="m-asset-list-compact">
                            {linked.map((r) => {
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
                        {target.hasPdf && target.pdfFile
                            ? '该公告记录仅归档了 PDF 原件，可点「预览原件 PDF」直接查阅。'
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
            </>
        );
    };

    const renderRegulationDetailBody = (reg: MobileRegulationRecord) => {
        const codeLabel = reg.year ? `${reg.standardNo}-${reg.year}` : reg.standardNo;
        const isActive = reg.status === '现行' || reg.status === '即将实施';
        return (
            <div className="m-reg-detail">
                <section className="m-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span className="m-title" style={{ fontSize: 'var(--fs-section)' }}>{codeLabel}</span>
                            <span className={`m-tag-mini ${isActive ? 'm-tag-mini-ok' : 'm-tag-mini-warn'}`}>
                                {reg.status || '未标注'}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="m-btn m-btn-sm"
                            onClick={() => void copyText('标准号', codeLabel)}
                        >
                            <IconCopy size={13} />
                            <span>复制标准号</span>
                        </button>
                    </div>
                    <div style={{ fontSize: 'var(--fs-section)', fontWeight: 600, lineHeight: 1.45, color: 'var(--text-1)' }}>
                        {reg.title}
                    </div>
                    <div className="m-filter-wrap-chips">
                        {reg.level && <span className="m-tag-mini m-tag-mini-brand">{reg.level}</span>}
                        {reg.domains.map((d) => (
                            <span key={d} className="m-tag-mini">{d}</span>
                        ))}
                    </div>
                </section>

                <section className="m-group-box">
                    <div className="m-group-header">
                        <span>关键信息</span>
                    </div>
                    <div className="m-param-row" style={{ cursor: 'default' }}>
                        <span className="m-param-name">发布日期</span>
                        <span className="m-param-val">{reg.publishedAt || '—'}</span>
                    </div>
                    <div className="m-param-row" style={{ cursor: 'default' }}>
                        <span className="m-param-name">实施日期</span>
                        <span className="m-param-val">{reg.effectiveAt || '—'}</span>
                    </div>
                    <div className="m-param-row" style={{ cursor: 'default' }}>
                        <span className="m-param-name">替代关系</span>
                        <span className="m-param-val">
                            {reg.replaces.length > 0 ? reg.replaces.join('、') : '—'}
                        </span>
                    </div>
                    <div className="m-param-row" style={{ cursor: 'default' }}>
                        <span className="m-param-name">原件状态</span>
                        <span className="m-param-val">{reg.fileName ? '已归档原件' : '仅元数据登记'}</span>
                    </div>
                </section>

                {reg.note && (
                    <section className="m-card">
                        <div className="m-subtitle" style={{ marginBottom: 4 }}>备注摘要</div>
                        <div style={{ fontSize: 'var(--fs-body)', lineHeight: 1.55, color: 'var(--text-1)' }}>
                            {reg.note}
                        </div>
                    </section>
                )}
            </div>
        );
    };

    // 窄屏：公告详情推页
    if (!isSplit && activeAnn) {
        return (
            <div>
                <header className={embedded ? 'm-pane-header' : 'm-header'}>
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
                <main className="m-content">{renderAnnouncementDetailBody(activeAnn)}</main>
            </div>
        );
    }

    // 窄屏：法规详情推页
    if (!isSplit && activeReg) {
        const codeLabel = activeReg.year ? `${activeReg.standardNo}-${activeReg.year}` : activeReg.standardNo;
        return (
            <div>
                <header className={embedded ? 'm-pane-header' : 'm-header'}>
                    <div className="m-header-row" style={{ marginBottom: 8 }}>
                        <button type="button" className="m-btn m-btn-sm" onClick={() => setActiveRegKey(null)}>
                            <IconChevronLeft size={16} />
                            <span>返回法规</span>
                        </button>
                    </div>
                    <h1 className="m-title">{codeLabel}</h1>
                </header>
                <main className="m-content">{renderRegulationDetailBody(activeReg)}</main>
            </div>
        );
    }

    const listHeader = (
        <header className={`m-library-tools ${isSplit || embedded ? 'm-pane-header' : 'm-header'}`}>
            {!embedded && (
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
            )}

            {!hideSubTabBar && (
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
                            }}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
            )}

            <div className="m-search-box">
                <span className="m-search-icon">
                    <IconSearch size={16} />
                </span>
                <input
                    className="m-input m-search-input"
                    placeholder={
                        subTab === 'announcements'
                            ? '搜公告号、批次或车型'
                            : '搜标准号、标题或主题域'
                    }
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') rememberActiveQuery();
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

            {!query.trim() && activeRecentTerms.length > 0 && (
                <div className="m-recent-bar" aria-label="最近搜索词">
                    <span className="m-recent-label">最近</span>
                    <div className="m-recent-scroll">
                        {activeRecentTerms.map((term) => (
                            <span key={term} className="m-recent-chip">
                                <button
                                    type="button"
                                    className="m-recent-chip-btn"
                                    onClick={() => setQuery(term)}
                                >
                                    {term}
                                </button>
                                <button
                                    type="button"
                                    className="m-recent-chip-del"
                                    aria-label={`删除搜索词 ${term}`}
                                    onClick={() =>
                                        setActiveRecentTerms(removeRecentSearch(activeSearchScope, term))
                                    }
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
                            clearRecentSearches(activeSearchScope);
                            setActiveRecentTerms([]);
                        }}
                    >
                        清空
                    </button>
                </div>
            )}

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
    );

    const listBody = subTab === 'announcements' ? (
        annState.loading ? (
            <div className="m-empty">正在加载已归档公告记录…</div>
        ) : annState.error ? (
            <div className="m-error-box">{annState.error}</div>
        ) : filteredAnnouncements.length === 0 ? (
            <div className="m-empty">暂无匹配的公告归档记录。</div>
        ) : (
            <div className="m-asset-list-compact">
                {filteredAnnouncements.map((item, idx) => {
                    const isActive =
                        effectiveActiveAnn?.jsonFile === item.jsonFile &&
                        effectiveActiveAnn?.announceNo === item.announceNo;
                    return (
                        <article
                            key={`${item.announceNo}-${item.jsonFile || item.pdfFile || idx}`}
                            className={`m-asset-row ${isSplit && isActive ? 'm-asset-row-active' : ''}`}
                        >
                            <button
                                type="button"
                                className="m-asset-row-main"
                                onClick={() => {
                                    rememberActiveQuery();
                                    void openAnnouncement(item);
                                }}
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
                    );
                })}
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
                const key = getRegKey(reg);
                const isActive = reg.status === '现行' || reg.status === '即将实施';
                const isSelected = activeReg ? getRegKey(activeReg) === key : false;
                return (
                    <article
                        key={`${codeLabel}-${idx}`}
                        className={`m-asset-row ${isSplit && isSelected ? 'm-asset-row-active' : ''}`}
                        style={{ alignItems: 'flex-start' }}
                    >
                        <button
                            type="button"
                            className="m-asset-row-main"
                            onClick={() => {
                                rememberActiveQuery();
                                setActiveRegKey(key);
                            }}
                        >
                            <div className="m-asset-row-title-line">
                                <span className="m-asset-row-title">{codeLabel}</span>
                                <span className={`m-tag-mini ${isActive ? 'm-tag-mini-brand' : 'm-tag-mini-warn'}`}>
                                    {reg.status || '未标注'}
                                </span>
                            </div>
                            <div className="m-reg-title">{reg.title}</div>
                            <div className="m-asset-row-meta">
                                {[
                                    reg.level,
                                    ...reg.domains.slice(0, 2),
                                    reg.effectiveAt ? `实施 ${reg.effectiveAt}` : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </div>
                        </button>
                    </article>
                );
            })}
        </div>
    );

    if (isSplit) {
        return (
            <div className="m-split-workspace">
                <aside className="m-split-master">
                    <div className="m-pane-inner">
                        {listHeader}
                        <div className="m-pane-scroll">{listBody}</div>
                    </div>
                </aside>
                <section className="m-split-detail">
                    {subTab === 'announcements' ? (
                        effectiveActiveAnn ? (
                            <div className="m-pane-inner">
                                <header className="m-pane-header">
                                    <div className="m-header-row">
                                        <div style={{ minWidth: 0 }}>
                                            <h2 className="m-title" style={{ whiteSpace: 'normal', fontSize: 'var(--fs-section)' }}>
                                                {effectiveActiveAnn.vehicleName || effectiveActiveAnn.announceNo}
                                            </h2>
                                            <div className="m-subtitle" style={{ marginTop: 3 }}>
                                                公告号 {effectiveActiveAnn.announceNo}
                                                {effectiveActiveAnn.batch ? ` · ${effectiveActiveAnn.batch}` : ''}
                                                {effectiveActiveAnn.paramCount > 0 ? ` · ${effectiveActiveAnn.paramCount} 项参数` : ''}
                                            </div>
                                        </div>
                                        {effectiveActiveAnn.hasPdf && effectiveActiveAnn.pdfFile && (
                                            <a
                                                href={announcementPdfUrl(effectiveActiveAnn.pdfFile)}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="m-btn m-btn-sm m-btn-primary"
                                                style={{ textDecoration: 'none' }}
                                            >
                                                <IconDocument size={14} />
                                                <span>预览 PDF</span>
                                            </a>
                                        )}
                                    </div>
                                </header>
                                <div className="m-pane-scroll">
                                    {renderAnnouncementDetailBody(effectiveActiveAnn)}
                                </div>
                            </div>
                        ) : (
                            <div className="m-empty m-split-empty">从左侧选择一条公告记录查看详情与关联车型。</div>
                        )
                    ) : activeReg ? (
                        <div className="m-pane-inner">
                            <div className="m-pane-scroll">{renderRegulationDetailBody(activeReg)}</div>
                        </div>
                    ) : (
                        <div className="m-empty m-split-empty">从左侧选择一条法规标准查看详情。</div>
                    )}
                </section>
            </div>
        );
    }

    return (
        <div className="m-pane-inner">
            {listHeader}
            <main className="m-pane-scroll">{listBody}</main>
        </div>
    );
};

export default React.memo(KnowledgeHubView);
