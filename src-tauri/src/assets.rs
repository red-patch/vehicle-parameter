//! 资产库元信息扫描命令（重构方案A Phase 5 延伸）
//!
//! 旧实现（assetManager.getAssetFilesWithInfo）在 JS 侧全量读取每个资产 JSON
//! 并在主线程 JSON.parse —— 资产库达数百文件/几十 MB 时，主线程被解析分片
//! 长时间阻塞，是页面切换卡顿的主因。此命令把「读文件 + 解析 + 统计」全部
//! 放到 Rust 线程池，只把轻量元信息（每文件约 200B）传回前端。

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

#[derive(Deserialize)]
struct AssetParam {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    value: serde_json::Value,
}

/// 真实资产文件是 camelCase（见 save_assets_batch 写入的形状与磁盘存量文件）。
/// 此前无 rename_all/alias，导致 productName/updatedAt/createdAt 三个字段**恒为 None**：
/// 列表里的时间戳从未渲染、ADR-0003「每车最新版」的 updatedAt 排序键失效、
/// 桌面列表排序回退到字典序。JS 兜底路径（assetManager.ts:285-286）读的是
/// parsed.productName，一直是对的——这里补齐使两条路径一致。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetFile {
    #[serde(default)]
    product_name: Option<String>,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    variant: Option<String>,
    #[serde(default)]
    revision_count: Option<usize>,
    #[serde(default)]
    last_source: Option<String>,
    #[serde(default)]
    parameters: Vec<AssetParam>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AssetFileInfo {
    pub file_name: String,
    pub product_name: String,
    pub updated_at: Option<String>,
    pub total_params: usize,
    pub filled_params: usize,
    pub announce_nos: Vec<String>,
    pub vehicle_model: Option<String>,
    /// 数据级别（治理用）：参数中存在「准入信息」组 → 公告/准入级，否则开发/配置级
    pub has_admission_info: bool,
    /// 审批状态（治理用）：准入信息组里「审批状态」字段的值（已审核/驳回）
    pub approval_status: Option<String>,
    /// 整车生产企业/公告申报企业/企业名称 首个非空原文（受控属性派生，前端词表归一）
    pub manufacturer_raw: Option<String>,
    /// 动力电池包厂商原文（缺省回退单体生产企业）
    pub battery_brand_raw: Option<String>,
    /// 动力电池包电量（kWh）原文（可能带注记/多值，前端归一）
    pub capacity_raw: Option<String>,
    /// 产品等级标准原文
    pub admission_level_raw: Option<String>,
    /// 准入编号列表（ZR...，流程关联属性，不再作身份键）
    pub admission_nos: Vec<String>,
    /// 年款原文（年款 / 车型年款；两段式身份的可选槽位 / 无公告车型必填维）
    pub model_year_raw: Option<String>,
    /// 车型族群原文（参数「车型族群」，用于受控属性自动派生）
    pub vehicle_family_raw: Option<String>,
    /// 公告批次原文（公告批次 / 批次 / 工信部批次，用于跨批次核心件换代防误合）
    pub announcement_batch_raw: Option<String>,
    /// 有效参数规范内容指纹（FNV-1a 64-bit hex，忽略空值和首尾空白；与前端同算法）
    pub content_hash: String,
    /// 人工显式区分版型（可选）
    pub variant: Option<String>,
    /// 活体累计修订次数（缺省 1）
    pub revision_count: usize,
    /// 最近一次提交来源（batch-import / upgrade-import / data-purify / batch-field / migration / rollback）
    pub last_source: Option<String>,
}

/// 与前端 isAssetDataFile 对齐：.json 且不以 _ / custom_ 开头
/// pub：手机查看服务复用同一谓词（避免两处漂移）；`mobile.rs` 另有路径穿越防线
pub fn is_asset_data_file(name: &str) -> bool {
    name.ends_with(".json") && !name.starts_with('_') && !name.starts_with("custom_")
}

fn value_filled(v: &serde_json::Value) -> bool {
    match v {
        serde_json::Value::String(s) => !s.trim().is_empty(),
        serde_json::Value::Number(_) => true,
        serde_json::Value::Bool(_) => true,
        _ => false,
    }
}

fn fnv1a_64_update(mut hash: u64, bytes: &[u8]) -> u64 {
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn normalize_hash_name(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '（' => '(',
            '）' => ')',
            other => other,
        })
        .collect::<String>()
        .to_lowercase()
}

/// 有效参数规范内容指纹（FNV-1a 64-bit hex，与前端 assetIdentity.computeContentHash 同算法）：
/// 忽略空值、忽略参数顺序与首尾空白，用于全量导入时毫秒级判定「无实质变化」。
fn compute_params_content_hash(params: &[AssetParam]) -> String {
    let mut pairs: Vec<(String, String)> = Vec::with_capacity(params.len());
    for p in params {
        let Some(raw_name) = p.name.as_deref() else { continue };
        let norm_name = normalize_hash_name(raw_name);
        if norm_name.is_empty() {
            continue;
        }
        let val_opt = match &p.value {
            serde_json::Value::String(s) => {
                let t = s.trim();
                if t.is_empty() { None } else { Some(t.to_string()) }
            }
            serde_json::Value::Number(n) => Some(n.to_string()),
            serde_json::Value::Bool(b) => Some(if *b { "true".to_string() } else { "false".to_string() }),
            _ => None,
        };
        if let Some(v) = val_opt {
            pairs.push((norm_name, v));
        }
    }
    pairs.sort();
    pairs.dedup();
    let mut hash: u64 = 0xcbf29ce484222325;
    for (k, v) in &pairs {
        hash = fnv1a_64_update(hash, k.as_bytes());
        hash = fnv1a_64_update(hash, &[0x1f]);
        hash = fnv1a_64_update(hash, v.as_bytes());
        hash = fnv1a_64_update(hash, &[0x1e]);
    }
    format!("{hash:016x}")
}

fn history_dir_key_for(file_name: &str) -> String {
    let base = file_name.strip_suffix(".json").unwrap_or(file_name);
    let hash = fnv1a_64_update(0xcbf29ce484222325, file_name.as_bytes());
    let short_hash = format!("{:08x}", (hash & 0xffff_ffff) as u32);
    let mut prefix = String::new();
    for ch in base.chars() {
        if prefix.chars().count() >= 18 {
            break;
        }
        if ch.is_alphanumeric() || ch == '_' || ch == '-' {
            prefix.push(ch);
        } else if !prefix.ends_with('_') && !prefix.is_empty() {
            prefix.push('_');
        }
    }
    let trimmed = prefix.trim_matches('_');
    if trimmed.is_empty() {
        format!("asset_{short_hash}")
    } else {
        format!("{trimmed}_{short_hash}")
    }
}

struct CachedAssetScan {
    len: u64,
    mtime_ns: u128,
    info: AssetFileInfo,
}

static ASSET_SCAN_CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedAssetScan>>> = OnceLock::new();

fn asset_scan_cache() -> &'static Mutex<HashMap<PathBuf, CachedAssetScan>> {
    ASSET_SCAN_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn scan_one(path: &Path, file_name: &str) -> Option<AssetFileInfo> {
    let bytes = std::fs::read(path).ok()?;
    let parsed: AssetFile = serde_json::from_slice(&bytes).ok()?;

    const ANNOUNCE_NAME_KEYS: [&str; 5] = ["公告号", "产品号", "产品ID", "公告产品号", "产品编号"];

    let mut filled = 0usize;
    let mut announce_nos: Vec<String> = Vec::new();
    let mut vehicle_model: Option<String> = None;
    let mut has_admission_info = false;
    let mut approval_status: Option<String> = None;
    // 受控属性派生（原文，前端按词表归一）：主机厂三源按优先级取
    let mut mfr_build: Option<String> = None; // 整车生产企业
    let mut mfr_declare: Option<String> = None; // 公告申报企业
    let mut mfr_company: Option<String> = None; // 企业名称
    let mut battery_pkg: Option<String> = None; // 动力电池包厂商
    let mut battery_cell: Option<String> = None; // 动力电池单体生产企业
    let mut capacity_raw: Option<String> = None;
    let mut admission_level_raw: Option<String> = None;
    let mut admission_nos: Vec<String> = Vec::new();
    let mut model_year_raw: Option<String> = None;
    let mut vehicle_family_raw: Option<String> = None;
    let mut announcement_batch_raw: Option<String> = None;

    let value_as_text = |v: &serde_json::Value| -> Option<String> {
        match v {
            serde_json::Value::String(s) => {
                let t = s.trim();
                if t.is_empty() { None } else { Some(t.to_string()) }
            }
            serde_json::Value::Number(n) => Some(n.to_string()),
            _ => None,
        }
    };

    for p in &parsed.parameters {
        if value_filled(&p.value) {
            filled += 1;
        }
        // 数据级别：只要出现「准入信息」参数组即视为公告/准入级
        if !has_admission_info {
            if let Some(group) = p.group.as_deref() {
                if group.contains("准入") {
                    has_admission_info = true;
                }
            }
        }
        let Some(name) = p.name.as_deref() else { continue };

        // 审批状态：取第一个非空值
        if approval_status.is_none() && name == "审批状态" {
            if let Some(v) = p.value.as_str() {
                let v = v.trim();
                if !v.is_empty() {
                    approval_status = Some(v.to_string());
                }
            }
        }

        if ANNOUNCE_NAME_KEYS.iter().any(|k| name == *k || name.contains(k)) {
            if let Some(v) = p.value.as_str() {
                let v = v.trim();
                // 与前端对齐：只保留纯字母数字的公告号（过滤复合 ID）
                if !v.is_empty() && v.chars().all(|c| c.is_ascii_alphanumeric()) && !announce_nos.iter().any(|s| s == v) {
                    announce_nos.push(v.to_string());
                }
            }
        }
        // 与前端对齐：params.find 取第一个命中的「车辆型号」
        if name == "车辆型号" && vehicle_model.is_none() {
            if let Some(v) = p.value.as_str() {
                let v = v.trim().to_string();
                if !v.is_empty() {
                    vehicle_model = Some(v);
                }
            }
        }

        // 受控属性派生：主机厂（优先 整车生产企业 > 公告申报企业 > 企业名称）
        if mfr_build.is_none() && name == "整车生产企业" {
            mfr_build = value_as_text(&p.value);
        } else if mfr_declare.is_none() && name == "公告申报企业" {
            mfr_declare = value_as_text(&p.value);
        } else if mfr_company.is_none() && name == "企业名称" {
            mfr_company = value_as_text(&p.value);
        }
        // 电池品牌（动力电池包厂商 优先，回退单体生产企业）
        if battery_pkg.is_none() && name == "动力电池包厂商" {
            battery_pkg = value_as_text(&p.value);
        } else if battery_cell.is_none() && name == "动力电池单体生产企业" {
            battery_cell = value_as_text(&p.value);
        }
        // 电量（kWh）
        if capacity_raw.is_none() && name.contains("动力电池包电量") {
            capacity_raw = value_as_text(&p.value);
        }
        // 准入等级（产品等级标准）
        if admission_level_raw.is_none() && name == "产品等级标准" {
            admission_level_raw = value_as_text(&p.value);
        }
        // 准入编号（流程关联属性）
        if name.contains("准入编号") {
            if let Some(v) = value_as_text(&p.value) {
                if !admission_nos.contains(&v) {
                    admission_nos.push(v);
                }
            }
        }
        // 年款（两段式身份槽位 / 无公告车型必填维）
        if model_year_raw.is_none() && (name == "年款" || name == "车型年款" || name == "年款/版本") {
            model_year_raw = value_as_text(&p.value);
        }
        // 车型族群（资产级受控属性自动派生）
        if vehicle_family_raw.is_none() && name == "车型族群" {
            vehicle_family_raw = value_as_text(&p.value);
        }
        // 公告批次（跨批次核心件换代识别）
        if announcement_batch_raw.is_none() && (name == "公告批次" || name == "批次" || name == "工信部批次") {
            announcement_batch_raw = value_as_text(&p.value);
        }
    }

    let content_hash = compute_params_content_hash(&parsed.parameters);

    Some(AssetFileInfo {
        file_name: file_name.to_string(),
        product_name: parsed
            .product_name
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| file_name.trim_end_matches(".json").to_string()),
        updated_at: parsed.updated_at.or(parsed.created_at),
        total_params: parsed.parameters.len(),
        filled_params: filled,
        announce_nos,
        vehicle_model,
        has_admission_info,
        approval_status,
        manufacturer_raw: mfr_build.or(mfr_declare).or(mfr_company),
        battery_brand_raw: battery_pkg.or(battery_cell),
        capacity_raw,
        admission_level_raw,
        admission_nos,
        model_year_raw,
        vehicle_family_raw,
        announcement_batch_raw,
        content_hash,
        variant: parsed.variant.filter(|s| !s.trim().is_empty()),
        revision_count: parsed.revision_count.unwrap_or(1).max(1),
        last_source: parsed.last_source.filter(|s| !s.trim().is_empty()),
    })
}

pub fn scan_asset_library_blocking(path: String) -> Result<Vec<AssetFileInfo>, String> {
    let dir = Path::new(&path);
    let entries = std::fs::read_dir(dir).map_err(|e| format!("无法读取资产库目录: {e}"))?;

    let mut disk_items: Vec<(PathBuf, String, u64, u128)> = Vec::new();
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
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
        disk_items.push((entry.path(), name, meta.len(), mtime_ns));
    }

    let mut infos: Vec<AssetFileInfo> = Vec::with_capacity(disk_items.len());
    let mut misses: Vec<(PathBuf, String, u64, u128)> = Vec::new();
    let mut live_paths: std::collections::HashSet<PathBuf> =
        std::collections::HashSet::with_capacity(disk_items.len());

    {
        let cache = asset_scan_cache().lock().unwrap_or_else(|e| e.into_inner());
        for (p, name, len, mtime_ns) in disk_items {
            live_paths.insert(p.clone());
            if let Some(cached) = cache.get(&p) {
                if cached.len == len && cached.mtime_ns == mtime_ns {
                    infos.push(cached.info.clone());
                    continue;
                }
            }
            misses.push((p, name, len, mtime_ns));
        }
    }

    let scanned: Vec<(PathBuf, u64, u128, Option<AssetFileInfo>)> = if misses.len() >= 8 {
        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 8)
            .min(misses.len());
        let chunk_size = misses.len().div_ceil(workers);
        std::thread::scope(|s| {
            let mut handles = Vec::with_capacity(workers);
            for chunk in misses.chunks(chunk_size) {
                handles.push(s.spawn(move || {
                    let mut out = Vec::with_capacity(chunk.len());
                    for (p, name, len, mtime_ns) in chunk {
                        let info = scan_one(p, name);
                        if info.is_none() {
                            std::println!("[assets] 跳过无法解析的文件: {name}");
                        }
                        out.push((p.clone(), *len, *mtime_ns, info));
                    }
                    out
                }));
            }
            let mut merged = Vec::with_capacity(misses.len());
            for h in handles {
                if let Ok(part) = h.join() {
                    merged.extend(part);
                }
            }
            merged
        })
    } else {
        let mut out = Vec::with_capacity(misses.len());
        for (p, name, len, mtime_ns) in misses {
            let info = scan_one(&p, &name);
            if info.is_none() {
                std::println!("[assets] 跳过无法解析的文件: {name}");
            }
            out.push((p, len, mtime_ns, info));
        }
        out
    };

    {
        let mut cache = asset_scan_cache().lock().unwrap_or_else(|e| e.into_inner());
        cache.retain(|k, _| k.parent() != Some(dir) || live_paths.contains(k));
        for (p, len, mtime_ns, info_opt) in scanned {
            if let Some(info) = info_opt {
                infos.push(info.clone());
                cache.insert(
                    p,
                    CachedAssetScan {
                        len,
                        mtime_ns,
                        info,
                    },
                );
            } else {
                cache.remove(&p);
            }
        }
    }

    Ok(infos)
}

/// 扫描资产库全部资产文件，返回元信息（不传参数内容，主线程零解析）
#[tauri::command]
pub async fn scan_asset_library(path: String) -> Result<Vec<AssetFileInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || scan_asset_library_blocking(path))
        .await
        .map_err(|e| format!("扫描任务失败: {e}"))?
}

// ============================================================
// 批量导入落盘：整批一次 IPC，唯一名解析与写盘都在 Rust 线程池完成。
// 前端逐文件 writeTextFile 在数百行批次下是 N 次 IPC + 主线程 JSON 序列化，
// 是「保存至资产库」慢的主因。
// ============================================================

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchAssetItem {
    /// unique 模式：期望基名（不含 .json），冲突时自动追加 -新版本/-新版本2…
    #[serde(default)]
    pub base_name: Option<String>,
    /// fixed 模式：直接写入该文件名（替换旧版内容场景，调用方已解析好）
    #[serde(default)]
    pub fixed_file_name: Option<String>,
    pub product_name: String,
    /// 参数数组原样透传（serde_json::Value），保留 rowCheck/originSheet 等全部字段
    pub parameters: serde_json::Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSaveResult {
    pub index: usize,
    pub file_name: String,
    pub ok: bool,
    #[serde(default)]
    pub error: Option<String>,
}

/// 与前端 getAssetBaseName 对齐：去首尾空白、剥 .json 后缀
fn sanitize_base_name(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = trimmed.strip_suffix(".json").unwrap_or(trimmed).trim();
    if stripped.is_empty() { "未命名".to_string() } else { stripped.to_string() }
}

/// 在已占用名字集合中解析唯一基名：base.json → base-新版本.json → base-新版本2.json…
fn resolve_unique_name(taken: &mut std::collections::HashSet<String>, base: &str) -> String {
    let candidate = format!("{base}.json");
    if !taken.contains(&candidate) {
        taken.insert(candidate.clone());
        return candidate;
    }
    let mut i = 1usize;
    loop {
        let suffix = if i == 1 { "-新版本".to_string() } else { format!("-新版本{i}") };
        let candidate = format!("{base}{suffix}.json");
        if !taken.contains(&candidate) {
            taken.insert(candidate.clone());
            return candidate;
        }
        i += 1;
    }
}

fn save_assets_batch_blocking(path: String, items: Vec<BatchAssetItem>, now_iso: String) -> Result<Vec<BatchSaveResult>, String> {
    let dir = Path::new(&path);
    if !dir.exists() {
        return Err(format!("资产库目录不存在: {path}"));
    }

    // 目录现有 .json 文件名全部视为已占用（含侧车文件名排除不需要——精确匹配即可）
    let mut taken: std::collections::HashSet<String> = std::fs::read_dir(dir)
        .map_err(|e| format!("无法读取资产库目录: {e}"))?
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .filter(|n| n.ends_with(".json"))
        .collect();

    let now = now_iso;
    let mut results = Vec::with_capacity(items.len());
    for (index, item) in items.into_iter().enumerate() {
        let file_name = if let Some(fixed) = item.fixed_file_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let normalized = if fixed.ends_with(".json") { fixed.to_string() } else { format!("{fixed}.json") };
            taken.insert(normalized.clone());
            normalized
        } else {
            let base = sanitize_base_name(item.base_name.as_deref().unwrap_or(""));
            resolve_unique_name(&mut taken, &base)
        };

        let doc = serde_json::json!({
            "version": "1.0",
            "productName": item.product_name,
            "createdAt": now,
            "updatedAt": now,
            "parameters": item.parameters,
        });
        let json = serde_json::to_string_pretty(&doc)
            .map_err(|e| format!("序列化失败（{}）: {e}", file_name))?;

        let result = std::fs::write(dir.join(&file_name), json)
            .map(|_| BatchSaveResult { index, file_name: file_name.clone(), ok: true, error: None })
            .unwrap_or_else(|e| BatchSaveResult {
                index,
                file_name,
                ok: false,
                error: Some(e.to_string()),
            });
        results.push(result);
    }
    Ok(results)
}

/// 批量保存资产文件：一次 IPC 完成 N 个文件的唯一名解析 + 写盘（导入大批次专用）
/// now_iso 由前端传入（与单文件保存的 new Date().toISOString() 同格式）
#[tauri::command]
pub async fn save_assets_batch(
    path: String,
    items: Vec<BatchAssetItem>,
    now_iso: String,
) -> Result<Vec<BatchSaveResult>, String> {
    tauri::async_runtime::spawn_blocking(move || save_assets_batch_blocking(path, items, now_iso))
        .await
        .map_err(|e| format!("批量保存任务失败: {e}"))?
}

// ============================================================
// 资产治理 2.0 统一原子提交（ADR-0006）：
// - create：唯一文件名落盘新活体（revisionCount = 1）
// - update：先将原活体原子快照写入 _history/<dir>/<snapshotId>.json，
//           备份成功后才原地覆盖活体（保 createdAt、revisionCount + 1）；
//           备份失败则中止该条目写入，严守永不静默覆盖。
// ============================================================

const HISTORY_DIR: &str = "_history";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchCommitItem {
    /// "create" | "update"
    pub action: String,
    #[serde(default)]
    pub base_name: Option<String>,
    #[serde(default)]
    pub live_file_name: Option<String>,
    pub product_name: String,
    pub parameters: serde_json::Value,
    #[serde(default)]
    pub variant: Option<String>,
    pub source: String,
    #[serde(default)]
    pub batch_id: Option<String>,
    #[serde(default)]
    pub history_dir_key: Option<String>,
    #[serde(default)]
    pub snapshot_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchCommitResult {
    pub index: usize,
    pub file_name: String,
    pub ok: bool,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub snapshot_id: Option<String>,
    #[serde(default)]
    pub snapshot_relative_path: Option<String>,
    #[serde(default)]
    pub original_updated_at: Option<String>,
    pub revision_count: usize,
}

fn build_asset_doc(
    product_name: &str,
    created_at: &str,
    updated_at: &str,
    revision_count: usize,
    source: &str,
    batch_id: Option<&str>,
    variant: Option<&str>,
    parameters: serde_json::Value,
) -> serde_json::Value {
    let mut map = serde_json::Map::new();
    map.insert("version".into(), serde_json::Value::String("1.0".into()));
    map.insert("productName".into(), serde_json::Value::String(product_name.into()));
    map.insert("createdAt".into(), serde_json::Value::String(created_at.into()));
    map.insert("updatedAt".into(), serde_json::Value::String(updated_at.into()));
    map.insert("revisionCount".into(), serde_json::Value::from(revision_count));
    map.insert("lastSource".into(), serde_json::Value::String(source.into()));
    if let Some(bid) = batch_id.filter(|s| !s.trim().is_empty()) {
        map.insert("lastBatchId".into(), serde_json::Value::String(bid.into()));
    }
    if let Some(v) = variant.map(str::trim).filter(|s| !s.is_empty()) {
        map.insert("variant".into(), serde_json::Value::String(v.into()));
    }
    map.insert("parameters".into(), parameters);
    serde_json::Value::Object(map)
}

fn commit_assets_batch_blocking(
    path: String,
    items: Vec<BatchCommitItem>,
    now_iso: String,
) -> Result<Vec<BatchCommitResult>, String> {
    let dir = Path::new(&path);
    if !dir.exists() {
        return Err(format!("资产库目录不存在: {path}"));
    }

    let mut taken: std::collections::HashSet<String> = std::fs::read_dir(dir)
        .map_err(|e| format!("无法读取资产库目录: {e}"))?
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(|s| s.to_string()))
        .filter(|n| n.ends_with(".json"))
        .collect();

    let mut results = Vec::with_capacity(items.len());

    for (index, item) in items.into_iter().enumerate() {
        if item.action == "update" {
            let Some(raw_live) = item.live_file_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                results.push(BatchCommitResult {
                    index,
                    file_name: String::new(),
                    ok: false,
                    error: Some("update 模式缺少 liveFileName".into()),
                    snapshot_id: None,
                    snapshot_relative_path: None,
                    original_updated_at: None,
                    revision_count: 1,
                });
                continue;
            };
            // 防路径穿越：只允许单段文件名
            if raw_live.contains('/') || raw_live.contains('\\') || raw_live.contains("..") {
                results.push(BatchCommitResult {
                    index,
                    file_name: raw_live.into(),
                    ok: false,
                    error: Some("非法文件名".into()),
                    snapshot_id: None,
                    snapshot_relative_path: None,
                    original_updated_at: None,
                    revision_count: 1,
                });
                continue;
            }
            let live_file_name = if raw_live.ends_with(".json") {
                raw_live.to_string()
            } else {
                format!("{raw_live}.json")
            };
            let live_path = dir.join(&live_file_name);

            let mut prev_created_at = now_iso.clone();
            let mut prev_updated_at: Option<String> = None;
            let mut prev_revision: usize = 1;
            let mut prev_variant: Option<String> = None;
            let mut snapshot_id_out: Option<String> = None;
            let mut snapshot_rel_out: Option<String> = None;

            if live_path.exists() {
                let old_content = match std::fs::read_to_string(&live_path) {
                    Ok(c) => c,
                    Err(e) => {
                        results.push(BatchCommitResult {
                            index,
                            file_name: live_file_name,
                            ok: false,
                            error: Some(format!("读取原活体失败: {e}")),
                            snapshot_id: None,
                            snapshot_relative_path: None,
                            original_updated_at: None,
                            revision_count: 1,
                        });
                        continue;
                    }
                };
                if let Ok(old_doc) = serde_json::from_str::<AssetFile>(&old_content) {
                    if let Some(ca) = old_doc.created_at.as_ref().filter(|s| !s.trim().is_empty()) {
                        prev_created_at = ca.clone();
                    } else if let Some(ua) = old_doc.updated_at.as_ref().filter(|s| !s.trim().is_empty()) {
                        prev_created_at = ua.clone();
                    }
                    prev_updated_at = old_doc.updated_at.or(old_doc.created_at);
                    prev_revision = old_doc.revision_count.unwrap_or(1).max(1);
                    prev_variant = old_doc.variant.filter(|s| !s.trim().is_empty());
                }

                // Step 1: 原子快照旧活体到 _history/<dirKey>/<snapshotId>.json
                let dir_key = item
                    .history_dir_key
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.contains('/') && !s.contains('\\') && !s.contains(".."))
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| history_dir_key_for(&live_file_name));
                let snap_id = item
                    .snapshot_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.contains('/') && !s.contains('\\') && !s.contains(".."))
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("snap_{}_{}", index, prev_revision));
                let snap_dir = dir.join(HISTORY_DIR).join(&dir_key);
                if let Err(e) = std::fs::create_dir_all(&snap_dir) {
                    results.push(BatchCommitResult {
                        index,
                        file_name: live_file_name,
                        ok: false,
                        error: Some(format!("创建历史目录失败: {e}")),
                        snapshot_id: None,
                        snapshot_relative_path: None,
                        original_updated_at: prev_updated_at,
                        revision_count: prev_revision,
                    });
                    continue;
                }
                let snap_file_name = format!("{snap_id}.json");
                let snap_path = snap_dir.join(&snap_file_name);
                if let Err(e) = std::fs::write(&snap_path, &old_content) {
                    results.push(BatchCommitResult {
                        index,
                        file_name: live_file_name,
                        ok: false,
                        error: Some(format!("写入历史快照失败（已中止更新活体）: {e}")),
                        snapshot_id: None,
                        snapshot_relative_path: None,
                        original_updated_at: prev_updated_at,
                        revision_count: prev_revision,
                    });
                    continue;
                }
                snapshot_id_out = Some(snap_id);
                snapshot_rel_out = Some(format!("{dir_key}/{snap_file_name}"));
            }

            let next_revision = if snapshot_id_out.is_some() { prev_revision + 1 } else { 1 };
            let final_variant = item.variant.or(prev_variant);
            let doc = build_asset_doc(
                &item.product_name,
                &prev_created_at,
                &now_iso,
                next_revision,
                &item.source,
                item.batch_id.as_deref(),
                final_variant.as_deref(),
                item.parameters,
            );
            let json = match serde_json::to_string_pretty(&doc) {
                Ok(j) => j,
                Err(e) => {
                    results.push(BatchCommitResult {
                        index,
                        file_name: live_file_name,
                        ok: false,
                        error: Some(format!("序列化失败: {e}")),
                        snapshot_id: snapshot_id_out,
                        snapshot_relative_path: snapshot_rel_out,
                        original_updated_at: prev_updated_at,
                        revision_count: prev_revision,
                    });
                    continue;
                }
            };
            taken.insert(live_file_name.clone());
            let result = std::fs::write(&live_path, json)
                .map(|_| BatchCommitResult {
                    index,
                    file_name: live_file_name.clone(),
                    ok: true,
                    error: None,
                    snapshot_id: snapshot_id_out.clone(),
                    snapshot_relative_path: snapshot_rel_out.clone(),
                    original_updated_at: prev_updated_at.clone(),
                    revision_count: next_revision,
                })
                .unwrap_or_else(|e| BatchCommitResult {
                    index,
                    file_name: live_file_name,
                    ok: false,
                    error: Some(e.to_string()),
                    snapshot_id: snapshot_id_out,
                    snapshot_relative_path: snapshot_rel_out,
                    original_updated_at: prev_updated_at,
                    revision_count: prev_revision,
                });
            results.push(result);
        } else {
            // create 模式：分配唯一文件名写入新活体
            let base = sanitize_base_name(item.base_name.as_deref().unwrap_or(&item.product_name));
            let file_name = resolve_unique_name(&mut taken, &base);
            let doc = build_asset_doc(
                &item.product_name,
                &now_iso,
                &now_iso,
                1,
                &item.source,
                item.batch_id.as_deref(),
                item.variant.as_deref(),
                item.parameters,
            );
            let json = match serde_json::to_string_pretty(&doc) {
                Ok(j) => j,
                Err(e) => {
                    results.push(BatchCommitResult {
                        index,
                        file_name,
                        ok: false,
                        error: Some(format!("序列化失败: {e}")),
                        snapshot_id: None,
                        snapshot_relative_path: None,
                        original_updated_at: None,
                        revision_count: 1,
                    });
                    continue;
                }
            };
            let result = std::fs::write(dir.join(&file_name), json)
                .map(|_| BatchCommitResult {
                    index,
                    file_name: file_name.clone(),
                    ok: true,
                    error: None,
                    snapshot_id: None,
                    snapshot_relative_path: None,
                    original_updated_at: None,
                    revision_count: 1,
                })
                .unwrap_or_else(|e| BatchCommitResult {
                    index,
                    file_name,
                    ok: false,
                    error: Some(e.to_string()),
                    snapshot_id: None,
                    snapshot_relative_path: None,
                    original_updated_at: None,
                    revision_count: 1,
                });
            results.push(result);
        }
    }

    Ok(results)
}

/// 批量原子提交资产变更（资产治理 2.0）：更新前自动备份旧活体至 _history/，保留 createdAt 并递增 revisionCount
#[tauri::command]
pub async fn commit_assets_batch(
    path: String,
    items: Vec<BatchCommitItem>,
    now_iso: String,
) -> Result<Vec<BatchCommitResult>, String> {
    tauri::async_runtime::spawn_blocking(move || commit_assets_batch_blocking(path, items, now_iso))
        .await
        .map_err(|e| format!("批量提交任务失败: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("vpw_assets_{tag}_{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn content_hash_ignores_order_whitespace_and_empty_params() {
        let p1 = vec![
            AssetParam { name: Some("动力电池包电量（kWh）".into()), group: None, value: serde_json::json!(" 50.23 ") },
            AssetParam { name: Some("续航里程".into()), group: None, value: serde_json::json!(280) },
            AssetParam { name: Some("空模板列".into()), group: None, value: serde_json::json!("   ") },
        ];
        let p2 = vec![
            AssetParam { name: Some("续航里程".into()), group: None, value: serde_json::json!("280") },
            AssetParam { name: Some("动力电池包电量(kWh)".into()), group: None, value: serde_json::json!("50.23") },
        ];
        let h1 = compute_params_content_hash(&p1);
        let h2 = compute_params_content_hash(&p2);
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 16);

        let p3 = vec![
            AssetParam { name: Some("续航里程".into()), group: None, value: serde_json::json!("295") },
            AssetParam { name: Some("动力电池包电量(kWh)".into()), group: None, value: serde_json::json!("50.23") },
        ];
        assert_ne!(h1, compute_params_content_hash(&p3));
    }

    #[test]
    fn commit_assets_batch_creates_snapshots_and_preserves_created_at() {
        let dir = temp_dir("commit");
        let path_str = dir.to_string_lossy().to_string();

        // 1. Create live asset
        let created = commit_assets_batch_blocking(
            path_str.clone(),
            vec![BatchCommitItem {
                action: "create".into(),
                base_name: Some("V8E_50.23".into()),
                live_file_name: None,
                product_name: "V8E 50.23".into(),
                parameters: serde_json::json!([
                    { "name": "公告号", "value": "DNC5037XXYBEVGR5" },
                    { "name": "公告批次", "value": "第399批" },
                    { "name": "年款", "value": "2025款" },
                    { "name": "动力电池包电量（kWh）", "value": "50.23" }
                ]),
                variant: None,
                source: "batch-import".into(),
                batch_id: Some("b1".into()),
                history_dir_key: None,
                snapshot_id: None,
            }],
            "2026-11-20T10:00:00.000Z".into(),
        ).unwrap();
        assert_eq!(created.len(), 1);
        assert!(created[0].ok);
        assert_eq!(created[0].file_name, "V8E_50.23.json");
        assert_eq!(created[0].revision_count, 1);

        // 2. Scan extracts model_year_raw, content_hash, revision_count
        let scanned1 = scan_asset_library_blocking(path_str.clone()).unwrap();
        assert_eq!(scanned1.len(), 1);
        assert_eq!(scanned1[0].model_year_raw.as_deref(), Some("2025款"));
        assert_eq!(scanned1[0].announcement_batch_raw.as_deref(), Some("第399批"));
        assert_eq!(scanned1[0].revision_count, 1);
        assert_eq!(scanned1[0].last_source.as_deref(), Some("batch-import"));
        let hash1 = scanned1[0].content_hash.clone();

        // 3. Update live asset → snapshots v1 to _history/ and preserves createdAt
        let updated = commit_assets_batch_blocking(
            path_str.clone(),
            vec![BatchCommitItem {
                action: "update".into(),
                base_name: None,
                live_file_name: Some("V8E_50.23.json".into()),
                product_name: "V8E 50.23".into(),
                parameters: serde_json::json!([
                    { "name": "公告号", "value": "DNC5037XXYBEVGR5" },
                    { "name": "年款", "value": "2025款" },
                    { "name": "动力电池包电量（kWh）", "value": "50.23" },
                    { "name": "续航里程", "value": "305" }
                ]),
                variant: None,
                source: "data-purify".into(),
                batch_id: None,
                history_dir_key: None,
                snapshot_id: Some("20261122T100000_0001".into()),
            }],
            "2026-11-22T10:00:00.000Z".into(),
        ).unwrap();
        assert!(updated[0].ok);
        assert_eq!(updated[0].revision_count, 2);
        let rel = updated[0].snapshot_relative_path.as_ref().unwrap();
        let snap_path = dir.join(HISTORY_DIR).join(rel);
        assert!(snap_path.exists());

        // Snapshot still holds v1 without 续航里程
        let snap_text = std::fs::read_to_string(&snap_path).unwrap();
        assert!(!snap_text.contains("305"));

        // Live file preserves createdAt, bumps updatedAt & revisionCount
        let live_raw: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("V8E_50.23.json")).unwrap()).unwrap();
        assert_eq!(live_raw["createdAt"], "2026-11-20T10:00:00.000Z");
        assert_eq!(live_raw["updatedAt"], "2026-11-22T10:00:00.000Z");
        assert_eq!(live_raw["revisionCount"], 2);

        // Scan still sees ONLY 1 live asset (_history/ ignored) and hash changed
        let scanned2 = scan_asset_library_blocking(path_str).unwrap();
        assert_eq!(scanned2.len(), 1);
        assert_eq!(scanned2[0].revision_count, 2);
        assert_ne!(scanned2[0].content_hash, hash1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parallel_incremental_scan_caches_updates_and_deletes() {
        let dir = temp_dir("parallel_inc");
        let path_str = dir.to_string_lossy().to_string();
        let make_doc = |name: &str, cap: &str| {
            serde_json::json!({
                "version": "1.0",
                "productName": name,
                "createdAt": "2026-11-20T00:00:00.000Z",
                "updatedAt": "2026-11-21T00:00:00.000Z",
                "parameters": [
                    { "name": "动力电池包电量（kWh）", "value": cap },
                    { "name": "公告号", "value": "DNC5037XXYBEV" }
                ]
            })
            .to_string()
        };

        for i in 0..32 {
            let file = format!("car_{i:02}.json");
            std::fs::write(dir.join(&file), make_doc(&format!("车型 {i:02}"), "50")).unwrap();
        }

        // 首次并行扫描
        let r1 = scan_asset_library_blocking(path_str.clone()).unwrap();
        assert_eq!(r1.len(), 32);

        // 二次增量命中缓存
        let r2 = scan_asset_library_blocking(path_str.clone()).unwrap();
        assert_eq!(r2.len(), 32);

        // 修改单个文件（确保 len 变化即使在同毫秒文件系统也能立即失效）
        std::fs::write(dir.join("car_05.json"), make_doc("车型 05 更新版长名称", "86.55")).unwrap();
        let r3 = scan_asset_library_blocking(path_str.clone()).unwrap();
        assert_eq!(r3.len(), 32);
        let updated = r3.iter().find(|x| x.file_name == "car_05.json").unwrap();
        assert_eq!(updated.product_name, "车型 05 更新版长名称");
        assert_eq!(updated.capacity_raw.as_deref(), Some("86.55"));

        // 删除单个文件
        std::fs::remove_file(dir.join("car_10.json")).unwrap();
        let r4 = scan_asset_library_blocking(path_str).unwrap();
        assert_eq!(r4.len(), 31);
        assert!(r4.iter().all(|x| x.file_name != "car_10.json"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
