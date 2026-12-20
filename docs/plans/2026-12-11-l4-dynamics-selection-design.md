# L4 动力制动选型研究工作台 — 设计方案

> 日期：2026-12-11（EGM Round 1–3 修订：2026-12-12）｜ 状态：**已实施**
> 前置文档：`docs/plans/2026-11-27-vehicle-designer-v2-design.md`、`docs/plans/2026-10-15-ui-构件规范-design.md`、`CONTEXT.md`

---

## 1. 背景、定位与已确认共识

VPW 现有的「整车设计（`VehicleDesigner`）」侧重几何布置、感知盲区与装载效率，在动力与制动维度的计算较为简略（仅在 `deriveParams.ts` 中计算单点最大爬坡度与最高 rpm 限速，缺少电机峰值/额定双外特性曲线、动态轴荷转移、路面附着极限、L4 全链路制动减速度与停车距离，以及面向产品选型的反向指标求解与实车横向对标）。

经过 10 轮需求澄清，以下核心设计决策已达成一致共识：

| 序号 | 决策维度 | 已确认方案 |
|---|---|---|
| 1 | **载体与归属** | 作为 VPW 独立顶层研究模块，挂在左侧栏「配置与设计」分组下、与「整车设计」并列，命名**「动力制动选型」**（tab key `dynamics`）。 |
| 2 | **目标车型谱系** | 以 **L4 无人配送 / 城配物流车及轻型商用车** 为主（0.5–4.5 t、单级减速电驱、0–80 km/h），同时放开数值输入上限以兼容更大吨位与更高功率平台。 |
| 3 | **核心研究模式** | **双向一体 + 实车对标**：支持「调参看五维耦合曲线（正向研究）」与「输入指标反推电机/制动需求（反向选型）」，并可将 VPW 资产库中的车型资产投射至图谱进行横向对标。 |
| 4 | **动力与爬坡物理深度** | **工程选型级**：区分峰值/额定双外特性（恒扭矩区 + 恒功率区 + 最高转速），计入坡阻、滚阻、风阻及加速旋转质量系数 $\delta$；支持前驱（FWD）/后驱（RWD）/四驱（AWD）及动态轴荷转移与路面附着 $\mu$ 极限，明确诊断四类瓶颈（扭矩受限 / 功率受限 / 附着受限 / 转速受限）。 |
| 5 | **L4 制动减速度模型** | **全链路制动模型**：涵盖常规 / AEB / MRM 三档目标减速度、感知+决策+线控建压延迟的真实停车距离、下坡重力折减、制动轴荷前移/附着与防抱死边界（支持理想 EBD 与固定分配比 $\beta_f$ 切换）、以及电机制动贡献与前后轴机械制动力矩/单次制动功率反推。 |
| 6 | **质量工况机制** | 主视图支持「满载 / 空载 / 自定义载重」切换，关键图谱与反向选型判定支持一键叠加**「空载 vs 满载双包络」**，自动标注双态最严苛边界（满载卡爬坡与制动力矩，空载卡驱动/制动打滑与后轴先抱死）。 |
| 7 | **布局与专题视图** | 左参数/选型目标控制栏 + 右侧 `Segmented` 四大专题视图：① 驱动-爬坡外特性包络；② L4 制动减速度与安全距离；③ 二维可行域/敏感性图（叠加实车散点）；④ 反向选型边界汇总与多方案对标表。 |
| 8 | **资产库实车缺失参数策略** | **实测直取 + 统一假设补齐 + 显式标来源**：从资产直接解析质量、功率、扭矩、轮胎半径、轴距等；缺失的主减速比、质心高度、附着系数 $\mu$、L4 响应延迟默认沿用当前统一基准假设，并在界面显式标识「实测 vs 假设 / 覆写」，支持对单车手工覆写。 |
| 9 | **交付物与模块联动** | 本地多方案研究存档对比 + 报告导出（HTML 含内嵌静态矢量 SVG 图谱 / Markdown 选型结论 / CSV 对标表）+ 与「整车设计（`VehicleDesigner`）」双向参数互通。 |
| 10 | **推进方式** | 先输出本设计方案至 `docs/plans/` 审阅确认，确认后再分阶段编码实施。 |

---

## 2. 物理数学模型与公式体系

所有物理计算均沉淀在纯函数引擎中，**UI 层使用工程单位，引擎入口统一归一化为 SI 国际单位制**（$\text{kg}, \text{m}, \text{s}, \text{N}, \text{N}\cdot\text{m}, \text{W}, \text{rad}$），仅在输入/输出边界做单位换算（$\text{km/h}, \text{mm}, \text{kW}, \%$ 坡度）。角度与坡度一律采用精确三角函数：

$$\theta = \arctan\left(\frac{G_{\%}}{100}\right), \quad \sin\theta = \frac{G_{\%}}{\sqrt{100^2 + G_{\%}^2}}, \quad \cos\theta = \frac{100}{\sqrt{100^2 + G_{\%}^2}}$$

不做小角度线性近似，确保大坡度（20%–45%）工况下轴荷与切向重力计算严格准确。重力加速度取 $g = 9.81\ \text{m/s}^2$，标准空气密度默认 $\rho = 1.225\ \text{kg/m}^3$。

**全局物理不变量两级校验契约**（绝不静默抛未捕获异常）：
- **一级：结构性硬不变量**（几何/质量/传动非法：$m(\alpha) \le 0$、$L \le 0$、$r_w \le 0$、$h_g(\alpha) \le 0$、$i_g \le 0$、$\eta_t \notin (0, 1]$，或静态质心越界 $a(\alpha) \notin (0, L)$）：引擎入口**短路返回** `{ valid: false, errors: ValidationError[] }`，不执行后续物理计算，图谱与 KPI 渲染空态/错误态；
- **二级：关系性软不变量**（电驱包络越界：$T_{\text{rt}} > T_{\text{pk}}$ 或 $P_{\text{rt}} > P_{\text{pk}}$）：计算层按 $T_{\text{rt,eff}} = \min(T_{\text{rt}}, T_{\text{pk}})$、$P_{\text{rt,eff}} = \min(P_{\text{rt}}, P_{\text{pk}})$ 钳制后继续求解，同时返回非阻塞 `warnings` 供 UI 告警提示。

### 2.1 质量、载重双态与质心耦合

设整备质量为 $m_0$，额定载重为 $m_p$，当前载重系数 $\alpha \in [0, 1.5]$（`loadMode='empty'` 取 $0$，`'full'` 取 $1$，`'custom'` 取标量 `customLoadRatio`，扩展上限 2.0），总质量：

$$m(\alpha) = m_0 + \alpha \cdot m_p$$

设轴距为 $L$（m），空载质心距前轴距离为 $a_0$、质心高度为 $h_{g,0}$；货厢载荷中心距前轴距离为 $a_p$、载荷等效质心高度为 $h_{g,p}$。则任意载重态 $\alpha$ 下的合成质心位置为：

$$a(\alpha) = \frac{m_0 a_0 + \alpha m_p a_p}{m(\alpha)}, \quad b(\alpha) = L - a(\alpha), \quad h_g(\alpha) = \frac{m_0 h_{g,0} + \alpha m_p h_{g,p}}{m(\alpha)}$$

平路静态前、后轴荷占比分别为 $\lambda_f(\alpha) = b(\alpha)/L$ 与 $\lambda_r(\alpha) = a(\alpha)/L$。

**`loadMode` 与 `compareDualEnvelope` 交互矩阵**：
- `compareDualEnvelope === false`：仅计算并渲染当前 `loadMode` 对应的单条曲线与 KPI；
- `compareDualEnvelope === true`：无论 `loadMode` 为 `empty`、`full` 还是 `custom`，引擎均以当前 `loadMode` 作为**主实线曲线与 KPI 主值**，同时并行计算 $\alpha=0$（空载）与 $\alpha=1$（满载）叠加渲染为**虚线/阴影双包络**；双包络最严苛校验集合定义为 $\mathcal{A}_{\text{env}} = \{0, 1, \alpha_{\text{active}}\}$（当 `loadMode='custom'` 且超载 $\alpha_{\text{active}} > 1$ 时，$\alpha_{\text{active}}$ 同步纳入 KPI 最严苛边界徽标与反向选型交集校验）。

### 2.2 电驱峰值 / 额定双外特性模型

电驱系统分为**峰值外特性**（短时加速、极限爬坡，对应 $T_{\text{pk}}, P_{\text{pk}}$）与**额定/持续外特性**（长坡持续攀爬、最高持续车速，对应 $T_{\text{rt}}, P_{\text{rt}}$）。内部统一采用精确常数 $30000/\pi$（消除近似 `9550` 在基速点的 $0.007\%$ 跳变），且**优先判断超速截断**：

$$n_{\text{base}} = \frac{30000 \cdot P_{\text{kW}}}{\pi \cdot T_{\max}}, \quad T_m(n) = \begin{cases} 0, & n > n_{\max} \text{（最高转速截断，最高优先级）} \\ T_{\max}, & 0 \le n \le \min(n_{\text{base}}, n_{\max}) \text{（恒扭矩区）} \\ \dfrac{30000 \cdot P_{\text{kW}}}{\pi \cdot n}, & n_{\text{base}} < n \le n_{\max} \text{（恒功率区）} \end{cases}$$

车速 $v$（$\text{m/s}$）与电机转速 $n$ 的映射关系（主减速比 $i_g$，车轮滚动半径 $r_w$）：

$$n(v) = \frac{60 \cdot v \cdot i_g}{2\pi r_w}, \quad v_{\text{base}} = \frac{1000 \cdot P_{\text{kW}} \cdot r_w}{T_{\max} \cdot i_g}, \quad v_{n\max} = \frac{2\pi r_w n_{\max}}{60 i_g}$$

折算到车轮上的总驱动力（计入传动总效率 $\eta_t$）：

$$F_t(v) = \begin{cases} 0, & v > v_{n\max} \\ \dfrac{T_{\max} \cdot i_g \cdot \eta_t}{r_w}, & 0 \le v \le \min(v_{\text{base}}, v_{n\max}) \\ \dfrac{1000 \cdot P_{\text{kW}} \cdot \eta_t}{v}, & v_{\text{base}} < v \le v_{n\max} \end{cases}$$

### 2.3 行驶阻力、动态轴荷与附着爬坡极限

在坡度角 $\theta$、车速 $v$ 下，整车稳态行驶阻力（滚动阻力 + 坡度切向分量 + 空气阻力）为：

$$F_{\text{res}}(v, \theta) = m g (f \cos\theta + \sin\theta) + \frac{1}{2} \rho C_d A v^2$$

#### 1) 上坡动态法向轴荷（考虑坡度角、纵向加速度与风阻力矩）

设纵向加速度为 $a_x$（稳态爬坡时 $a_x = 0$），迎风阻力 $F_w = \frac{1}{2}\rho C_d A v^2$（等效作用高度近似取 $h_g$），强制垂直静力平衡守恒：

$$F_{z,r}^{\text{raw}}(v, \theta, a_x) = \frac{m g (a \cos\theta + h_g \sin\theta) + (m a_x + F_w) h_g}{L}$$
$$F_{z,r} = \operatorname{clamp}\big(F_{z,r}^{\text{raw}},\ 0,\ m g \cos\theta\big), \quad F_{z,f} = m g \cos\theta - F_{z,r}$$

当 $F_{z,r}^{\text{raw}} > m g \cos\theta$（前轴离地抬头）时，触发 `wheelieWarning: true`。

#### 2) 路面附着上限与四类爬坡瓶颈

在路面附着系数 $\mu$ 下，车轮最大可用纵向附着力 $F_{\varphi}$：
- **FWD**：$F_{\varphi} = \mu F_{z,f}$；**RWD**：$F_{\varphi} = \mu F_{z,r}$；**AWD**：$F_{\varphi} = \mu m g \cos\theta$（隐含理想实时轴间扭矩分配假设，UI 备注说明）。

低速（$v \to 0, F_w \approx 0, a_x = 0$）**附着极限最大爬坡角** $\theta_{\varphi}$ 闭式解（先统一在坡度比 $\tan\theta$ 域与静力抬头上限 $b/h_g$ 取小，再取 $\arctan$，杜绝坡度与弧度量纲混用）：
- **FWD**：$\theta_{\varphi,\text{FWD}} = \arctan\left(\min\left(\frac{b}{h_g},\ \max\left(0,\ \frac{\mu b - f L}{L + \mu h_g}\right)\right)\right)$
- **RWD**：记 $t_{\text{raw}} = \mu h_g < L\ ?\ \max\left(0,\ \frac{\mu a - f L}{L - \mu h_g}\right) : (\mu a > f L\ ?\ +\infty : 0)$，则 $\theta_{\varphi,\text{RWD}} = \arctan\left(\min\left(\frac{b}{h_g},\ t_{\text{raw}}\right)\right)$
- **AWD**：$\theta_{\varphi,\text{AWD}} = \arctan\left(\min\left(\frac{b}{h_g},\ \max(0,\ \mu - f)\right)\right)$

任意车速 $v$ 下的抬头临界角 $\theta_{\text{tip}}(v)$（由 $F_{z,f}(v, \theta, 0) = 0$ 解析求得）：
- 若 $F_w(v) h_g \ge m g b$，则 $\theta_{\text{tip}}(v) = 0$；
- 否则 $\theta_{\text{tip}}(v) = \arccos\left(\dfrac{F_w(v) h_g}{m g \sqrt{b^2 + h_g^2}}\right) - \arctan\left(\dfrac{h_g}{b}\right)$。

**确定性二分求解契约**（对 $h(\theta) = \min(F_t(v), F_\varphi(v, \theta, 0)) - F_{\text{res}}(v, \theta) = 0$）：
- 若 $v > v_{n\max}$，短路返回 `{ gradePct: 0, bottleneck: 'rpm', clamped: false }`；
- 若 $h(0) \le 0$，短路返回 `{ gradePct: 0, bottleneck: ..., clamped: false }`；
- 求解上界 $\theta_{\text{cap}} = \min\big(\theta_{\text{tip}}(v),\ \arctan(1.0)\big)$；若 $h(\theta_{\text{cap}}) \ge 0$，返回 `gradePct = 100 * Math.tan(thetaCap)` 且 `clamped: true`；
- 否则在 $[0, \theta_{\text{cap}}]$ 上二分（终止条件：区间宽度 $< 10^{-5}\ \text{rad}$ 或达 60 次迭代），输出坡度百分比 `gradePct` 及主导瓶颈 `rpm | adhesion | torque | power`。

#### 3) 平路加速能力（耦合动态轴荷转移 + 旋转质量系数 $\delta$）

计入加速引发的动态轴荷后移 $\Delta F_z = m a_x h_g / L$，采用解析闭式解避免隐式代数环：
- **电机驱动力加速度**：$a_{x,\text{motor}}(v) = \dfrac{F_t(v) - F_{\text{res}}(v, 0)}{\delta \cdot m}$
- **抬头限制加速度**：$a_{x,\text{tip}}(v) = \dfrac{m g b - F_w h_g}{m h_g}$
- **AWD 附着极限加速度**：$a_{x,\varphi,\text{AWD}}(v) = \dfrac{\mu m g - F_{\text{res}}(v, 0)}{\delta \cdot m}$
- **耦合动态轴荷后的附着极限加速度**：
  - **FWD**：$a_{x,\varphi,\text{FWD}}(v) = \dfrac{\mu (m g b - F_w h_g) - L F_{\text{res}}(v, 0)}{m (\delta L + \mu h_g)}$
  - **RWD**：若 $\delta L > \mu h_g$，则 $a_{x,\varphi,\text{RWD}}(v) = \dfrac{\mu (m g a + F_w h_g) - L F_{\text{res}}(v, 0)}{m (\delta L - \mu h_g)}$；若 $\delta L \le \mu h_g$，先校验静态后轴附着力足以克服阻力（$\mu(m g a + F_w h_g) > L F_{\text{res}}(v, 0)$，否则取 $0$），满足时取 $\min\big(a_{x,\text{tip}}(v),\ a_{x,\varphi,\text{AWD}}(v)\big)$（确保后驱永不高于四驱）
  - **AWD**：$a_{x,\varphi,\text{AWD}}(v)$
- **最终瞬时加速度**：$a_x(v) = \min\big(a_{x,\text{motor}}(v),\ a_{x,\varphi}(v),\ a_{x,\text{tip}}(v)\big)$

**数值积分确定性契约**：梯形法步进 $\Delta v = 0.2\ \text{m/s}$ 计算 0–30 / 0–50 / 0–80 km/h 加速时间与距离。设最小加速度阈值 $\varepsilon_a = 0.05\ \text{m/s}^2$：任一步 $a_x(v_k) \le \varepsilon_a$ 或 $v_k \ge v_{n\max}$ 即终止，未达目标车速时返回 `{ reachable: false, timeSec: null, distanceM: null, vMaxAchievedKmh: v_k * 3.6 }`；到达目标车速的末步按精确 $\Delta v_{\text{last}} = v_{\text{target}} - v_k$ 截断积分。

### 2.4 L4 全链路制动减速度与安全停车距离

#### 1) 三档 L4 制动模式、统一滚阻口径与三段精确运动学

平台定义三档 L4 制动模式：`brakeNormalDecelMs2`（2.0）、`brakeAebDecelMs2`（6.5）、`brakeMrmDecelMs2`（3.8），初速 `brakeInitialSpeedKmh`（默认随目标极速）。纯延迟 $t_{\text{sys}} = t_{\text{sense}} + t_{\text{act}}$，建压爬坡时间 $t_{\text{rise}}$。

**统一滚阻与附着/硬件/翘尾上限口径**：
设滚阻附加项 $a_{\text{roll}} = \text{includeBrakeRollingResistance}\ ?\ g f \cos\theta_{\text{down}} : 0$（默认 `false` 保守安全，对全部模式统一生效）。
- **物理翘尾硬上限**：记 $z_{\text{tip}} = \dfrac{a(\alpha)\cos\theta_{\text{down}}}{h_g(\alpha)}$，则 $a_{\text{net,tip,phys}} = g(z_{\text{tip}} - \sin\theta_{\text{down}}) + a_{\text{roll}}$；
- **单轴硬件扭矩与附着耦合上限**（`maxFrontBrakeTorqueNm` / `maxRearBrakeTorqueNm` 默认为 `null`，按轴映射 $F_{b,f,\max} = T_{\max,f} \neq \text{null}\ ?\ T_{\max,f}/r_w : +\infty$、$F_{b,r,\max} = T_{\max,r} \neq \text{null}\ ?\ T_{\max,r}/r_w : +\infty$，单轴留空不覆盖另一轴硬件约束）：
  - **`'ideal_ebd'`**（耦合每轴硬件饱和与附着极限，杜绝后轴冗余硬件扭矩虚假补偿前轴不足）：
    $$z_{\max,\text{ebd}} = \min\left(z_{\text{tip}},\ \max\left\{z \ge 0 \;\middle|\; m g z \le \min\big(F_{b,f,\max},\ \mu F_{z,f}(z)\big) + \min\big(F_{b,r,\max},\ \mu F_{z,r}(z)\big)\right\}\right)$$
    右侧关于 $z$ 分段线性，按前后轴 4 种饱和组合（均附着 / 前硬件+后附着 / 前附着+后硬件 / 均硬件）直接求闭式解并取最小合法上界；
  - **`'fixed_ratio'`**（使用 `frontBrakeRatio` $\beta_f$，采用精确闭式解消除 $F_{z,r} \le 0$ 伪解，并按轴折入硬件上限 $z_{\text{hw},f} = \beta_f > 0\ ?\ \frac{F_{b,f,\max}}{\beta_f m g} : +\infty$、$z_{\text{hw},r} = \beta_f < 1\ ?\ \frac{F_{b,r,\max}}{(1-\beta_f) m g} : +\infty$）：
    $$z_{f,\max} = \begin{cases} \dfrac{\mu b(\alpha)\cos\theta_{\text{down}}}{\beta_f L - \mu h_g(\alpha)}, & \beta_f L > \mu h_g(\alpha) \\ +\infty, & \text{otherwise} \end{cases}, \quad z_{r,\max} = \frac{\mu a(\alpha)\cos\theta_{\text{down}}}{(1 - \beta_f)L + \mu h_g(\alpha)}$$
    $$z_{\max,\text{fixed}} = \min\big(z_{f,\max},\ z_{r,\max},\ z_{\text{hw},f},\ z_{\text{hw},r},\ z_{\text{tip}}\big)$$
    在极限点 $z_{\max,\text{fixed}}$ 处，若由后轴附着主导（$z_{\max,\text{fixed}} = z_{r,\max}$）且 $\beta_f < \beta_{\text{ideal}}(z_{\max,\text{fixed}})$，标记 `rearLockupFirst: true`（**空载后轴先抱死/甩尾风险**）。
- **实际净减速度**：记 $z_{\max} = \text{brakeAllocationMode} === \text{'ideal\_ebd'}\ ?\ z_{\max,\text{ebd}} : z_{\max,\text{fixed}}$，$a_{\text{net},\max} = g(z_{\max} - \sin\theta_{\text{down}}) + a_{\text{roll}}$，则 $a_{\text{net}} = \min\big(a_{\text{req}},\ a_{\text{net},\max},\ a_{\text{net,tip,phys}}\big)$（Stage 3 采用恒定净减速度解析模型，不含随速风阻以保持保守与解析闭环）。

**三段制动状态机**（$a_{\text{coast}} = g\sin\theta_{\text{down}} - a_{\text{roll}}$，建压斜坡总制动减速度增量 $a_{\text{brk}} = \max(0,\ a_{\text{net}} + a_{\text{coast}})$）：
- **状态 0（下坡失控）**：$a_{\text{net}} \le 0 \implies$ 返回 `{ status: 'runaway', stopDistanceM: null, stopTimeSec: null, safetyMarginM: null }`。
- **状态 1（纯延迟段早停）**：若 $a_{\text{coast}} < 0$ 且 $v_0 + a_{\text{coast}} t_{\text{sys}} \le 0$，取 $t_1 = -v_0 / a_{\text{coast}}$，$s_{\text{sys}} = \frac{1}{2} v_0 t_1$，$s_{\text{rise}} = s_{\text{full}} = 0$。否则 $v_1 = v_0 + a_{\text{coast}} t_{\text{sys}}$，$s_{\text{sys}} = v_0 t_{\text{sys}} + \frac{1}{2} a_{\text{coast}} t_{\text{sys}}^2$。
- **状态 2（建压爬坡段）**：若 $t_{\text{rise}} = 0$ 则 $v_2 = v_1, s_{\text{rise}} = 0$；否则若 $v(t_{\text{rise}}) = v_1 + (a_{\text{coast}} - a_{\text{brk}}/2) t_{\text{rise}} \le 0$（建压期已刹停），求正根 $t^* \in (0, t_{\text{rise}}]$，精确积分 $s_{\text{rise}} = v_1 t^* + \frac{1}{2} a_{\text{coast}} (t^*)^2 - \frac{a_{\text{brk}}}{6 t_{\text{rise}}} (t^*)^3$ 且 $s_{\text{full}} = 0$；未早停则 $v_2 = v(t_{\text{rise}})$，$s_{\text{rise}} = v_1 t_{\text{rise}} + \left(\frac{a_{\text{coast}}}{2} - \frac{a_{\text{brk}}}{6}\right) t_{\text{rise}}^2$。
- **状态 3（稳态减速度段）**：$s_{\text{full}} = \frac{v_2^2}{2 a_{\text{net}}}$，$t_{\text{full}} = \frac{v_2}{a_{\text{net}}}$。

总停车距离 $S_{\text{stop}} = s_{\text{sys}} + s_{\text{rise}} + s_{\text{full}}$，安全距离裕度 $\Delta S = D_{\text{sense}} - S_{\text{stop}}$。

#### 2) 制动轴荷前移、后轴防翘尾红线与理想分配 $\beta_{\text{ideal}}$

定义总地面制动力强度 $z_{\text{brk}} = \max\left(0,\ \dfrac{a_{\text{net}} - a_{\text{roll}}}{g} + \sin\theta_{\text{down}}\right)$，强制制动轴荷守恒钳位：

$$F_{z,f} = \operatorname{clamp}\left(\frac{m g (b(\alpha) \cos\theta_{\text{down}} + h_g(\alpha) z_{\text{brk}})}{L},\ 0,\ m g \cos\theta_{\text{down}}\right), \quad F_{z,r} = m g \cos\theta_{\text{down}} - F_{z,f}$$

- **后轴 5% 防翘尾告警红线（`stoppieWarning`，与 `wheelieWarning` 对称）**：
  $$z_{\max,\text{tip}} = \max\left(0,\ \frac{(a(\alpha) - 0.05\, L)\cos\theta_{\text{down}}}{h_g(\alpha)}\right)$$
  若 $a(\alpha) \le 0.05\,L$ 或 $z_{\text{brk}} > z_{\max,\text{tip}}$，置 `stoppieWarning: true`（硬极限已由 $a_{\text{net,tip,phys}}$ 兜底）。
- **理想分配比（I 曲线）**：$\beta_{\text{ideal}}(z_{\text{brk}}) = \dfrac{b(\alpha) \cos\theta_{\text{down}} + h_g(\alpha) z_{\text{brk}}}{L \cos\theta_{\text{down}}}$。

#### 3) 电机制动贡献与机械制动硬件需求反推

总地面所需制动力 $F_{\text{brk,total}} = m g z_{\text{brk}}$。电制动能力上限（`regenTorqueRatio` $k_{\text{regen}} \in [0, 1]$，低速退电算法常量 $v_{\text{regen,cut}} = 1.0\ \text{m/s}$）：

$$F_{\text{regen,cap}}(v) = \begin{cases} 0, & v < v_{\text{regen,cut}} \\ \min\left( \dfrac{k_{\text{regen}}\, T_{m,\text{pk}}(n(v)) \cdot i_g}{\eta_t r_w},\ \dfrac{1000\, P_{\text{chg,max}}}{v \cdot \eta_t},\ \mu F_{z,\text{drive}}(z_{\text{brk}}) \right), & v \ge v_{\text{regen,cut}} \end{cases}$$

通过 `brakeEnergyMode: 'mechanical_only' | 'regen_blended'`（默认 `'mechanical_only'`）控制核算口径：
- **`mechanical_only`（安全冗余底线）**：$F_{\text{regen,actual}} = 0$，前后轴机械制动力矩 $T_{\text{brk},f} = \beta_f F_{\text{brk,total}} r_w$，$T_{\text{brk},r} = (1-\beta_f) F_{\text{brk,total}} r_w$；
- **`regen_blended`（日常热分配与能耗分析）**：瞬时实际回馈力严格受当前驱动轴分配份额与总制动需求限幅（低速退电时由机械制动等量补齐以维持恒定减速度）：
  $$F_{\text{regen,actual}}(v, t) = \min\big(F_{\text{regen,cap}}(v),\ F_{\text{brk,drive}}(t),\ F_{\text{brk,total}}(t)\big), \quad F_{\text{mech,drive}}(v, t) = F_{\text{brk,drive}}(t) - F_{\text{regen,actual}}(v, t) \ge 0$$
- **峰值机械制动功率与摩擦热能**：
  - 峰值功率取建压段与稳态段的真实最大值：$P_{\text{brk,peak}} = \max\Big(F_{\text{brk,total}} v_2,\ \max_{\tau \in [0, t_{\text{rise}}]} F_{\text{brk}}(\tau) v(\tau)\Big) / 1000\ (\text{kW})$；
  - 有效制动距离 $S_{\text{brk}} = s_{\text{rise}} + s_{\text{full}}$；电制动回馈能量 $E_{\text{regen}}$（`'mechanical_only'` 取 0）分段积分以消除下坡建压期 $v(\tau)$ 非单调失真：
    - **Stage 2（建压段 $\tau \in [0, t_{\text{end}}]$，$t_{\text{end}} = t^*$ 或 $t_{\text{rise}}$）**：时间域固定步长 $\Delta\tau = \min(0.01\ \text{s}, t_{\text{end}}/20)$ 梯形积分 $\int_0^{t_{\text{end}}} F_{\text{regen,actual}}(v(\tau), \tau)\cdot v(\tau)\,\mathrm{d}\tau$；
    - **Stage 3（稳态段 $v \in [\max(0, v_{\text{regen,cut}}), v_2]$）**：速度域 $\Delta v = 0.2\ \text{m/s}$ 梯形积分 $\sum F_{\text{regen,actual}}(\bar{v}_k)\,\Delta s_k$；
  - 总机械摩擦热能（同步扣除开启滚阻时的滚阻做功 $m a_{\text{roll}} S_{\text{brk}}$）：
    $$E_{\text{brk}} = \max\left(0,\ \frac{1}{2} m v_1^2 + (m g \sin\theta_{\text{down}} - m a_{\text{roll}}) S_{\text{brk}} - E_{\text{regen}}\right) / 1000\ (\text{kJ})$$

### 2.5 反向指标选型求解器（Requirements → Hardware Envelope）

**解耦求解顺序**（避免旧电机 $T_{\text{pk}}$ 偏小导致 $i_{g,\min} > i_{g,\max}$ 死锁无法升级电机）：
1. **最高转速速比上限与有效速比**：$i_{g,\max} = \dfrac{2\pi r_w n_{\max}}{60 (v_{\max,\text{req}}/3.6)}$；取有效速比 $i_{g,\text{eff}} = \min(i_g, i_{g,\max})$（同时仍用当前 $T_{\text{pk}}$ 算出 $i_{g,\min}$ 供「当前电机速比可行窗口」诊断，`gearWindowEmpty: true` 仅提示“不换电机仅调速比无解”，不阻塞回填升级后的电机参数）。
2. **最低峰值扭矩 $T_{\text{pk,min}}$ 与持续额定扭矩 $T_{\text{rt,min}}$**：
   - 峰值爬坡（$G_{\text{pk,req}}$ @ $v_{\text{pk,climb}}$）：$F_{\text{req,peak}} = F_{\text{res}}(v_{\text{pk,climb}}, \theta_{\text{pk}})$，$T_{\text{pk,min}} = \dfrac{F_{\text{req,peak}} r_w}{i_{g,\text{eff}} \eta_t}$；同步校验空/满载附着，不足则标 `adhesion_insufficient`。
   - 持续爬坡（$G_{\text{rt,req}}$ @ $v_{\text{rt,climb}}$）：$F_{\text{req,rt}} = F_{\text{res}}(v_{\text{rt,climb}}, \theta_{\text{rt}})$，$T_{\text{rt,min}} = \dfrac{F_{\text{req,rt}} r_w}{i_{g,\text{eff}} \eta_t}$。
3. **最低额定功率 $P_{\text{rt,min}}$**：$P_{\text{climb,rt}} = \frac{F_{\text{req,rt}} v_{\text{rt,climb}}}{1000\eta_t}$，$P_{\text{vmax}} = \frac{F_{\text{res}}(v_{\max,\text{req}}, \theta_{\text{vmax}}) v_{\max,\text{req}}}{1000\eta_t}$，$P_{\text{rt,min}} = \max(P_{\text{climb,rt}}, P_{\text{vmax}})$。
4. **最低峰值功率 $P_{\text{pk,min}}$**：取 $T_{\text{eff}} = \max(T_{\text{pk}}, T_{\text{pk,min}}, T_{\text{rt,min}})$（确保持续爬坡目标高于峰值目标时不违背 $T_{\text{rt}} \le T_{\text{pk}}$）与 $i_{g,\text{eff}}$，下界 $P_{\text{lo}} = \max(P_{\text{rt,min}}, P_{\text{climb,pk}})$，动态倍增上界 $P_{\text{hi}}$（起于 $\max(1000\ \text{kW}, 2 P_{\text{lo}})$，硬上限 `4000 kW`）做平台期预检；若 $t_{\text{sim}}(P_{\text{hi}}) > t_{\text{acc,req}}$、或 $P_{\text{lo}} > 4000\ \text{kW}$ / 求解非有限，返回 `{ feasible: false, reason: 'infeasible_torque_or_adhesion' }`，否则二分求 $P_{\text{pk,min}}$。
5. **制动硬件底线、$\mu_{\min}$ 与 $v_{\text{safe}}$**（以 `sizingBrakeMode` 为基准，与 2.4 `brakeAllocationMode` & `includeBrakeRollingResistance` 口径完全对齐）：
   - 记 $z_{\text{req}} = \max\big(0, (a_{\text{req}}-a_{\text{roll}})/g + \sin\theta_{\text{down}}\big)$；若 $z_{\text{req}} \ge \frac{a(\alpha)\cos\theta_{\text{down}}}{h_g(\alpha)}$（即 $F_{z,r} \le 0$ 物理翘尾奇点），标记 `stoppie_infeasible` 并返回 `muMin: null`；
   - 未翘尾时：`'ideal_ebd'` 下 $\mu_{\min} = z_{\text{req}}/\cos\theta_{\text{down}}$，`'fixed_ratio'` 下取 $\max(\varphi_f(z_{\text{req}}), \varphi_r(z_{\text{req}}))$；前后轴机械制动力矩底线 $T_{\text{brk},f/r,\min}$ 按当前 `brakeAllocationMode` 对应分配比（$\beta_{\text{ideal}}(z_{\text{req}})$ 或 $\beta_f$）反推；
   - $v_{\text{safe}}$ 在 $[0, v_{\max,\text{cap}}]$ 二分 $S_{\text{stop}}(v_0) \le D_{\text{sense}}$（$a_{\text{net}}\le 0$ 时返回 `0`）；
   - 开启 `compareDualEnvelope === true` 时，跨 $\alpha \in \mathcal{A}_{\text{env}} = \{0, 1, \alpha_{\text{active}}\}$ 取最严苛包络 $\max(\mu_{\min})$、$\max(T_{\text{brk},f/r,\min})$ 与 $\min(v_{\text{safe}})$（任一工况触发 `stoppie_infeasible` 即整体标为不可行）。

**「一键按反向推荐值回填左侧参数」原子提交规则**：
- 当驱动求解出现根本不可行（`adhesion_insufficient`、`infeasible_torque_or_adhesion`、或 $P_{\text{pk,min}}$ 非有限/触及 `4000 kW` 封顶）时禁用按钮并高亮物理冲突；
- 可行时在内存先算完整补丁（对峰值扭矩与峰值功率做向上包络以兼容持续目标高于峰值目标的场景），统一校验 $T_{\text{rt,min}} \le T_{\text{rt}} \le T_{\text{pk}}$ 与 $P_{\text{rt}} \le P_{\text{pk}}$ 后作为**单次 Store 原子提交**写入（记为 Undo 栈 1 步），更新 5 个字段：
  1. `gearRatio = round2(i_g_eff)`；
  2. `motorPeakTorqueNm = ceilToStep(T_eff, 5)`（与求解 $P_{\text{pk,min}}$ 时的 $T_{\text{eff}} = \max(T_{\text{pk}}, T_{\text{pk,min}}, T_{\text{rt,min}})$ 一致）；
  3. `motorRatedPowerKw = Math.max(current, ceilToStep(P_rt_min, 1))`；
  4. `motorPeakPowerKw = Math.max(current, motorRatedPowerKw, ceilToStep(Math.max(P_pk_min, P_rt_min), 1))`；
  5. `motorRatedTorqueNm = Math.min(motorPeakTorqueNm, Math.max(current, ceilToStep(T_rt_min, 5)))`。

---

## 3. 参数边界、内置预设与数据契约

### 3.1 结构化参数分组与完整字段规格（4 子结构，50 项字段）

为避免切换车型预设误覆盖视图开关或选型目标，并清晰隔离对标资产与整车设计映射边界，`DynamicsWorkspaceState` 显式拆分为 4 组子类型（合计 `20 + 18 + 3 + 9 = 50` 项）：
- **`vehiclePhysics`**（质量、质心、电驱与传动、行驶阻力 20 项）：车型预设与 `BenchmarkVehicle` 的核心物理实体；
- **`brakingEnv`**（路面附着、三档制动、感知延迟、下坡、分配与电制动模式 18 项）：环境与 L4 制动基准；
- **`loadView`**（`loadMode`、`customLoadRatio`、`compareDualEnvelope` 3 项）：工况与视图状态（切车型预设不重置）；
- **`sizingTargets`**（峰值/持续爬坡、极速、加速与制动选型目标 9 项）：反向选型目标（切车型预设可选择保持或按预设同步）。

| 子结构 | 字段名 | 物理符号 | 单位 | 默认值（2.5t Robovan） | 常规范围 / 选项 | 扩展上限 |
|---|---|---|---|---|---|---|
| **`vehiclePhysics`** | `curbWeightKg` | $m_0$ | kg | 1450 | 300 – 4500 | 35000 |
| | `payloadKg` | $m_p$ | kg | 1050 | 0 – 3500 | 45000 |
| | `wheelbaseMm` | $L$ | mm | 2750 | 1200 – 4500 | 8000 |
| | `cgEmptyFromFrontMm` | $a_0$ | mm | 1280 | 400 – 3500 | 6000 |
| | `cgHeightEmptyMm` | $h_{g,0}$ | mm | 560 | 300 – 1400 | 2200 |
| | `payloadCgFromFrontMm` | $a_p$ | mm | 1850 | 400 – 4000 | 6500 |
| | `payloadCgHeightMm` | $h_{g,p}$ | mm | 1050 | 400 – 1800 | 2800 |
| | `driveType` | - | enum | `'RWD'` | `'FWD' \| 'RWD' \| 'AWD'` | - |
| | `motorPeakPowerKw` | $P_{\text{pk}}$ | kW | 75 | 5 – 250 | 1000 |
| | `motorRatedPowerKw` | $P_{\text{rt}}$ | kW | 38 | 3 – 150 | 600 |
| | `motorPeakTorqueNm` | $T_{\text{pk}}$ | N·m | 220 | 20 – 600 | 3500 |
| | `motorRatedTorqueNm` | $T_{\text{rt}}$ | N·m | 110 | 10 – 350 | 2000 |
| | `motorMaxRpm` | $n_{\max}$ | rpm | 10000 | 3000 – 18000 | 25000 |
| | `gearRatio` | $i_g$ | - | 10.5 | 3.0 – 25.0 | 45.0 |
| | `drivetrainEfficiency` | $\eta_t$ | - | 0.92 | 0.75 – 0.98 | 0.99 |
| | `wheelRadiusMm` | $r_w$ | mm | 318 | 180 – 550 | 700 |
| | `rotationalMassFactor` | $\delta$ | - | 1.05 | 1.02 – 1.15 | 1.30 |
| | `rollingResistance` | $f$ | - | 0.012 | 0.006 – 0.030 | 0.080 |
| | `dragCoeff` | $C_d$ | - | 0.42 | 0.25 – 0.85 | 1.20 |
| | `frontalAreaM2` | $A$ | $\text{m}^2$ | 2.85 | 0.8 – 6.5 | 12.0 |
| **`brakingEnv`** | `roadFrictionMu` | $\mu$ | - | 0.80 | 0.15 – 1.00 | 1.10 |
| | `brakeNormalDecelMs2` | $a_{\text{req,norm}}$ | $\text{m/s}^2$ | 2.0 | 0.5 – 4.0 | 6.0 |
| | `brakeAebDecelMs2` | $a_{\text{req,aeb}}$ | $\text{m/s}^2$ | 6.5 | 3.0 – 9.0 | 10.0 |
| | `brakeMrmDecelMs2` | $a_{\text{req,mrm}}$ | $\text{m/s}^2$ | 3.8 | 1.5 – 6.0 | 8.0 |
| | `brakeInitialSpeedKmh` | $v_0$ | km/h | 60 | 10 – 120 | 160 |
| | `senseDelayMs` | $t_{\text{sense}}$ | ms | 150 | 50 – 500 | 1000 |
| | `actDelayMs` | $t_{\text{act}}$ | ms | 80 | 20 – 300 | 500 |
| | `pressureRiseMs` | $t_{\text{rise}}$ | ms | 180 | 50 – 500 | 1000 |
| | `downhillGradePct` | $G_{\text{down}}$ | % | 0 | 0 – 25 | 40 |
| | `senseRangeM` | $D_{\text{sense}}$ | m | 60 | 10 – 200 | 300 |
| | `frontBrakeRatio` | $\beta_f$ | - | 0.65 | 0.40 – 0.85 | 0.90 |
| | `brakeAllocationMode` | - | enum | `'ideal_ebd'` | `'ideal_ebd' \| 'fixed_ratio'` | - |
| | `brakeEnergyMode` | - | enum | `'mechanical_only'` | `'mechanical_only' \| 'regen_blended'` | - |
| | `includeBrakeRollingResistance` | - | bool | `false` | `false` \| `true` | - |
| | `maxRegenPowerKw` | $P_{\text{chg,max}}$ | kW | 35 | 0 – 150 | 500 |
| | `regenTorqueRatio` | $k_{\text{regen}}$ | - | 0.65 | 0 – 1.0 | 1.0 |
| | `maxFrontBrakeTorqueNm` | $T_{\max,f}$ | N·m | `null` | 可选硬件上限 | 30000 |
| | `maxRearBrakeTorqueNm` | $T_{\max,r}$ | N·m | `null` | 可选硬件上限 | 30000 |
| **`loadView`** | `loadMode` | - | enum | `'full'` | `'empty' \| 'full' \| 'custom'` | - |
| | `customLoadRatio` | $\alpha$ | - | 0.5 | 0 – 1.5 | 2.0 |
| | `compareDualEnvelope` | - | bool | `false` | `true \| false` | - |
| **`sizingTargets`** | `targetPeakGradePct` | $G_{\text{pk,req}}$ | % | 20 | 5 – 45 | 60 |
| | `targetPeakClimbSpeedKmh` | $v_{\text{pk,climb}}$ | km/h | 10 | 3 – 30 | 50 |
| | `targetSustainedGradePct` | $G_{\text{rt,req}}$ | % | 8 | 2 – 25 | 40 |
| | `targetSustainedClimbSpeedKmh` | $v_{\text{rt,climb}}$ | km/h | 25 | 10 – 60 | 80 |
| | `targetMaxSpeedKmh` | $v_{\max,\text{req}}$ | km/h | 60 | 15 – 120 | 160 |
| | `targetVmaxGradePct` | $G_{\text{vmax}}$ | % | 0 | 0 – 10 | 20 |
| | `targetAccSpeedKmh` | - | enum | `30` | `30 \| 50 \| 80`（km/h） | - |
| | `targetAccTimeSec` | $t_{\text{acc,req}}$ | s | 5.0 | 2.0 – 20.0 | 60.0 |
| | `sizingBrakeMode` | - | enum | `'aeb'` | `'normal' \| 'aeb' \| 'mrm'` | - |

### 3.2 内置典型 L4 车型预设与路面预设

车型预设仅覆写 `vehiclePhysics`（并可选同步 `sizingTargets.targetMaxSpeedKmh`），保留用户当前的 `loadView`、`brakingEnv` 及其他 `sizingTargets` 字段：

| 预设 ID | 名称 | $m_0/m_p$ (kg) | $L/a_0/h_{g,0}/a_p/h_{g,p}$ (mm) | 驱动 | $P_{\text{pk}}/P_{\text{rt}}$ (kW) | $T_{\text{pk}}/T_{\text{rt}}$ (N·m) | $n_{\max}/i_g/r_w$ | $C_d/A$ | 极速 (km/h) |
|---|---|---|---|---|---|---|---|---|---|
| `delivery_1t2` | 末端无人配送车（1.2t） | 720 / 480 | 1850 / 880 / 480 / 1220 / 820 | RWD | 20 / 10 | 95 / 48 | 8000 / 11.2 / 265 | 0.48 / 1.65 | 40 |
| `robovan_2t5` | 城配标准 Robovan（2.5t，默认） | 1450 / 1050 | 2750 / 1280 / 560 / 1850 / 1050 | RWD | 75 / 38 | 220 / 110 | 10000 / 10.5 / 318 | 0.42 / 2.85 | 60 |
| `micro_truck_4t2` | 重载无人轻微卡（4.2t） | 2250 / 1950 | 3360 / 1520 / 680 / 2380 / 1320 | RWD | 115 / 60 | 320 / 165 | 10000 / 11.8 / 365 | 0.55 / 3.90 | 75 |
| `sweeper_2t0` | 园区无人清扫车（2.0t） | 1400 / 600 | 2100 / 980 / 620 / 1450 / 1080 | FWD | 35 / 18 | 140 / 72 | 7500 / 12.6 / 285 | 0.62 / 2.40 | 30 |

**4 套路面预设**（联动切换 `roadFrictionMu` 与 `rollingResistance`）：干沥青（`0.85 / 0.012`）、湿沥青（`0.55 / 0.014`）、地库湿环氧（`0.35 / 0.010`）、雨雪低附（`0.20 / 0.020`）。
- **滚阻 $f$ 覆盖优先级（Last-Write-Wins）**：车型预设与路面预设均影响 `rollingResistance`，按用户最近一次显式选择的预设生效（切车型预设套用车型基线 $f$，随后切路面预设则由路面预设 $f$ 覆盖，滚阻控件旁显示当前来源徽标）。

### 3.3 VPW 资产库实车映射与来源契约

遵循 `CONTEXT.md` 术语，资产库中每台车型数据统称「资产（Asset）」。轮胎规格解析直接引入 `src/components/VehicleDesigner/parseParams.ts` 的 `parseTireDetails`，其余字段抽取复用 `VehicleDesigner/engine/assetBridge.ts` 抽离的公共解析器。

```ts
export type ParamSource = 'measured' | 'assumed' | 'override';
export type BenchmarkParamKey = keyof VehiclePhysicsParams;

export interface BenchmarkVehicle {
  id: string;                              // 去重主键：资产 instanceKey（由 buildVehicleInstanceKey 生成）
  displayName: string;                     // 资产别名或车型名
  sourceFileName: string;                  // 溯源资产文件名（只读展示）
  physics: VehiclePhysicsParams;           // 合并后的物理参数副本（按值持有）
  sources: Record<BenchmarkParamKey, ParamSource>;
  measuredValues: Partial<Record<BenchmarkParamKey, number | string>>;
}
```

- **覆写独立状态层与只读红线**：对标覆写存储在独立状态 `benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>` 中，合成视图按 `override → measured → assumed` 优先级计算；**绝不反向写入 VPW 资产库磁盘文件**。点击「恢复实测值」仅清除对应覆写键并回落至 `measuredValues`（若无实测则回落至 `assumed`）。重复导入相同 `instanceKey` 时保留已有覆写并刷新 `measuredValues`。

---

## 4. 界面信息架构、四大专题图谱与交互设计

### 4.1 整体三段式工作台布局

1. **顶栏（Toolbar）**：
   - 左区：车型预设快选 + 载重工况（`Segmented`：`满载` / `空载` / `自定义` + 「双包络对比」Switch）+ 路面附着快选。
   - 右区：引入资产库车型（带已入组数量徽标）+ 研究存档（保存 / 管理）+ `common/ExportActionButton`（HTML / Markdown / CSV）+ 「同步至整车设计 / 从整车设计导入」。
2. **左侧控制栏（宽 `320px–360px`，可折叠）**：
   - `Segmented` 切换「整车与硬件参数」vs「选型目标与 L4 约束」+ `common/SearchInput` 过滤。
3. **右侧主分析区**：
   - **顶部固定 5 格 KPI 摘要条**：① 峰值/额定最大爬坡度（附瓶颈图标）；② 目标加速时间（0–30 / 0–50 / 0–80 km/h）；③ AEB 停车距离与安全裕度 $\Delta S$（附 `common/StatusDot`）；④ 反推最低需求（$T_{\text{pk,min}} / P_{\text{rt,min}} / P_{\text{pk,min}}$）；⑤ 综合可行性判定。
   - **专题切换条**：`Segmented` 切换四大研究专题视图。

### 4.2 四大专题视图（原生响应式 SVG）

- **视图 ①（驱动-爬坡外特性包络）**：峰值实线 + 额定虚线 + 阻力线 + 附着上限 + $v_{\text{base}}/v_{n\max}$；双包络时主载重实线 + 空/满载虚线包络；副图绘 $a_x(v)$ 与 $v(t)$。
- **视图 ②（L4 制动减速度与安全距离）**：图 A 常规/AEB/MRM 距离曲线 + 三段堆叠面积 + $D_{\text{sense}}$ 交点 $v_{\text{safe}}$；图 B 轴荷前移、5% `stoppieWarning` 红线、$\beta_{\text{ideal}}$ vs $\beta_f$（标空载后轴先抱死区）与电/机械制动力分解。
- **视图 ③（二维可行域与敏感性分析 + 实车散点）**：4 组预设切片（$m\times T_{\text{pk}}$、$P_{\text{pk}}\times T_{\text{pk}}$、$i_g\times n_{\max}$、$m\times a_{\text{AEB}}$）+ 自由 X/Y 选轴。
  - **锁定唯一渲染交互策略**：网格爬坡判定采用 $O(1)$ 直接不等式；**滑块拖拽 `preview` 期间仅实时移动当前工作点标星，松手 `onChangeComplete` 后 150ms 防抖计算 `50×50` 全分辨率网格**。未引入资产时正常渲染可行域并显示「引入资产库实车对标」引导按钮。
- **视图 ④（反向选型边界汇总与多方案对标表）**：上半区硬件需求卡片 + 一键回填；下半区 `common/DataTable` + `common/tablePresets`（`pagePagination()`）+ `common/SearchInput` + `common/FacetChips` + `common/StatusDot`。
  - **行内快改 vs 弹窗职责**：行内编辑严格限定 4 字段（`gearRatio`、`driveType`、`motorMaxRpm`、`cgHeightEmptyMm`），非法值或越界失焦自动回滚并轻提示；`BenchmarkOverrideModal.tsx` 负责全量 `BenchmarkParamKey` 编辑、来源对比及单项/一键恢复实测值。

### 4.3 UI 护栏合规说明（`uiConsistency.test.ts`）

全量使用 `common/SearchInput`、`Segmented`、`common/StatusDot`、`common/FacetChips`、`common/ExportActionButton`、`common/DataTable` + `common/tablePresets`（无 `virtual`）与语义 CSS Token（`--bg-1..3`、`--text-1..3`、`--brand`、`--ok`、`--warn`、`--bad`），页面 SVG 对齐 `VehicleDesigner/Canvas/cadTheme.ts`。

---

## 5. 代码模块架构与跨模块集成

### 5.1 完整仓库写边界清单（新增 + 修改）

#### A. 新增文件（`src/components/DynamicsSelection/`：24 源码 + 7 单测）

```
src/components/DynamicsSelection/
├── DynamicsSelection.tsx          # 顶层工作台容器（三段式布局、快捷键与跨页信号消费）
├── types.ts                       # 四分组参数、BenchmarkVehicle、派生与反向求解类型
├── useDynamicsParams.ts           # 状态管理、模块内 Undo/Redo（50 步，按 fieldKey 300ms 合并）
├── useDynamicsSnapshots.ts        # 本地研究存档（vpw:dynamics:snapshots:v1，按值存储）
├── TopBar.tsx                     # 顶栏（预设、载重/双包络、路面、资产引入、存档、导出、整车联动）
├── ParameterSidebar.tsx           # 左侧控制栏（正向参数 / 选型目标切页、搜索过滤、折叠滑块）
├── KpiSummaryBar.tsx              # 顶部固定 5 格 KPI 摘要条
├── engine/
│   ├── constants.ts               # 物理常数、4 组默认基线、4 套车型与 4 套路面预设
│   ├── longitudinalModel.ts       # 纯函数：双外特性、阻力、动态轴荷、爬坡二分、耦合加速积分
│   ├── brakingModel.ts            # 纯函数：三段状态机、EBD/固定分配闭式解、电/机分配与热能
│   ├── inverseSolver.ts           # 纯函数：解耦反向求解、动态倍增二分、一键回填原子补丁
│   ├── sensitivityGrid.ts         # 纯函数：50×50 二维可行域网格扫描
│   ├── assetMapper.ts             # 纯函数：引入 parseParams.parseTireDetails + assetBridge 解析
│   ├── designerBridge.ts          # 纯函数：与 VehicleDesigner/types.ts 的显式双向字段适配
│   └── reportBuilder.ts           # HTML（内嵌纯函数亮色静态 SVG）/ Markdown / CSV 三格式导出
├── charts/
│   ├── chartTheme.ts              # 页面明暗双套配色 + 报告导出专用强制亮色静态 hex 调色板
│   ├── DriveEnvelopeChart.tsx     # 专题 ① SVG 图谱（与 reportBuilder 共享坐标计算纯函数）
│   ├── BrakingAnalysisChart.tsx   # 专题 ② SVG 双图
│   └── FeasibleRegionChart.tsx    # 专题 ③ 二维可行域与实车散点图谱
├── views/
│   └── InverseBenchmarkView.tsx   # 专题 ④ 反向硬件边界卡片、一键回填与 DataTable 对标表
├── modals/
│   ├── ImportAssetBenchmarkModal.tsx # 从 VPW 资产库多选引入实车
│   ├── SnapshotManagerModal.tsx      # 本地研究存档保存/加载/重命名/删除
│   └── BenchmarkOverrideModal.tsx    # 单车全量参数覆写、来源核对与一键恢复实测值
└── __tests__/
    ├── longitudinalModel.test.ts  # 速比不变性、精确 30000/π、动态轴荷加速、RWD 高附与抬头测试
    ├── brakingModel.test.ts       # 三段退化状态机、stoppieWarning、固定 β_f 闭式解与能量守恒测试
    ├── inverseSolver.test.ts      # 峰值/持续分离、T_rt_min、动态上界、正反向闭合与一键回填测试
    ├── assetMapper.test.ts        # 资产映射、instanceKey 去重与 override→measured→assumed 测试
    ├── sensitivityGrid.test.ts    # 50×50 网格边界与耗时上限测试
    ├── designerBridge.test.ts     # 双向字段映射、质量扣除防负值与只读派生提示测试
    └── reportBuilder.test.ts      # HTML 静态亮色 SVG（无 var(--）、Markdown 与 CSV 三格式导出测试
```

#### B. 修改文件清单（显式写边界）

| 仓库相对路径 | 修改内容与理由 |
|---|---|
| `src/components/Layout/MainLayout.tsx` | `NAV_GROUPS` 的 `'system'` 分组新增 `{ key: 'dynamics', icon: <LineChartOutlined />, label: '动力制动选型' }`。 |
| `src/App.tsx` | 新增 `React.lazy` 懒挂载保活；监听 `pendingDynamicsTransfer` / `pendingDesignerTransfer` 并调用 `handleTabChange` 切换 `activeTab` 触发首次挂载。 |
| `src/store/vehicleStore.ts` | 新增一次性非持久化跨页信号 `pendingDynamicsTransfer`、`pendingDesignerTransfer`（不进入 `partialize`）。 |
| `src/components/VehicleDesigner/VehicleDesigner.tsx` | 增加「发送至动力制动选型」入口，消费 `pendingDesignerTransfer` 后立即清空并弹同步明细提示。 |
| `src/components/VehicleDesigner/useVehicleParams.ts` | 提供受控合并回填方法（兼容现有 Undo/Redo）。 |
| `src/components/VehicleDesigner/engine/assetBridge.ts` | 导出共用数值参数抽取辅助函数供 `assetMapper.ts` 复用（`parseTireDetails` 直接引自 `src/components/VehicleDesigner/parseParams.ts`，不改动 `parseParams.ts`）。 |
| `src/utils/reportExport.ts` | 向后兼容扩展 `ReportStatItem.value: number | string`；`buildReportSection(title, count: number | undefined, body, accent)` 支持 `count == null` 时省略 `.rp-count`（使用 `number | undefined` 而非中间可选参数，避免 TS1016 编译错误）。 |

### 5.2 跨模块集成、持久化与三格式导出契约

1. **与 `VehicleDesigner` 双向字段精确映射（`designerBridge.ts`）**：
   - **无损双向字段（单位均为 mm / kg / kW / N·m / km/h）**：`wheelbaseMm <-> wheelbase`、`wheelRadiusMm <-> wheelRadius`（当 `pendingDesignerTransfer` 回填 `wheelRadius` 且与 `VehicleDesigner` 现有 `tireSpec` 解析半径不匹配时，同步清空/解耦 `tireSpec` 以避免规格文本与半径冲突）、`payloadKg`、`motorPeakPowerKw`、`motorPeakTorqueNm`、`gearRatio`、`targetMaxSpeedKmh`、`dragCoeff`、`rollingResistance`、`drivetrainEfficiency`。
   - **单向导入字段（`VehicleDesigner DerivedMetrics → DynamicsSelection`）**：`frontalAreaM2`，以及可选参考质心 `cgXFromFrontAxleMm` / `cgHeightMm`（作为空载基准提示，反向回填时跳过）。
   - **派生导入 + 条件折算回填（`curbWeightKg`）**：正向从 `DerivedMetrics.curbWeightKg` 导入；回填 `VehicleDesigner` 时计算 `chassisMass = targetCurbWeightKg - (batteryMassKg + bodyMassKg + sensorKitMassKg)`，仅当 `chassisMass > 0` 时写入 `chassisMassOverrideKg`，若 `<= 0` 则保持既有 `chassisMassOverrideKg` 不变并弹出非阻断 toast 差异告警。
2. **本地研究存档与 Undo 生命周期（`useDynamicsSnapshots.ts` & `useDynamicsParams.ts`）**：
   - 存储键：`vpw:dynamics:snapshots:v1`，`schemaVersion: 1`，上限 20 条，第 21 条保存时 **FIFO 淘汰最旧存档**；全路径 `try/catch` 处理 `QuotaExceededError` 与损坏 JSON 自动重置。
   - **Snapshot-by-value**：存档按值保存完整的 `DynamicsWorkspaceState`、`BenchmarkVehicle[]` 与独立覆写层 `benchmarkOverrides`（仅存本地存档、绝不写回资产库磁盘；恢复存档即可完整复现对标状态）。
   - **Undo/Redo**：限定于 `DynamicsSelection` 模块内部（涵盖主参数与 `benchmarkOverrides`），上限 50 步，新操作清空 Redo 栈，滑块 300ms 合并按 `fieldKey`（格式 `<scope>:<id>:<field>`，如 `physics:self:gearRatio`、`override:<instanceKey>:gearRatio`）隔离；一键回填与存档恢复均各记为 **1 次原子撤销步**。
3. **HTML / Markdown / CSV 三格式报告导出（`reportBuilder.ts`）**：
   - 统一收口于 `reportBuilder.ts`：HTML 复用 `reportExport.ts` 并通过与图谱共享坐标纯函数的**强制亮色静态 hex SVG 生成器**（零 DOM 依赖、零 `var(--*)`）内嵌专题 ①②③；Markdown 复用 `buildMarkdownTable`；CSV 复用项目既有 UTF-8 BOM 下载机制，三格式均完整保留 `measured`/`assumed`/`override` 来源标签。

---

## 6. 分阶段实施路线与验证计划

### Phase 1：物理引擎与单元测试（纯函数先行）
- 实现 `types.ts`、`engine/constants.ts`、`longitudinalModel.ts`、`brakingModel.ts`、`inverseSolver.ts`、`sensitivityGrid.ts`。
- 跑通 4 组核心物理单测（`longitudinalModel.test.ts`、`brakingModel.test.ts`、`inverseSolver.test.ts`、`sensitivityGrid.test.ts`），断言精度：爬坡度相对误差 $< 0.1\%$、功率闭环误差 $< 0.05\ \text{kW}$、加速时间误差 $< 0.05\ \text{s}$，必测覆盖 `runaway`、`clamped:true`、`reachable:false`、`infeasible_torque_or_adhesion`、`stoppieWarning`、`rearLockupFirst`、电制动能量守恒、$P_{\text{pk}}\in(800, 1000]\ \text{kW}$ 大吨位样例与 `50×50` 耗时上限。

### Phase 2：工作台壳与三大矢量图谱
- 接入 `MainLayout.tsx` 与 `App.tsx` 懒挂载及跨页路由切换。
- 实现 `DynamicsSelection.tsx`、`TopBar.tsx`、`ParameterSidebar.tsx`、`KpiSummaryBar.tsx` 及专题 ①②③ 响应式 SVG 图谱。

### Phase 3：资产库实车对标、存档与整车设计互通
- 实现 `assetMapper.ts`、`ImportAssetBenchmarkModal.tsx`、`BenchmarkOverrideModal.tsx`、`InverseBenchmarkView.tsx`、`useDynamicsSnapshots.ts` 及 `designerBridge.ts`。
- 补齐 `VehicleDesigner.tsx`、`useVehicleParams.ts`、`vehicleStore.ts` 双向联动，跑通 `assetMapper.test.ts` 与 `designerBridge.test.ts`。

### Phase 4：报告导出、护栏检查与全量回归
- 扩展 `src/utils/reportExport.ts`，实现 `reportBuilder.ts` 并跑通 `reportBuilder.test.ts`（验证暗色模式且未切 Tab ①②③ 时导出的 HTML 含完整亮色静态 SVG、无 `var(--` 残留，以及 MD/CSV 输出正确）。
- 全量回归验证（按 `AGENTS.md` 执行）：
  1. `npm run check`（`eslint .` → `typecheck` → `vitest run` 含 `uiConsistency.test.ts` → `vite build` + `build:mobile` + `build:mcp`）。
  2. 通过 `npm run dev:mock` 浏览器验收亮/暗色模式、大吨位边界输入、自定义载重+双包络、10+ 资产库实车散点与跨页双向跳转。
  3. 全部通过后，将本设计方案状态更新为「**已实施**」。
