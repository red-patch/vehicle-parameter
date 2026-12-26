import { exists, readTextFile, remove } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import type { VehicleParameter } from '../types';
import {
    batchArchiveAssetFiles,
    invalidateAssetScanCache,
    loadAssetFile,
    loadAssetMeta,
    loadAssetTags,
    saveAssetMeta,
    saveAssetTags,
    type AssetFileInfo,
    type AssetMetaMap,
} from './assetManager';
import {
    DEFAULT_FACET_VOCAB,
    loadFacetValues,
    loadFacetVocab,
    resolveByAlias,
    saveFacetValues,
    type AssetFacetOverride,
    type FacetValues,
    type FacetVocab,
} from './assetFacets';
import { DEFAULT_BRAND_NAMES, KEY_VEHICLE_TAG, resolveVehicleGroupKey } from './assetGovernance';
import {
    areCapacitiesNear,
    buildAssetIdentityFromInfo,
    detectModelNameConflict,
    isDeprecatedAssetFileName,
    type AssetIdentity,
} from './assetIdentity';
import {
    createSnapshotId,
    loadHistoryIndex,
    saveHistoryIndex,
    writeRawHistorySnapshot,
    type HistorySnapshotEntry,
} from './assetHistory';
import { buildFieldMergePlan, findCoreHardwareConflicts, mergeComplementaryFields } from './assetMerge';
import { commitSingleAsset } from './assetCommit';
import { ASSET_SOURCE_TAGS } from './assetSourceTags';
import { getAssetTagGroupsSync, saveCustomAssetTagGroups } from './assetTagGroups';

// ============================================================
// 资产治理 2.0：存量资产「一次性瘦身治理向导」（完整版）
//
// 见 docs/plans/2026-11-22-asset-governance-v2-design.md §7
//
// 四个安全可预览维度：
// 1. 确定同车归并组（同硬件 + 兼容槽位，含 superseded & 未收敛多活跃 & 初准转正）
//    → 抢救旧版标签/别名/组名/受控属性覆盖 + 互补字段补全 + 旧版移入 _history/
// 2. 驳回件 & 已废弃件 → 一键批量移入 _archive/
// 3. 真实疑似重复簇（排除合法多配置/跨等级/跨年款与废弃件）→ 清单化供逐组裁定
// 4. 冗余客观属性旧标签（厂商/族群/等级）& 退役系统来源标签 → 收编受控属性并清洗
// ============================================================

export interface MergeClusterPlan {
    id: string;
    identityLabel: string;
    winner: AssetFileInfo;
    siblings: AssetFileInfo[];
    /** 将从旧版抢救合并到活体上的标签（去重后新增部分） */
    rescuedTags: string[];
    /** 若活体无别名而旧版有，将抢救的别名 */
    rescuedAlias: string | null;
    /** 若活体无 groupName 而旧版有，将抢救的组名 */
    rescuedGroupName: string | null;
    /** 将从旧版抢救的受控属性覆盖维度名 */
    rescuedFacetDims: string[];
    reason: string;
}

export interface SuspectClusterPlan {
    id: string;
    label: string;
    reason: string;
    files: AssetFileInfo[];
    suggestedWinner: string;
}

export interface LegacyTagCleanupPlan {
    /** 将收编进 _facet_values.json 后从标签移除的冗余标签列表 */
    redundantTags: string[];
    /** 受影响的活体资产数 */
    affectedAssets: number;
    /** 涉及的旧标签组 ID（如 manufacturer / vehicleFamily / admissionLevel） */
    legacyGroupIds: string[];
}

export interface StockMigrationPlan {
    totalFiles: number;
    /** 执行全部默认勾选后的预计剩余活体数 */
    projectedLiveCount: number;
    mergeClusters: MergeClusterPlan[];
    archiveCandidates: Array<{
        info: AssetFileInfo;
        reason: 'deprecated' | 'rejected';
    }>;
    suspectClusters: SuspectClusterPlan[];
    legacyTagCleanup: LegacyTagCleanupPlan;
}

const timeOf = (iso: string | null | undefined): number => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(t) ? 0 : t;
};

/** 确定性选主：活跃优先于 superseded → 有准入等级优先于初准空 → updatedAt 最新 → 有效参数最多 → 文件名字典序 */
const pickClusterWinner = (
    members: Array<{ info: AssetFileInfo; identity: AssetIdentity }>,
    metaMap: AssetMetaMap,
): { info: AssetFileInfo; identity: AssetIdentity } => {
    return [...members].sort((a, b) => {
        const aSup = metaMap[a.info.fileName]?.status === 'superseded' ? 1 : 0;
        const bSup = metaMap[b.info.fileName]?.status === 'superseded' ? 1 : 0;
        if (aSup !== bSup) return aSup - bSup;

        const aHasLevel = a.identity.admissionLevel ? 0 : 1;
        const bHasLevel = b.identity.admissionLevel ? 0 : 1;
        if (aHasLevel !== bHasLevel) return aHasLevel - bHasLevel;

        const td = timeOf(b.info.updatedAt) - timeOf(a.info.updatedAt);
        if (td !== 0) return td;
        if (a.info.filledParams !== b.info.filledParams) return b.info.filledParams - a.info.filledParams;
        return a.info.fileName.localeCompare(b.info.fileName);
    })[0];
};

const formatIdentityLabel = (id: AssetIdentity, fallbackName: string): string => {
    const parts: string[] = [];
    if (id.primaryAnnounceKey) parts.push(id.primaryAnnounceKey);
    else parts.push(id.groupKey);
    if (id.announcementBatch) parts.push(`${id.announcementBatch}批`);
    if (id.modelYear) parts.push(`${id.modelYear}款`);
    if (id.capacityKwh !== null) parts.push(`${id.capacityKwh}kWh`);
    if (id.batteryBrand) parts.push(id.batteryBrand.slice(0, 8));
    if (id.admissionLevel) parts.push(`${id.admissionLevel}级`);
    return parts.length > 0 ? parts.join(' · ') : fallbackName;
};

/** 存量归并聚簇键：将公告批次纳入键，确保跨公告批次永不自动归并（与批量导入 100% 同源） */
const migrationClusterKey = (id: AssetIdentity): string =>
    id.announcementBatch ? `${id.fullKey}|B:${id.announcementBatch}` : id.fullKey;

const areBatchesDistinct = (a: AssetIdentity, b: AssetIdentity): boolean =>
    Boolean(a.announcementBatch && b.announcementBatch && a.announcementBatch !== b.announcementBatch);

/** 退役的系统来源标签集合 */
const RETIRED_SOURCE_TAG_SET = new Set<string>(Object.values(ASSET_SOURCE_TAGS));

/**
 * 全库扫描预演（纯函数，零 IO）：生成完整版存量瘦身迁移方案。
 * 可选传入 paramsByFile 以在 L2 归并前拦截「同公告同批次但核心硬件冲突」的候选组。
 */
export const buildStockMigrationPlan = (
    infos: AssetFileInfo[],
    metaMap: AssetMetaMap,
    tagsMap: Record<string, string[]>,
    facetVocab: FacetVocab = DEFAULT_FACET_VOCAB,
    facetValues: FacetValues = { groupLevel: {}, assetLevel: {} },
    brandNames: string[] = DEFAULT_BRAND_NAMES,
    paramsByFile?: Record<string, VehicleParameter[]>,
): StockMigrationPlan => {
    const archiveCandidates: StockMigrationPlan['archiveCandidates'] = [];
    const archiveSet = new Set<string>();

    // 1. 废弃件（含【废弃】前缀文件名）& 驳回件 → 批量归档候选
    for (const info of infos) {
        if (metaMap[info.fileName]?.status === 'deprecated' || isDeprecatedAssetFileName(info.fileName)) {
            archiveCandidates.push({ info, reason: 'deprecated' });
            archiveSet.add(info.fileName);
        } else if (info.approvalStatus === '驳回') {
            archiveCandidates.push({ info, reason: 'rejected' });
            archiveSet.add(info.fileName);
        }
    }

    // 2. 其余文件按新两段式身份键（含公告批次）归组
    const nonArchived = infos.filter(i => !archiveSet.has(i.fileName));
    const entries = nonArchived.map(info => {
        const groupKey = resolveVehicleGroupKey(info, metaMap[info.fileName], brandNames);
        const identity = buildAssetIdentityFromInfo(info, groupKey, facetVocab, facetValues);
        return { info, identity, groupKey };
    });

    // 先按精确 fullKey + announcementBatch 聚簇（跨批次绝不归并）
    const byFullKey = new Map<string, typeof entries>();
    for (const entry of entries) {
        const cKey = migrationClusterKey(entry.identity);
        const bucket = byFullKey.get(cKey);
        if (bucket) bucket.push(entry);
        else byFullKey.set(cKey, [entry]);
    }

    // 检查「初准转正」：同 baseKey + 同批次下若存在「无等级空槽位簇」且恰有 1 个带等级簇，并入同车归并
    const byBaseKey = new Map<string, string[]>();
    for (const [clusterKey, members] of byFullKey.entries()) {
        const id = members[0].identity;
        const base = id.announcementBatch ? `${id.baseKey}|B:${id.announcementBatch}` : id.baseKey;
        const list = byBaseKey.get(base);
        if (list) list.push(clusterKey);
        else byBaseKey.set(base, [clusterKey]);
    }

    for (const [, fullKeys] of byBaseKey.entries()) {
        if (fullKeys.length !== 2) continue;
        const kA = fullKeys[0];
        const kB = fullKeys[1];
        const mA = byFullKey.get(kA);
        const mB = byFullKey.get(kB);
        if (!mA || !mB) continue;
        const idA = mA[0].identity;
        const idB = mB[0].identity;
        // 仅当硬件核心维完整（无缺失）且恰好一方槽位全空、另一方有明确等级/年款时合并为初准转正
        if (idA.missingCoreDims.length > 0 || idB.missingCoreDims.length > 0) continue;
        const aEmpty = !idA.admissionLevel && !idA.modelYear && !idA.variant;
        const bEmpty = !idB.admissionLevel && !idB.modelYear && !idB.variant;
        if (aEmpty !== bEmpty) {
            const targetKey = aEmpty ? kB : kA;
            const emptyKey = aEmpty ? kA : kB;
            byFullKey.set(targetKey, [...(byFullKey.get(targetKey) || []), ...(byFullKey.get(emptyKey) || [])]);
            byFullKey.delete(emptyKey);
        }
    }

    const mergeClusters: MergeClusterPlan[] = [];
    const clusterSuspects: SuspectClusterPlan[] = [];
    const mergedFileSet = new Set<string>();

    for (const [fullKey, members] of byFullKey.entries()) {
        if (members.length < 2) continue;
        const winnerEntry = pickClusterWinner(members, metaMap);
        const rawSiblings = members.filter(m => m.info.fileName !== winnerEntry.info.fileName);
        if (rawSiblings.length === 0) continue;

        const winnerName = winnerEntry.info.fileName;
        const winnerParams = paramsByFile?.[winnerName];
        const safeSiblings: AssetFileInfo[] = [];
        const nameConflictFiles: AssetFileInfo[] = [];
        const nameConflictReasons = new Set<string>();
        const coreConflictFiles: AssetFileInfo[] = [];
        const coreConflictFields = new Set<string>();

        for (const sibEntry of rawSiblings) {
            const nameConflict = detectModelNameConflict(
                sibEntry.identity.productNameNorm,
                winnerEntry.identity.productNameNorm,
            );
            if (nameConflict) {
                nameConflictFiles.push(sibEntry.info);
                nameConflictReasons.add(nameConflict);
                continue;
            }
            const sibParams = paramsByFile?.[sibEntry.info.fileName];
            if (winnerParams && sibParams) {
                const fieldPlan = buildFieldMergePlan(winnerParams, sibParams);
                const coreConflicts = findCoreHardwareConflicts(fieldPlan);
                if (coreConflicts.length > 0) {
                    coreConflictFiles.push(sibEntry.info);
                    coreConflicts.forEach(f => coreConflictFields.add(f));
                    continue;
                }
            }
            safeSiblings.push(sibEntry.info);
        }

        const label = formatIdentityLabel(winnerEntry.identity, winnerEntry.info.productName);
        if (nameConflictFiles.length > 0) {
            clusterSuspects.push({
                id: `suspect:name:${fullKey}`,
                label,
                reason: `同公告号但${Array.from(nameConflictReasons).slice(0, 2).join('、')}，请人工裁定`,
                files: [winnerEntry.info, ...nameConflictFiles].sort((a, b) => a.fileName.localeCompare(b.fileName)),
                suggestedWinner: winnerName,
            });
        }
        if (coreConflictFiles.length > 0) {
            const fieldsSample = Array.from(coreConflictFields).slice(0, 3).join('、');
            clusterSuspects.push({
                id: `suspect:core:${fullKey}`,
                label,
                reason: `同公告同批次存在核心硬件冲突（${fieldsSample}${coreConflictFields.size > 3 ? '等' : ''}），禁止自动合并`,
                files: [winnerEntry.info, ...coreConflictFiles].sort((a, b) => a.fileName.localeCompare(b.fileName)),
                suggestedWinner: winnerName,
            });
        }

        if (safeSiblings.length === 0) continue;

        const winnerTags = new Set(tagsMap[winnerName] || []);
        const rescuedTagsSet = new Set<string>();
        let rescuedAlias: string | null = null;
        let rescuedGroupName: string | null = null;
        const winnerMeta = metaMap[winnerName] || {};
        const winnerFacet = facetValues.assetLevel[winnerName] || {};
        const rescuedFacetDimSet = new Set<string>();

        for (const sib of safeSiblings) {
            (tagsMap[sib.fileName] || []).forEach(t => {
                if (!winnerTags.has(t) && !RETIRED_SOURCE_TAG_SET.has(t)) rescuedTagsSet.add(t);
            });
            const sm = metaMap[sib.fileName];
            if (!winnerMeta.alias && !rescuedAlias && sm?.alias) rescuedAlias = sm.alias;
            if (!winnerMeta.groupName && !rescuedGroupName && sm?.groupName) rescuedGroupName = sm.groupName;
            const sf = facetValues.assetLevel[sib.fileName];
            if (sf) {
                (['manufacturer', 'batteryBrand', 'capacityKwh', 'admissionLevel', 'announceNos'] as const).forEach(dim => {
                    if (winnerFacet[dim] === undefined && sf[dim] !== undefined) rescuedFacetDimSet.add(dim);
                });
            }
        }

        const hasSuperseded = safeSiblings.some(s => metaMap[s.fileName]?.status === 'superseded');
        const hasPromote = members.some(m => !m.identity.admissionLevel) && Boolean(winnerEntry.identity.admissionLevel);
        const reasonParts: string[] = [];
        if (hasSuperseded) reasonParts.push('含已标历史版本');
        if (hasPromote) reasonParts.push(`含初准转正（→ ${winnerEntry.identity.admissionLevel}级）`);
        if (reasonParts.length === 0) reasonParts.push('同配置多活跃版本未收敛');

        mergeClusters.push({
            id: fullKey,
            identityLabel: label,
            winner: winnerEntry.info,
            siblings: safeSiblings,
            rescuedTags: Array.from(rescuedTagsSet),
            rescuedAlias,
            rescuedGroupName,
            rescuedFacetDims: Array.from(rescuedFacetDimSet),
            reason: reasonParts.join('、'),
        });
        safeSiblings.forEach(s => mergedFileSet.add(s.fileName));
    }
    mergeClusters.sort((a, b) => b.siblings.length - a.siblings.length || a.identityLabel.localeCompare(b.identityLabel));

    // 3. 真实疑似重复簇：对归并后的剩余活体代表，检查「同公告号同批次但缺电量/缺电池/电量近似」
    const survivingReps = entries.filter(e => !mergedFileSet.has(e.info.fileName));
    const byAnnounce = new Map<string, typeof survivingReps>();
    for (const rep of survivingReps) {
        if (!rep.identity.primaryAnnounceKey) continue;
        const k = rep.identity.primaryAnnounceKey;
        const list = byAnnounce.get(k);
        if (list) list.push(rep);
        else byAnnounce.set(k, [rep]);
    }

    const suspectClusters: SuspectClusterPlan[] = [...clusterSuspects];
    for (const [announceNo, reps] of byAnnounce.entries()) {
        if (reps.length < 2) continue;
        // 仅检出彼此间存在「缺核心维」或「电量近似」的配对，排除合法多电量/多电池/跨等级/跨年款/跨批次
        const suspectFiles = new Map<string, typeof reps[number]>();
        const reasons = new Set<string>();
        for (let i = 0; i < reps.length; i++) {
            for (let j = i + 1; j < reps.length; j++) {
                const a = reps[i].identity;
                const b = reps[j].identity;
                // 若双方都有明确且不同的批次/等级/年款/电池品牌/明显不同电量 → 合法不同车，绝不判疑似
                if (areBatchesDistinct(a, b)) continue;
                if (a.admissionLevel && b.admissionLevel && a.admissionLevel !== b.admissionLevel) continue;
                if (a.modelYear && b.modelYear && a.modelYear !== b.modelYear) continue;
                if (a.batteryBrand && b.batteryBrand && !a.batteryBrandUnmapped && !b.batteryBrandUnmapped && a.batteryBrand !== b.batteryBrand) continue;
                if (a.capacityKwh !== null && b.capacityKwh !== null && !areCapacitiesNear(a.capacityKwh, b.capacityKwh) && Math.abs(a.capacityKwh - b.capacityKwh) > 0.6) continue;

                const pairReasons: string[] = [];
                if (a.capacityKwh === null || b.capacityKwh === null) pairReasons.push('缺少电量');
                else if (areCapacitiesNear(a.capacityKwh, b.capacityKwh)) pairReasons.push(`电量近似（${a.capacityKwh} vs ${b.capacityKwh}）`);
                if (!a.batteryBrand || !b.batteryBrand) pairReasons.push('缺少电池品牌');
                else if (a.batteryBrand !== b.batteryBrand && (a.batteryBrandUnmapped || b.batteryBrandUnmapped)) pairReasons.push('电池品牌未归一');

                if (pairReasons.length > 0) {
                    suspectFiles.set(reps[i].info.fileName, reps[i]);
                    suspectFiles.set(reps[j].info.fileName, reps[j]);
                    pairReasons.forEach(r => reasons.add(r));
                }
            }
        }
        if (suspectFiles.size >= 2) {
            const members = Array.from(suspectFiles.values());
            const winner = pickClusterWinner(members, metaMap);
            suspectClusters.push({
                id: `suspect:${announceNo}`,
                label: announceNo,
                reason: Array.from(reasons).join('、'),
                files: members.map(m => m.info).sort((a, b) => a.fileName.localeCompare(b.fileName)),
                suggestedWinner: winner.info.fileName,
            });
        }
    }

    // 4. 冗余客观属性旧标签 & 退役系统来源标签统计
    const redundantTagSet = new Set<string>();
    const affectedTagAssets = new Set<string>();
    const isObjectiveTag = (tag: string): boolean =>
        RETIRED_SOURCE_TAG_SET.has(tag)
        || Boolean(resolveByAlias(facetVocab.manufacturer, tag))
        || Boolean(resolveByAlias(facetVocab.batteryBrand, tag))
        || facetVocab.vehicleFamily.includes(tag)
        || facetVocab.admissionLevel.includes(tag);

    for (const [fileName, fileTags] of Object.entries(tagsMap)) {
        if (archiveSet.has(fileName) || mergedFileSet.has(fileName)) continue;
        for (const tag of fileTags) {
            if (tag === KEY_VEHICLE_TAG) continue;
            if (isObjectiveTag(tag)) {
                redundantTagSet.add(tag);
                affectedTagAssets.add(fileName);
            }
        }
    }
    const legacyGroupIds = getAssetTagGroupsSync().groups
        .filter(g => g.id === 'vendor' || g.id === 'manufacturer' || g.id === 'vehicleFamily' || g.id === 'admissionLevel'
            || g.name === '厂商' || g.name === '车型族群' || g.name === '准入等级')
        .map(g => g.id);

    const projectedLiveCount = Math.max(0, infos.length - archiveCandidates.length - mergedFileSet.size);

    return {
        totalFiles: infos.length,
        projectedLiveCount,
        mergeClusters,
        archiveCandidates,
        suspectClusters,
        legacyTagCleanup: {
            redundantTags: Array.from(redundantTagSet).sort(),
            affectedAssets: affectedTagAssets.size,
            legacyGroupIds,
        },
    };
};

export interface ExecuteMigrationOptions {
    /** 勾选执行的同车归并组 ID 列表 */
    selectedMergeIds: string[];
    /** 归并时是否将旧版非空互补字段补回活体（默认 true） */
    mergeComplementary?: boolean;
    /** 勾选归档至 _archive/ 的废弃/驳回文件名 */
    selectedArchiveFiles: string[];
    /** 人工裁定的疑似重复组归并指令：winnerFileName ← siblingFileNames */
    manualSuspectMerges?: Array<{ winnerFileName: string; siblingFileNames: string[] }>;
    /** 是否执行冗余客观标签与退役来源标签清洗 */
    cleanupLegacyTags?: boolean;
}

export interface ExecuteMigrationResult {
    mergedGroups: number;
    archivedHistoryCount: number;
    archivedDeprecatedCount: number;
    complementaryFieldsFilled: number;
    rescuedMetaCount: number;
    cleanedTagAssets: number;
    errors: string[];
}

/**
 * 原子顺序执行存量瘦身迁移：
 * 1. 先拷贝旧版原文至 _history/<winnerDir>/（失败绝不删除原文件）；
 * 2. 合并互补字段 + 抢救标签/别名/组名/受控属性到活体；
 * 3. 删除原根目录旧文件并一次性落盘所有旁路索引；
 * 4. 批量归档废弃/驳回件至 _archive/；
 * 5. 可选收编冗余旧标签并清理。
 */
export const executeStockMigration = async (
    libraryPath: string,
    plan: StockMigrationPlan,
    options: ExecuteMigrationOptions,
): Promise<ExecuteMigrationResult> => {
    const errors: string[] = [];
    let mergedGroups = 0;
    let archivedHistoryCount = 0;
    let complementaryFieldsFilled = 0;
    let rescuedMetaCount = 0;
    let cleanedTagAssets = 0;

    const nowIso = new Date().toISOString();
    const [tagsMap, metaMap, facetVocab, facetValues, historyIndex] = await Promise.all([
        loadAssetTags(libraryPath),
        loadAssetMeta(libraryPath),
        loadFacetVocab(libraryPath),
        loadFacetValues(libraryPath),
        loadHistoryIndex(libraryPath),
    ]);

    const nextTags = { ...tagsMap };
    const nextMeta: AssetMetaMap = { ...metaMap };
    const nextFacets: FacetValues = {
        groupLevel: { ...facetValues.groupLevel },
        assetLevel: { ...facetValues.assetLevel },
    };
    const nextHistory = { ...historyIndex };

    // 合并自动归并组 + 人工裁定的疑似重复组
    const mergeJobs: Array<{ winnerFileName: string; siblingFileNames: string[]; note: string }> = [];
    const selectedSet = new Set(options.selectedMergeIds);
    for (const cluster of plan.mergeClusters) {
        if (!selectedSet.has(cluster.id)) continue;
        mergeJobs.push({
            winnerFileName: cluster.winner.fileName,
            siblingFileNames: cluster.siblings.map(s => s.fileName),
            note: `存量瘦身归并（${cluster.reason}）`,
        });
    }
    for (const manual of options.manualSuspectMerges ?? []) {
        if (manual.siblingFileNames.length > 0) {
            mergeJobs.push({
                winnerFileName: manual.winnerFileName,
                siblingFileNames: manual.siblingFileNames,
                note: '存量疑似重复人工裁定归并',
            });
        }
    }

    const doComplementary = options.mergeComplementary !== false;

    for (let j = 0; j < mergeJobs.length; j++) {
        const job = mergeJobs[j];
        const winnerFile = job.winnerFileName;
        const winnerSheet = await loadAssetFile(libraryPath, winnerFile);
        if (!winnerSheet) {
            errors.push(`无法读取主活体 ${winnerFile}`);
            continue;
        }

        const siblingParamSets = [];
        const movedSiblings: string[] = [];
        const historyEntries: HistorySnapshotEntry[] = nextHistory[winnerFile] ? [...nextHistory[winnerFile]] : [];

        for (let sIdx = 0; sIdx < job.siblingFileNames.length; sIdx++) {
            const sibFile = job.siblingFileNames[sIdx];
            if (sibFile === winnerFile) continue;
            try {
                const sibPath = await join(libraryPath, sibFile);
                if (!await exists(sibPath)) continue;
                const rawSib = await readTextFile(sibPath);

                // Step 1: 先安全写入 _history/
                const snapId = createSnapshotId(nowIso, j * 100 + sIdx);
                const relPath = await writeRawHistorySnapshot(libraryPath, winnerFile, snapId, rawSib);

                let sibUpdatedAt: string | null = null;
                if (doComplementary) {
                    const sibSheet = await loadAssetFile(libraryPath, sibFile);
                    if (sibSheet) {
                        siblingParamSets.push(sibSheet.data);
                        sibUpdatedAt = sibSheet.updatedAt ?? sibSheet.createdAt ?? null;
                    }
                }

                historyEntries.push({
                    id: snapId,
                    relativePath: relPath,
                    capturedAt: nowIso,
                    originalUpdatedAt: sibUpdatedAt,
                    source: 'migration',
                    sourceFile: sibFile,
                    note: job.note,
                });

                // 抢救旧版标签 / 别名 / 组名 / 受控属性覆盖
                const sibTags = nextTags[sibFile] || [];
                if (sibTags.length > 0) {
                    const mergedTags = Array.from(new Set([
                        ...(nextTags[winnerFile] || []),
                        ...sibTags.filter(t => !RETIRED_SOURCE_TAG_SET.has(t)),
                    ]));
                    if (mergedTags.length > (nextTags[winnerFile]?.length ?? 0)) {
                        nextTags[winnerFile] = mergedTags;
                        rescuedMetaCount += 1;
                    }
                    delete nextTags[sibFile];
                }

                const sibMeta = nextMeta[sibFile];
                if (sibMeta) {
                    const wm = { ...(nextMeta[winnerFile] || {}) };
                    let metaRescued = false;
                    if (!wm.alias && sibMeta.alias) { wm.alias = sibMeta.alias; metaRescued = true; }
                    if (!wm.groupName && sibMeta.groupName) { wm.groupName = sibMeta.groupName; metaRescued = true; }
                    if (metaRescued) {
                        delete wm.status; // 活体清除旧状态标
                        nextMeta[winnerFile] = wm;
                        rescuedMetaCount += 1;
                    }
                    delete nextMeta[sibFile];
                }

                const sibFacet = nextFacets.assetLevel[sibFile];
                if (sibFacet) {
                    const wf: AssetFacetOverride = { ...(nextFacets.assetLevel[winnerFile] || {}) };
                    let facetRescued = false;
                    (['manufacturer', 'batteryBrand', 'capacityKwh', 'admissionLevel', 'announceNos'] as const).forEach(dim => {
                        if (wf[dim] === undefined && sibFacet[dim] !== undefined) {
                            (wf as Record<string, unknown>)[dim] = sibFacet[dim];
                            facetRescued = true;
                        }
                    });
                    if (facetRescued) {
                        nextFacets.assetLevel[winnerFile] = wf;
                        rescuedMetaCount += 1;
                    }
                    delete nextFacets.assetLevel[sibFile];
                }

                // 顺带迁移旧文件已有的历史索引
                if (nextHistory[sibFile]?.length) {
                    historyEntries.push(...nextHistory[sibFile]);
                    delete nextHistory[sibFile];
                }

                // 确认 _history/ 写入成功后移除根目录旧文件
                await remove(sibPath);
                movedSiblings.push(sibFile);
                archivedHistoryCount += 1;
            } catch (e) {
                errors.push(`迁移 ${sibFile} 失败：${e instanceof Error ? e.message : String(e)}`);
            }
        }

        if (movedSiblings.length > 0) {
            // 清除活体自身可能残留的 superseded 标记
            if (nextMeta[winnerFile]?.status === 'superseded') {
                const rest = { ...nextMeta[winnerFile] };
                delete rest.status;
                if (Object.keys(rest).length === 0) delete nextMeta[winnerFile];
                else nextMeta[winnerFile] = rest;
            }

            // 合并互补非空字段到活体
            if (doComplementary && siblingParamSets.length > 0) {
                const { mergedParams, filledCount } = mergeComplementaryFields(
                    winnerSheet.data,
                    siblingParamSets,
                    winnerSheet.productName || winnerFile.replace(/\.json$/i, ''),
                );
                if (filledCount > 0) {
                    const commitRes = await commitSingleAsset(libraryPath, {
                        action: 'update',
                        liveFileName: winnerFile,
                        productName: winnerSheet.productName || winnerFile.replace(/\.json$/i, ''),
                        parameters: mergedParams,
                        variant: winnerSheet.variant,
                        source: 'migration',
                        note: `存量归并补全 ${filledCount} 项空缺字段`,
                        diffSummary: { added: filledCount, modified: 0, protectedManual: 0 },
                    }, nowIso);
                    if (commitRes.ok && commitRes.snapshotId && commitRes.snapshotRelativePath) {
                        historyEntries.unshift({
                            id: commitRes.snapshotId,
                            relativePath: commitRes.snapshotRelativePath,
                            capturedAt: nowIso,
                            originalUpdatedAt: commitRes.originalUpdatedAt ?? null,
                            source: 'migration',
                            note: '补全前原活体快照',
                        });
                        complementaryFieldsFilled += filledCount;
                    }
                }
            }

            historyEntries.sort((a, b) => (b.originalUpdatedAt || b.capturedAt).localeCompare(a.originalUpdatedAt || a.capturedAt));
            nextHistory[winnerFile] = historyEntries;
            mergedGroups += 1;
        }
    }

    // 清洗冗余客观属性旧标签 & 退役系统来源标签（先收编进 _facet_values.json 再删标签）
    if (options.cleanupLegacyTags) {
        for (const [fileName, fileTags] of Object.entries(nextTags)) {
            const kept: string[] = [];
            let dirty = false;
            const override: AssetFacetOverride = { ...(nextFacets.assetLevel[fileName] || {}) };
            let facetUpdated = false;

            for (const tag of fileTags) {
                if (tag === KEY_VEHICLE_TAG) {
                    kept.push(tag);
                    continue;
                }
                if (RETIRED_SOURCE_TAG_SET.has(tag)) {
                    dirty = true;
                    continue;
                }
                const mfr = resolveByAlias(facetVocab.manufacturer, tag);
                if (mfr) {
                    if (!override.manufacturer) { override.manufacturer = mfr; facetUpdated = true; }
                    dirty = true;
                    continue;
                }
                const brand = resolveByAlias(facetVocab.batteryBrand, tag);
                if (brand) {
                    if (!override.batteryBrand) { override.batteryBrand = brand; facetUpdated = true; }
                    dirty = true;
                    continue;
                }
                if (facetVocab.admissionLevel.includes(tag)) {
                    if (!override.admissionLevel) { override.admissionLevel = tag; facetUpdated = true; }
                    dirty = true;
                    continue;
                }
                if (facetVocab.vehicleFamily.includes(tag)) {
                    // 族群属组级属性，仅清除资产上的旧冗余标签（组级回退已迁入）
                    dirty = true;
                    continue;
                }
                kept.push(tag);
            }

            if (dirty) {
                cleanedTagAssets += 1;
                if (kept.length > 0) nextTags[fileName] = kept;
                else delete nextTags[fileName];
            }
            if (facetUpdated) {
                nextFacets.assetLevel[fileName] = override;
            }
        }

        // 从标签分组配置中移除退役的客观属性旧组（厂商 / 车型族群 / 准入等级）
        const groupsCfg = getAssetTagGroupsSync();
        const legacyIdSet = new Set(plan.legacyTagCleanup.legacyGroupIds);
        if (legacyIdSet.size > 0) {
            await saveCustomAssetTagGroups(libraryPath, {
                groups: groupsCfg.groups.filter(g => !legacyIdSet.has(g.id)),
                exclusiveGroups: groupsCfg.exclusiveGroups.filter(id => !legacyIdSet.has(id)),
            });
        }
    }

    // 一次性落盘全部旁路文件
    await Promise.all([
        saveAssetTags(libraryPath, nextTags),
        saveAssetMeta(libraryPath, nextMeta),
        saveFacetValues(libraryPath, nextFacets),
        saveHistoryIndex(libraryPath, nextHistory),
    ]);

    // 批量归档废弃/驳回件至 _archive/
    let archivedDeprecatedCount = 0;
    if (options.selectedArchiveFiles.length > 0) {
        const res = await batchArchiveAssetFiles(libraryPath, options.selectedArchiveFiles);
        archivedDeprecatedCount = res.archived.length;
        res.failed.forEach(f => errors.push(`归档 ${f} 失败`));
    }

    invalidateAssetScanCache();

    return {
        mergedGroups,
        archivedHistoryCount,
        archivedDeprecatedCount,
        complementaryFieldsFilled,
        rescuedMetaCount,
        cleanedTagAssets,
        errors,
    };
};
