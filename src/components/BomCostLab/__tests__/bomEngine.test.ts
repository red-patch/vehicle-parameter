import { describe, expect, it } from 'vitest';
import {
  applyPackageMasterRemoval,
  compareRounds,
  computeRoundCostBridge,
  evaluateWhatIfScenario,
  normalizeTaxedToUntaxed,
  round2,
  unpackPackageGroup,
  validateBomWorkspaceJson,
} from '../engine/bomEngine';
import { createSampleL4BomProject } from '../data/sampleL4Bom';
import type { BomQuoteRound, WhatIfScenario } from '../types';

describe('bomEngine 核心计算与不变量验证', () => {
  it('round2 消除 -0 与浮点半值漂移', () => {
    expect(Object.is(round2(-0.0001), -0)).toBe(false);
    expect(round2(-0.0001)).toBe(0);
    expect(round2(1.005)).toBe(1.01);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(Number.NaN)).toBe(0);
  });

  it('含税归一化保留高精浮点，乘法后无提前舍入误差', () => {
    const unitUntaxed = normalizeTaxedToUntaxed(113, 0.13);
    expect(round2(unitUntaxed * 10)).toBe(1000);
  });

  it('状态机与打包组（Scheme A）：package_master 物理重量/功耗计入，null 报价按策略受控', () => {
    const round: BomQuoteRound = {
      id: 'r-pkg',
      name: '打包测试轮',
      date: '2026-12-12',
      kind: 'itemized',
      createdAt: '2026-12-12T00:00:00.000Z',
      bridgeSnapshot: {
        manufacturingAndConsumables: 0,
        otherOverhead: 0,
        profitMode: 'rate',
        profitValue: 0,
        taxRate: 0.13,
      },
      items: [
        {
          id: 'm1',
          canonicalKey: 'body::master',
          subsystem: '车身覆盖件',
          name: '主货箱',
          partType: 'custom_molded',
          quantity: 1,
          unit: '套',
          pricingMode: 'package_master',
          packageGroupId: 'pkg-1',
          packageTotalQuoteUntaxed: null,
          packageTotalTargetUntaxed: null,
          unitQuotePriceUntaxed: null,
          unitTargetPriceUntaxed: 1000,
          unitWeightKg: 50,
          unitPowerW: 10,
          status: 'active', // 历史 active + null 报价应在运行时视为 pending_verify
        },
        {
          id: 'c1',
          canonicalKey: 'body::child1',
          subsystem: '车身覆盖件',
          name: '前保险杠',
          partType: 'custom_molded',
          quantity: 1,
          unit: '套',
          pricingMode: 'package_member',
          packageGroupId: 'pkg-1',
          unitQuotePriceUntaxed: null,
          unitTargetPriceUntaxed: 500,
          unitWeightKg: 20,
          unitPowerW: 5,
          status: 'active',
        },
        {
          id: 'c2',
          canonicalKey: 'body::cancelled',
          subsystem: '车身覆盖件',
          name: '已取消件',
          partType: 'purchased',
          quantity: 2,
          unit: '个',
          pricingMode: 'unit',
          unitQuotePriceUntaxed: 999,
          unitTargetPriceUntaxed: 888,
          unitWeightKg: 10,
          unitPowerW: 30,
          status: 'cancelled',
        },
      ],
    };

    // pendingPricingPolicy = 'zero' 时，null 报价打包主行按 0 计价，但重量与功耗仍累加主行+子行（不含 cancelled）
    const zeroBridge = computeRoundCostBridge(round, 'zero');
    expect(zeroBridge.bomSubtotalUntaxed).toBe(0);
    expect(zeroBridge.totalWeightKg).toBe(70);
    expect(zeroBridge.totalPowerW).toBe(15);
    expect(zeroBridge.pendingLineCount).toBe(1);
    expect(zeroBridge.cancelledLineCount).toBe(1);

    // pendingPricingPolicy = 'estimate_by_target' 时，回退累加 active master+member 的目标价之和 = 1500
    const estBridge = computeRoundCostBridge(round, 'estimate_by_target');
    expect(estBridge.bomSubtotalUntaxed).toBe(1500);
    expect(estBridge.lines[0].usedTargetEstimate).toBe(true);
  });

  it('打包主行删除/取消支持级联取消与提拔首位活跃子行，且支持一键拆包', () => {
    const sample = createSampleL4BomProject();
    const items = sample.rounds[0].items;
    const master = items.find((i) => i.pricingMode === 'package_master')!;
    expect(master.packageGroupId).toBe('pkg-body-01');

    // 提拔首位子行
    const promoted = applyPackageMasterRemoval(items, master.id, 'promote_first_member', false);
    const newMaster = promoted.find(
      (i) => i.packageGroupId === 'pkg-body-01' && i.pricingMode === 'package_master' && i.id !== master.id,
    );
    expect(newMaster).toBeDefined();
    expect(newMaster?.packageTotalQuoteUntaxed).toBe(master.packageTotalQuoteUntaxed);
    expect(newMaster?.packageMemberCancelledWarning).toBe(true);

    // 级联取消
    const cascaded = applyPackageMasterRemoval(items, master.id, 'cascade_cancel', false);
    const groupItems = cascaded.filter((i) => i.packageGroupId === 'pkg-body-01');
    expect(groupItems.every((i) => i.status === 'cancelled')).toBe(true);

    // 一键拆包
    const unpacked = unpackPackageGroup(items, 'pkg-body-01');
    expect(unpacked.some((i) => i.packageGroupId === 'pkg-body-01')).toBe(false);
    expect(unpacked.every((i) => i.pricingMode === 'unit')).toBe(true);
  });

  it('轮次对比（itemized vs itemized）严格满足六项精确守恒恒等式', () => {
    const sample = createSampleL4BomProject();
    const r1 = sample.rounds[0];
    const r2 = sample.rounds[1];

    const diff = compareRounds(r1, r2, 'zero');
    expect(diff.mode).toBe('itemized_vs_itemized');
    const sum = round2(
      diff.priceVariance +
        diff.qtyVariance +
        diff.addedAmount -
        diff.cancelledAmount +
        diff.bridgeAndProfitDelta +
        diff.taxDelta,
    );
    expect(sum).toBe(diff.deltaTaxedTotal);
    expect(Math.abs(diff.reconciliationResidual)).toBeLessThanOrEqual(0.01);
  });

  it('轮次对比遇到 lump_sum 自动降级为总额对比', () => {
    const sample = createSampleL4BomProject();
    const r1 = sample.rounds[0];
    const lumpRound: BomQuoteRound = {
      id: 'r-lump',
      name: '一口价轮',
      date: '2026-12-13',
      kind: 'lump_sum',
      lumpSumTaxed: 85000,
      items: [],
      bridgeSnapshot: r1.bridgeSnapshot,
      createdAt: '2026-12-13T00:00:00.000Z',
    };
    const diff = compareRounds(r1, lumpRound, 'zero');
    expect(diff.mode).toBe('lump_sum_fallback');
    expect(diff.targetBridge.taxedTotal).toBe(85000);
    expect(diff.deltaTaxedTotal).toBe(round2(85000 - diff.baseBridge.taxedTotal));
  });

  it('What-if 7 步管道：同零件互斥后胜出、禁止改打包子行价、折扣连乘、delta_total 累加与 0 元封底', () => {
    const sample = createSampleL4BomProject();
    const r2 = sample.rounds[1];
    const member = r2.items.find((i) => i.pricingMode === 'package_member')!;
    const lidar = r2.items.find((i) => i.name === '主激光雷达')!;

    const scenario: WhatIfScenario = {
      id: 'scen-test',
      name: '边界测试方案',
      baseRoundId: r2.id,
      updatedAt: '2026-12-12T00:00:00.000Z',
      actions: [
        // 同零件互斥：前一条应被后一条覆盖
        {
          id: 'a1',
          label: '主雷达调价 2000',
          enabled: true,
          type: 'override_item',
          targetLineId: lidar.id,
          overridePriceUntaxed: 2000,
        },
        {
          id: 'a2',
          label: '主雷达调价 1500（胜出）',
          enabled: true,
          type: 'override_item',
          targetLineId: lidar.id,
          overridePriceUntaxed: 1500,
        },
        // 试图改打包子行价格：必须跳过并告警
        {
          id: 'a3',
          label: '非法改子行价',
          enabled: true,
          type: 'override_item',
          targetLineId: member.id,
          overridePriceUntaxed: 100,
        },
        // 连乘折扣：10% + 10% = 0.9 * 0.9 = 0.81（而非 0.80）
        {
          id: 'a4',
          label: '感知一轮 10%',
          enabled: true,
          type: 'volume_discount',
          targetSubsystem: '感知硬件',
          discountPercent: 10,
        },
        {
          id: 'a5',
          label: '感知二轮 10%',
          enabled: true,
          type: 'volume_discount',
          targetSubsystem: '感知硬件',
          discountPercent: 10,
        },
        // 整车调整项关联感知硬件：应触发双重降本提醒
        {
          id: 'a6',
          label: '感知整包返利',
          enabled: true,
          type: 'delta_total',
          deltaUntaxed: -500,
          applyBeforeProfit: false,
          relatedSubsystem: '感知硬件',
        },
      ],
    };

    const res = evaluateWhatIfScenario(r2, scenario, 'zero');
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
    const simLidar = res.simulatedRound.items.find((i) => i.id === lidar.id)!;
    // 1500 * 0.9 * 0.9 = 1215
    expect(round2(simLidar.unitQuotePriceUntaxed ?? 0)).toBe(1215);
    expect(res.simulatedRound.bridgeSnapshot.postProfitAdjustmentUntaxed).toBe(-500);
    expect(res.savingsTaxed).toBeGreaterThan(0);

    // 极端负向调整触发 0 元封底保护
    const clampScenario: WhatIfScenario = {
      id: 'scen-clamp',
      name: '封底测试',
      baseRoundId: r2.id,
      updatedAt: '2026-12-12T00:00:00.000Z',
      actions: [
        {
          id: 'c1',
          label: '超大减免',
          enabled: true,
          type: 'delta_total',
          deltaUntaxed: -999999,
          applyBeforeProfit: false,
        },
      ],
    };
    const clamped = evaluateWhatIfScenario(r2, clampScenario, 'zero');
    expect(clamped.simulatedBridge.clampedToZero).toBe(true);
    expect(clamped.simulatedBridge.untaxedTotal).toBe(0);
    expect(clamped.simulatedBridge.taxedTotal).toBe(0);
  });

  it('JSON 工作区备份校验器严格拦截非法数据，并放行带符号调整项', () => {
    const sample = createSampleL4BomProject();
    sample.rounds[0].bridgeSnapshot.postProfitAdjustmentUntaxed = -1200;
    const validPayload = {
      schemaVersion: 1,
      payloadType: 'vpw-bom-workspace',
      projects: [sample],
      activeProjectId: sample.id,
      taxDisplayMode: 'taxed',
      pendingPricingPolicy: 'zero',
    };
    expect(validateBomWorkspaceJson(validPayload).valid).toBe(true);

    // 错误 payloadType
    expect(validateBomWorkspaceJson({ ...validPayload, payloadType: 'wrong' }).valid).toBe(false);
    // 高版本 schemaVersion
    expect(validateBomWorkspaceJson({ ...validPayload, schemaVersion: 2 }).valid).toBe(false);
    // 悬空 activeProjectId
    expect(validateBomWorkspaceJson({ ...validPayload, activeProjectId: 'not-exist' }).valid).toBe(false);
    // 折扣越界
    const badDiscount = structuredClone(validPayload);
    badDiscount.projects[0].scenarios[0].actions[0].discountPercent = 150;
    expect(validateBomWorkspaceJson(badDiscount).valid).toBe(false);
  });
});
