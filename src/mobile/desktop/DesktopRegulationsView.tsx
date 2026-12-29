import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { copyMobileText } from '../clipboard';
import { IconClose, IconCopy, IconRefresh, IconSearch } from '../components/Icons';
import { matchesLowercaseTokens, tokenizeSearchQuery } from '../searchHelpers';
import type { MobileRegulationRecord } from '../types';

export interface DesktopRegulationsViewProps {
    regulationsState: {
        loaded: boolean;
        loading: boolean;
        configured: boolean;
        items: MobileRegulationRecord[];
        error: string | null;
    };
    focusRegulationKey: string | null;
    onRefresh: () => void;
    onNotify: (msg: string) => void;
}

const getRegKey = (reg: MobileRegulationRecord) => `${reg.standardNo}::${reg.year ?? ''}`;

const DesktopRegulationsView: React.FC<DesktopRegulationsViewProps> = ({
    regulationsState,
    focusRegulationKey,
    onRefresh,
    onNotify,
}) => {
    const [query, setQuery] = useState('');
    const deferredQuery = useDeferredValue(query);
    const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
    const [levelFilter, setLevelFilter] = useState('');
    const [domainFilter, setDomainFilter] = useState('');
    const [selectedState, setSelectedState] = useState<{
        focus: string | null;
        key: string | null;
    }>({ focus: focusRegulationKey, key: focusRegulationKey });
    const selectedKey =
        selectedState.focus === focusRegulationKey ? selectedState.key : focusRegulationKey;
    const setSelectedKey = (key: string | null) =>
        setSelectedState({ focus: focusRegulationKey, key });

    useEffect(() => {
        if (!regulationsState.loaded && !regulationsState.loading) {
            onRefresh();
        }
    }, [regulationsState.loaded, regulationsState.loading, onRefresh]);

    const { levels, domains } = useMemo(() => {
        const levelSet = new Set<string>();
        const domainSet = new Set<string>();
        for (const r of regulationsState.items) {
            if (r.level) levelSet.add(r.level);
            for (const d of r.domains) {
                if (d) domainSet.add(d);
            }
        }
        return { levels: [...levelSet], domains: [...domainSet] };
    }, [regulationsState.items]);

    const filtered = useMemo(() => {
        const tokens = tokenizeSearchQuery(deferredQuery);
        return regulationsState.items.filter((r) => {
            const isActive = r.status === '现行' || r.status === '即将实施';
            if (statusFilter === 'active' && !isActive) return false;
            if (statusFilter === 'inactive' && isActive) return false;
            if (levelFilter && r.level !== levelFilter) return false;
            if (domainFilter && !r.domains.includes(domainFilter)) return false;
            if (tokens.length > 0) {
                const hay = [r.standardNo, r.year, r.title, r.level, r.note, ...r.domains]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!matchesLowercaseTokens(hay, tokens)) return false;
            }
            return true;
        });
    }, [regulationsState.items, deferredQuery, statusFilter, levelFilter, domainFilter]);

    const activeReg = useMemo(() => {
        if (selectedKey) {
            const hit = regulationsState.items.find((r) => getRegKey(r) === selectedKey);
            if (hit) return hit;
        }
        return filtered[0] ?? null;
    }, [selectedKey, regulationsState.items, filtered]);

    const copyCode = async (code: string) => {
        const ok = await copyMobileText(code);
        onNotify(ok ? `已复制「${code}」` : '复制失败');
    };

    return (
        <div className="d-pane">
            <header className="d-toolbar">
                <div className="d-toolbar-group">
                    <div className="d-search-wrap" style={{ width: 260 }}>
                        <span className="d-search-icon"><IconSearch size={13} /></span>
                        <input
                            className="d-input d-search-input"
                            placeholder="搜标准号、标题、主题域…"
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
                    <div className="d-seg" role="tablist" aria-label="法规状态筛选">
                        {(
                            [
                                { key: 'all', label: '全部状态' },
                                { key: 'active', label: '现行/即将实施' },
                                { key: 'inactive', label: '废止/已替代' },
                            ] as const
                        ).map((opt) => (
                            <button
                                key={opt.key}
                                type="button"
                                role="tab"
                                aria-selected={statusFilter === opt.key}
                                className={`d-seg-btn ${statusFilter === opt.key ? 'd-seg-btn-active' : ''}`}
                                onClick={() => setStatusFilter(opt.key)}
                            >
                                {opt.label}
                            </button>
                        ))}
                    </div>
                    {levels.length > 0 && (
                        <select
                            className="d-select"
                            aria-label="法规级别筛选"
                            value={levelFilter}
                            onChange={(e) => setLevelFilter(e.target.value)}
                        >
                            <option value="">全部级别</option>
                            {levels.map((lv) => (
                                <option key={lv} value={lv}>{lv}</option>
                            ))}
                        </select>
                    )}
                    {domains.length > 0 && (
                        <select
                            className="d-select"
                            aria-label="主题域筛选"
                            value={domainFilter}
                            onChange={(e) => setDomainFilter(e.target.value)}
                        >
                            <option value="">全部主题域</option>
                            {domains.map((dm) => (
                                <option key={dm} value={dm}>{dm}</option>
                            ))}
                        </select>
                    )}
                    <span className="d-muted d-mono">
                        共 {filtered.length} / {regulationsState.items.length} 条
                    </span>
                </div>
                <button
                    type="button"
                    className="d-btn d-btn-sm"
                    disabled={regulationsState.loading}
                    onClick={onRefresh}
                >
                    <IconRefresh size={12} />
                    <span>刷新</span>
                </button>
            </header>

            <div className="d-split-pane">
                <div className="d-table-wrap" style={{ flex: '1 1 62%' }}>
                    {regulationsState.loading && regulationsState.items.length === 0 ? (
                        <div className="d-empty">正在加载法规标准库…</div>
                    ) : regulationsState.error ? (
                        <div className="d-error">{regulationsState.error}</div>
                    ) : !regulationsState.configured ? (
                        <div className="d-empty">
                            桌面端尚未设置法规标准库目录。在电脑端打开「法规标准」选定目录后，此处即可只读查询。
                        </div>
                    ) : filtered.length === 0 ? (
                        <div className="d-empty">没有符合当前条件的法规标准。</div>
                    ) : (
                        <table className="d-table">
                            <thead>
                                <tr>
                                    <th>标准号</th>
                                    <th>标准名称</th>
                                    <th>级别</th>
                                    <th>主题域</th>
                                    <th>实施日期</th>
                                    <th>状态</th>
                                    <th>原件</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.map((reg) => {
                                    const key = getRegKey(reg);
                                    const codeLabel = reg.year ? `${reg.standardNo}-${reg.year}` : reg.standardNo;
                                    const isActive = reg.status === '现行' || reg.status === '即将实施';
                                    const isSelected = activeReg ? getRegKey(activeReg) === key : false;
                                    return (
                                        <tr key={key} className={isSelected ? 'd-row-active' : undefined}>
                                            <td className="d-table-nowrap d-mono">
                                                <button
                                                    type="button"
                                                    className="d-table-row-btn"
                                                    onClick={() => setSelectedKey(key)}
                                                >
                                                    {codeLabel}
                                                </button>
                                            </td>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="d-table-row-btn"
                                                    onClick={() => setSelectedKey(key)}
                                                >
                                                    {reg.title}
                                                </button>
                                            </td>
                                            <td className="d-table-nowrap">{reg.level || '—'}</td>
                                            <td>{reg.domains.join('、') || '—'}</td>
                                            <td className="d-table-nowrap d-mono d-muted">
                                                {reg.effectiveAt || '—'}
                                            </td>
                                            <td className="d-table-nowrap">
                                                <span className={`d-tag ${isActive ? 'd-tag-ok' : 'd-tag-warn'}`}>
                                                    {reg.status || '未标注'}
                                                </span>
                                            </td>
                                            <td className="d-table-nowrap">
                                                {reg.fileName ? (
                                                    <span className="d-tag d-tag-brand">已归档</span>
                                                ) : (
                                                    <span className="d-muted">元数据</span>
                                                )}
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
                    style={{ flex: '0 0 38%', borderLeft: '1px solid var(--border-default)' }}
                    aria-label="法规标准详情"
                >
                    {!activeReg ? (
                        <div className="d-empty">从左侧选择一条法规标准查看详情。</div>
                    ) : (
                        (() => {
                            const codeLabel = activeReg.year
                                ? `${activeReg.standardNo}-${activeReg.year}`
                                : activeReg.standardNo;
                            const isActive = activeReg.status === '现行' || activeReg.status === '即将实施';
                            return (
                                <>
                                    <header className="d-detail-header">
                                        <div className="d-detail-head-top">
                                            <div style={{ minWidth: 0 }}>
                                                <div className="d-toolbar-group">
                                                    <h2 className="d-detail-title d-mono">{codeLabel}</h2>
                                                    <span className={`d-tag ${isActive ? 'd-tag-ok' : 'd-tag-warn'}`}>
                                                        {activeReg.status || '未标注'}
                                                    </span>
                                                </div>
                                                <div style={{ marginTop: 6, color: 'var(--text-1)', fontWeight: 500 }}>
                                                    {activeReg.title}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                className="d-btn d-btn-sm"
                                                onClick={() => void copyCode(codeLabel)}
                                            >
                                                <IconCopy size={12} />
                                                <span>复制标准号</span>
                                            </button>
                                        </div>
                                        <div className="d-detail-meta-row">
                                            {activeReg.level && <span className="d-tag d-tag-brand">{activeReg.level}</span>}
                                            {activeReg.domains.map((d) => (
                                                <span key={d} className="d-tag">{d}</span>
                                            ))}
                                        </div>
                                    </header>
                                    <div className="d-detail-scroll">
                                        <section className="d-param-group">
                                            <div className="d-param-group-head"><span>关键信息</span></div>
                                            <div className="d-param-grid" data-cols="1">
                                                <div className="d-param-cell">
                                                    <span className="d-param-name">发布日期</span>
                                                    <span className="d-param-val d-mono">{activeReg.publishedAt || '—'}</span>
                                                </div>
                                                <div className="d-param-cell">
                                                    <span className="d-param-name">实施日期</span>
                                                    <span className="d-param-val d-mono">{activeReg.effectiveAt || '—'}</span>
                                                </div>
                                                <div className="d-param-cell">
                                                    <span className="d-param-name">替代关系</span>
                                                    <span className="d-param-val">
                                                        {activeReg.replaces.length > 0 ? activeReg.replaces.join('、') : '—'}
                                                    </span>
                                                </div>
                                                <div className="d-param-cell">
                                                    <span className="d-param-name">原件状态</span>
                                                    <span className="d-param-val">
                                                        {activeReg.fileName ? `已归档（${activeReg.fileName}）` : '仅元数据登记'}
                                                    </span>
                                                </div>
                                            </div>
                                        </section>
                                        {activeReg.note && (
                                            <section className="d-param-group">
                                                <div className="d-param-group-head"><span>备注摘要</span></div>
                                                <div style={{ padding: 12, color: 'var(--text-1)', lineHeight: 1.6 }}>
                                                    {activeReg.note}
                                                </div>
                                            </section>
                                        )}
                                    </div>
                                </>
                            );
                        })()
                    )}
                </section>
            </div>
        </div>
    );
};

export default React.memo(DesktopRegulationsView);
