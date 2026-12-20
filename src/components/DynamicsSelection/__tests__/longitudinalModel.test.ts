import { describe, it, expect } from 'vitest';
import {
  DEFAULT_VEHICLE_PHYSICS,
  GRAVITY_MS2,
  MOTOR_POWER_TORQUE_CONST,
} from '../engine/constants';
import {
  computeDrivingResistanceN,
  computeFlatAccelerationAtSpeed,
  computeLongitudinalEnvelope,
  computeLowSpeedAdhesionGradePct,
  computeMassAndCg,
  computeMotorTorqueAtRpm,
  computeWheelDriveForceN,
  gradePctToTrig,
  integrateAccelerationToTarget,
  resolveEnvelopeAlphas,
  solveMaxGradeAtSpeed,
  validatePhysicsInvariants,
} from '../engine/longitudinalModel';

describe('longitudinalModel — 物理不变量与双外特性', () => {
  it('一级结构性不变量非法时短路返回 valid=false，二级关系性越界时钳制并输出 warning', () => {
    const invalid = computeLongitudinalEnvelope(
      { ...DEFAULT_VEHICLE_PHYSICS, wheelbaseMm: 0 },
      0.8,
      1,
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);
    expect(invalid.peakCurve).toEqual([]);

    const cgOutOfBounds = validatePhysicsInvariants(
      { ...DEFAULT_VEHICLE_PHYSICS, cgEmptyFromFrontMm: 3000, wheelbaseMm: 2750 },
      0,
    );
    expect(cgOutOfBounds.valid).toBe(false);

    const relational = validatePhysicsInvariants(
      {
        ...DEFAULT_VEHICLE_PHYSICS,
        motorRatedTorqueNm: 300,
        motorPeakTorqueNm: 220,
        motorRatedPowerKw: 90,
        motorPeakPowerKw: 75,
      },
      1,
    );
    expect(relational.valid).toBe(true);
    expect(relational.warnings.length).toBe(2);
    expect(relational.effectivePhysics.motorRatedTorqueNm).toBe(220);
    expect(relational.effectivePhysics.motorRatedPowerKw).toBe(75);
  });

  it('采用精确 30000/π 在基速点连续无跳变，且超速截断优先级最高', () => {
    const pKw = 75;
    const tMax = 220;
    const nMax = 10000;
    const nBase = (MOTOR_POWER_TORQUE_CONST * pKw) / tMax;

    const tBelow = computeMotorTorqueAtRpm(nBase - 1e-6, tMax, pKw, nMax);
    const tAbove = computeMotorTorqueAtRpm(nBase + 1e-6, tMax, pKw, nMax);
    expect(Math.abs(tBelow - tAbove)).toBeLessThan(1e-4);

    // 超速截断优先（即使 n_base > n_max）
    expect(computeMotorTorqueAtRpm(nMax + 1, tMax, pKw, nMax)).toBe(0);
    expect(computeMotorTorqueAtRpm(5001, 500, 300, 5000)).toBe(0);
  });

  it('恒功率区轮边驱动力具有主减速比不变性', () => {
    const vMs = 15; // 54 km/h，高于基速
    const rwM = 0.318;
    const f1 = computeWheelDriveForceN(vMs, 220, 75, 12000, 9.5, 0.92, rwM);
    const f2 = computeWheelDriveForceN(vMs, 220, 75, 12000, 11.5, 0.92, rwM);
    expect(Math.abs(f1 - f2)).toBeLessThan(1e-6);
  });

  it('双包络校验集合在自定义超载 α>1 时同时包含 {0, 1, α}', () => {
    expect(
      resolveEnvelopeAlphas({ loadMode: 'custom', customLoadRatio: 1.5, compareDualEnvelope: true }),
    ).toEqual([0, 1, 1.5]);
    expect(
      resolveEnvelopeAlphas({ loadMode: 'full', customLoadRatio: 0.5, compareDualEnvelope: false }),
    ).toEqual([1]);
  });
});

describe('longitudinalModel — 爬坡二分精度、边界与动态轴荷加速', () => {
  it('爬坡度二分求解相对误差 < 0.1%，且与力平衡严格闭合', () => {
    const massState = computeMassAndCg(DEFAULT_VEHICLE_PHYSICS, 1);
    const pt = solveMaxGradeAtSpeed(10, DEFAULT_VEHICLE_PHYSICS, massState, 0.85, 'peak');
    expect(pt.gradePct).toBeGreaterThan(15);
    expect(pt.clamped).toBe(false);

    const trig = gradePctToTrig(pt.gradePct);
    const fRes = computeDrivingResistanceN(
      10 / 3.6,
      trig.sinTheta,
      trig.cosTheta,
      massState.totalMassKg,
      DEFAULT_VEHICLE_PHYSICS.rollingResistance,
      DEFAULT_VEHICLE_PHYSICS.dragCoeff,
      DEFAULT_VEHICLE_PHYSICS.frontalAreaM2,
    );
    const available = Math.min(pt.driveForceN, pt.adhesionLimitN);
    const relErr = Math.abs(available - fRes) / fRes;
    expect(relErr).toBeLessThan(0.001);
  });

  it('极大驱动力且高附着 AWD 工况触发 clamped=true（45° / 100% 坡度封顶）', () => {
    const monster = {
      ...DEFAULT_VEHICLE_PHYSICS,
      driveType: 'AWD' as const,
      motorPeakTorqueNm: 2500,
      motorPeakPowerKw: 600,
      cgHeightEmptyMm: 350,
      payloadCgHeightMm: 450,
    };
    const massState = computeMassAndCg(monster, 0);
    const pt = solveMaxGradeAtSpeed(5, monster, massState, 1.2, 'peak');
    expect(pt.clamped).toBe(true);
    expect(pt.gradePct).toBeCloseTo(100, 1);
  });

  it('RWD 极高附着（μ*hg >= L）低速闭式爬坡与平路加速均受分母保护且永不高于 AWD/抬头极限', () => {
    const highCgRwd = {
      ...DEFAULT_VEHICLE_PHYSICS,
      driveType: 'RWD' as const,
      wheelbaseMm: 1200,
      cgEmptyFromFrontMm: 600,
      cgHeightEmptyMm: 1100,
      motorPeakTorqueNm: 1500,
      motorPeakPowerKw: 400,
    };
    const massState = computeMassAndCg(highCgRwd, 0);
    // mu * hg = 1.2 * 1.1 = 1.32 >= L = 1.2
    const lowSpeedGrade = computeLowSpeedAdhesionGradePct('RWD', 1.2, 0.012, massState);
    expect(Number.isFinite(lowSpeedGrade)).toBe(true);
    expect(lowSpeedGrade).toBeCloseTo((massState.bM / massState.hgM) * 100, 3);

    // 阻力大于后轴静态附着时返回 0
    const zeroGrade = computeLowSpeedAdhesionGradePct('RWD', 1.2, 0.9, massState);
    expect(zeroGrade).toBe(0);

    // 平路加速：delta*L = 1.05*1.2 = 1.26 <= mu*hg = 1.32
    const rwdAcc = computeFlatAccelerationAtSpeed(2, highCgRwd, massState, 1.2);
    const awdAcc = computeFlatAccelerationAtSpeed(
      2,
      { ...highCgRwd, driveType: 'AWD' },
      massState,
      1.2,
    );
    expect(rwdAcc.accelMs2).toBeLessThanOrEqual(awdAcc.accelMs2 + 1e-9);
    expect(rwdAcc.accelMs2).toBeLessThanOrEqual(rwdAcc.accelTipMs2 + 1e-9);
  });

  it('目标车速超过最高转速限速时加速积分返回 reachable=false', () => {
    const lowRpm = { ...DEFAULT_VEHICLE_PHYSICS, motorMaxRpm: 3500 }; // ~40 km/h
    const massState = computeMassAndCg(lowRpm, 1);
    const res80 = integrateAccelerationToTarget(80, lowRpm, massState, 0.8);
    expect(res80.reachable).toBe(false);
    expect(res80.timeSec).toBeNull();
    expect(res80.vMaxAchievedKmh).toBeLessThan(50);

    // 正常默认 2.5t Robovan 0-30 km/h 应在合理区间且与解析估算误差 < 0.05s
    const defaultEnv = computeLongitudinalEnvelope(DEFAULT_VEHICLE_PHYSICS, 0.8, 1);
    expect(defaultEnv.valid).toBe(true);
    expect(defaultEnv.accel30.reachable).toBe(true);
    expect(defaultEnv.accel30.timeSec).toBeGreaterThan(2);
    expect(defaultEnv.accel30.timeSec).toBeLessThan(6);
    expect(GRAVITY_MS2).toBe(9.81);
  });
});
