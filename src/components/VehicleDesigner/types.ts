// 整车设计器 2.0 参数：L4 无人车全栈概念设计参数与五大耦合派生指标类型。
// 保留既有几何字段名，确保老存档与既有解析器 100% 兼容。

import type { SensorKitConfig } from './sensorKit/types';

export type BodyType = 'logistics' | 'cold_chain' | 'sweeper' | 'retail' | 'patrol';
export type RegulationProfileId = 'non_motor' | 'urban_road' | 'gb1589' | 'custom';
export type CargoUnitId = 'cage' | 'tote' | 'eu_pallet' | 'cn_pallet' | 'cold_box';
export type ChassisLockMode = 'lockLength' | 'lockOverhangs';
export type VolumeSolveAxis = 'length' | 'height' | 'width';
export type DesignerDomain = 'geometry' | 'powertrain' | 'dynamics' | 'perception' | 'cargo';
export type DesignerView = 'side' | 'top' | 'front' | '3d';

export interface VehicleParams {
  // === 1. 策略与业务形态 ===
  bodyType: BodyType;
  regulationProfile: RegulationProfileId;
  cargoUnitType: CargoUnitId;
  chassisLockMode: ChassisLockMode;
  lockEnvelope: boolean;
  volumeSolveAxis: VolumeSolveAxis;
  customRegMaxLength: number;
  customRegMaxWidth: number;
  customRegMaxHeight: number;
  customRegMaxSpeed: number;
  customRegMaxTurnRadius: number;
  customRegMaxGvw: number;

  // === 2. 几何与包装输入 ===
  chassisLength: number;
  overallLength: number;
  overallWidth: number;
  overallHeight: number;
  sensorTopHeight: number;
  frontModuleLength: number;
  wheelbase: number;
  trackWidth: number;
  wheelRadius: number;
  chassisGroundClearance: number;
  platformHeight: number;
  chassisOverhangFront: number;
  chassisWidth: number;
  tireSpec: string;
  cargoLength: number;
  cargoWidth: number;
  cargoWallThickness: number;
  frontMinGroundClearance: number;
  rearMinGroundClearance: number;
  cargoGap: number;

  // 姿态角（双向驱动）
  approachAngle: number;
  departureAngle: number;

  // === 3. 三电、质量与续航输入 ===
  batteryKwh: number;
  batteryEnergyDensity: number; // Wh/kg (Pack 级)
  payloadKg: number;
  autonomousPowerW: number; // 域控 + 传感器持续功耗
  auxPowerW: number; // 上装功耗（冷机/风机/照明等）
  cruiseSpeedKmh: number;
  dragCoeff: number;
  rollingResistance: number;
  drivetrainEfficiency: number;
  usableSocRatio: number;
  chassisMassOverrideKg?: number | null;

  // === 4. 机动与动力输入 ===
  maxSteerAngleDeg: number;
  isFourWheelSteer: boolean;
  motorPeakPowerKw: number;
  motorPeakTorqueNm: number;
  gearRatio: number;
  targetMaxSpeedKmh: number;

  // === 5. L4 感知布置输入 ===
  lidarSetbackMm: number;
  lidarVfovDownDeg: number;
  hasFrontBlindLidar: boolean;
  /** 厂商无关通用多传感器套件（存在时为唯一事实来源 SSOT） */
  sensorKit?: SensorKitConfig;

  // === 6. 派生字段（由 deriveParams 计算） ===
  cargoHeight: number;
  frontModuleHeight: number;
  chassisOverhangRear: number;
  cargoRearOverhang: number;
  innerCargoLength: number;
  innerCargoWidth: number;
  innerCargoHeight: number;
  innerCargoVolume: number;
  actualOverallLength: number;
  tireWidth: number;
  breakoverAngle: number;

  // 可选：前视兼容字段
  frontModuleWidth?: number;
  chassisHeight?: number;
}

export interface DerivedMetrics {
  // 几何衍生
  tireWidth: number;
  effectiveRearOverhang: number;
  breakoverAngle: number;
  minPlatformHeightByWheel: number;
  minPlatformHeightByBattery: number;
  wheelbaseTrackRatio: number;
  widthOverhangMm: number;

  // 质量与轴荷
  batteryMassKg: number;
  batteryPackThicknessMm: number;
  chassisMassKg: number;
  bodyMassKg: number;
  sensorKitMassKg: number;
  curbWeightKg: number;
  gvwKg: number;
  frontAxleLoadRatio: number;
  rearAxleLoadRatio: number;
  cgHeightMm: number;
  cgXFromFrontAxleMm: number;

  // 三电与续航
  frontalAreaM2: number;
  drivePowerKw: number;
  totalPowerKw: number;
  energyPer100Km: number;
  estimatedRangeKm: number;
  operatingHours: number;
  autonomousEnergySharePct: number;

  // 机动与动力
  turningRadiusCenterM: number;
  /** 外前轮中心最小转弯半径 R_fo (Curb-to-Curb) */
  turningRadiusWheelOuterM: number;
  /** 车身外廓最大扫掠半径 R_body,out (Wall-to-Wall) */
  turningRadiusBodyOuterM: number;
  /** @deprecated 请优先使用 turningRadiusBodyOuterM（外廓）或 turningRadiusWheelOuterM（轮心） */
  turningRadiusOuterM: number;
  turningRadiusInnerM: number;
  uTurnCorridorM: number;
  maxGradePct: number;
  theoreticalMaxSpeedKmh: number;
  staticStabilityFactor: number;

  // L4 感知盲区
  lidarHeightMm: number;
  hoodBlockAngleDeg: number;
  effectiveDownAngleDeg: number;
  frontBlindSpotM: number;
  rearLidarBlocked: boolean;
  rearBlockedAngleDeg: number;

  // 装载与效率
  packingCols: number;
  packingRows: number;
  packingLayers: number;
  packingTotal: number;
  packingUtilizationPct: number;
  packingRotated: boolean;
  unitDimsMm: [number, number, number];
}

export interface LinkageDelta {
  key: string;
  label: string;
  prev: number | string;
  next: number | string;
  unit?: string;
  reason: string;
  isDerived?: boolean;
}

export interface HealthIssue {
  id: string;
  severity: 'error' | 'warning';
  category: 'geometry' | 'powertrain' | 'dynamics' | 'perception' | 'regulation';
  title: string;
  detail: string;
  targetKey: keyof VehicleParams;
  domain: DesignerDomain;
  quickFix?: {
    label: string;
    patch: Partial<VehicleParams>;
  };
}

export interface CanvasOverlays {
  dimensions: boolean;
  perception: boolean;
  turning: boolean;
  packing: boolean;
  battery: boolean;
}

export interface SavedConfig {
  id: number;
  name: string;
  timestamp: string;
  params: VehicleParams;
}

export interface VehiclePreset {
  id: string;
  name: string;
  subtitle: string;
  bodyType: BodyType;
  params: VehicleParams;
}
