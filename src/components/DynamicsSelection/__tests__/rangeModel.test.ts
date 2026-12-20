import { describe, it, expect } from 'vitest';
import {
  createDefaultBatteryRangeState,
  DEFAULT_BRAKING_ENV,
  DEFAULT_LOAD_VIEW,
  DEFAULT_VEHICLE_PHYSICS,
} from '../engine/constants';
import {
  computeBatteryRangeCurve,
  computeBatteryRangeMatrix,
  computeForwardRange,
  normalizeSegmentWeights,
  sanitizeCandidatePacks,
  solveReverseBatterySizing,
} from '../engine/rangeModel';
import type { BatteryRangeState, DutyScenario } from '../types';

function makeState(patch: Partial<BatteryRangeState> = {}): BatteryRangeState {
  return {
    ...createDefaultBatteryRangeState(),
    ...patch,
  };
}

describe('rangeModel — 占比校验、归一化与纯原地作业边界', () => {
  it('断言 1：占比总和偏离 100% 超 0.01% 时短路返回 WEIGHT_SUM_INVALID，一键归一化后严格等于 100', () => {
    const state = makeState();
    const badScenario: DutyScenario = {
      ...state.scenarios[0],
      segments: [
        { id: 's1', label: 'A', speedKmh: 20, gradePct: 0, timeSharePct: 33.3 },
        { id: 's2', label: 'B', speedKmh: 40, gradePct: 0, timeSharePct: 33.3 },
        { id: 's3', label: 'C', speedKmh: 60, gradePct: 0, timeSharePct: 33.3 },
      ],
    };

    const badRes = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      badScenario,
      30,
    );
    expect(badRes.valid).toBe(false);
    expect(badRes.status).toBe('invalid');
    expect(badRes.errors.some((e) => e.code === 'WEIGHT_SUM_INVALID')).toBe(true);

    // 一键归一化：尾差补至最大段，总和严格等于 100
    const normalized = normalizeSegmentWeights(badScenario.segments);
    const sum = normalized.reduce((acc, s) => acc + s.timeSharePct, 0);
    expect(Math.abs(sum - 100)).toBeLessThan(1e-6);

    const okRes = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      { ...badScenario, segments: normalized },
      30,
    );
    expect(okRes.valid).toBe(true);
    expect(okRes.status).toBe('ok');

    // 全零权重归一化安全返回不产生 NaN
    const zeroSegs = normalizeSegmentWeights([
      { id: 'z1', label: 'Z1', speedKmh: 10, gradePct: 0, timeSharePct: 0 },
      { id: 'z2', label: 'Z2', speedKmh: 20, gradePct: 0, timeSharePct: 0 },
    ]);
    expect(zeroSegs.every((s) => s.timeSharePct === 0)).toBe(true);
  });

  it('断言 2：全怠速工况 (v̄=0) 正确输出作业时长、R=0、C100=null，里程目标返回 infeasible_zero_speed 且杜绝 0/0=NaN', () => {
    const state = makeState({
      useRangeTarget: true,
      targetRangeKm: 100,
      useHoursTarget: true,
      targetHours: 8,
    });
    const idleScenario: DutyScenario = {
      ...state.scenarios[0],
      id: 'idle_only',
      segments: [{ id: 'i1', label: '纯原地作业', speedKmh: 0, gradePct: 0, timeSharePct: 100 }],
      hvWorkKw: 2.0,
    };

    const fwd = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      idleScenario,
      30,
    );
    expect(fwd.valid).toBe(true);
    expect(fwd.status).toBe('ok');
    expect(fwd.avgSpeedKmh).toBe(0);
    expect(fwd.rangeKm).toBe(0);
    expect(fwd.kwhPer100Km).toBeNull();
    expect(fwd.hours).toBeGreaterThan(0);
    expect(fwd.segmentDistanceSharesPct).toEqual([0]);

    // 勾选里程目标时零速返回 infeasible_zero_speed
    const revRange = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      idleScenario,
    );
    expect(revRange.status).toBe('infeasible_zero_speed');

    // 仅启用时长目标时可正常求解
    const revHours = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, useRangeTarget: false, useHoursTarget: true, targetHours: 6 },
      idleScenario,
    );
    expect(revHours.status).toBe('ok');
    expect(revHours.bindingConstraint).toBe('hours');
    expect(revHours.minNominalKwh).toBeGreaterThan(0);

    // 零目标防护（勾选但值为 0 或全未勾选 => no_target，绝不 0/0=NaN）
    const revZero = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, useRangeTarget: true, targetRangeKm: 0, useHoursTarget: false, targetHours: 0 },
      idleScenario,
    );
    expect(revZero.status).toBe('no_target');
  });
});

describe('rangeModel — 物理公式守恒、动态解耦与下坡再生', () => {
  it('断言 3：动态修正 k_dyn 不放大爬坡重力势能，且 enableRegen=false 时 r_regen_eff=0', () => {
    const baseState = makeState({
      enableMassCoupling: false,
      lvSummaryWatts: 0,
      enableRegen: true,
      regenRecoveryRatio: 0.35,
    });
    const climbScenario: DutyScenario = {
      ...baseState.scenarios[0],
      dynamicFactor: 1.3,
      segments: [{ id: 'c1', label: '爬坡', speedKmh: 36, gradePct: 10, timeSharePct: 100 }],
    };

    // 对比 k_dyn = 1.0 与 k_dyn = 1.3，差值仅等于 (pRoll + pAero) * 0.3 * (1 - r_regen)
    const fwd1 = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      baseState,
      { ...climbScenario, dynamicFactor: 1.0 },
      30,
    );
    const fwd13 = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      baseState,
      climbScenario,
      30,
    );
    const expectedDelta =
      (fwd1.breakdown.rollingKw + fwd1.breakdown.aeroKw) * 0.3 * (1 - 0.35);
    expect(fwd13.breakdown.gradeAndDynamicKw - fwd1.breakdown.gradeAndDynamicKw).toBeCloseTo(
      expectedDelta,
      6,
    );

    // 关闭再生时 r_regen_eff = 0，动态附加功耗按全额 (k_dyn - 1) 计算
    const fwdNoRegen = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...baseState, enableRegen: false, regenRecoveryRatio: 0.35 },
      climbScenario,
      30,
    );
    const expectedNoRegenDelta = (fwd1.breakdown.rollingKw + fwd1.breakdown.aeroKw) * 0.3;
    expect(fwdNoRegen.breakdown.gradeAndDynamicKw - fwd1.breakdown.gradeAndDynamicKw).toBeCloseTo(
      expectedNoRegenDelta,
      6,
    );

    // 回收率超出热力学上界时钳制并输出 warning
    const overRegen = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...baseState, regenRecoveryRatio: 0.9 },
      climbScenario,
      30,
    );
    expect(overRegen.warnings.some((w) => w.field === 'regenRecoveryRatio')).toBe(true);
  });

  it('断言 4：驱动/下坡再生/附件共母线场景下六维拆解严格守恒 (< 1e-6 kW)，净负功耗返回 net_regenerative 不钳位', () => {
    const state = makeState({ enableMassCoupling: false });
    const mixedScenario: DutyScenario = {
      ...state.scenarios[0],
      dynamicFactor: 1.2,
      hvHvacKw: 1.5,
      segments: [
        { id: 'm1', label: '上坡', speedKmh: 30, gradePct: 6, timeSharePct: 35 },
        { id: 'm2', label: '平路', speedKmh: 45, gradePct: 0, timeSharePct: 35 },
        { id: 'm3', label: '长下坡', speedKmh: 40, gradePct: -8, timeSharePct: 30 },
      ],
    };

    const fwd = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      mixedScenario,
      30,
    );
    expect(fwd.valid).toBe(true);
    const b = fwd.breakdown;
    const sum6 =
      b.rollingKw +
      b.aeroKw +
      b.gradeAndDynamicKw +
      b.driveAndBatteryLossKw +
      b.lvAccessoryKw +
      b.hvAccessoryKw;
    expect(Math.abs(sum6 - b.totalKw)).toBeLessThan(1e-6);
    expect(Math.abs(b.totalKw - fwd.avgTotalPowerKw)).toBeLessThan(1e-9);
    // 长下坡开启再生时仍有部分机械摩擦制动耗散（至少 10% 分配比例未进电制动）
    expect(b.mechBrakeDissipationKw).toBeGreaterThan(0);

    // 纯长下坡净回馈 => net_regenerative，不静默钳位 0.05 kW
    const pureDownhill: DutyScenario = {
      ...state.scenarios[0],
      segments: [{ id: 'd1', label: '陡下坡', speedKmh: 40, gradePct: -10, timeSharePct: 100 }],
    };
    const regenRes = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, lvSummaryWatts: 200 },
      pureDownhill,
      30,
    );
    expect(regenRes.status).toBe('net_regenerative');
    expect(regenRes.avgTotalPowerKw).toBeLessThan(0);
    expect(regenRes.rangeKm).toBeNull();
    expect(regenRes.hours).toBeNull();

    // 零车速零附件 => zero_power
    const zeroPowerRes = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, lvSummaryWatts: 0 },
      {
        ...state.scenarios[0],
        segments: [{ id: 'z', label: '静止', speedKmh: 0, gradePct: 0, timeSharePct: 100 }],
      },
      30,
    );
    expect(zeroPowerRes.status).toBe('zero_power');
  });
});

describe('rangeModel — 凹函数质量耦合反向求解器与矩阵/曲线', () => {
  it('断言 5：开启质量耦合正反向严格闭环 (< 0.05 km)，且覆盖底盘校验、下坡限功率不误判、发散与超上限归因', () => {
    const state = makeState({
      enableMassCoupling: true,
      useRangeTarget: true,
      targetRangeKm: 150,
      useHoursTarget: false,
      targetHours: 8,
    });
    const urban = state.scenarios[0];

    const rev = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      urban,
    );
    expect(rev.valid).toBe(true);
    expect(rev.status).toBe('ok');
    expect(rev.minNominalKwh).not.toBeNull();
    expect(rev.recommendedPackKwh).not.toBeNull();

    // 正反向严格闭环校验
    const verifyFwd = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      urban,
      rev.minNominalKwh!,
    );
    expect(verifyFwd.status).toBe('ok');
    expect(Math.abs(verifyFwd.rangeKm! - 150)).toBeLessThan(0.05);

    // 不依赖 selectedPackKwh 做前置短路
    const revDiffSelected = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, selectedPackKwh: 500 },
      urban,
    );
    expect(revDiffSelected.minNominalKwh).toBeCloseTo(rev.minNominalKwh!, 6);

    // 下坡限功率凹函数工况：小电量存在合法解，不应因大电量限功率误判发散
    const downhillLimitedScenario: DutyScenario = {
      ...urban,
      segments: [
        { id: 'u1', label: '上坡', speedKmh: 45, gradePct: 5, timeSharePct: 50 },
        { id: 'd1', label: '下坡', speedKmh: 45, gradePct: -5, timeSharePct: 50 },
      ],
    };
    const revConcave = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      { ...DEFAULT_BRAKING_ENV, maxRegenPowerKw: 15 },
      DEFAULT_LOAD_VIEW,
      { ...state, targetRangeKm: 100 },
      downhillLimitedScenario,
    );
    expect(revConcave.status).toBe('ok');
    const fwdConcave = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      { ...DEFAULT_BRAKING_ENV, maxRegenPowerKw: 15 },
      DEFAULT_LOAD_VIEW,
      { ...state, targetRangeKm: 100 },
      downhillLimitedScenario,
      revConcave.minNominalKwh!,
    );
    expect(Math.abs(fwdConcave.rangeKm! - 100)).toBeLessThan(0.05);

    // 底盘质量不足 => INVALID_GLIDER_MASS
    const invalidGlider = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, referenceBatteryKwh: 200, packEnergyDensityWhKg: 145 },
      urban,
    );
    expect(invalidGlider.valid).toBe(false);
    expect(invalidGlider.errors.some((e) => e.code === 'INVALID_GLIDER_MASS')).toBe(true);

    // 真实物理质量螺旋发散（极陡持续上坡 + 极低能量密度 + 长目标续航）=> mass_spiral_infeasible
    const steepClimb: DutyScenario = {
      ...urban,
      segments: [{ id: 'st1', label: '持续陡坡', speedKmh: 30, gradePct: 12, timeSharePct: 100 }],
    };
    const spiralRes = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, packEnergyDensityWhKg: 90, targetRangeKm: 400 },
      steepClimb,
    );
    expect(spiralRes.status).toBe('mass_spiral_infeasible');

    // 存在物理解但超出 2000 kWh 工具上限 => exceeds_max_pack_limit
    const highLoadStatic: DutyScenario = {
      ...urban,
      segments: [{ id: 'hl1', label: '重负载作业', speedKmh: 0, gradePct: 0, timeSharePct: 100 }],
      hvWorkKw: 50,
    };
    const overCapRes = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      { ...state, useRangeTarget: false, useHoursTarget: true, targetHours: 50 },
      highLoadStatic,
    );
    expect(overCapRes.status).toBe('exceeds_max_pack_limit');
  });

  it('双包络矩阵与 30 点电量-续航曲线输出结构完整，候选电量自动去重升序', () => {
    expect(sanitizeCandidatePacks([53, 20, -5, 30, 20, 42], 30)).toEqual([20, 30, 42, 53]);
    expect(sanitizeCandidatePacks([], 30)).toEqual([30]);

    const state = makeState();
    const dualCells = computeBatteryRangeMatrix(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      { ...DEFAULT_LOAD_VIEW, compareDualEnvelope: true },
      state,
    );
    // 4 套工况 × 2 个包络载荷 (0, 1) × 4 档电量 = 32 个单元格
    expect(dualCells.length).toBe(32);

    const curve = computeBatteryRangeCurve(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      state,
      state.scenarios[0],
      42,
      30,
    );
    expect(curve.length).toBe(30);
    expect(curve[0].packKwh).toBe(0);
    expect(curve[29].coupledRangeKm).toBeGreaterThan(0);
    // 耦合自重在大电量下续航低于不耦合参考线
    expect(curve[29].coupledRangeKm!).toBeLessThan(curve[29].uncoupledRangeKm!);
  });
});
