import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPEC_GROUP_A,
  DEFAULT_SPEC_GROUP_B,
  buildModelCheckpointRows,
  computeIsoDecelDistanceM,
  evaluateBrakingSpecPoint,
  fitBrakingKinematics,
  generateSpecAuditDiagnostics,
} from '../engine/brakingAudit';
import { DEFAULT_BRAKING_ENV, VEHICLE_PRESETS } from '../engine/constants';
import { computeMassAndCg } from '../engine/longitudinalModel';

describe('brakingAudit engine', () => {
  it('computes iso-deceleration parabola matching s = v^2 / (2*g*factor)', () => {
    // 40 km/h = 11.1111 m/s; at 0.65g => a = 6.3765 m/s^2 => s ≈ 9.68 m
    const d40 = computeIsoDecelDistanceM(40, 0.65);
    expect(d40).toBeCloseTo(9.68, 1);
    expect(computeIsoDecelDistanceM(0, 0.65)).toBe(0);
  });

  it('evaluates single spec point avg decel and equivalent braking time', () => {
    const pt = evaluateBrakingSpecPoint({ id: 't1', speedKmh: 20, distanceM: 2.0 });
    expect(pt).not.toBeNull();
    // v = 5.5556 m/s => a = v^2 / 4 ≈ 7.716 m/s^2 ≈ 0.787g, t = 2s/v = 0.72s
    expect(pt!.avgDecelMs2).toBeCloseTo(7.72, 1);
    expect(pt!.avgDecelG).toBeCloseTo(0.79, 2);
    expect(pt!.equivTimeSec).toBeCloseTo(0.72, 2);
    expect(pt!.meetsEceR13H).toBe(true);
  });

  it('fits default group A and group B kinematics accurately', () => {
    const fitA = fitBrakingKinematics(DEFAULT_SPEC_GROUP_A);
    const fitB = fitBrakingKinematics(DEFAULT_SPEC_GROUP_B);

    expect(fitA.valid).toBe(true);
    expect(fitB.valid).toBe(true);

    // Colleague reference: A => t0 ≈ 172ms, a ≈ 12.22 m/s^2 (1.25g)
    //                      B => t0 ≈ 132ms, a ≈ 7.64 m/s^2 (0.78g)
    expect(fitA.t0Ms).toBeCloseTo(172, -1);
    expect(fitA.aSteadyG).toBeCloseTo(1.25, 1);
    expect(fitB.t0Ms).toBeCloseTo(132, -1);
    expect(fitB.aSteadyG).toBeCloseTo(0.78, 1);
  });

  it('flags physically unreachable fitted deceleration above road friction mu', () => {
    const fitA = fitBrakingKinematics(DEFAULT_SPEC_GROUP_A);
    const fitB = fitBrakingKinematics(DEFAULT_SPEC_GROUP_B);
    const diags = generateSpecAuditDiagnostics(fitA, fitB, 0.85);

    expect(diags.some((d) => d.tone === 'danger' && d.text.includes('1.25g'))).toBe(true);
    expect(diags.some((d) => d.text.includes('40 km/h'))).toBe(true);
  });

  it('builds live model checkpoint rows with delay share and ECE R13-H check', () => {
    const physics = VEHICLE_PRESETS.robovan_2t5.physics;
    const massState = computeMassAndCg(physics, 1);
    const rows = buildModelCheckpointRows('aeb', physics, DEFAULT_BRAKING_ENV, massState);

    expect(rows.length).toBeGreaterThanOrEqual(7);
    const row20 = rows.find((r) => r.speedKmh === 20);
    const row40 = rows.find((r) => r.speedKmh === 40);
    expect(row20?.stopDistanceM).toBeGreaterThan(0);
    expect(row40?.stopDistanceM).toBeGreaterThan(row20!.stopDistanceM!);
    expect(row20!.delaySharePct).toBeGreaterThan(row40!.delaySharePct);
  });
});
