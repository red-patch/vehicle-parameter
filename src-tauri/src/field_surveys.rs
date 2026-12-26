//! 现场调研（Field Survey）归档目录扫描、安全 ZIP 解包与收件箱检测命令
//!
//! 存储布局：`{library_path}/field-surveys/<调研目录>/`（物理独立于车型资产根目录，
//! 不被 `assets.rs` 根目录 `.json` 扫描谓词命中）。
//!
//! 安全防线：
//! - 严禁 Zip-Slip（拒绝绝对路径、Windows 盘符、NUL 字节、`..` 路径段）；
//! - 拒绝 Unix 符号链接条目；
//! - 条目数 / 单文件解压字节 / 总解压字节硬截断（防 Zip-Bomb）；
//! - 先解压至 `.importing_<ts>` 临时目录，校验 `survey_manifest.json` 合法后再原子重命名；
//! - 同名目录自动追加 `_2`、`_3` 后缀，永不静默覆盖既有调研；
//! - 删除调研走系统废纸篓（`trash::delete`），并校验目录名防路径穿越。

use flate2::read::DeflateDecoder;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const SURVEYS_SUBDIR: &str = "field-surveys";
const MANIFEST_FILE: &str = "survey_manifest.json";
const MAX_ZIP_ENTRIES: usize = 20_000;
const MAX_ENTRY_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 2 GiB
const MAX_TOTAL_BYTES: u64 = 8 * 1024 * 1024 * 1024; // 8 GiB
const EOCD_SIG: u32 = 0x0605_4b50;
const CDH_SIG: u32 = 0x0201_4b50;
const LFH_SIG: u32 = 0x0403_4b50;
const MAX_EOCD_SEARCH: u64 = 65_557; // 22B EOCD + 65535B comment

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldSurveySummary {
    pub dir_name: String,
    pub abs_path: String,
    pub id: String,
    pub title: String,
    pub survey_date: Option<String>,
    pub location_label: Option<String>,
    pub created_at_ms: i64,
    pub updated_at_ms: i64,
    pub exported_at_ms: Option<i64>,
    pub subject_count: usize,
    pub media_count: usize,
    pub photo_count: usize,
    pub video_count: usize,
    pub recording_count: usize,
    pub risk_count: usize,
    pub pending_scale_count: usize,
    pub uncalibrated_recording_count: usize,
    pub report_files: Vec<String>,
    pub has_report: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SurveyInboxCandidate {
    pub file_name: String,
    pub abs_path: String,
    pub size_bytes: u64,
    pub modified_at_ms: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDimension {
    #[serde(default)]
    confidence: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMedia {
    #[serde(default)]
    kind: String,
    #[serde(default)]
    excluded: bool,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    dimensions: Vec<RawDimension>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRecording {
    #[serde(default)]
    needs_calibration: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawManifest {
    schema_version: u32,
    id: String,
    title: String,
    #[serde(default)]
    survey_date: Option<String>,
    #[serde(default)]
    location_label: Option<String>,
    #[serde(default)]
    created_at_ms: i64,
    #[serde(default)]
    updated_at_ms: i64,
    #[serde(default)]
    exported_at_ms: Option<i64>,
    #[serde(default)]
    subjects: Vec<serde_json::Value>,
    #[serde(default)]
    recordings: Vec<RawRecording>,
    #[serde(default)]
    media: std::collections::HashMap<String, RawMedia>,
}

struct CdEntry {
    name: String,
    method: u16,
    compressed_size: u64,
    external_attrs: u32,
    local_header_offset: u64,
}

fn read_u16_le(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

fn read_u32_le(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 严格校验并归一化 ZIP 条目相对路径，拦截 Zip-Slip 与 Windows 盘符攻击
fn sanitize_zip_entry_path(raw: &str) -> Result<(PathBuf, bool), String> {
    if raw.is_empty() {
        return Err("ZIP 包含空文件名条目".to_string());
    }
    if raw.contains('\0') {
        return Err("ZIP 条目路径包含非法空字节".to_string());
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(format!("拒绝绝对路径 ZIP 条目：{raw}"));
    }
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(format!("拒绝含盘符前缀的 ZIP 条目：{raw}"));
    }
    let is_dir = normalized.ends_with('/');
    let mut clean = PathBuf::new();
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(format!("拒绝包含路径穿越（..）的 ZIP 条目：{raw}"));
        }
        clean.push(seg);
    }
    if clean.as_os_str().is_empty() {
        return Ok((clean, true));
    }
    // 二次确认不包含任何 ParentDir / RootDir / Prefix 组件
    for comp in clean.components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err(format!("拒绝非法 ZIP 路径组件：{raw}")),
        }
    }
    Ok((clean, is_dir))
}

fn sanitize_dir_segment(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            out.push('_');
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim().trim_matches('.').trim_matches('_');
    if trimmed.is_empty() {
        "field_survey".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn find_eocd_offset(file: &mut File, file_len: u64) -> Result<u64, String> {
    if file_len < 22 {
        return Err("ZIP 文件过小或已损坏".to_string());
    }
    let search_len = file_len.min(MAX_EOCD_SEARCH) as usize;
    let start = file_len - search_len as u64;
    file.seek(SeekFrom::Start(start))
        .map_err(|e| format!("读取 ZIP 尾部失败：{e}"))?;
    let mut buf = vec![0u8; search_len];
    file.read_exact(&mut buf)
        .map_err(|e| format!("读取 ZIP 尾部失败：{e}"))?;

    for i in (0..=search_len - 22).rev() {
        if read_u32_le(&buf, i) == EOCD_SIG {
            let comment_len = read_u16_le(&buf, i + 20) as usize;
            if i + 22 + comment_len == search_len {
                return Ok(start + i as u64);
            }
        }
    }
    Err("未找到有效的 ZIP 中央目录结束标记（EOCD）".to_string())
}

fn read_central_directory(file: &mut File, file_len: u64) -> Result<Vec<CdEntry>, String> {
    let eocd_off = find_eocd_offset(file, file_len)?;
    file.seek(SeekFrom::Start(eocd_off))
        .map_err(|e| format!("定位 EOCD 失败：{e}"))?;
    let mut eocd = [0u8; 22];
    file.read_exact(&mut eocd)
        .map_err(|e| format!("读取 EOCD 失败：{e}"))?;

    let total_entries = read_u16_le(&eocd, 10) as usize;
    let cd_size = read_u32_le(&eocd, 12) as u64;
    let cd_offset = read_u32_le(&eocd, 16) as u64;

    if total_entries > MAX_ZIP_ENTRIES {
        return Err(format!(
            "ZIP 条目数超过安全上限（{total_entries} > {MAX_ZIP_ENTRIES}）"
        ));
    }
    if cd_offset.saturating_add(cd_size) > file_len {
        return Err("ZIP 中央目录偏移越界，文件可能已损坏".to_string());
    }

    file.seek(SeekFrom::Start(cd_offset))
        .map_err(|e| format!("定位中央目录失败：{e}"))?;
    let mut cd_buf = vec![0u8; cd_size as usize];
    file.read_exact(&mut cd_buf)
        .map_err(|e| format!("读取中央目录失败：{e}"))?;

    let mut entries = Vec::with_capacity(total_entries);
    let mut pos = 0usize;
    while pos < cd_buf.len() {
        if pos + 46 > cd_buf.len() {
            return Err("ZIP 中央目录条目被截断".to_string());
        }
        if read_u32_le(&cd_buf, pos) != CDH_SIG {
            return Err("ZIP 中央目录签名无效".to_string());
        }
        let method = read_u16_le(&cd_buf, pos + 10);
        let compressed_size = read_u32_le(&cd_buf, pos + 20) as u64;
        let name_len = read_u16_le(&cd_buf, pos + 28) as usize;
        let extra_len = read_u16_le(&cd_buf, pos + 30) as usize;
        let comment_len = read_u16_le(&cd_buf, pos + 32) as usize;
        let external_attrs = read_u32_le(&cd_buf, pos + 38);
        let local_header_offset = read_u32_le(&cd_buf, pos + 42) as u64;

        let next = pos + 46 + name_len + extra_len + comment_len;
        if next > cd_buf.len() {
            return Err("ZIP 中央目录变长字段越界".to_string());
        }
        let name_bytes = &cd_buf[pos + 46..pos + 46 + name_len];
        let name = std::str::from_utf8(name_bytes)
            .map_err(|_| "ZIP 条目文件名不是有效的 UTF-8 编码".to_string())?
            .to_string();

        entries.push(CdEntry {
            name,
            method,
            compressed_size,
            external_attrs,
            local_header_offset,
        });
        pos = next;
    }

    Ok(entries)
}

/// 纯 Rust 安全解压 ZIP（支持 STORE 与 DEFLATE，防御 Zip-Slip、Symlink 与 Zip-Bomb）
pub fn extract_zip_safely(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir).map_err(|e| format!("创建解压目录失败：{e}"))?;
    let canon_dest = dest_dir
        .canonicalize()
        .map_err(|e| format!("解析解压目录规范路径失败：{e}"))?;

    let mut file = File::open(zip_path).map_err(|e| format!("打开调研包失败：{e}"))?;
    let file_len = file
        .metadata()
        .map_err(|e| format!("读取调研包大小失败：{e}"))?
        .len();
    let entries = read_central_directory(&mut file, file_len)?;

    let mut total_written: u64 = 0;

    for entry in entries {
        // 拒绝 Unix 符号链接
        let unix_mode = (entry.external_attrs >> 16) & 0o170000;
        if unix_mode == 0o120000 {
            return Err(format!("拒绝包含符号链接的 ZIP 条目：{}", entry.name));
        }

        let (rel_path, is_dir) = sanitize_zip_entry_path(&entry.name)?;
        if rel_path.as_os_str().is_empty() {
            continue;
        }
        let out_path = canon_dest.join(&rel_path);
        if !out_path.starts_with(&canon_dest) {
            return Err(format!("检测到越界写入路径：{}", entry.name));
        }

        if is_dir {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建子目录失败：{e}"))?;
            continue;
        }

        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败：{e}"))?;
            let canon_parent = parent
                .canonicalize()
                .map_err(|e| format!("校验父目录失败：{e}"))?;
            if !canon_parent.starts_with(&canon_dest) {
                return Err(format!("父目录超出目标根范围：{}", entry.name));
            }
        }

        // 读取 Local File Header 跳过本地变长头
        if entry.local_header_offset.saturating_add(30) > file_len {
            return Err(format!("ZIP 本地头偏移越界：{}", entry.name));
        }
        file.seek(SeekFrom::Start(entry.local_header_offset))
            .map_err(|e| format!("定位本地头失败：{e}"))?;
        let mut lfh = [0u8; 30];
        file.read_exact(&mut lfh)
            .map_err(|e| format!("读取本地头失败：{e}"))?;
        if read_u32_le(&lfh, 0) != LFH_SIG {
            return Err(format!("ZIP 本地头签名无效：{}", entry.name));
        }
        let lfh_name_len = read_u16_le(&lfh, 26) as u64;
        let lfh_extra_len = read_u16_le(&lfh, 28) as u64;
        let data_offset = entry
            .local_header_offset
            .saturating_add(30)
            .saturating_add(lfh_name_len)
            .saturating_add(lfh_extra_len);
        if data_offset.saturating_add(entry.compressed_size) > file_len {
            return Err(format!("ZIP 数据段越界：{}", entry.name));
        }

        file.seek(SeekFrom::Start(data_offset))
            .map_err(|e| format!("定位数据段失败：{e}"))?;
        let mut out_file =
            File::create(&out_path).map_err(|e| format!("创建解压文件失败：{e}"))?;

        let raw_reader = (&mut file).take(entry.compressed_size);
        let written = match entry.method {
            0 => {
                let mut limited = raw_reader.take(MAX_ENTRY_BYTES.saturating_add(1));
                io::copy(&mut limited, &mut out_file)
                    .map_err(|e| format!("写入解压文件失败（{}）：{e}", entry.name))?
            }
            8 => {
                let decoder = DeflateDecoder::new(raw_reader);
                let mut limited = decoder.take(MAX_ENTRY_BYTES.saturating_add(1));
                io::copy(&mut limited, &mut out_file)
                    .map_err(|e| format!("解压 DEFLATE 条目失败（{}）：{e}", entry.name))?
            }
            other => {
                return Err(format!(
                    "不支持的 ZIP 压缩方式（{other}），条目：{}",
                    entry.name
                ));
            }
        };

        if written > MAX_ENTRY_BYTES {
            return Err(format!(
                "ZIP 单文件解压体积超过安全上限（2 GiB）：{}",
                entry.name
            ));
        }
        total_written = total_written.saturating_add(written);
        if total_written > MAX_TOTAL_BYTES {
            return Err("ZIP 总解压体积超过安全上限（8 GiB）".to_string());
        }
        out_file
            .flush()
            .map_err(|e| format!("刷新解压文件失败：{e}"))?;
    }

    Ok(())
}

fn collect_report_files(dir: &Path) -> Vec<String> {
    let mut reports = Vec::new();
    let root_report = dir.join("REPORT.md");
    if root_report.is_file() {
        reports.push("REPORT.md".to_string());
    }
    let reports_dir = dir.join("reports");
    if let Ok(entries) = fs::read_dir(&reports_dir) {
        let mut sub: Vec<String> = entries
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|s| s.to_str())
                        .map(|s| s.eq_ignore_ascii_case("md"))
                        .unwrap_or(false)
                {
                    let name = e.file_name().to_string_lossy().to_string();
                    Some(format!("reports/{name}"))
                } else {
                    None
                }
            })
            .collect();
        sub.sort();
        reports.extend(sub);
    }
    reports
}

fn read_survey_summary(dir: &Path) -> Result<FieldSurveySummary, String> {
    let manifest_path = dir.join(MANIFEST_FILE);
    let raw_text = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("读取 {MANIFEST_FILE} 失败：{e}"))?;
    let parsed: RawManifest = serde_json::from_str(&raw_text)
        .map_err(|e| format!("解析 {MANIFEST_FILE} 失败：{e}"))?;
    if parsed.schema_version != 1 {
        return Err(format!(
            "不支持的调研包 schemaVersion：{}（期望 1）",
            parsed.schema_version
        ));
    }

    let mut media_count = 0usize;
    let mut photo_count = 0usize;
    let mut video_count = 0usize;
    let mut risk_count = 0usize;
    let mut pending_scale_count = 0usize;

    for item in parsed.media.values() {
        if item.excluded {
            continue;
        }
        media_count += 1;
        match item.kind.as_str() {
            "photo" => photo_count += 1,
            "video" => video_count += 1,
            _ => {}
        }
        if item.tags.iter().any(|t| t == "risk") {
            risk_count += 1;
        }
        pending_scale_count += item
            .dimensions
            .iter()
            .filter(|d| d.confidence == "pending_scale_read")
            .count();
    }

    let uncalibrated_recording_count = parsed
        .recordings
        .iter()
        .filter(|r| r.needs_calibration)
        .count();
    let report_files = collect_report_files(dir);
    let dir_name = dir
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();

    Ok(FieldSurveySummary {
        dir_name,
        abs_path: dir.to_string_lossy().to_string(),
        id: parsed.id,
        title: parsed.title,
        survey_date: parsed.survey_date,
        location_label: parsed.location_label,
        created_at_ms: parsed.created_at_ms,
        updated_at_ms: parsed.updated_at_ms,
        exported_at_ms: parsed.exported_at_ms,
        subject_count: parsed.subjects.len(),
        media_count,
        photo_count,
        video_count,
        recording_count: parsed.recordings.len(),
        risk_count,
        pending_scale_count,
        uncalibrated_recording_count,
        has_report: !report_files.is_empty(),
        report_files,
    })
}

fn find_extracted_project_root(staging_dir: &Path) -> Result<(PathBuf, String), String> {
    if staging_dir.join(MANIFEST_FILE).is_file() {
        return Ok((staging_dir.to_path_buf(), "field_survey".to_string()));
    }
    let mut subdirs = Vec::new();
    let entries = fs::read_dir(staging_dir).map_err(|e| format!("读取临时解压目录失败：{e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name != "__MACOSX" && !name.starts_with('.') {
                subdirs.push((p, name));
            }
        }
    }
    for (dir, name) in subdirs {
        if dir.join(MANIFEST_FILE).is_file() {
            return Ok((dir, sanitize_dir_segment(&name)));
        }
    }
    Err(format!("调研包内未找到 {MANIFEST_FILE}，请确认是否为 VPW 导出的标准调研包"))
}

fn pick_unique_dest_dir(base_dir: &Path, preferred_name: &str) -> PathBuf {
    let clean = sanitize_dir_segment(preferred_name);
    let candidate = base_dir.join(&clean);
    if !candidate.exists() {
        return candidate;
    }
    let mut suffix = 2u32;
    loop {
        let next = base_dir.join(format!("{clean}_{suffix}"));
        if !next.exists() {
            return next;
        }
        suffix += 1;
    }
}

fn scan_field_surveys_impl(library_path: &Path) -> Result<Vec<FieldSurveySummary>, String> {
    let root = library_path.join(SURVEYS_SUBDIR);
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    let entries = fs::read_dir(&root).map_err(|e| format!("读取现场调研目录失败：{e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name.starts_with('_') {
            continue;
        }
        if !path.join(MANIFEST_FILE).is_file() {
            continue;
        }
        if let Ok(summary) = read_survey_summary(&path) {
            items.push(summary);
        }
    }
    items.sort_by(|a, b| {
        b.survey_date
            .as_deref()
            .unwrap_or("")
            .cmp(a.survey_date.as_deref().unwrap_or(""))
            .then_with(|| b.updated_at_ms.cmp(&a.updated_at_ms))
    });
    Ok(items)
}

fn import_field_survey_zip_impl(
    library_path: &Path,
    zip_path: &Path,
) -> Result<FieldSurveySummary, String> {
    if !zip_path.is_file() {
        return Err(format!("调研包文件不存在：{}", zip_path.display()));
    }
    let surveys_root = library_path.join(SURVEYS_SUBDIR);
    fs::create_dir_all(&surveys_root).map_err(|e| format!("创建 field-surveys 目录失败：{e}"))?;

    let staging = surveys_root.join(format!(".importing_{}", now_ms()));
    let result = (|| -> Result<FieldSurveySummary, String> {
        extract_zip_safely(zip_path, &staging)?;
        let (project_root, preferred_name) = find_extracted_project_root(&staging)?;
        let summary_preview = read_survey_summary(&project_root)?;
        let final_name = if preferred_name == "field_survey" {
            let date_prefix = summary_preview
                .survey_date
                .clone()
                .unwrap_or_else(|| "survey".to_string());
            sanitize_dir_segment(&format!("{date_prefix}_{}", summary_preview.title))
        } else {
            preferred_name
        };
        let final_dest = pick_unique_dest_dir(&surveys_root, &final_name);
        fs::rename(&project_root, &final_dest)
            .map_err(|e| format!("归档调研目录失败：{e}"))?;
        read_survey_summary(&final_dest)
    })();

    let _ = fs::remove_dir_all(&staging);
    result
}

fn delete_field_survey_impl(library_path: &Path, dir_name: &str) -> Result<(), String> {
    if dir_name.is_empty()
        || dir_name.contains('/')
        || dir_name.contains('\\')
        || dir_name.contains("..")
        || dir_name.starts_with('.')
    {
        return Err(format!("非法的调研目录名：{dir_name}"));
    }
    let surveys_root = library_path.join(SURVEYS_SUBDIR);
    let canon_root = surveys_root
        .canonicalize()
        .map_err(|e| format!("现场调研目录不可访问：{e}"))?;
    let target = surveys_root.join(dir_name);
    let canon_target = target
        .canonicalize()
        .map_err(|e| format!("目标调研目录不存在：{e}"))?;
    if !canon_target.starts_with(&canon_root) || canon_target == canon_root {
        return Err("拒绝删除超出 field-surveys 范围的目录".to_string());
    }
    trash::delete(&canon_target).map_err(|e| format!("移入系统废纸篓失败：{e}"))
}

#[tauri::command]
pub fn scan_field_surveys(library_path: String) -> Result<Vec<FieldSurveySummary>, String> {
    scan_field_surveys_impl(Path::new(library_path.trim()))
}

#[tauri::command]
pub fn import_field_survey_zip(
    library_path: String,
    zip_path: String,
) -> Result<FieldSurveySummary, String> {
    import_field_survey_zip_impl(Path::new(library_path.trim()), Path::new(zip_path.trim()))
}

#[tauri::command]
pub fn scan_survey_inbox(inbox_path: String) -> Result<Vec<SurveyInboxCandidate>, String> {
    let dir = Path::new(inbox_path.trim());
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| format!("读取收件箱目录失败：{e}"))?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.to_ascii_lowercase().ends_with(".vpwsurvey.zip") {
            continue;
        }
        let meta = match p.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let modified_at_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(SurveyInboxCandidate {
            file_name: name,
            abs_path: p.to_string_lossy().to_string(),
            size_bytes: meta.len(),
            modified_at_ms,
        });
    }
    out.sort_by(|a, b| b.modified_at_ms.cmp(&a.modified_at_ms));
    Ok(out)
}

#[tauri::command]
pub fn delete_field_survey(library_path: String, dir_name: String) -> Result<(), String> {
    delete_field_survey_impl(Path::new(library_path.trim()), dir_name.trim())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::DeflateEncoder;
    use flate2::Compression;

    fn build_test_zip(entries: &[(&str, &[u8], u16)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut cd = Vec::new();

        for (name, data, method) in entries {
            let offset = out.len() as u32;
            let name_bytes = name.as_bytes();
            let payload: Vec<u8> = match *method {
                0 => data.to_vec(),
                8 => {
                    let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
                    enc.write_all(data).unwrap();
                    let full = enc.finish().unwrap();
                    full
                }
                _ => panic!("unsupported"),
            };

            // Local file header
            out.extend_from_slice(&LFH_SIG.to_le_bytes());
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0x0800u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u32.to_le_bytes()); // crc ignored by extractor
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(&payload);

            // Central directory header
            cd.extend_from_slice(&CDH_SIG.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0x0800u16.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(data.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&offset.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }

        let cd_offset = out.len() as u32;
        out.extend_from_slice(&cd);
        let cd_size = cd.len() as u32;

        // EOCD
        out.extend_from_slice(&EOCD_SIG.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vpw_fs_test_{tag}_{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn import_store_and_report_detection_and_no_overwrite() {
        let tmp = temp_test_dir("import_ok");
        let manifest_json = r#"{
            "schemaVersion": 1,
            "id": "srv_1",
            "title": "冷库月台调研",
            "surveyDate": "2026-12-25",
            "createdAtMs": 1000,
            "updatedAtMs": 2000,
            "subjects": [{"id":"s1"}],
            "recordings": [{"needsCalibration": true}],
            "media": {
                "m1": {"kind":"photo","excluded":false,"tags":["risk"],"dimensions":[{"confidence":"pending_scale_read"}]},
                "m2": {"kind":"video","excluded":false,"tags":[],"dimensions":[]},
                "m3": {"kind":"photo","excluded":true,"tags":["risk"],"dimensions":[]}
            }
        }"#;
        let zip_bytes = build_test_zip(&[
            (
                "2026-12-25_冷库月台调研/survey_manifest.json",
                manifest_json.as_bytes(),
                0,
            ),
            (
                "2026-12-25_冷库月台调研/INDEX.md",
                "# 索引\n内容".as_bytes(),
                0,
            ),
        ]);
        let zip_path = tmp.join("sample.vpwsurvey.zip");
        fs::write(&zip_path, &zip_bytes).unwrap();

        let first = import_field_survey_zip_impl(&tmp, &zip_path).unwrap();
        assert_eq!(first.dir_name, "2026-12-25_冷库月台调研");
        assert_eq!(first.media_count, 2);
        assert_eq!(first.photo_count, 1);
        assert_eq!(first.video_count, 1);
        assert_eq!(first.risk_count, 1);
        assert_eq!(first.pending_scale_count, 1);
        assert_eq!(first.uncalibrated_recording_count, 1);
        assert!(!first.has_report);

        // 模拟外部 Agent 产出 REPORT.md
        fs::write(Path::new(&first.abs_path).join("REPORT.md"), "# 调研报告").unwrap();

        // 再次导入同名包，应自动追加 _2 而不覆盖第一份
        let second = import_field_survey_zip_impl(&tmp, &zip_path).unwrap();
        assert_eq!(second.dir_name, "2026-12-25_冷库月台调研_2");

        let list = scan_field_surveys_impl(&tmp).unwrap();
        assert_eq!(list.len(), 2);
        let first_after = list.iter().find(|x| x.dir_name == first.dir_name).unwrap();
        assert!(first_after.has_report);
        assert_eq!(first_after.report_files, vec!["REPORT.md".to_string()]);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn reject_zip_slip_and_delete_traversal() {
        let tmp = temp_test_dir("zip_slip");
        for malicious in ["../evil.txt", "/etc/passwd", "a/../../b.txt", "C:/win.ini"] {
            let zip_bytes = build_test_zip(&[(malicious, b"pwn", 0)]);
            let zip_path = tmp.join("bad.zip");
            fs::write(&zip_path, &zip_bytes).unwrap();
            let err = import_field_survey_zip_impl(&tmp, &zip_path).unwrap_err();
            assert!(!err.is_empty());
        }
        assert!(delete_field_survey_impl(&tmp, "../secret").is_err());
        assert!(delete_field_survey_impl(&tmp, "a/b").is_err());
        let _ = fs::remove_dir_all(&tmp);
    }
}
