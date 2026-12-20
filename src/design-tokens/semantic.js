/**
 * Layer 2: Light / Dark 双套语义 Token 映射（精工曜蓝 Pro v5）
 *
 * 严格约束：
 * - SEMANTIC_LIGHT 与 SEMANTIC_DARK 的键集合必须 100% 对称一致（由 tokens.test.ts 断言）。
 * - 所有 --*-rgb 通道使用空格分隔（如 "43 66 214"），适配 Tailwind v3 rgb(var(--*-rgb) / <alpha-value>)。
 */

import { getAccentPreset, DEFAULT_ACCENT_ID } from './accents.js';

/**
 * 构建指定 Accent 下的语义色表（亮/暗严格成对）。
 * @param {string} [accentId]
 */
export function createSemanticModes(accentId = DEFAULT_ACCENT_ID) {
  const accent = getAccentPreset(accentId);
  const al = accent.light;
  const ad = accent.dark;

  const light = Object.freeze({
    /* ---- 5 层光学表面 + 1 种毛玻璃材质 ---- */
    '--surface-1': '#F6F7FA',
    '--surface-canvas': '#F6F7FA',
    '--surface-sidebar': '#F0F2F7',
    '--surface-2': '#FFFFFF',
    '--surface-card': '#FFFFFF',
    '--surface-3': '#EEF1F6',
    '--surface-inset': '#EEF1F6',
    '--surface-elevated': '#FFFFFF',
    '--surface-glass': 'rgba(255, 255, 255, 0.84)',

    /* ---- 五态交互底色与焦点环 ---- */
    '--surface-hover': '#ECF0F6',
    '--surface-active': '#E3E8F2',
    '--surface-selected': al.selectedBg,
    '--surface-selected-hover': al.selectedHoverBg,
    '--focus-ring-outline': `2px solid ${al.brandRing}`,
    '--focus-ring-inset': `inset 0 0 0 2px ${al.brandRing}`,

    /* ---- 边框系统（装饰线 vs 控件描边分离） ---- */
    '--border-default': '#E3E7EF',
    '--border-strong': '#C7CEDB',
    '--border-control': '#7B8598',
    '--border-hover': '#636D82',
    '--border-popover': '#DCE1EB',

    /* ---- 四档抬升 + 微高光 + 粘性投影 ---- */
    '--elevation-0': 'none',
    '--elevation-1': '0 1px 2px rgba(16, 20, 30, 0.05), 0 0 0 1px rgba(16, 20, 30, 0.03)',
    '--elevation-2': '0 4px 16px rgba(16, 20, 30, 0.10), 0 1px 3px rgba(16, 20, 30, 0.06)',
    '--elevation-3': '0 12px 32px rgba(16, 20, 30, 0.14), 0 2px 6px rgba(16, 20, 30, 0.06)',
    '--elevation-top-highlight': 'inset 0 1px 0 rgba(255, 255, 255, 0.72)',
    '--shadow-popover': '0 4px 16px rgba(16, 20, 30, 0.10), 0 1px 3px rgba(16, 20, 30, 0.06)',
    '--shadow-sticky-x': '6px 0 12px -6px rgba(16, 20, 30, 0.10)',
    '--shadow-sticky-y': '0 4px 10px -4px rgba(16, 20, 30, 0.08)',

    /* ---- 文字四级 ---- */
    '--text-1': '#161922',
    '--text-2': '#434B5C',
    '--text-3': '#5B6476',
    '--text-4': '#A8B0BF',
    '--text-on-brand': al.brandOnFill,

    /* ---- 品牌主色（文字/描边 vs 实色填充拆名） ---- */
    '--brand': al.brand,
    '--brand-weak': al.brandWeak,
    '--brand-strong': al.brandStrong,
    '--brand-ring': al.brandRing,
    '--brand-fill': al.brandFill,
    '--brand-fill-hover': al.brandFillHover,
    '--brand-border': al.brandBorder,
    '--brand-glow': al.brandGlow,

    /* ---- 语义图形层 ---- */
    '--success': '#0A8F60',
    '--success-weak': 'rgba(10, 143, 96, 0.10)',
    '--warning': '#C27004',
    '--warning-weak': 'rgba(194, 112, 4, 0.11)',
    '--danger': '#DA3D42',
    '--danger-weak': 'rgba(218, 61, 66, 0.09)',
    '--info': '#0C7686',
    '--info-weak': 'rgba(12, 118, 134, 0.10)',

    /* ---- 语义文字层（全表面 AA >= 4.5:1） ---- */
    '--success-text': '#086E49',
    '--warning-text': '#8F4F04',
    '--danger-text': '#BE2428',
    '--info-text': '#0A6E7E',

    /* ---- 工程业务状态文法 ---- */
    '--state-editing-bg': '#FFFFFF',
    '--state-editing-border': al.brand,
    '--state-editing-ring': `0 0 0 2px ${al.brandWeak}`,
    '--state-dirty-bar': al.brand,
    '--state-dirty-dot': '#C27004',

    /* ---- 版本对比 Diff 四态 + 混合视图弱差异行 ---- */
    '--diff-added-bg': '#E9F7F0',
    '--diff-added-chip-bg': '#D3F0E1',
    '--diff-added-bar': '#0A8F60',
    '--diff-added-text': '#086E49',
    '--diff-removed-bg': '#FDECEC',
    '--diff-removed-chip-bg': '#FAD5D5',
    '--diff-removed-bar': '#DA3D42',
    '--diff-removed-text': '#BE2428',
    '--diff-modified-bg': '#FEF4E2',
    '--diff-modified-chip-bg': '#FDE5BA',
    '--diff-modified-bar': '#C27004',
    '--diff-modified-text': '#8F4F04',
    '--diff-subtle-bg': 'rgba(194, 112, 4, 0.055)',
    '--diff-subtle-hover': 'rgba(194, 112, 4, 0.095)',

    /* ---- 置信度 / 必填缺失 / 数据来源 ---- */
    '--conf-high': '#0A8F60',
    '--conf-mid': '#C27004',
    '--conf-low': '#DA3D42',
    '--req-missing-bg': '#FDECEC',
    '--req-missing-border': '#DA3D42',
    '--req-missing-text': '#BE2428',
    '--src-announcement-bg': '#E4F4F7',
    '--src-announcement-text': '#0A6E7E',
    '--src-asset-bg': '#F0EBFB',
    '--src-asset-text': '#7048C8',
    '--src-excel-bg': '#EEF1F6',
    '--src-excel-text': '#434B5C',

    /* ---- 表格与基础设施件 ---- */
    '--table-header-bg': '#EEF1F6',
    '--table-row-hover': '#ECF0F6',
    '--table-stripe': '#FAFBFD',
    '--mask': 'rgba(16, 20, 30, 0.45)',
    '--scrollbar-thumb': '#C7CEDB',
    '--scrollbar-hover': '#7B8598',
    '--selection-bg': 'rgba(43, 66, 214, 0.14)',
    '--code-inline-bg': '#EEF1F6',
    '--code-inline-text': '#434B5C',
    '--code-bg': '#161922',
    '--code-text': '#E3E7EF',
    '--code-comment': '#949FB3',
    '--code-keyword': '#94A8FA',
    '--code-string': '#5BD4A5',
    '--toast-bg': '#161922',
    '--toast-text': '#F6F7FA',
    '--swatch-border': 'rgba(16, 20, 30, 0.08)',

    /* ---- 图表 6 色与资产激活信号 ---- */
    '--chart-1': '#2B42D6',
    '--chart-2': '#0A8F60',
    '--chart-3': '#C27004',
    '--chart-4': '#DA3D42',
    '--chart-5': '#0C7686',
    '--chart-6': '#7048C8',
    '--asset-active-bar': '#0A8F60',
    '--asset-active-dot': '#0A8F60',

    /* ---- 空格分隔 RGB 通道（供 Tailwind v3 /opacity 修饰符消费） ---- */
    '--brand-rgb': al.rgb,
    '--success-rgb': '10 143 96',
    '--warning-rgb': '194 112 4',
    '--danger-rgb': '218 61 66',
    '--info-rgb': '12 118 134',
    '--surface-1-rgb': '246 247 250',
    '--surface-sidebar-rgb': '240 242 247',
    '--surface-2-rgb': '255 255 255',
    '--surface-3-rgb': '238 241 246',
    '--surface-elevated-rgb': '255 255 255',
    '--surface-hover-rgb': '236 240 246',
    '--surface-active-rgb': '227 232 242',
    '--border-default-rgb': '227 231 239',
    '--border-strong-rgb': '199 206 219',
    '--border-hover-rgb': '99 109 130',
    '--border-control-rgb': '123 133 152',
  });

  const dark = Object.freeze({
    /* ---- 5 层光学表面 + 1 种毛玻璃材质 ---- */
    '--surface-1': '#0D1017',
    '--surface-canvas': '#0D1017',
    '--surface-sidebar': '#10141D',
    '--surface-2': '#141923',
    '--surface-card': '#141923',
    '--surface-3': '#1D2432',
    '--surface-inset': '#1D2432',
    '--surface-elevated': '#1E2636',
    '--surface-glass': 'rgba(20, 25, 35, 0.84)',

    /* ---- 五态交互底色与焦点环 ---- */
    '--surface-hover': '#1C2332',
    '--surface-active': '#242D40',
    '--surface-selected': ad.selectedBg,
    '--surface-selected-hover': ad.selectedHoverBg,
    '--focus-ring-outline': `2px solid ${ad.brandRing}`,
    '--focus-ring-inset': `inset 0 0 0 2px ${ad.brandRing}`,

    /* ---- 边框系统 ---- */
    '--border-default': '#273040',
    '--border-strong': '#384357',
    '--border-control': '#667490',
    '--border-hover': '#7E8DA9',
    '--border-popover': '#323D52',

    /* ---- 四档抬升 + 微高光 + 粘性投影 ---- */
    '--elevation-0': 'none',
    '--elevation-1': 'none',
    '--elevation-2': '0 8px 24px rgba(0, 0, 0, 0.48)',
    '--elevation-3': '0 16px 40px rgba(0, 0, 0, 0.62)',
    '--elevation-top-highlight': 'inset 0 1px 0 rgba(255, 255, 255, 0.06)',
    '--shadow-popover': '0 8px 24px rgba(0, 0, 0, 0.48)',
    '--shadow-sticky-x': '6px 0 14px -4px rgba(0, 0, 0, 0.45)',
    '--shadow-sticky-y': '0 4px 12px -4px rgba(0, 0, 0, 0.42)',

    /* ---- 文字四级 ---- */
    '--text-1': '#EAEDF4',
    '--text-2': '#B0B9CA',
    '--text-3': '#949FB3',
    '--text-4': '#5C6577',
    '--text-on-brand': ad.brandOnFill,

    /* ---- 品牌主色 ---- */
    '--brand': ad.brand,
    '--brand-weak': ad.brandWeak,
    '--brand-strong': ad.brandStrong,
    '--brand-ring': ad.brandRing,
    '--brand-fill': ad.brandFill,
    '--brand-fill-hover': ad.brandFillHover,
    '--brand-border': ad.brandBorder,
    '--brand-glow': ad.brandGlow,

    /* ---- 语义图形层 ---- */
    '--success': '#3BC08C',
    '--success-weak': 'rgba(59, 192, 140, 0.14)',
    '--warning': '#F0A83C',
    '--warning-weak': 'rgba(240, 168, 60, 0.14)',
    '--danger': '#F06A6E',
    '--danger-weak': 'rgba(240, 106, 110, 0.12)',
    '--info': '#3FA8B8',
    '--info-weak': 'rgba(63, 168, 184, 0.14)',

    /* ---- 语义文字层 ---- */
    '--success-text': '#5BD4A5',
    '--warning-text': '#F6BE65',
    '--danger-text': '#F68A8E',
    '--info-text': '#64C2CF',

    /* ---- 工程业务状态文法 ---- */
    '--state-editing-bg': '#141923',
    '--state-editing-border': ad.brand,
    '--state-editing-ring': `0 0 0 2px ${ad.brandWeak}`,
    '--state-dirty-bar': ad.brand,
    '--state-dirty-dot': '#F0A83C',

    /* ---- 版本对比 Diff 四态 + 混合视图弱差异行 ---- */
    '--diff-added-bg': 'rgba(59, 192, 140, 0.12)',
    '--diff-added-chip-bg': 'rgba(59, 192, 140, 0.22)',
    '--diff-added-bar': '#3BC08C',
    '--diff-added-text': '#5BD4A5',
    '--diff-removed-bg': 'rgba(240, 106, 110, 0.12)',
    '--diff-removed-chip-bg': 'rgba(240, 106, 110, 0.22)',
    '--diff-removed-bar': '#F06A6E',
    '--diff-removed-text': '#F68A8E',
    '--diff-modified-bg': 'rgba(240, 168, 60, 0.12)',
    '--diff-modified-chip-bg': 'rgba(240, 168, 60, 0.22)',
    '--diff-modified-bar': '#F0A83C',
    '--diff-modified-text': '#F6BE65',
    '--diff-subtle-bg': 'rgba(240, 168, 60, 0.08)',
    '--diff-subtle-hover': 'rgba(240, 168, 60, 0.13)',

    /* ---- 置信度 / 必填缺失 / 数据来源 ---- */
    '--conf-high': '#3BC08C',
    '--conf-mid': '#F0A83C',
    '--conf-low': '#F06A6E',
    '--req-missing-bg': 'rgba(240, 106, 110, 0.10)',
    '--req-missing-border': '#F06A6E',
    '--req-missing-text': '#F68A8E',
    '--src-announcement-bg': 'rgba(63, 168, 184, 0.14)',
    '--src-announcement-text': '#64C2CF',
    '--src-asset-bg': 'rgba(150, 120, 220, 0.14)',
    '--src-asset-text': '#B79CED',
    '--src-excel-bg': '#1D2432',
    '--src-excel-text': '#B0B9CA',

    /* ---- 表格与基础设施件 ---- */
    '--table-header-bg': '#1D2432',
    '--table-row-hover': '#1C2332',
    '--table-stripe': '#171D2A',
    '--mask': 'rgba(0, 0, 0, 0.62)',
    '--scrollbar-thumb': '#384357',
    '--scrollbar-hover': '#667490',
    '--selection-bg': 'rgba(148, 168, 250, 0.26)',
    '--code-inline-bg': '#1D2432',
    '--code-inline-text': '#B0B9CA',
    '--code-bg': '#0A0D13',
    '--code-text': '#D6DBE5',
    '--code-comment': '#7E8DA9',
    '--code-keyword': '#94A8FA',
    '--code-string': '#5BD4A5',
    '--toast-bg': '#242D40',
    '--toast-text': '#EAEDF4',
    '--swatch-border': 'rgba(255, 255, 255, 0.10)',

    /* ---- 图表 6 色与资产激活信号 ---- */
    '--chart-1': '#94A8FA',
    '--chart-2': '#3BC08C',
    '--chart-3': '#F0A83C',
    '--chart-4': '#F06A6E',
    '--chart-5': '#64C2CF',
    '--chart-6': '#B79CED',
    '--asset-active-bar': '#3BC08C',
    '--asset-active-dot': '#3BC08C',

    /* ---- 空格分隔 RGB 通道 ---- */
    '--brand-rgb': ad.rgb,
    '--success-rgb': '59 192 140',
    '--warning-rgb': '240 168 60',
    '--danger-rgb': '240 106 110',
    '--info-rgb': '63 168 184',
    '--surface-1-rgb': '13 16 23',
    '--surface-sidebar-rgb': '16 20 29',
    '--surface-2-rgb': '20 25 35',
    '--surface-3-rgb': '29 36 50',
    '--surface-elevated-rgb': '30 38 54',
    '--surface-hover-rgb': '28 35 50',
    '--surface-active-rgb': '36 45 64',
    '--border-default-rgb': '39 48 64',
    '--border-strong-rgb': '56 67 87',
    '--border-hover-rgb': '126 141 169',
    '--border-control-rgb': '102 116 144',
  });

  return Object.freeze({ light, dark });
}

const DEFAULT_MODES = createSemanticModes(DEFAULT_ACCENT_ID);
export const SEMANTIC_LIGHT = DEFAULT_MODES.light;
export const SEMANTIC_DARK = DEFAULT_MODES.dark;
