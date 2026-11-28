# 法规标准库可用性升级（根目录统一 + 拖拽归档 + 列表提效 + 国标一键核验）— 设计方案

> 日期：2026-11-22 ｜ 状态：**已实施**
> 前置文档：`docs/plans/2026-10-08-regulation-library-design.md`（P0 设计与 SAMR §5.4/§6 实测）、`docs/plans/2026-10-14-settings-modal-design.md`（路径设置 §4.2）、`docs/plans/2026-10-17-列表区统一设计语言-design.md`（RowActions / 列表规范）
> 架构修订：修订 2026-10-08 设计中的 **Q4（引用模式）与 Q11（独立路径）**——法规库正式统一收口到 `{资产库目录}/法规标准/`，同时补齐 P0 顺手度与 P1 国标权威核验。

## 1. 背景与决策结论

用户在 2026-11-22 明确确认以下三项产品决策：

| 决策项 | 结论 |
|---|---|
| 范围 | **第一期顺手度 + 国标一键核验（SAMR 查新版/回填日期）一并实施** |
| 目录模式 | **彻底取消独立路径，强制使用 `{资产库目录}/法规标准/`**（检测到历史独立路径时提供一次性安全复制迁移引导） |
| 归档命名 | **保留原文件名平铺归档**（清洗非法字符，重名自动加 ` (2)` 序号，绝不静默覆盖） |

## 2. 架构与数据设计

### 2.1 目录统一与历史配置迁移

- **固定子目录常量**：`REGULATION_DIR_NAME = "法规标准"`（Rust 与 TS 同名定义）。
- **唯一路径源**：不再在 `regulationStore` 中持久化独立 `rootPath`；法规库根目录由 `vehicleStore.assetLibraryPath` 派生（`{assetLibraryPath}/法规标准`）。未配置资产库目录时，统一展示 `GuideEmpty` + `LIBRARY_PATH_MISSING_TEXT` + `openLibraryPathSettings()`。
- **历史配置无损迁移**：
  - `regulationStore` 升级持久化 schema：读取旧键 `regulation-library-storage` 中的历史 `rootPath` 并转存为 `legacyRootPath`（当与当前派生目录不同时提示迁移）。
  - Rust 新增命令 `migrate_regulation_library(from_root, to_root)`：
    - 校验源/目标路径非同一目录且非嵌套目录；
    - 递归**复制**源目录下全部非噪声文件（含子目录、PDF、知识卡）到 `{资产库目录}/法规标准/`，保留相对路径结构；跳过 iCloud 未下载占位文件并汇报；目标已有同名文件时跳过不覆盖；
    - 若源目录含 `_regulations.json`，按 `standardNo@year` 与目标记录合并（冲突保留目标版本、永不静默覆盖），同时合并词表与已忽略文件列表；
    - 源目录原样保留，迁移成功后前端清空 `legacyRootPath` 并重新扫描新目录。
- **关联方同步收口**：
  - `PathsSection.tsx`：收口为单一「资产库目录」主设置项，展开展示其下的公告归档目录（`公告PDF/`）与法规标准目录（`法规标准/`）及快捷打开按钮；若存在 `legacyRootPath`，展示历史目录一键迁移卡片。
  - `GlobalSearchModal.tsx`：跟随 `assetLibraryPath` 自动加载法规索引。
  - `MobileStatusPill.tsx` 与 `src-tauri/src/mobile.rs`：桌面端同步 `{assetLibraryPath}/法规标准`；`mobile.rs` 的 `/api/regulations` 在未显式传 `regulation_root` 时自动回退到 `{library_path}/法规标准/_regulations.json`（不触碰 ADR-0004 三条红线）。

### 2.2 主动入库（拖拽 / 选文件归档）+ 手工新建 + 忽略未登记文件

- **Rust 单源解析与归档命令**（严格保持 Q18 Rust 单源，前端不重复解析文件名）：
  1. `inspect_external_regulation_files(paths: Vec<String>) -> Vec<ExternalRegulationCandidate>`：支持传入多个 PDF 路径或文件夹（自动递归提取 PDF），返回 `{ sourcePath, baseName, fileSize, notDownloaded, parsed }`。
  2. `archive_regulation_files(root: String, files: Vec<ArchiveRegulationRequest>, trash_originals: bool) -> Vec<ArchiveRegulationResult>`：清洗文件名并自动防重名（`基名 (2).pdf`），若源路径已在 `root` 内则直接复用相对路径，否则 `fs::copy` 归档；可选归档后将原文件移入系统废纸篓（`trash::delete`）。
- **页面拖拽与按钮入口**：
  - 监听 Tauri 2 `getCurrentWebview().onDragDropEvent`，拖入 PDF/文件夹时展示全区域释放遮罩，松开即解析并弹出统一确认弹窗 `RegulationImportModal`（归档模式支持勾选「归档后原文件移入废纸篓」）。
  - 工具栏提供「导入法规」按钮（多选 PDF）及「新建记录」按钮（支持 Q8 无 PDF 条目直接建档）。
- **忽略非标准文件**：
  - `RegulationSidecar` 新增向后兼容字段 `ignored_files: Vec<String>`（`#[serde(default)]`）；`scan_regulations` 自动过滤已忽略文件并返回 `ignored_count`。
  - 未登记弹窗和警告条提供「忽略」动作，不再长期霸占顶部；工具栏「更多」提供「已忽略文件管理」随时恢复。

### 2.3 列表与编辑体验提效

- **移除冗余顶栏「保存」按钮**：登记/编辑/删除/批量操作/核验回填均自动即时落盘。
- **行内操作列（`common/RowActions`）**：露出「打开原件」「复制文件」，其余收进「更多」下拉（核验国标 / 在访达中显示 / 权威查询 / 删除记录）。
- **列表排序**：标准号、层级、状态（按 `STATUS_ORDER`）、实施日期、文件大小均支持排序。
- **多选与批量动作条**：表格支持勾选，选中记录时浮现轻量化批量条——「批量设主题域」「批量核验国标」「取消选择」。
- **详情抽屉优化**：补充「复制文件」「在访达中显示」与「核验国标」按钮；编辑态选定「已被替代」或「废止」时自动开启「锁定状态」。

### 2.4 国标一键核验与批量过期体检（SAMR）

- **独立 Rust 模块 `src-tauri/src/regulation_verify.rs`**：
  - 复用现有依赖 `tokio` + `tokio-rustls` + `webpki-roots` + `rustls`（`ring`）+ `hyper`，零新增外部 crate 下载。
  - 新增命令 `verify_gb_standard(standard_no: String, year: Option<String>) -> GbVerifyResult`：
    1. 用不带年份的标准号请求 `https://std.samr.gov.cn/gb/search/gbQueryPage?searchText=...`（10s 超时）；
    2. 清洗 `C_STD_CODE` 中的 `<sacinfo>` 标签，规范化标准号与年份；
    3. 客户端按规范化身份键精确匹配（防 `.1` 串 `.10/.11`）；
    4. 匹配当前版本（有年份按年锁，无年份按 `现行 > 即将实施 > 草案 > 废止` 取主推），同时返回 `newer_versions`（链上更新/即将实施版本提示，不自动建档）；
    5. 网络异常/超时/站点改版时返回可读错误信息，不影响任何离线能力。
- **前端核验交互（人工确认回填）**：
  - 详情抽屉内嵌单条核验对比卡，展示状态/日期/名称差异与新版预警，点击「采纳回填」才写回（若权威状态为「已被替代/废止」自动勾选 `statusOverridden`）。
  - 新增 `RegulationVerifyModal.tsx` 支持全库或选中项的批量过期体检（串行限流 150ms/条），分类呈现「有新版 / 已废止」「可补全日期」「一致」「跳过/失败」，勾选后一键回填保存。

## 3. 验证计划

- Rust 侧：`cd src-tauri && cargo test`（覆盖 SAMR 响应解析/串号过滤/新版检测、归档命名与防覆盖、忽略列表过滤、目录安全迁移、mobile 回退读取）。
- 前端侧：`npm run check`（`lint` → `typecheck` → `test` → `build`），包含 `uiConsistency.test.ts` 与新增/更新的 `RegulationLibrary`、`PathsSection`、纯函数单测。
