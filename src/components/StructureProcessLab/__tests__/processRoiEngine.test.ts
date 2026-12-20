// ============================================================================
// VPW Phase 2「结构工艺」材质 × 工艺 × 开模 ROI 引擎单元测试（对应定稿 §5.3 全部验收条目）
// ============================================================================

import { describe, expect, it } from 'vitest';
import {
  buildBomWhatIfWritebackAction,
  computeProcessUnitCost,
  evaluateProcessRoi,
  stripTaxToUntaxed,
} from '../engine/processRoiEngine';

describe('processRoiEngine - 生命周期单件成本与边界守卫', () => {
  it('1. 零模工艺（C_mold=0, L_mold=0）绝不产生 NaN 或 Infinity', () => {
    const res = computeProcessUnitCost({
      totalPartVolume: 50,
      partCost: 420,
      postCost: 110,
      setupCost: 150,
      moldCost: 0,
      moldLifeShots: 0,
      fixtureCost: 0,
      modCost: 0,
    });
    expect(res.validationError).toBeUndefined();
    expect(Number.isFinite(res.breakdown.unitTotalCostUntaxed)).toBe(true);
    expect(res.breakdown.moldSetsCount).toBe(0);
    expect(res.breakdown.moldPerUnit).toBe(0);
    // 420 + 110 + 150/50 = 533
    expect(res.breakdown.unitTotalCostUntaxed).toBe(533);
  });

  it('2. C_mold > 0 且 L_mold <= 0 时返回校验告警且不静默清零模具摊销', () => {
    const res = computeProcessUnitCost({
      totalPartVolume: 100,
      partCost: 30,
      postCost: 10,
      setupCost: 500,
      moldCost: 50000,
      moldLifeShots: 0,
      fixtureCost: 2000,
      modCost: 1000,
    });
    expect(res.validationError).toBeTruthy();
    expect(res.breakdown.moldSetsCount).toBe(1);
    expect(res.breakdown.moldPerUnit).toBe(500);
    expect(Number.isFinite(res.breakdown.unitTotalCostUntaxed)).toBe(true);
  });

  it('3. 硅胶复模 N=20 -> N=21 触发翻模阶梯（1套->2套），且检具/改模费绝不随翻模倍增', () => {
    const base = {
      partCost: 260,
      postCost: 85,
      setupCost: 300,
      moldCost: 3200,
      moldLifeShots: 20,
      fixtureCost: 600,
      modCost: 400,
    };
    const at20 = computeProcessUnitCost({ ...base, totalPartVolume: 20 });
    const at21 = computeProcessUnitCost({ ...base, totalPartVolume: 21 });

    expect(at20.breakdown.moldSetsCount).toBe(1);
    expect(at20.breakdown.moldTotalAmortized).toBe(3200);
    // (600 + 400) / 20 = 50
    expect(at20.breakdown.fixtureAndModPerUnit).toBe(50);

    expect(at21.breakdown.moldSetsCount).toBe(2);
    expect(at21.breakdown.moldTotalAmortized).toBe(6400);
    // (600 + 400) / 21 = 47.62（独立摊销，绝非 2000/21）
    expect(at21.breakdown.fixtureAndModPerUnit).toBeCloseTo(47.62, 2);
    expect(at21.breakdown.moldPerUnit).toBeGreaterThan(at20.breakdown.moldPerUnit);
  });

  it('4. 单车多件口径：vehicleCount × qtyPerVehicle 驱动总零件需求 N', () => {
    const res = evaluateProcessRoi({
      partRole: 'bracket',
      vehicleCount: 50,
      qtyPerVehicle: 4,
      deliveryWindowDays: 30,
      designMaturity: 'frozen_proto',
      radarTransparent: false,
      outdoorUv: true,
      ip67Required: false,
    });
    expect(res.totalPartVolume).toBe(200);
    expect(res.items[0].breakdown.totalPartVolume).toBe(200);
  });

  it('5. 77GHz 毫米波透波硬过滤：剔除 PA66+GF30、碳纤维与全部金属，仅保留透波级塑料并给出壁厚指导', () => {
    const res = evaluateProcessRoi({
      partRole: 'radome',
      vehicleCount: 500,
      qtyPerVehicle: 2,
      deliveryWindowDays: 60,
      designMaturity: 'mp_frozen',
      radarTransparent: true,
      outdoorUv: true,
      ip67Required: true,
    });
    expect(res.items.length).toBeGreaterThan(0);
    for (const item of res.items) {
      for (const mat of item.recommendedMaterials) {
        expect(mat.radar77GHzSafe).toBe(true);
        expect(mat.id).not.toBe('pa66_gf30');
        expect(mat.id).not.toBe('cfrp');
        expect(mat.category).toBe('plastic');
      }
    }
    expect(res.radarGuidance).not.toBeNull();
    expect(res.radarGuidance?.join(' ')).toContain('1.1–1.3 mm');
    expect(res.radarGuidance?.join(' ')).toContain('炭黑');
  });

  it('6. 概念样车与紧交付窗口门禁：硬模注塑被红灯预警并降权排后', () => {
    const res = evaluateProcessRoi({
      partRole: 'enclosure',
      vehicleCount: 500,
      qtyPerVehicle: 1,
      deliveryWindowDays: 5,
      designMaturity: 'concept',
      radarTransparent: false,
      outdoorUv: true,
      ip67Required: false,
    });
    const p20 = res.items.find((i) => i.preset.id === 'injection_p20');
    const print3d = res.items.find((i) => i.preset.id === 'print_3d');
    expect(p20?.conceptHardToolingBlocked).toBe(true);
    expect(p20?.exceedsDeliveryWindow).toBe(true);
    expect(p20?.demoted).toBe(true);
    expect(print3d?.demoted).toBe(false);
    expect(res.recommendedProcessId).toBe('print_3d');
  });

  it('7. 含税报价一键去税（默认 13%）准确换算不含税', () => {
    expect(stripTaxToUntaxed(1130, 0.13)).toBe(1000);
    expect(stripTaxToUntaxed(113, 0.13)).toBe(100);
  });
});

describe('processRoiEngine - BOM What-if 回写策略守卫 (§3.5.3)', () => {
  it('1. 独立单价行 (unit) 允许直接生成 override_item', () => {
    const res = buildBomWhatIfWritebackAction({
      pricingMode: 'unit',
      targetLineId: 'line-lidar-cover',
      partName: '车顶雷达外罩',
      subsystem: '车身覆盖件',
      processName: '软铝模注塑',
      newUnitCostUntaxed: 168.5,
      qtyPerVehicle: 1,
      benchmarkUnitPriceUntaxed: 420,
    });
    expect(res.ok).toBe(true);
    expect(res.modeUsed).toBe('override_item');
    expect(res.action?.type).toBe('override_item');
    expect(res.action?.targetLineId).toBe('line-lidar-cover');
    expect(res.action?.overridePriceUntaxed).toBe(168.5);
  });

  it('2. 打包主行/子行 (package_master/package_member) 严禁 override_item，且缺基准价时拒绝隐式当作 0', () => {
    const rejected = buildBomWhatIfWritebackAction({
      pricingMode: 'package_member',
      targetLineId: 'line-pkg-sub-1',
      partName: '右侧围板',
      subsystem: '车身覆盖件',
      processName: '厚片吸塑',
      newUnitCostUntaxed: 240,
      qtyPerVehicle: 2,
      benchmarkUnitPriceUntaxed: null,
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain('单件估算基准价');

    const accepted = buildBomWhatIfWritebackAction({
      pricingMode: 'package_master',
      targetLineId: 'line-pkg-master-1',
      partName: '车身覆盖件总成',
      subsystem: '车身覆盖件',
      processName: '厚片吸塑',
      newUnitCostUntaxed: 240,
      qtyPerVehicle: 2,
      benchmarkUnitPriceUntaxed: 350,
    });
    expect(accepted.ok).toBe(true);
    expect(accepted.modeUsed).toBe('delta_total');
    expect(accepted.action?.type).toBe('delta_total');
    // (240 - 350) * 2 = -220
    expect(accepted.action?.deltaUntaxed).toBe(-220);
  });
});
