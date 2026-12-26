import type { ThemeConfig } from 'antd';
import type { AccentId } from './accents.js';
import type { FontScale } from './scales.js';

export interface DynamicsChartPalette {
  readonly bg: string;
  readonly plotBg: string;
  readonly grid: string;
  readonly axis: string;
  readonly textPrimary: string;
  readonly textMuted: string;
  readonly labelBg: string;
  readonly peakLine: string;
  readonly ratedLine: string;
  readonly resistLine: string;
  readonly adhesionLine: string;
  readonly dualEmptyLine: string;
  readonly dualFullLine: string;
  readonly accelLine: string;
  readonly timeLine: string;
  readonly normalBrake: string;
  readonly aebBrake: string;
  readonly mrmBrake: string;
  readonly stageSysFill: string;
  readonly stageRiseFill: string;
  readonly stageFullFill: string;
  readonly senseRangeLine: string;
  readonly warnLine: string;
  readonly dangerLine: string;
  readonly okFill: string;
  readonly gradeFailFill: string;
  readonly vmaxFailFill: string;
  readonly brakeFailFill: string;
  readonly adhesionFailFill: string;
  readonly invalidFill: string;
  readonly starFill: string;
  readonly starStroke: string;
  readonly benchmarkDot: string;
  readonly energyRoll: string;
  readonly energyAero: string;
  readonly energyGradeDyn: string;
  readonly energyLoss: string;
  readonly energyLv: string;
  readonly energyHv: string;
  readonly energyRegenNeg: string;
}

export interface CadPalette {
  readonly bg: string;
  readonly gridMinor: string;
  readonly gridMajor: string;
  readonly ground: string;
  readonly chassisFill: string;
  readonly chassisStroke: string;
  readonly batteryFill: string;
  readonly batteryStroke: string;
  readonly cargoFill: string;
  readonly cargoStroke: string;
  readonly cargoInnerStroke: string;
  readonly sensorFill: string;
  readonly sensorStroke: string;
  readonly lidarFill: string;
  readonly wheelFill: string;
  readonly wheelRim: string;
  readonly wheelStroke: string;
  readonly dimPrimary: string;
  readonly dimSecondary: string;
  readonly dimBrand: string;
  readonly dimLabelBg: string;
  readonly blindFill: string;
  readonly blindStroke: string;
  readonly visionStroke: string;
  readonly turnStroke: string;
  readonly packingFill: string;
  readonly packingStroke: string;
  readonly axisText: string;
  readonly cgColor: string;
  readonly slotColors: readonly string[];
}

export declare function buildTailwindTokens(): {
  colors: Record<string, unknown>;
  theme: Record<string, unknown>;
  meta: { baseFontSizePx: number };
};

export declare function buildAntdThemeConfig(
  isDark: boolean,
  fontSizeOrScale?: number | FontScale,
  accentPreset?: AccentId | string,
): ThemeConfig;

export declare const MOBILE_TOKEN_ALIASES: Readonly<Record<string, string>>;
export declare const STATIC_LIGHT_CHART_PALETTE: DynamicsChartPalette;
export declare const DARK_CHART_PALETTE: DynamicsChartPalette;
export declare function getDynamicsChartPalette(isDark: boolean): DynamicsChartPalette;
export interface FieldSurveyOverlayPalette {
  readonly strokeOuter: string;
  readonly pillBg: string;
  readonly dimMeasured: string;
  readonly dimPending: string;
  readonly dimDraft: string;
  readonly pinDefault: string;
  readonly pinRisk: string;
  readonly textLight: string;
  readonly ringStroke: string;
}

export declare const LIGHT_CAD_PALETTE: CadPalette;
export declare const DARK_CAD_PALETTE: CadPalette;
export declare function getCadPalette(isDark: boolean): CadPalette;
export declare const FIELD_SURVEY_OVERLAY_PALETTE: FieldSurveyOverlayPalette;
