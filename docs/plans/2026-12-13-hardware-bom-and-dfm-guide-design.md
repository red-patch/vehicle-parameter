# 整车硬件产品工作台扩展设计方案：通用「整车 BOM」与「结构工艺」指南

- **状态**：EGM 5 轮收敛定稿（Round 4–5 连续 2 轮三路全员 CLEAN，已合入全部修复与编码备忘）
- **日期**：2026-12-13
- **适用角色**：L4 无人车硬件产品经理（方案层 / 评审层 / 成本决策层）
- **设计基准**：对齐曜蓝 Obsidian Blue v4.2 一体化桌面工作台骨架、`npm run check` 六道门禁、`uiConsistency.test.ts`（R1–R22）护栏及菜单悬停解惑规范

---

## 1. 背景与目标边界

当前桌面工作台已包含 3 个业务分组共 10 个核心模块（**参数与资产**：`车型资产`、`参数对比`、`智能填报`、`数据体检`；**合规资料**：`公告中心`、`法规标准`；**设计与仿真**：`整车设计`、`动力制动`、`电池续航`、`转弯半径`）及侧栏底部 `字段与规则`。但在从**概念参数走向工程落地与量产控本**之间仍存在两处高频断层：

1. **成本与商务议价靠手工 Excel 硬扛**：以真实项目 `P01项目BOM整理.xlsx` 为例，硬件 PM 需同时管理 70+ 行单车 BOM 明细（含多列纵向合并打包报价、无表头尾列备注、空缓存公式列）、4 轮三方报价沟通（含整包锁价轮次）、整车成本桥（BOM + 制造辅料 + 利润 + 三包仓储 → 不含税/含税）、取消件与上量降本 What-if 测算，手工维护极易算错口径。
2. **非结构背景 PM 缺乏直观的安装结构与工艺决策工具**：传感器集成支架、外壳开模、紧固件选型（防松/防电偶腐蚀/防咬死/防水）及毫米波雷达透波罩设计涉及大量隐性工程常识，PM 既难以在评审会上快速识别结构隐患，也难以判断供应商报价是否虚高。

### 产品定位与明确非目标
- **做什么（决策 / 评审 / 方案层）**：
  - 通用化的单车 BOM 成本核算、超支定位、多轮报价追踪、降本沙盘与无损 JSON 备份；
  - 面向 PM 的集成安装结构 SVG 示意图、含模具寿命与排期门控的全口径开模 ROI 决策器、紧固件/密封/透波防错规则引擎与团队白名单沉淀。
- **不做什么（避免过度设计）**：
  - 不做 ERP/PLM 级物料审批流、采购下单或库存管理；
  - 不做结构工程师级有限元/CAE 强度校核、注塑模具模流分析或详图公差标注。

---

## 2. 两期路线图、导航架构与跨模块联动

采取 **「Phase 1 高频刚需打底 → Phase 2 工艺指南闭环」** 的分期交付策略，架构上两模块完全解耦，交互上双向打通：

```text
                ┌──────────────────────────┐
                │   Phase 1：整车 BOM      │
                │  成本桥 · 超支 · 轮次 · 沙盘 │
                └──────┬──────────┬────────┘
                       │          │▲
 可选重量/连续功耗同步  │          ││ 支架/外壳「工艺评估」跳转
 （带覆盖率守卫弹窗）   │          ││ + ROI 结论一键回写 What-if
                       ▼          ▼│
     ┌─────────────────────┐    ┌───────────────────────────┐
     │ 动力制动 / 电池续航  │    │   Phase 2：结构工艺        │
     │ (整备质量 / 低压列表)│    │ 安装图谱 · 开模ROI · 白名单 │
     └─────────────────────┘    └───────────────────────────┘
```

### 2.1 主导航、保活挂载与全局搜索接入
- **导航分组（`src/components/Layout/MainLayout.tsx`）**：新增第 4 个业务分组 `engineering`（分组名：`工程与成本`），置入：
  - Phase 1：`key: 'bom'`，文案 `整车 BOM`（视觉 4 字宽），Tooltip：`单车成本桥、多轮报价对比与降本沙盘`（17 字，≤20 汉字，`mouseEnterDelay={0.5}`，折叠侧栏 `0.1`），图标 `AccountBookOutlined`。
  - Phase 2：`key: 'process'`，文案 `结构工艺`（4 汉字），Tooltip：`安装结构图谱、开模成本测算与标准件库`（18 字，≤20 汉字），图标 `ToolOutlined`。
- **懒加载与保活（`src/App.tsx`）**：两模块均通过 `React.lazy` 引入并纳入 `mountedTopTabs` + `display:none` 保活，外层包裹 `ModuleActiveContext.Provider` 透传 `active` 可见态（限制快捷键与图表重算仅在可见时激活）。
- **全局搜索（`⌘K`）注册**：在 `GlobalSearchModal` 注册两模块及其子视图入口与中英文别名（`BOM`、`成本`、`报价`、`降本`、`开模`、`支架`、`紧固件`、`防松`、`透波`）。
- **Phase 1 独立上线单一门控**：以显式布尔类型导出常量 `export const ENABLE_PROCESS_GUIDE: boolean = false`（位于 `src/constants/featureFlags.ts`，避免字面量类型收窄触发 ESLint `no-constant-condition` / `no-constant-binary-expression`）作为单一真相源，统一门控 `MainLayout.tsx` 菜单项过滤、`GlobalSearchModal.tsx` 词条过滤、`App.tsx` 的 `pendingProcessGuideTransfer` 响应与 BOM 行内「工艺评估」按钮显隐；条件过滤通过数组 `.filter()` 实现，避免死分支/未使用导入触发 `noUnusedLocals`。

---

## 3. Phase 1 详细设计：通用「整车 BOM」成本与降本驾驶舱

### 3.1 通用数据模型与财务核算契约

**核心口径铁律（Single Source of Truth）**：
1. **统一不含税存储 + 高精度单价**：
   - 所有 `BomLineItem` 单价、`packageTotal*` 与 `BomCostBridge` 费用项在内部均严格存储**不含税金额（Untaxed）**；若源 Excel 为含税报价，导入校准时勾选「源表含税」并按 `rawPrice / (1 + sourceTaxRate)` 归一化存储。
   - **例外声明**：`BomQuoteRound` 在 `mode === 'lump_sum'`（如三方商务锁价 38,800 元）下允许以 `lumpSumTaxed` 作为商务锚点存储，同时按 `lumpSumUntaxed = round2(lumpSumTaxed / (1 + bridgeSnapshot.taxRate))` 派生不含税总价。
   - **精度契约**：内部 `unit*PriceUntaxed` 保留完整双精度浮点（避免含税反算单价提前 `round2` 产生单行 ¥0.05 误差击穿 `≤ 0.01 元` 验收线）；行小计、成本桥各分步节点及 UI 展示执行对称缩放舍入 `round2(x) = { const r = Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100; return Object.is(r, -0) ? 0 : r; }`（消除大额金额下 `Number.EPSILON` 失效、负数向 `+∞` 舍入不对称及 `-0`）。
   - **输入边界**：`qty >= 0`（最多 2 位小数）；`price >= 0` 或 `null`；`manufacturingAndConsumables >= 0`、`otherOverhead >= 0`；`taxRate ∈ [0, 1]`（默认 `0.13`，整车销项开票税率）、`sourceTaxRate ∈ [0, 1]`；`profit.mode === 'fixed'` 时 `profit.value >= 0`，`profit.mode === 'percent'` 时 `profit.value ∈ [0, 1]`（如 `0.08` 表示 8%）；`volumeDiscount.discountPercent ∈ [0, 100]`（如 `8` 表示降价 8%）。
2. **三态与打包组状态机（严格区分价格 vs 物理量）**：
   - `status` 为单一真值源：`cancelled` 项对当前报价、目标总价、重量、功耗的贡献强制为 `0`（原 `qty` 与 `unitTargetPriceUntaxed` 可保留供“取消降本归因”）。
   - **空报价自动归类**：任何非 `cancelled` 行若其对应报价字段为 `null`（`unit` 行的 `unitQuotedPriceUntaxed` 或 `package_master` 的 `packageTotalQuotedUntaxed`），在导入或表单保存时**自动归类为 `pending_verify`**；若历史 JSON 中强行存在 `active` 且报价为 `null` 的脏数据，运行时视同 `pending_verify` 计价并纳入待核实风险敞口，杜绝 0 元漏算伪绿灯。
   - `pending_verify` 项：有报价则按报价计入；报价为 `null` 时按 `pendingPricingPolicy: 'estimate_by_target' | 'zero'` 计入（默认 `'estimate_by_target'`），且 KPI 必须显式标注「含 N 项待核实 / 风险敞口 ¥X」，存在未报价待核实项时禁止纯绿灯达标态。
   - **打包组状态机（`pricingMode`，方案 A：真实物理首行）**：
     - 语义约定：**`package_master` 始终为真实物理零件**（与 Excel 合并首行 `s.r` 严格一致），仅在价格维度承担整包锚点；重量、连续功耗、覆盖率以及成员目标价回退均统一累加**同组所有有效 `package_master` + 所有有效 `package_member`**。
     - `'unit'` 行：报价小计 = `round2(qty * unitQuotedPriceUntaxed)`；
     - `'package_master'` 行：整组报价仅在此行按 `packageTotalQuotedUntaxed` 计入一次；若 `status === 'pending_verify'` 且 `packageTotalQuotedUntaxed === null`：**仅当 `pendingPricingPolicy === 'estimate_by_target'`** 依次回退 `packageTotalTargetUntaxed` → 同组有效行（含 `package_master` 与 `package_member`）的 `unitTargetPriceUntaxed * qty` 之和 → `0`；**当 `pendingPricingPolicy === 'zero'` 时直接计为 `0`**；
     - `'package_member'` 行：**仅价格贡献强制为 `0`**（物理量与目标价回退正常参与）；
     - **联动变更规则**：删除或将 `package_master` 设为 `cancelled` 时，弹窗二选一：「级联删除/取消整包（含同组全部 `package_member`）」或「仅删除/取消当前首行，并将同组首个有效 `package_member` 自动提升为新 `package_master`（继承原整包价并挂『打包价可能已失效』黄标警告）」（若同组已不存在有效非 `cancelled` `package_member`，则隐藏/禁用「提升成员」选项，直接执行常规删除/取消）；取消任意 `package_member` 时，对 `package_master` 挂出非阻断「打包价可能已失效」黄标警告，并支持一键「拆包为独立单件行」。
3. **整车成本桥公式**：
   - `bomSubtotalUntaxed = round2(sum(有效 unit 行小计 + 有效 package_master 整包价))`
   - `baseBeforeProfit = round2(bomSubtotalUntaxed + manufacturingAndConsumables + otherOverhead + (preProfitAdjustmentUntaxed ?? 0))`
   - `profitAmount = profit.mode === 'fixed' ? round2(profit.value) : round2(Math.max(0, baseBeforeProfit) * profit.value)`（避免极端负向 `preProfitAdjustmentUntaxed` 产生负比例利润）
   - `untaxedTotal = round2(Math.max(0, baseBeforeProfit + profitAmount + (postProfitAdjustmentUntaxed ?? 0)))`（触发 `0` 下限钳位时显式告警）
   - `taxAmount = round2(untaxedTotal * taxRate)`
   - `taxedTotal = round2(untaxedTotal + taxAmount)`
   - **未分解目标缺口（Target Gap）**：`bomTargetSubtotalUntaxed` 剔除 `cancelled` 项（仅累加有效行目标小计；打包组优先 `packageTotalTargetUntaxed`，为空时累加同组有效 `package_master` + `package_member` 目标小计）；`targetBaseBeforeProfit = round2(bomTargetSubtotalUntaxed + manufacturingAndConsumables + otherOverhead)`；`targetProfitAmount = profit.mode === 'fixed' ? round2(profit.value) : round2(targetBaseBeforeProfit * profit.value)`；`decomposedTargetTaxed = round2((targetBaseBeforeProfit + targetProfitAmount) * (1 + taxRate))`；缺口 = `round2(decomposedTargetTaxed - ultimateTargetTaxed)`。若存在未设目标价的有效行，在缺口旁标注「含 N 项未设目标价（缺口不完整）」。
   - **成本达成率与红线校验**：`attainmentPct = (taxedTotal > 0 && ultimateTargetTaxed > 0) ? round2((ultimateTargetTaxed / taxedTotal) * 100) : null`（超支 `< 100%`；`> 100%` 原值展示并附「优于目标」徽标）；表单保存时校验 `ultimateTargetTaxed <= lockedCapTaxed`（违背时展示非阻断警告并允许修正），当 `taxedTotal > lockedCapTaxed` 时 KPI 触发红色超限警戒态。
4. **What-if 确定性求值管线（7 步顺序）**：
   1. 过滤 `enabled && !isOrphaned`（若 `override_item` 目标行被删除或 `status === 'cancelled'`，自动标记 `orphaned`、强制禁用且贡献 0，允许重绑或删除）；同 `mutexGroup` 与同 `targetItemId` 实行单选自动互斥切换（持久化水合或 JSON 导入若出现多条冲突 `enabled: true`，按数组顺序**确定性仅保留最后一条 `enabled`**，前序自动置 `false` 并非阻断提示）；禁止对 `package_member` 施加价格覆写。
   2. 应用 `override_item`（支持单件 `overrideUnitPriceUntaxed` / `overrideQty` / `overrideStatus` 及打包组主行 `overridePackageTotalUntaxed`；`overrideStatus` 语义边界限定为 `active / pending_verify → cancelled` 模拟取消降本，不支持在沙盘中复活已取消行）。
   3. 应用 `volume_discount`（已被 `override_item` 修改价格的行默认不叠乘折扣；多条作用于同一行的折扣按连乘 `(1 - d1 / 100) * (1 - d2 / 100)` 计算，`discountPercent ∈ [0, 100]`）。
   4. 行级金额下限钳位为 `0`，汇总得模拟 `bomSubtotalUntaxed`。
   5. 应用 `bridge_override`（合并 `bridgePatch` 到制造辅料/其他/利润规则）。
   6. 应用 `delta_total`（多条启用的 `delta_total` 不构成互斥冲突，按 `applyBeforeProfit` 分组求和后累加至基线 `(base ?? 0) + sum(deltas)`：默认作用于 `untaxedTotal` 利润后层累加至 `postProfitAdjustmentUntaxed` 且不联动比例利润；若 `applyBeforeProfit: true` 则作用于 `baseBeforeProfit` 层累加至 `preProfitAdjustmentUntaxed`；当某子系统同时启用 `override_item` 与同 `linkedSubsystem` 的 `delta_total` 时，展示非阻断黄色「可能重复扣减」提示）。
   7. 整车不含税总价下限钳位为 `0`（触发时显式告警），再计算 `taxAmount` 与 `taxedTotal`。
   - **「另存为新轮次」对账闭合**：若当前启用的假设仅含 `override_item` / `volume_discount` / `bridge_override`，直接固化为 `mode: 'itemized'` 新轮次；若包含 `delta_total`，弹窗二选一：「保存为 `lump_sum` 整包轮次」或「将 `applyBeforeProfit: true` 固化至 `bridgeSnapshot.preProfitAdjustmentUntaxed`、默认利润后层固化至 `bridgeSnapshot.postProfitAdjustmentUntaxed`，保持 `itemized` 账实闭合（不插入负价 BOM 行，严守 `BomLineItem.price >= 0` 契约）」。

```ts
export type BomSubsystem =
  | 'powertrain' | 'chassis' | 'perception' | 'harness'
  | 'body' | 'bracket' | 'standard' | 'other';
export type BomPartType = 'dedicated' | 'borrowed' | 'standard' | 'outsourced';
export type BomItemStatus = 'active' | 'cancelled' | 'pending_verify';
export type BomPricingMode = 'unit' | 'package_master' | 'package_member';

export interface BomLineItem {
  id: string;
  seqNo?: string;
  partNo: string;
  name: string;
  subsystem: BomSubsystem;
  partType: BomPartType;
  status: BomItemStatus;
  qty: number;
  pricingMode: BomPricingMode;
  packageGroupId?: string;
  unitTargetPriceUntaxed: number | null;
  unitQuotedPriceUntaxed: number | null;
  packageTotalTargetUntaxed?: number | null;
  packageTotalQuotedUntaxed?: number | null;
  supplier?: string;
  note?: string;
  unitWeightKg?: number | null;
  unitAvgPowerW?: number | null;            // 典型连续平均功耗（W）
  linkedProcessHint?: {
    sceneId?: string;
    partRole?: 'enclosure' | 'bracket' | 'radome' | 'waterproof_box';
  };
}

export interface BomProfitRule {
  mode: 'fixed' | 'percent';                // fixed 时 value >= 0；percent 时 value ∈ [0, 1]
  value: number;
}

export interface BomCostBridge {
  manufacturingAndConsumables: number;
  profit: BomProfitRule;
  otherOverhead: number;
  preProfitAdjustmentUntaxed?: number;      // 可正可负，用于固化利润前层 delta_total 调价（默认 0）
  postProfitAdjustmentUntaxed?: number;     // 可正可负，用于固化利润后层 delta_total 调价（默认 0）
  taxRate: number;                          // 默认 0.13，∈ [0, 1]
  ultimateTargetTaxed: number;
  lockedCapTaxed: number;
  scopeNote: string;
  pendingPricingPolicy: 'estimate_by_target' | 'zero';
}

export interface BomRoundItemSnapshot {
  partNo: string;
  name: string;
  subsystem: BomSubsystem;
  partType: BomPartType;
  status: BomItemStatus;
  qty: number;
  pricingMode: BomPricingMode;
  packageGroupId?: string;
  unitTargetPriceUntaxed: number | null;
  unitQuotedPriceUntaxed: number | null;
  packageTotalTargetUntaxed?: number | null;
  packageTotalQuotedUntaxed?: number | null;
}

export interface BomQuoteRound {
  id: string;
  label: string;
  date: string;
  summaryNote: string;                      // 仅 label/summaryNote 可编辑，其余严格只读
  mode: 'itemized' | 'lump_sum';
  lumpSumTaxed?: number;                    // 仅 lump_sum 商务锚点有效
  bridgeSnapshot: BomCostBridge;
  itemSnapshots: Record<string, BomRoundItemSnapshot>;
}

export interface BomWhatIfAssumption {
  id: string;
  title: string;
  enabled: boolean;
  mode: 'delta_total' | 'override_item' | 'bridge_override' | 'volume_discount';
  mutexGroup?: string;
  linkedSubsystem?: BomSubsystem;
  deltaUntaxed?: number;
  applyBeforeProfit?: boolean;              // 默认 false（利润后扣减）
  targetItemId?: string;
  overrideUnitPriceUntaxed?: number | null;
  overridePackageTotalUntaxed?: number | null;
  overrideQty?: number;
  overrideStatus?: BomItemStatus;
  bridgePatch?: Partial<Pick<BomCostBridge, 'manufacturingAndConsumables' | 'otherOverhead' | 'profit'>>;
  volumeDiscount?: {
    targetSubsystems: BomSubsystem[];
    discountPercent: number;                // 0~100，如 8 表示降价 8%
    volumeNote: string;
  };
}

export interface BomProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  items: BomLineItem[];
  bridge: BomCostBridge;
  rounds: BomQuoteRound[];
  whatIfAssumptions: BomWhatIfAssumption[];
}

export interface BomWorkspaceStorage {
  schemaVersion: 1;
  payloadType?: 'vpw-bom-workspace';
  activeProjectId: string | null;
  projects: BomProject[];
}
```

### 3.2 智能 Excel 导入器（真实非规范表格适配）
- **多 Sheet 自动路由**：扫描全部工作表，优先自动选中名称含 `BOM`/`清单` 或表头命中率最高的工作表作为默认明细页（如 `BOM清单（1204）`）；将含 `价格沟通`/`报价沟通` 的 Sheet 归类为 `lump_sum` 快捷录入候选；其余辅助表（如 `目标价`）默认跳过并在导入摘要中提示「已忽略工作表」，同时允许用户手动切换任意 Sheet。
- **五步解析流水线（`engine/bomExcelImporter.ts`）**：
  1. **表头行探测**：使用 `XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, range: 0 })`（保证数组行索引与 `ws['!merges']` 的 0-based 绝对行号零偏移对齐，兼容首行全空的外部表）扫描前 10 行，按核心词密度定位真实表头行（跳过 R1 合并标题行 `A1:J1`）。
  2. **三级列头匹配 + 无表头尾列嗅探**：精确同义词 → 互斥关键词（区分「零部件/分解/单价」与「单车/总计/成本」）→ `fuse.js` 兜底；嗅探表头右侧所有非空无表头列（如 K 列）默认映射为 `note`；`备注/状态`（如 E 列 `WGX/专用件`）映射为 `partType` + 状态检测源。
  3. **多列纵向合并打包组识别**：扫描 `ws['!merges']`，将跨行合并区间（`e.r > s.r`）按行范围 `[s.r, e.r]` 聚合，**同步收集所有映射到价格/小计/差额列（如 `H50:H67`、`I50:I67`、`J50:J67`）的首行值**作为打包组级属性：首行（真实物理件）设为 `package_master`（写入 `packageTotalQuotedUntaxed`），成员行设为 `package_member` 并绑定同一 `packageGroupId`，成员行**跳过单行金额重算**，严禁向下复制单价或重复累加。
  4. **公式列与脏数据清洗**：扫描数据行时显式跳过所有有效列均为空/`null` 的全空尾行（如 `R206` 尾部空行不进入校验也不生成空条目）；抽取公共金额读格函数覆盖 `unit` 单价列与 `package_master` 合并金额列——若源单元格 `v == null && ws[addr]?.f`（未缓存公式），统一发出导入警告并自动归类 `pending_verify`，严禁静默落为 `0`；非打包行派生小计列忽略公式缓存由基础输入列重算；剥离货币符号与千分位；默认勾选排除「合计/小计/总计/税额」行；拦截 `#REF!`/`#N/A` 与负数并标红。
  5. **导入前校准弹窗**：强制确认「源表是否含税 + 源税率」；支持新建项目或追加轮次（三级跨轮对齐：`partNo` → `subsystem + normalizedName` → 人工关联，提供同步更新台账 vs 仅存档开关）。

### 3.3 页面骨架与 4 个子视图（曜蓝一体风格）
- **空态与顶栏**：0 项目空态提供「导入 Excel / CSV」「加载脱敏 L4 示例」「从空白新建」；44px 贴边顶栏含项目切换+JSON 备份恢复、含税/不含税切换、保存快照、同步至动力/续航、`ExportActionButton`。
- **5 格 KPI 带**：`整车当前总价`（含红线超限警戒）、`距终极目标差额`（含达成率与待核实敞口提示）、`纯 BOM 零件成本`（有效/取消/待核实+打包组数）、`最大超支子系统`、`已录入重量 / 连续功耗`（覆盖率）。
- **4 个下划线子视图**：
  1. **成本总览与成本桥**：SVG 瀑布图（含 `lockedCapTaxed` 红线、`ultimateTargetTaxed` 绿线、`scopeNote` 与「未分解目标缺口」）+ TOP 10 超支帕累托 + 子系统汇总表。
  2. **BOM 明细台账**：`ListToolbar` + `SearchInput` + `FacetChips`（单选必传 `clearable`）+ `DataTable`（无 `bordered`、无 `virtual`、`pagePagination()`）+ 显示重量与连续功耗列开关 + 行内编辑 + `ENABLE_PROCESS_GUIDE` 门控的「工艺评估」入口。
  3. **多轮报价对比**：左侧只读轮次时间线（支持 `itemized` 与 `lump_sum`）；
     - **`itemized vs itemized`**：顶部展示精确恒等式变动桥 $\Delta\text{taxedTotal} = \text{价差} + \text{量差} + \text{新增} - \text{取消} + \Delta\text{桥费与利润} + \Delta\text{税额}$（固定约定：`价差 = (P2 - P1) * Q2`、`量差 = (Q2 - Q1) * P1`、`package_master` 变动全额归入价差、`Δ桥费与利润` 涵盖制造辅料、其他费用、`preProfitAdjustmentUntaxed`、`ΔprofitAmount`、`postProfitAdjustmentUntaxed` 及极端触发 `0` 下限钳位时的补偿量 `clampOffset = untaxedTotal - (baseBeforeProfit + profitAmount + postProfitAdjustmentUntaxed)`，并在界面透传钳位告警标记），下方明细表严格区分 `absent` 与 `0`。
     - **任一侧为 `lump_sum`**：自动降级为含税/不含税总价单步差额对比，隐藏逐项 diff 表并提示「整包锁价轮次不支持逐项对比」。
  4. **What-if 降本沙盘**：严格按 §3.1 7 步管线实时推演，支持 4 类假设与「另存为新轮次」。

### 3.4 持久化与跨端文件 I/O
- **持久化（`useBomStore.ts`）**：统一使用 `schemaVersion: 1`（Zustand `persist` key `vpw:bom:workspace:v1` + `migrate` 骨架）；自定义 storage 写入层 `try/catch` 捕获 `QuotaExceededError`，捕获后**保留内存态不丢失当前编辑**，弹出警告引导用户立即导出 JSON 备份并清理历史项目；严禁缓存 Excel 原始二进制。
- **JSON 全量备份/恢复安全校验**：导出的 JSON 携带 `payloadType: 'vpw-bom-workspace'` 与 `schemaVersion: 1`；导入时严格校验 `payloadType`（拦截误导白名单 JSON）、拒绝 `schemaVersion > 1` 高版本、校验 `NaN`/`Infinity`、`discountPercent ∈ [0, 100]` 与悬空 `activeProjectId`；**负值校验仅作用于非负字段**（`qty`、单价/整包价、制造辅料、其他费用、固定利润额、目标/红线价、税率），允许为负的符号型调价字段（`preProfitAdjustmentUntaxed`、`postProfitAdjustmentUntaxed`、`deltaUntaxed`）仅校验 `Number.isFinite`；校验失败原子回滚不破坏当前数据，覆盖现有工作区前弹窗二次确认。
- **Tauri / 浏览器双端适配**：文件 I/O 封装层统一通过 `@tauri-apps/api/core` 的 `isTauri()` 分支，并在 Tauri 分支按需动态导入 `@tauri-apps/plugin-dialog`（`save`）与 `@tauri-apps/plugin-fs`（`writeTextFile`），浏览器与 Vitest 环境自动降级 `Blob` 下载不依赖 Tauri IPC；导入走本地 `ArrayBuffer` 解析并实测 Tauri 拖拽。

### 3.5 跨模块联动桥（Consume-Once 契约）
所有 `pending*Transfer` 均在目标模块完成消费（或用户关闭确认弹窗）后立即置 `null`（consume-once，不持久化），避免切页重复弹窗：
1. **BOM → 动力制动（`DynamicsSelection`）**：复用 `pendingDynamicsTransfer`（`{ physics: { curbWeightKg }, sourceLabel: '整车 BOM', importedFieldLabels: ['整备质量'] }`）。因 `package_master` 始终为真实物理首行，重量汇总与覆盖率分母统一**排除 `cancelled` 后累加所有有效 `unit`、`package_master`、`package_member` 行**；覆盖率 `0%` 禁用，`< 80%` 弹窗高亮警示。
2. **BOM → 电池续航（`BatteryRangeLab`）**：新增 `BatteryTransferPayload` 与 `pendingBatteryTransfer`（`App.tsx` 自动切页至 `battery`）。过滤条件为 `status !== 'cancelled' && qty > 0 && (unitAvgPowerW ?? 0) > 0`（同上对所有有效 `unit`/`package_master`/`package_member` 物理行一视同仁累加）。在 `BatteryRangeLab.tsx` 新增纯函数适配器 `mapBomLvDevicesToLab(items): LvDevice[]`：
   - 稳定 `id: "bom-${item.itemId}"`、`qty > 1` 合并单条（`name: "${item.name} ×${item.qty}"`、`powerW: round2(item.unitAvgPowerW * item.qty)`）、`dutyCycle: 1`、`enabled: true`（补齐 `DynamicsSelection/types.ts` 中 `LvDevice` 全部必填字段）；
   - 消费时弹窗二选一：「追加/更新 BOM 来源项」（固定以 `!device.id.startsWith('bom-')` 过滤 `existingNonBom`，执行 `replaceLvDevicesAtomic([...existingNonBom, ...mapped])`）或「替换全部低压设备」（`replaceLvDevicesAtomic(mapped)`）。
3. **BOM ↔ 结构工艺（Phase 2）**：新增 `ProcessGuideTransferPayload`（`pendingProcessGuideTransfer`），携带 `{ sourceProjectId, sourceItemId, partName, subsystem, qtyPerVehicle, pricingMode, benchmarkQuotedPriceUntaxed, sceneId?, partRole? }`；Phase 2 回写时校验 `sourceProjectId` 与 `sourceItemId` 存在性：**仅允许 `pricingMode === 'unit'` 的源行直接回写 `override_item.overrideUnitPriceUntaxed`**；若源行为 `package_master` 或 `package_member`，禁止单价直写并引导改写为 `delta_total`（按 `(unitTotalCost(N) - 单件基准价) * qtyPerVehicle` 折算未税差额；若 `benchmarkQuotedPriceUntaxed == null`，弹窗强制要求手动输入「单件估算基准价」（可预填 `unitTargetPriceUntaxed`），未填则禁用生成按钮防止 `null` 隐式转 `0`）或提示先在 BOM 台账拆包后再绑定单行；独立进入无来源物料时允许选择目标 `unit` 行或回退写入 `delta_total`。

---

## 4. Phase 2 详细设计：「结构工艺」集成安装图谱与标准件优选库

### 4.1 视图 ①：L4 典型集成安装结构图谱
预置 6 类场景：车顶主激光雷达/组合感知吊舱、车身补盲雷达/相机支架、底盘域控/高压盒舱内安装（含 ePTFE 防水透气阀）、户外线束过孔与 IP67 防水密封（含 O 型圈 25%–35% 压缩率与防压溃限位柱）、外壳与结构件 4 种典型安装连接对比（含大罩壳与金属骨架热膨胀 CTE 腰型孔）、快拆检修舱门与锁止结构（标注禁用不可复用尼龙锁母）。

```ts
export interface MountingGuideScene {
  id: string;
  title: string;
  category: 'sensor' | 'power_ecu' | 'sealing' | 'enclosure';
  principles: [string, string, string];
  recommendedMaterials: string[];
  recommendedProcesses: string[];
  typicalFasteners: string[];
  pitfalls: string[];
  reviewQuestions: [string, string, string, string, string];
}
```

### 4.2 视图 ②：材质 × 工艺 × 开模 ROI 决策器
- **全口径生命周期解耦公式（统一不含税口径 + 除零与无模工艺守卫）**：
  $$\text{unitTotalCost}(N) = c_{\text{part}} + c_{\text{post}} + \frac{C_{\text{setup}} \cdot \lceil N / N_{\text{batch}} \rceil}{N} + \frac{C_{\text{mold\_amort}}(N)}{N} + \frac{C_{\text{fixture}} + C_{\text{mod}}}{N}$$
  - **税基对齐契约**：所有费用输入项（$c_{\text{part}}, c_{\text{post}}, C_{\text{setup}}, C_{\text{mold}}, C_{\text{fixture}}, C_{\text{mod}}$）严格为**不含税金额（Untaxed）**，与 `benchmarkQuotedPriceUntaxed` 及 Phase 1 成本桥口径一致；表单旁提供可选的「含税报价一键去税（默认 13%）」换算辅助，杜绝二次计税。
  - 守卫条件：$N \ge 1$，$N_{\text{batch}} \ge 1$（默认单批次 $N_{\text{batch}} = N$，支持用户指定分批拉货批量），复杂度系数 $k_{\text{complex}} \ge 1$（默认 `1`，杜绝 `<= 0` 导致模具摊销归零或为负）；
  - 模具摊销项：无模具工艺（$C_{\text{mold}} === 0$，如 3D 打印/CNC/无模钣金）强制 $C_{\text{mold\_amort}}(N) = 0$，不执行除法杜绝 `0 * Infinity = NaN`；当 $C_{\text{mold}} > 0$ 时，表单与引擎强制校验 $L_{\text{mold}} \ge 1$（未填或 `<= 0` 时报错或按 `ceil = 1` 至少摊销 1 套模具，严禁静默归零），计算 $C_{\text{mold\_amort}}(N) = C_{\text{mold}} \cdot k_{\text{complex}} \cdot \lceil N / L_{\text{mold}} \rceil$（其中 $L_{\text{mold}}$ 明确为单套模具可产出的**总寿命件数 = 模次 × 穴数**）；夹检具费 $C_{\text{fixture}}$ 与改模预备金 $C_{\text{mod}}$ 按全生命周期分摊，不随硅胶翻模次数倍增。
  - 内置 `moldLifeShots`（硅胶复模 `20`、软铝模 `5,000`、P20 钢模 `50,000`、H13/S136 硬模 `300,000`）与 `typicalLeadTimeDays`（3D 打印 3–5d、CNC/钣金 7–15d、吸塑/复模 10–20d、注塑/压铸 35–60d）。
- **产量换算与工程硬约束**：
  - 提供 **「规划整车台数 × 单车用量 (`qtyPerVehicle`) = 零件总产量 $N$」** 联动换算（从 BOM 跳转时自动带入 `qtyPerVehicle`，独立使用默认 `1`），避免多件/车支架的模具摊销虚高数倍。
  - 排期与冻结门控：输入 `deliveryWindowDays` 与 `designMaturity`（`concept` / `frozen_proto` / `mp_frozen`），超期或未冻结时标红警示并降权。
  - **77GHz 毫米波透波硬过滤**：勾选 `radar_transparent` 时强制过滤 `PA66+GF30`、碳纤维及金属材料，仅推荐专用透波级 `ASA` / `PC` / `PBT` / `PP`，输出「推荐半波长整数倍壁厚（$n=1$ 约 `1.1–1.3 mm`，$n=2$ 约 `2.2–2.6 mm`，需按所选材料 $\varepsilon_r$ 复核）、禁碳黑母粒与金属漆、波束区禁设加强筋」。
  - **核价锚点与回写**：展示来自 BOM 的不含税 `benchmarkQuotedPriceUntaxed`，支持一键生成 `BomWhatIfAssumption` 回写 Phase 1（按 §3.5.3 仅 `unit` 行直写单价，打包组行引导改写 `delta_total` 或先拆包）。

```ts
export interface ProcessRoiInput {
  partRole: 'enclosure' | 'bracket' | 'radome' | 'waterproof_box';
  sizeTier: 'small' | 'medium' | 'large';
  vehicleCount: number;                      // 规划整车台数 >= 1
  qtyPerVehicle: number;                     // 单车用量 >= 1（来自 BOM 或默认 1）
  batchSize?: number;                        // 单批拉货批量（默认等于总产量 N）
  deliveryWindowDays: number;
  designMaturity: 'concept' | 'frozen_proto' | 'mp_frozen';
  constraints: Array<'uv' | 'ip67' | 'load_bearing' | 'wide_temp' | 'ul94_v0' | 'radar_transparent'>;
  benchmarkQuotedPriceUntaxed?: number;
}
```

### 4.3 视图 ③：标准件与连接防错库（A + B 结合）
- **A. 确定性防错规则引擎（`engine/fastenerRules.ts`）**：
  1. `vibration === 'chassis_high'`：依据 **DIN 25201 防松准则禁推 DIN 127 普通开口弹垫**，改推楔形防松垫圈（Nord-Lock）/ 施必牢（Spiralock）/ 243 螺纹胶 + 法兰锯齿（对铝材/漆面附加「防啃伤防腐层慎用」提示）/ 全金属锁紧螺母；
  2. `serviceFrequency === 'frequent'` 或高温场景：禁用尼龙自锁螺母与高强度不可拆螺纹胶；
  3. 不锈钢配不锈钢（304+304）：强制触发**冷焊咬死（Galling）警告**与缓解方案；
  4. `loadClass === 'structural'`：强制警示 304/316 不锈钢（A2-70）不可直接替代 8.8/10.9 级达克罗/锌镍镀层碳钢螺栓；
  5. 不锈钢配铝合金户外/盐雾：触发**电偶腐蚀警告**与缓解方案。
- **B. 团队优选白名单（`vpw:process:whitelist:v1`）**：统一采用 `{ schemaVersion: 1, payloadType: 'vpw-process-whitelist', items: StandardPartWhitelistItem[] }` 持久化与迁移骨架，支持 CRUD + JSON 备份/恢复校验。

---

## 5. 工程实现规范与可量化验收标准

### 5.1 目录与改动清单
- **Phase 1 新增**：`src/constants/featureFlags.ts`、`src/components/BomCostLab/`（`types.ts`、`engine/bomEngine.ts`、`engine/bomExcelImporter.ts`、`engine/bomReportBuilder.ts`、`useBomStore.ts`、`BomCostLab.tsx`、4 个子视图、`__tests__/`）。
- **Phase 2 新增**：`src/components/StructureProcessLab/`（`types.ts`、`engine/processRoiEngine.ts`、`engine/fastenerRules.ts`、`data/mountingGuides.ts`、`svg/MountingDiagrams.tsx`、`useWhitelistStore.ts`、`StructureProcessLab.tsx`、3 个子视图、`__tests__/`）。
- **存量修改**：`src/components/Layout/MainLayout.tsx`、`src/App.tsx`、`src/types/moduleBridge.ts`、`src/store/vehicleStore.ts`、`src/components/BatteryRangeLab/BatteryRangeLab.tsx`、`src/components/GlobalSearch/GlobalSearchModal.tsx`。

### 5.2 强制质量门禁
- 最终验收命令统一为 **`npm run check`**（`tokens:check && tokens:hygiene && lint && typecheck && test && build`）。
- **TypeScript 5.9 编译约定**：严格遵守 `tsconfig.app.json`（`strict`、`verbatimModuleSyntax`、`erasableSyntaxOnly`、`noUnusedLocals`、`noUnusedParameters`），所有状态/分类枚举一律采用字符串字面量联合类型或 `as const` 常量对象（禁止 `enum` 与构造参数属性），纯类型导入一律使用 `import type`。
- 严格通过 `src/__tests__/uiConsistency.test.ts` 全部 22 条规则（`SearchInput`、`FacetChips` 单选必传 `clearable`、`ListToolbar`、表格禁 `bordered` 与 `virtual`、分页用 `tablePresets`、实色底用 `bg-brand-fill`、禁 `shadow-sm`、字号 ≥ 11px、`导出 CSV` 带空格、AntD v6 用 `destroyOnHidden`、禁 `alert()` / `primary-*` / 超高 `z-index`）。

### 5.3 可量化验收标准（Acceptance Criteria）
| 验收项 | 量化通过标准 |
|---|---|
| P01 真实 Excel 实测导入 | 自动选中 `BOM清单（1204）`、忽略 `目标价` 并提示；`range: 0` 零偏移识别 R2 表头、将 `H50:H67` / `I50:I67` / `J50:J67` 归为 1 个打包组（成员行跳过重算；公共读格函数对 `unit` 与 `package_master` 未缓存公式发告警不静默归零）、提取无表头 K 列备注、识别取消行与跳过全空尾行/合计行；高精度不含税单价反算后汇总误差 ≤ 0.01 元 |
| 成本桥、多轮与 What-if 单测 | 覆盖 `round2` 负数对称与大额精度、0 行空表、分母为 0、`ultimateTargetTaxed = 0`、极端负向 `preProfitAdjustmentUntaxed` 不产生负比例利润、空报价自动归 `pending_verify`、`pendingPricingPolicy: 'zero'` 同步约束打包主行、含 `pending_verify` 打包组轮次快照往返重算与实时台账总价完全一致、打包组删除二选一（含无有效成员时隐藏提升分支）与真实物理首行累加、`itemized vs itemized` 变动桥恒等式闭合（含 `pre/postProfitAdjustmentUntaxed`）、`lump_sum` 自动降级、What-if 7 步管线与 `discountPercent ∈ [0, 100]`/冲突确定性消解/`orphaned`/0 下限钳位、含负向 `postProfitAdjustmentUntaxed` 轮次的 JSON 导出/导入往返及损坏/错类 JSON 导入原子回滚 |
| 跨模块与双端 I/O 验收 | `DynamicsSelection` 覆盖率 `<80%` 弹窗拦截且不漏算 `package_master`；`BatteryRangeLab` `mapBomLvDevicesToLab` 与 `!device.id.startsWith('bom-')` 过滤通过 TS strict 校验；`pending*Transfer` 消费后归 `null`；CSV 含 UTF-8 BOM + RFC4180 转义；HTML 报告纯函数亮色内联 hex SVG；`isTauri()` 动态导入守卫下 Tauri 2 与浏览器/Vitest 双端通过 |
| Phase 2 引擎单测 | 3D 打印/CNC（`C_mold=0`）无 `NaN`/`Infinity`；`C_mold > 0 && L_mold <= 0` 强校验不静默归零；ROI 未税口径与去税辅助正确；`package_master`/`package_member` 禁单价直写且 `benchmarkQuotedPriceUntaxed == null` 强制校验基准价；硅胶复模在 `N=20→21` 跃升且不倍增 `C_fixture`/`C_mod`；`vehicleCount × qtyPerVehicle` 正确换算总件数；底盘高频绝不返回 DIN 127 普通弹垫；77GHz 透波绝不含 `PA66+GF30`；304+304 必触发咬死警告 |
