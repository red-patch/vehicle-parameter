import React, { type ReactNode } from 'react';
import { Button } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import { useSettingsStore } from '../../store/settingsStore';
import { formatListCount, type ListCount } from './tablePresets';

export interface CollapsibleContextBarProps {
    /** 持久化折叠状态的模块键（如 'compare' / 'smart-fill-single' / 'bid-pull' / 'multi-vehicle'） */
    storageKey: string;
    /** 面板标题（如「对比车型」「填报配置」） */
    title: string;
    /** 可选计数，沿用 ListToolbar 的三级文字口径 */
    count?: ListCount;
    /** 收起态展示的一行摘要（例如「已选 4 款车型」「参考车：XH-X1 · 需求 42 项」） */
    summary: ReactNode;
    /** 展开态右上角附加动作（如「清空内容」「管理方案」） */
    extra?: ReactNode;
    /** 展开态配置表单内容 */
    children: ReactNode;
    /** 是否默认收起（仅在用户尚未手动切换过时生效） */
    defaultCollapsed?: boolean;
    /** 收起态右侧展开按钮文案（默认「展开配置」） */
    expandLabel?: string;
}

/**
 * 跨页面统一的可折叠上下文配置条（设计：2026-11-22-桌面工作台UI与交互语法升级 §2.3）。
 *
 * 解决痛点：版本对比、智能填报三模式的顶部选车/粘贴配置卡长期吃掉 140–180px 高度，
 * 配置完进入校对/导出阶段时下方大表只剩 6–8 行可视区。
 * - 收起态压成 36px 单行摘要条（不动画 height，零布局重排，vp-fade-in 保持空间连贯）；
 * - 持久化记住各页折叠偏好，保护日常心流。
 */
const CollapsibleContextBar: React.FC<CollapsibleContextBarProps> = ({
    storageKey,
    title,
    count,
    summary,
    extra,
    children,
    defaultCollapsed = false,
    expandLabel = '展开配置',
}) => {
    const stored = useSettingsStore((s) => s.collapsedContextBars?.[storageKey]);
    const setContextBarCollapsed = useSettingsStore((s) => s.setContextBarCollapsed);
    const collapsed = stored ?? defaultCollapsed;
    const countInfo = count !== undefined ? formatListCount(count) : null;

    const toggle = () => {
        setContextBarCollapsed?.(storageKey, !collapsed);
    };

    return (
        <div
            data-testid={`context-bar-${storageKey}`}
            data-collapsed={collapsed ? 'true' : 'false'}
            className="shrink-0 surface-container border border-default rounded-lg"
        >
            <div className="flex items-center justify-between gap-3 px-3 min-h-[36px] py-1">
                <div className="min-w-0 flex items-center gap-2">
                    <span
                        data-slot="list-title"
                        className={collapsed ? 'text-body font-medium text-1 whitespace-nowrap' : 'text-title font-semibold text-1 whitespace-nowrap'}
                    >
                        {title}
                    </span>
                    {countInfo && (
                        <span
                            data-slot="list-count"
                            className="text-aux text-3 tabular-nums whitespace-nowrap"
                            title={countInfo.title}
                        >
                            {countInfo.text}
                        </span>
                    )}
                    {collapsed && (
                        <>
                            <span className="text-4">·</span>
                            <span className="text-aux text-2 truncate vp-fade-in">{summary}</span>
                        </>
                    )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    {!collapsed && extra}
                    <Button
                        type="text"
                        size="small"
                        aria-expanded={!collapsed}
                        icon={<DownOutlined className={`vp-caret text-[11px] ${collapsed ? '' : 'rotate-180'}`} />}
                        onClick={toggle}
                    >
                        {collapsed ? expandLabel : '收起'}
                    </Button>
                </div>
            </div>
            {!collapsed && (
                <div className="p-3 border-t border-default vp-reveal-down">{children}</div>
            )}
        </div>
    );
};

export default CollapsibleContextBar;
