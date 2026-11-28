//! 国标权威核验命令（SAMR 全国标准信息公共服务平台 `std.samr.gov.cn`）
//!
//! 设计依据：`docs/plans/2026-10-08-regulation-library-design.md` §5.4 & §6
//! （以及 `docs/plans/2026-11-22-regulation-library-usability-design.md` §2.4）。
//!
//! 核心防坑（§6.3 实测）：
//! 1. **用不带年份的标准号查询**：带年份对带点部分号会失配；
//! 2. **结果不按版本排序**：不能取首条，必须按年份或状态优先级锁定；
//! 3. **文本搜索会串部分号**：查 `GB/T 34590.1` 会返回 `.10/.11/.12`，必须客户端精确匹配身份键；
//! 4. **网络为可选增强**：无网/超时/改版返回可读错误，绝不阻塞离线功能。

use crate::regulations::normalize_standard_no;
use flate2::read::GzDecoder;
use http_body_util::{BodyExt, Empty};
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use regex::Regex;
use rustls::pki_types::ServerName;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

const SAMR_HOST: &str = "std.samr.gov.cn";
const SAMR_PORT: u16 = 443;
const REQUEST_TIMEOUT_SECS: u64 = 10;
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

/// SAMR 原始列表项（字段均缺省容错，防止站点微调导致反序列化崩溃）
#[derive(Deserialize, Debug, Clone)]
struct SamrRow {
    #[serde(default)]
    id: String,
    #[serde(rename = "C_STD_CODE", default)]
    c_std_code: String,
    #[serde(rename = "C_C_NAME", default)]
    c_c_name: String,
    #[serde(rename = "STATE", default)]
    state: String,
    #[serde(rename = "ISSUE_DATE", default)]
    issue_date: String,
    #[serde(rename = "ACT_DATE", default)]
    act_date: String,
    #[serde(rename = "STD_NATURE", default)]
    std_nature: String,
}

#[derive(Deserialize, Debug)]
struct SamrPageResponse {
    #[serde(default)]
    rows: Vec<SamrRow>,
}

/// 权威条目（清洗规范化后返回前端）
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SamrStandardItem {
    pub id: String,
    /// 完整规范化标准号（如 `GB 1589-2026`）
    pub full_code: String,
    /// 身份键（不含年份，如 `GB 1589`）
    pub standard_no: String,
    /// 年份（4 位数字）
    pub year: Option<String>,
    /// 权威中文标准名
    pub title: String,
    /// 归一后的状态：现行 / 即将实施 / 已被替代 / 废止 / 草案 / 未知
    pub status: String,
    /// 站点原始状态文本
    pub raw_status: String,
    /// 发布日期 YYYY-MM-DD
    pub published_at: Option<String>,
    /// 实施日期 YYYY-MM-DD
    pub effective_at: Option<String>,
    /// 强制性 / 推荐性 / 指导性技术文件
    pub nature: String,
    /// SAMR 详情页链接
    pub detail_url: String,
}

/// 单条国标核验结果
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GbVerifyResult {
    /// 查询用的身份键（不含年份）
    pub query_standard_no: String,
    /// 匹配的当前版本（按本地年份锁定，或无年份时按优先级选定）
    pub matched: Option<SamrStandardItem>,
    /// 是否按本地年份精确命中（false 表示本地年份未在 SAMR 命中，matched 为推荐版本）
    pub exact_year_match: bool,
    /// 同身份链上比本地更新的版本（仅提示，不自动建档，设计 Q25）
    pub newer_versions: Vec<SamrStandardItem>,
    /// 同身份链上的全部权威版本（按年份降序）
    pub all_versions: Vec<SamrStandardItem>,
}

fn trailing_year_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^(.*?\S)\s*-\s*(\d{4})$").expect("year regex"))
}

fn iso_date_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(\d{4}-\d{2}-\d{2})").expect("date regex"))
}

/// 拆分标准号与尾部 4 位年份：`GB 1589-2026` -> `("GB 1589", Some("2026"))`
pub(crate) fn split_identity_year(raw: &str) -> (String, Option<String>) {
    let norm = normalize_standard_no(raw);
    if let Some(caps) = trailing_year_re().captures(&norm) {
        (caps[1].trim().to_string(), Some(caps[2].to_string()))
    } else {
        (norm, None)
    }
}

/// 身份键精确比较用的紧凑串（去所有空白 + 大写）
fn compact_identity(identity: &str) -> String {
    identity
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_uppercase()
}

/// 清洗日期为 `YYYY-MM-DD`
fn normalize_date(raw: &str) -> Option<String> {
    iso_date_re()
        .captures(raw.trim())
        .map(|c| c[1].to_string())
}

/// 把 SAMR 状态文本归一为工具内词表
fn normalize_samr_status(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() {
        return "未知".into();
    }
    if s.contains("即将实施") {
        "即将实施".into()
    } else if s.contains("现行") {
        "现行".into()
    } else if s.contains("代替") || s.contains("替代") {
        "已被替代".into()
    } else if s.contains("废止") {
        "废止".into()
    } else if s.contains("草案") || s.contains("征求意见") || s.contains("报批") || s.contains("送审")
    {
        "草案".into()
    } else {
        "未知".into()
    }
}

/// 无年份时的状态优先级（设计 §5.4：现行 > 即将实施 > 草案 > 已被替代 > 废止 > 未知）
fn status_priority(status: &str) -> u8 {
    match status {
        "现行" => 0,
        "即将实施" => 1,
        "草案" => 2,
        "已被替代" => 3,
        "废止" => 4,
        _ => 9,
    }
}

/// 清洗 HTML 实体与空白（SAMR 标题偶尔带 `<sacinfo>` 标签）
fn clean_title(raw: &str) -> String {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    let re = TAG_RE.get_or_init(|| Regex::new(r"<[^>]*>").expect("title tag regex"));
    re.replace_all(raw, "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// 判断是否是可走 SAMR 核验的国标标准号（GB / GB/T / GB/Z）
pub fn is_gb_standard_no(standard_no: &str) -> bool {
    let norm = normalize_standard_no(standard_no);
    norm.starts_with("GB ") || norm.starts_with("GB/")
}

/// 纯函数：解析 SAMR 返回 JSON 并按三步算法匹配当前版本与新版提示（可完全离线单测）
pub fn parse_samr_response(
    body: &str,
    query_standard_no: &str,
    local_year: Option<&str>,
) -> Result<GbVerifyResult, String> {
    let parsed: SamrPageResponse =
        serde_json::from_str(body).map_err(|e| format!("权威站点返回格式无法解析: {e}"))?;

    let (query_id, embedded_year) = split_identity_year(query_standard_no);
    let target_compact = compact_identity(&query_id);
    let target_year = local_year
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or(embedded_year);

    // 第 2 步：客户端精确匹配身份键（过滤掉 .10/.11 等串号）
    let mut versions: Vec<SamrStandardItem> = parsed
        .rows
        .into_iter()
        .filter_map(|row| {
            let full_code = normalize_standard_no(&row.c_std_code);
            if full_code.is_empty() {
                return None;
            }
            let (id_part, year_part) = split_identity_year(&full_code);
            if compact_identity(&id_part) != target_compact {
                return None;
            }
            let raw_status = row.state.trim().to_string();
            let status = normalize_samr_status(&raw_status);
            let detail_url = if row.id.trim().is_empty() {
                format!(
                    "https://{SAMR_HOST}/gb/search/gbIndexPage?searchText={}",
                    utf8_percent_encode(&query_id, NON_ALPHANUMERIC)
                )
            } else {
                format!(
                    "https://{SAMR_HOST}/gb/search/gbDetailed?id={}",
                    row.id.trim()
                )
            };
            Some(SamrStandardItem {
                id: row.id.trim().to_string(),
                full_code,
                standard_no: id_part,
                year: year_part,
                title: clean_title(&row.c_c_name),
                status,
                raw_status,
                published_at: normalize_date(&row.issue_date),
                effective_at: normalize_date(&row.act_date),
                nature: row.std_nature.trim().to_string(),
                detail_url,
            })
        })
        .collect();

    // 按年份降序（无年份排后），同年按状态优先级排前
    versions.sort_by(|a, b| {
        let ya = a.year.as_deref().unwrap_or("");
        let yb = b.year.as_deref().unwrap_or("");
        yb.cmp(ya)
            .then_with(|| status_priority(&a.status).cmp(&status_priority(&b.status)))
    });

    // 去重同一 full_code（保留优先级最高那条）
    let mut deduped: Vec<SamrStandardItem> = Vec::with_capacity(versions.len());
    for item in versions {
        if !deduped.iter().any(|x| x.full_code == item.full_code) {
            deduped.push(item);
        }
    }

    // 第 3 步：按年份锁定版本；年份未知时按状态优先级（现行 > 即将实施 > 草案 > …）选取
    let (matched, exact_year_match) = if let Some(ref y) = target_year {
        if let Some(exact) = deduped.iter().find(|v| v.year.as_deref() == Some(y.as_str())) {
            (Some(exact.clone()), true)
        } else {
            // 本地年份未命中（如本地是征求意见稿或非正式年号），回退推荐主版本但标明 exact_year_match = false
            let best = deduped
                .iter()
                .min_by(|a, b| {
                    status_priority(&a.status)
                        .cmp(&status_priority(&b.status))
                        .then_with(|| b.year.as_deref().unwrap_or("").cmp(a.year.as_deref().unwrap_or("")))
                })
                .cloned();
            (best, false)
        }
    } else {
        let best = deduped
            .iter()
            .min_by(|a, b| {
                status_priority(&a.status)
                    .cmp(&status_priority(&b.status))
                    .then_with(|| b.year.as_deref().unwrap_or("").cmp(a.year.as_deref().unwrap_or("")))
            })
            .cloned();
        (best, false)
    };

    // 计算链上更新版本提示（设计 Q25：如本地 2016，权威已有 2026 即将实施）
    let newer_versions: Vec<SamrStandardItem> = if let Some(ref y) = target_year {
        deduped
            .iter()
            .filter(|v| match v.year.as_deref() {
                Some(vy) => vy > y.as_str() && matches!(v.status.as_str(), "现行" | "即将实施"),
                None => false,
            })
            .cloned()
            .collect()
    } else if let Some(ref m) = matched {
        let my = m.year.as_deref().unwrap_or("");
        deduped
            .iter()
            .filter(|v| {
                v.full_code != m.full_code
                    && v.year.as_deref().unwrap_or("") > my
                    && matches!(v.status.as_str(), "现行" | "即将实施")
            })
            .cloned()
            .collect()
    } else {
        Vec::new()
    };

    Ok(GbVerifyResult {
        query_standard_no: query_id,
        matched,
        exact_year_match,
        newer_versions,
        all_versions: deduped,
    })
}

fn build_tls_connector() -> TlsConnector {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    TlsConnector::from(Arc::new(config))
}

async fn fetch_samr_query_json(query_standard_no: &str) -> Result<String, String> {
    let encoded = utf8_percent_encode(query_standard_no, NON_ALPHANUMERIC).to_string();
    let path_and_query = format!("/gb/search/gbQueryPage?searchText={encoded}");

    let fut = async {
        let tcp = TcpStream::connect((SAMR_HOST, SAMR_PORT))
            .await
            .map_err(|e| format!("无法连接全国标准信息公共服务平台: {e}"))?;

        let server_name = ServerName::try_from(SAMR_HOST)
            .map_err(|_| "无效的目标域名".to_string())?;
        let tls = build_tls_connector()
            .connect(server_name, tcp)
            .await
            .map_err(|e| format!("HTTPS 握手失败: {e}"))?;

        let io = TokioIo::new(tls);
        let (mut sender, conn) = hyper::client::conn::http1::handshake(io)
            .await
            .map_err(|e| format!("HTTP 连接建立失败: {e}"))?;

        tokio::spawn(async move {
            let _ = conn.await;
        });

        let req = hyper::Request::builder()
            .method("GET")
            .uri(&path_and_query)
            .header("Host", SAMR_HOST)
            .header("Accept", "application/json, text/plain, */*")
            .header("Accept-Encoding", "identity")
            .header("User-Agent", "Mozilla/5.0 (compatible; VPW/1.0)")
            .header("Connection", "close")
            .body(Empty::<Bytes>::new())
            .map_err(|e| format!("构造请求失败: {e}"))?;

        let res = sender
            .send_request(req)
            .await
            .map_err(|e| format!("请求权威站点失败: {e}"))?;

        let status = res.status();
        let is_gzip = res
            .headers()
            .get(hyper::header::CONTENT_ENCODING)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.to_lowercase().contains("gzip"))
            .unwrap_or(false);

        if !status.is_success() {
            return Err(format!("权威站点返回异常状态码: {}", status.as_u16()));
        }

        let collected = res
            .into_body()
            .collect()
            .await
            .map_err(|e| format!("读取响应内容失败: {e}"))?
            .to_bytes();

        if collected.len() > MAX_RESPONSE_BYTES {
            return Err("权威站点返回数据过大，已中止解析".into());
        }

        if is_gzip {
            let mut decoder = GzDecoder::new(collected.as_ref());
            let mut text = String::new();
            decoder
                .read_to_string(&mut text)
                .map_err(|e| format!("解压响应失败: {e}"))?;
            Ok(text)
        } else {
            String::from_utf8(collected.to_vec())
                .map_err(|e| format!("权威站点返回非 UTF-8 内容: {e}"))
        }
    };

    tokio::time::timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS), fut)
        .await
        .map_err(|_| format!("连接全国标准信息公共服务平台超时（{REQUEST_TIMEOUT_SECS}s）"))?
}

/// 向全国标准信息公共服务平台（SAMR）核验单条国标状态与版本链。
/// 仅支持国标（GB / GB/T / GB/Z）；非国标直接返回可读错误。
#[tauri::command]
pub async fn verify_gb_standard(
    standard_no: String,
    year: Option<String>,
) -> Result<GbVerifyResult, String> {
    let (query_id, embedded_year) = split_identity_year(&standard_no);
    if query_id.is_empty() {
        return Err("标准号为空，无法核验".into());
    }
    if !is_gb_standard_no(&query_id) {
        return Err("仅国标（GB / GB/T / GB/Z）支持自动核验，其余层级请使用权威查询链接".into());
    }
    let effective_year = year
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or(embedded_year);

    let json = fetch_samr_query_json(&query_id).await?;
    parse_samr_response(&json, &query_id, effective_year.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gb_detection_only_allows_national_standards() {
        assert!(is_gb_standard_no("GB 1589"));
        assert!(is_gb_standard_no("GB/T 34590.1"));
        assert!(is_gb_standard_no("GB/Z 43202"));
        assert!(!is_gb_standard_no("ISO 26262"));
        assert!(!is_gb_standard_no("DB4403/T 357"));
        assert!(!is_gb_standard_no("T/CSAE 286.2"));
    }

    #[test]
    fn samr_unsorted_rows_lock_exact_year_and_surface_newer_version() {
        // 复现设计 §6.3 坑 1：SAMR 首条返回 1989 废止版，绝不能盲取首条
        let raw = r#"{
            "total": 3,
            "rows": [
                {
                    "id": "OLD1989",
                    "C_STD_CODE": "<sacinfo>GB</sacinfo> <sacinfo>1589</sacinfo>-1989",
                    "C_C_NAME": "汽车外廓尺寸限界",
                    "STATE": "废止",
                    "ISSUE_DATE": "1989-03-01",
                    "ACT_DATE": "1989-10-01",
                    "STD_NATURE": "强制性"
                },
                {
                    "id": "CUR2016",
                    "C_STD_CODE": "<sacinfo>GB</sacinfo> <sacinfo>1589</sacinfo>-2016",
                    "C_C_NAME": "汽车、挂车及汽车列车外廓尺寸、轴荷及质量限值",
                    "STATE": "现行",
                    "ISSUE_DATE": "2016-07-26",
                    "ACT_DATE": "2016-07-26",
                    "STD_NATURE": "强制性"
                },
                {
                    "id": "NEW2026",
                    "C_STD_CODE": "<sacinfo>GB</sacinfo> <sacinfo>1589</sacinfo>-2026",
                    "C_C_NAME": "汽车、挂车及汽车列车外廓尺寸、轴荷及质量限值",
                    "STATE": "即将实施",
                    "ISSUE_DATE": "2026-08-27",
                    "ACT_DATE": "2027-07-01",
                    "STD_NATURE": "强制性"
                }
            ]
        }"#;

        let res = parse_samr_response(raw, "GB 1589", Some("2016")).unwrap();
        assert!(res.exact_year_match);
        let m = res.matched.expect("应锁定 2016 版");
        assert_eq!(m.year.as_deref(), Some("2016"));
        assert_eq!(m.status, "现行");
        assert_eq!(m.published_at.as_deref(), Some("2016-07-26"));
        assert_eq!(
            m.detail_url,
            "https://std.samr.gov.cn/gb/search/gbDetailed?id=CUR2016"
        );
        // 应发现 2026 即将实施新版
        assert_eq!(res.newer_versions.len(), 1);
        assert_eq!(res.newer_versions[0].year.as_deref(), Some("2026"));
        assert_eq!(res.newer_versions[0].status, "即将实施");
        assert_eq!(res.all_versions.len(), 3);
    }

    #[test]
    fn samr_exact_identity_filters_out_other_part_numbers() {
        // 复现设计 §6.3 坑 2：查 GB/T 34590.1 会返回 .10/.11/.12，必须严格过滤
        let raw = r#"{
            "total": 4,
            "rows": [
                {
                    "id": "P10",
                    "C_STD_CODE": "<sacinfo>GB/T</sacinfo> <sacinfo>34590.10</sacinfo>-2022",
                    "C_C_NAME": "道路车辆 功能安全 第10部分：指南",
                    "STATE": "现行",
                    "ISSUE_DATE": "2022-12-30",
                    "ACT_DATE": "2023-07-01"
                },
                {
                    "id": "P11",
                    "C_STD_CODE": "GB/T 34590.11-2022",
                    "C_C_NAME": "第11部分",
                    "STATE": "现行"
                },
                {
                    "id": "P1",
                    "C_STD_CODE": "<sacinfo>GB/T</sacinfo> <sacinfo>34590.1</sacinfo>-2022",
                    "C_C_NAME": "道路车辆 功能安全 第1部分：术语",
                    "STATE": "现行",
                    "ISSUE_DATE": "2022-12-30",
                    "ACT_DATE": "2023-07-01"
                }
            ]
        }"#;

        let res = parse_samr_response(raw, "GB/T 34590.1", None).unwrap();
        assert_eq!(res.all_versions.len(), 1);
        let m = res.matched.expect("应精确命中第 1 部分");
        assert_eq!(m.standard_no, "GB/T 34590.1");
        assert_eq!(m.year.as_deref(), Some("2022"));
        assert_eq!(m.status, "现行");
        assert!(res.newer_versions.is_empty());
    }

    #[test]
    fn samr_no_year_prefers_active_over_abolished() {
        let raw = r#"{
            "total": 2,
            "rows": [
                {
                    "id": "OLD",
                    "C_STD_CODE": "GB 7258-2004",
                    "C_C_NAME": "旧版",
                    "STATE": "被代替",
                    "ISSUE_DATE": "2004-04-01",
                    "ACT_DATE": "2004-10-01"
                },
                {
                    "id": "NOW",
                    "C_STD_CODE": "GB 7258-2017",
                    "C_C_NAME": "机动车运行安全技术条件",
                    "STATE": "现行",
                    "ISSUE_DATE": "2017-09-29",
                    "ACT_DATE": "2018-01-01"
                }
            ]
        }"#;

        let res = parse_samr_response(raw, "GB 7258", None).unwrap();
        let m = res.matched.unwrap();
        assert_eq!(m.year.as_deref(), Some("2017"));
        assert_eq!(m.status, "现行");
        assert_eq!(res.all_versions[1].status, "已被替代");
    }

    #[test]
    fn samr_empty_rows_returns_none_cleanly() {
        let raw = r#"{"total": 0, "rows": []}"#;
        let res = parse_samr_response(raw, "GB 99999", Some("2024")).unwrap();
        assert!(res.matched.is_none());
        assert!(!res.exact_year_match);
        assert!(res.all_versions.is_empty());
    }
}
