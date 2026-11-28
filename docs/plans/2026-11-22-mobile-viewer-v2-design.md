# 手机查看 2.0（移动端只读访问升级）设计方案

> **日期**：2026-11-22 ｜ **状态**：已实施
>
> **前置文档**：
> - [ADR-0004 只读远程访问面](../adr/0004-read-only-remote-access-surface.md)（三条红线：只绑 `127.0.0.1`、严格只读、每设备长期令牌）
> - [ADR-0005 自建中继（alma-relay）](../adr/0005-self-hosted-relay-for-mobile.md)（桌面出站 WSS、手机经 `/c/<token>/` 接入）
> - [2026-10-08 手机端查看资产库设计](2026-10-08-mobile-asset-viewer-design.md)（初版 P1–P5 规划）

---

## 1. 现状诊断与升级动机

在 2026-11-22 的全量代码审查中，初版实现已完成 P1 服务端骨架（`src-tauri/src/mobile.rs`）、自建中继代理（`src-tauri/src/mobile_relay.rs`）与设置页基础调用面（`MobileSection.tsx`），但在真机可用性、性能、安全与完整闭环上存在 4 类 P0 缺陷：

1. **配对闭环断裂与 Cookie 作用域过宽**：`GET /?pair=CODE` 直接返回 401 纯文本，未下发配对引导页消费 `?pair=` 并清洗 URL；`Set-Cookie` 写死 `Path=/`，在共用中继域名下会跨 `/c/<token>/` 泄露。
2. **重启失联与暴露态不可见**：端口每次随机（`port = 0`）、手动公网地址仅存于内存、启动应用不会按用户偏好自动恢复服务；桌面顶栏缺少 ADR-0004 要求的「正在对手机开放」常驻提醒与一键关断。
3. **大规模资产库性能瓶颈**：`tiny_http` 单线程串行处理请求；`GET /api/assets` 每次请求全量磁盘重扫 ~530 份 JSON（~107 MB）无缓存；无 gzip 压缩（且 `mobile_relay.rs` 主动剥离了 `accept-encoding`）与 `ETag/304`。
4. **安全与交互缺口**：`POST /api/pair` 无请求体上限与频率限制；设置页仅挂载拉取一次状态导致长期停留在「正在连接」；无本地二维码渲染与单设备管理；移动端前端（`src/mobile/`）尚未落地。

---

## 2. 拍板的产品决策（2026-11-22 确认）

| 决策项 | 裁定 | 约束与边界 |
|---|---|---|
| **传输主力** | **自建中继为主**，Cloudflare / 自定义隧道折叠进「其他隧道 / 高级配置」 | 中继内置于 Rust 进程，国内直连稳定、零额外二进制；保留固定默认本地端口与持久化 `publicUrl` 兼容外部隧道 |
| **离线策略** | **默认仅 PWA App Shell 离线**（零参数落盘）+ **可选「收藏车型离线只读快照」**（默认关闭） | 电脑休眠断连时展示优雅中文离线页而非中继原始 JSON；快照硬上限 10 台车，顶部显式标注「离线快照 · 同步于 HH:mm」，支持一键清空且设备被撤销（401）时自动清库 |
| **首版数据范围** | **V1 打穿车型资产闭环**（列表/筛选/详情/2–5 车对比/独立 HTML 分享）；**V1.1 增量开放公告与法规速查** | 聚焦核心高频场景快速真机闭环；V1 预留导航结构，V1.1 仅追加只读 `GET /api/announcements`、`GET /api/regulations` |

---

## 3. 架构不变式（红线）

无论 2.0 如何演进，以下三条与 ADR-0004 完全一致，任何改动均须通过 `cargo test` 回归锁：

1. **只绑 `127.0.0.1`**：服务端永不监听 `0.0.0.0` 或局域网网卡，仅通过出站中继或本机隧道对外。
2. **严格只读**：除 `POST /api/pair` 一次性认证握手外，所有已认证端点仅允许 `GET` / `HEAD`，任何 `POST` / `PUT` / `PATCH` / `DELETE` 一律返回 `405 Method Not Allowed`。
3. **每设备长期令牌**：每次配对颁发独立 32 字节密码学随机 token，持久化于 `_mobile_devices.json`（含 `id`、`name`、`createdAtMs`、`lastSeenAtMs`），支持按单设备或全部撤销。

---

## 4. 四阶段实施蓝图

### Phase 1：Rust 服务端与中继底座（`src-tauri/src/mobile.rs`、`mobile_relay.rs`、`lib.rs`）

- **配置持久化（`_mobile_config.json`）**：持久化 `preferredPort`（默认 `17890`，冲突顺延系统端口）、`publicUrl`、`autoStart`、`paused`；前端加载资产库路径后按 `autoStart` 自动拉起服务与中继。
- **并发请求处理**：`tiny_http::Server` 使用有界工作线程池并行处理连接，避免多车对比并发拉取互相阻塞。
- **资产索引缓存 + `ETag` / `304` + `gzip`**：
  - 按资产目录文件清单（文件名 + 长度 + mtime）计算目录指纹，命中时直接返回内存缓存 JSON，零磁盘重读；
  - 响应体超过 512 字节且请求头含 `Accept-Encoding: gzip` 时采用 `flate2` 压缩并附加 `Vary: Accept-Encoding`；
  - `mobile_relay.rs` 不再剥离请求头 `accept-encoding`，端到端透传压缩流量（5 车对比流量由 ~1.15 MB 降至 ~180 KB）；
  - `/api/assets`、`/api/assets/:file`、`/api/facets`、`/api/tags`、`/api/meta` 均计算强 `ETag`（SHA-256 截断）并支持 `If-None-Match` → `304 Not Modified`。
- **配对闭环与安全加固**：
  - `GET /`、`GET /index.html` 与内嵌静态资源（`/assets/*`、`/manifest.webmanifest`、`/sw.js`）作为纯 UI 壳直接下发（零敏感数据，仅包含界面代码）；未配对访问时由前端自动检测 `?pair=CODE` 调用 `POST ./api/pair` 并用 `history.replaceState` 清洗地址栏，或展示 8 位配对码输入页；
  - 全部 `/api/*` 数据端点继续严格要求有效设备 Cookie，未认证返回 `401`；
  - `POST /api/pair` 限制请求体 `≤ 4 KB`，增加内存滑动窗口限流（单分钟最多 12 次尝试，超限返回 `429`）；
  - `Set-Cookie` 优先读取中继/反代传入的基准路径或默认 `Path=/`，仅当非回环 `Host` 时追加 `Secure`（同时保持 `HttpOnly; SameSite=Lax`），兼容本机 `http://127.0.0.1` 联调与公网 HTTPS。
- **设备活跃度与单设备撤销**：
  - 认证命中时以 60 秒节流更新设备 `lastSeenAtMs` 并落盘；
  - `MobileStatus` 返回完整 `devices: Vec<DeviceInfo>`（不暴露明文 token）；
  - 新增命令 `revoke_mobile_device(device_id)` 与 `set_mobile_auto_start(auto_start)`；
  - 服务启停、关断切换、中继状态变更、新设备配对/撤销时统一向前端推送 `mobile-status-changed` Tauri 事件。

### Phase 2：桌面端控制面升级（`MainLayout.tsx`、`MobileSection.tsx`）

- **顶栏常驻暴露态指示器**：仅当手机服务运行中显示低调状态胶囊（绿色圆点「手机已开放」或灰点「手机已暂停」），点击打开速览 Popover：展示中继/端口状态、已配对设备数、快捷生成配对二维码、一键暂停/恢复、直达设置页。
- **应用启动自动恢复**：`MainLayout` 在 `assetLibraryPath` 就绪后调用 `mobile_server_status` 检查 `autoStart` 并自动拉起（不阻塞首屏）。
- **设置页 `MobileSection.tsx` 重构**：
  - 订阅 `mobile-status-changed` 事件实现实时状态更新，彻底消除「卡在正在连接」；
  - 主区聚焦「服务状态 + 自建中继（主路径）+ 配对手机（本地零联网 SVG 二维码 + 10 分钟实时倒计时 + 一键复制链接）+ 已配对设备列表（显示最近活跃时间与单设备撤销）」；
  - Cloudflare / 自定义公网地址、固定本地端口、启动自动开启收拢至底部可折叠「高级与其他隧道配置」。

### Phase 3：独立轻量化移动端前端（`src/mobile/`）

- 独立 Vite 构建配置 `vite.mobile.config.ts`，输出至 `src-tauri/mobile-dist/`，Rust 通过 `include_str!` / 静态嵌入表直接编入二进制，零运行时外部文件依赖。
- 严格零 `antd` / `xlsx` / `three` 依赖，首屏 JS+CSS gzip 后目标 `< 60 KB`。
- 所有 API 调用强制相对路径 `./api/...`，天然兼容 `/c/<token>/` 中继前缀与根路径隧道。
- 界面沿用曜蓝 Token v4.2 视觉语言（亮/暗色跟随系统并可手动切换），含 4 大视图：
  1. **配对引导页**：自动识别 `?pair=` 一键配对并清除 URL，失败或手动打开时提供 8 位配对码输入与设备名自定义；
  2. **车型资产列表**：即时搜索（车型名/型号/公告号/厂商）、高频筛选芯片（主机厂、电量、仅看在用/排除已取代）、按更新时间排序、增量分页加载（流畅支撑 500+ 车）、一键星标收藏与加入对比（最多 5 台）；
  3. **车型详情页**：摘要头部 + 参数分组手风琴/搜索 + 点击参数值一键复制 + 收藏/加入对比/（若开启离线功能）离线保留；
  4. **横向对比页（2–5 台车）**：首列 sticky 固定参数名、「仅看差异」与「隐藏全空」开关、按分组折叠、一键生成可脱离电脑打开的独立 HTML 对比报告（浏览器直接下载或调用系统 `navigator.share` 分享）与纯文本摘要复制。

### Phase 4：PWA 外壳与可选收藏车型离线快照

- 提供 `manifest.webmanifest` 与极简 `sw.js`（仅缓存 App Shell 静态文件，不拦截或缓存 `/api/*`）；断网或电脑休眠时展示清晰的中文离线引导页并支持下拉/点击重连。
- 提供默认关闭的「收藏车型离线只读快照」开关（最多保留 10 台车到 `localStorage`/IndexedDB，显式记录同步时间）：离线查看时顶部固定淡琥珀横幅「离线快照 · 同步于 HH:mm」，支持一键清空；收到 `401`（设备被桌面撤销）时立即清空本地快照与状态。

---

## 5. 验证计划

1. **Rust 单测与红线回归**：`cd src-tauri && cargo test`（覆盖 127.0.0.1 绑定、只读 405、并发请求、gzip/ETag 304、资产缓存失效、配对 body 限流与单设备撤销、配置持久化、中继透传 `accept-encoding`）。
2. **前端工程检查**：`npm run check`（`lint` → `typecheck` → `test` → `build`，含 `build:mobile`）。
3. **真机视口验收**：以 390×844 移动端视口对真实 HTTP 服务联调配对、列表检索、详情、2–5 车横向对比、独立 HTML 报告导出与离线态提示。
