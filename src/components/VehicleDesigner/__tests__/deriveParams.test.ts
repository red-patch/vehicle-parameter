import { describe, it, expect } from 'vitest';
import {
  deriveParams,
  deriveAllMetrics,
  normalizeParams,
  toRad,
  toDeg,
  INITIAL_PARAMS,
} from '../deriveParams';

describe('toRad/toDeg', () => {
  it('角度弧度互转', () => {
    expect(toRad(180)).toBeCloseTo(Math.PI);
    expect(toDeg(Math.PI)).toBeCloseTo(180);
  });
});

describe('deriveParams', () => {
  it('货厢内空体积 = (长-2壁厚)×(宽-2壁厚)×(高-2壁厚)/1e9', () => {
    const p = deriveParams({
      ...INITIAL_PARAMS,
      cargoLength: 4050,
      cargoWidth: 1600,
      overallHeight: 2200,
      platformHeight: 700,
      cargoWallThickness: 30,
    });
    expect(p.cargoHeight).toBe(1500);
    expect(p.innerCargoHeight).toBe(1440);
    expect(p.innerCargoLength).toBe(4050 - 60);
    expect(p.innerCargoWidth).toBe(1600 - 60);
    expect(p.innerCargoVolume).toBe(8.85);
  });

  it('整车长 = max(底盘端, 货厢端)', () => {
    const p = deriveParams({
      ...INITIAL_PARAMS,
      chassisLength: 3700,
      frontModuleLength: 250,
      cargoGap: 10,
      cargoLength: 4050,
    });
    expect(p.actualOverallLength).toBe(4310);
    expect(p.cargoRearOverhang).toBe(4310 - 3700);
  });

  it('后悬 = 底盘长 - 前悬 - 轴距', () => {
    const p = deriveParams({
      ...INITIAL_PARAMS,
      chassisLength: 3700,
      chassisOverhangFront: 800,
      wheelbase: 2200,
    });
    expect(p.chassisOverhangRear).toBe(700);
  });
});

describe('normalizeParams & deriveAllMetrics (L4 五大域耦合)', () => {
  it('兼容旧版残缺参数对象并自动补全 L4 默认字段', () => {
    const legacy = { chassisLength: 3900, wheelbase: 2300 } as Partial<typeof INITIAL_PARAMS>;
    const normalized = normalizeParams(legacy);
    expect(normalized.chassisLength).toBe(3900);
    expect(normalized.batteryKwh).toBeGreaterThan(0);
    expect(normalized.maxSteerAngleDeg).toBeGreaterThan(0);
  });

  it('电量提升与智驾功耗增加会显著联动质量、厚度、续航与智驾能耗占比', () => {
    const base = deriveAllMetrics(INITIAL_PARAMS);
    const largerBat = deriveAllMetrics({ ...INITIAL_PARAMS, batteryKwh: 70, autonomousPowerW: 900 });
    expect(largerBat.batteryMassKg).toBeGreaterThan(base.batteryMassKg);
    expect(largerBat.batteryPackThicknessMm).toBeGreaterThan(base.batteryPackThicknessMm);
    expect(largerBat.estimatedRangeKm).toBeGreaterThan(base.estimatedRangeKm);
    expect(largerBat.autonomousEnergySharePct).toBeGreaterThan(base.autonomousEnergySharePct);
  });

  it('开启 4WS 显著减小最小转弯半径与掉头通道宽', () => {
    const ws2 = deriveAllMetrics({ ...INITIAL_PARAMS, isFourWheelSteer: false });
    const ws4 = deriveAllMetrics({ ...INITIAL_PARAMS, isFourWheelSteer: true });
    expect(ws4.turningRadiusOuterM).toBeLessThan(ws2.turningRadiusOuterM);
    expect(ws4.uTurnCorridorM).toBeLessThan(ws2.uTurnCorridorM);
  });

  it('统一转弯口径：外轮中心半径 < 车身外廓半径，且向后兼容字段严格映射到外廓半径', () => {
    const m = deriveAllMetrics({ ...INITIAL_PARAMS, isFourWheelSteer: false });
    expect(m.turningRadiusWheelOuterM).toBeGreaterThan(0);
    expect(m.turningRadiusBodyOuterM).toBeGreaterThan(m.turningRadiusWheelOuterM);
    expect(m.turningRadiusOuterM).toBe(m.turningRadiusBodyOuterM);
  });

  it('加装前向补盲雷达显著缩短车头近场盲区', () => {
    const noBlind = deriveAllMetrics({ ...INITIAL_PARAMS, hasFrontBlindLidar: false, lidarVfovDownDeg: 18 });
    const withBlind = deriveAllMetrics({ ...INITIAL_PARAMS, hasFrontBlindLidar: true, lidarVfovDownDeg: 18 });
    expect(withBlind.frontBlindSpotM).toBeLessThan(noBlind.frontBlindSpotM);
  });

  it('货厢高于主雷达时准确识别后向视野遮挡', () => {
    const blocked = deriveAllMetrics({ ...INITIAL_PARAMS, overallHeight: 2450, sensorTopHeight: 2200 });
    expect(blocked.rearLidarBlocked).toBe(true);
    expect(blocked.rearBlockedAngleDeg).toBeGreaterThan(0);
  });

  it('周转箱装载排布会自动取横/竖最优方向', () => {
    const p = deriveParams({
      ...INITIAL_PARAMS,
      cargoUnitType: 'tote',
      cargoLength: 2460, // 内长 2400 -> 4个600 或 6个400
      cargoWidth: 1660,  // 内宽 1600 -> 4个400 或 2个600
      overallHeight: 2160, // 内高 1400 -> 4层350
      platformHeight: 700,
      cargoWallThickness: 30,
    });
    const m = deriveAllMetrics(p);
    expect(m.packingLayers).toBe(4);
    expect(m.packingTotal).toBe(4 * 4 * 4);
    expect(m.packingUtilizationPct).toBeGreaterThan(50);
  });
});
