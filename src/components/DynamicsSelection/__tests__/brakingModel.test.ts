import { describe, it, expect } from 'vitest';
import { DEFAULT_BRAKING_ENV, DEFAULT_VEHICLE_PHYSICS } from '../engine/constants';
import { computeMassAndCg } from '../engine/longitudinalModel';
import {
  computeBrakingAnalysis,
  evaluateBrakingMode,
  solveSafeCruiseSpeedKmh,
} from '../engine/brakingModel';

describe('brakingModel — 三段退化状态机与耦合硬件/附着极限', () => {
  it('陡下坡低附着触发状态 0 runaway 返回 null 距离与 0 安全车速', () => {
    const env = {
      ...DEFAULT_BRAKING_ENV,
      roadFrictionMu: 0.15,
      downhillGradePct: 25, // sin(theta) ≈ 0.2425 > mu*cos(theta) ≈ 0.1455
    };
    const massState = computeMassAndCg(DEFAULT_VEHICLE_PHYSICS, 1);
    const res = evaluateBrakingMode('aeb', 50, DEFAULT_VEHICLE_PHYSICS, env, massState);
    expect(res.status).toBe('runaway');
    expect(res.stopDistanceM).toBeNull();
    expect(res.stopTimeSec).toBeNull();
    expect(res.safetyMarginM).toBeNull();

    const vSafe = solveSafeCruiseSpeedKmh('aeb', DEFAULT_VEHICLE_PHYSICS, env, massState);
    expect(vSafe).toBe(0);
  });

  it('状态 1（滚阻早停）与状态 2（建压期刹停）精确退化且无负距离', () => {
    const massState = computeMassAndCg(DEFAULT_VEHICLE_PHYSICS, 1);

    // 状态 1：极低初速 + 开启滚阻 + 较长延迟，在纯延迟段滚阻刹停
    const stage1Env = {
      ...DEFAULT_BRAKING_ENV,
      includeBrakeRollingResistance: true,
      senseDelayMs: 500,
      actDelayMs: 500,
    };
    const res1 = evaluateBrakingMode('aeb', 0.2, DEFAULT_VEHICLE_PHYSICS, stage1Env, massState);
    expect(res1.status).toBe('ok');
    expect(res1.sSysM).toBeGreaterThan(0);
    expect(res1.sRiseM).toBe(0);
    expect(res1.sFullM).toBe(0);

    // 状态 2：低初速（3.6 km/h = 1 m/s）在 0.4s 建压期内刹停
    const stage2Env = {
      ...DEFAULT_BRAKING_ENV,
      pressureRiseMs: 400,
      brakeAebDecelMs2: 7.0,
    };
    const res2 = evaluateBrakingMode('aeb', 3.6, DEFAULT_VEHICLE_PHYSICS, stage2Env, massState);
    expect(res2.status).toBe('ok');
    expect(res2.sRiseM).toBeGreaterThan(0);
    expect(res2.sFullM).toBe(0);
    expect(res2.v2Ms).toBe(0);
  });

  it('ideal_ebd 单轴硬件上限与附着严格耦合（DC3-1 反例精确复现 4.66 m/s²，且单轴 null 不失效）', () => {
    const physics = {
      ...DEFAULT_VEHICLE_PHYSICS,
      curbWeightKg: 2000,
      payloadKg: 0,
      wheelbaseMm: 2000,
      cgEmptyFromFrontMm: 1000,
      cgHeightEmptyMm: 500, // hg = 0.25 L
      wheelRadiusMm: 300,
    };
    const massState = computeMassAndCg(physics, 0);

    const bothSetEnv = {
      ...DEFAULT_BRAKING_ENV,
      roadFrictionMu: 0.8,
      brakeAebDecelMs2: 9.0,
      brakeAllocationMode: 'ideal_ebd' as const,
      maxFrontBrakeTorqueNm: 1000,
      maxRearBrakeTorqueNm: 5000,
    };
    const resBoth = evaluateBrakingMode('aeb', 50, physics, bothSetEnv, massState);
    // 理论精确值 4.6589 m/s²，远低于未耦合求和的 7.85 m/s²
    expect(resBoth.actualNetDecelMs2).toBeCloseTo(4.66, 2);

    // 仅设前轴、后轴为 null（+∞）时仍须受前轴硬件上限约束
    const frontOnlyEnv = { ...bothSetEnv, maxRearBrakeTorqueNm: null };
    const resFrontOnly = evaluateBrakingMode('aeb', 50, physics, frontOnlyEnv, massState);
    expect(resFrontOnly.actualNetDecelMs2).toBeCloseTo(4.66, 2);
  });

  it('固定分配比 β_f 偏小时空载急刹触发 rearLockupFirst，高质心急刹触发 stoppieWarning', () => {
    const emptyMass = computeMassAndCg(DEFAULT_VEHICLE_PHYSICS, 0);
    const fixedLowFront = {
      ...DEFAULT_BRAKING_ENV,
      brakeAllocationMode: 'fixed_ratio' as const,
      frontBrakeRatio: 0.45,
      roadFrictionMu: 0.85,
      brakeAebDecelMs2: 7.0,
    };
    const resLock = evaluateBrakingMode(
      'aeb',
      60,
      DEFAULT_VEHICLE_PHYSICS,
      fixedLowFront,
      emptyMass,
    );
    expect(resLock.rearLockupFirst).toBe(true);

    // 高质心短轴距急刹触发后轴 5% 防翘尾告警
    const tallVehicle = {
      ...DEFAULT_VEHICLE_PHYSICS,
      wheelbaseMm: 1600,
      cgEmptyFromFrontMm: 650,
      cgHeightEmptyMm: 900,
    };
    const tallMass = computeMassAndCg(tallVehicle, 0);
    const resTip = evaluateBrakingMode(
      'aeb',
      50,
      tallVehicle,
      { ...DEFAULT_BRAKING_ENV, roadFrictionMu: 0.95, brakeAebDecelMs2: 8.0 },
      tallMass,
    );
    expect(resTip.stoppieWarning).toBe(true);
    expect(resTip.rearAxleLoadN).toBeGreaterThanOrEqual(0);
  });

  it('电制动混合模式下严格满足能量守恒且开启滚阻时正确扣减滚阻做功', () => {
    const massState = computeMassAndCg(DEFAULT_VEHICLE_PHYSICS, 1);

    const mechOnly = evaluateBrakingMode(
      'normal',
      60,
      DEFAULT_VEHICLE_PHYSICS,
      { ...DEFAULT_BRAKING_ENV, brakeEnergyMode: 'mechanical_only', downhillGradePct: 5 },
      massState,
    );
    const regenBlended = evaluateBrakingMode(
      'normal',
      60,
      DEFAULT_VEHICLE_PHYSICS,
      { ...DEFAULT_BRAKING_ENV, brakeEnergyMode: 'regen_blended', downhillGradePct: 5 },
      massState,
    );

    expect(mechOnly.regenEnergyKj).toBe(0);
    expect(regenBlended.regenEnergyKj).toBeGreaterThan(0);
    expect(regenBlended.regenEnergyKj).toBeLessThanOrEqual(mechOnly.totalFrictionHeatKj + 1e-6);
    expect(regenBlended.totalFrictionHeatKj + regenBlended.regenEnergyKj).toBeCloseTo(
      mechOnly.totalFrictionHeatKj,
      2,
    );

    // 开启滚阻后摩擦热能应严格低于未开启滚阻（扣除 m*a_roll*S_brk）
    const withRoll = evaluateBrakingMode(
      'normal',
      60,
      DEFAULT_VEHICLE_PHYSICS,
      { ...DEFAULT_BRAKING_ENV, includeBrakeRollingResistance: true },
      massState,
    );
    const noRoll = evaluateBrakingMode(
      'normal',
      60,
      DEFAULT_VEHICLE_PHYSICS,
      { ...DEFAULT_BRAKING_ENV, includeBrakeRollingResistance: false },
      massState,
    );
    expect(withRoll.totalFrictionHeatKj).toBeLessThan(noRoll.totalFrictionHeatKj);

    const fullAnalysis = computeBrakingAnalysis(DEFAULT_VEHICLE_PHYSICS, DEFAULT_BRAKING_ENV, 1);
    expect(fullAnalysis.valid).toBe(true);
    expect(fullAnalysis.curve.length).toBeGreaterThan(10);
    expect(fullAnalysis.vSafeByMode.aeb).toBeGreaterThan(fullAnalysis.vSafeByMode.normal);
  });
});
