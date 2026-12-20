# EGM Goldfish Review Report — 电池选型与工况续航分析设计方案

- **TargetFile**: `docs/plans/2026-12-12-battery-range-selection-design.md`
- **SemanticTarget**: 全文（第 1–5 章）
- **Reviewers & Standards**:
  - `design_critic` → `feature-spec-standard`
  - `structural` → `feature-spec-standard`
  - `implementation_readiness` → `implementation-readiness-standard`
  - `codebase_details` → `implementation-readiness-standard`
- **Convergence Rules**: 连续 2 轮 Clean Round（无未决 Blocker/Major）收敛，上限 5 轮。

---

## Round 1（2026-12-12）

- **Round Status**: **NOT CLEAN**（去重聚合后检出 8 项 Blocker、8 项 Major、4 项 Nit；另有 2 项经核对原文判为 `CONTEST`）
- **Decision Gate**: 用户选择 **Option 1（全部采纳并修订）**，全部 `PROPOSE FIX` 项已合入目标文档，并已完成 3 项代码库实查核验：
  - `DynamicsSelection.tsx` 当前已有 5 个视图（`drive`/`braking`/`feasible`/`inverse`/`matrix`），新视图确认为第 6 个视图 `'battery'`；
  - `useDynamicsSnapshots.ts` 采用 `vpw:dynamics:snapshots:v1`（`schemaVersion: 1`），已内置 FIFO 20 条淘汰与 `QuotaExceededError` 捕获；
  - `低压用电功耗.xlsx` `G2:G35` 共 33 项非空连续功耗（`G17 远光灯*2` 为空），真实逐项加总为 **`781.821 W`**，与 `G36` 完全一致。

### 已采纳并修复清单（Applied）
- **Blocker（P1–P8）**：
  1. `P1 (DC1-4, DC1-2)`：动态修正系数 $k_{\text{dyn,eff}}$ 与爬坡重力势能解耦，补齐 `enableRegen = false` 时 $r_{\text{regen,eff}} = 0$ 门控；
  2. `P2 (DC1-1, DC1-8, ST1-4)`：移除 `0.05 kW` 静默钳位并新增 `net_regenerative` / `zero_power` 状态，补齐六维能耗拆解逐段严格守恒公式；
  3. `P3 (DC1-3, ST1-4, IR1-4)`：补齐 $\bar{v}=0$ 除零保护（$d_i=0, R=0, C_{100}=\text{null}$）与双目标全关/零速里程不可行门控；
  4. `P4 (DC1-5, IR1-4)`：新增无电池底盘质量前置不变量 $m_{\text{glider}} \ge 0.2 m_0$、初始上界 $E_{\max,0}=\max(50, E_{\text{ref}})$ 与 `mass_spiral_infeasible` / `exceeds_max_pack_limit` 归因拆分；
  5. `P5 (DC1-2, ST1-1, ST1-2, IR1-1, IR1-2, IR1-3)`：移除全局 `tempCapacityRatio`（唯一归属工况级），补齐 `selectedPackKwh` 及全部输入/输出 TypeScript 接口契约，低压占空比改用符号 $\delta_k$；
  6. `P6 (ST1-3, ST1-5)`：新增 `loadView` 绑定矩阵与「3.5 全局不变量与校验契约」；
  7. `P7 (CD1-1)`：在 `BenchmarkVehicle` 扩展 `batteryCapacityKwh?: number`，并将 `engine/assetMapper.ts` 纳入 5.1 写边界；
  8. `P8 (CD1-2, CD1-4, IR1-9)`：补全 `低压用电功耗.xlsx` 真实格式脏点解析契约（动态定位 `Sheet2`、列头归一化、单位剥离、公式读 `cell.v`、`G` 列优先压过 `D` 列、`G17` 空按 `0 W`、跨行继承）与 `781.821 W` 真实加总断言。
- **Major（P9–P16）**：
  9. `P9 (DC1-6, DC1-7, DC1-10)`：先在高压直流母线净汇再按方向折算 $\eta_{\text{bat}}$；启停回收率受热力学上界 $(\eta_t\eta_m\eta_{\text{bat}})^2$ 约束；下坡再生改用驱动轴电制动分配比例 `0.90` + 低温倍率折减 `regenPowerScale`；`referenceBatteryKwh` 上限放宽至 `1000 kWh`；
  10. `P10 (DC1-9, ST1-15)`：补齐满载总质量（GVW）超限告警 `gvwExceeded` 与固定载重口径说明；
  11. `P11 (CD1-3)`：核实 `DynamicsSelection.tsx` 现有 5 视图，修正为第 6 视图并补充 `Segmented` 横向滚动防挤压策略；
  12. `P12 (IR1-5, IR1-11, CD1-5)`：明确 `vpw:dynamics:snapshots:v1` 旧快照无损兼容迁移与 `lvDevices` 200 条上限，同步将 `TopBar.tsx` 与 `SnapshotManagerModal.tsx` 纳入核查写边界；
  13. `P13 (IR1-6, IR1-7, IR1-8)`：明确 Undo/Redo 原子提交规则、车型预设覆写矩阵与附件 `summary`/`detail` 独立保存规则；
  14. `P14 (CD1-6)`：`accessoryParser.ts` 收口为纯函数 `ArrayBuffer` 入口，解耦浏览器与 Tauri 文件 I/O；
  15. `P15 (CD1-7, IR1-14, ST1-7)`：定死 5 格 KPI 精确指标与精度，拆出 `BatteryParamsSection.tsx` 避免膨胀 33 KB 的 `ParameterSidebar.tsx`；
  16. `P16 (IR1-13, CD1-9)`：补全 HTML 亮色静态 SVG（无 `var(--`）、CSV UTF-8 BOM、Markdown 章节与 `uiConsistency.test.ts` 机检标准。
- **Nit（N1–N4）**：容差内精确归一化 $\tilde{w}_i = w_i / W_{\text{sum}}$ 与尾差补至最大段；`campus_l4` 精确均速 `13.55 km/h` 与 `sweeper_ops` 等效作业功率说明；全文术语对齐 `CONTEXT.md`；明确 `AccessoryDetailModal` 入口及共享参数引用。

### 已争议并标记为 Settled 的项（`CONTEST`）
- **C1 (`ST1-9`, `IR1-12` 原文已覆盖部分)**：原文档 3.2 与 5.2 已包含 4 套工况表与 6 条断言，标记 **Settled**（其提出的合理增量单测与预设覆写矩阵已吸收至 P13/P16）。

---

## Round 2（2026-12-12）

- **Round Status**: **NOT CLEAN**（4 位全新零上下文 Goldfish 评审员：`structural` **CLEAN**，`codebase_details` **CLEAN**，`design_critic` 检出 1 Blocker + 2 Major，`implementation_readiness` 因本轮派发时仅收到摘要文本产生 8 项信息截断误报，均核验原文后判为 `CONTEST`）
- **Decision Gate**: 用户选择 **Option 1（全部采纳并修订）**，3 项有效数学/边界修复（`R2-1`–`R2-3`）与 4 项工程 Nit（`N2-1`–`N2-4`）已全部合入目标文档。

### 已采纳并修复清单（Applied）
- **Blocker（R2-1）**：
  1. `R2-1 (DC2-1 · Blocker)`：重构 §2.6 开启质量耦合时的反向求解器——利用下坡限功率下 $\bar{P}_{\text{total}}(E)$ 为凸函数、$f(E)$ 为凹函数的性质，移除 `[1000, 2000]` 渐近斜率前置否决与倍增探测，改为「零点快检 → $[0, 2000]$ 黄金分割求全局峰值 $E^*$ → 峰值/右端斜率归因 `mass_spiral_infeasible` vs `exceeds_max_pack_limit` → $[0, E^*]$ 左单调支二分至 $< 0.01\ \text{kWh}$」；同时移除 `enableMassCoupling === true` 时依赖 `selectedPackKwh` 的 `net_regenerative/zero_power` 前置短路，并同步更新 §5.2 Phase 1 断言 5。
- **Major（R2-2 – R2-3）**：
  2. `R2-2 (DC2-2 · Major)`：补齐 §2.6 零目标与 `0 / 0 = NaN` 防护——定义 `hasRange = useRangeTarget && targetRangeKm > 0`、`hasHours = useHoursTarget && targetHours > 0`，`!hasRange && !hasHours` 返回 `no_target`，`hasRange && v̄ === 0` 返回 `infeasible_zero_speed`，按有效标志计算 $T_R$ 与 $T_H$。
  3. `R2-3 (DC2-3 · Major)`：统一 §2.3 与 §2.5 下坡机械摩擦制动耗散功率定义——正向驱动段 $P_{\text{mech\_brk},i} = 0$，负坡度段无论开启或关闭再生统一写作 $P_{\text{mech\_brk},i} = |P_{\text{wheel},i}^{\text{eff}}| - P_{\text{regen,bus},i} / (\eta_t \eta_m)$，并在 §2.5 明确 `mechBrakeDissipationKw` 时间加权求和公式。
- **Nit（N2-1 – N2-4）**：
  - `N2-1 (CD2-1)`：§4.1 明确 `Segmented` 包裹容器使用 `min-w-0 overflow-x-auto`（右侧操作区保持 `shrink-0`）。
  - `N2-2 (CD2-3)`：§3.3 明确遇到 `总计`/`合计`/`Total` 表尾总计行时立即 `break` 终止扫描，并跳过三项功耗列全空行，避免第 37–38 行等续行被误解析为 0 W 设备。
  - `N2-3 (CD2-2, ST2-1)`：§3.4 明确导入活体资产电量仅去重升序加入 `candidatePacksKwh`（不自动覆写 `referenceBatteryKwh`），缺失时保持原状态并提示，`BenchmarkOverrideModal` 对 `batteryCapacityKwh` 保持只读展示。
  - `N2-4 (ST2-2)`：§4.3 明确每次 Undo/Redo 恢复 `scenarios` 后（及 `sanitizeBatteryRangeState` 清洗时）若 `activeScenarioId` 悬空，自动回退至 `scenarios[0].id`。

### 已争议并标记为 Settled 的项（`CONTEST`）
- **C2 (`IR2-1`–`IR2-8` 摘要截断误报)**：Round 2 向 `implementation_readiness` 派发时未附完整全文，导致其报告的接口/契约“缺失”项在原设计文档 §3.1–§5.2 中均已完整定义，逐项核对原文后判为 **CONTEST / Settled**（后续如启动 Round 3 验证，需向全部评审员传递未经截断的完整文档正文）。
