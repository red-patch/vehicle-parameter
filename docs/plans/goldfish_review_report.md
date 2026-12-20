# EGM Goldfish Review Report — L4 动力制动选型研究工作台设计方案

- **TargetFile**: `docs/plans/2026-12-11-l4-dynamics-selection-design.md`
- **SemanticTarget**: 全文（第 1–6 章）
- **Reviewers & Standards**:
  - `design_critic` → `feature-spec-standard`
  - `structural` → `feature-spec-standard`
  - `implementation_readiness` → `implementation-readiness-standard`
  - `codebase_details` → `implementation-readiness-standard`
- **Convergence Rules**: 连续 2 轮 Clean Round（无未决 Blocker/Major）收敛，上限 5 轮。

---

## Round 1（2026-12-12）

- **Round Status**: **NOT CLEAN**（检出 9 项 Blocker、6 项有效 Major、3 项 Nit、1 项 Contest）
- **Decision Gate**: 用户选择 **Option 1（Auto accept）**，全部 `PROPOSE FIX` 项已合入目标文档。

### 已采纳并修复清单（Applied）
- **Blocker（P1–P9）**：防翘尾代数公式修正（`DC-1`）、平路加速动态轴荷耦合与积分奇点保护（`DC-2`, `IR-2`）、制动硬件上限与固定 $\beta_f$ / 理想 EBD 闭环（`DC-3`, `ST-1`, `ST-2`, `IR-3`）、电制动低速退出/外特性/热功修正（`DC-4`）、峰值/持续爬坡拆分与动态上界反解（`DC-5`, `ST-4`, `ST-5`, `IR-4`）、3.1/3.2 完整字段与预设表（`ST-1`, `ST-3`）、`VehicleDesigner` 双向字段映射与修改清单补全（`CD-1`, `CD-2`, `CD-5`, `CD-7`, `IR-1`）、纯函数强制亮色静态 SVG 导出（`IR-9`, `CD-4`）、`reportExport.ts` 签名扩展（`CD-3`, `CD-6`）。
- **Major（P10–P15）**：爬坡二分上界与轴荷守恒（`DC-6`）、三段制动退化状态机（`DC-7`）、电机超速优先级与不变量（`DC-8`）、双包络与视图 ③/④ 交互契约（`ST-6`, `IR-7`, `IR-8`）、`BenchmarkVehicle` 与快照按值持久化（`IR-5`, `IR-6`, `CD-8`）、7 组完整单测计划（`IR-10`, `ST-14`）。
- **Nit（N1–N3）**：固定 5 格 KPI（`ST-12`）、统一 $k_{\text{regen}}$ 命名（`ST-13`）、对齐 `CONTEXT.md` 术语（`CD-9`）。

### 已争议并标记为 Settled 的项（`CONTEST`）
- **C1 (`ST-11` 第 1 点)**：2.3 节 $g, \rho, h_w$ 原文已明确定义，标记 **Settled**。

---

## Round 2（2026-12-12）

- **Round Status**: **NOT CLEAN**（`codebase_details` 达成 0 Blocker / 0 Major；其余三角色检出 2 项 Blocker、7 项有效 Major、4 项 Nit；另有 4 项经核对原文已存在判为 `CONTEST`）
- **Decision Gate**: 用户选择 **Option 1（Auto accept）**，全部 `PROPOSE FIX` 项已合入目标文档。

### 已采纳并修复清单（Applied）

#### Blocker（2 项）
1. **R2-1 (`DC2-1`) — 电机制动需求限幅与能量守恒**：在 `'regen_blended'` 下将瞬时实际回馈力约束为 $F_{\text{regen,actual}}(v, t) = \min(F_{\text{regen,cap}}(v), F_{\text{brk,drive}}(t), F_{\text{brk,total}}(t))$，保证 $F_{\text{mech,drive}} \ge 0$ 且 $E_{\text{regen}} \le E_{\text{total}}$。
2. **R2-2 (`DC2-2`) — 制动动态轴荷钳位、物理翘尾硬限幅与 `'fixed_ratio'` 闭式解**：强制 $F_{z,f} \in [0, mg\cos\theta_{\text{down}}]$；将物理翘尾上限 $a_{\text{net,tip,phys}}$ 纳入 $a_{\text{net}}$ 硬限幅（保留 5% 余量作为 `stoppieWarning`）；给出 `'fixed_ratio'` 闭式解 $z_{\max,\text{fixed}} = \min(z_{f,\max}, z_{r,\max}, a\cos\theta_{\text{down}}/h_g)$。

#### Major（7 项）
3. **R2-3 (`DC2-3`)**：低速闭式爬坡统一在 $\tan\theta$ 域与 $b/h_g$ 取小后再 $\arctan$；补全含风阻的 $\theta_{\text{tip}}(v)$ 闭式解及全局不变量 $h_g(\alpha) > 0, m, L, r_w > 0$。
4. **R2-4 (`DC2-4`)**：显式定义 $a_{\text{brk}} = \max(0, a_{\text{net}} + a_{\text{coast}})$；统一 `includeBrakeRollingResistance` 在 `ideal_ebd`/`fixed_ratio`/`hw` 中的叠加口径；`rearLockupFirst` 在极限点 $z_{\max,\text{fixed}}$ 判定；峰值制动功率改取建压与稳态段真实最大值。
5. **R2-5 (`DC2-5`, `ST2-1`)**：反向求解器先求 $i_{g,\max}$ 与 $i_{g,\text{eff}}$，再求 $T_{\text{pk,min}}$ 与持续额定扭矩 $T_{\text{rt,min}}$（`gearWindowEmpty` 不阻塞回填升级后的电机参数）；单次原子提交前统一校验 $T_{\text{rt,min}}\le T_{\text{rt}}\le T_{\text{pk}}$ 与 $P_{\text{rt}}\le P_{\text{pk}}$；制动 $\mu_{\min}$ 与 `brakeAllocationMode` 口径对齐。
6. **R2-6 (`DC2-6`)**：RWD 加速在 $\delta L \le \mu h_g$ 时校验静态附着力足以克服阻力，上限取 $\min(a_{x,\text{tip}}, a_{x,\varphi,\text{AWD}})$。
7. **R2-7 (`ST2-2`)**：`DynamicsParams` 显式拆分为 `vehiclePhysics`、`brakingEnv`、`loadView`、`sizingTargets` 四组子结构，隔离预设切换、实车对标与跨模块映射边界。
8. **R2-8 (`ST2-3`)**：补全 `loadMode='custom'` 与 `compareDualEnvelope=true` 交互矩阵（自定义实线 + 空/满载虚线双包络，KPI 主值+最劣包络徽标）。
9. **R2-9 (`IR2-3`, `IR2-6`, `ST2-4`)**：视图 ③ 拖拽期锁定为「仅实时移动工作点标星 + 松手 150ms 防抖 `50×50`」；存档超 20 条锁定 FIFO 淘汰最旧；Undo 栈限定于 `DynamicsSelection` 且按 `fieldKey` 隔离 300ms 合并；对标覆写态独立存放并随快照按值持久化。

#### Nit（4 项）
10. **N2-1 (`CD2-1`)**：`buildReportSection` 第二参数采用 `count: number | undefined` 避免 TS1016 编译错误。
11. **N2-2 (`CD2-2`)**：显式标注 `parseTireDetails` 直接引自 `src/components/VehicleDesigner/parseParams.ts`。
12. **N2-3 (`DC2-7`)**：电机基速采用精确常数 $30000/\pi$ 替代 `9550`。
13. **N2-4 (`ST2-5`)**：制动防翘尾告警对称命名为 `stoppieWarning`。

### 已争议并标记为 Settled 的项（`CONTEST`）
- **C2 (`IR2-1`, `IR2-2`, `IR2-3` 视图 ④, `IR2-4`)**：动态轴荷耦合闭式解、二分容差、轴荷守恒 clamp、`frontBrakeRatio`、`runaway` 返回结构、视图 ④ 4 字段名及一键回填 5 字段在 Round 1 修订版原文中均已明确定义，标记 **Settled**。

---

## Round 3（2026-12-12）

- **Round Status**: **NOT CLEAN**（4 位 Goldfish 均达成 **0 Blocker**，`codebase_details` 连续第 2 轮达成 **0 Blocker / 0 Major**；去重后检出 7 项有效 Major、4 项 Nit；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1（Auto accept）**，全部 `PROPOSE FIX` 项已合入目标文档。

### 已采纳并修复清单（Applied）

#### Major（7 项）
1. **R3-1 (`DC3-1`) — 2.4(1) 单轴制动硬件扭矩上限与附着/分配耦合**：按轴将 `null` 映射为 $+\infty$，在 `'ideal_ebd'` 下以分段线性闭合解耦合每轴硬件上限与附着极限（杜绝后轴冗余扭矩虚假补偿前轴不足），在 `'fixed_ratio'` 下将 $z_{\text{hw},f}$ 与 $z_{\text{hw},r}$ 一并折入 $z_{\max,\text{fixed}}$。
2. **R3-2 (`DC3-2`) — 2.5(5) 制动选型 $\mu_{\min}$ 翻倾奇点保护与分配模式对齐**：新增 $z_{\text{req}} \ge \frac{a\cos\theta_{\text{down}}}{h_g} \Rightarrow$ `stoppie_infeasible`（`muMin: null`）；$T_{\text{brk},f/r,\min}$ 对齐当前 `brakeAllocationMode`；双包络下跨 $\mathcal{A}_{\text{env}}$ 取最严苛 $\max(\mu_{\min})$、$\max(T_{\text{brk},f/r,\min})$ 与 $\min(v_{\text{safe}})$。
3. **R3-3 (`DC3-3`, `IR3-1`) — 2.4(3) 制动热能滚阻扣减与 Stage 2 时间域回馈积分**：$E_{\text{brk}}$ 同步扣除 $m a_{\text{roll}} S_{\text{brk}}$；$E_{\text{regen}}$ 拆分为 Stage 2 时间域固定步长梯形积分 + Stage 3 速度域 $\Delta v=0.2\ \text{m/s}$ 积分。
4. **R3-4 (`ST3-1`) — 3.1 字段总数统计对齐**：统一标题与正文计数为 `50 项字段（20 + 18 + 3 + 9）`。
5. **R3-5 (`ST3-2`) — 2.1 & 2.5 超载自定义 $\alpha>1$ 与双包络交集**：明确双包络校验集合 $\mathcal{A}_{\text{env}} = \{0, 1, \alpha_{\text{active}}\}$，超载工况同步纳入 KPI 最劣徽标与反向选型交集。
6. **R3-6 (`IR3-2`, `DC3-4`) — 2.5 一键回填禁用条件与持续 > 峰值扭矩处理**：补充 $P_{\text{pk,min}}$ 触及 `4000 kW` 封顶或非有限时禁用回填；定义 $T_{\text{eff}}=\max(T_{\text{pk}},T_{\text{pk,min}},T_{\text{rt,min}})$ 并对峰值功率向上包络，保证回填满足双重不变量。
7. **R3-7 (`IR3-3`) — 全局物理不变量两级返回契约**：区分结构性硬不变量（短路返回 `{ valid: false, errors }`，渲染空态/错误态）与关系性软不变量（钳制并输出非阻塞 `warnings`）。

#### Nit（4 项）
8. **N3-1 (`ST3-3`, `IR3-4`)**：明确 `benchmarkOverrides` 随 `vpw:dynamics:snapshots:v1` 持久化（绝不写回资产库磁盘）并纳入模块 Undo 栈（`fieldKey` 格式 `<scope>:<id>:<field>`，存档恢复记为 1 次原子撤销）。
9. **N3-2 (`DC3-4`, `ST3-4`)**：2.3(2) RWD 低速闭合解补全 $\mu h_g \ge L$ 分母保护；3.2 注明车型预设保留 `loadView`/`brakingEnv`/`sizingTargets` 及车型/路面预设对滚阻 $f$ 的 Last-Write-Wins 覆盖优先级。
10. **N3-3 (`CD3-1`)**：5.2 将 `curbWeightKg` 明确标注为「派生导入 + 条件折算回填」，并重申 `<= 0` 时保持既有 `chassisMassOverrideKg` + toast。
11. **N3-4 (`CD3-2`)**：5.2 明确 `pendingDesignerTransfer` 回填 `wheelRadius` 与现有 `tireSpec` 冲突时清空/解耦 `tireSpec`。
