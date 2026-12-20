// ============================================================================
// VPW Phase 1「整车 BOM」核心计算引擎
// - 金额半入（round2）与不含税高精浮点存储
// - 状态机与打包组（Scheme A：package_master 始终是真实物理件）
// - 成本桥计算（含封底追踪 clampOffset）
// - 轮次对比（itemized vs itemized 六项精确守恒 + lump_sum 降级）
// - What-if 7 步管道（过滤/互斥/覆盖/批量折扣/行封底/成本桥覆盖/整车增量/税率封底）
// - JSON 工作区备份严格校验器
// ============================================================================

import type {
  BomCostBridgeConfig,
  BomCostBridgeResult,
  BomLineComputed,
  BomLineItem,
  BomLineStatus,
  BomPendingPricingPolicy,
  BomProject,
  BomQuoteRound,
  BomSubsystemBreakdown,
  BomTaxDisplayMode,
  BomWorkspaceState,
  RoundComparisonResult,
  RoundDiffCategory,
  RoundLineDiff,
  WhatIfAction,
  WhatIfEvaluationResult,
  WhatIfScenario,
} from '../types';

export const DEFAULT_TAX_RATE = 0.13;

export const DEFAULT_BRIDGE_CONFIG: BomCostBridgeConfig = {
  manufacturingAndConsumables: 0,
  otherOverhead: 0,
  profitMode: 'rate',
  profitValue: 0.1,
  taxRate: DEFAULT_TAX_RATE,
  preProfitAdjustmentUntaxed: 0,
  postProfitAdjustmentUntaxed: 0,
};

/** 确定性两位小数四舍五入，消除 -0 与二进制浮点半值漂移 */
export function round2(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const r = (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/** 含税单价归一化为不含税高精浮点（不提前 round2，避免数量乘法放大误差） */
export function normalizeTaxedToUntaxed(rawPrice: number, sourceTaxRate: number): number {
  if (!Number.isFinite(rawPrice)) return 0;
  const divisor = 1 + (Number.isFinite(sourceTaxRate) && sourceTaxRate > -1 ? sourceTaxRate : DEFAULT_TAX_RATE);
  return rawPrice / divisor;
}

/** 展示金额换算（内部存不含税，按展示口径切换含税/不含税） */
export function toDisplayAmount(
  untaxedAmount: number,
  taxDisplayMode: BomTaxDisplayMode,
  taxRate: number,
): number {
  if (!Number.isFinite(untaxedAmount)) return 0;
  return taxDisplayMode === 'taxed' ? round2(untaxedAmount * (1 + taxRate)) : round2(untaxedAmount);
}

/** 规范化零件对齐键（跨轮次比对兜底用） */
export function buildCanonicalKey(subsystem: string, name: string, spec?: string): string {
  const norm = (s?: string) =>
    (s ?? '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[（）()【】[\]·、,，。;；:：\-_/]/g, '');
  const sub = norm(subsystem) || 'other';
  const nm = norm(name) || 'unnamed';
  const sp = norm(spec);
  return sp ? `${sub}::${nm}::${sp}` : `${sub}::${nm}`;
}

/** 判定一行在运行时的有效状态（兼容历史 active + null 报价自动视作 pending_verify） */
export function resolveEffectiveLineStatus(line: BomLineItem): BomLineStatus {
  if (line.status === 'cancelled') return 'cancelled';
  if (line.pricingMode === 'package_member') {
    return line.status === 'pending_verify' ? 'pending_verify' : 'active';
  }
  const hasQuote =
    line.pricingMode === 'package_master'
      ? line.packageTotalQuoteUntaxed !== null && line.packageTotalQuoteUntaxed !== undefined
      : line.unitQuotePriceUntaxed !== null && line.unitQuotePriceUntaxed !== undefined;
  if (!hasQuote) return 'pending_verify';
  return line.status;
}

/** 导入/保存时规范化行状态：非 cancelled 且无报价自动归类为 pending_verify */
export function normalizeLineItemStatus(line: BomLineItem): BomLineItem {
  const effectiveStatus = resolveEffectiveLineStatus(line);
  if (effectiveStatus === line.status) return line;
  return { ...line, status: effectiveStatus };
}

/** 格式化完整成本桥配置（填充缺省字段） */
export function normalizeBridgeConfig(config?: Partial<BomCostBridgeConfig>): BomCostBridgeConfig {
  const taxRate =
    typeof config?.taxRate === 'number' && Number.isFinite(config.taxRate) && config.taxRate >= 0
      ? config.taxRate
      : DEFAULT_TAX_RATE;
  return {
    manufacturingAndConsumables:
      typeof config?.manufacturingAndConsumables === 'number' &&
      Number.isFinite(config.manufacturingAndConsumables)
        ? Math.max(0, config.manufacturingAndConsumables)
        : 0,
    otherOverhead:
      typeof config?.otherOverhead === 'number' && Number.isFinite(config.otherOverhead)
        ? Math.max(0, config.otherOverhead)
        : 0,
    profitMode: config?.profitMode === 'fixed' ? 'fixed' : 'rate',
    profitValue:
      typeof config?.profitValue === 'number' && Number.isFinite(config.profitValue)
        ? config.profitValue
        : 0.1,
    taxRate,
    preProfitAdjustmentUntaxed:
      typeof config?.preProfitAdjustmentUntaxed === 'number' &&
      Number.isFinite(config.preProfitAdjustmentUntaxed)
        ? config.preProfitAdjustmentUntaxed
        : 0,
    postProfitAdjustmentUntaxed:
      typeof config?.postProfitAdjustmentUntaxed === 'number' &&
      Number.isFinite(config.postProfitAdjustmentUntaxed)
        ? config.postProfitAdjustmentUntaxed
        : 0,
  };
}

/** 计算打包组下所有未取消成员（含 master 自身 + member）的目标价之和 */
function computePackageActiveTargetSum(items: BomLineItem[], packageGroupId: string): number | null {
  let hasAny = false;
  let total = 0;
  for (const item of items) {
    if (item.packageGroupId !== packageGroupId) continue;
    if (item.status === 'cancelled') continue;
    if (typeof item.unitTargetPriceUntaxed === 'number' && Number.isFinite(item.unitTargetPriceUntaxed)) {
      hasAny = true;
      total += item.unitTargetPriceUntaxed * item.quantity;
    }
  }
  return hasAny ? round2(total) : null;
}

/** 计算单行报价、目标价、重量与功耗小计 */
export function computeLineItem(
  line: BomLineItem,
  allItems: BomLineItem[],
  pendingPricingPolicy: BomPendingPricingPolicy,
): BomLineComputed {
  const effectiveStatus = resolveEffectiveLineStatus(line);

  if (effectiveStatus === 'cancelled') {
    return {
      line,
      effectiveStatus: 'cancelled',
      quoteSubtotalUntaxed: 0,
      targetSubtotalUntaxed: 0,
      varianceUntaxed: null,
      weightSubtotalKg: 0,
      powerSubtotalW: 0,
      usedTargetEstimate: false,
    };
  }

  const qty = Number.isFinite(line.quantity) && line.quantity > 0 ? line.quantity : 0;
  const weightSubtotalKg =
    typeof line.unitWeightKg === 'number' && Number.isFinite(line.unitWeightKg) && line.unitWeightKg > 0
      ? round2(line.unitWeightKg * qty)
      : 0;
  const powerSubtotalW =
    typeof line.unitPowerW === 'number' && Number.isFinite(line.unitPowerW) && line.unitPowerW > 0
      ? round2(line.unitPowerW * qty)
      : 0;

  // package_member 金额归口在 package_master，自身报价/目标价汇总贡献 0（物理重量与功耗正常累加）
  if (line.pricingMode === 'package_member') {
    return {
      line,
      effectiveStatus,
      quoteSubtotalUntaxed: 0,
      targetSubtotalUntaxed: null,
      varianceUntaxed: null,
      weightSubtotalKg,
      powerSubtotalW,
      usedTargetEstimate: false,
    };
  }

  // package_master：按打包组总价计价，null 报价严格受 pendingPricingPolicy 控制
  if (line.pricingMode === 'package_master') {
    const memberTargetSum = line.packageGroupId
      ? computePackageActiveTargetSum(allItems, line.packageGroupId)
      : null;
    const resolvedTarget =
      typeof line.packageTotalTargetUntaxed === 'number' && Number.isFinite(line.packageTotalTargetUntaxed)
        ? round2(line.packageTotalTargetUntaxed)
        : memberTargetSum;

    let quoteSubtotalUntaxed = 0;
    let usedTargetEstimate = false;

    if (typeof line.packageTotalQuoteUntaxed === 'number' && Number.isFinite(line.packageTotalQuoteUntaxed)) {
      quoteSubtotalUntaxed = round2(Math.max(0, line.packageTotalQuoteUntaxed));
    } else if (pendingPricingPolicy === 'estimate_by_target' && resolvedTarget !== null) {
      quoteSubtotalUntaxed = round2(Math.max(0, resolvedTarget));
      usedTargetEstimate = true;
    }

    const varianceUntaxed =
      resolvedTarget !== null ? round2(quoteSubtotalUntaxed - resolvedTarget) : null;

    return {
      line,
      effectiveStatus,
      quoteSubtotalUntaxed,
      targetSubtotalUntaxed: resolvedTarget,
      varianceUntaxed,
      weightSubtotalKg,
      powerSubtotalW,
      usedTargetEstimate,
    };
  }

  // 独立单价模式 (unit)
  const targetSubtotalUntaxed =
    typeof line.unitTargetPriceUntaxed === 'number' && Number.isFinite(line.unitTargetPriceUntaxed)
      ? round2(Math.max(0, line.unitTargetPriceUntaxed * qty))
      : null;

  let quoteSubtotalUntaxed = 0;
  let usedTargetEstimate = false;

  if (typeof line.unitQuotePriceUntaxed === 'number' && Number.isFinite(line.unitQuotePriceUntaxed)) {
    quoteSubtotalUntaxed = round2(Math.max(0, line.unitQuotePriceUntaxed * qty));
  } else if (pendingPricingPolicy === 'estimate_by_target' && targetSubtotalUntaxed !== null) {
    quoteSubtotalUntaxed = targetSubtotalUntaxed;
    usedTargetEstimate = true;
  }

  const varianceUntaxed =
    targetSubtotalUntaxed !== null ? round2(quoteSubtotalUntaxed - targetSubtotalUntaxed) : null;

  return {
    line,
    effectiveStatus,
    quoteSubtotalUntaxed,
    targetSubtotalUntaxed,
    varianceUntaxed,
    weightSubtotalKg,
    powerSubtotalW,
    usedTargetEstimate,
  };
}

/** 计算单个报价轮次的完整成本桥与子系统分布 */
export function computeRoundCostBridge(
  round: BomQuoteRound,
  pendingPricingPolicy: BomPendingPricingPolicy = 'zero',
): BomCostBridgeResult {
  const bridge = normalizeBridgeConfig(round.bridgeSnapshot);

  // 一口价轮次：以 lumpSumTaxed 为权威含税价反推不含税与税额
  if (round.kind === 'lump_sum') {
    const taxedTotal = round2(Math.max(0, round.lumpSumTaxed ?? 0));
    const untaxedTotal = round2(taxedTotal / (1 + bridge.taxRate));
    const taxAmount = round2(taxedTotal - untaxedTotal);
    return {
      kind: 'lump_sum',
      bomSubtotalUntaxed: untaxedTotal,
      manufacturingAndConsumables: 0,
      otherOverhead: 0,
      preProfitAdjustmentUntaxed: 0,
      baseBeforeProfit: untaxedTotal,
      profitMode: bridge.profitMode,
      profitValue: bridge.profitValue,
      profitAmount: 0,
      postProfitAdjustmentUntaxed: 0,
      rawUntaxedTotal: untaxedTotal,
      clampedToZero: false,
      clampOffset: 0,
      untaxedTotal,
      taxRate: bridge.taxRate,
      taxAmount,
      taxedTotal,
      bomTargetSubtotalUntaxed: 0,
      totalWeightKg: 0,
      totalPowerW: 0,
      activeLineCount: 0,
      pendingLineCount: 0,
      cancelledLineCount: 0,
      subsystemBreakdown: [],
      lines: [],
    };
  }

  const lines = round.items.map((line) => computeLineItem(line, round.items, pendingPricingPolicy));

  let bomSubtotalUntaxed = 0;
  let bomTargetSubtotalUntaxed = 0;
  let totalWeightKg = 0;
  let totalPowerW = 0;
  let activeLineCount = 0;
  let pendingLineCount = 0;
  let cancelledLineCount = 0;

  const subsystemMap = new Map<
    string,
    {
      quoteUntaxed: number;
      targetUntaxed: number;
      activeCount: number;
      pendingCount: number;
      cancelledCount: number;
      weightKg: number;
      powerW: number;
    }
  >();

  for (const computed of lines) {
    const sub = computed.line.subsystem || '其他';
    const entry = subsystemMap.get(sub) ?? {
      quoteUntaxed: 0,
      targetUntaxed: 0,
      activeCount: 0,
      pendingCount: 0,
      cancelledCount: 0,
      weightKg: 0,
      powerW: 0,
    };

    if (computed.effectiveStatus === 'cancelled') {
      cancelledLineCount += 1;
      entry.cancelledCount += 1;
    } else if (computed.effectiveStatus === 'pending_verify') {
      pendingLineCount += 1;
      entry.pendingCount += 1;
    } else {
      activeLineCount += 1;
      entry.activeCount += 1;
    }

    bomSubtotalUntaxed += computed.quoteSubtotalUntaxed;
    entry.quoteUntaxed += computed.quoteSubtotalUntaxed;

    if (computed.targetSubtotalUntaxed !== null) {
      bomTargetSubtotalUntaxed += computed.targetSubtotalUntaxed;
      entry.targetUntaxed += computed.targetSubtotalUntaxed;
    }

    totalWeightKg += computed.weightSubtotalKg;
    totalPowerW += computed.powerSubtotalW;
    entry.weightKg += computed.weightSubtotalKg;
    entry.powerW += computed.powerSubtotalW;

    subsystemMap.set(sub, entry);
  }

  bomSubtotalUntaxed = round2(bomSubtotalUntaxed);
  bomTargetSubtotalUntaxed = round2(bomTargetSubtotalUntaxed);
  totalWeightKg = round2(totalWeightKg);
  totalPowerW = round2(totalPowerW);

  const preProfitAdjustmentUntaxed = round2(bridge.preProfitAdjustmentUntaxed ?? 0);
  const postProfitAdjustmentUntaxed = round2(bridge.postProfitAdjustmentUntaxed ?? 0);
  const manufacturingAndConsumables = round2(bridge.manufacturingAndConsumables);
  const otherOverhead = round2(bridge.otherOverhead);

  const baseBeforeProfit = round2(
    bomSubtotalUntaxed + manufacturingAndConsumables + otherOverhead + preProfitAdjustmentUntaxed,
  );
  const profitAmount =
    bridge.profitMode === 'fixed'
      ? round2(bridge.profitValue)
      : round2(Math.max(0, baseBeforeProfit) * bridge.profitValue);

  const rawUntaxedTotal = round2(baseBeforeProfit + profitAmount + postProfitAdjustmentUntaxed);
  const clampedToZero = rawUntaxedTotal < 0;
  const untaxedTotal = clampedToZero ? 0 : rawUntaxedTotal;
  const clampOffset = round2(untaxedTotal - rawUntaxedTotal);
  const taxAmount = round2(untaxedTotal * bridge.taxRate);
  const taxedTotal = round2(untaxedTotal + taxAmount);

  const subsystemBreakdown: BomSubsystemBreakdown[] = Array.from(subsystemMap.entries())
    .map(([subsystem, stat]) => {
      const qUntaxed = round2(stat.quoteUntaxed);
      const tUntaxed = round2(stat.targetUntaxed);
      return {
        subsystem,
        quoteUntaxed: qUntaxed,
        quoteTaxed: round2(qUntaxed * (1 + bridge.taxRate)),
        targetUntaxed: tUntaxed,
        varianceUntaxed: round2(qUntaxed - tUntaxed),
        sharePercent: bomSubtotalUntaxed > 0 ? round2((qUntaxed / bomSubtotalUntaxed) * 100) : 0,
        activeCount: stat.activeCount,
        pendingCount: stat.pendingCount,
        cancelledCount: stat.cancelledCount,
        weightKg: round2(stat.weightKg),
        powerW: round2(stat.powerW),
      };
    })
    .sort((a, b) => b.quoteUntaxed - a.quoteUntaxed);

  return {
    kind: 'itemized',
    bomSubtotalUntaxed,
    manufacturingAndConsumables,
    otherOverhead,
    preProfitAdjustmentUntaxed,
    baseBeforeProfit,
    profitMode: bridge.profitMode,
    profitValue: bridge.profitValue,
    profitAmount,
    postProfitAdjustmentUntaxed,
    rawUntaxedTotal,
    clampedToZero,
    clampOffset,
    untaxedTotal,
    taxRate: bridge.taxRate,
    taxAmount,
    taxedTotal,
    bomTargetSubtotalUntaxed,
    totalWeightKg,
    totalPowerW,
    activeLineCount,
    pendingLineCount,
    cancelledLineCount,
    subsystemBreakdown,
    lines,
  };
}

// ============================================================================
// 轮次对比引擎（itemized vs itemized 六项精确守恒 + lump_sum 降级）
// ============================================================================

export function compareRounds(
  baseRound: BomQuoteRound,
  targetRound: BomQuoteRound,
  pendingPricingPolicy: BomPendingPricingPolicy = 'zero',
): RoundComparisonResult {
  const baseBridge = computeRoundCostBridge(baseRound, pendingPricingPolicy);
  const targetBridge = computeRoundCostBridge(targetRound, pendingPricingPolicy);
  const deltaTaxedTotal = round2(targetBridge.taxedTotal - baseBridge.taxedTotal);
  const deltaUntaxedTotal = round2(targetBridge.untaxedTotal - baseBridge.untaxedTotal);
  const taxDelta = round2(targetBridge.taxAmount - baseBridge.taxAmount);

  if (baseRound.kind !== 'itemized' || targetRound.kind !== 'itemized') {
    return {
      mode: 'lump_sum_fallback',
      baseRoundId: baseRound.id,
      baseRoundName: baseRound.name,
      targetRoundId: targetRound.id,
      targetRoundName: targetRound.name,
      baseBridge,
      targetBridge,
      deltaTaxedTotal,
      deltaUntaxedTotal,
      priceVariance: 0,
      qtyVariance: 0,
      addedAmount: 0,
      cancelledAmount: 0,
      bridgeAndProfitDelta: deltaUntaxedTotal,
      taxDelta,
      reconciliationResidual: round2(deltaTaxedTotal - (deltaUntaxedTotal + taxDelta)),
      lineDiffs: [],
    };
  }

  // 按 canonicalKey 聚合（若同轮次有重复 key，按出现序号加后缀避免互相覆盖）
  const indexLines = (computedLines: BomLineComputed[]): Map<string, BomLineComputed> => {
    const map = new Map<string, BomLineComputed>();
    const dupCount = new Map<string, number>();
    for (const c of computedLines) {
      const rawKey = c.line.canonicalKey || buildCanonicalKey(c.line.subsystem, c.line.name, c.line.spec);
      const count = dupCount.get(rawKey) ?? 0;
      dupCount.set(rawKey, count + 1);
      const key = count === 0 ? rawKey : `${rawKey}#${count + 1}`;
      map.set(key, c);
    }
    return map;
  };

  const baseMap = indexLines(baseBridge.lines);
  const targetMap = indexLines(targetBridge.lines);
  const allKeys = Array.from(new Set([...baseMap.keys(), ...targetMap.keys()]));

  let priceVariance = 0;
  let qtyVariance = 0;
  let addedAmount = 0;
  let cancelledAmount = 0;
  const lineDiffs: RoundLineDiff[] = [];

  for (const key of allKeys) {
    const b = baseMap.get(key);
    const t = targetMap.get(key);

    const bActive = Boolean(b && b.effectiveStatus !== 'cancelled');
    const tActive = Boolean(t && t.effectiveStatus !== 'cancelled');
    const bSub = b ? b.quoteSubtotalUntaxed : 0;
    const tSub = t ? t.quoteSubtotalUntaxed : 0;
    const totalDelta = round2(tSub - bSub);

    const refLine = (t ?? b)!.line;
    const baseQty = b && bActive ? b.line.quantity : 0;
    const targetQty = t && tActive ? t.line.quantity : 0;
    const baseUnit = b && bActive ? (b.line.pricingMode === 'package_master' ? bSub : b.line.unitQuotePriceUntaxed) : null;
    const targetUnit = t && tActive ? (t.line.pricingMode === 'package_master' ? tSub : t.line.unitQuotePriceUntaxed) : null;

    let category: RoundDiffCategory = 'unchanged';
    let pv = 0;
    let qv = 0;
    let added = 0;
    let cancelled = 0;

    if (!bActive && tActive) {
      category = 'added';
      added = tSub;
    } else if (bActive && !tActive) {
      category = 'cancelled';
      cancelled = bSub;
    } else if (bActive && tActive) {
      // 两侧都处于非取消状态，分解为量差 + 价差，严格满足 pv + qv === totalDelta
      const isPackageMaster =
        b!.line.pricingMode === 'package_master' || t!.line.pricingMode === 'package_master';
      if (isPackageMaster || baseQty === targetQty) {
        pv = totalDelta;
        qv = 0;
      } else {
        // 标准价量分解：量差 = (targetQty - baseQty) * baseEffectiveUnit；价差 = totalDelta - 量差（确保无舍入漏损）
        const baseEffectiveUnit = baseQty > 0 ? bSub / baseQty : 0;
        qv = round2((targetQty - baseQty) * baseEffectiveUnit);
        pv = round2(totalDelta - qv);
      }

      if (Math.abs(pv) > 1e-6 && Math.abs(qv) > 1e-6) {
        category = 'price_and_qty_changed';
      } else if (Math.abs(pv) > 1e-6) {
        category = 'price_changed';
      } else if (Math.abs(qv) > 1e-6) {
        category = 'qty_changed';
      } else if (b!.effectiveStatus !== t!.effectiveStatus) {
        category = 'status_changed';
      } else {
        category = 'unchanged';
      }
    }

    priceVariance = round2(priceVariance + pv);
    qtyVariance = round2(qtyVariance + qv);
    addedAmount = round2(addedAmount + added);
    cancelledAmount = round2(cancelledAmount + cancelled);

    lineDiffs.push({
      canonicalKey: key,
      subsystem: refLine.subsystem,
      name: refLine.name,
      spec: refLine.spec,
      category,
      baseQty,
      targetQty,
      baseUnitUntaxed: baseUnit,
      targetUnitUntaxed: targetUnit,
      baseSubtotalUntaxed: bSub,
      targetSubtotalUntaxed: tSub,
      priceVarianceUntaxed: pv,
      qtyVarianceUntaxed: qv,
      addedAmountUntaxed: added,
      cancelledAmountUntaxed: cancelled,
      totalDeltaUntaxed: totalDelta,
    });
  }

  const bridgeAndProfitDelta = round2(
    targetBridge.manufacturingAndConsumables -
      baseBridge.manufacturingAndConsumables +
      (targetBridge.otherOverhead - baseBridge.otherOverhead) +
      (targetBridge.preProfitAdjustmentUntaxed - baseBridge.preProfitAdjustmentUntaxed) +
      (targetBridge.profitAmount - baseBridge.profitAmount) +
      (targetBridge.postProfitAdjustmentUntaxed - baseBridge.postProfitAdjustmentUntaxed) +
      (targetBridge.clampOffset - baseBridge.clampOffset),
  );

  const reconstructedDeltaTaxed = round2(
    priceVariance + qtyVariance + addedAmount - cancelledAmount + bridgeAndProfitDelta + taxDelta,
  );
  const reconciliationResidual = round2(deltaTaxedTotal - reconstructedDeltaTaxed);

  // 按绝对变动金额降序排列，便于直接聚焦 Top 差异项
  lineDiffs.sort((a, b) => Math.abs(b.totalDeltaUntaxed) - Math.abs(a.totalDeltaUntaxed));

  return {
    mode: 'itemized_vs_itemized',
    baseRoundId: baseRound.id,
    baseRoundName: baseRound.name,
    targetRoundId: targetRound.id,
    targetRoundName: targetRound.name,
    baseBridge,
    targetBridge,
    deltaTaxedTotal,
    deltaUntaxedTotal,
    priceVariance,
    qtyVariance,
    addedAmount,
    cancelledAmount,
    bridgeAndProfitDelta,
    taxDelta,
    reconciliationResidual,
    lineDiffs,
  };
}

// ============================================================================
// What-if 7 步确定性降本沙盘计算管道
// ============================================================================

export function evaluateWhatIfScenario(
  baseRound: BomQuoteRound,
  scenario: WhatIfScenario,
  pendingPricingPolicy: BomPendingPricingPolicy = 'zero',
): WhatIfEvaluationResult {
  const baseBridge = computeRoundCostBridge(baseRound, pendingPricingPolicy);
  const warnings: string[] = [];

  // 深拷贝轮次与明细，确保不污染基准轮次
  const clonedItems: BomLineItem[] = baseRound.items.map((item) => ({ ...item }));
  const itemById = new Map<string, BomLineItem>(clonedItems.map((item) => [item.id, item]));
  let workingBridge = normalizeBridgeConfig(baseRound.bridgeSnapshot);

  // Step 1: 过滤启用动作、检测孤儿/非法动作、执行同 targetLineId 互斥（后启用胜出）
  const enabledActions = scenario.actions.filter((a) => a.enabled);
  const lastOverrideByLineId = new Map<string, string>();
  const validActions: WhatIfAction[] = [];

  for (const action of enabledActions) {
    if (action.type === 'override_item') {
      if (!action.targetLineId || !itemById.has(action.targetLineId)) {
        warnings.push(`动作「${action.label}」指向的零件在当前轮次中不存在，已自动跳过。`);
        continue;
      }
      const line = itemById.get(action.targetLineId)!;
      if (
        line.pricingMode === 'package_member' &&
        action.overridePriceUntaxed !== undefined
      ) {
        warnings.push(
          `动作「${action.label}」试图覆写打包子行「${line.name}」的价格（已禁止，请对打包主行调价或先拆包），已跳过。`,
        );
        continue;
      }
      lastOverrideByLineId.set(action.targetLineId, action.id);
    }
    validActions.push(action);
  }

  const effectiveActions: WhatIfAction[] = [];
  for (const action of validActions) {
    if (
      action.type === 'override_item' &&
      action.targetLineId &&
      lastOverrideByLineId.get(action.targetLineId) !== action.id
    ) {
      warnings.push(`动作「${action.label}」与后续同零件覆盖动作互斥，已由后启用项胜出。`);
      continue;
    }
    effectiveActions.push(action);
  }

  // 记录已受 override_item 或 volume_discount 影响的子系统（用于 Step 6 双重降本提醒）
  const touchedSubsystems = new Set<string>();
  let hasGlobalDiscount = false;

  // Step 2: 应用 override_item（状态仅允许 active/pending_verify -> cancelled）
  for (const action of effectiveActions) {
    if (action.type !== 'override_item' || !action.targetLineId) continue;
    const line = itemById.get(action.targetLineId);
    if (!line) continue;
    touchedSubsystems.add(line.subsystem);

    if (action.overrideStatus === 'cancelled') {
      if (line.status === 'active' || line.status === 'pending_verify') {
        line.status = 'cancelled';
        // 若取消了打包组成员，给主行加提醒标记
        if (line.pricingMode === 'package_member' && line.packageGroupId) {
          const master = clonedItems.find(
            (x) => x.packageGroupId === line.packageGroupId && x.pricingMode === 'package_master',
          );
          if (master) master.packageMemberCancelledWarning = true;
        }
      }
    }

    if (typeof action.overrideQuantity === 'number' && Number.isFinite(action.overrideQuantity) && action.overrideQuantity >= 0) {
      line.quantity = action.overrideQuantity;
    }

    if (action.overridePriceUntaxed !== undefined && action.overridePriceUntaxed !== null && Number.isFinite(action.overridePriceUntaxed)) {
      const clampedPrice = Math.max(0, action.overridePriceUntaxed);
      if (line.pricingMode === 'package_master') {
        line.packageTotalQuoteUntaxed = clampedPrice;
      } else {
        line.unitQuotePriceUntaxed = clampedPrice;
      }
      if (line.status === 'pending_verify') {
        line.status = 'active';
      }
    }
  }

  // Step 3: 应用 volume_discount（连乘 (1 - d1/100) * (1 - d2/100)，discountPercent ∈ [0, 100]）
  const discountActions = effectiveActions.filter((a) => a.type === 'volume_discount');
  for (const action of discountActions) {
    const rawPct = action.discountPercent ?? 0;
    const pct = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, rawPct)) : 0;
    const factor = 1 - pct / 100;
    const targetSub = action.targetSubsystem || '__ALL__';
    if (targetSub === '__ALL__') {
      hasGlobalDiscount = true;
    } else {
      touchedSubsystems.add(targetSub);
    }

    for (const line of clonedItems) {
      if (line.status === 'cancelled') continue;
      if (line.pricingMode === 'package_member') continue;
      if (targetSub !== '__ALL__' && line.subsystem !== targetSub) continue;

      if (line.pricingMode === 'package_master') {
        if (typeof line.packageTotalQuoteUntaxed === 'number' && Number.isFinite(line.packageTotalQuoteUntaxed)) {
          line.packageTotalQuoteUntaxed = Math.max(0, line.packageTotalQuoteUntaxed * factor);
        }
      } else if (typeof line.unitQuotePriceUntaxed === 'number' && Number.isFinite(line.unitQuotePriceUntaxed)) {
        line.unitQuotePriceUntaxed = Math.max(0, line.unitQuotePriceUntaxed * factor);
      }
    }
  }

  // Step 4: 行级 0 元封底保护
  for (const line of clonedItems) {
    if (typeof line.unitQuotePriceUntaxed === 'number' && line.unitQuotePriceUntaxed < 0) {
      line.unitQuotePriceUntaxed = 0;
    }
    if (typeof line.packageTotalQuoteUntaxed === 'number' && line.packageTotalQuoteUntaxed < 0) {
      line.packageTotalQuoteUntaxed = 0;
    }
  }

  // Step 5: 应用 bridge_override（按序覆写）
  for (const action of effectiveActions) {
    if (action.type !== 'bridge_override' || !action.bridgePatch) continue;
    workingBridge = normalizeBridgeConfig({
      ...workingBridge,
      ...action.bridgePatch,
    });
  }

  // Step 6: 应用 delta_total（按 applyBeforeProfit 累加到基准调整额上，不覆盖基线）
  let preDeltaSum = 0;
  let postDeltaSum = 0;
  for (const action of effectiveActions) {
    if (action.type !== 'delta_total') continue;
    const delta = typeof action.deltaUntaxed === 'number' && Number.isFinite(action.deltaUntaxed) ? action.deltaUntaxed : 0;
    if (action.applyBeforeProfit !== false) {
      preDeltaSum += delta;
    } else {
      postDeltaSum += delta;
    }

    if (
      action.relatedSubsystem &&
      (hasGlobalDiscount || touchedSubsystems.has(action.relatedSubsystem))
    ) {
      warnings.push(
        `提醒：整车调整项「${action.label}」关联子系统「${action.relatedSubsystem}」，同时存在该子系统的明细/折扣降本，请核对是否重复计入。`,
      );
    }
  }

  workingBridge = {
    ...workingBridge,
    preProfitAdjustmentUntaxed: round2((workingBridge.preProfitAdjustmentUntaxed ?? 0) + preDeltaSum),
    postProfitAdjustmentUntaxed: round2((workingBridge.postProfitAdjustmentUntaxed ?? 0) + postDeltaSum),
  };

  // Step 7: 汇总封底与计税（由 computeRoundCostBridge 统一执行）
  const simulatedRound: BomQuoteRound =
    baseRound.kind === 'lump_sum'
      ? {
          ...baseRound,
          lumpSumTaxed: round2(
            Math.max(
              0,
              (baseRound.lumpSumTaxed ?? 0) +
                (preDeltaSum + postDeltaSum) * (1 + workingBridge.taxRate),
            ),
          ),
          bridgeSnapshot: workingBridge,
        }
      : {
          ...baseRound,
          items: clonedItems,
          bridgeSnapshot: workingBridge,
        };

  const simulatedBridge = computeRoundCostBridge(simulatedRound, pendingPricingPolicy);
  if (simulatedBridge.clampedToZero) {
    warnings.push('降本调整后税前总价已触发 0 元封底保护，请核对整车调整额是否过大。');
  }

  const savingsTaxed = round2(baseBridge.taxedTotal - simulatedBridge.taxedTotal);
  const savingsUntaxed = round2(baseBridge.untaxedTotal - simulatedBridge.untaxedTotal);
  const savingsPercent =
    baseBridge.taxedTotal > 0 ? round2((savingsTaxed / baseBridge.taxedTotal) * 100) : 0;

  return {
    baseBridge,
    simulatedBridge,
    simulatedRound,
    savingsTaxed,
    savingsUntaxed,
    savingsPercent,
    warnings,
    effectiveActionIds: effectiveActions.map((a) => a.id),
  };
}

// ============================================================================
// 打包组操作辅助（Scheme A：删除/取消打包主行时的级联取消 vs 提拔首位活跃子行）
// ============================================================================

export function getActivePackageMembers(items: BomLineItem[], packageGroupId: string): BomLineItem[] {
  return items.filter(
    (item) =>
      item.packageGroupId === packageGroupId &&
      item.pricingMode === 'package_member' &&
      item.status !== 'cancelled',
  );
}

/** 取消或删除打包主行：cascade=级联取消同组所有成员；promote=提拔首位活跃子行承接打包总价 */
export function applyPackageMasterRemoval(
  items: BomLineItem[],
  masterId: string,
  strategy: 'cascade_cancel' | 'promote_first_member',
  deleteMasterRow = false,
): BomLineItem[] {
  const master = items.find((i) => i.id === masterId);
  if (!master || !master.packageGroupId) {
    return deleteMasterRow
      ? items.filter((i) => i.id !== masterId)
      : items.map((i) => (i.id === masterId ? { ...i, status: 'cancelled' } : i));
  }

  const groupId = master.packageGroupId;
  const activeMembers = getActivePackageMembers(items, groupId);

  if (strategy === 'promote_first_member' && activeMembers.length > 0) {
    const promotedId = activeMembers[0].id;
    return items
      .filter((i) => !(deleteMasterRow && i.id === masterId))
      .map((i) => {
        if (i.id === masterId) {
          return { ...i, status: 'cancelled' };
        }
        if (i.id === promotedId) {
          return {
            ...i,
            pricingMode: 'package_master',
            packageTotalQuoteUntaxed: master.packageTotalQuoteUntaxed ?? null,
            packageTotalTargetUntaxed: master.packageTotalTargetUntaxed ?? null,
            packageMemberCancelledWarning: true,
          };
        }
        return i;
      });
  }

  // 级联取消（或无活跃子行兜底）
  return items
    .filter((i) => !(deleteMasterRow && i.id === masterId))
    .map((i) => {
      if (i.packageGroupId === groupId) {
        return { ...i, status: 'cancelled' };
      }
      return i;
    });
}

/** 一键拆包：将指定 packageGroupId 全部拆回独立单价模式，清空打包总价并保留各行状态 */
export function unpackPackageGroup(items: BomLineItem[], packageGroupId: string): BomLineItem[] {
  return items.map((item) => {
    if (item.packageGroupId !== packageGroupId) return item;
    const unpacked: BomLineItem = {
      ...item,
      pricingMode: 'unit',
      packageGroupId: undefined,
      packageTotalQuoteUntaxed: undefined,
      packageTotalTargetUntaxed: undefined,
      packageMemberCancelledWarning: false,
    };
    return normalizeLineItemStatus(unpacked);
  });
}

// ============================================================================
// JSON 工作区备份校验器（严格拒绝损坏/恶意/高版本/越界数值，允许合法带符号调整项）
// ============================================================================

export interface WorkspaceValidationResult {
  valid: boolean;
  error?: string;
  workspace?: BomWorkspaceState;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNonNegativeNum(v: unknown): v is number {
  return isFiniteNum(v) && v >= 0;
}

export function validateBomWorkspaceJson(raw: unknown): WorkspaceValidationResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: '备份文件格式无效：根节点必须是 JSON 对象。' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.payloadType !== 'vpw-bom-workspace') {
    return { valid: false, error: '备份文件类型不匹配（缺少 payloadType: "vpw-bom-workspace"）。' };
  }
  if (!isFiniteNum(obj.schemaVersion) || obj.schemaVersion < 1 || obj.schemaVersion > 1) {
    return {
      valid: false,
      error: `不支持的备份版本 schemaVersion=${String(obj.schemaVersion)}（当前支持版本 1）。`,
    };
  }
  if (!Array.isArray(obj.projects) || obj.projects.length === 0) {
    return { valid: false, error: '备份文件中缺少有效的项目列表。' };
  }

  const projectIds = new Set<string>();
  for (const p of obj.projects) {
    if (!p || typeof p !== 'object') {
      return { valid: false, error: '项目条目格式损坏。' };
    }
    const proj = p as Record<string, unknown>;
    if (typeof proj.id !== 'string' || !proj.id || typeof proj.name !== 'string') {
      return { valid: false, error: '项目缺少必需的 id 或 name 字段。' };
    }
    projectIds.add(proj.id);

    if (proj.targetVehiclePriceTaxed !== undefined && !isNonNegativeNum(proj.targetVehiclePriceTaxed)) {
      return { valid: false, error: `项目「${proj.name}」的目标整车价无效（不可为负数或 NaN）。` };
    }
    if (!Array.isArray(proj.rounds) || proj.rounds.length === 0) {
      return { valid: false, error: `项目「${proj.name}」缺少报价轮次。` };
    }

    const roundIds = new Set<string>();
    for (const r of proj.rounds) {
      if (!r || typeof r !== 'object') {
        return { valid: false, error: `项目「${proj.name}」包含无效轮次对象。` };
      }
      const round = r as Record<string, unknown>;
      if (typeof round.id !== 'string' || typeof round.name !== 'string') {
        return { valid: false, error: `项目「${proj.name}」轮次缺少 id 或 name。` };
      }
      if (round.kind !== 'itemized' && round.kind !== 'lump_sum') {
        return { valid: false, error: `轮次「${round.name}」类型非法。` };
      }
      roundIds.add(round.id);

      if (round.kind === 'lump_sum' && round.lumpSumTaxed !== undefined && !isNonNegativeNum(round.lumpSumTaxed)) {
        return { valid: false, error: `轮次「${round.name}」的一口价含税总额无效。` };
      }

      const bridge = round.bridgeSnapshot as Record<string, unknown> | undefined;
      if (!bridge || typeof bridge !== 'object') {
        return { valid: false, error: `轮次「${round.name}」缺少成本桥配置。` };
      }
      if (!isNonNegativeNum(bridge.manufacturingAndConsumables) || !isNonNegativeNum(bridge.otherOverhead)) {
        return { valid: false, error: `轮次「${round.name}」制费或管理费用不能为负数或 NaN。` };
      }
      if (!isNonNegativeNum(bridge.taxRate) || bridge.taxRate > 1) {
        return { valid: false, error: `轮次「${round.name}」税率越界（需在 0~1 之间）。` };
      }
      if (!isFiniteNum(bridge.profitValue)) {
        return { valid: false, error: `轮次「${round.name}」利润参数不是有效数字。` };
      }
      if (bridge.preProfitAdjustmentUntaxed !== undefined && !isFiniteNum(bridge.preProfitAdjustmentUntaxed)) {
        return { valid: false, error: `轮次「${round.name}」利润前调整项不是有效有限数值。` };
      }
      if (bridge.postProfitAdjustmentUntaxed !== undefined && !isFiniteNum(bridge.postProfitAdjustmentUntaxed)) {
        return { valid: false, error: `轮次「${round.name}」利润后调整项不是有效有限数值。` };
      }

      if (!Array.isArray(round.items)) {
        return { valid: false, error: `轮次「${round.name}」缺少明细列表。` };
      }
      for (const itemRaw of round.items) {
        if (!itemRaw || typeof itemRaw !== 'object') {
          return { valid: false, error: `轮次「${round.name}」明细行格式错误。` };
        }
        const item = itemRaw as Record<string, unknown>;
        if (!isNonNegativeNum(item.quantity)) {
          return { valid: false, error: `零件「${String(item.name ?? '')}」用量无效。` };
        }
        if (item.unitQuotePriceUntaxed !== null && item.unitQuotePriceUntaxed !== undefined && !isNonNegativeNum(item.unitQuotePriceUntaxed)) {
          return { valid: false, error: `零件「${String(item.name ?? '')}」报价单价不能为负数或 NaN。` };
        }
        if (item.unitTargetPriceUntaxed !== null && item.unitTargetPriceUntaxed !== undefined && !isNonNegativeNum(item.unitTargetPriceUntaxed)) {
          return { valid: false, error: `零件「${String(item.name ?? '')}」目标价不能为负数或 NaN。` };
        }
        if (item.packageTotalQuoteUntaxed !== null && item.packageTotalQuoteUntaxed !== undefined && !isNonNegativeNum(item.packageTotalQuoteUntaxed)) {
          return { valid: false, error: `零件「${String(item.name ?? '')}」打包总报价不能为负数或 NaN。` };
        }
      }
    }

    if (typeof proj.activeRoundId !== 'string' || !roundIds.has(proj.activeRoundId)) {
      return { valid: false, error: `项目「${proj.name}」的 activeRoundId 指向不存在的轮次。` };
    }

    if (Array.isArray(proj.scenarios)) {
      for (const sRaw of proj.scenarios) {
        if (!sRaw || typeof sRaw !== 'object') continue;
        const s = sRaw as Record<string, unknown>;
        if (!Array.isArray(s.actions)) continue;
        for (const aRaw of s.actions) {
          if (!aRaw || typeof aRaw !== 'object') continue;
          const a = aRaw as Record<string, unknown>;
          if (a.type === 'volume_discount') {
            if (!isFiniteNum(a.discountPercent) || a.discountPercent < 0 || a.discountPercent > 100) {
              return { valid: false, error: `降本方案「${String(s.name ?? '')}」折扣百分比越界（需在 0~100）。` };
            }
          }
          if (a.type === 'delta_total' && a.deltaUntaxed !== undefined && !isFiniteNum(a.deltaUntaxed)) {
            return { valid: false, error: `降本方案「${String(s.name ?? '')}」整车调整额不是有效有限数值。` };
          }
        }
      }
    }
  }

  if (typeof obj.activeProjectId !== 'string' || !projectIds.has(obj.activeProjectId)) {
    return { valid: false, error: 'activeProjectId 指向不存在的项目。' };
  }

  const taxDisplayMode: BomTaxDisplayMode = obj.taxDisplayMode === 'untaxed' ? 'untaxed' : 'taxed';
  const pendingPricingPolicy: BomPendingPricingPolicy =
    obj.pendingPricingPolicy === 'estimate_by_target' ? 'estimate_by_target' : 'zero';

  // 归一化历史行的状态（如 active + null -> pending_verify）
  const normalizedProjects = (obj.projects as BomProject[]).map((proj) => ({
    ...proj,
    rounds: proj.rounds.map((r) => ({
      ...r,
      items: r.items.map(normalizeLineItemStatus),
    })),
  }));

  return {
    valid: true,
    workspace: {
      schemaVersion: 1,
      payloadType: 'vpw-bom-workspace',
      projects: normalizedProjects,
      activeProjectId: obj.activeProjectId,
      taxDisplayMode,
      pendingPricingPolicy,
    },
  };
}
