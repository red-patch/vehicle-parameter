// ============================================================================
// VPW Phase 1「整车 BOM」成本与降本驾驶舱核心数据模型（EGM 5 轮收敛定稿）
// 严格兼容 TypeScript 5.9 (strict + verbatimModuleSyntax + erasableSyntaxOnly)
// ============================================================================

export type BomPartType = 'purchased' | 'custom_molded' | 'standard' | 'consumable' | 'other';

export type BomLineStatus = 'active' | 'cancelled' | 'pending_verify';

export type BomPricingMode = 'unit' | 'package_master' | 'package_member';

export type BomRoundKind = 'itemized' | 'lump_sum';

export type BomTaxDisplayMode = 'taxed' | 'untaxed';

export type BomPendingPricingPolicy = 'zero' | 'estimate_by_target';

export type BomProfitMode = 'rate' | 'fixed';

export interface BomLineItem {
  id: string;
  /** 同件跨轮次对齐键（三层对齐策略：sourceRowKey -> 规范化子系统+品名+规格 -> 手工映射） */
  canonicalKey: string;
  /** 一级子系统：线控底盘 / 感知硬件 / 算力域控 / 车身覆盖件 / 三电电池 / 低压线束 / 辅材标准件 / 其他 */
  subsystem: string;
  /** 零件名称 */
  name: string;
  /** 品牌 / 型号 / 规格说明 */
  spec?: string;
  /** 供应商 */
  supplier?: string;
  /** 零件属性 */
  partType: BomPartType;
  /** 单车用量（正数，默认 1） */
  quantity: number;
  /** 计量单位（个 / 套 / 根 / 米 / 项） */
  unit: string;
  /** 计价模式：独立单价 / 打包主行（同时作为真实物理件计入重量与功耗）/ 打包子行 */
  pricingMode: BomPricingMode;
  /** 打包组 ID（仅 package_master 与 package_member 使用） */
  packageGroupId?: string;
  /** 打包组总报价（不含税，仅 package_master 存高精浮点） */
  packageTotalQuoteUntaxed?: number | null;
  /** 打包组总目标价（不含税，仅 package_master 存高精浮点） */
  packageTotalTargetUntaxed?: number | null;
  /** 单件报价（不含税高精浮点；null 表示待核价） */
  unitQuotePriceUntaxed: number | null;
  /** 单件目标价（不含税高精浮点） */
  unitTargetPriceUntaxed?: number | null;
  /** 单件自重（kg），用于整备质量汇总 */
  unitWeightKg?: number | null;
  /** 单件额定功耗（W），用于低压能耗汇总并传输至电池续航 */
  unitPowerW?: number | null;
  /** 状态：生效 / 已取消 / 待核价 */
  status: BomLineStatus;
  /** 备注（如 Col K 沟通备注） */
  remark?: string;
  /** 导入/手工标记：打包组成员发生取消导致打包总价待重算 */
  packageMemberCancelledWarning?: boolean;
  /** 导入/手工标记：公式缓存为空回退待核价 */
  formulaCacheMissing?: boolean;
  /** Excel 原始行号（用于溯源与对齐） */
  sourceRowIndex?: number;
}

export interface BomCostBridgeConfig {
  /** 制费与辅材（不含税，元） */
  manufacturingAndConsumables: number;
  /** 其他管理/研发摊销/物流等费用（不含税，元） */
  otherOverhead: number;
  /** 利润计算方式：按毛利率(rate) 或 固定利润额(fixed) */
  profitMode: BomProfitMode;
  /** rate 模式下为小数如 0.10 (10%)；fixed 模式下为不含税固定金额（元） */
  profitValue: number;
  /** 增值税率，默认 0.13 (13%) */
  taxRate: number;
  /** 税前整车调整项（不含税，可正可负；用于 What-if delta_total 另存新轮次持久化） */
  preProfitAdjustmentUntaxed?: number;
  /** 税后/利润后整车调整项（不含税，可正可负；用于 What-if delta_total 另存新轮次持久化） */
  postProfitAdjustmentUntaxed?: number;
}

export interface BomQuoteRound {
  id: string;
  /** 轮次名称，如「R1 1204 初版」「R2 1218 谈判」 */
  name: string;
  /** 轮次日期 YYYY-MM-DD */
  date: string;
  /** 轮次类型：明细报价 vs 一口价打包谈判 */
  kind: BomRoundKind;
  /** 报价备注 */
  note?: string;
  /** 本轮次报价明细（itemized 模式） */
  items: BomLineItem[];
  /** 一口价模式下的含税总价（仅 kind === 'lump_sum' 有效） */
  lumpSumTaxed?: number;
  /** 本轮次成本桥快照 */
  bridgeSnapshot: BomCostBridgeConfig;
  /** 创建时间 ISO */
  createdAt: string;
}

export type WhatIfActionType =
  | 'override_item'
  | 'volume_discount'
  | 'bridge_override'
  | 'delta_total';

export interface WhatIfAction {
  id: string;
  label: string;
  enabled: boolean;
  type: WhatIfActionType;
  /** override_item: 目标行 id */
  targetLineId?: string;
  /** override_item: 覆盖不含税单价或打包主行不含税总价 */
  overridePriceUntaxed?: number | null;
  /** override_item: 覆盖用量 */
  overrideQuantity?: number;
  /** override_item: 仅允许 active/pending_verify -> cancelled */
  overrideStatus?: 'cancelled';
  /** volume_discount: 作用范围（subsystem 名称或 '__ALL__'） */
  targetSubsystem?: string;
  /** volume_discount: 折扣百分比 [0, 100]，如 10 表示降价 10%（乘以 0.9） */
  discountPercent?: number;
  /** bridge_override: 局部覆盖成本桥配置 */
  bridgePatch?: Partial<BomCostBridgeConfig>;
  /** delta_total: 整车调整额（不含税，可正可负，负数为降本） */
  deltaUntaxed?: number;
  /** delta_total: true 在利润前扣减（影响利润基数），false 在利润后扣减 */
  applyBeforeProfit?: boolean;
  /** delta_total: 关联子系统（仅用于与 volume_discount/override_item 的重复计算提醒） */
  relatedSubsystem?: string;
}

export interface WhatIfScenario {
  id: string;
  name: string;
  description?: string;
  baseRoundId: string;
  actions: WhatIfAction[];
  updatedAt: string;
}

export interface BomProject {
  id: string;
  name: string;
  vehicleModel?: string;
  description?: string;
  /** 单车含税目标价（元，用于差距看板与进度条） */
  targetVehiclePriceTaxed?: number;
  /** 多轮次报价列表 */
  rounds: BomQuoteRound[];
  /** 当前激活轮次 ID */
  activeRoundId: string;
  /** What-if 降本方案列表 */
  scenarios: WhatIfScenario[];
  /** 当前激活方案 ID */
  activeScenarioId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BomWorkspaceState {
  schemaVersion: 1;
  payloadType: 'vpw-bom-workspace';
  projects: BomProject[];
  activeProjectId: string;
  taxDisplayMode: BomTaxDisplayMode;
  pendingPricingPolicy: BomPendingPricingPolicy;
}

// ============================================================================
// 计算引擎输出契约
// ============================================================================

export interface BomLineComputed {
  line: BomLineItem;
  /** 有效状态（兼容历史 active + null 自动视为 pending_verify） */
  effectiveStatus: BomLineStatus;
  /** 行报价小计（不含税） */
  quoteSubtotalUntaxed: number;
  /** 行目标价小计（不含税） */
  targetSubtotalUntaxed: number | null;
  /** 报价 - 目标价差额（不含税，正数表示超标） */
  varianceUntaxed: number | null;
  /** 行重量小计（kg） */
  weightSubtotalKg: number;
  /** 行功耗小计（W） */
  powerSubtotalW: number;
  /** 是否因待核价策略使用目标价估算 */
  usedTargetEstimate: boolean;
}

export interface BomSubsystemBreakdown {
  subsystem: string;
  quoteUntaxed: number;
  quoteTaxed: number;
  targetUntaxed: number;
  varianceUntaxed: number;
  sharePercent: number;
  activeCount: number;
  pendingCount: number;
  cancelledCount: number;
  weightKg: number;
  powerW: number;
}

export interface BomCostBridgeResult {
  kind: BomRoundKind;
  bomSubtotalUntaxed: number;
  manufacturingAndConsumables: number;
  otherOverhead: number;
  preProfitAdjustmentUntaxed: number;
  baseBeforeProfit: number;
  profitMode: BomProfitMode;
  profitValue: number;
  profitAmount: number;
  postProfitAdjustmentUntaxed: number;
  /** 封底前理论税前总计 */
  rawUntaxedTotal: number;
  /** 是否触发 0 元封底 */
  clampedToZero: boolean;
  /** 封底补偿额（untaxedTotal - rawUntaxedTotal，>= 0） */
  clampOffset: number;
  untaxedTotal: number;
  taxRate: number;
  taxAmount: number;
  taxedTotal: number;
  /** 目标价口径汇总（仅参考） */
  bomTargetSubtotalUntaxed: number;
  /** 整车重量与低压总功耗 */
  totalWeightKg: number;
  totalPowerW: number;
  /** 统计计数 */
  activeLineCount: number;
  pendingLineCount: number;
  cancelledLineCount: number;
  /** 子系统汇总（按成本降序） */
  subsystemBreakdown: BomSubsystemBreakdown[];
  /** 行级计算结果 */
  lines: BomLineComputed[];
}

export type RoundDiffCategory =
  | 'unchanged'
  | 'price_changed'
  | 'qty_changed'
  | 'price_and_qty_changed'
  | 'added'
  | 'cancelled'
  | 'status_changed';

export interface RoundLineDiff {
  canonicalKey: string;
  subsystem: string;
  name: string;
  spec?: string;
  category: RoundDiffCategory;
  baseQty: number;
  targetQty: number;
  baseUnitUntaxed: number | null;
  targetUnitUntaxed: number | null;
  baseSubtotalUntaxed: number;
  targetSubtotalUntaxed: number;
  /** 价差（不含税） */
  priceVarianceUntaxed: number;
  /** 量差（不含税） */
  qtyVarianceUntaxed: number;
  /** 新增额（不含税） */
  addedAmountUntaxed: number;
  /** 取消额（不含税，正数表示减去的金额） */
  cancelledAmountUntaxed: number;
  /** 总变化（不含税 = targetSubtotal - baseSubtotal） */
  totalDeltaUntaxed: number;
}

export interface RoundComparisonResult {
  mode: 'itemized_vs_itemized' | 'lump_sum_fallback';
  baseRoundId: string;
  baseRoundName: string;
  targetRoundId: string;
  targetRoundName: string;
  baseBridge: BomCostBridgeResult;
  targetBridge: BomCostBridgeResult;
  /** ΔtaxedTotal = targetBridge.taxedTotal - baseBridge.taxedTotal */
  deltaTaxedTotal: number;
  /** ΔuntaxedTotal = targetBridge.untaxedTotal - baseBridge.untaxedTotal */
  deltaUntaxedTotal: number;
  /** 六项精确守恒分解（itemized_vs_itemized 时恒等式严格成立） */
  priceVariance: number;
  qtyVariance: number;
  addedAmount: number;
  cancelledAmount: number;
  bridgeAndProfitDelta: number;
  taxDelta: number;
  /** 守恒残差校验（理想为 0） */
  reconciliationResidual: number;
  lineDiffs: RoundLineDiff[];
}

export interface WhatIfEvaluationResult {
  baseBridge: BomCostBridgeResult;
  simulatedBridge: BomCostBridgeResult;
  /** 模拟轮次副本（可直接另存为新轮次） */
  simulatedRound: BomQuoteRound;
  /** 含税降本额（base - simulated，正数表示省钱） */
  savingsTaxed: number;
  /** 不含税降本额（base - simulated，正数表示省钱） */
  savingsUntaxed: number;
  /** 降幅百分比 */
  savingsPercent: number;
  /** 警告提示（如孤儿动作、被互斥覆盖、子系统重复降本提醒、封底提醒） */
  warnings: string[];
  /** 实际生效的动作 ID 集合 */
  effectiveActionIds: string[];
}

// ============================================================================
// Excel 导入引擎契约
// ============================================================================

export type ExcelSheetRole = 'bom_detail' | 'target_price' | 'price_negotiation' | 'unknown';

export interface ExcelColumnMapping {
  subsystemCol: number | null;
  nameCol: number | null;
  specCol: number | null;
  supplierCol: number | null;
  partTypeCol: number | null;
  quantityCol: number | null;
  unitCol: number | null;
  unitQuoteCol: number | null;
  subtotalQuoteCol: number | null;
  unitTargetCol: number | null;
  weightCol: number | null;
  powerCol: number | null;
  remarkCol: number | null;
}

export interface ExcelParsedSheet {
  sheetName: string;
  role: ExcelSheetRole;
  headerRowIndex: number;
  headers: string[];
  mapping: ExcelColumnMapping;
  items: BomLineItem[];
  /** 从「价格沟通」或摘要表解析出的轮次候选（如含税总价/历史谈判记录） */
  negotiationRounds: Array<{
    name: string;
    date?: string;
    lumpSumTaxed?: number;
    note?: string;
  }>;
  /** 提示与告警（如公式缓存缺失、打包合并单元格组数、跳过的空行） */
  warnings: string[];
  /** 合并单元格识别出的打包组数 */
  mergedPackageGroupCount: number;
  /** 公式缓存为空回退待核价的行数 */
  formulaMissingCount: number;
  /** 总读取非空有效行数 */
  validRowCount: number;
}

export interface ExcelWorkbookParseResult {
  fileName: string;
  sheets: ExcelParsedSheet[];
  recommendedBomSheet: string | null;
  recommendedTargetSheet: string | null;
  recommendedNegotiationSheet: string | null;
  /** 目标价表按规范名提取的映射（可选用于合并补全 BOM 明细的目标价） */
  targetPriceLookup: Record<string, number>;
}
