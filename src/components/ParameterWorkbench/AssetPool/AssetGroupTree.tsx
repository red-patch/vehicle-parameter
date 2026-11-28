import React from 'react';
import AssetGroupHeader from './AssetGroupHeader';
import { ASSET_GROUP_LABELS, type AssetGroupNode } from '../../../utils/assetGrouping';
import type { AssetFileInfo } from '../../../utils/assetManager';

/**
 * 多层分组的递归渲染（资产治理 2.0：任意客观分组均可激活本组 / 对比本组 / 批量改字段）。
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
}

const AssetGroupTree: React.FC<AssetGroupTreeProps> = ({
    nodes, level, isCollapsed, onToggle, onActivateGroup, onBulkEditGroup, onCompareGroup, renderCard, gridTemplateColumns,
}) => (
    <div className={level === 0 ? 'space-y-3' : 'space-y-2'}>
        {nodes.map(node => {
            const collapsed = isCollapsed(node.pathKey);
            const expanded = !collapsed;
            const isLeaf = !node.children || node.children.length === 0;
            const groupInfos = collectNodeInfos(node);
            const count = groupInfos.length;
            const hasHeaderActions = node.dim !== 'none' && count > 0;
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
                            <div className="grid gap-2.5 mt-1.5 vp-reveal-down" style={{ gridTemplateColumns, paddingLeft: level * 16 }}>
                                {node.rows!.map(row => renderCard(row.info))}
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
                                />
                            </div>
                        )
                    )}
                </div>
            );
        })}
    </div>
);

/** 递归收集本分组节点下的全部活体资产 */
function collectNodeInfos(node: AssetGroupNode): AssetFileInfo[] {
    if (node.children && node.children.length > 0) {
        return node.children.flatMap(collectNodeInfos);
    }
    return (node.rows ?? []).map(r => r.info);
}

export default AssetGroupTree;
