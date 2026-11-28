import { describe, it, expect } from 'vitest';
import { INITIAL_PARAMS } from '../deriveParams';
import { applyParamEdit, applyTargetVolume } from '../engine/solver';

describe('solver：五大域双向联动求解与锁定策略', () => {
  it('回归修复：锁底盘长时调大轴距会缩短后悬并自动闭合更新离去角', () => {
    const base = { ...INITIAL_PARAMS, chassisLockMode: 'lockLength' as const };
    const { next, deltas } = applyParamEdit(base, 'wheelbase', 2500);
    // 后悬从 720 缩到 420
    expect(next.chassisOverhangRear).toBe(420);
    // 有效后悬变短且后最低点高保持时，离去角必须显著增大（旧版漏掉了这一步）
    expect(next.departureAngle).toBeGreaterThan(base.departureAngle);
    expect(deltas.some(d => d.key === 'chassisOverhangRear')).toBe(true);
    expect(deltas.some(d => d.key === 'departureAngle')).toBe(true);
    expect(deltas.some(d => d.key === 'turningRadiusOuterM')).toBe(true);
  });

  it('锁前后悬模式下调大轴距会同步拉长底盘并保持前后悬不变', () => {
    const base = { ...INITIAL_PARAMS, chassisLockMode: 'lockOverhangs' as const };
    const { next } = applyParamEdit(base, 'wheelbase', 2500);
    expect(next.chassisOverhangFront).toBe(base.chassisOverhangFront);
    expect(next.chassisOverhangRear).toBe(base.chassisOverhangRear);
    expect(next.chassisLength).toBe(base.chassisLength + 300);
  });

  it('锁定外廓红线时增加智驾前舱长度会自动压缩货厢长保持总长不超标', () => {
    const base = { ...INITIAL_PARAMS, lockEnvelope: true };
    const { next } = applyParamEdit(base, 'frontModuleLength', base.frontModuleLength + 150);
    expect(next.cargoLength).toBe(base.cargoLength - 150);
    expect(next.actualOverallLength).toBe(base.actualOverallLength);
  });

  it('目标容积反推：支持按长 / 高 / 宽三轴反解并联动下游指标', () => {
    const byLen = applyTargetVolume({ ...INITIAL_PARAMS, volumeSolveAxis: 'length' }, 8.5);
    expect(byLen.next.innerCargoVolume).toBeCloseTo(8.5, 1);
    expect(byLen.next.cargoLength).toBeGreaterThan(INITIAL_PARAMS.cargoLength);

    const byHeight = applyTargetVolume({ ...INITIAL_PARAMS, volumeSolveAxis: 'height' }, 8.5);
    expect(byHeight.next.innerCargoVolume).toBeCloseTo(8.5, 1);
    expect(byHeight.next.overallHeight).toBeGreaterThan(INITIAL_PARAMS.overallHeight);

    const byWidth = applyTargetVolume({ ...INITIAL_PARAMS, volumeSolveAxis: 'width' }, 8.5);
    expect(byWidth.next.innerCargoVolume).toBeCloseTo(8.5, 1);
    expect(byWidth.next.cargoWidth).toBeGreaterThan(INITIAL_PARAMS.cargoWidth);
  });

  it('切换为冷链保温形态自动联动加厚壁厚与冷机功耗', () => {
    const { next, deltas } = applyParamEdit(INITIAL_PARAMS, 'bodyType', 'cold_chain');
    expect(next.cargoWallThickness).toBe(70);
    expect(next.auxPowerW).toBe(1400);
    expect(deltas.some(d => d.key === 'cargoWallThickness')).toBe(true);
    expect(deltas.some(d => d.key === 'estimatedRangeKm')).toBe(true);
  });
});
