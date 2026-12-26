import React from 'react';
import { HistoryOutlined } from '@ant-design/icons';
import AssetGroupHeader from './AssetGroupHeader';
import { ASSET_GROUP_LABELS, type AssetGroupNode } from '../../../utils/assetGrouping';
import type { AssetFileInfo } from '../../../utils/assetManager';
import type { ResolvedFacets } from '../../../utils/assetFacetsPure';
import { splitFoldedOldBatchRows } from '../../../utils/assetBatchFold';

/**
 * 多层分组的递归渲染（资产治理 2.0：任意客观分组均可激活本组 / 对比本组 / 批量改字段）。
 * 支持「折叠老批次」开关：同主公告号仅展示最新批次，被折叠的老批次在组末提供轻量展开条。
 */
export interface AssetGroupTreeProps {
    nodes: AssetGroupNode[];
    level: number;
    isCollapsed: (pathKey: string) => boolean;
    onToggle: (pathKey: string) => void;
    onActivateGroup: (label: string, infos: AssetFileInfo[]) => void;
    onBulkEditGroup?: (label: string, infos: AssetFileInfo[]) => void;
    onCompareGroup?: (label: string, infos: AssetFileInfo[]) => void;
    /** 单张卡片渲染（复用父组件既有的一整套 props 装配） */
    renderCard: (info: AssetFileInfo) => React.ReactNode;
    /** 网格列模板 */
    gridTemplateColumns: string;
    /** 是否开启「折叠老批次」 */
    foldOldBatches?: boolean;
    /** 各主公告号下的最大公告批次号 */
    maxBatchByAnnounce?: Map<string, number>;
    /** 受控属性映射（用于提取主公告号） */
    facets?: Map<string, ResolvedFacets>;
    /** 已加入工作集的文件名（永不折叠） */
    activeFileNames?: Set<string>;
    /** 用户手动临时展开历史批次的分组路径集合 */
    expandedFoldedGroups?: Set<string>;
    /** 切换某分组的历史批次展开态 */
    onToggleFoldedGroup?: (pathKey: string) => void;
}

const AssetGroupTree: React.FC<AssetGroupTreeProps> = ({
    nodes,
    level,
    isCollapsed,
    onToggle,
    onActivateGroup,
    onBulkEditGroup,
    onCompareGroup,
    renderCard,
    gridTemplateColumns,
    foldOldBatches = false,
    maxBatchByAnnounce,
    facets,
    activeFileNames,
    expandedFoldedGroups,
    onToggleFoldedGroup,
}) => (
    <div className={level === 0 ? 'space-y-3' : 'space-y-2'}>
        {nodes.map(node => {
            const collapsed = isCollapsed(node.pathKey);
            const expanded = !collapsed;
            const isLeaf = !node.children || node.children.length === 0;
            const leafSplit = isLeaf && foldOldBatches && maxBatchByAnnounce && node.rows
                ? splitFoldedOldBatchRows(node.rows, maxBatchByAnnounce, facets, activeFileNames)
                : null;
            const foldExpanded = Boolean(expandedFoldedGroups?.has(node.pathKey));
            const displayedLeafRows = leafSplit
                ? (foldExpanded ? node.rows! : leafSplit.visible)
                : (node.rows ?? []);

            const groupInfos = collectNodeInfos(
                node,
                foldOldBatches,
                maxBatchByAnnounce,
                facets,
                activeFileNames,
                expandedFoldedGroups,
            );
            const count = groupInfos.length;
            const hasHeaderActions = node.dim !== 'none' && count > 0;
            const foldedCount = leafSplit?.folded.length ?? 0;
            const foldedBatchSummary = leafSplit && leafSplit.foldedBatchLabels.length > 0
                ? leafSplit.foldedBatchLabels.slice(0, 4).join('、')
                    + (leafSplit.foldedBatchLabels.length > 4 ? '等' : '')
                : '';

            return (
                <div key={node.pathKey}>
                    <AssetGroupHeader
                        label={node.label}
                        count={count}
                        expanded={expanded}
                        onToggle={() => onToggle(node.pathKey)}
                        level={level}
                        dimLabel={node.dim !== 'none' ? ASSET_GROUP_LABELS[node.dim] : undefined}
                        onActivateGroup={hasHeaderActions ? () => onActivateGroup(node.label, groupInfos) : undefined}
                        onBulkEditGroup={hasHeaderActions && onBulkEditGroup ? () => onBulkEditGroup(node.label, groupInfos) : undefined}
                        onCompareGroup={hasHeaderActions && onCompareGroup && count >= 2 ? () => onCompareGroup(node.label, groupInfos) : undefined}
                    />
                    {expanded && (
                        isLeaf ? (
                            <div className="mt-1.5 vp-reveal-down" style={{ paddingLeft: level * 16 }}>
                                <div className="grid gap-2.5" style={{ gridTemplateColumns }}>
                                    {displayedLeafRows.map(row => renderCard(row.info))}
                                </div>
                                {foldedCount > 0 && onToggleFoldedGroup && (
                                    <button
                                        type="button"
                                        className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-caption text-3 surface-inset border border-default hover:border-brand hover:text-brand transition-colors duration-150"
                                        style={{ transitionTimingFunction: 'var(--ease-ui)' }}
                                        onClick={() => onToggleFoldedGroup(node.pathKey)}
                                    >
                                        <HistoryOutlined className="text-[11px]" />
                                        {foldExpanded ? (
                                            <span>已展开 {foldedCount} 条历史批次 · 收起</span>
                                        ) : (
                                            <span>
                                                已折叠 {foldedCount} 条历史批次
                                                {foldedBatchSummary ? `（${foldedBatchSummary}）` : ''} · 展开
                                            </span>
                                        )}
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div className="mt-1.5 vp-reveal-down">
                                <AssetGroupTree
                                    nodes={node.children!}
                                    level={level + 1}
                                    isCollapsed={isCollapsed}
                                    onToggle={onToggle}
                                    onActivateGroup={onActivateGroup}
                                    onBulkEditGroup={onBulkEditGroup}
                                    onCompareGroup={onCompareGroup}
                                    renderCard={renderCard}
                                    gridTemplateColumns={gridTemplateColumns}
                                    foldOldBatches={foldOldBatches}
                                    maxBatchByAnnounce={maxBatchByAnnounce}
                                    facets={facets}
                                    activeFileNames={activeFileNames}
                                    expandedFoldedGroups={expandedFoldedGroups}
                                    onToggleFoldedGroup={onToggleFoldedGroup}
                                />
                            </div>
                        )
                    )}
                </div>
            );
        })}
    </div>
);

/** 递归收集本分组节点下当前可见的活体资产（折叠老批次开启且未展开时仅含可见行） */
function collectNodeInfos(
    node: AssetGroupNode,
    foldOldBatches: boolean,
    maxBatchByAnnounce?: Map<string, number>,
    facets?: Map<string, ResolvedFacets>,
    activeFileNames?: Set<string>,
    expandedFoldedGroups?: Set<string>,
): AssetFileInfo[] {
    if (node.children && node.children.length > 0) {
        return node.children.flatMap(child =>
            collectNodeInfos(child, foldOldBatches, maxBatchByAnnounce, facets, activeFileNames, expandedFoldedGroups),
        );
    }
    const rows = node.rows ?? [];
    if (foldOldBatches && maxBatchByAnnounce && !expandedFoldedGroups?.has(node.pathKey)) {
        return splitFoldedOldBatchRows(rows, maxBatchByAnnounce, facets, activeFileNames).visible.map(r => r.info);
    }
    return rows.map(r => r.info);
}

export default AssetGroupTree;
