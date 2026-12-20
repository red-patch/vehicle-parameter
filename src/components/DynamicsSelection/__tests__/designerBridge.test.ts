import { describe, expect, it } from 'vitest';
import { INITIAL_PARAMS, deriveAllMetrics } from '../../VehicleDesigner/deriveParams';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import {
  buildDesignerTransferFromDynamics,
  mapDesignerToDynamics,
  resolveDesignerTransferPatch,
} from '../engine/designerBridge';

describe('designerBridge', () => {
  it('maps VehicleDesigner params & derived metrics into DynamicsSelection payload', () => {
    const derived = deriveAllMetrics(INITIAL_PARAMS);
    const payload = mapDesignerToDynamics(INITIAL_PARAMS, derived, '整车设计测试');

    expect(payload.physics.wheelbaseMm).toBe(Math.round(INITIAL_PARAMS.wheelbase));
    expect(payload.physics.wheelRadiusMm).toBe(Math.round(INITIAL_PARAMS.wheelRadius));
    expect(payload.physics.curbWeightKg).toBe(Math.round(derived.curbWeightKg));
    expect(payload.physics.frontalAreaM2).toBeCloseTo(derived.frontalAreaM2, 2);
    expect(payload.targetMaxSpeedKmh).toBe(INITIAL_PARAMS.targetMaxSpeedKmh);
  });

  it('clears tireSpec when wheelRadius changes and conflicts with existing tireSpec', () => {
    const derived = deriveAllMetrics(INITIAL_PARAMS);
    const transfer = buildDesignerTransferFromDynamics(
      {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        wheelRadiusMm: 420,
        curbWeightKg: 1800,
      },
      75,
    );

    const resolved = resolveDesignerTransferPatch(
      { ...INITIAL_PARAMS, tireSpec: '195/65R15' },
      derived,
      transfer,
    );

    expect(resolved.tireSpecCleared).toBe(true);
    expect(resolved.finalPatch.tireSpec).toBe('');
    expect(resolved.finalPatch.targetMaxSpeedKmh).toBe(75);
  });

  it('converts targetCurbWeightKg to chassisMassOverrideKg when positive, or warns without overwriting when <= 0', () => {
    const derived = deriveAllMetrics(INITIAL_PARAMS);
    const nonChassisMass =
      derived.batteryMassKg + derived.bodyMassKg + derived.sensorKitMassKg;

    // Positive chassisMass case
    const okTransfer = buildDesignerTransferFromDynamics(
      {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        curbWeightKg: Math.round(nonChassisMass + 650),
      },
      70,
    );
    const okResolved = resolveDesignerTransferPatch(INITIAL_PARAMS, derived, okTransfer);
    expect(okResolved.curbWeightApplied).toBe(true);
    expect(okResolved.finalPatch.chassisMassOverrideKg).toBe(650);
    expect(okResolved.curbWeightWarning).toBeNull();

    // Non-positive chassisMass case -> must not overwrite chassisMassOverrideKg
    const badTransfer = buildDesignerTransferFromDynamics(
      {
        ...DEFAULT_WORKSPACE_STATE.vehiclePhysics,
        curbWeightKg: Math.max(100, Math.round(nonChassisMass - 50)),
      },
      70,
    );
    const badResolved = resolveDesignerTransferPatch(INITIAL_PARAMS, derived, badTransfer);
    expect(badResolved.curbWeightApplied).toBe(false);
    expect(badResolved.finalPatch.chassisMassOverrideKg).toBeUndefined();
    expect(badResolved.curbWeightWarning).not.toBeNull();
  });
});
