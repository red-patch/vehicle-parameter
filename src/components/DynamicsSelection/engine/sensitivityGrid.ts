import { GRAVITY_MS2 } from './constants';
import {
  computeDriveAdhesionForceN,
  computeDrivingResistanceN,
  computeMassAndCg,
  computeMaxRpmSpeedMs,
  computeUphillAxleLoads,
  computeWheelDriveForceN,
  computeWheelieTipAngleRad,
  gradePctToTrig,
  resolveLoadAlpha,
  validatePhysicsInvariants,
} from './longitudinalModel';
import { evaluateBrakingMode } from './brakingModel';
import type {
  BrakingEnvParams,
  DynamicsWorkspaceState,
  SensitivityAxisKey,
  SensitivityAxisRange,
  SensitivityCell,
  SensitivityCellStatus,
  SensitivityGridResult,
  SensitivityPresetId,
  VehiclePhysicsParams,
} from '../types';

export interface SensitivityPresetConfig {
  id: SensitivityPresetId;
  name: string;
  xAxis: SensitivityAxisKey;
  yAxis: SensitivityAxisKey;
}

export const SENSITIVITY_PRESETS: Record<SensitivityPresetId, SensitivityPresetConfig> = {
  mass_vs_torque: {
    id: 'mass_vs_torque',
    name: '总质量 × 峰值扭矩',
    xAxis: 'totalMassKg',
    yAxis: 'motorPeakTorqueNm',
  },
  power_vs_torque: {
    id: 'power_vs_torque',
    name: '峰值功率 × 峰值扭矩',
    xAxis: 'motorPeakPowerKw',
    yAxis: 'motorPeakTorqueNm',
  },
  gear_vs_rpm: {
    id: 'gear_vs_rpm',
    name: '主减速比 × 最高转速',
    xAxis: 'gearRatio',
    yAxis: 'motorMaxRpm',
  },
  mass_vs_aeb: {
    id: 'mass_vs_aeb',
    name: '总质量 × AEB 减速度',
    xAxis: 'totalMassKg',
    yAxis: 'brakeAebDecelMs2',
  },
};

export function getAxisValue(state: DynamicsWorkspaceState, key: SensitivityAxisKey): number {
  const alpha = resolveLoadAlpha(state.loadView);
  switch (key) {
    case 'totalMassKg':
      return state.vehiclePhysics.curbWeightKg + alpha * state.vehiclePhysics.payloadKg;
    case 'motorPeakTorqueNm':
      return state.vehiclePhysics.motorPeakTorqueNm;
    case 'motorPeakPowerKw':
      return state.vehiclePhysics.motorPeakPowerKw;
    case 'gearRatio':
      return state.vehiclePhysics.gearRatio;
    case 'motorMaxRpm':
      return state.vehiclePhysics.motorMaxRpm;
    case 'brakeAebDecelMs2':
      return state.brakingEnv.brakeAebDecelMs2;
  }
}

export function buildDefaultAxisRange(
  state: DynamicsWorkspaceState,
  key: SensitivityAxisKey,
): SensitivityAxisRange {
  const cur = getAxisValue(state, key);
  switch (key) {
    case 'totalMassKg':
      return {
        key,
        label: '当前工况总质量',
        unit: 'kg',
        min: Math.max(300, Math.round(cur * 0.5)),
        max: Math.max(1000, Math.round(cur * 1.6)),
      };
    case 'motorPeakTorqueNm':
      return {
        key,
        label: '电机峰值扭矩',
        unit: 'N·m',
        min: Math.max(20, Math.round(cur * 0.4)),
        max: Math.max(150, Math.round(cur * 1.8)),
      };
    case 'motorPeakPowerKw':
      return {
        key,
        label: '电机峰值功率',
        unit: 'kW',
        min: Math.max(5, Math.round(cur * 0.4)),
        max: Math.max(50, Math.round(cur * 1.8)),
      };
    case 'gearRatio':
      return {
        key,
        label: '主减速比',
        unit: '',
        min: Math.max(3.0, Number((cur * 0.5).toFixed(1))),
        max: Math.min(45.0, Number((cur * 1.6).toFixed(1))),
      };
    case 'motorMaxRpm':
      return {
        key,
        label: '电机最高转速',
        unit: 'rpm',
        min: Math.max(3000, Math.round(cur * 0.5)),
        max: Math.min(25000, Math.round(cur * 1.5)),
      };
    case 'brakeAebDecelMs2':
      return {
        key,
        label: 'AEB 目标减速度',
        unit: 'm/s²',
        min: 2.5,
        max: 9.5,
      };
  }
}

function applyAxisValue(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  alpha: number,
  key: SensitivityAxisKey,
  value: number,
): void {
  switch (key) {
    case 'totalMassKg': {
      const currentTotal = physics.curbWeightKg + alpha * physics.payloadKg;
      if (currentTotal > 0) {
        const scale = value / currentTotal;
        physics.curbWeightKg *= scale;
        physics.payloadKg *= scale;
      } else {
        physics.curbWeightKg = value;
      }
      break;
    }
    case 'motorPeakTorqueNm':
      physics.motorPeakTorqueNm = value;
      break;
    case 'motorPeakPowerKw':
      physics.motorPeakPowerKw = value;
      break;
    case 'gearRatio':
      physics.gearRatio = value;
      break;
    case 'motorMaxRpm':
      physics.motorMaxRpm = value;
      break;
    case 'brakeAebDecelMs2':
      brakingEnv.brakeAebDecelMs2 = value;
      break;
  }
}

/**
 * O(1) 单网格点可行性判定（直接不等式检验，避免每格二分）：
 * 依次校验：结构合法性 -> 峰值/持续爬坡附着与驱动力 -> 目标极速 -> L4 制动安全距离。
 */
function evaluateGridCell(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  alpha: number,
  state: DynamicsWorkspaceState,
  trigPk: { thetaRad: number; sinTheta: number; cosTheta: number },
  trigRt: { thetaRad: number; sinTheta: number; cosTheta: number },
  trigVmax: { thetaRad: number; sinTheta: number; cosTheta: number },
): SensitivityCellStatus {
  const check = validatePhysicsInvariants(physics, alpha);
  if (!check.valid) return 'invalid';

  const eff = check.effectivePhysics;
  const massState = computeMassAndCg(eff, alpha);
  const rwM = eff.wheelRadiusMm / 1000;
  const mu = brakingEnv.roadFrictionMu;
  const targets = state.sizingTargets;

  // 1. 峰值爬坡 O(1) 不等式
  const vPkMs = targets.targetPeakClimbSpeedKmh / 3.6;
  const thetaTipPk = computeWheelieTipAngleRad(vPkMs, massState, eff.dragCoeff, eff.frontalAreaM2);
  if (trigPk.thetaRad > thetaTipPk + 1e-9) return 'adhesion';

  const fResPk = computeDrivingResistanceN(
    vPkMs,
    trigPk.sinTheta,
    trigPk.cosTheta,
    massState.totalMassKg,
    eff.rollingResistance,
    eff.dragCoeff,
    eff.frontalAreaM2,
  );
  const loadsPk = computeUphillAxleLoads(
    vPkMs,
    trigPk.sinTheta,
    trigPk.cosTheta,
    0,
    massState,
    eff.dragCoeff,
    eff.frontalAreaM2,
  );
  const fPhiPk = computeDriveAdhesionForceN(
    eff.driveType,
    mu,
    loadsPk.fzFrontN,
    loadsPk.fzRearN,
    massState.totalMassKg * GRAVITY_MS2 * trigPk.cosTheta,
  );
  if (fPhiPk < fResPk - 1e-6) return 'adhesion';

  const fDrivePk = computeWheelDriveForceN(
    vPkMs,
    eff.motorPeakTorqueNm,
    eff.motorPeakPowerKw,
    eff.motorMaxRpm,
    eff.gearRatio,
    eff.drivetrainEfficiency,
    rwM,
  );
  if (fDrivePk < fResPk - 1e-6) return 'grade';

  // 2. 持续爬坡 O(1) 不等式
  const vRtMs = targets.targetSustainedClimbSpeedKmh / 3.6;
  const fResRt = computeDrivingResistanceN(
    vRtMs,
    trigRt.sinTheta,
    trigRt.cosTheta,
    massState.totalMassKg,
    eff.rollingResistance,
    eff.dragCoeff,
    eff.frontalAreaM2,
  );
  const fDriveRt = computeWheelDriveForceN(
    vRtMs,
    eff.motorRatedTorqueNm,
    eff.motorRatedPowerKw,
    eff.motorMaxRpm,
    eff.gearRatio,
    eff.drivetrainEfficiency,
    rwM,
  );
  if (fDriveRt < fResRt - 1e-6) return 'grade';

  // 3. 目标最高车速 O(1) 不等式（额定外特性 + 最高转速）
  const vMaxReqMs = targets.targetMaxSpeedKmh / 3.6;
  const vMaxRpmMs = computeMaxRpmSpeedMs(eff.motorMaxRpm, eff.gearRatio, rwM);
  if (vMaxReqMs > vMaxRpmMs + 1e-9) return 'vmax';

  const fResVmax = computeDrivingResistanceN(
    vMaxReqMs,
    trigVmax.sinTheta,
    trigVmax.cosTheta,
    massState.totalMassKg,
    eff.rollingResistance,
    eff.dragCoeff,
    eff.frontalAreaM2,
  );
  const fDriveVmax = computeWheelDriveForceN(
    vMaxReqMs,
    eff.motorRatedTorqueNm,
    eff.motorRatedPowerKw,
    eff.motorMaxRpm,
    eff.gearRatio,
    eff.drivetrainEfficiency,
    rwM,
  );
  if (fDriveVmax < fResVmax - 1e-6) return 'vmax';

  // 4. L4 制动安全距离判定（使用 mechanical_only 跳过回馈积分以保持 O(1) 速度，停车距离严格等价）
  const fastBrakingEnv: BrakingEnvParams =
    brakingEnv.brakeEnergyMode === 'mechanical_only'
      ? brakingEnv
      : { ...brakingEnv, brakeEnergyMode: 'mechanical_only' };
  const brkRes = evaluateBrakingMode(
    targets.sizingBrakeMode,
    brakingEnv.brakeInitialSpeedKmh,
    eff,
    fastBrakingEnv,
    massState,
  );
  if (brkRes.status !== 'ok' || brkRes.safetyMarginM === null || brkRes.safetyMarginM < 0) {
    return 'brake';
  }

  return 'ok';
}

/**
 * 2D 二维可行域 / 敏感性网格扫描（默认 50×50 全分辨率）
 */
export function computeSensitivityGrid(
  state: DynamicsWorkspaceState,
  xAxis: SensitivityAxisRange,
  yAxis: SensitivityAxisRange,
  resolution = 50,
): SensitivityGridResult {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const n = Math.max(2, Math.floor(resolution));
  const alpha = resolveLoadAlpha(state.loadView);

  const xValues: number[] = new Array(n);
  const yValues: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    xValues[i] = xAxis.min + t * (xAxis.max - xAxis.min);
    yValues[i] = yAxis.min + t * (yAxis.max - yAxis.min);
  }

  const trigPk = gradePctToTrig(state.sizingTargets.targetPeakGradePct);
  const trigRt = gradePctToTrig(state.sizingTargets.targetSustainedGradePct);
  const trigVmax = gradePctToTrig(state.sizingTargets.targetVmaxGradePct);

  const cells: SensitivityCell[] = new Array(n * n);
  let feasibleCount = 0;

  for (let yi = 0; yi < n; yi++) {
    const yVal = yValues[yi];
    for (let xi = 0; xi < n; xi++) {
      const xVal = xValues[xi];
      const trialPhysics: VehiclePhysicsParams = { ...state.vehiclePhysics };
      const trialBraking: BrakingEnvParams = { ...state.brakingEnv };

      applyAxisValue(trialPhysics, trialBraking, alpha, xAxis.key, xVal);
      applyAxisValue(trialPhysics, trialBraking, alpha, yAxis.key, yVal);

      const status = evaluateGridCell(
        trialPhysics,
        trialBraking,
        alpha,
        state,
        trigPk,
        trigRt,
        trigVmax,
      );
      const feasible = status === 'ok';
      if (feasible) feasibleCount++;

      cells[yi * n + xi] = {
        xi,
        yi,
        xVal,
        yVal,
        feasible,
        status,
      };
    }
  }

  const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    xAxis,
    yAxis,
    resolution: n,
    xValues,
    yValues,
    cells,
    currentX: getAxisValue(state, xAxis.key),
    currentY: getAxisValue(state, yAxis.key),
    feasibleCount,
    feasibleRatio: cells.length > 0 ? feasibleCount / cells.length : 0,
    computeTimeMs: Math.max(0, endTime - startTime),
  };
}
