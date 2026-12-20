// ============================================================================
// L4 动力制动选型研究工作台 — 核心类型定义（四分组结构化参数与物理引擎契约）
// ============================================================================

export type DriveType = 'FWD' | 'RWD' | 'AWD';
export type BrakeAllocationMode = 'ideal_ebd' | 'fixed_ratio';
export type BrakeEnergyMode = 'mechanical_only' | 'regen_blended';
export type LoadMode = 'empty' | 'full' | 'custom';
export type TargetAccSpeedKmh = 30 | 50 | 80;
export type SizingBrakeMode = 'normal' | 'aeb' | 'mrm';
export type ParamSource = 'measured' | 'assumed' | 'override';
export type ClimbBottleneck = 'rpm' | 'adhesion' | 'torque' | 'power';

/** 1. 整车与电驱物理实体参数（20 项） */
export interface VehiclePhysicsParams {
  curbWeightKg: number;
  payloadKg: number;
  wheelbaseMm: number;
  cgEmptyFromFrontMm: number;
  cgHeightEmptyMm: number;
  payloadCgFromFrontMm: number;
  payloadCgHeightMm: number;
  driveType: DriveType;
  motorPeakPowerKw: number;
  motorRatedPowerKw: number;
  motorPeakTorqueNm: number;
  motorRatedTorqueNm: number;
  motorMaxRpm: number;
  gearRatio: number;
  drivetrainEfficiency: number;
  wheelRadiusMm: number;
  rotationalMassFactor: number;
  rollingResistance: number;
  dragCoeff: number;
  frontalAreaM2: number;
}

/** 2. 路面环境与 L4 全链路制动基准（18 项） */
export interface BrakingEnvParams {
  roadFrictionMu: number;
  brakeNormalDecelMs2: number;
  brakeAebDecelMs2: number;
  brakeMrmDecelMs2: number;
  brakeInitialSpeedKmh: number;
  senseDelayMs: number;
  actDelayMs: number;
  pressureRiseMs: number;
  downhillGradePct: number;
  senseRangeM: number;
  frontBrakeRatio: number;
  brakeAllocationMode: BrakeAllocationMode;
  brakeEnergyMode: BrakeEnergyMode;
  includeBrakeRollingResistance: boolean;
  maxRegenPowerKw: number;
  regenTorqueRatio: number;
  maxFrontBrakeTorqueNm: number | null;
  maxRearBrakeTorqueNm: number | null;
}

/** 3. 载重工况与双包络视图状态（3 项） */
export interface LoadViewState {
  loadMode: LoadMode;
  customLoadRatio: number;
  compareDualEnvelope: boolean;
}

/** 4. 反向指标选型目标（9 项） */
export interface SizingTargets {
  targetPeakGradePct: number;
  targetPeakClimbSpeedKmh: number;
  targetSustainedGradePct: number;
  targetSustainedClimbSpeedKmh: number;
  targetMaxSpeedKmh: number;
  targetVmaxGradePct: number;
  targetAccSpeedKmh: TargetAccSpeedKmh;
  targetAccTimeSec: number;
  sizingBrakeMode: SizingBrakeMode;
}

/** 工作台完整状态（4 项动力制动分组 + 电池与工况续航分组） */
export interface DynamicsWorkspaceState {
  vehiclePhysics: VehiclePhysicsParams;
  brakingEnv: BrakingEnvParams;
  loadView: LoadViewState;
  sizingTargets: SizingTargets;
  batteryRange?: BatteryRangeState;
}

export type BenchmarkParamKey = keyof VehiclePhysicsParams;

/** 资产库对标实车（按值持有，绝不反向写入资产库） */
export interface BenchmarkVehicle {
  id: string;
  displayName: string;
  sourceFileName: string;
  physics: VehiclePhysicsParams;
  sources: Record<BenchmarkParamKey, ParamSource>;
  measuredValues: Partial<Record<BenchmarkParamKey, number | string>>;
  /** 资产库受控属性「电量」(kWh)，只读提取 */
  batteryCapacityKwh?: number;
}

export type VehiclePresetId =
  | 'delivery_1t2'
  | 'robovan_2t5'
  | 'micro_truck_4t2'
  | 'sweeper_2t0';

export interface VehiclePreset {
  id: VehiclePresetId;
  name: string;
  description: string;
  targetMaxSpeedKmh: number;
  physics: VehiclePhysicsParams;
}

export type RoadPresetId = 'dry_asphalt' | 'wet_asphalt' | 'wet_epoxy' | 'snow_ice';

export interface RoadPreset {
  id: RoadPresetId;
  name: string;
  roadFrictionMu: number;
  rollingResistance: number;
}

// ----------------------------------------------------------------------------
// 两级全局物理不变量校验结果
// ----------------------------------------------------------------------------

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface PhysicsValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  effectivePhysics: VehiclePhysicsParams;
}

// ----------------------------------------------------------------------------
// 质量与合成质心（SI 单位）
// ----------------------------------------------------------------------------

export interface MassAndCgState {
  alpha: number;
  totalMassKg: number;
  wheelbaseM: number;
  aM: number;
  bM: number;
  hgM: number;
  frontAxleShare: number;
  rearAxleShare: number;
}

// ----------------------------------------------------------------------------
// 纵向驱动、爬坡与加速计算结果
// ----------------------------------------------------------------------------

export interface GradePointResult {
  speedKmh: number;
  gradePct: number;
  gradeAngleRad: number;
  driveForceN: number;
  adhesionLimitN: number;
  resistForceN: number;
  bottleneck: ClimbBottleneck;
  clamped: boolean;
  wheelieWarning: boolean;
}

export interface AccelCurvePoint {
  speedKmh: number;
  accelMs2: number;
  accelMotorMs2: number;
  accelAdhesionMs2: number;
  accelTipMs2: number;
  timeSec: number | null;
  distanceM: number | null;
}

export interface AccelTargetResult {
  targetSpeedKmh: number;
  reachable: boolean;
  timeSec: number | null;
  distanceM: number | null;
  vMaxAchievedKmh: number;
}

export interface LongitudinalEnvelopeResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  massState: MassAndCgState | null;
  vBasePeakKmh: number;
  vBaseRatedKmh: number;
  vMaxRpmKmh: number;
  maxSpeedFlatPeakKmh: number;
  maxSpeedFlatRatedKmh: number;
  lowSpeedAdhesionGradePct: number;
  maxPeakGrade: GradePointResult | null;
  maxRatedGrade: GradePointResult | null;
  peakCurve: GradePointResult[];
  ratedCurve: GradePointResult[];
  accel30: AccelTargetResult;
  accel50: AccelTargetResult;
  accel80: AccelTargetResult;
  accelCurve: AccelCurvePoint[];
}

// ----------------------------------------------------------------------------
// L4 全链路制动计算结果
// ----------------------------------------------------------------------------

export type BrakingStatus = 'ok' | 'runaway';

export interface BrakingModeResult {
  mode: SizingBrakeMode;
  status: BrakingStatus;
  requestedDecelMs2: number;
  actualNetDecelMs2: number;
  maxPossibleNetDecelMs2: number;
  zBrk: number;
  zTip: number;
  aRollMs2: number;
  aCoastMs2: number;
  aBrkMs2: number;
  v0Ms: number;
  v1Ms: number;
  v2Ms: number;
  sSysM: number;
  sRiseM: number;
  sFullM: number;
  stopDistanceM: number | null;
  stopTimeSec: number | null;
  safetyMarginM: number | null;
  frontAxleLoadN: number;
  rearAxleLoadN: number;
  frontBrakeTorqueNm: number;
  rearBrakeTorqueNm: number;
  idealFrontRatio: number;
  rearLockupFirst: boolean;
  stoppieWarning: boolean;
  peakBrakePowerKw: number;
  totalFrictionHeatKj: number;
  regenEnergyKj: number;
  regenSharePct: number;
}

export interface BrakingCurvePoint {
  speedKmh: number;
  normalStopM: number | null;
  aebStopM: number | null;
  mrmStopM: number | null;
  aebSysM: number;
  aebRiseM: number;
  aebFullM: number;
}

export interface BrakingAnalysisResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  massState: MassAndCgState | null;
  modes: Record<SizingBrakeMode, BrakingModeResult> | null;
  curve: BrakingCurvePoint[];
  vSafeByMode: Record<SizingBrakeMode, number>;
}

// ----------------------------------------------------------------------------
// 反向指标选型求解结果
// ----------------------------------------------------------------------------

export type InverseInfeasibleReason =
  | 'invalid_input'
  | 'adhesion_insufficient'
  | 'infeasible_torque_or_adhesion'
  | 'stoppie_infeasible';

export interface InverseApplyPatch {
  gearRatio: number;
  motorPeakTorqueNm: number;
  motorRatedPowerKw: number;
  motorPeakPowerKw: number;
  motorRatedTorqueNm: number;
}

export interface InverseSizingResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  envelopeAlphas: number[];
  iGearMax: number;
  iGearMinCurrentMotor: number;
  iGearEff: number;
  gearWindowEmpty: boolean;
  tPeakMinNm: number;
  tRatedMinNm: number;
  tEffNm: number;
  pRatedMinKw: number;
  pPeakMinKw: number | null;
  driveFeasible: boolean;
  brakingFeasible: boolean;
  stoppieInfeasible: boolean;
  infeasibleReasons: InverseInfeasibleReason[];
  muMin: number | null;
  frontBrakeTorqueMinNm: number | null;
  rearBrakeTorqueMinNm: number | null;
  vSafeKmh: number;
  canApplyPatch: boolean;
  applyPatch: InverseApplyPatch | null;
}

// ----------------------------------------------------------------------------
// 二维可行域 / 敏感性网格
// ----------------------------------------------------------------------------

export type SensitivityAxisKey =
  | 'totalMassKg'
  | 'motorPeakTorqueNm'
  | 'motorPeakPowerKw'
  | 'gearRatio'
  | 'motorMaxRpm'
  | 'brakeAebDecelMs2';

export type SensitivityPresetId =
  | 'mass_vs_torque'
  | 'power_vs_torque'
  | 'gear_vs_rpm'
  | 'mass_vs_aeb';

export type SensitivityCellStatus =
  | 'ok'
  | 'grade'
  | 'vmax'
  | 'brake'
  | 'adhesion'
  | 'invalid';

export interface SensitivityAxisRange {
  key: SensitivityAxisKey;
  label: string;
  unit: string;
  min: number;
  max: number;
}

export interface SensitivityCell {
  xi: number;
  yi: number;
  xVal: number;
  yVal: number;
  feasible: boolean;
  status: SensitivityCellStatus;
}

export interface SensitivityGridResult {
  xAxis: SensitivityAxisRange;
  yAxis: SensitivityAxisRange;
  resolution: number;
  xValues: number[];
  yValues: number[];
  cells: SensitivityCell[];
  currentX: number;
  currentY: number;
  feasibleCount: number;
  feasibleRatio: number;
  computeTimeMs: number;
}

// ----------------------------------------------------------------------------
// 电池选型与工况续航分析（Battery & Range Selection）
// ----------------------------------------------------------------------------

export type AccessoryMode = 'summary' | 'detail';
export type LvWorkType = 'continuous' | 'intermittent';

export interface DutySegment {
  id: string;
  label: string;
  speedKmh: number;
  gradePct: number;
  timeSharePct: number;
}

export interface DutyScenario {
  id: string;
  name: string;
  dynamicFactor: number;
  segments: DutySegment[];
  hvHvacKw: number;
  hvTmsKw: number;
  hvWorkKw: number;
  lvExtraWatts: number;
  tempCapacityRatio: number;
  regenPowerScale: number;
  includeInMatrix: boolean;
}

export interface LvAccessoryDevice {
  id: string;
  name: string;
  subCategory?: string;
  workType: LvWorkType;
  ratedWatts: number;
  dutyCycle: number;
  enabled: boolean;
}

/** 电池与续航工作台状态（21 项字段） */
export interface BatteryRangeState {
  // 1. 电池与质量耦合（7 项）
  referenceBatteryKwh: number;
  selectedPackKwh: number;
  packEnergyDensityWhKg: number;
  enableMassCoupling: boolean;
  usableSocRatio: number;
  sohRatio: number;
  candidatePacksKwh: number[];

  // 2. 效率链路（3 项，η_t 复用 vehiclePhysics.drivetrainEfficiency）
  motorInverterEfficiency: number;
  batteryDischargeEfficiency: number;
  dcdcEfficiency: number;

  // 3. 工况与再生（4 项，P_chg,max 复用 brakingEnv.maxRegenPowerKw）
  scenarios: DutyScenario[];
  activeScenarioId: string;
  enableRegen: boolean;
  regenRecoveryRatio: number;

  // 4. 附件底表（3 项）
  accessoryMode: AccessoryMode;
  lvSummaryWatts: number;
  lvDevices: LvAccessoryDevice[];

  // 5. 反向选型目标（4 项）
  targetRangeKm: number;
  targetHours: number;
  useRangeTarget: boolean;
  useHoursTarget: boolean;
}

export interface BatteryRangeValidationIssue extends ValidationIssue {
  code?: string;
}

/** 六维严格守恒能耗拆解（前 6 项之和严格等于 totalKw） */
export interface EnergyBreakdown {
  rollingKw: number;
  aeroKw: number;
  gradeAndDynamicKw: number;
  driveAndBatteryLossKw: number;
  lvAccessoryKw: number;
  hvAccessoryKw: number;
  totalKw: number;
  /** 未被电制动回收的轮端机械摩擦制动耗散参考功率（不计入六维电池口径总和） */
  mechBrakeDissipationKw: number;
}

export type ForwardRangeStatus = 'ok' | 'invalid' | 'net_regenerative' | 'zero_power';

export interface ForwardRangeResult {
  valid: boolean;
  status: ForwardRangeStatus;
  errors: BatteryRangeValidationIssue[];
  warnings: BatteryRangeValidationIssue[];
  effectiveMassKg: number;
  deltaMassKg: number;
  gvwExceeded: boolean;
  overweightKg: number;
  avgSpeedKmh: number;
  usableKwh: number;
  avgTotalPowerKw: number;
  rangeKm: number | null;
  hours: number | null;
  kwhPer100Km: number | null;
  accessorySharePct: number;
  breakdown: EnergyBreakdown;
  segmentDistanceSharesPct: number[];
}

export type ReverseSizingStatus =
  | 'ok'
  | 'invalid'
  | 'no_target'
  | 'infeasible_zero_speed'
  | 'net_regenerative'
  | 'zero_power'
  | 'mass_spiral_infeasible'
  | 'exceeds_max_pack_limit';

export type BindingConstraint = 'range' | 'hours' | 'both';

export interface ReverseSizingResult {
  valid: boolean;
  status: ReverseSizingStatus;
  errors: BatteryRangeValidationIssue[];
  warnings: BatteryRangeValidationIssue[];
  bindingConstraint: BindingConstraint | null;
  requiredHours: number;
  minNominalKwh: number | null;
  minUsableKwh: number | null;
  recommendedPackKwh: number | null;
  rangeMarginKm: number | null;
  hoursMarginH: number | null;
  gvwExceeded: boolean;
  overweightKg: number;
  loadBasisLabel: string;
}

export interface BatteryRangeMatrixCell {
  scenarioId: string;
  packKwh: number;
  loadAlpha: number;
  forward: ForwardRangeResult;
  meetsTarget: boolean | null;
}

export interface BatteryRangeCurvePoint {
  packKwh: number;
  coupledRangeKm: number | null;
  coupledHours: number | null;
  uncoupledRangeKm: number | null;
  uncoupledHours: number | null;
}

export interface AccessoryParseResult {
  valid: boolean;
  sheetName: string | null;
  devices: LvAccessoryDevice[];
  totalContinuousWatts: number;
  totalRatedWatts: number;
  warnings: string[];
  errors: string[];
}
