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

export interface DockFitPalette {
  readonly canvasBg: string;
  readonly studioBg: string;
  readonly ground: string;
  readonly gridMinor: string;
  readonly gridMajor: string;
  readonly concrete: string;
  readonly concreteDark: string;
  readonly concreteHatch: string;
  readonly concreteStroke: string;
  readonly deckBody: string;
  readonly deckTop: string;
  readonly deckStroke: string;
  readonly lipBody: string;
  readonly lipTop: string;
  readonly lipStroke: string;
  readonly hingeBump: string;
  readonly bumperBody: string;
  readonly bumperStroke: string;
  readonly vehicleBody: string;
  readonly vehicleFrame: string;
  readonly vehicleWheel: string;
  readonly vehicleWheelRim: string;
  readonly vehicleStroke: string;
  readonly rearDoor: string;
  readonly rearDoorStroke: string;
  readonly tailgateBody: string;
  readonly tailgateTop: string;
  readonly tailgateStroke: string;
  readonly ribBody: string;
  readonly ribStroke: string;
  readonly contactOk: string;
  readonly contactOkFill: string;
  readonly overlapFill: string;
  readonly overlapStroke: string;
  readonly interference: string;
  readonly interferenceFill: string;
  readonly warning: string;
  readonly warningFill: string;
  readonly guide: string;
  readonly guideBg: string;
  readonly dimLine: string;
  readonly dimMuted: string;
  readonly sliceLine: string;
  readonly schematicStroke: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly axisX: string;
  readonly axisY: string;
  readonly axisZ: string;
  readonly white: string;
  readonly hazardAmber: string;
  readonly hazardDark: string;
  readonly steelHighlight: string;
  readonly chromeRod: string;
  readonly slotCage: string;
  readonly tipArc: string;
  readonly armArc: string;
  readonly stopLine: string;
  readonly floorTile: string;
  readonly concreteGrain: string;
}

export declare const LIGHT_DOCK_PALETTE: DockFitPalette;
export declare const FIELD_SURVEY_OVERLAY_PALETTE: FieldSurveyOverlayPalette;

export interface CargoBoxPalette {
  readonly canvasBg: string;
  readonly studioBg: string;
  readonly ground: string;
  readonly gridMinor: string;
  readonly gridMajor: string;
  readonly panelOuter: string;
  readonly panelInner: string;
  readonly panelEdge: string;
  readonly panelCut: string;
  readonly panelHatch: string;
  readonly floor: string;
  readonly floorTop: string;
  readonly frame: string;
  readonly sill: string;
  readonly doorLeaf: string;
  readonly doorLeafStroke: string;
  readonly doorWing: string;
  readonly doorWingTop: string;
  readonly doorSliding: string;
  readonly doorRoller: string;
  readonly doorFlip: string;
  readonly doorSelected: string;
  readonly doorSelectedFill: string;
  readonly memberRail: string;
  readonly memberRailFill: string;
  readonly memberBox: string;
  readonly memberBoxFill: string;
  readonly memberPartition: string;
  readonly memberPartitionFill: string;
  readonly cuboidFill: string;
  readonly cuboidStroke: string;
  readonly obstacleFill: string;
  readonly obstacleStroke: string;
  readonly chassisFill: string;
  readonly chassisStroke: string;
  readonly wheelFill: string;
  readonly standardEnvelope: string;
  readonly exceedStroke: string;
  readonly exceedFill: string;
  readonly collisionStroke: string;
  readonly collisionFill: string;
  readonly sweepStroke: string;
  readonly sweepFill: string;
  readonly measureHighlight: string;
  readonly dimLine: string;
  readonly dimMuted: string;
  readonly dimLabelBg: string;
  readonly sliceLine: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly axisX: string;
  readonly axisY: string;
  readonly axisZ: string;
  readonly white: string;
  readonly okStroke: string;
  readonly warnStroke: string;
}

export declare const LIGHT_CARGO_PALETTE: CargoBoxPalette;
export declare const DARK_CARGO_PALETTE: CargoBoxPalette;
export declare function getCargoPalette(isDark: boolean): CargoBoxPalette;
