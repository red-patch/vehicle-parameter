import type { VehicleParameter } from '../types';
import type { AssetFileInfo, AssetMetaMap } from './assetManager';
import {
    DEFAULT_FACET_VOCAB,
    normalizeAdmissionLevel,
    normalizeCapacity,
    resolveByAlias,
    type FacetValues,
    type FacetVocab,
} from './assetFacetsPure';
import { getAssetBaseName, parseAssetName } from './assetNaming';

// ============================================================
// 资产治理 2.0：两段式车型身份模型与匹配引擎（纯函数，零 IO）
//
// 见 docs/plans/2026-11-22-asset-governance-v2-design.md §3
//
// 第一段（物理硬件基础键 BaseKey）：
//   · 有公告号：公告号 + 电量（归一）+ 电池品牌（词表归一）
//   · 无公告号：车型组 + 年款（必填）+ 电量（归一）+ 电池品牌（词表归一）
//
// 第二段（双可选配置槽位 Slots）：
//   · modelYear（年款，有公告号车型可选）
//   · admissionLevel（准入等级 Ⅰ~Ⅳ，供应商初准为空、完成准入后定级）
//   · variant（人工显式区分版型，默认空）
//
// 准入编码（ZR）退出身份键，降级为流程关联属性。
// ============================================================

const ANNOUNCE_NAME_KEYS = ['公告号', '产品号', '产品ID', '公告产品号', '产品编号'];
const MODEL_YEAR_PARAM_NAMES = ['年款', '车型年款', '年款/版本'];
export const ANNOUNCEMENT_BATCH_PARAM_NAMES = ['公告批次', '批次', '工信部批次'];

const DEPRECATED_FILE_PREFIX_RE = /^[【[]\s*废弃\s*[】\]]/;

/** 文件名本身带【废弃】/[废弃] 前缀的存量文件视同已废弃，不参与活体查重与合并 */
export const isDeprecatedAssetFileName = (fileName: string): boolean =>
    DEPRECATED_FILE_PREFIX_RE.test(fileName.trim());

/** 公告批次归一：'第399批' / '399批' / '399' → '399'；无法识别返回 null */
export const normalizeAnnouncementBatch = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const s = String(raw).trim();
    if (!s) return null;
    const m = s.match(/(?:第\s*)?(\d{2,4})(?:\s*批)?/);
    if (!m) return null;
    return m[1];
};

/** 从参数体提取公告批次（归一化为纯数字字符串如 '399'） */
export const extractAnnouncementBatchFromParams = (params: VehicleParameter[]): string | null => {
    for (const name of ANNOUNCEMENT_BATCH_PARAM_NAMES) {
        const hit = params.find(p => p.name === name);
        if (!hit) continue;
        const norm = normalizeAnnouncementBatch(hit.value === null || hit.value === undefined ? null : String(hit.value));
        if (norm) return norm;
    }
    return null;
};

/** 从车型名中提取主短车型代号（如 H8E / H9E / V8E / T2），用于防止同公告号跨车型误合 */
export const extractShortModelCode = (text: string | null | undefined): string | null => {
    if (!text) return null;
    const stripped = text.replace(/^[【[][^】\]]*[】\]]/, '').trim();
    if (!stripped) return null;
    const segments = stripped.split(/[\s_\-—–]+/).filter(Boolean).slice(0, 2);
    for (const seg of segments) {
        const clean = seg.replace(/[（(][^（）()]*[）)]/g, '').trim();
        if (!clean || /^\d+(?:\.\d+)?\s*kwh$/i.test(clean) || /^ZR\d+/i.test(clean)) continue;
        const matches = clean.match(/[A-Za-z]+\d+[A-Za-z0-9]*|\d+[A-Za-z]+/g);
        if (!matches) continue;
        for (const m of matches) {
            if (m.length >= 2 && m.length <= 8 && !/kwh$/i.test(m)) {
                return m.toUpperCase();
            }
        }
    }
    return null;
};

/** 检测同公告号下两车名称是否存在明显车型代号或用途冲突（如 H8E vs H9E、客运 vs 货运） */
export const detectModelNameConflict = (candName: string, liveName: string): string | null => {
    const candCode = extractShortModelCode(candName);
    const liveCode = extractShortModelCode(liveName);
    if (candCode && liveCode && candCode !== liveCode) {
        return `车型代号不同（${candCode} vs ${liveCode}）`;
    }
    const candPassenger = candName.includes('客运') && !candName.includes('货运');
    const candCargo = candName.includes('货运') && !candName.includes('客运');
    const livePassenger = liveName.includes('客运') && !liveName.includes('货运');
    const liveCargo = liveName.includes('货运') && !liveName.includes('客运');
    if ((candPassenger && liveCargo) || (candCargo && livePassenger)) {
        return `用途版本不同（${candPassenger ? '客运' : '货运'} vs ${livePassenger ? '客运' : '货运'}）`;
    }
    return null;
};

/** 电量精确相等容差（kWh） */
export const CAPACITY_EXACT_TOLERANCE = 0.05;
/** 电量近似容差上限（kWh，如 50 vs 50.23 → 疑似归属确认） */
export const CAPACITY_NEAR_TOLERANCE = 0.6;

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

const utf8Bytes = (s: string): Uint8Array => {
    if (textEncoder) return textEncoder.encode(s);
    // 极简 UTF-8 兜底（非浏览器/旧测试环境）
    const out: number[] = [];
    for (let i = 0; i < s.length; i++) {
        let code = s.charCodeAt(i);
        if (code < 0x80) {
            out.push(code);
        } else if (code < 0x800) {
            out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
            const next = s.charCodeAt(++i);
            code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
            out.push(
                0xf0 | (code >> 18),
                0x80 | ((code >> 12) & 0x3f),
                0x80 | ((code >> 6) & 0x3f),
                0x80 | (code & 0x3f),
            );
        } else {
            out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
    }
    return new Uint8Array(out);
};

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

const fnv1a64Update = (hash: bigint, bytes: Uint8Array): bigint => {
    let h = hash;
    for (let i = 0; i < bytes.length; i++) {
        h ^= BigInt(bytes[i]);
        h = (h * FNV_PRIME) & MASK_64;
    }
    return h;
};

const normalizeHashName = (raw: string): string =>
    raw.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();

/**
 * 有效参数规范内容指纹（FNV-1a 64-bit 16位小写 hex）。
 * 与 Rust `src-tauri/src/assets.rs::compute_params_content_hash` 逐字节一致：
 * 忽略空值、忽略参数顺序、忽略字段名空白与全半角括号差异。
 */
export const computeParamsContentHash = (params: ReadonlyArray<{ name?: string | null; value?: unknown }>): string => {
    const pairs: [string, string][] = [];
    for (const p of params) {
        if (!p.name) continue;
        const normName = normalizeHashName(p.name);
        if (!normName) continue;
        const raw = p.value;
        if (raw === null || raw === undefined) continue;
        let valStr = '';
        if (typeof raw === 'string') {
            valStr = raw.trim();
        } else if (typeof raw === 'number') {
            if (!Number.isFinite(raw)) continue;
            valStr = String(raw);
        } else if (typeof raw === 'boolean') {
            valStr = raw ? 'true' : 'false';
        } else {
            continue;
        }
        if (!valStr) continue;
        pairs.push([normName, valStr]);
    }
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));

    let hash = FNV_OFFSET;
    const sep1 = new Uint8Array([0x1f]);
    const sep2 = new Uint8Array([0x1e]);
    let prevK = '';
    let prevV = '';
    let hasPrev = false;
    for (const [k, v] of pairs) {
        if (hasPrev && k === prevK && v === prevV) continue;
        prevK = k;
        prevV = v;
        hasPrev = true;
        hash = fnv1a64Update(hash, utf8Bytes(k));
        hash = fnv1a64Update(hash, sep1);
        hash = fnv1a64Update(hash, utf8Bytes(v));
        hash = fnv1a64Update(hash, sep2);
    }
    return hash.toString(16).padStart(16, '0');
};

/** 历史子目录键（与 Rust `assets.rs::history_dir_key_for` 同算法，单段安全目录名） */
export const historyDirKeyFor = (fileName: string): string => {
    const base = fileName.replace(/\.json$/i, '');
    const hash = fnv1a64Update(FNV_OFFSET, utf8Bytes(fileName));
    const shortHash = (hash & 0xffffffffn).toString(16).padStart(8, '0');
    let prefix = '';
    for (const ch of base) {
        if (Array.from(prefix).length >= 18) break;
        if (/[\p{L}\p{N}_-]/u.test(ch)) {
            prefix += ch;
        } else if (prefix && !prefix.endsWith('_')) {
            prefix += '_';
        }
    }
    const trimmed = prefix.replace(/^_+|_+$/g, '');
    return trimmed ? `${trimmed}_${shortHash}` : `asset_${shortHash}`;
};

// ==================== 字段提取与归一化 ====================

const normToken = (s: string): string => s.replace(/\s+/g, '').toUpperCase();

/** 年款归一：2025 / 2025款 / 25款 / 2025年款 → '2025'；无法识别返回 null */
export const normalizeModelYear = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const s = String(raw).trim();
    if (!s) return null;
    // 优先 4 位年份（2015–2039）
    const m4 = s.match(/(?:^|[^\d])(20[1-3]\d)(?:年?款|年|$|[^\d])/);
    if (m4) return m4[1];
    // 两位年款（如 25款 / 26款，避免误伤电量如 50kWh）
    const m2 = s.match(/(?:^|[^\d])([1-3]\d)年?款/);
    if (m2) return `20${m2[1]}`;
    return null;
};

/** 从参数、产品名、文件名提取年款（参数优先，回退五段式/名称中的年款标记） */
export const extractModelYear = (
    modelYearRaw?: string | null,
    fileName?: string | null,
    productName?: string | null,
): string | null => {
    const fromRaw = normalizeModelYear(modelYearRaw);
    if (fromRaw) return fromRaw;
    if (fileName) {
        const parsed = parseAssetName(getAssetBaseName(fileName));
        if (parsed?.year) {
            const y = normalizeModelYear(parsed.year);
            if (y) return y;
        }
    }
    const fromProd = normalizeModelYear(productName);
    if (fromProd) return fromProd;
    return normalizeModelYear(fileName);
};

/** 从参数体提取公告号（纯字母数字 + 车辆型号） */
export const extractAnnounceNosFromParams = (params: VehicleParameter[]): string[] => {
    const nos = new Set<string>();
    for (const p of params) {
        if (ANNOUNCE_NAME_KEYS.some(k => p.name === k || p.name?.includes(k))) {
            const v = String(p.value ?? '').trim();
            if (/^[A-Za-z0-9]+$/.test(v)) nos.add(v);
        }
        if (p.name === '车辆型号') {
            const v = String(p.value ?? '').trim();
            if (v) nos.add(v);
        }
    }
    return Array.from(nos);
};

const firstTextParam = (params: VehicleParameter[], names: string[]): string | null => {
    for (const name of names) {
        const hit = params.find(p => p.name === name);
        const v = hit ? String(hit.value ?? '').trim() : '';
        if (v) return v;
    }
    return null;
};

/** 从参数体提取各身份核心维原文 */
export const extractIdentityRawFromParams = (params: VehicleParameter[]) => {
    const capacityParam = params.find(p => (p.name || '').includes('动力电池包电量'));
    return {
        announceNos: extractAnnounceNosFromParams(params),
        batteryBrandRaw: firstTextParam(params, ['动力电池包厂商', '动力电池单体生产企业']),
        capacityRaw: capacityParam ? String(capacityParam.value ?? '').trim() || null : null,
        admissionLevelRaw: firstTextParam(params, ['产品等级标准']),
        modelYearRaw: firstTextParam(params, MODEL_YEAR_PARAM_NAMES),
        announcementBatchRaw: firstTextParam(params, ANNOUNCEMENT_BATCH_PARAM_NAMES),
        admissionNos: Array.from(new Set(
            params
                .filter(p => (p.name || '').includes('准入编号'))
                .map(p => String(p.value ?? '').trim())
                .filter(Boolean),
        )),
    };
};

/** 电量归一字符串（保留 2 位小数去尾零，用于可读身份键） */
const formatKwhKey = (kwh: number | null): string =>
    kwh === null ? '?' : String(Math.round(kwh * 100) / 100);

export const areCapacitiesEqual = (a: number | null, b: number | null): boolean =>
    a !== null && b !== null && Math.abs(a - b) <= CAPACITY_EXACT_TOLERANCE;

export const areCapacitiesNear = (a: number | null, b: number | null): boolean =>
    a !== null && b !== null && Math.abs(a - b) > CAPACITY_EXACT_TOLERANCE && Math.abs(a - b) <= CAPACITY_NEAR_TOLERANCE;

/** 电池品牌归一：优先词表规范名，未命中时回退规范化原文（并标记 unmapped） */
export const normalizeBatteryBrandForIdentity = (
    raw: string | null | undefined,
    vocab: FacetVocab = DEFAULT_FACET_VOCAB,
): { canonical: string | null; unmapped: boolean } => {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) return { canonical: null, unmapped: false };
    const hit = resolveByAlias(vocab.batteryBrand, trimmed);
    if (hit) return { canonical: hit, unmapped: false };
    return { canonical: normToken(trimmed), unmapped: true };
};

// ==================== 两段式身份数据结构 ====================

export type MissingCoreDim = 'capacity' | 'batteryBrand' | 'modelYear';

export interface AssetIdentity {
    hasAnnounce: boolean;
    /** 归一化后的全部公告号集合（大写无空白） */
    announceKeys: string[];
    /** 主公告号（字典序首项，用于构建稳定可读键） */
    primaryAnnounceKey: string | null;
    groupKey: string;
    productNameNorm: string;
    capacityKwh: number | null;
    batteryBrand: string | null;
    batteryBrandUnmapped: boolean;
    modelYear: string | null;
    admissionLevel: string | null;
    announcementBatch: string | null;
    variant: string | null;
    /** 物理硬件基础键（不含可选槽位） */
    baseKey: string;
    /** 完整确定性身份键（含槽位，用于治理版本组与别名继承） */
    fullKey: string;
    /** 缺失的身份核心维（用于治理「待补全」与导入降级匹配） */
    missingCoreDims: MissingCoreDim[];
}

export interface BuildIdentityInput {
    fileName: string;
    productName: string;
    groupKey: string;
    announceNos: string[];
    vehicleModel?: string | null;
    capacityRaw?: string | null;
    batteryBrandRaw?: string | null;
    modelYearRaw?: string | null;
    admissionLevelRaw?: string | null;
    announcementBatchRaw?: string | null;
    variant?: string | null;
    /** 资产级受控属性人工修正（如已存在） */
    facetOverride?: FacetValues['assetLevel'][string];
}

export const buildAssetIdentity = (
    input: BuildIdentityInput,
    vocab: FacetVocab = DEFAULT_FACET_VOCAB,
): AssetIdentity => {
    const rawAnnounces = input.facetOverride?.announceNos
        ?? [input.vehicleModel, ...input.announceNos].filter((k): k is string => Boolean(k));
    const announceKeys = Array.from(new Set(rawAnnounces.map(normToken).filter(Boolean))).sort();
    const hasAnnounce = announceKeys.length > 0;
    const primaryAnnounceKey = announceKeys[0] ?? null;

    const capacityKwh = input.facetOverride?.capacityKwh ?? normalizeCapacity(input.capacityRaw);
    const brandRaw = input.facetOverride?.batteryBrand ?? input.batteryBrandRaw;
    const { canonical: batteryBrand, unmapped: batteryBrandUnmapped } = normalizeBatteryBrandForIdentity(brandRaw, vocab);
    const modelYear = extractModelYear(input.modelYearRaw, input.fileName, input.productName);
    const admissionLevel = normalizeAdmissionLevel(input.facetOverride?.admissionLevel ?? input.admissionLevelRaw);
    const variant = (input.variant ?? '').trim() || null;
    const announcementBatch = normalizeAnnouncementBatch(input.announcementBatchRaw) ?? normalizeAnnouncementBatch(variant);
    const groupKey = normToken(input.groupKey || '未分组');
    const productNameNorm = input.productName.trim().replace(/\s+/g, ' ').toUpperCase();

    const missingCoreDims: MissingCoreDim[] = [];
    if (capacityKwh === null) missingCoreDims.push('capacity');
    if (!batteryBrand) missingCoreDims.push('batteryBrand');
    if (!hasAnnounce && !modelYear) missingCoreDims.push('modelYear');

    const kwhKey = formatKwhKey(capacityKwh);
    const brandKey = batteryBrand ? normToken(batteryBrand) : '?';

    const baseKey = hasAnnounce
        ? `A:${announceKeys.join(',')}|${kwhKey}|${brandKey}`
        : `N:${groupKey}|${modelYear ?? '?'}|${kwhKey}|${brandKey}`;

    const slotParts: string[] = [];
    if (hasAnnounce && modelYear) slotParts.push(`Y:${modelYear}`);
    if (admissionLevel) slotParts.push(`L:${admissionLevel}`);
    if (variant) slotParts.push(`V:${normToken(variant)}`);

    // 无公告号且核心维全缺时，回退产品名防误把所有空车聚成一辆
    const fallbackSuffix = !hasAnnounce && capacityKwh === null && !batteryBrand && !modelYear
        ? `::${productNameNorm || normToken(input.fileName)}`
        : '';

    const fullKey = `${baseKey}${slotParts.length ? `|${slotParts.join('|')}` : ''}${fallbackSuffix}`;

    return {
        hasAnnounce,
        announceKeys,
        primaryAnnounceKey,
        groupKey,
        productNameNorm,
        capacityKwh,
        batteryBrand,
        batteryBrandUnmapped,
        modelYear,
        admissionLevel,
        announcementBatch,
        variant,
        baseKey,
        fullKey,
        missingCoreDims,
    };
};

export const buildAssetIdentityFromInfo = (
    info: AssetFileInfo,
    groupKey: string,
    vocab: FacetVocab = DEFAULT_FACET_VOCAB,
    facetValues?: FacetValues,
): AssetIdentity =>
    buildAssetIdentity({
        fileName: info.fileName,
        productName: info.productName,
        groupKey,
        announceNos: info.announceNos || [],
        vehicleModel: info.vehicleModel,
        capacityRaw: info.capacityRaw,
        batteryBrandRaw: info.batteryBrandRaw,
        modelYearRaw: info.modelYearRaw,
        admissionLevelRaw: info.admissionLevelRaw,
        announcementBatchRaw: info.announcementBatchRaw,
        variant: info.variant,
        facetOverride: facetValues?.assetLevel[info.fileName],
    }, vocab);

// ==================== 两段式槽位匹配（4 场景矩阵） ====================

export type MatchKind =
    | 'exact_match'        // ① 同档位确定命中（或均空）
    | 'promote_upgrade'    // ② 初准转正 / 补齐槽位（库空 → 导有，单活体原地升级）
    | 'supplier_attach'    // ④a 供应商无槽位回导，库内唯一活体高置信归属
    | 'multi_slot_attach'  // ④b 供应商无槽位回导，库内存在多个等级/年款活体待选
    | 'cross_batch_new'    // ⑤ 同硬件跨公告批次 → 默认新批次独立款入库（保留旧批次活体，支持手动改为合并）
    | 'suspect_partial'    // 维度残缺 / 电量近似 / 词表外电池差异 → 疑似归属
    | 'distinct_new';      // ③ 跨等级/跨年款/不同硬件 → 确定新款车

export interface LiveAssetIndexEntry {
    info: AssetFileInfo;
    identity: AssetIdentity;
}

export interface IdentityMatchResult {
    kind: MatchKind;
    /** 命中的活体文件列表（按推荐优先级排序；distinct_new 时为空；cross_batch_new 时指向同配置旧批次活体） */
    matchedFiles: string[];
    /** 人类可读的判定说明 */
    reason: string;
    /** 命中的活体与候选之间，是否因为「初准转正」会补齐准入等级或年款 */
    promotedSlots?: { admissionLevel?: string; modelYear?: string };
    /** 产品名发生变化时的非阻断提示 */
    productNameChanged?: boolean;
    /** 跨公告批次独立入库时的建议版型标识（如 '410批'） */
    suggestedVariant?: string | null;
}

type SlotCompare = 'same' | 'conflict' | 'live_empty' | 'cand_empty';

const compareSlot = (cand: string | null, live: string | null): SlotCompare => {
    if (cand === live) return 'same';
    if (cand && live) return 'conflict';
    if (!live && cand) return 'live_empty';
    return 'cand_empty';
};

const hasAnnounceOverlap = (a: AssetIdentity, b: AssetIdentity): boolean => {
    if (!a.hasAnnounce || !b.hasAnnounce) return false;
    for (const k of a.announceKeys) {
        if (b.announceKeys.includes(k)) return true;
    }
    return false;
};

/** 判定物理硬件基础维的匹配程度：exact | near | missing | conflict */
const compareHardwareBase = (
    cand: AssetIdentity,
    live: AssetIdentity,
): { status: 'exact' | 'near' | 'missing' | 'conflict'; detail: string } => {
    // 人工显式区分版型不同直接视为不同车
    if (cand.variant && live.variant && normToken(cand.variant) !== normToken(live.variant)) {
        return { status: 'conflict', detail: `版型不同（${cand.variant} ≠ ${live.variant}）` };
    }
    // 已有显式批次版型（如 410批）的活体，不接受其他明确公告批次的数据误合
    const liveVariantBatch = normalizeAnnouncementBatch(live.variant);
    if (liveVariantBatch && cand.announcementBatch && cand.announcementBatch !== liveVariantBatch) {
        return { status: 'conflict', detail: `公告批次版型不同（${cand.announcementBatch}批 ≠ ${live.variant}）` };
    }

    if (cand.hasAnnounce && live.hasAnnounce) {
        if (!hasAnnounceOverlap(cand, live)) {
            return { status: 'conflict', detail: '公告号不同' };
        }
    } else if (!cand.hasAnnounce && !live.hasAnnounce) {
        if (cand.groupKey !== live.groupKey) {
            return { status: 'conflict', detail: '车型组不同' };
        }
        // 无公告号车型：年款为强必填维
        if (cand.modelYear && live.modelYear && cand.modelYear !== live.modelYear) {
            return { status: 'conflict', detail: `无公告车型年款不同（${cand.modelYear} ≠ ${live.modelYear}）` };
        }
    } else {
        // 一方有公告号、一方无公告号：仅当产品名完全一致时作疑似线索
        if (cand.productNameNorm && cand.productNameNorm === live.productNameNorm) {
            return { status: 'missing', detail: '产品名一致但一方缺少公告号' };
        }
        return { status: 'conflict', detail: '公告号状态不一致' };
    }

    // 电量比对
    let capStatus: 'exact' | 'near' | 'missing' | 'conflict' = 'exact';
    let capDetail = '';
    if (cand.capacityKwh !== null && live.capacityKwh !== null) {
        if (areCapacitiesEqual(cand.capacityKwh, live.capacityKwh)) {
            capStatus = 'exact';
        } else if (areCapacitiesNear(cand.capacityKwh, live.capacityKwh)) {
            capStatus = 'near';
            capDetail = `电量近似（${cand.capacityKwh} vs ${live.capacityKwh} kWh）`;
        } else {
            return { status: 'conflict', detail: `电量不同（${cand.capacityKwh} ≠ ${live.capacityKwh} kWh）` };
        }
    } else if (cand.capacityKwh !== null || live.capacityKwh !== null) {
        capStatus = 'missing';
        capDetail = '一方缺少电量';
    } else {
        capStatus = 'missing';
        capDetail = '双方均缺少电量';
    }

    // 电池品牌比对
    let brandStatus: 'exact' | 'missing' | 'conflict' = 'exact';
    let brandDetail = '';
    if (cand.batteryBrand && live.batteryBrand) {
        if (normToken(cand.batteryBrand) === normToken(live.batteryBrand)) {
            brandStatus = 'exact';
        } else if (cand.batteryBrandUnmapped || live.batteryBrandUnmapped) {
            // 词表外写法差异先按疑似提示，避免把错别字拆成两台车
            brandStatus = 'missing';
            brandDetail = `电池品牌未归一（${cand.batteryBrand} vs ${live.batteryBrand}）`;
        } else {
            return { status: 'conflict', detail: `电池品牌不同（${cand.batteryBrand} ≠ ${live.batteryBrand}）` };
        }
    } else if (cand.batteryBrand || live.batteryBrand) {
        brandStatus = 'missing';
        brandDetail = '一方缺少电池品牌';
    } else {
        brandStatus = 'missing';
        brandDetail = '双方均缺少电池品牌';
    }

    // 无公告号车型：如果核心维有缺失，检查年款是否缺失
    if (!cand.hasAnnounce && (!cand.modelYear || !live.modelYear)) {
        const yearDetail = !cand.modelYear && !live.modelYear ? '双方均缺年款' : '一方缺年款';
        // 如果产品名一致且电量/电池都精确命中，仍按疑似归属提示补齐年款
        if (capStatus === 'exact' && brandStatus === 'exact' && cand.productNameNorm === live.productNameNorm) {
            return { status: 'missing', detail: `无公告车型${yearDetail}，需确认归属` };
        }
        return { status: 'missing', detail: [yearDetail, capDetail, brandDetail].filter(Boolean).join('，') };
    }

    if (capStatus === 'exact' && brandStatus === 'exact') {
        if (cand.hasAnnounce && live.hasAnnounce && hasAnnounceOverlap(cand, live)) {
            const modelConflict = detectModelNameConflict(cand.productNameNorm, live.productNameNorm);
            if (modelConflict) {
                return { status: 'missing', detail: `同公告号但${modelConflict}，请人工确认` };
            }
        }
        return { status: 'exact', detail: '' };
    }
    if (capStatus === 'near') {
        return { status: 'near', detail: [capDetail, brandDetail].filter(Boolean).join('，') };
    }
    return { status: 'missing', detail: [capDetail, brandDetail].filter(Boolean).join('，') };
};

/**
 * 将单条导入候选与全部「活体资产」做两段式身份匹配。
 * 注意：调用方应仅传入活体资产（已排除 deprecated 与历史快照）。
 */
export const matchCandidateAgainstLive = (
    cand: AssetIdentity,
    liveEntries: LiveAssetIndexEntry[],
): IdentityMatchResult => {
    const exactHardwareHits: LiveAssetIndexEntry[] = [];
    const partialHits: { entry: LiveAssetIndexEntry; detail: string }[] = [];
    const conflictReasons: string[] = [];

    for (const entry of liveEntries) {
        const hw = compareHardwareBase(cand, entry.identity);
        if (hw.status === 'exact') {
            exactHardwareHits.push(entry);
        } else if (hw.status === 'near' || hw.status === 'missing') {
            partialHits.push({ entry, detail: hw.detail });
        } else if (
            cand.hasAnnounce && entry.identity.hasAnnounce && hasAnnounceOverlap(cand, entry.identity)
        ) {
            conflictReasons.push(hw.detail);
        }
    }

    if (exactHardwareHits.length > 0) {
        // 同公告批次活体优先；若导入带明确公告批次且库内同硬件活体均为其他明确批次，
        // 按统一治理规则（存量 ≡ 批量导入）默认作为「新批次独立款」保留活体。
        const sameBatchHits = cand.announcementBatch
            ? exactHardwareHits.filter(e => e.identity.announcementBatch === cand.announcementBatch)
            : [];
        const unbatchedHits = cand.announcementBatch
            ? exactHardwareHits.filter(e => !e.identity.announcementBatch)
            : [];
        if (cand.announcementBatch && sameBatchHits.length === 0 && unbatchedHits.length === 0) {
            const liveBatches = Array.from(new Set(
                exactHardwareHits
                    .map(e => e.identity.announcementBatch)
                    .filter((b): b is string => Boolean(b)),
            ));
            const batchFrom = liveBatches.length > 0 ? `${liveBatches.join('/')}批` : '历史批次';
            return {
                kind: 'cross_batch_new',
                matchedFiles: exactHardwareHits.map(e => e.info.fileName),
                reason: `跨公告批次（${batchFrom} → ${cand.announcementBatch}批），默认按新批次独立款入库`,
                suggestedVariant: `${cand.announcementBatch}批`,
            };
        }
        const effectiveHits = sameBatchHits.length > 0
            ? sameBatchHits
            : unbatchedHits.length > 0
                ? unbatchedHits
                : exactHardwareHits;

        // 对命中同一物理硬件基础键的所有活体，评估双可选槽位（年款 + 准入等级）
        const exactSlotMatches: LiveAssetIndexEntry[] = [];
        const liveEmptyMatches: { entry: LiveAssetIndexEntry; promoted: { admissionLevel?: string; modelYear?: string } }[] = [];
        const candEmptyMatches: LiveAssetIndexEntry[] = [];
        const slotConflictDetails: string[] = [];

        for (const entry of effectiveHits) {
            const live = entry.identity;
            const levelCmp = compareSlot(cand.admissionLevel, live.admissionLevel);
            // 有公告号时年款是可选槽位；无公告号时年款已在硬件基础键中判过
            const yearCmp: SlotCompare = cand.hasAnnounce ? compareSlot(cand.modelYear, live.modelYear) : 'same';

            if (levelCmp === 'conflict' || yearCmp === 'conflict') {
                const diffs: string[] = [];
                if (levelCmp === 'conflict') diffs.push(`准入等级 ${live.admissionLevel} ≠ ${cand.admissionLevel}`);
                if (yearCmp === 'conflict') diffs.push(`年款 ${live.modelYear} ≠ ${cand.modelYear}`);
                slotConflictDetails.push(diffs.join('、'));
                continue;
            }

            if (levelCmp === 'same' && yearCmp === 'same') {
                exactSlotMatches.push(entry);
            } else if (
                (levelCmp === 'live_empty' || levelCmp === 'same') &&
                (yearCmp === 'live_empty' || yearCmp === 'same')
            ) {
                const promoted: { admissionLevel?: string; modelYear?: string } = {};
                if (levelCmp === 'live_empty' && cand.admissionLevel) promoted.admissionLevel = cand.admissionLevel;
                if (yearCmp === 'live_empty' && cand.modelYear) promoted.modelYear = cand.modelYear;
                liveEmptyMatches.push({ entry, promoted });
            } else {
                // 导入方缺某个槽位（或一边缺年款、一边缺等级）
                candEmptyMatches.push(entry);
            }
        }

        // ① 精确同档位命中
        if (exactSlotMatches.length > 0) {
            const primary = exactSlotMatches[0];
            const nameChanged = Boolean(cand.productNameNorm && cand.productNameNorm !== primary.identity.productNameNorm);
            return {
                kind: 'exact_match',
                matchedFiles: exactSlotMatches.map(e => e.info.fileName),
                reason: nameChanged
                    ? '物理配置与档位完全一致（产品名写法有变更）'
                    : '物理配置与档位完全一致',
                productNameChanged: nameChanged,
            };
        }

        // ② 初准转正 / 补齐槽位（库里恰有 1 台未定级/缺年款活体，导入带明确值）
        if (liveEmptyMatches.length === 1 && candEmptyMatches.length === 0) {
            const { entry, promoted } = liveEmptyMatches[0];
            const parts: string[] = [];
            if (promoted.admissionLevel) parts.push(`准入定级 → ${promoted.admissionLevel}`);
            if (promoted.modelYear) parts.push(`补齐年款 → ${promoted.modelYear}`);
            return {
                kind: 'promote_upgrade',
                matchedFiles: [entry.info.fileName],
                reason: `初准/未定型活体转正升级（${parts.join('，')}）`,
                promotedSlots: promoted,
                productNameChanged: Boolean(cand.productNameNorm && cand.productNameNorm !== entry.identity.productNameNorm),
            };
        }

        // ④ 供应商无槽位回导（或混合缺槽位）
        const attachPool = [...candEmptyMatches, ...liveEmptyMatches.map(m => m.entry)];
        if (attachPool.length === 1) {
            const target = attachPool[0];
            const kept: string[] = [];
            if (target.identity.admissionLevel && !cand.admissionLevel) kept.push(`保留 ${target.identity.admissionLevel} 级`);
            if (target.identity.modelYear && !cand.modelYear) kept.push(`保留 ${target.identity.modelYear} 款`);
            return {
                kind: 'supplier_attach',
                matchedFiles: [target.info.fileName],
                reason: `同硬件唯一活体归属更新${kept.length ? `（${kept.join('、')}）` : ''}`,
                productNameChanged: Boolean(cand.productNameNorm && cand.productNameNorm !== target.identity.productNameNorm),
            };
        }
        if (attachPool.length > 1) {
            return {
                kind: 'multi_slot_attach',
                matchedFiles: attachPool.map(e => e.info.fileName),
                reason: `同硬件存在 ${attachPool.length} 个配置档位（不同等级/年款），请勾选要更新的活体`,
            };
        }

        // ③ 跨等级 / 跨年款开发（库里均有明确槽位且与导入冲突 → 确定独立新款车）
        if (slotConflictDetails.length > 0) {
            const uniqueDetails = Array.from(new Set(slotConflictDetails)).slice(0, 2).join('；');
            return {
                kind: 'distinct_new',
                matchedFiles: [],
                reason: `同硬件新配置档位独立入库（与既有活体${uniqueDetails}）`,
            };
        }
    }

    // 硬件维度残缺或近似 → 疑似归属确认
    if (partialHits.length > 0) {
        // 优先排出仅 1 个公告号命中或近似电量的候选
        const uniqueDetails = Array.from(new Set(partialHits.map(h => h.detail).filter(Boolean))).slice(0, 2).join('；');
        return {
            kind: 'suspect_partial',
            matchedFiles: partialHits.map(h => h.entry.info.fileName),
            reason: `疑似归属（${uniqueDetails || '身份核心维存在缺失'}，共 ${partialHits.length} 个候选）`,
        };
    }

    if (conflictReasons.length > 0) {
        const unique = Array.from(new Set(conflictReasons)).slice(0, 2).join('；');
        return {
            kind: 'distinct_new',
            matchedFiles: [],
            reason: `同公告号不同配置，按新款入库（${unique}）`,
        };
    }

    return {
        kind: 'distinct_new',
        matchedFiles: [],
        reason: '未命中现有活体，按全新车型入库',
    };
};

// ==================== 批量导入五分类入口 ====================

export type ImportVerdictV2 =
    | 'unchanged'       // 无变化（哈希命中，自动跳过）
    | 'updated'         // 命中活体待合并（含精确命中、初准转正、单活体无槽位归属；后续字段合并进一步细分安全增量/冲突）
    | 'new'             // 全新车型（含同硬件跨等级/跨年款新配置）
    | 'suspect';        // 疑似归属（缺维/近似/多等级待选/批内重复）

export interface ImportCandidateV2 {
    fileName: string;
    productName: string;
    params: VehicleParameter[];
    groupKey: string;
    variant?: string | null;
}

export interface ImportClassifyResultV2 {
    verdict: ImportVerdictV2;
    matchKind: MatchKind | 'batch_duplicate';
    identity: AssetIdentity;
    contentHash: string;
    matchedFiles: string[];
    reason: string;
    promotedSlots?: { admissionLevel?: string; modelYear?: string };
    productNameChanged?: boolean;
    suggestedVariant?: string | null;
}

/**
 * 批量分类（资产治理 2.0）：
 * 1. 仅对「活体资产」建索引（自动排除 deprecated / superseded）；
 * 2. 利用 Rust/TS 同源 contentHash 毫秒级直接标出「无变化」；
 * 3. 批内互查采用完整两段式身份键（不误杀同公告多电量/多电池/跨等级车型）。
 */
export const classifyImportCandidatesV2 = (
    candidates: ImportCandidateV2[],
    existingInfos: AssetFileInfo[],
    metaMap: AssetMetaMap = {},
    groupKeyOfInfo: (info: AssetFileInfo) => string,
    vocab: FacetVocab = DEFAULT_FACET_VOCAB,
    facetValues?: FacetValues,
): ImportClassifyResultV2[] => {
    // 严格只用活体资产建查重索引（历史、废弃、及文件名带【废弃】前缀的存量文件永不充当比对基准）
    const liveEntries: LiveAssetIndexEntry[] = existingInfos
        .filter(info => {
            const st = metaMap[info.fileName]?.status;
            return st !== 'deprecated' && st !== 'superseded' && !isDeprecatedAssetFileName(info.fileName);
        })
        .map(info => ({
            info,
            identity: buildAssetIdentityFromInfo(info, groupKeyOfInfo(info), vocab, facetValues),
        }));

    // 预建按公告号 / 车型组的倒排桶，大库 500×500 下避免全表 O(C×E)
    const byAnnounce = new Map<string, LiveAssetIndexEntry[]>();
    const byGroup = new Map<string, LiveAssetIndexEntry[]>();
    const byProductNorm = new Map<string, LiveAssetIndexEntry[]>();
    const pushBucket = (map: Map<string, LiveAssetIndexEntry[]>, key: string, item: LiveAssetIndexEntry) => {
        const list = map.get(key);
        if (list) list.push(item);
        else map.set(key, [item]);
    };
    for (const entry of liveEntries) {
        if (entry.identity.hasAnnounce) {
            for (const k of entry.identity.announceKeys) pushBucket(byAnnounce, k, entry);
        } else {
            pushBucket(byGroup, entry.identity.groupKey, entry);
        }
        if (entry.identity.productNameNorm) {
            pushBucket(byProductNorm, entry.identity.productNameNorm, entry);
        }
    }

    const infoByFile = new Map(liveEntries.map(e => [e.info.fileName, e.info] as const));
    const results: ImportClassifyResultV2[] = [];
    const seenBatchKeys = new Map<string, number>();

    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const raw = extractIdentityRawFromParams(c.params);
        const identity = buildAssetIdentity({
            fileName: c.fileName,
            productName: c.productName,
            groupKey: c.groupKey,
            announceNos: raw.announceNos,
            capacityRaw: raw.capacityRaw,
            batteryBrandRaw: raw.batteryBrandRaw,
            modelYearRaw: raw.modelYearRaw,
            admissionLevelRaw: raw.admissionLevelRaw,
            announcementBatchRaw: raw.announcementBatchRaw,
            variant: c.variant,
        }, vocab);
        const contentHash = computeParamsContentHash(c.params);

        // 召回相关候选桶（精确等价于全量扫描）
        const poolSet = new Set<LiveAssetIndexEntry>();
        if (identity.hasAnnounce) {
            for (const k of identity.announceKeys) {
                byAnnounce.get(k)?.forEach(e => poolSet.add(e));
            }
        } else {
            byGroup.get(identity.groupKey)?.forEach(e => poolSet.add(e));
        }
        if (identity.productNameNorm) {
            byProductNorm.get(identity.productNameNorm)?.forEach(e => poolSet.add(e));
        }

        const match = matchCandidateAgainstLive(identity, Array.from(poolSet));
        let verdict: ImportVerdictV2;
        if (match.kind === 'exact_match' || match.kind === 'promote_upgrade' || match.kind === 'supplier_attach') {
            const targetInfo = infoByFile.get(match.matchedFiles[0]);
            if (targetInfo?.contentHash && targetInfo.contentHash === contentHash && match.kind === 'exact_match') {
                verdict = 'unchanged';
            } else {
                verdict = 'updated';
            }
        } else if (match.kind === 'distinct_new' || match.kind === 'cross_batch_new') {
            verdict = 'new';
        } else {
            verdict = 'suspect';
        }

        let finalResult: ImportClassifyResultV2 = {
            verdict,
            matchKind: match.kind,
            identity,
            contentHash,
            matchedFiles: match.matchedFiles,
            reason: verdict === 'unchanged' ? '内容指纹与现有活体完全一致，自动跳过' : match.reason,
            promotedSlots: match.promotedSlots,
            productNameChanged: match.productNameChanged,
            suggestedVariant: match.suggestedVariant,
        };

        // 批内互查：仅当同一批次内两条候选的完整两段式身份键（含公告批次）完全一致时判批内重复
        const batchKey = identity.announcementBatch
            ? `${identity.fullKey}|B:${identity.announcementBatch}`
            : identity.fullKey;
        const firstIdx = seenBatchKeys.get(batchKey);
        if (firstIdx !== undefined) {
            finalResult = {
                ...finalResult,
                verdict: 'suspect',
                matchKind: 'batch_duplicate',
                reason: `与本次导入中的「${candidates[firstIdx].productName}」为同一配置车，需人工裁定`,
            };
        } else {
            seenBatchKeys.set(batchKey, i);
        }

        results.push(finalResult);
    }

    return results;
};
