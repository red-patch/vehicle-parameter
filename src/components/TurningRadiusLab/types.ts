import type {
  EnvelopeMode,
  TurningGeometryResult,
  TurningVehicleInput,
} from '../../utils/turningGeometry';
import type { FieldSourceMap, NominalRadiusType } from '../../utils/assetGeometryBridge';

export type TurningScenario = 'icr' | 'u_turn_180' | 'l_turn_90' | 'gb1589';

export interface TurningSlotConfig {
  id: string;
  role: 'primary' | 'competitor';
  color: string;
  visible: boolean;
  input: TurningVehicleInput;
  fieldSources: FieldSourceMap;
  nominalTurningRadiusM: number | null;
  nominalRadiusType: NominalRadiusType;
  nominalSteerWarning: string | null;
  missingRequired: string[];
  sourceAssetKey?: string;
}

export interface EvaluatedTurningSlot {
  slot: TurningSlotConfig;
  result: TurningGeometryResult;
}

export const PRIMARY_COLOR = '#10b981';
export const COMPETITOR_COLORS = ['#6366f1', '#ec4899', '#f97316'] as const;

export const SCENARIO_META: Record<
  TurningScenario,
  { label: string; shortLabel: string; defaultRoadWidthM: number; minWidthM: number; maxWidthM: number }
> = {
  icr: {
    label: '纯几何 ICR',
    shortLabel: '纯几何 ICR',
    defaultRoadWidthM: 7.0,
    minWidthM: 4.0,
    maxWidthM: 12.0,
  },
  u_turn_180: {
    label: '180° 双向车道掉头',
    shortLabel: '180° 掉头',
    defaultRoadWidthM: 7.5,
    minWidthM: 4.0,
    maxWidthM: 12.0,
  },
  l_turn_90: {
    label: '90° 园区/地库直角弯',
    shortLabel: '90° 直角弯',
    defaultRoadWidthM: 4.2,
    minWidthM: 2.0,
    maxWidthM: 8.0,
  },
  gb1589: {
    label: 'GB 1589 通道圆',
    shortLabel: 'GB 1589',
    defaultRoadWidthM: 7.2,
    minWidthM: 5.0,
    maxWidthM: 12.5,
  },
};

export type { EnvelopeMode };
