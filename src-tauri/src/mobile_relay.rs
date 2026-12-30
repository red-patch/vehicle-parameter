//! 自建中继（alma-relay 协议）— 手机经自己的服务器访问本机只读服务
//!
//! 设计依据：`docs/adr/0004-read-only-remote-access-surface.md`（只读远程面）、
//! 协议依据：alma-relay `docs/PROTOCOL.md`（MIT）。
//!
//! 链路：
//! ```text
//! 手机 ──HTTPS──▶ 中继（用户的服务器）◀──出站 WSS── 本进程 ──HTTP──▶ 127.0.0.1 手机查看服务
//! ```
//!
//! 三条不变的性质：
//! 1. 本机服务**仍只绑 127.0.0.1**——中继是出站连接，不监听任何端口。
//! 2. **只读**——只转发 HTTP，不新增写路径；写路径仍唯一留在本机界面（ADR-0004）。
//! 3. 路由令牌本地生成、只把 `sha256` 发给中继；手机侧的认证仍是每设备 token。

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use http_body_util::{BodyExt, Full};
use hyper::header::{HeaderName, HeaderValue};
use hyper::Request;
use hyper_util::client::legacy::{connect::HttpConnector, Client};
use hyper_util::rt::TokioExecutor;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::mpsc::{channel, Sender};
use tokio::task::{AbortHandle, JoinHandle};
use tokio_tungstenite::{connect_async_with_config, tungstenite::Message};

/// 中继配置。下划线前缀 ⇒ 被资产扫描谓词排除（同 `_mobile_devices.json`）。
const RELAY_FILE: &str = "_mobile_relay.json";
const TOKEN_BYTES: usize = 32;
/// 单帧队列深度：写不出去时反压响应体，避免大文件在内存里堆满
const FRAME_QUEUE: usize = 128;
/// 单帧聚合目标字节数（64 KB），把小 HTTP chunk 合并减少 WSS 帧数与 JSON/Base64 开销
const RELAY_CHUNK_TARGET_BYTES: usize = 64 * 1024;
/// WebSocket writer 每次最多合并 feed 的帧数
const WRITER_MAX_BATCH: usize = 16;
const BACKOFF_MAX_SECS: u64 = 30;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RelayConfig {
    /// 中继根地址，如 `https://relay.example.com`（无尾斜杠）
    url: String,
    /// 路由令牌：只把 sha256 发给中继，手机从二维码里拿到原值
    token: String,
    /// 可选：自建中继启用 `RELAY_REGISTRATION_KEY` / `RELAY_TOKEN_SECRET` 时的注册密钥
    #[serde(default, skip_serializing_if = "Option::is_none")]
    register_key: Option<String>,
    #[serde(default)]
    enabled: bool,
}

/// 前端显示用（serde camelCase，与 `MobileStatus` 同风格）
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    pub configured: bool,
    pub enabled: bool,
    /// 是否已保存注册密钥（绝不回显明文密钥）
    pub has_register_key: bool,
    pub url: Option<String>,
    /// 中继对外地址（`{url}/c/{token}`），启用后替代手填的公网地址
    pub public_url: Option<String>,
    /// idle / connecting / connected / error / disabled
    pub state: String,
    pub message: Option<String>,
}

struct Runtime {
    config: Mutex<Option<RelayConfig>>,
    /// (state, message)
    state: Mutex<(String, Option<String>)>,
    task: Mutex<Option<JoinHandle<()>>>,
}

impl Default for Runtime {
    fn default() -> Self {
        Self {
            config: Mutex::new(None),
            state: Mutex::new(("idle".to_string(), None)),
            task: Mutex::new(None),
        }
    }
}

fn runtime() -> &'static Runtime {
    static RT: OnceLock<Runtime> = OnceLock::new();
    RT.get_or_init(Runtime::default)
}

fn set_state(state: &str, message: Option<String>) {
    if let Ok(mut s) = runtime().state.lock() {
        *s = (state.to_string(), message);
    }
    crate::mobile::notify_status_changed();
}

// ============================================================
// 纯工具（可测）
// ============================================================

/// 校验并归一化中继地址：去掉尾斜杠；允许 `https://` 与 `http://`（小写化协议前缀）
fn normalize_url(raw: &str) -> Result<String, String> {
    let t = raw.trim().trim_end_matches('/');
    if t.is_empty() {
        return Err("请填写中继地址".to_string());
    }
    let lower = t.to_ascii_lowercase();
    let (scheme, rest) = if lower.starts_with("https://") {
        ("https://", &t[8..])
    } else if lower.starts_with("http://") {
        ("http://", &t[7..])
    } else {
        return Err("中继地址需以 http:// 或 https:// 开头".to_string());
    };
    if rest.trim().is_empty() {
        return Err("请填写完整的中继主机地址".to_string());
    }
    Ok(format!("{scheme}{rest}"))
}

/// 手机访问的根地址（不含尾斜杠；配对链接再拼 `/?pair=`）
fn public_url_of(cfg: &RelayConfig) -> String {
    format!("{}/c/{}", cfg.url, cfg.token)
}

fn hex_sha256(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn new_token() -> Result<String, String> {
    let mut buf = [0u8; TOKEN_BYTES];
    getrandom::getrandom(&mut buf).map_err(|e| format!("随机数生成失败: {e}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf))
}

fn load(dir: &Path) -> Option<RelayConfig> {
    let text = std::fs::read_to_string(dir.join(RELAY_FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

fn save(dir: &Path, cfg: &RelayConfig) -> Result<(), String> {
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("序列化失败: {e}"))?;
    std::fs::write(dir.join(RELAY_FILE), json).map_err(|e| format!("写入 {RELAY_FILE} 失败: {e}"))
}

// ============================================================
// 对外状态与生命周期
// ============================================================

pub fn status() -> RelayStatus {
    let rt = runtime();
    let cfg = rt.config.lock().ok().and_then(|c| c.clone());
    let (state, message) = rt
        .state
        .lock()
        .ok()
        .map(|s| s.clone())
        .unwrap_or_else(|| ("idle".to_string(), None));

    match cfg {
        Some(c) => RelayStatus {
            configured: true,
            enabled: c.enabled,
            has_register_key: c.register_key.as_deref().map(|s| !s.is_empty()).unwrap_or(false),
            public_url: c.enabled.then(|| public_url_of(&c)),
            url: Some(c.url),
            state: if c.enabled { state } else { "disabled".to_string() },
            message: if c.enabled { message } else { None },
        },
        None => RelayStatus {
            configured: false,
            enabled: false,
            has_register_key: false,
            url: None,
            public_url: None,
            state: "idle".to_string(),
            message: None,
        },
    }
}

/// 启用中的中继地址（配对链接用）；未启用回 `None`，由手填公网地址兜底
pub fn public_url() -> Option<String> {
    let cfg = runtime().config.lock().ok().and_then(|c| c.clone())?;
    cfg.enabled.then(|| public_url_of(&cfg))
}

/// 只读配置、不连（界面打开时用：服务还没启动也要能显示中继地址）
pub fn ensure_loaded(dir: &Path) {
    let rt = runtime();
    if rt.config.lock().map(|c| c.is_some()).unwrap_or(false) {
        return;
    }
    if let Some(cfg) = load(dir) {
        let enabled = cfg.enabled;
        if let Ok(mut g) = rt.config.lock() {
            *g = Some(cfg);
        }
        if enabled {
            set_state("idle", Some("启动手机服务后自动连接".to_string()));
        }
    }
}

/// 启动手机服务后调用：读磁盘配置，启用中就自动连上
pub fn load_and_start(dir: &Path, port: u16) {
    let Some(cfg) = load(dir) else {
        return;
    };
    let enabled = cfg.enabled;
    if let Ok(mut g) = runtime().config.lock() {
        *g = Some(cfg.clone());
    }
    if enabled {
        start_agent(&cfg, port);
    }
}

fn start_agent(cfg: &RelayConfig, port: u16) {
    stop_agent();
    let (base, token, register_key) = (
        cfg.url.clone(),
        cfg.token.clone(),
        cfg.register_key.clone(),
    );
    let handle = tokio::spawn(async move { agent_loop(base, token, register_key, port).await });
    if let Ok(mut t) = runtime().task.lock() {
        *t = Some(handle);
    }
    set_state("connecting", None);
}

fn stop_agent() {
    if let Ok(mut t) = runtime().task.lock() {
        if let Some(h) = t.take() {
            h.abort();
        }
    }
    set_state("idle", None);
}

/// 界面传进来的资产库目录（服务可能还没启动，后端这时还不知道路径）
fn resolve_dir(hint: Option<String>) -> Result<std::path::PathBuf, String> {
    if let Some(raw) = hint {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let dir = std::path::PathBuf::from(trimmed);
            crate::mobile::remember_library_path(&dir);
            return Ok(dir);
        }
    }
    crate::mobile::current_library_path()
        .ok_or_else(|| "请先在「路径与位置」设置资产库目录".to_string())
}

/// 保存并（启用时）连接中继；`url = None` 表示断开并停用（保留令牌与注册密钥，重连免重配）。
/// `register_key`：
/// - `None`：保持已存密钥不变（便于 quick tunnel 换域名时免重填密钥）
/// - `Some("")`：清除已存密钥
/// - `Some(non_empty)`：保存并立即用于注册鉴权
pub fn apply(
    url: Option<String>,
    register_key: Option<String>,
    library_path: Option<String>,
) -> Result<RelayStatus, String> {
    let dir = resolve_dir(library_path)?;
    let rt = runtime();

    match url {
        Some(raw) => {
            let url = normalize_url(&raw)?;
            let mut cfg = rt
                .config
                .lock()
                .map_err(|_| "内部状态不可用".to_string())?
                .clone()
                .unwrap_or_else(|| RelayConfig {
                    url: url.clone(),
                    token: String::new(),
                    register_key: None,
                    enabled: true,
                });
            if cfg.token.is_empty() {
                cfg.token = new_token()?;
            }
            if let Some(raw_key) = register_key {
                let trimmed = raw_key.trim();
                cfg.register_key = if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.to_string())
                };
            }
            cfg.url = url;
            cfg.enabled = true;
            save(&dir, &cfg)?;
            if let Ok(mut g) = rt.config.lock() {
                *g = Some(cfg.clone());
            }
            match crate::mobile::running_port() {
                Some(port) => start_agent(&cfg, port),
                None => set_state("idle", Some("先启动手机服务".to_string())),
            }
            Ok(status())
        }
        None => {
            let mut cfg = rt
                .config
                .lock()
                .map_err(|_| "内部状态不可用".to_string())?
                .clone()
                .ok_or_else(|| "尚未配置中继".to_string())?;
            cfg.enabled = false;
            save(&dir, &cfg)?;
            if let Ok(mut g) = rt.config.lock() {
                *g = Some(cfg);
            }
            stop_agent();
            Ok(status())
        }
    }
}

/// 更换路由令牌：所有手机需重新扫码（令牌即桌面侧的访问地址）
pub fn regenerate_token(library_path: Option<String>) -> Result<RelayStatus, String> {
    let dir = resolve_dir(library_path)?;
    let rt = runtime();
    let mut cfg = rt
        .config
        .lock()
        .map_err(|_| "内部状态不可用".to_string())?
        .clone()
        .ok_or_else(|| "尚未配置中继".to_string())?;
    cfg.token = new_token()?;
    save(&dir, &cfg)?;
    if let Ok(mut g) = rt.config.lock() {
        *g = Some(cfg.clone());
    }
    if cfg.enabled {
        if let Some(port) = crate::mobile::running_port() {
            start_agent(&cfg, port);
        }
    }
    Ok(status())
}

#[tauri::command]
pub async fn set_mobile_relay(
    url: Option<String>,
    register_key: Option<String>,
    library_path: Option<String>,
) -> Result<RelayStatus, String> {
    apply(url, register_key, library_path)
}

#[tauri::command]
pub async fn regenerate_mobile_relay_token(
    library_path: Option<String>,
) -> Result<RelayStatus, String> {
    regenerate_token(library_path)
}

// ============================================================
// agent：出站 WSS + HTTP 转发
// ============================================================

type HttpClient = Client<HttpConnector, Full<Bytes>>;

fn build_client() -> HttpClient {
    Client::builder(TokioExecutor::new())
        .pool_max_idle_per_host(16)
        .pool_idle_timeout(Duration::from_secs(60))
        .build_http()
}

/// 重连策略：网络类错误退避重试；中继明确拒绝（令牌被占用 / 鉴权失败）不重试
struct AgentError {
    message: String,
    retry: bool,
}

impl AgentError {
    fn retryable(message: impl Into<String>) -> Self {
        Self { message: message.into(), retry: true }
    }

    fn fatal(message: impl Into<String>) -> Self {
        Self { message: message.into(), retry: false }
    }
}

async fn agent_loop(base: String, token: String, register_key: Option<String>, port: u16) {
    let client = build_client();
    let mut backoff = 1u64;
    loop {
        set_state("connecting", None);
        let started = Instant::now();
        match run_once(&base, &token, register_key.as_deref(), port, &client).await {
            Ok(()) => set_state("error", Some("中继连接已断开".to_string())),
            Err(e) => {
                set_state("error", Some(e.message));
                if !e.retry {
                    return;
                }
            }
        }
        // 连得足够久说明不是配置错误，重连从 1s 重新起步
        if started.elapsed() >= Duration::from_secs(30) {
            backoff = 1;
        }
        tokio::time::sleep(Duration::from_secs(backoff)).await;
        backoff = (backoff * 2).min(BACKOFF_MAX_SECS);
    }
}

fn ensure_tls_provider() {
    static INIT: OnceLock<()> = OnceLock::new();
    INIT.get_or_init(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

async fn run_once(
    base: &str,
    token: &str,
    register_key: Option<&str>,
    port: u16,
    client: &HttpClient,
) -> Result<(), AgentError> {
    ensure_tls_provider();
    let hash = hex_sha256(token);
    let relay_is_https = base.to_ascii_lowercase().starts_with("https://");
    let ws_base = if relay_is_https {
        format!("wss://{}", &base[8..])
    } else if base.to_ascii_lowercase().starts_with("http://") {
        format!("ws://{}", &base[7..])
    } else {
        base.replacen("http", "ws", 1)
    };
    let url = format!("{ws_base}/agent?th={hash}");
    let (ws, _) = connect_async_with_config(&url, None, true)
        .await
        .map_err(|e| AgentError::retryable(format!("连接中继失败：{e}")))?;
    let (mut sink, mut stream) = ws.split();

    let (tx, mut rx) = channel::<Message>(FRAME_QUEUE);
    let writer = tokio::spawn(async move {
        while let Some(first) = rx.recv().await {
            if sink.feed(first).await.is_err() {
                break;
            }
            for _ in 1..WRITER_MAX_BATCH {
                match rx.try_recv() {
                    Ok(msg) => {
                        if sink.feed(msg).await.is_err() {
                            return;
                        }
                    }
                    Err(_) => break,
                }
            }
            if sink.flush().await.is_err() {
                break;
            }
        }
    });

    let mut reg_frame = json!({
        "t": "register",
        "tokenHash": hash,
        "name": "vpw-desktop",
        "ver": env!("CARGO_PKG_VERSION"),
    });
    if let Some(key) = register_key.map(str::trim).filter(|k| !k.is_empty()) {
        reg_frame["key"] = json!(key);
    }
    send_frame(&tx, reg_frame).await;

    let cancels: Arc<Mutex<HashMap<String, AbortHandle>>> = Arc::new(Mutex::new(HashMap::new()));
    let mut outcome: Result<(), AgentError> = Ok(());

    while let Some(msg) = stream.next().await {
        let msg = match msg {
            Ok(m) => m,
            Err(e) => {
                outcome = Err(AgentError::retryable(format!("中继连接中断：{e}")));
                break;
            }
        };
        // 4000 = 另一台桌面抢占了同一令牌，重试只会互相踢（PROTOCOL.md）
        if let Message::Close(Some(frame)) = &msg {
            if u16::from(frame.code) == 4000 {
                outcome = Err(AgentError::fatal("另一台桌面已占用该中继令牌"));
                break;
            }
        }
        let Message::Text(text) = msg else { continue };
        let Ok(frame) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        match frame["t"].as_str() {
            Some("registered") => set_state("connected", None),
            Some("error") => {
                outcome = Err(AgentError::fatal(format!(
                    "中继拒绝注册：{}",
                    frame["message"].as_str().unwrap_or("未知原因")
                )));
                break;
            }
            Some("hreq") => spawn_forward(
                frame,
                tx.clone(),
                client.clone(),
                port,
                token.to_string(),
                relay_is_https,
                &cancels,
            ),
            Some("hcancel") => {
                if let Some(id) = frame["id"].as_str() {
                    let hit = cancels.lock().ok().and_then(|mut m| m.remove(id));
                    if let Some(h) = hit {
                        h.abort();
                    }
                }
            }
            _ => {}
        }
    }

    writer.abort();
    if let Ok(mut m) = cancels.lock() {
        for (_, h) in m.drain() {
            h.abort();
        }
    };
    outcome
}

fn spawn_forward(
    frame: Value,
    tx: Sender<Message>,
    client: HttpClient,
    port: u16,
    relay_token: String,
    relay_is_https: bool,
    cancels: &Arc<Mutex<HashMap<String, AbortHandle>>>,
) {
    let Some(id) = frame["id"].as_str().map(str::to_string) else {
        return;
    };
    let key = id.clone();
    let owned = Arc::clone(cancels);
    let handle = tokio::spawn(async move {
        forward(frame, tx, client, port, &relay_token, relay_is_https).await;
        if let Ok(mut m) = owned.lock() {
            m.remove(&key);
        }
    });
    if let Ok(mut m) = cancels.lock() {
        m.insert(id, handle.abort_handle());
    }
}

async fn forward(
    frame: Value,
    tx: Sender<Message>,
    client: HttpClient,
    port: u16,
    relay_token: &str,
    relay_is_https: bool,
) {
    let id = frame["id"].as_str().unwrap_or_default().to_string();
    let method = frame["method"].as_str().unwrap_or("GET");
    let path = frame["path"].as_str().unwrap_or("/");
    let body = frame["b"]
        .as_str()
        .and_then(|s| B64.decode(s).ok())
        .unwrap_or_default();

    let mut builder = Request::builder()
        .method(method)
        .uri(format!("http://127.0.0.1:{port}{path}"));
    if let Some(headers) = frame["headers"].as_object() {
        for (k, v) in headers {
            // 逐跳头与长度由本机请求重新生成；保留 accept-encoding 让本机服务返回 gzip 压缩流；
            // 同时过滤外部伪造的内部前缀头与协议头，由下方本进程可信注入。
            if matches!(
                k.to_ascii_lowercase().as_str(),
                "host"
                    | "connection"
                    | "content-length"
                    | "transfer-encoding"
                    | "x-vpw-relay-prefix"
                    | "x-vpw-relay-scheme"
            ) {
                continue;
            }
            let Some(value) = v.as_str().and_then(|s| HeaderValue::from_str(s).ok()) else {
                continue;
            };
            let Ok(name) = HeaderName::from_bytes(k.as_bytes()) else {
                continue;
            };
            builder = builder.header(name, value);
        }
    }
    // 本进程可信注入中继路由前缀与协议头，供 mobile.rs 收窄 Cookie Path 及决定 Secure 标记
    if !relay_token.is_empty() {
        if let Ok(v) = HeaderValue::from_str(&format!("/c/{relay_token}")) {
            builder = builder.header(crate::mobile::RELAY_PREFIX_HEADER, v);
        }
    }
    let scheme_val = if relay_is_https { "https" } else { "http" };
    builder = builder.header(
        crate::mobile::RELAY_SCHEME_HEADER,
        HeaderValue::from_static(scheme_val),
    );

    let request = match builder.body(Full::new(Bytes::from(body))) {
        Ok(r) => r,
        Err(e) => {
            send_frame(&tx, json!({ "t": "herr", "id": id, "message": e.to_string() })).await;
            return;
        }
    };

    let response = match client.request(request).await {
        Ok(r) => r,
        Err(e) => {
            send_frame(&tx, json!({ "t": "herr", "id": id, "message": e.to_string() })).await;
            return;
        }
    };

    let (parts, mut body) = response.into_parts();
    let mut headers = serde_json::Map::new();
    for (k, v) in &parts.headers {
        if matches!(k.as_str(), "connection" | "transfer-encoding" | "keep-alive") {
            continue;
        }
        if let Ok(v) = v.to_str() {
            headers.insert(k.as_str().to_string(), json!(v));
        }
    }
    send_frame(
        &tx,
        json!({ "t": "hres", "id": id, "status": parts.status.as_u16(), "headers": headers }),
    )
    .await;

    let id_json = serde_json::to_string(&id).unwrap_or_else(|_| "\"\"".to_string());
    let mut chunk_buf: Vec<u8> = Vec::with_capacity(RELAY_CHUNK_TARGET_BYTES);
    while let Some(next) = body.frame().await {
        match next {
            Ok(chunk) => {
                if let Some(data) = chunk.data_ref() {
                    if !data.is_empty() {
                        chunk_buf.extend_from_slice(data);
                        if chunk_buf.len() >= RELAY_CHUNK_TARGET_BYTES {
                            send_chunk_frame(&tx, &id_json, &chunk_buf).await;
                            chunk_buf.clear();
                        }
                    }
                }
            }
            Err(e) => {
                send_frame(&tx, json!({ "t": "herr", "id": id, "message": e.to_string() })).await;
                return;
            }
        }
    }
    if !chunk_buf.is_empty() {
        send_chunk_frame(&tx, &id_json, &chunk_buf).await;
    }
    let end_text = format!(r#"{{"t":"hend","id":{id_json}}}"#);
    let _ = tx.send(Message::Text(end_text.into())).await;
}

async fn send_chunk_frame(tx: &Sender<Message>, id_json: &str, data: &[u8]) {
    let b64 = B64.encode(data);
    let mut text = String::with_capacity(id_json.len() + b64.len() + 32);
    text.push_str(r#"{"t":"hchunk","id":"#);
    text.push_str(id_json);
    text.push_str(r#","b":""#);
    text.push_str(&b64);
    text.push_str(r#""}"#);
    let _ = tx.send(Message::Text(text.into())).await;
}

/// 写不出去说明连接已断：读循环随后会结束并触发重连，这里不额外处理
async fn send_frame(tx: &Sender<Message>, value: Value) {
    let _ = tx.send(Message::Text(value.to_string().into())).await;
}

// ============================================================
// 测试
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "vpw-relay-test-{tag}-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("建临时目录");
        dir
    }

    #[test]
    fn normalize_accepts_https_and_strips_slash() {
        assert_eq!(
            normalize_url(" https://relay.example.com/ ").unwrap(),
            "https://relay.example.com"
        );
    }

    #[test]
    fn normalize_accepts_http_on_public_host_and_ip() {
        assert_eq!(
            normalize_url("http://relay.example.com/").unwrap(),
            "http://relay.example.com"
        );
        assert_eq!(
            normalize_url("http://203.0.113.10:8787/").unwrap(),
            "http://203.0.113.10:8787"
        );
        assert_eq!(
            normalize_url("HTTP://203.0.113.10:8787").unwrap(),
            "http://203.0.113.10:8787"
        );
        assert_eq!(
            normalize_url("HTTPS://relay.example.com/").unwrap(),
            "https://relay.example.com"
        );
    }

    #[test]
    fn normalize_allows_http_on_loopback() {
        assert_eq!(
            normalize_url("http://127.0.0.1:8787").unwrap(),
            "http://127.0.0.1:8787"
        );
        assert_eq!(
            normalize_url("http://localhost:8787").unwrap(),
            "http://localhost:8787"
        );
    }

    #[test]
    fn normalize_rejects_empty_and_other_schemes() {
        assert!(normalize_url("   ").is_err());
        assert!(normalize_url("relay.example.com").is_err());
        assert!(normalize_url("ftp://relay.example.com").is_err());
        assert!(normalize_url("http://").is_err());
        assert!(normalize_url("https://").is_err());
    }

    #[test]
    fn public_url_keeps_token_in_path() {
        let cfg = RelayConfig {
            url: "https://relay.example.com".to_string(),
            token: "abcDEF_-123".to_string(),
            register_key: None,
            enabled: true,
        };
        assert_eq!(
            public_url_of(&cfg),
            "https://relay.example.com/c/abcDEF_-123"
        );
    }

    #[test]
    fn token_is_url_safe_and_long_enough() {
        let t = new_token().unwrap();
        assert_eq!(t.len(), 43);
        assert!(t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn token_hash_is_sha256_hex() {
        assert_eq!(
            hex_sha256("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    struct Probe {
        status: u16,
        headers: serde_json::Map<String, Value>,
        body: String,
        register_key: Option<String>,
    }

    /// 假中继：等 agent 注册后发一条 `hreq`，把回的帧收成一次响应
    async fn start_fake_relay(path: &str) -> (String, tokio::task::JoinHandle<Probe>) {
        use tokio::net::TcpListener;
        use tokio_tungstenite::accept_async;

        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("绑中继端口");
        let relay_port = listener.local_addr().expect("取端口").port();
        let path = path.to_string();
        let relay = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.expect("accept");
            let mut ws = accept_async(stream).await.expect("WS 握手");
            let first = ws.next().await.expect("应收到 register").expect("帧可读");
            let register: Value =
                serde_json::from_str(first.to_text().expect("文本帧")).expect("register 是 JSON");
            assert_eq!(register["t"], "register");
            assert_eq!(register["tokenHash"].as_str().map(str::len), Some(64));
            let register_key = register["key"].as_str().map(str::to_string);

            ws.send(Message::Text(json!({ "t": "registered" }).to_string().into()))
                .await
                .expect("回 registered");
            ws.send(Message::Text(
                json!({ "t": "hreq", "id": "1", "method": "GET", "path": path, "headers": {} })
                    .to_string()
                    .into(),
            ))
            .await
            .expect("发 hreq");

            let mut status = 0u16;
            let mut headers = serde_json::Map::new();
            let mut body = String::new();
            while let Some(msg) = ws.next().await {
                let text = msg.expect("帧可读");
                let frame: Value =
                    serde_json::from_str(text.to_text().expect("文本帧")).expect("JSON");
                match frame["t"].as_str() {
                    Some("hres") => {
                        status = frame["status"].as_u64().unwrap_or(0) as u16;
                        if let Some(h) = frame["headers"].as_object() {
                            headers = h.clone();
                        }
                    }
                    Some("hchunk") => {
                        let raw = B64
                            .decode(frame["b"].as_str().unwrap_or_default())
                            .expect("base64");
                        body.push_str(&String::from_utf8(raw).expect("utf8"));
                    }
                    Some("hend") => break,
                    _ => {}
                }
            }
            Probe { status, headers, body, register_key }
        });

        (format!("http://127.0.0.1:{relay_port}"), relay)
    }

    async fn probe_through_relay(backend_port: u16, path: &str) -> Probe {
        let (base, relay) = start_fake_relay(path).await;
        let client = build_client();
        let agent = tokio::spawn(async move {
            let _ = run_once(&base, "test-token", None, backend_port, &client).await;
        });
        let probe = tokio::time::timeout(Duration::from_secs(10), relay)
            .await
            .expect("中继侧应超时前完成")
            .expect("中继任务不应 panic");
        agent.abort();
        probe
    }

    /// 帧协议端到端：`hreq` → 本机 HTTP → `hres / hchunk / hend`。
    #[tokio::test]
    async fn forwards_http_through_relay_frames() {
        let server = tiny_http::Server::http(("127.0.0.1", 0)).expect("起本机服务");
        let port = match server.server_addr() {
            tiny_http::ListenAddr::IP(addr) => addr.port(),
            #[allow(unreachable_patterns)]
            _ => panic!("需要 IP 监听地址"),
        };
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                let header =
                    tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..])
                        .expect("静态头合法");
                let _ = req.respond(tiny_http::Response::from_string(r#"{"ok":true}"#).with_header(header));
            }
        });

        let probe = probe_through_relay(port, "/api/health").await;
        assert_eq!(probe.status, 200);
        assert!(probe.body.contains(r#""ok":true"#), "响应体应透传，实际 {:?}", probe.body);
    }

    /// 真实手机查看服务穿隧道：首页下发纯 UI 壳 200、数据接口未配对 401、免认证端点 200。
    #[tokio::test]
    async fn tunnels_real_mobile_service() {
        let port = crate::mobile::spawn_test_server_with_pairing(None, "UNUSED00");

        let home = probe_through_relay(port, "/").await;
        assert_eq!(home.status, 200);
        assert!(
            home.body.contains("<!doctype html") || home.body.contains("<!DOCTYPE html"),
            "首页应返回纯前端 HTML 外壳，实际 {:?}",
            &home.body[..home.body.len().min(120)]
        );

        let assets = probe_through_relay(port, "/api/assets").await;
        assert_eq!(assets.status, 401, "未配对访问数据接口必须 401");

        let health = probe_through_relay(port, "/api/health").await;
        assert_eq!(health.status, 200);
        assert!(health.body.contains("\"ok\":true"), "实际 {:?}", health.body);
        assert!(
            health.headers.get("content-type").and_then(Value::as_str).is_some(),
            "响应头应透传，实际 {:?}",
            health.headers
        );
    }

    /// 启用中继这条链路：落盘配置、派生公网地址、传递注册密钥，agent 真的连上并转发。
    #[tokio::test]
    async fn apply_persists_and_derives_public_url() {
        let dir = tmp_dir("apply");
        let port = crate::mobile::spawn_test_server_with_pairing(None, "UNUSED01");
        crate::mobile::set_running_port_for_test(port);
        crate::mobile::remember_library_path(&dir);

        let (base, relay) = start_fake_relay("/api/health").await;
        let status = apply(Some(base.clone()), Some("secret-key-42".to_string()), None)
            .expect("应能启用中继");

        assert!(status.enabled);
        assert!(status.has_register_key, "状态应标记已存注册密钥");
        let public = status.public_url.clone().expect("应派生公网地址");
        assert!(public.starts_with(&format!("{base}/c/")), "实际 {public}");
        assert!(dir.join(RELAY_FILE).exists(), "配置应落盘");

        let probe = tokio::time::timeout(Duration::from_secs(10), relay)
            .await
            .expect("中继侧应超时前完成")
            .expect("中继任务不应 panic");
        assert_eq!(probe.status, 200, "agent 应已连上并转发");
        assert_eq!(
            probe.register_key.as_deref(),
            Some("secret-key-42"),
            "register 帧必须携带注册密钥"
        );

        stop_agent();
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 明文 HTTP 中继与 HTTPS 中继的 Cookie `Secure` 差异及防伪造测试
    #[tokio::test]
    async fn pair_cookie_secure_flag_follows_relay_scheme_and_strips_spoof() {
        use tokio::net::TcpListener;
        use tokio_tungstenite::accept_async;

        // 1. 经 http:// 中继的完整 run_once → forward → mobile.rs /api/pair：省略 Secure
        let dir_http = tmp_dir("pair-http");
        let port_http = crate::mobile::spawn_test_server_with_pairing(Some(dir_http.clone()), "HTTP1234");
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("绑端口");
        let relay_port = listener.local_addr().expect("取端口").port();
        let relay = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.expect("accept");
            let mut ws = accept_async(stream).await.expect("WS");
            let _reg = ws.next().await.expect("register").expect("帧");
            ws.send(Message::Text(json!({ "t": "registered" }).to_string().into()))
                .await
                .unwrap();
            let pair_body = B64.encode(r#"{"code":"HTTP1234","name":"HTTP手机"}"#);
            ws.send(Message::Text(
                json!({
                    "t": "hreq",
                    "id": "pair-http",
                    "method": "POST",
                    "path": "/api/pair",
                    "headers": {
                        "content-type": "application/json",
                        "x-vpw-relay-scheme": "https"
                    },
                    "b": pair_body
                })
                .to_string()
                .into(),
            ))
            .await
            .unwrap();

            let mut status = 0u16;
            let mut headers = serde_json::Map::new();
            while let Some(msg) = ws.next().await {
                let text = msg.unwrap();
                let frame: Value = serde_json::from_str(text.to_text().unwrap()).unwrap();
                match frame["t"].as_str() {
                    Some("hres") => {
                        status = frame["status"].as_u64().unwrap_or(0) as u16;
                        if let Some(h) = frame["headers"].as_object() {
                            headers = h.clone();
                        }
                    }
                    Some("hend") => break,
                    _ => {}
                }
            }
            (status, headers)
        });

        let base = format!("http://127.0.0.1:{relay_port}");
        let client = build_client();
        let agent = tokio::spawn(async move {
            let _ = run_once(&base, "httpTok", None, port_http, &client).await;
        });
        let (status_http, headers_http) = tokio::time::timeout(Duration::from_secs(10), relay)
            .await
            .expect("未超时")
            .expect("无 panic");
        agent.abort();
        assert_eq!(status_http, 200);
        let set_cookie_http = headers_http
            .get("set-cookie")
            .and_then(Value::as_str)
            .expect("应返回 set-cookie");
        assert!(set_cookie_http.contains("HttpOnly"));
        assert!(set_cookie_http.contains("SameSite=Lax"));
        assert!(set_cookie_http.contains("Path=/c/httpTok"));
        assert!(
            !set_cookie_http.contains("Secure"),
            "http:// 中继（含伪造 https 头）不应带 Secure，实际: {set_cookie_http}"
        );
        let _ = std::fs::remove_dir_all(&dir_http);

        // 2. HTTPS 中继（relay_is_https = true）即使外部伪造 x-vpw-relay-scheme: http，仍必须带 Secure
        let dir_https = tmp_dir("pair-https");
        let port_https = crate::mobile::spawn_test_server_with_pairing(Some(dir_https.clone()), "HTPS5678");
        let (tx, mut rx) = channel::<Message>(FRAME_QUEUE);
        let pair_body_https = B64.encode(r#"{"code":"HTPS5678","name":"HTTPS手机"}"#);
        forward(
            json!({
                "t": "hreq",
                "id": "pair-https",
                "method": "POST",
                "path": "/api/pair",
                "headers": {
                    "content-type": "application/json",
                    "x-vpw-relay-scheme": "http"
                },
                "b": pair_body_https
            }),
            tx,
            build_client(),
            port_https,
            "httpsTok",
            true,
        )
        .await;

        let mut status_https = 0u16;
        let mut set_cookie_https = String::new();
        while let Some(msg) = rx.recv().await {
            let frame: Value = serde_json::from_str(msg.to_text().unwrap()).unwrap();
            match frame["t"].as_str() {
                Some("hres") => {
                    status_https = frame["status"].as_u64().unwrap_or(0) as u16;
                    set_cookie_https = frame["headers"]["set-cookie"]
                        .as_str()
                        .unwrap_or_default()
                        .to_string();
                }
                Some("hend") => break,
                _ => {}
            }
        }
        assert_eq!(status_https, 200);
        assert!(set_cookie_https.contains("HttpOnly"));
        assert!(set_cookie_https.contains("Path=/c/httpsTok"));
        assert!(
            set_cookie_https.contains("Secure"),
            "HTTPS 中继（含伪造 http 头）必须保留 Secure，实际: {set_cookie_https}"
        );
        let _ = std::fs::remove_dir_all(&dir_https);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn forwards_large_response_coalesced_into_64kb_chunks() {
        use tokio::io::AsyncWriteExt;
        use tokio::net::TcpListener;
        use tokio_tungstenite::accept_async;

        // 构造 > 150 KB 响应体的本地 HTTP 服务
        let expected: Vec<u8> = (0..180_000).map(|i| (i % 251) as u8).collect();
        let expected_for_srv = expected.clone();
        let http_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let backend_port = http_listener.local_addr().unwrap().port();
        let backend = tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            let (mut sock, _) = http_listener.accept().await.unwrap();
            let mut req_buf = [0u8; 2048];
            let _ = sock.read(&mut req_buf).await;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                expected_for_srv.len()
            );
            sock.write_all(head.as_bytes()).await.unwrap();
            for piece in expected_for_srv.chunks(4096) {
                sock.write_all(piece).await.unwrap();
            }
            let _ = sock.shutdown().await;
        });

        let relay_listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let relay_port = relay_listener.local_addr().unwrap().port();
        let relay = tokio::spawn(async move {
            let (stream, _) = relay_listener.accept().await.unwrap();
            let mut ws = accept_async(stream).await.unwrap();
            let _ = ws.next().await.unwrap().unwrap();
            ws.send(Message::Text(json!({ "t": "registered" }).to_string().into()))
                .await
                .unwrap();
            ws.send(Message::Text(
                json!({ "t": "hreq", "id": "big-1", "method": "GET", "path": "/big", "headers": {} })
                    .to_string()
                    .into(),
            ))
            .await
            .unwrap();

            let mut chunks = 0usize;
            let mut received = Vec::new();
            while let Some(Ok(Message::Text(text))) = ws.next().await {
                let frame: Value = serde_json::from_str(&text).unwrap();
                match frame["t"].as_str() {
                    Some("hchunk") => {
                        chunks += 1;
                        let bytes = B64.decode(frame["b"].as_str().unwrap()).unwrap();
                        received.extend_from_slice(&bytes);
                    }
                    Some("hend") => {
                        let _ = ws.send(Message::Close(None)).await;
                        break;
                    }
                    _ => {}
                }
            }
            (chunks, received)
        });

        let client = build_client();
        let _ = tokio::time::timeout(
            Duration::from_secs(5),
            run_once(
                &format!("http://127.0.0.1:{relay_port}"),
                "big-tok",
                None,
                backend_port,
                &client,
            ),
        )
        .await;
        backend.await.unwrap();
        let (chunks, received) = relay.await.unwrap();
        assert_eq!(received.len(), expected.len());
        assert_eq!(received, expected);
        assert!(chunks <= 4, "180 KB 响应合并后应仅需 <= 4 帧，实际 {chunks} 帧");
    }

    #[test]
    fn config_roundtrips_on_disk() {
        let dir = tmp_dir("roundtrip");
        assert!(load(&dir).is_none());
        let cfg = RelayConfig {
            url: "https://relay.example.com".to_string(),
            token: "tok".to_string(),
            register_key: Some("reg-key".to_string()),
            enabled: true,
        };
        save(&dir, &cfg).unwrap();
        let back = load(&dir).expect("应能读回");
        assert_eq!(back.url, cfg.url);
        assert_eq!(back.token, cfg.token);
        assert_eq!(back.register_key.as_deref(), Some("reg-key"));
        assert!(back.enabled);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 真实中继端到端冒烟测试（需要环境变量 `VPW_E2E_RELAY_URL` 与可选 `VPW_E2E_RELAY_KEY`）。
    /// 运行方式：
    /// `VPW_E2E_RELAY_URL=https://... VPW_E2E_RELAY_KEY=... cargo test -- --ignored --nocapture live_relay_end_to_end_smoke`
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore]
    async fn live_relay_end_to_end_smoke() {
        let Ok(relay_url) = std::env::var("VPW_E2E_RELAY_URL") else {
            eprintln!("跳过：未设置 VPW_E2E_RELAY_URL");
            return;
        };
        let relay_key = std::env::var("VPW_E2E_RELAY_KEY").ok();
        let dir = tmp_dir("live-e2e");

        // 写一条示例资产用于公网端到端校验
        let asset_doc = json!({
            "version": "1.0",
            "productName": "E2E 验证车型 X1",
            "createdAt": "2026-11-22T00:00:00.000Z",
            "updatedAt": "2026-11-22T09:00:00.000Z",
            "parameters": [
                {"id": "1", "group": "基本", "name": "车辆型号", "value": "VPW-E2E-01"},
                {"id": "2", "group": "三电", "name": "动力电池包电量（kWh）", "value": "100.07"}
            ]
        });
        std::fs::write(dir.join("e2e_car.json"), asset_doc.to_string()).unwrap();

        let port = crate::mobile::start_mobile_server(dir.to_string_lossy().to_string())
            .await
            .expect("启动本机只读服务");
        eprintln!("[E2E] 本机只读服务已启动: 127.0.0.1:{port}");

        let st = apply(Some(relay_url), relay_key, Some(dir.to_string_lossy().to_string()))
            .expect("应用自建中继配置");
        let public_url = st.public_url.expect("应生成公网访问地址");
        eprintln!("[E2E] 派生公网地址已生成（长度 {}）", public_url.len());

        // 等待 agent 注册成功（最多 20 秒）
        let mut connected = false;
        for _ in 0..40 {
            let cur = status();
            if cur.state == "connected" {
                connected = true;
                break;
            }
            if cur.state == "error" {
                eprintln!("[E2E] 中继状态 error: {:?}", cur.message);
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
        assert!(connected, "agent 应成功注册到真实中继，当前状态: {:?}", status().message);
        eprintln!("[E2E] ✅ WSS 出站注册成功 (state=connected)");

        // 生成一次性配对码
        let pair_info = crate::mobile::create_mobile_pairing_code()
            .await
            .expect("生成配对码");

        // 用系统 curl 走真实公网 HTTPS 验证完整闭环（含 Cookie、gzip、只读 405）
        let cookie_jar = dir.join("cookies.txt");

        let run_curl = |args: &[&str]| -> (u16, String) {
            let out = std::process::Command::new("curl")
                .args(args)
                .output()
                .expect("执行 curl");
            let text = String::from_utf8_lossy(&out.stdout).to_string();
            let (body, code_str) = text.rsplit_once('\n').unwrap_or((&text, "0"));
            let code = code_str.trim().parse::<u16>().unwrap_or(0);
            (code, body.to_string())
        };

        // 1. 首页 HTML 外壳
        let (c_home, b_home) = run_curl(&[
            "-sS", "--max-time", "15", "-w", "\n%{http_code}",
            &format!("{public_url}/"),
        ]);
        eprintln!("[E2E] GET / -> {c_home} (len={})", b_home.len());
        assert_eq!(c_home, 200, "首页应 200，响应: {b_home}");
        assert!(b_home.contains("手机查看"), "应为内嵌移动端 HTML 外壳");
        assert!(!b_home.contains("VPW-E2E-01"), "静态外壳绝不得泄露业务参数");

        // 2. 健康检查
        let (c_health, b_health) = run_curl(&[
            "-sS", "--max-time", "15", "-w", "\n%{http_code}",
            &format!("{public_url}/api/health"),
        ]);
        eprintln!("[E2E] GET /api/health -> {c_health} {b_health}");
        assert_eq!(c_health, 200);
        assert!(b_health.contains("\"hasMobileUi\":true"));

        // 3. 未认证拦截 401
        let (c_unauth, _) = run_curl(&[
            "-sS", "--max-time", "15", "-w", "\n%{http_code}",
            &format!("{public_url}/api/assets"),
        ]);
        eprintln!("[E2E] GET /api/assets (unauth) -> {c_unauth}");
        assert_eq!(c_unauth, 401, "未配对访问资产列表必须 401");

        // 4. 配对换 Cookie（并检查 Set-Cookie 的 Path 收窄）
        let pair_body = json!({"code": pair_info.code, "name": "E2E 实测手机"}).to_string();
        let (c_pair, b_pair) = run_curl(&[
            "-sS", "--max-time", "15", "-D", "-",
            "-c", cookie_jar.to_str().unwrap(),
            "-X", "POST",
            "-H", "Content-Type: application/json",
            "-d", &pair_body,
            "-w", "\n%{http_code}",
            &format!("{public_url}/api/pair"),
        ]);
        eprintln!("[E2E] POST /api/pair -> {c_pair}");
        assert_eq!(c_pair, 200, "公网配对必须 200，实际: {b_pair}");
        assert!(b_pair.to_ascii_lowercase().contains("httponly"), "Cookie 必须带 HttpOnly");
        assert!(b_pair.contains("Path=/c/"), "经中继配对 Cookie Path 必须收窄到 /c/<token>");

        // 5. 带 Cookie + gzip 拉取资产列表
        let (c_assets, b_assets) = run_curl(&[
            "-sS", "--max-time", "15", "--compressed",
            "-b", cookie_jar.to_str().unwrap(),
            "-w", "\n%{http_code}",
            &format!("{public_url}/api/assets"),
        ]);
        eprintln!("[E2E] GET /api/assets (authed+gzip) -> {c_assets} (len={})", b_assets.len());
        assert_eq!(c_assets, 200);
        assert!(b_assets.contains("E2E 验证车型 X1"), "应返回真实资产列表");

        // 6. 带 Cookie 拉取单资产详情
        let (c_detail, b_detail) = run_curl(&[
            "-sS", "--max-time", "15", "--compressed",
            "-b", cookie_jar.to_str().unwrap(),
            "-w", "\n%{http_code}",
            &format!("{public_url}/api/assets/e2e_car.json"),
        ]);
        eprintln!("[E2E] GET /api/assets/e2e_car.json -> {c_detail}");
        assert_eq!(c_detail, 200);
        assert!(b_detail.contains("VPW-E2E-01"));

        // 7. 带 Cookie 尝试写操作 → 必须 405
        let (c_write, _) = run_curl(&[
            "-sS", "--max-time", "15",
            "-b", cookie_jar.to_str().unwrap(),
            "-X", "POST",
            "-H", "Content-Type: application/json",
            "-d", "{}",
            "-w", "\n%{http_code}",
            &format!("{public_url}/api/assets"),
        ]);
        eprintln!("[E2E] POST /api/assets (authed write) -> {c_write}");
        assert_eq!(c_write, 405, "公网写请求必须 405 只读拦截");

        stop_agent();
        let _ = std::fs::remove_dir_all(&dir);
        eprintln!("[E2E] ✅ 全部 7 项公网端到端闭环验证通过！");
    }
}
