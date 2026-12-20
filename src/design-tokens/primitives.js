/**
 * Layer 1: Design Token v5（精工曜蓝 Pro）原语层
 *
 * 所有静态色值均经离线 OKLCH 感知均匀校准输出精确 sRGB Hex，
 * 零运行时色域转换，确保 Desktop / AntD / Mobile / Chart & Offline HTML / CAD 5 端像素一致。
 */

export const BRAND_SCALE = Object.freeze({
  50: '#EFF3FE',
  100: '#E2E8FD',
  200: '#C7D1FB',
  300: '#A2B3FA',
  400: '#94A8FA',
  500: '#4B63E8',
  600: '#2B42D6',
  700: '#2235B5',
  800: '#1D2C92',
  900: '#192573',
  950: '#101638',
});

export const GRAPHITE_SCALE = Object.freeze({
  50: '#F6F7FA',
  100: '#EEF1F6',
  200: '#E3E7EF',
  300: '#C7CEDB',
  400: '#7B8598',
  500: '#5B6476',
  600: '#434B5C',
  700: '#323D52',
  800: '#1E2636',
  900: '#161922',
  950: '#0D1017',
});

export const SUCCESS_SCALE = Object.freeze({
  50: '#E9F7F0',
  400: '#5BD4A5',
  500: '#0A8F60',
  600: '#086E49',
  700: '#065A3B',
  darkGraphic: '#3BC08C',
});

export const WARNING_SCALE = Object.freeze({
  50: '#FEF4E2',
  400: '#F6BE65',
  500: '#C27004',
  600: '#A35C04',
  700: '#8F4F04',
  darkGraphic: '#F0A83C',
});

export const DANGER_SCALE = Object.freeze({
  50: '#FDECEC',
  400: '#F68A8E',
  500: '#DA3D42',
  600: '#BE2428',
  700: '#9A1D21',
  darkGraphic: '#F06A6E',
});

export const INFO_SCALE = Object.freeze({
  50: '#E4F4F7',
  400: '#64C2CF',
  500: '#0C7686',
  600: '#0A6E7E',
  700: '#085866',
  darkGraphic: '#3FA8B8',
});

export const ASSET_SCALE = Object.freeze({
  50: '#F0EBFB',
  400: '#B79CED',
  500: '#9678DC',
  600: '#7048C8',
});

export const FONT_SANS =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

export const FONT_MONO =
  '"SF Mono", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';

export const FONT_SANS_LIST = Object.freeze([
  '-apple-system',
  'BlinkMacSystemFont',
  '"PingFang SC"',
  '"Hiragino Sans GB"',
  '"Microsoft YaHei"',
  '"Noto Sans CJK SC"',
  'sans-serif',
]);

export const FONT_MONO_LIST = Object.freeze([
  '"SF Mono"',
  'ui-monospace',
  'Menlo',
  'Consolas',
  '"Liberation Mono"',
  'monospace',
]);

export const LINE_HEIGHTS = Object.freeze({
  tight: 1.25,
  normal: 1.5,
  loose: 1.75,
});

/** 连续 8 档 4px 基准间距阶梯（4px ~ 32px） */
export const SPACING = Object.freeze({
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  7: 28,
  8: 32,
});

export const LAYOUT_METRICS = Object.freeze({
  shellGutter: 12,
  panelGap: 12,
  topbarHeight: 40,
  sidebarWidth: 204,
  sidebarRailWidth: 56,
});

/** 7 档同心圆角标量 */
export const RADII = Object.freeze({
  xs: 3,
  sm: 4,
  md: 6,
  lg: 8,
  xl: 12,
  '2xl': 16,
  pill: 9999,
});

/**
 * 同心圆角几何公式：r_inner = max(r_outer - padding, 2)
 * @param {number} outerRadius
 * @param {number} padding
 * @returns {number}
 */
export function concentricRadius(outerRadius, padding) {
  return Math.max(outerRadius - padding, 2);
}

/** 动效时长（ms）与标准缓动曲线（沿用 90/120/180ms 克制基线） */
export const MOTION = Object.freeze({
  durationMicroMs: 90,
  durationFastMs: 120,
  durationBaseMs: 180,
  durationExitMs: 130,
  durationEmphasisMs: 1200,
  easeUi: 'cubic-bezier(0.23, 1, 0.32, 1)',
  easeExit: 'cubic-bezier(0.4, 0, 1, 1)',
  easeSpring: 'cubic-bezier(0.34, 1.38, 0.64, 1)',
});

/** 9 级 Z-index 阶梯（与 AntD v6 zIndexPopupBase: 1000 同向协作） */
export const Z_INDEX = Object.freeze({
  sticky: 20,
  sidebar: 40,
  topbar: 50,
  dock: 80,
  drawer: 1000,
  modal: 1020,
  popover: 1050,
  contextMenu: 1200,
  toast: 1300,
});
