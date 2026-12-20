import { GRAVITY_MS2, INVERSE_PEAK_POWER_HARD_CAP_KW } from './constants';
import {
  clamp,
  computeDriveAdhesionForceN,
  computeDrivingResistanceN,
  computeMassAndCg,
  computeUphillAxleLoads,
  computeWheelieTipAngleRad,
  gradePctToTrig,
  integrateAccelerationToTarget,
  resolveEnvelopeAlphas,
  validatePhysicsInvariants,
} from './longitudinalModel';
import {
  computeBrakingAxleLoads,
  computeIdealFrontBrakeRatio,
  getRequestedDecelForMode,
  solveSafeCruiseSpeedKmh,
} from './brakingModel';
import type {
  DynamicsWorkspaceState,
  InverseApplyPatch,
  InverseInfeasibleReason,
  InverseSizingResult,
  ValidationIssue,
  VehiclePhysicsParams,
} from '../types';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function ceilToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil((value - 1e-9) / step) * step;
}

/**
 * 2.5 反向指标选型求解器（Requirements -> Hardware Envelope）
 * 解耦求解顺序：i_g,max -> i_g,eff -> T_pk,min / T_rt,min -> P_rt,min -> P_pk,min -> 制动边界 -> 原子补丁
 */
export function solveInverseSizing(state: DynamicsWorkspaceState): InverseSizingResult {
  const { vehiclePhysics, brakingEnv, loadView, sizingTargets } = state;
  const envelopeAlphas = resolveEnvelopeAlphas(loadView);

  const allErrors: ValidationIssue[] = [];
  const allWarnings: ValidationIssue[] = [];
  let effectivePhysics: VehiclePhysicsParams = vehiclePhysics;

  for (const alpha of envelopeAlphas) {
    const check = validatePhysicsInvariants(vehiclePhysics, alpha);
    if (!check.valid) {
      allErrors.push(...check.errors);
    }
    if (allWarnings.length === 0 && check.warnings.length > 0) {
      allWarnings.push(...check.warnings);
    }
    effectivePhysics = check.effectivePhysics;
  }

  if (
    !Number.isFinite(sizingTargets.targetMaxSpeedKmh) ||
    sizingTargets.targetMaxSpeedKmh <= 0
  ) {
    allErrors.push({ field: 'targetMaxSpeedKmh', message: '目标最高车速必须大于 0' });
  }
  if (!Number.isFinite(sizingTargets.targetAccTimeSec) || sizingTargets.targetAccTimeSec <= 0) {
    allErrors.push({ field: 'targetAccTimeSec', message: '目标加速时间必须大于 0' });
  }

  if (allErrors.length > 0) {
    return {
      valid: false,
      errors: allErrors,
      warnings: allWarnings,
      envelopeAlphas,
      iGearMax: 0,
      iGearMinCurrentMotor: 0,
      iGearEff: 0,
      gearWindowEmpty: true,
      tPeakMinNm: 0,
      tRatedMinNm: 0,
      tEffNm: 0,
      pRatedMinKw: 0,
      pPeakMinKw: null,
      driveFeasible: false,
      brakingFeasible: false,
      stoppieInfeasible: false,
      infeasibleReasons: ['invalid_input'],
      muMin: null,
      frontBrakeTorqueMinNm: null,
      rearBrakeTorqueMinNm: null,
      vSafeKmh: 0,
      canApplyPatch: false,
      applyPatch: null,
    };
  }

  const rwM = effectivePhysics.wheelRadiusMm / 1000;
  const eta = effectivePhysics.drivetrainEfficiency;
  const mu = brakingEnv.roadFrictionMu;

  // 1. 最高转速速比上限与有效速比
  const vMaxReqMs = sizingTargets.targetMaxSpeedKmh / 3.6;
  const iGearMax = (2 * Math.PI * rwM * effectivePhysics.motorMaxRpm) / (60 * vMaxReqMs);
  const iGearEff = Math.min(effectivePhysics.gearRatio, iGearMax);

  const vPkClimbMs = sizingTargets.targetPeakClimbSpeedKmh / 3.6;
  const vRtClimbMs = sizingTargets.targetSustainedClimbSpeedKmh / 3.6;
  const trigPk = gradePctToTrig(sizingTargets.targetPeakGradePct);
  const trigRt = gradePctToTrig(sizingTargets.targetSustainedGradePct);
  const trigVmax = gradePctToTrig(sizingTargets.targetVmaxGradePct);

  let iGearMinCurrentMotor = 0;
  let tPeakMinNm = 0;
  let tRatedMinNm = 0;
  let pRatedMinKw = 0;
  let pClimbPkKw = 0;
  let adhesionInsufficient = false;

  const massStates = envelopeAlphas.map((alpha) => computeMassAndCg(effectivePhysics, alpha));

  // 2 & 3. 跨包络求解最低峰值扭矩、最低额定扭矩、最低额定功率及附着校验
  for (const massState of massStates) {
    const fReqPk = computeDrivingResistanceN(
      vPkClimbMs,
      trigPk.sinTheta,
      trigPk.cosTheta,
      massState.totalMassKg,
      effectivePhysics.rollingResistance,
      effectivePhysics.dragCoeff,
      effectivePhysics.frontalAreaM2,
    );
    const fReqRt = computeDrivingResistanceN(
      vRtClimbMs,
      trigRt.sinTheta,
      trigRt.cosTheta,
      massState.totalMassKg,
      effectivePhysics.rollingResistance,
      effectivePhysics.dragCoeff,
      effectivePhysics.frontalAreaM2,
    );
    const fReqVmax = computeDrivingResistanceN(
      vMaxReqMs,
      trigVmax.sinTheta,
      trigVmax.cosTheta,
      massState.totalMassKg,
      effectivePhysics.rollingResistance,
      effectivePhysics.dragCoeff,
      effectivePhysics.frontalAreaM2,
    );

    if (effectivePhysics.motorPeakTorqueNm > 0) {
      iGearMinCurrentMotor = Math.max(
        iGearMinCurrentMotor,
        (fReqPk * rwM) / (effectivePhysics.motorPeakTorqueNm * eta),
      );
    }

    tPeakMinNm = Math.max(tPeakMinNm, (fReqPk * rwM) / (iGearEff * eta));
    tRatedMinNm = Math.max(tRatedMinNm, (fReqRt * rwM) / (iGearEff * eta));

    const pClimbRtAlpha = (fReqRt * vRtClimbMs) / (1000 * eta);
    const pVmaxAlpha = (fReqVmax * vMaxReqMs) / (1000 * eta);
    pRatedMinKw = Math.max(pRatedMinKw, pClimbRtAlpha, pVmaxAlpha);
    pClimbPkKw = Math.max(pClimbPkKw, (fReqPk * vPkClimbMs) / (1000 * eta));

    // 附着与抬头可行性校验（覆盖空载/满载/超载所有包络态）
    const checkClimbAdhesion = (
      vMs: number,
      trig: { thetaRad: number; sinTheta: number; cosTheta: number },
      fReq: number,
    ): boolean => {
      const thetaTip = computeWheelieTipAngleRad(
        vMs,
        massState,
        effectivePhysics.dragCoeff,
        effectivePhysics.frontalAreaM2,
      );
      if (trig.thetaRad > thetaTip + 1e-9) return false;
      const loads = computeUphillAxleLoads(
        vMs,
        trig.sinTheta,
        trig.cosTheta,
        0,
        massState,
        effectivePhysics.dragCoeff,
        effectivePhysics.frontalAreaM2,
      );
      const mgCos = massState.totalMassKg * GRAVITY_MS2 * trig.cosTheta;
      const fPhi = computeDriveAdhesionForceN(
        effectivePhysics.driveType,
        mu,
        loads.fzFrontN,
        loads.fzRearN,
        mgCos,
      );
      return fPhi >= fReq - 1e-6;
    };

    if (
      !checkClimbAdhesion(vPkClimbMs, trigPk, fReqPk) ||
      !checkClimbAdhesion(vRtClimbMs, trigRt, fReqRt) ||
      !checkClimbAdhesion(vMaxReqMs, trigVmax, fReqVmax)
    ) {
      adhesionInsufficient = true;
    }
  }

  const gearWindowEmpty = iGearMinCurrentMotor > iGearMax + 1e-9;

  // 4. 最低峰值功率 P_pk,min（动态倍增上界 + 平台期预检 + 二分）
  const tEffNm = Math.max(effectivePhysics.motorPeakTorqueNm, tPeakMinNm, tRatedMinNm);
  const pLo = Math.max(pRatedMinKw, pClimbPkKw);

  let pPeakMinKw: number | null = null;
  let pPeakFeasible = false;

  const meetsAccelTarget = (candidatePowerKw: number): boolean => {
    const trialPhysics: VehiclePhysicsParams = {
      ...effectivePhysics,
      gearRatio: iGearEff,
      motorPeakTorqueNm: tEffNm,
      motorPeakPowerKw: candidatePowerKw,
    };
    for (const massState of massStates) {
      const res = integrateAccelerationToTarget(
        sizingTargets.targetAccSpeedKmh,
        trialPhysics,
        massState,
        mu,
      );
      if (!res.reachable || res.timeSec === null || res.timeSec > sizingTargets.targetAccTimeSec) {
        return false;
      }
    }
    return true;
  };

  if (Number.isFinite(pLo) && pLo <= INVERSE_PEAK_POWER_HARD_CAP_KW) {
    if (meetsAccelTarget(pLo)) {
      pPeakMinKw = pLo;
      pPeakFeasible = true;
    } else {
      let pHi = Math.min(INVERSE_PEAK_POWER_HARD_CAP_KW, Math.max(1000, 2 * pLo));
      let bracketed = meetsAccelTarget(pHi);

      while (!bracketed && pHi < INVERSE_PEAK_POWER_HARD_CAP_KW) {
        pHi = Math.min(INVERSE_PEAK_POWER_HARD_CAP_KW, pHi * 2);
        bracketed = meetsAccelTarget(pHi);
      }

      if (bracketed) {
        let lo = pLo;
        let hi = pHi;
        for (let i = 0; i < 50 && hi - lo > 1e-3; i++) {
          const mid = 0.5 * (lo + hi);
          if (meetsAccelTarget(mid)) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        pPeakMinKw = hi;
        pPeakFeasible = hi <= INVERSE_PEAK_POWER_HARD_CAP_KW && Number.isFinite(hi);
      }
    }
  }

  // 5. 制动硬件底线、mu_min（含翻倾奇点保护）与 v_safe（跨双包络取最严苛）
  const trigDown = gradePctToTrig(brakingEnv.downhillGradePct);
  const aRollMs2 = brakingEnv.includeBrakeRollingResistance
    ? GRAVITY_MS2 * effectivePhysics.rollingResistance * trigDown.cosTheta
    : 0;
  const aReqBrk = getRequestedDecelForMode(brakingEnv, sizingTargets.sizingBrakeMode);
  const zReq = Math.max(0, (aReqBrk - aRollMs2) / GRAVITY_MS2 + trigDown.sinTheta);

  let stoppieInfeasible = false;
  let maxMuMin = 0;
  let maxFrontBrakeTorqueMin = 0;
  let maxRearBrakeTorqueMin = 0;
  let minVSafeKmh = Number.POSITIVE_INFINITY;

  for (const massState of massStates) {
    const zTip = (massState.aM * trigDown.cosTheta) / massState.hgM;
    if (zReq >= zTip - 1e-9) {
      stoppieInfeasible = true;
    } else {
      const fTotalN = massState.totalMassKg * GRAVITY_MS2 * zReq;
      let betaEff: number;
      let muMinAlpha: number;

      if (brakingEnv.brakeAllocationMode === 'ideal_ebd') {
        muMinAlpha = trigDown.cosTheta > 1e-12 ? zReq / trigDown.cosTheta : Number.POSITIVE_INFINITY;
        betaEff = computeIdealFrontBrakeRatio(zReq, massState, trigDown.cosTheta);
      } else {
        betaEff = clamp(brakingEnv.frontBrakeRatio, 0, 1);
        const loads = computeBrakingAxleLoads(zReq, massState, trigDown.cosTheta);
        const fFront = betaEff * fTotalN;
        const fRear = (1 - betaEff) * fTotalN;
        const phiF =
          loads.fzFrontN > 1e-9
            ? fFront / loads.fzFrontN
            : fFront > 1e-9
              ? Number.POSITIVE_INFINITY
              : 0;
        const phiR =
          loads.fzRearN > 1e-9
            ? fRear / loads.fzRearN
            : fRear > 1e-9
              ? Number.POSITIVE_INFINITY
              : 0;
        muMinAlpha = Math.max(phiF, phiR);
      }

      maxMuMin = Math.max(maxMuMin, muMinAlpha);
      maxFrontBrakeTorqueMin = Math.max(maxFrontBrakeTorqueMin, betaEff * fTotalN * rwM);
      maxRearBrakeTorqueMin = Math.max(maxRearBrakeTorqueMin, (1 - betaEff) * fTotalN * rwM);
    }

    const vSafeAlpha = solveSafeCruiseSpeedKmh(
      sizingTargets.sizingBrakeMode,
      effectivePhysics,
      brakingEnv,
      massState,
      Math.max(sizingTargets.targetMaxSpeedKmh * 1.5, 160),
    );
    minVSafeKmh = Math.min(minVSafeKmh, vSafeAlpha);
  }

  const infeasibleReasons: InverseInfeasibleReason[] = [];
  if (adhesionInsufficient) {
    infeasibleReasons.push('adhesion_insufficient');
  }
  if (!pPeakFeasible) {
    infeasibleReasons.push('infeasible_torque_or_adhesion');
  }
  if (stoppieInfeasible) {
    infeasibleReasons.push('stoppie_infeasible');
  }

  const driveFeasible = !adhesionInsufficient && pPeakFeasible;
  const muMin = stoppieInfeasible ? null : maxMuMin;
  const frontBrakeTorqueMinNm = stoppieInfeasible ? null : maxFrontBrakeTorqueMin;
  const rearBrakeTorqueMinNm = stoppieInfeasible ? null : maxRearBrakeTorqueMin;
  const brakingFeasible = !stoppieInfeasible && muMin !== null && muMin <= mu + 1e-9;

  // 一键回填原子补丁（满足双重不变量 T_rt,min <= T_rt <= T_pk 与 P_rt <= P_pk）
  const canApplyPatch =
    driveFeasible &&
    pPeakMinKw !== null &&
    Number.isFinite(pPeakMinKw) &&
    pPeakMinKw <= INVERSE_PEAK_POWER_HARD_CAP_KW;

  let applyPatch: InverseApplyPatch | null = null;
  if (canApplyPatch && pPeakMinKw !== null) {
    const nextGearRatio = round2(iGearEff);
    const nextPeakTorque = ceilToStep(tEffNm, 5);
    const nextRatedPower = Math.max(effectivePhysics.motorRatedPowerKw, ceilToStep(pRatedMinKw, 1));
    const nextPeakPower = Math.max(
      effectivePhysics.motorPeakPowerKw,
      nextRatedPower,
      ceilToStep(Math.max(pPeakMinKw, pRatedMinKw), 1),
    );
    const nextRatedTorque = Math.min(
      nextPeakTorque,
      Math.max(effectivePhysics.motorRatedTorqueNm, ceilToStep(tRatedMinNm, 5)),
    );

    applyPatch = {
      gearRatio: nextGearRatio,
      motorPeakTorqueNm: nextPeakTorque,
      motorRatedPowerKw: nextRatedPower,
      motorPeakPowerKw: nextPeakPower,
      motorRatedTorqueNm: nextRatedTorque,
    };
  }

  return {
    valid: true,
    errors: [],
    warnings: allWarnings,
    envelopeAlphas,
    iGearMax,
    iGearMinCurrentMotor,
    iGearEff,
    gearWindowEmpty,
    tPeakMinNm,
    tRatedMinNm,
    tEffNm,
    pRatedMinKw,
    pPeakMinKw,
    driveFeasible,
    brakingFeasible,
    stoppieInfeasible,
    infeasibleReasons,
    muMin,
    frontBrakeTorqueMinNm,
    rearBrakeTorqueMinNm,
    vSafeKmh: Number.isFinite(minVSafeKmh) ? minVSafeKmh : 0,
    canApplyPatch,
    applyPatch,
  };
}
