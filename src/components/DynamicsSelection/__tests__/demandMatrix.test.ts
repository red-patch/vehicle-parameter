import { describe, expect, it } from 'vitest';
import {
  buildDemandMatrixCsv,
  computeDemandMatrix,
} from '../engine/demandMatrix';
import {
  AIR_DENSITY_KGM3,
  GRAVITY_MS2,
  VEHICLE_PRESETS,
} from '../engine/constants';

describe('demandMatrix engine', () => {
  const robovan = VEHICLE_PRESETS.robovan_2t5.physics;

  it('computes exact SI torque and power requirements matching analytical formula', () => {
    const res = computeDemandMatrix(robovan, 0.85, 1, 'peak', 'standard');
    expect(res.valid).toBe(true);
    expect(res.massState).not.toBeNull();

    const row10 = res.rows.find((r) => r.gradePct === 10);
    expect(row10).toBeDefined();

    const cell30 = row10!.cells.find((c) => c.speedKmh === 30);
    expect(cell30).toBeDefined();

    const m = robovan.curbWeightKg + robovan.payloadKg;
    const theta = Math.atan(0.1);
    const vMs = 30 / 3.6;
    const expectedForceN =
      m * GRAVITY_MS2 * (Math.sin(theta) + robovan.rollingResistance * Math.cos(theta)) +
      0.5 * AIR_DENSITY_KGM3 * robovan.dragCoeff * robovan.frontalAreaM2 * vMs * vMs;
    const wheelR = robovan.wheelRadiusMm / 1000;
    const expectedMotorTorqueNm =
      (expectedForceN * wheelR) / (robovan.gearRatio * robovan.drivetrainEfficiency);
    const expectedMotorPowerKw =
      (expectedForceN * vMs) / (robovan.drivetrainEfficiency * 1000);

    expect(cell30!.requiredForceN).toBeCloseTo(expectedForceN, 3);
    expect(cell30!.requiredMotorTorqueNm).toBeCloseTo(expectedMotorTorqueNm, 3);
    expect(cell30!.requiredMotorPowerKw).toBeCloseTo(expectedMotorPowerKw, 3);
  });

  it('classifies rated mode more strictly than peak mode', () => {
    const peak = computeDemandMatrix(robovan, 0.85, 1, 'peak', 'standard');
    const rated = computeDemandMatrix(robovan, 0.85, 1, 'rated', 'standard');

    expect(peak.valid).toBe(true);
    expect(rated.valid).toBe(true);
    expect(rated.statusCounts.ok).toBeLessThanOrEqual(peak.statusCounts.ok);
    expect(rated.motorPowerLimitKw).toBe(robovan.motorRatedPowerKw);
    expect(peak.motorPowerLimitKw).toBe(robovan.motorPeakPowerKw);
  });

  it('detects adhesion slip on low-friction snow/ice surfaces', () => {
    const lowMu = computeDemandMatrix(robovan, 0.2, 1, 'peak', 'standard');
    expect(lowMu.valid).toBe(true);
    expect(lowMu.statusCounts.adhesion).toBeGreaterThan(0);

    // 25% grade at 10 km/h on mu=0.20 must be adhesion-limited
    const row25 = lowMu.rows.find((r) => r.gradePct === 25);
    const cell10 = row25?.cells.find((c) => c.speedKmh === 10);
    expect(cell10?.status).toBe('adhesion');
  });

  it('marks columns above motorMaxRpm as rpm-limited', () => {
    const res = computeDemandMatrix(robovan, 0.85, 1, 'peak', 'standard');
    const overRpmCols = res.speedColumns.filter((c) => c.exceedsMaxRpm);
    expect(overRpmCols.length).toBeGreaterThan(0);

    const lastSpeed = overRpmCols[overRpmCols.length - 1].speedKmh;
    const flatRow = res.rows.find((r) => r.gradePct === 0);
    const cell = flatRow?.cells.find((c) => c.speedKmh === lastSpeed);
    expect(cell?.status).toBe('rpm');
  });

  it('supports fine density with more rows and columns than standard', () => {
    const std = computeDemandMatrix(robovan, 0.85, 1, 'peak', 'standard');
    const fine = computeDemandMatrix(robovan, 0.85, 1, 'peak', 'fine');

    expect(fine.rows.length).toBeGreaterThan(std.rows.length);
    expect(fine.speedColumns.length).toBeGreaterThan(std.speedColumns.length);
  });

  it('builds UTF-8 BOM CSV with power, torque, and status tables', () => {
    const res = computeDemandMatrix(robovan, 0.85, 1, 'peak', 'standard');
    const csv = buildDemandMatrixCsv(res, robovan, 0.85);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('【表 1】所需电机功率 (kW)');
    expect(csv).toContain('【表 2】所需电机转矩 (N·m)');
    expect(csv).toContain('【表 3】工况达标与瓶颈判定');
    expect(csv).toContain('静爬坡基准转矩(N·m)');
  });
});
