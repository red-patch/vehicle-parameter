import React from 'react';
import { Button, Input, Modal, Spin } from 'antd';
import type { InputRef } from 'antd';
import {
    ArrowRightOutlined,
    BookOutlined,
    DatabaseOutlined,
    GlobalOutlined,
    SearchOutlined,
} from '@ant-design/icons';
import { matchModules, MODULES, NAV_GROUPS } from '../Layout/navigation';
import { useGlobalSearchStore } from '../../store/globalSearchStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { useAnnouncementStore } from '../../store/announcementStore';
import { useRegulationStore } from '../../store/regulationStore';
import { resolveRegulationRoot } from '../../utils/regulationTypes';
import { useGlobalSearchHotkey } from './useGlobalSearchHotkey';
import { useAssetLibrarySnapshot } from '../../hooks/useAssetLibrarySnapshot';
import { LIBRARY_PATH_MISSING_TEXT, openLibraryPathSettings } from '../../utils/libraryPathPrompt';
import {
    assetToSearchItem,
    announcementToSearchItem,
    regulationToSearchItem,
    buildGlobalSearchIndex,
    searchAllDomains,
    type GlobalSearchIndex,
    type GlobalSearchResults,
    type SearchItem,
} from '../../utils/globalSearch';
import { resolveAssetDisplayName, buildAliasSource } from '../../utils/assetAlias';
import { extractBrandNames, resolveVehicleGroupKey } from '../../utils/assetGovernance';
import { getAssetTagGroupsSync } from '../../utils/assetTagGroups';

/** 每组最多直接展示的条数（组尾「查看全部」承接其余命中） */
const MAX_PER_GROUP = 5;

type DomainKey = 'assets' | 'announcements' | 'regulations';
type ScopeKey = 'all' | 'modules' | DomainKey;
interface SearchProps {
    onNavigate?: (key: string) => void;
}

interface DomainMeta {
    tab: string;
    label: string;
    hint: string;
    icon: React.ReactNode;
}

/** 域 → 目标页 tab、展示名、图标与检索提示 */
const DOMAIN_META: Record<DomainKey, DomainMeta> = {
    assets: {
        tab: 'pool',
        label: '车型资产',
        hint: '车型名 · 别名 · 主机厂 · 标签',
        icon: <DatabaseOutlined />,
    },
    announcements: {
        tab: 'announcement',
        label: '公告记录',
        hint: '公告号 · 批次 · 车型名称',
        icon: <GlobalOutlined />,
    },
    regulations: {
        tab: 'regulation',
        label: '法规标准',
        hint: '标准号 · 名称 · 主题域',
        icon: <BookOutlined />,
    },
};

const DOMAIN_ORDER: DomainKey[] = ['assets', 'announcements', 'regulations'];

/** 结果行：域内单个命中 */
interface ResultRow {
    kind: 'item';
    domain: DomainKey;
    item: SearchItem & { score: number };
}

/** 组尾行：「在 XX 中查看全部 N 条」——Enter 同样跳页+预填 */
interface SeeAllRow {
    kind: 'seeAll';
    domain: DomainKey;
    total: number;
}

type Row = ResultRow | SeeAllRow;

const EMPTY_RESULTS: GlobalSearchResults = {
    assets: { items: [], total: 0 },
    announcements: { items: [], total: 0 },
    regulations: { items: [], total: 0 },
};

/** 轻柔高亮命中子串（仅用曜蓝文字加粗，不用高饱和荧光底色） */
function renderHighlight(text: string, rawQuery: string): React.ReactNode {
    const q = rawQuery.trim();
    if (!q || !text) return text;
    const lowerText = text.toLowerCase();
    const lowerQ = q.toLowerCase();
    const idx = lowerText.indexOf(lowerQ);
    if (idx < 0) return text;
    const before = text.slice(0, idx);
    const match = text.slice(idx, idx + q.length);
    const after = text.slice(idx + q.length);
    return (
        <>
            {before}
            <mark className="bg-transparent text-brand font-semibold">{match}</mark>
            {after}
        </>
    );
}

/**
 * 全局搜索面板（⌘K）内容区：仅在面板打开时挂载，关闭时不订阅三域 store、不触发资产库扫描。
 */
const GlobalSearchContent: React.FC<SearchProps> = ({ onNavigate }) => {
    const close = useGlobalSearchStore(s => s.close);
    const setPendingGlobalSearch = useVehicleStore(s => s.setPendingGlobalSearch);
    const assetLibraryPath = useVehicleStore(s => s.assetLibraryPath);
    const regulationRootPath = resolveRegulationRoot(assetLibraryPath);
    const regulationLoading = useRegulationStore(s => s.loading);
    const snapshot = useAssetLibrarySnapshot();
    const announcementLoading = useAnnouncementStore(s => s.loading);
    const announcementLoadFor = useAnnouncementStore(s => s.loadFor);
    const announcementInfos = useAnnouncementStore(s => s.infos);
    const regulationRecords = useRegulationStore(s => s.sidecar.records);

    const [query, setQuery] = React.useState('');
    const [debouncedQuery, setDebouncedQuery] = React.useState('');
    const [scope, setScope] = React.useState<ScopeKey>('all');
    const [activeIndex, setActiveIndex] = React.useState(0);

    const inputRef = React.useRef<InputRef>(null);
    const listRef = React.useRef<HTMLDivElement>(null);

    // 挂载（面板打开）时拉取数据：公告 loadFor（同路径复用缓存）+ 法规按统一根目录加载。
    React.useEffect(() => {
        void announcementLoadFor(assetLibraryPath);
        if (regulationRootPath) void useRegulationStore.getState().load(regulationRootPath);
    }, [assetLibraryPath, regulationRootPath, announcementLoadFor]);

    // 打开即聚焦输入框
    React.useEffect(() => {
        // Modal 动画后再聚焦，避免 autofocus 抢跑
        const t = setTimeout(() => inputRef.current?.focus(), 50);
        return () => clearTimeout(t);
    }, []);

    // 输入防抖 150ms（设计 §3.3）
    React.useEffect(() => {
        const t = setTimeout(() => {
            setDebouncedQuery(query);
            setActiveIndex(0);
        }, 150);
        return () => clearTimeout(t);
    }, [query]);

    // 索引构建：三域 → 检索条目。资产域的别名解析与资产池同口径（六路搜索的实质来源）。
    const index = React.useMemo<GlobalSearchIndex>(() => {
        const brandNames = extractBrandNames(getAssetTagGroupsSync().groups);
        const aliasSource = buildAliasSource(
            snapshot.infos,
            snapshot.meta,
            snapshot.latestSet,
            info => resolveVehicleGroupKey(info, snapshot.meta[info.fileName], brandNames),
        );
        const assets = snapshot.infos.map(info => assetToSearchItem(
            info,
            resolveAssetDisplayName(info, aliasSource),
            snapshot.tags[info.fileName] || [],
            info.manufacturerRaw ?? null,
        ));
        const announcements = announcementInfos
            .filter(i => !i.orphan)
            .map(announcementToSearchItem);
        const regulations = regulationRecords.map(regulationToSearchItem);
        return buildGlobalSearchIndex({ assets, announcements, regulations });
    }, [snapshot, announcementInfos, regulationRecords]);

    // 搜索结果（防抖后的查询；三域独立降级，单域失败不影响整体——store 层已 catch）
    const results = React.useMemo<GlobalSearchResults>(() => {
        if (!debouncedQuery.trim()) return EMPTY_RESULTS;
        return searchAllDomains(index, debouncedQuery);
    }, [index, debouncedQuery]);

    const visibleDomains = React.useMemo<DomainKey[]>(
        () => scope === 'all' ? DOMAIN_ORDER : scope === 'modules' ? [] : [scope],
        [scope],
    );

    const moduleMatches = React.useMemo(() => matchModules(debouncedQuery), [debouncedQuery]);
    const showModules = scope === 'modules' || (scope === 'all' && !!debouncedQuery.trim());
    const modules = showModules ? moduleMatches : [];

    const openModule = (key: string) => {
        onNavigate?.(key);
        close();
    };

    // 按域分组 + 扁平索引映射（供键盘 ↑↓ 导航与分组小标题渲染共享）
    const { groups, rows } = React.useMemo(() => {
        const outRows: Row[] = [];
        const outGroups: Array<{
            domain: DomainKey;
            total: number;
            entries: Array<{ row: Row; flatIndex: number }>;
        }> = [];
        visibleDomains.forEach(domain => {
            const r = results[domain];
            if (r.items.length === 0) return;
            const entries: Array<{ row: Row; flatIndex: number }> = [];
            r.items.slice(0, MAX_PER_GROUP).forEach(item => {
                const row: Row = { kind: 'item', domain, item };
                entries.push({ row, flatIndex: outRows.length });
                outRows.push(row);
            });
            if (r.total > r.items.length) {
                const seeAll: Row = { kind: 'seeAll', domain, total: r.total };
                entries.push({ row: seeAll, flatIndex: outRows.length });
                outRows.push(seeAll);
            }
            outGroups.push({ domain, total: r.total, entries });
        });
        return { groups: outGroups, rows: outRows };
    }, [results, visibleDomains]);

    const rowCount = modules.length + rows.length;

    // 异步数据就绪或切换范围导致 rows 缩小时夹紧 activeIndex，防止 Enter 命中越界索引
    React.useEffect(() => {
        setActiveIndex(prev => (Math.max(0, Math.min(prev, rowCount - 1))));
    }, [rowCount]);

    // 选中行为：跳页 + 预填（一次性信号，App 层消费后清空）
    const commit = React.useCallback((row: Row) => {
        const keyword = query.trim() || debouncedQuery.trim();
        if (!keyword) return;
        setPendingGlobalSearch({ tab: DOMAIN_META[row.domain].tab, keyword });
        close();
    }, [query, debouncedQuery, setPendingGlobalSearch, close]);

    // 键盘导航：↑↓ 移动、Enter 确认（若仍在防抖窗口内直接基于实时 query 算出首条命中）
    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex(prev => {
                if (!rowCount) return 0;
                if (e.key === 'ArrowDown') return (prev + 1) % rowCount;
                return (prev - 1 + rowCount) % rowCount;
            });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const liveKeyword = query.trim();
            if (debouncedQuery.trim() === liveKeyword) {
                const module = modules[activeIndex];
                if (module) return openModule(module.key);
                const row = rows[activeIndex - modules.length];
                if (row) commit(row);
                return;
            }
            if (scope === 'modules' || (scope === 'all' && liveKeyword)) {
                const first = matchModules(liveKeyword)[0];
                if (first) return openModule(first.key);
            }
            if (!liveKeyword || !visibleDomains.length) return;
            // 用户在 150ms 防抖内快速敲完回车：立即算一次命中并跳转
            const immediate = searchAllDomains(index, liveKeyword);
            for (const domain of visibleDomains) {
                if (immediate[domain].items.length > 0) {
                    setPendingGlobalSearch({ tab: DOMAIN_META[domain].tab, keyword: liveKeyword });
                    close();
                    return;
                }
            }
        }
    };

    // 滚动跟随选中行
    React.useEffect(() => {
        const el = listRef.current?.querySelectorAll<HTMLElement>('[data-row-index]')[activeIndex];
        el?.scrollIntoView?.({ block: 'nearest' });
    }, [activeIndex, scope, debouncedQuery]);

    const totalCounts = React.useMemo(() => ({
        assets: index.assets.length,
        announcements: index.announcements.length,
        regulations: index.regulations.length,
    }), [index]);

    const hasQuery = debouncedQuery.trim().length > 0 || scope === 'modules';
    const loading = scope !== 'modules' && (snapshot.loading || announcementLoading || regulationLoading);

    const totalAllIndexed = totalCounts.assets + totalCounts.announcements + totalCounts.regulations;
    const totalMatched = results.assets.total + results.announcements.total + results.regulations.total + moduleMatches.length;
    const matchedInScope = visibleDomains.reduce((n, key) => n + results[key].total, modules.length);

    const selectScope = (next: ScopeKey) => {
        setScope(next);
        setActiveIndex(0);
        inputRef.current?.focus();
    };

    const scopeTabs: Array<{ key: ScopeKey; label: string; count: number }> = [
        { key: 'all', label: '全部', count: hasQuery ? totalMatched : totalAllIndexed + MODULES.length },
        { key: 'modules', label: '功能', count: moduleMatches.length },
        { key: 'assets', label: '车型资产', count: hasQuery ? results.assets.total : totalCounts.assets },
        { key: 'announcements', label: '公告记录', count: hasQuery ? results.announcements.total : totalCounts.announcements },
        { key: 'regulations', label: '法规标准', count: hasQuery ? results.regulations.total : totalCounts.regulations },
    ];

    const renderRow = (row: Row, i: number) => {
        const active = i === activeIndex;
        if (row.kind === 'seeAll') {
            return (
                <div
                    key={`seeAll-${row.domain}`}
                    data-row-index={i}
                    className={`mx-2 my-0.5 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md cursor-pointer transition-colors duration-75 ${
                        active ? 'bg-brand-weak text-brand' : 'text-3 hover:text-1 hover:bg-surface-hover'
                    }`}
                    onClick={() => commit(row)}
                    onMouseEnter={() => setActiveIndex(i)}
                >
                    <span className="text-aux">
                        在{DOMAIN_META[row.domain].label}中查看全部 {row.total} 条
                    </span>
                    <ArrowRightOutlined className="text-[11px] shrink-0" />
                </div>
            );
        }

        const { item } = row;
        const meta = DOMAIN_META[row.domain];
        return (
            <div
                key={`${row.domain}-${item.id}`}
                data-row-index={i}
                className={`mx-2 my-0.5 flex items-center gap-2.5 px-2.5 py-2 rounded-md cursor-pointer transition-colors duration-75 ${
                    active ? 'bg-brand-weak' : 'hover:bg-surface-hover'
                }`}
                onClick={() => commit(row)}
                onMouseEnter={() => setActiveIndex(i)}
            >
                <span
                    className={`w-6 h-6 rounded-md shrink-0 inline-flex items-center justify-center text-[13px] transition-colors duration-75 ${
                        active
                            ? 'bg-brand-weak text-brand border border-[var(--brand-border)]'
                            : 'surface-inset text-3'
                    }`}
                >
                    {meta.icon}
                </span>
                <div className="min-w-0 flex-1 flex items-center gap-2.5">
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-1">
                        {renderHighlight(item.primary, debouncedQuery)}
                    </span>
                    {item.secondary && (
                        <span className="min-w-0 max-w-[44%] truncate text-aux text-3">
                            {renderHighlight(item.secondary, debouncedQuery)}
                        </span>
                    )}
                </div>
                {active && (
                    <kbd className="vp-kbd shrink-0 vp-fade-in" aria-hidden>
                        ↵
                    </kbd>
                )}
            </div>
        );
    };

    return (
        <Modal
            title={null}
            open
            onCancel={close}
            footer={null}
            width={640}
            style={{ top: '13vh' }}
            rootClassName="vp-flush-modal vp-command-modal"
            styles={{ container: { padding: 0, overflow: 'hidden' }, body: { padding: 0 } }}
            closable={false}
            destroyOnHidden
        >
            <div className="flex flex-col max-h-[68vh] surface-container" data-testid="global-search-panel">
                {/* 顶栏搜索输入区（贴边通栏） */}
                <div className="flex items-center gap-2.5 px-4 h-[52px] shrink-0 border-b border-default">
                    <SearchOutlined
                        className={`text-[16px] shrink-0 transition-colors ${
                            query ? 'text-brand' : 'text-3'
                        }`}
                    />
                    <Input
                        ref={inputRef}
                        variant="borderless"
                        className="!px-0 !text-title"
                        placeholder="搜索功能或资料，例如尾板、门洞、公告号…"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        onKeyDown={handleKeyDown}
                        allowClear
                        data-testid="global-search-input"
                    />
                    <kbd className="vp-kbd shrink-0">Esc</kbd>
                </div>

                {/* 检索范围切换条 */}
                <div
                    role="tablist"
                    aria-label="搜索范围"
                    className="flex items-center gap-1 px-3 py-1.5 shrink-0 border-b border-default surface-sidebar overflow-x-auto"
                >
                    {scopeTabs.map(tab => {
                        const active = scope === tab.key;
                        return (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => selectScope(tab.key)}
                                className={`vp-pressable inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-aux whitespace-nowrap ${
                                    active
                                        ? 'bg-brand-weak text-brand font-medium'
                                        : 'text-3 hover:text-1 hover:bg-surface-hover'
                                }`}
                            >
                                <span>{tab.label}</span>
                                <span
                                    className={`text-caption tabular-nums ${
                                        active ? 'text-brand' : 'text-3'
                                    }`}
                                >
                                    {tab.count}
                                </span>
                            </button>
                        );
                    })}
                </div>

                {/* 主体结果/空态区 */}
                <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto">
                    {loading && rowCount === 0 && (
                        <div className="flex flex-col items-center justify-center gap-2 py-12 text-aux text-3">
                            <Spin size="small" />
                            <span>正在索引数据…</span>
                        </div>
                    )}

                    {!hasQuery && !loading && (
                        <div className="p-4 space-y-3 vp-section-enter">
                            {!assetLibraryPath && (
                                <div className="flex items-center justify-between gap-3 rounded-lg border border-default surface-inset px-3.5 py-2.5">
                                    <span className="text-aux text-2">{LIBRARY_PATH_MISSING_TEXT}</span>
                                    <Button
                                        size="small"
                                        onClick={() => {
                                            close();
                                            openLibraryPathSettings();
                                        }}
                                    >
                                        去设置
                                    </Button>
                                </div>
                            )}

                            <div className="grid grid-cols-3 gap-2.5">
                                {DOMAIN_ORDER.map(domain => {
                                    const meta = DOMAIN_META[domain];
                                    const count = totalCounts[domain];
                                    const selected = scope === domain;
                                    return (
                                        <button
                                            key={domain}
                                            type="button"
                                            onClick={() => selectScope(selected ? 'all' : domain)}
                                            className={`vp-pressable group text-left rounded-lg border px-3 py-2.5 ${
                                                selected
                                                    ? 'border-[var(--brand-border)] bg-brand-weak'
                                                    : 'border-default surface-inset hover:bg-surface-hover hover:border-[var(--border-hover)]'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-2 mb-1">
                                                <span className={`text-[14px] ${selected ? 'text-brand' : 'text-3 group-hover:text-1'}`}>
                                                    {meta.icon}
                                                </span>
                                                <span className="text-caption font-medium text-2 tabular-nums">
                                                    {meta.label} {count}
                                                </span>
                                            </div>
                                            <div className="text-caption text-3 truncate">
                                                {meta.hint}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="flex items-center flex-wrap gap-2 text-aux text-2">
                                {NAV_GROUPS.find(group => group.id === 'engineering')?.items.map(item => (
                                    <Button key={item.key} size="small" icon={item.icon} onClick={() => openModule(item.key)}>
                                        {item.label}
                                    </Button>
                                ))}
                                <span className="flex-1" />
                                <Button type="text" size="small" onClick={() => selectScope('modules')}>
                                    全部功能 <ArrowRightOutlined />
                                </Button>
                            </div>
                        </div>
                    )}

                    {modules.length > 0 && (
                        <div className="py-1.5">
                            <div className="px-4 py-1 text-caption font-medium text-3">打开功能</div>
                            {modules.map((item, i) => (
                                <button
                                    key={item.key}
                                    type="button"
                                    aria-label={`打开${item.label}`}
                                    data-row-index={i}
                                    className={`flex items-center gap-2.5 mx-2 px-2.5 py-2 w-[calc(100%-1rem)] rounded-md text-left ${i === activeIndex ? 'bg-brand-weak' : 'hover:bg-surface-hover'}`}
                                    onClick={() => openModule(item.key)}
                                    onMouseEnter={() => setActiveIndex(i)}
                                >
                                    <span className="inline-flex w-6 justify-center text-brand">{item.icon}</span>
                                    <span className="shrink-0 text-body font-medium text-1">{renderHighlight(item.label, debouncedQuery)}</span>
                                    <span className="min-w-0 flex-1 truncate text-aux text-3">{renderHighlight(item.description, debouncedQuery)}</span>
                                    <ArrowRightOutlined className="shrink-0 text-3" />
                                </button>
                            ))}
                        </div>
                    )}

                    {hasQuery && !loading && rowCount === 0 && (
                        <div className="flex flex-col items-center justify-center gap-2 py-12 px-4 text-center vp-section-enter">
                            <SearchOutlined className="text-[20px] text-4" />
                            <div className="text-body text-2">没有匹配的结果</div>
                            <div className="text-caption text-3">
                                {scope === 'all'
                                    ? '试试功能名称、车型名、公告号或国标号'
                                    : scope === 'modules' ? '试试模块名或用途，例如「门洞」'
                                    : `当前仅在「${DOMAIN_META[scope].label}」中检索`}
                            </div>
                            {scope !== 'all' && (
                                <Button size="small" className="mt-1" onClick={() => selectScope('all')}>
                                    在全部范围中搜索
                                </Button>
                            )}
                        </div>
                    )}

                    {groups.length > 0 && (
                        <div className="py-1.5">
                            {groups.map((group, gi) => {
                                const meta = DOMAIN_META[group.domain];
                                return (
                                    <div key={group.domain} className={gi > 0 ? 'mt-1.5 pt-1.5 border-t border-default' : ''}>
                                        <div className="px-4 py-1 flex items-center justify-between text-caption font-medium text-3">
                                            <span>{meta.label}</span>
                                            <span className="tabular-nums">{group.total} 条</span>
                                        </div>
                                        {group.entries.map(({ row, flatIndex }) => renderRow(row, flatIndex + modules.length))}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* 底部键盘导航提示栏 */}
                <div className="flex items-center justify-between gap-3 px-4 py-2 shrink-0 border-t border-default surface-sidebar text-caption text-3">
                    <div className="flex items-center gap-3 flex-wrap">
                        <span className="inline-flex items-center gap-1">
                            <kbd className="vp-kbd">↑</kbd>
                            <kbd className="vp-kbd">↓</kbd>
                            <span>选择</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <kbd className="vp-kbd">↵</kbd>
                            <span>{activeIndex < modules.length ? '打开功能' : '跳转筛选'}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <kbd className="vp-kbd">Esc</kbd>
                            <span>关闭</span>
                        </span>
                    </div>
                    <span className="tabular-nums shrink-0">
                        {hasQuery ? `共 ${matchedInScope} 条匹配` : `已索引 ${totalAllIndexed} 条资料`}
                    </span>
                </div>
            </div>
        </Modal>
    );
};

/**
 * 全局搜索面板（⌘K）外壳：常驻挂载 MainLayout 监听快捷键，打开时才挂载内容与订阅数据。
 */
const GlobalSearchModal: React.FC<SearchProps> = (props) => {
    useGlobalSearchHotkey();
    const isOpen = useGlobalSearchStore(s => s.isOpen);
    if (!isOpen) return null;
    return <GlobalSearchContent {...props} />;
};

export default GlobalSearchModal;
