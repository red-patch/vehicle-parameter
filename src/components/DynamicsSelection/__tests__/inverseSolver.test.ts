import { describe, it, expect } from 'vitest';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import {
  computeLongitudinalEnvelope,
  computeMassAndCg,
  integrateAccelerationToTarget,
  solveMaxGradeAtSpeed,
} from '../engine/longitudinalModel';
import { solveInverseSizing } from '../engine/inverseSolver';
import type { DynamicsWorkspaceState } from '../types';

describe('inverseSolver — 峰值/持续解耦、正反向闭合与一键回填', () => {
  it('应用一键回填补丁后，正向仿真严格满足爬坡、极速与加速目标（精度 < 0.05s / 0.05kW）', () => {
    const state: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      vehiclePhysics: {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        motorPeakPowerKw: 40,
        motorRatedPowerKw: 20,
        motorPeakTorqueNm: 140,
        motorRatedTorqueNm: 70,
        gearRatio: 14.0, // 过高，导致超过 60 km/h 转速上限
      },
      sizingTargets: {
        ...DEFAULT_WORKSPACE_STATE.sizingTargets,
        targetPeakGradePct: 22,
        targetPeakClimbSpeedKmh: 10,
        targetSustainedGradePct: 10,
        targetSustainedClimbSpeedKmh: 25,
        targetMaxSpeedKmh: 65,
        targetAccSpeedKmh: 50,
        targetAccTimeSec: 7.5,
      },
    };

    const inv = solveInverseSizing(state);
    expect(inv.valid).toBe(true);
    expect(inv.driveFeasible).toBe(true);
    expect(inv.canApplyPatch).toBe(true);
    expect(inv.applyPatch).not.toBeNull();
    expect(inv.tPeakMinNm).toBeGreaterThan(inv.tRatedMinNm);

    const patchedPhysics = {
      ...state.vehiclePhysics,
      ...inv.applyPatch!,
    };
    // 验证双重不变量
    expect(patchedPhysics.motorRatedTorqueNm).toBeLessThanOrEqual(patchedPhysics.motorPeakTorqueNm);
    expect(patchedPhysics.motorRatedPowerKw).toBeLessThanOrEqual(patchedPhysics.motorPeakPowerKw);

    const massFull = computeMassAndCg(patchedPhysics, 1);
    const peakClimb = solveMaxGradeAtSpeed(
      state.sizingTargets.targetPeakClimbSpeedKmh,
      patchedPhysics,
      massFull,
      state.brakingEnv.roadFrictionMu,
      'peak',
    );
    const ratedClimb = solveMaxGradeAtSpeed(
      state.sizingTargets.targetSustainedClimbSpeedKmh,
      patchedPhysics,
      massFull,
      state.brakingEnv.roadFrictionMu,
      'rated',
    );
    const env = computeLongitudinalEnvelope(patchedPhysics, state.brakingEnv.roadFrictionMu, 1);
    const acc = integrateAccelerationToTarget(
      state.sizingTargets.targetAccSpeedKmh,
      patchedPhysics,
      massFull,
      state.brakingEnv.roadFrictionMu,
    );

    expect(peakClimb.gradePct).toBeGreaterThanOrEqual(state.sizingTargets.targetPeakGradePct - 0.1);
    expect(ratedClimb.gradePct).toBeGreaterThanOrEqual(
      state.sizingTargets.targetSustainedGradePct - 0.1,
    );
    expect(env.maxSpeedFlatRatedKmh).toBeGreaterThanOrEqual(
      state.sizingTargets.targetMaxSpeedKmh - 0.5,
    );
    expect(acc.reachable).toBe(true);
    expect(acc.timeSec!).toBeLessThanOrEqual(state.sizingTargets.targetAccTimeSec + 0.05);
  });

  it('持续爬坡目标高于峰值爬坡目标时，T_eff 自动向上包络保证回填不违背 T_rt <= T_pk', () => {
    const state: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      sizingTargets: {
        ...DEFAULT_WORKSPACE_STATE.sizingTargets,
        targetPeakGradePct: 10,
        targetSustainedGradePct: 18,
      },
    };
    const inv = solveInverseSizing(state);
    expect(inv.valid).toBe(true);
    expect(inv.canApplyPatch).toBe(true);
    expect(inv.applyPatch!.motorPeakTorqueNm).toBeGreaterThanOrEqual(
      inv.applyPatch!.motorRatedTorqueNm,
    );
    expect(inv.applyPatch!.motorPeakPowerKw).toBeGreaterThanOrEqual(
      inv.applyPatch!.motorRatedPowerKw,
    );
  });

  it('大吨位高功率平台（P_pk ∈ (800, 1000] kW）可通过动态倍增上界精确反解', () => {
    const heavyTruck: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      vehiclePhysics: {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        curbWeightKg: 10000,
        payloadKg: 18000,
        wheelbaseMm: 4500,
        cgEmptyFromFrontMm: 2000,
        cgHeightEmptyMm: 1000,
        payloadCgFromFrontMm: 3000,
        payloadCgHeightMm: 1800,
        driveType: 'AWD',
        motorPeakPowerKw: 500,
        motorRatedPowerKw: 300,
        motorPeakTorqueNm: 2600,
        motorRatedTorqueNm: 1400,
        motorMaxRpm: 8000,
        gearRatio: 14.0,
        wheelRadiusMm: 500,
        frontalAreaM2: 7.5,
      },
      sizingTargets: {
        ...DEFAULT_WORKSPACE_STATE.sizingTargets,
        targetPeakGradePct: 20,
        targetPeakClimbSpeedKmh: 15,
        targetSustainedGradePct: 8,
        targetSustainedClimbSpeedKmh: 35,
        targetMaxSpeedKmh: 80,
        targetAccSpeedKmh: 80,
        targetAccTimeSec: 12.0,
      },
    };

    const inv = solveInverseSizing(heavyTruck);
    expect(inv.valid).toBe(true);
    expect(inv.driveFeasible).toBe(true);
    expect(inv.pPeakMinKw).not.toBeNull();
    expect(inv.pPeakMinKw!).toBeGreaterThan(800);
    expect(inv.pPeakMinKw!).toBeLessThanOrEqual(1050);
  });

  it('附着不足、加速不可达与制动翻倾奇点均正确标记原因并禁用非法回填', () => {
    // 1. 低附着陡坡 => adhesion_insufficient
    const lowMuState: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      brakingEnv: { ...DEFAULT_WORKSPACE_STATE.brakingEnv, roadFrictionMu: 0.2 },
      sizingTargets: { ...DEFAULT_WORKSPACE_STATE.sizingTargets, targetPeakGradePct: 30 },
    };
    const lowMuRes = solveInverseSizing(lowMuState);
    expect(lowMuRes.infeasibleReasons).toContain('adhesion_insufficient');
    expect(lowMuRes.canApplyPatch).toBe(false);

    // 2. 极短 0-80 加速时间 => infeasible_torque_or_adhesion
    const impossibleAcc: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      sizingTargets: {
        ...DEFAULT_WORKSPACE_STATE.sizingTargets,
        targetAccSpeedKmh: 80,
        targetAccTimeSec: 0.5,
      },
    };
    const accRes = solveInverseSizing(impossibleAcc);
    expect(accRes.infeasibleReasons).toContain('infeasible_torque_or_adhesion');
    expect(accRes.pPeakMinKw).toBeNull();
    expect(accRes.canApplyPatch).toBe(false);

    // 3. 制动翻倾奇点 => stoppie_infeasible & muMin = null
    const stoppieState: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      vehiclePhysics: {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        wheelbaseMm: 1500,
        cgEmptyFromFrontMm: 500,
        cgHeightEmptyMm: 1000, // z_tip = 0.5
      },
      loadView: { loadMode: 'empty', customLoadRatio: 0, compareDualEnvelope: false },
      brakingEnv: { ...DEFAULT_WORKSPACE_STATE.brakingEnv, brakeAebDecelMs2: 8.0 }, // z_req > 0.8 > 0.5
    };
    const stoppieRes = solveInverseSizing(stoppieState);
    expect(stoppieRes.stoppieInfeasible).toBe(true);
    expect(stoppieRes.muMin).toBeNull();
    expect(stoppieRes.infeasibleReasons).toContain('stoppie_infeasible');
  });

  it('双包络叠加自定义超载 α=1.3 时，反推扭矩严格大于常规双包络 {0, 1}', () => {
    const dualStd = solveInverseSizing({
      ...DEFAULT_WORKSPACE_STATE,
      loadView: { loadMode: 'full', customLoadRatio: 0.5, compareDualEnvelope: true },
    });
    const dualOverload = solveInverseSizing({
      ...DEFAULT_WORKSPACE_STATE,
      loadView: { loadMode: 'custom', customLoadRatio: 1.3, compareDualEnvelope: true },
    });
    expect(dualOverload.envelopeAlphas).toEqual([0, 1, 1.3]);
    expect(dualOverload.tPeakMinNm).toBeGreaterThan(dualStd.tPeakMinNm);
  });
});
