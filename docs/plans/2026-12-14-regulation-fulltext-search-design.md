# 法规标准库全文检索（大模型文档解析 + 本地 FTS5 索引 + MCP 联动）— 设计方案

> 日期：2026-12-14 ｜ 版本：v4（经 EGM Review Loop Round 1–3 评审修订）｜ 状态：**设计定稿（待实施）**
> 来源：2026-12-14 `grill-me` 需求梳理会话 + EGM Review Loop 3 轮对抗评审（`design_critic` R3 `CLEAN`，`implementation_readiness` R3 末项已合入）。
> 前置文档：`docs/plans/2026-10-08-regulation-library-design.md`（P0 底座与语料实测）、`docs/plans/2026-11-22-regulation-library-usability-design.md`（根目录统一收口与国标核验）。
> **架构修订**：修订 2026-10-08 设计中的 **Q12（不做 OCR）、Q17（不可跳页）与 Q22/Q23（引入 pdfium）**——不再引入 `pdfium` 原生动态库，改用云端大模型文档解析（百度 Unlimited-OCR 2）将有文本层与纯扫描件统一解析为按页结构化 Markdown 落盘，再由本机 SQLite FTS5 提供毫秒级离线全文检索，并在详情抽屉内嵌 Markdown 定位阅读与同步打通 MCP。
> **路径约定**：全文中 `{regRoot}` 均指法规标准库目录 `{资产库}/法规标准`。

## 1. 背景与决策结论

现有「法规标准」模块已完成统一目录收口（`{regRoot}/`）、拖拽归档、元数据管理与 SAMR 国标核验，但检索仍局限于标准号、名称、主题域与备注，无法按技术关键词跨法规反查具体条款出处。

此前实测表明，纯 Rust PDF 解析（`lopdf` 0.42）在真实语料中有文本层 PDF 的失败率达 **24%（9/38，含 GB 1589 与 GB 7258）**，且另有约 1/4（~16 份）为纯扫描件。引入大模型文档解析不仅能一次性覆盖扫描件、复杂表格、公式与水印，而且产出的按页结构化 Markdown 可直接服务于桌面端条款阅读与 MCP 辅助合规核对。

| 决策项 | 结论 |
|---|---|
| 解析引擎 | **统一走百度文档解析（Unlimited-OCR 2）**，彻底不引入 10 MB `pdfium` 原生动态库 |
| 隐私与队列策略 | 法规库均为公开/非密标准，配置凭证后默认开启自动解析队列（同时支持单条记录标「跳过云端解析」）；**按文件内容 `sha256` 去重**，解析一次永久离线复用 |
| 额度与批处理护栏 | 免费额度 2000 页/月；月度耗页账本存于本机全局 `app_config_dir`（跨资产库共享同一账号额度），界面展示「本月已用 X / 2000 页」；入队前先调估算接口，单次预估超 **200 页** 或月累计将超 **1800 页** 时弹窗确认 |
| 产物存储与关联 | `{regRoot}/_parsed/<sha256前16位>.json`（原子写入，随 iCloud 跨设备与 MCP 共享）；`_regulations.json` 仅增轻量可选字段 `contentSha256`（64 字节）打通关联 |
| 本机索引与状态库 | `{app_cache_dir}/vpw-reg-fts-<rootHash16>.sqlite`（按 `{regRoot}` 路径哈希分库隔离，不进 iCloud，开启 WAL + `busy_timeout = 5000`），同时承担 FTS5 全文索引与解析任务/分片断点持久化 |
| 搜索结果与阅读 | 列表按法规聚合（命中次数 + 高亮片段 + 页码/章节）；点击片段在**右侧 `RegulationDetailDrawer` 内嵌安全 Markdown 视图中两段式定位高亮**，保留「打开原件 PDF」 |
| 打通端面 | **`法规标准` Tab**（元数据 + 正文合并搜，可切换范围）+ **MCP 服务**（`vpw_search_regulation_fulltext` / `vpw_read_regulation_pages`）；暂不接入 `⌘K` 全局搜索与手机只读端 |
| 检索口径 | 空格默认**文档级 AND**（同页命中全部关键词给予更高排序权重），支持 `"精确短语"`；输入搜索词时默认排除「已被替代 / 废止」，提供「含历史版本」开关 |

## 2. 总体架构与数据流

```text
{regRoot}/*.pdf
   │  (1) 计算文件内容 64 位小写 sha256（借用 path|size|mtime 缓存），写入 record.contentSha256
   │      检查 _parsed/<hash16>.json（跳过 dataless 占位）是否已存在且内部 sha256 校验一致
   ▼
Rust 解析队列 (src-tauri/src/regulation_ocr.rs)
   │  - 凭证与月度消耗账本存于 app_config_dir (0600 权限 + 原子 rename 写盘，永不进 iCloud)
   │  - 任务与分片断点持久化在 vpw-reg-fts-<rootHash16>.sqlite (parse_jobs / parse_chunks)
   │  - ≤30MB 原始字节直传；超 30MB 或 >500 页自动按页切片 + 回收未引用对象分批提交
   │  - 百度 Unlimited-OCR 2 异步提交 + 5s 轮询 (QPS ≤ 2) + error_code 分流状态机
   │  - 合并 0-based page_num → 1-based pageNum，同目录临时文件 + 原子 rename 落盘
   ▼
{regRoot}/_parsed/<hash16>.json   ◄─────── iCloud 跨设备同步，MCP 直读（带 dataless 守卫）
   │  (2) 扫描/解析完成/目录变更触发增量同步（比对 parsedAt，同事务先 DELETE 再重插并裁剪孤儿行）
   ▼
本机 app_cache_dir/vpw-reg-fts-<rootHash16>.sqlite   ◄── SQLite FTS5 (trigram) + WAL + parse_jobs/chunks
   │  (3) 文档级 AND + 短词 LIKE 回退 + 五级排序 + UTF-16 高亮偏移片段截取
   ▼
桌面端 RegulationLibrary + RegulationDetailDrawer (安全 Markdown 渲染 + 两段式跨页定位)
```

### 为什么拆分「`_parsed/`（进 iCloud）」与「SQLite（留本机）」？
1. **避免重复扣费**：A 电脑花费云端额度解析过的标准，其按页 Markdown 产物通过 iCloud 同步到 B 电脑后直接生效，B 电脑只需增量构建本地 FTS5 索引，不再调 API。
2. **避免云盘同步损坏数据库**：SQLite 二进制文件在 iCloud 双向同步下易产生锁冲突与文件损坏，必须留在 `app_cache_dir` 并按 `{regRoot}` 路径哈希分库隔离。
3. **兼容既有扫描规则**：`_parsed/` 以 `_` 开头，已被 `regulations.rs::is_noise_dir` 天然排除，不污染 PDF 扫描与资产库扫描。

## 3. 云端文档解析引擎（百度 Unlimited-OCR 2）

### 3.1 接口协议、鉴权与错误码分流
复用既有 Rust HTTP 栈（`tokio` + `hyper` + `tokio-rustls` + `webpki-roots`），新建独立模块 `src-tauri/src/regulation_ocr.rs`：

- **Token 获取与缓存**：`POST https://aip.baidubce.com/oauth/2.0/token`（`Content-Type: application/x-www-form-urlencoded`，表单体传 `grant_type=client_credentials&client_id=...&client_secret=...`，不在 URL query 中暴露密钥），按 `expires_in` 在内存中缓存 `access_token`（提前 10 分钟刷新）。
- **提交解析任务**：`POST https://aip.baidubce.com/rest/2.0/brain/online/v2/unlimited-ocr-parser/task?access_token=...`（`application/x-www-form-urlencoded`）：
  - `file_data`：PDF 字节的 Base64 编码；
  - `file_name`：原始文件名（确保 `.pdf` 后缀）；
  - `angle_adjust=true`、`erase_watermark=true`、`erase_seal=false`。
- **轮询获取结果**：`POST https://aip.baidubce.com/rest/2.0/brain/online/v2/unlimited-ocr-parser/task/query?access_token=...`，间隔 5 秒轮询直至 `status` 为 `success` 或 `failed`（单分片最长等待 10 分钟；网络超时保留已持久化的 `task_id` 继续轮询，绝不重复提交）。
- **结果落盘**：收到 `parse_result_url` 后立即下载 JSON 提取按页结果并落盘，不依赖 30 天临时链接。

**百度 API 错误码分流矩阵**（百度接口常返回 HTTP 200 + JSON 体 `error_code`）：

| 错误类别 | 判定条件 | 队列与任务动作 |
|---|---|---|
| **Token 失效** | `error_code` 为 `110` / `111` | 立即清空内存 Token 缓存，重新换取 Token 并重试当前请求（最多 1 次） |
| **QPS 限流 / 瞬态服务端错** | `error_code == 18` 或 HTTP `429` / `5xx` / 网络超时 | 指数退避重试（`2s → 5s → 15s`，单请求最多 3 次）；若连续 3 次网络/瞬态失败，暂停队列并标 `PausedReason::NetworkError` |
| **额度耗尽** | `error_code` 为 `17` / `19` 或 `task_error` 含额度不足 | 立即暂停全局队列并标 `PausedReason::QuotaExceeded`；保留当前 `parse_jobs` / `parse_chunks` 断点，等待用户手动续跑 |
| **超页数 / 超体积拒收** | 百度返回页数超 500 或体积超限错误码 | 对原本走直传路径的文件，自动降级进入 §3.2 切片流程重新分片提交 |
| **单文件不可解析** | 加密 PDF、文件损坏、拆分失败或 `status == "failed"`（非额度原因） | 仅将当前任务持久化标记为 `failed` 并记录 `error_message`，**不暂停队列**，继续处理下一个文件 |

### 3.2 超大 PDF 自动切片、对象裁剪与页码合并
百度 `file_data` 接口硬上限为 **50 MB / 500 页**。考虑到 Base64 膨胀约 33% 及 `x-www-form-urlencoded` 转义开销（原始 30 MB 编码后约 40–42 MB），Rust 侧统一安全阈值如下：

1. **轻量页数预检与直传判定（`≤ 30 MB`）**：
   - 先检查原始文件字节数：若 `file_size <= 30 * 1024 * 1024`（30 MB），尝试极轻量读取 PDF 页数（失败不报错，直接按可直传处理）；
   - 若已知页数 `> 500`，转入切片路径；否则**整文件直接 Base64 提交（完全不经过 `lopdf` 改写）**，绕开 `lopdf` 对 `GB 1589`/`GB 7258` 等小文件加载失败的问题；若提交后百度返回超页数错误，再触发降级切片。
2. **自适应切片与对象回收（`> 30 MB` 或 `> 500 页`）**：
   - **主路径（`lopdf`）**：读取总页数 `N`，按初切步长 `min(80, ceil(N / ceil(file_size / 25MB)))` 划分页区间 `[startPage, endPage]`（1-based 闭区间）；生成每个子 PDF 后**必须执行 `doc.prune_objects()` 回收未引用的高分辨率图像与字体对象**，并检查序列化体积。若单片仍 `> 30 MB`，将当前页区间二分减半重试（直至单片 `≤ 30 MB` 或缩至单页；若单页本身仍 `> 30 MB`，标 `failed` 并提示「单页扫描图像超过 30 MB 无法提交」）。
   - **macOS 兜底路径（零依赖 JXA + `PDFKit`）**：若 `lopdf` 加载该超大文件失败，macOS 端通过系统内置 `osascript -l JavaScript`（JXA）调用 `ObjC.import('PDFKit')`（通过命令行参数传入输入/输出路径与起止页码，绝不拼接路径防注入），无需 Xcode Command Line Tools 即可按页区间拆出临时子 PDF 并校验体积。
   - **Windows 平台诚实降级**：Windows 端无原生 `PDFKit` 兜底；当遇到 `> 30 MB` 且 `lopdf` 加载失败的畸形超大 PDF 时，不阻塞队列，直接将记录标为 `failed` 并给出可读提示「超大 PDF 无法自动拆分，请使用外部工具拆分后导入」。
3. **0-based → 1-based 页码合并公式**：
   - 百度 Unlimited-OCR 2 返回的 `pages[].page_num` 严格为 **0-based**（从 `0` 开始）。
   - 对起始页为 `chunkStartPage1Based`（1-based，第 1 片为 `1`）的分片，合并后的全文档 1-based 页码严格定义为：
     `originalPageNum = chunkStartPage1Based + baiduPageNum`
   - 全部切片完成后，按 `originalPageNum` 升序合并，同时跨页维护 H1–H4 标题栈生成每页 `headings`，原子写入单份 `_parsed/<hash16>.json`，随后在事务内执行 `DELETE FROM parse_chunks WHERE sha256 = ?` 并更新 `parse_jobs.status = 'completed'`。

### 3.3 凭证隔离、月度耗页账本与设置页接入
- **本机私有存储与原子写盘**：凭证与月度消耗账本存于 `{app_config_dir}/regulation_ocr_config.json`。每次更新采用同目录 `0600` 临时文件 + `sync_all` + 原子 `rename` 写盘，避免高频写入月度账本时异常中断损坏凭证。**严禁写入 `_regulations.json` 或任何资产库目录文件**。
  - *已裁定权衡（`R1-M2`）*：因本项目常使用本地无签名构建（`ship:local`），引入 macOS Keychain 会在每次重编后反复弹出系统授权密码框，故一期采用 `app_config_dir` 独立文件 + `0600` 权限，Keychain 记为远期可选加固。
- **全局月度耗页账本**：在 `regulation_ocr_config.json` 中维护按自然月分组的消耗记录 `monthlyUsage: { month: "YYYY-MM", totalPages: number, recordedTasks: Record<taskId, number> }`——每当一个分片/任务成功返回 `cost_page_num` 时，按 `task_id` 去重累加至本机全局账本（跨月自动重置）。由此天然兼容「多资产库共享同一百度账号 2000 页/月免费额度」，且 `get_regulation_ocr_config` 无需依赖 `root` 参数即可准确返回 `monthlyUsedPages`。
- **防脱敏掩码覆盖契约**：`get_regulation_ocr_config` 向前端返回脱敏掩码（如 `apiKeyMasked: "ab12****ef89"`、`hasApiKey: true`、`hasSecretKey: true`）；`save_regulation_ocr_config` 接收 `apiKey?: string | null`、`secretKey?: string | null`——前端仅在用户实际输入新值时传非空字符串，传 `null`/省略时后端保留原密钥，另提供显式 `clearCredentials: boolean` 清空凭证。
- **设置页接入**：在 `SettingsModal.tsx` 增加「法规全文解析」配置区，含 `API Key` / `Secret Key` 输入、「测试连通性」（支持直接测试表单中尚未保存的新 Key，未输入则测试已保存配置）、自动解析开关、单次确认阈值（默认 `200` 页）、本月已用页数统计（`本月已用 X / 2000 页`）及「清理未引用解析缓存」手动按钮。

### 3.4 后台队列、断点续传、防撞复查与额度护栏
- **持久化任务与分片检查点**：队列状态持久化在本机 SQLite 的 `parse_jobs` 与 `parse_chunks` 表中（见 §4.2）：
  - 每个分片提交后立即落盘 `task_id`；分片下载成功后立即落盘该分片的提取 JSON 并记入全局月度账本；
  - 若 App 中途退出、崩溃或因额度耗尽暂停，下次启动/续跑时直接跳过已完成分片，对进行中的 `task_id` 继续轮询，**彻底杜绝大文件断点重跑导致的重复扣费**；
  - 单条 `failed` 记录与 `error_message` 持久保留，不会在重启后自动退回 `pending` 死循环，仅在用户手动点「重试」或该 PDF 的 `sha256` 变化时重置。
- **`forceReparse` 与多端防撞的精确协调**：
  - `parse_jobs` 记录 `enqueued_at` 与 `force_reparse`（0/1）。当用户触发 `forceReparse: true` 入队时，在 SQLite 事务内先 `DELETE FROM parse_chunks WHERE sha256 = ?` 清除旧分片，重置 `status = 'pending'`、`enqueued_at = now()`、`force_reparse = 1`。
  - Worker 在发起每片提交前检查 `_parsed/<hash16>.json`：
    - 若 `force_reparse == 0`：文件存在且非 dataless、校验有效即视为已由他端同步到达，跳过云端提交；
    - 若 `force_reparse == 1`：仅当文件存在**且其内部 `parsedAt > job.enqueued_at`** 时才视为他端更新的同步产物并跳过，否则正常执行重新解析并原子覆盖旧产物。
- **默认行为与单条跳过**：配置有效凭证后 `autoQueueEnabled` 默认开启（尊重用户 1B/7A 决议），同时在 `RegulationRecord` 支持可选标记 `skipOcr?: boolean`（「跳过云端解析」）。
- **跳过规则**：`fileMissing`、`notDownloaded`（iCloud 占位）、`fileName === null` 或 `skipOcr === true` 的记录自动跳过。
- **两段式入队前估算与额度护栏**：
  - 触发批量解析前，前端先调用前置只读估算接口 `estimate_regulation_parse`：能读取页数则累加，读不出页数时按保守公式 `max(30, ceil(sizeBytes / 500_000))` 估算并计入 `estimatedFallbackCount`；
  - 当单次预估页数 **> 200 页** 或 **本月已用 + 本次预估 > 1800 页** 时，`requiresConfirmation = true`，前端弹出确认框（展示待解析份数、估算总页数、含 `K` 份估算页数文件及本月已用页数），用户确认后再调用 `enqueue_regulation_parse`；
  - 请求节流器严格控制提交与查询合流 **QPS ≤ 2**（默认单并发任务 + 每请求间隔 ≥ 550 ms）。

## 4. 存储格式、本地 FTS5 索引与 Tauri 契约

### 4.1 旁路解析产物与元数据关联
- **`RegulationRecord`（`_regulations.json`）最小增量字段**：
  - `contentSha256?: string | null`（64 位小写十六进制，仅 64 字节）：扫描或归档时基于 `path|size|mtime` 哈希缓存自动补齐并随旁路写回。独立运行的 MCP 与多端设备即使在 PDF 改名/移目录后，仍可 O(1) 精准定位 `_parsed/<contentSha256前16位>.json`，绝不触发未下载 PDF 的现场哈希。
  - `skipOcr?: boolean`（默认 `false`）：显式跳过云端解析标记。
- **解析产物文件 `{regRoot}/_parsed/<sha256前16位>.json`**：
  - **写入原子性**：先写入同目录 `.tmp-<hash16>-<pid>.json`，`sync_all` 后原子 `rename` 覆盖目标文件，防止 iCloud 同步或 MCP 读到半截 JSON。
  - **损坏与高版本容错**：读取时校验 `schemaVersion <= 1` 且文件内 `sha256` 与预期 64 位哈希一致；若遇到 `is_dataless` 占位 JSON，跳过索引并在状态映射中标为 `dataless`（「云端解析产物未下载」）而非报损坏；若 JSON 损坏或 `schemaVersion` 不支持，标为 `corrupt` 并记录可读告警。

```jsonc
{
  "schemaVersion": 1,
  "sha256": "a1b2c3d4e5f67890...（完整 64 位小写 hex）",
  "engine": "baidu-unlimited-ocr-v2",
  "parsedAt": "2026-12-14T05:00:00Z",
  "sourceFileName": "GB-7258-2017_机动车运行安全技术条件.pdf",
  "pageCount": 52,
  "costPageNum": 52,
  "pages": [
    {
      "pageNum": 1,
      "headings": ["4 整车", "4.1 车辆标志"],
      "markdown": "## 4 整车\n\n### 4.1 车辆标志\n\n机动车应设置能永久保持的……"
    }
  ]
}
```

- **`headings` 跨页继承与职责边界**：合并页面时按页序解析百度 `layouts` 中 `type == "title"`（或回退匹配 Markdown `^#{1,4}\s+`）维护 4 级标题栈 `[H1, H2, H3, H4]`；无新标题的续页继承上一页末级有效标题路径。**`headings` 仅用于展示章节面包屑，不纳入全文索引**（定义标题的当页正文已包含标题原文，不会漏召回，从而彻底杜绝搜索章节标题时整章续页误命中及 DOM 无高亮锚点的问题）。

### 4.2 本机 SQLite 分库 Schema：`{app_cache_dir}/vpw-reg-fts-<rootHash16>.sqlite`
按规范化 `{regRoot}` 路径的 `sha256` 前 16 位分库命名，切换资产库时立即取消旧库在途队列并切换数据库连接，彻底隔离。引入 `rusqlite`（`features = ["bundled"]`），**连接初始化强制开启 `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;`** 以消除后台解析与前台检索的并发锁冲突：

```sql
-- 1. 已索引解析文档元数据（统一使用 64 位小写 sha256）
CREATE TABLE IF NOT EXISTS parsed_docs (
  sha256        TEXT PRIMARY KEY,
  schema_ver    INTEGER NOT NULL,
  parsed_at     TEXT NOT NULL,
  page_count    INTEGER NOT NULL,
  cost_page_num INTEGER NOT NULL DEFAULT 0,
  char_count    INTEGER NOT NULL
);

-- 2. 按页全文索引（trigram 分词；headings 为 UNINDEXED 仅存 JSON 数组供面包屑展示）
CREATE VIRTUAL TABLE IF NOT EXISTS regulation_pages_fts USING fts5(
  sha256 UNINDEXED,
  page_num UNINDEXED,
  headings UNINDEXED,
  plain_text,
  tokenize = 'trigram'
);

-- 3. 持久化解析队列与失败记录
CREATE TABLE IF NOT EXISTS parse_jobs (
  sha256          TEXT PRIMARY KEY,
  file_name       TEXT NOT NULL,
  file_size       INTEGER NOT NULL,
  estimated_pages INTEGER NOT NULL,
  status          TEXT NOT NULL, -- 'pending' | 'running' | 'failed' | 'completed'
  force_reparse   INTEGER NOT NULL DEFAULT 0,
  enqueued_at     TEXT NOT NULL,
  total_chunks    INTEGER NOT NULL DEFAULT 0,
  done_chunks     INTEGER NOT NULL DEFAULT 0,
  error_message   TEXT,
  updated_at      TEXT NOT NULL
);

-- 4. 分片断点检查点（整份合并落盘后即 DELETE 清理，防止大文件重启重复扣费）
CREATE TABLE IF NOT EXISTS parse_chunks (
  sha256          TEXT NOT NULL,
  chunk_index     INTEGER NOT NULL,
  start_page      INTEGER NOT NULL, -- 1-based
  end_page        INTEGER NOT NULL, -- 1-based
  task_id         TEXT,
  status          TEXT NOT NULL,    -- 'pending' | 'submitted' | 'completed' | 'failed'
  cost_page_num   INTEGER NOT NULL DEFAULT 0,
  result_json     TEXT,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (sha256, chunk_index)
);
```

**`plain_text` 归一化与增量同步规则**：
- 写入 `plain_text` 前执行确定性清洗：剥离 HTML 标签（`<table>`/`<tr>`/`<td>`/`<br>` 转为空格或换行，保留单元格文本）、移除 Markdown 表格分隔线（`| --- |`）与粗体/标题符号（`#`、`**`）、执行 NFKC 全角转半角（使 `ＧＢ` 与 `GB` 等价）、折叠连续空白为单空格，**保留原始大小写**（确保检索摘要原样展示 `GB/T 18386-2021`、`AEBS`、`ISO 26262`、`CO2` 等专有标识）。
- **增量同步与孤儿索引裁剪**：`sync_regulation_fts_index` 扫描 `{regRoot}/_parsed/`：
  - 当某 `sha256` 不在 `parsed_docs` 或其 `parsedAt != parsed_docs.parsed_at` 时，**在同一 SQLite 事务中先执行 `DELETE FROM regulation_pages_fts WHERE sha256 = ?`**，再批量插入新页并 `REPLACE INTO parsed_docs`；
  - 若 `parsed_docs` 中存在磁盘 `{regRoot}/_parsed/<hash16>.json` 已被删除的孤儿行，在同一事务中同步 `DELETE` 对应的 `parsed_docs` 与 `regulation_pages_fts` 行（`cleanup_unreferenced_parsed_cache` 清理磁盘文件后亦同步清理对应 SQLite 行），防止本地索引只增不减与计数失真。
- **多源解析状态判定优先级（`list_regulation_parse_states`）**：
  对入参提供的每个 64 位 `sha256`，按以下严格顺序裁定其展示状态：
  1. `parse_jobs` 中存在 `status IN ('running', 'pending')` → 返回 `'running'` 或 `'pending'`；
  2. `parse_jobs` 中存在 `status == 'failed'` 且（`force_reparse == 1` 或该 `sha256` 不在 `parsed_docs`）→ 返回 `'failed'` 及 `errorMessage`；
  3. `parsed_docs` 中存在记录 → 返回 `'parsed'` 及 `pageCount`；
  4. 探测 `{regRoot}/_parsed/<hash16>.json`：若为 `is_dataless` 返回 `'dataless'`，若存在但校验损坏返回 `'corrupt'`；
  5. 其余返回 `'unparsed'`。

### 4.3 确定性查询解析器、五级排序与 UTF-16 片段高亮规范
1. **词法切分**：
   - 将全角双引号 `“”` 规范为 `"`，提取成对双引号内的精确短语（未闭合引号按普通词处理）；其余按空白切分为独立 token，所有 token 做 NFKC + `to_ascii_lowercase()` 归一化并去重。
2. **文档级 AND 执行计划**：
   - 对每个 token 单独召回命中的 `(sha256, page_num)` 集合（限定在入参 `allowedSha256s` 内，且仅检索 `plain_text`）：
     - 若 `token.chars().count() >= 3`（**严格按 Unicode 标量值计数，绝不用 UTF-8 字节长度**）：将 token 内 `"` 转义为 `""` 后用双引号整体包裹（如 `"gb/t 18386-2021"`），走 `regulation_pages_fts MATCH ?`，彻底免疫 `-`/`/`/`. `/`AND`/`OR`/`NOT` 语法注入；
     - 若 `token.chars().count() < 3`（如 `制动`、`限值`、`L4`）：转义 `%`、`_`、`\` 后走 `plain_text LIKE ? ESCAPE '\'`。
   - 对全部 token 的命中结果先按 **`sha256` 求文档级交集**（满足文档级 AND），再统计每份文档：
     - `samePageAllHit: bool`（是否存在至少一页同时包含全部 token）；
     - `totalHits: u32`（所有 token 在该文档各页 `plain_text` 中的出现次数总和）。
3. **统一片段截取与 UTF-16 高亮偏移（FTS5 与 `LIKE` 共用 Rust 实现）**：
   - 在命中页的 `plain_text.to_ascii_lowercase()` 副本上定位所有 token 区间（**采用 `to_ascii_lowercase()` 而非通用 `to_lowercase()`，确保副本与原文 UTF-8 字节长度严格 1:1 相等，杜绝个别 Unicode 字符展开导致的字节切片越界 panic，且与 SQLite `LIKE` 口径完全一致**）；
   - 优先挑选包含最多不同 token 的页面，再按页码升序取前 `maxSnippetsPerDoc` 条（默认 3 条；传 `focusSha256` 时返回该文档全部命中页）；
   - 每条片段以首个命中点为中心向前后各扩展 40 个 Unicode 字符（上限 160 字符），截取自保留原始大小写的 `plain_text`，返回纯文本 `text` + 匹配偏移区间 `highlights: Array<{ start: number, end: number }>`；
   - **编码单位硬约束**：`start` 与 `end` 严格定义为相对于 `text` 的 **UTF-16 码元左闭右开区间 `[start, end)`**（Rust 侧通过 `text[..byte_idx].encode_utf16().count()` 计算），前端可直接 `text.slice(start, end)` 1:1 精准渲染 `<mark>`，彻底杜绝中文 UTF-8 字节偏移错位与 HTML 注入风险。
4. **确定性五级排序元组（`全部` 模式下前端归并排序）**：
   `(titleOrNoExactMatch DESC, samePageAllHit DESC, totalHits DESC, statusRank ASC, standardNo ASC)`
   - `titleOrNoExactMatch`：标准号或标题命中全部查询词为 `1`（仅命中主题域/备注但未命中正文时排在正文命中之后）；
   - `statusRank`：`现行(0) < 即将实施(1) < 草案(2) < 未知(3) < 已被替代(4) < 废止(5)`。

### 4.4 新增 Tauri 命令与事件契约（`src-tauri/src/lib.rs` 注册）

| 命令 / 事件 | 入参 Schema（`root` 均指 `{regRoot}`） | 出参 / Payload Schema |
|---|---|---|
| `get_regulation_ocr_config` | 无 | `{ provider, hasApiKey, apiKeyMasked, hasSecretKey, secretKeyMasked, autoQueueEnabled, batchConfirmPageThreshold, monthlyUsedPages, monthlyQuota }` |
| `save_regulation_ocr_config` | `{ apiKey?: string \| null, secretKey?: string \| null, clearCredentials?: boolean, autoQueueEnabled?: boolean, batchConfirmPageThreshold?: number }` | 同 `get_regulation_ocr_config` |
| `test_regulation_ocr_connection` | `{ apiKey?: string \| null, secretKey?: string \| null }`（为空则测已保存凭证） | `{ ok: boolean, message: string }` |
| `estimate_regulation_parse` | `{ root: string, targets: Array<{ sha256, fileName, fileSize }>, forceReparse?: boolean, retryFailed?: boolean }` | `{ actionableCount, skippedCount, estimatedPages, estimatedFallbackCount, monthlyUsedPages, monthlyQuota, requiresConfirmation }` |
| `enqueue_regulation_parse` | `{ root: string, targets: Array<{ sha256, fileName, fileSize }>, forceReparse?: boolean, retryFailed?: boolean }` | `{ queuedCount: number, skippedCount: number, estimatedPages: number }` |
| `pause_regulation_parse` / `resume_regulation_parse` | `{ root: string }` | `ParseQueueStatus` |
| `get_regulation_parse_status` | `{ root: string }` | `ParseQueueStatus { state: 'idle' \| 'running' \| 'paused', pausedReason: 'user' \| 'quota_exceeded' \| 'network_error' \| null, pendingCount, doneCount, failedCount, currentSha256: string \| null, currentFile: string \| null, currentChunk, totalChunks, monthlyUsedPages }` |
| `list_regulation_parse_states` | `{ root: string, sha256s: string[] }` | `Record<sha256, { status: 'parsed' \| 'pending' \| 'running' \| 'failed' \| 'dataless' \| 'corrupt' \| 'unparsed', pageCount: number \| null, errorMessage: string \| null }>` |
| `sync_regulation_fts_index` | `{ root: string }` | `{ indexedDocs: number, totalPages: number, datalessParsedFiles: number, corruptFiles: string[] }` |
| `cleanup_unreferenced_parsed_cache` | `{ root: string, activeSha256s: string[] }` | `{ removedFiles: number, freedBytes: number, removedIndexDocs: number }` |
| `search_regulation_fulltext` | `{ root: string, query: string, allowedSha256s: string[], maxSnippetsPerDoc?: number, focusSha256?: string }` | `{ queryTokens: string[], docs: Array<{ sha256, totalHits, samePageAllHit, matchedPages: Array<{ pageNum, hitCount }>, snippets: Array<{ pageNum, headings: string[], text: string, highlights: Array<{ start, end }> }> }> }` |
| `read_regulation_parsed_pages` | `{ root: string, sha256: string, startPage: number, endPage: number }` | `{ sha256, pageCount, pages: Array<{ pageNum, headings: string[], markdown: string }> }` |
| 事件 `regulation-parse-progress` | — | 同 `ParseQueueStatus` + `{ justCompletedSha256?: string, failedItem?: { sha256, fileName, error } }` |

## 5. 桌面端检索与阅读交互

### 5.1 搜索栏与筛选联动（`RegulationLibrary.tsx`）
- **搜索框升级**：占位文案改为 `搜索标准号、名称或正文条款（空格多词 AND，引号精确匹配）`。
- **检索范围分段器**：`全部 | 元数据 | 正文`（默认 `全部`）。
- **「含历史版本」开关**：仅在**输入搜索关键词时生效**（无搜索词浏览列表时保持现有状态筛选不变）；默认不勾选（自动排除 `已被替代 / 废止`），勾选或显式在状态筛选器选中「已被替代 / 废止」时纳入搜索。
- **覆盖率诚实提示**：正文检索激活且存在未解析/失败/云端占位产物时，顶部展示轻提示条（如「已检索 38/46 份法规正文，另有 8 份待解析」+「去解析」按钮）。

### 5.2 聚合命中展示（`RegulationTable.tsx`）
- 初始化及每次 `sync_regulation_fts_index` 后调用 `list_regulation_parse_states({ root, sha256s })` 驱动每行解析状态徽标（已解析 / 解析中 / 待解析 / 失败 / 云端未下载 / 已跳过），并在失败徽标悬停展示 `errorMessage` 与快捷「重试」。
- 命中正文关键词时，按 §4.3 五级排序元组展示法规行，每行下方默认展开前 3 条高亮片段（含 `P.14` 页码徽标、章节面包屑、`text` 按 UTF-16 `highlights` 区间切片渲染 `<mark>`）；超过 3 条点击「展开其余 N 处命中」调用 `search_regulation_fulltext(..., focusSha256)` 按需拉取。

### 5.3 详情抽屉内置安全 Markdown 阅读（`RegulationDetailDrawer.tsx`）
- 抽屉顶部增加 Tab：`概览与属性` | `正文阅读（共 N 页）`（未解析时提供「立即解析此法规」按钮；已解析可随时点「重新解析」触发 `forceReparse: true`）。
- **安全渲染防 XSS**：前端 Markdown 渲染器经过严格白名单 Sanitize（仅允许排版标签与 `table/thead/tbody/tr/th/td/rowspan/colspan`，彻底禁止 `<script>`、事件属性与外部链接注入）。
- **文本节点层高亮与两段式跨页跳转**：
  - 绝不在 Markdown 源码层插入 `<mark>`；改为先渲染安全 DOM，再仅对文本节点按归一化匹配插入 `<mark>`；
  - 结合 `search_regulation_fulltext` 返回的 `matchedPages: [{ pageNum, hitCount }]`，在抽屉内维护全局命中页列表；点击「上一处 / 下一处」或从列表点击某片段进入时，先切换/滚动至目标页等待挂载，再**以该页实际挂载 DOM 中的 `<mark>` 节点数为准做边界收敛**（若因跨标签排版导致 DOM `<mark>` 数为 0，优雅降级为滚动至该页页首，绝不卡死）。
- 抽屉头部常驻「打开原件 PDF」按钮核对原图、公式与签章。

## 6. MCP 服务端联动（`mcp/src/tools/regulations.ts`）

延续现有只读工具命名规范与 `READ_ONLY_ANNOTATIONS`，新增两个工具，通过 `RegulationRecord.contentSha256` 直接读取 `{regRoot}/_parsed/<hash16>.json`（不依赖桌面端运行）：

- **APFS dataless 守卫**：Node.js 读取任意 `_parsed/<hash16>.json` 前先调 `fs.statSync`，若命中 `stat.blocks === 0 && stat.size > 0`（macOS iCloud 未下载占位文件），立即跳过读取防阻塞超时，并在 `coverage` 中计入未就绪样本。

1. **`vpw_search_regulation_fulltext`**
   - **入参 Schema**：`{ query: string (min 1), standardNo?: string, levels?: string[], domains?: string[], includeSuperseded?: boolean (default false), limit?: number (1..30, default 10), maxSnippetsPerDoc?: number (1..10, default 3) }`
   - **检索一致性**：MCP 侧复用与 §4.3 完全一致的词法切分（引号短语、空格文档级 AND、NFKC + ASCII 小写归一化）、`plain_text` 清洗（保留原始大小写、仅匹配正文不索引继承 `headings`）与五级排序元组（流式扫描已缓存的 `_parsed/*.json`，几十份标准 5–10 MB 文本耗时 < 50 ms）。
   - **出参 Schema**：`{ queryTokens, totalMatchedDocs, returnedDocs, items: Array<{ standardNo, year, title, effectiveStatus, totalHits, samePageAllHit, snippets: Array<{ pageNum, headings: string[], text: string }> }>, coverage: { indexedCount, totalCount, unparsedSample: Array<{ standardNo, year, title }> (最多 20 条), unparsedTotal } }`（片段为纯文本不含 `<mark>`）。
2. **`vpw_read_regulation_pages`**
   - **入参 Schema**：`{ standardNo: string (min 1), year?: string, startPage: number (int >= 1), endPage?: number (int >= startPage, default = startPage) }`
   - **消歧与边界策略**：`standardNo` 复用 `sameStandard()` 归一化匹配；未传 `year` 时优先取「现行」最新版，无现行版则按 `compareVersionDesc` 取最新年份并在出参标明 `effectiveStatus`；省略 `endPage` 默认只读单页（`startPage`）；若 `endPage - startPage + 1 > 10`，自动截断至 10 页并返回 `truncated: true, nextStartPage`；若 `startPage > pageCount`，返回明确错误并附 `pageCount`。
   - **出参 Schema**：`{ standardNo, year, title, effectiveStatus, pageCount, truncated, nextStartPage, filePath, pages: Array<{ pageNum, headings: string[], markdown: string }> }`。
3. **既有工具增强**：`vpw_search_regulations` 与 `vpw_get_regulation_detail` 响应中补充 `parsed: boolean`、`pageCount: number | null`、`contentSha256: string | null`。

## 7. 非目标与风险应对

### 7.1 明确非目标
- 不接入顶栏 `⌘K` 全局搜索与手机只读端。
- 不做向量语义搜索 / Embedding（法规核对强调精准术语、标准号与限值，关键词 AND + 短语 + MCP 供 AI 按页细读更可控、零幻觉召回）。
- 不做条款级合规基线数据建模（`_parsed/` 的按页 Markdown 与标题栈已为其留好干净输入）。

### 7.2 风险与应对

| 风险 | 应对策略 |
|---|---|
| 45 MB 直传因 Base64 膨胀突破 50 MB 上限 | 直传阈值收紧至 30 MB；超限走自适应切片 + `prune_objects()` + 体积二分 |
| 大文件分片中途断网/重启导致重复扣费 | `parse_jobs` / `parse_chunks` 持久化 `task_id` 与已完成分片，断点续传零重跑 |
| 免费额度（2000 页/月）被分批小文件静默打穿 | 全局月度耗页账本按 `task_id` 去重统计；前置 `estimate_regulation_parse` 校验 >200 页或月累计 >1800 页强确认 |
| 凭证随资产库同步泄露或被脱敏掩码/中断写盘破坏 | 凭证存本机 `app_config_dir`（`0600` 权限 + 原子 `rename`），OAuth 走 POST 表单体；`save` 密钥采用 `Option<String>` 增量更新 |
| iCloud 双向同步导致半截 JSON 或占位文件阻塞 | 临时文件 + 原子 `rename` 写盘；桌面端与 MCP 读取 `_parsed/*.json` 前统一做 `is_dataless` 检查 |
| 中文高亮偏移错位、HTML 表格 XSS 或短词漏搜 | `to_ascii_lowercase()` 1:1 映射 + UTF-16 码元偏移；Markdown 严格白名单 Sanitize + 文本节点高亮；`< 3` Unicode 字符自动切 `LIKE ESCAPE '\'` |

## 8. 分阶段实施计划与可证伪验证标准

### 阶段 1：云端解析底座、断点队列与凭证配置
- 新增 `src-tauri/src/regulation_ocr.rs`（`0600` 原子写盘本机凭证与全局月度账本、OAuth POST 换 Token 与提前刷新、Unlimited-OCR 2 提交与 5s 轮询、错误码分流矩阵、≤ 30 MB 直传与超限 `lopdf`/macOS JXA `PDFKit` 切片、`parse_jobs`/`parse_chunks` 断点持久化、`forceReparse` 协调、QPS ≤ 2 节流、原子落盘 `_parsed/<hash16>.json`）。
- 扩展 `RegulationRecord` 增加 `contentSha256` 与 `skipOcr`；在 `SettingsModal` 接入凭证、月度额度统计与缓存清理；在 `RegulationLibrary` 顶部接入前置估算确认弹窗与进度条。
- **验证标准**：
  - `cargo test` 新增 Mock HTTP 状态机测试（覆盖 Token 110 刷新、18 限流退避、17/19 额度暂停、查询超时保留 `task_id`、单文件失败不阻塞队列）；
  - 单测覆盖 0-based → 1-based 分片页码合并、跨页标题栈继承、凭证掩码不覆盖原值、断点续传跳过已完成分片、`forceReparse` 不被旧 JSON 跳过、月度账本按 `task_id` 去重不双算；
  - 真机实测 1 份常规国标 + 1 份 >50 MB 扫描件端到端落盘与二次重启去重。

### 阶段 2：本地 FTS5 索引与桌面端检索阅读闭环
- 新增 `src-tauri/src/regulation_fts.rs`（按 `{regRoot}` 路径哈希分库、WAL + `busy_timeout = 5000`、`headings UNINDEXED`、同事务 `DELETE + INSERT` 增量同步与孤儿行裁剪、文档级 AND 交集、FTS5 双引号转义、`chars().count() < 3` 短词 `LIKE ESCAPE '\'` 回退、五级排序、`to_ascii_lowercase()` 匹配与 UTF-16 码元偏移片段截取、`list_regulation_parse_states` 优先级判定）。
- 升级 `RegulationLibrary.tsx`、`RegulationTable.tsx` 与 `RegulationDetailDrawer.tsx`（合并检索、范围分段器、含历史版本开关、逐行状态徽标、聚合片段按需展开、安全 Markdown 渲染与两段式跨页定位高亮）。
- **验证标准**：
  - `cargo test` 覆盖查询解析边界：`GB/T 18386-2021` 特殊符号、`100%` 通配符转义、2 字中文 `制动`、长短词混合 `制动 距离测试`、跨页 AND 召回与同页加权排序、中英混排 + Emoji UTF-16 高亮偏移精准切片、重解析不堆积重复页、多源状态优先级判定、切换资产库隔离；
  - 基准性能测试（50 份合成标准 / 2500 页 / 300 万字）：FTS5 路径 P95 < 50 ms，最坏 2 字 `LIKE` 路径 P95 < 100 ms；抽屉单次渲染仅挂载可见页（同时挂载页数 ≤ 5 页）；
  - `npm run check` + `cargo test` 全绿。

### 阶段 3：MCP 服务联动
- 在 `mcp/src/tools/regulations.ts` 实现 `vpw_search_regulation_fulltext`（带 APFS dataless 守卫）与 `vpw_read_regulation_pages`，补齐 `vpw_search_regulations` / `vpw_get_regulation_detail` 的 `parsed` / `pageCount` / `contentSha256` 字段。
- **验证标准**：
  - `mcp/src/__tests__/mcpTools.test.ts` 新增单测：多词 AND、历史版本过滤、省略 `endPage` 读单页、超 10 页截断与越界报错、无现行版多版本回退、覆盖率 `unparsedSample` 上限，以及**与 Rust 侧共享同一组测试样本的检索结果一致性校验**；
  - `npm run build:mcp` + `npm run check` 全绿。
