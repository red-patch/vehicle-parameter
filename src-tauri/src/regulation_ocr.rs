//! 法规标准库云端解析引擎（百度文档解析 Unlimited-OCR 2）与断点队列
//! 设计文档：docs/plans/2026-12-14-regulation-fulltext-search-design.md (v4 §3 & §4.4)

use crate::regulation_fts::{
    app_cache_dir, open_db_for_root, parsed_dir, parsed_file_path, read_parsed_file_checked,
    sha256_prefix16, upsert_parsed_doc_in_conn, utc_now_month, utc_now_rfc3339, ParsedFileRead,
    ParsedPage, ParsedRegulationDoc, PARSED_SCHEMA_VERSION,
};
use base64::Engine as _;
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::Request;
use hyper_util::rt::TokioIo;
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use tokio::net::TcpStream;
use tokio::sync::Mutex as AsyncMutex;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::{ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;

pub const OCR_PROVIDER: &str = "baidu-unlimited-ocr-v2";
pub const OCR_CONFIG_FILE: &str = "regulation_ocr_config.json";
pub const OCR_PROGRESS_EVENT: &str = "regulation-parse-progress";
pub const MONTHLY_QUOTA_PAGES: u32 = 2000;
pub const MONTHLY_CONFIRM_LIMIT: u32 = 1800;
pub const DEFAULT_BATCH_CONFIRM_THRESHOLD: u32 = 200;
const DIRECT_UPLOAD_MAX_BYTES: u64 = 30 * 1024 * 1024;
const MAX_PAGES_PER_CHUNK: u32 = 500;
const MIN_REQUEST_INTERVAL_MS: u64 = 550;
const POLL_INTERVAL_SECS: u64 = 5;
const MAX_CHUNK_POLL_SECS: u64 = 600;

// ==================== 本地凭证配置与全局月度账本（0600 + 原子 rename） ====================

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MonthlyUsageLedger {
    #[serde(default)]
    pub month: String,
    #[serde(default)]
    pub total_pages: u32,
    #[serde(default)]
    pub recorded_tasks: HashMap<String, u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OcrConfigFile {
    #[serde(default = "default_provider")]
    pub provider: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub secret_key: String,
    #[serde(default = "default_true")]
    pub auto_queue_enabled: bool,
    #[serde(default = "default_confirm_threshold")]
    pub batch_confirm_page_threshold: u32,
    #[serde(default)]
    pub monthly_usage: MonthlyUsageLedger,
}

fn default_provider() -> String {
    OCR_PROVIDER.to_string()
}
fn default_true() -> bool {
    true
}
fn default_confirm_threshold() -> u32 {
    DEFAULT_BATCH_CONFIRM_THRESHOLD
}

impl Default for OcrConfigFile {
    fn default() -> Self {
        Self {
            provider: default_provider(),
            api_key: String::new(),
            secret_key: String::new(),
            auto_queue_enabled: true,
            batch_confirm_page_threshold: DEFAULT_BATCH_CONFIRM_THRESHOLD,
            monthly_usage: MonthlyUsageLedger {
                month: utc_now_month(),
                total_pages: 0,
                recorded_tasks: HashMap::new(),
            },
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OcrConfigPublic {
    pub provider: String,
    pub has_api_key: bool,
    pub api_key_masked: String,
    pub has_secret_key: bool,
    pub secret_key_masked: String,
    pub auto_queue_enabled: bool,
    pub batch_confirm_page_threshold: u32,
    pub monthly_used_pages: u32,
    pub monthly_quota: u32,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SaveOcrConfigInput {
    pub api_key: Option<String>,
    pub secret_key: Option<String>,
    #[serde(default)]
    pub clear_credentials: bool,
    pub auto_queue_enabled: Option<bool>,
    pub batch_confirm_page_threshold: Option<u32>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TestOcrConnectionResult {
    pub ok: bool,
    pub message: String,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ParseTargetInput {
    pub sha256: String,
    pub file_name: String,
    pub file_size: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EstimateParseResult {
    pub actionable_count: usize,
    pub skipped_count: usize,
    pub estimated_pages: u32,
    pub estimated_fallback_count: usize,
    pub monthly_used_pages: u32,
    pub monthly_quota: u32,
    pub requires_confirmation: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueParseResult {
    pub queued_count: usize,
    pub skipped_count: usize,
    pub estimated_pages: u32,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FailedItemPayload {
    pub sha256: String,
    pub file_name: String,
    pub error: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParseQueueStatus {
    pub state: String, // "idle" | "running" | "paused"
    pub paused_reason: Option<String>, // "user" | "quota_exceeded" | "network_error" | null
    pub pending_count: usize,
    pub done_count: usize,
    pub failed_count: usize,
    pub current_sha256: Option<String>,
    pub current_file: Option<String>,
    pub current_chunk: usize,
    pub total_chunks: usize,
    pub monthly_used_pages: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub just_completed_sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed_item: Option<FailedItemPayload>,
}

fn config_io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn app_config_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法获取本机配置目录: {e}"))?;
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    }
    Ok(dir)
}

pub(crate) fn mask_secret(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 8 {
        return "****".to_string();
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}****{tail}")
}

fn normalize_monthly_usage(cfg: &mut OcrConfigFile, current_month: &str) {
    if cfg.monthly_usage.month != current_month {
        cfg.monthly_usage.month = current_month.to_string();
        cfg.monthly_usage.total_pages = 0;
        cfg.monthly_usage.recorded_tasks.clear();
    }
}

pub(crate) fn load_ocr_config_at(config_dir: &Path) -> OcrConfigFile {
    let path = config_dir.join(OCR_CONFIG_FILE);
    let mut cfg = match std::fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str::<OcrConfigFile>(&content).unwrap_or_default(),
        Err(_) => OcrConfigFile::default(),
    };
    normalize_monthly_usage(&mut cfg, &utc_now_month());
    cfg
}

pub(crate) fn save_ocr_config_at(config_dir: &Path, cfg: &OcrConfigFile) -> Result<(), String> {
    if !config_dir.exists() {
        std::fs::create_dir_all(config_dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    }
    let target = config_dir.join(OCR_CONFIG_FILE);
    let tmp = config_dir.join(format!(".{OCR_CONFIG_FILE}.tmp-{}", std::process::id()));
    let body =
        serde_json::to_string_pretty(cfg).map_err(|e| format!("序列化解析配置失败: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| format!("创建临时配置文件失败: {e}"))?;
        f.write_all(body.as_bytes())
            .map_err(|e| format!("写入临时配置文件失败: {e}"))?;
        f.sync_all().map_err(|e| format!("刷新临时配置文件失败: {e}"))?;
    }
    #[cfg(not(unix))]
    {
        let mut f = std::fs::File::create(&tmp).map_err(|e| format!("创建临时配置文件失败: {e}"))?;
        f.write_all(body.as_bytes())
            .map_err(|e| format!("写入临时配置文件失败: {e}"))?;
        f.sync_all().map_err(|e| format!("刷新临时配置文件失败: {e}"))?;
    }

    std::fs::rename(&tmp, &target).map_err(|e| format!("原子覆盖配置文件失败: {e}"))?;
    Ok(())
}

pub(crate) fn to_public_config(cfg: &OcrConfigFile) -> OcrConfigPublic {
    OcrConfigPublic {
        provider: cfg.provider.clone(),
        has_api_key: !cfg.api_key.trim().is_empty(),
        api_key_masked: mask_secret(&cfg.api_key),
        has_secret_key: !cfg.secret_key.trim().is_empty(),
        secret_key_masked: mask_secret(&cfg.secret_key),
        auto_queue_enabled: cfg.auto_queue_enabled,
        batch_confirm_page_threshold: cfg.batch_confirm_page_threshold,
        monthly_used_pages: cfg.monthly_usage.total_pages,
        monthly_quota: MONTHLY_QUOTA_PAGES,
    }
}

pub(crate) fn apply_save_config(
    config_dir: &Path,
    input: SaveOcrConfigInput,
) -> Result<OcrConfigPublic, String> {
    let _g = config_io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut cfg = load_ocr_config_at(config_dir);
    if input.clear_credentials {
        cfg.api_key.clear();
        cfg.secret_key.clear();
    } else {
        if let Some(k) = input.api_key {
            let t = k.trim();
            if !t.is_empty() {
                cfg.api_key = t.to_string();
            }
        }
        if let Some(s) = input.secret_key {
            let t = s.trim();
            if !t.is_empty() {
                cfg.secret_key = t.to_string();
            }
        }
    }
    if let Some(auto) = input.auto_queue_enabled {
        cfg.auto_queue_enabled = auto;
    }
    if let Some(th) = input.batch_confirm_page_threshold {
        cfg.batch_confirm_page_threshold = th.clamp(10, 2000);
    }
    save_ocr_config_at(config_dir, &cfg)?;
    // 凭证变更时清空 Token 缓存
    if let Ok(mut cache) = token_cache().lock() {
        *cache = None;
    }
    Ok(to_public_config(&cfg))
}

/// 按 `task_id` 去重记入本机全局月度耗页账本。
pub(crate) fn record_task_usage_at(
    config_dir: &Path,
    task_id: &str,
    cost_pages: u32,
) -> Result<u32, String> {
    if task_id.trim().is_empty() || cost_pages == 0 {
        return Ok(load_ocr_config_at(config_dir).monthly_usage.total_pages);
    }
    let _g = config_io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut cfg = load_ocr_config_at(config_dir);
    normalize_monthly_usage(&mut cfg, &utc_now_month());
    if !cfg.monthly_usage.recorded_tasks.contains_key(task_id) {
        cfg.monthly_usage
            .recorded_tasks
            .insert(task_id.to_string(), cost_pages);
        cfg.monthly_usage.total_pages = cfg.monthly_usage.total_pages.saturating_add(cost_pages);
        save_ocr_config_at(config_dir, &cfg)?;
    }
    Ok(cfg.monthly_usage.total_pages)
}

// ==================== 百度 API HTTP 传输与错误码分流 ====================

#[derive(Clone, Debug)]
struct CachedToken {
    api_key: String,
    token: String,
    expires_at: Instant,
}

fn token_cache() -> &'static Mutex<Option<CachedToken>> {
    static CACHE: OnceLock<Mutex<Option<CachedToken>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn rate_limiter() -> &'static AsyncMutex<Option<Instant>> {
    static LIMITER: OnceLock<AsyncMutex<Option<Instant>>> = OnceLock::new();
    LIMITER.get_or_init(|| AsyncMutex::new(None))
}

async fn pace_baidu_request() {
    let mut last = rate_limiter().lock().await;
    if let Some(prev) = *last {
        let elapsed = prev.elapsed();
        let min_gap = Duration::from_millis(MIN_REQUEST_INTERVAL_MS);
        if elapsed < min_gap {
            tokio::time::sleep(min_gap - elapsed).await;
        }
    }
    *last = Some(Instant::now());
}

fn form_encode(pairs: &[(&str, &str)]) -> String {
    use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
    pairs
        .iter()
        .map(|(k, v)| {
            format!(
                "{}={}",
                utf8_percent_encode(k, NON_ALPHANUMERIC),
                utf8_percent_encode(v, NON_ALPHANUMERIC)
            )
        })
        .collect::<Vec<_>>()
        .join("&")
}

#[derive(Debug, Clone)]
pub(crate) struct HttpResp {
    pub status: u16,
    pub body: Vec<u8>,
}

async fn https_request(
    method: &str,
    url: &str,
    content_type: Option<&str>,
    body: Option<Vec<u8>>,
    timeout_secs: u64,
) -> Result<HttpResp, String> {
    let _ = tokio_rustls::rustls::crypto::ring::default_provider().install_default();

    let mut current_url = url.to_string();
    for _redirect in 0..4 {
        let uri: hyper::Uri = current_url
            .parse()
            .map_err(|e| format!("无效 URL ({current_url}): {e}"))?;
        let scheme = uri.scheme_str().unwrap_or("https");
        let host = uri
            .host()
            .ok_or_else(|| format!("URL 缺少主机名: {current_url}"))?
            .to_string();
        let port = uri
            .port_u16()
            .unwrap_or(if scheme == "http" { 80 } else { 443 });
        let path_and_query = uri
            .path_and_query()
            .map(|p| p.as_str())
            .unwrap_or("/")
            .to_string();

        let connect_fut = async {
            let tcp = TcpStream::connect((host.as_str(), port))
                .await
                .map_err(|e| format!("连接 {host}:{port} 失败: {e}"))?;

            let mut req_builder = Request::builder()
                .method(method)
                .uri(&path_and_query)
                .header("Host", &host)
                .header("User-Agent", "VPW-Regulation-OCR/1.0")
                .header("Accept", "application/json, */*");
            if let Some(ct) = content_type {
                req_builder = req_builder.header("Content-Type", ct);
            }
            let payload_bytes = body.clone().unwrap_or_default();
            if method == "POST" {
                req_builder = req_builder.header("Content-Length", payload_bytes.len().to_string());
            }

            let resp_head_and_body = if scheme == "https" {
                let mut roots = RootCertStore::empty();
                roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
                let tls_cfg = ClientConfig::builder()
                    .with_root_certificates(roots)
                    .with_no_client_auth();
                let connector = TlsConnector::from(Arc::new(tls_cfg));
                let server_name = ServerName::try_from(host.clone())
                    .map_err(|_| format!("无效 TLS 主机名: {host}"))?;
                let tls = connector
                    .connect(server_name, tcp)
                    .await
                    .map_err(|e| format!("TLS 握手失败: {e}"))?;

                let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tls))
                    .await
                    .map_err(|e| format!("HTTP 握手失败: {e}"))?;
                tokio::spawn(async move {
                    let _ = conn.await;
                });

                let req = req_builder
                    .body(Full::new(Bytes::from(payload_bytes)))
                    .map_err(|e| format!("构造请求失败: {e}"))?;
                let resp: hyper::Response<Incoming> = sender
                    .send_request(req)
                    .await
                    .map_err(|e| format!("发送请求失败: {e}"))?;
                let status = resp.status().as_u16();
                let location = resp
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string());
                let bytes = resp
                    .into_body()
                    .collect()
                    .await
                    .map_err(|e| format!("读取响应体失败: {e}"))?
                    .to_bytes()
                    .to_vec();
                (status, location, bytes)
            } else {
                let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(tcp))
                    .await
                    .map_err(|e| format!("HTTP 握手失败: {e}"))?;
                tokio::spawn(async move {
                    let _ = conn.await;
                });
                let req = req_builder
                    .body(Full::new(Bytes::from(payload_bytes)))
                    .map_err(|e| format!("构造请求失败: {e}"))?;
                let resp: hyper::Response<Incoming> = sender
                    .send_request(req)
                    .await
                    .map_err(|e| format!("发送请求失败: {e}"))?;
                let status = resp.status().as_u16();
                let location = resp
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string());
                let bytes = resp
                    .into_body()
                    .collect()
                    .await
                    .map_err(|e| format!("读取响应体失败: {e}"))?
                    .to_bytes()
                    .to_vec();
                (status, location, bytes)
            };

            Ok::<(u16, Option<String>, Vec<u8>), String>(resp_head_and_body)
        };

        let (status, location, resp_bytes) =
            tokio::time::timeout(Duration::from_secs(timeout_secs), connect_fut)
                .await
                .map_err(|_| "网络请求超时".to_string())??;

        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if let Some(loc) = location {
                current_url = loc;
                continue;
            }
        }
        return Ok(HttpResp {
            status,
            body: resp_bytes,
        });
    }
    Err("重定向次数过多".into())
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum BaiduApiOutcome<T> {
    Ok(T),
    TokenExpired,
    TransientError(String),
    QuotaExceeded(String),
    ExceedsLimit(String),
    UnparseableFile(String),
}

/// 百度接口错误码分流判定（纯函数，供生产与单测共用）。
pub(crate) fn classify_baidu_error(
    http_status: u16,
    error_code: Option<i64>,
    error_msg: &str,
) -> BaiduApiOutcome<()> {
    if http_status == 429 || http_status >= 500 {
        return BaiduApiOutcome::TransientError(format!("HTTP {http_status}: {error_msg}"));
    }
    if let Some(code) = error_code {
        match code {
            // 百度 Unlimited-OCR 2 成功响应固定携带 error_code: 0, error_msg: "success"
            0 => {}
            110 | 111 => return BaiduApiOutcome::TokenExpired,
            18 => return BaiduApiOutcome::TransientError(format!("QPS 限流 ({code}): {error_msg}")),
            17 | 19 => {
                return BaiduApiOutcome::QuotaExceeded(format!(
                    "百度文档解析额度已耗尽 ({code}): {error_msg}"
                ))
            }
            216202 | 282004 | 282110 => {
                let lower = error_msg.to_ascii_lowercase();
                if lower.contains("page")
                    || lower.contains("size")
                    || error_msg.contains("页")
                    || error_msg.contains("大小")
                    || error_msg.contains("500")
                {
                    return BaiduApiOutcome::ExceedsLimit(format!(
                        "超出单次提交上限 ({code}): {error_msg}"
                    ));
                }
                return BaiduApiOutcome::UnparseableFile(format!("文件无法解析 ({code}): {error_msg}"));
            }
            _ => {
                let lower = error_msg.to_ascii_lowercase();
                if error_msg.contains("额度") || lower.contains("quota") || lower.contains("limit reached") {
                    return BaiduApiOutcome::QuotaExceeded(format!("额度不足 ({code}): {error_msg}"));
                }
                if error_msg.contains("超限")
                    || error_msg.contains("页数")
                    || error_msg.contains("500")
                    || lower.contains("too large")
                {
                    return BaiduApiOutcome::ExceedsLimit(format!("超出单次上限 ({code}): {error_msg}"));
                }
                return BaiduApiOutcome::UnparseableFile(format!("百度 API 错误 ({code}): {error_msg}"));
            }
        }
    }
    if http_status >= 400 {
        return BaiduApiOutcome::UnparseableFile(format!("HTTP {http_status}: {error_msg}"));
    }
    BaiduApiOutcome::Ok(())
}

async fn fetch_baidu_token(api_key: &str, secret_key: &str, force_refresh: bool) -> Result<String, String> {
    if !force_refresh {
        if let Ok(guard) = token_cache().lock() {
            if let Some(ref cached) = *guard {
                if cached.api_key == api_key && Instant::now() < cached.expires_at {
                    return Ok(cached.token.clone());
                }
            }
        }
    }

    let body = form_encode(&[
        ("grant_type", "client_credentials"),
        ("client_id", api_key),
        ("client_secret", secret_key),
    ]);
    let resp = https_request(
        "POST",
        "https://aip.baidubce.com/oauth/2.0/token",
        Some("application/x-www-form-urlencoded"),
        Some(body.into_bytes()),
        30,
    )
    .await?;

    let val: serde_json::Value =
        serde_json::from_slice(&resp.body).map_err(|e| format!("解析百度 Token 响应失败: {e}"))?;
    if let Some(token) = val.get("access_token").and_then(|v| v.as_str()) {
        let expires_in = val.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(2_592_000);
        let ttl = expires_in.saturating_sub(600).max(60);
        if let Ok(mut guard) = token_cache().lock() {
            *guard = Some(CachedToken {
                api_key: api_key.to_string(),
                token: token.to_string(),
                expires_at: Instant::now() + Duration::from_secs(ttl),
            });
        }
        return Ok(token.to_string());
    }
    let err = val
        .get("error_description")
        .or_else(|| val.get("error"))
        .and_then(|v| v.as_str())
        .unwrap_or("未知鉴权错误");
    Err(format!("获取百度 access_token 失败: {err}"))
}

#[derive(Debug, Clone)]
pub(crate) struct QueryTaskResp {
    pub status: String, // "pending" | "running" | "success" | "failed"
    pub cost_page_num: u32,
    pub parse_result_url: Option<String>,
    pub markdown_url: Option<String>,
    pub task_error: Option<String>,
}

async fn submit_baidu_task_once(
    access_token: &str,
    pdf_bytes: &[u8],
    file_name: &str,
) -> BaiduApiOutcome<String> {
    pace_baidu_request().await;
    let b64 = base64::engine::general_purpose::STANDARD.encode(pdf_bytes);
    let safe_name = if file_name.to_ascii_lowercase().ends_with(".pdf") {
        file_name.to_string()
    } else {
        format!("{file_name}.pdf")
    };
    let form = form_encode(&[
        ("file_data", &b64),
        ("file_name", &safe_name),
        ("angle_adjust", "true"),
        ("erase_watermark", "true"),
        ("erase_seal", "false"),
    ]);
    let url = format!(
        "https://aip.baidubce.com/rest/2.0/brain/online/v2/unlimited-ocr-parser/task?access_token={access_token}"
    );
    let resp = match https_request(
        "POST",
        &url,
        Some("application/x-www-form-urlencoded"),
        Some(form.into_bytes()),
        120,
    )
    .await
    {
        Ok(r) => r,
        Err(e) => return BaiduApiOutcome::TransientError(e),
    };
    parse_submit_response(resp.status, &resp.body)
}

pub(crate) fn parse_submit_response(http_status: u16, body: &[u8]) -> BaiduApiOutcome<String> {
    let val: serde_json::Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(_) => {
            if http_status >= 500 || http_status == 429 {
                return BaiduApiOutcome::TransientError(format!("HTTP {http_status}"));
            }
            return BaiduApiOutcome::UnparseableFile(format!(
                "提交响应非合法 JSON (HTTP {http_status})"
            ));
        }
    };
    let error_code = val.get("error_code").and_then(|v| v.as_i64());
    let error_msg = val
        .get("error_msg")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    match classify_baidu_error(http_status, error_code, error_msg) {
        BaiduApiOutcome::Ok(()) => {}
        BaiduApiOutcome::TokenExpired => return BaiduApiOutcome::TokenExpired,
        BaiduApiOutcome::TransientError(e) => return BaiduApiOutcome::TransientError(e),
        BaiduApiOutcome::QuotaExceeded(e) => return BaiduApiOutcome::QuotaExceeded(e),
        BaiduApiOutcome::ExceedsLimit(e) => return BaiduApiOutcome::ExceedsLimit(e),
        BaiduApiOutcome::UnparseableFile(e) => return BaiduApiOutcome::UnparseableFile(e),
    }
    if let Some(tid) = val
        .get("result")
        .and_then(|r| r.get("task_id"))
        .and_then(|v| v.as_str())
    {
        BaiduApiOutcome::Ok(tid.to_string())
    } else {
        BaiduApiOutcome::UnparseableFile("提交响应缺少 result.task_id".into())
    }
}

async fn query_baidu_task_once(access_token: &str, task_id: &str) -> BaiduApiOutcome<QueryTaskResp> {
    pace_baidu_request().await;
    let form = form_encode(&[("task_id", task_id)]);
    let url = format!(
        "https://aip.baidubce.com/rest/2.0/brain/online/v2/unlimited-ocr-parser/task/query?access_token={access_token}"
    );
    let resp = match https_request(
        "POST",
        &url,
        Some("application/x-www-form-urlencoded"),
        Some(form.into_bytes()),
        45,
    )
    .await
    {
        Ok(r) => r,
        Err(e) => return BaiduApiOutcome::TransientError(e),
    };
    parse_query_response(resp.status, &resp.body)
}

pub(crate) fn parse_query_response(http_status: u16, body: &[u8]) -> BaiduApiOutcome<QueryTaskResp> {
    let val: serde_json::Value = match serde_json::from_slice(body) {
        Ok(v) => v,
        Err(_) => {
            if http_status >= 500 || http_status == 429 {
                return BaiduApiOutcome::TransientError(format!("HTTP {http_status}"));
            }
            return BaiduApiOutcome::UnparseableFile(format!(
                "轮询响应非合法 JSON (HTTP {http_status})"
            ));
        }
    };
    let error_code = val.get("error_code").and_then(|v| v.as_i64());
    let error_msg = val
        .get("error_msg")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    match classify_baidu_error(http_status, error_code, error_msg) {
        BaiduApiOutcome::Ok(()) => {}
        BaiduApiOutcome::TokenExpired => return BaiduApiOutcome::TokenExpired,
        BaiduApiOutcome::TransientError(e) => return BaiduApiOutcome::TransientError(e),
        BaiduApiOutcome::QuotaExceeded(e) => return BaiduApiOutcome::QuotaExceeded(e),
        BaiduApiOutcome::ExceedsLimit(e) => return BaiduApiOutcome::ExceedsLimit(e),
        BaiduApiOutcome::UnparseableFile(e) => return BaiduApiOutcome::UnparseableFile(e),
    }
    let result = match val.get("result") {
        Some(r) => r,
        None => return BaiduApiOutcome::UnparseableFile("轮询响应缺少 result".into()),
    };
    let status = result
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("pending")
        .to_string();
    let cost_page_num = result
        .get("cost_page_num")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;
    let parse_result_url = result
        .get("parse_result_url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let markdown_url = result
        .get("markdown_url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let task_error = result
        .get("task_error")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    if status == "failed" {
        let msg = task_error.clone().unwrap_or_else(|| "云端解析返回 failed".into());
        if msg.contains("额度") || msg.to_ascii_lowercase().contains("quota") {
            return BaiduApiOutcome::QuotaExceeded(msg);
        }
    }

    BaiduApiOutcome::Ok(QueryTaskResp {
        status,
        cost_page_num,
        parse_result_url,
        markdown_url,
        task_error,
    })
}

// ==================== PDF 页数估算与自适应切片 ====================

/// 轻量读取 PDF 总页数（失败返回 None，不报错）。
pub(crate) fn try_pdf_page_count(path: &Path) -> Option<u32> {
    let bytes = std::fs::read(path).ok()?;
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let doc = lopdf::Document::load_mem(&bytes).ok()?;
        let count = doc.get_pages().len();
        if count > 0 {
            Some(count as u32)
        } else {
            None
        }
    }))
    .ok()
    .flatten()
}

pub(crate) fn fallback_estimate_pages(file_size: u64) -> u32 {
    let est = file_size.div_ceil(500_000) as u32;
    est.max(30)
}

#[derive(Clone, Debug)]
pub(crate) struct PdfChunkSlice {
    pub start_page: u32, // 1-based inclusive
    pub end_page: u32,   // 1-based inclusive
    pub bytes: Vec<u8>,
}

fn slice_pdf_with_lopdf(
    source_bytes: &[u8],
    start_page: u32,
    end_page: u32,
) -> Result<Vec<u8>, String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut doc = lopdf::Document::load_mem(source_bytes)
            .map_err(|e| format!("lopdf 加载失败: {e}"))?;
        let total = doc.get_pages().len() as u32;
        let to_delete: Vec<u32> = (1..=total)
            .filter(|&p| p < start_page || p > end_page)
            .collect();
        doc.delete_pages(&to_delete);
        // 关键：必须回收未引用的高分辨率图像与字体对象，防止切片后体积不减反增
        doc.prune_objects();
        let mut out = Vec::new();
        doc.save_to(&mut out)
            .map_err(|e| format!("lopdf 序列化切片失败: {e}"))?;
        Ok(out)
    }))
    .map_err(|_| "lopdf 切片发生内部 panic".to_string())?
}

#[cfg(target_os = "macos")]
fn jxa_pdf_page_count(path: &Path) -> Option<u32> {
    let script = r#"
ObjC.import('PDFKit');
function run(argv) {
  var url = $.NSURL.fileURLWithPath(argv[0]);
  var doc = $.PDFDocument.alloc.initWithURL(url);
  if (!doc || doc.isNil()) return "0";
  return String(doc.pageCount);
}
"#;
    let out = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script, "--"])
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    s.parse::<u32>().ok().filter(|&n| n > 0)
}

#[cfg(target_os = "macos")]
fn slice_pdf_with_jxa(path: &Path, start_page: u32, end_page: u32) -> Result<Vec<u8>, String> {
    let tmp_out = std::env::temp_dir().join(format!(
        "vpw-jxa-chunk-{}-{}-{}.pdf",
        std::process::id(),
        start_page,
        end_page
    ));
    let script = r#"
ObjC.import('PDFKit');
function run(argv) {
  var inUrl = $.NSURL.fileURLWithPath(argv[0]);
  var outPath = argv[1];
  var start1 = parseInt(argv[2], 10);
  var end1 = parseInt(argv[3], 10);
  var src = $.PDFDocument.alloc.initWithURL(inUrl);
  if (!src || src.isNil()) throw new Error('无法打开源 PDF');
  var dst = $.PDFDocument.alloc.init;
  var idx = 0;
  for (var p = start1; p <= end1; p++) {
    var page = src.pageAtIndex(p - 1);
    if (page && !page.isNil()) {
      dst.insertPageAtIndex(page, idx);
      idx++;
    }
  }
  if (!dst.writeToFile(outPath)) throw new Error('写入切片 PDF 失败');
  return 'ok';
}
"#;
    let out = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script, "--"])
        .arg(path)
        .arg(&tmp_out)
        .arg(start_page.to_string())
        .arg(end_page.to_string())
        .output()
        .map_err(|e| format!("调用 macOS PDFKit 拆分失败: {e}"))?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&tmp_out);
        return Err(format!(
            "macOS PDFKit 拆分失败: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let bytes = std::fs::read(&tmp_out).map_err(|e| format!("读取切片临时文件失败: {e}"))?;
    let _ = std::fs::remove_file(&tmp_out);
    Ok(bytes)
}

/// 自适应切片：先尝试 lopdf + prune_objects()；若加载失败，macOS 走 JXA PDFKit 兜底，Windows 诚实降级报错。
pub(crate) fn build_adaptive_pdf_chunks(path: &Path) -> Result<Vec<PdfChunkSlice>, String> {
    let source_bytes = std::fs::read(path).map_err(|e| format!("读取 PDF 失败: {e}"))?;
    let file_size = source_bytes.len() as u64;

    enum Splitter {
        Lopdf(u32),
        #[cfg(target_os = "macos")]
        MacJxa(u32),
    }

    let splitter = if let Some(n) = try_pdf_page_count(path) {
        Splitter::Lopdf(n)
    } else {
        #[cfg(target_os = "macos")]
        {
            if let Some(n) = jxa_pdf_page_count(path) {
                Splitter::MacJxa(n)
            } else {
                return Err("超大 PDF 无法自动拆分，请使用外部工具拆分后导入".into());
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            return Err("超大 PDF 无法自动拆分，请使用外部工具拆分后导入".into());
        }
    };

    let total_pages = match splitter {
        Splitter::Lopdf(n) => n,
        #[cfg(target_os = "macos")]
        Splitter::MacJxa(n) => n,
    };

    let target_chunks = (file_size.div_ceil(25 * 1024 * 1024) as u32).max(1);
    let init_step = total_pages
        .div_ceil(target_chunks)
        .clamp(1, 80)
        .min(MAX_PAGES_PER_CHUNK);

    let mut chunks: Vec<PdfChunkSlice> = Vec::new();
    let mut cur = 1u32;
    while cur <= total_pages {
        let mut step = init_step.min(total_pages - cur + 1);
        loop {
            let end = cur + step - 1;
            let slice_bytes = match splitter {
                Splitter::Lopdf(_) => slice_pdf_with_lopdf(&source_bytes, cur, end)?,
                #[cfg(target_os = "macos")]
                Splitter::MacJxa(_) => slice_pdf_with_jxa(path, cur, end)?,
            };
            if (slice_bytes.len() as u64) <= DIRECT_UPLOAD_MAX_BYTES {
                chunks.push(PdfChunkSlice {
                    start_page: cur,
                    end_page: end,
                    bytes: slice_bytes,
                });
                cur = end + 1;
                break;
            }
            if step == 1 {
                return Err("单页扫描图像超过 30 MB 无法提交".into());
            }
            step = (step / 2).max(1);
        }
    }

    Ok(chunks)
}

// ==================== 百度按页结果合并与跨页 H1-H4 标题栈 ====================

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawChunkPage {
    pub baidu_page_num: u32, // 0-based
    pub markdown: String,
    #[serde(default)]
    pub title_events: Vec<(u8, String)>, // (level 1..=4, title text)
}

fn md_heading_line_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\s*(#{1,4})\s+(.+?)\s*$").expect("md heading line regex"))
}

/// 从百度 `parse_result_url` 返回的 JSON 中提取 0-based 页面与标题事件。
pub(crate) fn extract_raw_pages_from_baidu_json(raw_json: &str) -> Result<Vec<RawChunkPage>, String> {
    let val: serde_json::Value =
        serde_json::from_str(raw_json).map_err(|e| format!("解析百度结果 JSON 失败: {e}"))?;

    let pages_arr = val
        .get("pages")
        .or_else(|| val.get("result").and_then(|r| r.get("pages")))
        .and_then(|v| v.as_array())
        .ok_or_else(|| "百度解析结果缺少 pages 数组".to_string())?;

    let mut out = Vec::with_capacity(pages_arr.len());
    for (idx, p) in pages_arr.iter().enumerate() {
        let baidu_page_num = p
            .get("page_num")
            .and_then(|v| v.as_u64())
            .map(|n| n as u32)
            .unwrap_or(idx as u32);
        let markdown = p
            .get("markdown")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();

        let mut title_events: Vec<(u8, String)> = Vec::new();
        if let Some(layouts) = p.get("layouts").and_then(|v| v.as_array()) {
            for item in layouts {
                let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if kind.eq_ignore_ascii_case("title") {
                    let sub = item.get("sub_type").and_then(|v| v.as_str()).unwrap_or("");
                    let level: u8 = match sub {
                        "title_1" | "doc_title" => 1,
                        "title_2" => 2,
                        "title_3" => 3,
                        "title_4" => 4,
                        _ => 2,
                    };
                    let txt = item
                        .get("text")
                        .or_else(|| item.get("markdown"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .trim_start_matches('#')
                        .trim()
                        .to_string();
                    if !txt.is_empty() {
                        title_events.push((level, txt));
                    }
                }
            }
        }
        // 回退匹配 Markdown `^#{1,4}\s+`
        if title_events.is_empty() {
            for line in markdown.lines() {
                if let Some(caps) = md_heading_line_re().captures(line) {
                    let level = caps[1].len().min(4) as u8;
                    let txt = caps[2].trim().to_string();
                    if !txt.is_empty() {
                        title_events.push((level, txt));
                    }
                }
            }
        }

        out.push(RawChunkPage {
            baidu_page_num,
            markdown,
            title_events,
        });
    }
    Ok(out)
}

/// 将多个分片的 `(chunk_start_page_1based, Vec<RawChunkPage>)` 合并为全文档 1-based `Vec<ParsedPage>`，
/// 并跨页维护 H1–H4 标题栈。
pub(crate) fn merge_chunks_with_heading_stack(
    chunks: Vec<(u32, Vec<RawChunkPage>)>,
) -> Vec<ParsedPage> {
    let mut flat: Vec<(u32, RawChunkPage)> = Vec::new();
    for (chunk_start_1based, raw_pages) in chunks {
        for rp in raw_pages {
            // 严格公式：originalPageNum = chunkStartPage1Based + baiduPageNum (0-based)
            let orig_page = chunk_start_1based.saturating_add(rp.baidu_page_num);
            flat.push((orig_page, rp));
        }
    }
    flat.sort_by_key(|(p, _)| *p);

    let mut stack: [Option<String>; 4] = [None, None, None, None];
    let mut out: Vec<ParsedPage> = Vec::with_capacity(flat.len());

    for (page_num, rp) in flat {
        for (lvl, txt) in &rp.title_events {
            let idx = (lvl.clamp(&1, &4) - 1) as usize;
            stack[idx] = Some(txt.clone());
            for slot in &mut stack[idx + 1..] {
                *slot = None;
            }
        }
        let headings: Vec<String> = stack.iter().filter_map(|s| s.clone()).collect();
        out.push(ParsedPage {
            page_num,
            headings,
            markdown: rp.markdown,
        });
    }
    out
}

/// 原子落盘 `{regRoot}/_parsed/<hash16>.json`（同目录临时文件 + sync_all + rename）。
pub(crate) fn write_parsed_doc_atomic(root: &str, doc: &ParsedRegulationDoc) -> Result<PathBuf, String> {
    let dir = parsed_dir(root);
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建 _parsed 目录: {e}"))?;
    }
    let h16 = sha256_prefix16(&doc.sha256);
    let target = parsed_file_path(root, &doc.sha256);
    let tmp = dir.join(format!(".tmp-{h16}-{}.json", std::process::id()));
    let body =
        serde_json::to_string_pretty(doc).map_err(|e| format!("序列化解析产物失败: {e}"))?;
    let mut f = std::fs::File::create(&tmp).map_err(|e| format!("创建临时解析文件失败: {e}"))?;
    f.write_all(body.as_bytes())
        .map_err(|e| format!("写入临时解析文件失败: {e}"))?;
    f.sync_all()
        .map_err(|e| format!("刷新临时解析文件失败: {e}"))?;
    std::fs::rename(&tmp, &target).map_err(|e| format!("原子落盘解析文件失败: {e}"))?;
    Ok(target)
}

// ==================== 前置估算与入队逻辑 ====================

/// 判断某文件是否已被有效解析产物覆盖（兼容 `forceReparse` 与多端同步时间戳比较）。
pub(crate) fn is_already_covered_by_parsed_file(
    root: &str,
    sha256: &str,
    force_reparse: bool,
    enqueued_at: Option<&str>,
) -> bool {
    let path = parsed_file_path(root, sha256);
    match read_parsed_file_checked(&path, Some(sha256)) {
        ParsedFileRead::Ok(doc) => {
            if !force_reparse {
                return true;
            }
            if let Some(enq) = enqueued_at {
                // 严格按 UTC RFC3339 秒级字符串序比较：parsedAt > enqueued_at 才跳过
                doc.parsed_at.as_str() > enq
            } else {
                false
            }
        }
        _ => false,
    }
}

pub(crate) fn estimate_parse_blocking(
    config_dir: &Path,
    cache_dir: &Path,
    root: &str,
    targets: &[ParseTargetInput],
    force_reparse: bool,
    retry_failed: bool,
) -> Result<EstimateParseResult, String> {
    let cfg = load_ocr_config_at(config_dir);
    let conn = open_db_for_root(cache_dir, root)?;

    let mut actionable_count = 0usize;
    let mut skipped_count = 0usize;
    let mut estimated_pages = 0u32;
    let mut estimated_fallback_count = 0usize;

    for t in targets {
        let sha = t.sha256.trim().to_ascii_lowercase();
        if sha.len() != 64 || t.file_name.trim().is_empty() {
            skipped_count += 1;
            continue;
        }
        let job_status: Option<String> = conn
            .query_row(
                "SELECT status FROM parse_jobs WHERE sha256 = ?1",
                params![sha],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);

        if matches!(job_status.as_deref(), Some("pending") | Some("running")) {
            skipped_count += 1;
            continue;
        }
        if job_status.as_deref() == Some("failed") && !retry_failed && !force_reparse {
            skipped_count += 1;
            continue;
        }
        if !force_reparse && is_already_covered_by_parsed_file(root, &sha, false, None) {
            skipped_count += 1;
            continue;
        }

        let full_path = Path::new(root).join(&t.file_name);
        if !full_path.is_file() {
            skipped_count += 1;
            continue;
        }
        if let Ok(meta) = std::fs::metadata(&full_path) {
            if crate::regulations::is_dataless(&meta) {
                skipped_count += 1;
                continue;
            }
        }

        actionable_count += 1;
        if let Some(pages) = try_pdf_page_count(&full_path) {
            estimated_pages = estimated_pages.saturating_add(pages);
        } else {
            estimated_fallback_count += 1;
            estimated_pages = estimated_pages.saturating_add(fallback_estimate_pages(t.file_size));
        }
    }

    let monthly_used = cfg.monthly_usage.total_pages;
    let requires_confirmation = actionable_count > 0
        && (estimated_pages > cfg.batch_confirm_page_threshold
            || monthly_used.saturating_add(estimated_pages) > MONTHLY_CONFIRM_LIMIT);

    Ok(EstimateParseResult {
        actionable_count,
        skipped_count,
        estimated_pages,
        estimated_fallback_count,
        monthly_used_pages: monthly_used,
        monthly_quota: MONTHLY_QUOTA_PAGES,
        requires_confirmation,
    })
}

pub(crate) fn enqueue_parse_in_db(
    cache_dir: &Path,
    root: &str,
    targets: &[ParseTargetInput],
    force_reparse: bool,
    retry_failed: bool,
) -> Result<EnqueueParseResult, String> {
    let mut conn = open_db_for_root(cache_dir, root)?;
    let now = utc_now_rfc3339();
    let mut queued_count = 0usize;
    let mut skipped_count = 0usize;
    let mut estimated_pages = 0u32;

    for t in targets {
        let sha = t.sha256.trim().to_ascii_lowercase();
        if sha.len() != 64 || t.file_name.trim().is_empty() {
            skipped_count += 1;
            continue;
        }
        let job_status: Option<String> = conn
            .query_row(
                "SELECT status FROM parse_jobs WHERE sha256 = ?1",
                params![sha],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);

        if matches!(job_status.as_deref(), Some("pending") | Some("running")) {
            skipped_count += 1;
            continue;
        }
        if job_status.as_deref() == Some("failed") && !retry_failed && !force_reparse {
            skipped_count += 1;
            continue;
        }
        if !force_reparse && is_already_covered_by_parsed_file(root, &sha, false, None) {
            skipped_count += 1;
            continue;
        }

        let full_path = Path::new(root).join(&t.file_name);
        if !full_path.is_file() {
            skipped_count += 1;
            continue;
        }
        let est_pages = try_pdf_page_count(&full_path)
            .unwrap_or_else(|| fallback_estimate_pages(t.file_size));

        let tx = conn
            .transaction()
            .map_err(|e| format!("开启入队事务失败: {e}"))?;
        if force_reparse {
            tx.execute("DELETE FROM parse_chunks WHERE sha256 = ?1", params![sha])
                .map_err(|e| format!("清理旧分片断点失败: {e}"))?;
        }
        tx.execute(
            "INSERT INTO parse_jobs
               (sha256, file_name, file_size, estimated_pages, status, force_reparse, enqueued_at, total_chunks, done_chunks, error_message, updated_at)
             VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, 0, 0, NULL, ?6)
             ON CONFLICT(sha256) DO UPDATE SET
               file_name = excluded.file_name,
               file_size = excluded.file_size,
               estimated_pages = excluded.estimated_pages,
               status = 'pending',
               force_reparse = excluded.force_reparse,
               enqueued_at = excluded.enqueued_at,
               error_message = NULL,
               updated_at = excluded.updated_at",
            params![
                sha,
                t.file_name,
                t.file_size as i64,
                est_pages as i64,
                if force_reparse { 1i64 } else { 0i64 },
                now
            ],
        )
        .map_err(|e| format!("写入解析任务失败: {e}"))?;
        tx.commit().map_err(|e| format!("提交入队事务失败: {e}"))?;

        queued_count += 1;
        estimated_pages = estimated_pages.saturating_add(est_pages);
    }

    Ok(EnqueueParseResult {
        queued_count,
        skipped_count,
        estimated_pages,
    })
}

// ==================== 全局队列运行时状态与后台 Worker ====================

#[derive(Default)]
struct QueueRuntime {
    active_root: Option<String>,
    state: String, // "idle" | "running" | "paused"
    paused_reason: Option<String>,
    current_sha256: Option<String>,
    current_file: Option<String>,
    current_chunk: usize,
    total_chunks: usize,
    cancel_flag: Option<Arc<AtomicBool>>,
}

fn queue_runtime() -> &'static Mutex<QueueRuntime> {
    static RT: OnceLock<Mutex<QueueRuntime>> = OnceLock::new();
    RT.get_or_init(|| {
        Mutex::new(QueueRuntime {
            state: "idle".into(),
            ..Default::default()
        })
    })
}

fn build_queue_status(
    config_dir: &Path,
    cache_dir: &Path,
    root: &str,
    just_completed_sha256: Option<String>,
    failed_item: Option<FailedItemPayload>,
) -> ParseQueueStatus {
    let monthly_used = load_ocr_config_at(config_dir).monthly_usage.total_pages;
    let (pending_count, done_count, failed_count) = match open_db_for_root(cache_dir, root) {
        Ok(conn) => {
            let pending: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM parse_jobs WHERE status IN ('pending', 'running')",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let done: i64 = conn
                .query_row("SELECT COUNT(*) FROM parsed_docs", [], |r| r.get(0))
                .unwrap_or(0);
            let failed: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM parse_jobs WHERE status = 'failed'",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            (
                pending.max(0) as usize,
                done.max(0) as usize,
                failed.max(0) as usize,
            )
        }
        Err(_) => (0, 0, 0),
    };

    let rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
    let same_root = rt.active_root.as_deref() == Some(root);
    ParseQueueStatus {
        state: if same_root {
            rt.state.clone()
        } else {
            "idle".into()
        },
        paused_reason: if same_root {
            rt.paused_reason.clone()
        } else {
            None
        },
        pending_count,
        done_count,
        failed_count,
        current_sha256: if same_root {
            rt.current_sha256.clone()
        } else {
            None
        },
        current_file: if same_root {
            rt.current_file.clone()
        } else {
            None
        },
        current_chunk: if same_root { rt.current_chunk } else { 0 },
        total_chunks: if same_root { rt.total_chunks } else { 0 },
        monthly_used_pages: monthly_used,
        just_completed_sha256,
        failed_item,
    }
}

fn emit_progress(
    app: &tauri::AppHandle,
    config_dir: &Path,
    cache_dir: &Path,
    root: &str,
    just_completed_sha256: Option<String>,
    failed_item: Option<FailedItemPayload>,
) {
    let payload = build_queue_status(
        config_dir,
        cache_dir,
        root,
        just_completed_sha256,
        failed_item,
    );
    let _ = app.emit(OCR_PROGRESS_EVENT, payload);
}

fn spawn_worker_if_needed(app: tauri::AppHandle, root: String) {
    let cancel_flag = {
        let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
        if rt.state == "running" && rt.active_root.as_deref() == Some(root.as_str()) {
            return;
        }
        // 切换资产库时取消旧库在途队列
        if let Some(old) = rt.cancel_flag.take() {
            old.store(true, Ordering::SeqCst);
        }
        let flag = Arc::new(AtomicBool::new(false));
        rt.active_root = Some(root.clone());
        rt.state = "running".into();
        rt.paused_reason = None;
        rt.cancel_flag = Some(flag.clone());
        flag
    };

    tauri::async_runtime::spawn(async move {
        run_queue_worker(app, root, cancel_flag).await;
    });
}

struct NextJob {
    sha256: String,
    file_name: String,
    force_reparse: bool,
    enqueued_at: String,
}

fn pick_next_job(conn: &Connection) -> Option<NextJob> {
    conn.query_row(
        "SELECT sha256, file_name, force_reparse, enqueued_at
         FROM parse_jobs
         WHERE status IN ('running', 'pending')
         ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, enqueued_at ASC
         LIMIT 1",
        [],
        |r| {
            Ok(NextJob {
                sha256: r.get(0)?,
                file_name: r.get(1)?,
                force_reparse: r.get::<_, i64>(2)? != 0,
                enqueued_at: r.get(3)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

fn mark_job_failed(conn: &Connection, sha256: &str, err: &str) {
    let now = utc_now_rfc3339();
    let _ = conn.execute(
        "UPDATE parse_jobs SET status = 'failed', error_message = ?2, updated_at = ?3 WHERE sha256 = ?1",
        params![sha256, err, now],
    );
}

#[derive(Debug)]
enum ChunkWorkOutcome {
    Done,
    Cancelled,
    PauseQueue(String), // "quota_exceeded" | "network_error"
    FailJob(String),
}

async fn run_queue_worker(app: tauri::AppHandle, root: String, cancel_flag: Arc<AtomicBool>) {
    let Ok(config_dir) = app_config_dir(&app) else {
        return;
    };
    let Ok(cache_dir) = app_cache_dir(&app) else {
        return;
    };

    emit_progress(&app, &config_dir, &cache_dir, &root, None, None);

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            break;
        }
        let cfg = load_ocr_config_at(&config_dir);
        if cfg.api_key.trim().is_empty() || cfg.secret_key.trim().is_empty() {
            let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
            if rt.active_root.as_deref() == Some(root.as_str()) {
                rt.state = "paused".into();
                rt.paused_reason = Some("user".into());
            }
            drop(rt);
            emit_progress(&app, &config_dir, &cache_dir, &root, None, None);
            return;
        }

        let job = {
            let Ok(conn) = open_db_for_root(&cache_dir, &root) else {
                break;
            };
            pick_next_job(&conn)
        };

        let Some(job) = job else {
            let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
            if rt.active_root.as_deref() == Some(root.as_str()) {
                rt.state = "idle".into();
                rt.paused_reason = None;
                rt.current_sha256 = None;
                rt.current_file = None;
                rt.current_chunk = 0;
                rt.total_chunks = 0;
            }
            drop(rt);
            emit_progress(&app, &config_dir, &cache_dir, &root, None, None);
            return;
        };

        {
            let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.current_sha256 = Some(job.sha256.clone());
            rt.current_file = Some(job.file_name.clone());
            rt.current_chunk = 0;
            rt.total_chunks = 0;
        }
        if let Ok(conn) = open_db_for_root(&cache_dir, &root) {
            let _ = conn.execute(
                "UPDATE parse_jobs SET status = 'running', updated_at = ?2 WHERE sha256 = ?1",
                params![job.sha256, utc_now_rfc3339()],
            );
        }
        emit_progress(&app, &config_dir, &cache_dir, &root, None, None);

        // 提交前防撞复查：检查是否已由他端同步到达
        if is_already_covered_by_parsed_file(
            &root,
            &job.sha256,
            job.force_reparse,
            Some(&job.enqueued_at),
        ) {
            if let Ok(mut conn) = open_db_for_root(&cache_dir, &root) {
                let path = parsed_file_path(&root, &job.sha256);
                if let ParsedFileRead::Ok(doc) = read_parsed_file_checked(&path, Some(&job.sha256))
                {
                    let _ = upsert_parsed_doc_in_conn(&mut conn, &doc);
                }
                let _ = conn.execute("DELETE FROM parse_chunks WHERE sha256 = ?1", params![job.sha256]);
                let _ = conn.execute(
                    "UPDATE parse_jobs SET status = 'completed', updated_at = ?2 WHERE sha256 = ?1",
                    params![job.sha256, utc_now_rfc3339()],
                );
            }
            emit_progress(
                &app,
                &config_dir,
                &cache_dir,
                &root,
                Some(job.sha256.clone()),
                None,
            );
            continue;
        }

        let outcome = process_single_job(
            &app,
            &config_dir,
            &cache_dir,
            &root,
            &cfg.api_key,
            &cfg.secret_key,
            &job,
            &cancel_flag,
        )
        .await;

        match outcome {
            ChunkWorkOutcome::Done => {
                emit_progress(
                    &app,
                    &config_dir,
                    &cache_dir,
                    &root,
                    Some(job.sha256.clone()),
                    None,
                );
            }
            ChunkWorkOutcome::Cancelled => {
                emit_progress(&app, &config_dir, &cache_dir, &root, None, None);
                return;
            }
            ChunkWorkOutcome::PauseQueue(reason) => {
                let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
                if rt.active_root.as_deref() == Some(root.as_str()) {
                    rt.state = "paused".into();
                    rt.paused_reason = Some(reason);
                }
                drop(rt);
                emit_progress(&app, &config_dir, &cache_dir, &root, None, None);
                return;
            }
            ChunkWorkOutcome::FailJob(err_msg) => {
                if let Ok(conn) = open_db_for_root(&cache_dir, &root) {
                    mark_job_failed(&conn, &job.sha256, &err_msg);
                }
                emit_progress(
                    &app,
                    &config_dir,
                    &cache_dir,
                    &root,
                    None,
                    Some(FailedItemPayload {
                        sha256: job.sha256.clone(),
                        file_name: job.file_name.clone(),
                        error: err_msg,
                    }),
                );
                // 单文件失败绝不阻塞队列，继续处理下一条
            }
        }
    }
}

async fn process_single_job(
    app: &tauri::AppHandle,
    config_dir: &Path,
    cache_dir: &Path,
    root: &str,
    api_key: &str,
    secret_key: &str,
    job: &NextJob,
    cancel_flag: &Arc<AtomicBool>,
) -> ChunkWorkOutcome {
    let full_path = Path::new(root).join(&job.file_name);
    let meta = match std::fs::metadata(&full_path) {
        Ok(m) => m,
        Err(e) => return ChunkWorkOutcome::FailJob(format!("找不到原 PDF 文件: {e}")),
    };
    if crate::regulations::is_dataless(&meta) {
        return ChunkWorkOutcome::FailJob("原 PDF 为云端未下载占位文件".into());
    }

    // 1. 准备分片清单（若 parse_chunks 已有断点记录则直接复用，确保重启零重跑）
    let mut need_chunking = meta.len() > DIRECT_UPLOAD_MAX_BYTES;
    if !need_chunking {
        if let Some(pages) = try_pdf_page_count(&full_path) {
            if pages > MAX_PAGES_PER_CHUNK {
                need_chunking = true;
            }
        }
    }

    let existing_chunks: Vec<(usize, u32, u32, Option<String>, String, u32, Option<String>)> = {
        let Ok(conn) = open_db_for_root(cache_dir, root) else {
            return ChunkWorkOutcome::FailJob("无法打开任务状态库".into());
        };
        let mut stmt = match conn.prepare(
            "SELECT chunk_index, start_page, end_page, task_id, status, cost_page_num, result_json
             FROM parse_chunks WHERE sha256 = ?1 ORDER BY chunk_index ASC",
        ) {
            Ok(s) => s,
            Err(e) => return ChunkWorkOutcome::FailJob(format!("读取分片断点失败: {e}")),
        };
        let rows = stmt
            .query_map(params![job.sha256], |r| {
                Ok((
                    r.get::<_, i64>(0)? as usize,
                    r.get::<_, i64>(1)? as u32,
                    r.get::<_, i64>(2)? as u32,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)? as u32,
                    r.get::<_, Option<String>>(6)?,
                ))
            })
            .ok();
        rows.map(|it| it.flatten().collect()).unwrap_or_default()
    };

    let slices: Vec<PdfChunkSlice> = if existing_chunks.is_empty() {
        let built = if need_chunking {
            match build_adaptive_pdf_chunks(&full_path) {
                Ok(c) => c,
                Err(e) => return ChunkWorkOutcome::FailJob(e),
            }
        } else {
            let bytes = match std::fs::read(&full_path) {
                Ok(b) => b,
                Err(e) => return ChunkWorkOutcome::FailJob(format!("读取 PDF 失败: {e}")),
            };
            vec![PdfChunkSlice {
                start_page: 1,
                end_page: try_pdf_page_count(&full_path).unwrap_or(1),
                bytes,
            }]
        };
        if let Ok(mut conn) = open_db_for_root(cache_dir, root) {
            let now = utc_now_rfc3339();
            if let Ok(tx) = conn.transaction() {
                for (idx, s) in built.iter().enumerate() {
                    let _ = tx.execute(
                        "INSERT OR IGNORE INTO parse_chunks
                           (sha256, chunk_index, start_page, end_page, status, cost_page_num, updated_at)
                         VALUES (?1, ?2, ?3, ?4, 'pending', 0, ?5)",
                        params![job.sha256, idx as i64, s.start_page as i64, s.end_page as i64, now],
                    );
                }
                let _ = tx.execute(
                    "UPDATE parse_jobs SET total_chunks = ?2, updated_at = ?3 WHERE sha256 = ?1",
                    params![job.sha256, built.len() as i64, now],
                );
                let _ = tx.commit();
            }
        }
        built
    } else {
        // 断点续传：只对尚未 submitted/completed 的分片按需重构字节
        let mut reconstructed = Vec::with_capacity(existing_chunks.len());
        let whole_bytes = std::fs::read(&full_path).ok();
        for (_idx, sp, ep, _tid, st, _cost, _res) in &existing_chunks {
            let bytes = if st == "completed" || st == "submitted" {
                Vec::new()
            } else if existing_chunks.len() == 1 && !need_chunking {
                whole_bytes.clone().unwrap_or_default()
            } else {
                match whole_bytes
                    .as_deref()
                    .ok_or_else(|| "读取原 PDF 失败".to_string())
                    .and_then(|b| slice_pdf_with_lopdf(b, *sp, *ep))
                {
                    Ok(b) => b,
                    Err(e) => {
                        #[cfg(target_os = "macos")]
                        {
                            match slice_pdf_with_jxa(&full_path, *sp, *ep) {
                                Ok(b) => b,
                                Err(_) => return ChunkWorkOutcome::FailJob(e),
                            }
                        }
                        #[cfg(not(target_os = "macos"))]
                        {
                            return ChunkWorkOutcome::FailJob(e);
                        }
                    }
                }
            };
            reconstructed.push(PdfChunkSlice {
                start_page: *sp,
                end_page: *ep,
                bytes,
            });
        }
        reconstructed
    };

    let total_chunks = slices.len();
    {
        let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
        rt.total_chunks = total_chunks;
    }

    // 2. 逐分片执行提交 + 轮询 + 落盘断点
    let mut merged_inputs: Vec<(u32, Vec<RawChunkPage>)> = Vec::with_capacity(total_chunks);
    let mut total_cost_pages: u32 = 0;

    for (idx, slice) in slices.iter().enumerate() {
        if cancel_flag.load(Ordering::SeqCst) {
            return ChunkWorkOutcome::Cancelled;
        }
        {
            let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
            rt.current_chunk = idx + 1;
        }
        emit_progress(app, config_dir, cache_dir, root, None, None);

        // 读取当前分片断点状态
        let (mut task_id, status, cost_saved, res_json_saved): (
            Option<String>,
            String,
            u32,
            Option<String>,
        ) = match open_db_for_root(cache_dir, root).and_then(|c| {
            c.query_row(
                "SELECT task_id, status, cost_page_num, result_json FROM parse_chunks WHERE sha256 = ?1 AND chunk_index = ?2",
                params![job.sha256, idx as i64],
                |r| {
                    Ok((
                        r.get::<_, Option<String>>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)? as u32,
                        r.get::<_, Option<String>>(3)?,
                    ))
                },
            )
            .map_err(|e| format!("读取分片状态失败: {e}"))
        }) {
            Ok(v) => v,
            Err(e) => return ChunkWorkOutcome::FailJob(e),
        };

        if status == "completed" {
            if let Some(rj) = res_json_saved {
                if let Ok(raw_pages) = serde_json::from_str::<Vec<RawChunkPage>>(&rj) {
                    total_cost_pages = total_cost_pages.saturating_add(cost_saved);
                    merged_inputs.push((slice.start_page, raw_pages));
                    continue;
                }
            }
        }

        // 若还没有 task_id，则提交分片（带 Token 110 刷新与 18/429/5xx 指数退避）
        if task_id.is_none() {
            let chunk_name = if total_chunks == 1 {
                job.file_name
                    .rsplit('/')
                    .next()
                    .unwrap_or(&job.file_name)
                    .to_string()
            } else {
                format!("chunk_{}_{}.pdf", slice.start_page, slice.end_page)
            };

            let mut token_retried = false;
            let mut transient_attempts = 0u32;
            let backoffs = [2u64, 5, 15];

            loop {
                if cancel_flag.load(Ordering::SeqCst) {
                    return ChunkWorkOutcome::Cancelled;
                }
                let tok = match fetch_baidu_token(api_key, secret_key, token_retried).await {
                    Ok(t) => t,
                    Err(e) => {
                        transient_attempts += 1;
                        if transient_attempts >= 3 {
                            return ChunkWorkOutcome::PauseQueue("network_error".into());
                        }
                        tokio::time::sleep(Duration::from_secs(
                            backoffs[(transient_attempts - 1) as usize],
                        ))
                        .await;
                        let _ = e;
                        continue;
                    }
                };

                match submit_baidu_task_once(&tok, &slice.bytes, &chunk_name).await {
                    BaiduApiOutcome::Ok(tid) => {
                        task_id = Some(tid.clone());
                        if let Ok(conn) = open_db_for_root(cache_dir, root) {
                            let _ = conn.execute(
                                "UPDATE parse_chunks SET task_id = ?3, status = 'submitted', updated_at = ?4
                                 WHERE sha256 = ?1 AND chunk_index = ?2",
                                params![job.sha256, idx as i64, tid, utc_now_rfc3339()],
                            );
                        }
                        break;
                    }
                    BaiduApiOutcome::TokenExpired if !token_retried => {
                        token_retried = true;
                        continue;
                    }
                    BaiduApiOutcome::TokenExpired => {
                        return ChunkWorkOutcome::FailJob("百度 access_token 刷新后仍失效".into());
                    }
                    BaiduApiOutcome::TransientError(_) => {
                        transient_attempts += 1;
                        if transient_attempts >= 3 {
                            return ChunkWorkOutcome::PauseQueue("network_error".into());
                        }
                        tokio::time::sleep(Duration::from_secs(
                            backoffs[(transient_attempts - 1) as usize],
                        ))
                        .await;
                    }
                    BaiduApiOutcome::QuotaExceeded(_) => {
                        return ChunkWorkOutcome::PauseQueue("quota_exceeded".into());
                    }
                    BaiduApiOutcome::ExceedsLimit(msg) => {
                        // 若直传被拒收超页数/超体积，清空当前分片并在外层报错（或下次走切片）
                        if total_chunks == 1 && !need_chunking {
                            if let Ok(conn) = open_db_for_root(cache_dir, root) {
                                let _ = conn.execute(
                                    "DELETE FROM parse_chunks WHERE sha256 = ?1",
                                    params![job.sha256],
                                );
                            }
                            // 立即降级尝试切片并重新落盘分片表
                            if let Ok(rebuilt) = build_adaptive_pdf_chunks(&full_path) {
                                if rebuilt.len() > 1 {
                                    if let Ok(mut conn) = open_db_for_root(cache_dir, root) {
                                        let now = utc_now_rfc3339();
                                        if let Ok(tx) = conn.transaction() {
                                            for (ri, rs) in rebuilt.iter().enumerate() {
                                                let _ = tx.execute(
                                                    "INSERT INTO parse_chunks (sha256, chunk_index, start_page, end_page, status, cost_page_num, updated_at)
                                                     VALUES (?1, ?2, ?3, ?4, 'pending', 0, ?5)",
                                                    params![job.sha256, ri as i64, rs.start_page as i64, rs.end_page as i64, now],
                                                );
                                            }
                                            let _ = tx.commit();
                                        }
                                    }
                                    return ChunkWorkOutcome::Done;
                                }
                            }
                        }
                        return ChunkWorkOutcome::FailJob(msg);
                    }
                    BaiduApiOutcome::UnparseableFile(msg) => {
                        return ChunkWorkOutcome::FailJob(msg);
                    }
                }
            }
        }

        // 轮询 task_id 直至 success / failed
        let tid = task_id.unwrap();
        let poll_started = Instant::now();
        let mut token_retried = false;
        let mut consecutive_transient = 0u32;

        let finished_resp = loop {
            if cancel_flag.load(Ordering::SeqCst) {
                return ChunkWorkOutcome::Cancelled;
            }
            if poll_started.elapsed() > Duration::from_secs(MAX_CHUNK_POLL_SECS) {
                return ChunkWorkOutcome::PauseQueue("network_error".into());
            }

            let tok = match fetch_baidu_token(api_key, secret_key, token_retried).await {
                Ok(t) => t,
                Err(_) => {
                    consecutive_transient += 1;
                    if consecutive_transient >= 3 {
                        return ChunkWorkOutcome::PauseQueue("network_error".into());
                    }
                    tokio::time::sleep(Duration::from_secs(POLL_INTERVAL_SECS)).await;
                    continue;
                }
            };

            match query_baidu_task_once(&tok, &tid).await {
                BaiduApiOutcome::Ok(q) => {
                    consecutive_transient = 0;
                    match q.status.as_str() {
                        "success" => break q,
                        "failed" => {
                            let msg = q
                                .task_error
                                .unwrap_or_else(|| "百度云端解析失败".into());
                            return ChunkWorkOutcome::FailJob(msg);
                        }
                        _ => {
                            tokio::time::sleep(Duration::from_secs(POLL_INTERVAL_SECS)).await;
                        }
                    }
                }
                BaiduApiOutcome::TokenExpired if !token_retried => {
                    token_retried = true;
                    continue;
                }
                BaiduApiOutcome::TokenExpired => {
                    return ChunkWorkOutcome::FailJob("轮询时百度 Token 失效".into());
                }
                BaiduApiOutcome::TransientError(_) => {
                    consecutive_transient += 1;
                    if consecutive_transient >= 3 {
                        // 保留已持久化的 task_id，暂停队列等待续跑
                        return ChunkWorkOutcome::PauseQueue("network_error".into());
                    }
                    tokio::time::sleep(Duration::from_secs(POLL_INTERVAL_SECS)).await;
                }
                BaiduApiOutcome::QuotaExceeded(_) => {
                    return ChunkWorkOutcome::PauseQueue("quota_exceeded".into());
                }
                BaiduApiOutcome::ExceedsLimit(msg) | BaiduApiOutcome::UnparseableFile(msg) => {
                    return ChunkWorkOutcome::FailJob(msg);
                }
            }
        };

        // 下载 parse_result_url 并抽取页面
        let raw_pages = if let Some(ref url) = finished_resp.parse_result_url {
            let dl = match https_request("GET", url, None, None, 90).await {
                Ok(r) if r.status < 400 => r.body,
                Ok(r) => {
                    return ChunkWorkOutcome::FailJob(format!(
                        "下载解析结果 JSON 失败 (HTTP {})",
                        r.status
                    ))
                }
                Err(_) => return ChunkWorkOutcome::PauseQueue("network_error".into()),
            };
            let json_str = String::from_utf8_lossy(&dl).to_string();
            match extract_raw_pages_from_baidu_json(&json_str) {
                Ok(p) => p,
                Err(e) => return ChunkWorkOutcome::FailJob(e),
            }
        } else if let Some(ref md_url) = finished_resp.markdown_url {
            let dl = match https_request("GET", md_url, None, None, 90).await {
                Ok(r) if r.status < 400 => r.body,
                _ => return ChunkWorkOutcome::PauseQueue("network_error".into()),
            };
            vec![RawChunkPage {
                baidu_page_num: 0,
                markdown: String::from_utf8_lossy(&dl).to_string(),
                title_events: Vec::new(),
            }]
        } else {
            return ChunkWorkOutcome::FailJob("百度解析成功但未返回结果链接".into());
        };

        let cost_pages = finished_resp.cost_page_num.max(raw_pages.len() as u32);
        let _ = record_task_usage_at(config_dir, &tid, cost_pages);
        total_cost_pages = total_cost_pages.saturating_add(cost_pages);

        if let Ok(conn) = open_db_for_root(cache_dir, root) {
            let serialized = serde_json::to_string(&raw_pages).unwrap_or_else(|_| "[]".into());
            let now = utc_now_rfc3339();
            let _ = conn.execute(
                "UPDATE parse_chunks
                 SET status = 'completed', cost_page_num = ?3, result_json = ?4, updated_at = ?5
                 WHERE sha256 = ?1 AND chunk_index = ?2",
                params![job.sha256, idx as i64, cost_pages as i64, serialized, now],
            );
            let _ = conn.execute(
                "UPDATE parse_jobs SET done_chunks = ?2, updated_at = ?3 WHERE sha256 = ?1",
                params![job.sha256, (idx + 1) as i64, now],
            );
        }

        merged_inputs.push((slice.start_page, raw_pages));
    }

    // 3. 合并所有分片页面 -> 原子写盘 _parsed/<hash16>.json -> 立即 upsert 单文档进 FTS5 -> 更新 parse_jobs='completed'
    let pages = merge_chunks_with_heading_stack(merged_inputs);
    let doc = ParsedRegulationDoc {
        schema_version: PARSED_SCHEMA_VERSION,
        sha256: job.sha256.clone(),
        engine: OCR_PROVIDER.to_string(),
        parsed_at: utc_now_rfc3339(),
        source_file_name: job.file_name.clone(),
        page_count: pages.len() as u32,
        cost_page_num: total_cost_pages,
        pages,
    };

    if let Err(e) = write_parsed_doc_atomic(root, &doc) {
        return ChunkWorkOutcome::FailJob(e);
    }

    // Round 4 Nit #1：先 upsert 单文档进 FTS5，再将 parse_jobs 置 completed 并清理 parse_chunks
    match open_db_for_root(cache_dir, root) {
        Ok(mut conn) => {
            if let Err(e) = upsert_parsed_doc_in_conn(&mut conn, &doc) {
                return ChunkWorkOutcome::FailJob(format!("写入本地全文索引失败: {e}"));
            }
            let _ = conn.execute("DELETE FROM parse_chunks WHERE sha256 = ?1", params![job.sha256]);
            let _ = conn.execute(
                "UPDATE parse_jobs SET status = 'completed', error_message = NULL, updated_at = ?2 WHERE sha256 = ?1",
                params![job.sha256, utc_now_rfc3339()],
            );
        }
        Err(e) => return ChunkWorkOutcome::FailJob(e),
    }

    ChunkWorkOutcome::Done
}

// ==================== Tauri 命令 ====================

#[tauri::command]
pub async fn get_regulation_ocr_config(app: tauri::AppHandle) -> Result<OcrConfigPublic, String> {
    let config_dir = app_config_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_public_config(&load_ocr_config_at(&config_dir))))
        .await
        .map_err(|e| format!("读取解析配置任务失败: {e}"))?
}

#[tauri::command]
pub async fn save_regulation_ocr_config(
    app: tauri::AppHandle,
    input: SaveOcrConfigInput,
) -> Result<OcrConfigPublic, String> {
    let config_dir = app_config_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || apply_save_config(&config_dir, input))
        .await
        .map_err(|e| format!("保存解析配置任务失败: {e}"))?
}

#[tauri::command]
pub async fn test_regulation_ocr_connection(
    app: tauri::AppHandle,
    api_key: Option<String>,
    secret_key: Option<String>,
) -> Result<TestOcrConnectionResult, String> {
    let config_dir = app_config_dir(&app)?;
    let saved = load_ocr_config_at(&config_dir);
    let ak = api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(saved.api_key.trim())
        .to_string();
    let sk = secret_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(saved.secret_key.trim())
        .to_string();
    if ak.is_empty() || sk.is_empty() {
        return Ok(TestOcrConnectionResult {
            ok: false,
            message: "请先填写百度 API Key 和 Secret Key".into(),
        });
    }
    match fetch_baidu_token(&ak, &sk, true).await {
        Ok(_) => Ok(TestOcrConnectionResult {
            ok: true,
            message: "连通性验证通过，已成功获取百度文档解析访问令牌".into(),
        }),
        Err(e) => Ok(TestOcrConnectionResult {
            ok: false,
            message: e,
        }),
    }
}

#[tauri::command]
pub async fn estimate_regulation_parse(
    app: tauri::AppHandle,
    root: String,
    targets: Vec<ParseTargetInput>,
    force_reparse: Option<bool>,
    retry_failed: Option<bool>,
) -> Result<EstimateParseResult, String> {
    let config_dir = app_config_dir(&app)?;
    let cache_dir = app_cache_dir(&app)?;
    let force = force_reparse.unwrap_or(false);
    let retry = retry_failed.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        estimate_parse_blocking(&config_dir, &cache_dir, &root, &targets, force, retry)
    })
    .await
    .map_err(|e| format!("估算解析页数任务失败: {e}"))?
}

#[tauri::command]
pub async fn enqueue_regulation_parse(
    app: tauri::AppHandle,
    root: String,
    targets: Vec<ParseTargetInput>,
    force_reparse: Option<bool>,
    retry_failed: Option<bool>,
) -> Result<EnqueueParseResult, String> {
    let cache_dir = app_cache_dir(&app)?;
    let force = force_reparse.unwrap_or(false);
    let retry = retry_failed.unwrap_or(false);
    let root_for_db = root.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        enqueue_parse_in_db(&cache_dir, &root_for_db, &targets, force, retry)
    })
    .await
    .map_err(|e| format!("解析入队任务失败: {e}"))??;

    if res.queued_count > 0 {
        spawn_worker_if_needed(app, root);
    }
    Ok(res)
}

#[tauri::command]
pub async fn pause_regulation_parse(
    app: tauri::AppHandle,
    root: String,
) -> Result<ParseQueueStatus, String> {
    let config_dir = app_config_dir(&app)?;
    let cache_dir = app_cache_dir(&app)?;
    {
        let mut rt = queue_runtime().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flag) = rt.cancel_flag.take() {
            flag.store(true, Ordering::SeqCst);
        }
        rt.active_root = Some(root.clone());
        rt.state = "paused".into();
        rt.paused_reason = Some("user".into());
    }
    let status = build_queue_status(&config_dir, &cache_dir, &root, None, None);
    let _ = app.emit(OCR_PROGRESS_EVENT, status.clone());
    Ok(status)
}

#[tauri::command]
pub async fn resume_regulation_parse(
    app: tauri::AppHandle,
    root: String,
) -> Result<ParseQueueStatus, String> {
    let config_dir = app_config_dir(&app)?;
    let cache_dir = app_cache_dir(&app)?;
    spawn_worker_if_needed(app, root.clone());
    Ok(build_queue_status(&config_dir, &cache_dir, &root, None, None))
}

#[tauri::command]
pub async fn get_regulation_parse_status(
    app: tauri::AppHandle,
    root: String,
) -> Result<ParseQueueStatus, String> {
    let config_dir = app_config_dir(&app)?;
    let cache_dir = app_cache_dir(&app)?;
    Ok(build_queue_status(&config_dir, &cache_dir, &root, None, None))
}

// ==================== 单元测试（含 Mock HTTP 状态机与分片/账本验证） ====================

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vpw-ocr-{tag}-{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_sha(seed: &str) -> String {
        let mut h = Sha256::new();
        h.update(seed.as_bytes());
        h.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn baidu_error_code_routing_matrix() {
        assert_eq!(
            parse_submit_response(
                200,
                br#"{"error_code":0,"error_msg":"success","result":{"task_id":"task-abc"}}"#
            ),
            BaiduApiOutcome::Ok("task-abc".to_string())
        );
        assert!(matches!(
            parse_query_response(
                200,
                br#"{"error_code":0,"error_msg":"success","result":{"status":"success","cost_page_num":2,"parse_result_url":"https://example.com/a.json"}}"#
            ),
            BaiduApiOutcome::Ok(QueryTaskResp { ref status, cost_page_num: 2, .. }) if status == "success"
        ));
        assert_eq!(
            parse_submit_response(200, br#"{"error_code":110,"error_msg":"Access token invalid"}"#),
            BaiduApiOutcome::TokenExpired
        );
        assert_eq!(
            parse_submit_response(200, br#"{"error_code":111,"error_msg":"Access token expired"}"#),
            BaiduApiOutcome::TokenExpired
        );
        assert!(matches!(
            parse_submit_response(200, br#"{"error_code":18,"error_msg":"Open api qps request limit reached"}"#),
            BaiduApiOutcome::TransientError(_)
        ));
        assert!(matches!(
            parse_submit_response(429, b"too many requests"),
            BaiduApiOutcome::TransientError(_)
        ));
        assert!(matches!(
            parse_submit_response(200, br#"{"error_code":17,"error_msg":"Open api daily request limit reached"}"#),
            BaiduApiOutcome::QuotaExceeded(_)
        ));
        assert!(matches!(
            parse_submit_response(200, br#"{"error_code":19,"error_msg":"Open api total request limit reached"}"#),
            BaiduApiOutcome::QuotaExceeded(_)
        ));
        assert!(matches!(
            parse_submit_response(200, br#"{"error_code":282004,"error_msg":"pdf page count exceeds 500"}"#),
            BaiduApiOutcome::ExceedsLimit(_)
        ));
        assert!(matches!(
            parse_query_response(
                200,
                r#"{"result":{"status":"failed","task_error":"加密 PDF 不支持解析"}}"#.as_bytes()
            ),
            BaiduApiOutcome::Ok(QueryTaskResp { ref status, .. }) if status == "failed"
        ));
        assert!(matches!(
            parse_query_response(
                200,
                r#"{"result":{"status":"failed","task_error":"账号本月免费额度不足"}}"#.as_bytes()
            ),
            BaiduApiOutcome::QuotaExceeded(_)
        ));
    }

    #[test]
    fn chunk_page_merge_0based_to_1based_and_heading_stack() {
        let chunk1_json = r####"{
            "pages": [
                {"page_num": 0, "markdown": "## 4 整车\n正文1", "layouts": [{"type": "title", "sub_type": "title_1", "text": "4 整车"}]},
                {"page_num": 1, "markdown": "### 4.1 车辆标志\n正文2", "layouts": [{"type": "title", "sub_type": "title_2", "text": "4.1 车辆标志"}]}
            ]
        }"####;
        let chunk2_json = r####"{
            "pages": [
                {"page_num": 0, "markdown": "续页正文3（无新标题，继承 4 整车 / 4.1 车辆标志）", "layouts": []},
                {"page_num": 1, "markdown": "## 5 制动系统\n正文4", "layouts": [{"type": "title", "sub_type": "title_1", "text": "5 制动系统"}]}
            ]
        }"####;
        let r1 = extract_raw_pages_from_baidu_json(chunk1_json).unwrap();
        let r2 = extract_raw_pages_from_baidu_json(chunk2_json).unwrap();
        // 分片 1 起始页 = 1，分片 2 起始页 = 3
        let merged = merge_chunks_with_heading_stack(vec![(1, r1), (3, r2)]);
        assert_eq!(merged.len(), 4);
        assert_eq!(merged[0].page_num, 1);
        assert_eq!(merged[0].headings, vec!["4 整车"]);
        assert_eq!(merged[1].page_num, 2);
        assert_eq!(merged[1].headings, vec!["4 整车", "4.1 车辆标志"]);
        assert_eq!(merged[2].page_num, 3);
        assert_eq!(merged[2].headings, vec!["4 整车", "4.1 车辆标志"]);
        assert_eq!(merged[3].page_num, 4);
        assert_eq!(merged[3].headings, vec!["5 制动系统"]);
    }

    #[test]
    fn credential_masking_preserves_existing_keys_and_monthly_ledger_dedups() {
        let cfg_dir = make_temp_dir("cfg");

        let p1 = apply_save_config(
            &cfg_dir,
            SaveOcrConfigInput {
                api_key: Some("abcd1234efgh5678".into()),
                secret_key: Some("secret9999zzzz8888".into()),
                clear_credentials: false,
                auto_queue_enabled: Some(true),
                batch_confirm_page_threshold: Some(150),
            },
        )
        .unwrap();
        assert!(p1.has_api_key);
        assert_eq!(p1.api_key_masked, "abcd****5678");
        assert_eq!(p1.batch_confirm_page_threshold, 150);

        // 仅修改开关、不传密钥 → 原密钥不得被覆盖
        let p2 = apply_save_config(
            &cfg_dir,
            SaveOcrConfigInput {
                api_key: None,
                secret_key: Some("".into()),
                clear_credentials: false,
                auto_queue_enabled: Some(false),
                batch_confirm_page_threshold: None,
            },
        )
        .unwrap();
        assert!(!p2.auto_queue_enabled);
        let raw = load_ocr_config_at(&cfg_dir);
        assert_eq!(raw.api_key, "abcd1234efgh5678");
        assert_eq!(raw.secret_key, "secret9999zzzz8888");

        // 月度账本按 task_id 去重，不双算
        assert_eq!(record_task_usage_at(&cfg_dir, "task-001", 42).unwrap(), 42);
        assert_eq!(record_task_usage_at(&cfg_dir, "task-001", 42).unwrap(), 42);
        assert_eq!(record_task_usage_at(&cfg_dir, "task-002", 18).unwrap(), 60);

        let _ = std::fs::remove_dir_all(&cfg_dir);
    }

    #[test]
    fn force_reparse_vs_normal_coverage_timestamp_check() {
        let root = make_temp_dir("force-reparse");
        let sha = make_sha("gb-7258");
        let doc = ParsedRegulationDoc {
            schema_version: 1,
            sha256: sha.clone(),
            engine: OCR_PROVIDER.into(),
            parsed_at: "2026-12-14T05:00:00Z".into(),
            source_file_name: "GB-7258.pdf".into(),
            page_count: 1,
            cost_page_num: 1,
            pages: vec![],
        };
        write_parsed_doc_atomic(&root.to_string_lossy(), &doc).unwrap();

        // 普通入队：旧 JSON 已覆盖 → 跳过
        assert!(is_already_covered_by_parsed_file(
            &root.to_string_lossy(),
            &sha,
            false,
            Some("2026-12-14T06:00:00Z")
        ));
        // forceReparse：旧 JSON parsedAt (05:00) <= enqueuedAt (06:00) → 不跳过
        assert!(!is_already_covered_by_parsed_file(
            &root.to_string_lossy(),
            &sha,
            true,
            Some("2026-12-14T06:00:00Z")
        ));
        // forceReparse：他端同步了更新的 JSON parsedAt (05:00) > enqueuedAt (04:00) → 跳过
        assert!(is_already_covered_by_parsed_file(
            &root.to_string_lossy(),
            &sha,
            true,
            Some("2026-12-14T04:00:00Z")
        ));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn enqueue_force_reparse_clears_old_chunks_and_estimate_checks_threshold() {
        let root = make_temp_dir("enq-root");
        let cache = make_temp_dir("enq-cache");
        let cfg = make_temp_dir("enq-cfg");
        let sha = make_sha("big-doc");
        let pdf_path = root.join("GB-big.pdf");
        std::fs::write(&pdf_path, b"not-a-real-pdf-trigger-fallback").unwrap();

        // 模拟已有旧分片断点
        let conn = open_db_for_root(&cache, &root.to_string_lossy()).unwrap();
        conn.execute(
            "INSERT INTO parse_chunks (sha256, chunk_index, start_page, end_page, task_id, status, cost_page_num, updated_at)
             VALUES (?1, 0, 1, 50, 'old-task', 'completed', 50, '2026-12-14T05:00:00Z')",
            params![sha],
        )
        .unwrap();
        drop(conn);

        // 模拟大文件估算超 200 页触发强确认
        let est = estimate_parse_blocking(
            &cfg,
            &cache,
            &root.to_string_lossy(),
            &[ParseTargetInput {
                sha256: sha.clone(),
                file_name: "GB-big.pdf".into(),
                file_size: 150 * 1024 * 1024, // 150MB -> fallback 315 页 > 200
            }],
            true,
            false,
        )
        .unwrap();
        assert_eq!(est.actionable_count, 1);
        assert_eq!(est.estimated_fallback_count, 1);
        assert!(est.requires_confirmation);

        // forceReparse 入队必须清除旧 parse_chunks
        let enq = enqueue_parse_in_db(
            &cache,
            &root.to_string_lossy(),
            &[ParseTargetInput {
                sha256: sha.clone(),
                file_name: "GB-big.pdf".into(),
                file_size: 150 * 1024 * 1024,
            }],
            true,
            false,
        )
        .unwrap();
        assert_eq!(enq.queued_count, 1);

        let conn2 = open_db_for_root(&cache, &root.to_string_lossy()).unwrap();
        let remaining_chunks: i64 = conn2
            .query_row(
                "SELECT COUNT(*) FROM parse_chunks WHERE sha256 = ?1",
                params![sha],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining_chunks, 0, "forceReparse 必须清除旧分片断点");

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&cache);
        let _ = std::fs::remove_dir_all(&cfg);
    }
}
