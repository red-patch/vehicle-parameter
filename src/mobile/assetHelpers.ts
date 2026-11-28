import { formatParamValue } from './compareReport';
import type {
    MobileAssetMetaMap,
    MobileAssetParam,
    MobileAssetSummary,
    MobileFacetVocabEntry,
    MobileFacetsPayload,
    OfflineSnapshot,
} from './types';

export interface ResolvedMobileAsset {
    asset: MobileAssetSummary;
    displayName: string;
    isAliased: boolean;
    vehicleFamily: string | null;
    manufacturer: string | null;
    batteryBrand: string | null;
    capacityLabel: string | null;
    admissionLevel: string | null;
    modelYear: string | null;
    isKeyVehicle: boolean;
    completenessPct: number;
}

export interface SnapshotDiffRow {
    key: string;
    group: string;
    name: string;
    kind: 'added' | 'removed' | 'changed';
    before: string;
    after: string;
}

const norm = (s: string) => s.trim().toLowerCase();

function resolveByAlias(entries: MobileFacetVocabEntry[] | undefined, raw: string | null | undefined): string | null {
    const v = (raw ?? '').trim();
    if (!v) return null;
    if (!entries || entries.length === 0) return v;
    const target = norm(v);
    for (const entry of entries) {
        if (norm(entry.name) === target) return entry.name;
        if (entry.aliases?.some(a => norm(a) === target)) return entry.name;
    }
    return v;
}

function resolveStringVocab(list: string[] | undefined, raw: string | null | undefined): string | null {
    const v = (raw ?? '').trim();
    if (!v) return null;
    if (!list || list.length === 0) return v;
    const hit = list.find(item => norm(item) === norm(v));
    return hit ?? v;
}

function tagFallbackString(tags: string[], vocab: string[] | undefined): string | null {
    if (!tags.length || !vocab?.length) return null;
    for (const tag of tags) {
        const hit = vocab.find(v => norm(v) === norm(tag));
        if (hit) return hit;
    }
    return null;
}

function normalizeCapacityDisplay(overrideKwh: number | undefined, raw: string | null | undefined): string | null {
    if (typeof overrideKwh === 'number' && Number.isFinite(overrideKwh)) {
        return `${overrideKwh} kWh`;
    }
    const v = (raw ?? '').trim();
    if (!v) return null;
    const first = v.split(/[;；]/)[0].replace(/[（(][^）)]*[）)]/g, '').trim();
    if (!first) return null;
    if (/kwh/i.test(first)) return first;
    const n = Number.parseFloat(first);
    return Number.isFinite(n) ? `${n} kWh` : first;
}

function normalizeAdmissionLevel(raw: string | null | undefined): string | null {
    const v = (raw ?? '').trim();
    if (!v) return null;
    return /^VI$/i.test(v) ? 'Ⅳ' : v;
}

function extractShortYear(raw: string | null | undefined): string | null {
    const v = (raw ?? '').trim();
    if (!v) return null;
    const m = v.match(/(20\d{2})/);
    return m ? `${m[1]}款` : v;
}

/** 将桌面端资产治理 2.0 的别名 + 受控属性解析同步到手机只读端 */
export function resolveMobileAsset(
    asset: MobileAssetSummary,
    meta: MobileAssetMetaMap,
    tagsMap: Record<string, string[]>,
    facets: MobileFacetsPayload,
): ResolvedMobileAsset {
    const entry = meta[asset.fileName];
    const alias = entry?.alias?.trim() || '';
    const displayName = alias || asset.productName;
    const itemTags = tagsMap[asset.fileName] ?? [];
    const override = facets.values?.assetLevel?.[asset.fileName];
    const vocab = facets.vocab;

    const vehicleFamily =
        override?.vehicleFamily?.trim() ||
        resolveStringVocab(vocab?.vehicleFamily, asset.vehicleFamilyRaw) ||
        tagFallbackString(itemTags, vocab?.vehicleFamily) ||
        null;

    const manufacturer =
        override?.manufacturer?.trim() ||
        resolveByAlias(vocab?.manufacturer, asset.manufacturerRaw) ||
        null;

    const batteryBrand =
        override?.batteryBrand?.trim() ||
        resolveByAlias(vocab?.batteryBrand, asset.batteryBrandRaw) ||
        null;

    const capacityLabel = normalizeCapacityDisplay(override?.capacityKwh, asset.capacityRaw);
    const admissionLevel =
        override?.admissionLevel?.trim() ||
        normalizeAdmissionLevel(asset.admissionLevelRaw);

    const completenessPct =
        asset.totalParams > 0 ? Math.round((asset.filledParams / asset.totalParams) * 100) : 0;

    return {
        asset,
        displayName,
        isAliased: Boolean(alias && alias !== asset.productName),
        vehicleFamily,
        manufacturer,
        batteryBrand,
        capacityLabel,
        admissionLevel,
        modelYear: extractShortYear(asset.modelYearRaw),
        isKeyVehicle: itemTags.includes('关键车型'),
        completenessPct,
    };
}

/** 清理本地对比队列中已被桌面端迁移/归档且无离线快照的失效文件 */
export function pruneStaleCompareList(
    compareList: string[],
    assetsByFile: Map<string, MobileAssetSummary>,
    offlineSnapshots: Record<string, OfflineSnapshot>,
): string[] {
    if (assetsByFile.size === 0) return compareList;
    return compareList.filter(file => assetsByFile.has(file) || Boolean(offlineSnapshots[file]));
}

/** 将历史快照与当前活体做只读字段级对比（供手机端「版本历史」查看） */
export function diffParamsAgainstSnapshot(
    liveParams: MobileAssetParam[],
    snapshotParams: MobileAssetParam[],
): SnapshotDiffRow[] {
    const toMap = (list: MobileAssetParam[]) => {
        const map = new Map<string, { group: string; name: string; value: string }>();
        for (const p of list) {
            const name = (p.name || '').trim();
            if (!name) continue;
            const group = (p.group || '基本参数').trim() || '基本参数';
            const key = `${group}::${name}`;
            const val = formatParamValue(p.value);
            const existing = map.get(key);
            if (!existing || (!existing.value && val)) {
                map.set(key, { group, name, value: val });
            }
        }
        return map;
    };

    const liveMap = toMap(liveParams);
    const snapMap = toMap(snapshotParams);
    const allKeys = new Set([...snapMap.keys(), ...liveMap.keys()]);
    const rows: SnapshotDiffRow[] = [];

    for (const key of allKeys) {
        const prev = snapMap.get(key);
        const curr = liveMap.get(key);
        const before = prev?.value ?? '';
        const after = curr?.value ?? '';
        if (before === after) continue;
        const group = curr?.group ?? prev?.group ?? '基本参数';
        const name = curr?.name ?? prev?.name ?? key;
        const kind: SnapshotDiffRow['kind'] = !before ? 'added' : !after ? 'removed' : 'changed';
        rows.push({ key, group, name, kind, before, after });
    }

    return rows;
}

export function formatHistorySourceLabel(source: string): string {
    switch (source) {
        case 'batch-import': return '批量导入';
        case 'single-upgrade': return '升级导入';
        case 'data-purify': return '数据体检';
        case 'batch-field': return '批量维护';
        case 'rollback': return '版本回滚';
        case 'migration-v2': return '存量瘦身';
        case 'checkout': return '历史检出';
        default: return source || '版本更新';
    }
}

/**
 * 移动端对比表头 / 卡片紧凑车名：
 * - 若已设资产别名，直接使用别名；
 * - 否则剥离冗长法人后缀（新能源科技股份有限公司/有限公司等），让 1 行就能看清「车型 + 电池 + 电量 + 关键尾标」。
 */
export function compactMobileCompareLabel(rawName: string, isAliased?: boolean): string {
    const trimmed = rawName.trim();
    if (!trimmed) return '—';
    if (isAliased) return trimmed;
    return trimmed
        .replace(/新能源科技股份有限公司|动力电池科技股份有限公司|动力电池有限公司|新能源科技有限公司|科技股份有限公司|汽车股份有限公司|股份有限公司|科技有限公司|汽车有限公司|有限公司/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

export interface DisambiguateLabelInput {
    fileName: string;
    displayName: string;
    isAliased?: boolean;
    resolved?: ResolvedMobileAsset;
    filledCount?: number;
}

function extractLeadModel(name: string): string {
    const tokens = name.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return '—';
    const first = tokens[0];
    const second = tokens[1];
    // 保留紧跟的短版型词（如 小竹T5 PRO / 星享V6E PLUS），排除纯数字电量或长厂商名
    if (second && /^[A-Za-z][A-Za-z0-9-]{0,5}$/.test(second) && !/^[ⅠⅡⅢⅣ]+$/.test(second)) {
        return `${first} ${second}`;
    }
    return first;
}

function shortenCode(code: string, prefix = ''): string {
    const clean = code.replace(/^[（(]|[）)]$/g, '').trim();
    if (clean.length <= 8) return clean;
    const head = prefix || (clean.startsWith('ZR') ? 'ZR' : '');
    const tail = clean.slice(-4);
    return head ? `${head}…${tail}` : `…${clean.slice(-5)}`;
}

function extractZrFromText(text: string): string | null {
    const m = text.match(/\b(ZR\d{6,})\b/i);
    return m ? m[1].toUpperCase() : null;
}

/**
 * 移动端对比组内差异化短标签：
 * - 单一车型（如组内只有一台 E6）直接显示核心车型名（如 `E6`）；
 * - 同车型多配置（如两台 V8E 宁德时代…）自动剥离相同前缀，只拼接真正区分它们的维度
 *  （电量 / 电池品牌 / 准入等级 / 年款 / 版型 / 公告号尾码 / 准入编号尾码），
 *   确保 1 行窄表头里每台车一眼可辨。
 */
export function buildMobileDisambiguatedLabels(items: DisambiguateLabelInput[]): string[] {
    if (items.length === 0) return [];

    const prepared = items.map((item) => {
        const compacted = compactMobileCompareLabel(item.displayName, item.isAliased);
        const lead = item.isAliased ? compacted : extractLeadModel(compacted);
        const r = item.resolved;
        const asset = r?.asset;
        const zr = asset?.admissionNos?.[0]?.trim() || extractZrFromText(item.displayName) || extractZrFromText(item.fileName) || '';
        const cap = (r?.capacityLabel ?? '').replace(/\s*kwh$/i, '').trim();
        const bat = r?.batteryBrand ? compactMobileCompareLabel(r.batteryBrand, false) : '';
        const level = r?.admissionLevel ? `${r.admissionLevel}级` : '';
        const year = r?.modelYear ?? '';
        const variant = asset?.variant?.trim() ?? '';
        const announce = asset?.announceNos?.[0]?.trim() ?? '';
        const tokens = compacted.split(/\s+/).filter(Boolean).slice(1);
        return { item, compacted, lead, cap, bat, level, year, variant, announce, zr, tokens };
    });

    // 按主车型分组（忽略大小写）
    const groups = new Map<string, number[]>();
    prepared.forEach((p, idx) => {
        const key = p.lead.toLowerCase();
        const arr = groups.get(key);
        if (arr) arr.push(idx);
        else groups.set(key, [idx]);
    });

    const result = new Array<string>(items.length);

    for (const indices of groups.values()) {
        if (indices.length === 1) {
            const idx = indices[0];
            result[idx] = prepared[idx].lead;
            continue;
        }

        // 同车型多台：按优先级找出在组内取值确有差异的区分维度
        const groupItems = indices.map((i) => prepared[i]);
        const dimGetters: Array<(p: (typeof prepared)[number]) => string> = [
            (p) => (p.cap ? `${p.cap}度` : ''),
            (p) => p.bat,
            (p) => p.level,
            (p) => p.year,
            (p) => p.variant,
            (p) => (p.announce ? shortenCode(p.announce) : ''),
            (p) => (p.zr ? shortenCode(p.zr, 'ZR') : ''),
        ];

        const activeDims: Array<(p: (typeof prepared)[number]) => string> = [];
        for (const getter of dimGetters) {
            const vals = groupItems.map(getter);
            const nonEmpty = vals.filter(Boolean);
            if (nonEmpty.length > 0 && new Set(vals).size > 1) {
                activeDims.push(getter);
                // 已足够唯一区分组内全部车型则提前收手，保持标签尽量短
                const signatures = groupItems.map((p) => activeDims.map((fn) => fn(p)).join('|'));
                if (new Set(signatures).size === groupItems.length) break;
            }
        }

        // 若结构化字段未完全分开，再尝试提取名称里的独有尾词
        const rawLabels = groupItems.map((p) => {
            const parts = activeDims.map((fn) => fn(p)).filter(Boolean);
            if (parts.length > 0) return `${p.lead} · ${parts.join(' · ')}`;
            return '';
        });

        if (new Set(rawLabels).size < groupItems.length || rawLabels.some((l) => !l)) {
            const tokenFreq = new Map<string, number>();
            for (const p of groupItems) {
                for (const t of new Set(p.tokens)) {
                    tokenFreq.set(t, (tokenFreq.get(t) ?? 0) + 1);
                }
            }
            groupItems.forEach((p, localIdx) => {
                if (rawLabels[localIdx] && rawLabels.filter((x) => x === rawLabels[localIdx]).length === 1) {
                    return;
                }
                const uniqueTokens = p.tokens
                    .filter((t) => (tokenFreq.get(t) ?? 0) < groupItems.length)
                    .map((t) => shortenCode(t));
                if (uniqueTokens.length > 0) {
                    rawLabels[localIdx] = `${p.lead} · ${uniqueTokens.slice(-2).join(' ')}`;
                } else if (typeof p.item.filledCount === 'number') {
                    rawLabels[localIdx] = `${p.lead} · ${p.item.filledCount}项`;
                } else {
                    rawLabels[localIdx] = `${p.lead} #${localIdx + 1}`;
                }
            });
        }

        // 最终兜底：若仍重名（两份内容与元信息完全相同的副本），附加顺序号
        const seenFinal = new Map<string, number>();
        indices.forEach((origIdx, localIdx) => {
            const base = rawLabels[localIdx] || prepared[origIdx].lead;
            const count = seenFinal.get(base) ?? 0;
            seenFinal.set(base, count + 1);
            result[origIdx] = count > 0 ? `${base} (${count + 1})` : base;
        });
    }

    return result;
}
