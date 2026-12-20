import { describe, expect, it } from 'vitest';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import { computeLongitudinalEnvelope, resolveLoadAlpha } from '../engine/longitudinalModel';
import { computeBrakingAnalysis } from '../engine/brakingModel';
import { solveInverseSizing } from '../engine/inverseSolver';
import { runDynamicsHealthCheck } from '../engine/dynamicsHealthCheck';
import type { DynamicsWorkspaceState } from '../types';

function evalChecks(workspace: DynamicsWorkspaceState) {
  const alpha = resolveLoadAlpha(workspace.loadView);
  const longitudinal = computeLongitudinalEnvelope(
    workspace.vehiclePhysics,
    workspace.brakingEnv.roadFrictionMu,
    alpha,
  );
  const braking = computeBrakingAnalysis(
    workspace.vehiclePhysics,
    workspace.brakingEnv,
    alpha,
    Math.max(100, workspace.sizingTargets.targetMaxSpeedKmh + 20),
  );
  const inverse = solveInverseSizing(workspace);
  return runDynamicsHealthCheck({
    workspace,
    longitudinal,
    braking,
    inverse,
    worstDualPeakGradePct: null,
  });
}

describe('dynamicsHealthCheck', () => {
  it('默认 2.5t Robovan 基线应全部通过体检', () => {
    const checks = evalChecks(DEFAULT_WORKSPACE_STATE);
    expect(checks).toHaveLength(6);
    expect(checks.filter((c) => c.status === 'fail')).toHaveLength(0);
  });

  it('低附着雨雪路面与超速目标应触发附着与极速异常', () => {
    const ws: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      brakingEnv: {
        ...DEFAULT_WORKSPACE_STATE.brakingEnv,
        roadFrictionMu: 0.18,
        brakeInitialSpeedKmh: 90,
        senseRangeM: 40,
      },
      sizingTargets: {
        ...DEFAULT_WORKSPACE_STATE.sizingTargets,
        targetPeakGradePct: 25,
        targetMaxSpeedKmh: 150,
      },
    };
    const checks = evalChecks(ws);
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.adhesion_limit.status).toBe('fail');
    expect(byId.aeb_safety_margin.status).toBe('fail');
    expect(byId.vmax_rpm_match.status).toBe('fail');
  });

  it('电机峰值功率低于额定功率时应触发 fail', () => {
    const ws: DynamicsWorkspaceState = {
      ...DEFAULT_WORKSPACE_STATE,
      vehiclePhysics: {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        motorPeakPowerKw: 30,
        motorRatedPowerKw: 45,
      },
    };
    const checks = evalChecks(ws);
    const ratio = checks.find((c) => c.id === 'peak_rated_ratio');
    expect(ratio?.status).toBe('fail');
  });
});
