/**
 * Layer 3: 5 端领域映射（AntD v6 / Tailwind v3 / Mobile 别名 / Chart & Offline HTML / CAD & 3D UI）
 */

import {
  ASSET_SCALE,
  BRAND_SCALE,
  DANGER_SCALE,
  FONT_MONO_LIST,
  FONT_SANS,
  FONT_SANS_LIST,
  GRAPHITE_SCALE,
  INFO_SCALE,
  MOTION,
  RADII,
  SPACING,
  SUCCESS_SCALE,
  WARNING_SCALE,
  Z_INDEX,
} from './primitives.js';
import { DEFAULT_ACCENT_ID } from './accents.js';
import { createSemanticModes, SEMANTIC_DARK, SEMANTIC_LIGHT } from './semantic.js';
import { DENSITY_SCALES, resolveFontScale } from './scales.js';

/**
 * ① Tailwind v3 扩展配置（供 tailwind.tokens.generated.mjs 生成与消费）
 * 语义族支持 /opacity 修饰符，同时 100% 兼容保留 v4 静态色阶与命名字号类。
 */
export function buildTailwindTokens() {
  const mediumFs = DENSITY_SCALES.medium.fs;
  return {
    colors: {
      brand: {
        DEFAULT: 'rgb(var(--brand-rgb) / <alpha-value>)',
        ...BRAND_SCALE,
      },
      success: {
        DEFAULT: 'rgb(var(--success-rgb) / <alpha-value>)',
        50: SUCCESS_SCALE[50],
        500: SUCCESS_SCALE[500],
        600: SUCCESS_SCALE[600],
        700: SUCCESS_SCALE[700],
      },
      warning: {
        DEFAULT: 'rgb(var(--warning-rgb) / <alpha-value>)',
        50: WARNING_SCALE[50],
        500: WARNING_SCALE[500],
        600: WARNING_SCALE[600],
        700: WARNING_SCALE[700],
      },
      danger: {
        DEFAULT: 'rgb(var(--danger-rgb) / <alpha-value>)',
        50: DANGER_SCALE[50],
        500: DANGER_SCALE[500],
        600: DANGER_SCALE[600],
        700: DANGER_SCALE[700],
      },
      info: {
        DEFAULT: 'rgb(var(--info-rgb) / <alpha-value>)',
        50: INFO_SCALE[50],
        600: INFO_SCALE[600],
        700: INFO_SCALE[700],
      },
      asset: {
        50: ASSET_SCALE[50],
        600: ASSET_SCALE[600],
      },
      graphite: { ...GRAPHITE_SCALE },
      surface: {
        sidebar: 'rgb(var(--surface-sidebar-rgb) / <alpha-value>)',
        1: 'rgb(var(--surface-1-rgb) / <alpha-value>)',
        2: 'rgb(var(--surface-2-rgb) / <alpha-value>)',
        3: 'rgb(var(--surface-3-rgb) / <alpha-value>)',
        elevated: 'rgb(var(--surface-elevated-rgb) / <alpha-value>)',
        hover: 'rgb(var(--surface-hover-rgb) / <alpha-value>)',
        active: 'rgb(var(--surface-active-rgb) / <alpha-value>)',
        selected: 'var(--surface-selected)',
      },
      line: {
        DEFAULT: 'rgb(var(--border-default-rgb) / <alpha-value>)',
        strong: 'rgb(var(--border-strong-rgb) / <alpha-value>)',
        hover: 'rgb(var(--border-hover-rgb) / <alpha-value>)',
        control: 'rgb(var(--border-control-rgb) / <alpha-value>)',
      },
    },
    theme: {
      fontFamily: {
        sans: [...FONT_SANS_LIST],
        mono: [...FONT_MONO_LIST],
      },
      fontSize: {
        micro: ['var(--fs-micro)', { lineHeight: '1.25' }],
        caption: ['var(--fs-caption)', { lineHeight: '1.5' }],
        aux: ['var(--fs-aux)', { lineHeight: '1.5' }],
        body: ['var(--fs-body)', { lineHeight: '1.5' }],
        title: ['var(--fs-title)', { lineHeight: '1.5', fontWeight: '600' }],
        section: ['var(--fs-section)', { lineHeight: '1.25', fontWeight: '600' }],
        page: ['var(--fs-page)', { lineHeight: '1.25', fontWeight: '700' }],
        stat: ['var(--fs-stat)', { lineHeight: '1.25', fontWeight: '700' }],
        hero: ['var(--fs-hero)', { lineHeight: '1.25', fontWeight: '700' }],
      },
      spacing: Object.fromEntries(
        Object.entries(SPACING).map(([k, v]) => [`space-${k}`, `${v}px`]),
      ),
      borderRadius: {
        xs: `${RADII.xs}px`,
        sm: `${RADII.sm}px`,
        md: `${RADII.md}px`,
        lg: `${RADII.lg}px`,
        xl: `${RADII.xl}px`,
        '2xl': `${RADII['2xl']}px`,
      },
      fontVariantNumeric: { tnum: 'tabular-nums' },
      boxShadow: {
        'elevation-1': 'var(--elevation-1)',
        'elevation-2': 'var(--elevation-2)',
        'elevation-3': 'var(--elevation-3)',
        popover: 'var(--elevation-2)',
        'popover-dark': SEMANTIC_DARK['--elevation-2'],
        sm: '0 1px 2px 0 rgba(16, 20, 30, 0.05)',
        md: '0 4px 12px -2px rgba(16, 20, 30, 0.10)',
      },
      zIndex: {
        sticky: String(Z_INDEX.sticky),
        sidebar: String(Z_INDEX.sidebar),
        topbar: String(Z_INDEX.topbar),
        dock: String(Z_INDEX.dock),
        drawer: String(Z_INDEX.drawer),
        modal: String(Z_INDEX.modal),
        popover: String(Z_INDEX.popover),
        'context-menu': String(Z_INDEX.contextMenu),
        toast: String(Z_INDEX.toast),
      },
    },
    meta: {
      baseFontSizePx: mediumFs.body,
    },
  };
}

/**
 * ② Ant Design v6 主题配置派生（供 src/theme/themeConfig.ts 消费）
 *
 * @param {boolean} isDark
 * @param {number | 'small' | 'medium' | 'large'} [fontSizeOrScale=13]
 * @param {string} [accentPreset='obsidian-blue']
 */
export function buildAntdThemeConfig(
  isDark,
  fontSizeOrScale = 13,
  accentPreset = DEFAULT_ACCENT_ID,
) {
  const modes = createSemanticModes(accentPreset);
  const s = isDark ? modes.dark : modes.light;
  const preset = resolveFontScale(fontSizeOrScale);
  const { fs, density } = preset;

  // 非虚拟滚动嵌套子表使用 size="small" 时上下内边距收紧 2px，仍保证 >= 4px
  const cellPySmall = Math.max(density.cellPy - 2, 4);

  return {
    token: {
      colorPrimary: s['--brand'],
      colorInfo: s['--info'],
      colorSuccess: s['--success'],
      colorWarning: s['--warning'],
      colorError: s['--danger'],
      colorTextBase: s['--text-1'],
      fontFamily: FONT_SANS,
      borderRadius: RADII.md,
      borderRadiusSM: RADII.sm,
      borderRadiusLG: RADII.lg,
      fontSize: fs.body,
      fontSizeSM: fs.aux,
      controlHeight: density.controlH,
      controlHeightSM: density.controlSmH,
      colorBgLayout: s['--surface-1'],
      colorBgContainer: s['--surface-2'],
      colorBgElevated: s['--surface-elevated'],
      colorBgMask: s['--mask'],
      colorBorder: s['--border-control'],
      colorBorderSecondary: s['--border-default'],
      colorText: s['--text-1'],
      colorTextSecondary: s['--text-2'],
      colorTextTertiary: s['--text-3'],
      colorTextQuaternary: s['--text-4'],
      colorFillAlter: s['--surface-3'],
      // 锚定 zIndexPopupBase: 1000（对齐 --z-drawer），让 AntD 原生递增处理 Modal/Drawer/Popover 互嵌
      zIndexPopupBase: Z_INDEX.drawer,
      motionUnit: 0.08,
      motionDurationFast: '0.1s',
      motionDurationMid: '0.18s',
      motionDurationSlow: '0.24s',
      motionEaseOut: MOTION.easeUi,
      motionEaseOutCirc: MOTION.easeUi,
      motionEaseOutQuint: MOTION.easeUi,
      motionEaseInOut: MOTION.easeUi,
      motionEaseOutBack: MOTION.easeSpring,
    },
    components: {
      Button: {
        fontWeight: 500,
        controlHeight: density.controlH,
        controlHeightSM: density.controlSmH,
        borderRadius: RADII.md,
        colorPrimary: s['--brand-fill'],
        colorPrimaryHover: s['--brand-fill-hover'],
        colorPrimaryActive: s['--brand-fill-hover'],
        colorTextLightSolid: s['--text-on-brand'],
      },
      Card: {
        borderRadiusLG: RADII.lg,
        paddingLG: density.cardPad,
        headerFontSize: fs.title,
        headerFontSizeSM: fs.title,
      },
      Table: {
        headerBg: s['--table-header-bg'],
        headerSplitColor: 'transparent',
        headerColor: s['--text-2'],
        borderRadiusLG: RADII.lg,
        headerBorderRadius: 0,
        cellPaddingBlock: density.cellPy,
        cellPaddingInline: density.cellPx,
        cellPaddingBlockMD: density.cellPy,
        cellPaddingInlineMD: density.cellPx,
        cellPaddingBlockSM: cellPySmall,
        cellPaddingInlineSM: density.cellPx,
        cellFontSize: fs.body,
        cellFontSizeMD: fs.body,
        cellFontSizeSM: fs.body,
        rowSelectedBg: s['--surface-selected'],
        rowSelectedHoverBg: s['--surface-selected-hover'],
        rowHoverBg: s['--surface-hover'],
      },
      Layout: {
        headerBg: s['--surface-2'],
        headerHeight: 48,
      },
      Tabs: {
        itemSelectedColor: s['--brand'],
        inkBarColor: s['--brand'],
        titleFontSize: fs.title,
      },
      Modal: {
        borderRadiusLG: RADII.xl,
        titleFontSize: fs.title,
        titleColor: s['--text-1'],
        headerBg: 'transparent',
        contentBg: s['--surface-elevated'],
      },
      Drawer: {
        colorBgElevated: s['--surface-elevated'],
      },
      Segmented: {
        trackBg: s['--surface-3'],
        itemSelectedBg: isDark ? s['--surface-active'] : s['--surface-2'],
        itemSelectedColor: s['--text-1'],
        itemColor: s['--text-2'],
        itemHoverColor: s['--text-1'],
      },
      Message: {
        zIndexPopup: Z_INDEX.toast,
      },
      Notification: {
        zIndexPopup: Z_INDEX.toast,
      },
    },
  };
}

/**
 * ③ Mobile Viewer（src/mobile/mobile.css）全量别名映射
 */
export const MOBILE_TOKEN_ALIASES = Object.freeze({
  '--m-bg': 'var(--surface-1)',
  '--m-surface': 'var(--surface-2)',
  '--m-surface-inset': 'var(--surface-3)',
  '--m-surface-elevated': 'var(--surface-elevated)',
  '--m-surface-glass': 'var(--surface-glass)',
  '--m-border': 'var(--border-default)',
  '--m-border-strong': 'var(--border-strong)',
  '--m-text-1': 'var(--text-1)',
  '--m-text-2': 'var(--text-2)',
  '--m-text-3': 'var(--text-3)',
  '--m-text-4': 'var(--text-4)',
  '--m-brand': 'var(--brand-fill)',
  '--m-brand-hover': 'var(--brand-fill-hover)',
  '--m-brand-weak': 'var(--brand-weak)',
  '--m-brand-border': 'var(--brand-border)',
  '--m-success': 'var(--success-text)',
  '--m-success-weak': 'var(--success-weak)',
  '--m-warning': 'var(--warning-text)',
  '--m-warning-weak': 'var(--warning-weak)',
  '--m-danger': 'var(--danger-text)',
  '--m-danger-weak': 'var(--danger-weak)',
  '--m-diff-bg': 'var(--diff-modified-bg)',
  '--m-toast-bg': 'var(--toast-bg)',
  '--m-toast-text': 'var(--toast-text)',
  '--m-sticky-shadow': 'var(--shadow-sticky-x)',
  '--m-card-shadow': 'var(--elevation-1)',
  '--m-float-shadow': 'var(--elevation-3)',
});

/**
 * ④ Dynamics Chart & 离线 HTML 报告纯静态 Hex 调色板（严格零 var(--*)）
 */
export const STATIC_LIGHT_CHART_PALETTE = Object.freeze({
  bg: SEMANTIC_LIGHT['--surface-1'],
  plotBg: SEMANTIC_LIGHT['--surface-2'],
  grid: SEMANTIC_LIGHT['--border-default'],
  axis: SEMANTIC_LIGHT['--text-3'],
  textPrimary: SEMANTIC_LIGHT['--text-1'],
  textMuted: SEMANTIC_LIGHT['--text-3'],
  labelBg: SEMANTIC_LIGHT['--surface-2'],
  peakLine: SEMANTIC_LIGHT['--chart-1'],
  ratedLine: SEMANTIC_LIGHT['--chart-2'],
  resistLine: SEMANTIC_LIGHT['--chart-3'],
  adhesionLine: SEMANTIC_LIGHT['--chart-4'],
  dualEmptyLine: '#5C72EC',
  dualFullLine: SEMANTIC_LIGHT['--chart-5'],
  accelLine: SEMANTIC_LIGHT['--chart-1'],
  timeLine: SEMANTIC_LIGHT['--chart-3'],
  normalBrake: SEMANTIC_LIGHT['--chart-2'],
  aebBrake: SEMANTIC_LIGHT['--chart-4'],
  mrmBrake: SEMANTIC_LIGHT['--chart-3'],
  stageSysFill: '#F59E0B',
  stageRiseFill: '#FB7185',
  stageFullFill: '#3B82F6',
  senseRangeLine: SEMANTIC_LIGHT['--text-1'],
  warnLine: SEMANTIC_LIGHT['--chart-3'],
  dangerLine: SEMANTIC_LIGHT['--chart-4'],
  okFill: '#DCFCE7',
  gradeFailFill: '#FEF3C7',
  vmaxFailFill: '#DBEAFE',
  brakeFailFill: '#FEE2E2',
  adhesionFailFill: '#FCE7F3',
  invalidFill: SEMANTIC_LIGHT['--surface-3'],
  starFill: SEMANTIC_LIGHT['--chart-1'],
  starStroke: SEMANTIC_LIGHT['--surface-2'],
  benchmarkDot: SEMANTIC_LIGHT['--text-1'],
  energyRoll: '#3B82F6',
  energyAero: '#06B6D4',
  energyGradeDyn: SEMANTIC_LIGHT['--chart-6'],
  energyLoss: '#F59E0B',
  energyLv: SEMANTIC_LIGHT['--chart-2'],
  energyHv: '#EC4899',
  energyRegenNeg: SEMANTIC_LIGHT['--chart-5'],
});

export const DARK_CHART_PALETTE = Object.freeze({
  bg: SEMANTIC_DARK['--surface-1'],
  plotBg: SEMANTIC_DARK['--surface-2'],
  grid: SEMANTIC_DARK['--border-default'],
  axis: SEMANTIC_DARK['--text-3'],
  textPrimary: SEMANTIC_DARK['--text-1'],
  textMuted: SEMANTIC_DARK['--text-3'],
  labelBg: SEMANTIC_DARK['--surface-2'],
  peakLine: SEMANTIC_DARK['--chart-1'],
  ratedLine: SEMANTIC_DARK['--chart-2'],
  resistLine: SEMANTIC_DARK['--chart-3'],
  adhesionLine: SEMANTIC_DARK['--chart-4'],
  dualEmptyLine: '#A2B3FA',
  dualFullLine: SEMANTIC_DARK['--chart-5'],
  accelLine: SEMANTIC_DARK['--chart-1'],
  timeLine: SEMANTIC_DARK['--chart-3'],
  normalBrake: SEMANTIC_DARK['--chart-2'],
  aebBrake: SEMANTIC_DARK['--chart-4'],
  mrmBrake: SEMANTIC_DARK['--chart-3'],
  stageSysFill: '#D97706',
  stageRiseFill: '#E11D48',
  stageFullFill: '#3B82F6',
  senseRangeLine: SEMANTIC_DARK['--text-1'],
  warnLine: SEMANTIC_DARK['--chart-3'],
  dangerLine: SEMANTIC_DARK['--chart-4'],
  okFill: '#123524',
  gradeFailFill: '#3B2D13',
  vmaxFailFill: '#172844',
  brakeFailFill: '#3F161B',
  adhesionFailFill: '#3A182D',
  invalidFill: SEMANTIC_DARK['--surface-3'],
  starFill: SEMANTIC_DARK['--chart-3'],
  starStroke: SEMANTIC_DARK['--surface-1'],
  benchmarkDot: SEMANTIC_DARK['--text-1'],
  energyRoll: '#60A5FA',
  energyAero: '#22D3EE',
  energyGradeDyn: SEMANTIC_DARK['--chart-6'],
  energyLoss: '#FBBF24',
  energyLv: SEMANTIC_DARK['--chart-2'],
  energyHv: '#F472B6',
  energyRegenNeg: SEMANTIC_DARK['--chart-5'],
});

export function getDynamicsChartPalette(isDark) {
  return isDark ? DARK_CHART_PALETTE : STATIC_LIGHT_CHART_PALETTE;
}

/**
 * ⑤ CAD & 3D 视口 UI 静态色板（物理材质色保留于 Scene3D/）
 */
export const LIGHT_CAD_PALETTE = Object.freeze({
  bg: SEMANTIC_LIGHT['--surface-1'],
  gridMinor: 'rgba(22, 25, 34, 0.04)',
  gridMajor: 'rgba(22, 25, 34, 0.09)',
  ground: '#434B5C',
  chassisFill: 'rgba(67, 75, 92, 0.85)',
  chassisStroke: '#434B5C',
  batteryFill: 'rgba(10, 143, 96, 0.25)',
  batteryStroke: SEMANTIC_LIGHT['--success'],
  cargoFill: 'rgba(43, 66, 214, 0.07)',
  cargoStroke: SEMANTIC_LIGHT['--brand'],
  cargoInnerStroke: '#4B63E8',
  sensorFill: 'rgba(194, 112, 4, 0.14)',
  sensorStroke: SEMANTIC_LIGHT['--warning'],
  lidarFill: '#161922',
  wheelFill: '#161922',
  wheelRim: '#7B8598',
  wheelStroke: '#F6F7FA',
  dimPrimary: '#434B5C',
  dimSecondary: '#5B6476',
  dimBrand: SEMANTIC_LIGHT['--brand'],
  dimLabelBg: 'rgba(246, 247, 250, 0.94)',
  blindFill: 'rgba(218, 61, 66, 0.14)',
  blindStroke: SEMANTIC_LIGHT['--danger'],
  visionStroke: SEMANTIC_LIGHT['--success'],
  turnStroke: SEMANTIC_LIGHT['--brand'],
  packingFill: 'rgba(43, 66, 214, 0.12)',
  packingStroke: 'rgba(43, 66, 214, 0.55)',
  axisText: '#5B6476',
  cgColor: SEMANTIC_LIGHT['--warning'],
  slotColors: [
    SEMANTIC_LIGHT['--brand'],
    SEMANTIC_LIGHT['--danger'],
    SEMANTIC_LIGHT['--success'],
    SEMANTIC_LIGHT['--warning'],
  ],
});

export const DARK_CAD_PALETTE = Object.freeze({
  bg: SEMANTIC_DARK['--surface-1'],
  gridMinor: 'rgba(148, 159, 179, 0.06)',
  gridMajor: 'rgba(148, 159, 179, 0.12)',
  ground: '#667490',
  chassisFill: 'rgba(50, 61, 82, 0.78)',
  chassisStroke: '#949FB3',
  batteryFill: 'rgba(59, 192, 140, 0.22)',
  batteryStroke: SEMANTIC_DARK['--success-text'],
  cargoFill: 'rgba(148, 168, 250, 0.10)',
  cargoStroke: SEMANTIC_DARK['--brand'],
  cargoInnerStroke: '#7386F1',
  sensorFill: 'rgba(240, 168, 60, 0.15)',
  sensorStroke: SEMANTIC_DARK['--warning-text'],
  lidarFill: '#B0B9CA',
  wheelFill: '#0D1017',
  wheelRim: '#667490',
  wheelStroke: '#B0B9CA',
  dimPrimary: '#B0B9CA',
  dimSecondary: '#949FB3',
  dimBrand: SEMANTIC_DARK['--brand'],
  dimLabelBg: 'rgba(13, 16, 23, 0.92)',
  blindFill: 'rgba(240, 106, 110, 0.18)',
  blindStroke: SEMANTIC_DARK['--danger-text'],
  visionStroke: SEMANTIC_DARK['--success-text'],
  turnStroke: SEMANTIC_DARK['--brand'],
  packingFill: 'rgba(148, 168, 250, 0.16)',
  packingStroke: 'rgba(148, 168, 250, 0.55)',
  axisText: '#949FB3',
  cgColor: SEMANTIC_DARK['--warning-text'],
  slotColors: [
    SEMANTIC_DARK['--brand'],
    SEMANTIC_DARK['--danger'],
    SEMANTIC_DARK['--success'],
    SEMANTIC_DARK['--warning'],
  ],
});

export function getCadPalette(isDark) {
  return isDark ? DARK_CAD_PALETTE : LIGHT_CAD_PALETTE;
}

/**
 * ⑥ 月台适配仿真亮色工程色板（V1 先聚焦亮色视觉确认，暗色模式待确认后补齐）
 * 遵循曜蓝 Pro 工业制图克制色系，供 DockFitLab 3D / 侧视剖面 / 俯视投影统一消费。
 */
export const LIGHT_DOCK_PALETTE = Object.freeze({
  canvasBg: '#EEF2F7',
  studioBg: '#F6F7FA',
  ground: '#E6EAF1',
  gridMinor: '#D7DDE8',
  gridMajor: '#B8C2D4',
  concrete: '#C7CFDC',
  concreteDark: '#9CA6B8',
  concreteHatch: 'rgba(67, 75, 92, 0.22)',
  concreteStroke: '#5B6476',
  deckBody: '#2B5B9A',
  deckTop: '#1F4B85',
  deckStroke: '#1A365D',
  lipBody: '#D98218',
  lipTop: '#F09D2B',
  lipStroke: '#8F4F06',
  hingeBump: '#6B7280',
  bumperBody: '#232833',
  bumperStroke: '#0F131A',
  vehicleBody: '#FFFFFF',
  vehicleFrame: '#4B5565',
  vehicleWheel: '#1F242E',
  vehicleWheelRim: '#8B95A7',
  vehicleStroke: '#334155',
  rearDoor: '#94A3B8',
  rearDoorStroke: '#475569',
  tailgateBody: '#8E99A8',
  tailgateTop: '#A8B2C1',
  tailgateStroke: '#3E4756',
  ribBody: '#4F5969',
  ribStroke: '#252B36',
  contactOk: '#0A8F60',
  contactOkFill: 'rgba(10, 143, 96, 0.22)',
  overlapFill: 'rgba(43, 66, 214, 0.18)',
  overlapStroke: '#2B42D6',
  interference: '#DA3D42',
  interferenceFill: 'rgba(218, 61, 66, 0.24)',
  warning: '#C27004',
  warningFill: 'rgba(194, 112, 4, 0.16)',
  guide: '#2B42D6',
  guideBg: 'rgba(255, 255, 255, 0.94)',
  dimLine: '#434B5C',
  dimMuted: '#64748B',
  sliceLine: '#0284C7',
  schematicStroke: '#94A3B8',
  textPrimary: '#161922',
  textSecondary: '#434B5C',
  axisX: '#DC2626',
  axisY: '#16A34A',
  axisZ: '#2563EB',
  white: '#FFFFFF',
  hazardAmber: '#E09F1F',
  hazardDark: '#232833',
  steelHighlight: '#B8C4D4',
  chromeRod: '#ECEFF4',
  slotCage: '#0E7490',
  tipArc: '#2B42D6',
  armArc: '#D97706',
  stopLine: '#DC2626',
  floorTile: '#ECEFF5',
  concreteGrain: '#B6BFCE',
});

/**
 * 现场调研（Field Survey）离屏 Canvas 带标图与 SVG 覆盖层高对比工程配色。
 * 与明暗 UI 主题解耦：确保暗冷车厢与高亮反光金属表面均清晰可读。
 */
export const FIELD_SURVEY_OVERLAY_PALETTE = Object.freeze({
  strokeOuter: 'rgba(15, 23, 42, 0.92)',
  pillBg: 'rgba(15, 23, 42, 0.88)',
  dimMeasured: '#00E676',
  dimPending: '#FF9F0A',
  dimDraft: '#38BDF8',
  pinDefault: '#00BC70',
  pinRisk: '#EF4444',
  textLight: '#FFFFFF',
  ringStroke: '#FFFFFF',
});
