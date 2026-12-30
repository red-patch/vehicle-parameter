# 受控的远程设计与仿真方案写入

## 背景

[ADR-0004](0004-read-only-remote-access-surface.md) 在引入远程访问面时，将整个服务一刀切设为只读（非 GET 一律 `405`），用以守住「车型主资产库只有一条写路径」的核心边界。随着远程桌面完整视图（`DesktopShell`）及独立仿真工具（月台适配、货箱设计、智驾场景）投入使用，用户在公司电脑浏览器中打开同一网址调试完月台或货箱方案后，受限于纯只读后端，只能暂存于浏览器 `localStorage`，无法同步回桌面端继续使用。

## 决策

按数据性质将远程访问面分为三层，不再一刀切：

1. **A 类：权威主数据（维持严格只读 `405`）**
   - 车型参数资产 JSON、受控属性词表与取值、别名/标签/治理元信息、历史版本快照、公告归档、法规标准、工作集快照与已配对设备注册表。
   - 这些数据强依赖身份键与「人工精校永不静默覆盖」（[ADR-0002](0002-asset-identity-and-update-semantics.md)），写路径**继续唯一留在本机桌面界面**。所有 `POST`/`PUT`/`PATCH`/`DELETE` 请求一律返回 `405`。

2. **B 类：自包含设计与仿真方案（受控可写）**
   - 仅放行以下白名单路径与方法（各自落在独立子目录、按 ID 拆分为单文件 JSON，与车型主库完全解耦）：
     - `PUT` / `DELETE /api/dock-fit/scenarios/:id` → `{assetLibraryPath}/dock-fit/<id>.json`
     - `PUT /api/cargo-box/projects/:projectId` → `{assetLibraryPath}/cargo-box/<projectId>/project.json`
     - `PUT` / `DELETE /api/cargo-box/projects/:projectId/schemes/:schemeId` → `{assetLibraryPath}/cargo-box/<projectId>/schemes/<schemeId>.json`
     - `PUT` / `DELETE /api/adas-scenario/scenarios/:id` → `{assetLibraryPath}/adas-scenarios/<id>/scene.json`
   - 集合级 `POST` 与其它方法仍返回 `405`；不开放任何通用文件写入端点。

3. **C 类：个人工作态与调研包回传**
   - 暂不在本决策范围内，后续按需另行评估。

## 五道强制护栏

1. **既有传输与认证不变**：仍只监听 `127.0.0.1`、经中继/隧道出站转发，认证仍为每设备长期 token。
2. **桌面端总开关**：`_mobile_config.json` 新增 `allowLabWrites`（默认 `true`），可在「设置 → 手机查看」随时关闭；关闭后全部 B 类写端点返回 `403`。
3. **防跨站请求伪造（CSRF）**：B 类写请求必须携带自定义头 `X-VPW-Client: 1`，缺失返回 `403`。
4. **白名单校验、原子写入与软删除**：
   - ID 仅允许 `^[a-zA-Z0-9_-]{1,64}$`，拒绝 `.` 开头及 `preset-*` 只读预设；
   - 请求体硬上限 `2 MiB`（超限 `413`），校验顶层为 JSON 对象及关键字段（如 `schemaVersion === 1`、`name`/`title`）；
   - 先写同目录隐藏临时文件再原子重命名；
   - `DELETE` 不直接物理删除，而是移入对应子目录下的 `.trash/`。
5. **乐观锁防静默覆盖**：客户端可携带 `X-VPW-Expected-Updated-At`；若目标文件已存在且磁盘 `updatedAt` 与之不一致，服务端返回 `409 Conflict`（含 `serverUpdatedAt`），由前端提示「另存为副本」，绝不静默覆盖。

## 后果

- 远程桌面/移动端浏览器调整月台适配、货箱设计与智驾场景后，可安全保存回桌面资产库并支持冲突检测与软删除恢复。
- A 类权威主数据的只读红线与「唯一写路径」保证完全不受影响。
- `src-tauri/src/mobile.rs` 新增白名单写分支与对应单测；`AGENTS.md` 同步更新红线说明。
