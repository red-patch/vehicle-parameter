# 电池选型与工况续航分析（Battery & Range Selection）— 需求与设计方案

> 日期：2026-12-12（EGM Round 1–2 修订：2026-12-12）｜ 状态：**已定稿（Phase 1–3 全部完成）**
> 前置文档：`docs/plans/2026-12-11-l4-dynamics-selection-design.md`、`CONTEXT.md`
> 参考输入：`整车动力计算模型.xlsx`、`低压用电功耗.xlsx`

---

## 1. 背景、定位与已确认共识

作为整车产品经理（覆盖 L4 无人配送/清扫车与新能源微/轻卡、中大面等商用车），在车型定义与方案评审阶段存在两类高频双向决策问题：

1. **反向定电池（以工况和目标定电量）**：给定目标运行工况、续航里程或单班连续作业时长，反推这台车至少需要配置多大标称电量（kWh）的电池包，并匹配最接近的工程标准包档位；
2. **正向算续航（以电池看工况表现）**：对比 2~6 档候选电池包在常温、冬季、满载、空载、不同运营工况下分别能跑多少公里、连续作业多少小时。

实际工程前期测算中，相比构建 1 Hz 瞬态仿真模型，产品经理最常用且最易与三电/智驾/运营团队对齐的方法是**「工况速度占比分段法 + 附件功耗叠加」**——尤其是 L4 无人车或低速作业车，车速低、怠速等待占比高、智驾域控与传感器常载功耗大（如 `低压用电功耗.xlsx` 实测逐项加总连续功耗为 `781.821 W`），附件能耗往往占总电耗的 20%~50%，必须与驱动能耗统一在时间轴上核算。

经 3 轮结构化需求澄清（grill-me）与 EGM Round 1–2 隔离评审修订，以下核心决策已全部达成共识：

| 序号 | 决策维度 | 已确认方案 |
|---|---|---|
| 1 | **架构落点** | 融入现有「动力制动选型工作台（`DynamicsSelection`）」，在现有 5 个专题视图（`drive` / `braking` / `feasible` / `inverse` / `matrix`）之后新增**第 6 个视图「⑥ 电池与工况续航」（key: `'battery'`）**，直接共享已有的 20 项整车物理参数（`vehiclePhysics`）、制动回馈上限（`brakingEnv.maxRegenPowerKw`）、载重状态（`loadView`）、预设车型、资产库活体资产只读导入、快照与三格式选型报告体系。 |
| 2 | **分析模式** | V1 同时支持**正向多电池 × 多工况续航矩阵对比**与**反向目标反推最小标称电量及推荐标准包**，二者共用同一套纯函数底层能耗引擎。 |
| 3 | **目标车型与核心 KPI** | 兼顾 L4 无人车与常规新能源商用车；正向输出与反向目标均以**续航里程（km）**与**连续作业时长（h）**为双一级核心指标（反向选型支持任选其一或双约束取大）。 |
| 4 | **工况建模方式** | V1 以**自定义速度/坡度占比分段法**为核心（内置 4 套典型工况模板），暂不引入 1 Hz 瞬态标准循环仿真；每段字段为「段名 / 车速 (km/h) / 坡度 (%) / 时间占比 (%)」。 |
| 5 | **占比口径与校验** | 底层统一按**时间占比**建模（天然支持 0 km/h 怠速/装卸段，且与按时间耗电的附件对齐），界面旁实时折算并显示「里程占比」与「等效平均车速」；占比总和 $|\sum w_i - 100| > 0.01$ 时红字提示并提供「一键归一化到 100%」，不静默篡改用户输入；通过校验后内部统一按 $\tilde{w}_i = w_i / \sum w_j$ 归一化消除 $10^{-4}$ 漂移。 |
| 6 | **链路效率与直流母线净汇** | 分环节可配常量：复用全局共享的机械传动效率 $\eta_t$（默认 0.92），补充电机+电控综合效率 $\eta_m$（默认 0.88）、电池充放电内阻效率 $\eta_{\text{bat}}$（默认 0.97）、DC/DC 转换效率 $\eta_{\text{dcdc}}$（默认 0.88）；**先在高压直流母线汇总单段驱动与附件净功率，再按充/放电方向统一折算 $\eta_{\text{bat}}$**，避免再生直供附件时重复扣损。 |
| 7 | **动态启停与制动回收** | 采用**工况级动态修正系数** $k_{\text{dyn}}$（仅作用于平路滚阻+风阻，不放大爬坡重力势能）配合**制动能量回收开关与往返回收率**（热力学上界受 $(\eta_t\eta_m\eta_{\text{bat}})^2$ 约束）；负坡度下坡段按驱动轴电制动分配比例与 `maxRegenPowerKw` 约束回馈电量。 |
| 8 | **附件能耗两层结构** | **快速层**直接填/选低压汇总功率；**明细层**维护车辆低压设备底表（兼容导入 `低压用电功耗.xlsx`，经纯函数 `ArrayBuffer` 解析），各工况叠加对应的「高压环境/作业负荷包」与可选低压附加项（如夜间照明）；两层数据独立保存、互不覆盖。 |
| 9 | **可用电量折减（唯一数据源）** | 拆分为三项独立系数：**可用 SOC 窗口（默认 85%）× 寿命状态 SOH（BOL 100% / EOL 80% 可一键切换）× 工况级低温容量保持率 `scenario.tempCapacityRatio`**（唯一归属工况级，消除全局与工况双层冲突）。 |
| 10 | **电池自重耦合与 GVW 告警** | **默认开启（可一键关闭）**：配置成组能量密度 $\rho_E$（LFP 默认 145 Wh/kg）与基准电量 $E_{\text{ref}}$（上限放宽至 1000 kWh），前置校验无电池底盘质量 $m_{\text{glider}} \ge 0.2 m_0$；切换电量或反向求解时自动叠加 $\Delta m$ 并迭代收敛；当满载叠加 $\Delta m$ 超出基准总质量时触发 `gvwExceeded` 告警（固定载重口径）。 |
| 11 | **多方案对比与资产电量带入** | 支持自定义 2~6 档待对比电量（去重升序），扩展 `BenchmarkVehicle` 可选字段 `batteryCapacityKwh`（受控属性：电量）供一键带入；反向求解自动向上匹配最接近推荐档位并显示余量。 |
| 12 | **可视化、快照与报告集成** | 三大核心视觉：① **六维严格守恒能耗构成拆解图**；② **多电池 × 多工况续航矩阵**；③ **电量-续航曲线图**；同步兼容 `vpw:dynamics:snapshots:v1` 旧快照迁移与 HTML（强制亮色静态 hex SVG）/ Markdown / CSV（UTF-8 BOM）三格式报告导出。 |

---

## 2. 物理数学模型与计算口径

延续 `DynamicsSelection` 引擎规范：所有计算沉淀在纯函数引擎中，**内部统一使用 SI 国际单位制**（$\text{kg}, \text{m}, \text{s}, \text{N}, \text{W}, \text{rad}$），仅在 UI 输入/输出边界做单位换算（$\text{km/h}, \text{kW}, \text{kWh}, \%$）。物理常数复用 `engine/constants.ts`（$g = 9.81\ \text{m/s}^2$，$\rho = 1.225\ \text{kg/m}^3$，$v_{\text{regen,cut}} = 1.0\ \text{m/s}$）。

### 2.1 工况分段与时间/里程占比换算

设某运行工况由 $N \ge 1$ 个分段组成，第 $i$ 段参数为：
- 车速 $v_i \ge 0$（$\text{km/h}$，SI 为 $u_i = v_i / 3.6\ \text{m/s}$；$v_i = 0$ 表示怠速/装卸/原地作业）；
- 坡度 $G_i \in [-40, 40]$（$\%$，负值表示下坡），精确坡度角 $\theta_i = \arctan(G_i / 100)$；
- 时间占比 $w_i \in [0, 100]$（$\%$）。

**占比校验与归一化契约**：
- 设 $W_{\text{sum}} = \sum_{i=1}^N w_i$。若 $|W_{\text{sum}} - 100| > 0.01$，引擎短路返回 `{ valid: false, errors: [{ field: 'segments', code: 'WEIGHT_SUM_INVALID', message: '...' }] }`；
- UI 提示红字并提供「一键归一化到 100%」按钮：当 $W_{\text{sum}} === 0$ 时禁用该按钮；否则按 $w_i' = \text{round2}(100 \cdot w_i / W_{\text{sum}})$ 重算并将舍入尾差补至占比最大的分段，确保归一化后 $|\sum w_i' - 100| < 10^{-6}$（作为单次原子 Undo 操作入栈）；
- 校验通过后，引擎内部统一取精确归一化权重 $\tilde{w}_i = w_i / W_{\text{sum}}$（保证 $\sum \tilde{w}_i \equiv 1$），计算：
  - **等效平均车速**：$\bar{v} = \sum_{i=1}^N \tilde{w}_i v_i\ (\text{km/h})$；
  - **折算里程占比**：若 $\bar{v} > 0$，则 $d_i = \dfrac{\tilde{w}_i v_i}{\bar{v}} \times 100\%$；若 $\bar{v} === 0$（全静止/原地作业工况），所有 $d_i = 0$（UI 标注「纯原地作业，无里程占比」），绝不产生 `NaN`。

### 2.2 有效整车质量、底盘校验与电池自重耦合

沿用现有 `loadView` 的载重系数 $\alpha$（`resolveLoadAlpha(loadView)`：空载 $0$ / 满载 $1$ / 自定义 $\alpha \in [0, 2.0]$），基础总质量：

$$m_{\text{base}}(\alpha) = m_0 + \alpha \cdot m_p$$

**无电池底盘质量前置不变量**（开启质量耦合时必检）：
设基准电量 $E_{\text{ref}}$（kWh）对应当前 `curbWeightKg`（$m_0$）所含电池包，成组能量密度 $\rho_E$（Wh/kg，LFP 默认 145）。定义无电池空车底盘质量：

$$m_{\text{glider}} = m_0 - \frac{E_{\text{ref}} \times 1000}{\rho_E}$$

要求 $m_{\text{glider}} \ge 0.2 \cdot m_0$（否则返回结构校验错误 `INVALID_GLIDER_MASS`，从源头消除 $E \ge 0$ 区间触碰质量下限拐点的非单调伪根）。

对任意候选标称电量 $E_{\text{nom}} > 0$（kWh）：

$$\Delta m(E_{\text{nom}}) = \begin{cases} \dfrac{(E_{\text{nom}} - E_{\text{ref}}) \times 1000}{\rho_E}, & \text{enableMassCoupling === true} \\ 0, & \text{enableMassCoupling === false} \end{cases}$$

$$m_{\text{eff}}(E_{\text{nom}}, \alpha) = m_{\text{base}}(\alpha) + \Delta m(E_{\text{nom}})$$

**满载总质量（GVW）超限告警（固定载重口径）**：
记当前基准满载总质量 $m_{\text{gvw,base}} = m_0 + m_p$。只要 $\Delta m > 0$ 且 $m_0 + m_p + \Delta m > m_{\text{gvw,base}}$（即满载工况下叠加电池增重超出原满载总质量基准），产出非阻断告警 `gvwExceeded: true`、`overweightKg: Δm`，提示产品经理核对公告总质量或等效扣减有效载重。

### 2.3 单段行驶功率、下坡再生与高压直流母线净汇

在有效质量 $m = m_{\text{eff}}$、第 $i$ 段车速 $u_i$ 与坡度角 $\theta_i$ 下，车轮端稳态阻力功率（kW，$u_i=0$ 时均为 $0$）：

$$P_{\text{roll},i} = \frac{m g f \cos\theta_i \cdot u_i}{1000}, \quad P_{\text{aero},i} = \frac{\frac{1}{2}\rho C_d A u_i^3}{1000}, \quad P_{\text{grade},i} = \frac{m g \sin\theta_i \cdot u_i}{1000}$$

**动态启停修正与再生热力学上界**：
- 设工况动态修正系数 $k_{\text{dyn}} \ge 1.0$。为满足能量往返热力学约束，有效平路启停往返回收率受限于：
  $$r_{\text{regen,eff}} = \begin{cases} 0, & \text{enableRegen === false} \\ \min\big(r_{\text{regen}},\ 0.60,\ (\eta_t \eta_m \eta_{\text{bat}})^2\big), & \text{enableRegen === true} \end{cases}$$
- 仅对平路稳态行驶阻力（滚阻 + 风阻）施加动态启停修正，**不放大重力爬坡势能**（严格满足势能守恒并消除 $P_{\text{wheel}}=0$ 零点跳变）：
  $$\Delta P_{\text{dyn},i} = (P_{\text{roll},i} + P_{\text{aero},i}) \cdot (k_{\text{dyn}} - 1)\cdot(1 - r_{\text{regen,eff}})$$
  $$P_{\text{wheel},i}^{\text{eff}} = P_{\text{roll},i} + P_{\text{aero},i} + \Delta P_{\text{dyn},i} + P_{\text{grade},i}$$

**高压直流母线侧单段驱动/再生功率 $P_{\text{drive,bus},i}$（kW）**：
1. **正向驱动段（$P_{\text{wheel},i}^{\text{eff}} \ge 0$）**：
   $$P_{\text{drive,bus},i} = \frac{P_{\text{wheel},i}^{\text{eff}}}{\eta_t \cdot \eta_m}, \quad P_{\text{mech\_brk},i} = 0$$
2. **负坡度再生段（$P_{\text{wheel},i}^{\text{eff}} < 0$）**：
   设下坡驱动轴电制动分配比例 $\beta_{\text{regen}} = 0.90$（常量，避免误用平路启停 `r_regen` 导致严重低估下坡回馈），最大母线充电回馈功率 $P_{\text{chg,max}}$ 复用 `brakingEnv.maxRegenPowerKw`（冬季低温工况叠加工况级 `regenPowerScale` 折减，默认常温 `1.0`、冬季 `0.15`）：
   $$P_{\text{regen,bus},i} = \begin{cases} 0, & \text{!enableRegen} \lor u_i < v_{\text{regen,cut}} \text{（}1.0\ \text{m/s）} \\ \min\Big(P_{\text{chg,max}} \cdot \text{regenPowerScale},\ \big|P_{\text{wheel},i}^{\text{eff}}\big| \cdot \beta_{\text{regen}} \cdot \eta_t \cdot \eta_m\Big), & \text{otherwise} \end{cases}$$
   两种情形统一定义母线净回馈功率与未被电制动回收的轮端机械摩擦制动耗散功率：
   $$P_{\text{drive,bus},i} = -P_{\text{regen,bus},i}, \quad P_{\text{mech\_brk},i} = \big|P_{\text{wheel},i}^{\text{eff}}\big| - \frac{P_{\text{regen,bus},i}}{\eta_t \cdot \eta_m} \ge 0$$

### 2.4 附件能耗两层模型与母线净汇总

1. **低压附件母线功率 $P_{\text{lv,bus}}$（kW）**：
   - `accessoryMode === 'summary'`：$P_{\text{lv,base}} = \text{lvSummaryWatts}$；
   - `accessoryMode === 'detail'`：$P_{\text{lv,base}} = \sum_{k} \big(d_k.\text{enabled}\ ?\ d_k.\text{ratedWatts} \cdot \delta_k : 0\big)$（$\delta_k \in [0, 1]$ 为占空比；空列表按 `0 W` 计算）；
   - 两种模式均叠加工况级低压增量 $\Delta P_{\text{lv,env}}$（`scenario.lvExtraWatts`，单位 W），经 DC/DC 折算至高压母线（kW）：
     $$P_{\text{lv,bus}} = \frac{(P_{\text{lv,base}} + \Delta P_{\text{lv,env}}) / 1000}{\eta_{\text{dcdc}}}$$

2. **高压附件母线功率 $P_{\text{hv,bus}}$（kW）**：
   $$P_{\text{hv,bus}} = P_{\text{hvac}} + P_{\text{tms}} + P_{\text{work}}$$

3. **先母线净汇、再按方向折算电池内阻效率 $\eta_{\text{bat}}$**（避免下坡再生直供附件时重复扣损）：
   $$P_{\text{bus,net},i} = P_{\text{drive,bus},i} + P_{\text{lv,bus}} + P_{\text{hv,bus}}$$
   $$P_{\text{bat},i} = \begin{cases} P_{\text{bus,net},i} / \eta_{\text{bat}}, & P_{\text{bus,net},i} \ge 0 \text{（电池净放电）} \\ P_{\text{bus,net},i} \cdot \eta_{\text{bat}}, & P_{\text{bus,net},i} < 0 \text{（电池净充电回馈）} \end{cases}$$

   整工况时间加权平均电池放电功率（kW，**不设 `0.05 kW` 静默钳位**）：
   $$\bar{P}_{\text{total}} = \sum_{i=1}^N \tilde{w}_i \, P_{\text{bat},i}$$

   > **标定口径说明**：$\eta_{\text{bat}}$（默认 `0.97`）表征动态实际工况倍率相对 0.33C 标称容量标定基准的额外内阻折损；如产品经理希望完全按端口标称 Wh 计算，可将其设为 `1.00`。

### 2.5 正向续航、作业时长与严格守恒六维能耗拆解

给定标称电量 $E_{\text{nom}}$（kWh），实际可用电量：

$$E_{\text{usable}}(E_{\text{nom}}) = E_{\text{nom}} \cdot \eta_{\text{soc}} \cdot \eta_{\text{soh}} \cdot \eta_{\text{temp,scenario}}$$

**正向状态机与核心指标**：
- 若 $\bar{P}_{\text{total}} < -10^{-6}$：返回 `status: 'net_regenerative'`（`rangeKm: null`, `hours: null`, `kwhPer100Km: null`，提示「工况整体净回馈，续航受电池满电 SOC 上限约束」）；
- 若 $|\bar{P}_{\text{total}}| \le 10^{-6}$：返回 `status: 'zero_power'`（`rangeKm: null`, `hours: null`, `kwhPer100Km: null`，提示「零功耗工况」）；
- 正常放电态（$\bar{P}_{\text{total}} > 10^{-6}$）：
  - **连续作业时长（h）**：$T(E_{\text{nom}}) = \dfrac{E_{\text{usable}}(E_{\text{nom}})}{\bar{P}_{\text{total}}}$
  - **工况续航里程（km）**：$R(E_{\text{nom}}) = \bar{v} \cdot T(E_{\text{nom}})$（$\bar{v} = 0$ 时为 `0`）
  - **百公里综合电耗（kWh/100km）**：$C_{100} = \bar{v} > 0\ ?\ \dfrac{\bar{P}_{\text{total}}}{\bar{v}} \times 100 : \text{null}$（UI 显示 `—`）

**六维能耗拆解精确公式（严格满足 $\sum_{j=1}^6 P_j \equiv \bar{P}_{\text{total}}$）**：
定义单段电池内阻损耗 $L_{\text{bat},i} = P_{\text{bat},i} - P_{\text{bus,net},i} \ge 0$。对每一分段 $i$：
- 正向驱动段（$P_{\text{wheel},i}^{\text{eff}} \ge 0$）：
  - $p_{1,i} = P_{\text{roll},i}$（滚阻轮端）
  - $p_{2,i} = P_{\text{aero},i}$（风阻轮端）
  - $p_{3,i} = P_{\text{grade},i} + \Delta P_{\text{dyn},i}$（坡度与动态启停净功）
  - $p_{4,i} = (P_{\text{drive,bus},i} - P_{\text{wheel},i}^{\text{eff}}) + L_{\text{bat},i}$（驱动传动/电机电控损耗 + 电池内阻损耗）
- 负坡度再生段（$P_{\text{wheel},i}^{\text{eff}} < 0$）：该段滚阻与风阻完全由重力势能抵消、不消耗电池电量，故电池口径下：
  - $p_{1,i} = 0$，$p_{2,i} = 0$
  - $p_{3,i} = -P_{\text{regen,bus},i} / (\eta_t \eta_m)$（被电制动回收的轮端净势能，负值）
  - $p_{4,i} = \big(-P_{\text{regen,bus},i} - p_{3,i}\big) + L_{\text{bat},i}$（回馈链路损耗 + 电池内阻损耗，非负）
- 附件项（所有段均恒定）：
  - $p_{5,i} = P_{\text{lv,bus}}$（低压附件含 DC/DC 损耗）
  - $p_{6,i} = P_{\text{hv,bus}}$（高压空调/热管理/作业上装）
- 机械摩擦制动耗散参考项（不计入六维电池口径总和）：$\text{mechBrakeDissipationKw} = \sum_{i=1}^N \tilde{w}_i \, P_{\text{mech\_brk},i}$（绝不混入驱动链路损耗）。

显然在每一段均有 $p_{1,i} + p_{2,i} + p_{3,i} + p_{4,i} + p_{5,i} + p_{6,i} \equiv P_{\text{drive,bus},i} + P_{\text{lv,bus}} + P_{\text{hv,bus}} + L_{\text{bat},i} \equiv P_{\text{bat},i}$，时间加权求和 $P_j = \sum_i \tilde{w}_i p_{j,i}$ **在任意驱动/下坡再生组合下恒满足 $\sum_{j=1}^6 P_j \equiv \bar{P}_{\text{total}}$**（误差 $< 10^{-9}\ \text{kW}$）。当 $P_3 < 0$（净下坡回收）时，拆解图将负向回收条绘制在零轴左侧并标注「净再生回馈抵扣」。

### 2.6 反向电池选型求解器（Target Range / Hours → Min Nominal kWh）

默认针对当前 `activeScenarioId` 及当前载荷状态（双包络开启时按满载最严苛态，并在卡片显式标注「基于满载」）求解：

1. **前置门控**：
   - 定义有效目标标志：`hasRange = useRangeTarget && targetRangeKm > 0`、`hasHours = useHoursTarget && targetHours > 0`；
   - 若 `!hasRange && !hasHours` → 返回 `{ status: 'no_target' }`；
   - 若 `hasRange && v̄ === 0` → 返回 `{ status: 'infeasible_zero_speed' }`（杜绝 `0 / 0 = NaN` 或零速求解里程目标）；
   - 计算所需目标时长：
     $$T_R = \text{hasRange}\ ?\ R_{\text{req}} / \bar{v} : 0, \quad T_H = \text{hasHours}\ ?\ T_{\text{req}} : 0, \quad T_{\text{req,eff}} = \max(T_R,\ T_H)$$
     同时记录主导约束 `bindingConstraint: 'range' | 'hours' | 'both'`（当且仅当 `hasRange && hasHours && |T_R - T_H| < 1e-6` 时为 `'both'`）。

2. **关闭质量耦合（`enableMassCoupling === false`）**：
   - 若当前工况为 `net_regenerative` 或 `zero_power` → 返回 `{ status: 'net_regenerative' | 'zero_power' }`；
   - 闭式解析：$E_{\text{nom,min}} = \dfrac{\bar{P}_{\text{total}} \cdot T_{\text{req,eff}}}{\eta_{\text{pack}}}$（其中 $\eta_{\text{pack}} = \eta_{\text{soc}} \cdot \eta_{\text{soh}} \cdot \eta_{\text{temp,scenario}}$）；
   - 若 $E_{\text{nom,min}} > 2000$ → 返回 `{ status: 'exceeds_max_pack_limit' }`。

3. **开启质量耦合（`enableMassCoupling === true`，凹函数全局极值 + 左支二分）**：
   - 求解 $f(E) = E \cdot \eta_{\text{pack}} - \bar{P}_{\text{total}}(E) \cdot T_{\text{req,eff}} = 0$（$E \in [0, 2000]$）。严禁依赖 `selectedPackKwh` 做 `net_regenerative/zero_power` 前置短路。由于下坡再生受限于 $P_{\text{chg,max}}$，$\bar{P}_{\text{total}}(E)$ 对 $E$ 为分段线性凸函数，从而 $f(E)$ 在 $[0, 2000]$ 上为**凹函数（单峰）**：
   - **Step A（零点快检）**：若 $f(0) \ge 0$（即 $\bar{P}_{\text{total}}(0) \le 0$），按 $\bar{P}_{\text{total}}(0) < -10^{-6}$ 或 $|\bar{P}_{\text{total}}(0)| \le 10^{-6}$ 返回 `{ status: 'net_regenerative' | 'zero_power' }`；
   - **Step B（黄金分割定位全局峰值）**：在 $[0, 2000]$ 上执行黄金分割搜索（约 40 次迭代，区间宽 $< 10^{-4}\ \text{kWh}$），求得全局极大值点 $E^* = \arg\max_{E \in [0, 2000]} f(E)$；
   - **Step C（无解归因）**：若 $f(E^*) < 0$，计算右端斜率 $S_{\text{right}} = \bar{P}_{\text{total}}(2000) - \bar{P}_{\text{total}}(1999)$——若 $E^* < 2000 - 10^{-3}$ 或 $S_{\text{right}} \cdot T_{\text{req,eff}} \ge \eta_{\text{pack}}$，返回 `{ status: 'mass_spiral_infeasible' }`（真实物理质量螺旋发散）；否则（峰值落在右边界 `2000` 且曲线仍在上升）返回 `{ status: 'exceeds_max_pack_limit' }`；
   - **Step D（左单调支唯一最小根二分）**：当 $f(E^*) \ge 0$ 且 $f(0) < 0$ 时，$f(E)$ 在 $[0, E^*]$ 上严格单调递增，在 $[0, E^*]$ 二分至区间宽度 $< 0.01\ \text{kWh}$（最多 60 次迭代），唯一收敛至全局最小标称电量 $E_{\text{nom,min}} \in (0, E^*]$（消除大电量下坡限功率引起的误判发散或跳入较大伪根，保证正反向闭环误差 $< 0.01\ \text{kWh}$）。

4. **标准电池包匹配**：在去重升序的 `candidatePacksKwh` 中匹配满足 $E_{\text{pack}} \ge E_{\text{nom,min}}$ 的最小档位作为 `recommendedPackKwh`，并输出里程余量 `rangeMarginKm` 与时长余量 `hoursMarginH`；若无匹配档位则 `recommendedPackKwh: null` 并红字提示扩容候选档位。

---

## 3. 参数边界、内置预设与数据契约

### 3.1 完整 TypeScript 接口契约

```ts
export type AccessoryMode = 'summary' | 'detail';
export type LvWorkType = 'continuous' | 'intermittent';

export interface DutySegment {
  id: string;
  label: string;        // 段名（如 "怠速装卸" / "城配主干"）
  speedKmh: number;     // >= 0, <= 160
  gradePct: number;     // -40 ~ +40 (%)
  timeSharePct: number; // 0 ~ 100 (%)
}

export interface DutyScenario {
  id: string;
  name: string;
  dynamicFactor: number;       // k_dyn, 1.00 ~ 2.00
  segments: DutySegment[];     // 至少 1 段
  hvHvacKw: number;            // 0 ~ 20 kW（空调制冷/PTC采暖）
  hvTmsKw: number;             // 0 ~ 10 kW（电池热管理）
  hvWorkKw: number;            // 0 ~ 50 kW（清扫/冷链等作业上装，全时等效功率）
  lvExtraWatts: number;        // 0 ~ 2000 W（工况低压附加，如夜间灯光）
  tempCapacityRatio: number;   // 0.50 ~ 1.00（工况级低温容量保持率，唯一数据源）
  regenPowerScale: number;     // 0 ~ 1.00（工况级低温再生倍率折减，常温 1.0 / 冬季 0.15）
  includeInMatrix: boolean;    // 是否纳入多电池 × 多工况对比矩阵
}

export interface LvAccessoryDevice {
  id: string;
  name: string;                // 主设备名（如 "ADC" / "灯具"）
  subCategory?: string;        // 小类（如 "近光灯*2"）
  workType: LvWorkType;
  ratedWatts: number;          // >= 0 (W)
  dutyCycle: number;           // 0 ~ 1（符号 δ_k）
  enabled: boolean;
}

/** 电池与续航工作台状态（21 项字段，作为 DynamicsWorkspaceState.batteryRange） */
export interface BatteryRangeState {
  // 1. 电池与质量耦合（7 项）
  referenceBatteryKwh: number;     // 默认 30，范围 5 ~ 1000
  selectedPackKwh: number;         // 当前主分析与拆解图检视电量，默认 30
  packEnergyDensityWhKg: number;   // 默认 145，范围 90 ~ 250
  enableMassCoupling: boolean;     // 默认 true
  usableSocRatio: number;          // 默认 0.85，范围 0.50 ~ 1.00
  sohRatio: number;                // 默认 1.00（可一键切 0.80 EOL），范围 0.60 ~ 1.00
  candidatePacksKwh: number[];     // 默认 [20, 30, 42, 53]，2~6 档，去重升序

  // 2. 效率链路（3 项，η_t 复用 vehiclePhysics.drivetrainEfficiency）
  motorInverterEfficiency: number;     // 默认 0.88，范围 0.70 ~ 0.96
  batteryDischargeEfficiency: number;  // 默认 0.97，范围 0.85 ~ 1.00
  dcdcEfficiency: number;              // 默认 0.88，范围 0.75 ~ 0.96

  // 3. 工况与再生（4 项，P_chg,max 复用 brakingEnv.maxRegenPowerKw）
  scenarios: DutyScenario[];       // 1 ~ 8 套，默认内置 4 套
  activeScenarioId: string;        // 当前选中主工况（纯视图选态，不入 Undo 栈）
  enableRegen: boolean;            // 默认 true
  regenRecoveryRatio: number;      // 平路启停往返回收率，默认 0.35，范围 0 ~ 0.60

  // 4. 附件底表（3 项）
  accessoryMode: AccessoryMode;    // 默认 'summary'
  lvSummaryWatts: number;          // 默认 782 (W)，范围 0 ~ 5000
  lvDevices: LvAccessoryDevice[];  // 默认内置 34 项，上限 200 项

  // 5. 反向选型目标（4 项）
  targetRangeKm: number;           // 默认 120，范围 1 ~ 1500
  targetHours: number;             // 默认 8，范围 0.5 ~ 72
  useRangeTarget: boolean;         // 默认 true
  useHoursTarget: boolean;         // 默认 true
}
```

**核心输出接口（`engine/rangeModel.ts`）**：
- `EnergyBreakdown`：`rollingKw`, `aeroKw`, `gradeAndDynamicKw`, `driveAndBatteryLossKw`, `lvAccessoryKw`, `hvAccessoryKw`, `totalKw`, `mechBrakeDissipationKw`（前 6 项之和严格等于 `totalKw`）。
- `ForwardRangeResult`：`valid`, `status: 'ok' | 'invalid' | 'net_regenerative' | 'zero_power'`, `errors`, `warnings`, `effectiveMassKg`, `deltaMassKg`, `gvwExceeded`, `overweightKg`, `avgSpeedKmh`, `usableKwh`, `avgTotalPowerKw`, `rangeKm: number | null`, `hours: number | null`, `kwhPer100Km: number | null`, `accessorySharePct`, `breakdown: EnergyBreakdown`, `segmentDistanceSharesPct: number[]`。
- `ReverseSizingResult`：`valid`, `status: 'ok' | 'invalid' | 'no_target' | 'infeasible_zero_speed' | 'net_regenerative' | 'zero_power' | 'mass_spiral_infeasible' | 'exceeds_max_pack_limit'`, `bindingConstraint: 'range' | 'hours' | 'both' | null`, `requiredHours`, `minNominalKwh: number | null`, `minUsableKwh: number | null`, `recommendedPackKwh: number | null`, `rangeMarginKm: number | null`, `hoursMarginH: number | null`, `gvwExceeded`, `overweightKg`, `loadBasisLabel`。
- `BatteryRangeMatrixCell`：`scenarioId`, `packKwh`, `loadAlpha`, `forward: ForwardRangeResult`, `meetsTarget: boolean | null`。

### 3.2 内置典型工况预设与环境负荷包

| 预设 ID | 工况名称 | 速度分段（时间占比） | 精确均速 | $k_{\text{dyn}}$ | 附加环境/作业负荷（默认） | `tempCapacityRatio` / `regenPowerScale` |
|---|---|---|---|---|---|---|
| `urban_delivery` | 城市配送（常温） | 怠速装卸 0 km/h (20%) · 拥堵 15 km/h (25%) · 城配主干 35 km/h (40%) · 快速路 55 km/h (15%) | `26.00 km/h` | 1.20 | 高压 0 kW，低压附加 0 W | `1.00 / 1.00` |
| `campus_l4` | L4 园区/末端无人配送 | 站点等待 0 km/h (25%) · 园区低速 12 km/h (40%) · 支路巡航 25 km/h (35%) | `13.55 km/h` | 1.30 | 高压 0 kW，突出智驾低压占比 | `1.00 / 1.00` |
| `winter_harsh` | 冬季严寒城配（保底） | 同「城市配送」速度段 | `26.00 km/h` | 1.25 | PTC/电池加热 2.5 kW + 夜间灯光 60 W | `0.80 / 0.15` |
| `sweeper_ops` | 园区清扫作业工况 | 待机 0 km/h (15%) · 清扫作业 8 km/h (65%) · 转场 25 km/h (20%) | `10.20 km/h` | 1.15 | 上装风机/水泵 3.0 kW（注：按全时等效功率折算） | `1.00 / 1.00` |

> **工程参考提示**：UI 在低速工况（如 `sweeper_ops` / `campus_l4`）和常规有人商用车旁展示提示说明——低速轻载区电机电控效率实际常为 `0.75~0.82`，常规有人商用车低压常载通常为 `150~350 W`，支持产品经理按车型直接微调。

### 3.3 《低压用电功耗.xlsx》纯函数解析契约（`engine/accessoryParser.ts`）

解析器严格设计为**纯函数 `parseLvAccessoryWorkbook(buffer: ArrayBuffer): AccessoryParseResult`**，不依赖 DOM 或 Tauri API（UI 层复用 VPW 既有文件选择逻辑读取 `ArrayBuffer`，同时兼容浏览器 dev 模式与 Tauri 桌面端）：

1. **动态 Sheet 定位**：遍历 `wb.SheetNames`，寻找首 5 行内同时包含「设备」与「连续运行功耗」（或「额定功耗」）列头的目标 Sheet，**禁止硬编码 `Sheet1`**（实表为 `Sheet2`）。
2. **列头归一化**：匹配前移除所有空白字符、全角括号 `（）` 转半角 `()` 并转小写，再按关键词集合模糊匹配 `设备`、`小类`、`工作类型`、`额定功耗`、`连续运行功耗`。
3. **数值与公式清洗**：正则剥离末尾单位（`W`/`w`/`kW`/`A`/`mA`）与空白再 `parseFloat`（兼容 `E2: "385W"`），若单位为 `kW` 则乘 `1000`；公式单元格直接读取 SheetJS 缓存值 `cell.v`（如 `EPS控制器` `F11=3.484`, `G11=0.169`）。
4. **连续功耗与占空比优先级（关键防坑）**：
   - **以 `G` 列「连续运行功耗」为第一优先级**，压过 `D` 列「工作类型」文本（防止 `EPS控制器` 标“连续使用”却按额定 `3.484 W` 误算高估 20 倍）；
   - 当 `G` 列有数值（含 `0`）：`continuousW = G`，若 `ratedW > 0` 则 `dutyCycle = clamp(continuousW / ratedW, 0, 1)`，否则 `ratedW = continuousW, dutyCycle = 1`；
   - 当 `G` 列为**空白（`None`）**（如 `远光灯*2` 的 `G17`）：明确按 **`0 W`（`dutyCycle = 0`）** 处理，并在导入预览 `warnings` 中提示。
5. **父设备向下继承 & 汇总行截断过滤**：同时兼容 SheetJS `!merges` 合并区间与“非合并但 `A` 列空、`B` 列非空”的向下填充（兼容 `Row 15–25 灯具`）；遇到包含 `总计`/`合计`/`Total` 的表尾总计行时立即 **`break` 终止扫描**（防止第 37–38 行等表尾备注/汇总续行被误解析为 0 W 设备），同时跳过中间 `小计` 行、全空行及最大/额定/连续三项功耗列全空的行；截断超过 200 条的异常长表并告警。
6. **导入模式联动**：在 `AccessoryDetailModal` 确认导入后，默认覆盖当前 `lvDevices` 并自动切换 `accessoryMode = 'detail'`（保留原 `lvSummaryWatts` 不覆盖），作为单次原子 Undo 提交。

### 3.4 车型预设覆写矩阵、VPW 活体资产电量带入与 `loadView` 绑定

1. **车型预设切换覆写规则**：切换 `VEHICLE_PRESETS` 时，仅更新 `referenceBatteryKwh`、`selectedPackKwh` 与 `candidatePacksKwh`（`delivery_1t2`: 基准 15 / `[10,15,20,28]`；`robovan_2t5`: 基准 30 / `[20,30,42,53]`；`micro_truck_4t2`: 基准 53 / `[42,53,66,82,100]`；`sweeper_2t0`: 基准 30 / `[20,30,42,55]`），**保留用户自定义的工况表、附件底表与反向目标**。
2. **VPW 资产库受控属性「电量」只读导入**：在 `types.ts` 的 `BenchmarkVehicle` 上新增可选字段 `batteryCapacityKwh?: number`（不污染纯动力学 `VehiclePhysicsParams`），由 `engine/assetMapper.ts` 从活体资产的受控属性「电量」（匹配 `电量`/`电池容量`/`储能装置总储电量`，兼容 `Wh → kWh` 换算）只读提取。导入活体资产电量时，仅将该电量去重升序加入 `candidatePacksKwh`（可选同步切换 `selectedPackKwh`），**不自动覆写 `referenceBatteryKwh`**（避免基准质量耦合锚点漂移）；若资产缺失电量属性则保持当前电池状态不变、按钮置灰并提示；`BenchmarkOverrideModal` 对 `batteryCapacityKwh` 保持只读展示（V1 不开放手动覆写），且绝不反向写回资产库磁盘。
3. **`loadView`（载荷状态与双包络）绑定矩阵**：

| 界面元素 | `loadMode = empty / full / custom`（单态） | `compareDualEnvelope = true`（双包络） |
|---|---|---|
| **顶部 KPI 条 & 能耗拆解图** | 按当前 `activeAlpha` 计算 | 主值按当前 `activeAlpha`，附带「空载 vs 满载」双态续航区间徽标 |
| **多电池 × 多工况续航矩阵** | 每个勾选工况占 1 行（按当前 `activeAlpha`） | 每个勾选工况展开「满载 / 空载」双子行对比 |
| **电量-续航曲线图** | 实线（耦合自重）+ 虚线（固定车重参考） | 当前 `activeAlpha` 实线 + 满载/空载双虚线包络带 |
| **反向电池选型求解** | 按当前 `activeAlpha` 求解 | 固定取**满载（$\alpha = \max(1, \alpha_{\text{active}})$）最严苛态**求解，卡片明示「基于满载」 |

### 3.5 全局不变量与校验契约

引擎入口先执行两级校验（与 `longitudinalModel.ts` 一致）：
- **硬不变量（短路返回 `valid: false`）**：`curbWeightKg <= 0`、`payloadKg < 0`、`drivetrainEfficiency ∉ (0, 1]`、任一效率/比例字段 $\notin (0, 1]$（`batteryDischargeEfficiency` 允许 `1.0`）、`packEnergyDensityWhKg <= 0`、`scenarios.length === 0`、`segments.length === 0`、任一 $v_i < 0$ 或 $w_i < 0$、$|W_{\text{sum}} - 100| > 0.01$、开启耦合时 $m_{\text{glider}} < 0.2 m_0$；
- **自动规范化与软告警（`warnings`）**：`candidatePacksKwh` 自动过滤 $\le 0$、去重并升序排列（允许 1~6 档，空数组回退 `[referenceBatteryKwh]`）；`regenRecoveryRatio` 超出热力学上限时钳制并输出提示；$\Delta m > 0$ 超出基准满载总质量时输出 `gvwExceeded` 告警。

---

## 4. 界面信息架构、三大可视化与护栏合规

### 4.1 融入 `DynamicsSelection`（第 6 视图）与组件职责

- **主区 `Segmented` 扩展**：在 `DynamicsSelection.tsx` 现有 5 个选项（`drive` / `braking` / `feasible` / `inverse` / `matrix`）之后追加 **`⑥ 电池与工况续航`（`value: 'battery'`）**；为避免 6 项在常规桌面宽度换行挤压，Flex 内层 `Segmented` 包裹容器使用 `min-w-0 overflow-x-auto`（右侧操作区保持 `shrink-0`）配合紧凑标签。
- **左侧栏拆分防膨胀**：`ParameterSidebar.tsx` 当前已达 33 KB，新增独立子组件 **`BatteryParamsSection.tsx`** 承载电池/效率/耦合参数表单（含对全局共享的 $\eta_t$ 与 `maxRegenPowerKw` 的来源标注），由 `ParameterSidebar.tsx` 按分组挂载。
- **顶部 5 格 KPI 摘要条（`KpiSummaryBar.tsx` 切至 `'battery'` 态时固定展示 5 格）**：
  1. **主工况续航里程**：`XXX.X km`（无解显示 `—`，附等效均速 `XX.X km/h`）；
  2. **连续作业时长**：`XX.X h`（无解显示 `—`）；
  3. **综合百公里电耗**：`XX.X kWh/100km`（$\bar{v}=0$ 显示 `—`，附附件功耗占比 `XX%`）；
  4. **反向推荐最小电量**：`XX.X kWh` → 匹配标准包 `XX kWh`（或无解状态文案）；
  5. **自重变化与载重校验**：`±XXX kg`（附 `common/StatusDot`：正常绿 / `gvwExceeded` 橙红预警）。

### 4.2 视图内部布局与三大核心可视化

1. **上区（工况分段编辑器 + 附件配置卡片 + 反向目标卡片）**：
   - 左半：多工况切换标签（至少保留 1 套工况、每套至少 1 段）+ 分段表（段名/车速/坡度/时间占比 + 只读里程占比列），底部显示占比总和校验条、「一键归一化」、$k_{\text{dyn}}$ 与再生开关；
   - 右半：**附件能耗卡片**（快速汇总输入框 + 「管理低压明细 / 导入 Excel」按钮打开 `AccessoryDetailModal` + 当前工况高压环境/作业负荷一键预设）与**反向目标卡片**（双目标勾选框 + 理论最小电量/推荐标准包/余量展示）。
2. **下区（三大核心可视化，原生响应式 SVG + `common/DataTable`）**：
   - **图 ① 六维能耗构成拆解图（`EnergyBreakdownChart.tsx`）**：水平堆叠条形图 + 占比明细表，净再生负项独立绘于零轴左侧，副注机械制动耗散参考值；
   - **表 ② 多电池 × 多工况续航对照矩阵**：基于 `common/DataTable`（无 `virtual`），列头标电量与 $\Delta m$，单元格双显 `XXX km / X.X h`，未达反向目标标红预警、经济达标档高亮推荐徽标；单工况权重异常时仅该行显示异常占位，不阻塞其余有效工况；
   - **图 ③ 电量-续航曲线图（`BatteryRangeCurveChart.tsx`）**：X 轴取 `[0, max(candidatePacksKwh, recommendedPackKwh, referenceBatteryKwh) * 1.15]` 等距采样 30 点，实线（耦合自重）vs 虚线（无增重参考），叠加目标线、反向交点与候选包散点；支持切换 Y 轴（里程 km / 时长 h）。

### 4.3 快照兼容、三格式报告与 UI 护栏合规

- **旧快照向后兼容（`useDynamicsSnapshots.ts`）**：保持存储键 `vpw:dynamics:snapshots:v1` 与 `schemaVersion: 1` 不变，避免清空老用户存档；读取与恢复时通过纯函数 `sanitizeBatteryRangeState(raw?.batteryRange, fallbackPresetId)` 补齐缺失字段、校验 `Number.isFinite` 并修复悬空 `activeScenarioId`；沿用现有 20 条 FIFO 淘汰与 `QuotaExceededError` 捕获机制。
- **Undo/Redo 规则（`useDynamicsParams.ts`）**：`batteryRange` 业务修改纳入模块 50 步 Undo 栈（按 `fieldKey` 300 ms 合并）；「一键归一化」「导入 Excel 附件」「恢复存档」各记为 1 次原子撤销步；纯视图态 `activeScenarioId` 不入栈，但每次 Undo/Redo 恢复 `scenarios` 后（以及 `sanitizeBatteryRangeState` 清洗时）若当前 `activeScenarioId` 已不在 `scenarios` 中，自动回退至 `scenarios[0].id`，杜绝悬空选态。
- **三格式报告扩展（`engine/reportBuilder.ts`）**：
  - **HTML**：新增「电池选型与工况续航分析」章节，内嵌强制亮色静态 hex SVG（能耗拆解图 + 电量-续航曲线图，**零 DOM 依赖、零 `var(--` 残留**）及多电池×多工况矩阵表；
  - **Markdown**：新增工况表、低压连续功耗汇总、多电池×多工况矩阵表与反向选型结论；
  - **CSV**：延续 UTF-8 BOM（`\uFEFF`）+ 逗号/引号转义，追加电池×工况续航对照明细段。
- **UI 护栏合规（`uiConsistency.test.ts`）**：全量使用 `Segmented`、`common/StatusDot`、`common/DataTable`、`common/ExportActionButton` 及语义 CSS Token（`--bg-1..3`、`--text-1..3`、`--brand`、`--ok`、`--warn`、`--bad`），页面 SVG 配色收口在 `charts/chartTheme.ts`。

---

## 5. 代码模块写边界与分阶段实施路线

### 5.1 完整写边界清单

- **新增文件（`src/components/DynamicsSelection/`）**：
  - `engine/rangeModel.ts`：纯函数物理引擎（分段校验归一化、单段驱动与下坡再生、母线净汇、六维守恒拆解、正向/反向质量耦合二分、矩阵与曲线采样）。
  - `engine/accessoryParser.ts`：纯函数 `ArrayBuffer` 解析器与默认 34 项低压设备底表。
  - `engine/__fixtures__/lv_accessory_sample.xlsx`（或由单测用 SheetJS 内存构造精确等价夹具，避免 CI 强耦合根目录临时文件）。
  - `BatteryParamsSection.tsx`：独立的电池/效率/耦合侧栏参数子组件。
  - `views/BatteryRangeView.tsx`：第 6 专题视图主容器。
  - `charts/EnergyBreakdownChart.tsx`、`charts/BatteryRangeCurveChart.tsx`：响应式 SVG 图谱（与 `reportBuilder.ts` 共享坐标与静态亮色 SVG 生成纯函数）。
  - `modals/AccessoryDetailModal.tsx`：低压设备明细管理与 Excel 导入预览弹窗。
  - `__tests__/rangeModel.test.ts`、`__tests__/accessoryParser.test.ts`：全覆盖单测。
- **受控修改文件**：
  - `types.ts`、`engine/constants.ts`、`engine/assetMapper.ts`（扩展 `BenchmarkVehicle.batteryCapacityKwh` 抽取）。
  - `useDynamicsParams.ts`、`useDynamicsSnapshots.ts`（扩展 `batteryRange` 状态、Undo 与旧快照迁移清洗）。
  - `DynamicsSelection.tsx`、`ParameterSidebar.tsx`、`KpiSummaryBar.tsx`、`TopBar.tsx`、`modals/SnapshotManagerModal.tsx`（排查摘要展示与第 6 视图接入）。
  - `engine/reportBuilder.ts`（扩展三格式报告章节与静态亮色 SVG）。

### 5.2 分阶段实施与验收标准

- **Phase 1（纯函数引擎 + 解析器 + 单测）**：完成 `rangeModel.ts`、`accessoryParser.ts` 与两套单测。
  - 必测断言清单：
    1. 占比总和 $|\sum w_i - 100| > 0.01$ 短路返回错误，归一化后总和严格等于 `100` 且全零时正确处理；
    2. 全怠速工况（$\bar{v} = 0$）正确输出时长 $T$、$R=0$、$C_{100}=\text{null}$，勾选里程目标返回 `infeasible_zero_speed`；
    3. 动态修正 $k_{\text{dyn,eff}}$ 不放大爬坡重力势能，且 `enableRegen = false` 时 $r_{\text{regen,eff}} = 0$；
    4. 驱动段、下坡再生段与附件共母线场景下，六维能耗拆解之和严格等于 $\bar{P}_{\text{total}}$（误差 $< 10^{-6}\ \text{kW}$），净负功耗返回 `net_regenerative` 不钳位 `0.05 kW`；
    5. 开启质量耦合时采用黄金分割+左支二分凹函数求解器，正反向严格闭环（$|R_{\text{fwd}}(E_{\text{nom,min}}) - R_{\text{req}}| < 0.05\ \text{km}$），下坡限功率工况不误判发散且收敛至最小根，不依赖 `selectedPackKwh` 做前置短路；底盘质量不足触发 `INVALID_GLIDER_MASS`，物理发散触发 `mass_spiral_infeasible`，超 2000 kWh 触发 `exceeds_max_pack_limit`；
    6. `accessoryParser` 实测解析兼容 `Sheet2`、全半角表头、`"385W"`、公式缓存值 `EPS控制器`、`灯具` 跨行继承与 `G17` 空白按 `0 W` 处理，33 项非空连续功耗真实逐项加总严格等于 **`781.821 W`**（与原表 `G36` 一致）。
- **Phase 2（UI 视图、图表、资产电量带入与 Excel 导入弹窗）**：接入第 6 视图、`BatteryParamsSection`、5 格 KPI、三大可视化与 `AccessoryDetailModal`。
- **Phase 3（快照迁移、三格式报告导出与全量回归）**：
  - 单测断言：旧版不含 `batteryRange` 的 `v1` 快照恢复不崩溃并补齐默认值；HTML 导出含完整静态亮色 SVG 且**不含 `var(--`**；CSV 以 `\uFEFF` 开头；Markdown 包含矩阵与反推结论。
  - 运行 `npm run check`（`eslint` → `typecheck` → `vitest run` 含 `uiConsistency.test.ts` → 全量 `build`）及亮/暗色浏览器验收。
