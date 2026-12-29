import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
    announcementPdfUrl,
    fetchAnnouncementDetail,
    MobileApiError,
} from '../api';
import type { ResolvedMobileAsset } from '../assetHelpers';
import { copyMobileText } from '../clipboard';
import { formatParamValue } from '../compareReport';
import {
    IconClose,
    IconCopy,
    IconDocument,
    IconPlus,
    IconRefresh,
    IconSearch,
} from '../components/Icons';
import { matchesLowercaseTokens, tokenizeSearchQuery } from '../searchHelpers';
import type {
    MobileAnnouncementDetail,
    MobileAnnouncementInfo,
    MobileAssetMetaMap,
    MobileAssetSummary,
} from '../types';

export interface DesktopAnnouncementsViewProps {
    announcementsState: {
        loaded: boolean;
        loading: boolean;
        items: MobileAnnouncementInfo[];
        error: string | null;
    };
    resolvedAssets: ResolvedMobileAsset[];
    meta: MobileAssetMetaMap;
    compareList: string[];
    focusAnnouncementKey: string | null;
    onRefresh: () => void;
    onOpenAsset: (asset: MobileAssetSummary) => void;
    onToggleCompare: (fileName: string) => void;
    onAuthRevoked: () => void;
    onNotify: (msg: string) => void;
}

const DesktopAnnouncementsView: React.FC<DesktopAnnouncementsViewProps> = ({
    announcementsState,
    resolvedAssets,
    meta,
    compareList,
    focusAnnouncementKey,
    onRefresh,
    onOpenAsset,
    onToggleCompare,
    onAuthRevoked,
    onNotify,
}) => {
    const [query, setQuery] = useState('');
    const deferredQuery = useDeferredValue(query);
    const [pdfFilter, setPdfFilter] = useState<'all' | 'pdf' | 'linked'>('all');
    const [selectedState, setSelectedState] = useState<{
        focus: string | null;
        key: string | null;
    }>({ focus: focusAnnouncementKey, key: focusAnnouncementKey });
    const selectedKey =
        selectedState.focus === focusAnnouncementKey ? selectedState.key : focusAnnouncementKey;
    const setSelectedKey = (key: string | null) =>
        setSelectedState({ focus: focusAnnouncementKey, key });
    const [detailTabState, setDetailTabState] = useState<{
        focus: string | null;
        tab: 'params' | 'pdf';
    }>({ focus: focusAnnouncementKey, tab: 'params' });
    const detailTab: 'params' | 'pdf' =
        detailTabState.focus === focusAnnouncementKey ? detailTabState.tab : 'params';
    const setDetailTab = (tab: 'params' | 'pdf') =>
        setDetailTabState({ focus: focusAnnouncementKey, tab });
    const [detailState, setDetailState] = useState<{
        file: string;
        loading: boolean;
        detail: MobileAnnouncementDetail | null;
        error: string | null;
    }>({ file: '', loading: false, detail: null, error: null });

    useEffect(() => {
        if (!announcementsState.loaded && !announcementsState.loading) {
            onRefresh();
        }
    }, [announcementsState.loaded, announcementsState.loading, onRefresh]);

    const itemKey = (item: MobileAnnouncementInfo) => item.jsonFile || item.announceNo;

    const linkedByAnnounceNo = useMemo(() => {
        const map = new Map<string, ResolvedMobileAsset[]>();
        for (const r of resolvedAssets) {
            const st = meta[r.asset.fileName]?.status;
            if (st === 'superseded' || st === 'deprecated') continue;
            for (const no of r.asset.announceNos) {
                const key = no.trim().toLowerCase();
                if (!key) continue;
                const list = map.get(key);
                if (list) list.push(r);
                else map.set(key, [r]);
            }
        }
        return map;
    }, [resolvedAssets, meta]);

    const filtered = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredQuery);
        return announcementsState.items.filter((item) => {
            if (pdfFilter === 'pdf' && !item.hasPdf) return false;
            if (pdfFilter === 'linked') {
                const linked = linkedByAnnounceNo.get(item.announceNo.trim().toLowerCase()) ?? [];
                if (linked.length === 0) return false;
            }
            if (tokens.length > 0) {
                const hay = [item.announceNo, item.batch, item.vehicleName]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!matchesLowercaseTokens(hay, tokens)) return false;
            }
            return true;
        });
    }, [announcementsState.items, deferredQuery, pdfFilter, linkedByAnnounceNo]);

    const activeItem = useMemo(() => {
        if (selectedKey) {
            const hit = announcementsState.items.find((x) => itemKey(x) === selectedKey);
            if (hit) return hit;
        }
        return filtered[0] ?? null;
    }, [selectedKey, announcementsState.items, filtered]);

    const currentJsonFile = activeItem?.jsonFile ?? null;
    const loadedAnnFileRef = React.useRef<string | null>(null);
    useEffect(() => {
        if (!currentJsonFile) return;
        if (loadedAnnFileRef.current === currentJsonFile) return;
        let cancelled = false;
        const run = async () => {
            setDetailState({ file: currentJsonFile, loading: true, detail: null, error: null });
            try {
                const data = await fetchAnnouncementDetail(currentJsonFile);
                if (cancelled) return;
                loadedAnnFileRef.current = currentJsonFile;
                setDetailState({ file: currentJsonFile, loading: false, detail: data, error: null });
            } catch (err) {
                if (cancelled) return;
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    onAuthRevoked();
                    return;
                }
                setDetailState({
                    file: currentJsonFile,
                    loading: false,
                    detail: null,
                    error: err instanceof Error ? err.message : '加载公告详情失败',
                });
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [currentJsonFile, onAuthRevoked]);

    const linkedAssets = activeItem
        ? (linkedByAnnounceNo.get(activeItem.announceNo.trim().toLowerCase()) ?? [])
        : [];
    const compareSet = useMemo(() => new Set(compareList), [compareList]);

    const copyText = async (label: string, val: string) => {
        const ok = await copyMobileText(val);
        onNotify(ok ? `已复制「${label}」` : '复制失败');
    };

    const currentParams =
        activeItem && detailState.file === activeItem.jsonFile
            ? (detailState.detail?.parameters ?? [])
            : [];

    return (
        <div className="d-pane">
            <header className="d-toolbar">
                <div className="d-toolbar-group">
                    <div className="d-search-wrap" style={{ width: 280 }}>
                        <span className="d-search-icon"><IconSearch size={13} /></span>
                        <input
                            className="d-input d-search-input"
                            placeholder="搜公告号、批次或车型名称…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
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
                    <div className="d-seg" role="tablist" aria-label="公告筛选">
                        {(
                            [
                                { key: 'all', label: '全部' },
                                { key: 'pdf', label: '有 PDF' },
                                { key: 'linked', label: '已关联车型' },
                            ] as const
                        ).map((opt) => (
                            <button
                                key={opt.key}
                                type="button"
                                role="tab"
                                aria-selected={pdfFilter === opt.key}
                                className={`d-seg-btn ${pdfFilter === opt.key ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setPdfFilter(opt.key)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                    <span className="d-muted d-mono">
                        共 {filtered.length} / {announcementsState.items.length} 条
                    </span>
                </div>
                <button
                    type="button"
                    className="d-btn d-btn-sm"
                    disabled={announcementsState.loading}
                    onClick={onRefresh}
                >
                    <IconRefresh size={12} />
                    <span>刷新</span>
                </button>
            </header>

            <div className="d-split-pane">
                <div className="d-table-wrap" style={{ flex: '1 1 54%' }}>
                    {announcementsState.loading && announcementsState.items.length === 0 ? (
                        <div className="d-empty">正在加载已归档公告记录…</div>
                    ) : announcementsState.error ? (
                        <div className="d-error">{announcementsState.error}</div>
                    ) : filtered.length === 0 ? (
                        <div className="d-empty">暂无匹配的公告归档记录。</div>
                    ) : (
                        <table className="d-table">
                            <thead>
                                <tr>
                                    <th>公告号</th>
                                    <th>批次</th>
                                    <th>车型名称</th>
                                    <th className="d-table-num">参数项</th>
                                    <th>PDF</th>
                                    <th>归档日期</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.map((item) => {
                                    const key = itemKey(item);
                                    const isActive = activeItem ? itemKey(activeItem) === key : false;
                                    return (
                                        <tr key={key} className={isActive ? 'd-row-active' : undefined}>
                                            <td className="d-table-nowrap d-mono">
                                                <button
                                                    type="button"
                                                    className="d-table-row-btn"
                                                    onClick={() => {
                                                        setSelectedKey(key);
                                                        if (!item.hasPdf) setDetailTab('params');
                                                    }}
                                                >
                                                    {item.announceNo}
                                                </button>
                                            </td>
                                            <td className="d-table-nowrap">{item.batch || '—'}</td>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="d-table-row-btn"
                                                    onClick={() => {
                                                        setSelectedKey(key);
                                                        if (!item.hasPdf) setDetailTab('params');
                                                    }}
                                                >
                                                    {item.vehicleName || item.announceNo}
                                                </button>
                                            </td>
                                            <td className="d-table-num">{item.paramCount || '—'}</td>
                                            <td className="d-table-nowrap">
                                                {item.hasPdf ? (
                                                    <span className="d-tag d-tag-brand">PDF</span>
                                                ) : (
                                                    <span className="d-muted">—</span>
                                                )}
                                            </td>
                                            <td className="d-table-nowrap d-mono d-muted">
                                                {item.importedAt ? item.importedAt.slice(0, 10) : '—'}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>

                <section
                    className="d-detail-pane"
                    style={{ flex: '0 0 46%', borderLeft: '1px solid var(--border-default)' }}
                    aria-label="公告详情与 PDF 预览"
                >
                    {!activeItem ? (
                        <div className="d-empty">从左侧选择一条公告记录查看参数明细与 PDF 原件。</div>
                    ) : (
                        <>
                            <header className="d-detail-header">
                                <div className="d-detail-head-top">
                                    <div style={{ minWidth: 0 }}>
                                        <h2 className="d-detail-title">
                                            {activeItem.vehicleName || activeItem.announceNo}
                                        </h2>
                                        <div className="d-detail-meta-row" style={{ marginTop: 4 }}>
                                            <button
                                                type="button"
                                                className="d-chip"
                                                onClick={() => void copyText('公告号', activeItem.announceNo)}
                                            >
                                                <IconCopy size={11} />
                                                <span className="d-mono">{activeItem.announceNo}</span>
                                            </button>
                                            {activeItem.batch && <span className="d-tag">{activeItem.batch}</span>}
                                            {activeItem.paramCount > 0 && (
                                                <span className="d-muted d-mono">{activeItem.paramCount} 项参数</span>
                                            )}
                                        </div>
                                    </div>
                                    {activeItem.hasPdf && activeItem.pdfFile && (
                                        <a
                                            href={announcementPdfUrl(activeItem.pdfFile)}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="d-btn d-btn-soft"
                                            style={{ textDecoration: 'none' }}
                                        >
                                            <IconDocument size={13} />
                                            <span>新窗口打开 PDF</span>
                                        </a>
                                    )}
                                </div>

                                {activeItem.hasPdf && activeItem.pdfFile && (
                                    <div className="d-seg" role="tablist" aria-label="公告详情模式" style={{ alignSelf: 'flex-start' }}>
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={detailTab === 'params'}
                                            className={`d-seg-btn ${detailTab === 'params' ? 'd-seg-btn-active' : ''}`}
                                            onClick={() => setDetailTab('params')}
                                        >
                                            参数与关联车型
                                        </button>
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={detailTab === 'pdf'}
                                            className={`d-seg-btn ${detailTab === 'pdf' ? 'd-seg-btn-active' : ''}`}
                                            onClick={() => setDetailTab('pdf')}
                                        >
                                            内嵌 PDF 预览
                                        </button>
                                    </div>
                                )}
                            </header>

                            {detailTab === 'pdf' && activeItem.hasPdf && activeItem.pdfFile ? (
                                <iframe
                                    className="d-pdf-frame"
                                    src={announcementPdfUrl(activeItem.pdfFile)}
                                    title={`公告 PDF 预览 · ${activeItem.announceNo}`}
                                />
                            ) : (
                                <div className="d-detail-scroll">
                                    {linkedAssets.length > 0 && (
                                        <section className="d-param-group">
                                            <div className="d-param-group-head">
                                                <span>关联车型资产</span>
                                                <span className="d-muted d-mono">{linkedAssets.length} 款</span>
                                            </div>
                                            {linkedAssets.map((r) => {
                                                const inCmp = compareSet.has(r.asset.fileName);
                                                return (
                                                    <div key={r.asset.fileName} className="d-param-cell">
                                                        <div style={{ minWidth: 0 }}>
                                                            <div style={{ fontWeight: 500 }}>{r.displayName}</div>
                                                            <div className="d-muted">
                                                                {[r.vehicleFamily, r.capacityLabel, r.manufacturer].filter(Boolean).join(' · ')}
                                                            </div>
                                                        </div>
                                                        <div className="d-toolbar-group" style={{ flexWrap: 'nowrap' }}>
                                                            <button
                                                                type="button"
                                                                className="d-btn d-btn-sm"
                                                                onClick={() => onOpenAsset(r.asset)}
                                                            >
                                                                查看参数
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={`d-btn d-btn-sm ${inCmp ? 'd-btn-primary' : ''}`}
                                                                onClick={() => onToggleCompare(r.asset.fileName)}
                                                            >
                                                                <IconPlus size={11} />
                                                                <span>{inCmp ? '已选' : '对比'}</span>
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </section>
                                    )}

                                    <section className="d-param-group">
                                        <div className="d-param-group-head">
                                            <span>公告归档参数</span>
                                            <span className="d-muted d-mono">{currentParams.length} 项</span>
                                        </div>
                                        {detailState.loading && detailState.file === activeItem.jsonFile ? (
                                            <div className="d-empty">正在读取公告参数…</div>
                                        ) : detailState.error && detailState.file === activeItem.jsonFile ? (
                                            <div className="d-error">{detailState.error}</div>
                                        ) : currentParams.length === 0 ? (
                                            <div className="d-empty">该公告记录暂无结构化参数。</div>
                                        ) : (
                                            <div className="d-param-grid" data-cols="2">
                                                {currentParams.map((p, idx) => {
                                                    const name = (p.name || '').trim();
                                                    const val = formatParamValue(p.value);
                                                    return (
                                                        <button
                                                            key={`${name}-${idx}`}
                                                            type="button"
                                                            className="d-param-cell"
                                                            disabled={!val}
                                                            onClick={() => void copyText(name, val)}
                                                        >
                                                            <span className="d-param-name">{name}</span>
                                                            <span className={`d-param-val ${val ? '' : 'd-param-val-empty'}`}>
                                                                {val || '—'}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </section>
                                </div>
                            )}
                        </>
                    )}
                </section>
            </div>
        </div>
    );
};

export default React.memo(DesktopAnnouncementsView);
