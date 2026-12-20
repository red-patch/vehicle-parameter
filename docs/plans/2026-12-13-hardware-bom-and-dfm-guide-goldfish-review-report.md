# EGM Goldfish Review Report — 通用「整车 BOM」与「结构工艺」指南设计方案

- **TargetFile**: `docs/plans/2026-12-13-hardware-bom-and-dfm-guide-design.md`
- **SemanticTarget**: 全文（第 1–5 章：Phase 1 整车 BOM + Phase 2 结构工艺）
- **Reviewers & Standards**:
  - `design_critic` → `feature-spec-standard`
  - `structural` → `feature-spec-standard`
  - `codebase_readiness` → `implementation-readiness-standard`
- **Convergence Rules**: 连续 2 轮 Clean Round（0 Critical / 0 Major）收敛，上限 5 轮。

---

## Round 1（2026-12-13）

- **Round Status**: **NOT CLEAN**（检出 9 项去重 Critical、5 项 Major、1 项 Minor；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1**，全部 15 项修复（`R1-01` ~ `R1-15`）已合入目标文档，主导航采用新增第 4 业务组「工程与成本」。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | `NEEDS_REVISION` | 6 Critical, 3+ Major |
| `structural` | `feature-spec-standard` | `NEEDS_REVISION` | 5 Critical, 5 Major, 2 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | `NEEDS_REVISION` | 3 Critical, 5 Major, 3 Minor |

### 已采纳并修复清单（Applied）
- **Critical（`R1-01` ~ `R1-09`）**：统一不含税存储与成本桥全公式；打包组计价模型与 P01 Excel 非规范解析；价格可空性与三态财务语义；只读完整轮次快照（含 `lump_sum`）；What-if 互斥/双算守卫与上量降本；`pendingBatteryTransfer` 与重量/功耗覆盖率守卫；开模 ROI 分段公式与排期门控；紧固件/77GHz 透波/IP67 透气阀工程防错；`BomProject` / `BomWorkspaceStorage` 与 JSON 备份。
- **Major & Minor（`R1-10` ~ `R1-15`）**：第 4 业务组「工程与成本」与 `App.tsx` 保活/`⌘K`；Phase 2 TS 接口与回写闭环；`npm run check` 与 `uiConsistency.test.ts`（R1–R22）；Tauri/浏览器双端文件 I/O；可量化验收表；现有模块盘点与输入边界。

---

## Round 2（2026-12-13）

- **Round Status**: **NOT CLEAN**（检出 3 项去重 Critical、5 项 Major、1 项 Minor；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 3**（全部采纳 `R2-01` ~ `R2-09` 并直接启动 Round 3 复审）。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | `NEEDS_REVISION` | 2 Critical, 4 Major, 3 Minor |
| `structural` | `feature-spec-standard` | `NEEDS_REVISION` | 3 Critical, 4 Major, 2 Minor（`SA2-03`/`SA2-07` 中部分项系摘要传参信息差，已 Settled） |
| `codebase_readiness` | `implementation-readiness-standard` | `NEEDS_REVISION` | **0 Critical**, 2 Major, 2 Minor |

### 已采纳并修复清单（Applied）
1. **`R2-01` (`DC2-01`) [Critical]**：重构 Phase 2 开模 ROI 公式，按批次摊销 `C_setup`、全生命周期分摊 `C_fixture + C_mod`（不随硅胶翻模倍增）、无模具工艺 `C_mold=0/L_mold=0` 强守卫归 0 防 `NaN`。
2. **`R2-02` (`DC2-02`, `SA2-01`) [Critical]**：锁定 What-if 7 步确定性求值管线，明确 `delta_total` 默认作用于利润后（支持 `applyBeforeProfit`），新增 `overridePackageTotalUntaxed` 并禁写 `package_member`，明确含 `delta_total` 另存为新轮次的对账闭合策略。
3. **`R2-03` (`DC2-05`, `SA2-02`, `CR2-02`) [Critical]**：闭合打包组状态机（价格归零仅限金额、取消主行级联取消子件、取消子件挂黄标、重量/功耗优先累加子件防双算），Excel 解析按行区间聚合 `H/I/J` 三列纵向合并并跳过成员行单行重算。
4. **`R2-04` (`DC2-03`, `SA2-05`) [Major]**：补全多轮变动桥恒等式（固定价量差约定 + 比例利润归入桥费与利润项）及 `lump_sum` 对比自动降级规则。
5. **`R2-05` (`DC2-04`, `SA2-03`) [Major]**：定义 `targetProfitAmount` 与 `profit.value ∈ [0, 1]`；内部 `unit*PriceUntaxed` 保留高精度浮点防击穿 0.01 元误差；显式声明 `lumpSumTaxed` 例外反算规则。
6. **`R2-06` (`CR2-01`, `DC2-09`) [Major]**：补充 `mapBomLvDevicesToLab` 纯函数适配器，明确 `qty > 1` 合并单条与 `LvDevice` 必填字段映射及追加/替换分支。
7. **`R2-07` (`DC2-06`, `SA2-06`) [Major]**：`pendingProcessGuideTransfer` 补传 `qtyPerVehicle` / `sourceProjectId` / `sourceItemId` / `pricingMode`，Phase 2 ROI 增加「整车台数 × 单车用量」换算与回写守卫，全部 `pending*Transfer` 明确 consume-once。
8. **`R2-08` (`SA2-04`) [Major]**：统一 `schemaVersion: 1`、增加 JSON `payloadType` 魔数与脏值回滚校验、细化 `QuotaExceededError` 保内存态引导导出。
9. **`R2-09` (`DC2-07`, `DC2-08`, `SA2-08`, `SA2-09`, `CR2-03`, `CR2-04`) [Minor]**：补 `ultimateTargetTaxed > 0` 达成率守卫、77GHz `n=1/n=2` 半波长壁厚、DIN 25201 / DIN 127 精确表述与法兰锯齿铝材提示、多 Sheet 路由优先级与 `ENABLE_PROCESS_GUIDE` 单一门控。

---

## Round 3（2026-12-13）

- **Round Status**: **NOT CLEAN**（三路全员 **0 Critical**，检出 6 项去重 Major、6 项 Minor；`codebase_readiness` 率先达成 **`CLEAN`**；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 3**（全部采纳 `R3-01` ~ `R3-12` 并直接启动 Round 4 复审）。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | `NEEDS_REVISION` | 0 Critical, 3 Major, 2 Minor |
| `structural` | `feature-spec-standard` | `NEEDS_REVISION` | 0 Critical, 3 Major, 3 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |

### 已采纳并修复清单（Applied）
1. **`R3-01` (`DC3-01`) [Major]**：在 `BomCostBridge` 新增带符号 `preProfitAdjustmentUntaxed` / `postProfitAdjustmentUntaxed`（计入多轮对比 `Δ桥费与利润`），含 `delta_total` 另存 `itemized` 时固化至桥接字段而非插入负价 BOM 行。
2. **`R3-02` (`DC3-02`) [Major]**：采用方案 A 统一 `package_master` 语义为真实物理首行，物理量（重量/功耗/覆盖率）与目标价回退统一累加有效 `package_master` + `package_member`；删除/取消 `package_master` 弹窗二选一级联或次行提升挂黄标。
3. **`R3-03` (`DC3-03`) [Major]**：明确 Phase 2 ROI 全费用输入为不含税口径并附「含税报价一键去税（默认 13%）」辅助；收紧单价直写仅限 `pricingMode === 'unit'`，打包组行引导改写 `delta_total` 或先拆包。
4. **`R3-04` (`SA3-01`) [Major]**：`BomRoundItemSnapshot` 补齐 `packageTotalTargetUntaxed?: number | null`，验收表新增快照往返重算一致性单测。
5. **`R3-05` (`SA3-02`) [Major]**：`package_master` 空报价目标回退严格挂钩 `pendingPricingPolicy === 'estimate_by_target'`，`'zero'` 策略下直接计 `0`。
6. **`R3-06` (`SA3-03`) [Major]**：统一 `volumeDiscount.discountPercent ∈ [0, 100]` 与 `(1 - d1 / 100) * (1 - d2 / 100)`，JSON 导入校验拒绝越界值。
7. **`R3-07` (`DC3-05`, `SA3-05`) [Minor]**：`round2` 改为对称缩放舍入 `Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100` 并归一化 `-0`。
8. **`R3-08` (`DC3-04`) [Minor]**：ROI 公式在 `C_mold > 0` 时强校验 `L_mold >= 1`（或按 `ceil = 1`），严禁静默归零。
9. **`R3-09` (`SA3-04`) [Minor]**：非 `cancelled` 空报价行导入/保存自动归类为 `pending_verify`，历史脏数据运行时按同口径纳入风险敞口。
10. **`R3-10` (`SA3-06`) [Minor]**：What-if 导入/水合冲突按数组顺序保留最后一条 `enabled`；明确 `overrideStatus` 仅限 `active/pending_verify → cancelled`。
11. **`R3-11` (`CR3-01`) [Minor]**：Excel 解析跳过全空尾行（R206）；打包合并金额格为未缓存公式时发告警提示补录，不静默归零。
12. **`R3-12` (`CR3-02`, `CR3-03`) [Minor]**：补充 TS 5.9（`erasableSyntaxOnly`/`verbatimModuleSyntax`）编译约定、固定 `!device.id.startsWith('bom-')` 过滤与 `isTauri()` 动态导入守卫。

---

## Round 4（2026-12-13）

- **Round Status**: **CLEAN**（三路全员 **0 Critical、0 Major**，检出 7 项去重 Minor 精修建议；连续 Clean 轮次 **`1 / 2`**）
- **Decision Gate**: 用户选择 **Option 1**（合入 `R4-01` ~ `R4-07` 全部 7 项 Minor 精修后直接启动 Round 5 终审，确认连续 `2 / 2` Clean 收敛）。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |
| `structural` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 2 Minor |

### 已采纳并修复清单（Applied — 均为 Minor 精修）
1. **`R4-01` (`SA4-01`) [Minor]**：JSON 导入负值校验明确豁免符号型调价字段（`preProfitAdjustmentUntaxed`、`postProfitAdjustmentUntaxed`、`deltaUntaxed` 仅校验 `Number.isFinite`），并补充含负向调价轮次的 JSON 往返单测。
2. **`R4-02` (`DC4-02`, `SA4-03`) [Minor]**：补齐 `profit.mode === 'fixed'` 时 `profit.value >= 0`、`manufacturingAndConsumables >= 0`、`otherOverhead >= 0`、`sourceTaxRate ∈ [0, 1]`；比例利润改用 `Math.max(0, baseBeforeProfit) * profit.value` 防止极端负向调价产生负利润额。
3. **`R4-03` (`DC4-03`) [Minor]**：打包件回写 `delta_total` 且 `benchmarkQuotedPriceUntaxed == null` 时强制要求手动输入「单件估算基准价」（可预填 `unitTargetPriceUntaxed`），未填禁用生成按钮。
4. **`R4-04` (`SA4-02`) [Minor]**：删除/取消 `package_master` 时若同组已无有效 `package_member`，隐藏/禁用「提升成员」选项直接执行常规删除/取消。
5. **`R4-05` (`DC4-01`) [Minor]**：显式注明 $L_{\text{mold}}$ 口径为单套模具可产出的**总寿命件数（模次 × 穴数）**。
6. **`R4-06` (`CR4-01`) [Minor]**：Excel 读取使用 `range: 0` 保证绝对行号零偏移对齐；抽取公共金额读格函数统一覆盖 `unit` 与 `package_master` 未缓存公式告警。
7. **`R4-07` (`CR4-02`) [Minor]**：`ENABLE_PROCESS_GUIDE` 显式标注 `: boolean` 避免字面量类型收窄触发 ESLint 告警。

---

## Round 5（2026-12-13）— 正式收敛（CONVERGED）

- **Round Status**: **CLEAN — CONVERGED**（三路全员 **0 Critical、0 Major**，连续 Clean 轮次 **`2 / 2`**；`codebase_readiness` 达成 **0/0/0 零检出**）
- **Decision Gate**: 用户选择 **Option 1**（落盘终审收敛定稿并直接启动 Phase 1「整车 BOM」编码实现）。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 2 Minor |
| `structural` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 2 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | **`CLEAN`** | **0 Critical, 0 Major, 0 Minor** |

### 已顺手合入的 3 条 Minor 编码备忘（Applied）
1. **`R5-01` (`DC5-02`, `SA5-01`) [Minor]**：多轮对比遇极端 `0` 下限钳位轮次时，将钳位补偿量 `clampOffset = untaxedTotal - (baseBeforeProfit + profitAmount + postProfitAdjustmentUntaxed)` 计入 `Δ桥费与利润` 并透传钳位告警，确保恒等式闭合。
2. **`R5-02` (`SA5-02`) [Minor]**：明确多条启用的 `delta_total` 按 `applyBeforeProfit` 分组求和后累加至基线 `(base ?? 0) + sum(deltas)`，不构成互斥冲突。
3. **`R5-03` (`DC5-01`) [Minor]**：Phase 2 ROI 复杂度系数约束 $k_{\text{complex}} \ge 1$（默认 `1`），杜绝 `<= 0` 导致模具摊销归零或为负。
