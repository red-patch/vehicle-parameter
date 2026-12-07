import type { AssetFileInfo, AssetGovernanceMeta, AssetMetaMap } from '../../../src/utils/assetManager';
import {
    resolveAssetFacets,
    type FacetValues,
    type FacetVocab,
    type ResolvedFacets,
} from '../../../src/utils/assetFacetsPure';
import { resolveAssetDisplayName, getOwnAlias } from '../../../src/utils/assetAlias';
import {
    DEFAULT_BRAND_NAMES,
    KEY_VEHICLE_TAG,
    deriveCarIdentityKey,
    extractBrandNames,
    resolveVehicleGroupKey,
} from '../../../src/utils/assetGovernance';
import { normalizeAnnounceNo } from '../../../src/utils/announcementPure';
import type { VpwDataProvider } from '../provider/types';

export interface EnrichedAsset {
    info: AssetFileInfo;
    meta: AssetGovernanceMeta;
    groupKey: string;
    identityKey: string;
    displayName: string;
    ownAlias: string | null;
    facets: ResolvedFacets;
    tags: string[];
    isKeyVehicle: boolean;
    status: 'active' | 'superseded' | 'deprecated';
    completenessPct: number;
}

export interface VehicleIndexSnapshot {
    assets: EnrichedAsset[];
    vocab: FacetVocab;
    values: FacetValues;
    metaMap: AssetMetaMap;
    tagsMap: Record<string, string[]>;
    brandNames: string[];
}

export interface VehicleSummaryView {
    fileName: string;
    displayName: string;
    productName: string;
    alias: string | null;
    status: 'active' | 'superseded' | 'deprecated';
    isKeyVehicle: boolean;
    vehicleFamily: string | null;
    manufacturer: string | null;
    batteryBrand: string | null;
    capacityKwh: number | null;
    admissionLevel: string | null;
    announceNos: string[];
    modelYear: string | null;
    variant: string | null;
    approvalStatus: string | null;
    hasAdmissionInfo: boolean;
    tags: string[];
    totalParams: number;
    filledParams: number;
    completenessPct: number;
    revisionCount: number;
    updatedAt: string | null;
}

export function toVehicleSummaryView(a: EnrichedAsset): VehicleSummaryView {
    return {
        fileName: a.info.fileName,
        displayName: a.displayName,
        productName: a.info.productName,
        alias: a.ownAlias,
        status: a.status,
        isKeyVehicle: a.isKeyVehicle,
        vehicleFamily: a.facets.vehicleFamily,
        manufacturer: a.facets.manufacturer,
        batteryBrand: a.facets.batteryBrand,
        capacityKwh: a.facets.capacityKwh,
        admissionLevel: a.facets.admissionLevel,
        announceNos: a.facets.announceNos,
        modelYear: a.info.modelYearRaw ?? null,
        variant: a.info.variant ?? null,
        approvalStatus: a.info.approvalStatus,
        hasAdmissionInfo: a.info.hasAdmissionInfo,
        tags: a.tags,
        totalParams: a.info.totalParams,
        filledParams: a.info.filledParams,
        completenessPct: a.completenessPct,
        revisionCount: a.info.revisionCount ?? 1,
        updatedAt: a.info.updatedAt,
    };
}

export async function loadVehicleIndex(provider: VpwDataProvider): Promise<VehicleIndexSnapshot> {
    const [infos, facetsPayload, metaMap, tagsPayload] = await Promise.all([
        provider.listAssets(),
        provider.getFacets(),
        provider.getMeta(),
        provider.getTags(),
    ]);

    const { vocab, values } = facetsPayload;
    const tagsMap = tagsPayload.tags;
    const tagGroupsRaw = (tagsPayload.tagGroups as { groups?: Array<{ id: string; name: string; tags: string[] }> } | null)?.groups;
    const brandNames = Array.isArray(tagGroupsRaw) ? extractBrandNames(tagGroupsRaw) : DEFAULT_BRAND_NAMES;

    const intermediate = infos.map(info => {
        const meta = metaMap[info.fileName] || {};
        const groupKey = resolveVehicleGroupKey(info, meta, brandNames);
        const tags = tagsMap[info.fileName] ?? [];
        const facets = resolveAssetFacets({
            fileName: info.fileName,
            groupKey,
            info,
            tags,
            values,
            vocab,
        });
        const identityKey = deriveCarIdentityKey(info, facets.announceNos, groupKey, vocab, values);
        const rawStatus = meta.status;
        const status: EnrichedAsset['status'] = rawStatus === 'deprecated'
            ? 'deprecated'
            : rawStatus === 'superseded'
                ? 'superseded'
                : 'active';
        return { info, meta, groupKey, tags, facets, identityKey, status };
    });

    // 同身份键按 updatedAt 最新在前排序，供别名继承使用
    const siblingsByIdentity = new Map<string, string[]>();
    const sortedForSiblings = [...intermediate].sort((a, b) => {
        const ta = a.info.updatedAt ? Date.parse(a.info.updatedAt) : 0;
        const tb = b.info.updatedAt ? Date.parse(b.info.updatedAt) : 0;
        return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });
    for (const item of sortedForSiblings) {
        const list = siblingsByIdentity.get(item.identityKey) ?? [];
        list.push(item.info.fileName);
        siblingsByIdentity.set(item.identityKey, list);
    }
    const identityByFile = new Map(intermediate.map(i => [i.info.fileName, i.identityKey]));

    const assets: EnrichedAsset[] = intermediate.map(item => {
        const displayName = resolveAssetDisplayName(
            { fileName: item.info.fileName, productName: item.info.productName },
            {
                metaMap,
                identityKeyOf: fn => identityByFile.get(fn) ?? null,
                siblingsOf: key => siblingsByIdentity.get(key) ?? [],
            },
        );
        const completenessPct = item.info.totalParams > 0
            ? Math.round((item.info.filledParams / item.info.totalParams) * 100)
            : 0;
        return {
            info: item.info,
            meta: item.meta,
            groupKey: item.groupKey,
            identityKey: item.identityKey,
            displayName,
            ownAlias: getOwnAlias(item.info.fileName, metaMap),
            facets: item.facets,
            tags: item.tags,
            isKeyVehicle: item.tags.includes(KEY_VEHICLE_TAG),
            status: item.status,
            completenessPct,
        };
    });

    return { assets, vocab, values, metaMap, tagsMap, brandNames };
}

export type ResolveVehicleResult =
    | { ok: true; asset: EnrichedAsset }
    | { ok: false; error: string; candidates: VehicleSummaryView[] };

/**
 * 智能定位单台车型（不静默猜多选一）：
 * 1. 精确文件名（含/不含 .json）
 * 2. 精确别名 / 显示名 / productName（优先活跃活体）
 * 3. 精确公告号（若唯一命中）
 * 4. 唯一子串命中
 * 存在多候选时返回 candidates 列表让调用方明确选择。
 */
export function resolveVehicleRef(ref: string, assets: EnrichedAsset[]): ResolveVehicleResult {
    const q = ref.trim();
    if (!q) {
        return { ok: false, error: '车型引用不能为空', candidates: [] };
    }
    const qLower = q.toLowerCase();
    const withJson = qLower.endsWith('.json') ? qLower : `${qLower}.json`;

    const exactFile = assets.find(a => a.info.fileName.toLowerCase() === withJson || a.info.fileName.toLowerCase() === qLower);
    if (exactFile) return { ok: true, asset: exactFile };

    const pickUniqueOrAmbiguous = (hits: EnrichedAsset[], label: string): ResolveVehicleResult | null => {
        if (hits.length === 0) return null;
        if (hits.length === 1) return { ok: true, asset: hits[0] };
        const activeHits = hits.filter(h => h.status === 'active');
        if (activeHits.length === 1) return { ok: true, asset: activeHits[0] };
        return {
            ok: false,
            error: `「${q}」命中多台车型（${label}），请传精确 fileName 消歧`,
            candidates: (activeHits.length > 0 ? activeHits : hits).slice(0, 10).map(toVehicleSummaryView),
        };
    };

    const aliasHits = assets.filter(a => a.ownAlias && a.ownAlias.toLowerCase() === qLower);
    const rAlias = pickUniqueOrAmbiguous(aliasHits, '别名');
    if (rAlias) return rAlias;

    const displayHits = assets.filter(a => a.displayName.toLowerCase() === qLower);
    const rDisplay = pickUniqueOrAmbiguous(displayHits, '显示名');
    if (rDisplay) return rDisplay;

    const productHits = assets.filter(a => a.info.productName.toLowerCase() === qLower);
    const rProduct = pickUniqueOrAmbiguous(productHits, '产品名');
    if (rProduct) return rProduct;

    const qAnn = normalizeAnnounceNo(q);
    const annHits = assets.filter(a => a.facets.announceNos.some(no => normalizeAnnounceNo(no) === qAnn));
    const rAnn = pickUniqueOrAmbiguous(annHits, '公告号');
    if (rAnn) return rAnn;

    const subHits = assets.filter(a =>
        a.displayName.toLowerCase().includes(qLower)
        || a.info.productName.toLowerCase().includes(qLower)
        || a.info.fileName.toLowerCase().includes(qLower),
    );
    const rSub = pickUniqueOrAmbiguous(subHits, '关键词');
    if (rSub) return rSub;

    return {
        ok: false,
        error: `未找到匹配「${q}」的车型资产`,
        candidates: [],
    };
}
