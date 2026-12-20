# VPW 整车设计 · 通用多传感器布置与 3D 立体盲区仿真设计方案（v6 · EGM Round 5 终版定稿）

- **日期**：2026-12-15
- **目标模块**：`src/components/VehicleDesigner/`（零新增一级侧边栏菜单，原生融合进「整车设计」）
- **参考样本**：`ZYT无人物流车硬件方案_v2.pdf`（卓驭 ClixPilot `3L+3R+11V+SA8650` 一体舱方案，作为内置预设之一，底层完全厂商无关）

---

## 1. 背景与架构决策

### 1.1 现状缺口
当前「整车设计」中感知布置仅有 3 个简化字段（`lidarSetbackMm`、`lidarVfovDownDeg`、`hasFrontBlindLidar`），只能估算单一的「车头正前方贴地盲区标量 `frontBlindSpotM`」，无法反映：
- 不同智驾公司套件中 **10–20 颗异构传感器**（激光雷达、双目/周视/鱼眼相机、毫米波雷达）在车身 `X / Y / Z` 不同位置与不同姿态角下的空间协同；
- **货厢、智驾前舱、底盘、冷机外机、车轮及支架本体** 对传感器视线造成的真实三维自遮挡；
- 不同目标高度（地面锥桶 `0.0m`、低矮儿童/宠物 `0.5m`、行人 `1.2m`）下的 360° 贴身盲区与异构冗余覆盖度。

### 1.2 集成决策、单一事实来源（SSOT）与向后兼容状态机
- **零菜单膨胀**：不新增侧边栏一级入口，直接作为「整车设计」左侧 `ParameterPanel` 的「感知」域 + `3D / 俯视 / 侧视` 视口叠层。
- **几何-感知强耦合**：调节车长、货厢高、前悬、轮径时，所有传感器世界坐标、车身自遮挡体、3D 视锥与 2D/3D 盲区切片同步重算。
- **单一渲染与计算通道（消除双轨状态机）**：
  1. 在 `VehicleParams` 中新增可选字段 `sensorKit?: SensorKitConfig`。**`sensorKit` 存在时为感知布置的唯一事实来源（SSOT）**。
  2. **老存档无损兼容与统一渲染通道**：当加载历史 `SavedConfig` 或导入文本配置缺失 `sensorKit` 时，`normalizeParams` 保持 `sensorKit: undefined`；系统通过确定性纯函数 `resolveActiveSensorKit(params)` 统一产出有效套件——若 `params.sensorKit` 存在则直接返回，若为 `undefined` 则调用 `deriveLegacySensorKit(params)` 将旧 3 字段（`lidarSetbackMm`、`lidarVfovDownDeg`、`hasFrontBlindLidar`）实时映射为等效单/双激光 `SensorKitConfig`，**绝不静默覆盖老存档数据**。
  3. **彻底移除旧 3D 双轨图元**：`Vehicle3D.tsx` 统一由 `SensorKit3D` 渲染（无论是多传感器套件还是老存档派生的单/双激光套件），彻底移除 `Vehicle3D.tsx` 原第 356–369 行的旧硬编码圆柱激光与第 379–405 行的旧红色地面盲区平面，杜绝双层叠影与死代码分支。
  4. **老存档物化与旧 3 字段显隐规则**：当 `params.sensorKit === undefined` 时，「感知」域底部展示旧 3 字段兼容控件并可继续调节；一旦用户在「感知」Tab 中切换套件预设或首次编辑/新增任意传感器，即将当前派生套件物化写入 `params.sensorKit`；此后 `params.sensorKit !== undefined` 时，旧 3 字段兼容区**完全隐藏**（彻底消除修改静默失效的陷阱）。
  5. **新建默认车与车型预设**：`INITIAL_PARAMS` 与新建车辆默认注入内置 **预设 A（卓驭 ClixPilot 3L+3R+11V）**；切换车型几何预设时保留用户当前 `sensorKit`（依托锚点自适应自动贴合新车身尺寸）。
  6. **下游规范态回写**：新增纯 TS 辅助函数 `evaluateCanonicalFrontBlindSpotM(params)`（固定规范基准态 `evalHeightM = 0, modalityFilter = 'all', includeRadarLowStatic = false`），供桌面端 `VehicleDesigner.tsx` 聚合 `effectiveDerived.frontBlindSpotM` 以及 `build:mcp` / 非 UI 单测同源复用，保持 `deriveParams` 纯函数无副作用且各端数值一致。
  7. **持久化策略**：`useSavedConfigs` 保持在 `localStorage` 完整内联存储 `sensorKit`（17 颗传感器约 `4 KB`，30 条上限仅 `~120 KB`，远低于 `5 MB` 配额）。`normalizeParams` 使用 Zod v4 宽容校验，合法则深拷贝透传，损坏则降级为 `undefined` 并记录告警；`deriveParams` 原样透传 `sensorKit` 不做剥离。

---

## 2. 厂商无关的通用数据模型与数学规范

> **编译约束**：全模块严格遵守 `tsconfig.app.json`（`strict: true`、`erasableSyntaxOnly: true` 禁止 TS `enum` 与参数属性、`verbatimModuleSyntax: true` 所有类型导入必须使用 `import type`）。

### 2.1 统一车辆工程坐标系与刚体变换（ISO 8855 → Three.js）
- **坐标系与原点**：采用 ISO 8855 右手坐标系（内部计算单位 `m`，配置偏移单位 `mm`）：
  - **原点 `(0, 0, 0)`**：整车总长 `L = overallLength / 1000` 中点在地面（`Z = 0`）的投影；车头最前端位于 `x = +L/2`，车尾最后端位于 `x = -L/2`（与 `Vehicle3D.tsx` 完全一致）。
  - **`+X`**：车头前进方向；**`+Y`**：车身左侧方向；**`+Z`**：垂直向上方向（`Z = 0` 为地面）。
- **欧拉角旋转顺序与符号定义**：
  - 传感器与载体姿态统一采用 **内旋（Intrinsic）顺序 `Z-Y'-X''`（`yaw → pitch → roll`）**。
  - 用户配置语义：`yaw = 0°` 朝车头 `+X`，`+90°` 朝左 `+Y`，`180°` 朝车尾 `-X`；**`pitch < 0°` 向下俯视，`pitch > 0°` 向上仰视**；`roll` 绕局部光轴顺时针滚转。
  - 旋转矩阵明确定义为：
    $$R_{\text{iso}}(\text{yaw}, \text{pitch}, \text{roll}) = R_z(\text{yaw}) \cdot R_y(-\text{pitch}) \cdot R_x(\text{roll})$$
- **载体-传感器刚体复合变换与解绑反解**：
  - 挂载于 `SensorMountGroup` 时，以载体底面几何中心（世界位置 `p_group`、旋转矩阵 `R_group`）为父局部坐标系，按刚体齐次变换解算：
    $$p_{\text{world}} = p_{\text{group}} + R_{\text{group}} \cdot \text{localOffsetM}, \qquad R_{\text{world}} = R_{\text{group}} \cdot R_{\text{sensor}}$$
  - 删除载体并选择「解绑保留传感器」时，不仅将 `p_world` 换算为 `anchor: 'vehicle_origin'` 的 `offsetMm`，同时将复合旋转矩阵 $R = R_{\text{world}}$ 反解回内旋 `Z-Y'-X''` 欧拉角写入 `sensor.orientationDeg`（由 $R_z(\text{yaw}) R_y(-\text{pitch}) R_x(\text{roll})$ 展开得 $R_{20} = -\sin(-\text{pitch}) = +\sin(\text{pitch})$）：`pitch = asin(clamp(R[2][0], -1, 1))`；当 `|R[2][0]| < 1 - 1e-6` 时 `yaw = atan2(R[1][0], R[0][0])`、`roll = atan2(R[2][1], R[2][2])`；当 `|R[2][0]| >= 1 - 1e-6`（万向节锁）时固定 `roll = 0`、`yaw = atan2(-R[0][1], R[1][1])`，保证解绑前后世界朝向零跳变。
- **ISO 8855 → Three.js 基变换**：
  - Three.js 右手系为 `+X` 前、`+Y` 上、`+Z` 右，正交基变换矩阵 $M \in SO(3)$（$\det M = +1$）：
    $$M = \begin{bmatrix} 1 & 0 & 0 \\ 0 & 0 & 1 \\ 0 & -1 & 0 \end{bmatrix}, \quad p_{\text{three}} = M \, p_{\text{iso}} = [x, z, -y]^T, \quad R_{\text{three}} = M \, R_{\text{iso}} \, M^T$$
  - Three.js 网格统一将 $R_{\text{three}}$ 转为 `THREE.Quaternion` 赋值，严禁直接把 ISO 欧拉角传给 `mesh.rotation`。

### 2.2 共享车身几何盒与 8 个基准锚点精确公式

文件：`src/components/VehicleDesigner/sensorKit/vehicleGeometry.ts`

将 `Vehicle3D.tsx` 的几何尺寸与中心坐标计算抽离为共享纯函数 `computeVehicleGeometryBoxes(params: VehicleParams)`，同时供 `Vehicle3D.tsx` 与 `blindSpotEngine.ts` 消费，保证 3D 渲染与自遮挡计算 **0 毫米偏差**：
- `L = overallLength / 1000`、`CL = (chassisLength || overallLength) / 1000`、`W = overallWidth / 1000`、`CW = (chassisWidth || overallWidth) / 1000`、`H = overallHeight / 1000`
- `pH = platformHeight / 1000`、`gc = (chassisGroundClearance || 200) / 1000`、`cL = cargoLength / 1000`、`cW = cargoWidth / 1000`、`cH = cargoHeight / 1000`、`fmL = frontModuleLength / 1000`、`fmH = Math.max(0.2, (sensorTopHeight - platformHeight) / 1000)`、`gap = (cargoGap || 0) / 1000`
- `chassisCenterX = L / 2 - CL / 2`、`frontModuleX = L / 2 - fmL / 2`、`cargoX = L / 2 - fmL - gap - cL / 2`、`rearMostX = Math.min(chassisCenterX - CL / 2, cargoX - cL / 2)`

**8 个 `SensorMountAnchor` 精确坐标公式（ISO 8855，单位 `m`）**：

| Anchor | ISO `[x, y, z]` 精确公式 | 说明与回退 |
| :--- | :--- | :--- |
| `roof_front` | `[fmL > 0 ? L / 2 - fmL * 0.15 : L / 2 - 0.15, 0, fmL > 0 ? pH + fmH : H]` | 前舱顶面前额中线（有前舱时 Z 严格与 `frontModuleBox` 顶面 `pH + fmH` 共面，避免矮前舱自遮挡；无前舱时回退 `[L/2 - 0.15, 0, H]`） |
| `roof_center` | `[cargoX, 0, pH + cH]` | 货厢顶部几何中心 |
| `roof_rear` | `[cargoX - cL / 2, 0, pH + cH]` | 货厢顶部后沿中线 |
| `front_bumper` | `[L / 2, 0, pH * 0.75]` | 前保险杠最前端中线 |
| `rear_bumper` | `[rearMostX, 0, pH * 0.85]` | 车尾最后端中线（取底盘尾与货厢尾较后者） |
| `side_left_top` | `[cargoX, cW / 2, pH + cH]` | 货厢左侧上沿中点（`+Y` 侧） |
| `side_right_top` | `[cargoX, -cW / 2, pH + cH]` | 货厢右侧上沿中点（`-Y` 侧） |
| `vehicle_origin` | `[0, 0, 0]` | 整车地面中心绝对坐标（自由摆放） |

### 2.3 核心 TypeScript 类型与 Zod v4 校验契约

文件：`src/components/VehicleDesigner/sensorKit/types.ts`、`src/components/VehicleDesigner/sensorKit/schema.ts`

```ts
export type SensorModality = 'lidar' | 'camera' | 'radar';
export type SensorFovModel = 'spherical' | 'rectilinear' | 'fisheye';

export type SensorMountAnchor =
  | 'roof_front'
  | 'roof_center'
  | 'roof_rear'
  | 'front_bumper'
  | 'rear_bumper'
  | 'side_left_top'
  | 'side_right_top'
  | 'vehicle_origin';

export interface SensorMountGroup {
  id: string;
  name: string;
  shape: 'roof_pod_bar' | 'roof_dome' | 'bracket' | 'none';
  anchor: SensorMountAnchor;
  offsetMm: [number, number, number];
  /** 实体外壳 [长L, 宽W, 高H] mm；shape !== 'none' 时必填且各维 > 0；shape === 'none' 时可选且跳过实体渲染与遮挡 */
  sizeMm?: [number, number, number];
  /** 载体整体姿态 [yaw, pitch, roll] (°)，默认 [0, 0, 0] */
  orientationDeg?: [number, number, number];
}

export type SensorMountBinding =
  | { kind: 'group'; groupId: string; localOffsetMm: [number, number, number] }
  | { kind: 'anchor'; anchor: SensorMountAnchor; offsetMm: [number, number, number] };

export interface SensorNode {
  id: string;
  code: string;
  name: string;
  modality: SensorModality;
  /** 缺省推导规则：lidar/radar -> 'spherical'；camera 且 (hFovDeg > 165 || vFovUpDeg > 80 || vFovDownDeg > 80) -> 'fisheye'；其余 camera -> 'rectilinear' */
  fovModel?: SensorFovModel;
  /** 缺省推导规则：lidar/camera -> true，radar -> false */
  detectsLowStatic?: boolean;
  enabled: boolean;
  mount: SensorMountBinding;
  orientationDeg: [number, number, number]; // [yaw, pitch, roll]
  hFovDeg: number;                          // (0, 360]；rectilinear 生效时 <= 165
  vFovUpDeg: number;                        // [0, 90]；rectilinear 生效时 <= 80
  vFovDownDeg: number;                      // [0, 90]；rectilinear 生效时 <= 80；且 vFovUpDeg + vFovDownDeg ∈ (0, 180]
  minRangeM: number;                        // [0, maxRangeM)
  maxRangeM: number;                        // (minRangeM, 500]
  specNote?: string;
}

export interface SensorKitConfig {
  schemaVersion: 1;
  id: string;
  name: string;
  vendorTag?: string;
  summary?: string;
  mountGroups: SensorMountGroup[];
  sensors: SensorNode[];
}

export interface BlindSpotGrid {
  evalHeightM: number;
  originX: number;
  originY: number;
  stepM: number;           // 0.15 (稳态) 或 0.30 (拖拽预览)
  cols: number;
  rows: number;
  /** 长度 cols*rows：-1 = insideVehicle，0 = 盲区，>=1 = 覆盖传感器数 */
  counts: Int8Array;
  /** 长度 cols*rows：异构模态位掩码（bit0=lidar, bit1=camera, bit2=radar） */
  modalityMasks: Uint8Array;
}

export interface SideSliceGrid {
  yPlaneM: number;         // 默认 0（纵剖中心面）
  originX: number;
  originZ: number;         // 0
  stepM: number;
  cols: number;
  rows: number;
  counts: Int8Array;       // -1 = insideVehicle，0 = 盲区，>=1 = 覆盖数
}

export interface SensorOcclusionDiagnostic {
  sensorId: string;
  code: string;
  name: string;
  theoreticalCells: number;
  occludedCells: number;
  occludedRatio: number;     // 0..1
  skippedLowSample: boolean; // theoreticalCells < 20 时免告警
}

export interface BlindSpotSummary {
  evalHeightM: number;
  modalityFilter: 'all' | SensorModality;
  /** 四向直边法向最大贴身盲区距离（m，严格在车体投影宽度内从 d=0 起算） */
  frontMaxBlindM: number;
  rearMaxBlindM: number;
  leftMaxBlindM: number;
  rightMaxBlindM: number;
  /** 四角顶点沿各自 ±45° 扇区径向射线从 d=0 起算的最大贴身盲区距离（m） */
  cornerMaxBlindM: number;
  nearBlindAreaM2: number;         // 距车体外缘 0–3m 盲区面积
  nearCoveragePct: number;         // 距车体外缘 0–3m 覆盖率 (%)
  redundancy5mPct: number;         // 距车体外缘 0–5m 多传感覆盖率 (count >= 2, %)
  heteroRedundancy5mPct: number;   // 距车体外缘 0–5m 异构冗余覆盖率 (distinctModalities >= 2, %)
  occlusionDiagnostics: SensorOcclusionDiagnostic[];
}
```

- **Zod v4 校验与跨字段不变量（`sensorKit/schema.ts`）**：
  - 所有数值直接使用 Zod v4 `z.number()`（`zod ^4.6.7` 默认已拒绝 `NaN`/`±Infinity`，无需冗余 `.finite()`，T01 单测保留非有限数拒绝断言）；
  - 通用边界：`0 < hFovDeg <= 360`、`0 <= vFovUpDeg <= 90`、`0 <= vFovDownDeg <= 90`、`0 < vFovUpDeg + vFovDownDeg <= 180`、`0 <= minRangeM < maxRangeM <= 500`；
  - **`superRefine` 跨字段约束**：
    1. 当生效 `fovModel === 'rectilinear'`（含缺省推导条件 `camera && hFovDeg <= 165 && vFovUpDeg <= 80 && vFovDownDeg <= 80`，或显式指定 `fovModel: 'rectilinear'`）时，强制 `hFovDeg <= 165` 且 `vFovUpDeg <= 80`、`vFovDownDeg <= 80`（杜绝 $\tan(\pi/2)$ 奇异发散、`hFov > 180` 符号反转以及缺省推导与校验边界之间的死区）；编辑器切换 `fovModel` 至 `rectilinear` 时同步自动截断超界角度并 toast 提示；
    2. 当 `SensorMountGroup.shape !== 'none'` 时，`sizeMm` 必填且三轴均 `> 0`；
    3. `mountGroups` 与 `sensors` 的 `id` 全局唯一；`mount.kind === 'group'` 时 `groupId` 必须存在于 `mountGroups`；
    4. 容量上限：`mountGroups.length <= 16`、`sensors.length <= 48`、JSON 文件导入上限 `256 KB`。

### 2.4 老存档确定性映射规范（`deriveLegacySensorKit(params)`）
当 `params.sensorKit === undefined` 时，确定性产出 `schemaVersion: 1, id: 'legacy-derived', name: '兼容单/双激光布置', mountGroups: []`（所有旧字段经有限值回退与区间钳位，确保首次物化必过 Zod v4 校验）：
- **主激光 `legacy_main_lidar`**（始终生成）：`code: 'L1'`，`modality: 'lidar'`，`fovModel: 'spherical'`，`enabled: true`，`mount: { kind: 'anchor', anchor: 'vehicle_origin', offsetMm: [overallLength / 2 - clamp(finiteOr(lidarSetbackMm, 200), 0, overallLength), 0, clamp(finiteOr(sensorTopHeight, overallHeight), 200, 6000)] }`，`orientationDeg: [0, 0, 0]`，`hFovDeg: 360`，`vFovUpDeg: 15`，`vFovDownDeg: clamp(finiteOr(lidarVfovDownDeg, 25), 1, 89)`，`minRangeM: 0.5`，`maxRangeM: 200`。
- **前补盲激光 `legacy_front_blind`**（仅当 `hasFrontBlindLidar === true` 时追加）：`code: 'L2'`，`modality: 'lidar'`，`fovModel: 'spherical'`，`enabled: true`，`mount: { kind: 'anchor', anchor: 'front_bumper', offsetMm: [15, 0, 80] }`，`orientationDeg: [0, -25, 0]`，`hFovDeg: 120`，`vFovUpDeg: 35`，`vFovDownDeg: 45`，`minRangeM: 0.1`，`maxRangeM: 30`。

---

## 3. 内置 3 套行业范式预设库

文件：`src/components/VehicleDesigner/sensorKit/presets.ts`

### 3.1 预设 A：卓驭 ClixPilot `3L + 3R + 11V`（车顶一体舱方案）
- **载体 `zyt_roof_pod`**：`shape: 'roof_pod_bar'`，`anchor: 'roof_front'`，`offsetMm: [0, 0, 0]`，`sizeMm: [285, 1600, 205]`，`orientationDeg: [0, 0, 0]`

| Code | 名称 | 模态 | 挂载 / 局部偏移 (mm) | `[yaw, pitch, roll]` (°) | `hFov / vUp / vDown` (°) | `min / max` (m) | FOV 模型 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `L1` | 激目 2.0 前向激光 | `lidar` | `group:zyt_roof_pod` `[110, 0, 125]` | `[0, -2, 0]` | `120 / 10 / 10` | `0.5 / 300` | `spherical` |
| `L2` | 知周前向补盲激光 | `lidar` | `group:zyt_roof_pod` `[135, 0, 65]` | `[0, -28, 0]` | `160 / 72 / 72` | `0.1 / 25` | `spherical` |
| `C1` | 异构双目广角 | `camera` | `group:zyt_roof_pod` `[120, -140, 130]` | `[0, -3, 0]` | `120 / 33.5 / 33.5` | `0.5 / 120` | `rectilinear` |
| `C2` | 异构双目长焦 | `camera` | `group:zyt_roof_pod` `[120, 140, 130]` | `[0, -1, 0]` | `30 / 8.5 / 8.5` | `2.0 / 250` | `rectilinear` |
| `C3` | 红绿灯识别相机 | `camera` | `group:zyt_roof_pod` `[115, 0, 175]` | `[0, +6, 0]` | `120 / 33.5 / 33.5` | `1.0 / 150` | `rectilinear` |
| `C4` | 前环视鱼眼 | `camera` | `group:zyt_roof_pod` `[140, 0, 25]` | `[0, -40, 0]` | `200 / 70 / 70` | `0.15 / 15` | `fisheye` |
| `C5/C6` | 左/右侧前周视 | `camera` | `group:zyt_roof_pod` `[60, ±760, 110]` | `[±55, -8, 0]` | `100 / 30 / 30` | `0.4 / 80` | `rectilinear` |
| `C7/C8` | 左/右侧后周视 | `camera` | `group:zyt_roof_pod` `[-60, ±760, 110]` | `[±145, -8, 0]` | `60 / 20 / 20` | `0.5 / 100` | `rectilinear` |
| `C9/C10` | 左/右侧环视鱼眼 | `camera` | `group:zyt_roof_pod` `[0, ±780, 40]` | `[±90, -42, 0]` | `200 / 70 / 70` | `0.15 / 15` | `fisheye` |
| `R2/R3` | 左/右后角毫米波 | `radar` | `group:zyt_roof_pod` `[-110, ±740, 80]` | `[±135, -3, 0]` | `150 / 8 / 8` | `0.3 / 80` | `spherical` |
| `R1` | 前向毫米波 | `radar` | `anchor:front_bumper` `[20, 0, 0]` | `[0, 0, 0]` | `120 / 8 / 8` | `0.3 / 150` | `spherical` |
| `L3` | 知周后向补盲激光 | `lidar` | `anchor:rear_bumper` `[-20, 0, 120]` | `[180, -20, 0]` | `160 / 72 / 72` | `0.1 / 25` | `spherical` |
| `C11` | 后环视鱼眼 | `camera` | `anchor:rear_bumper` `[-20, 0, 40]` | `[180, -35, 0]` | `200 / 70 / 70` | `0.15 / 15` | `fisheye` |

### 3.2 预设 B：经典 360° 车顶主激光 + 对角双补盲 + 7V + 1R（`3L + 1R + 7V`）
- **载体 `roof_main_dome`**：`shape: 'roof_dome'`，`anchor: 'roof_front'`，`offsetMm: [-120, 0, 0]`，`sizeMm: [260, 260, 180]`

| Code | 名称 | 模态 | 挂载 / 偏移 (mm) | `[yaw, pitch, roll]` (°) | `hFov / vUp / vDown` (°) | `min / max` (m) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `L1` | 128 线 360° 主激光 | `lidar` | `group:roof_main_dome` `[0, 0, 140]` | `[0, -2, 0]` | `360 / 15 / 25` | `0.5 / 200` |
| `L2` | 左前对角补盲激光 | `lidar` | `anchor:front_bumper` `[10, +580, 120]` | `[+45, -18, 0]` | `120 / 35 / 40` | `0.1 / 30` |
| `L3` | 右后对角补盲激光 | `lidar` | `anchor:rear_bumper` `[-10, -580, 120]` | `[-135, -18, 0]` | `120 / 35 / 40` | `0.1 / 30` |
| `C1` | 前向广角主摄 | `camera` | `group:roof_main_dome` `[120, 0, 80]` | `[0, -4, 0]` | `120 / 33 / 33` | `0.5 / 120` |
| `C2/C3` | 左/右侧前周视 | `camera` | `anchor:side_left_top` / `side_right_top` `[400, 0, -40]` | `[±60, -12, 0]` | `100 / 30 / 30` | `0.4 / 80` |
| `C4/C5` | 左/右侧后周视 | `camera` | `anchor:side_left_top` / `side_right_top` `[-400, 0, -40]` | `[±135, -12, 0]` | `80 / 25 / 25` | `0.4 / 80` |
| `C6` | 后视广角相机 | `camera` | `anchor:roof_rear` `[-20, 0, -40]` | `[180, -25, 0]` | `120 / 30 / 35` | `0.3 / 60` |
| `C7` | 前下补盲鱼眼 | `camera` | `anchor:front_bumper` `[15, 0, 60]` | `[0, -35, 0]` | `190 / 65 / 65` | `0.15 / 12` |
| `R1` | 前向毫米波 | `radar` | `anchor:front_bumper` `[20, 0, -20]` | `[0, 0, 0]` | `120 / 8 / 8` | `0.3 / 150` |

### 3.3 预设 C：轻量化纯视觉 + 毫米波方案（`8V + 5R`，无激光对照组）
- 无实体车顶大舱（`mountGroups: []`），4 颗环视鱼眼（前后保险杠 + 左右车顶上沿，`195°H`, `0.15–15m`）、4 颗周视相机（前广角 `120°`、前长焦 `30°`、左右侧后 `70°`）、5 颗毫米波（前主雷 `120°` + 四角角雷 `150°`）。

---

## 4. 三维盲区与自遮挡计算引擎

文件：`src/components/VehicleDesigner/sensorKit/blindSpotEngine.ts`（纯 TS，无 DOM/Three 依赖，完整 Vitest 单测）

### 4.1 遮挡体集合与防穿模 Slab Ray-AABB/OBB 求交
- **遮挡体集合**：由共享 `computeVehicleGeometryBoxes(params)` 生成：
  1. `chassisBox`（以 `chassisCenterX` 为中心，`z ∈ [gc, pH]`）、`frontModuleBox`（`fmL > 0`）、`cargoBox`、`refrigerationUnitBox`（`bodyType === 'cold_chain'`）、4 轮 AABB；
  2. 所有 `shape !== 'none'` 的 `SensorMountGroup` 实体盒（求交某颗传感器射线时跳过其自身所属 `groupId`；若 `SensorMountGroup.orientationDeg` 非零，先将射线起点与方向通过 $R_{\text{group}}^T$ 变换至载体局部坐标系后执行 OBB Slab 求交）。
- **防向内穿模的 Slab 线段求交**：
  - 射线 $P(t) = O + t \cdot \hat{u}$，目标点距离为 $d$，交集落入 $[t_{\text{eps}}, d]$（$t_{\text{eps}} = 0.06\,\text{m}$）即判被遮挡：
    $$t_{\text{exit}} > t_{\text{eps}} \;\land\; t_{\text{enter}} < d \;\land\; t_{\text{enter}} \le t_{\text{exit}}$$

### 4.2 三类 FOV 投影判据（传感器局部坐标 $(l_x, l_y, l_z)$，$r = \sqrt{l_x^2 + l_y^2 + l_z^2}$）
- **零距离退化守卫**：距传感器距离判定之后、进入投影公式前，若 `r < 1e-9` 直接返回 `sensor.minRangeM === 0`（防止 `0 / 0 = NaN` 污染鱼眼/球面投影）。
1. **`spherical`（激光雷达 / 毫米波）**：
   - $\text{az} = \operatorname{atan2}(l_y, l_x)$，$\text{el} = \operatorname{atan2}(l_z, \sqrt{l_x^2 + l_y^2})$；
   - 命中条件：$|\text{az}| \le \text{hFov}/2$ 且 $-\text{vFovDown} \le \text{el} \le \text{vFovUp}$。
2. **`rectilinear`（常规针孔相机）**：
   - 引擎对角度执行防御性钳位 `hFov <= 165°`、`vFovUp/Down <= 80°`；
   - 要求 $l_x > 0$，且 $|l_y / l_x| \le \tan(\text{hFov}/2)$ 且 $-\tan(\text{vFovDown}) \le l_z / l_x \le \tan(\text{vFovUp})$。
3. **`fisheye`（超广角 / `>165°` 鱼眼）**：
   - 以光轴离轴角 $\theta = \arccos(\operatorname{clamp}(l_x / r, -1, 1)) \le \text{hFov}/2$ 判定；
   - 无论垂向是否对称，对所有 $l_y^2 + l_z^2 > 10^{-9}$ 的点均以等距投影垂向角 $\phi_v = \theta \cdot (l_z / \sqrt{l_y^2 + l_z^2})$ 无条件校验 $-\text{vFovDown} \le \phi_v \le \text{vFovUp}$（当垂向半角不小于 $\text{hFov}/2$ 时天然为真，同时杜绝非对称垂向视场漏检与极点“领结死区”）。

### 4.3 双切片网格与性能降级策略
- **水平切片 `BlindSpotGrid`（`evalHeightM ∈ {0.0, 0.5, 1.2}`）**：
  - 动态评估域：以车体投影为中心 `(L + 12m) × (W + 12m)`（四向距车体外缘均完整覆盖至少 `6m`，完整包裹 `0–5m` 评估圈）。
  - 步长分级：稳态 `0.15m`（单帧 `3–6ms`）；滑块拖拽预览期 `0.30m`（`< 2ms`），松手后 `100ms` 防抖回填 `0.15m`。
- **纵向中心剖面 `SideSliceGrid`（供 `SideView.tsx`）**：
  - 沿 `y = 0` 平面采样 `x ∈ [-L/2 - 6m, L/2 + 6m]`、`z ∈ [0, H + 1.5m]`，步长 `0.15m`（`< 1.5ms`）。
- **低矮静态障碍模态语义**：
  - 在 `evalHeightM ∈ {0.0, 0.5}` 且 `modalityFilter === 'all'` 时，默认仅计入 `detectsLowStatic === true`（`lidar` + `camera`）；HUD 提供「含毫米波」开关可按需叠加；切至「毫米波」单模态筛选时始终完整展示毫米波覆盖。

### 4.4 量化指标（`BlindSpotSummary`）精确口径
1. **四向直边法向最大贴身盲区（`front/rear/left/rightMaxBlindM`）**：
   - 严格在车体投影宽度内（前/后 `|y| <= W/2`、左/右 `|x| <= L/2`），从车体外轮廓 `d = 0` 沿外法向逐列扫描至 `5.0m`：若首格（`d = stepM`）已被覆盖则该列直接记 `0`；盲区段内仅容忍连续 `1` 格覆盖且其后紧邻盲区格，终止后返回最后一个盲区格的外缘距离（不将尾部覆盖格计入盲区距离），取各方向最大值；杜绝远角孤立盲区从对角线中途起算污染 `frontBlindSpotM`。
2. **四角径向最大贴身盲区（`cornerMaxBlindM`）**：
   - 从车体 4 个角点出发，沿各自 `±45°` 扇区（步长 `5°` 的径向射线，均从角点 `d = 0` 起算，沿用与直边一致的首格/连续容错状态机）扫描至 `5.0m`，取最远连续盲区距离，完整覆盖四角补盲盲区。
3. **近场 `0–3m` 盲区面积（m²）与覆盖率（%）**：以距车体投影矩形的欧氏距离 `d_edge = hypot(max(0, |x| - L/2), max(0, |y| - W/2))` 界定，在 `0 < d_edge ≤ 3.0m` 外部网格点（含四角）统计 `counts === 0` 面积及 `counts >= 1` 占比。
4. **近场 `0–5m` 冗余与异构冗余率（%）**：按同一欧氏距离 `0 < d_edge ≤ 5.0m` 外部网格点（含四角）分别统计 `counts >= 2` 与 `popcount(modalityMasks) >= 2`。
5. **单传感器自遮挡诊断与健康检查接入**：在 `evalHeightM = 0` 下对**全部 `enabled === true` 的传感器独立评估**（不受 `includeRadarLowStatic` 开关过滤，确保被车身遮挡的毫米波雷达同样触发告警），统计近场 `0–5m` 理论可覆盖格数 `theoreticalCells` 与被车身遮挡格数 `occludedCells`。当 `theoreticalCells < 20` 时置 `skippedLowSample: true` 免误报；否则若 `occludedRatio >= 0.25`，向 `engine/healthChecks.ts` 注入一条 `severity: 'warning'` 体检项（点击定位并高亮该传感器）。

---

## 5. 状态架构、3D/2D 立体呈现与合规约束

### 5.1 规范基准态与 HUD 视图态双层解耦 + 多车缓存 + `tokens:hygiene`
- **双层计算架构（`useSensorBlindSpot` 位于 `VehicleDesigner.tsx`）**：
  1. **Canonical Baseline（规范基准态）**：固定 `evalHeightM = 0, modalityFilter = 'all', includeRadarLowStatic = false`（稳态 `0.15m` 网格），仅在非拖拽稳态下（或拖拽结束 / `100ms` 防抖后）随 `params` / `sensorKit` 变化记忆化计算，**唯一驱动 `effectiveDerived.frontBlindSpotM` 回写与 `healthChecks` 自遮挡告警**；拖拽预览期冻结基准态结果，绝不每帧重复执行 `0.15m` 计算，也绝不因用户切换 HUD 高度或模态筛选而跳变或陈旧。
  2. **HUD View（交互视图态）**：管理 `evalHeightM`、`modalityFilter`、`includeRadarLowStatic`、`frustumMode`、`selectedSensorId`、`compareSliceMode`。拖拽预览期仅计算当前 HUD View 的 `0.30m` 预览切片；松手提交或 `100ms` 防抖结束后若 HUD 处于默认态（`0m / all / !includeRadar`）则**零开销直接复用 Canonical Baseline 结果**；仅在切离默认态时额外计算当前视图切片。
  3. **多车对比切片缓存**：默认 `compareSliceMode === 'active_only'` 仅计算激活车；切至 `clipped_side_by_side` 时，在 `VehicleDesigner.tsx` 按对比车 `id + params` 引用做独立 `useMemo` 稳态缓存，以 `Record<string, BlindSpotGrid>` 透传给 `Vehicle3D`，拖拽当前激活车时不会触发非激活对比车重算。
- **`tokens:hygiene` 零违规红线与主题缓存失效**：
  - 严禁在所有新增 `.ts / .tsx` 文件中书写字面量 `#hex`、`rgb(digits)` 或 `fontSize: <number>`；
  - 新增 `src/components/VehicleDesigner/sensorKit/tokenColors.ts`，封装按 `useThemeStore` 当前主题标识索引的 `resolveCssColor(varName, theme)`（主题切换自动失效缓存并触发 3D/Canvas 重绘）；在无 DOM 样式表的单测环境中，显式按 sRGB 空间使用 `new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace)` 安全兜底（不引入任何字面量 `#hex`/`rgb(...)`）。

### 5.2 3D 立体呈现层（`Vehicle3D.tsx` + `SensorKit3D.tsx`）
- **组件拆分与显式释放**：
  - `SensorKit3D.tsx`：统一渲染载体壳体（`shape === 'none'` 跳过网格）、传感器微实体（点击/悬停更新 `selectedSensorId`）、`SensorFrustum3D.tsx` 与 `BlindSpotSlicePlane3D.tsx`；
  - `SensorFrustum3D.tsx`：按 `fovModel` 生成球面/针孔/鱼眼球冠 `BufferGeometry`（`hFov === 360` 闭合柱面无左右端盖，`rectilinear` 对角度防御性钳位防顶点爆炸，`fisheye` 按离轴角 $\theta$ 球冠采样无极点自交），`useEffect` 显式调用 `geometry.dispose()` / `material.dispose()`；
  - `BlindSpotSlicePlane3D.tsx`：位于 Three.js `y = evalHeightM + 0.015` 的动态 `CanvasTexture` 平面，更新与卸载时显式 `texture.dispose()`。
- **多车并排对比防重叠**：
  - 默认 `active_only` 仅对当前聚焦车渲染热力切片（HUD 支持一键切换聚焦车辆）；
  - `clipped_side_by_side` 按 `Vehicle3D` 并排车距 `spacing` 将各车切片横向裁剪至 `spacing * 0.88`，并叠加 `index * 0.002` 高度微偏与 `polygonOffset` 彻底杜绝 Z-fighting。
- **3D 视口 HUD 定位**：固定在视口 **`bottom: 12, left: 12`**，明确避让现有 `top: 12, right: 12` 的 3D 标注按钮；窄视口下自动折叠为紧凑弹出条。

### 5.3 左侧编辑器（`ParameterPanel`）、右侧卡片与 2D 联动
- **左侧 `ParameterPanel`**：
  - `DesignerDomain` 扩展为 `'geometry' | 'powertrain' | 'dynamics' | 'perception' | 'cargo'`；
  - `Segmented` 5 项标签精简为 **`几何` / `三电` / `机动` / `感知` / `法规`**（原 `dynamics`「机动感知」正名为「机动」，5 个双字标签在 280px 窄栏内单行无溢出）；
  - 新增专用 `onPreviewSensorKit(next: SensorKitConfig)` 与 `onCommitSensorKit(next: SensorKitConfig)` 接入 `useVehicleParams`，统一经 `pushHistory` + `structuredClone` 深拷贝隔离历史快照；
  - `SensorKitPanel.tsx` 暴露精确字段：预设下拉 / 复制为自定义 / JSON 导入导出（Zod v4 校验）、载体微调（`anchor`、`offsetMm`、`sizeMm`、`orientationDeg`、删除解绑/级联确认）、分组传感器清单（启用开关、模态徽标、点击联动 3D 高亮、增删节点），展开编辑：`code / name / modality / fovModel / mount / localOffsetMm 或 offsetMm (X,Y,Z) / orientationDeg(Yaw,Pitch,Roll) / hFovDeg / vFovUpDeg / vFovDownDeg / minRangeM / maxRangeM`；旧 3 个单雷达字段仅在 `params.sensorKit === undefined` 时显示于本域底部兼容区。
- **右侧 `ResultPanel`**：升级感知评估卡片，展示 4 向直边盲区、四角最大盲区、0–3m 盲区面积与覆盖率、0–5m 冗余/异构冗余率及自遮挡诊断条目（点击定位并高亮对应传感器）。
- **2D `TopView.tsx` & `SideView.tsx` 联动**：延续出版级单色墨线 CAD 风格（CSS Token 驱动），`TopView` 叠加 `BlindSpotGrid` + 传感器编号，`SideView` 叠加 `SideSliceGrid` + 传感器侧视点位 + `z = evalHeightM` 虚线基准线。

---

## 6. 分阶段实施路线（Tickets 01–05）

| Ticket | 核心文件与交付内容 | 可验证验收标准 |
| :--- | :--- | :--- |
| **T01 · 几何同源层、通用 Schema、预设与盲区引擎** | `sensorKit/types.ts`、`schema.ts`（Zod v4 + `superRefine`）、`vehicleGeometry.ts`、`presets.ts`（A/B/C 完整参数表）、`blindSpotEngine.ts`（含 `resolveActiveSensorKit`、`deriveLegacySensorKit`、`evaluateCanonicalFrontBlindSpotM`、`BlindSpotGrid`、`SideSliceGrid`、`BlindSpotSummary`）；同步核查全仓 `DesignerDomain` 引用（含桌面/移动/MCP） | Vitest 覆盖：ISO→Three.js 旋转矩阵与载体解绑欧拉角反解、三类 `fovModel`（含 `rectilinear` 截断与非对称 `fisheye`）、Slab `[0.06, d]` 防穿模与 OBB 载体遮挡、四向直边与四角径向盲区、Zod 合法/非法校验、老存档迁移、`< 15ms` 稳态性能基准 |
| **T02 · 3D 立体呈现层与多车对比适配** | `sensorKit/tokenColors.ts`（主题失效缓存 + `setRGB` 兜底）、`SensorKit3D.tsx`、`SensorFrustum3D.tsx`、`BlindSpotSlicePlane3D.tsx`、`useSensorBlindSpot.ts`（Baseline + HUD 双层 + 多车独立缓存）；接入 `VehicleDesigner.tsx`（挂载 `useSensorBlindSpot`、聚合回写 `effectiveDerived.frontBlindSpotM` 与多车缓存透传）与 `Vehicle3D.tsx`（移除旧硬编码雷达与红面、多车防重叠、`bottom:12,left:12` HUD、Three 资源 `dispose`） | 3D 可丝滑查看卓驭 17 颗传感器、切换 `0/0.5/1.2m` 切片与模态/视锥；切换 HUD 不污染 `frontBlindSpotM` 与体检告警；多车对比零重叠闪烁；零新增硬编码色值 |
| **T03 · 左侧通用编辑器、撤销栈、右侧卡片与体检联动** | `ParameterPanel/SensorKitPanel.tsx`、`ParameterPanel/index.tsx`（5 项双字 `Segmented` + `onPreviewSensorKit`/`onCommitSensorKit`）、`useVehicleParams.ts`（`INITIAL_PARAMS` 默认注入预设 A、切换车型几何预设保留 `sensorKit`、`structuredClone` 撤销栈）、`deriveParams.ts`/`useSavedConfigs.ts` 兼容透传、MCP 侧复用 `evaluateCanonicalFrontBlindSpotM`、`ResultPanel.tsx`、`engine/healthChecks.ts` | 修改任意传感器位姿/FOV 或增删节点，3D 与右侧 KPI 实时同步且支持 Ctrl+Z 撤销/重做；JSON 导入非法配置准确报错；老存档无损加载并在首次编辑时物化；自遮挡 `≥ 25%` 触发体检告警 |
| **T04 · 2D CAD 俯视/侧视图同源叠加** | `Canvas/TopView.tsx`（叠加 `BlindSpotGrid` + 传感器编号）、`Canvas/SideView.tsx`（叠加 `SideSliceGrid` + `z = evalHeightM` 联动基准线） | 2D/3D 切换时盲区几何与数值完全同源一致，延续出版级单色墨线 CAD 风格 |
| **T05 · 全量门禁与构建验证** | 运行 `npm run check`（`tokens:check`、`tokens:hygiene`、`lint`、`typecheck`、`test`、`build` 含桌面/移动/MCP），验证桌面端与 MCP 侧 `frontBlindSpotM` 口径一致 | `tokens:hygiene` 零新增违规（`<= 56`），全部单测、类型检查与三端构建 exit 0 |
