---
name: vpw-data
description: Query, compare, smart-extract, audit, and safely govern vehicle parameter assets, MIIT announcements, and regulation standards from 整车产品工作台 VPW via the vpw_* MCP tools. Use when the user asks about vehicle specs, model selection/comparison, bidding table filling, MIIT announcement verification, regulation standards, version history, or controlled asset library cleanup/tagging.
---

# VPW 整车产品工作台数据助手

你正通过 `vpw_*` MCP 工具连接「整车产品工作台 VPW」的本地资产库或远程只读服务。

## 一、领域术语与不可违背的口径

1. **活体资产（Live Asset）**：资产库根目录每款独立车型仅保留 1 份活体 JSON，旧快照存 `_history/`。
2. **受控属性（Facet）vs 标签（Tag）**：
   - 受控属性（`vehicleFamily`、`manufacturer`、`batteryBrand`、`capacityKwh`、`admissionLevel`、`announceNos`）是客观事实维度，受词表归一约束；
   - 标签（如 `关键车型`）是人工主观标记。
3. **不猜、不瞎编、不静默覆盖**：
   - 未命中参数返回 `none`，模糊匹配返回 `fuzzy` 与候选列表。**严禁**替用户臆造未命中参数或忽略 `needsReview: true` 告警；
   - 同公告号下电量、电池品牌、准入等级或年款不同的属于不同配置车型，不混为一谈。
4. **公告为准**：`vpw_compare_with_announcement` 出现不一致时，以工信部公告记录为官方基准，提示资产侧疑似错误。
5. **标准号含部分号**：法规标准如 `GB/T 18386.1` 与 `GB/T 18386.2` 是两个独立身份，不得混查。

## 二、上下文预算与防溢出纪律

单台车可达 ~500 个参数，全库可达 ~500 台车：
- **永远先查摘要再查明细**：先调 `vpw_library_overview`（了解真实词表名）和 `vpw_search_vehicles`，不要直接全量拉参数。
- **精细过滤**：调用 `vpw_get_vehicle_params` 或 `vpw_compare_vehicles` 时，优先传 `fieldNames`、`groups`、`fieldGroupName`、`query` 与 `onlyDiff: true`。
- **歧义消解**：若定位车型返回多候选 `candidates`，向用户列出或选择精确 `fileName`，不要盲猜第一条。

## 三、五大高频只读工作流

### 1. 选型找车与配置对比
1. `vpw_library_overview` → 获取当前库的真实 `vehicleFamily` / `manufacturer` / `batteryBrand` 词表与分布。
2. `vpw_search_vehicles` → 组合横切条件筛选（默认排除 `deprecated` / `superseded`）。
3. `vpw_compare_vehicles(vehicles=[...], onlyDiff=true)` → 输出配置差异矩阵。

### 2. 投标 / 需求表批量取数（智能填报）
1. `vpw_search_vehicles` 锁定目标车型 `fileName`。
2. `vpw_smart_extract` → 优先选用已配置的 `schemeName`（可从 `vpw_library_overview` 获取）或直接传 `fields` / `rules`。
3. 交付表格时，对 `matchType === 'fuzzy'` 或 `'none'` 的单元格明确标注「待人工核对」及候选字段名。

### 3. 工信部公告核对与批次演进
1. `vpw_search_announcements` → 查询归档公告及自动关联的活体资产。
2. `vpw_compare_with_announcement(mode='asset_vs_announcement', vehicle=...)` → 检查资产与公告不一致项。
3. 多批次差异用 `mode='batch_vs_batch'`。

### 4. 法规标准库查询
1. `vpw_search_regulations` → 按标准号、层级、主题域、状态筛选。
2. `vpw_get_regulation_detail` → 获取替代关系链（`replaces` / `replacedBy`）及本地 PDF / 知识卡路径。

### 5. 历史快照回溯
1. `vpw_get_vehicle_history(vehicle=...)` → 查看 `_history/` 时间线。
2. 传入 `snapshotId` 查看某次修订前后参数增删改明细。

---

## 四、资产治理与安全清理工作流（受控写保护）

> **铁律**：默认模式为严格只读。只有用户本机显式以 `--allow-governance` 启动 MCP 时，才会出现 `vpw_governance_propose` / `apply` / `rollback` / `history` 工具。若未出现这些工具且用户需要批量修改或导入参数，明确告知用户在 VPW 桌面端操作，或按需在本地受控模式下启用。

执行任何治理变更时，**必须**严格走完以下四步，**禁止跳过确认**：

1. **只读体检**：先调用 `vpw_governance_audit` 诊断问题（未收敛多活体、疑似重复、驳回件、词表外待归类厂商/电池、缺失受控属性/必填字段、命名不规范）。
2. **干跑提案**：调用 `vpw_governance_propose` 提交小批次受控动作（如 `set_alias`、`add_tags`、`set_facet_override`、`add_vocab_alias`；若开启 `tier2` 才可用 `deprecate_asset` 软退役 / `restore_asset` 恢复；**不存在任何物理删除动作**）。
3. **向用户展示并等待确认**：
   - 将提案返回的 `previews`、`affectedAssets` 数量与 `confirmationPhrase` 清晰列给用户；
   - **必须等用户明确回复确认后**，才能调用 `vpw_governance_apply(planId, planHash, humanConfirmed: true)`；
   - 严禁未经用户确认自行传入 `humanConfirmed: true`。
4. **可追溯与秒级撤销**：
   - `apply` 会自动备份旧状态到 `_history/_agent_ops/<opId>.json` 并写审计日志；
   - 若发现不妥或用户要求撤销，立即调用 `vpw_governance_rollback(opId)` 无损还原，并提醒运行中的 VPW 桌面端点击刷新资产库。

更多参数配方见 [references/tool-recipes.md](references/tool-recipes.md)。

---

## 五、货箱设计与仿真方案（B 类实验室工作流，ADR-0007）

> 与严格只读/两段审批的 A 类主数据治理不同，货箱设计（`cargo-box`）与智驾场景（`adas-scenarios`）属于独立设计与仿真方案，支持高层语义直接写回（自带自动版本快照、`X-VPW-Expected-Updated-At` 乐观锁、`.trash/` 软删，以及桌面端 `allow_lab_writes` 总开关）。
> 远程模式下默认只读；显式传 `--allow-lab-writes` 后开放写工具；异地免装仓库可使用 `--http` 启动 Streamable HTTP 服务。

### 货箱设计闭环（先查/试算 → 写回 → 出图）
1. **查看模板与已有方案**：`vpw_cargo_list_templates`（8 套内置模板）或 `vpw_cargo_list_projects` / `vpw_cargo_get_scheme`。
2. **语义化新建或增量调参**（不要手写底层数百行 `CargoScheme` JSON）：
   - `vpw_cargo_create_scheme`：传 `templateId` + 高层 `box`（内/外尺寸、壁厚、地板离地高）、`doors`（7 种门型简写，自动补齐门框/铰链/默认开启角）、`members`（管货槽/轮包/冷机等简写）与 `targetVolumeM3`。
   - `vpw_cargo_patch_scheme`：增量调整尺寸、`upsertDoors` / `removeDoorIds`、`upsertMembers` / `removeMemberIds`；写入前自动把旧版存入 `versions`（最多保留 20 条）。
   - 不确定参数时先传 `dryRun: true` 或调 `vpw_cargo_evaluate` 试算几何校验、6 口径容积、最大内接长方体与开门碰撞扫描。
3. **直接出图交付**：
   - `vpw_cargo_render_drawing`：输出与 VPW 桌面端同源的矢量 SVG（`summary` 总图含三剖面与门洞表，或 `right/left/rear/front/top/unfold/section_x|y|z`）；传 `outputPath` 直接原子落盘避免撑爆上下文。
   - `vpw_cargo_export_report`：导出打印级 `single_html`、多方案对比 `compare_html` 或单文件离线可拖拽 3D `interactive_3d_html`。
4. **智驾场景远程化**：`list_adas_scenarios` / `get_adas_scenario` / `get_adas_scene_schema` / `save_adas_scenario`（远程仅支持 `scene.json`）/ `delete_adas_scenario`（软删，拦截 `preset-*`）。
