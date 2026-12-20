import { DEFAULT_LV_ACCESSORY_DEVICES } from './accessoryParser';
import type {
  BatteryRangeState,
  BrakingEnvParams,
  DutyScenario,
  DynamicsWorkspaceState,
  LoadViewState,
  RoadPreset,
  RoadPresetId,
  SizingTargets,
  VehiclePhysicsParams,
  VehiclePreset,
  VehiclePresetId,
} from '../types';

// ============================================================================
// 物理常量与数值计算参数
// ============================================================================

/** 标准重力加速度 (m/s^2) */
export const GRAVITY_MS2 = 9.81;

/** 标准海平面空气密度 (kg/m^3) */
export const AIR_DENSITY_KGM3 = 1.225;

/** 电机转速-功率-扭矩精确换算常数 30000 / pi */
export const MOTOR_POWER_TORQUE_CONST = 30000 / Math.PI;

/** 电机制动低速退电截止车速 (m/s) */
export const REGEN_CUTOFF_SPEED_MS = 1.0;

/** 加速数值积分速度步长 (m/s) */
export const ACCEL_INTEGRATION_DV_MS = 0.2;

/** 加速数值积分最小加速度阈值 (m/s^2) */
export const ACCEL_MIN_EPSILON_MS2 = 0.05;

/** 爬坡二分收敛容差 (rad) */
export const GRADE_BISECTION_TOL_RAD = 1e-5;

/** 爬坡二分最大迭代次数 */
export const GRADE_BISECTION_MAX_ITER = 60;

/** 爬坡二分物理角度上界 (tan(theta) = 1.0 => 100% 坡度 / 45 deg) */
export const GRADE_ANGLE_CAP_RAD = Math.atan(1.0);

/** 反向峰值功率求解硬上限 (kW) */
export const INVERSE_PEAK_POWER_HARD_CAP_KW = 4000;

/** 制动后轴 5% 防翘尾告警红线系数 */
export const STOPPIE_REAR_LOAD_MARGIN_RATIO = 0.05;

// ============================================================================
// 默认基线参数（城配标准 Robovan 2.5t）
// ============================================================================

export const DEFAULT_VEHICLE_PHYSICS: VehiclePhysicsParams = {
  curbWeightKg: 1450,
  payloadKg: 1050,
  wheelbaseMm: 2750,
  cgEmptyFromFrontMm: 1280,
  cgHeightEmptyMm: 560,
  payloadCgFromFrontMm: 1850,
  payloadCgHeightMm: 1050,
  driveType: 'RWD',
  motorPeakPowerKw: 75,
  motorRatedPowerKw: 38,
  motorPeakTorqueNm: 220,
  motorRatedTorqueNm: 110,
  motorMaxRpm: 10000,
  gearRatio: 10.5,
  drivetrainEfficiency: 0.92,
  wheelRadiusMm: 318,
  rotationalMassFactor: 1.05,
  rollingResistance: 0.012,
  dragCoeff: 0.42,
  frontalAreaM2: 2.85,
};

export const DEFAULT_BRAKING_ENV: BrakingEnvParams = {
  roadFrictionMu: 0.80,
  brakeNormalDecelMs2: 2.0,
  brakeAebDecelMs2: 6.5,
  brakeMrmDecelMs2: 3.8,
  brakeInitialSpeedKmh: 60,
  senseDelayMs: 150,
  actDelayMs: 80,
  pressureRiseMs: 180,
  downhillGradePct: 0,
  senseRangeM: 60,
  frontBrakeRatio: 0.65,
  brakeAllocationMode: 'ideal_ebd',
  brakeEnergyMode: 'mechanical_only',
  includeBrakeRollingResistance: false,
  maxRegenPowerKw: 35,
  regenTorqueRatio: 0.65,
  maxFrontBrakeTorqueNm: null,
  maxRearBrakeTorqueNm: null,
};

export const DEFAULT_LOAD_VIEW: LoadViewState = {
  loadMode: 'full',
  customLoadRatio: 0.5,
  compareDualEnvelope: false,
};

export const DEFAULT_SIZING_TARGETS: SizingTargets = {
  targetPeakGradePct: 20,
  targetPeakClimbSpeedKmh: 10,
  targetSustainedGradePct: 8,
  targetSustainedClimbSpeedKmh: 25,
  targetMaxSpeedKmh: 60,
  targetVmaxGradePct: 0,
  targetAccSpeedKmh: 30,
  targetAccTimeSec: 5.0,
  sizingBrakeMode: 'aeb',
};

export const DEFAULT_WORKSPACE_STATE: DynamicsWorkspaceState = {
  vehiclePhysics: DEFAULT_VEHICLE_PHYSICS,
  brakingEnv: DEFAULT_BRAKING_ENV,
  loadView: DEFAULT_LOAD_VIEW,
  sizingTargets: DEFAULT_SIZING_TARGETS,
};

// ============================================================================
// 4 套内置 L4 车型预设
// ============================================================================

export const VEHICLE_PRESETS: Record<VehiclePresetId, VehiclePreset> = {
  delivery_1t2: {
    id: 'delivery_1t2',
    name: '末端无人配送车（1.2t）',
    description: '社区/校园末端配送低速无人车，1.2t 满载',
    targetMaxSpeedKmh: 40,
    physics: {
      curbWeightKg: 720,
      payloadKg: 480,
      wheelbaseMm: 1850,
      cgEmptyFromFrontMm: 880,
      cgHeightEmptyMm: 480,
      payloadCgFromFrontMm: 1220,
      payloadCgHeightMm: 820,
      driveType: 'RWD',
      motorPeakPowerKw: 20,
      motorRatedPowerKw: 10,
      motorPeakTorqueNm: 95,
      motorRatedTorqueNm: 48,
      motorMaxRpm: 8000,
      gearRatio: 11.2,
      drivetrainEfficiency: 0.92,
      wheelRadiusMm: 265,
      rotationalMassFactor: 1.05,
      rollingResistance: 0.012,
      dragCoeff: 0.48,
      frontalAreaM2: 1.65,
    },
  },
  robovan_2t5: {
    id: 'robovan_2t5',
    name: '城配标准 Robovan（2.5t，默认）',
    description: '城市公开道路城配主力 Robovan，2.5t 满载',
    targetMaxSpeedKmh: 60,
    physics: { ...DEFAULT_VEHICLE_PHYSICS },
  },
  micro_truck_4t2: {
    id: 'micro_truck_4t2',
    name: '重载无人轻微卡（4.2t）',
    description: '大载重城配/干线接驳轻卡，4.2t 满载',
    targetMaxSpeedKmh: 75,
    physics: {
      curbWeightKg: 2250,
      payloadKg: 1950,
      wheelbaseMm: 3360,
      cgEmptyFromFrontMm: 1520,
      cgHeightEmptyMm: 680,
      payloadCgFromFrontMm: 2380,
      payloadCgHeightMm: 1320,
      driveType: 'RWD',
      motorPeakPowerKw: 115,
      motorRatedPowerKw: 60,
      motorPeakTorqueNm: 320,
      motorRatedTorqueNm: 165,
      motorMaxRpm: 10000,
      gearRatio: 11.8,
      drivetrainEfficiency: 0.92,
      wheelRadiusMm: 365,
      rotationalMassFactor: 1.05,
      rollingResistance: 0.012,
      dragCoeff: 0.55,
      frontalAreaM2: 3.90,
    },
  },
  sweeper_2t0: {
    id: 'sweeper_2t0',
    name: '园区无人清扫车（2.0t）',
    description: '园区/市政低速前驱清扫作业车，2.0t 满载',
    targetMaxSpeedKmh: 30,
    physics: {
      curbWeightKg: 1400,
      payloadKg: 600,
      wheelbaseMm: 2100,
      cgEmptyFromFrontMm: 980,
      cgHeightEmptyMm: 620,
      payloadCgFromFrontMm: 1450,
      payloadCgHeightMm: 1080,
      driveType: 'FWD',
      motorPeakPowerKw: 35,
      motorRatedPowerKw: 18,
      motorPeakTorqueNm: 140,
      motorRatedTorqueNm: 72,
      motorMaxRpm: 7500,
      gearRatio: 12.6,
      drivetrainEfficiency: 0.92,
      wheelRadiusMm: 285,
      rotationalMassFactor: 1.05,
      rollingResistance: 0.012,
      dragCoeff: 0.62,
      frontalAreaM2: 2.40,
    },
  },
};

// ============================================================================
// 4 套路面预设（联动切换 roadFrictionMu 与 rollingResistance）
// ============================================================================

export const ROAD_PRESETS: Record<RoadPresetId, RoadPreset> = {
  dry_asphalt: {
    id: 'dry_asphalt',
    name: '干沥青',
    roadFrictionMu: 0.85,
    rollingResistance: 0.012,
  },
  wet_asphalt: {
    id: 'wet_asphalt',
    name: '湿沥青',
    roadFrictionMu: 0.55,
    rollingResistance: 0.014,
  },
  wet_epoxy: {
    id: 'wet_epoxy',
    name: '地库湿环氧',
    roadFrictionMu: 0.35,
    rollingResistance: 0.010,
  },
  snow_ice: {
    id: 'snow_ice',
    name: '雨雪低附',
    roadFrictionMu: 0.20,
    rollingResistance: 0.020,
  },
};

// ============================================================================
// 电池选型与工况续航分析常量与内置预设
// ============================================================================

/** 下坡驱动轴电制动分配比例 β_regen */
export const DOWNHILL_REGEN_AXLE_SHARE = 0.90;

/** 平路启停往返回收率硬上限 */
export const REGEN_RECOVERY_RATIO_CAP = 0.60;

/** 工况时间占比总和容差 (%) */
export const WEIGHT_SUM_TOLERANCE_PCT = 0.01;

/** 开启质量耦合时无电池空车底盘质量下限比例 (m_glider >= 0.2 * m0) */
export const MIN_GLIDER_MASS_RATIO = 0.20;

/** 反向电池选型工具硬上限 (kWh) */
export const MAX_BATTERY_PACK_KWH = 2000;

/** 反向求解二分收敛容差 (kWh) */
export const REVERSE_SOLVER_TOL_KWH = 0.01;

/** 反向求解二分最大迭代次数 */
export const REVERSE_SOLVER_MAX_ITER = 60;

/** 凹函数黄金分割搜索最大迭代次数 */
export const GOLDEN_SECTION_MAX_ITER = 50;

/** 电池净功率零值判定阈值 (kW) */
export const POWER_ZERO_EPSILON_KW = 1e-6;

/** 4 套典型工况内置预设 */
export const DEFAULT_DUTY_SCENARIOS: DutyScenario[] = [
  {
    id: 'urban_delivery',
    name: '城市配送（常温）',
    dynamicFactor: 1.20,
    segments: [
      { id: 'ud-1', label: '怠速装卸', speedKmh: 0, gradePct: 0, timeSharePct: 20 },
      { id: 'ud-2', label: '拥堵路段', speedKmh: 15, gradePct: 0, timeSharePct: 25 },
      { id: 'ud-3', label: '城配主干', speedKmh: 35, gradePct: 0, timeSharePct: 40 },
      { id: 'ud-4', label: '快速路', speedKmh: 55, gradePct: 0, timeSharePct: 15 },
    ],
    hvHvacKw: 0,
    hvTmsKw: 0,
    hvWorkKw: 0,
    lvExtraWatts: 0,
    tempCapacityRatio: 1.0,
    regenPowerScale: 1.0,
    includeInMatrix: true,
  },
  {
    id: 'campus_l4',
    name: 'L4 园区/末端无人配送',
    dynamicFactor: 1.30,
    segments: [
      { id: 'cl-1', label: '站点等待', speedKmh: 0, gradePct: 0, timeSharePct: 25 },
      { id: 'cl-2', label: '园区低速', speedKmh: 12, gradePct: 0, timeSharePct: 40 },
      { id: 'cl-3', label: '支路巡航', speedKmh: 25, gradePct: 0, timeSharePct: 35 },
    ],
    hvHvacKw: 0,
    hvTmsKw: 0,
    hvWorkKw: 0,
    lvExtraWatts: 0,
    tempCapacityRatio: 1.0,
    regenPowerScale: 1.0,
    includeInMatrix: true,
  },
  {
    id: 'winter_harsh',
    name: '冬季严寒城配（保底）',
    dynamicFactor: 1.25,
    segments: [
      { id: 'wh-1', label: '怠速装卸', speedKmh: 0, gradePct: 0, timeSharePct: 20 },
      { id: 'wh-2', label: '拥堵路段', speedKmh: 15, gradePct: 0, timeSharePct: 25 },
      { id: 'wh-3', label: '城配主干', speedKmh: 35, gradePct: 0, timeSharePct: 40 },
      { id: 'wh-4', label: '快速路', speedKmh: 55, gradePct: 0, timeSharePct: 15 },
    ],
    hvHvacKw: 1.8,
    hvTmsKw: 0.7,
    hvWorkKw: 0,
    lvExtraWatts: 60,
    tempCapacityRatio: 0.80,
    regenPowerScale: 0.15,
    includeInMatrix: true,
  },
  {
    id: 'sweeper_ops',
    name: '园区清扫作业工况',
    dynamicFactor: 1.15,
    segments: [
      { id: 'so-1', label: '待机补水', speedKmh: 0, gradePct: 0, timeSharePct: 15 },
      { id: 'so-2', label: '清扫作业', speedKmh: 8, gradePct: 0, timeSharePct: 65 },
      { id: 'so-3', label: '转场行驶', speedKmh: 25, gradePct: 0, timeSharePct: 20 },
    ],
    hvHvacKw: 0,
    hvTmsKw: 0,
    hvWorkKw: 3.0,
    lvExtraWatts: 0,
    tempCapacityRatio: 1.0,
    regenPowerScale: 1.0,
    includeInMatrix: true,
  },
];

/** 车型预设切换时的电池电量覆写矩阵（仅更新基准/当前/候选档位，保留工况与附件） */
export const VEHICLE_PRESET_BATTERY_DEFAULTS: Record<
  VehiclePresetId,
  { referenceBatteryKwh: number; selectedPackKwh: number; candidatePacksKwh: number[] }
> = {
  delivery_1t2: {
    referenceBatteryKwh: 15,
    selectedPackKwh: 15,
    candidatePacksKwh: [10, 15, 20, 28],
  },
  robovan_2t5: {
    referenceBatteryKwh: 30,
    selectedPackKwh: 30,
    candidatePacksKwh: [20, 30, 42, 53],
  },
  micro_truck_4t2: {
    referenceBatteryKwh: 53,
    selectedPackKwh: 53,
    candidatePacksKwh: [42, 53, 66, 82, 100],
  },
  sweeper_2t0: {
    referenceBatteryKwh: 30,
    selectedPackKwh: 30,
    candidatePacksKwh: [20, 30, 42, 55],
  },
};

export function createDefaultBatteryRangeState(): BatteryRangeState {
  return {
    referenceBatteryKwh: 30,
    selectedPackKwh: 30,
    packEnergyDensityWhKg: 145,
    enableMassCoupling: true,
    usableSocRatio: 0.85,
    sohRatio: 1.0,
    candidatePacksKwh: [20, 30, 42, 53],
    motorInverterEfficiency: 0.88,
    batteryDischargeEfficiency: 0.97,
    dcdcEfficiency: 0.88,
    scenarios: DEFAULT_DUTY_SCENARIOS.map((sc) => ({
      ...sc,
      segments: sc.segments.map((seg) => ({ ...seg })),
    })),
    activeScenarioId: DEFAULT_DUTY_SCENARIOS[0].id,
    enableRegen: true,
    regenRecoveryRatio: 0.35,
    accessoryMode: 'summary',
    lvSummaryWatts: 782,
    lvDevices: DEFAULT_LV_ACCESSORY_DEVICES.map((d) => ({ ...d })),
    targetRangeKm: 120,
    targetHours: 8,
    useRangeTarget: true,
    useHoursTarget: true,
  };
}

export const DEFAULT_BATTERY_RANGE_STATE: BatteryRangeState = createDefaultBatteryRangeState();
