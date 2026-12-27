import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ResolvedMobileAsset } from '../assetHelpers';
import { matchesSearchTokens, tokenizeSearchQuery } from '../searchHelpers';
import { MAX_COMPARE_VEHICLES, type RecentAssetEntry } from '../storage';
import { IconCheck, IconClose, IconPlus, IconSearch, IconStar } from './Icons';

interface CompareAddVehicleModalProps {
    open: boolean;
    groupName: string;
    resolvedAssets: ResolvedMobileAsset[];
    compareList: string[];
    starred: Set<string>;
    recentAssets: RecentAssetEntry[];
    onClose: () => void;
    onToggleCompare: (fileName: string) => void;
}

type QuickFilterMode = 'all' | 'starred' | 'recent' | 'key';
const PICKER_PAGE_STEP = 80;

const CompareAddVehicleModal: React.FC<CompareAddVehicleModalProps> = ({
    open,
    groupName,
    resolvedAssets,
    compareList,
    starred,
    recentAssets,
    onClose,
    onToggleCompare,
}) => {
    const [query, setQuery] = useState('');
    const [filterMode, setFilterMode] = useState<QuickFilterMode>('all');
    const [visibleCount, setVisibleCount] = useState(PICKER_PAGE_STEP);
    const inputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30);
        return () => window.clearTimeout(timer);
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, onClose]);

    const compareSet = useMemo(() => new Set(compareList), [compareList]);
    const recentOrder = useMemo(() => {
        const map = new Map<string, number>();
        recentAssets.forEach((entry, idx) => map.set(entry.fileName, idx));
        return map;
    }, [recentAssets]);

    const filtered = useMemo(() => {
        const tokens = tokenizeSearchQuery(query);
        const list = resolvedAssets.filter((r) => {
            if (filterMode === 'starred' && !starred.has(r.asset.fileName)) return false;
            if (filterMode === 'recent' && !recentOrder.has(r.asset.fileName)) return false;
            if (filterMode === 'key' && !r.isKeyVehicle) return false;
            if (tokens.length === 0) return true;
            const hay = [
                r.displayName,
                r.asset.productName,
                r.asset.vehicleModel,
                r.vehicleFamily,
                r.manufacturer,
                r.batteryBrand,
                r.capacityLabel,
                r.admissionLevel,
                ...r.asset.announceNos,
                ...r.asset.admissionNos,
            ]
                .filter(Boolean)
                .join(' ');
            return matchesSearchTokens(hay, tokens);
        });
        if (filterMode === 'recent') {
            return [...list].sort(
                (a, b) => (recentOrder.get(a.asset.fileName) ?? 999) - (recentOrder.get(b.asset.fileName) ?? 999),
            );
        }
        return list;
    }, [resolvedAssets, query, filterMode, starred, recentOrder]);

    if (!open) return null;

    const displayed = filtered.slice(0, visibleCount);

    return (
        <div
            className="m-qsearch-backdrop"
            role="presentation"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="m-qsearch-panel m-compare-picker-panel" role="dialog" aria-modal="true" aria-label="向对比组添加车型">
                <div className="m-compare-picker-head">
                    <div style={{ minWidth: 0 }}>
                        <div className="m-switcher-sheet-title">向「{groupName}」加车</div>
                        <div className="m-subtitle">
                            当前已选 {compareList.length} / {MAX_COMPARE_VEHICLES} 台 · 可连续点击多选
                        </div>
                    </div>
                    <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={onClose}>
                        完成
                    </button>
                </div>

                <div className="m-compare-picker-controls">
                    <div className="m-search-box">
                        <span className="m-search-icon">
                            <IconSearch size={15} />
                        </span>
                        <input
                            ref={inputRef}
                            className="m-input m-search-input m-qsearch-input"
                            placeholder="搜车型，如 H8e 宁德"
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value);
                                setVisibleCount(PICKER_PAGE_STEP);
                            }}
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

                    <div className="m-chips-wrap" style={{ marginTop: 8 }}>
                        <div className="m-chips">
                            {(
                                [
                                    { key: 'all', label: `全部 ${resolvedAssets.length}` },
                                    { key: 'recent', label: `最近看过 ${recentOrder.size}` },
                                    { key: 'starred', label: `收藏 ${starred.size}` },
                                    { key: 'key', label: '关键车型' },
                                ] as const
                            ).map((opt) => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    className={`m-chip ${filterMode === opt.key ? 'm-chip-active' : ''}`}
                                    onClick={() => {
                                        setFilterMode(opt.key);
                                        setVisibleCount(PICKER_PAGE_STEP);
                                    }}
                                >
                                    {opt.key === 'starred' && <IconStar size={12} filled={filterMode === 'starred'} />}
                                    <span>{opt.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="m-qsearch-body">
                    {displayed.length === 0 ? (
                        <div className="m-empty">没有符合当前条件的车型。</div>
                    ) : (
                        <>
                            {displayed.map((r) => {
                                const inCompare = compareSet.has(r.asset.fileName);
                                return (
                                    <div key={r.asset.fileName} className="m-qsearch-item-row">
                                        <div className="m-qsearch-item-main" style={{ cursor: 'default' }}>
                                            <div className="m-qsearch-item-title">
                                                <span>{r.displayName}</span>
                                                {r.isKeyVehicle && (
                                                    <span className="m-tag-mini m-tag-mini-warn">关键</span>
                                                )}
                                            </div>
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
                                        </div>
                                        <button
                                            type="button"
                                            className={`m-mini-compare-btn m-qsearch-compare-btn ${inCompare ? 'm-mini-compare-btn-active' : ''}`}
                                            onClick={() => onToggleCompare(r.asset.fileName)}
                                        >
                                            {inCompare ? <IconCheck size={12} /> : <IconPlus size={12} />}
                                            <span>{inCompare ? '已选' : '加入'}</span>
                                        </button>
                                    </div>
                                );
                            })}
                            {visibleCount < filtered.length && (
                                <button
                                    type="button"
                                    className="m-btn m-btn-block"
                                    onClick={() => setVisibleCount((n) => n + PICKER_PAGE_STEP)}
                                >
                                    加载更多（剩余 {filtered.length - visibleCount} 款）
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};

export default CompareAddVehicleModal;
