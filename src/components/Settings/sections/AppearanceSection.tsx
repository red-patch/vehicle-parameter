import React from 'react';
import { Segmented } from 'antd';
import { CheckOutlined } from '@ant-design/icons';
import { useThemeStore } from '../../../store/themeStore';
import { useSettingsStore, type FontScale } from '../../../store/settingsStore';
import { SEMANTIC_DARK, SEMANTIC_LIGHT } from '../../../design-tokens';

type ThemeMode = 'system' | 'light' | 'dark';

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string; hint: string }> = [
    { value: 'system', label: '跟随系统', hint: '随操作系统实时切换' },
    { value: 'light', label: '亮色', hint: '高对比日间岩灰画布' },
    { value: 'dark', label: '暗色', hint: '低眩光精工曜蓝深色' },
];

/** 主题可视化缩略预览（直接消费 v5 SEMANTIC_LIGHT / SEMANTIC_DARK 真源色值） */
const ThemePreviewThumb: React.FC<{ mode: ThemeMode }> = ({ mode }) => {
    if (mode === 'system') {
        return (
            <div className="h-14 w-full rounded-md border border-default overflow-hidden flex">
                {/* 左半：亮色 */}
                <div className="w-1/2 h-full flex" style={{ backgroundColor: SEMANTIC_LIGHT['--surface-1'] }}>
                    <div
                        className="w-4 h-full border-r"
                        style={{
                            backgroundColor: SEMANTIC_LIGHT['--surface-sidebar'],
                            borderColor: SEMANTIC_LIGHT['--border-default'],
                        }}
                    />
                    <div className="flex-1 p-2 flex flex-col gap-1.5">
                        <div className="h-2 w-8 rounded-sm" style={{ backgroundColor: SEMANTIC_LIGHT['--brand'] }} />
                        <div
                            className="flex-1 rounded-sm border"
                            style={{
                                backgroundColor: SEMANTIC_LIGHT['--surface-2'],
                                borderColor: SEMANTIC_LIGHT['--border-default'],
                            }}
                        />
                    </div>
                </div>
                {/* 右半：暗色 */}
                <div className="w-1/2 h-full flex" style={{ backgroundColor: SEMANTIC_DARK['--surface-1'] }}>
                    <div
                        className="w-4 h-full border-r"
                        style={{
                            backgroundColor: SEMANTIC_DARK['--surface-sidebar'],
                            borderColor: SEMANTIC_DARK['--border-default'],
                        }}
                    />
                    <div className="flex-1 p-2 flex flex-col gap-1.5">
                        <div className="h-2 w-8 rounded-sm" style={{ backgroundColor: SEMANTIC_DARK['--brand'] }} />
                        <div
                            className="flex-1 rounded-sm border"
                            style={{
                                backgroundColor: SEMANTIC_DARK['--surface-2'],
                                borderColor: SEMANTIC_DARK['--border-default'],
                            }}
                        />
                    </div>
                </div>
            </div>
        );
    }

    const palette = mode === 'dark' ? SEMANTIC_DARK : SEMANTIC_LIGHT;
    const canvas = palette['--surface-1'];
    const sidebar = palette['--surface-sidebar'];
    const card = palette['--surface-2'];
    const border = palette['--border-default'];
    const accent = palette['--brand'];
    const muted = palette['--surface-3'];

    return (
        <div className="h-14 w-full rounded-md border border-default overflow-hidden flex" style={{ backgroundColor: canvas }}>
            <div className="w-7 h-full border-r p-1.5 flex flex-col gap-1" style={{ backgroundColor: sidebar, borderColor: border }}>
                <div className="h-1.5 w-full rounded-sm" style={{ backgroundColor: accent }} />
                <div className="h-1.5 w-3/4 rounded-sm" style={{ backgroundColor: muted }} />
                <div className="h-1.5 w-3/4 rounded-sm" style={{ backgroundColor: muted }} />
            </div>
            <div className="flex-1 p-2 flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                    <div className="h-1.5 w-10 rounded-sm" style={{ backgroundColor: accent }} />
                    <div className="h-1.5 w-6 rounded-sm" style={{ backgroundColor: muted }} />
                </div>
                <div className="flex-1 rounded-sm border p-1.5 flex flex-col gap-1" style={{ backgroundColor: card, borderColor: border }}>
                    <div className="h-1.5 w-2/3 rounded-sm" style={{ backgroundColor: muted }} />
                    <div className="h-1.5 w-1/2 rounded-sm" style={{ backgroundColor: muted }} />
                </div>
            </div>
        </div>
    );
};

/**
 * 外观 —— 主题与字号密度联动（v5 精工曜蓝 Pro）。
 */
const AppearanceSection: React.FC = () => {
    const { isDarkMode, followSystem, setDarkMode, setFollowSystem } = useThemeStore();
    const fontSize = useSettingsStore(s => s.fontSize);
    const setFontSize = useSettingsStore(s => s.setFontSize);

    const themeValue: ThemeMode = followSystem ? 'system' : isDarkMode ? 'dark' : 'light';

    const onThemeChange = (value: ThemeMode) => {
        if (value === 'system') {
            setFollowSystem(true);
            return;
        }
        setFollowSystem(false);
        setDarkMode(value === 'dark');
    };

    return (
        <div className="space-y-5">
            {/* 1. 主题模式 */}
            <section className="rounded-lg border border-default surface-container p-4 space-y-3">
                <div>
                    <div className="text-body font-medium text-1">主题</div>
                    <div className="text-aux text-3 mt-0.5">
                        跟随系统时，随 macOS / Windows 的外观设置实时切换。
                    </div>
                </div>

                <div
                    role="radiogroup"
                    aria-label="主题"
                    className="grid grid-cols-3 gap-3"
                >
                    {THEME_OPTIONS.map(opt => {
                        const checked = themeValue === opt.value;
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                role="radio"
                                aria-checked={checked}
                                aria-label={opt.label}
                                onClick={() => onThemeChange(opt.value)}
                                className={`vp-pressable group text-left rounded-lg border p-2 ${
                                    checked
                                        ? 'border-brand bg-brand-weak'
                                        : 'border-default surface-container hover:border-[var(--border-hover)] hover:bg-surface-hover'
                                }`}
                            >
                                <ThemePreviewThumb mode={opt.value} />
                                <div className="mt-2 px-0.5 flex items-center justify-between gap-1">
                                    <span className={`text-body ${checked ? 'font-medium text-brand' : 'text-1'}`}>
                                        {opt.label}
                                    </span>
                                    {checked && (
                                        <CheckOutlined className="text-[11px] text-brand shrink-0 vp-icon-pop" />
                                    )}
                                </div>
                                <div className="px-0.5 text-caption text-3 truncate mt-0.5">
                                    {opt.hint}
                                </div>
                            </button>
                        );
                    })}
                </div>
            </section>

            {/* 2. 字号与密度联动 */}
            <section className="rounded-lg border border-default surface-container overflow-hidden">
                <div className="p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                        <div className="text-body font-medium text-1">字号与密度</div>
                        <div className="text-aux text-3 mt-0.5">
                            同步联动全局字号、表格行高、控件高度与卡片内边距；移动端触控热区独立保持 ≥ 44px。
                        </div>
                    </div>
                    <Segmented<FontScale>
                        value={fontSize}
                        onChange={setFontSize}
                        options={[
                            { label: '紧凑', value: 'small' },
                            { label: '标准', value: 'medium' },
                            { label: '舒展', value: 'large' },
                        ]}
                    />
                </div>
                <div className="px-4 py-2.5 border-t border-default surface-inset flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-baseline gap-2.5 truncate">
                        <span className="text-caption text-3 shrink-0">实时预览</span>
                        <span className="text-body text-1 truncate">整车总质量 · 动力电池额定能量</span>
                    </div>
                    <span className="text-aux font-mono tabular-nums text-2 shrink-0">
                        4,495 kg · 81.14 kWh
                    </span>
                </div>
            </section>
        </div>
    );
};

export default AppearanceSection;
