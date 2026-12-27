# 现场调研模板契约与 Agent 加速解析设计方案

> **日期**：2026-12-27 ｜ **状态**：设计完成，待实施（分两期）
>
> **前置文档**：[产品需求](../PRD.md) · [领域术语](../../CONTEXT.md) · [通用现场调研采集与归档](2026-12-25-通用现场调研采集与归档-design.md) · [月台适配仿真](2026-12-25-月台适配仿真-design.md) · [VPW MCP 与 Skill 设计](2026-12-07-vpw-mcp-and-skills-design.md)
>
> **依据**：2026-12-27 `/grill-me` 需求与架构访谈（前后两端打通、SurveyProfile 统一协议、手机 P0/P1 轻引导与录音一键打标、自包含契约 + Skill 分流 + MCP 确定性校验、桌面自动感知一键回流、严格可信度分级与冲突必报）。

---

## 1. 背景、三大断点与端到端闭环

> **第一设计原则（纯提效、零强卡）**：调研模板契约是**可选外挂与加速器**，绝非准入门槛或表单锁。不选任何模板时，整个现场调研模块（拍照、录像、录音、图钉、自由尺寸、打包、通用 `REPORT.md`）保持 100% 独立可用且零界面干扰；绑定模板后也不设任何必填拦截，允许自由拍摄模板外内容、允许同一项目混搭「绑模板」与「不绑模板」分组；即便现场未选模板，事后仍可由 Agent 按指定模板口径补做抽取与排版赋能。

通用现场调研模块已经能把照片、视频、短语音与长录音按时间轴和图钉归拢打包，月台适配也已具备完整的参数定义（`src/utils/dockFit/surveyFields.ts`）和清单文本解析器（`src/utils/dockFit/parameterSheet.ts`）。但两者之间仍存在**三大断点**：

1. **采集侧断层**：手机端虽然在分组属性上预留了 `checklistTemplateId: 'dock_fit_v1'`，但没有 P0 必测项与测量口径轻引导；现场录音和拍照时，也无法顺手给素材打一个字段锚点。
2. **理解侧断层**：打包出的 `INDEX.md` 和 `survey_manifest.json` 不含下游参数口径、坐标零点与易错红线。外部 Agent 解析时要么翻源码猜定义，要么盲扫全部照片和十几分钟长录音，极易混淆基准面（如「月台高度不量活动主板」「停车距离不从防撞块起量」）。
3. **回流侧断层**：`skills/field-survey/SKILL.md` 目前只要求产出人读的 `REPORT.md`，VPW 桌面端 `FieldSurveyInspector` 尚未感知结构化抽取清单并提供一键导入 `DockFitLab` 的入口。

```mermaid
flowchart LR
  A["手机轻引导与一键字段打标<br/>(P0/P1 提示 · 录音/照片锚点)"] --> B["自包含调研包<br/>(INDEX.md §6 + profiles/*.contract.md + manifest)"]
  B --> C["外部 Agent + field-survey Skill<br/>(+ vpw_validate_dock_fit_sheet 只读校验)"]
  C --> D["双产物落盘<br/>(REPORT.md + extracted/*_dock_fit.txt)"]
  D --> E["VPW 桌面端自动感知<br/>(一键送入月台适配 3D 仿真)"]
```

---

## 2. 统一场景模板协议（`SurveyProfile` 注册表）

### 2.1 单一事实源原则

下游模块自己拥有字段定义与物理校验；`SurveyProfile` **只做投影与分级适配，绝不复制维护第二份字段名、范围或口径**。

计划目录：`src/utils/fieldSurvey/profiles/`

- `types.ts`：通用模板协议定义
- `dockFitProfile.ts`：首个落地模板 `dock_fit_v1`，直接读取 `src/utils/dockFit/surveyFields.ts` 的 `groups`
- `contractGenerator.ts`：生成自包含 `profiles/<id>.contract.md` 契约文档
- `registry.ts`：统一注册表与按 ID 查询入口

### 2.2 核心接口

```ts
export type SurveyFieldTier = 'P0' | 'P1' | 'P2';

export interface SurveyProfileField {
  /** 下游规范字段键，如 "bay.dockHeightMm" */
  key: string;
  /** 面向人类与清单格式的中文参数名，如 "月台高度" */
  label: string;
  /** 所属参数分组名 */
  group: string;
  /** P0 核心必测 / P1 按工况展开 / P2 可选与默认值兜底 */
  tier: SurveyFieldTier;
  /** 单位（mm / ° / 文本 / 枚举） */
  unit: string;
  /** 测量基准与易错口径说明 */
  guide: string;
  min?: number;
  max?: number;
  /** 枚举显示文案 → 内部值的映射 */
  enumOptions?: Record<string, string | boolean>;
  nullable?: boolean;
  /** P1 工况组标签，如 "ramp" / "slot" / "notch" / "door" */
  conditionGroup?: string;
  /** 移动端轻引导的一句话拍摄建议 */
  shotHint?: string;
}

export interface SurveyProfileContract {
  id: string;
  version: number;
  name: string;
  description: string;
  /** 坐标系、零点与正方向定义 */
  coordinateSystemNote: string;
  /** 易错红线清单 */
  redlines: string[];
  fields: SurveyProfileField[];
  outputSpec: {
    dir: 'extracted';
    fileSuffix: string;
    formatName: string;
    formatExample: string;
  };
}
```

### 2.3 首个落地模板：`dock_fit_v1`

直接从 `src/utils/dockFit/surveyFields.ts` 的 `groups` 派生全部字段元数据（标签、范围、可空性、枚举项与测量口径零重复），只额外维护分级与拍摄建议：

| 分级 | 范围 | 定位 |
|---|---|---|
| **P0 核心必测（12 项）** | `scenarioType`（桥接方式）、`bay.dockHeightMm`（月台高度）、`bay.openingWidthMm`（泊位净宽）、`bay.shoulderGapMm`（肩台净宽）、`bumper.protrusionMm`（防撞块突出量）、`bumper.innerGapMm`（防撞块内侧净距）、`deck.lengthMm`（主板长度）、`deck.widthMm`（主板宽度）、`deck.setbackMm`（主板退距）、`lip.lengthMm`（板舌长度）、`vehicle.cargoFloorHeightMm`（货台离地高度）、`tailgate.lengthMm` & `tailgate.widthMm`（尾板长度/宽度；另含 `vehicle.rearDoorType` 后门类型作为 P0 枚举核对） | 手机端轻引导默认展开、录音一键打标栏默认展示；Agent 必须显式汇报采集覆盖度 |
| **P1 按工况展开组** | 双钢台（`rampFields`）、尾板入槽（`slotFields`）、尾板前端缺口（`tailgate.notch*`）、后门开门干涉（`vehicle.door*`） | 手机端默认折叠，现场出现对应结构时再展开；契约文档完整收录 |
| **P2 可选 / 默认值兜底** | 其余约 40 项微调参数 | 手机端隐藏以保持清爽；完整写入契约文档供 Agent 在录音提到时抽取 |

### 2.4 通用扩展方式

后续新增硬件调研场景时，只需在 `src/utils/fieldSurvey/profiles/` 新增对应适配器并注册到 `registry.ts`，即可自动获得打包契约生成、Agent 分流、以及手机端轻引导能力：

- `reefer_box_v1`（冷厢内部结构与管路勘测）
- `competitor_teardown_v1`（竞品实车拆解与关键尺寸）
- `yard_clearance_v1`（场站通道限高与转弯空间）
- 后续可扩展外部自定义 JSON Profile 导入（复用同一 `SurveyProfileContract` schema）

---

## 3. 调研包自包含契约与数据结构增量

### 3.1 `SurveyManifestV1` 向后兼容增量（`src/utils/fieldSurvey/types.ts`）

均为可选字段，完全兼容既有 V1 调研包：

- `RecordingMark` 新增 `checklistFieldKey?: string`：现场录音时一键点击字段 chip，把当前 `offsetSec` 绑定到具体模板字段；
- `MediaAssetMeta` 新增 `checklistFieldKeys?: string[]`：给照片或视频直接关联模板字段，不必强行画尺寸标线或输入数值即可告诉 Agent「这张图拍的是哪个参数」。

### 3.2 调研包新增自包含契约文件（`src/mobile/survey/exportPackager.ts`）

导出 `.vpwsurvey.zip` 时，遍历 `manifest.subjects` 中引用的所有 `checklistTemplateId`，在压缩包根目录写入 `profiles/<profileId>.contract.md`。每份契约内嵌：

1. **坐标基准与易错口径红线**（让任何 Agent 零翻源码即可正确理解基准面与正方向）；
2. **P0 / P1 / P2 完整字段表**（`checklistFieldKey`、中文参数名、单位、合法范围、枚举可选值、测量口径）；
3. **目标输出格式规范**（`dock_fit_v1` 即 `parameterSheet.ts` 兼容的 `参数名 = 数值 单位 [实测|估算]  # 来源: ...`）；
4. **多源可信度分级与冲突处置红线**（详见第 4 节）。

### 3.3 `INDEX.md` 新增第 6 节：下游模板覆盖度与待抽取线索表

在 `src/utils/fieldSurvey/indexMarkdown.ts` 中，对每个绑定了 `checklistTemplateId` 的对象输出「6. 下游模板覆盖度与待抽取线索表」，分三类一目了然地呈现给 Agent：

1. **已确定字段**：已有手机端 `confidence: "measured"` 尺寸标注（直接列出数值、单位、来源图片相对路径）；
2. **有线索待抽取字段**：绑定了照片 `checklistFieldKeys`、录音锚点 `RecordingMark.checklistFieldKey`（附精确 `mm:ss`）、或标记为 `pending_scale_read` 的卷尺特写；
3. **缺失 P0 字段**：尚未采集、需在长录音全文中二次排查或标注为数据缺口的必测项。

**提速原理**：Agent 读取 `INDEX.md` §6 与 `profiles/<id>.contract.md` 后，无需通读源码或盲听整段长录音，可以直接跳转到精确的 `[mm:ss]` 转写窗口与对应照片，按唯一契约抽取并输出，大幅缩短解析耗时并降低口径误读率。

---

## 4. Agent 解析 SOP、可信度红线与 MCP 确定性校验

### 4.1 `skills/field-survey/SKILL.md` 升级

在现有五步 SOP 基础上增加**模板契约感知与双产物输出**：

- 自动检测调研目录下的 `profiles/*.contract.md`（若用户采集时忘了绑定模板、但口头指令要求「按月台适配模板解析」，也允许按约定兜底启用对应模板）；
- 严守「只增不改」原文件纪律，在项目根目录产出双交付物：
  1. `REPORT.md`：人类可读调研报告（新增「模板字段抽取与多源冲突汇总」章节）；
  2. `extracted/<序号>_<对象名>_dock_fit.txt`：100% 兼容 `parameterSheet.ts` `parseSheet` 的标准清单，每行行末 `#` 注释记录照片相对路径与录音 `[mm:ss]` 溯源。

### 4.2 严格可信度分级与冲突必报规则

| 标记 | 允许来源 | 备注要求 |
|---|---|---|
| `[实测]` | ① 手机端 `confidence: "measured"` 尺寸标注；② 录音中明确口述测距仪/卷尺实测读数（如「实测月台高 1250」） | 行末注释标明来源文件或录音 `[mm:ss]` |
| `[估算]` | AI 视觉从照片辨认卷尺/标尺刻度；口述「大概 / 约 / 目测」；或基于相邻实测值的几何推算 | 行末注释**必须**包含 `# 待人工复核` 及推断依据 |
| （不写入） | 画面、标注、录音均未出现的缺测项 | **严禁臆造数值**，在 `REPORT.md` 缺口表列出 |

**冲突红线（偏差 > 10mm）**：当多源同时给出同一字段且数值偏差超过 `10 mm` 时，按优先级「手机实测标注 > 录音明确实测口述 > 照片看尺读数 > 口述估算」取高置信值写入等号右侧，同时**必须**：

- 在行末注释写明 `[冲突: 另一来源=xxx]`；
- 在 `REPORT.md` 的风险与冲突汇总表高亮列明，严禁静默覆盖。

### 4.3 VPW MCP 只读确定性校验工具

计划新增 `mcp/src/tools/fieldSurvey.ts` 并注册到 `mcp/src/server.ts`：

- **工具名**：`vpw_validate_dock_fit_sheet`（纯只读，零文件写入，不触碰 ADR-0004 或资产治理写保护）
- **输入**：`{ sheetText: string, presetId?: string }`
- **内部实现**：直接复用 `src/utils/dockFit/parameterSheet.ts` 的 `parseSheet` 与 `dockFitProfile` 的 P0 字段列表
- **返回**：
  ```ts
  {
    valid: boolean;
    errors: string[];
    parsedChangeCount: number;
    changes: string[];
    filledP0Keys: string[];
    missingP0Fields: Array<{ key: string; label: string }>;
    qualitySummary: { measured: number; estimated: number; unknown: number };
  }
  ```
- **SOP 约束**：当运行环境已连接 VPW MCP 时，Agent 写出 `extracted/*_dock_fit.txt` 前必须调用该工具做零幻觉格式/单位/物理范围校验，修净报错后再交付。未连接 MCP 时，外部 Agent 仍可凭包内 `profiles/*.contract.md` 独立完成产出（降级为人工/桌面端导入时校验）。

### 4.4 `buildFieldSurveyAgentPrompt` 升级

在 `src/utils/fieldSurvey/agentPrompt.ts` 中自动检测 `manifest.subjects` 是否绑定了 `checklistTemplateId`：若存在，则生成的「复制给外部 Agent 指令」自动追加：

- 契约文件路径（`profiles/<profileId>.contract.md`）与 `INDEX.md` §6 线索表提示；
- `extracted/<序号>_<对象名>_dock_fit.txt` 输出路径、可信度与冲突红线；
- 若连接了 VPW MCP，先调 `vpw_validate_dock_fit_sheet` 校验再落盘。

---

## 5. VPW 桌面端自动感知与一键送入月台适配

### 5.1 服务层扫描（`src/components/FieldSurvey/fieldSurveyService.ts`）

- 在 `FieldSurveySummary` 中新增：
  ```ts
  extractedSheets: Array<{
    relPath: string;
    fileName: string;
    profileId: string;
    subjectHint: string;
  }>;
  ```
- 扫描 `{projectDir}/extracted/*.txt`（与 `REPORT.md` 感知逻辑同级），并在 `dev:mock` 模式下补充示例条目以便界面回归。

### 5.2 详情页动作卡（`src/components/FieldSurvey/FieldSurveyInspector.tsx`）

当 `extractedSheets` 非空时，在调研详情区展示对应抽取清单卡片：

- 显示解析项数、`[实测]` / `[估算]` 数量徽章、缺失 P0 提示以及 `parseSheet` 语法/范围报错（如有）；
- 提供两个操作按钮：**「复制清单」** 与 **「一键送入月台适配」**。

### 5.3 无损回流与安全边界

- `src/types/moduleBridge.ts`：为 `DockFitTransferPayload` 增加可选 `sheetText?: string`；
- `src/components/DockFitLab/DockFitLab.tsx`：消费 `pendingDockFitTransfer` 时，若存在 `payload.sheetText`，直接调用 `parseSheet(prev, payload.sheetText)` 无损载入全部 70+ 字段及 `[实测]` / `[估算]` 元信息，并弹出明确提示（如「已从现场调研导入 N 项参数，尚未保存到场景库」）；
- **安全不变量**：绝不静默覆盖 `{assetLibraryPath}/dock-fit/` 下任何已保存场景；由用户在 3D 仿真核对后主动点击「保存」或「另存为」。

---

## 6. 手机端 P0/P1 轻引导与一键打标（二期）

遵循**「轻引导、不强卡、不拖慢现场」**原则，所有模板引导均为可选辅助，未绑定模板时自由拍录体验保持完全不变。

1. **P0 覆盖度胶囊 + 可折叠引导抽屉**（`SurveyTimelineTab.tsx` + 新增 `SurveyProfileGuideDrawer.tsx`）：
   - 当当前对象绑定了模板（如 `dock_fit_v1`），在顶部工具栏展示紧凑进度胶囊（如 `月台适配 P0 4/12`）；
   - 点击展开轻量抽屉：默认展开 **P0 必测**（每项显示中文名、一句话测量口径、当前状态：已实测 / 已拍线索 / 已口述锚点 / 待采），**P1 工况组**（钢台、入槽、缺口、后门）默认折叠按需展开。
2. **录音期间一键字段打标**（`SurveyLiveRecorderBar.tsx`）：
   - 录音条上方/内部增加可横向滚动的紧凑 P0 字段 chip 条（如 `月台高度` `防撞块突出` `主板长度` `货台高度` `尾板长宽`…）；
   - 现场边量边说时轻点对应 chip，立即在当前 `offsetSec` 落下带 `checklistFieldKey` 的 `RecordingMark` 并将该 chip 标为「已口述」。
3. **照片 / 尺寸线快捷绑键**（`SurveyQuickInspector.tsx` 及尺寸标注面板）：
   - 提供轻量字段选择标签，支持给照片绑定 1 个或多个 `checklistFieldKeys`、或给尺寸线绑定单个 `checklistFieldKey`，无需现场强行敲数字键盘即可留足 Agent 提速线索。

---

## 7. 两期实施路线图与验证标准

### 一期（Phase 1）：契约、Agent 加速、MCP 校验与桌面一键回流

| 里程碑 | 核心改动范围 | 验证方式 |
|---|---|---|
| **1A. 协议与注册表** | `src/utils/fieldSurvey/profiles/`（`types.ts`、`dockFitProfile.ts`、`contractGenerator.ts`、`registry.ts`）+ 单元测试（校验与 `dockFit/surveyFields.ts` 100% 同步） | `npx vitest run src/utils/fieldSurvey/` |
| **1B. 调研包契约与索引 §6** | `src/utils/fieldSurvey/types.ts`（增量可选字段）、`indexMarkdown.ts`（§6）、`exportPackager.ts`（写出 `profiles/*.contract.md`）、`agentPrompt.ts` + 单元测试 | `npx vitest run src/utils/fieldSurvey/` + `npm run build:mobile` |
| **1C. Skill 与 MCP 校验** | `skills/field-survey/SKILL.md`、`mcp/src/tools/fieldSurvey.ts`（`vpw_validate_dock_fit_sheet`）、`mcp/src/server.ts` + MCP 单测 | `npm run typecheck:mcp` + `npm run build:mcp` + MCP 单测 |
| **1D. 桌面感知与一键回流** | `fieldSurveyService.ts`、`FieldSurveyInspector.tsx`、`src/types/moduleBridge.ts`、`DockFitLab.tsx` + `dev:mock` 界面核查 | 受影响单测 + `npm run tokens:hygiene` + `uiConsistency.test.ts` |

### 二期（Phase 2）：手机端 P0/P1 轻引导与录音一键打标

| 里程碑 | 核心改动范围 | 验证方式 |
|---|---|---|
| **2A. 轻引导抽屉** | `SurveyProfileGuideDrawer.tsx`、`SurveyTimelineTab.tsx` P0 进度胶囊 | `npx vitest run src/mobile/ src/utils/fieldSurvey/` + `npm run build:mobile` |
| **2B. 录音与照片一键打标** | `SurveyLiveRecorderBar.tsx` P0 chip 条、`SurveyQuickInspector.tsx` 字段快捷绑键 | 同上 + 变更文件 `eslint` + `typecheck` |
| **2C. 视觉与真机回归** | Playwright 多视口截图自查（iPhone Duo 1024 亮/暗 + 竖屏 390）+ 真机 HTTPS 实测（含 `LESSONS.md` L-11 音频回归） | `npm run build:mobile` + 真机验证 |

### 提交与合并门禁

严格遵循 `AGENTS.md` 两段式验证纪律：

- 迭代联调期跑受影响模块快循环（单测 + 改动文件 lint + `typecheck` + 样式时补 `tokens:hygiene` / `uiConsistency.test.ts` + 移动端 `build:mobile`）；
- 每期收尾提交 PR 前，统一跑一次全量 `npm run check`（涉及 `src-tauri/` 时再补 `cargo test`），CI 绿后 squash 合并进 `main`（带 `--delete-branch`）。
