import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedMobileAsset } from '../assetHelpers';
import { buildGlobalQuickSearchResults } from '../navigation';
import {
    clearRecentSearches,
    loadRecentSearches,
    pushRecentSearch,
    removeRecentSearch,
    type MobileLabId,
    type RecentAssetEntry,
} from '../storage';
import type { MobileAnnouncementInfo, MobileRegulationRecord } from '../types';
import { IconCheck, IconClose, IconFlask, IconPlus, IconSearch } from './Icons';

interface GlobalQuickSearchProps {
    open: boolean;
    resolvedAssets: ResolvedMobileAsset[];
    announcements: MobileAnnouncementInfo[];
    regulations: MobileRegulationRecord[];
    starred: Set<string>;
    compareList: string[];
    recentAssets: RecentAssetEntry[];
    knowledgeLoading: boolean;
    onEnsureKnowledgeLoaded: () => void;
    onClose: () => void;
    onToggleCompare: (fileName: string) => void;
    onSelectAsset: (fileName: string) => void;
    onSelectAnnouncement: (item: MobileAnnouncementInfo) => void;
    onSelectRegulation: (reg: MobileRegulationRecord) => void;
    onSelectLab: (labId: MobileLabId) => void;
}

const GlobalQuickSearch: React.FC<GlobalQuickSearchProps> = ({
    open,
    resolvedAssets,
    announcements,
    regulations,
    starred,
    compareList,
    recentAssets,
    knowledgeLoading,
    onEnsureKnowledgeLoaded,
    onClose,
    onToggleCompare,
    onSelectAsset,
    onSelectAnnouncement,
    onSelectRegulation,
    onSelectLab,
}) => {
    const [query, setQuery] = useState('');
    const deferredQuery = useDeferredValue(query);
    const [recentVersion, setRecentVersion] = useState(0);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const recentTerms = useMemo(
        () => (open ? loadRecentSearches('global') : []),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [open, recentVersion],
    );

    useEffect(() => {
        if (!open) return;
        onEnsureKnowledgeLoaded();
    }, [open, onEnsureKnowledgeLoaded]);

    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30);
        return () => window.clearTimeout(timer);
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, onClose]);

    const compareSet = useMemo(() => new Set(compareList), [compareList]);
    const resolvedByFile = useMemo(
        () => new Map(resolvedAssets.map((r) => [r.asset.fileName, r])),
        [resolvedAssets],
    );

    const results = useMemo(
        () =>
            buildGlobalQuickSearchResults({
                query: deferredQuery,
                resolvedAssets,
                announcements,
                regulations,
            }),
        [deferredQuery, resolvedAssets, announcements, regulations],
    );

    const recentViewedItems = useMemo(() => {
        return recentAssets
            .map((entry) => {
                const resolved = resolvedByFile.get(entry.fileName);
                if (!resolved) return null;
                return { entry, resolved };
            })
            .filter(
                (item): item is { entry: RecentAssetEntry; resolved: ResolvedMobileAsset } =>
                    item !== null,
            )
            .slice(0, 6);
    }, [recentAssets, resolvedByFile]);

    const starredAssets = useMemo(
        () => resolvedAssets.filter((r) => starred.has(r.asset.fileName)).slice(0, 8),
        [resolvedAssets, starred],
    );

    if (!open) return null;

    const trimmed = query.trim();
    const totalHits =
        results.assets.length +
        results.announcements.length +
        results.regulations.length +
        results.labs.length;

    const rememberTerm = (term: string) => {
        pushRecentSearch('global', term);
        setRecentVersion((v) => v + 1);
    };

    const closeAnd = (fn: () => void, termToSave?: string) => {
        if (termToSave && termToSave.trim()) {
            rememberTerm(termToSave);
        }
        setQuery('');
        onClose();
        fn();
    };

    const renderAssetRow = (r: ResolvedMobileAsset, saveTerm?: string) => {
        const inCompare = compareSet.has(r.asset.fileName);
        return (
            <div key={r.asset.fileName} className="m-qsearch-item-row">
                <button
                    type="button"
                    className="m-qsearch-item-main"
                    onClick={() => closeAnd(() => onSelectAsset(r.asset.fileName), saveTerm)}
                >
                    <div className="m-qsearch-item-title">{r.displayName}</div>
                    <div className="m-qsearch-item-meta">
                        {[
                            r.vehicleFamily,
                            r.capacityLabel,
                            r.manufacturer,
                            r.asset.announceNos[0],
                        ]
                            .filter(Boolean)
                            .join(' · ')}
                    </div>
                </button>
                <button
                    type="button"
                    className={`m-mini-compare-btn m-qsearch-compare-btn ${inCompare ? 'm-mini-compare-btn-active' : ''}`}
                    aria-label={inCompare ? '移出对比' : '加入对比'}
                    onClick={() => {
                        if (saveTerm && saveTerm.trim()) {
                            rememberTerm(saveTerm);
                        }
                        onToggleCompare(r.asset.fileName);
                    }}
                >
                    {inCompare ? <IconCheck size={12} /> : <IconPlus size={12} />}
                    <span>{inCompare ? '已选' : '对比'}</span>
                </button>
            </div>
        );
    };

    return (
        <div
            className="m-qsearch-backdrop"
            role="presentation"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="m-qsearch-panel" role="dialog" aria-modal="true" aria-label="全局快搜">
                <div className="m-qsearch-head">
                    <div className="m-search-box" style={{ flex: 1 }}>
                        <span className="m-search-icon">
                            <IconSearch size={16} />
                        </span>
                        <input
                            ref={inputRef}
                            className="m-input m-search-input m-qsearch-input"
                            placeholder="搜车型、公告、法规或工具"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && trimmed) {
                                    rememberTerm(trimmed);
                                }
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
                    <button type="button" className="m-btn m-btn-sm" onClick={onClose}>
                        取消
                    </button>
                </div>

                <div className="m-qsearch-body">
                    {trimmed && knowledgeLoading && (
                        <div className="m-subtitle" style={{ padding: '4px 6px 8px' }}>
                            正在同步公告与法规索引…
                        </div>
                    )}

                    {!trimmed ? (
                        <>
                            {recentTerms.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-head">
                                        <div className="m-qsearch-group-title">最近搜索</div>
                                        <button
                                            type="button"
                                            className="m-inline-link-btn"
                                            onClick={() => {
                                                clearRecentSearches('global');
                                                setRecentVersion((v) => v + 1);
                                            }}
                                        >
                                            清空
                                        </button>
                                    </div>
                                    <div className="m-filter-wrap-chips">
                                        {recentTerms.map((term) => (
                                            <span key={term} className="m-recent-chip">
                                                <button
                                                    type="button"
                                                    className="m-recent-chip-btn"
                                                    onClick={() => {
                                                        setQuery(term);
                                                        inputRef.current?.focus({ preventScroll: true });
                                                    }}
                                                >
                                                    {term}
                                                </button>
                                                <button
                                                    type="button"
                                                    className="m-recent-chip-del"
                                                    aria-label={`删除搜索词 ${term}`}
                                                    onClick={() => {
                                                        removeRecentSearch('global', term);
                                                        setRecentVersion((v) => v + 1);
                                                    }}
                                                >
                                                    <IconClose size={10} />
                                                </button>
                                            </span>
                                        ))}
                                    </div>
                                </section>
                            )}

                            {recentViewedItems.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">
                                        最近看过（{recentViewedItems.length}）
                                    </div>
                                    {recentViewedItems.map(({ resolved }) => renderAssetRow(resolved))}
                                </section>
                            )}

                            {starredAssets.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">
                                        我的收藏（{starredAssets.length}）
                                    </div>
                                    {starredAssets.map((r) => renderAssetRow(r))}
                                </section>
                            )}

                            {results.labs.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">常用仿真实验室</div>
                                    {results.labs.map((lab) => (
                                        <button
                                            key={lab.id}
                                            type="button"
                                            className="m-qsearch-item"
                                            onClick={() => closeAnd(() => onSelectLab(lab.id))}
                                        >
                                            <div className="m-qsearch-item-title">
                                                <IconFlask size={13} />
                                                <span>{lab.name}</span>
                                                <span className="m-tag-mini">
                                                    {lab.batch === 1 ? '第一批' : '第二批'}
                                                </span>
                                            </div>
                                            <div className="m-qsearch-item-meta">{lab.description}</div>
                                        </button>
                                    ))}
                                </section>
                            )}
                        </>
                    ) : totalHits === 0 ? (
                        <div className="m-empty">未找到与「{trimmed}」匹配的车型、资料或实验室。</div>
                    ) : (
                        <>
                            {results.assets.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">
                                        车型资产（{results.assets.length}）
                                    </div>
                                    {results.assets.map((r) => renderAssetRow(r, trimmed))}
                                </section>
                            )}

                            {results.announcements.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">
                                        公告记录（{results.announcements.length}）
                                    </div>
                                    {results.announcements.map((item, idx) => (
                                        <button
                                            key={`${item.announceNo}-${item.jsonFile || idx}`}
                                            type="button"
                                            className="m-qsearch-item"
                                            onClick={() =>
                                                closeAnd(() => onSelectAnnouncement(item), trimmed)
                                            }
                                        >
                                            <div className="m-qsearch-item-title">
                                                {item.vehicleName || item.announceNo}
                                            </div>
                                            <div className="m-qsearch-item-meta">
                                                {[item.announceNo, item.batch, item.hasPdf ? '含 PDF' : null]
                                                    .filter(Boolean)
                                                    .join(' · ')}
                                            </div>
                                        </button>
                                    ))}
                                </section>
                            )}

                            {results.regulations.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">
                                        法规标准（{results.regulations.length}）
                                    </div>
                                    {results.regulations.map((reg, idx) => {
                                        const code = reg.year ? `${reg.standardNo}-${reg.year}` : reg.standardNo;
                                        return (
                                            <button
                                                key={`${code}-${idx}`}
                                                type="button"
                                                className="m-qsearch-item"
                                                onClick={() =>
                                                    closeAnd(() => onSelectRegulation(reg), trimmed)
                                                }
                                            >
                                                <div className="m-qsearch-item-title">
                                                    <span>{code}</span>
                                                    <span className="m-tag-mini m-tag-mini-brand">
                                                        {reg.status || '未标注'}
                                                    </span>
                                                </div>
                                                <div className="m-qsearch-item-meta">{reg.title}</div>
                                            </button>
                                        );
                                    })}
                                </section>
                            )}

                            {results.labs.length > 0 && (
                                <section className="m-qsearch-group">
                                    <div className="m-qsearch-group-title">
                                        仿真实验室（{results.labs.length}）
                                    </div>
                                    {results.labs.map((lab) => (
                                        <button
                                            key={lab.id}
                                            type="button"
                                            className="m-qsearch-item"
                                            onClick={() => closeAnd(() => onSelectLab(lab.id), trimmed)}
                                        >
                                            <div className="m-qsearch-item-title">
                                                <IconFlask size={13} />
                                                <span>{lab.name}</span>
                                                <span className="m-tag-mini">
                                                    {lab.batch === 1 ? '第一批' : '第二批'}
                                                </span>
                                            </div>
                                            <div className="m-qsearch-item-meta">{lab.description}</div>
                                        </button>
                                    ))}
                                </section>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default GlobalQuickSearch;
