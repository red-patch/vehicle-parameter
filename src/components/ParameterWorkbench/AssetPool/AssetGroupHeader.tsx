import React from 'react';
import { Tooltip } from 'antd';
import { CaretRightOutlined, DiffOutlined, FormOutlined, ThunderboltOutlined } from '@ant-design/icons';

/**
 * 分组组头（资产治理 2.0：移除「重命名车型组」，组头动作向任意客观分组开放——
 * 激活本组 / 对比本组 / 批量维护本组字段）。
 */
export interface AssetGroupHeaderProps {
    /** 组名（如「大面」「上汽大通」「（无）」） */
    label: string;
    /** 计数 */
    count: number;
    expanded: boolean;
    onToggle: () => void;
    /** 层级（0 起）；用于缩进与字号。默认 0 */
    level?: number;
    /** 维度标签（如「车型族群」「主机厂」）；不分组时为 undefined */
    dimLabel?: string;
    /** 激活本组资产进工作集 */
    onActivateGroup?: () => void;
    /** 批量维护本组资产字段值（参数行 + 受控属性） */
    onBulkEditGroup?: () => void;
    /** 把本组资产带进版本对比 */
    onCompareGroup?: () => void;
    onContextMenu?: (e: React.MouseEvent) => void;
}

/** 每级缩进 16px，用 padding-left 表达（与卡片区左缘对齐） */
const LEVEL_INDENT = 16;

const AssetGroupHeader: React.FC<AssetGroupHeaderProps> = ({
    label, count, expanded, onToggle, level = 0, dimLabel, onActivateGroup, onBulkEditGroup, onCompareGroup, onContextMenu,
}) => (
    <div
        className="flex items-center gap-2 py-1.5 cursor-pointer select-none group/header rounded hover:surface-inset transition-colors duration-[120ms] ease-[var(--ease-ui)]"
        style={{ paddingLeft: 4 + level * LEVEL_INDENT }}
        onClick={onToggle}
        onContextMenu={onContextMenu}
    >
        <span className="text-[11px] text-3 w-3 flex items-center justify-center flex-shrink-0">
            <CaretRightOutlined className={`vp-caret ${expanded ? 'rotate-90' : ''}`} />
        </span>
        {dimLabel && <span className="text-caption text-3 flex-shrink-0">{dimLabel} ·</span>}
        <span
            className={`${level === 0 ? 'text-title' : 'text-body'} ${level === 0 ? 'font-semibold' : 'font-medium'} text-1 truncate`}
            title={label}
        >
            {label || '全部'}
        </span>
        <span className="text-caption text-3 tabular-nums flex-shrink-0">{count}</span>

        {/* 组头高频操作带（hover 渐显，图文轻按钮防误触折叠且免悬停猜图标） */}
        {(onActivateGroup || onCompareGroup || onBulkEditGroup) && (
            <div
                className="opacity-0 group-hover/header:opacity-100 focus-within:opacity-100 flex items-center gap-1 flex-shrink-0 transition-opacity duration-150"
                onClick={e => e.stopPropagation()}
            >
                {onActivateGroup && (
                    <Tooltip title="激活本组全部车型进工作集">
                        <button
                            type="button"
                            className="vp-pressable inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-caption text-3 hover:text-brand hover:bg-brand-weak"
                            onClick={onActivateGroup}
                        >
                            <ThunderboltOutlined className="text-[11px]" />
                            <span>激活</span>
                        </button>
                    </Tooltip>
                )}

                {onCompareGroup && (
                    <Tooltip title="对比本组资产（有效字段 / 重点字段 / 字段差异）">
                        <button
                            type="button"
                            aria-label="对比本组"
                            className="vp-pressable inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-caption text-3 hover:text-brand hover:bg-brand-weak"
                            onClick={onCompareGroup}
                        >
                            <DiffOutlined className="text-[11px]" />
                            <span>对比</span>
                        </button>
                    </Tooltip>
                )}

                {onBulkEditGroup && (
                    <Tooltip title="批量维护本组资产的字段值">
                        <button
                            type="button"
                            className="vp-pressable inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-caption text-3 hover:text-brand hover:bg-brand-weak"
                            onClick={onBulkEditGroup}
                        >
                            <FormOutlined className="text-[11px]" />
                            <span>改字段</span>
                        </button>
                    </Tooltip>
                )}
            </div>
        )}

        <div className="flex-1 h-px bg-[var(--border-default)] ml-1" />
    </div>
);

export default AssetGroupHeader;
