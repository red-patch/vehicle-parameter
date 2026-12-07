# VPW 数据能力对外开放：只读 MCP Server + 受控治理 + Agent Skill

> 日期：2026-12-07 ｜ 状态：已实施 ｜ 前置文档：[CONTEXT.md](../../CONTEXT.md)、[ADR-0004](../adr/0004-read-only-remote-access-surface.md)、[ADR-0006](../adr/0006-single-live-asset-and-history-store.md)

## 1. 背景与目标

把「整车产品工作台 VPW」的核心数据与计算能力封装为标准 **MCP Server（`mcp/`）** 与配套 **Agent Skill（`skills/vpw-data/`）**，供 Claude Code、Codex、Antigravity、Alma、Cursor 等 AI Agent 直接调用：

1. **五大只读数据能力全覆盖**：
   - 车型资产检索与受控属性横切筛选（`vpw_search_vehicles`、`vpw_get_vehicle_params`）；
   - 多车差异矩阵对比与 `_history/` 快照 Diff（`vpw_compare_vehicles`、`vpw_get_vehicle_history`）；
   - 智能取数 / 投标填表匹配（`vpw_smart_extract`，复用 `matchingEngine` + `bidFieldMappingPure`）；
   - 工信部公告记录查询与公告比对（`vpw_search_announcements`、`vpw_get_announcement_detail`、`vpw_compare_with_announcement`）；
   - 法规标准库检索与替代链追踪（`vpw_search_regulations`、`vpw_get_regulation_detail`）；
   - 外加全库总览、跨三域检索与只读治理体检（`vpw_library_overview`、`vpw_global_search`、`vpw_governance_audit`）。
2. **双模式接入**：
   - **本地磁盘直读（默认，stdio）**：自动发现 VPW `app_behavior.json` / `session.json` 中的资产库路径，桌面端关闭也能使用；
   - **远程 HTTP/中继模式（只读）**：通过 `--url` + `--token` 接入 `src-tauri/src/mobile.rs` 服务或自建中继，使用 `Authorization: Bearer <token>` 与 ETag 304 缓存。
3. **默认只读 + 本地受控治理写保护（6 道硬防线）**：
   - 默认不注册任何写工具；仅本地模式显式加 `--allow-governance` 才开放 `propose` / `apply` / `rollback` / `history`；远程模式永久只读；
   - 权限分两档（`tier1` 旁路标注与词表别名；`tier2` 软退役/恢复），**不存在物理删除或清空 `_history/` 工具**；
   - 强制两阶段提案（`propose` 干跑预览 + `planHash` + 15 分钟 TTL + 目录指纹防并发陈旧 → 人类明确确认 → `apply`）；
   - 防清库熔断（单次上限 20 台/硬封顶 50 台、软退役单次不超过活跃库 10% 且禁止清空活跃库、每小时滚动上限 50 台）；
   - 写前自动生成 `_history/_agent_ops/<opId>.json` 完整前置快照与 `_history/_agent_audit.jsonl` 审计日志，支持 `vpw_governance_rollback` 一键还原，并发受 `_vpw_mcp_write.lock` 保护。

## 2. 架构设计

### 2.1 单源领域层复用（零复制漂移）
将混有顶层 `@tauri-apps/plugin-fs` 导入的 3 份工具模块拆出纯函数子模块并保持原文件 100% 重导出兼容：
- `src/utils/assetFacetsPure.ts` ← `assetFacets.ts`
- `src/utils/bidFieldMappingPure.ts` ← `bidFieldMapping.ts`
- `src/utils/announcementPure.ts` ← `announcementRecord.ts`

`mcp/src/` 直接 import 上述纯函数模块及 `facetFilters.ts`、`matchingEngine.ts`、`compareMatrix.ts`、`assetCompare.ts`、`announcementCompare.ts`、`announcementParamParse.ts`、`globalSearch.ts`、`regulationTypes.ts`、`assetGovernance.ts`、`assetIdentity.ts`，保证与桌面端计算口径完全一致。

### 2.2 Rust 远程只读增强（`src-tauri/src/mobile.rs`）
严格守住 ADR-0004 三条红线（只绑 `127.0.0.1`、非 GET/HEAD 一律 405、每设备长期 token）：
- `authenticate()` 兼容 `Authorization: Bearer <token>`（与既有 `Cookie: vp_device=<token>` 共用同一常量时间设备校验）；
- 新增只读端点 `GET /api/bid-mappings`（返回 `custom_bid_field_mappings.json`，支持 ETag/304/gzip）。

### 2.3 构建、安装与桌面端设置接入
- `scripts/build-mcp.mjs` 使用 `esbuild` 打包生成单个可执行 Node ESM 入口 `mcp/dist/vpw-mcp.mjs`（零桌面/移动端 bundle 体积增量）；
- `mcp:install`（`scripts/install-mcp.mjs`）自动安装 `skills/vpw-data` 并生成/合并各主流 Agent 的 MCP 配置；
- 桌面端「设置 → Agent 接入」（`src/components/Settings/sections/AgentSection.tsx` + `src/utils/mcpSetupSnippet.ts`）支持一键复制**「一句话安装提示词」**及折叠查看 JSON / TOML / 终端命令片段，任意新 Agent 粘贴提示词即可自助完成一次性接入。
