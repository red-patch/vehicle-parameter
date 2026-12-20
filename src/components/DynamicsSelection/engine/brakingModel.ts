import {
  ACCEL_INTEGRATION_DV_MS,
  GRAVITY_MS2,
  REGEN_CUTOFF_SPEED_MS,
  STOPPIE_REAR_LOAD_MARGIN_RATIO,
} from './constants';
import {
  clamp,
  computeMassAndCg,
  computeMotorRpm,
  computeMotorTorqueAtRpm,
  gradePctToTrig,
  validatePhysicsInvariants,
} from './longitudinalModel';
import type {
  BrakingAnalysisResult,
  BrakingCurvePoint,
  BrakingEnvParams,
  BrakingModeResult,
  MassAndCgState,
  SizingBrakeMode,
  VehiclePhysicsParams,
} from '../types';

// ============================================================================
// 2.4(1) 单轴硬件扭矩与附着耦合上限（理想 EBD 与固定分配闭式解）
// ============================================================================

/** 理想前轴制动力分配比 beta_ideal(z) */
export function computeIdealFrontBrakeRatio(
  zBrk: number,
  massState: MassAndCgState,
  cosTheta: number,
): number {
  const denom = massState.wheelbaseM * cosTheta;
  if (denom <= 1e-12) return 1;
  return clamp((massState.bM * cosTheta + massState.hgM * zBrk) / denom, 0, 1);
}

/** 制动动态法向轴荷（强制守恒钳位至 [0, mg*cos(theta)]） */
export function computeBrakingAxleLoads(
  zBrk: number,
  massState: MassAndCgState,
  cosTheta: number,
): { fzFrontN: number; fzRearN: number } {
  const { totalMassKg: m, bM: b, hgM: hg, wheelbaseM: L } = massState;
  const mgCos = Math.max(0, m * GRAVITY_MS2 * cosTheta);
  const fzFrontRaw = (m * GRAVITY_MS2 * (b * cosTheta + hg * zBrk)) / L;
  const fzFrontN = clamp(fzFrontRaw, 0, mgCos);
  const fzRearN = Math.max(0, mgCos - fzFrontN);
  return { fzFrontN, fzRearN };
}

/**
 * 求解理想 EBD 模式下附着与单轴硬件上限耦合后的最大可用制动强度 z_max,ebd：
 *   mg*z <= min(F_bf_max, mu*Fz_f(z)) + min(F_br_max, mu*Fz_r(z))
 * 等价于 4 种饱和组合的最小合法上界并受翘尾极限 z_tip 约束。
 */
export function solveIdealEbdZMax(
  massState: MassAndCgState,
  cosTheta: number,
  mu: number,
  fFrontHwMaxN: number,
  fRearHwMaxN: number,
  zTip: number,
): number {
  const { totalMassKg: m, aM: a, bM: b, hgM: hg, wheelbaseM: L } = massState;
  const mg = m * GRAVITY_MS2;

  // 组合 1：前后轴均受附着限制
  const z1 = mu * cosTheta;

  // 组合 2：前轴硬件饱和 + 后轴附着受限
  const z2 = Number.isFinite(fFrontHwMaxN)
    ? (fFrontHwMaxN * L + mu * mg * a * cosTheta) / (mg * (L + mu * hg))
    : Number.POSITIVE_INFINITY;

  // 组合 3：前轴附着受限 + 后轴硬件饱和
  let z3 = Number.POSITIVE_INFINITY;
  if (Number.isFinite(fRearHwMaxN)) {
    if (L > mu * hg) {
      z3 = (fRearHwMaxN * L + mu * mg * b * cosTheta) / (mg * (L - mu * hg));
    } else {
      z3 = Number.POSITIVE_INFINITY;
    }
  }

  // 组合 4：前后轴均硬件饱和
  const z4 =
    Number.isFinite(fFrontHwMaxN) && Number.isFinite(fRearHwMaxN)
      ? (fFrontHwMaxN + fRearHwMaxN) / mg
      : Number.POSITIVE_INFINITY;

  return Math.max(0, Math.min(zTip, z1, z2, z3, z4));
}

/**
 * 求解固定分配比 β_f 下附着与单轴硬件上限耦合后的最大可用制动强度 z_max,fixed
 */
export function solveFixedRatioZMax(
  massState: MassAndCgState,
  cosTheta: number,
  mu: number,
  frontBrakeRatio: number,
  fFrontHwMaxN: number,
  fRearHwMaxN: number,
  zTip: number,
): { zMax: number; rearLockupFirst: boolean } {
  const { totalMassKg: m, aM: a, bM: b, hgM: hg, wheelbaseM: L } = massState;
  const mg = m * GRAVITY_MS2;
  const betaF = clamp(frontBrakeRatio, 0, 1);

  const zFMax =
    betaF * L > mu * hg
      ? (mu * b * cosTheta) / (betaF * L - mu * hg)
      : Number.POSITIVE_INFINITY;

  const zRMax = (mu * a * cosTheta) / ((1 - betaF) * L + mu * hg);

  const zHwF =
    betaF > 1e-9 && Number.isFinite(fFrontHwMaxN)
      ? fFrontHwMaxN / (betaF * mg)
      : Number.POSITIVE_INFINITY;

  const zHwR =
    1 - betaF > 1e-9 && Number.isFinite(fRearHwMaxN)
      ? fRearHwMaxN / ((1 - betaF) * mg)
      : Number.POSITIVE_INFINITY;

  const zMax = Math.max(0, Math.min(zFMax, zRMax, zHwF, zHwR, zTip));
  const idealAtLimit = computeIdealFrontBrakeRatio(zMax, massState, cosTheta);
  const rearAdhesionGoverning = Math.abs(zMax - zRMax) <= 1e-9;
  const rearLockupFirst = rearAdhesionGoverning && betaF < idealAtLimit - 1e-9;

  return { zMax, rearLockupFirst };
}

// ============================================================================
// 2.4(3) 电机制动能力上限与分段回馈能量积分
// ============================================================================

export function computeRegenForceCapN(
  vMs: number,
  zBrk: number,
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  massState: MassAndCgState,
  cosTheta: number,
): number {
  if (vMs < REGEN_CUTOFF_SPEED_MS || brakingEnv.regenTorqueRatio <= 0 || brakingEnv.maxRegenPowerKw <= 0) {
    return 0;
  }
  const rwM = physics.wheelRadiusMm / 1000;
  const rpm = computeMotorRpm(vMs, physics.gearRatio, rwM);
  const motorTorque = computeMotorTorqueAtRpm(
    rpm,
    physics.motorPeakTorqueNm,
    physics.motorPeakPowerKw,
    physics.motorMaxRpm,
  );
  if (motorTorque <= 0) return 0;

  const fMotorTorqueLimit =
    (brakingEnv.regenTorqueRatio * motorTorque * physics.gearRatio) /
    (physics.drivetrainEfficiency * rwM);
  const fPowerLimit = (1000 * brakingEnv.maxRegenPowerKw) / (vMs * physics.drivetrainEfficiency);

  const loads = computeBrakingAxleLoads(zBrk, massState, cosTheta);
  let fDriveAdhesion: number;
  if (physics.driveType === 'FWD') {
    fDriveAdhesion = brakingEnv.roadFrictionMu * loads.fzFrontN;
  } else if (physics.driveType === 'RWD') {
    fDriveAdhesion = brakingEnv.roadFrictionMu * loads.fzRearN;
  } else {
    fDriveAdhesion = brakingEnv.roadFrictionMu * (loads.fzFrontN + loads.fzRearN);
  }

  return Math.max(0, Math.min(fMotorTorqueLimit, fPowerLimit, fDriveAdhesion));
}

function getDriveAxleBrakeShare(
  driveType: VehiclePhysicsParams['driveType'],
  effectiveFrontRatio: number,
): number {
  if (driveType === 'FWD') return effectiveFrontRatio;
  if (driveType === 'RWD') return 1 - effectiveFrontRatio;
  return 1;
}

export function getRequestedDecelForMode(
  brakingEnv: BrakingEnvParams,
  mode: SizingBrakeMode,
): number {
  switch (mode) {
    case 'normal':
      return brakingEnv.brakeNormalDecelMs2;
    case 'aeb':
      return brakingEnv.brakeAebDecelMs2;
    case 'mrm':
      return brakingEnv.brakeMrmDecelMs2;
  }
}

// ============================================================================
// 单模式全链路制动求解（含三段状态机、热能扣减滚阻、Stage 2 时间域回馈积分）
// ============================================================================

export function evaluateBrakingMode(
  mode: SizingBrakeMode,
  initialSpeedKmh: number,
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  massState: MassAndCgState,
): BrakingModeResult {
  const { totalMassKg: m, aM: a, hgM: hg, wheelbaseM: L } = massState;
  const rwM = physics.wheelRadiusMm / 1000;
  const { sinTheta, cosTheta } = gradePctToTrig(brakingEnv.downhillGradePct);

  const aRollMs2 = brakingEnv.includeBrakeRollingResistance
    ? GRAVITY_MS2 * physics.rollingResistance * cosTheta
    : 0;

  const zTip = (a * cosTheta) / hg;
  const aNetTipPhys = GRAVITY_MS2 * (zTip - sinTheta) + aRollMs2;

  const fFrontHwMaxN =
    brakingEnv.maxFrontBrakeTorqueNm !== null
      ? Math.max(0, brakingEnv.maxFrontBrakeTorqueNm) / rwM
      : Number.POSITIVE_INFINITY;
  const fRearHwMaxN =
    brakingEnv.maxRearBrakeTorqueNm !== null
      ? Math.max(0, brakingEnv.maxRearBrakeTorqueNm) / rwM
      : Number.POSITIVE_INFINITY;

  let zMax: number;
  let rearLockupFirst = false;

  if (brakingEnv.brakeAllocationMode === 'ideal_ebd') {
    zMax = solveIdealEbdZMax(
      massState,
      cosTheta,
      brakingEnv.roadFrictionMu,
      fFrontHwMaxN,
      fRearHwMaxN,
      zTip,
    );
  } else {
    const fixed = solveFixedRatioZMax(
      massState,
      cosTheta,
      brakingEnv.roadFrictionMu,
      brakingEnv.frontBrakeRatio,
      fFrontHwMaxN,
      fRearHwMaxN,
      zTip,
    );
    zMax = fixed.zMax;
    rearLockupFirst = fixed.rearLockupFirst;
  }

  const maxPossibleNetDecelMs2 = Math.min(
    GRAVITY_MS2 * (zMax - sinTheta) + aRollMs2,
    aNetTipPhys,
  );
  const requestedDecelMs2 = getRequestedDecelForMode(brakingEnv, mode);
  const actualNetDecelMs2 = Math.min(requestedDecelMs2, maxPossibleNetDecelMs2);

  const aCoastMs2 = GRAVITY_MS2 * sinTheta - aRollMs2;
  const aBrkMs2 = Math.max(0, actualNetDecelMs2 + aCoastMs2);
  const v0Ms = Math.max(0, initialSpeedKmh / 3.6);

  const zBrk = Math.max(0, (actualNetDecelMs2 - aRollMs2) / GRAVITY_MS2 + sinTheta);
  const loads = computeBrakingAxleLoads(zBrk, massState, cosTheta);
  const idealFrontRatio = computeIdealFrontBrakeRatio(zBrk, massState, cosTheta);
  const effectiveFrontRatio =
    brakingEnv.brakeAllocationMode === 'ideal_ebd'
      ? idealFrontRatio
      : clamp(brakingEnv.frontBrakeRatio, 0, 1);

  const zMaxTipWarn = Math.max(
    0,
    ((a - STOPPIE_REAR_LOAD_MARGIN_RATIO * L) * cosTheta) / hg,
  );
  const stoppieWarning =
    a <= STOPPIE_REAR_LOAD_MARGIN_RATIO * L || zBrk > zMaxTipWarn + 1e-9;

  const fBrkTotalN = m * GRAVITY_MS2 * zBrk;
  const frontBrakeTorqueNm = effectiveFrontRatio * fBrkTotalN * rwM;
  const rearBrakeTorqueNm = (1 - effectiveFrontRatio) * fBrkTotalN * rwM;

  // 状态 0：下坡失控
  if (actualNetDecelMs2 <= 0) {
    return {
      mode,
      status: 'runaway',
      requestedDecelMs2,
      actualNetDecelMs2,
      maxPossibleNetDecelMs2,
      zBrk,
      zTip,
      aRollMs2,
      aCoastMs2,
      aBrkMs2,
      v0Ms,
      v1Ms: v0Ms,
      v2Ms: v0Ms,
      sSysM: 0,
      sRiseM: 0,
      sFullM: 0,
      stopDistanceM: null,
      stopTimeSec: null,
      safetyMarginM: null,
      frontAxleLoadN: loads.fzFrontN,
      rearAxleLoadN: loads.fzRearN,
      frontBrakeTorqueNm,
      rearBrakeTorqueNm,
      idealFrontRatio,
      rearLockupFirst,
      stoppieWarning,
      peakBrakePowerKw: 0,
      totalFrictionHeatKj: 0,
      regenEnergyKj: 0,
      regenSharePct: 0,
    };
  }

  const tSys = Math.max(0, (brakingEnv.senseDelayMs + brakingEnv.actDelayMs) / 1000);
  const tRise = Math.max(0, brakingEnv.pressureRiseMs / 1000);

  // 状态 1：纯延迟段（含早停分支）
  let t1 = tSys;
  let v1Ms: number;
  let sSysM: number;
  let stoppedInStage1 = false;

  if (aCoastMs2 < 0 && v0Ms + aCoastMs2 * tSys <= 0) {
    t1 = v0Ms > 0 ? -v0Ms / aCoastMs2 : 0;
    v1Ms = 0;
    sSysM = 0.5 * v0Ms * t1;
    stoppedInStage1 = true;
  } else {
    v1Ms = v0Ms + aCoastMs2 * tSys;
    sSysM = v0Ms * tSys + 0.5 * aCoastMs2 * tSys * tSys;
  }

  // 状态 2：建压爬坡段（含建压期早停二次方程精确求根）
  let tRiseUsed = 0;
  let v2Ms = v1Ms;
  let sRiseM = 0;
  let stoppedInStage2 = stoppedInStage1;

  if (!stoppedInStage1 && tRise > 0) {
    const vEndRise = v1Ms + (aCoastMs2 - 0.5 * aBrkMs2) * tRise;
    if (vEndRise <= 0) {
      // 解方程: -(aBrk / (2 * tRise)) * t^2 + aCoast * t + v1 = 0
      const A = aBrkMs2 / (2 * tRise);
      let tStar: number;
      if (A <= 1e-12) {
        tStar = aCoastMs2 < 0 ? Math.min(tRise, -v1Ms / aCoastMs2) : tRise;
      } else {
        const disc = Math.max(0, aCoastMs2 * aCoastMs2 + 4 * A * v1Ms);
        tStar = clamp((aCoastMs2 + Math.sqrt(disc)) / (2 * A), 0, tRise);
      }
      tRiseUsed = tStar;
      v2Ms = 0;
      sRiseM =
        v1Ms * tStar +
        0.5 * aCoastMs2 * tStar * tStar -
        (aBrkMs2 / (6 * tRise)) * tStar * tStar * tStar;
      stoppedInStage2 = true;
    } else {
      tRiseUsed = tRise;
      v2Ms = vEndRise;
      sRiseM = v1Ms * tRise + (0.5 * aCoastMs2 - aBrkMs2 / 6) * tRise * tRise;
    }
  }

  // 状态 3：稳态减速度段
  const tFull = stoppedInStage2 ? 0 : v2Ms / actualNetDecelMs2;
  const sFullM = stoppedInStage2 ? 0 : (v2Ms * v2Ms) / (2 * actualNetDecelMs2);

  const stopDistanceM = Math.max(0, sSysM + sRiseM + sFullM);
  const stopTimeSec = Math.max(0, t1 + tRiseUsed + tFull);
  const safetyMarginM = brakingEnv.senseRangeM - stopDistanceM;

  // 峰值机械制动功率（建压段与稳态段真实最大值）与分段回馈能量积分
  let peakBrakePowerW = fBrkTotalN * v2Ms;
  let regenEnergyJ = 0;
  const driveShare = getDriveAxleBrakeShare(physics.driveType, effectiveFrontRatio);

  // Stage 2 时间域固定步长梯形积分
  if (!stoppedInStage1 && tRiseUsed > 0) {
    const dt = Math.min(0.01, tRiseUsed / 20);
    const steps = Math.max(20, Math.ceil(tRiseUsed / dt));
    const h = tRiseUsed / steps;

    const evalStage2 = (tau: number) => {
      const ratio = tRise > 0 ? clamp(tau / tRise, 0, 1) : 1;
      const vTau = Math.max(
        0,
        v1Ms + aCoastMs2 * tau - (aBrkMs2 / (2 * tRise)) * tau * tau,
      );
      const fTotalTau = fBrkTotalN * ratio;
      const powerTau = fTotalTau * vTau;
      if (powerTau > peakBrakePowerW) {
        peakBrakePowerW = powerTau;
      }

      if (brakingEnv.brakeEnergyMode !== 'regen_blended') {
        return 0;
      }
      const zTau = zBrk * ratio;
      const fRegenCap = computeRegenForceCapN(vTau, zTau, physics, brakingEnv, massState, cosTheta);
      const fDriveTau = fTotalTau * driveShare;
      const fRegenActual = Math.min(fRegenCap, fDriveTau, fTotalTau);
      return fRegenActual * vTau;
    };

    let prevPowerRegen = evalStage2(0);
    for (let i = 1; i <= steps; i++) {
      const curPowerRegen = evalStage2(i * h);
      regenEnergyJ += 0.5 * (prevPowerRegen + curPowerRegen) * h;
      prevPowerRegen = curPowerRegen;
    }
  }

  // Stage 3 速度域 Δv = 0.2 m/s 梯形积分
  if (!stoppedInStage2 && brakingEnv.brakeEnergyMode === 'regen_blended' && v2Ms > REGEN_CUTOFF_SPEED_MS) {
    const vStart = Math.max(0, REGEN_CUTOFF_SPEED_MS);
    const vSpan = v2Ms - vStart;
    const steps = Math.max(1, Math.ceil(vSpan / ACCEL_INTEGRATION_DV_MS));
    const dv = vSpan / steps;
    const fDriveSteady = fBrkTotalN * driveShare;

    for (let i = 0; i < steps; i++) {
      const vLo = vStart + i * dv;
      const vHi = vLo + dv;
      const vMid = 0.5 * (vLo + vHi);
      const ds = (vMid * dv) / actualNetDecelMs2;
      const fRegenCap = computeRegenForceCapN(vMid, zBrk, physics, brakingEnv, massState, cosTheta);
      const fRegenActual = Math.min(fRegenCap, fDriveSteady, fBrkTotalN);
      regenEnergyJ += fRegenActual * ds;
    }
  }

  const sBrkM = Math.max(0, sRiseM + sFullM);
  const grossBrakingEnergyJ = Math.max(
    0,
    0.5 * m * v1Ms * v1Ms + (m * GRAVITY_MS2 * sinTheta - m * aRollMs2) * sBrkM,
  );
  const clampedRegenJ = Math.min(regenEnergyJ, grossBrakingEnergyJ);
  const frictionHeatJ = Math.max(0, grossBrakingEnergyJ - clampedRegenJ);

  return {
    mode,
    status: 'ok',
    requestedDecelMs2,
    actualNetDecelMs2,
    maxPossibleNetDecelMs2,
    zBrk,
    zTip,
    aRollMs2,
    aCoastMs2,
    aBrkMs2,
    v0Ms,
    v1Ms,
    v2Ms,
    sSysM,
    sRiseM,
    sFullM,
    stopDistanceM,
    stopTimeSec,
    safetyMarginM,
    frontAxleLoadN: loads.fzFrontN,
    rearAxleLoadN: loads.fzRearN,
    frontBrakeTorqueNm,
    rearBrakeTorqueNm,
    idealFrontRatio,
    rearLockupFirst,
    stoppieWarning,
    peakBrakePowerKw: peakBrakePowerW / 1000,
    totalFrictionHeatKj: frictionHeatJ / 1000,
    regenEnergyKj: clampedRegenJ / 1000,
    regenSharePct: grossBrakingEnergyJ > 1e-9 ? (clampedRegenJ / grossBrakingEnergyJ) * 100 : 0,
  };
}

/** 二分求感知距离约束下的最高安全巡航车速 v_safe (km/h) */
export function solveSafeCruiseSpeedKmh(
  mode: SizingBrakeMode,
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  massState: MassAndCgState,
  vMaxCapKmh = 200,
): number {
  const probe = evaluateBrakingMode(mode, 10, physics, brakingEnv, massState);
  if (probe.status === 'runaway') {
    return 0;
  }

  const fits = (vKmh: number): boolean => {
    const res = evaluateBrakingMode(mode, vKmh, physics, brakingEnv, massState);
    return res.status === 'ok' && res.stopDistanceM !== null && res.stopDistanceM <= brakingEnv.senseRangeM;
  };

  if (fits(vMaxCapKmh)) return vMaxCapKmh;

  let lo = 0;
  let hi = vMaxCapKmh;
  for (let i = 0; i < 48 && hi - lo > 1e-3; i++) {
    const mid = 0.5 * (lo + hi);
    if (fits(mid)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

// ============================================================================
// 主入口：L4 三档制动与距离曲线完整分析
// ============================================================================

export function computeBrakingAnalysis(
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  alpha: number,
  maxCurveSpeedKmh = 100,
): BrakingAnalysisResult {
  const validation = validatePhysicsInvariants(physics, alpha);
  if (!validation.valid) {
    return {
      valid: false,
      errors: validation.errors,
      warnings: validation.warnings,
      massState: null,
      modes: null,
      curve: [],
      vSafeByMode: { normal: 0, aeb: 0, mrm: 0 },
    };
  }

  const eff = validation.effectivePhysics;
  const massState = computeMassAndCg(eff, alpha);

  const normal = evaluateBrakingMode(
    'normal',
    brakingEnv.brakeInitialSpeedKmh,
    eff,
    brakingEnv,
    massState,
  );
  const aeb = evaluateBrakingMode(
    'aeb',
    brakingEnv.brakeInitialSpeedKmh,
    eff,
    brakingEnv,
    massState,
  );
  const mrm = evaluateBrakingMode(
    'mrm',
    brakingEnv.brakeInitialSpeedKmh,
    eff,
    brakingEnv,
    massState,
  );

  const upperSpeed = Math.max(maxCurveSpeedKmh, brakingEnv.brakeInitialSpeedKmh, 40);
  const steps = 25;
  const curve: BrakingCurvePoint[] = [];

  for (let i = 0; i <= steps; i++) {
    const speedKmh = (upperSpeed * i) / steps;
    const nPt = evaluateBrakingMode('normal', speedKmh, eff, brakingEnv, massState);
    const aPt = evaluateBrakingMode('aeb', speedKmh, eff, brakingEnv, massState);
    const mPt = evaluateBrakingMode('mrm', speedKmh, eff, brakingEnv, massState);
    curve.push({
      speedKmh,
      normalStopM: nPt.stopDistanceM,
      aebStopM: aPt.stopDistanceM,
      mrmStopM: mPt.stopDistanceM,
      aebSysM: aPt.sSysM,
      aebRiseM: aPt.sRiseM,
      aebFullM: aPt.sFullM,
    });
  }

  const vSafeCap = Math.max(upperSpeed * 1.5, 160);
  const vSafeByMode: Record<SizingBrakeMode, number> = {
    normal: solveSafeCruiseSpeedKmh('normal', eff, brakingEnv, massState, vSafeCap),
    aeb: solveSafeCruiseSpeedKmh('aeb', eff, brakingEnv, massState, vSafeCap),
    mrm: solveSafeCruiseSpeedKmh('mrm', eff, brakingEnv, massState, vSafeCap),
  };

  return {
    valid: true,
    errors: [],
    warnings: validation.warnings,
    massState,
    modes: { normal, aeb, mrm },
    curve,
    vSafeByMode,
  };
}
