//! 手机查看（移动端只读视图）— 2.0：并发、缓存、压缩、配对闭环与设备治理
//!
//! 设计依据：`docs/adr/0004-read-only-remote-access-surface.md`、
//! `docs/plans/2026-11-22-mobile-viewer-v2-design.md`。
//!
//! 三条不可动摇的性质：
//! 1. **只绑 `127.0.0.1`**——局域网不可见，只经隧道/中继（TLS 在边缘终止）对外。
//! 2. **只读**——无任何数据写端点；写路径唯一地留在本机界面里（ADR-0004 的核心裁定）。
//! 3. **认证 = 每设备长期 token**——不是共享码（共享码泄露后只能全员重配）。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use flate2::write::GzEncoder;
use flate2::Compression;
use percent_encoding::percent_decode_str;
use tiny_http::{Header, Method, Response, Server};

use crate::assets::{is_asset_data_file, scan_asset_library_blocking, AssetFileInfo};

/// 已配对设备名单。下划线前缀 ⇒ 被资产扫描谓词排除（同 `_asset_tags.json`）。
const DEVICES_FILE: &str = "_mobile_devices.json";
/// 手机服务配置（默认端口、手动公网地址、启动自动开启、暂停态）
const CONFIG_FILE: &str = "_mobile_config.json";
/// 受控属性词表 / 取值的旁路文件（读取原样下发，解析逻辑复用前端领域层）
const FACET_VOCAB_FILE: &str = "_facet_vocab.json";
const FACET_VALUES_FILE: &str = "_facet_values.json";
/// 治理元信息（`status`: superseded / deprecated）——Q37「已取代默认隐藏」依赖它
const ASSET_META_FILE: &str = "_asset_meta.json";
/// 标签旁路文件
const ASSET_TAGS_FILE: &str = "_asset_tags.json";
/// 自定义标签组
const TAG_GROUPS_FILE: &str = "custom_asset_tag_groups.json";
/// 核心字段配置组（桌面端「字段与词表」维护，手机端只读过滤用）
const CUSTOM_FIELDS_FILE: &str = "custom_fields.json";
/// 投标字段关联映射方案（供远程只读端/MCP 复用）
const BID_MAPPINGS_FILE: &str = "custom_bid_field_mappings.json";
/// 月台适配场景只读目录（`{assetLibraryPath}/dock-fit/*.json`）
const DOCK_FIT_DIR: &str = "dock-fit";
/// 智驾场景只读目录（`{assetLibraryPath}/adas-scenarios/<id>/scene.json`）
const ADAS_SCENARIOS_DIR: &str = "adas-scenarios";
/// 货箱设计只读目录（`{assetLibraryPath}/cargo-box/<projectId>/{project.json,schemes/*.json}`）
const CARGO_BOX_DIR: &str = "cargo-box";

const COOKIE_NAME: &str = "vp_device";
/// 中继代理在转发到 127.0.0.1 时注入的可信前缀头（用于收窄 Cookie Path）
pub(crate) const RELAY_PREFIX_HEADER: &str = "X-VPW-Relay-Prefix";
/// 中继代理在转发到 127.0.0.1 时注入的可信协议头（`"http"` | `"https"`，决定是否附加 `Secure`）
pub(crate) const RELAY_SCHEME_HEADER: &str = "X-VPW-Relay-Scheme";
/// 远程 B 类（设计与仿真方案）写请求 CSRF 校验头（ADR-0007）
const CLIENT_CSRF_HEADER: &str = "X-VPW-Client";
/// 远程 B 类写请求乐观锁校验头（ADR-0007）
const EXPECTED_UPDATED_AT_HEADER: &str = "X-VPW-Expected-Updated-At";
/// B 类写请求体上限（2 MiB）
const MAX_LAB_WRITE_BODY_BYTES: u64 = 2 * 1024 * 1024;
/// 前端实时监听的状态变更事件名
pub const MOBILE_STATUS_EVENT: &str = "mobile-status-changed";

const DEFAULT_PREFERRED_PORT: u16 = 17890;
const PAIRING_CODE_TTL_MS: i64 = 10 * 60 * 1000;
const TOKEN_BYTES: usize = 32;
/// 浏览器对 cookie 生命周期的实际上限约 400 天，故取 1 年；
/// 服务端 token 本身无过期，cookie 丢失才需重新配对。
const COOKIE_MAX_AGE_SEC: i64 = 31_536_000;
/// `POST /api/pair` 请求体上限（4 KB），防内存耗尽攻击
const MAX_PAIR_BODY_BYTES: u64 = 4096;
/// `POST /api/pair` 滑动窗口限流：每分钟最多 12 次尝试
const PAIR_RATE_WINDOW_MS: i64 = 60_000;
const PAIR_RATE_LIMIT: usize = 12;
/// 并发 HTTP 工作线程数：足够支撑 20 车对比及多端并行拉取，又不至于无限建线程
const HTTP_WORKERS: usize = 16;
/// 低于该字节数不走 gzip，避免压缩头开销大于收益
const GZIP_MIN_BYTES: usize = 512;
/// 单文件缓存上限（防止超大资产库常驻内存无限增长）
const FILE_CACHE_MAX_ENTRIES: usize = 160;
/// 批量详情端点单次上限
const MAX_BATCH_ASSET_FILES: usize = 20;
/// 设备活跃时间落盘节流（60 秒）
const LAST_SEEN_THROTTLE_MS: i64 = 60_000;

/// 未构建 `mobile-dist` 时的内建兜底外壳（支持自动消费 `?pair=` 并清洗 URL）
const FALLBACK_INDEX_HTML: &str = r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>手机查看 · VPW</title>
<style>
  body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;margin:0;padding:24px;background:#f7f8fa;color:#111827}
  .card{max-width:420px;margin:10vh auto 0;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:24px}
  h1{font-size:18px;margin:0 0 8px}
  p{color:#6b7280;margin:0 0 16px;font-size:14px}
  input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;font-size:16px;letter-spacing:.12em;text-transform:uppercase}
  button{margin-top:12px;width:100%;padding:10px 14px;border:0;border-radius:8px;background:#2f54eb;color:#fff;font-size:15px;font-weight:500;cursor:pointer}
  .msg{margin-top:12px;font-size:13px;color:#b91c1c}
</style>
</head>
<body>
<div class="card">
  <h1>VPW · 手机查看</h1>
  <p id="desc">未配对设备。请在桌面端打开「设置 → 手机查看」生成配对码后扫码或输入。</p>
  <form id="f">
    <input id="code" placeholder="输入 8 位配对码" autocomplete="one-time-code" required>
    <button type="submit">完成配对</button>
  </form>
  <div id="msg" class="msg"></div>
</div>
<script>
(async function(){
  const msg=document.getElementById('msg');
  const desc=document.getElementById('desc');
  const form=document.getElementById('f');
  const input=document.getElementById('code');
  async function pair(code){
    msg.textContent='正在配对…';
    try{
      const r=await fetch('./api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,name:navigator.platform||'手机'})});
      if(r.ok){
        const u=new URL(location.href);
        u.searchParams.delete('pair');
        history.replaceState(null,'',u.pathname+u.search+u.hash);
        location.reload();
        return;
      }
      const j=await r.json().catch(()=>({}));
      msg.textContent=j.error||'配对码无效或已过期';
    }catch(e){msg.textContent='网络异常，请确认桌面端在线';}
  }
  const params=new URLSearchParams(location.search);
  const auto=params.get('pair');
  if(auto){input.value=auto;await pair(auto);return;}
  try{
    const r=await fetch('./api/auth/status');
    if(r.ok){form.style.display='none';desc.textContent='设备已配对（前端静态资源未构建，请执行 npm run build:mobile）。';}
  }catch(_){}
  form.addEventListener('submit',e=>{e.preventDefault();pair(input.value.trim());});
})();
</script>
</body>
</html>"#;

// ============================================================
// 状态与持久化结构
// ============================================================

fn default_preferred_port() -> u16 {
    DEFAULT_PREFERRED_PORT
}

fn default_allow_lab_writes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub created_at_ms: i64,
    #[serde(default)]
    pub last_seen_at_ms: Option<i64>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct DeviceRegistry {
    /// token → 设备
    devices: BTreeMap<String, Device>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MobileConfig {
    #[serde(default = "default_preferred_port")]
    pub preferred_port: u16,
    #[serde(default)]
    pub public_url: Option<String>,
    #[serde(default)]
    pub auto_start: bool,
    /// 用户是否显式拨动过「启动应用时自动运行」开关；
    /// 为 false 时，只要已启用中继或已配对设备即默认随应用自动启动，
    /// 避免用户配好中继后每次重启还要手动点「启动服务」。
    #[serde(default)]
    pub auto_start_explicit: bool,
    #[serde(default)]
    pub paused: bool,
    /// 允许远程受控保存 B 类设计与仿真方案（ADR-0007；A 类主数据始终严格只读）
    #[serde(default = "default_allow_lab_writes")]
    pub allow_lab_writes: bool,
    /// 法规标准库根目录（由桌面端同步，供手机端只读查询 `_regulations.json`）
    #[serde(default)]
    pub regulation_root: Option<String>,
}

impl Default for MobileConfig {
    fn default() -> Self {
        Self {
            preferred_port: DEFAULT_PREFERRED_PORT,
            public_url: None,
            auto_start: false,
            auto_start_explicit: false,
            paused: false,
            allow_lab_writes: true,
            regulation_root: None,
        }
    }
}

/// 计算生效的「启动应用自动运行」状态：
/// - 用户显式切换过开关：严格按 `cfg.auto_start` 执行；
/// - 未显式关闭过：只要已启用中继、或已有已配对设备、或 `cfg.auto_start` 为 true，即自动拉起。
fn effective_auto_start(cfg: &MobileConfig, relay_enabled: bool, device_count: usize) -> bool {
    if cfg.auto_start_explicit {
        cfg.auto_start
    } else {
        cfg.auto_start || relay_enabled || device_count > 0
    }
}

struct PairingCode {
    code: String,
    expires_at_ms: i64,
}

#[derive(Clone)]
struct CachedPayload {
    raw: Arc<Vec<u8>>,
    gzip: Option<Arc<Vec<u8>>>,
    etag: String,
}

impl CachedPayload {
    fn from_vec(raw: Vec<u8>, level: Compression) -> Self {
        let etag = compute_etag(&raw);
        let gzip = if raw.len() >= GZIP_MIN_BYTES {
            gzip_bytes_with_level(&raw, level)
                .filter(|gz| gz.len() < raw.len())
                .map(Arc::new)
        } else {
            None
        };
        Self {
            raw: Arc::new(raw),
            gzip,
            etag,
        }
    }
}

struct DirCachedPayload {
    dir: PathBuf,
    fingerprint: String,
    payload: CachedPayload,
}

struct FileCachedPayload {
    len: u64,
    mtime_ns: u128,
    last_access_ms: i64,
    payload: CachedPayload,
}

struct BootstrapCachedPayload {
    dir: PathBuf,
    device_id: String,
    fingerprint: String,
    payload: CachedPayload,
}

pub struct State {
    library: Mutex<Option<PathBuf>>,
    /// 持久化配置（固定端口偏好、手动隧道公网地址、自动启动）
    config: Mutex<MobileConfig>,
    /// 一键关断：true 时所有端点返回 503（手机端显示离线页）
    paused: AtomicBool,
    devices: Mutex<BTreeMap<String, Device>>,
    pairing: Mutex<Option<PairingCode>>,
    /// `POST /api/pair` 滑动窗口尝试时间戳
    pair_attempts: Mutex<Vec<i64>>,
    /// `GET /api/assets` 内存索引缓存（按目录指纹失效，含预计算 ETag + gzip）
    assets_cache: Mutex<Option<DirCachedPayload>>,
    /// `GET /api/announcements` 内存索引缓存（按公告目录指纹失效，含预计算 ETag + gzip）
    announcements_cache: Mutex<Option<DirCachedPayload>>,
    /// 单文件缓存（按 `(len, mtime_ns)` 失效，上限 `FILE_CACHE_MAX_ENTRIES`）
    file_cache: Mutex<HashMap<PathBuf, FileCachedPayload>>,
    /// `GET /api/bootstrap` 聚合响应缓存
    bootstrap_cache: Mutex<Option<BootstrapCachedPayload>>,
    /// 桌面端当前「工作集」车型只读快照（产品名/键列表 + 更新时间戳）
    workspace_products: Mutex<(Vec<String>, i64)>,
}

impl State {
    fn new(library: Option<PathBuf>) -> Self {
        let (devices, cfg) = match library.as_deref() {
            Some(dir) => (load_registry(dir), load_config(dir)),
            None => (BTreeMap::new(), MobileConfig::default()),
        };
        let paused = cfg.paused;
        Self {
            library: Mutex::new(library),
            config: Mutex::new(cfg),
            paused: AtomicBool::new(paused),
            devices: Mutex::new(devices),
            pairing: Mutex::new(None),
            pair_attempts: Mutex::new(Vec::new()),
            assets_cache: Mutex::new(None),
            announcements_cache: Mutex::new(None),
            file_cache: Mutex::new(HashMap::new()),
            bootstrap_cache: Mutex::new(None),
            workspace_products: Mutex::new((Vec::new(), 0)),
        }
    }

    fn library_path(&self) -> Option<PathBuf> {
        self.library.lock().ok().and_then(|g| g.clone())
    }
}

/// 全局单例：tauri 命令用（测试各自 new 独立 State，互不干扰）
static GLOBAL: OnceLock<Arc<State>> = OnceLock::new();
static RUNNING_PORT: OnceLock<Mutex<Option<u16>>> = OnceLock::new();
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();
static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();
static MOBILE_OVERRIDE_CACHE: OnceLock<Mutex<HashMap<PathBuf, FileCachedPayload>>> = OnceLock::new();

fn mobile_override_cache() -> &'static Mutex<HashMap<PathBuf, FileCachedPayload>> {
    MOBILE_OVERRIDE_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn running_port_slot() -> &'static Mutex<Option<u16>> {
    RUNNING_PORT.get_or_init(|| Mutex::new(None))
}

/// 由 `lib.rs` 在应用启动时登记，用于后端向前端推送实时状态变更事件及解析移动端静态资源目录
pub fn register_app_handle(handle: tauri::AppHandle) {
    use tauri::Manager;
    if let Ok(dir) = handle.path().app_data_dir() {
        let _ = APP_DATA_DIR.set(dir);
    }
    if let Ok(dir) = handle.path().resource_dir() {
        let _ = RESOURCE_DIR.set(dir);
    }
    let _ = APP_HANDLE.set(handle);
}

/// 解析外部移动端静态资源热覆盖目录（零 Rust 编译更新手机端）：
/// 1. 优先 `VPW_MOBILE_DIST_DIR` 环境变量；
/// 2. 其次 `{appDataDir}/mobile-dist-override`。
/// 仅当目录存在且含 `index.html` 时生效，否则回退打包内置的 `mobile-dist` 资源目录。
fn resolve_mobile_override_dir() -> Option<PathBuf> {
    if let Ok(raw) = std::env::var("VPW_MOBILE_DIST_DIR") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.join("index.html").is_file() {
                return Some(p);
            }
        }
    }
    if let Some(app_data) = APP_DATA_DIR.get() {
        let p = app_data.join("mobile-dist-override");
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }
    None
}

/// 解析随应用分发的 `mobile-dist` 资源目录（`bundle.resources`），避免把前端产物编进 Rust 二进制。
fn resolve_bundled_mobile_dir() -> Option<PathBuf> {
    if let Some(res_dir) = RESOURCE_DIR.get() {
        let p = res_dir.join("mobile-dist");
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }
    #[cfg(any(debug_assertions, test))]
    {
        let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("mobile-dist");
        if p.join("index.html").is_file() {
            return Some(p);
        }
    }
    None
}

fn resolve_mobile_ui_dir() -> Option<PathBuf> {
    resolve_mobile_override_dir().or_else(resolve_bundled_mobile_dir)
}

fn mobile_static_mime(rel: &str) -> &'static str {
    let lower = rel.to_ascii_lowercase();
    if lower.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".json") || lower.ends_with(".webmanifest") {
        "application/manifest+json; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else {
        "application/octet-stream"
    }
}

fn mobile_static_cache_control(normalized: &str) -> &'static str {
    if normalized == "sw.js" || normalized == "version.json" {
        "no-store, max-age=0"
    } else if normalized.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    }
}

/// 从外部覆盖目录安全读取静态资源（canonicalize + starts_with 防穿越，按 `(len, mtime_ns)` 缓存预压缩）
fn serve_override_static_file(
    root: &Path,
    req_headers: &[Header],
    is_head: bool,
    normalized: &str,
) -> Option<Response<std::io::Cursor<Vec<u8>>>> {
    if normalized.is_empty()
        || normalized.starts_with('/')
        || normalized.contains("..")
        || normalized.contains('\\')
    {
        return None;
    }
    let canon_root = std::fs::canonicalize(root).ok()?;
    let canon_file = std::fs::canonicalize(root.join(normalized)).ok()?;
    if !canon_file.starts_with(&canon_root) || !canon_file.is_file() {
        return None;
    }
    let (len, mtime_ns) = file_meta_stamp(&canon_file)?;
    let now = now_ms();
    let cached = mobile_override_cache().lock().ok().and_then(|mut guard| {
        let entry = guard.get_mut(&canon_file)?;
        if entry.len == len && entry.mtime_ns == mtime_ns {
            entry.last_access_ms = now;
            Some(entry.payload.clone())
        } else {
            None
        }
    });
    let payload = match cached {
        Some(p) => p,
        None => {
            let bytes = std::fs::read(&canon_file).ok()?;
            let p = CachedPayload::from_vec(bytes, Compression::default());
            if let Ok(mut guard) = mobile_override_cache().lock() {
                if guard.len() >= FILE_CACHE_MAX_ENTRIES && !guard.contains_key(&canon_file) {
                    guard.clear();
                }
                guard.insert(
                    canon_file,
                    FileCachedPayload {
                        len,
                        mtime_ns,
                        last_access_ms: now,
                        payload: p.clone(),
                    },
                );
            }
            p
        }
    };
    let mime = mobile_static_mime(normalized);
    let cc = mobile_static_cache_control(normalized);
    Some(respond_cached_payload(req_headers, is_head, mime, cc, &payload))
}

/// 推送手机服务/中继状态变更通知（桌面端设置页与顶栏指示器立即刷新）
pub(crate) fn notify_status_changed() {
    if let Some(app) = APP_HANDLE.get() {
        use tauri::Emitter;
        let _ = app.emit(MOBILE_STATUS_EVENT, ());
    }
    crate::background::refresh_tray_status();
}

// ============================================================
// 纯工具（可测）
// ============================================================

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 密码学安全随机 token（绝不用时间戳/自增计数）
fn random_token() -> Result<String, String> {
    let mut buf = [0u8; TOKEN_BYTES];
    getrandom::getrandom(&mut buf).map_err(|e| format!("随机数生成失败: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

/// 恒定时间比较：避免按字节提前返回泄露前缀匹配长度
fn ct_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

/// 校验 B 类设计与仿真方案 ID（ADR-0007）：仅允许字母数字及 `-`/`_`，禁 `.` 开头及 `preset-*` 只读预设
fn is_safe_lab_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('.')
        && !id.to_ascii_lowercase().starts_with("preset-")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 校验防 CSRF 自定义请求头（ADR-0007）
fn has_valid_csrf_header(headers: &[Header]) -> bool {
    header_value(headers, CLIENT_CSRF_HEADER).map(str::trim) == Some("1")
}

/// 限制请求体大小并解析为顶层 JSON 对象
fn read_limited_json_value(
    req: &mut tiny_http::Request,
    max_bytes: u64,
) -> Result<serde_json::Value, Response<std::io::Cursor<Vec<u8>>>> {
    let mut raw = Vec::new();
    let read_res = req.as_reader().take(max_bytes + 1).read_to_end(&mut raw);
    if read_res.is_err() {
        return Err(err_json(400, "请求体不可读"));
    }
    if raw.len() as u64 > max_bytes {
        return Err(err_json(413, "请求体过大（超过 2 MiB 上限）"));
    }
    let Ok(body) = String::from_utf8(raw) else {
        return Err(err_json(400, "请求体编码错误"));
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) else {
        return Err(err_json(400, "请求体不是合法 JSON"));
    };
    if !val.is_object() {
        return Err(err_json(400, "请求体必须为 JSON 对象"));
    }
    Ok(val)
}

/// 乐观锁校验：若请求携带 `X-VPW-Expected-Updated-At` 且目标文件已存在，比对 `updatedAt` 防止静默覆盖
fn check_expected_updated_at(
    headers: &[Header],
    existing_path: &Path,
) -> Result<(), Response<std::io::Cursor<Vec<u8>>>> {
    let Some(expected) = header_value(headers, EXPECTED_UPDATED_AT_HEADER)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(());
    };
    if !existing_path.exists() {
        return Ok(());
    }
    let Ok(text) = std::fs::read_to_string(existing_path) else {
        return Ok(());
    };
    let Ok(existing) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Ok(());
    };
    if let Some(server_updated_at) = existing
        .get("updatedAt")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if server_updated_at != expected {
            return Err(json_response(
                409,
                serde_json::json!({
                    "error": "桌面端已更新该方案，请刷新或另存为副本",
                    "code": "CONFLICT",
                    "serverUpdatedAt": server_updated_at
                })
                .to_string(),
            ));
        }
    }
    Ok(())
}

/// 同目录隐藏临时文件原子写入 JSON（兼容 Windows 覆盖 rename）
fn atomic_write_json_file(target: &Path, value: &serde_json::Value) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "无法解析目标父目录".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("item.json");
    let tmp = parent.join(format!(".tmp.{file_name}.{}", now_ms()));
    let json = serde_json::to_string_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    if let Err(e) = std::fs::write(&tmp, json) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("写入临时文件失败: {e}"));
    }
    if std::fs::rename(&tmp, target).is_err() {
        if target.exists() {
            let _ = std::fs::remove_file(target);
        }
        if let Err(e) = std::fs::rename(&tmp, target) {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("替换目标文件失败: {e}"));
        }
    }
    Ok(())
}

/// 软删除：将文件或目录移至对应实验室子目录的 `.trash/` 下
fn soft_delete_to_trash(lab_root: &Path, target: &Path, trash_label: &str) -> Result<bool, String> {
    if !target.exists() {
        return Ok(false);
    }
    let trash_dir = lab_root.join(".trash");
    std::fs::create_dir_all(&trash_dir).map_err(|e| format!("创建回收站目录失败: {e}"))?;
    let dest = trash_dir.join(format!("{trash_label}.{}", now_ms()));
    std::fs::rename(target, &dest).map_err(|e| format!("移入回收站失败: {e}"))?;
    Ok(true)
}

fn ensure_updated_at(obj: &mut serde_json::Map<String, serde_json::Value>) {
    let has_value = obj
        .get("updatedAt")
        .and_then(|v| v.as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !has_value {
        obj.insert("updatedAt".to_string(), serde_json::json!(now_ms().to_string()));
    }
}

/// 校验 B 类受控写端点（ADR-0007）：命中且处理完成返回 `Some(resp)`；未命中返回 `None`（交由只读逻辑返回 405）
fn handle_lab_write(
    state: &State,
    req: &mut tiny_http::Request,
    seg: &[&str],
) -> Option<Response<std::io::Cursor<Vec<u8>>>> {
    let method = req.method().clone();
    if method != Method::Put && method != Method::Delete {
        return None;
    }

    let is_whitelisted = matches!(
        (method.clone(), seg),
        (Method::Put | Method::Delete, ["api", "dock-fit", "scenarios", _])
            | (Method::Put, ["api", "cargo-box", "projects", _])
            | (Method::Put | Method::Delete, ["api", "cargo-box", "projects", _, "schemes", _])
            | (Method::Put | Method::Delete, ["api", "adas-scenario", "scenarios", _])
    );
    if !is_whitelisted {
        return None;
    }

    let allow = state
        .config
        .lock()
        .map(|c| c.allow_lab_writes)
        .unwrap_or(false);
    if !allow {
        return Some(err_json(403, "桌面端已关闭远程保存设计与仿真方案"));
    }
    if !has_valid_csrf_header(req.headers()) {
        return Some(err_json(403, "缺少安全请求头 X-VPW-Client"));
    }
    let Some(dir) = state.library_path() else {
        return Some(err_json(503, "资产库路径未设置"));
    };

    match (method, seg) {
        (Method::Put, ["api", "dock-fit", "scenarios", id]) => {
            if !is_safe_lab_id(id) {
                return Some(err_json(400, "非法月台场景 ID"));
            }
            let mut val = match read_limited_json_value(req, MAX_LAB_WRITE_BODY_BYTES) {
                Ok(v) => v,
                Err(resp) => return Some(resp),
            };
            let target = dir.join(DOCK_FIT_DIR).join(format!("{id}.json"));
            if let Err(resp) = check_expected_updated_at(req.headers(), &target) {
                return Some(resp);
            }
            let obj = val.as_object_mut().expect("已校验为对象");
            if obj.get("schemaVersion").and_then(|v| v.as_u64()) != Some(1) {
                return Some(err_json(400, "月台场景缺少有效 schemaVersion=1"));
            }
            let valid_name = obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !valid_name {
                return Some(err_json(400, "月台场景缺少 name 字段"));
            }
            obj.insert("id".to_string(), serde_json::json!(id));
            obj.insert("schemaVersion".to_string(), serde_json::json!(1));
            ensure_updated_at(obj);
            if let Err(e) = atomic_write_json_file(&target, &val) {
                return Some(err_json(500, &e));
            }
            Some(json_response(200, val.to_string()))
        }
        (Method::Delete, ["api", "dock-fit", "scenarios", id]) => {
            if !is_safe_lab_id(id) {
                return Some(err_json(400, "非法月台场景 ID"));
            }
            let root = dir.join(DOCK_FIT_DIR);
            let target = root.join(format!("{id}.json"));
            match soft_delete_to_trash(&root, &target, &format!("{id}.json")) {
                Ok(deleted) => Some(json_response(
                    200,
                    serde_json::json!({ "ok": true, "deleted": deleted }).to_string(),
                )),
                Err(e) => Some(err_json(500, &e)),
            }
        }
        (Method::Put, ["api", "cargo-box", "projects", project_id]) => {
            if !is_safe_lab_id(project_id) {
                return Some(err_json(400, "非法货箱项目 ID"));
            }
            let mut val = match read_limited_json_value(req, MAX_LAB_WRITE_BODY_BYTES) {
                Ok(v) => v,
                Err(resp) => return Some(resp),
            };
            let proj_dir = dir.join(CARGO_BOX_DIR).join(project_id);
            let target = proj_dir.join("project.json");
            if let Err(resp) = check_expected_updated_at(req.headers(), &target) {
                return Some(resp);
            }
            let obj = val.as_object_mut().expect("已校验为对象");
            if obj.get("schemaVersion").and_then(|v| v.as_u64()) != Some(1) {
                return Some(err_json(400, "货箱项目缺少有效 schemaVersion=1"));
            }
            let valid_name = obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !valid_name {
                return Some(err_json(400, "货箱项目缺少 name 字段"));
            }
            obj.insert("id".to_string(), serde_json::json!(project_id));
            obj.insert("schemaVersion".to_string(), serde_json::json!(1));
            ensure_updated_at(obj);
            let _ = std::fs::create_dir_all(proj_dir.join("schemes"));
            if let Err(e) = atomic_write_json_file(&target, &val) {
                return Some(err_json(500, &e));
            }
            Some(json_response(200, val.to_string()))
        }
        (Method::Put, ["api", "cargo-box", "projects", project_id, "schemes", scheme_id]) => {
            if !is_safe_lab_id(project_id) || !is_safe_lab_id(scheme_id) {
                return Some(err_json(400, "非法货箱项目或方案 ID"));
            }
            let mut val = match read_limited_json_value(req, MAX_LAB_WRITE_BODY_BYTES) {
                Ok(v) => v,
                Err(resp) => return Some(resp),
            };
            let target = dir
                .join(CARGO_BOX_DIR)
                .join(project_id)
                .join("schemes")
                .join(format!("{scheme_id}.json"));
            if let Err(resp) = check_expected_updated_at(req.headers(), &target) {
                return Some(resp);
            }
            let obj = val.as_object_mut().expect("已校验为对象");
            if obj.get("schemaVersion").and_then(|v| v.as_u64()) != Some(1) {
                return Some(err_json(400, "货箱方案缺少有效 schemaVersion=1"));
            }
            let valid_name = obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !valid_name {
                return Some(err_json(400, "货箱方案缺少 name 字段"));
            }
            obj.insert("id".to_string(), serde_json::json!(scheme_id));
            obj.insert("projectId".to_string(), serde_json::json!(project_id));
            obj.insert("schemaVersion".to_string(), serde_json::json!(1));
            ensure_updated_at(obj);
            if let Err(e) = atomic_write_json_file(&target, &val) {
                return Some(err_json(500, &e));
            }
            Some(json_response(200, val.to_string()))
        }
        (Method::Delete, ["api", "cargo-box", "projects", project_id, "schemes", scheme_id]) => {
            if !is_safe_lab_id(project_id) || !is_safe_lab_id(scheme_id) {
                return Some(err_json(400, "非法货箱项目或方案 ID"));
            }
            let root = dir.join(CARGO_BOX_DIR);
            let target = root
                .join(project_id)
                .join("schemes")
                .join(format!("{scheme_id}.json"));
            match soft_delete_to_trash(&root, &target, &format!("{project_id}__{scheme_id}.json")) {
                Ok(deleted) => Some(json_response(
                    200,
                    serde_json::json!({ "ok": true, "deleted": deleted }).to_string(),
                )),
                Err(e) => Some(err_json(500, &e)),
            }
        }
        (Method::Put, ["api", "adas-scenario", "scenarios", id]) => {
            if !is_safe_lab_id(id) {
                return Some(err_json(400, "非法智驾场景 ID（内置预设只读）"));
            }
            let mut val = match read_limited_json_value(req, MAX_LAB_WRITE_BODY_BYTES) {
                Ok(v) => v,
                Err(resp) => return Some(resp),
            };
            let target = dir.join(ADAS_SCENARIOS_DIR).join(id).join("scene.json");
            if let Err(resp) = check_expected_updated_at(req.headers(), &target) {
                return Some(resp);
            }
            let obj = val.as_object_mut().expect("已校验为对象");
            let valid_title = obj
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if !valid_title {
                return Some(err_json(400, "智驾场景缺少 title 字段"));
            }
            obj.insert("id".to_string(), serde_json::json!(id));
            if let Err(e) = atomic_write_json_file(&target, &val) {
                return Some(err_json(500, &e));
            }
            Some(json_response(200, val.to_string()))
        }
        (Method::Delete, ["api", "adas-scenario", "scenarios", id]) => {
            if !is_safe_lab_id(id) {
                return Some(err_json(400, "非法智驾场景 ID（内置预设只读）"));
            }
            let root = dir.join(ADAS_SCENARIOS_DIR);
            let target = root.join(id);
            match soft_delete_to_trash(&root, &target, id) {
                Ok(deleted) => Some(json_response(
                    200,
                    serde_json::json!({ "ok": true, "deleted": deleted }).to_string(),
                )),
                Err(e) => Some(err_json(500, &e)),
            }
        }
        _ => None,
    }
}

/// 资产文件名白名单：既要是资产文件，又不得构成路径穿越。
/// 必须在 percent 解码**之后**调用。
fn is_safe_asset_file_name(name: &str) -> bool {
    is_asset_data_file(name)
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && !name.is_empty()
}

/// 公告 JSON 记录文件名白名单（位于 `{资产库}/公告PDF/` 下）
fn is_safe_announcement_json(name: &str) -> bool {
    !name.is_empty()
        && name.ends_with(".json")
        && !name.starts_with('_')
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
}

/// 公告 PDF 文件名白名单（位于 `{资产库}/公告PDF/` 下）
fn is_safe_announcement_pdf(name: &str) -> bool {
    !name.is_empty()
        && name.to_ascii_lowercase().ends_with(".pdf")
        && !name.starts_with('.')
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
}

/// 从请求头取指定名称的值（大小写不敏感）
fn header_value<'a>(headers: &'a [Header], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map(|h| h.value.as_str())
}

/// 从 Cookie 头取指定键的值
fn cookie_value(headers: &[Header], key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    for h in headers {
        if h.field.equiv("Cookie") {
            for part in h.value.as_str().split(';') {
                let part = part.trim();
                if let Some(v) = part.strip_prefix(&prefix) {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

/// 从 Authorization: Bearer <token> 头取令牌（供远程 MCP 等无 Cookie 客户端使用）
fn bearer_token(headers: &[Header]) -> Option<String> {
    let raw = header_value(headers, "Authorization")?.trim();
    if raw.len() <= 7 || !raw[..7].eq_ignore_ascii_case("bearer ") {
        return None;
    }
    let token = raw[7..].trim();
    if token.is_empty() {
        None
    } else {
        Some(token.to_string())
    }
}

/// 只保留纯字母数字的配对码输入（用户可能粘贴进空格/换行）
fn normalize_pairing_code(raw: &str) -> String {
    raw.trim().to_ascii_uppercase()
}

/// 校验中继前缀头是否合法（防止头注入）；不合法一律退回 `/`
fn sanitize_cookie_path(raw: Option<&str>) -> String {
    let Some(p) = raw.map(str::trim) else {
        return "/".to_string();
    };
    if !p.starts_with("/c/") || p.len() > 160 {
        return "/".to_string();
    }
    if !p
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_'))
    {
        return "/".to_string();
    }
    p.trim_end_matches('/').to_string()
}

/// 决定配对 Set-Cookie 是否附加 `Secure` 属性：
/// 仅当可信内部头明确标明经 `http` 明文中继转发时省略 `Secure`，其余（`https`、缺省、其他值）严格保留 `Secure`。
fn should_set_secure_cookie(headers: &[Header]) -> bool {
    !matches!(
        header_value(headers, RELAY_SCHEME_HEADER)
            .map(str::trim)
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("http")
    )
}

/// 客户端是否声明支持 gzip
fn accepts_gzip(headers: &[Header]) -> bool {
    header_value(headers, "Accept-Encoding")
        .map(|v| {
            v.split(',')
                .any(|part| part.trim().split(';').next().unwrap_or("").eq_ignore_ascii_case("gzip"))
        })
        .unwrap_or(false)
}

/// 计算强 ETag（SHA-256 前 16 字节 hex，带双引号）
fn compute_etag(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(34);
    hex.push('"');
    for b in &digest[..16] {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex.push('"');
    hex
}

/// 检查 `If-None-Match` 是否命中当前 ETag
fn etag_matches(headers: &[Header], etag: &str) -> bool {
    let Some(inm) = header_value(headers, "If-None-Match") else {
        return false;
    };
    inm.split(',').any(|candidate| {
        let c = candidate.trim();
        let stripped = c.strip_prefix("W/").unwrap_or(c);
        c == "*" || stripped == etag
    })
}

/// Gzip 压缩（可指定压缩级别）
fn gzip_bytes_with_level(raw: &[u8], level: Compression) -> Option<Vec<u8>> {
    let mut encoder = GzEncoder::new(Vec::new(), level);
    encoder.write_all(raw).ok()?;
    encoder.finish().ok()
}

/// 解析 URL query 参数（已 percent 解码）
fn parse_query_params(url: &str) -> Vec<(String, String)> {
    let Some((_, query)) = url.split_once('?') else {
        return Vec::new();
    };
    query
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            (
                percent_decode_str(k).decode_utf8_lossy().to_string(),
                percent_decode_str(v).decode_utf8_lossy().to_string(),
            )
        })
        .collect()
}

fn file_meta_stamp(path: &Path) -> Option<(u64, u128)> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((meta.len(), mtime_ns))
}

/// 计算公告归档目录指纹（仅 stat .json/.pdf）
fn compute_announcements_fingerprint(dir: &Path) -> String {
    let target = dir.join("公告PDF");
    let Ok(entries) = std::fs::read_dir(&target) else {
        return "missing".to_string();
    };
    let mut items: Vec<(String, u64, u128)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        let relevant = (name.ends_with(".json") && !name.starts_with('_')) || lower.ends_with(".pdf");
        if !relevant {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let mtime_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        items.push((name, meta.len(), mtime_ns));
    }
    items.sort_by(|a, b| a.0.cmp(&b.0));

    let mut hasher = Sha256::new();
    for (name, len, mtime) in items {
        hasher.update(name.as_bytes());
        hasher.update(b"\0");
        hasher.update(len.to_le_bytes());
        hasher.update(mtime.to_le_bytes());
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

/// 计算资产目录元数据指纹（只 stat 文件，不读文件内容，500 文件仅 ~1–2ms）
fn compute_assets_fingerprint(dir: &Path) -> Result<String, String> {
    let entries = std::fs::read_dir(dir).map_err(|e| format!("读取资产目录失败: {e}"))?;
    let mut items: Vec<(String, u64, u128)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_asset_data_file(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let mtime_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        items.push((name, meta.len(), mtime_ns));
    }
    items.sort_by(|a, b| a.0.cmp(&b.0));

    let mut hasher = Sha256::new();
    for (name, len, mtime) in items {
        hasher.update(name.as_bytes());
        hasher.update(b"\0");
        hasher.update(len.to_le_bytes());
        hasher.update(mtime.to_le_bytes());
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

/// 检查配对速率限制（每分钟最多 12 次尝试）；超限返回 false
fn allow_pair_attempt(state: &State, now: i64) -> bool {
    let Ok(mut attempts) = state.pair_attempts.lock() else {
        return false;
    };
    attempts.retain(|t| now - *t < PAIR_RATE_WINDOW_MS);
    if attempts.len() >= PAIR_RATE_LIMIT {
        return false;
    }
    attempts.push(now);
    true
}

// ============================================================
// 名单与配置持久化
// ============================================================

fn load_registry(dir: &Path) -> BTreeMap<String, Device> {
    let path = dir.join(DEVICES_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return BTreeMap::new();
    };
    serde_json::from_str::<DeviceRegistry>(&text)
        .map(|r| r.devices)
        .unwrap_or_default()
}

fn save_registry(dir: &Path, devices: &BTreeMap<String, Device>) -> Result<(), String> {
    let path = dir.join(DEVICES_FILE);
    let doc = DeviceRegistry { devices: devices.clone() };
    let json = serde_json::to_string_pretty(&doc).map_err(|e| format!("序列化失败: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("写入 {DEVICES_FILE} 失败: {e}"))
}

fn load_config(dir: &Path) -> MobileConfig {
    let path = dir.join(CONFIG_FILE);
    let Ok(text) = std::fs::read_to_string(&path) else {
        return MobileConfig::default();
    };
    serde_json::from_str::<MobileConfig>(&text).unwrap_or_default()
}

fn save_config(dir: &Path, cfg: &MobileConfig) -> Result<(), String> {
    let path = dir.join(CONFIG_FILE);
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("序列化失败: {e}"))?;
    std::fs::write(&path, json).map_err(|e| format!("写入 {CONFIG_FILE} 失败: {e}"))
}

/// 读旁路文件原样下发；缺失/损坏一律回 `{}`（前端领域层自己兜底）
fn read_sidecar(dir: &Path, file: &str) -> String {
    std::fs::read_to_string(dir.join(file)).unwrap_or_else(|_| "{}".to_string())
}

/// 只读扫描 `{assetLibraryPath}/dock-fit/*.json`：过滤 `.tmp`/隐藏文件/损坏 JSON/非 v1 结构，按 `updatedAt` 降序
fn read_dock_fit_scenarios_json(dir: &Path) -> String {
    let target = dir.join(DOCK_FIT_DIR);
    let Ok(entries) = std::fs::read_dir(&target) else {
        return "[]".to_string();
    };
    let mut items: Vec<(String, serde_json::Value)> = Vec::new();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.starts_with('.') || !name_str.ends_with(".json") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(entry.path()) else {
            continue;
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        let valid_schema = val
            .get("schemaVersion")
            .and_then(|v| v.as_u64())
            .map(|v| v == 1)
            .unwrap_or(false);
        let valid_id = val
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !valid_schema || !valid_id {
            continue;
        }
        let updated_at = val
            .get("updatedAt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        items.push((updated_at, val));
    }
    items.sort_by(|a, b| b.0.cmp(&a.0));
    let out: Vec<serde_json::Value> = items.into_iter().map(|(_, v)| v).collect();
    serde_json::to_string(&out).unwrap_or_else(|_| "[]".to_string())
}

/// 只读扫描 `{assetLibraryPath}/cargo-box/<projectId>/{project.json,schemes/*.json}`：过滤隐藏/临时/损坏 JSON
fn read_cargo_box_projects_json(dir: &Path) -> String {
    let target = dir.join(CARGO_BOX_DIR);
    let Ok(entries) = std::fs::read_dir(&target) else {
        return r#"{"projects":[],"schemes":[]}"#.to_string();
    };
    let mut projects: Vec<(String, serde_json::Value)> = Vec::new();
    let mut schemes: Vec<(String, serde_json::Value)> = Vec::new();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.starts_with('.') {
            continue;
        }
        let proj_dir = entry.path();
        let proj_file = proj_dir.join("project.json");
        if let Ok(text) = std::fs::read_to_string(&proj_file) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
                let valid = val.get("schemaVersion").and_then(|v| v.as_u64()) == Some(1)
                    && val.get("id").and_then(|v| v.as_str()).map(|s| !s.trim().is_empty()).unwrap_or(false);
                if valid {
                    let ua = val.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    projects.push((ua, val));
                }
            }
        }
        let schemes_dir = proj_dir.join("schemes");
        if let Ok(s_entries) = std::fs::read_dir(&schemes_dir) {
            for se in s_entries.flatten() {
                let Ok(s_type) = se.file_type() else {
                    continue;
                };
                if !s_type.is_file() {
                    continue;
                }
                let s_name = se.file_name();
                let Some(s_str) = s_name.to_str() else {
                    continue;
                };
                if s_str.starts_with('.') || !s_str.ends_with(".json") {
                    continue;
                }
                let Ok(text) = std::fs::read_to_string(se.path()) else {
                    continue;
                };
                let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) else {
                    continue;
                };
                let valid = val.get("schemaVersion").and_then(|v| v.as_u64()) == Some(1)
                    && val.get("id").and_then(|v| v.as_str()).map(|s| !s.trim().is_empty()).unwrap_or(false);
                if valid {
                    let ua = val.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    schemes.push((ua, val));
                }
            }
        }
    }
    projects.sort_by(|a, b| b.0.cmp(&a.0));
    schemes.sort_by(|a, b| b.0.cmp(&a.0));
    let out = serde_json::json!({
        "projects": projects.into_iter().map(|(_, v)| v).collect::<Vec<_>>(),
        "schemes": schemes.into_iter().map(|(_, v)| v).collect::<Vec<_>>(),
    });
    serde_json::to_string(&out).unwrap_or_else(|_| r#"{"projects":[],"schemes":[]}"#.to_string())
}

/// 只读扫描 `{assetLibraryPath}/adas-scenarios/<id>/scene.json`：跳过隐藏/临时目录与 `preset-*`，按 mtime 降序
fn read_adas_scenarios_json(dir: &Path) -> String {
    let target = dir.join(ADAS_SCENARIOS_DIR);
    let Ok(entries) = std::fs::read_dir(&target) else {
        return "[]".to_string();
    };
    let mut items: Vec<(u128, String, serde_json::Value)> = Vec::new();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.starts_with('.') || name_str.starts_with("preset-") {
            continue;
        }
        let scene_path = entry.path().join("scene.json");
        let Ok(text) = std::fs::read_to_string(&scene_path) else {
            continue;
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        let id = val
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let title = val
            .get("title")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if id.is_empty() || title.is_empty() {
            continue;
        }
        let mtime_ms = std::fs::metadata(&scene_path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis())
            .unwrap_or(0);
        items.push((mtime_ms, id.to_string(), val));
    }
    items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let out: Vec<serde_json::Value> = items.into_iter().map(|(_, _, v)| v).collect();
    serde_json::to_string(&out).unwrap_or_else(|_| "[]".to_string())
}

// ============================================================
// HTTP 响应构建（含 ETag / 304 / gzip）
// ============================================================

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("响应头合法")
}

fn json_response(code: u16, body: String) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_string(body)
        .with_status_code(code)
        .with_header(header("Content-Type", "application/json; charset=utf-8"))
        .with_header(header("Cache-Control", "no-store"))
}

fn err_json(code: u16, msg: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    json_response(code, serde_json::json!({ "error": msg }).to_string())
}

fn respond_cached_payload(
    req_headers: &[Header],
    is_head: bool,
    content_type: &str,
    cache_control: &str,
    payload: &CachedPayload,
) -> Response<std::io::Cursor<Vec<u8>>> {
    if etag_matches(req_headers, &payload.etag) {
        return Response::from_data(Vec::new())
            .with_status_code(304)
            .with_header(header("ETag", &payload.etag))
            .with_header(header("Cache-Control", cache_control))
            .with_header(header("Vary", "Accept-Encoding"));
    }

    let (body, gzipped) = if is_head {
        (Vec::new(), false)
    } else if accepts_gzip(req_headers) {
        if let Some(gz) = &payload.gzip {
            (gz.as_ref().clone(), true)
        } else {
            (payload.raw.as_ref().clone(), false)
        }
    } else {
        (payload.raw.as_ref().clone(), false)
    };

    let mut resp = Response::from_data(body)
        .with_status_code(200)
        .with_header(header("Content-Type", content_type))
        .with_header(header("Cache-Control", cache_control))
        .with_header(header("ETag", &payload.etag))
        .with_header(header("Vary", "Accept-Encoding"));
    if gzipped {
        resp = resp.with_header(header("Content-Encoding", "gzip"));
    }
    resp
}

fn build_cached_response(
    req_headers: &[Header],
    is_head: bool,
    content_type: &str,
    cache_control: &str,
    raw_bytes: &[u8],
) -> Response<std::io::Cursor<Vec<u8>>> {
    let etag = compute_etag(raw_bytes);
    if etag_matches(req_headers, &etag) {
        return Response::from_data(Vec::new())
            .with_status_code(304)
            .with_header(header("ETag", &etag))
            .with_header(header("Cache-Control", cache_control))
            .with_header(header("Vary", "Accept-Encoding"));
    }

    let (payload, gzipped) = if !is_head
        && raw_bytes.len() >= GZIP_MIN_BYTES
        && accepts_gzip(req_headers)
    {
        match gzip_bytes_with_level(raw_bytes, Compression::fast()) {
            Some(gz) if gz.len() < raw_bytes.len() => (gz, true),
            _ => (raw_bytes.to_vec(), false),
        }
    } else if is_head {
        (Vec::new(), false)
    } else {
        (raw_bytes.to_vec(), false)
    };

    let mut resp = Response::from_data(payload)
        .with_status_code(200)
        .with_header(header("Content-Type", content_type))
        .with_header(header("Cache-Control", cache_control))
        .with_header(header("ETag", &etag))
        .with_header(header("Vary", "Accept-Encoding"));
    if gzipped {
        resp = resp.with_header(header("Content-Encoding", "gzip"));
    }
    resp
}

/// 认证：Authorization Bearer 或 Cookie 里的 token 命中名单即通过，并返回设备快照（同时节流异步刷新 lastSeenAtMs）
fn authenticate(state: &State, headers: &[Header]) -> Option<Device> {
    let token = bearer_token(headers).or_else(|| cookie_value(headers, COOKIE_NAME))?;
    let now = now_ms();
    let mut persist_snapshot: Option<BTreeMap<String, Device>> = None;

    let matched = {
        let mut devices = state.devices.lock().ok()?;
        let found_key = devices.keys().find(|k| ct_eq(k, &token)).cloned()?;
        let dev = devices.get_mut(&found_key)?;
        let need_touch = match dev.last_seen_at_ms {
            Some(prev) => now - prev >= LAST_SEEN_THROTTLE_MS,
            None => true,
        };
        let cloned = dev.clone();
        if need_touch {
            dev.last_seen_at_ms = Some(now);
            persist_snapshot = Some(devices.clone());
        }
        cloned
    };

    if let Some(snapshot) = persist_snapshot {
        if let Some(dir) = state.library_path() {
            std::thread::spawn(move || {
                let _ = save_registry(&dir, &snapshot);
            });
        }
    }
    Some(matched)
}

/// 读取单文件并按 `(len, mtime_ns)` 缓存预计算的 ETag + gzip（零重复磁盘读/压缩）
fn get_cached_file_payload(state: &State, path: &Path) -> Option<CachedPayload> {
    let (len, mtime_ns) = file_meta_stamp(path)?;
    let now = now_ms();
    if let Ok(mut guard) = state.file_cache.lock() {
        if let Some(entry) = guard.get_mut(path) {
            if entry.len == len && entry.mtime_ns == mtime_ns {
                entry.last_access_ms = now;
                return Some(entry.payload.clone());
            }
        }
    }

    let bytes = std::fs::read(path).ok()?;
    let payload = CachedPayload::from_vec(bytes, Compression::fast());

    if let Ok(mut guard) = state.file_cache.lock() {
        if guard.len() >= FILE_CACHE_MAX_ENTRIES && !guard.contains_key(path) {
            let mut order: Vec<(PathBuf, i64)> = guard
                .iter()
                .map(|(k, v)| (k.clone(), v.last_access_ms))
                .collect();
            order.sort_by_key(|(_, ts)| *ts);
            let remove_count = (FILE_CACHE_MAX_ENTRIES / 2).min(order.len());
            for (old_key, _) in order.into_iter().take(remove_count) {
                guard.remove(&old_key);
            }
        }
        guard.insert(
            path.to_path_buf(),
            FileCachedPayload {
                len,
                mtime_ns,
                last_access_ms: now,
                payload: payload.clone(),
            },
        );
    }

    Some(payload)
}

/// 读旁路 JSON 文件（走 `file_cache`）；缺失/非合法 JSON 返回 `"{}"`
fn read_sidecar_cached_string(state: &State, path: &Path) -> String {
    let Some(payload) = get_cached_file_payload(state, path) else {
        return "{}".to_string();
    };
    let Ok(text) = String::from_utf8(payload.raw.as_ref().clone()) else {
        return "{}".to_string();
    };
    if serde_json::from_str::<serde::de::IgnoredAny>(&text).is_ok() {
        text
    } else {
        "{}".to_string()
    }
}

/// 获取资产列表预压缩载荷（走目录指纹缓存）
fn get_assets_index_payload(state: &State, dir: &Path) -> Result<(String, CachedPayload), String> {
    let fp = compute_assets_fingerprint(dir)?;
    if let Ok(guard) = state.assets_cache.lock() {
        if let Some(cached) = guard.as_ref() {
            if cached.dir == dir && cached.fingerprint == fp {
                return Ok((fp, cached.payload.clone()));
            }
        }
    }
    let infos = scan_asset_library_blocking(dir.to_string_lossy().to_string())?;
    let payload = CachedPayload::from_vec(serialize_infos(&infos).into_bytes(), Compression::fast());
    if let Ok(mut guard) = state.assets_cache.lock() {
        *guard = Some(DirCachedPayload {
            dir: dir.to_path_buf(),
            fingerprint: fp.clone(),
            payload: payload.clone(),
        });
    }
    Ok((fp, payload))
}

/// 获取公告列表预压缩载荷（走公告目录指纹缓存）
fn get_announcements_payload(state: &State, dir: &Path) -> Result<CachedPayload, String> {
    let fp = compute_announcements_fingerprint(dir);
    if let Ok(guard) = state.announcements_cache.lock() {
        if let Some(cached) = guard.as_ref() {
            if cached.dir == dir && cached.fingerprint == fp {
                return Ok(cached.payload.clone());
            }
        }
    }
    let infos = crate::announcements::scan_announcements_blocking(dir.to_string_lossy().to_string())?;
    let json = serde_json::to_string(&infos).unwrap_or_else(|_| "[]".to_string());
    let payload = CachedPayload::from_vec(json.into_bytes(), Compression::fast());
    if let Ok(mut guard) = state.announcements_cache.lock() {
        *guard = Some(DirCachedPayload {
            dir: dir.to_path_buf(),
            fingerprint: fp,
            payload: payload.clone(),
        });
    }
    Ok(payload)
}

fn stamp_key(path: &Path) -> String {
    match file_meta_stamp(path) {
        Some((len, mtime)) => format!("{len}:{mtime}"),
        None => "missing".to_string(),
    }
}

/// 获取 `/api/bootstrap` 聚合首屏预压缩载荷（直接复用 `assets_payload.raw`，避免二次解析）
fn get_bootstrap_payload(
    state: &State,
    dir: &Path,
    device: &Device,
) -> Result<CachedPayload, String> {
    let (assets_fp, assets_payload) = get_assets_index_payload(state, dir)?;
    let meta_path = dir.join(ASSET_META_FILE);
    let tags_path = dir.join(ASSET_TAGS_FILE);
    let tag_groups_path = dir.join(TAG_GROUPS_FILE);
    let facet_vocab_path = dir.join(FACET_VOCAB_FILE);
    let facet_values_path = dir.join(FACET_VALUES_FILE);
    let fields_path = dir.join(CUSTOM_FIELDS_FILE);

    let (ws_products, ws_updated_at) = state
        .workspace_products
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| (Vec::new(), 0));
    let allow_lab_writes = state
        .config
        .lock()
        .map(|c| c.allow_lab_writes)
        .unwrap_or(false);

    let combined_fp = format!(
        "{assets_fp}|{}|{}|{}|{}|{}|{}|{ws_updated_at}|{allow_lab_writes}|{}|{}",
        stamp_key(&meta_path),
        stamp_key(&tags_path),
        stamp_key(&tag_groups_path),
        stamp_key(&facet_vocab_path),
        stamp_key(&facet_values_path),
        stamp_key(&fields_path),
        device.name,
        device.created_at_ms,
    );

    if let Ok(guard) = state.bootstrap_cache.lock() {
        if let Some(cached) = guard.as_ref() {
            if cached.dir == dir
                && cached.device_id == device.id
                && cached.fingerprint == combined_fp
            {
                return Ok(cached.payload.clone());
            }
        }
    }

    let device_json = serde_json::to_string(device).unwrap_or_else(|_| "null".to_string());
    let meta_json = read_sidecar_cached_string(state, &meta_path);
    let tags_json = read_sidecar_cached_string(state, &tags_path);
    let tag_groups_json = read_sidecar_cached_string(state, &tag_groups_path);
    let facet_vocab_json = read_sidecar_cached_string(state, &facet_vocab_path);
    let facet_values_json = read_sidecar_cached_string(state, &facet_values_path);
    let field_groups_json = read_sidecar_cached_string(state, &fields_path);
    let ws_products_json = serde_json::to_string(&ws_products).unwrap_or_else(|_| "[]".to_string());

    let mut raw = Vec::with_capacity(
        assets_payload.raw.len()
            + meta_json.len()
            + tags_json.len()
            + tag_groups_json.len()
            + facet_vocab_json.len()
            + facet_values_json.len()
            + field_groups_json.len()
            + ws_products_json.len()
            + 256,
    );
    raw.extend_from_slice(br#"{"authenticated":true,"device":"#);
    raw.extend_from_slice(device_json.as_bytes());
    raw.extend_from_slice(br#","capabilities":{"labWrites":"#);
    raw.extend_from_slice(if allow_lab_writes { b"true" } else { b"false" });
    raw.extend_from_slice(br#"},"assets":"#);
    raw.extend_from_slice(&assets_payload.raw);
    raw.extend_from_slice(br#","meta":"#);
    raw.extend_from_slice(meta_json.as_bytes());
    raw.extend_from_slice(br#","tags":"#);
    raw.extend_from_slice(tags_json.as_bytes());
    raw.extend_from_slice(br#","tagGroups":"#);
    raw.extend_from_slice(tag_groups_json.as_bytes());
    raw.extend_from_slice(br#","facets":{"vocab":"#);
    raw.extend_from_slice(facet_vocab_json.as_bytes());
    raw.extend_from_slice(br#","values":"#);
    raw.extend_from_slice(facet_values_json.as_bytes());
    raw.extend_from_slice(br#"},"fieldGroups":"#);
    raw.extend_from_slice(field_groups_json.as_bytes());
    raw.extend_from_slice(br#","workspace":{"products":"#);
    raw.extend_from_slice(ws_products_json.as_bytes());
    raw.extend_from_slice(br#","updatedAtMs":"#);
    raw.extend_from_slice(ws_updated_at.to_string().as_bytes());
    raw.extend_from_slice(br#"}}"#);

    let payload = CachedPayload::from_vec(raw, Compression::fast());
    if let Ok(mut guard) = state.bootstrap_cache.lock() {
        *guard = Some(BootstrapCachedPayload {
            dir: dir.to_path_buf(),
            device_id: device.id.clone(),
            fingerprint: combined_fp,
            payload: payload.clone(),
        });
    }
    Ok(payload)
}

/// 提供移动端前端静态资源（纯 UI 外壳，绝不含业务数据，预压缩 + ETag 常驻缓存）
fn serve_static_shell(
    req_headers: &[Header],
    is_head: bool,
    rel_path: &str,
) -> Option<Response<std::io::Cursor<Vec<u8>>>> {
    let normalized = if rel_path.is_empty() || rel_path == "/" {
        "index.html"
    } else {
        rel_path.trim_start_matches('/')
    };

    // 防止路径穿越
    if normalized.contains("..") || normalized.contains('\\') {
        return None;
    }

    // 优先尝试外部热覆盖目录（支持 npm run sync:mobile 零 Rust 编译热更新）
    if let Some(override_dir) = resolve_mobile_override_dir() {
        if let Some(resp) = serve_override_static_file(&override_dir, req_headers, is_head, normalized) {
            return Some(resp);
        }
    }

    // 回退到随应用分发的 bundle.resources/mobile-dist 目录（复用相同的防穿越、etag 与预压缩缓存）
    if let Some(bundled_dir) = resolve_bundled_mobile_dir() {
        if let Some(resp) = serve_override_static_file(&bundled_dir, req_headers, is_head, normalized) {
            return Some(resp);
        }
    }

    // 未构建 mobile-dist 时，根路径回退到内建配对引导页
    if normalized == "index.html" {
        return Some(build_cached_response(
            req_headers,
            is_head,
            "text/html; charset=utf-8",
            "no-cache",
            FALLBACK_INDEX_HTML.as_bytes(),
        ));
    }

    None
}

fn handle(state: &Arc<State>, req: &mut tiny_http::Request) -> Response<std::io::Cursor<Vec<u8>>> {
    // 一键关断：从手机视角等同「服务暂停」
    if state.paused.load(Ordering::SeqCst) {
        return err_json(503, "服务已暂停");
    }

    let url = req.url().to_string();
    let path = url.split('?').next().unwrap_or("/").to_string();
    let segments: Vec<String> = path
        .trim_start_matches('/')
        .split('/')
        .map(|s| percent_decode_str(s).decode_utf8_lossy().to_string())
        .collect();
    let seg: Vec<&str> = segments.iter().map(|s| s.as_str()).collect();
    let is_head = req.method() == &Method::Head;

    // ---- 未认证端点 ----
    match (req.method(), seg.as_slice()) {
        (Method::Get | Method::Head, ["api", "health"]) => {
            let n = state.devices.lock().map(|d| d.len()).unwrap_or(0);
            return json_response(
                200,
                serde_json::json!({
                    "ok": true,
                    "deviceCount": n,
                    "hasMobileUi": resolve_mobile_ui_dir().is_some()
                })
                .to_string(),
            );
        }
        (Method::Post, ["api", "pair"]) => return handle_pair(state, req),
        _ => {}
    }

    // ---- 非 `/api/*`：静态 UI 外壳（纯界面代码，零业务数据）----
    if !seg.starts_with(&["api"]) {
        if req.method() != &Method::Get && req.method() != &Method::Head {
            return err_json(405, "只读服务：不提供写端点");
        }
        let rel = path.trim_start_matches('/');
        if let Some(resp) = serve_static_shell(req.headers(), is_head, rel) {
            return resp;
        }
        // SPA 前端路由兜底（不含扩展名的前端路径回退到 index.html）
        if !rel.contains('.') {
            if let Some(resp) = serve_static_shell(req.headers(), is_head, "index.html") {
                return resp;
            }
        }
        return err_json(404, "Not found");
    }

    // ---- 以下 `/api/*` 全部需要认证 ----
    let Some(device) = authenticate(state, req.headers()) else {
        return err_json(401, "未配对或凭证已失效");
    };
    // B 类受控写回（ADR-0007）：仅白名单仿真/设计方案路径允许 PUT/DELETE，A 类主数据始终 405
    if let Some(resp) = handle_lab_write(state, req, seg.as_slice()) {
        return resp;
    }
    if req.method() != &Method::Get && req.method() != &Method::Head {
        return err_json(405, "只读服务：不提供写端点");
    }

    if seg.as_slice() == ["api", "auth", "status"] {
        let allow_lab_writes = state
            .config
            .lock()
            .map(|c| c.allow_lab_writes)
            .unwrap_or(false);
        return json_response(
            200,
            serde_json::json!({
                "authenticated": true,
                "device": device,
                "capabilities": {
                    "labWrites": allow_lab_writes
                }
            })
            .to_string(),
        );
    }

    if seg.as_slice() == ["api", "perf", "ping"] {
        let cache_warm = state
            .assets_cache
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false);
        return json_response(
            200,
            serde_json::json!({
                "ok": true,
                "serverTimeMs": now_ms(),
                "cacheWarm": cache_warm,
            })
            .to_string(),
        );
    }

    if seg.as_slice() == ["api", "workspace"] {
        let (products, updated_at_ms) = state
            .workspace_products
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| (Vec::new(), 0));
        return json_response(
            200,
            serde_json::json!({
                "products": products,
                "updatedAtMs": updated_at_ms,
            })
            .to_string(),
        );
    }

    if seg.as_slice() == ["api", "regulations"] {
        let reg_root = state
            .config
            .lock()
            .ok()
            .and_then(|c| c.regulation_root.clone())
            .filter(|s| !s.trim().is_empty())
            .map(|s| PathBuf::from(s.trim()))
            .or_else(|| {
                state
                    .library_path()
                    .map(|d| d.join(crate::regulations::REGULATION_DIR_NAME))
            });
        let body = match reg_root {
            Some(root_dir) => {
                let sidecar_path = root_dir.join(crate::regulations::SIDECAR_NAME);
                let sidecar_json = read_sidecar_cached_string(state, &sidecar_path);
                if sidecar_json == "{}" {
                    r#"{"configured":true,"sidecar":{"records":[]}}"#.to_string()
                } else {
                    format!(r#"{{"configured":true,"sidecar":{sidecar_json}}}"#)
                }
            }
            None => r#"{"configured":false,"sidecar":{"records":[]}}"#.to_string(),
        };
        return build_cached_response(
            req.headers(),
            is_head,
            "application/json; charset=utf-8",
            "private, no-cache",
            body.as_bytes(),
        );
    }

    let Some(dir) = state.library_path() else {
        return err_json(503, "资产库路径未设置");
    };

    match seg.as_slice() {
        ["api", "bootstrap"] => match get_bootstrap_payload(state, &dir, &device) {
            Ok(payload) => respond_cached_payload(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                &payload,
            ),
            Err(e) => err_json(500, &e),
        },
        ["api", "assets"] => match get_assets_index_payload(state, &dir) {
            Ok((_, payload)) => respond_cached_payload(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                &payload,
            ),
            Err(e) => err_json(500, &e),
        },
        ["api", "assets", "batch"] => {
            let mut seen = HashSet::new();
            let mut files = Vec::new();
            for (k, v) in parse_query_params(&url) {
                if k == "file" && !v.is_empty() && seen.insert(v.clone()) {
                    files.push(v);
                }
            }
            if files.is_empty() || files.len() > MAX_BATCH_ASSET_FILES {
                return err_json(400, "批量请求需提供 1–20 个 file 参数");
            }
            for f in &files {
                if !is_safe_asset_file_name(f) {
                    return err_json(400, "非法文件名");
                }
            }

            let mut out = String::with_capacity(files.len() * 2048);
            out.push_str(r#"{"items":{"#);
            let mut first_item = true;
            let mut missing: Vec<String> = Vec::new();

            for f in files {
                let Some(payload) = get_cached_file_payload(state, &dir.join(&f)) else {
                    missing.push(f);
                    continue;
                };
                let Ok(text) = std::str::from_utf8(&payload.raw) else {
                    missing.push(f);
                    continue;
                };
                if serde_json::from_str::<serde::de::IgnoredAny>(text).is_err() {
                    missing.push(f);
                    continue;
                }
                if !first_item {
                    out.push(',');
                }
                first_item = false;
                let key_json = serde_json::to_string(&f).unwrap_or_else(|_| "\"\"".to_string());
                out.push_str(&key_json);
                out.push(':');
                out.push_str(text);
            }
            out.push_str(r#"},"missing":"#);
            out.push_str(&serde_json::to_string(&missing).unwrap_or_else(|_| "[]".to_string()));
            out.push('}');

            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                out.as_bytes(),
            )
        }
        ["api", "assets", file] => {
            if !is_safe_asset_file_name(file) {
                return err_json(400, "非法文件名");
            }
            match get_cached_file_payload(state, &dir.join(file)) {
                Some(payload) => respond_cached_payload(
                    req.headers(),
                    is_head,
                    "application/json; charset=utf-8",
                    "private, no-cache",
                    &payload,
                ),
                None => err_json(404, "资产不存在"),
            }
        }
        ["api", "assets", file, "history"] => {
            if !is_safe_asset_file_name(file) {
                return err_json(400, "非法文件名");
            }
            let entries = read_asset_history_entries(&dir, file);
            let body = serde_json::to_string(&entries).unwrap_or_else(|_| "[]".to_string());
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "assets", file, "history", snapshot_id] => {
            if !is_safe_asset_file_name(file) || !is_safe_snapshot_id(snapshot_id) {
                return err_json(400, "非法快照标识");
            }
            let Some(rel_path) = find_history_snapshot_rel_path(&dir, file, snapshot_id) else {
                return err_json(404, "历史快照不存在");
            };
            if !is_safe_history_rel_path(&rel_path) {
                return err_json(400, "非法快照路径");
            }
            let full_path = dir.join("_history").join(&rel_path);
            match std::fs::read(full_path) {
                Ok(bytes) => build_cached_response(
                    req.headers(),
                    is_head,
                    "application/json; charset=utf-8",
                    "private, no-cache",
                    &bytes,
                ),
                Err(_) => err_json(404, "历史快照文件不存在"),
            }
        }
        ["api", "field-groups"] => {
            let body = read_sidecar_cached_string(state, &dir.join(CUSTOM_FIELDS_FILE));
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "bid-mappings"] => {
            let body = read_sidecar_cached_string(state, &dir.join(BID_MAPPINGS_FILE));
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "dock-fit", "scenarios"] => {
            let body = read_dock_fit_scenarios_json(&dir);
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "cargo-box", "projects"] => {
            let body = read_cargo_box_projects_json(&dir);
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "adas-scenario", "scenarios"] => {
            let body = read_adas_scenarios_json(&dir);
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "announcements"] => match get_announcements_payload(state, &dir) {
            Ok(payload) => respond_cached_payload(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                &payload,
            ),
            Err(e) => err_json(500, &e),
        },
        ["api", "announcements", "record", file] => {
            if !is_safe_announcement_json(file) {
                return err_json(400, "非法公告文件名");
            }
            match get_cached_file_payload(state, &dir.join("公告PDF").join(file)) {
                Some(payload) => respond_cached_payload(
                    req.headers(),
                    is_head,
                    "application/json; charset=utf-8",
                    "private, no-cache",
                    &payload,
                ),
                None => err_json(404, "公告记录不存在"),
            }
        }
        ["api", "announcements", "pdf", file] => {
            if !is_safe_announcement_pdf(file) {
                return err_json(400, "非法 PDF 文件名");
            }
            match std::fs::read(dir.join("公告PDF").join(file)) {
                Ok(bytes) => {
                    let etag = compute_etag(&bytes);
                    if etag_matches(req.headers(), &etag) {
                        return Response::from_data(Vec::new())
                            .with_status_code(304)
                            .with_header(header("ETag", &etag))
                            .with_header(header("Cache-Control", "private, no-cache"));
                    }
                    let payload = if is_head { Vec::new() } else { bytes };
                    Response::from_data(payload)
                        .with_status_code(200)
                        .with_header(header("Content-Type", "application/pdf"))
                        .with_header(header("Content-Disposition", "inline"))
                        .with_header(header("Cache-Control", "private, no-cache"))
                        .with_header(header("ETag", &etag))
                }
                Err(_) => err_json(404, "公告 PDF 不存在"),
            }
        }
        ["api", "facets"] => {
            let body = serde_json::json!({
                "vocab": parse_sidecar(&read_sidecar(&dir, FACET_VOCAB_FILE)),
                "values": parse_sidecar(&read_sidecar(&dir, FACET_VALUES_FILE)),
            })
            .to_string();
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "tags"] => {
            let body = serde_json::json!({
                "tags": parse_sidecar(&read_sidecar(&dir, ASSET_TAGS_FILE)),
                "tagGroups": parse_sidecar(&read_sidecar(&dir, TAG_GROUPS_FILE)),
            })
            .to_string();
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        ["api", "meta"] => {
            let body = read_sidecar_cached_string(state, &dir.join(ASSET_META_FILE));
            build_cached_response(
                req.headers(),
                is_head,
                "application/json; charset=utf-8",
                "private, no-cache",
                body.as_bytes(),
            )
        }
        _ => err_json(404, "Not found"),
    }
}

/// 旁路文件解析：损坏时回 `{}` 而不是让整个响应失败
fn parse_sidecar(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap_or_else(|_| serde_json::json!({}))
}

fn is_safe_snapshot_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.contains("..")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn is_safe_history_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.starts_with('/') || rel.starts_with('\\') || rel.contains('\\') || rel.contains("..") {
        return false;
    }
    let parts: Vec<&str> = rel.split('/').collect();
    if parts.is_empty() || parts.len() > 2 {
        return false;
    }
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return false;
    }
    parts
        .last()
        .map(|name| name.to_ascii_lowercase().ends_with(".json"))
        .unwrap_or(false)
}

fn read_asset_history_entries(dir: &Path, file_name: &str) -> Vec<serde_json::Value> {
    let index_path = dir.join("_history").join("_index.json");
    let Ok(text) = std::fs::read_to_string(index_path) else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Vec::new();
    };
    parsed
        .get(file_name)
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
}

fn find_history_snapshot_rel_path(dir: &Path, file_name: &str, snapshot_id: &str) -> Option<String> {
    let entries = read_asset_history_entries(dir, file_name);
    for entry in entries {
        let id_match = entry
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s == snapshot_id)
            .unwrap_or(false);
        if id_match {
            if let Some(rel) = entry.get("relativePath").and_then(|v| v.as_str()) {
                return Some(rel.to_string());
            }
        }
    }
    None
}

fn serialize_infos(infos: &[AssetFileInfo]) -> String {
    serde_json::to_string(infos).unwrap_or_else(|_| "[]".to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairRequest {
    code: String,
    #[serde(default)]
    name: Option<String>,
}

/// 配对：一次性配对码 → 长期 token（写入 Cookie）
fn handle_pair(state: &Arc<State>, req: &mut tiny_http::Request) -> Response<std::io::Cursor<Vec<u8>>> {
    let now = now_ms();
    if !allow_pair_attempt(state, now) {
        return err_json(429, "尝试过于频繁，请 1 分钟后再试");
    }

    // 限制请求体 ≤ 4 KB，防大包 OOM
    let mut raw = Vec::new();
    let read_res = req
        .as_reader()
        .take(MAX_PAIR_BODY_BYTES + 1)
        .read_to_end(&mut raw);
    if read_res.is_err() {
        return err_json(400, "请求体不可读");
    }
    if raw.len() as u64 > MAX_PAIR_BODY_BYTES {
        return err_json(413, "请求体过大");
    }
    let Ok(body) = String::from_utf8(raw) else {
        return err_json(400, "请求体编码错误");
    };
    let Ok(parsed) = serde_json::from_str::<PairRequest>(&body) else {
        return err_json(400, "请求体格式错误");
    };

    let Some(dir) = state.library_path() else {
        return err_json(503, "资产库路径未设置");
    };

    // 校验一次性配对码，并立即作废（无论成功与否，避免爆破）
    let ok = {
        let Ok(mut slot) = state.pairing.lock() else {
            return err_json(500, "内部状态不可用");
        };
        let verdict = match slot.as_ref() {
            Some(p) if p.expires_at_ms > now => ct_eq(&p.code, &normalize_pairing_code(&parsed.code)),
            _ => false,
        };
        *slot = None;
        verdict
    };
    if !ok {
        return err_json(401, "配对码无效或已过期");
    }

    let Ok(token) = random_token() else {
        return err_json(500, "token 生成失败");
    };
    let clean_name = parsed
        .name
        .map(|s| s.trim().chars().take(48).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "手机".to_string());

    let device = Device {
        id: token[..12].to_string(),
        name: clean_name,
        created_at_ms: now,
        last_seen_at_ms: Some(now),
    };

    let mut devices = match state.devices.lock() {
        Ok(d) => d,
        Err(_) => return err_json(500, "内部状态不可用"),
    };
    devices.insert(token.clone(), device.clone());
    if let Err(e) = save_registry(&dir, &devices) {
        return err_json(500, &e);
    }
    drop(devices);

    notify_status_changed();

    // 经中继转发时自动收窄 Cookie Path 到 `/c/<token>`，避免跨实例泄露；
    // 仅当可信头标明为 `http` 明文中继时省略 `Secure`，HTTPS/隧道场景严格保留 `Secure`。
    let cookie_path = sanitize_cookie_path(header_value(req.headers(), RELAY_PREFIX_HEADER));
    let secure_attr = if should_set_secure_cookie(req.headers()) { "; Secure" } else { "" };
    let cookie = format!(
        "{COOKIE_NAME}={token}; Path={cookie_path}; HttpOnly{secure_attr}; SameSite=Lax; Max-Age={COOKIE_MAX_AGE_SEC}"
    );
    Response::from_string(serde_json::json!({ "ok": true, "device": device }).to_string())
        .with_status_code(200)
        .with_header(header("Content-Type", "application/json; charset=utf-8"))
        .with_header(header("Cache-Control", "no-store"))
        .with_header(header("Set-Cookie", &cookie))
}

// ============================================================
// 服务生命周期（多线程并发）
// ============================================================

/// 启动服务：**只绑 127.0.0.1**（局域网不可见），返回实际端口。
/// 优先尝试指定端口（>0）；端口被占用时自动回退系统分配端口（0）。
fn start_server(state: Arc<State>, preferred_port: u16) -> Result<u16, String> {
    let server = match Server::http(("127.0.0.1", preferred_port)) {
        Ok(s) => s,
        Err(_) if preferred_port != 0 => Server::http(("127.0.0.1", 0))
            .map_err(|e| format!("监听 127.0.0.1 失败: {e}"))?,
        Err(e) => return Err(format!("监听 127.0.0.1:{preferred_port} 失败: {e}")),
    };
    let actual = match server.server_addr() {
        tiny_http::ListenAddr::IP(addr) => addr.port(),
        #[allow(unreachable_patterns)]
        _ => preferred_port,
    };

    let server = Arc::new(server);
    for idx in 0..HTTP_WORKERS {
        let srv = Arc::clone(&server);
        let st = Arc::clone(&state);
        std::thread::Builder::new()
            .name(format!("mobile-http-{idx}"))
            .spawn(move || {
                while let Ok(mut req) = srv.recv() {
                    let resp = handle(&st, &mut req);
                    let _ = req.respond(resp);
                }
            })
            .map_err(|e| format!("启动服务线程失败: {e}"))?;
    }

    Ok(actual)
}

// ============================================================
// Tauri 命令
// ============================================================

/// 读取移动端构建标识（`version.json` → `v{version} · {buildId}`），优先读外部热覆盖目录，未命中再读 bundle 资源目录
fn embedded_mobile_ui_version() -> Option<String> {
    let parse_version = |bytes: &[u8]| -> Option<String> {
        let val: serde_json::Value = serde_json::from_slice(bytes).ok()?;
        let version = val.get("version").and_then(|v| v.as_str())?.trim();
        let build_id = val.get("buildId").and_then(|v| v.as_str())?.trim();
        if version.is_empty() || build_id.is_empty() {
            return None;
        }
        Some(format!("v{version} · {build_id}"))
    };
    if let Some(override_dir) = resolve_mobile_override_dir() {
        if let Ok(bytes) = std::fs::read(override_dir.join("version.json")) {
            if let Some(v) = parse_version(&bytes) {
                return Some(v);
            }
        }
    }
    let bundled_dir = resolve_bundled_mobile_dir()?;
    let bytes = std::fs::read(bundled_dir.join("version.json")).ok()?;
    parse_version(&bytes)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub preferred_port: u16,
    /// 一键关断开关的状态（true = 已暂停，手机会看到离线页）
    pub paused: bool,
    pub auto_start: bool,
    /// 是否允许远程受控保存 B 类设计与仿真方案（ADR-0007）
    pub allow_lab_writes: bool,
    pub device_count: usize,
    /// 已配对设备列表（不含明文 token），按配对时间倒序
    pub devices: Vec<Device>,
    /// 当前生效的对外公网地址（中继启用时为中继地址，否则为手动地址）
    pub public_url: Option<String>,
    /// 手动配置的外部隧道地址（供高级折叠区回显）
    pub manual_public_url: Option<String>,
    /// 内嵌移动端静态构建标识（供桌面端与手机端逐字核对版本）
    pub mobile_ui_version: Option<String>,
    /// 自建中继状态（未配置时 configured=false）
    pub relay: crate::mobile_relay::RelayStatus,
}

fn global_state() -> Arc<State> {
    GLOBAL
        .get_or_init(|| Arc::new(State::new(None)))
        .clone()
}

/// 资产库目录（中继配置要跟着资产库走，同 `_mobile_devices.json`）
pub(crate) fn current_library_path() -> Option<PathBuf> {
    global_state().library_path()
}

/// 界面已知资产库目录时先告诉后端（服务可能还没启动，配置与设备名单要先能读出来）
pub(crate) fn remember_library_path(dir: &Path) {
    let state = global_state();
    let changed = {
        let Ok(mut g) = state.library.lock() else {
            return;
        };
        if g.as_deref() == Some(dir) {
            false
        } else {
            *g = Some(dir.to_path_buf());
            true
        }
    };
    if changed {
        if let Ok(mut devices) = state.devices.lock() {
            *devices = load_registry(dir);
        }
        let cfg = load_config(dir);
        state.paused.store(cfg.paused, Ordering::SeqCst);
        if let Ok(mut c) = state.config.lock() {
            *c = cfg;
        }
        if let Ok(mut cache) = state.assets_cache.lock() {
            *cache = None;
        }
        if let Ok(mut cache) = state.announcements_cache.lock() {
            *cache = None;
        }
        if let Ok(mut cache) = state.file_cache.lock() {
            cache.clear();
        }
        if let Ok(mut cache) = state.bootstrap_cache.lock() {
            *cache = None;
        }
    }
    crate::background::record_last_library_path(dir);
}

/// 供托盘/菜单栏与关闭拦截使用的轻量状态快照（各自短持锁，避免锁嵌套）
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MobileTraySnapshot {
    pub running: bool,
    pub paused: bool,
    pub port: Option<u16>,
    pub relay_enabled: bool,
    pub relay_state: String,
    pub device_count: usize,
    pub public_url: Option<String>,
}

pub fn tray_snapshot() -> MobileTraySnapshot {
    let port = running_port();
    let state = global_state();
    let paused = state.paused.load(Ordering::SeqCst);
    let device_count = state.devices.lock().map(|d| d.len()).unwrap_or(0);
    let relay = crate::mobile_relay::status();
    let public_url = effective_public_url(&state);
    MobileTraySnapshot {
        running: port.is_some(),
        paused,
        port,
        relay_enabled: relay.enabled,
        relay_state: relay.state,
        device_count,
        public_url,
    }
}

/// 后台静默启动时按上次资产库配置判定是否自动拉起手机只读服务与中继
pub async fn auto_start_if_eligible(dir: PathBuf) {
    if !dir.is_dir() {
        return;
    }
    remember_library_path(&dir);
    crate::mobile_relay::ensure_loaded(&dir);
    let cfg = load_config(&dir);
    let devices = load_registry(&dir);
    let relay = crate::mobile_relay::status();
    if effective_auto_start(&cfg, relay.enabled, devices.len()) {
        let _ = start_mobile_server(dir.to_string_lossy().to_string()).await;
    }
}

/// 服务端口（中继 agent 转发用）
pub(crate) fn running_port() -> Option<u16> {
    running_port_slot().lock().ok().and_then(|g| *g)
}

/// 配对链接实际使用的公网地址：中继启用时以中继为准，否则用手填地址
fn effective_public_url(state: &State) -> Option<String> {
    crate::mobile_relay::public_url().or_else(|| {
        state
            .config
            .lock()
            .ok()
            .and_then(|c| c.public_url.clone())
    })
}

fn sorted_devices(state: &State) -> Vec<Device> {
    let mut list: Vec<Device> = state
        .devices
        .lock()
        .map(|d| d.values().cloned().collect())
        .unwrap_or_default();
    list.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    list
}

fn persist_current_config(state: &State) -> Result<(), String> {
    let Some(dir) = state.library_path() else {
        return Ok(());
    };
    let cfg = state
        .config
        .lock()
        .map_err(|_| "内部状态不可用".to_string())?
        .clone();
    save_config(&dir, &cfg)
}

/// 启动只读服务（幂等：已启动则返回既有端口）。`libraryPath` 为资产库目录。
#[tauri::command]
pub async fn start_mobile_server(library_path: String) -> Result<u16, String> {
    let dir = PathBuf::from(&library_path);
    remember_library_path(&dir);
    let state = global_state();

    {
        let slot = running_port_slot();
        if let Ok(g) = slot.lock() {
            if let Some(p) = *g {
                // 已在运行：确保中继也按最新磁盘配置处于连接状态
                crate::mobile_relay::load_and_start(&dir, p);
                notify_status_changed();
                return Ok(p);
            }
        }
    }

    // 名单与配置以磁盘为准（可能被别的会话/进程改过）
    if let Ok(mut devices) = state.devices.lock() {
        *devices = load_registry(&dir);
    }
    let preferred_port = {
        let mut cfg = load_config(&dir);
        state.paused.store(cfg.paused, Ordering::SeqCst);
        let p = cfg.preferred_port;
        // 首次手动启动服务且从未显式关闭自启时，默认记住自启偏好，减少下次重启重复操作
        let should_persist = !cfg.auto_start_explicit && !cfg.auto_start;
        if should_persist {
            cfg.auto_start = true;
            let _ = save_config(&dir, &cfg);
        }
        if let Ok(mut c) = state.config.lock() {
            *c = cfg;
        }
        p
    };

    let port = start_server(state.clone(), preferred_port)?;
    if let Ok(mut g) = running_port_slot().lock() {
        *g = Some(port);
    }
    // 后台预热资产索引与预压缩缓存，使首个手机请求即命中热缓存
    {
        let state_warm = state.clone();
        let dir_warm = dir.clone();
        let _ = std::thread::Builder::new()
            .name("mobile-cache-warm".to_string())
            .spawn(move || {
                let _ = get_assets_index_payload(&state_warm, &dir_warm);
            });
    }
    // 中继配置跟着资产库走；启用中就自动连上（幂等，重复启动只重连）
    crate::mobile_relay::load_and_start(&dir, port);
    notify_status_changed();
    Ok(port)
}

/// 设置隧道对外的公开地址（持久化到 `_mobile_config.json`，重启不丢失）
#[tauri::command]
pub async fn set_mobile_public_url(url: Option<String>) -> Result<(), String> {
    let state = global_state();
    let cleaned = url.and_then(|u| {
        let t = u.trim().trim_end_matches('/').to_string();
        if t.is_empty() { None } else { Some(t) }
    });
    if let Ok(mut c) = state.config.lock() {
        c.public_url = cleaned;
    }
    persist_current_config(&state)?;
    notify_status_changed();
    Ok(())
}

/// 设置启动应用时自动启动手机查看服务
#[tauri::command]
pub async fn set_mobile_auto_start(auto_start: bool) -> Result<(), String> {
    let state = global_state();
    if let Ok(mut c) = state.config.lock() {
        c.auto_start = auto_start;
        c.auto_start_explicit = true;
    }
    persist_current_config(&state)?;
    notify_status_changed();
    Ok(())
}

/// 设置首选本机回环端口（下次启动生效；默认 17890）
#[tauri::command]
pub async fn set_mobile_preferred_port(port: u16) -> Result<(), String> {
    if port != 0 && port < 1024 {
        return Err("端口需在 1024–65535 之间（或 0 表示随机）".to_string());
    }
    let state = global_state();
    if let Ok(mut c) = state.config.lock() {
        c.preferred_port = port;
    }
    persist_current_config(&state)?;
    notify_status_changed();
    Ok(())
}

/// 一键关断 / 恢复（关断时所有端点 503；服务进程仍在，只是不响应）
#[tauri::command]
pub async fn set_mobile_server_enabled(enabled: bool) -> Result<(), String> {
    let state = global_state();
    let paused = !enabled;
    state.paused.store(paused, Ordering::SeqCst);
    if let Ok(mut c) = state.config.lock() {
        c.paused = paused;
    }
    persist_current_config(&state)?;
    notify_status_changed();
    Ok(())
}

/// 切换是否允许远程受控保存 B 类设计与仿真方案（ADR-0007；A 类主数据始终只读）
#[tauri::command]
pub async fn set_mobile_allow_lab_writes(enabled: bool) -> Result<(), String> {
    let state = global_state();
    if let Ok(mut c) = state.config.lock() {
        c.allow_lab_writes = enabled;
    }
    persist_current_config(&state)?;
    notify_status_changed();
    Ok(())
}

/// 服务状态（供界面显示「正在对手机开放」指示与设备清单）
#[tauri::command]
pub async fn mobile_server_status(library_path: Option<String>) -> Result<MobileStatus, String> {
    if let Some(raw) = library_path.as_deref() {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let dir = PathBuf::from(trimmed);
            remember_library_path(&dir);
            crate::mobile_relay::ensure_loaded(&dir);
        }
    }
    let state = global_state();
    let port = running_port_slot().lock().ok().and_then(|g| *g);
    let cfg = state
        .config
        .lock()
        .map(|c| c.clone())
        .unwrap_or_default();
    let devices = sorted_devices(&state);
    let relay = crate::mobile_relay::status();
    let auto_start = effective_auto_start(&cfg, relay.enabled, devices.len());
    Ok(MobileStatus {
        running: port.is_some(),
        port,
        preferred_port: cfg.preferred_port,
        paused: state.paused.load(Ordering::SeqCst),
        auto_start,
        allow_lab_writes: cfg.allow_lab_writes,
        device_count: devices.len(),
        devices,
        public_url: effective_public_url(&state),
        manual_public_url: cfg.public_url,
        mobile_ui_version: embedded_mobile_ui_version(),
        relay,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingCodeInfo {
    pub code: String,
    pub expires_in_sec: i64,
    pub expires_at_ms: i64,
    /// 配对链接（含公开地址时）；未设置公开地址则只有码
    pub pair_url: Option<String>,
}

/// 生成一次性配对码（有效期 10 分钟；被使用或再次生成即作废）
#[tauri::command]
pub async fn create_mobile_pairing_code() -> Result<PairingCodeInfo, String> {
    let state = global_state();
    let code = random_token()?[..8].to_ascii_uppercase();
    let expires = now_ms() + PAIRING_CODE_TTL_MS;
    if let Ok(mut g) = state.pairing.lock() {
        *g = Some(PairingCode { code: code.clone(), expires_at_ms: expires });
    } else {
        return Err("内部状态不可用".to_string());
    }
    let public_url = effective_public_url(&state);
    Ok(PairingCodeInfo {
        pair_url: public_url.map(|u| format!("{u}/?pair={code}")),
        code,
        expires_in_sec: PAIRING_CODE_TTL_MS / 1000,
        expires_at_ms: expires,
    })
}

/// 撤销单台已配对设备（按设备 id）
#[tauri::command]
pub async fn revoke_mobile_device(device_id: String) -> Result<bool, String> {
    let state = global_state();
    let Some(dir) = state.library_path() else {
        return Err("资产库路径未设置".to_string());
    };
    let mut devices = state.devices.lock().map_err(|_| "内部状态不可用".to_string())?;
    let target_key = devices
        .iter()
        .find(|(_, d)| d.id == device_id)
        .map(|(k, _)| k.clone());
    let Some(key) = target_key else {
        return Ok(false);
    };
    devices.remove(&key);
    save_registry(&dir, &devices)?;
    drop(devices);
    notify_status_changed();
    Ok(true)
}

/// 同步桌面端只读上下文（法规库根目录 + 当前工作集车型列表），供手机端只读查阅
#[tauri::command]
pub async fn sync_mobile_desktop_context(
    regulation_root: Option<String>,
    workspace_products: Option<Vec<String>>,
) -> Result<(), String> {
    let state = global_state();
    let mut cfg_changed = false;
    if let Some(raw_root) = regulation_root {
        let cleaned = {
            let t = raw_root.trim().to_string();
            if t.is_empty() { None } else { Some(t) }
        };
        if let Ok(mut cfg) = state.config.lock() {
            if cfg.regulation_root != cleaned {
                cfg.regulation_root = cleaned;
                cfg_changed = true;
            }
        }
    }
    if cfg_changed {
        let _ = persist_current_config(&state);
    }
    if let Some(products) = workspace_products {
        if let Ok(mut ws) = state.workspace_products.lock() {
            *ws = (products, now_ms());
        }
    }
    Ok(())
}

/// 作废全部已配对设备（§8.1 的补救手段：换码而不必逐设备处理）
#[tauri::command]
pub async fn revoke_all_mobile_devices() -> Result<usize, String> {
    let state = global_state();
    let Some(dir) = state.library_path() else {
        return Err("资产库路径未设置".to_string());
    };
    let mut devices = state.devices.lock().map_err(|_| "内部状态不可用".to_string())?;
    let n = devices.len();
    devices.clear();
    save_registry(&dir, &devices)?;
    drop(devices);
    notify_status_changed();
    Ok(n)
}

// ============================================================
// 测试
// ============================================================

/// 测试专用：用真实 State 起一个只读服务并预置配对码（端口由系统分配）
#[cfg(test)]
pub(crate) fn spawn_test_server_with_pairing(library: Option<PathBuf>, code: &str) -> u16 {
    let state = Arc::new(State::new(library));
    *state.pairing.lock().unwrap() = Some(PairingCode {
        code: normalize_pairing_code(code),
        expires_at_ms: now_ms() + 60_000,
    });
    start_server(state, 0).expect("测试服务应能启动")
}

/// 测试专用：登记服务端口（中继 agent 从中取转发目标）
#[cfg(test)]
pub(crate) fn set_running_port_for_test(port: u16) {
    if let Ok(mut g) = running_port_slot().lock() {
        *g = Some(port);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use std::net::TcpStream;

    fn temp_dir(tag: &str) -> PathBuf {
        let mut buf = [0u8; 8];
        getrandom::getrandom(&mut buf).unwrap();
        let dir = std::env::temp_dir().join(format!(
            "vp-mobile-test-{tag}-{}",
            URL_SAFE_NO_PAD.encode(buf)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_asset(dir: &Path, name: &str, product: &str) {
        let doc = serde_json::json!({
            "version": "1.0",
            "productName": product,
            "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": "2026-01-02T00:00:00.000Z",
            "parameters": [
                {"id": "1", "group": "基本", "name": "车辆型号", "value": "T-100"},
                {"id": "2", "group": "基本", "name": "整车生产企业", "value": "示例汽车"}
            ]
        });
        std::fs::write(dir.join(name), doc.to_string()).unwrap();
    }

    /// 裸 TCP 发一个 HTTP 请求，返回 (状态码, 响应头原文, 原始响应体字节)
    fn raw_http_bytes(port: u16, request: &str) -> (u16, String, Vec<u8>) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(request.as_bytes()).unwrap();
        let mut buf = Vec::new();
        stream.read_to_end(&mut buf).unwrap();
        let split = buf.windows(4).position(|w| w == b"\r\n\r\n");
        let (head_bytes, body) = match split {
            Some(idx) => (&buf[..idx], buf[idx + 4..].to_vec()),
            None => (buf.as_slice(), Vec::new()),
        };
        let head = String::from_utf8_lossy(head_bytes).to_string();
        let code = head
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|c| c.parse::<u16>().ok())
            .unwrap_or(0);
        (code, head, body)
    }

    fn raw_http(port: u16, request: &str) -> (u16, String, String) {
        let (code, head, body) = raw_http_bytes(port, request);
        (code, head, String::from_utf8_lossy(&body).to_string())
    }

    fn get(port: u16, path: &str, token: Option<&str>) -> (u16, String, String) {
        let cookie = token
            .map(|t| format!("Cookie: {COOKIE_NAME}={t}\r\n"))
            .unwrap_or_default();
        raw_http(
            port,
            &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{cookie}Connection: close\r\n\r\n"),
        )
    }

    fn post_with_headers(port: u16, path: &str, extra_headers: &str, body: &str) -> (u16, String, String) {
        raw_http(
            port,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n\
                 {extra_headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            ),
        )
    }

    fn post(port: u16, path: &str, body: &str) -> (u16, String, String) {
        post_with_headers(port, path, "", body)
    }

    fn header_from_head(head: &str, name: &str) -> Option<String> {
        let lower = format!("{}:", name.to_ascii_lowercase());
        head.lines()
            .find(|l| l.to_ascii_lowercase().starts_with(&lower))
            .and_then(|l| l.split_once(':'))
            .map(|(_, v)| v.trim().to_string())
    }

    /// 取响应头里的 Set-Cookie token 值
    fn token_from_set_cookie(head: &str) -> Option<String> {
        head.lines()
            .find(|l| l.to_ascii_lowercase().starts_with("set-cookie:"))
            .and_then(|l| l.split_once(&format!("{COOKIE_NAME}=")))
            .map(|(_, rest)| rest.split(';').next().unwrap().to_string())
    }

    // ---- 纯函数 ----

    #[test]
    fn token_length_and_uniqueness() {
        let a = random_token().unwrap();
        let b = random_token().unwrap();
        assert_ne!(a, b, "两次生成的 token 不应相同");
        assert_eq!(a.len(), 43, "32 字节 base64url 无填充 = 43 字符");
    }

    #[test]
    fn constant_time_eq_matches_normal_eq() {
        assert!(ct_eq("abc", "abc"));
        assert!(!ct_eq("abc", "abd"));
        assert!(!ct_eq("abc", "ab"));
        assert!(!ct_eq("", "a"));
        assert!(ct_eq("", ""));
    }

    #[test]
    fn asset_file_name_whitelist() {
        assert!(is_safe_asset_file_name("某车型.json"));
        assert!(!is_safe_asset_file_name("_asset_tags.json"), "下划线前缀是旁路文件");
        assert!(!is_safe_asset_file_name("custom_enums.json"), "custom_ 前缀是旁路文件");
        assert!(!is_safe_asset_file_name("../etc/passwd"), "路径穿越");
        assert!(!is_safe_asset_file_name("..%2Fsecret.json"));
        assert!(!is_safe_asset_file_name("sub/dir/a.json"), "不得含目录分隔");
        assert!(!is_safe_asset_file_name("a\\b.json"));
        assert!(!is_safe_asset_file_name("notes.txt"), "非 .json");
        assert!(!is_safe_asset_file_name(""));
    }

    #[test]
    fn pairing_code_normalization() {
        assert_eq!(normalize_pairing_code("  ab12cd34\n"), "AB12CD34");
    }

    #[test]
    fn effective_auto_start_defaults_on_when_relay_or_device_ready() {
        // 全新空白库：不自动启动
        let fresh = MobileConfig::default();
        assert!(!effective_auto_start(&fresh, false, 0));

        // 启用了中继或已有已配对设备，且用户未显式关闭：自动启动
        assert!(effective_auto_start(&fresh, true, 0));
        assert!(effective_auto_start(&fresh, false, 1));

        // 用户显式关闭了自启开关：即便已配置中继与设备也不再自动启动
        let explicit_off = MobileConfig {
            auto_start: false,
            auto_start_explicit: true,
            ..MobileConfig::default()
        };
        assert!(!effective_auto_start(&explicit_off, true, 3));
    }

    #[test]
    fn sanitize_cookie_path_narrows_valid_relay_prefix_only() {
        assert_eq!(sanitize_cookie_path(Some("/c/abcDEF_-123")), "/c/abcDEF_-123");
        assert_eq!(sanitize_cookie_path(Some("/c/abc/")), "/c/abc");
        assert_eq!(sanitize_cookie_path(Some("/other")), "/");
        assert_eq!(sanitize_cookie_path(Some("/c/abc; Secure")), "/");
        assert_eq!(sanitize_cookie_path(None), "/");
    }

    #[test]
    fn should_set_secure_cookie_respects_relay_scheme_header() {
        let none: Vec<Header> = vec![];
        assert!(should_set_secure_cookie(&none));

        let https = vec![Header::from_bytes(RELAY_SCHEME_HEADER.as_bytes(), b"https").unwrap()];
        assert!(should_set_secure_cookie(&https));

        let http_lower = vec![Header::from_bytes(RELAY_SCHEME_HEADER.as_bytes(), b"http").unwrap()];
        assert!(!should_set_secure_cookie(&http_lower));

        let http_upper = vec![Header::from_bytes(RELAY_SCHEME_HEADER.as_bytes(), b"HTTP").unwrap()];
        assert!(!should_set_secure_cookie(&http_upper));

        let other = vec![Header::from_bytes(RELAY_SCHEME_HEADER.as_bytes(), b"ftp").unwrap()];
        assert!(should_set_secure_cookie(&other));
    }

    #[test]
    fn cookie_parsing_picks_named_key() {
        let headers = vec![
            Header::from_bytes(&b"Accept"[..], &b"*/*"[..]).unwrap(),
            Header::from_bytes(&b"Cookie"[..], &b"other=1; vp_device=TOK; extra=2"[..]).unwrap(),
        ];
        assert_eq!(cookie_value(&headers, COOKIE_NAME).as_deref(), Some("TOK"));
        assert_eq!(cookie_value(&headers, "missing"), None);
    }

    #[test]
    fn registry_and_config_round_trip() {
        let dir = temp_dir("registry-cfg");
        let mut devices = BTreeMap::new();
        devices.insert(
            "tok".to_string(),
            Device {
                id: "id1".into(),
                name: "iPhone".into(),
                created_at_ms: 123,
                last_seen_at_ms: Some(456),
            },
        );
        save_registry(&dir, &devices).unwrap();
        let loaded = load_registry(&dir);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded["tok"].name, "iPhone");
        assert_eq!(loaded["tok"].last_seen_at_ms, Some(456));
        assert!(!is_asset_data_file(DEVICES_FILE));
        assert!(!is_asset_data_file(CONFIG_FILE));

        let cfg = MobileConfig {
            preferred_port: 18888,
            public_url: Some("https://vp.example.com".into()),
            auto_start: true,
            auto_start_explicit: true,
            paused: false,
            allow_lab_writes: false,
            regulation_root: Some("/tmp/regs".into()),
        };
        save_config(&dir, &cfg).unwrap();
        let loaded_cfg = load_config(&dir);
        assert_eq!(loaded_cfg.preferred_port, 18888);
        assert_eq!(loaded_cfg.public_url.as_deref(), Some("https://vp.example.com"));
        assert!(loaded_cfg.auto_start);
        assert!(!loaded_cfg.allow_lab_writes);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn sidecar_missing_returns_empty_object() {
        let dir = temp_dir("sidecar");
        assert_eq!(read_sidecar(&dir, ASSET_TAGS_FILE), "{}");
        assert_eq!(parse_sidecar("not json"), serde_json::json!({}));
        std::fs::remove_dir_all(&dir).ok();
    }

    // ---- 端到端（真起服务 + 裸 TCP）----

    #[test]
    fn server_serves_only_after_pairing() {
        let dir = temp_dir("e2e");
        write_asset(&dir, "车A.json", "车 A");
        std::fs::write(
            dir.join(ASSET_TAGS_FILE),
            serde_json::json!({"车A.json": ["关键车型"]}).to_string(),
        )
        .unwrap();
        std::fs::write(
            dir.join(ASSET_META_FILE),
            serde_json::json!({"车A.json": {"status": "superseded"}}).to_string(),
        )
        .unwrap();

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 未配对：所有数据端点必须 401
        for path in ["/api/assets", "/api/auth/status", "/api/facets", "/api/tags", "/api/meta"] {
            let (code, _, _) = get(port, path, None);
            assert_eq!(code, 401, "{path} 无 token 必须被拒");
        }

        // 伪造 token：401
        let (code, _, _) = get(port, "/api/assets", Some("forged-token"));
        assert_eq!(code, 401, "伪造 token 必须被拒");

        // 根路径下发纯 UI 壳（200 OK，不含任何敏感车型数据）
        let (code, _, body) = get(port, "/?pair=DEMO", None);
        assert_eq!(code, 200);
        assert!(!body.contains("车 A"), "静态外壳绝不得泄露资产数据");
        assert!(!body.contains("T-100"), "静态外壳绝不得泄露参数数据");

        // health 无需认证
        let (code, _, body) = get(port, "/api/health", None);
        assert_eq!(code, 200);
        assert!(body.contains("\"ok\":true"));

        // 错误配对码：401
        let (code, _, _) = post(port, "/api/pair", r#"{"code":"WRONGCOD"}"#);
        assert_eq!(code, 401, "错误配对码必须被拒");

        // 正确配对码 → 200 + Set-Cookie（含中继前缀头时收窄 Path，HTTPS/缺省协议头保留 Secure）
        let info = {
            let code = "ABCD1234";
            *state.pairing.lock().unwrap() =
                Some(PairingCode { code: code.to_string(), expires_at_ms: now_ms() + 60_000 });
            code
        };
        let (code, head, _) = post_with_headers(
            port,
            "/api/pair",
            &format!("{RELAY_PREFIX_HEADER}: /c/myRelayToken123\r\n{RELAY_SCHEME_HEADER}: https\r\n"),
            &format!(r#"{{"code":"{info}","name":"测试 iPhone"}}"#),
        );
        assert_eq!(code, 200, "正确配对码应成功");
        let token = token_from_set_cookie(&head).expect("响应应带 Set-Cookie");
        assert!(head.contains("HttpOnly"), "cookie 必须是 HttpOnly");
        assert!(head.contains("Secure"));
        assert!(
            head.contains("Path=/c/myRelayToken123"),
            "经中继配对时 Cookie Path 应被收窄，实际: {head}"
        );

        // 明文 HTTP 中继配对 → 200 + Set-Cookie（保留 HttpOnly/SameSite/Path，省略 Secure）
        let http_code = "HTTP5678";
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: http_code.to_string(), expires_at_ms: now_ms() + 60_000 });
        let (code, http_head, _) = post_with_headers(
            port,
            "/api/pair",
            &format!("{RELAY_PREFIX_HEADER}: /c/httpRelayTok\r\n{RELAY_SCHEME_HEADER}: http\r\n"),
            &format!(r#"{{"code":"{http_code}","name":"HTTP 手机"}}"#),
        );
        assert_eq!(code, 200, "HTTP 中继配对码应成功");
        let http_token = token_from_set_cookie(&http_head).expect("HTTP 配对响应应带 Set-Cookie");
        assert!(http_head.contains("HttpOnly"), "cookie 必须是 HttpOnly");
        assert!(http_head.contains("SameSite=Lax"));
        assert!(http_head.contains("Path=/c/httpRelayTok"), "实际: {http_head}");
        assert!(!http_head.contains("Secure"), "HTTP 中继不得带 Secure，实际: {http_head}");
        let (auth_code, _, _) = get(port, "/api/auth/status", Some(&http_token));
        assert_eq!(auth_code, 200, "HTTP 配对换得的 token 应可正常鉴权");

        // 配对码是一次性的：同一码再用必须失败
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: info.to_string(), expires_at_ms: now_ms() + 60_000 });
        let (code, _, _) = post(port, "/api/pair", &format!(r#"{{"code":"{info}"}}"#));
        assert_eq!(code, 200);
        let (code, _, _) = post(port, "/api/pair", &format!(r#"{{"code":"{info}"}}"#));
        assert_eq!(code, 401, "配对码用过即废");

        // 持 token：五端点全部 200
        for path in ["/api/auth/status", "/api/assets", "/api/facets", "/api/tags", "/api/meta"] {
            let (code, _, _) = get(port, path, Some(&token));
            assert_eq!(code, 200, "{path} 应可读");
        }

        // assets 返回的是元信息（含 productName），不含 parameters
        let (_, head, body) = get(port, "/api/assets", Some(&token));
        assert!(body.contains("\"productName\":\"车 A\""));
        assert!(
            body.contains("\"updatedAt\":\"2026-01-02T00:00:00.000Z\""),
            "updatedAt 必须从 camelCase 的 updatedAt 正确反序列化"
        );
        assert!(!body.contains("\"parameters\""), "列表端点不得下发参数内容");

        // ETag / 304 协商
        let etag = header_from_head(&head, "ETag").expect("响应应含 ETag");
        let (code304, _, body304) = raw_http(
            port,
            &format!(
                "GET /api/assets HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: {COOKIE_NAME}={token}\r\n\
                 If-None-Match: {etag}\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(code304, 304, "命中 ETag 应返回 304");
        assert!(body304.is_empty(), "304 响应体必须为空");

        // 磁盘新增资产后缓存自动失效，返回新数据
        write_asset(&dir, "车B.json", "车 B 新入库");
        let (code_new, head_new, body_new) = get(port, "/api/assets", Some(&token));
        assert_eq!(code_new, 200);
        assert!(body_new.contains("车 B 新入库"), "资产新增后缓存必须自动失效");
        assert_ne!(header_from_head(&head_new, "ETag").unwrap(), etag);

        // 单资产全文（百分号编码）
        let encoded = percent_encoding::utf8_percent_encode(
            "车A.json",
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let (code, _, body) = get(port, &format!("/api/assets/{encoded}"), Some(&token));
        assert_eq!(code, 200, "百分号编码的非 ASCII 文件名应可读");
        assert!(body.contains("\"parameters\""));
        assert!(body.contains("T-100"));

        // 路径穿越被拒
        for bad in [
            "/api/assets/..%2F_asset_tags.json",
            "/api/assets/../secret.json",
            "/api/assets/_asset_meta.json",
            "/api/assets/custom_enums.json",
            "/api/assets/_mobile_config.json",
        ] {
            let (code, _, _) = get(port, bad, Some(&token));
            assert!(
                code == 400 || code == 404,
                "{bad} 必须被拒（实际 {code}）"
            );
        }

        // 写端点不存在：未认证 401，带 token 必须 405
        let (code, _, _) = post(port, "/api/assets", "{}");
        assert_eq!(code, 401, "未认证的写请求应先被拒");
        let cookie = format!("Cookie: {COOKIE_NAME}={token}\r\n");
        for method in ["POST", "PUT", "PATCH", "DELETE"] {
            let (code, _, _) = raw_http(
                port,
                &format!(
                    "{method} /api/assets HTTP/1.1\r\nHost: 127.0.0.1\r\n{cookie}\
                     Content-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
                ),
            );
            assert_eq!(code, 405, "{method} 必须 405（只读服务）");
        }

        // 一键关断 → 503
        state.paused.store(true, Ordering::SeqCst);
        let (code, _, _) = get(port, "/api/assets", Some(&token));
        assert_eq!(code, 503, "关断后应返回 503");
        let (code, _, _) = get(port, "/api/health", None);
        assert_eq!(code, 503, "关断对 health 也生效");
        state.paused.store(false, Ordering::SeqCst);

        // 恢复后可用
        let (code, _, _) = get(port, "/api/assets", Some(&token));
        assert_eq!(code, 200);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn gzip_compression_works_for_large_payloads() {
        let dir = temp_dir("gzip");
        // 生成超过 512 字节的资产文件
        let mut params = Vec::new();
        for i in 0..40 {
            params.push(serde_json::json!({
                "id": i.to_string(),
                "group": "整车基本参数",
                "name": format!("测试参数字段_{i}"),
                "value": format!("数值示例内容_{i}_重复文本提高压缩率")
            }));
        }
        let doc = serde_json::json!({
            "version": "1.0",
            "productName": "压缩测试车",
            "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": "2026-01-02T00:00:00.000Z",
            "parameters": params
        });
        std::fs::write(dir.join("big.json"), doc.to_string()).unwrap();

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "GZIP0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (_, head, _) = post(port, "/api/pair", r#"{"code":"GZIP0001"}"#);
        let token = token_from_set_cookie(&head).unwrap();

        let (code, resp_head, gz_bytes) = raw_http_bytes(
            port,
            &format!(
                "GET /api/assets/big.json HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Cookie: {COOKIE_NAME}={token}\r\nAccept-Encoding: gzip, deflate\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(code, 200);
        assert_eq!(header_from_head(&resp_head, "Content-Encoding").as_deref(), Some("gzip"));
        let mut dec = GzDecoder::new(gz_bytes.as_slice());
        let mut decoded = String::new();
        dec.read_to_string(&mut decoded).expect("应是合法 gzip 流");
        assert!(decoded.contains("压缩测试车"));
        assert!(gz_bytes.len() < decoded.len() / 2, "gzip 应显著减小体积");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn pair_rejects_oversized_body_and_rate_limits() {
        let dir = temp_dir("pair-guard");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 超过 4 KB 的请求体 → 413
        let huge = format!(r#"{{"code":"12345678","name":"{}"}}"#, "x".repeat(5000));
        let (code, _, _) = post(port, "/api/pair", &huge);
        assert_eq!(code, 413, "超过 4 KB 必须返回 413");

        // 连续尝试触发限流 → 429
        let mut hit_429 = false;
        for _ in 0..15 {
            let (c, _, _) = post(port, "/api/pair", r#"{"code":"BADCODE1"}"#);
            if c == 429 {
                hit_429 = true;
                break;
            }
        }
        assert!(hit_429, "高频错误尝试应触发 429 限流");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn pairing_survives_process_restart() {
        let dir = temp_dir("persist");
        write_asset(&dir, "车B.json", "车 B");

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "PAIR0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (code, head, _) = post(port, "/api/pair", r#"{"code":"PAIR0001"}"#);
        assert_eq!(code, 200);
        let token = token_from_set_cookie(&head).unwrap();

        // 模拟重启：新 State 从磁盘读名单 → 同一 token 仍然可用
        let restarted = Arc::new(State::new(Some(dir.clone())));
        let port2 = start_server(restarted.clone(), 0).unwrap();
        let (code, _, _) = get(port2, "/api/assets", Some(&token));
        assert_eq!(code, 200, "重启后旧 token 仍应有效");

        // 补证：若名单为空则同一 token 无效
        let empty_dir = temp_dir("persist-empty");
        let blank = Arc::new(State::new(Some(empty_dir.clone())));
        let port3 = start_server(blank.clone(), 0).unwrap();
        let (code, _, _) = get(port3, "/api/assets", Some(&token));
        assert_eq!(code, 401, "名单里没有该 token 时必须拒绝");

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&empty_dir).ok();
    }

    #[test]
    fn v21_readonly_knowledge_and_perf_endpoints() {
        let dir = temp_dir("v21");
        let reg_dir = temp_dir("v21-regs");
        write_asset(&dir, "车A.json", "车 A");

        // 准备核心字段组
        std::fs::write(
            dir.join(CUSTOM_FIELDS_FILE),
            serde_json::json!({
                "groups": [
                    {"id": "bid", "name": "投标核对字段", "fields": ["车辆型号", "整车生产企业"]}
                ]
            })
            .to_string(),
        )
        .unwrap();

        // 准备公告记录与 PDF
        let ann_dir = dir.join("公告PDF");
        std::fs::create_dir_all(&ann_dir).unwrap();
        std::fs::write(
            ann_dir.join("ZQC10001_第388批.json"),
            serde_json::json!({
                "announceNo": "ZQC10001",
                "batch": "第388批",
                "vehicleName": "车 A",
                "pdfFile": "ZQC10001_第388批.pdf",
                "parameters": [{"name": "总质量", "value": "3495"}]
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(ann_dir.join("ZQC10001_第388批.pdf"), b"%PDF-1.4\n%mock\n").unwrap();

        // 准备法规库 sidecar
        std::fs::write(
            reg_dir.join(crate::regulations::SIDECAR_NAME),
            serde_json::json!({
                "version": "1.0",
                "records": [
                    {
                        "standardNo": "GB 1589",
                        "year": "2016",
                        "title": "汽车、挂车及汽车列车外廓尺寸、轴荷及质量限值",
                        "level": "强制性国标",
                        "status": "现行"
                    }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let state = Arc::new(State::new(Some(dir.clone())));
        state.config.lock().unwrap().regulation_root =
            Some(reg_dir.to_string_lossy().to_string());
        *state.workspace_products.lock().unwrap() = (vec!["车 A".to_string()], now_ms());

        let port = start_server(state.clone(), 0).unwrap();
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "V2100001".into(), expires_at_ms: now_ms() + 60_000 });
        let (code, head, _) = post(port, "/api/pair", r#"{"code":"V2100001"}"#);
        assert_eq!(code, 200);
        let token = token_from_set_cookie(&head).unwrap();

        // 未认证一律 401
        for p in [
            "/api/perf/ping",
            "/api/workspace",
            "/api/field-groups",
            "/api/announcements",
            "/api/regulations",
        ] {
            let (c, _, _) = get(port, p, None);
            assert_eq!(c, 401, "{p} 未认证必须 401");
        }

        // perf/ping
        let (c, _, b) = get(port, "/api/perf/ping", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("\"ok\":true"));

        // workspace
        let (c, _, b) = get(port, "/api/workspace", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("车 A"));

        // field-groups
        let (c, _, b) = get(port, "/api/field-groups", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("投标核对字段"));

        // announcements + record + pdf
        let (c, _, b) = get(port, "/api/announcements", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("ZQC10001"));

        let enc_json = percent_encoding::utf8_percent_encode(
            "ZQC10001_第388批.json",
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let (c, _, b) = get(port, &format!("/api/announcements/record/{enc_json}"), Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("3495"));

        let enc_pdf = percent_encoding::utf8_percent_encode(
            "ZQC10001_第388批.pdf",
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let (c, head_pdf, body_pdf) =
            get(port, &format!("/api/announcements/pdf/{enc_pdf}"), Some(&token));
        assert_eq!(c, 200);
        assert!(head_pdf.to_ascii_lowercase().contains("application/pdf"));
        assert!(body_pdf.starts_with("%PDF-1.4"));

        // 公告路径穿越必须被拒
        for bad in [
            "/api/announcements/record/..%2FcarA.json",
            "/api/announcements/pdf/..%2Fsecret.pdf",
            "/api/announcements/pdf/not_pdf.txt",
        ] {
            let (c, _, _) = get(port, bad, Some(&token));
            assert!(c == 400 || c == 404, "{bad} 必须被拒，实际 {c}");
        }

        // regulations
        let (c, _, b) = get(port, "/api/regulations", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("GB 1589"));

        // 新端点同样严格只读 405
        let cookie = format!("Cookie: {COOKIE_NAME}={token}\r\n");
        let (c, _, _) = raw_http(
            port,
            &format!(
                "POST /api/regulations HTTP/1.1\r\nHost: 127.0.0.1\r\n{cookie}\
                 Content-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
        assert_eq!(c, 405, "法规端点必须只读 405");

        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&reg_dir).ok();
    }

    #[test]
    fn regulations_endpoint_falls_back_to_unified_subdir() {
        let dir = temp_dir("v21-reg-unified");
        let reg_dir = dir.join(crate::regulations::REGULATION_DIR_NAME);
        std::fs::create_dir_all(&reg_dir).unwrap();
        std::fs::write(
            reg_dir.join(crate::regulations::SIDECAR_NAME),
            serde_json::json!({
                "records": [
                    { "standardNo": "GB 44495", "year": "2024", "title": "信息安全", "status": "现行" }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let state = Arc::new(State::new(Some(dir.clone())));
        // 未显式配置 regulation_root，应自动回退读取 {library_path}/法规标准/_regulations.json
        assert!(state.config.lock().unwrap().regulation_root.is_none());
        let port = start_server(state.clone(), 0).unwrap();
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "UNIF0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"UNIF0001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        let (c, _, b) = get(port, "/api/regulations", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("GB 44495"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn history_endpoints_are_read_only_authenticated_and_traversal_safe() {
        let dir = temp_dir("v22-history");
        std::fs::write(
            dir.join("carA.json"),
            r#"{"productName":"Car A","parameters":[{"name":"电量","value":"50"}]}"#,
        )
        .unwrap();
        let snap_dir = dir.join("_history").join("carA_dir");
        std::fs::create_dir_all(&snap_dir).unwrap();
        std::fs::write(
            snap_dir.join("20261122T100000_000.json"),
            r#"{"productName":"Car A","parameters":[{"name":"电量","value":"42"}]}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("_history").join("_index.json"),
            serde_json::json!({
                "carA.json": [
                    {
                        "id": "20261122T100000_000",
                        "relativePath": "carA_dir/20261122T100000_000.json",
                        "capturedAt": "2026-11-22T10:00:00.000Z",
                        "originalUpdatedAt": "2026-11-20T08:00:00.000Z",
                        "source": "batch-import",
                        "note": "全量导入更新"
                    },
                    {
                        "id": "bad_traversal",
                        "relativePath": "../carA.json",
                        "capturedAt": "2026-11-22T09:00:00.000Z",
                        "originalUpdatedAt": null,
                        "source": "batch-import"
                    }
                ]
            })
            .to_string(),
        )
        .unwrap();

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 1. 未认证一律 401
        let (c, _, _) = get(port, "/api/assets/carA.json/history", None);
        assert_eq!(c, 401);
        let (c, _, _) = get(port, "/api/assets/carA.json/history/20261122T100000_000", None);
        assert_eq!(c, 401);

        // 配对
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "HIST0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"HIST0001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 2. 正常读取时间线与快照
        let (c, _, b) = get(port, "/api/assets/carA.json/history", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("20261122T100000_000"));
        assert!(b.contains("全量导入更新"));

        let (c, _, b) = get(
            port,
            "/api/assets/carA.json/history/20261122T100000_000",
            Some(&token),
        );
        assert_eq!(c, 200);
        assert!(b.contains("\"value\":\"42\""));

        // 3. 路径穿越与非法 ID 拦截
        let (c, _, _) = get(
            port,
            "/api/assets/carA.json/history/bad_traversal",
            Some(&token),
        );
        assert_eq!(c, 400);
        let (c, _, _) = get(
            port,
            "/api/assets/carA.json/history/..%2F_index.json",
            Some(&token),
        );
        assert_eq!(c, 400);

        // 4. 严守只读：POST 必须 405
        let cookie = format!("Cookie: {COOKIE_NAME}={token}\r\n");
        let (c, _, _) = raw_http(
            port,
            &format!(
                "POST /api/assets/carA.json/history HTTP/1.1\r\nHost: 127.0.0.1\r\n{cookie}\
                 Content-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
        assert_eq!(c, 405);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn bearer_auth_and_bid_mappings_are_strictly_read_only() {
        let dir = temp_dir("bearer-bid");
        write_asset(&dir, "车A.json", "车 A");

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 1. 未认证访问 /api/bid-mappings 必须 401
        let (c, _, _) = get(port, "/api/bid-mappings", None);
        assert_eq!(c, 401);

        // 配对获取每设备 token
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "MCP00001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"MCP00001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 2. Bearer 鉴权访问 /api/assets 与 /api/auth/status
        let (c, _, b) = raw_http(
            port,
            &format!(
                "GET /api/auth/status HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Authorization: Bearer {token}\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(c, 200);
        assert!(b.contains("\"authenticated\":true"));

        // 3. 错误 Bearer token 必须 401
        let (c, _, _) = raw_http(
            port,
            "GET /api/bid-mappings HTTP/1.1\r\nHost: 127.0.0.1\r\n\
             Authorization: Bearer wrong-token\r\nConnection: close\r\n\r\n",
        );
        assert_eq!(c, 401);

        // 4. 缺失 custom_bid_field_mappings.json 时返回 "{}"
        let (c, _, b) = raw_http(
            port,
            &format!(
                "GET /api/bid-mappings HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Authorization: Bearer {token}\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(c, 200);
        assert_eq!(b, "{}");

        // 5. 写入 custom_bid_field_mappings.json 后可读出内容
        std::fs::write(
            dir.join(BID_MAPPINGS_FILE),
            serde_json::json!({
                "schemes": [{ "id": "s1", "name": "招标方案", "rules": [] }]
            })
            .to_string(),
        )
        .unwrap();
        let (c, _, b) = raw_http(
            port,
            &format!(
                "GET /api/bid-mappings HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Authorization: bearer {token}\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(c, 200);
        assert!(b.contains("招标方案"));

        // 6. ADR-0004 红线：即使携带有效 Bearer token，POST 也必须 405
        let (c, _, _) = raw_http(
            port,
            &format!(
                "POST /api/bid-mappings HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Authorization: Bearer {token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
        assert_eq!(c, 405);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn dock_fit_scenarios_readonly_endpoint() {
        let dir = temp_dir("dock-fit-readonly");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 1. 未认证 GET → 401
        let (c, _, _) = get(port, "/api/dock-fit/scenarios", None);
        assert_eq!(c, 401);

        // 2. 配对拿 token
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "DOCK0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"DOCK0001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 3. ADR-0004 红线：POST → 405
        let (c, _, _) = raw_http(
            port,
            &format!(
                "POST /api/dock-fit/scenarios HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Cookie: {COOKIE_NAME}={token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
        assert_eq!(c, 405);

        // 4. 目录不存在时返回空数组
        let (c, _, b) = get(port, "/api/dock-fit/scenarios", Some(&token));
        assert_eq!(c, 200);
        assert_eq!(b, "[]");

        // 5. 写入 2 个合法场景 + 1 个隐藏 .tmp + 1 个损坏 JSON + 1 个非 json 文件
        let df_dir = dir.join(DOCK_FIT_DIR);
        std::fs::create_dir_all(&df_dir).unwrap();
        std::fs::write(
            df_dir.join("old.json"),
            serde_json::json!({
                "schemaVersion": 1,
                "id": "sc-old",
                "name": "旧月台",
                "updatedAt": "2026-12-20T10:00:00.000Z"
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            df_dir.join("new.json"),
            serde_json::json!({
                "schemaVersion": 1,
                "id": "sc-new",
                "name": "新月台",
                "updatedAt": "2026-12-27T10:00:00.000Z"
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            df_dir.join(".sc-new.tmp.json"),
            serde_json::json!({
                "schemaVersion": 1,
                "id": "sc-tmp",
                "updatedAt": "2026-12-28T10:00:00.000Z"
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(df_dir.join("broken.json"), "{ not valid").unwrap();
        std::fs::write(df_dir.join("readme.txt"), "ignore me").unwrap();

        let (c, _, b) = get(port, "/api/dock-fit/scenarios", Some(&token));
        assert_eq!(c, 200);
        let arr: Vec<serde_json::Value> = serde_json::from_str(&b).unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["id"], "sc-new");
        assert_eq!(arr[1]["id"], "sc-old");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cargo_box_projects_readonly_endpoint() {
        let dir = temp_dir("cargo-box-readonly");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 1. 未认证 GET → 401
        let (c, _, _) = get(port, "/api/cargo-box/projects", None);
        assert_eq!(c, 401);

        // 2. 配对拿 token
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "CARGO001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"CARGO001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 3. ADR-0004 红线：POST → 405
        let (c, _, _) = raw_http(
            port,
            &format!(
                "POST /api/cargo-box/projects HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Cookie: {COOKIE_NAME}={token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
        assert_eq!(c, 405);

        // 4. 目录不存在时返回空集合
        let (c, _, b) = get(port, "/api/cargo-box/projects", Some(&token));
        assert_eq!(c, 200);
        let v: serde_json::Value = serde_json::from_str(&b).unwrap();
        assert_eq!(v["projects"].as_array().unwrap().len(), 0);
        assert_eq!(v["schemes"].as_array().unwrap().len(), 0);

        // 5. 写入 1 个项目 + 1 个合法方案 + 1 个隐藏临时文件
        let p_dir = dir.join(CARGO_BOX_DIR).join("proj-a");
        let s_dir = p_dir.join("schemes");
        std::fs::create_dir_all(&s_dir).unwrap();
        std::fs::write(
            p_dir.join("project.json"),
            serde_json::json!({
                "schemaVersion": 1,
                "id": "proj-a",
                "name": "项目 A",
                "updatedAt": "2026-12-29T10:00:00.000Z"
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            s_dir.join("s1.json"),
            serde_json::json!({
                "schemaVersion": 1,
                "id": "s1",
                "projectId": "proj-a",
                "name": "双小飞翼方案",
                "updatedAt": "2026-12-29T11:00:00.000Z"
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(s_dir.join(".tmp.json"), r#"{"schemaVersion":1,"id":"tmp"}"#).unwrap();

        let (c, _, b) = get(port, "/api/cargo-box/projects", Some(&token));
        assert_eq!(c, 200);
        let v: serde_json::Value = serde_json::from_str(&b).unwrap();
        assert_eq!(v["projects"].as_array().unwrap().len(), 1);
        assert_eq!(v["schemes"].as_array().unwrap().len(), 1);
        assert_eq!(v["schemes"][0]["id"], "s1");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn adas_scenarios_readonly_endpoint() {
        let dir = temp_dir("adas-readonly");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 1. 未认证 GET → 401
        let (c, _, _) = get(port, "/api/adas-scenario/scenarios", None);
        assert_eq!(c, 401);

        // 2. 配对拿 token
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "ADAS0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"ADAS0001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 3. ADR-0004 红线：POST → 405
        let (c, _, _) = raw_http(
            port,
            &format!(
                "POST /api/adas-scenario/scenarios HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Cookie: {COOKIE_NAME}={token}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            ),
        );
        assert_eq!(c, 405);

        // 4. 目录不存在时返回空数组
        let (c, _, b) = get(port, "/api/adas-scenario/scenarios", Some(&token));
        assert_eq!(c, 200);
        assert_eq!(b, "[]");

        // 5. 写入 2 个合法自定义场景 + 临时目录 + preset 目录 + 损坏 JSON
        let root = dir.join(ADAS_SCENARIOS_DIR);
        let write_scene = |sub: &str, body: &str| {
            let p = root.join(sub);
            std::fs::create_dir_all(&p).unwrap();
            std::fs::write(p.join("scene.json"), body).unwrap();
        };
        write_scene(
            "custom-a",
            &serde_json::json!({ "id": "custom-a", "title": "窄路会车 A" }).to_string(),
        );
        write_scene(
            "custom-b",
            &serde_json::json!({ "id": "custom-b", "title": "环岛切入 B" }).to_string(),
        );
        write_scene(
            ".tmp.1234",
            &serde_json::json!({ "id": "tmp-x", "title": "临时" }).to_string(),
        );
        write_scene(
            "preset-demo",
            &serde_json::json!({ "id": "preset-demo", "title": "预设忽略" }).to_string(),
        );
        write_scene("broken", "{ invalid json");

        let (c, _, b) = get(port, "/api/adas-scenario/scenarios", Some(&token));
        assert_eq!(c, 200);
        let arr: Vec<serde_json::Value> = serde_json::from_str(&b).unwrap();
        assert_eq!(arr.len(), 2);
        let ids: Vec<&str> = arr.iter().filter_map(|v| v["id"].as_str()).collect();
        assert!(ids.contains(&"custom-a"));
        assert!(ids.contains(&"custom-b"));

        std::fs::remove_dir_all(&dir).ok();
    }

    fn send_with_method(
        port: u16,
        method: &str,
        path: &str,
        token: &str,
        extra_headers: &str,
        body: &str,
    ) -> (u16, String, String) {
        raw_http(
            port,
            &format!(
                "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\
                 Cookie: {COOKIE_NAME}={token}\r\n\
                 Content-Type: application/json\r\n\
                 {extra_headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            ),
        )
    }

    #[test]
    fn dock_fit_controlled_write_conflict_and_soft_delete() {
        let dir = temp_dir("dock-fit-write");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "DOCKW001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"DOCKW001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        let body1 = serde_json::json!({
            "schemaVersion": 1,
            "id": "sc-1",
            "name": "测试月台 A",
            "updatedAt": "2026-12-29T10:00:00.000Z"
        })
        .to_string();
        let csrf = format!("{CLIENT_CSRF_HEADER}: 1\r\n");

        // 新建成功
        let (c, _, _) = send_with_method(port, "PUT", "/api/dock-fit/scenarios/sc-1", &token, &csrf, &body1);
        assert_eq!(c, 200);
        let (c, _, b) = get(port, "/api/dock-fit/scenarios", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("测试月台 A"));

        // 乐观锁冲突 → 409，不覆盖磁盘
        let body_stale = serde_json::json!({
            "schemaVersion": 1,
            "id": "sc-1",
            "name": "过期覆盖",
            "updatedAt": "2026-12-29T11:00:00.000Z"
        })
        .to_string();
        let stale_hdr = format!("{csrf}{EXPECTED_UPDATED_AT_HEADER}: 2026-12-29T09:00:00.000Z\r\n");
        let (c, _, b) = send_with_method(port, "PUT", "/api/dock-fit/scenarios/sc-1", &token, &stale_hdr, &body_stale);
        assert_eq!(c, 409);
        assert!(b.contains("CONFLICT"));
        let (_, _, b_after) = get(port, "/api/dock-fit/scenarios", Some(&token));
        assert!(b_after.contains("测试月台 A"));
        assert!(!b_after.contains("过期覆盖"));

        // 匹配 updatedAt → 200 更新成功
        let ok_hdr = format!("{csrf}{EXPECTED_UPDATED_AT_HEADER}: 2026-12-29T10:00:00.000Z\r\n");
        let body2 = serde_json::json!({
            "schemaVersion": 1,
            "id": "sc-1",
            "name": "测试月台 A-v2",
            "updatedAt": "2026-12-29T12:00:00.000Z"
        })
        .to_string();
        let (c, _, _) = send_with_method(port, "PUT", "/api/dock-fit/scenarios/sc-1", &token, &ok_hdr, &body2);
        assert_eq!(c, 200);

        // 软删除 → 移入 .trash/ 并从 GET 列表移除
        let (c, _, b) = send_with_method(port, "DELETE", "/api/dock-fit/scenarios/sc-1", &token, &csrf, "");
        assert_eq!(c, 200);
        assert!(b.contains("\"deleted\":true"));
        let (_, _, b_list) = get(port, "/api/dock-fit/scenarios", Some(&token));
        assert_eq!(b_list, "[]");
        assert!(dir.join(DOCK_FIT_DIR).join(".trash").is_dir());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cargo_box_controlled_write_and_soft_delete() {
        let dir = temp_dir("cargo-box-write");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "CARGOW01".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"CARGOW01"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();
        let csrf = format!("{CLIENT_CSRF_HEADER}: 1\r\n");

        let proj = serde_json::json!({
            "schemaVersion": 1,
            "id": "proj-1",
            "name": "货箱项目 1",
            "updatedAt": "2026-12-29T10:00:00.000Z"
        })
        .to_string();
        let scheme = serde_json::json!({
            "schemaVersion": 1,
            "id": "sch-1",
            "projectId": "proj-1",
            "name": "双飞翼方案",
            "updatedAt": "2026-12-29T10:05:00.000Z"
        })
        .to_string();

        let (c, _, _) = send_with_method(port, "PUT", "/api/cargo-box/projects/proj-1", &token, &csrf, &proj);
        assert_eq!(c, 200);
        let (c, _, _) = send_with_method(port, "PUT", "/api/cargo-box/projects/proj-1/schemes/sch-1", &token, &csrf, &scheme);
        assert_eq!(c, 200);

        let (c, _, b) = get(port, "/api/cargo-box/projects", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("货箱项目 1"));
        assert!(b.contains("双飞翼方案"));

        let (c, _, _) = send_with_method(port, "DELETE", "/api/cargo-box/projects/proj-1/schemes/sch-1", &token, &csrf, "");
        assert_eq!(c, 200);
        assert!(dir.join(CARGO_BOX_DIR).join(".trash").is_dir());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn adas_scenario_controlled_write_rejects_preset_and_traversal() {
        let dir = temp_dir("adas-write");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "ADASW001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"ADASW001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();
        let csrf = format!("{CLIENT_CSRF_HEADER}: 1\r\n");

        let body = serde_json::json!({ "id": "custom-1", "title": "远程智驾场景" }).to_string();
        let (c, _, _) = send_with_method(port, "PUT", "/api/adas-scenario/scenarios/custom-1", &token, &csrf, &body);
        assert_eq!(c, 200);
        let (c, _, b) = get(port, "/api/adas-scenario/scenarios", Some(&token));
        assert_eq!(c, 200);
        assert!(b.contains("远程智驾场景"));

        // 内置预设只读
        let (c, _, _) = send_with_method(port, "PUT", "/api/adas-scenario/scenarios/preset-demo", &token, &csrf, &body);
        assert_eq!(c, 400);

        // 软删场景目录
        let (c, _, _) = send_with_method(port, "DELETE", "/api/adas-scenario/scenarios/custom-1", &token, &csrf, "");
        assert_eq!(c, 200);
        let (_, _, b) = get(port, "/api/adas-scenario/scenarios", Some(&token));
        assert_eq!(b, "[]");
        assert!(dir.join(ADAS_SCENARIOS_DIR).join(".trash").is_dir());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn lab_writes_enforce_csrf_toggle_and_aclass_readonly() {
        let dir = temp_dir("lab-write-guards");
        write_asset(&dir, "车A.json", "车 A");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "GUARD001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"GUARD001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();
        let csrf = format!("{CLIENT_CSRF_HEADER}: 1\r\n");

        let body = serde_json::json!({ "schemaVersion": 1, "id": "s1", "name": "月台" }).to_string();

        // 缺少 CSRF 自定义头 → 403
        let (c, _, _) = send_with_method(port, "PUT", "/api/dock-fit/scenarios/s1", &token, "", &body);
        assert_eq!(c, 403);

        // 关闭桌面开关 → 403，且 /api/auth/status capabilities.labWrites == false
        state.config.lock().unwrap().allow_lab_writes = false;
        let (c, _, auth_body) = get(port, "/api/auth/status", Some(&token));
        assert_eq!(c, 200);
        assert!(auth_body.contains("\"labWrites\":false"));
        let (c, _, _) = send_with_method(port, "PUT", "/api/dock-fit/scenarios/s1", &token, &csrf, &body);
        assert_eq!(c, 403);

        // 重新打开后，A 类主数据仍一律 405
        state.config.lock().unwrap().allow_lab_writes = true;
        for (method, path) in [
            ("PUT", "/api/assets"),
            ("DELETE", "/api/assets"),
            ("PUT", "/api/tags"),
            ("DELETE", "/api/meta"),
            ("POST", "/api/dock-fit/scenarios"),
            ("POST", "/api/cargo-box/projects"),
        ] {
            let (c, _, _) = send_with_method(port, method, path, &token, &csrf, "{}");
            assert_eq!(c, 405, "{method} {path} 必须始终 405");
        }

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn bootstrap_endpoint_aggregates_all_readonly_data_and_supports_etag_gzip() {
        let dir = temp_dir("bootstrap");
        write_asset(&dir, "车A.json", "车 A");
        write_asset(&dir, "车B.json", "车 B");
        std::fs::write(dir.join(ASSET_META_FILE), r#"{"车A.json":{"status":"active"}}"#).unwrap();
        std::fs::write(dir.join(ASSET_TAGS_FILE), r#"{"车A.json":["主力"]}"#).unwrap();
        std::fs::write(dir.join(CUSTOM_FIELDS_FILE), r#"{"groups":[{"id":"g1","name":"核心","fields":["车辆型号"]}]}"#).unwrap();

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();

        // 未认证 401
        let (c, _, _) = get(port, "/api/bootstrap", None);
        assert_eq!(c, 401);

        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "BOOT0001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"BOOT0001","name":"测试机"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 非 GET 必须 405
        let (c, _, _) = send_with_method(port, "POST", "/api/bootstrap", &token, "", "{}");
        assert_eq!(c, 405);

        // 正常拉取（gzip）
        let (c, h, raw_body) = raw_http_bytes(
            port,
            &format!(
                "GET /api/bootstrap HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: {COOKIE_NAME}={token}\r\nAccept-Encoding: gzip\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(c, 200);
        let etag = header_from_head(&h, "ETag").expect("应返回 ETag");
        let is_gz = header_from_head(&h, "Content-Encoding").as_deref() == Some("gzip");
        let json_text = if is_gz {
            let mut dec = GzDecoder::new(raw_body.as_slice());
            let mut s = String::new();
            dec.read_to_string(&mut s).unwrap();
            s
        } else {
            String::from_utf8(raw_body).unwrap()
        };
        let parsed: serde_json::Value = serde_json::from_str(&json_text).unwrap();
        assert_eq!(parsed["authenticated"], true);
        assert_eq!(parsed["device"]["name"], "测试机");
        assert_eq!(parsed["assets"].as_array().map(|a| a.len()), Some(2));
        assert_eq!(parsed["tags"]["车A.json"][0], "主力");
        assert_eq!(parsed["meta"]["车A.json"]["status"], "active");
        assert_eq!(parsed["fieldGroups"]["groups"][0]["id"], "g1");

        // ETag 304 复用
        let (c304, _, body304) = raw_http_bytes(
            port,
            &format!(
                "GET /api/bootstrap HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: {COOKIE_NAME}={token}\r\nIf-None-Match: {etag}\r\nConnection: close\r\n\r\n"
            ),
        );
        assert_eq!(c304, 304);
        assert!(body304.is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn assets_batch_endpoint_returns_multiple_items_and_guards_traversal() {
        let dir = temp_dir("batch");
        write_asset(&dir, "车A.json", "车 A");
        write_asset(&dir, "车B.json", "车 B");

        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "BATCH001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"BATCH001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        // 非 GET 必须 405
        let (c, _, _) = send_with_method(port, "PUT", "/api/assets/batch?file=%E8%BDA.json", &token, "", "{}");
        assert_eq!(c, 405);

        // 正常多车合并 + missing
        let path = "/api/assets/batch?file=%E8%BD%A6A.json&file=%E8%BD%A6B.json&file=%E4%B8%8D%E5%AD%98%E5%9C%A8.json&file=%E8%BD%A6A.json";
        let (c, _, body) = get(port, path, Some(&token));
        assert_eq!(c, 200, "实际响应: {body}");
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["items"]["车A.json"]["productName"], "车 A");
        assert_eq!(parsed["items"]["车B.json"]["productName"], "车 B");
        assert_eq!(parsed["missing"], serde_json::json!(["不存在.json"]));

        // 路径穿越必须 400
        let (c, _, _) = get(port, "/api/assets/batch?file=..%2Fsecret.json", Some(&token));
        assert_eq!(c, 400);

        // 空参数必须 400
        let (c, _, _) = get(port, "/api/assets/batch", Some(&token));
        assert_eq!(c, 400);

        // 超过 20 个必须 400
        let too_many = (0..21)
            .map(|i| format!("file=c{i}.json"))
            .collect::<Vec<_>>()
            .join("&");
        let (c, _, _) = get(port, &format!("/api/assets/batch?{too_many}"), Some(&token));
        assert_eq!(c, 400);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn file_cache_invalidates_on_disk_update() {
        let dir = temp_dir("file-cache");
        write_asset(&dir, "车A.json", "旧版本车A");
        let state = Arc::new(State::new(Some(dir.clone())));
        let port = start_server(state.clone(), 0).unwrap();
        *state.pairing.lock().unwrap() =
            Some(PairingCode { code: "CACHE001".into(), expires_at_ms: now_ms() + 60_000 });
        let (c, h, _) = post(port, "/api/pair", r#"{"code":"CACHE001"}"#);
        assert_eq!(c, 200);
        let token = token_from_set_cookie(&h).unwrap();

        let (c, _, b1) = get(port, "/api/assets/%E8%BD%A6A.json", Some(&token));
        assert_eq!(c, 200);
        assert!(b1.contains("旧版本车A"));

        // 改写文件内容（长度不同保证同毫秒文件系统也失效）
        write_asset(&dir, "车A.json", "全新升级版本车A-2026");
        let (c, _, b2) = get(port, "/api/assets/%E8%BD%A6A.json", Some(&token));
        assert_eq!(c, 200);
        assert!(b2.contains("全新升级版本车A-2026"));

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn mobile_override_dir_serves_updated_files_and_blocks_traversal() {
        let root = temp_dir("mobile-override-parent");
        let dist = root.join("override");
        std::fs::create_dir_all(dist.join("assets")).unwrap();
        std::fs::write(dist.join("index.html"), "<html>v1-override</html>").unwrap();
        std::fs::write(root.join("secret.txt"), "top-secret").unwrap();

        let headers = Vec::new();
        let resp1 = serve_override_static_file(&dist, &headers, false, "index.html").expect("应命中覆盖文件");
        assert_eq!(resp1.status_code().0, 200);
        let mut body1 = String::new();
        resp1.into_reader().read_to_string(&mut body1).unwrap();
        assert_eq!(body1, "<html>v1-override</html>");

        // 更新文件（长度变化保证同毫秒也能失效刷新）
        std::fs::write(dist.join("index.html"), "<html>v2-override-updated</html>").unwrap();
        let resp2 = serve_override_static_file(&dist, &headers, false, "index.html").expect("应刷新覆盖文件");
        let mut body2 = String::new();
        resp2.into_reader().read_to_string(&mut body2).unwrap();
        assert_eq!(body2, "<html>v2-override-updated</html>");

        // 严禁路径穿越
        assert!(serve_override_static_file(&dist, &headers, false, "../secret.txt").is_none());
        assert!(serve_override_static_file(&dist, &headers, false, "assets/../../secret.txt").is_none());
        assert!(serve_override_static_file(&dist, &headers, false, "/etc/passwd").is_none());

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn mobile_resource_dir_reads_assets_version_and_requires_index() {
        let root = temp_dir("mobile-resource-check");
        let empty_dir = root.join("empty-dist");
        std::fs::create_dir_all(&empty_dir).unwrap();
        assert!(!empty_dir.join("index.html").is_file());

        let dist = root.join("mobile-dist");
        std::fs::create_dir_all(dist.join("assets")).unwrap();
        std::fs::write(dist.join("index.html"), "<html>bundled</html>").unwrap();
        std::fs::write(
            dist.join("version.json"),
            r#"{"version":"4.18.0","buildId":"1230-2300"}"#,
        )
        .unwrap();
        std::fs::write(dist.join("assets/app.js"), "console.log('ok');").unwrap();

        let headers = Vec::new();
        let js_resp = serve_override_static_file(&dist, &headers, false, "assets/app.js")
            .expect("应从 assets 子目录读取 js 资源");
        assert_eq!(js_resp.status_code().0, 200);
        let content_type = js_resp
            .headers()
            .iter()
            .find(|h| h.field.equiv("Content-Type"))
            .map(|h| h.value.as_str().to_string())
            .unwrap_or_default();
        assert!(content_type.contains("javascript"), "unexpected content-type: {content_type}");
        let cache_control = js_resp
            .headers()
            .iter()
            .find(|h| h.field.equiv("Cache-Control"))
            .map(|h| h.value.as_str().to_string())
            .unwrap_or_default();
        assert!(cache_control.contains("immutable"), "unexpected cache-control: {cache_control}");

        let ver_resp = serve_override_static_file(&dist, &headers, false, "version.json")
            .expect("应读取 version.json");
        assert_eq!(ver_resp.status_code().0, 200);
        let mut ver_body = String::new();
        ver_resp.into_reader().read_to_string(&mut ver_body).unwrap();
        assert!(ver_body.contains("4.18.0"));
        assert!(ver_body.contains("1230-2300"));

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    #[ignore]
    fn real_library_scan_has_product_name_and_timestamp() {
        let home = std::env::var("HOME").expect("HOME");
        let lib = PathBuf::from(home).join("车型数据库");
        if !lib.is_dir() {
            eprintln!("跳过：{} 不存在", lib.display());
            return;
        }
        let infos = scan_asset_library_blocking(lib.to_string_lossy().to_string()).unwrap();
        assert!(!infos.is_empty(), "真实库应至少扫到一个资产");

        let with_time = infos.iter().filter(|i| i.updated_at.is_some()).count();
        let differing = infos
            .iter()
            .filter(|i| i.product_name != i.file_name.trim_end_matches(".json"))
            .count();
        assert!(with_time * 10 >= infos.len() * 8);
        assert!(differing > 0);
    }
}
