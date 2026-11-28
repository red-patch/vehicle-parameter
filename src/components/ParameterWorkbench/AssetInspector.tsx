import React, { useDeferredValue, useMemo, useState } from 'react';
import { Button, Checkbox, Drawer, Empty, Segmented, Select, Tag, Tooltip, message } from 'antd';
import {
    ArrowRightOutlined, CopyOutlined, StopOutlined, ThunderboltOutlined,
} from '@ant-design/icons';

import { useShallow } from 'zustand/react/shallow';
import { useVehicleStore } from '../../store/vehicleStore';
import { useVehicleParams } from '../../hooks/useVehicleParams';
import { buildVehicleStats } from '../../utils/vehicleStats';
import { useRequiredBaseline } from '../../hooks/useRequiredBaseline';
import { buildVehicleDisplayLabels, parseVehicleInstanceKey } from '../../utils/vehicleInstance';
import { getAssetDisplayName } from '../../utils/assetNaming';
import { buildAliasSource, resolveAssetDisplayName } from '../../utils/assetAlias';
import { getAssetTagGroupsSync } from '../../utils/assetTagGroups';
import SearchInput from '../common/SearchInput';
import StatusDot from '../common/StatusDot';
import TagSelector from '../common/TagSelector';
import AssetHistoryTab from './AssetHistoryTab';
import type { AssetActions } from './useAssetActions';
import type { AssetLibrarySnapshot } from '../../hooks/useAssetLibrarySnapshot';
import type { AssetFileInfo } from '../../utils/assetManager';

/**
 * 单车详情抽屉（原「资产检查器」重构）：
 * - 顶部极简事实条 + 快速操作（加入工作集 / 去对比 / 标签维护）；
 * - 主体通过 3 个页签分流：
 *   1. 「参数」（默认，铺满抽屉高度）：搜索 + 总成筛选 + 仅看已填 + 点击复制值；
 *   2. 「完整度」：汇总指标 + 各总成完成度 + （有必填基准时的）必填缺失清单；
 *   3. 「版本历史」：活态版本仓时间线 Diff / 送入对比 / 无损回滚 / 检出。
 */
export interface AssetInspectorProps {
    open: boolean;
    /** 车辆实例 key（asset::文件名::产品名 或 excel::…） */
    instanceKey: string | null;
    /** 初始打开的页签（默认 detail；右键「查看版本历史」或点版本角标传 history） */
    initialTab?: 'detail' | 'completeness' | 'history';
    snapshot: AssetLibrarySnapshot;
    actions: AssetActions;
    onClose: () => void;
    onGoCompare: (instanceKey: string, extraKeys?: string[]) => void;
}

type InspectorTab = 'detail' | 'completeness' | 'history';

const AssetInspector: React.FC<AssetInspectorProps> = ({
    open,
    instanceKey,
    initialTab = 'detail',
    snapshot,
    actions,
    onClose,
    onGoCompare,
}) => {
    const tabResetKey = `${open ? 1 : 0}|${instanceKey ?? ''}|${initialTab}`;
    const [tabOverride, setTabOverride] = useState<{ key: string; tab: InspectorTab } | null>(null);
    const activeTab: InspectorTab = tabOverride?.key === tabResetKey ? tabOverride.tab : initialTab;
    const setActiveTab = (tab: InspectorTab) => setTabOverride({ key: tabResetKey, tab });

    // 参数页签筛选状态（切车时随实例键自然重置）
    const [paramFilterState, setParamFilterState] = useState<{
        key: string;
        search: string;
        group: string;
        hideEmpty: boolean;
    }>({ key: '', search: '', group: 'all', hideEmpty: true });
    const filterKey = instanceKey ?? '';
    const paramSearch = paramFilterState.key === filterKey ? paramFilterState.search : '';
    const paramGroup = paramFilterState.key === filterKey ? paramFilterState.group : 'all';
    const hideEmptyParams = paramFilterState.key === filterKey ? paramFilterState.hideEmpty : true;
    const deferredParamSearch = useDeferredValue(paramSearch);

    const updateParamFilter = (patch: Partial<{ search: string; group: string; hideEmpty: boolean }>) => {
        setParamFilterState({
            key: filterKey,
            search: patch.search ?? paramSearch,
            group: patch.group ?? paramGroup,
            hideEmpty: patch.hideEmpty ?? hideEmptyParams,
        });
    };

    const { selectedProductNames, activeAssets } = useVehicleStore(useShallow(state => ({
        selectedProductNames: state.selectedProductNames,
        activeAssets: state.activeAssets,
    })));

    const parsed = instanceKey ? parseVehicleInstanceKey(instanceKey) : null;
    const isAsset = parsed?.source === 'asset';
    const info: AssetFileInfo | null = useMemo(() => {
        if (!parsed || parsed.source !== 'asset') return null;
        return snapshot.infos.find(i => i.fileName === parsed.fileName) ?? null;
    }, [parsed, snapshot.infos]);

    const fileName = info?.fileName ?? parsed?.fileName ?? null;
    const tags = fileName ? (snapshot.tags[fileName] || []) : [];
    const metaStatus = fileName ? snapshot.meta[fileName]?.status : undefined;
    const isActive = Boolean(instanceKey && selectedProductNames.includes(instanceKey))
        || Boolean(fileName && activeAssets.includes(fileName));

    // 缺必填以全局必填基准（当前字段组）为准；未设基准时缺失清单为空
    const requiredBaseline = useRequiredBaseline();
    const params = useVehicleParams(open ? instanceKey : null);
    const stats = useMemo(
        () => buildVehicleStats(params, info ?? undefined, requiredBaseline),
        [params, info, requiredBaseline],
    );
    const displayLabels = useMemo(
        () => (instanceKey ? buildVehicleDisplayLabels([instanceKey]).get(instanceKey) : null),
        [instanceKey],
    );

    const allTags = useMemo(() => {
        const set = new Set<string>();
        Object.values(snapshot.tags).forEach(t => t.forEach(x => set.add(x)));
        getAssetTagGroupsSync().groups.forEach(g => g.tags.forEach(t => set.add(t)));
        return Array.from(set).sort();
    }, [snapshot.tags]);

    // 别名解析：主标题用短名，原名按需以次级说明展示
    const aliasSource = useMemo(
        () => buildAliasSource(snapshot.infos, snapshot.meta, snapshot.latestSet),
        [snapshot.infos, snapshot.meta, snapshot.latestSet],
    );
    const originalName = info ? getAssetDisplayName(info.fileName, info.productName) : null;
    const displayName = info
        ? resolveAssetDisplayName(info, aliasSource)
        : (displayLabels?.shortLabel || parsed?.productName || '—');
    const showOriginalName = Boolean(originalName && displayName !== originalName);

    // 参数总成列表与过滤后的分组参数
    const groupNames = useMemo(() => {
        const seen = new Set<string>();
        const list: string[] = [];
        for (const p of params) {
            const g = p.group || '未分组';
            if (!seen.has(g)) {
                seen.add(g);
                list.push(g);
            }
        }
        return list;
    }, [params]);

    const groupedFilteredParams = useMemo(() => {
        const kw = deferredParamSearch.trim().toLowerCase();
        const buckets = new Map<string, typeof params>();
        for (const p of params) {
            const g = p.group || '未分组';
            if (paramGroup !== 'all' && g !== paramGroup) continue;
            const valText = String(p.value ?? '').trim();
            if (hideEmptyParams && !valText) continue;
            if (kw && !p.name.toLowerCase().includes(kw) && !valText.toLowerCase().includes(kw) && !g.toLowerCase().includes(kw)) {
                continue;
            }
            const arr = buckets.get(g);
            if (arr) arr.push(p);
            else buckets.set(g, [p]);
        }
        return Array.from(buckets.entries());
    }, [params, paramGroup, hideEmptyParams, deferredParamSearch]);

    const filteredParamCount = useMemo(
        () => groupedFilteredParams.reduce((sum, [, rows]) => sum + rows.length, 0),
        [groupedFilteredParams],
    );

    const copyValue = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            message.success('已复制参数值');
        } catch {
            message.error('复制失败');
        }
    };

    const tabOptions = useMemo(() => {
        const opts: { label: string; value: InspectorTab }[] = [
            { label: '参数', value: 'detail' },
            { label: '完整度', value: 'completeness' },
        ];
        if (isAsset && info) {
            const rev = info.revisionCount ?? 1;
            opts.push({ label: rev > 1 ? `版本历史 v${rev}` : '版本历史', value: 'history' });
        }
        return opts;
    }, [isAsset, info]);

    return (
        <Drawer
            title={
                <div className="flex items-center gap-2 min-w-0 pr-2">
                    <Tooltip title={displayLabels?.fullLabel || displayName} placement="bottomLeft">
                        <span className="truncate font-semibold text-1 text-title">{displayName}</span>
                    </Tooltip>
                    {metaStatus === 'deprecated' && <StatusDot tone="neutral">已废弃</StatusDot>}
                    {info?.approvalStatus === '驳回' && <StatusDot tone="warning">驳回</StatusDot>}
                </div>
            }
            placement="right"
            size={680}
            open={open}
            onClose={onClose}
            destroyOnHidden={false}
            styles={{
                header: { padding: '12px 16px' },
                body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
            }}
            extra={
                parsed ? (
                    <Segmented
                        size="small"
                        value={activeTab}
                        onChange={v => setActiveTab(v as InspectorTab)}
                        options={tabOptions}
                    />
                ) : null
            }
        >
            {parsed ? (
                <>
                    {/* 顶部极简事实条 + 动作区 */}
                    <div className="shrink-0 px-4 py-3 border-b border-default surface-container space-y-2">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                            <div className="min-w-0 flex items-center gap-2 flex-wrap text-aux text-2">
                                <span className="text-3">{isAsset ? '活体资产' : '临时快照'}</span>
                                <span className="text-4">·</span>
                                <span className="tabular-nums">
                                    有效 <strong className="text-1 font-medium">{stats.filledParams}</strong>/{stats.totalParams}
                                    <span className="text-3 ml-1">({stats.fillRate}%)</span>
                                </span>
                                {info?.variant && (
                                    <>
                                        <span className="text-4">·</span>
                                        <span className="text-2">{info.variant}</span>
                                    </>
                                )}
                                {isAsset && (info?.announceNos?.length ?? 0) > 0 && (
                                    <>
                                        <span className="text-4">·</span>
                                        <button
                                            type="button"
                                            className="inline-flex items-center gap-1 text-2 hover:text-brand transition-colors cursor-pointer"
                                            title="点击复制公告号"
                                            onClick={() => info && actions.copyAnnounceNo(info)}
                                        >
                                            <span className="truncate max-w-[200px]">{info!.announceNos.join('、')}</span>
                                            <CopyOutlined className="text-[11px] shrink-0" />
                                        </button>
                                    </>
                                )}
                                {isAsset && requiredBaseline && stats.requiredMissing.length > 0 && (
                                    <>
                                        <span className="text-4">·</span>
                                        <button
                                            type="button"
                                            className="cursor-pointer"
                                            onClick={() => setActiveTab('completeness')}
                                            title="点击查看缺必填清单"
                                        >
                                            <StatusDot tone="danger">缺必填 {stats.requiredMissing.length}</StatusDot>
                                        </button>
                                    </>
                                )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                                {isAsset && info && (
                                    <Button
                                        size="small"
                                        icon={isActive ? <StopOutlined /> : <ThunderboltOutlined />}
                                        onClick={() => actions.toggleActive(info, isActive)}
                                    >
                                        {isActive ? '移出工作集' : '加入工作集'}
                                    </Button>
                                )}
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={<ArrowRightOutlined />}
                                    onClick={() => onGoCompare(instanceKey!)}
                                >
                                    去对比
                                </Button>
                            </div>
                        </div>

                        {showOriginalName && (
                            <div className="text-caption text-3 truncate" title={originalName || undefined}>
                                原名：{originalName}
                            </div>
                        )}

                        {isAsset && info && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                                {tags.map(tag => (
                                    <Tag
                                        key={tag}
                                        className="m-0 text-caption px-2 py-0 rounded surface-inset border-default text-2"
                                    >
                                        {tag}
                                    </Tag>
                                ))}
                                <TagSelector
                                    selected={tags}
                                    availableTags={allTags}
                                    onChange={next => void actions.saveTags(info.fileName, next)}
                                />
                            </div>
                        )}
                    </div>

                    {/* 主体：三页签分流 */}
                    {activeTab === 'history' && isAsset && info ? (
                        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4">
                            <AssetHistoryTab
                                info={info}
                                displayName={displayName}
                                onGoCompare={onGoCompare}
                            />
                        </div>
                    ) : activeTab === 'completeness' ? (
                        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 space-y-5">
                            {/* 四项概览 */}
                            <div className="grid grid-cols-4 gap-2.5">
                                <div className="rounded-lg border border-default surface-inset px-3 py-2.5">
                                    <div className="text-caption text-3 mb-0.5">完成率</div>
                                    <div className="text-stat text-brand tabular-nums">{stats.fillRate}%</div>
                                </div>
                                <div className="rounded-lg border border-default surface-inset px-3 py-2.5">
                                    <div className="text-caption text-3 mb-0.5">参数总数</div>
                                    <div className="text-stat text-1 tabular-nums">{stats.totalParams}</div>
                                </div>
                                <div className="rounded-lg border border-default surface-inset px-3 py-2.5">
                                    <div className="text-caption text-3 mb-0.5">已填项</div>
                                    <div className="text-stat text-success-text tabular-nums">{stats.filledParams}</div>
                                </div>
                                <div className="rounded-lg border border-default surface-inset px-3 py-2.5">
                                    <div className="text-caption text-3 mb-0.5">空值项</div>
                                    <div className="text-stat text-2 tabular-nums">{stats.emptyParams}</div>
                                </div>
                            </div>

                            {/* 必填缺失：仅在设定了必填基准时展示，无基准时不误报 */}
                            {requiredBaseline && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-body font-semibold text-1">必填基准核查</span>
                                        {stats.requiredMissing.length > 0 ? (
                                            <StatusDot tone="danger">缺失 {stats.requiredMissing.length} 项</StatusDot>
                                        ) : (
                                            <StatusDot tone="success">已全部填写</StatusDot>
                                        )}
                                    </div>
                                    {stats.requiredMissing.length > 0 && (
                                        <div className="flex gap-1.5 flex-wrap p-3 rounded-lg border border-default surface-inset">
                                            {stats.requiredMissing.map(param => (
                                                <span
                                                    key={param.id}
                                                    className="text-caption px-2 py-0.5 rounded surface-container border border-default text-danger-text"
                                                >
                                                    {param.name}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* 各总成完成度（紧凑行表，去掉沉重卡片叠边框） */}
                            <div className="space-y-2">
                                <div className="text-body font-semibold text-1">各总成完成度</div>
                                {stats.groups.length > 0 ? (
                                    <div className="rounded-lg border border-default divide-y divide-[var(--border-default)] overflow-hidden">
                                        {stats.groups.map(group => (
                                            <div key={group.name} className="flex items-center gap-3 px-3 py-2 surface-container">
                                                <div className="w-[150px] shrink-0 text-aux text-1 truncate" title={group.name}>
                                                    {group.name}
                                                </div>
                                                <div className="flex-1 h-1.5 rounded-full surface-inset overflow-hidden">
                                                    <div
                                                        className="h-full rounded-full"
                                                        style={{
                                                            width: `${Math.min(100, group.pct)}%`,
                                                            backgroundColor: group.pct >= 95 ? 'var(--success)' : group.pct >= 70 ? 'var(--brand)' : 'var(--warning)',
                                                        }}
                                                    />
                                                </div>
                                                <div className="w-[88px] shrink-0 text-right text-caption tabular-nums">
                                                    <span className="font-medium text-1">{group.pct}%</span>
                                                    <span className="text-3 ml-1.5">{group.filled}/{group.total}</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <Empty description="暂无分组统计" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                                )}
                            </div>
                        </div>
                    ) : (
                        /* 默认页签：「参数」—— 铺满剩余高度，支持搜索 / 总成筛选 / 仅看已填 / 一键复制值 */
                        <div className="flex-1 min-h-0 flex flex-col">
                            <div className="shrink-0 px-4 py-2 border-b border-default flex items-center gap-2 flex-wrap">
                                <SearchInput
                                    width="sm"
                                    placeholder="搜索参数名或值"
                                    value={paramSearch}
                                    onChange={v => updateParamFilter({ search: v })}
                                />
                                <Select
                                    size="small"
                                    value={paramGroup}
                                    onChange={v => updateParamFilter({ group: v })}
                                    style={{ width: 148 }}
                                    options={[
                                        { value: 'all', label: `全部总成 (${groupNames.length})` },
                                        ...groupNames.map(g => ({ value: g, label: g })),
                                    ]}
                                />
                                <Checkbox
                                    checked={hideEmptyParams}
                                    onChange={e => updateParamFilter({ hideEmpty: e.target.checked })}
                                >
                                    <span className="text-aux text-2">仅看已填</span>
                                </Checkbox>
                                <span className="ml-auto text-caption text-3 tabular-nums">
                                    {filteredParamCount} / {params.length}
                                </span>
                            </div>

                            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                                {groupedFilteredParams.length > 0 ? (
                                    <div>
                                        {groupedFilteredParams.map(([groupName, rows]) => (
                                            <div key={groupName}>
                                                <div className="sticky top-0 z-10 px-4 py-1.5 surface-inset border-b border-default flex items-center justify-between">
                                                    <span className="text-caption font-medium text-2">{groupName}</span>
                                                    <span className="text-caption text-3 tabular-nums">{rows.length}</span>
                                                </div>
                                                <div className="divide-y divide-[var(--border-default)]">
                                                    {rows.map(param => {
                                                        const val = String(param.value ?? '').trim();
                                                        return (
                                                            <div
                                                                key={param.id}
                                                                className="group flex items-start gap-4 px-4 py-2 hover:surface-inset transition-colors"
                                                            >
                                                                <span className="w-[38%] shrink-0 text-aux text-2 leading-[1.45] break-words">
                                                                    {param.name}
                                                                </span>
                                                                <span className={`min-w-0 flex-1 text-body leading-[1.45] break-words ${val ? 'text-1' : 'text-4'}`}>
                                                                    {val || '—'}
                                                                </span>
                                                                {val && (
                                                                    <Tooltip title="复制参数值">
                                                                        <button
                                                                            type="button"
                                                                            className="opacity-0 group-hover:opacity-100 text-3 hover:text-brand transition-opacity shrink-0 pt-0.5 cursor-pointer"
                                                                            aria-label={`复制 ${param.name}`}
                                                                            onClick={() => void copyValue(val)}
                                                                        >
                                                                            <CopyOutlined className="text-[12px]" />
                                                                        </button>
                                                                    </Tooltip>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ) : params.length === 0 ? (
                                    <div className="h-full flex items-center justify-center py-12">
                                        <Empty description="参数为空或加载中" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                                    </div>
                                ) : (
                                    <div className="h-full flex flex-col items-center justify-center gap-2 py-12">
                                        <Empty description="没有匹配的参数" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                                        <Button
                                            type="link"
                                            size="small"
                                            onClick={() => updateParamFilter({ search: '', group: 'all', hideEmpty: false })}
                                        >
                                            重置筛选
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </>
            ) : (
                <div className="h-full flex items-center justify-center">
                    <Empty description="未选择车辆" />
                </div>
            )}
        </Drawer>
    );
};

export default AssetInspector;
