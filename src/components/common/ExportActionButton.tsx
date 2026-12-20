import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Dropdown, type MenuProps } from 'antd';
import { CheckOutlined, DownOutlined, ExportOutlined } from '@ant-design/icons';

export interface ExportActionItem {
    key: string;
    label: string;
    icon?: ReactNode;
    disabled?: boolean;
    onClick: () => void | Promise<void>;
}

export interface ExportActionButtonProps {
    items: ExportActionItem[];
    /** 按钮主文案（多格式下拉时默认「导出」） */
    label?: string;
    disabled?: boolean;
    loading?: boolean;
    /** 默认作为页面终点动作（primary）；少数次级场景可传 default */
    buttonType?: 'primary' | 'default';
    /** 按钮尺寸（默认 middle；紧凑工具条可传 small 与相邻控件齐平） */
    size?: 'small' | 'middle';
}

/**
 * 跨页面统一导出/复制入口（设计：2026-11-22-桌面工作台UI与交互语法升级 §2.3）。
 *
 * - 只有 1 项时渲染单按钮；≥2 项自动收进单个「导出 ▾」下拉；
 * - 触发成功后提供 1.4s 的瞬时对勾 ✓ 微反馈（Peak-End 确定感，自动复位）。
 */
const ExportActionButton: React.FC<ExportActionButtonProps> = ({
    items,
    label = '导出',
    disabled = false,
    loading = false,
    buttonType = 'primary',
    size,
}) => {
    const [running, setRunning] = useState(false);
    const [done, setDone] = useState(false);
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const timerRef = useRef<number | null>(null);

    useEffect(() => {
        return () => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        };
    }, []);

    const execute = async (item: ExportActionItem) => {
        if (running || disabled || item.disabled) return;
        setRunning(true);
        try {
            await item.onClick();
            setDone(true);
            if (timerRef.current !== null) window.clearTimeout(timerRef.current);
            timerRef.current = window.setTimeout(() => setDone(false), 1400);
        } finally {
            setRunning(false);
        }
    };

    const isBusy = loading || running;

    if (items.length === 0) return null;

    const actionIcon = (fallback: ReactNode) => (
        <span key={done ? 'done' : 'idle'} className={done ? 'vp-icon-pop inline-flex items-center' : 'inline-flex items-center'}>
            {done ? <CheckOutlined /> : fallback}
        </span>
    );

    if (items.length === 1) {
        const only = items[0];
        return (
            <Button
                size={size}
                type={buttonType}
                icon={actionIcon(only.icon ?? <ExportOutlined />)}
                loading={isBusy}
                disabled={disabled || only.disabled}
                onClick={() => void execute(only)}
            >
                {only.label}
            </Button>
        );
    }

    const menuItems: MenuProps['items'] = items.map((item) => ({
        key: item.key,
        label: item.label,
        icon: item.icon,
        disabled: item.disabled,
    }));

    return (
        <Dropdown
            trigger={['click']}
            open={dropdownOpen}
            onOpenChange={setDropdownOpen}
            disabled={disabled || isBusy}
            menu={{
                items: menuItems,
                onClick: ({ key }) => {
                    setDropdownOpen(false);
                    const hit = items.find((i) => i.key === key);
                    if (hit) void execute(hit);
                },
            }}
        >
            <Button
                size={size}
                type={buttonType}
                icon={actionIcon(<ExportOutlined />)}
                loading={isBusy}
                disabled={disabled}
            >
                {label} <DownOutlined className={`vp-caret text-[11px] ${dropdownOpen ? 'rotate-180' : ''}`} />
            </Button>
        </Dropdown>
    );
};

export default ExportActionButton;
