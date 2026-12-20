# 智驾场景可视化中心（ADAS Scenario Visualizer）设计方案与实施计划

> **日期**：2026-12-14（终审定稿版）  
> **状态**：**已定稿（Finalized）** — 已完成 `grill-me` 9 轮决策对齐与 `egm-review-loop` Round 1–5 全流程审查（Round 4 & Round 5 连续 2/2 轮三路全员 `CLEAN`，0 Critical / 0 Major），进入 Ticket 01 实施阶段  
> **参考资料**：`docs/智驾场景化/`（11 张末端/制图场景参考图 + `无人车智驾测试评分文档 (1).xlsx`）  
> **落位**：VPW 桌面端 `MainLayout.tsx` → `design`（「设计与仿真」）分组，紧随 `turning`（「转弯半径」）之后，`key: 'adas-scenario'`，label：「智驾场景」

---

## 1. 问题陈述与目标

### 1.1 核心痛点
智驾产品定义、测试验收、高精图/修图协同及供应商评审中，存在大量难以用纯文字对齐的末端与道路工况（如泊入姿态三选一、跨车道泊入、泊出四类发车条件、无位兜底、斜向泊入堵路、倒车区规划围栏与修图对比、窄路净余量 `$d=0.5\text{m}$`、靠边精度 `$\le 0.3\text{m}$`、环岛汇入让行等）：
- **手绘/截图维护成本高**：风格不统一、无法随车型尺寸变化动态更新、难以表达步骤顺序与动态过程；
- **长尾场景扩展难**：智驾场景持续增长（今天泊车、明天环岛/无保护路口/城中村会车），硬编码单场景组件无法扩展；
- **“准”与“好看”割裂**：精确工程示意图满足技术评审，但对外汇报/方案书还需要更高质感的视觉效果图，现有流程缺乏统一沉淀入口。

### 1.2 建设目标
在 VPW 工作台内构建统一的**「智驾场景可视化中心」**：
1. **一套声明式底座（Scene DSL v1 + SVG 矢量渲染引擎）**：用真实米制坐标与「5 类场景图元 + 1 类时间轴帧」描述任意智驾场景（含环岛等长尾场景），不硬编码单个场景页面；
2. **联动 VPW 车型资产**：复用 `src/utils/turningGeometry.ts` 与 `useVehicleStore` 车型池中的真实车长/车宽/轴距/前后悬代入场景，并以快照方式自包含写入 `scene.json`；
3. **双层视觉资产沉淀**：以精确 SVG 工程视图为主干，同时支持把工程图光栅化作为构图底图接入外部模型美化（或手动上传实景/系统截图），满意后沉淀在同一个场景卡片下；
4. **高质量交付闭环**：软件内支持步骤播放、变体/前后对比切换，同时一键导出无损 SVG（内联色值与底图）、高清 2x/3x PNG、多状态并排对比拼图及零新增依赖的 `.vpwscene.json` 自包含交换包。

---

## 2. 架构决策共识与边界（Grill-Me 决策树结论）

| 决策维度 | 最终拍板 | 核心理由 |
| :--- | :--- | :--- |
| **1. 产品定位** | 可参数化的智驾场景可视化中心（VPW 统一入口） | 聚焦解决“可视化描述与口径对齐”，避免一期做成重表单评测系统 |
| **2. 长尾扩展机制** | **先轻后重（同 DSL 演进）**：一期「通用渲染器 + 预设库 + 调参 + AI/DSL 生产 + 导出」，二期按需在同 DSL 上叠加鼠标拖拽画板 | 避开画图工具杂活，让环岛等新场景 10 秒即可通过 DSL/AI 产出 |
| **3. 物理精度边界** | **真实米制世界坐标（m）+ 声明式轨迹**（不做自动路径规划求解） | 既能联动 VPW 车型池真实尺寸与盲区/净余量比例，又保持 DSL 轻量，AI 稳定可写 |
| **4. 渲染与交付形态** | **SVG 矢量渲染** + DSL 原生支持 `steps`（步骤动画）与 `variants`（多变体/前后对比） | 单屏几百图元 SVG 60fps 无压力，导出 PNG/SVG 保持矢量锐利 |
| **5. 与测试评分/ODD 耦合** | **一期解耦**：不搬运 129 行 ODD 表与多车打分录入；仅吸收分类标签 (`category`/`oddTags`) 与量化几何阈值（做成画布达标红线） | 保留 Excel 对可视化最有价值的几何红线（如 `0.5m`、`≤0.3m`、盲区 `<1m`），严格控制一期范围 |
| **6. 场景生产入口** | **三入口合一（共享同一套 Zod v4 校验与场景库）**：应用内 DSL 实时编辑器 & 导入导出 + 应用内可配置模型入口 + 现有 `vpw-mcp` 写入 | VPW 作为唯一工作台总入口，兼顾零配置离线、应用内生成与外部 Agent 直写 |
| **7. 视觉双层资产** | **DSL 精确工程视图为主干 + 场景卡片挂载「AI 渲染效果图 & 实景/系统截图」** | 兼顾“工程准确可调参”与“汇报好看有质感”，收纳现有修图/系统截图资料 |
| **8. 一期标杆验收基线** | **5 类场景图元 + 时间轴帧 + 6 个全覆盖标杆预设场景**（含双车道环岛） | 每个预设验证一类关键原语与交互能力，跑通即证明引擎可覆盖 90%+ 智驾场景 |
| **9. 存储、模型与端侧** | **复用 `@tauri-apps/plugin-fs` 本地数据目录**（不引入 IndexedDB、无 `index.json` 竞态缓存）；模型走 **OpenAI 兼容协议（零 Rust 改动浏览器 `fetch`）** + 手动上传兜底；一期**仅做桌面端** | 与 VPW 现有 `assetManager` / `mcp/src/provider/discovery.ts` 体系 100% 一致，桌面端与 `vpw-mcp` 共享同一本地目录且零新增依赖 |

### 明确排除项（Out of Scope — 一期不做）
- ❌ 鼠标拖拽自由绘制 CAD/Excalidraw 画板（留待二期在同 DSL 上叠加）
- ❌ 自动路径规划求解器（如 Hybrid A* / RRT 避障计算）
- ❌ 129 行 ODD 运行域供应商矩阵表与多车型测试打分录入系统（留待后续独立模块按 `scenarioId` 挂载）
- ❌ IndexedDB、云端同步、第三方 zip 压缩库或 `@tauri-apps/plugin-http` Rust 插件
- ❌ 移动端（`vite.mobile.config.ts`）编辑与复杂交互适配
- ❌ 3D 写实渲染引擎（Three.js 仅保留在 `VehicleDesigner`，本模块专注 2D 俯视矢量）

---

## 3. 系统架构、目录解析、并发安全与 MCP 契约

### 3.1 `<SCENARIOS_ROOT>` 权威解析规则（桌面端与 `vpw-mcp` 严格同源）
复用 `mcp/src/provider/discovery.ts` 既有 `discoverLibraryPath()` 与 `resolveVpwAppDataDir()`（`VPW_APP_IDENTIFIER = 'com.vehicle.parameter'`），统一定义 `resolveAdasScenariosDir()`：
1. **桌面端（Tauri）**：若 `useVehicleStore` 当前已绑定资产库目录 `libraryPath`（即 `PathsSection` / `session.json` 中的 `assetLibraryPath`），写入 `<libraryPath>/adas-scenarios/`；未绑定则回退 `<appDataDir()>/adas-scenarios/`。
2. **MCP 端（Node `vpw-mcp`）**：沿用 `discoverLibraryPath()` 优先级（`--library` > `VPW_LIBRARY_PATH` > `appDataDir/app_behavior.json -> lastLibraryPath` > `appDataDir/session.json -> assetLibraryPath`），取 `<libraryPath>/adas-scenarios/`；均未配置则回退 `<resolveVpwAppDataDir()>/adas-scenarios/`。
3. **Web `dev:mock` 模式**：仅内存态加载 6 个内置预设，支持当次会话内临时调参、上传内存预览图与导出，**不持久化到 IndexedDB，且不与 `vpw-mcp` 互通**（UI 顶栏明确提示「浏览器预览模式：刷新后修改不落盘」）。

### 3.2 目录结构与路径安全守卫（取消 `index.json` 消除并发竞态）
为彻底消除桌面端与 `vpw-mcp` 并发修改不同场景时覆盖 `index.json` 导致静默丢条目的风险，**不维护磁盘 `index.json` 缓存文件**；列表加载直接扫描 `<SCENARIOS_ROOT>/adas-scenarios/` 下各子目录的 `scene.json`（百级场景读取仅毫秒级）：

```text
<SCENARIOS_ROOT>/adas-scenarios/
└── <scenario-id>/                  # 严格匹配 ^[a-z0-9][a-z0-9_-]{0,63}$ 且非 Windows 保留名
    ├── scene.json                  # 严格符合 AdasSceneSchema (Zod v4) 的场景 DSL
    └── assets/                     # 仅允许 png/jpg/webp（扩展名先 toLowerCase() 归一化），单文件解码后 ≤ 10MB
        ├── render-isometric.png    # AI 图生图生成的汇报效果图
        └── ref-original.png        # 实景照片或系统界面截图
```

**安全与并发契约**：
- **严格路径穿越防御**：
  - `id` 正则：`^[a-z0-9][a-z0-9_-]{0,63}$`（显式拦截 Windows 保留设备名 `con`/`prn`/`aux`/`nul`/`com1-9`/`lpt1-9`）；目录扫描显式跳过 `.tmp.*` 残留文件；
  - `assets[].fileName`：上传、导入与 MCP 写入入口先统一做小写归一化（防止 macOS/Windows 大小写不敏感文件系统静默覆盖），并校验 `^(?!\.)(?!.*\.\.)[a-z0-9][a-z0-9._-]{0,127}\.(png|jpg|jpeg|webp)$` 及首个 `.` 前 stem 非 Windows 保留设备名；
  - 磁盘读写前执行 `path.relative(rootDir, targetPath)` 断言：`!rel.startsWith('..') && !path.isAbsolute(rel) && rel !== ''`。
- **跨端原子写入**：统一使用同目录临时文件 `.tmp.<timestamp>.<randomHex8>`（`crypto.randomUUID().slice(0, 8)`，**不依赖 WebView 中不存在的 `process.pid`**）写入后执行 `rename`（Windows 覆盖回退路径先确认临时文件已完整落盘再替换目标；`rename` 失败在 `catch/finally` 清理残留 `.tmp.*`，并对同一 `scenario-id` 加内存串行写队列）。
- **Tauri FS Capabilities 核验**：Ticket 03 明确核验并按需补齐 `src-tauri/capabilities/*.json` 权限（`fs:allow-mkdir`、`fs:allow-read-dir`、`fs:allow-read-file`、`fs:allow-write-file`、`fs:allow-rename`、`fs:allow-remove`、`fs:allow-exists`、`fs:allow-stat`），并同时声明 `$APPDATA/adas-scenarios` 与 `$APPDATA/adas-scenarios/**` 两条 `fs:scope` 防止首次创建根目录被 glob 拦截。
- **外部变更同步**：桌面端在模块 `active` 切入或窗口 `focus` 时重新扫描目录，对当前打开场景比对 `scene.json` 及 `assets/` 的 `mtime + size`；若外部 `vpw-mcp` 已修改且本地无脏改动则静默重载；若本地有未保存修改则弹窗选择「保留本地编辑 / 加载外部最新」；若原磁盘文件已被外部删除且本地为脏状态，提示「原文件已被外部移除，是否另存为当前副本」。
- **内置预设生命周期（`forkDraft` 机制）**：6 个内置预设（固定保留 ID 前缀 `preset-`）为只读基线，列表带「内置」徽章且不可删除（新建与导入遇到 `preset-*` 执行迭代剥离并在剥离后重跑 `id` 正则与 Windows 保留名校验，不合规时生成新用户 ID）。用户改动预设参数、编辑 DSL 或添加资产时，**先在内存转为 `forkDraft`（记录 `forkedFromPresetId`，不立即在磁盘创建孤儿目录）**；未保存期间新增/替换的图片暂存于内存 `pendingAssets` Map，渲染按「`pendingAssets` > `forkedFromPresetId` 原资产」双源寻址，放弃草稿自动释放内存；仅当显式点击「保存」时，分配新 `id`、合并落盘 `pendingAssets` 与源预设 `assets/*` 并原子写入 `scene.json`。明确区分两个操作：
  - **「重置参数」**：任意场景可用，仅将内存中当前 `tunableParams` 与临时车型选择恢复为该场景的默认值；
  - **「重置为内置基线」**：仅对包含 `forkedFromPresetId` 的自定义副本显示，点击前二次确认「保留 / 级联删除本副本的本地图片资产」。
- **孤儿文件清理**：删除某条 `assets[]` 附件或删除整个自定义场景时，级联删除磁盘对应文件/子目录。

### 3.3 Tauri 2 本地图片加载与无污染导出
- **本地图片加载**：桌面端不依赖 `asset://` 白名单，直接通过 `@tauri-apps/plugin-fs` 的 `readFile()` 读取 `assets/<fileName>` 二进制，按白名单扩展名/魔数显式映射 MIME 类型后转为 `data:image/<mime>;base64,...` 供 `<img>` 与导出管线使用（仅缓存当前激活场景的图片 Data URL，切走场景时释放内存）。
- **无污染导出**：`exportUtils.ts` 序列化 SVG 或光栅化 PNG 前：① 通过可注入的 `resolveCssColor(token, styleReader)` 将 `svgTheme.ts` 中的全部 CSS Token 解析为静态内联 HEX/RGB 并绘制显式背景矩形；② 确保任何嵌入式 `<image>` 已是内联 Base64 Data URL，杜绝外部打开丢样式、裂图及 `<canvas>` Tainted Canvas 报错。

### 3.4 `vpw-mcp` 4 个工具精确契约（`mcp/src/tools/adasScenarios.ts`）
与桌面端共用 `src/utils/adasScenario/schema.ts`、`resolveAdasScenariosDir()` 与内置预设只读拦截（禁止写入或覆盖 `preset-*` ID）：
1. **`list_adas_scenarios`**：入参 `{ category?: ScenarioCategory; oddTag?: string; includePresets?: boolean }` → 出参 `{ scenarios: Array<{ id, title, category, oddTags, isPreset, updatedAt, assetCount }> }`。
2. **`get_adas_scenario`**：入参 `{ id: string }` → 出参 `{ scene: AdasSceneDocument, isPreset: boolean, assetFiles: string[] }`（未找到返回错误码 `NOT_FOUND`，非法 ID 返回 `INVALID_ID`）。
3. **`get_adas_scene_schema`**：入参 `{}` → 出参 `{ schemaVersion: 1, jsonSchema: object, promptGuide: string }`（直接调用 Zod v4 原生 `z.toJSONSchema(AdasSceneSchema)`）。
4. **`save_adas_scenario`**：入参 `{ scene: unknown; overwrite?: boolean; attachments?: Array<{ fileName: string; base64DataUrl: string; kind: 'ai_render' | 'real_photo' | 'system_ui'; title: string }> }` → 校验 `AdasSceneSchema`、拦截 `preset-*`（错误码 `PRESET_READONLY`）、校验附件格式与单文件 `≤ 10MB`（超限返回 `ASSET_TOO_LARGE`）、执行原子写盘 → 出参 `{ savedId: string, scenePath: string, savedAssets: string[] }`（校验失败返回 `INVALID_SCHEMA` 及字段级错误数组）。

### 3.5 前端与 MCP 模块划分
```text
src/
├── types/adasScenario.ts                       # TypeScript 类型（由 Zod v4 Schema 推导，零 enum）
├── store/adasScenarioStore.ts                  # 工作区状态 + 模型配置（partialize 仅持久化轻量模型配置）
├── utils/adasScenario/
│   ├── schema.ts                               # 纯自包含叶子模块：Scene DSL v1 Zod v4 Schema（零相对导入，供 mcp/ 共用）
│   ├── svgTheme.ts                             # 纯 var(--...) 语义 Token 映射 + resolveCssColor 注入点
│   ├── evaluator.ts                            # NumericValue/$expr 求值器 + computedMetrics DAG + 评分规则树求值
│   ├── storage.ts                              # @tauri-apps/plugin-fs 原子读写/目录扫描/.vpwscene.json 交换 + Web fallback
│   ├── presets.ts                              # 一期 6 个全覆盖标杆预设场景数据（ID 均以 preset- 开头）
│   ├── vehicleAdapter.ts                       # 对接 useVehicleStore & turningGeometry.ts 的 4 级逐字段回退与物理校验
│   ├── geometry.ts                             # 世界坐标→SVG投影、polyline/arc/bezier 弧长采样、扫掠包络
│   ├── exportUtils.ts                          # Token 内联化、SVG/2x-3x PNG/多变体拼图 & .vpwscene.json 打包
│   ├── aiClient.ts                             # OpenAI 兼容浏览器 fetch 客户端 + CORS 降级提示 + Prompt 模板
│   └── __tests__/                              # schema / evaluator / geometry / vehicleAdapter / storage / exportUtils / aiClient
└── components/AdasScenarioLab/
    ├── AdasScenarioLab.tsx                     # 顶层容器（Memo 包装，响应 active: boolean）
    ├── ScenarioSidebar.tsx                     # 分类/ODD标签筛选、预设与自定义场景列表、新建/导入入口
    ├── ScenarioTopBar.tsx                      # 视图切换（工程图/对比/渲染图）、换车选择器、导出菜单
    ├── ScenarioSvgCanvas.tsx                   # 核心 SVG 矢量渲染引擎（米制视口、Y轴翻转+文本局部反翻转）
    ├── StepPlaybackBar.tsx                     # 底部步骤时间轴与播放控制（active=false 自动暂停）
    ├── ScenarioInspector.tsx                   # 右侧面板：参数微调 + 阈值达标面板 + DSL 代码编辑器
    ├── ScenarioAssetsPanel.tsx                 # 双层视觉资产面板：AI 图生图美化 / 实景截图上传管理
    └── AiGenerateModal.tsx                     # 自然语言生成 DSL / 一键复制 Prompt / JSON 粘贴校验弹窗

mcp/src/tools/adasScenarios.ts                  # 4 个 MCP 工具（复用 ../src/utils/adasScenario/schema.ts）
mcp/src/__tests__/adasScenarios.test.ts         # MCP 读写、Schema 校验、只读预设拦截与路径穿越防护单测
```

---

## 4. Scene DSL v1 规范设计（Zod v4 强校验）

### 4.1 坐标系、渲染翻转与编译约定
- **世界坐标**：右手平面直角坐标系，单位 **米（m）**，原点 `{ x: 0, y: 0 }`；`+X` 向右，`+Y` 向上；角度 `headingDeg` 以 `+X` 为 `0°` 逆时针递增。**全量图元统一使用点对象 `{ x: NumericValue; y: NumericValue }`**。
- **SVG Y 轴翻转契约**：几何图层在容器 `<g transform="scale(1, -1)">` 中渲染；所有文字（`<text>`）与方向敏感图标在其锚点处执行局部 `scale(1, -1)` 抵消倒置，确保导出与屏幕显示完全一致。
- **TS 5.9 & Zod v4 依赖契约**：
  - Ticket 01 将 `zod`（`^4.6.7`）从 `package.json` 的 `devDependencies` 迁移至 `dependencies`；
  - 严禁使用 TS `enum`（遵循 `erasableSyntaxOnly: true`），跨类型导入统一 `import type`（遵循 `verbatimModuleSyntax: true`）；
  - `src/utils/adasScenario/schema.ts` 为纯自包含叶子模块（仅 `import { z } from 'zod'`），`mcp/tsconfig.json` 显式纳入 `../src/utils/adasScenario/schema.ts`（并确保无 `rootDir` 冲突，`scripts/build-mcp.mjs` 打包策略经 `node mcp/dist/vpw-mcp.mjs` 启动验证）。

### 4.2 参数绑定、安全表达式求值与 DAG 衍生指标
```ts
export type NumericValue =
  | number
  | { $param: string }   // 引用 param.<key> 或 ego.<field>
  | { $expr: string };   // 纯算术：支持一元 +/-、二元 + - * /、括号 ()、浮点字面量及命名空间变量，禁止 eval 与函数调用

export interface Point2D {
  x: NumericValue;
  y: NumericValue;
}

export interface VisibilityCondition {
  paramKey: string;
  equals: string | number | boolean;              // 采用严格全等 ===
}
```
**求值边界与环检测契约（`evaluator.ts`）**：
1. **命名空间白名单**：`$expr` 仅允许引用 `param.<key>`、`ego.<field>`（`lengthM` / `widthM` / `wheelbaseM` / `frontOverhangM` / `rearOverhangM`）与 `metric.<key>`；引用未定义标识符在校验阶段即报错。
2. **DAG 拓扑排序与环检测**：对 `computedMetrics` 执行 Kahn 拓扑排序，若存在循环依赖则在加载/校验阶段直接报错拦截；禁止 `NumericValue.$expr` 形成反向依赖环。
3. **除零、非有限数防护与 Strict Null Propagation**：任何表达式求值结果为 `!Number.isFinite(v)`（除零、`NaN`、`Infinity`）时，写入 `ResolvedSceneSet.diagnostics[]`（UI 顶部展示非阻塞告警），对应 `computedMetrics` 置为 `null`（触发评分条件安全返回 `false` 而非误命中），对应几何属性回退安全默认值或跳过该图元，严禁向 SVG 注入 `NaN` 坐标；**DAG 下游强制执行 Strict Null Propagation**：`$expr` 引用任意值为 `null` 的 `metric.*` 时，短路返回 `null`（严禁 JS 隐式将 `null` 强转为 `0` 污染下游指标或坐标）。
4. **多变体纯管线签名**：`evaluateSceneSet(doc, activeParamValues, resolvedEgoVehicle) -> ResolvedSceneSet`，产出 `{ variants: ResolvedVariant[], unifiedViewport: ViewportRect, diagnostics: EvalDiagnostic[] }`，每个 `ResolvedVariant` 独立携带其 `computedMetrics` 与 `thresholdResults`（供 `side_by_side` 下各视口顶部独立展示结论徽章）。

### 4.3 顶层文档与判别联合评分规则树
```ts
export type ThresholdCondition =
  | { metricKey: string; op: '<=' | '>=' | '<' | '>' | '=='; value: number; epsilon?: number }
  | { metricKey: string; op: 'between'; value: [number, number]; inclusive?: [boolean, boolean] };
  // 校验：between 要求 value[0] <= value[1]，默认 inclusive = [true, true]；op === '==' 默认 epsilon = 1e-6
  // metricKey 缺失或值为 null/NaN 时，Condition 恒为 false

export interface ThresholdRule {
  id: string;
  score: number;                                  // 对应 Excel 百分制（100 / 75 / 50 / 25 / 0）
  level: 'pass' | 'warn' | 'fail';                // 确定性映射到画布绿 / 黄 / 红视觉状态
  text: string;
  when: { all?: ThresholdCondition[]; any?: ThresholdCondition[] };
  // Zod refine 强制：至少包含非空 all 或非空 any（拒绝 {} 及空数组）；共存时语义为 all && any
}

export interface ThresholdGroup {
  id: string;                                     // 被 AnnotationPrimitive.dimension.thresholdId 精确引用
  label: string;
  matchMode: 'first_match' | 'highest_score';     // highest_score 同分时按 rules 声明顺序取先出现者
  rules: ThresholdRule[];
  fallback: { score: number; level: 'pass' | 'warn' | 'fail'; text: string };
}

export interface AdasSceneDocument {
  schemaVersion: 1;
  id: string;                                     // ^[a-z0-9][a-z0-9-_]{0,63}$
  forkedFromPresetId?: string;                    // 从内置预设 fork 时记录来源
  title: string;
  summary: string;
  category: 'parking' | 'intersection' | 'roundabout' | 'narrow_road' | 'mapping' | 'odd_special';
  oddTags: string[];
  variantCompareMode?: 'tabs' | 'side_by_side';   // 顶层配置，仅 variants.length > 1 时生效
  viewport: { widthM: number; heightM: number; center: { x: number; y: number }; gridStepM?: number };
  vehicleSnapshot?: {                             // 保存时写入生效车型尺寸快照，保证 MCP 独立读取自包含
    sourceVehicleId?: string;
    name: string;
    lengthM: number; widthM: number; wheelbaseM: number; frontOverhangM: number; rearOverhangM: number;
    minTurningRadiusM?: number;
  };
  tunableParams?: Array<{
    key: string; label: string; type: 'number' | 'boolean' | 'select';
    value: number | boolean | string;
    min?: number; max?: number; step?: number; unit?: string;
    options?: Array<{ label: string; value: string }>;
  }>;
  computedMetrics?: Array<{ key: string; label: string; unit: 'm' | 'cm' | 's' | 'deg'; expr: string }>;
  scoringRef?: {
    abilityGroup: '基础能力' | '高级功能' | '卓越能力';
    itemName: string;
    thresholds: ThresholdGroup[];                 // 支持多组独立阈值，按 id 绑定到不同 dimension 标注
  };
  variants: SceneVariant[];                       // 至少 1 项
  assets?: SceneAssetRef[];
}
```

### 4.4 「5 类场景图元 + 1 类时间轴帧」完整判别联合契约
所有场景图元统一以 `type` 为判别键，共享可选字段 `visibleWhen?: VisibilityCondition` 与 `label?: string`：

1. **`RoadPrimitive`**：
   - `straight`: `{ type: 'straight'; id: string; start: Point2D; end: Point2D; lanesForward: number; lanesBackward: number; laneWidthM: NumericValue; divider?: 'dashed' | 'solid' | 'double_solid' | 'none' }`
   - `intersection`: `{ type: 'intersection'; id: string; center: Point2D; arms: Array<{ angleDeg: number; lanesIn: number; lanesOut: number; laneWidthM: NumericValue; lengthM: NumericValue; label?: string }>; cornerRadiusM?: NumericValue }`（`angleDeg` 按 `+X` 逆时针指向路臂**向外延伸方向**）
   - `roundabout`: `{ type: 'roundabout'; id: string; center: Point2D; islandRadiusM: NumericValue; laneCount: number; laneWidthM: NumericValue; arms: Array<{ angleDeg: number; lanesIn: number; lanesOut: number; lengthM: NumericValue; label?: string }> }`（校验 `islandRadiusM > 0`、`laneCount >= 1`、`arms.length >= 2`）
   - `curve`: `{ type: 'curve'; id: string; controlPoints: Point2D[]; widthM: NumericValue; dashedCenterline?: boolean }`（`controlPoints.length >= 3`）
   - `zone`: `{ type: 'zone'; id: string; zoneKind: 'fence' | 'reverse_area' | 'hd_map_boundary' | 'puddle' | 'no_parking'; points: Point2D[]; style?: 'dashed' | 'hatched' | 'filled' }`（`points.length >= 3`）

2. **`FacilityPrimitive`**：
   - `parkingBay`: `{ type: 'parkingBay'; id: string; center: Point2D; headingDeg: NumericValue; lengthM: NumericValue; widthM: NumericValue; bayType: 'perpendicular' | 'parallel' | 'angled'; entryDirection?: 'head_in' | 'tail_in'; occupied?: boolean }`
   - `poi`: `{ type: 'poi'; id: string; position: Point2D; variant?: 'primary' | 'fallback' | 'candidate' }`
   - `signal`: `{ type: 'signal'; id: string; position: Point2D; headingDeg: number; state: 'red' | 'yellow' | 'green' | 'flashing_yellow' | 'off' }`
   - `gate`: `{ type: 'gate'; id: string; pivot: Point2D; lengthM: NumericValue; headingDeg: number; state: 'open' | 'closed' }`
   - `stopLine`: `{ type: 'stopLine'; id: string; start: Point2D; end: Point2D }`
   - `crosswalk`: `{ type: 'crosswalk'; id: string; center: Point2D; headingDeg: number; widthM: NumericValue; lengthM: NumericValue }`

3. **`ActorPrimitive`**：
   - `ego`: `{ type: 'ego'; id: string; bindVpwVehicle: boolean; pose: { x: NumericValue; y: NumericValue; headingDeg: NumericValue }; lengthM?: NumericValue; widthM?: NumericValue; wheelbaseM?: NumericValue; frontOverhangM?: NumericValue; rearOverhangM?: NumericValue; turnSignal?: 'none' | 'left' | 'right' | 'hazard'; showBlindZone?: boolean; blindZoneM?: { front: number; rear: number; side: number }; showDetectRange?: boolean; detectRangeM?: { front: number; rear: number; side: number } }`
   - `agent`: `{ type: 'agent'; id: string; agentKind: 'car' | 'truck' | 'ebike' | 'pedestrian'; pose: { x: NumericValue; y: NumericValue; headingDeg: NumericValue }; lengthM: NumericValue; widthM: NumericValue }`
   - `obstacle`: `{ type: 'obstacle'; id: string; obstacleKind: 'cone' | 'ground_lock' | 'parcel_pile' | 'stall' | 'low_canopy' | 'manhole'; position: Point2D; widthM: NumericValue; lengthM: NumericValue; headingDeg?: NumericValue }`

4. **`TrajectoryPrimitive`（统一 `type` 判别联合）**：
   - `polyline`: `{ type: 'polyline'; id: string; actorId?: string; points: Point2D[]; direction?: 'forward' | 'reverse'; strokeStyle?: 'solid' | 'dashed'; sweptEnvelope?: { enabled: boolean; widthM?: NumericValue; opacity?: number } }`（校验 `points.length >= 2`）
   - `arc`: `{ type: 'arc'; id: string; actorId?: string; center: Point2D; radiusM: NumericValue; startAngleDeg: NumericValue; endAngleDeg: NumericValue; sweepDirection: 'ccw' | 'cw'; direction?: 'forward' | 'reverse'; strokeStyle?: 'solid' | 'dashed'; sweptEnvelope?: { enabled: boolean; widthM?: NumericValue; opacity?: number } }`（校验 `radiusM > 0`；当 `startAngleDeg === endAngleDeg` 时按零长度退化处理而非整圆，避免弧长采样除零）
   - `bezier`: `{ type: 'bezier'; id: string; actorId?: string; points: Point2D[]; direction?: 'forward' | 'reverse'; strokeStyle?: 'solid' | 'dashed'; sweptEnvelope?: { enabled: boolean; widthM?: NumericValue; opacity?: number } }`（固定分段三次贝塞尔，校验 `points.length >= 4 && (points.length - 1) % 3 === 0`）
   - **扫掠包络宽度解析链**：`sweptEnvelope.widthM` > 关联 `actorId` 的 `widthM` > `resolvedEgoVehicle.widthM`（三者均缺省则跳过包络绘制并写入 `diagnostics`）。

5. **`AnnotationPrimitive`**：
   - `dimension`: `{ type: 'dimension'; id: string; from: Point2D; to: Point2D; offsetM?: number; text?: string; thresholdId?: string }`（绑定 `thresholdId` 时按对应 `ThresholdGroup` 结论绿/黄/红着色）
   - `callout`: `{ type: 'callout'; id: string; anchor: Point2D; offset?: { x: number; y: number }; text: string; tone?: 'info' | 'warn' | 'danger' | 'success' }`
   - `conflict`: `{ type: 'conflict'; id: string; position: Point2D; radiusM: NumericValue; text?: string }`

6. **`StepFrame`（时间轴帧与状态机）**：
   - `{ id: string; title: string; narration: string; conditionTag?: string; actorStates?: Array<{ actorId: string; trajectoryId?: string; progress?: number; poseOverride?: { x: NumericValue; y: NumericValue; headingDeg: NumericValue }; visible?: boolean; turnSignal?: 'none' | 'left' | 'right' | 'hazard' }>; highlightIds?: string[] }`
   - **状态机契约**：
     - **快照语义**：每帧 `actorStates` 独立生效，未列出的 `actor` 回到基础定义位姿（支持任意跳转不依赖前帧累积）；
     - **位姿优先级**：`poseOverride` 优先于 `trajectoryId + progress`；`progress` 截断至 `[0, 1]` 并按**弧长归一化**采样；缺失 `trajectoryId` 时查找该 `actorId` 绑定的首条轨迹，仍无则忽略 `progress`；
     - **索引防越界（非有限值兜底 + 上下界双钳制）**：所有模式（`tabs` 切换、`side_by_side`、参数修改）先执行 `safeIndex = Number.isFinite(activeStepIndex) ? Math.trunc(activeStepIndex) : 0`，再统一采用 `effectiveStepIndex = steps.length === 0 ? -1 : Math.max(0, Math.min(safeIndex, steps.length - 1))`（`-1` 渲染基础静态场景，`side_by_side` 下较短变体停留末帧并显示「已到末帧」角标）。

---

## 5. 车型适配、视觉规范与导出契约

### 5.1 `vehicleAdapter.ts` 4 级合并与纵向四元组物理不变量校验
- **上游对接**：读取 `useVehicleStore` 当前车型资产池，复用 `src/utils/turningGeometry.ts` 的 `TurningVehicleInput`、`TURNING_PRESETS`（默认 `createPresetVehicle('unmanned_campus')`）与 `FieldSource`。
- **4 级优先级（纵向四元组原子校验）**：1. 场景 `ego` 显式手动覆盖（`manual`） > 2. 绑定 VPW 车型资产（`asset`） > 3. 缺省比例估算（`estimated`：`wheelbaseM = 0.62 * lengthM`、`frontOverhangM = 0.18 * lengthM`、`rearOverhangM = lengthM - wheelbaseM - frontOverhangM`，转向参数 `minTurningRadiusM / maxSteerDeg` 回退 `unmanned_campus` 默认值） > 4. `unmanned_campus` 兜底。
  - 耦合纵向四元组 `{ lengthM, wheelbaseM, frontOverhangM, rearOverhangM }` 禁止跨层盲拼导致破坏不变量：若高优先级仅局部覆写部分字段，固定优先由 `rearOverhangM` 吸收差值（`ro = L - wb - fo`）；若重算后仍违反 `lengthM > wheelbaseM > 0`、`frontOverhangM >= 0`、`rearOverhangM >= 0` 或 `Math.abs(frontOverhangM + wheelbaseM + rearOverhangM - lengthM) > 1e-6`，则整组回退至上一完整合法层级并写入 `diagnostics[]` 与黄色告警。
- **物理不变量与快照自包含**：校验 `widthM > 0` 及上述纵向不变量（容差 `1e-6`）；保存场景时将生效尺寸写入 `vehicleSnapshot` 保证 MCP 独立读取自包含。

### 5.2 智驾 HMI 级 SVG 视觉与多形态导出
- **`svgTheme.ts` 纯 Token 映射**：仅声明 `var(--...)` 语义 Token 映射（零硬编码 HEX 字面量，原生通过 `npm run tokens:hygiene`）；导出时通过可注入的 `resolveCssColor(token, styleReader)` 读取计算色值（支持嵌套 `var()` 展开与空值安全回退，Vitest Node 环境可注入静态 map）。
- **导出形态清单**：
  1. **单图导出**：独立无损 `.svg`（内联 HEX + 背景矩形 + Base64 图片）与 `2x / 3x` 高清 `.png`（可选标题/图例/车型角标，支持剪贴板/保存）；`side_by_side` 模式下默认导出并排复合图，下拉支持单变体导出；
  2. **多变体拼图**：`variants.length <= 3` 横向单排，`>= 4` 为 `2 × ceil(N/2)` 网格，附统一边距与变体标题条；
  3. **零依赖场景交换包（`.vpwscene.json`）**：JSON 包装 `{ bundleVersion: 1, scene: AdasSceneDocument, embeddedAssets?: Record<string, string> }`（单资产解码后原始字节 `≤ 10MB`、内嵌资产解码总字节 `≤ 20MB`、整包 JSON 文件硬上限 `≤ 30MB`），无需引入 `jszip`/`fflate`；导入时对扩展名 `toLowerCase()` 后校验 `id` 与 `fileName` 正则，碰撞内置 `preset-*` 强制剥离前缀生成新用户 ID，碰撞本地 ID 弹窗选择「另存为新场景 / 覆盖」；纯 `scene.json` 导入缺失资产时降级占位显示。

---

## 6. 模型接入、安全与 AI 双层资产工作流

- **Store 持久化隔离**：新增 `src/store/adasScenarioStore.ts`（遵循 `settingsStore.ts` 单一职责），使用 Zustand `persist` + **`partialize` 仅持久化轻量模型配置**（`textModel` / `imageModel` 的 `baseUrl` / `model` / `apiKey`，严禁持久化场景对象、Base64 图片或播放状态；Web `dev:mock` 模式禁用 `apiKey` 持久化，仅存内存会话）。在 `src/components/Settings/sections/AgentSection.tsx` 底部新增可选折叠配置卡片，API Key 使用 `Input.Password` 掩码且严禁写入 `scene.json` / `.vpwscene.json` / 日志。
- **网络与校验门禁**：一期零 Rust 改动，使用浏览器原生 `fetch`（超时默认 60s），对 `TypeError: Failed to fetch` 给出明确 CORS 排查提示与「一键复制 Prompt / 手动上传」兜底；`textModel` 输出的 DSL 必须通过与手动导入完全一致的 Zod v4 + `$expr` 白名单校验门禁，失败时停留在可编辑报错态而不落盘或渲染。
- **图生图预处理与降级**：先通过 `exportUtils` 将当前 SVG 光栅化为带纯色背景的 PNG 底图发送至 `/v1/images/edits`；若网关不支持该端点，提示并支持一键降级为「纯提示词 `/v1/images/generations` 文生图」或「手动拖拽上传 PNG/JPG/WebP（≤10MB）」。

---

## 7. 参考资料映射与一期 6 个标杆预设

| 来源资料 | 一期归属 | 表达方式 |
| :--- | :--- | :--- |
| `01-泊入姿态-垂直冲外-垂直冲内-水平.png` | 预设 1 (`preset-parking-posture`) | 3 个 `variants`（垂直冲外 / 垂直冲内 / 水平）+ 车位边线 `>20cm` 标注 |
| `02-跨车道泊入.png`、`06-斜向垂直-堵路问题.png` | 预设 2 (`preset-angled-cross-lane`) | 2 个 `variants`（斜向堵路 / 跨车道泊入）+ `sweptEnvelope` 扫掠包络 + `conflict` 冲突圈 |
| `03-停车区-无位兜底.png`、`04-泊出四类发车条件.png`、`05-POI位置-三选一.png` | 预设 3 (`preset-departure-fallback`) | 多 `variants`（无位兜底 / 四类发车条件 / POI 三选一）+ `steps` 分步解说 |
| Excel `能力分层分值方案`（探测 50m/30m、盲区 `<1m/<1.5m`、窄路 `d=0.5m`、靠边 `≤0.3m`） | 预设 4 (`preset-narrow-curbside`) | `tunableParams` + `computedMetrics` + 多组 `ThresholdGroup` 绿/黄/红动态变色 |
| Excel `10-环岛道路行驶表现`（长尾扩展标杆） | 预设 5 (`preset-roundabout-yield`) | `roundabout` 原语 + `arc`/`bezier` 轨迹 + 双车协同 `steps` 动画 |
| `07-倒车区制图`、`08-路口倒车-道路边界`、`09-高精图外掉头`、`11-规划围栏` | 预设 6 (`preset-mapping-fence-diff`) | `zone` 围栏多边形 + `side_by_side` 原图 vs 修图后双画布对比 + 截图附件挂载 |
| `10-NEM末端精准停靠开关.png` | 附件示例 | `kind: 'system_ui'` 附件挂载到预设 3/4 |
| Excel `智驾能力对比`（3车打分）与 `ODD运行域`（129行矩阵） | 一期 Out of Scope | 一期仅提取 `oddTags` 与几何阈值；完整打分/对比矩阵留待二期按 `scenarioId` 挂载 |

---

## 8. 垂直切片实施计划（Tracer Bullet Tickets）

> **全局退出门禁**：**每张 Ticket** 完成前均须执行 `npm run check`（`tokens:check && tokens:hygiene && lint && typecheck && test && build`）全绿通过；Ticket 01 与 Ticket 05 额外验证 `npm run typecheck:mcp && npm run build:mcp` 及 `node mcp/dist/vpw-mcp.mjs` 可正常启动。

### Ticket 01：依赖迁移 + Scene DSL v1 Schema + 最小 SVG 渲染器 + 桌面端挂载骨架
- **Blocking Edges**：无（立即启动）
- **交付范围**：
  - 将 `zod` 从 `devDependencies` 移至 `dependencies`；更新 `mcp/tsconfig.json` 纳入纯自包含叶子模块 `../src/utils/adasScenario/schema.ts`；
  - 实现 `schema.ts`（Zod v4 全量判别联合 Schema + 严格 `id`/`fileName` 路径安全正则 + `z.toJSONSchema()`）与 `src/types/adasScenario.ts`；
  - 实现 `svgTheme.ts`（纯 `var(--...)` 映射）与 `geometry.ts` 基础投影；
  - 实现 `ScenarioSvgCanvas.tsx` 最小渲染子集（`straight` / `roundabout` / `parkingBay` / `ego` / `agent` / `dimension` / `callout` + Y 轴翻转与文字局部反翻转）；
  - 在 `MainLayout.tsx`（`design` 组 `turning` 之后）与 `App.tsx`（`React.lazy` + `mountedTopTabs` 保活 + `MemoAdasScenarioLab({ active })` 忽略 `0x0` ResizeObserver）挂载模块，跑通单态预设 1 与单态预设 5。
- **验收标准**：`schema.test.ts`（含 `.`/`..` 拦截与非法 `arc`/`bezier` 拦截）与 `geometry.test.ts` 全绿；`npm run check` 及 `typecheck:mcp && build:mcp` 通过。

### Ticket 02：全量图元 + 求值器 + 步骤播放 + 6 标杆预设 + 车型适配器
- **Blocking Edges**：依赖 Ticket 01
- **交付范围**：
  - 实现 `evaluator.ts`（`$expr` 命名空间与一元 `+/-`、`computedMetrics` Kahn 拓扑排序与环检测、除零/`NaN` 诊断降级、多组 `ThresholdGroup` 区间/多条件/`1e-6` 容差求值、`evaluateSceneSet`）；
  - 补齐剩余图元（`intersection`/`curve`/`zone`、`poi`/`signal`/`gate`/`stopLine`/`crosswalk`、`obstacle`、`polyline`/`arc`/`bezier` 弧长采样、`sweptEnvelope`、盲区/探测扇形）；
  - 实现 `StepPlaybackBar.tsx`（快照语义、`effectiveStepIndex` 防越界、`active === false` 自动暂停）、`side_by_side` 双画布共享比例尺对比、`ScenarioInspector.tsx`（调参 + 阈值徽章）；
  - 实现 `vehicleAdapter.ts`（4 级逐字段回退 + 物理不变量校验 + 快照生成）并补齐全部 6 个标杆预设。
- **验收标准**：`evaluator.test.ts`（含环依赖、除零、`between`、`==` 浮点误差、同分平局）、`vehicleAdapter.test.ts`、`presets.test.ts`（6 预设 100% 过 Schema 校验）全绿；`npm run check` 通过。

### Ticket 03：本地目录持久化 + 无污染多形态导出与 `.vpwscene.json` 交换包
- **Blocking Edges**：依赖 Ticket 01
- **交付范围**：
  - 核验并补齐 `src-tauri/capabilities/*.json` 所需 `plugin-fs` 权限；
  - 实现 `storage.ts`：按 §3.1 解析目录、无 `index.json` 目录直扫、`.tmp.<ts>.<randomHex8>` 原子写入、窗口 `focus` 外部变更与删除检测、`forkDraft` 内存草稿与显式 Save 深拷贝资产、级联清理孤儿文件、Web `dev:mock` 内存 fallback；
  - 实现 `exportUtils.ts`：`resolveCssColor` Token 内联化、无损 `.svg`、`2x/3x .png`（剪贴板/保存）、多变体并排拼图（`≤3` 横排，`≥4` `2×N` 网格）、零依赖 `.vpwscene.json` 导入导出（含 ID 冲突处理）。
- **验收标准**：`storage.test.ts` 与 `exportUtils.test.ts` 覆盖原子写入、路径穿越拦截、预设只读 `forkDraft`、级联删除、导出 SVG 无残留 `var(--...)` 且无 Tainted Canvas；`npm run check` 通过。

### Ticket 04：应用内 DSL 编辑器 + AI 模型配置与双层视觉资产闭环
- **Blocking Edges**：依赖 Ticket 02、Ticket 03
- **交付范围**：
  - `ScenarioInspector.tsx` 新增「DSL 代码」Tab（实时编辑、Zod 字段路径报错高亮、一键格式化）；
  - `adasScenarioStore.ts`（`partialize` 仅持久化轻量模型配置，Web 模式禁存 `apiKey`）+ `AgentSection.tsx` 可选模型配置卡片（`Input.Password` 掩码）；
  - `AiGenerateModal.tsx`（一键复制含 `z.toJSONSchema()` 的 Prompt、粘贴导入、调用文本模型并强制过 Zod + `$expr` 校验门禁）；
  - `ScenarioAssetsPanel.tsx`（SVG 光栅化底图 → 图生图美化、不支持 `images/edits` 降级文生图/手动上传 PNG/JPG/WebP ≤10MB、顶栏切换「工程视图 / 渲染图 / 实景参考」）。
- **验收标准**：`aiClient.test.ts` 覆盖非法 JSON 拦截、CORS/401/超时与降级分支；导出 `.vpwscene.json` 断言不含 `apiKey`；`npm run check` 通过。

### Ticket 05：接入现有 `vpw-mcp` 4 个场景工具
- **Blocking Edges**：依赖 Ticket 01、Ticket 03
- **交付范围**：
  - 在 `mcp/src/tools/adasScenarios.ts` 实现 §3.4 定义的 4 个工具（`list_adas_scenarios`、`get_adas_scenario`、`get_adas_scene_schema`、`save_adas_scenario`），共用 `schema.ts`、`discoverLibraryPath()` 目录解析与 `preset-*` 只读拦截；
  - 补充 `mcp/src/__tests__/adasScenarios.test.ts`。
- **验收标准**：MCP 单测覆盖 4 工具正常流及 `INVALID_SCHEMA` / `INVALID_ID` / `PRESET_READONLY` / `ASSET_TOO_LARGE` / `NOT_FOUND` 错误码；`npm run check` 及 `node mcp/dist/vpw-mcp.mjs` 启动验证通过。

### Ticket 06：实景参考图闭环验证与视觉终检
- **Blocking Edges**：依赖 Ticket 02、Ticket 03、Ticket 04、Ticket 05
- **交付范围**：
  - 使用 `docs/智驾场景化/` 参考图端到端验证预设 6、附件挂载、`side_by_side` 并排拼图导出与 MCP 写入后桌面端焦点刷新；
  - 核对暗/浅双主题对比度，确认 `npm run check` 全绿（含 `build:mobile` 与 `build:mcp` 不回归）。

---

## 9. 二期演进预留（已通过 DSL 架构解耦，无需重构）

1. **可视化拖拽微调画板**：在现有 `ScenarioSvgCanvas` 之上叠加选中框与手柄，拖动车辆/障碍物/车位时直接回写同一份 `scene.json` 坐标；
2. **智驾能力评测与 ODD 工作台联动**：以 `scenarioId` 和 `oddTags` 为外键，将《无人车智驾测试评分文档》的多车横评与 ODD 矩阵挂接到场景库；
3. **可选本地无 CORS 代理**：若二期需直连未开 CORS 的本地 Ollama/企业内网网关，再引入 `@tauri-apps/plugin-http` 或轻量 Rust IPC 命令。
