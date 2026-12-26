import type { AssetFileInfo } from './assetManager';
import type { ResolvedFacets } from './assetFacetsPure';
import type { AssetSortRow } from './assetSort';
import { normalizeAnnouncementBatch } from './assetIdentity';

// ============================================================
// 资产池「折叠老批次」纯计算工具（零 IO、零 React）
//
// 见 docs/plans/2026-12-20-asset-batch-governance-and-pool-grouping-design.md §5.2
// - 同主公告号下若存在多个明确公告批次，默认仅展示最新（数值最大）批次；
// - 缺批次、无公告号、或已激活进工作集的资产永不折叠。
// ============================================================

/** 提取资产的公告批次纯数字值（如 '第406批' / '406批' / '406' → 406；缺失返回 null） */
export const extractAssetBatchNumber = (info: AssetFileInfo): number | null => {
    const norm = normalizeAnnouncementBatch(info.announcementBatchRaw)
        ?? normalizeAnnouncementBatch(info.variant);
    if (!norm) return null;
    const num = Number.parseInt(norm, 10);
    return Number.isFinite(num) ? num : null;
};

/** 格式化卡片批次胶囊文案（如 '406批'；无批次返回 null） */
export const formatAssetBatchLabel = (info: AssetFileInfo): string | null => {
    const norm = normalizeAnnouncementBatch(info.announcementBatchRaw)
        ?? normalizeAnnouncementBatch(info.variant);
    return norm ? `${norm}批` : null;
};

/** 获取资产主公告号（优先受控属性解析结果，回退 info.announceNos[0]） */
export const getPrimaryAnnounceNo = (
    info: AssetFileInfo,
    facets?: Map<string, ResolvedFacets>,
): string | null => {
    const v = facets?.get(info.fileName)?.announceNos[0] ?? info.announceNos?.[0] ?? null;
    const trimmed = v ? v.trim() : '';
    return trimmed || null;
};

/** 统计每个主公告号下的最大公告批次号 */
export const buildMaxBatchByAnnounce = (
    infos: AssetFileInfo[],
    facets?: Map<string, ResolvedFacets>,
): Map<string, number> => {
    const maxMap = new Map<string, number>();
    for (const info of infos) {
        const announce = getPrimaryAnnounceNo(info, facets);
        if (!announce) continue;
        const batch = extractAssetBatchNumber(info);
        if (batch === null) continue;
        const prev = maxMap.get(announce);
        if (prev === undefined || batch > prev) {
            maxMap.set(announce, batch);
        }
    }
    return maxMap;
};

/** 判定单份资产在「折叠老批次」开启时是否应被折叠 */
export const isFoldedOldBatchAsset = (
    info: AssetFileInfo,
    maxBatchByAnnounce: Map<string, number>,
    facets?: Map<string, ResolvedFacets>,
    activeFileNames?: Set<string>,
): boolean => {
    // 已加入工作集的资产永不折叠，保证工作集与列表双向可见
    if (activeFileNames?.has(info.fileName)) return false;
    const announce = getPrimaryAnnounceNo(info, facets);
    if (!announce) return false;
    const maxBatch = maxBatchByAnnounce.get(announce);
    if (maxBatch === undefined) return false;
    const batch = extractAssetBatchNumber(info);
    if (batch === null) return false;
    return batch < maxBatch;
};

export interface FoldedBatchSplit {
    visible: AssetSortRow[];
    folded: AssetSortRow[];
    /** 被折叠的历史批次去重标签（数值降序，如 ['401批', '399批']） */
    foldedBatchLabels: string[];
}

/** 将同一叶子组内的行拆分为「默认展示」与「被折叠历史批次」 */
export const splitFoldedOldBatchRows = (
    rows: AssetSortRow[],
    maxBatchByAnnounce: Map<string, number>,
    facets?: Map<string, ResolvedFacets>,
    activeFileNames?: Set<string>,
): FoldedBatchSplit => {
    const visible: AssetSortRow[] = [];
    const folded: AssetSortRow[] = [];
    const batchNums = new Set<number>();

    for (const row of rows) {
        if (isFoldedOldBatchAsset(row.info, maxBatchByAnnounce, facets, activeFileNames)) {
            folded.push(row);
            const num = extractAssetBatchNumber(row.info);
            if (num !== null) batchNums.add(num);
        } else {
            visible.push(row);
        }
    }

    const foldedBatchLabels = Array.from(batchNums)
        .sort((a, b) => b - a)
        .map(n => `${n}批`);

    return { visible, folded, foldedBatchLabels };
};
