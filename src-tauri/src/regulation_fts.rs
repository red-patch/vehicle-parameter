//! 法规标准库本地 FTS5 索引与解析产物读写（设计文档 docs/plans/2026-12-14-regulation-fulltext-search-design.md v4）

use crate::regulations::is_dataless;
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;
use unicode_normalization::UnicodeNormalization;

pub const PARSED_DIR_NAME: &str = "_parsed";
pub const PARSED_SCHEMA_VERSION: u32 = 1;

// ==================== UTC 时间工具（精确 RFC3339 秒级，YYYY-MM-DDTHH:MM:SSZ） ====================

fn unix_secs_to_utc_parts(secs: u64) -> (i64, u32, u32, u32, u32, u32) {
    let days = (secs / 86_400) as i64;
    let rem = (secs % 86_400) as u32;
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32, hour, minute, second)
}

pub(crate) fn utc_now_rfc3339() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (y, m, d, hh, mm, ss) = unix_secs_to_utc_parts(secs);
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

pub(crate) fn utc_now_month() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (y, m, _, _, _, _) = unix_secs_to_utc_parts(secs);
    format!("{y:04}-{m:02}")
}

// ==================== 数据模型 ====================

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedPage {
    pub page_num: u32,
    #[serde(default)]
    pub headings: Vec<String>,
    #[serde(default)]
    pub markdown: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedRegulationDoc {
    pub schema_version: u32,
    pub sha256: String,
    pub engine: String,
    pub parsed_at: String,
    pub source_file_name: String,
    pub page_count: u32,
    #[serde(default)]
    pub cost_page_num: u32,
    #[serde(default)]
    pub pages: Vec<ParsedPage>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncFtsResult {
    pub indexed_docs: usize,
    pub total_pages: usize,
    pub dataless_parsed_files: usize,
    pub corrupt_files: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CleanupCacheResult {
    pub removed_files: usize,
    pub freed_bytes: u64,
    pub removed_index_docs: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParseStateItem {
    pub status: String,
    pub page_count: Option<u32>,
    pub error_message: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HighlightSpan {
    pub start: usize,
    pub end: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnippetItem {
    pub page_num: u32,
    pub headings: Vec<String>,
    pub text: String,
    pub highlights: Vec<HighlightSpan>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MatchedPageHit {
    pub page_num: u32,
    pub hit_count: u32,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchDocHit {
    pub sha256: String,
    pub total_hits: u32,
    pub same_page_all_hit: bool,
    pub matched_pages: Vec<MatchedPageHit>,
    pub snippets: Vec<SnippetItem>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchFulltextResult {
    pub query_tokens: Vec<String>,
    pub docs: Vec<SearchDocHit>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReadParsedPagesResult {
    pub sha256: String,
    pub page_count: u32,
    pub pages: Vec<ParsedPage>,
}

// ==================== 路径与 SQLite 初始化 ====================

pub(crate) fn sha256_prefix16(sha256: &str) -> &str {
    if sha256.len() >= 16 {
        &sha256[..16]
    } else {
        sha256
    }
}

pub(crate) fn parsed_dir(root: &str) -> PathBuf {
    Path::new(root).join(PARSED_DIR_NAME)
}

pub(crate) fn parsed_file_path(root: &str, sha256: &str) -> PathBuf {
    parsed_dir(root).join(format!("{}.json", sha256_prefix16(sha256)))
}

pub(crate) fn root_hash16(root: &str) -> String {
    let norm = root
        .trim()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string();
    let mut hasher = Sha256::new();
    hasher.update(norm.as_bytes());
    let digest = hasher.finalize();
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn db_path_for_root(cache_dir: &Path, root: &str) -> PathBuf {
    cache_dir.join(format!("vpw-reg-fts-{}.sqlite", root_hash16(root)))
}

pub(crate) fn app_cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("无法获取本机缓存目录: {e}"))?;
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建缓存目录: {e}"))?;
    }
    Ok(dir)
}

pub(crate) fn open_db_at(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("无法创建 SQLite 目录: {e}"))?;
        }
    }
    let conn = Connection::open(path).map_err(|e| format!("无法打开全文索引库: {e}"))?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS parsed_docs (
          sha256        TEXT PRIMARY KEY,
          schema_ver    INTEGER NOT NULL,
          parsed_at     TEXT NOT NULL,
          page_count    INTEGER NOT NULL,
          cost_page_num INTEGER NOT NULL DEFAULT 0,
          char_count    INTEGER NOT NULL
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS regulation_pages_fts USING fts5(
          sha256 UNINDEXED,
          page_num UNINDEXED,
          headings UNINDEXED,
          plain_text,
          tokenize = 'trigram'
        );

        CREATE TABLE IF NOT EXISTS parse_jobs (
          sha256          TEXT PRIMARY KEY,
          file_name       TEXT NOT NULL,
          file_size       INTEGER NOT NULL,
          estimated_pages INTEGER NOT NULL,
          status          TEXT NOT NULL,
          force_reparse   INTEGER NOT NULL DEFAULT 0,
          enqueued_at     TEXT NOT NULL,
          total_chunks    INTEGER NOT NULL DEFAULT 0,
          done_chunks     INTEGER NOT NULL DEFAULT 0,
          error_message   TEXT,
          updated_at      TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS parse_chunks (
          sha256          TEXT NOT NULL,
          chunk_index     INTEGER NOT NULL,
          start_page      INTEGER NOT NULL,
          end_page        INTEGER NOT NULL,
          task_id         TEXT,
          status          TEXT NOT NULL,
          cost_page_num   INTEGER NOT NULL DEFAULT 0,
          result_json     TEXT,
          updated_at      TEXT NOT NULL,
          PRIMARY KEY (sha256, chunk_index)
        );
        ",
    )
    .map_err(|e| format!("初始化全文索引库表结构失败: {e}"))?;
    Ok(conn)
}

pub(crate) fn open_db_for_root(cache_dir: &Path, root: &str) -> Result<Connection, String> {
    let path = db_path_for_root(cache_dir, root);
    open_db_at(&path)
}

// ==================== plain_text 清洗与产物读取 ====================

fn html_block_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)</?(?:tr|td|th|br|p|div|li|table|thead|tbody|h[1-6])[^>]*>")
            .expect("html block regex")
    })
}

fn html_any_tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("html tag regex"))
}

fn md_table_sep_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?m)^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$")
            .expect("md table sep regex")
    })
}

fn md_heading_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?m)^\s{0,3}#{1,6}\s+").expect("md heading regex"))
}

pub(crate) fn markdown_to_plain_text(md: &str) -> String {
    let s = html_block_re().replace_all(md, " ");
    let s = html_any_tag_re().replace_all(&s, " ");
    let s = md_table_sep_re().replace_all(&s, " ");
    let s = md_heading_re().replace_all(&s, "");
    let s = s
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("**", "")
        .replace("__", "")
        .replace('`', "")
        .replace('|', " ");
    let nfkc: String = s.nfkc().collect();
    nfkc.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[derive(Debug)]
pub(crate) enum ParsedFileRead {
    Ok(ParsedRegulationDoc),
    NotFound,
    Dataless,
    Corrupt(String),
}

pub(crate) fn read_parsed_file_checked(path: &Path, expected_sha256: Option<&str>) -> ParsedFileRead {
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(_) => return ParsedFileRead::NotFound,
    };
    if is_dataless(&meta) {
        return ParsedFileRead::Dataless;
    }
    let content = match std::fs::read_to_string(path) {
        Ok(c) => c,
        Err(e) => return ParsedFileRead::Corrupt(format!("读取失败: {e}")),
    };
    let doc: ParsedRegulationDoc = match serde_json::from_str(&content) {
        Ok(d) => d,
        Err(e) => return ParsedFileRead::Corrupt(format!("JSON 解析失败: {e}")),
    };
    if doc.schema_version == 0 || doc.schema_version > PARSED_SCHEMA_VERSION {
        return ParsedFileRead::Corrupt(format!("不支持的 schemaVersion: {}", doc.schema_version));
    }
    if doc.sha256.len() != 64 || !doc.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return ParsedFileRead::Corrupt("sha256 字段无效".into());
    }
    if let Some(exp) = expected_sha256 {
        if !doc.sha256.eq_ignore_ascii_case(exp) {
            return ParsedFileRead::Corrupt("文件内容 sha256 与预期不匹配".into());
        }
    }
    if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
        if !doc.sha256.to_ascii_lowercase().starts_with(&stem.to_ascii_lowercase()) {
            return ParsedFileRead::Corrupt("文件名哈希前缀与内部 sha256 不一致".into());
        }
    }
    ParsedFileRead::Ok(doc)
}

pub(crate) fn upsert_parsed_doc_in_conn(
    conn: &mut Connection,
    doc: &ParsedRegulationDoc,
) -> Result<(), String> {
    let tx = conn
        .transaction()
        .map_err(|e| format!("开启索引写入事务失败: {e}"))?;
    let sha = doc.sha256.to_ascii_lowercase();
    tx.execute(
        "DELETE FROM regulation_pages_fts WHERE sha256 = ?1",
        params![sha],
    )
    .map_err(|e| format!("清理旧全文索引失败: {e}"))?;

    let mut total_chars: usize = 0;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO regulation_pages_fts (sha256, page_num, headings, plain_text)
                 VALUES (?1, ?2, ?3, ?4)",
            )
            .map_err(|e| format!("准备插入全文索引语句失败: {e}"))?;

        for page in &doc.pages {
            let plain = markdown_to_plain_text(&page.markdown);
            total_chars += plain.chars().count();
            let headings_json =
                serde_json::to_string(&page.headings).unwrap_or_else(|_| "[]".to_string());
            stmt.execute(params![sha, page.page_num as i64, headings_json, plain])
                .map_err(|e| format!("写入第 {} 页全文索引失败: {e}", page.page_num))?;
        }
    }

    tx.execute(
        "REPLACE INTO parsed_docs (sha256, schema_ver, parsed_at, page_count, cost_page_num, char_count)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            sha,
            doc.schema_version as i64,
            doc.parsed_at,
            doc.page_count as i64,
            doc.cost_page_num as i64,
            total_chars as i64
        ],
    )
    .map_err(|e| format!("更新 parsed_docs 失败: {e}"))?;

    tx.commit().map_err(|e| format!("提交索引事务失败: {e}"))?;
    Ok(())
}

// ==================== 增量同步与孤儿裁剪 ====================

pub(crate) fn sync_fts_blocking(cache_dir: &Path, root: &str) -> Result<SyncFtsResult, String> {
    let mut conn = open_db_for_root(cache_dir, root)?;
    let pdir = parsed_dir(root);

    let mut existing: HashMap<String, String> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT sha256, parsed_at FROM parsed_docs")
            .map_err(|e| format!("读取 parsed_docs 失败: {e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("遍历 parsed_docs 失败: {e}"))?;
        for row in rows.flatten() {
            existing.insert(row.0, row.1);
        }
    }

    let mut dataless_parsed_files = 0usize;
    let mut corrupt_files: Vec<String> = Vec::new();
    let mut disk_valid_shas: HashSet<String> = HashSet::new();
    let mut disk_dataless_prefixes: HashSet<String> = HashSet::new();

    if pdir.is_dir() {
        let entries = std::fs::read_dir(&pdir).map_err(|e| format!("读取 _parsed 目录失败: {e}"))?;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if name.starts_with('.') || !name.ends_with(".json") {
                continue;
            }
            match read_parsed_file_checked(&path, None) {
                ParsedFileRead::Ok(doc) => {
                    let sha = doc.sha256.to_ascii_lowercase();
                    disk_valid_shas.insert(sha.clone());
                    let needs_upsert = existing
                        .get(&sha)
                        .map(|old_at| old_at != &doc.parsed_at)
                        .unwrap_or(true);
                    if needs_upsert {
                        upsert_parsed_doc_in_conn(&mut conn, &doc)?;
                    }
                }
                ParsedFileRead::Dataless => {
                    dataless_parsed_files += 1;
                    if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                        disk_dataless_prefixes.insert(stem.to_ascii_lowercase());
                    }
                }
                ParsedFileRead::Corrupt(_) => {
                    corrupt_files.push(name.to_string());
                }
                ParsedFileRead::NotFound => {}
            }
        }
    }

    let orphans: Vec<String> = existing
        .keys()
        .filter(|sha| {
            !disk_valid_shas.contains(*sha)
                && !disk_dataless_prefixes.contains(sha256_prefix16(sha))
        })
        .cloned()
        .collect();
    if !orphans.is_empty() {
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启孤儿清理事务失败: {e}"))?;
        for sha in &orphans {
            tx.execute(
                "DELETE FROM regulation_pages_fts WHERE sha256 = ?1",
                params![sha],
            )
            .map_err(|e| format!("删除孤儿 FTS 行失败: {e}"))?;
            tx.execute("DELETE FROM parsed_docs WHERE sha256 = ?1", params![sha])
                .map_err(|e| format!("删除孤儿 parsed_docs 失败: {e}"))?;
        }
        tx.commit().map_err(|e| format!("提交孤儿清理事务失败: {e}"))?;
    }

    let (indexed_docs, total_pages): (i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(page_count), 0) FROM parsed_docs",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));

    corrupt_files.sort();
    Ok(SyncFtsResult {
        indexed_docs: indexed_docs.max(0) as usize,
        total_pages: total_pages.max(0) as usize,
        dataless_parsed_files,
        corrupt_files,
    })
}

pub(crate) fn cleanup_cache_blocking(
    cache_dir: &Path,
    root: &str,
    active_sha256s: &[String],
) -> Result<CleanupCacheResult, String> {
    let active_full: HashSet<String> = active_sha256s
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    let active_prefixes: HashSet<String> = active_full
        .iter()
        .map(|s| sha256_prefix16(s).to_string())
        .collect();

    let mut removed_files = 0usize;
    let mut freed_bytes = 0u64;
    let pdir = parsed_dir(root);
    if pdir.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&pdir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if name.starts_with('.') || !name.ends_with(".json") {
                    continue;
                }
                let stem = name.trim_end_matches(".json").to_ascii_lowercase();
                if !active_prefixes.contains(&stem) {
                    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                    if std::fs::remove_file(&path).is_ok() {
                        removed_files += 1;
                        freed_bytes += size;
                    }
                }
            }
        }
    }

    let mut conn = open_db_for_root(cache_dir, root)?;
    let mut removed_index_docs = 0usize;

    let mut stale_docs: Vec<String> = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT sha256 FROM parsed_docs")
            .map_err(|e| format!("查询 parsed_docs 失败: {e}"))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| format!("遍历 parsed_docs 失败: {e}"))?;
        for sha in rows.flatten() {
            if !active_full.contains(&sha.to_ascii_lowercase()) {
                stale_docs.push(sha);
            }
        }
    }

    let mut stale_jobs: Vec<String> = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT sha256 FROM parse_jobs WHERE status != 'running'")
            .map_err(|e| format!("查询 parse_jobs 失败: {e}"))?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| format!("遍历 parse_jobs 失败: {e}"))?;
        for sha in rows.flatten() {
            if !active_full.contains(&sha.to_ascii_lowercase()) {
                stale_jobs.push(sha);
            }
        }
    }

    if !stale_docs.is_empty() || !stale_jobs.is_empty() {
        let tx = conn
            .transaction()
            .map_err(|e| format!("开启缓存清理事务失败: {e}"))?;
        for sha in &stale_docs {
            tx.execute(
                "DELETE FROM regulation_pages_fts WHERE sha256 = ?1",
                params![sha],
            )
            .map_err(|e| format!("清理 FTS 失败: {e}"))?;
            let n = tx
                .execute("DELETE FROM parsed_docs WHERE sha256 = ?1", params![sha])
                .map_err(|e| format!("清理 parsed_docs 失败: {e}"))?;
            removed_index_docs += n;
        }
        for sha in &stale_jobs {
            tx.execute("DELETE FROM parse_chunks WHERE sha256 = ?1", params![sha])
                .map_err(|e| format!("清理孤儿 parse_chunks 失败: {e}"))?;
            tx.execute("DELETE FROM parse_jobs WHERE sha256 = ?1", params![sha])
                .map_err(|e| format!("清理孤儿 parse_jobs 失败: {e}"))?;
        }
        tx.commit().map_err(|e| format!("提交缓存清理事务失败: {e}"))?;
    }

    Ok(CleanupCacheResult {
        removed_files,
        freed_bytes,
        removed_index_docs,
    })
}

// ==================== 多源解析状态 5 级优先级裁定 ====================

pub(crate) fn list_parse_states_blocking(
    cache_dir: &Path,
    root: &str,
    sha256s: &[String],
) -> Result<HashMap<String, ParseStateItem>, String> {
    let conn = open_db_for_root(cache_dir, root)?;

    let mut jobs: HashMap<String, (String, i64, Option<String>)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT sha256, status, force_reparse, error_message FROM parse_jobs")
            .map_err(|e| format!("读取 parse_jobs 失败: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, Option<String>>(3)?,
                ))
            })
            .map_err(|e| format!("遍历 parse_jobs 失败: {e}"))?;
        for row in rows.flatten() {
            jobs.insert(row.0.to_ascii_lowercase(), (row.1, row.2, row.3));
        }
    }

    let mut docs: HashMap<String, u32> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT sha256, page_count FROM parsed_docs")
            .map_err(|e| format!("读取 parsed_docs 失败: {e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
            .map_err(|e| format!("遍历 parsed_docs 失败: {e}"))?;
        for row in rows.flatten() {
            docs.insert(row.0.to_ascii_lowercase(), row.1.max(0) as u32);
        }
    }

    let mut out = HashMap::with_capacity(sha256s.len());
    for raw_sha in sha256s {
        let sha = raw_sha.trim().to_ascii_lowercase();
        if sha.is_empty() {
            continue;
        }
        if let Some((status, force_reparse, err_msg)) = jobs.get(&sha) {
            if status == "running" || status == "pending" {
                out.insert(
                    raw_sha.clone(),
                    ParseStateItem {
                        status: status.clone(),
                        page_count: docs.get(&sha).copied(),
                        error_message: None,
                    },
                );
                continue;
            }
            if status == "failed" && (*force_reparse == 1 || !docs.contains_key(&sha)) {
                out.insert(
                    raw_sha.clone(),
                    ParseStateItem {
                        status: "failed".into(),
                        page_count: docs.get(&sha).copied(),
                        error_message: err_msg.clone(),
                    },
                );
                continue;
            }
        }
        if let Some(&pc) = docs.get(&sha) {
            out.insert(
                raw_sha.clone(),
                ParseStateItem {
                    status: "parsed".into(),
                    page_count: Some(pc),
                    error_message: None,
                },
            );
            continue;
        }
        let path = parsed_file_path(root, &sha);
        match read_parsed_file_checked(&path, Some(&sha)) {
            ParsedFileRead::Dataless => {
                out.insert(
                    raw_sha.clone(),
                    ParseStateItem {
                        status: "dataless".into(),
                        page_count: None,
                        error_message: None,
                    },
                );
            }
            ParsedFileRead::Corrupt(msg) => {
                out.insert(
                    raw_sha.clone(),
                    ParseStateItem {
                        status: "corrupt".into(),
                        page_count: None,
                        error_message: Some(msg),
                    },
                );
            }
            ParsedFileRead::Ok(doc) => {
                out.insert(
                    raw_sha.clone(),
                    ParseStateItem {
                        status: "parsed".into(),
                        page_count: Some(doc.page_count),
                        error_message: None,
                    },
                );
            }
            ParsedFileRead::NotFound => {
                out.insert(
                    raw_sha.clone(),
                    ParseStateItem {
                        status: "unparsed".into(),
                        page_count: None,
                        error_message: None,
                    },
                );
            }
        }
    }

    Ok(out)
}

// ==================== 确定性查询解析器、检索与 UTF-16 高亮 ====================

pub(crate) fn parse_query_tokens(query: &str) -> Vec<String> {
    let normalized_quotes = query.replace(['“', '”'], "\"");
    let nfkc: String = normalized_quotes.nfkc().collect();
    let chars: Vec<char> = nfkc.chars().collect();
    let mut raw_tokens: Vec<String> = Vec::new();
    let mut i = 0;

    while i < chars.len() {
        if chars[i].is_whitespace() {
            i += 1;
            continue;
        }
        if chars[i] == '"' {
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == '"') {
                let phrase: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                let cleaned = phrase.split_whitespace().collect::<Vec<_>>().join(" ");
                if !cleaned.is_empty() {
                    raw_tokens.push(cleaned);
                }
                i = i + 1 + rel_end + 1;
                continue;
            } else {
                i += 1;
                continue;
            }
        }
        let start = i;
        while i < chars.len() && !chars[i].is_whitespace() && chars[i] != '"' {
            i += 1;
        }
        let word: String = chars[start..i].iter().collect();
        if !word.is_empty() {
            raw_tokens.push(word);
        }
    }

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for tok in raw_tokens {
        let lower = tok.to_ascii_lowercase();
        if !lower.is_empty() && seen.insert(lower.clone()) {
            out.push(lower);
        }
    }
    out
}

fn escape_fts5_phrase(token: &str) -> String {
    format!("\"{}\"", token.replace('"', "\"\""))
}

fn escape_like_pattern(token: &str) -> String {
    let mut out = String::with_capacity(token.len() + 2);
    out.push('%');
    for ch in token.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out.push('%');
    out
}

fn find_token_byte_spans(
    lower_text: &str,
    tokens: &[String],
) -> (Vec<(usize, usize)>, u32, usize) {
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let mut total_hits: u32 = 0;
    let mut matched_token_kinds: usize = 0;

    for tok in tokens {
        if tok.is_empty() {
            continue;
        }
        let mut count_for_tok = 0u32;
        let mut offset = 0usize;
        while let Some(rel) = lower_text[offset..].find(tok.as_str()) {
            let start = offset + rel;
            let end = start + tok.len();
            spans.push((start, end));
            count_for_tok += 1;
            offset = end;
        }
        if count_for_tok > 0 {
            matched_token_kinds += 1;
            total_hits += count_for_tok;
        }
    }

    spans.sort_by_key(|&(s, e)| (s, e));
    (spans, total_hits, matched_token_kinds)
}

pub(crate) fn merge_highlight_spans(mut spans: Vec<HighlightSpan>) -> Vec<HighlightSpan> {
    if spans.is_empty() {
        return spans;
    }
    spans.sort_by_key(|s| (s.start, s.end));
    let mut merged: Vec<HighlightSpan> = Vec::with_capacity(spans.len());
    for span in spans {
        if let Some(last) = merged.last_mut() {
            if span.start <= last.end {
                if span.end > last.end {
                    last.end = span.end;
                }
                continue;
            }
        }
        merged.push(span);
    }
    merged
}

pub(crate) fn build_snippet_utf16(
    plain_text: &str,
    tokens: &[String],
) -> (String, Vec<HighlightSpan>, u32, usize) {
    let lower = plain_text.to_ascii_lowercase();
    debug_assert_eq!(lower.len(), plain_text.len());
    let (byte_spans, total_hits, distinct_kinds) = find_token_byte_spans(&lower, tokens);
    if byte_spans.is_empty() {
        return (String::new(), Vec::new(), 0, 0);
    }

    let char_bytes: Vec<usize> = plain_text.char_indices().map(|(b, _)| b).collect();
    let total_chars = char_bytes.len();
    let byte_to_char = |b: usize| -> usize {
        char_bytes.binary_search(&b).unwrap_or_else(|i| i)
    };

    let first_start_char = byte_to_char(byte_spans[0].0);
    let first_end_char = byte_to_char(byte_spans[0].1);

    let mut win_start_char = first_start_char.saturating_sub(40);
    let mut win_end_char = (first_end_char + 40).min(total_chars);
    if win_end_char - win_start_char > 160 {
        win_end_char = (win_start_char + 160).min(total_chars);
    }
    if win_end_char - win_start_char < 160 {
        let remain = 160 - (win_end_char - win_start_char);
        let add_right = remain.min(total_chars - win_end_char);
        win_end_char += add_right;
        let remain2 = 160 - (win_end_char - win_start_char);
        win_start_char = win_start_char.saturating_sub(remain2);
    }

    let win_start_byte = char_bytes[win_start_char];
    let win_end_byte = if win_end_char < total_chars {
        char_bytes[win_end_char]
    } else {
        plain_text.len()
    };

    let prefix_ellipsis = win_start_char > 0;
    let suffix_ellipsis = win_end_char < total_chars;
    let core_slice = &plain_text[win_start_byte..win_end_byte];

    let mut text = String::with_capacity(core_slice.len() + 6);
    let mut prefix_utf16 = 0usize;
    if prefix_ellipsis {
        text.push('…');
        prefix_utf16 = '…'.len_utf16();
    }
    text.push_str(core_slice);
    if suffix_ellipsis {
        text.push('…');
    }

    let mut raw_highlights: Vec<HighlightSpan> = Vec::new();
    for (bs, be) in byte_spans {
        if be <= win_start_byte || bs >= win_end_byte {
            continue;
        }
        let rel_s = bs.max(win_start_byte) - win_start_byte;
        let rel_e = be.min(win_end_byte) - win_start_byte;
        if rel_s >= rel_e {
            continue;
        }
        let u16_s = prefix_utf16 + core_slice[..rel_s].encode_utf16().count();
        let u16_e = prefix_utf16 + core_slice[..rel_e].encode_utf16().count();
        if u16_e > u16_s {
            raw_highlights.push(HighlightSpan {
                start: u16_s,
                end: u16_e,
            });
        }
    }

    let highlights = merge_highlight_spans(raw_highlights);
    (text, highlights, total_hits, distinct_kinds)
}

pub(crate) fn search_fulltext_blocking(
    cache_dir: &Path,
    root: &str,
    query: &str,
    allowed_sha256s: &[String],
    max_snippets_per_doc: usize,
    focus_sha256: Option<&str>,
) -> Result<SearchFulltextResult, String> {
    let tokens = parse_query_tokens(query);
    if tokens.is_empty() || allowed_sha256s.is_empty() {
        return Ok(SearchFulltextResult {
            query_tokens: tokens,
            docs: Vec::new(),
        });
    }

    let allowed_set: HashSet<String> = allowed_sha256s
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if allowed_set.is_empty() {
        return Ok(SearchFulltextResult {
            query_tokens: tokens,
            docs: Vec::new(),
        });
    }

    let focus_lower = focus_sha256
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let conn = open_db_for_root(cache_dir, root)?;

    let mut per_token_docs: Vec<HashMap<String, HashSet<u32>>> = Vec::with_capacity(tokens.len());

    for tok in &tokens {
        let mut doc_pages: HashMap<String, HashSet<u32>> = HashMap::new();
        if tok.chars().count() >= 3 {
            let fts_expr = escape_fts5_phrase(tok);
            let mut stmt = conn
                .prepare(
                    "SELECT sha256, page_num FROM regulation_pages_fts WHERE plain_text MATCH ?1",
                )
                .map_err(|e| format!("准备 FTS5 查询失败: {e}"))?;
            let rows = stmt
                .query_map(params![fts_expr], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })
                .map_err(|e| format!("执行 FTS5 查询失败: {e}"))?;
            for row in rows.flatten() {
                let sha = row.0.to_ascii_lowercase();
                if allowed_set.contains(&sha) {
                    if let Some(ref f) = focus_lower {
                        if &sha != f {
                            continue;
                        }
                    }
                    doc_pages.entry(sha).or_default().insert(row.1.max(1) as u32);
                }
            }
        } else {
            let pat = escape_like_pattern(tok);
            let mut stmt = conn
                .prepare(
                    "SELECT sha256, page_num FROM regulation_pages_fts WHERE plain_text LIKE ?1 ESCAPE '\\'",
                )
                .map_err(|e| format!("准备 LIKE 短词查询失败: {e}"))?;
            let rows = stmt
                .query_map(params![pat], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })
                .map_err(|e| format!("执行 LIKE 短词查询失败: {e}"))?;
            for row in rows.flatten() {
                let sha = row.0.to_ascii_lowercase();
                if allowed_set.contains(&sha) {
                    if let Some(ref f) = focus_lower {
                        if &sha != f {
                            continue;
                        }
                    }
                    doc_pages.entry(sha).or_default().insert(row.1.max(1) as u32);
                }
            }
        }
        per_token_docs.push(doc_pages);
    }

    let mut candidate_shas: HashSet<String> = per_token_docs[0].keys().cloned().collect();
    for map in &per_token_docs[1..] {
        candidate_shas.retain(|sha| map.contains_key(sha));
    }
    if candidate_shas.is_empty() {
        return Ok(SearchFulltextResult {
            query_tokens: tokens,
            docs: Vec::new(),
        });
    }

    let mut page_stmt = conn
        .prepare(
            "SELECT headings, plain_text FROM regulation_pages_fts WHERE sha256 = ?1 AND page_num = ?2",
        )
        .map_err(|e| format!("准备页面回查失败: {e}"))?;

    let mut docs_out: Vec<SearchDocHit> = Vec::with_capacity(candidate_shas.len());
    for sha in candidate_shas {
        let mut union_pages: HashSet<u32> = HashSet::new();
        for map in &per_token_docs {
            if let Some(ps) = map.get(&sha) {
                union_pages.extend(ps.iter().copied());
            }
        }
        let mut sorted_pages: Vec<u32> = union_pages.into_iter().collect();
        sorted_pages.sort_unstable();

        struct PageEval {
            page_num: u32,
            headings: Vec<String>,
            text: String,
            highlights: Vec<HighlightSpan>,
            hit_count: u32,
            distinct_kinds: usize,
        }

        let mut evals: Vec<PageEval> = Vec::new();
        let mut total_hits: u32 = 0;
        let mut same_page_all_hit = false;

        for page_num in sorted_pages {
            let row: Option<(String, String)> = page_stmt
                .query_row(params![sha, page_num as i64], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .optional()
                .map_err(|e| format!("读取命中页失败: {e}"))?;
            let Some((headings_json, plain_text)) = row else {
                continue;
            };
            let (snippet_text, highlights, hit_count, distinct_kinds) =
                build_snippet_utf16(&plain_text, &tokens);
            if hit_count == 0 {
                continue;
            }
            if distinct_kinds >= tokens.len() {
                same_page_all_hit = true;
            }
            total_hits += hit_count;
            let headings: Vec<String> = serde_json::from_str(&headings_json).unwrap_or_default();
            evals.push(PageEval {
                page_num,
                headings,
                text: snippet_text,
                highlights,
                hit_count,
                distinct_kinds,
            });
        }

        if evals.is_empty() {
            continue;
        }

        let matched_pages: Vec<MatchedPageHit> = evals
            .iter()
            .map(|e| MatchedPageHit {
                page_num: e.page_num,
                hit_count: e.hit_count,
            })
            .collect();

        evals.sort_by(|a, b| {
            b.distinct_kinds
                .cmp(&a.distinct_kinds)
                .then_with(|| a.page_num.cmp(&b.page_num))
        });

        let limit = if focus_lower.as_deref() == Some(sha.as_str()) {
            evals.len()
        } else {
            max_snippets_per_doc.max(1).min(evals.len())
        };

        let snippets: Vec<SnippetItem> = evals
            .into_iter()
            .take(limit)
            .map(|e| SnippetItem {
                page_num: e.page_num,
                headings: e.headings,
                text: e.text,
                highlights: e.highlights,
            })
            .collect();

        docs_out.push(SearchDocHit {
            sha256: sha,
            total_hits,
            same_page_all_hit,
            matched_pages,
            snippets,
        });
    }

    docs_out.sort_by(|a, b| {
        b.same_page_all_hit
            .cmp(&a.same_page_all_hit)
            .then_with(|| b.total_hits.cmp(&a.total_hits))
            .then_with(|| a.sha256.cmp(&b.sha256))
    });

    Ok(SearchFulltextResult {
        query_tokens: tokens,
        docs: docs_out,
    })
}

pub(crate) fn read_parsed_pages_blocking(
    root: &str,
    sha256: &str,
    start_page: u32,
    end_page: u32,
) -> Result<ReadParsedPagesResult, String> {
    let sha = sha256.trim().to_ascii_lowercase();
    if sha.len() != 64 {
        return Err("无效的 sha256 参数".into());
    }
    let path = parsed_file_path(root, &sha);
    let doc = match read_parsed_file_checked(&path, Some(&sha)) {
        ParsedFileRead::Ok(d) => d,
        ParsedFileRead::NotFound => return Err("该法规尚未解析正文".into()),
        ParsedFileRead::Dataless => {
            return Err("解析产物位于云端尚未下载到本机，请在访达中下载后再试".into())
        }
        ParsedFileRead::Corrupt(e) => return Err(format!("解析产物文件损坏: {e}")),
    };
    let s = start_page.max(1);
    let e = end_page.max(s);
    let pages: Vec<ParsedPage> = doc
        .pages
        .into_iter()
        .filter(|p| p.page_num >= s && p.page_num <= e)
        .collect();
    Ok(ReadParsedPagesResult {
        sha256: doc.sha256,
        page_count: doc.page_count,
        pages,
    })
}

// ==================== Tauri 命令 ====================

#[tauri::command]
pub async fn sync_regulation_fts_index(
    app: tauri::AppHandle,
    root: String,
) -> Result<SyncFtsResult, String> {
    let cache_dir = app_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || sync_fts_blocking(&cache_dir, &root))
        .await
        .map_err(|e| format!("同步全文索引任务失败: {e}"))?
}

#[tauri::command]
pub async fn cleanup_unreferenced_parsed_cache(
    app: tauri::AppHandle,
    root: String,
    active_sha256s: Vec<String>,
) -> Result<CleanupCacheResult, String> {
    let cache_dir = app_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        cleanup_cache_blocking(&cache_dir, &root, &active_sha256s)
    })
    .await
    .map_err(|e| format!("清理未引用缓存任务失败: {e}"))?
}

#[tauri::command]
pub async fn list_regulation_parse_states(
    app: tauri::AppHandle,
    root: String,
    sha256s: Vec<String>,
) -> Result<HashMap<String, ParseStateItem>, String> {
    let cache_dir = app_cache_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        list_parse_states_blocking(&cache_dir, &root, &sha256s)
    })
    .await
    .map_err(|e| format!("查询解析状态任务失败: {e}"))?
}

#[tauri::command]
pub async fn search_regulation_fulltext(
    app: tauri::AppHandle,
    root: String,
    query: String,
    allowed_sha256s: Vec<String>,
    max_snippets_per_doc: Option<usize>,
    focus_sha256: Option<String>,
) -> Result<SearchFulltextResult, String> {
    let cache_dir = app_cache_dir(&app)?;
    let max_snip = max_snippets_per_doc.unwrap_or(3).clamp(1, 50);
    tauri::async_runtime::spawn_blocking(move || {
        search_fulltext_blocking(
            &cache_dir,
            &root,
            &query,
            &allowed_sha256s,
            max_snip,
            focus_sha256.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("全文检索任务失败: {e}"))?
}

#[tauri::command]
pub async fn read_regulation_parsed_pages(
    root: String,
    sha256: String,
    start_page: u32,
    end_page: u32,
) -> Result<ReadParsedPagesResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        read_parsed_pages_blocking(&root, &sha256, start_page, end_page)
    })
    .await
    .map_err(|e| format!("读取解析页面任务失败: {e}"))?
}

// ==================== 单元测试 ====================

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vpw-fts-{tag}-{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn make_sha(seed: &str) -> String {
        let mut h = Sha256::new();
        h.update(seed.as_bytes());
        h.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }

    fn write_parsed_doc(root: &Path, doc: &ParsedRegulationDoc) {
        let dir = root.join(PARSED_DIR_NAME);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{}.json", sha256_prefix16(&doc.sha256)));
        std::fs::write(path, serde_json::to_string_pretty(doc).unwrap()).unwrap();
    }

    #[test]
    fn query_parser_handles_quotes_fullwidth_and_unclosed() {
        assert_eq!(
            parse_query_tokens("“GB/T 18386-2021” 制动  Ｌ４"),
            vec!["gb/t 18386-2021", "制动", "l4"]
        );
        assert_eq!(
            parse_query_tokens("\"未闭合 制动 限值"),
            vec!["未闭合", "制动", "限值"]
        );
    }

    #[test]
    fn fts5_special_symbols_like_escape_and_short_mixed_terms() {
        let root = make_temp_dir("search-root");
        let cache = make_temp_dir("search-cache");
        let sha1 = make_sha("doc-1");
        let sha2 = make_sha("doc-2");

        let doc1 = ParsedRegulationDoc {
            schema_version: 1,
            sha256: sha1.clone(),
            engine: "baidu-unlimited-ocr-v2".into(),
            parsed_at: "2026-12-14T05:00:00Z".into(),
            source_file_name: "GB-18386.pdf".into(),
            page_count: 2,
            cost_page_num: 2,
            pages: vec![
                ParsedPage {
                    page_num: 1,
                    headings: vec!["4 试验方法".into()],
                    markdown: "## 4 试验方法\n\n本标准引用 GB/T 18386-2021，要求满载 100% 制动距离测试。".into(),
                },
                ParsedPage {
                    page_num: 2,
                    headings: vec!["4 试验方法".into()],
                    markdown: "续页正文仅讨论温度补偿，不含标准号。".into(),
                },
            ],
        };
        let doc2 = ParsedRegulationDoc {
            schema_version: 1,
            sha256: sha2.clone(),
            engine: "baidu-unlimited-ocr-v2".into(),
            parsed_at: "2026-12-14T05:00:00Z".into(),
            source_file_name: "GB-21670.pdf".into(),
            page_count: 2,
            cost_page_num: 2,
            pages: vec![
                ParsedPage {
                    page_num: 1,
                    headings: vec!["5 制动要求".into()],
                    markdown: "第 1 页提到制动性能，1000 米跑道。".into(),
                },
                ParsedPage {
                    page_num: 2,
                    headings: vec!["5 制动要求".into()],
                    markdown: "第 2 页进行距离测试。".into(),
                },
            ],
        };
        write_parsed_doc(&root, &doc1);
        write_parsed_doc(&root, &doc2);

        let sync = sync_fts_blocking(&cache, &root.to_string_lossy()).unwrap();
        assert_eq!(sync.indexed_docs, 2);
        assert_eq!(sync.total_pages, 4);

        let all_shas = vec![sha1.clone(), sha2.clone()];

        let r_std = search_fulltext_blocking(
            &cache,
            &root.to_string_lossy(),
            "\"GB/T 18386-2021\"",
            &all_shas,
            3,
            None,
        )
        .unwrap();
        assert_eq!(r_std.docs.len(), 1);
        assert_eq!(r_std.docs[0].sha256, sha1);

        let r_pct = search_fulltext_blocking(
            &cache,
            &root.to_string_lossy(),
            "100%",
            &all_shas,
            3,
            None,
        )
        .unwrap();
        assert_eq!(r_pct.docs.len(), 1);
        assert_eq!(r_pct.docs[0].sha256, sha1);

        let r_short = search_fulltext_blocking(
            &cache,
            &root.to_string_lossy(),
            "制动",
            &all_shas,
            3,
            None,
        )
        .unwrap();
        assert_eq!(r_short.docs.len(), 2);

        let r_mix = search_fulltext_blocking(
            &cache,
            &root.to_string_lossy(),
            "制动 距离测试",
            &all_shas,
            3,
            None,
        )
        .unwrap();
        assert_eq!(r_mix.docs.len(), 2);
        assert_eq!(r_mix.docs[0].sha256, sha1);
        assert!(r_mix.docs[0].same_page_all_hit);
        assert_eq!(r_mix.docs[1].sha256, sha2);
        assert!(!r_mix.docs[1].same_page_all_hit);

        let r_head = search_fulltext_blocking(
            &cache,
            &root.to_string_lossy(),
            "试验方法",
            &all_shas,
            3,
            None,
        )
        .unwrap();
        assert_eq!(r_head.docs.len(), 1);
        assert_eq!(r_head.docs[0].matched_pages.len(), 1);
        assert_eq!(r_head.docs[0].matched_pages[0].page_num, 1);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&cache);
    }

    #[test]
    fn utf16_highlight_offsets_with_cjk_emoji_and_overlap_merge() {
        let text = "🚗 GB/T 18386-2021 电动车辆制动距离测试 AEBS 要求";
        let tokens = vec!["gb/t 18386".into(), "18386-2021".into(), "制动".into(), "aebs".into()];
        let (snippet, highlights, hits, kinds) = build_snippet_utf16(text, &tokens);
        assert_eq!(hits, 4);
        assert_eq!(kinds, 4);
        assert_eq!(highlights.len(), 3);

        let utf16: Vec<u16> = snippet.encode_utf16().collect();
        let sliced: Vec<String> = highlights
            .iter()
            .map(|h| String::from_utf16(&utf16[h.start..h.end]).unwrap())
            .collect();
        assert_eq!(sliced, vec!["GB/T 18386-2021", "制动", "AEBS"]);
    }

    #[test]
    fn reparse_does_not_accumulate_duplicate_pages_and_isolation_by_root() {
        let root_a = make_temp_dir("iso-a");
        let root_b = make_temp_dir("iso-b");
        let cache = make_temp_dir("iso-cache");
        let sha = make_sha("same-pdf");

        let mut doc = ParsedRegulationDoc {
            schema_version: 1,
            sha256: sha.clone(),
            engine: "baidu-unlimited-ocr-v2".into(),
            parsed_at: "2026-12-14T05:00:00Z".into(),
            source_file_name: "a.pdf".into(),
            page_count: 1,
            cost_page_num: 1,
            pages: vec![ParsedPage {
                page_num: 1,
                headings: vec![],
                markdown: "旧版本文关键词 ALPHA".into(),
            }],
        };
        write_parsed_doc(&root_a, &doc);
        sync_fts_blocking(&cache, &root_a.to_string_lossy()).unwrap();

        doc.parsed_at = "2026-12-14T06:00:00Z".into();
        doc.pages[0].markdown = "新版本文关键词 BETA".into();
        write_parsed_doc(&root_a, &doc);
        sync_fts_blocking(&cache, &root_a.to_string_lossy()).unwrap();

        let r_old = search_fulltext_blocking(
            &cache,
            &root_a.to_string_lossy(),
            "ALPHA",
            &[sha.clone()],
            3,
            None,
        )
        .unwrap();
        assert!(r_old.docs.is_empty());

        let r_new = search_fulltext_blocking(
            &cache,
            &root_a.to_string_lossy(),
            "BETA",
            &[sha.clone()],
            3,
            None,
        )
        .unwrap();
        assert_eq!(r_new.docs.len(), 1);

        let r_other = search_fulltext_blocking(
            &cache,
            &root_b.to_string_lossy(),
            "BETA",
            &[sha.clone()],
            3,
            None,
        )
        .unwrap();
        assert!(r_other.docs.is_empty());

        let _ = std::fs::remove_dir_all(&root_a);
        let _ = std::fs::remove_dir_all(&root_b);
        let _ = std::fs::remove_dir_all(&cache);
    }

    #[test]
    fn parse_state_priority_order() {
        let root = make_temp_dir("state-root");
        let cache = make_temp_dir("state-cache");
        let sha_run = make_sha("running");
        let sha_fail_force = make_sha("fail-force");
        let sha_parsed_old_fail = make_sha("parsed-old-fail");
        let sha_corrupt = make_sha("corrupt");
        let sha_unparsed = make_sha("unparsed");

        let mut conn = open_db_for_root(&cache, &root.to_string_lossy()).unwrap();
        for sha in [&sha_run, &sha_fail_force, &sha_parsed_old_fail] {
            let doc = ParsedRegulationDoc {
                schema_version: 1,
                sha256: sha.clone(),
                engine: "baidu-unlimited-ocr-v2".into(),
                parsed_at: "2026-12-14T05:00:00Z".into(),
                source_file_name: "x.pdf".into(),
                page_count: 10,
                cost_page_num: 10,
                pages: vec![],
            };
            upsert_parsed_doc_in_conn(&mut conn, &doc).unwrap();
        }
        conn.execute(
            "INSERT INTO parse_jobs (sha256, file_name, file_size, estimated_pages, status, force_reparse, enqueued_at, updated_at)
             VALUES (?1, 'a.pdf', 100, 10, 'running', 1, '2026-12-14T05:00:00Z', '2026-12-14T05:00:00Z')",
            params![sha_run],
        ).unwrap();
        conn.execute(
            "INSERT INTO parse_jobs (sha256, file_name, file_size, estimated_pages, status, force_reparse, enqueued_at, error_message, updated_at)
             VALUES (?1, 'b.pdf', 100, 10, 'failed', 1, '2026-12-14T05:00:00Z', '重解析失败', '2026-12-14T05:00:00Z')",
            params![sha_fail_force],
        ).unwrap();
        conn.execute(
            "INSERT INTO parse_jobs (sha256, file_name, file_size, estimated_pages, status, force_reparse, enqueued_at, error_message, updated_at)
             VALUES (?1, 'c.pdf', 100, 10, 'failed', 0, '2026-12-14T05:00:00Z', '旧失败', '2026-12-14T05:00:00Z')",
            params![sha_parsed_old_fail],
        ).unwrap();
        drop(conn);

        std::fs::create_dir_all(root.join(PARSED_DIR_NAME)).unwrap();
        std::fs::write(
            root.join(PARSED_DIR_NAME)
                .join(format!("{}.json", sha256_prefix16(&sha_corrupt))),
            b"{not valid json",
        )
        .unwrap();

        let states = list_parse_states_blocking(
            &cache,
            &root.to_string_lossy(),
            &[
                sha_run.clone(),
                sha_fail_force.clone(),
                sha_parsed_old_fail.clone(),
                sha_corrupt.clone(),
                sha_unparsed.clone(),
            ],
        )
        .unwrap();

        assert_eq!(states[&sha_run].status, "running");
        assert_eq!(states[&sha_fail_force].status, "failed");
        assert_eq!(states[&sha_fail_force].error_message.as_deref(), Some("重解析失败"));
        assert_eq!(states[&sha_parsed_old_fail].status, "parsed");
        assert_eq!(states[&sha_corrupt].status, "corrupt");
        assert_eq!(states[&sha_unparsed].status, "unparsed");

        let cleanup = cleanup_cache_blocking(
            &cache,
            &root.to_string_lossy(),
            &[sha_run.clone()],
        )
        .unwrap();
        assert_eq!(cleanup.removed_index_docs, 2);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&cache);
    }
}
