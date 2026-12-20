import { sumLvDevicesContinuousWatts } from './accessoryParser';
import {
  AIR_DENSITY_KGM3,
  DOWNHILL_REGEN_AXLE_SHARE,
  GOLDEN_SECTION_MAX_ITER,
  GRAVITY_MS2,
  MAX_BATTERY_PACK_KWH,
  MIN_GLIDER_MASS_RATIO,
  POWER_ZERO_EPSILON_KW,
  REGEN_CUTOFF_SPEED_MS,
  REGEN_RECOVERY_RATIO_CAP,
  REVERSE_SOLVER_MAX_ITER,
  REVERSE_SOLVER_TOL_KWH,
  WEIGHT_SUM_TOLERANCE_PCT,
} from './constants';
import { clamp, gradePctToTrig, resolveEnvelopeAlphas, resolveLoadAlpha } from './longitudinalModel';
import type {
  BatteryRangeCurvePoint,
  BatteryRangeMatrixCell,
  BatteryRangeState,
  BatteryRangeValidationIssue,
  BindingConstraint,
  BrakingEnvParams,
  DutyScenario,
  DutySegment,
  EnergyBreakdown,
  ForwardRangeResult,
  LoadViewState,
  ReverseSizingResult,
  VehiclePhysicsParams,
} from '../types';

// ============================================================================
// 电池选型与工况续航分析 — 纯函数物理能耗与反向选型引擎（SI 单位制）
// ============================================================================

const ZERO_BREAKDOWN: EnergyBreakdown = {
  rollingKw: 0,
  aeroKw: 0,
  gradeAndDynamicKw: 0,
  driveAndBatteryLossKw: 0,
  lvAccessoryKw: 0,
  hvAccessoryKw: 0,
  totalKw: 0,
  mechBrakeDissipationKw: 0,
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 一键归一化分段占比到 100%：
 * - 当 W_sum <= 0 时原样返回（UI 侧按钮禁用）；
 * - 否则保留两位小数，并将舍入尾差补至占比最大的分段，确保 |Σ w'_i - 100| < 1e-6。
 */
export function normalizeSegmentWeights(segments: DutySegment[]): DutySegment[] {
  if (segments.length === 0) return [];
  const weights = segments.map((s) =>
    Number.isFinite(s.timeSharePct) && s.timeSharePct > 0 ? s.timeSharePct : 0,
  );
  const sum = weights.reduce((acc, w) => acc + w, 0);
  if (sum <= 0) {
    return segments.map((s) => ({ ...s }));
  }

  let maxIdx = 0;
  for (let i = 1; i < weights.length; i++) {
    if (weights[i] > weights[maxIdx]) {
      maxIdx = i;
    }
  }

  const rounded = weights.map((w) => round2((100 * w) / sum));
  const roundedSum = rounded.reduce((acc, w) => acc + w, 0);
  const residual = round2(100 - roundedSum);
  rounded[maxIdx] = round2(Math.max(0, rounded[maxIdx] + residual));

  return segments.map((seg, idx) => ({
    ...seg,
    timeSharePct: rounded[idx],
  }));
}

/** 规范化候选电量档位：过滤 <= 0，去重升序，最多 6 档，空数组回退 [fallbackKwh] */
export function sanitizeCandidatePacks(candidatePacksKwh: number[], fallbackKwh: number): number[] {
  const valid = candidatePacksKwh.filter((v) => Number.isFinite(v) && v > 0);
  const sorted = [...valid].sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const val of sorted) {
    if (!deduped.some((existing) => Math.abs(existing - val) < 1e-6)) {
      deduped.push(val);
    }
    if (deduped.length >= 6) break;
  }
  if (deduped.length > 0) return deduped;
  return [Number.isFinite(fallbackKwh) && fallbackKwh > 0 ? fallbackKwh : 30];
}

/** 计算当前工况下低压附件总功率（W，叠加 scenario.lvExtraWatts） */
export function computeLvAccessoryPowerWatts(
  batteryRange: BatteryRangeState,
  scenario: DutyScenario,
): number {
  const baseW =
    batteryRange.accessoryMode === 'detail'
      ? sumLvDevicesContinuousWatts(batteryRange.lvDevices)
      : Math.max(0, Number.isFinite(batteryRange.lvSummaryWatts) ? batteryRange.lvSummaryWatts : 0);
  const extraW = Math.max(0, Number.isFinite(scenario.lvExtraWatts) ? scenario.lvExtraWatts : 0);
  return baseW + extraW;
}

/** 计算当前工况下高压附件母线总功率（kW） */
export function computeHvAccessoryPowerKw(scenario: DutyScenario): number {
  const hvac = Math.max(0, Number.isFinite(scenario.hvHvacKw) ? scenario.hvHvacKw : 0);
  const tms = Math.max(0, Number.isFinite(scenario.hvTmsKw) ? scenario.hvTmsKw : 0);
  const work = Math.max(0, Number.isFinite(scenario.hvWorkKw) ? scenario.hvWorkKw : 0);
  return hvac + tms + work;
}

interface ValidatedRangeContext {
  valid: boolean;
  errors: BatteryRangeValidationIssue[];
  warnings: BatteryRangeValidationIssue[];
  weightSum: number;
  effectiveRegenRatio: number;
  packUsableRatio: number;
}

/** 两级全局不变量校验契约（§3.5） */
export function validateBatteryRangeInputs(
  physics: VehiclePhysicsParams,
  batteryRange: BatteryRangeState,
  scenario: DutyScenario | undefined,
  alpha: number,
): ValidatedRangeContext {
  const errors: BatteryRangeValidationIssue[] = [];
  const warnings: BatteryRangeValidationIssue[] = [];

  if (!Number.isFinite(physics.curbWeightKg) || physics.curbWeightKg <= 0) {
    errors.push({ field: 'curbWeightKg', message: '整备质量必须大于 0' });
  }
  if (!Number.isFinite(physics.payloadKg) || physics.payloadKg < 0) {
    errors.push({ field: 'payloadKg', message: '额定载重必须大于等于 0' });
  }
  if (!Number.isFinite(alpha) || alpha < 0) {
    errors.push({ field: 'customLoadRatio', message: '载重系数必须为非负有限数值' });
  }
  if (
    !Number.isFinite(physics.drivetrainEfficiency) ||
    physics.drivetrainEfficiency <= 0 ||
    physics.drivetrainEfficiency > 1
  ) {
    errors.push({ field: 'drivetrainEfficiency', message: '传动总效率 ηt 必须在 (0, 1] 范围内' });
  }
  if (
    !Number.isFinite(batteryRange.motorInverterEfficiency) ||
    batteryRange.motorInverterEfficiency <= 0 ||
    batteryRange.motorInverterEfficiency > 1
  ) {
    errors.push({
      field: 'motorInverterEfficiency',
      message: '电机+电控综合效率 ηm 必须在 (0, 1] 范围内',
    });
  }
  if (
    !Number.isFinite(batteryRange.batteryDischargeEfficiency) ||
    batteryRange.batteryDischargeEfficiency <= 0 ||
    batteryRange.batteryDischargeEfficiency > 1
  ) {
    errors.push({
      field: 'batteryDischargeEfficiency',
      message: '电池充放电内阻效率 ηbat 必须在 (0, 1] 范围内',
    });
  }
  if (
    !Number.isFinite(batteryRange.dcdcEfficiency) ||
    batteryRange.dcdcEfficiency <= 0 ||
    batteryRange.dcdcEfficiency > 1
  ) {
    errors.push({ field: 'dcdcEfficiency', message: 'DC/DC 转换效率必须在 (0, 1] 范围内' });
  }
  if (
    !Number.isFinite(batteryRange.usableSocRatio) ||
    batteryRange.usableSocRatio <= 0 ||
    batteryRange.usableSocRatio > 1
  ) {
    errors.push({ field: 'usableSocRatio', message: '可用 SOC 窗口比例必须在 (0, 1] 范围内' });
  }
  if (
    !Number.isFinite(batteryRange.sohRatio) ||
    batteryRange.sohRatio <= 0 ||
    batteryRange.sohRatio > 1
  ) {
    errors.push({ field: 'sohRatio', message: '电池寿命状态 SOH 必须在 (0, 1] 范围内' });
  }
  if (!Number.isFinite(batteryRange.packEnergyDensityWhKg) || batteryRange.packEnergyDensityWhKg <= 0) {
    errors.push({ field: 'packEnergyDensityWhKg', message: '成组能量密度必须大于 0' });
  }
  if (!Number.isFinite(batteryRange.referenceBatteryKwh) || batteryRange.referenceBatteryKwh < 0) {
    errors.push({ field: 'referenceBatteryKwh', message: '基准电量必须为非负数值' });
  }

  // 无电池底盘质量前置不变量（开启质量耦合时必检）
  if (
    batteryRange.enableMassCoupling &&
    Number.isFinite(physics.curbWeightKg) &&
    physics.curbWeightKg > 0 &&
    Number.isFinite(batteryRange.packEnergyDensityWhKg) &&
    batteryRange.packEnergyDensityWhKg > 0 &&
    Number.isFinite(batteryRange.referenceBatteryKwh)
  ) {
    const refBatteryMassKg =
      (batteryRange.referenceBatteryKwh * 1000) / batteryRange.packEnergyDensityWhKg;
    const gliderMassKg = physics.curbWeightKg - refBatteryMassKg;
    if (gliderMassKg < MIN_GLIDER_MASS_RATIO * physics.curbWeightKg) {
      errors.push({
        field: 'referenceBatteryKwh',
        code: 'INVALID_GLIDER_MASS',
        message: `无电池空车底盘质量（${gliderMassKg.toFixed(0)} kg）低于整备质量的 20%，请核对基准电量或能量密度`,
      });
    }
  }

  let weightSum = 0;
  if (!scenario || batteryRange.scenarios.length === 0) {
    errors.push({ field: 'scenarios', message: '至少需要配置 1 套运行工况' });
  } else {
    if (
      !Number.isFinite(scenario.tempCapacityRatio) ||
      scenario.tempCapacityRatio <= 0 ||
      scenario.tempCapacityRatio > 1
    ) {
      errors.push({
        field: 'tempCapacityRatio',
        message: '工况低温容量保持率必须在 (0, 1] 范围内',
      });
    }
    if (!Number.isFinite(scenario.dynamicFactor) || scenario.dynamicFactor < 1) {
      errors.push({
        field: 'dynamicFactor',
        message: '动态修正系数 k_dyn 必须大于等于 1.0',
      });
    }
    if (!scenario.segments || scenario.segments.length === 0) {
      errors.push({ field: 'segments', message: '工况至少需要包含 1 个速度分段' });
    } else {
      for (let i = 0; i < scenario.segments.length; i++) {
        const seg = scenario.segments[i];
        if (!Number.isFinite(seg.speedKmh) || seg.speedKmh < 0) {
          errors.push({ field: `segments[${i}].speedKmh`, message: `第 ${i + 1} 段车速不能为负` });
        }
        if (!Number.isFinite(seg.gradePct) || seg.gradePct < -40 || seg.gradePct > 40) {
          errors.push({
            field: `segments[${i}].gradePct`,
            message: `第 ${i + 1} 段坡度必须在 [-40%, 40%] 范围内`,
          });
        }
        if (!Number.isFinite(seg.timeSharePct) || seg.timeSharePct < 0) {
          errors.push({
            field: `segments[${i}].timeSharePct`,
            message: `第 ${i + 1} 段占比不能为负`,
          });
        } else {
          weightSum += seg.timeSharePct;
        }
      }
      if (Math.abs(weightSum - 100) > WEIGHT_SUM_TOLERANCE_PCT) {
        errors.push({
          field: 'segments',
          code: 'WEIGHT_SUM_INVALID',
          message: `工况时间占比总和为 ${weightSum.toFixed(2)}%，需等于 100%（容差 ±0.01%）`,
        });
      }
    }
  }

  // 二级软不变量：启停往返回收率受热力学上界约束
  const etaT = clamp(physics.drivetrainEfficiency || 0.92, 1e-6, 1);
  const etaM = clamp(batteryRange.motorInverterEfficiency || 0.88, 1e-6, 1);
  const etaBat = clamp(batteryRange.batteryDischargeEfficiency || 0.97, 1e-6, 1);
  const thermoCap = Math.min(REGEN_RECOVERY_RATIO_CAP, (etaT * etaM * etaBat) ** 2);

  let effectiveRegenRatio = 0;
  if (batteryRange.enableRegen) {
    const rawRegen = Number.isFinite(batteryRange.regenRecoveryRatio)
      ? Math.max(0, batteryRange.regenRecoveryRatio)
      : 0;
    if (rawRegen > thermoCap + 1e-9) {
      effectiveRegenRatio = thermoCap;
      warnings.push({
        field: 'regenRecoveryRatio',
        message: `启停往返回收率超出热力学上界（${(thermoCap * 100).toFixed(1)}%），计算层已自动钳制`,
      });
    } else {
      effectiveRegenRatio = rawRegen;
    }
  }

  const packUsableRatio =
    (batteryRange.usableSocRatio || 0) *
    (batteryRange.sohRatio || 0) *
    (scenario?.tempCapacityRatio || 0);

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    weightSum,
    effectiveRegenRatio,
    packUsableRatio,
  };
}

interface PowerEvalResult {
  deltaMassKg: number;
  effectiveMassKg: number;
  gvwExceeded: boolean;
  overweightKg: number;
  avgSpeedKmh: number;
  avgTotalPowerKw: number;
  breakdown: EnergyBreakdown;
  segmentDistanceSharesPct: number[];
}

/** 内部核心单点功率与六维严格守恒拆解求值（假定输入已通过 validateBatteryRangeInputs） */
function evaluateScenarioAtPackKwh(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  batteryRange: BatteryRangeState,
  scenario: DutyScenario,
  alpha: number,
  packKwh: number,
  weightSum: number,
  effectiveRegenRatio: number,
): PowerEvalResult {
  const mBase = physics.curbWeightKg + alpha * physics.payloadKg;
  const deltaMassKg = batteryRange.enableMassCoupling
    ? ((packKwh - batteryRange.referenceBatteryKwh) * 1000) / batteryRange.packEnergyDensityWhKg
    : 0;
  const effectiveMassKg = mBase + deltaMassKg;
  const gvwExceeded = deltaMassKg > 1e-9;
  const overweightKg = gvwExceeded ? deltaMassKg : 0;

  const etaT = physics.drivetrainEfficiency;
  const etaM = batteryRange.motorInverterEfficiency;
  const etaBat = batteryRange.batteryDischargeEfficiency;
  const etaDcdc = batteryRange.dcdcEfficiency;
  const kDyn = scenario.dynamicFactor;

  const pLvBusKw = computeLvAccessoryPowerWatts(batteryRange, scenario) / 1000 / etaDcdc;
  const pHvBusKw = computeHvAccessoryPowerKw(scenario);
  const maxRegenChgKw =
    Math.max(0, Number.isFinite(brakingEnv.maxRegenPowerKw) ? brakingEnv.maxRegenPowerKw : 0) *
    clamp(Number.isFinite(scenario.regenPowerScale) ? scenario.regenPowerScale : 1, 0, 1);

  const normalizedWeights = scenario.segments.map((seg) => seg.timeSharePct / weightSum);
  let avgSpeedKmh = 0;
  for (let i = 0; i < scenario.segments.length; i++) {
    avgSpeedKmh += normalizedWeights[i] * scenario.segments[i].speedKmh;
  }

  const segmentDistanceSharesPct = scenario.segments.map((seg, i) =>
    avgSpeedKmh > 0 ? ((normalizedWeights[i] * seg.speedKmh) / avgSpeedKmh) * 100 : 0,
  );

  let p1Sum = 0;
  let p2Sum = 0;
  let p3Sum = 0;
  let p4Sum = 0;
  let p5Sum = 0;
  let p6Sum = 0;
  let mechBrakeSum = 0;
  let avgTotalPowerKw = 0;

  for (let i = 0; i < scenario.segments.length; i++) {
    const seg = scenario.segments[i];
    const w = normalizedWeights[i];
    const u = seg.speedKmh / 3.6;
    const { sinTheta, cosTheta } = gradePctToTrig(seg.gradePct);

    const pRoll =
      u > 0 ? (effectiveMassKg * GRAVITY_MS2 * physics.rollingResistance * cosTheta * u) / 1000 : 0;
    const pAero =
      u > 0 ? (0.5 * AIR_DENSITY_KGM3 * physics.dragCoeff * physics.frontalAreaM2 * u * u * u) / 1000 : 0;
    const pGrade = u > 0 ? (effectiveMassKg * GRAVITY_MS2 * sinTheta * u) / 1000 : 0;

    // 仅对平路稳态行驶阻力施加动态启停修正，不放大重力爬坡势能
    const dPDyn = (pRoll + pAero) * (kDyn - 1) * (1 - effectiveRegenRatio);
    const pWheelEff = pRoll + pAero + dPDyn + pGrade;

    let pDriveBus = 0;
    let pMechBrk = 0;
    let pRegenBus = 0;

    if (pWheelEff >= 0) {
      pDriveBus = pWheelEff / (etaT * etaM);
      pMechBrk = 0;
    } else {
      const absWheel = Math.abs(pWheelEff);
      if (!batteryRange.enableRegen || u < REGEN_CUTOFF_SPEED_MS) {
        pRegenBus = 0;
      } else {
        pRegenBus = Math.min(
          maxRegenChgKw,
          absWheel * DOWNHILL_REGEN_AXLE_SHARE * etaT * etaM,
        );
      }
      pDriveBus = -pRegenBus;
      pMechBrk = Math.max(0, absWheel - pRegenBus / (etaT * etaM));
    }

    // 先在高压直流母线净汇，再按充/放电方向折算电池内阻效率
    const pBusNet = pDriveBus + pLvBusKw + pHvBusKw;
    const pBat = pBusNet >= 0 ? pBusNet / etaBat : pBusNet * etaBat;
    const lBat = pBat - pBusNet;

    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    let p4 = 0;
    if (pWheelEff >= 0) {
      p1 = pRoll;
      p2 = pAero;
      p3 = pGrade + dPDyn;
      p4 = pDriveBus - pWheelEff + lBat;
    } else {
      p1 = 0;
      p2 = 0;
      p3 = -pRegenBus / (etaT * etaM);
      p4 = -pRegenBus - p3 + lBat;
    }
    const p5 = pLvBusKw;
    const p6 = pHvBusKw;

    p1Sum += w * p1;
    p2Sum += w * p2;
    p3Sum += w * p3;
    p4Sum += w * p4;
    p5Sum += w * p5;
    p6Sum += w * p6;
    mechBrakeSum += w * pMechBrk;
    avgTotalPowerKw += w * pBat;
  }

  return {
    deltaMassKg,
    effectiveMassKg,
    gvwExceeded,
    overweightKg,
    avgSpeedKmh,
    avgTotalPowerKw,
    breakdown: {
      rollingKw: p1Sum,
      aeroKw: p2Sum,
      gradeAndDynamicKw: p3Sum,
      driveAndBatteryLossKw: p4Sum,
      lvAccessoryKw: p5Sum,
      hvAccessoryKw: p6Sum,
      totalKw: avgTotalPowerKw,
      mechBrakeDissipationKw: mechBrakeSum,
    },
    segmentDistanceSharesPct,
  };
}

/** 正向计算指定电池包与工况下的续航里程、连续作业时长及六维能耗拆解 */
export function computeForwardRange(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  loadView: LoadViewState,
  batteryRange: BatteryRangeState,
  scenario: DutyScenario,
  packKwh: number,
  alphaOverride?: number,
): ForwardRangeResult {
  const alpha = alphaOverride ?? resolveLoadAlpha(loadView);
  const validation = validateBatteryRangeInputs(physics, batteryRange, scenario, alpha);

  if (!Number.isFinite(packKwh) || packKwh < 0) {
    validation.errors.push({ field: 'selectedPackKwh', message: '标称电量必须为非负数值' });
    validation.valid = false;
  }

  if (!validation.valid) {
    return {
      valid: false,
      status: 'invalid',
      errors: validation.errors,
      warnings: validation.warnings,
      effectiveMassKg: 0,
      deltaMassKg: 0,
      gvwExceeded: false,
      overweightKg: 0,
      avgSpeedKmh: 0,
      usableKwh: 0,
      avgTotalPowerKw: 0,
      rangeKm: null,
      hours: null,
      kwhPer100Km: null,
      accessorySharePct: 0,
      breakdown: { ...ZERO_BREAKDOWN },
      segmentDistanceSharesPct: [],
    };
  }

  const evalRes = evaluateScenarioAtPackKwh(
    physics,
    brakingEnv,
    batteryRange,
    scenario,
    alpha,
    packKwh,
    validation.weightSum,
    validation.effectiveRegenRatio,
  );

  const warnings = [...validation.warnings];
  if (evalRes.gvwExceeded) {
    warnings.push({
      field: 'selectedPackKwh',
      code: 'GVW_EXCEEDED',
      message: `增配电池使满载总质量超出基准 ${evalRes.overweightKg.toFixed(0)} kg，请核对公告总质量或等效扣减有效载重`,
    });
  }

  const usableKwh = packKwh * validation.packUsableRatio;

  if (evalRes.avgTotalPowerKw < -POWER_ZERO_EPSILON_KW) {
    return {
      valid: true,
      status: 'net_regenerative',
      errors: [],
      warnings,
      effectiveMassKg: evalRes.effectiveMassKg,
      deltaMassKg: evalRes.deltaMassKg,
      gvwExceeded: evalRes.gvwExceeded,
      overweightKg: evalRes.overweightKg,
      avgSpeedKmh: evalRes.avgSpeedKmh,
      usableKwh,
      avgTotalPowerKw: evalRes.avgTotalPowerKw,
      rangeKm: null,
      hours: null,
      kwhPer100Km: null,
      accessorySharePct: 0,
      breakdown: evalRes.breakdown,
      segmentDistanceSharesPct: evalRes.segmentDistanceSharesPct,
    };
  }

  if (Math.abs(evalRes.avgTotalPowerKw) <= POWER_ZERO_EPSILON_KW) {
    return {
      valid: true,
      status: 'zero_power',
      errors: [],
      warnings,
      effectiveMassKg: evalRes.effectiveMassKg,
      deltaMassKg: evalRes.deltaMassKg,
      gvwExceeded: evalRes.gvwExceeded,
      overweightKg: evalRes.overweightKg,
      avgSpeedKmh: evalRes.avgSpeedKmh,
      usableKwh,
      avgTotalPowerKw: evalRes.avgTotalPowerKw,
      rangeKm: null,
      hours: null,
      kwhPer100Km: null,
      accessorySharePct: 0,
      breakdown: evalRes.breakdown,
      segmentDistanceSharesPct: evalRes.segmentDistanceSharesPct,
    };
  }

  const hours = usableKwh / evalRes.avgTotalPowerKw;
  const rangeKm = evalRes.avgSpeedKmh > 0 ? evalRes.avgSpeedKmh * hours : 0;
  const kwhPer100Km =
    evalRes.avgSpeedKmh > 0 ? (evalRes.avgTotalPowerKw / evalRes.avgSpeedKmh) * 100 : null;
  const accessoryKw = evalRes.breakdown.lvAccessoryKw + evalRes.breakdown.hvAccessoryKw;
  const accessorySharePct = clamp((accessoryKw / evalRes.avgTotalPowerKw) * 100, 0, 100);

  return {
    valid: true,
    status: 'ok',
    errors: [],
    warnings,
    effectiveMassKg: evalRes.effectiveMassKg,
    deltaMassKg: evalRes.deltaMassKg,
    gvwExceeded: evalRes.gvwExceeded,
    overweightKg: evalRes.overweightKg,
    avgSpeedKmh: evalRes.avgSpeedKmh,
    usableKwh,
    avgTotalPowerKw: evalRes.avgTotalPowerKw,
    rangeKm,
    hours,
    kwhPer100Km,
    accessorySharePct,
    breakdown: evalRes.breakdown,
    segmentDistanceSharesPct: evalRes.segmentDistanceSharesPct,
  };
}

function resolveReverseAlphaAndLabel(loadView: LoadViewState): {
  alpha: number;
  label: string;
} {
  const active = resolveLoadAlpha(loadView);
  if (loadView.compareDualEnvelope) {
    const severe = Math.max(1, active);
    return {
      alpha: severe,
      label: severe > 1 ? `基于自定义超载（${(severe * 100).toFixed(0)}%）` : '基于满载',
    };
  }
  if (loadView.loadMode === 'empty') {
    return { alpha: 0, label: '基于空载' };
  }
  if (loadView.loadMode === 'full') {
    return { alpha: 1, label: '基于满载' };
  }
  return {
    alpha: active,
    label: `基于自定义载重（${(active * 100).toFixed(0)}%）`,
  };
}

/**
 * 反向电池选型求解器（§2.6，含 R2-1 凹函数黄金分割+左支二分与 R2-2 零目标/零速防护）。
 */
export function solveReverseBatterySizing(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  loadView: LoadViewState,
  batteryRange: BatteryRangeState,
  scenario: DutyScenario,
): ReverseSizingResult {
  const { alpha, label: loadBasisLabel } = resolveReverseAlphaAndLabel(loadView);
  const validation = validateBatteryRangeInputs(physics, batteryRange, scenario, alpha);

  const makeFailure = (
    status: ReverseSizingResult['status'],
    valid: boolean,
    errors: BatteryRangeValidationIssue[] = [],
    bindingConstraint: BindingConstraint | null = null,
    requiredHours = 0,
  ): ReverseSizingResult => ({
    valid,
    status,
    errors,
    warnings: validation.warnings,
    bindingConstraint,
    requiredHours,
    minNominalKwh: null,
    minUsableKwh: null,
    recommendedPackKwh: null,
    rangeMarginKm: null,
    hoursMarginH: null,
    gvwExceeded: false,
    overweightKg: 0,
    loadBasisLabel,
  });

  if (!validation.valid) {
    return makeFailure('invalid', false, validation.errors);
  }

  // 1. 前置门控（R2-2：零目标与 0/0=NaN 防护）
  const hasRange =
    batteryRange.useRangeTarget &&
    Number.isFinite(batteryRange.targetRangeKm) &&
    batteryRange.targetRangeKm > 0;
  const hasHours =
    batteryRange.useHoursTarget &&
    Number.isFinite(batteryRange.targetHours) &&
    batteryRange.targetHours > 0;

  if (!hasRange && !hasHours) {
    return makeFailure('no_target', true);
  }

  let avgSpeedKmh = 0;
  for (const seg of scenario.segments) {
    avgSpeedKmh += (seg.timeSharePct / validation.weightSum) * seg.speedKmh;
  }

  if (hasRange && avgSpeedKmh === 0) {
    return makeFailure('infeasible_zero_speed', true);
  }

  const tR = hasRange ? batteryRange.targetRangeKm / avgSpeedKmh : 0;
  const tH = hasHours ? batteryRange.targetHours : 0;
  const tReqEff = Math.max(tR, tH);

  let bindingConstraint: BindingConstraint;
  if (hasRange && hasHours && Math.abs(tR - tH) < 1e-6) {
    bindingConstraint = 'both';
  } else if (tR >= tH) {
    bindingConstraint = 'range';
  } else {
    bindingConstraint = 'hours';
  }

  const etaPack = validation.packUsableRatio;

  const evalPowerAt = (packKwh: number): number =>
    evaluateScenarioAtPackKwh(
      physics,
      brakingEnv,
      batteryRange,
      scenario,
      alpha,
      packKwh,
      validation.weightSum,
      validation.effectiveRegenRatio,
    ).avgTotalPowerKw;

  let minNominalKwh: number;

  if (!batteryRange.enableMassCoupling) {
    // 2. 关闭质量耦合：闭式解析
    const pAvg = evalPowerAt(batteryRange.referenceBatteryKwh);
    if (pAvg < -POWER_ZERO_EPSILON_KW) {
      return makeFailure('net_regenerative', true, [], bindingConstraint, tReqEff);
    }
    if (Math.abs(pAvg) <= POWER_ZERO_EPSILON_KW) {
      return makeFailure('zero_power', true, [], bindingConstraint, tReqEff);
    }
    minNominalKwh = (pAvg * tReqEff) / etaPack;
    if (minNominalKwh > MAX_BATTERY_PACK_KWH) {
      return makeFailure('exceeds_max_pack_limit', true, [], bindingConstraint, tReqEff);
    }
  } else {
    // 3. 开启质量耦合（R2-1：凹函数全局极值 + 左单调支二分，不依赖 selectedPackKwh）
    const f = (eKwh: number): number => eKwh * etaPack - evalPowerAt(eKwh) * tReqEff;

    // Step A：零点快检
    const pAtZero = evalPowerAt(0);
    if (f(0) >= 0) {
      if (pAtZero < -POWER_ZERO_EPSILON_KW) {
        return makeFailure('net_regenerative', true, [], bindingConstraint, tReqEff);
      }
      return makeFailure('zero_power', true, [], bindingConstraint, tReqEff);
    }

    // Step B：黄金分割搜索定位 [0, 2000] 全局峰值 E*
    const invPhi = (Math.sqrt(5) - 1) / 2;
    let a = 0;
    let b = MAX_BATTERY_PACK_KWH;
    let c = b - invPhi * (b - a);
    let d = a + invPhi * (b - a);
    let fc = f(c);
    let fd = f(d);

    for (let iter = 0; iter < GOLDEN_SECTION_MAX_ITER && b - a > 1e-4; iter++) {
      if (fc < fd) {
        a = c;
        c = d;
        fc = fd;
        d = a + invPhi * (b - a);
        fd = f(d);
      } else {
        b = d;
        d = c;
        fd = fc;
        c = b - invPhi * (b - a);
        fc = f(c);
      }
    }

    // 显式检查右端点 2000 以免单调递增场景峰值微偏
    let eStar = 0.5 * (a + b);
    let fStar = f(eStar);
    const fRight = f(MAX_BATTERY_PACK_KWH);
    if (fRight > fStar) {
      eStar = MAX_BATTERY_PACK_KWH;
      fStar = fRight;
    }

    // Step C：无解归因判定
    if (fStar < 0) {
      const sRight = evalPowerAt(MAX_BATTERY_PACK_KWH) - evalPowerAt(MAX_BATTERY_PACK_KWH - 1);
      if (eStar < MAX_BATTERY_PACK_KWH - 1e-3 || sRight * tReqEff >= etaPack) {
        return makeFailure('mass_spiral_infeasible', true, [], bindingConstraint, tReqEff);
      }
      return makeFailure('exceeds_max_pack_limit', true, [], bindingConstraint, tReqEff);
    }

    // Step D：在左单调递增支 [0, E*] 二分收敛至全局最小根
    let lo = 0;
    let hi = eStar;
    for (let iter = 0; iter < REVERSE_SOLVER_MAX_ITER && hi - lo >= REVERSE_SOLVER_TOL_KWH; iter++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) >= 0) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    minNominalKwh = hi;
  }

  const minUsableKwh = minNominalKwh * etaPack;
  const minEval = evaluateScenarioAtPackKwh(
    physics,
    brakingEnv,
    batteryRange,
    scenario,
    alpha,
    minNominalKwh,
    validation.weightSum,
    validation.effectiveRegenRatio,
  );

  // 4. 标准电池包匹配与余量计算
  const candidates = sanitizeCandidatePacks(
    batteryRange.candidatePacksKwh,
    batteryRange.referenceBatteryKwh,
  );
  const recommendedPackKwh = candidates.find((pack) => pack >= minNominalKwh - 1e-9) ?? null;

  let rangeMarginKm: number | null = null;
  let hoursMarginH: number | null = null;

  if (recommendedPackKwh !== null) {
    const recFwd = computeForwardRange(
      physics,
      brakingEnv,
      loadView,
      batteryRange,
      scenario,
      recommendedPackKwh,
      alpha,
    );
    if (recFwd.status === 'ok') {
      if (hasRange && recFwd.rangeKm !== null) {
        rangeMarginKm = recFwd.rangeKm - batteryRange.targetRangeKm;
      }
      if (hasHours && recFwd.hours !== null) {
        hoursMarginH = recFwd.hours - batteryRange.targetHours;
      }
    }
  }

  const warnings = [...validation.warnings];
  if (minEval.gvwExceeded) {
    warnings.push({
      field: 'targetRangeKm',
      code: 'GVW_EXCEEDED',
      message: `最小所需电池包使满载总质量超出基准 ${minEval.overweightKg.toFixed(0)} kg`,
    });
  }

  return {
    valid: true,
    status: 'ok',
    errors: [],
    warnings,
    bindingConstraint,
    requiredHours: tReqEff,
    minNominalKwh,
    minUsableKwh,
    recommendedPackKwh,
    rangeMarginKm,
    hoursMarginH,
    gvwExceeded: minEval.gvwExceeded,
    overweightKg: minEval.overweightKg,
    loadBasisLabel,
  };
}

/** 计算多电池 × 多工况续航对照矩阵（遵循 loadView 单态/双包络规则） */
export function computeBatteryRangeMatrix(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  loadView: LoadViewState,
  batteryRange: BatteryRangeState,
): BatteryRangeMatrixCell[] {
  const candidates = sanitizeCandidatePacks(
    batteryRange.candidatePacksKwh,
    batteryRange.referenceBatteryKwh,
  );
  const alphas = resolveEnvelopeAlphas(loadView);
  const includedScenarios = batteryRange.scenarios.filter((sc) => sc.includeInMatrix);

  const hasRange =
    batteryRange.useRangeTarget &&
    Number.isFinite(batteryRange.targetRangeKm) &&
    batteryRange.targetRangeKm > 0;
  const hasHours =
    batteryRange.useHoursTarget &&
    Number.isFinite(batteryRange.targetHours) &&
    batteryRange.targetHours > 0;

  const cells: BatteryRangeMatrixCell[] = [];

  for (const scenario of includedScenarios) {
    for (const alpha of alphas) {
      for (const packKwh of candidates) {
        const forward = computeForwardRange(
          physics,
          brakingEnv,
          loadView,
          batteryRange,
          scenario,
          packKwh,
          alpha,
        );

        let meetsTarget: boolean | null = null;
        if ((hasRange || hasHours) && forward.valid && forward.status === 'ok') {
          const okRange = !hasRange || (forward.rangeKm !== null && forward.rangeKm >= batteryRange.targetRangeKm);
          const okHours = !hasHours || (forward.hours !== null && forward.hours >= batteryRange.targetHours);
          meetsTarget = okRange && okHours;
        }

        cells.push({
          scenarioId: scenario.id,
          packKwh,
          loadAlpha: alpha,
          forward,
          meetsTarget,
        });
      }
    }
  }

  return cells;
}

/** 生成电量-续航曲线（默认 30 个等距采样点，含耦合实线与固定车重虚线参考） */
export function computeBatteryRangeCurve(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  loadView: LoadViewState,
  batteryRange: BatteryRangeState,
  scenario: DutyScenario,
  recommendedPackKwh: number | null = null,
  sampleCount = 30,
  alphaOverride?: number,
): BatteryRangeCurvePoint[] {
  const candidates = sanitizeCandidatePacks(
    batteryRange.candidatePacksKwh,
    batteryRange.referenceBatteryKwh,
  );
  const maxRef = Math.max(
    ...candidates,
    batteryRange.referenceBatteryKwh || 30,
    batteryRange.selectedPackKwh || 30,
    recommendedPackKwh ?? 0,
    20,
  );
  const maxX = Math.min(MAX_BATTERY_PACK_KWH, maxRef * 1.15);
  const steps = Math.max(2, sampleCount - 1);
  const uncoupledState: BatteryRangeState = { ...batteryRange, enableMassCoupling: false };

  const points: BatteryRangeCurvePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const packKwh = (maxX * i) / steps;
    const coupled = computeForwardRange(
      physics,
      brakingEnv,
      loadView,
      batteryRange,
      scenario,
      packKwh,
      alphaOverride,
    );
    const uncoupled = computeForwardRange(
      physics,
      brakingEnv,
      loadView,
      uncoupledState,
      scenario,
      packKwh,
      alphaOverride,
    );
    points.push({
      packKwh,
      coupledRangeKm: coupled.status === 'ok' ? coupled.rangeKm : null,
      coupledHours: coupled.status === 'ok' ? coupled.hours : null,
      uncoupledRangeKm: uncoupled.status === 'ok' ? uncoupled.rangeKm : null,
      uncoupledHours: uncoupled.status === 'ok' ? uncoupled.hours : null,
    });
  }
  return points;
}
