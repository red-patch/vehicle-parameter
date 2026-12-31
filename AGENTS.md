# AGENTS.md — VPW

> 所有 AI coding agent（Codex / Claude Code / Alma 等）的项目入口，改代码前必读；Claude Code 经根目录 `CLAUDE.md` 引入本文件。
> 这里只放「每次都要知道」的规则，细节在链接的文档里，用到再读。文中的路径与 npm 命令由 `src/__tests__/agentsDoc.test.ts` 校验，文件改名/删除时会变红。

## 红线（碰到先停下问用户）

- **不擅自发布**：未经用户明确授权并指定版本号，不在 agent 会话里执行 `npm run release` / `scripts/release.sh`
- **不直推 `main`**：`main` 有分支保护（必需检查 `check`，管理员也不能绕），一律「分支 + PR」（[LESSONS.md](LESSONS.md) L-6）
- **不改 `identifier`**：`src-tauri/tauri.conf.json` 的 `com.vehicle.parameter` 决定用户数据目录，改了老用户的配置/资产路径/令牌全部失联。产品名与包标识解耦是刻意的
- **手机查看服务三条不动**（`src-tauri/src/mobile.rs`，ADR-0004 / [ADR-0007](docs/adr/0007-controlled-remote-lab-writes.md)）：**只绑 `127.0.0.1`**（局域网不可见，只经隧道对外）、**A 类权威主数据严格只读**（非 GET 一律 405，无写端点；仅 B 类独立设计与仿真方案 `dock-fit` / `cargo-box` / `adas-scenarios` 在 `allow_lab_writes` 开关 + `X-VPW-Client: 1` 头 + 乐观锁下受控 `PUT`/`DELETE` 写回）、**每设备长期 token**（非共享码）；改动后跑 `cargo test`
- **真实数据只读、凭证不入库**：`docs/` 下的车辆 .xlsx/.csv 不改；不提交 `settings.local.json`、`.env`、任何凭证，也不提交用户发来的真实导出文件
- **资产池布局已冻结**：流体多列 / 浮动购物车 / 导航浮窗 / 列表头的视图·分组·排序·列 四个下拉，由 `docs/plans/2026-10-13-asset-panel-redesign-v2-design.md` 等三份设计冻结；UI 规范只约束控件形态，不重排布局
- **需求以 `docs/PRD.md` 为准**：功能改动与 PRD 冲突时先确认再动手

## 项目简介

面向整车产品工作的桌面工具（产品名 **VPW**）：车型资产治理与筛选、公告记录归档与比对、法规标准库、参数导入（Excel/CSV）、智能填报、数据体检与修复、版本对比、导出。名称刻意中性，不绑定单一品牌或单一角色。
技术栈：**Tauri 2 + React 19 + TypeScript + Vite 7 + Tailwind 3 + Ant Design v6 + Zustand**，Excel 解析/导出用 `xlsx`（SheetJS）、模糊匹配用 `fuse.js`、整车设计页用 three.js（React Three Fiber），后端逻辑在 Rust（`src-tauri/`）。

## 验证（改完必须跑）

验证分**两段**：**迭代联调期**跑受影响模块的快循环（约 10–15 秒，避免每改几行就等 2 分钟全量），**提交 / 发 PR 前**收尾跑一次全量门禁（不降级合并标准）。

```bash
npm run check      # tokens → lint → typecheck → test → build 全量门禁（提交 / PR 前跑一次）
```

| 阶段 / 改了什么 | 至少跑 |
|---|---|
| **迭代联调期**（真机调试 / 连续微调，未提交） | `npx vitest run <受影响模块路径>` + `npx eslint <改动文件>` + `npm run typecheck`；改了样式/令牌补 `npm run tokens:hygiene` + `npx vitest run src/__tests__/uiConsistency.test.ts`；改了移动端补 `npm run build:mobile`（约 1 秒） |
| 文案 / 样式 / 界面结构（收尾） | `npm run tokens:hygiene` + `npm run lint` + `npx vitest run src/__tests__/uiConsistency.test.ts`（UI 护栏在测试里，只跑 lint 会漏） |
| 逻辑 / 解析 / 导出 / store（提交 / PR 前） | `npm run check` |
| `src-tauri/` | 在 `src-tauri/` 下 `cargo test`，再 `npm run check` |
| 本文件 | `npx vitest run src/__tests__/agentsDoc.test.ts` |

- **类型检查只认 `npm run typecheck`**（或 `check`）：根 `tsconfig.json` 是 solution 文件，裸跑 `tsc --noEmit`（含 `-p .`）检查零个文件，「通过」是假的
- **本地绿 ≠ HEAD 绿**：提交前 `git status --short` 不能留着被引用、却没 `git add` 的新文件（`??`）；拿不准就在干净 worktree 里跑一次 typecheck（L-5）
- 报告里写出**实际跑的命令**；没跑的写「未跑」，不能省略（迭代期跳过的全量检查须标明「待合 PR 前补跑 `npm run check`」）

## 界面验证（没有 Tauri 也能看）

- `npm run dev:mock`，浏览器打开 `http://localhost:5173`：Tauri 换成内存文件系统（`scripts/dev-mock/tauri-mock.js`），自带一个空资产库，刷新即清空。只在 mock 模式注入，不影响 `npm run dev` / `tauri dev` / 构建
- 数据从界面导入（车型资产 → 左栏「导入车型数据」）；要预置文件（如枚举词表 `custom_enums.json`）用 `window.__VPW_MOCK_FILES__`，见脚本头注释
- 改了表格 / 弹窗 / 列表：用**真实规模**数据回归——一次导入可达约 500 车型 × 500 参数，车型名、参数名都可能很长；亮 / 暗色都看
- 视觉对照：[docs/design-baseline/README.md](docs/design-baseline/README.md)（2026-11-20 基线；token 由源码提取，颜色以 `design-baseline.json` 为准，不从截图吸色）
- 性能只在生产构建下测（`npm run build && npm run preview`）：dev 模式页面切换要 2-3s，生产仅 17-70ms

## 提交与 PR

- **所有对话统一开发**。本项目唯一长期开发分支为 `feat/vpw-integrated-dev`，跟踪 `origin/feat/vpw-integrated-dev`。新对话和续接会话动手前先运行 `git worktree list` 和 `git status -sb`，进入已检出该分支的工作树。若本地分支缺失，先从同名远端恢复。遇到分支切换或并行编辑，先重读目标文件，保留其他会话的改动，提交时只暂存本次内容。
- 日常功能、修复、文档和 Dev 联调都在该分支完成。禁止自行另开开发分支、切换共享工作树的分支、强推或删除集成分支。推送前核对上游，出现分叉先合并并验证。正式发布仍走独立发布流程。
- commit 用 `type(scope): 中文摘要`，需要时加「— 补充」；type 取 feat / fix / refactor / test / docs / chore / style，scope 用模块名（`asset-pool`、`data-purify`、`ui`、`release`…）
- 新建文件和引用它的改动同批提交（L-5）
- PR 描述写：改了什么、为什么、跑了哪些检查（没跑的写「未跑」）
- **合入主线**。从 `feat/vpw-integrated-dev` 向 `main` 提 PR，核对本轮全部提交后启用 `gh pr merge <号> --squash --auto`，等待必需检查 `check` 通过。合并后把最新 `origin/main` 合回开发分支并正常推送，保留本地和远端开发分支供后续对话继续使用。
- **清理分支**。清理前核对分支内容、开放的 PR 和工作树。始终保留 `main` 和 `feat/vpw-integrated-dev`。旧清理脚本仅用于预览，避免批量删除长期分支。

## 本地用上最新代码

**默认交付到 Dev**。新功能、功能调整、界面改动和 bug 修复，每轮交给用户试用前，代理主动完成以下步骤，无需用户再提醒。纯文档改动或用户明确要求不重启时跳过。

1. **开发中快速验证**。按上方验证表跑受影响的检查，连续微调用 mock 和热更新。每轮交付前统一重启一次，提交 / PR 前仍跑全量门禁。
2. **编译并重启**。确认工作树包含本次改动，核对旧进程的工作目录，只正常停止本项目对应的 Dev 实例。涉及移动端或其共享依赖时，先跑 `npm run build:mobile` 更新 `src-tauri/mobile-dist/`（已改为运行时资源目录读取，不再触发 Rust 重编）。再运行 `npm run tauri dev`（未运行则直接启动），等待增量编译完成、桌面应用就绪，保持运行供用户试用。避免误关正式版、其他会话或丢失未保存内容。
3. **核对实际版本**。桌面看侧栏或设置中的版本与构建号，可用 `http://localhost:5173/__vpw_dev_build_id` 核对构建号。移动端对照 src-tauri/mobile-dist/version.json 和运行中手机查看服务的 `/version.json`，核对 version、buildId。两端构建号分别读取，不手动递增正式版本号。
4. **交付时说清楚**。在 Dev 复测本次改动，回报「改动点 · Dev 启动状态 · 各端实际 v版本号 + 构建号 · 测试入口与结果」。只验证到服务端就写明真机未测。启动失败、版本不符或无法核实时说明卡点，不能仅凭 mock 通过或构建成功宣称已更新。

后续发现能稳定缩短开发或测试时间的方法，验证后把适用条件、命令和成功判据补到本节，替换过时步骤。

### 联调与安装命令速查

| 想知道什么 | 命令 | 耗时 |
|---|---|---|
| 桌面界面/交互对不对 | `npm run dev:mock`（浏览器开 `http://localhost:5173`） | 秒级热更新 |
| 移动端页面（本地预览 / 热更新） | 本地 `npm run dev:mobile:mock`，热更新已运行的正式版/Dev 跑 `npm run sync:mobile`（零 Rust 编译） | 约 1–15 秒 |
| 真实 Tauri 内核（文件系统、Rust 命令） | 在包含本次改动的工作树里 `npm run tauri dev` | 首次编译后热重载 |
| 装到 `/Applications` 当日常工具用 | `npm run ship:local` | 约 10-15 分钟 |

`ship:local` 会从 **`origin/main`** 建临时 worktree 打包再安装，**不读当前工作区**——
所以工作区里别的会话没提交的东西不会混进装好的 app。它不动当前分支、不碰未提交改动。
不要在工作区直接跑 `npm run tauri build`：那样打出来的是当前工作区（可能混着多个会话的在制品）的混合物。

正式发布（在独立 worktree 中同步版本 + 自动 PR + 打 tag 触发 CI Draft→双端构建→自动公开 Release）走 `scripts/release.sh`，未经明确授权不执行。

## 执行纪律

- 同一步骤失败两次：停下、记录卡点、重新计划，不要第三次硬试
- 修因不修表：禁止靠压制报错、放宽断言、跳过检查让问题消失
- **回退测试**：宣称「修好」前，把旧代码放回去，新写的测试必须**真挂、且挂得明白**（指出哪个行为错了）；编译不过、测试被跳过都不算修好
- **同类 bug 一次修全**：同一问题一次覆盖所有平台 / 所有实例，不留尾（如 CI 依赖同时覆盖 Windows 与 macOS、发布配置同时覆盖各目标平台）——L-1 / L-2
- **多个 AI 会话会并行改同一工作树**：动手前重读目标文件现状（不能凭本会话早前的读取）；验证失败先分诊是不是并行会话的在制品，再决定修不修
  - 撤销自己的改动时**只删自己新增的部分**；`git checkout` / `git restore` / `git stash` 会连带抹掉并行会话的在制品，一律不用
  - 已经覆盖了就查 `~/.claude/file-history/<会话 id>/`：按会话分目录，`@vN` 递增，覆盖前的版本通常就在里面
- **改了文档里的数字 / 引用，全库核对指向它的地方**（L-4）；能不写死的数字就不写，写「以 X 为准」
- 收尾报告 2-3 行：选了什么、放弃了什么、为什么；权衡时兼顾 UX（用户）、DX（后续开发者）、AX（下一个代理）

## 导航指针

- **领域术语**：[CONTEXT.md](CONTEXT.md) 是词汇表（资产/受控属性/身份键/公告记录…），读设计文档或写用户文案前先对齐；`_Avoid:_` 行是禁用叫法
- **错题本**：[LESSONS.md](LESSONS.md) 记 agent 的工程教训（返工/不该合/验证糙），同一教训在 3 个不同日期重现即升格进本文件；开工前扫一眼与本次改动相关的条目
- **架构决策**：[docs/adr/](docs/adr/)——0001 受控属性分层、0002 身份键与永不静默覆盖、0003 主文件退役、0004 只读远程访问面
- **设计方案**：`docs/plans/YYYY-MM-DD-主题-design.md`，带「日期｜状态」头与前置文档链；新设计照此体例落盘，实施完把状态头改为「已实施」。引用旧方案前先核对现状（如 `docs/交互优化设计方案.md` 部分已陈旧，见其文件头）
- **资产管理页组件链**：`MainLayout('pool')` → `ParameterWorkbench` → `AssetPoolLayout` → `AssetSidebar` / `AssetFilterBar` / `AssetGroupTree`；`src/components/AssetLibrary/` 只装筛选面板和弹窗抽屉，不是页面入口
- **设计类 skill**：`.agent/skills/` 下的 frontend-design、ui-ux-pro-max 只用于**全新界面**的方案探索；与本文件或 UI 护栏冲突时以本文件为准，不得据此改既有页面的字体、配色、密度、布局
- **产品改名**：按 [docs/产品名落点.md](docs/产品名落点.md) 逐条执行（TS 侧共用 `src/constants/app.ts` 的 `APP_NAME`；拉丁后缀「VPW」不可省）

## 信息架构导航

> 按「用户能看到的页面 / 功能区」定位源码，不用先翻代码。顶层 tab 由 `src/App.tsx` 分发；`pool` / `compare` / `fill` / `purify` 共用 `ParameterWorkbench`，其余各是一页。目录级说明见下节「目录地图」。

| 功能区（tab） | 入口与源码目录 | Zustand 状态 | 后端命令（`src-tauri/src/`） | 相关 utils |
|---|---|---|---|---|
| 车型资产（`pool`） | `src/components/ParameterWorkbench/AssetPool/`：入口 `AssetPoolLayout.tsx`，三栏为 `AssetSidebar.tsx` / 列表 / `AssetCart.tsx`；导入与文件管理在 `AssetSidebar` → `FileManager.tsx` | `vehicleStore`（`activeAssets`、`selectedProductNames`、`assetLibraryPath`）；公告关联读 `announcementStore` | `scan_asset_library`、`save_assets_batch`（`assets.rs`）；导入走 `read_workbook`（`excel.rs`） | `assetManager`、`assetGrouping`、`assetSort`、`assetViews`、`assetFacets`、`facetFilters`、`assetGovernance`、`assetAlias`、`assetKeyHeal`、`assetTagGroups`、`assetImportDedup`；hooks `useAssetLibrarySnapshot` / `useRequiredBaseline` |
| 版本对比（`compare`） | `src/components/ParameterWorkbench/`：入口 `CompareView.tsx`，文件摘要 `CompareFileSummary.tsx`；旧版整表比对 `src/components/DiffViewer/LegacyDiffPanel.tsx`（隐藏 tab `diff`） | `vehicleStore`（`baseFile`、`targetFile`、`diffResult`、`compareMode`、`currentCompareProducts`） | 无专属命令；HTML / Markdown 报告由前端 `saveTextReport` 导出 | `compareMatrix`、`compareReport`、`assetCompare`、`comparator`、`diffReport`、`requiredBaseline`、`vehicleSelectionState` |
| 智能填报（`fill`） | `SmartFillView.tsx`；`Segmented` 三模式：单车填报 → `src/components/SmartFiller/MatchResultTable.tsx`，多车取数 → `BidPullView.tsx`，自由多车整理 → `MultiVehicleView.tsx` | `vehicleStore`（`matchResults`、`currentSmartFillProduct` / `currentBidPullProducts` / `currentMultiVehicleProducts`、`miitData`） | `read_workbook`（读需求表）、`export_xlsx`（车上云模板导出） | `matcher`、`matchingEngine`、`fieldMapping`、`bidFieldMapping`、`productConfidence`、`excelParserAsync`；导出 `SmartFiller/useFieldGroupExport.ts` |
| 数据体检与修复（`purify`） | `src/components/DataPurify/`：入口 `DataPurifyView.tsx`，异常归类 `purifyAnomaly.ts`，参照车型同步 `ReferenceSync.tsx` | `vehicleStore`（`currentPurifyProduct`、`purifyReferenceProduct`、`repairContext`） | 无专属命令；资产读写走 `assetManager` + FS 插件 | `vehicleFieldDiff`、`attributeEnums`、`fieldLists`、`assetSourceTags`、`requiredBaseline` |
| 公告中心（`announcement`） | `src/components/AnnouncementQuery/`：入口 `AnnouncementQuery.tsx`；归档 / 分组表、批量导入、迁移、批次比对分别在 `AnnouncementArchiveList.tsx`、`AnnouncementGroupedTable.tsx`、`AnnouncementBatchImportModal.tsx`、`AnnouncementMigrationModal.tsx`、`AnnouncementBatchDiffDrawer.tsx` | `announcementStore`（扫描结果缓存，磁盘即事实源、不持久化） | `scan_announcements`、`move_to_trash`、`copy_files_to_clipboard`（`announcements.rs`）；新 PDF 探测 `scan_pdf_candidates` / `probe_downloads` / `cancel_pdf_scan`（`pdf_sniff.rs`） | `announcementRecord`、`announcementParamParse`、`announcementScan`、`announcementGrouping`、`announcementCompare`、`announcementMigration` |
| 法规标准（`regulation`） | `src/components/RegulationLibrary/`：入口 `RegulationLibrary.tsx`；表格 / 筛选 / 详情 / 导入 / 核验为 `RegulationTable.tsx`、`RegulationFilterPanel.tsx`、`RegulationDetailDrawer.tsx`、`RegulationImportModal.tsx`、`RegulationVerifyModal.tsx` | `regulationStore`（目录统一派生自 `{assetLibraryPath}/法规标准`，仅持久化旧版迁移路径 `legacyRootPath`，记录与词表在 `_regulations.json` sidecar） | `read_regulation_sidecar`、`write_regulation_sidecar`、`scan_regulations`、`extract_regulation_hints`、`inspect_external_regulation_files`、`archive_regulation_files`、`migrate_regulation_library`（`regulations.rs`）；国标核验 `verify_gb_standard`（`regulation_verify.rs`） | `regulationIO`、`regulationTypes` |
| 字段与词表（`dict`） | 入口不在 `Settings/`：`src/components/SmartFiller/ConfigManagerView.tsx`；三个 Tab 为枚举字典配置、核心字段配置、标签分组配置。招标映射不在这里，在智能填报 → `BidMappingDrawer.tsx` | `vehicleStore`（库路径）+ `attributeEnums` 的模块级缓存 | 无专属命令；配置文件（如 `custom_enums.json`）走 FS 插件 | `fieldLists`、`attributeEnums`、`fieldMapping`、`enumImportRowMapping`、`assetTagGroups` |
| 整车设计（`designer`） | `src/components/VehicleDesigner/`：入口 `VehicleDesigner.tsx`；`Canvas/`、`ParameterPanel/`、`modals/` | `useSavedConfigs.ts`（页内保存配置）；向其他模块镜像快照至 `vehicleStore` | 无 | `parseParams`、`deriveParams`；3D 用 three.js / React Three Fiber |
| 货箱设计（`cargo-box`） | `src/components/CargoBoxLab/`：入口 `CargoBoxLab.tsx`、`CargoTopBar.tsx`、`CargoObjectTree.tsx`、`CargoInspector.tsx`、`CargoBottomBar.tsx`；`Canvas/`（`CargoScene3D`、`CargoOverview`、`CargoDrawing`、`CargoOrtho2D`、`CargoCompareView`）、`modals/`（`CargoImportModal`、`CargoExportModal`）；[设计基线](docs/plans/2026-12-29-货箱设计-design.md) | `vehicleStore`（`pendingCargoBoxTransfer` / `latestCargoBoxSnapshot`，不持久化）；项目与方案经 `storage.ts` 落盘 `{assetLibraryPath}/cargo-box/` | `GET /api/cargo-box/projects`；受控写回 `PUT/DELETE`（`mobile.rs`，ADR-0007） | `src/utils/geometry3d/`（与月台适配共用 3D 变换与 SAT 核）；`src/utils/cargoBox/`（纯 TS 零 Three.js：`boxModel`、`doorKinematics`、`measurements`、`collision`、`comparison`、`templates`、`storage`、`bridge`、`drawing`、`sectionDrawing`、`sectionChains`、`sectionLabels`、`projection`、`exports`）；后台 Worker `src/workers/cargoBoxCuboid.worker.ts` |
| 月台适配（`dock-fit`） | `src/components/DockFitLab/`：入口 `DockFitLab.tsx`，桥接方式见 `DockTopBar.tsx`（含[无尾板直搭](docs/plans/2026-12-27-无尾板直搭-design.md)）；`Canvas/`（`DockScene3D`、`SideSectionView`、`TopProjectionView`）、`ParameterSidebar`、`ParameterTransfer`（复制与粘贴测量清单，解析见 `parameterSheet.ts`）、`VerdictPanel`、`LimitsPanel`、`TimingSearchDrawer`（V1.5 反算停车与降板时机抽屉，后台 Worker 在 `src/workers/dockFitSearch.worker.ts`）、`TimelineBar`、`modals/`（[设计基线](docs/plans/2026-12-25-月台适配仿真-design.md)，V1 亮色版） | `vehicleStore`（`pendingDockFitTransfer` / `latestDockFitSnapshot`，不持久化）；场景经 `storage.ts` 落盘 `{assetLibraryPath}/dock-fit/` | `GET /api/dock-fit/scenarios`；受控写回 `PUT/DELETE`（`mobile.rs`，ADR-0007） | `src/utils/dockFit/`（纯 TS 零 Three.js：`kinematics`、`geometryProxy`、`ramp` 和 `limits`（登高台、入槽及极限反算，界面 `RampFields`）、`timingSolver`（V1.5 四层子段缓存反算）、`notch` 和 `notchSolver`（尾板缺口与肩台避让反算）、`satCollision`、`overlapAndPass`、`evaluator`、`storage`、`assetBridge`、`presets`） |
| 城配场景（`urban-delivery`） | `src/components/UrbanDeliveryLab/`：入口 `UrbanDeliveryLab.tsx`、`ShowcaseViews.tsx`、`WorkspaceView.tsx`、`WorkspaceModules.tsx`、`ScenarioVisualParts.tsx`（[整合方案](docs/plans/2026-12-31-城配场景整合-design.md)） | 组件内状态 + 独立持久化 `vpw.urbanDelivery.v1`（桌面同步落盘 `{assetLibraryPath}/urban-delivery/library.json`） | 无（纯前端 + 现有 FS 插件） | `src/utils/urbanDelivery/`（纯 TS 零 DOM 依赖：`types`、`assets`、`catalog`、`initialData`、`legacyFleet`、`time`、`validation`、`migration`、`filter`、`svgRender`、`storage`、`offlineExport`） |
| 全局搜索（`⌘K`） | `src/components/GlobalSearch/`：入口 `GlobalSearchModal.tsx`，由 `src/components/Layout/MainLayout.tsx` 挂载；功能检索和侧栏共享 `src/components/Layout/navigation.tsx`，跨页返回见 `src/components/Layout/NavigationHistory.tsx` | `globalSearchStore`（只管面板开合）；三域数据读 `useAssetLibrarySnapshot` / `announcementStore` / `regulationStore`；跳页信号 `vehicleStore.pendingGlobalSearch` | 无 | `globalSearch`、`assetAlias`、`assetGovernance` |
| 设置（含手机查看 / Agent 接入） | `src/components/Settings/`：入口 `SettingsModal.tsx` → `sections/`（`AppearanceSection` / `PathsSection` / `MobileSection` / `AgentSection` / `ShortcutsSection` / `DataSection`） | `settingsStore`（开关、字号、当前分区）、`themeStore`；资产库路径在 `vehicleStore.assetLibraryPath` | 手机查看：`start_mobile_server`、`mobile_server_status`、`set_mobile_server_enabled`、`set_mobile_allow_lab_writes`、`set_mobile_public_url`、`create_mobile_pairing_code`、`revoke_all_mobile_devices`（`mobile.rs`）；自建中继：`set_mobile_relay`、`regenerate_mobile_relay_token`（`mobile_relay.rs`） | `constants/shortcuts`、`libraryPathPrompt`、`mcpSetupSnippet` |
| 参数导入（跨页面，不占顶层 tab） | 现行入口在车型资产左栏 `AssetSidebar.tsx` → `FileManager.tsx`；`src/components/FileUpload/ExcelUploader.tsx` 只服务旧版 `LegacyDiffPanel` | `vehicleStore`（工作集；会话由 `sessionPersistence` 恢复到 `appDataDir/session.json`） | `read_workbook`（`excel.rs`） | `excelParser`、`excelParserAsync`、`excelParserHorizontal`、`src/workers/excelParser.worker.ts`、`assetImportDedup`、`importTransients` |

- **共用底座**：`App.tsx` 负责 tab 分发与全局主题；`Layout/MainLayout.tsx` 挂全局搜索、设置、快捷键；`common/` 是列表页与控件的统一构件（见「UI 构件」）；车辆身份键与显示名统一走 `vehicleInstance` + `store/vehicleSelectors`，各页不要自己拼。
- **改功能先找页**：先在上表定位入口组件，再顺着它的 import 找 utils / store；`src/components/AssetLibrary/` 只装筛选面板和弹窗抽屉，不是页面入口。

- **移动端三空间**：`src/mobile/App.tsx` → `components/ModuleSwitcher.tsx`，查数和对比见 `components/LookupWorkspace.tsx`、`components/CompareReadingBar.tsx`，跨空间录音返回见 `components/RecordingReturn.tsx`，仿真与工程及月台全屏见 `labs/MobileLabHost.tsx` 和 `labs/labHost.css`，[内屏右侧导航](docs/plans/2026-12-28-内屏右侧避让-design.md)与模块切换共用 `components/ModuleSwitcher.tsx`，内容宽度分档和视口恢复见 `hooks/useMobileViewport.ts`。共用交互样式见 `src/mobile/workspace.css`。
- **移动端调研**：`src/mobile/components/FieldSurveyView.tsx` → `SurveyTimelineTab.tsx`（按天折叠 `useTimelineDays.tsx`、编排矩阵 `SurveyTimelineMatrix.tsx`、列表 `SurveyTimelineRow.tsx`）。现场采集与录音控制见 `SurveyCaptureMenu.tsx`、`SurveyLiveRecorderBar.tsx` 和 `src/mobile/survey/useFieldRecorder.ts`。图片详情与关联录音见 `SurveyAnnotatorModal.tsx` 和 `SurveyMediaInfo.tsx`。长按归组、拖动及废片恢复见 `SurveyQuickArrange.tsx`，批量补录见 `src/mobile/survey/useSurveyImport.ts` 和 `src/utils/fieldSurvey/grouping.ts`，时间分段见 `src/utils/fieldSurvey/timelineMatrix.ts`。

## 目录地图

| 路径 | 说明 |
|---|---|
| `src/components/` | 功能模块（ParameterWorkbench / SmartFiller / DiffViewer / DataPurify / AssetLibrary / AnnouncementQuery / RegulationLibrary / FileUpload / GlobalSearch / Settings / Layout / VehicleDesigner / CargoBoxLab / DockFitLab），通用构件在 `common/` |
| `src/store/` | 全局状态 |
| `src/workers/` | Web Worker（解析等重计算） |
| `src/utils/` | 纯函数工具，优先把逻辑放这里方便测试 |
| `src-tauri/` | Rust 后端、Tauri 配置、capabilities 权限 |
| `mcp/` | VPW 对外只读 MCP Server 与受控旁路治理引擎（复用 `src/utils/` 纯函数） |
| `skills/` | 配套 Agent Skill（如 `skills/vpw-data/`），指导外部 Agent 正确调用 VPW MCP |
| `scripts/` | 在用：`release.sh`（正式发布）、`ship-local.sh`（本地打包安装）、`prune-merged-branches.sh`（清理已合并分支）、`start.sh`、`dev-mock/`、`build-mcp.mjs`、`install-mcp.mjs`；`debug_*` / `test_*` / `verify_*` 多为一次性验证脚本 |
| `docs/` | PRD.md、User_Manual.md、ADR、设计方案、测试数据 |

## 大文件（改动需格外小心）

- 超过 **700 行**的组件视为热点：新增逻辑写到独立文件 / 子组件 / hook，不要再往里堆。实时名单：
  `find src -name '*.tsx' -not -path '*/__tests__/*' | xargs wc -l | sort -rn | head`
- 最大的两个：`src/components/ParameterWorkbench/AssetPool/AssetPoolLayout.tsx`、`src/components/SmartFiller/ConfigManagerView.tsx`。资产对象级动作（重命名/激活/删除/标签/公告关联）已抽到 `src/components/ParameterWorkbench/useAssetActions.tsx`，新动作加在那里，别堆回 AssetPoolLayout

## UI 构件（用这些，别手搓）

**同一个意图只允许一种写法。** 本仓库曾因「构件只封容器、不封控件」而分化出 3 种搜索框、4 种枚举筛选编码——规范靠记忆必然被击穿（多会话并行 + 手搓零成本），所以把规范做成了**机器可判红**的护栏：`src/__tests__/uiConsistency.test.ts`（违反即 `npm run test` 变红）。

| 意图 | 唯一构件 | 禁止 |
|---|---|---|
| 列表页外壳 + 工具条 | `common/ListToolbar`（**固定 3 段槽位**，见下） | 自造 `<Card title=… extra=…>` + 另一行筛选、`<FilterBar>` 外壳 |
| 顶部上下文配置区（选车/输入） | `common/CollapsibleContextBar`（支持一键收起为 36px 单行摘要并持久化偏好；左选车、右输字段） | 不可折叠常驻配置 `Card`、各页左右顺序颠倒 |
| 导出 / 复制主入口 | `common/ExportActionButton`（单格式单按钮、≥2 格式收进 `导出 ▾`，带 `✓` 瞬时反馈） | 平铺多个导出/复制按钮、各页自写下拉顺序 |
| 搜索框 | `common/SearchInput`（宽度只收 `sm\|md\|lg`） | `<Input.Search>`、裸 `Input` + `prefix={<SearchOutlined}`、拿 `TextArea` 当搜索框 |
| 维度/快捷筛选 | `common/FacetChips`（`tone` 只收语义档） | `Tag.CheckableTag`、`Checkbox.Group`、变色主按钮、裸 `Tag` 变色 |
| 视图 / 模式切换 | antd `Segmented` | `Radio.Group optionType="button"`（做同一件事的另一种写法） |
| 筛选行的标签 | `common/ListToolbar` 的 `<FilterItem label="层级">`（**冒号由组件补，label 不写**；只给维度，搜索框不带标签、靠右） | `label="搜索:"`、自己拼冒号、`搜索：` 标签 |
| 列表计数 | `ListToolbar` 的 `count`（`26` / `17 / 26`）；短标签带数用 `common/CountLabel` | 「共 N 项」、`<Tag>已选 3 款</Tag>`、`全部 (26)` 括号拼接 |
| 行内操作列 | `common/RowActions`（图标按钮 + Tooltip，>3 个自动收「更多」，删除传 `danger`/`confirm`） | `type="link"` 图标、红色 `danger` 垃圾桶常驻、裸 `Popconfirm` + `Button` |
| 状态列 | `common/StatusDot`（`tone` 只收 5 个语义档） | antd 预设色 `<Tag color="green">`（暗色不翻转、整列涂满） |
| 动态列标题（车型名等） | `common/ColumnTitle` + 列 `ellipsis: true`（`DataTable` 自动切 fixed 布局） | 长名直接当 `title`（表头折 3 行、列宽失控） |
| 表格分页 | `common/tablePresets`：页面 `pagePagination()`（50），弹窗/抽屉 `compactPagination()`（20） | `pageSize: 数字字面量` |
| 单元格文本 / 就地编辑 | `common/CellText`（只读态是文本，点开才变输入框） | 输入框常驻（会把行高撑开、与其他行不齐） |
| 「还没选车型」前置提示 | `common/SelectVehiclesHint`（带「去车型资产选择」直达按钮） | 每页手写 `Alert message="请先在「车型资产」中选择车型"` |
| 「资产库目录未设置」提示 | `utils/libraryPathPrompt`：toast 用 `warnLibraryPathMissing()`，空状态用 `LIBRARY_PATH_MISSING_TEXT` + `openLibraryPathSettings` | 自写文案（「数据源面板」已下线、「应用右上角」不准确），或只说不给入口 |
| 引导型空状态（前置条件没满足） | `common/GuideEmpty`（一句现状 + 下一步按钮，按钮用 default） | 一行灰字没有出路；纯展示的「暂无数据」继续用 antd `Empty` |
| 通用文案 / 平台词 | `src/constants/copy.ts`（`PLATFORM_COPY`、`ACTION_COPY`、`DOMAIN_TERMS`、`EMPTY_COPY`） | 硬编码 `访达`/`废纸篓`、重复拼 `下载 CSV`/`复制CSV`、与快捷键定义漂移的文案 |
| 面向用户的错误提示 | `utils/errorMessage`（`formatErrorMessage()` / `extractErrorDetail()`） | 直接把原始 `String(err)`、`[object Object]`、堆栈或 `详见控制台` 透传给用户 |
| 品牌色实色填充（白字） | `bg-brand-fill` / `border-brand-fill` | `bg-brand text-white`（暗色下 `--brand` 是浅色文字色，白字看不清） |


**列表页工具条的 3 段槽位**（段序固定，不得调换；① ③ 可整段省略；典型用法见 `src/components/common/ListToolbar.tsx` 文件头）：

```
① 标题 + 计数                          [操作按钮…]     ← 最多 1 个 primary
② 筛选：视图切换 · 快捷 chips · 搜索                     ← 改「数据集合」
③ 显示选项：隐藏无值字段 · 按字段名合并                   ← 只改「呈现方式」
```

②③ 必须分开：版本对比曾把两个显示开关混进筛选行，是最明显的语义混淆。
操作按钮 ≥3 个时收进 `⋯`/`Dropdown`；**同一动作一屏内只出现一次**。
**primary 只给「产出 / 终点动作」**——即「用户做完哪一步就可以离开这个页面」；
导入、迁移、刷新一律 default。**页面没有 primary 是合法状态**，别为了好看硬提一个。

**文案**：`<动作> <格式>` 两段式，动作限 `导出/复制/下载/导入`，格式限 `CSV/Excel/PDF`
（`导出 CSV`，不是 `导出CSV`/`下载 CSV`）。业务词可例外（如 `车上云系统模板导出`，它回答了「导给谁用」）。

**容器**：列表页外壳用 `ListToolbar`，**不要再套 `Card`**（会成盒中盒）；`Card` 留给非列表的内容块。
**弹窗/抽屉内的表格**只遵守「表格内部」（行高、单元格纪律、控件形态），不要求有标题行/导出区。
**刷新**：凡有刷新，形态为「图标按钮 + Tooltip」；没有刷新入口的页面多半是数据本就来自当前会话，不算不一致。
**异常信号**：判定依据不存在就不判（如没有词表就不标「字段名不在词表」）；不同性质的异常分开计数；一整列都亮的标记等于没有信号——先说明原因再弱化（列表区设计语言 §9.1）。

### 合法例外（能力模型装不下，**不要硬套构件**）

判据是「**装不下**」，不是「还没迁」；新例外在此登记一行（根因见 [docs/plans/2026-10-16-列表页设计语言-design.md](docs/plans/2026-10-16-列表页设计语言-design.md) §7.1）：

- 车型资产筛选条的 **`ChipShell`**（下拉式 facet chip，内嵌电量区间 `InputNumber` / 公告号粘贴口 `TextArea`；换成平铺的 `FacetChips` 会改变资产池核心筛选交互）
- 字段与词表的 `AutoComplete`（带 options 的组合框，可输入可选，不是搜索框；`SearchInput` 不支持 options）
- 法规标准主题域的 `Select multiple`（用户可增删的开放词表，不是定长枚举）

- 详情与根因分析：[docs/plans/2026-10-15-ui-构件规范-design.md](docs/plans/2026-10-15-ui-构件规范-design.md)
- **列表区度量**（行高 40 / 表头 36、密度只有一档、字号阶梯、工具条 32 / 表内 24、无竖线无投影）：[docs/plans/2026-10-17-列表区统一设计语言-design.md](docs/plans/2026-10-17-列表区统一设计语言-design.md)。
  密度由 `themeConfig` 的 `TABLE_DENSITY` 统一（三种 `size` 取同值），**不要在页面上调 padding / 行高**；护栏 R11–R15 锁 `bordered`、`pageSize` 字面量、`shadow-sm`、低于阶梯的字号、未定义的 CSS 变量；护栏 R17–R22 锁内部实现词/失效入口泄露、非标 CSV 文案、AntD v6 废弃属性 `destroyOnClose`、浏览器原生 `window.alert`、历史默认蓝 `primary-*`、野生超高 `z-index`
- **桌面工作台 UI、Token v4.2 与跨页交互语法**：[docs/plans/2026-11-22-桌面工作台UI与交互语法升级-design.md](docs/plans/2026-11-22-桌面工作台UI与交互语法升级-design.md)（左侧可折叠导航壳 + `h-screen` 高度链 + 6 大跨页交互统一 + 曜蓝 Token v4.2）
- **文案系统、交互升级与大规模数据性能基线**：[docs/plans/2026-11-22-文案系统交互与性能升级-design.md](docs/plans/2026-11-22-文案系统交互与性能升级-design.md)（含 500×500 性能修复清单与快捷键作用域/防丢数据约束）
- **存量豁免**：护栏里有两张豁免表——`LEGACY_EXEMPT`（搜索框等控件）与 `LIST_LEGACY_EXEMPT`（列表区度量），**只减不增**；改到哪个文件就顺手迁哪个，迁完从表里删掉。现存多少以测试文件为准
- 加了新的通用控件，请一并加进护栏 —— 规范不进护栏就等于没有规范
- 护栏是**文本级**的：抓得住「手搓写法」，抓不住「该用 FacetChips 却用了 Select」这类语义偏差；后者靠 review

## 边界与约定

- 面向用户的文案不解释内部实现（存储格式、文件机制、内部文件名）；提示仅在用户需要据此行动或了解后果时出现，且以一句为限
- `verify_export.csv` 一类根目录验证产物是临时的，可清理；Excel 临时锁文件（`~$*.xlsx`）直接删除

## 已知坑

- `tauri dev` 旧二进制：改图标/版本号后 tauri dev 仍跑旧 app，`touch src-tauri/tauri.conf.json` 强制重链
- 测试里的 mock 数组/对象不要在每次渲染时新建（会拖垮 jsdom 甚至 OOM），用共享可变状态
- AI 会话的 worktree（`.claude/worktrees/`）是陈旧代码快照，vitest 扫描已将其排除（`vitest.config.ts`）；在主仓库跑测试报的假失败先看是不是这个原因
- 数据体检的「字段名不在词表」以**用户资产库**的 `custom_enums.json` 为准，应用不内置词表：空词表 / 模拟词表下的异常计数没有参考意义，回归时说明用的是哪份词表
