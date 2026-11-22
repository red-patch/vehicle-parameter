import React, { type ReactNode } from 'react';
import { Button } from 'antd';
import { DownOutlined, UpOutlined } from '@ant-design/icons';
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
}) => {
    const stored = useSettingsStore((s) => s.collapsedContextBars?.[storageKey]);
    const setContextBarCollapsed = useSettingsStore((s) => s.setContextBarCollapsed);
    const collapsed = stored ?? defaultCollapsed;
    const countInfo = count !== undefined ? formatListCount(count) : null;

    const toggle = () => {
        setContextBarCollapsed?.(storageKey, !collapsed);
    };

    if (collapsed) {
        return (
            <div
                data-testid={`context-bar-${storageKey}`}
                data-collapsed="true"
                className="shrink-0 surface-container border border-default rounded-lg px-3 h-9 flex items-center justify-between gap-3 vp-fade-in"
            >
                <div className="min-w-0 flex items-center gap-2">
                    <span data-slot="list-title" className="text-body font-medium text-1 whitespace-nowrap">{title}</span>
                    {countInfo && (
                        <span
                            data-slot="list-count"
                            className="text-aux text-3 tabular-nums whitespace-nowrap"
                            title={countInfo.title}
                        >
                            {countInfo.text}
                        </span>
                    )}
                    <span className="text-4">·</span>
                    <span className="text-aux text-2 truncate">{summary}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                        type="text"
                        size="small"
                        aria-expanded={false}
                        icon={<DownOutlined />}
                        onClick={toggle}
                    >
                        展开配置
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div
            data-testid={`context-bar-${storageKey}`}
            data-collapsed="false"
            className="shrink-0 surface-container border border-default rounded-lg vp-fade-in"
        >
            <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-default min-h-[36px]">
                <div className="min-w-0 flex items-baseline gap-2">
                    <span data-slot="list-title" className="text-title font-semibold text-1 whitespace-nowrap">{title}</span>
                    {countInfo && (
                        <span
                            data-slot="list-count"
                            className="text-aux text-3 tabular-nums whitespace-nowrap"
                            title={countInfo.title}
                        >
                            {countInfo.text}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                    {extra}
                    <Button
                        type="text"
                        size="small"
                        aria-expanded={true}
                        icon={<UpOutlined />}
                        onClick={toggle}
                    >
                        收起
                    </Button>
                </div>
            </div>
            <div className="p-3">{children}</div>
        </div>
    );
};

export default CollapsibleContextBar;
