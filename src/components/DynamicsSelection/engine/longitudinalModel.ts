import {
  ACCEL_INTEGRATION_DV_MS,
  ACCEL_MIN_EPSILON_MS2,
  AIR_DENSITY_KGM3,
  GRADE_ANGLE_CAP_RAD,
  GRADE_BISECTION_MAX_ITER,
  GRADE_BISECTION_TOL_RAD,
  GRAVITY_MS2,
  MOTOR_POWER_TORQUE_CONST,
} from './constants';
import type {
  AccelCurvePoint,
  AccelTargetResult,
  ClimbBottleneck,
  DriveType,
  GradePointResult,
  LoadViewState,
  LongitudinalEnvelopeResult,
  MassAndCgState,
  PhysicsValidationResult,
  ValidationIssue,
  VehiclePhysicsParams,
} from '../types';

// ============================================================================
// 基础工具与两级全局物理不变量校验
// ============================================================================

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function resolveLoadAlpha(loadView: LoadViewState): number {
  switch (loadView.loadMode) {
    case 'empty':
      return 0;
    case 'full':
      return 1;
    case 'custom':
      return Math.max(0, loadView.customLoadRatio);
  }
}

/**
 * 双包络校验集合：
 * - compareDualEnvelope === false => [alpha_active]
 * - compareDualEnvelope === true  => 去重后的 {0, 1, alpha_active}
 */
export function resolveEnvelopeAlphas(loadView: LoadViewState): number[] {
  const active = resolveLoadAlpha(loadView);
  if (!loadView.compareDualEnvelope) {
    return [active];
  }
  const candidates = [0, 1, active];
  const unique: number[] = [];
  for (const alpha of candidates) {
    if (!unique.some((existing) => Math.abs(existing - alpha) < 1e-9)) {
      unique.push(alpha);
    }
  }
  return unique.sort((x, y) => x - y);
}

/** 精确坡度角换算（不做小角度近似） */
export function gradePctToTrig(gradePct: number): {
  thetaRad: number;
  sinTheta: number;
  cosTheta: number;
} {
  const denom = Math.hypot(100, gradePct);
  return {
    thetaRad: Math.atan(gradePct / 100),
    sinTheta: gradePct / denom,
    cosTheta: 100 / denom,
  };
}

/** 计算给定载重系数 alpha 下的整车总质量与合成质心（SI 单位） */
export function computeMassAndCg(
  physics: VehiclePhysicsParams,
  alpha: number,
): MassAndCgState {
  const m0 = physics.curbWeightKg;
  const mp = physics.payloadKg;
  const totalMassKg = m0 + alpha * mp;
  const wheelbaseM = physics.wheelbaseMm / 1000;
  const a0M = physics.cgEmptyFromFrontMm / 1000;
  const hg0M = physics.cgHeightEmptyMm / 1000;
  const apM = physics.payloadCgFromFrontMm / 1000;
  const hgpM = physics.payloadCgHeightMm / 1000;

  const safeMass = totalMassKg > 0 ? totalMassKg : 1;
  const aM = (m0 * a0M + alpha * mp * apM) / safeMass;
  const bM = wheelbaseM - aM;
  const hgM = (m0 * hg0M + alpha * mp * hgpM) / safeMass;

  return {
    alpha,
    totalMassKg,
    wheelbaseM,
    aM,
    bM,
    hgM,
    frontAxleShare: wheelbaseM > 0 ? bM / wheelbaseM : 0,
    rearAxleShare: wheelbaseM > 0 ? aM / wheelbaseM : 0,
  };
}

/**
 * 全局物理不变量两级校验契约：
 * - 一级（结构性硬不变量）：非法时返回 valid: false 并短路后续物理计算；
 * - 二级（关系性软不变量）：额定 > 峰值时钳制至峰值并返回非阻塞 warnings。
 */
export function validatePhysicsInvariants(
  physics: VehiclePhysicsParams,
  alpha: number,
): PhysicsValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!Number.isFinite(alpha) || alpha < 0) {
    errors.push({ field: 'customLoadRatio', message: '载重系数必须为非负有限数值' });
  }

  const massState = computeMassAndCg(physics, Math.max(0, Number.isFinite(alpha) ? alpha : 0));

  if (!Number.isFinite(massState.totalMassKg) || massState.totalMassKg <= 0) {
    errors.push({ field: 'curbWeightKg', message: '总质量 m(α) 必须大于 0' });
  }
  if (!Number.isFinite(physics.wheelbaseMm) || physics.wheelbaseMm <= 0) {
    errors.push({ field: 'wheelbaseMm', message: '轴距 L 必须大于 0' });
  }
  if (!Number.isFinite(physics.wheelRadiusMm) || physics.wheelRadiusMm <= 0) {
    errors.push({ field: 'wheelRadiusMm', message: '车轮滚动半径 rw 必须大于 0' });
  }
  if (!Number.isFinite(massState.hgM) || massState.hgM <= 0) {
    errors.push({ field: 'cgHeightEmptyMm', message: '合成质心高度 hg(α) 必须大于 0' });
  }
  if (!Number.isFinite(physics.gearRatio) || physics.gearRatio <= 0) {
    errors.push({ field: 'gearRatio', message: '主减速比 ig 必须大于 0' });
  }
  if (
    !Number.isFinite(physics.drivetrainEfficiency) ||
    physics.drivetrainEfficiency <= 0 ||
    physics.drivetrainEfficiency > 1
  ) {
    errors.push({ field: 'drivetrainEfficiency', message: '传动总效率 ηt 必须在 (0, 1] 范围内' });
  }
  if (!Number.isFinite(physics.rotationalMassFactor) || physics.rotationalMassFactor <= 0) {
    errors.push({ field: 'rotationalMassFactor', message: '旋转质量系数 δ 必须大于 0' });
  }
  if (!Number.isFinite(physics.motorMaxRpm) || physics.motorMaxRpm <= 0) {
    errors.push({ field: 'motorMaxRpm', message: '电机最高转速 nmax 必须大于 0' });
  }
  if (
    Number.isFinite(massState.aM) &&
    Number.isFinite(massState.wheelbaseM) &&
    massState.wheelbaseM > 0 &&
    (massState.aM <= 0 || massState.aM >= massState.wheelbaseM)
  ) {
    errors.push({
      field: 'cgEmptyFromFrontMm',
      message: '合成质心距前轴距离 a(α) 必须严格位于 (0, L) 之间',
    });
  }

  // 二级关系性软不变量：钳制并告警
  const effectivePhysics: VehiclePhysicsParams = { ...physics };

  if (effectivePhysics.motorRatedTorqueNm > effectivePhysics.motorPeakTorqueNm) {
    warnings.push({
      field: 'motorRatedTorqueNm',
      message: '额定扭矩高于峰值扭矩，计算层已按峰值扭矩钳制',
    });
    effectivePhysics.motorRatedTorqueNm = effectivePhysics.motorPeakTorqueNm;
  }

  if (effectivePhysics.motorRatedPowerKw > effectivePhysics.motorPeakPowerKw) {
    warnings.push({
      field: 'motorRatedPowerKw',
      message: '额定功率高于峰值功率，计算层已按峰值功率钳制',
    });
    effectivePhysics.motorRatedPowerKw = effectivePhysics.motorPeakPowerKw;
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    effectivePhysics,
  };
}

// ============================================================================
// 2.2 电驱峰值 / 额定双外特性模型（精确 30000/π 与超速优先截断）
// ============================================================================

export function computeMotorRpm(vMs: number, gearRatio: number, wheelRadiusM: number): number {
  return (60 * vMs * gearRatio) / (2 * Math.PI * wheelRadiusM);
}

export function computeMaxRpmSpeedMs(
  motorMaxRpm: number,
  gearRatio: number,
  wheelRadiusM: number,
): number {
  return (2 * Math.PI * wheelRadiusM * motorMaxRpm) / (60 * gearRatio);
}

export function computeBaseSpeedMs(
  powerKw: number,
  maxTorqueNm: number,
  gearRatio: number,
  wheelRadiusM: number,
): number {
  if (maxTorqueNm <= 0 || gearRatio <= 0) return 0;
  return (1000 * powerKw * wheelRadiusM) / (maxTorqueNm * gearRatio);
}

export function computeMotorTorqueAtRpm(
  rpm: number,
  maxTorqueNm: number,
  powerKw: number,
  maxRpm: number,
): number {
  if (rpm < 0 || rpm > maxRpm + 1e-9 || maxTorqueNm <= 0 || powerKw <= 0) {
    return 0;
  }
  const nBase = (MOTOR_POWER_TORQUE_CONST * powerKw) / maxTorqueNm;
  if (rpm <= Math.min(nBase, maxRpm)) {
    return maxTorqueNm;
  }
  return (MOTOR_POWER_TORQUE_CONST * powerKw) / rpm;
}

export function computeWheelDriveForceN(
  vMs: number,
  maxTorqueNm: number,
  powerKw: number,
  maxRpm: number,
  gearRatio: number,
  efficiency: number,
  wheelRadiusM: number,
): number {
  const vMax = computeMaxRpmSpeedMs(maxRpm, gearRatio, wheelRadiusM);
  if (vMs < 0 || vMs > vMax + 1e-12 || maxTorqueNm <= 0 || powerKw <= 0) {
    return 0;
  }
  const vBase = computeBaseSpeedMs(powerKw, maxTorqueNm, gearRatio, wheelRadiusM);
  if (vMs <= Math.min(vBase, vMax) || vMs <= 1e-9) {
    return (maxTorqueNm * gearRatio * efficiency) / wheelRadiusM;
  }
  return (1000 * powerKw * efficiency) / vMs;
}

// ============================================================================
// 2.3 行驶阻力、动态轴荷与附着爬坡极限
// ============================================================================

export function computeAeroDragN(vMs: number, dragCoeff: number, frontalAreaM2: number): number {
  return 0.5 * AIR_DENSITY_KGM3 * dragCoeff * frontalAreaM2 * vMs * vMs;
}

export function computeDrivingResistanceN(
  vMs: number,
  sinTheta: number,
  cosTheta: number,
  totalMassKg: number,
  rollingResistance: number,
  dragCoeff: number,
  frontalAreaM2: number,
): number {
  const mg = totalMassKg * GRAVITY_MS2;
  const fRollAndGrade = mg * (rollingResistance * cosTheta + sinTheta);
  const fAero = computeAeroDragN(vMs, dragCoeff, frontalAreaM2);
  return fRollAndGrade + fAero;
}

export function computeUphillAxleLoads(
  vMs: number,
  sinTheta: number,
  cosTheta: number,
  axMs2: number,
  massState: MassAndCgState,
  dragCoeff: number,
  frontalAreaM2: number,
): { fzFrontN: number; fzRearN: number; wheelieWarning: boolean } {
  const { totalMassKg: m, aM: a, hgM: hg, wheelbaseM: L } = massState;
  const fw = computeAeroDragN(vMs, dragCoeff, frontalAreaM2);
  const mgCos = m * GRAVITY_MS2 * cosTheta;
  const fzRearRaw =
    (m * GRAVITY_MS2 * (a * cosTheta + hg * sinTheta) + (m * axMs2 + fw) * hg) / L;
  const wheelieWarning = fzRearRaw > mgCos + 1e-9;
  const fzRearN = clamp(fzRearRaw, 0, Math.max(0, mgCos));
  const fzFrontN = Math.max(0, mgCos - fzRearN);
  return { fzFrontN, fzRearN, wheelieWarning };
}

export function computeDriveAdhesionForceN(
  driveType: DriveType,
  mu: number,
  fzFrontN: number,
  fzRearN: number,
  mgCosN: number,
): number {
  switch (driveType) {
    case 'FWD':
      return mu * fzFrontN;
    case 'RWD':
      return mu * fzRearN;
    case 'AWD':
      return mu * Math.max(0, mgCosN);
  }
}

/** 低速附着极限最大爬坡度（%），含 RWD μ*hg >= L 分母保护与抬头上限 */
export function computeLowSpeedAdhesionGradePct(
  driveType: DriveType,
  mu: number,
  rollingResistance: number,
  massState: MassAndCgState,
): number {
  const { aM: a, bM: b, hgM: hg, wheelbaseM: L } = massState;
  const tipTan = b / hg;
  let tanTheta = 0;

  if (driveType === 'FWD') {
    const raw = Math.max(0, (mu * b - rollingResistance * L) / (L + mu * hg));
    tanTheta = Math.min(tipTan, raw);
  } else if (driveType === 'RWD') {
    const raw =
      mu * hg < L
        ? Math.max(0, (mu * a - rollingResistance * L) / (L - mu * hg))
        : mu * a > rollingResistance * L
          ? Number.POSITIVE_INFINITY
          : 0;
    tanTheta = Math.min(tipTan, raw);
  } else {
    const raw = Math.max(0, mu - rollingResistance);
    tanTheta = Math.min(tipTan, raw);
  }

  const theta = Math.atan(Math.max(0, tanTheta));
  return 100 * Math.tan(theta);
}

/** 任意车速 v 下的前轴离地抬头临界角（rad） */
export function computeWheelieTipAngleRad(
  vMs: number,
  massState: MassAndCgState,
  dragCoeff: number,
  frontalAreaM2: number,
): number {
  const { totalMassKg: m, bM: b, hgM: hg } = massState;
  const fw = computeAeroDragN(vMs, dragCoeff, frontalAreaM2);
  const mg = m * GRAVITY_MS2;
  if (fw * hg >= mg * b) {
    return 0;
  }
  const ratio = clamp((fw * hg) / (mg * Math.hypot(b, hg)), -1, 1);
  return Math.max(0, Math.acos(ratio) - Math.atan(hg / b));
}

/** 确定性二分求解指定车速下的最大爬坡度与主导瓶颈 */
export function solveMaxGradeAtSpeed(
  speedKmh: number,
  physics: VehiclePhysicsParams,
  massState: MassAndCgState,
  mu: number,
  mode: 'peak' | 'rated',
): GradePointResult {
  const vMs = speedKmh / 3.6;
  const rwM = physics.wheelRadiusMm / 1000;
  const maxTorqueNm = mode === 'peak' ? physics.motorPeakTorqueNm : physics.motorRatedTorqueNm;
  const powerKw = mode === 'peak' ? physics.motorPeakPowerKw : physics.motorRatedPowerKw;

  const vMaxRpmMs = computeMaxRpmSpeedMs(physics.motorMaxRpm, physics.gearRatio, rwM);
  const vBaseMs = computeBaseSpeedMs(powerKw, maxTorqueNm, physics.gearRatio, rwM);

  const evalAtTheta = (theta: number) => {
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    const ft = computeWheelDriveForceN(
      vMs,
      maxTorqueNm,
      powerKw,
      physics.motorMaxRpm,
      physics.gearRatio,
      physics.drivetrainEfficiency,
      rwM,
    );
    const loads = computeUphillAxleLoads(
      vMs,
      sinTheta,
      cosTheta,
      0,
      massState,
      physics.dragCoeff,
      physics.frontalAreaM2,
    );
    const mgCos = massState.totalMassKg * GRAVITY_MS2 * cosTheta;
    const fPhi = computeDriveAdhesionForceN(
      physics.driveType,
      mu,
      loads.fzFrontN,
      loads.fzRearN,
      mgCos,
    );
    const fRes = computeDrivingResistanceN(
      vMs,
      sinTheta,
      cosTheta,
      massState.totalMassKg,
      physics.rollingResistance,
      physics.dragCoeff,
      physics.frontalAreaM2,
    );
    return {
      ft,
      fPhi,
      fRes,
      margin: Math.min(ft, fPhi) - fRes,
      wheelieWarning: loads.wheelieWarning,
    };
  };

  const determineBottleneck = (ft: number, fPhi: number): ClimbBottleneck => {
    if (vMs > vMaxRpmMs + 1e-12) return 'rpm';
    if (fPhi < ft - 1e-6) return 'adhesion';
    return vMs <= Math.min(vBaseMs, vMaxRpmMs) + 1e-9 ? 'torque' : 'power';
  };

  if (vMs > vMaxRpmMs + 1e-12) {
    const flat = evalAtTheta(0);
    return {
      speedKmh,
      gradePct: 0,
      gradeAngleRad: 0,
      driveForceN: 0,
      adhesionLimitN: flat.fPhi,
      resistForceN: flat.fRes,
      bottleneck: 'rpm',
      clamped: false,
      wheelieWarning: flat.wheelieWarning,
    };
  }

  const atFlat = evalAtTheta(0);
  if (atFlat.margin <= 0) {
    return {
      speedKmh,
      gradePct: 0,
      gradeAngleRad: 0,
      driveForceN: atFlat.ft,
      adhesionLimitN: atFlat.fPhi,
      resistForceN: atFlat.fRes,
      bottleneck: determineBottleneck(atFlat.ft, atFlat.fPhi),
      clamped: false,
      wheelieWarning: atFlat.wheelieWarning,
    };
  }

  const thetaTip = computeWheelieTipAngleRad(
    vMs,
    massState,
    physics.dragCoeff,
    physics.frontalAreaM2,
  );
  const thetaCap = Math.min(thetaTip, GRADE_ANGLE_CAP_RAD);

  if (thetaCap <= 0) {
    return {
      speedKmh,
      gradePct: 0,
      gradeAngleRad: 0,
      driveForceN: atFlat.ft,
      adhesionLimitN: atFlat.fPhi,
      resistForceN: atFlat.fRes,
      bottleneck: determineBottleneck(atFlat.ft, atFlat.fPhi),
      clamped: false,
      wheelieWarning: true,
    };
  }

  const atCap = evalAtTheta(thetaCap);
  if (atCap.margin >= 0) {
    return {
      speedKmh,
      gradePct: 100 * Math.tan(thetaCap),
      gradeAngleRad: thetaCap,
      driveForceN: atCap.ft,
      adhesionLimitN: atCap.fPhi,
      resistForceN: atCap.fRes,
      bottleneck: determineBottleneck(atCap.ft, atCap.fPhi),
      clamped: true,
      wheelieWarning: atCap.wheelieWarning,
    };
  }

  let lo = 0;
  let hi = thetaCap;
  for (let i = 0; i < GRADE_BISECTION_MAX_ITER && hi - lo >= GRADE_BISECTION_TOL_RAD; i++) {
    const mid = 0.5 * (lo + hi);
    if (evalAtTheta(mid).margin >= 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const finalEval = evalAtTheta(lo);
  return {
    speedKmh,
    gradePct: 100 * Math.tan(lo),
    gradeAngleRad: lo,
    driveForceN: finalEval.ft,
    adhesionLimitN: finalEval.fPhi,
    resistForceN: finalEval.fRes,
    bottleneck: determineBottleneck(finalEval.ft, finalEval.fPhi),
    clamped: false,
    wheelieWarning: finalEval.wheelieWarning,
  };
}

/** 求解平路最高车速（km/h，二分求解 Ft(v) >= Fres(v, 0) 且 Fphi(v, 0) >= Fres(v, 0)） */
export function solveFlatMaxSpeedKmh(
  physics: VehiclePhysicsParams,
  massState: MassAndCgState,
  mu: number,
  mode: 'peak' | 'rated',
): number {
  const rwM = physics.wheelRadiusMm / 1000;
  const maxTorqueNm = mode === 'peak' ? physics.motorPeakTorqueNm : physics.motorRatedTorqueNm;
  const powerKw = mode === 'peak' ? physics.motorPeakPowerKw : physics.motorRatedPowerKw;
  const vMaxRpmMs = computeMaxRpmSpeedMs(physics.motorMaxRpm, physics.gearRatio, rwM);

  const canHold = (vMs: number): boolean => {
    const ft = computeWheelDriveForceN(
      vMs,
      maxTorqueNm,
      powerKw,
      physics.motorMaxRpm,
      physics.gearRatio,
      physics.drivetrainEfficiency,
      rwM,
    );
    const loads = computeUphillAxleLoads(
      vMs,
      0,
      1,
      0,
      massState,
      physics.dragCoeff,
      physics.frontalAreaM2,
    );
    const mg = massState.totalMassKg * GRAVITY_MS2;
    const fPhi = computeDriveAdhesionForceN(physics.driveType, mu, loads.fzFrontN, loads.fzRearN, mg);
    const fRes = computeDrivingResistanceN(
      vMs,
      0,
      1,
      massState.totalMassKg,
      physics.rollingResistance,
      physics.dragCoeff,
      physics.frontalAreaM2,
    );
    return Math.min(ft, fPhi) >= fRes;
  };

  if (!canHold(0)) return 0;
  if (canHold(vMaxRpmMs)) return vMaxRpmMs * 3.6;

  let lo = 0;
  let hi = vMaxRpmMs;
  for (let i = 0; i < 60 && hi - lo > 1e-4; i++) {
    const mid = 0.5 * (lo + hi);
    if (canHold(mid)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo * 3.6;
}

// ============================================================================
// 2.3(3) 平路加速能力（耦合动态轴荷转移 + 旋转质量系数 δ）
// ============================================================================

export function computeFlatAccelerationAtSpeed(
  vMs: number,
  physics: VehiclePhysicsParams,
  massState: MassAndCgState,
  mu: number,
): {
  accelMs2: number;
  accelMotorMs2: number;
  accelAdhesionMs2: number;
  accelTipMs2: number;
} {
  const { totalMassKg: m, aM: a, bM: b, hgM: hg, wheelbaseM: L } = massState;
  const rwM = physics.wheelRadiusMm / 1000;
  const delta = physics.rotationalMassFactor;

  const ft = computeWheelDriveForceN(
    vMs,
    physics.motorPeakTorqueNm,
    physics.motorPeakPowerKw,
    physics.motorMaxRpm,
    physics.gearRatio,
    physics.drivetrainEfficiency,
    rwM,
  );
  const fw = computeAeroDragN(vMs, physics.dragCoeff, physics.frontalAreaM2);
  const fRes0 = computeDrivingResistanceN(
    vMs,
    0,
    1,
    m,
    physics.rollingResistance,
    physics.dragCoeff,
    physics.frontalAreaM2,
  );

  const accelMotorMs2 = (ft - fRes0) / (delta * m);
  const accelTipMs2 = (m * GRAVITY_MS2 * b - fw * hg) / (m * hg);
  const accelAwdMs2 = (mu * m * GRAVITY_MS2 - fRes0) / (delta * m);

  let accelAdhesionMs2: number;
  if (physics.driveType === 'FWD') {
    accelAdhesionMs2 =
      (mu * (m * GRAVITY_MS2 * b - fw * hg) - L * fRes0) / (m * (delta * L + mu * hg));
  } else if (physics.driveType === 'RWD') {
    if (delta * L > mu * hg) {
      accelAdhesionMs2 =
        (mu * (m * GRAVITY_MS2 * a + fw * hg) - L * fRes0) / (m * (delta * L - mu * hg));
    } else {
      const staticRearCanOvercome = mu * (m * GRAVITY_MS2 * a + fw * hg) > L * fRes0;
      accelAdhesionMs2 = staticRearCanOvercome ? Math.min(accelTipMs2, accelAwdMs2) : 0;
    }
  } else {
    accelAdhesionMs2 = accelAwdMs2;
  }

  const accelMs2 = Math.min(accelMotorMs2, accelAdhesionMs2, accelTipMs2);
  return {
    accelMs2,
    accelMotorMs2,
    accelAdhesionMs2,
    accelTipMs2,
  };
}

/** 梯形数值积分计算 0 -> targetSpeedKmh 加速时间与距离 */
export function integrateAccelerationToTarget(
  targetSpeedKmh: number,
  physics: VehiclePhysicsParams,
  massState: MassAndCgState,
  mu: number,
): AccelTargetResult {
  const targetMs = targetSpeedKmh / 3.6;
  const rwM = physics.wheelRadiusMm / 1000;
  const vMaxRpmMs = computeMaxRpmSpeedMs(physics.motorMaxRpm, physics.gearRatio, rwM);

  if (targetMs <= 0) {
    return {
      targetSpeedKmh,
      reachable: true,
      timeSec: 0,
      distanceM: 0,
      vMaxAchievedKmh: 0,
    };
  }

  let v = 0;
  let timeSec = 0;
  let distanceM = 0;
  let aPrev = computeFlatAccelerationAtSpeed(0, physics, massState, mu).accelMs2;

  if (aPrev <= ACCEL_MIN_EPSILON_MS2) {
    return {
      targetSpeedKmh,
      reachable: false,
      timeSec: null,
      distanceM: null,
      vMaxAchievedKmh: 0,
    };
  }

  while (v < targetMs - 1e-12) {
    if (v >= vMaxRpmMs - 1e-12) {
      return {
        targetSpeedKmh,
        reachable: false,
        timeSec: null,
        distanceM: null,
        vMaxAchievedKmh: v * 3.6,
      };
    }

    const vNext = Math.min(targetMs, v + ACCEL_INTEGRATION_DV_MS, vMaxRpmMs);
    const dv = vNext - v;
    if (dv <= 1e-12) {
      return {
        targetSpeedKmh,
        reachable: false,
        timeSec: null,
        distanceM: null,
        vMaxAchievedKmh: v * 3.6,
      };
    }

    const aNext = computeFlatAccelerationAtSpeed(vNext, physics, massState, mu).accelMs2;
    if (aNext <= ACCEL_MIN_EPSILON_MS2) {
      return {
        targetSpeedKmh,
        reachable: false,
        timeSec: null,
        distanceM: null,
        vMaxAchievedKmh: v * 3.6,
      };
    }

    const invAvg = 0.5 * (1 / aPrev + 1 / aNext);
    const dt = dv * invAvg;
    const ds = 0.5 * (v + vNext) * dt;
    timeSec += dt;
    distanceM += ds;
    v = vNext;
    aPrev = aNext;
  }

  return {
    targetSpeedKmh,
    reachable: true,
    timeSec,
    distanceM,
    vMaxAchievedKmh: targetSpeedKmh,
  };
}

/** 生成用于图谱展示的加速与速度-时间曲线 */
export function buildAccelCurve(
  physics: VehiclePhysicsParams,
  massState: MassAndCgState,
  mu: number,
): AccelCurvePoint[] {
  const rwM = physics.wheelRadiusMm / 1000;
  const vMaxRpmMs = computeMaxRpmSpeedMs(physics.motorMaxRpm, physics.gearRatio, rwM);
  const maxPlotMs = Math.max(vMaxRpmMs, 80 / 3.6);
  const stepMs = ACCEL_INTEGRATION_DV_MS;
  const points: AccelCurvePoint[] = [];

  let v = 0;
  let timeSec = 0;
  let distanceM = 0;
  let stillAccelerating = true;

  const first = computeFlatAccelerationAtSpeed(0, physics, massState, mu);
  if (first.accelMs2 <= ACCEL_MIN_EPSILON_MS2) {
    stillAccelerating = false;
  }
  points.push({
    speedKmh: 0,
    accelMs2: first.accelMs2,
    accelMotorMs2: first.accelMotorMs2,
    accelAdhesionMs2: first.accelAdhesionMs2,
    accelTipMs2: first.accelTipMs2,
    timeSec: 0,
    distanceM: 0,
  });

  let aPrev = first.accelMs2;
  let sampleCounter = 0;

  while (v < maxPlotMs - 1e-9) {
    const vNext = Math.min(maxPlotMs, v + stepMs);
    const dv = vNext - v;
    const cur = computeFlatAccelerationAtSpeed(vNext, physics, massState, mu);

    if (stillAccelerating) {
      if (vNext > vMaxRpmMs + 1e-9 || cur.accelMs2 <= ACCEL_MIN_EPSILON_MS2) {
        stillAccelerating = false;
      } else {
        const dt = dv * 0.5 * (1 / aPrev + 1 / cur.accelMs2);
        timeSec += dt;
        distanceM += 0.5 * (v + vNext) * dt;
      }
    }

    sampleCounter++;
    // 每 5 步（1.0 m/s = 3.6 km/h）或终点采样输出用于 SVG 渲染
    if (sampleCounter % 5 === 0 || Math.abs(vNext - maxPlotMs) < 1e-9) {
      points.push({
        speedKmh: vNext * 3.6,
        accelMs2: cur.accelMs2,
        accelMotorMs2: cur.accelMotorMs2,
        accelAdhesionMs2: cur.accelAdhesionMs2,
        accelTipMs2: cur.accelTipMs2,
        timeSec: stillAccelerating ? timeSec : null,
        distanceM: stillAccelerating ? distanceM : null,
      });
    }

    v = vNext;
    aPrev = cur.accelMs2;
  }

  return points;
}

// ============================================================================
// 主入口：完整纵向驱动-爬坡-加速外特性包络
// ============================================================================

export function computeLongitudinalEnvelope(
  physics: VehiclePhysicsParams,
  mu: number,
  alpha: number,
  curveSampleCount = 40,
): LongitudinalEnvelopeResult {
  const validation = validatePhysicsInvariants(physics, alpha);
  const emptyAccel = (targetSpeedKmh: number): AccelTargetResult => ({
    targetSpeedKmh,
    reachable: false,
    timeSec: null,
    distanceM: null,
    vMaxAchievedKmh: 0,
  });

  if (!validation.valid) {
    return {
      valid: false,
      errors: validation.errors,
      warnings: validation.warnings,
      massState: null,
      vBasePeakKmh: 0,
      vBaseRatedKmh: 0,
      vMaxRpmKmh: 0,
      maxSpeedFlatPeakKmh: 0,
      maxSpeedFlatRatedKmh: 0,
      lowSpeedAdhesionGradePct: 0,
      maxPeakGrade: null,
      maxRatedGrade: null,
      peakCurve: [],
      ratedCurve: [],
      accel30: emptyAccel(30),
      accel50: emptyAccel(50),
      accel80: emptyAccel(80),
      accelCurve: [],
    };
  }

  const eff = validation.effectivePhysics;
  const massState = computeMassAndCg(eff, alpha);
  const rwM = eff.wheelRadiusMm / 1000;

  const vBasePeakKmh =
    computeBaseSpeedMs(eff.motorPeakPowerKw, eff.motorPeakTorqueNm, eff.gearRatio, rwM) * 3.6;
  const vBaseRatedKmh =
    computeBaseSpeedMs(eff.motorRatedPowerKw, eff.motorRatedTorqueNm, eff.gearRatio, rwM) * 3.6;
  const vMaxRpmKmh = computeMaxRpmSpeedMs(eff.motorMaxRpm, eff.gearRatio, rwM) * 3.6;

  const maxSpeedFlatPeakKmh = solveFlatMaxSpeedKmh(eff, massState, mu, 'peak');
  const maxSpeedFlatRatedKmh = solveFlatMaxSpeedKmh(eff, massState, mu, 'rated');
  const lowSpeedAdhesionGradePct = computeLowSpeedAdhesionGradePct(
    eff.driveType,
    mu,
    eff.rollingResistance,
    massState,
  );

  const maxCurveSpeedKmh = Math.max(vMaxRpmKmh, 10);
  const steps = Math.max(10, curveSampleCount);
  const peakCurve: GradePointResult[] = [];
  const ratedCurve: GradePointResult[] = [];

  for (let i = 0; i <= steps; i++) {
    const speedKmh = (maxCurveSpeedKmh * i) / steps;
    peakCurve.push(solveMaxGradeAtSpeed(speedKmh, eff, massState, mu, 'peak'));
    ratedCurve.push(solveMaxGradeAtSpeed(speedKmh, eff, massState, mu, 'rated'));
  }

  const maxPeakGrade = peakCurve[0] ?? null;
  const maxRatedGrade = ratedCurve[0] ?? null;

  const accel30 = integrateAccelerationToTarget(30, eff, massState, mu);
  const accel50 = integrateAccelerationToTarget(50, eff, massState, mu);
  const accel80 = integrateAccelerationToTarget(80, eff, massState, mu);
  const accelCurve = buildAccelCurve(eff, massState, mu);

  return {
    valid: true,
    errors: [],
    warnings: validation.warnings,
    massState,
    vBasePeakKmh,
    vBaseRatedKmh,
    vMaxRpmKmh,
    maxSpeedFlatPeakKmh,
    maxSpeedFlatRatedKmh,
    lowSpeedAdhesionGradePct,
    maxPeakGrade,
    maxRatedGrade,
    peakCurve,
    ratedCurve,
    accel30,
    accel50,
    accel80,
    accelCurve,
  };
}
