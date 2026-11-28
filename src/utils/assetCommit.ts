import { exists, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import type { AssetCommitSource, VehicleParameter } from '../types';
import {
    batchArchiveAssetFiles,
    checkAssetExists,
    invalidateAssetScanCache,
    type AssetFileFormat,
} from './assetManager';
import { getAssetBaseName } from './assetNaming';
import { historyDirKeyFor } from './assetIdentity';
import {
    appendImportBatch,
    createBatchId,
    createSnapshotId,
    loadHistoryIndex,
    loadHistorySnapshot,
    loadImportBatches,
    saveHistoryIndex,
    saveImportBatches,
    writeRawHistorySnapshot,
    type HistoryDiffSummary,
    type HistorySnapshotEntry,
    type ImportBatchRecord,
} from './assetHistory';

// ============================================================
// 资产治理 2.0：统一资产提交管道（多入口进，单管道出）
//
// 见 docs/plans/2026-11-22-asset-governance-v2-design.md §5.4
//
// 职责：
// 1. 批量/单车新建或更新活体：更新前必先原子备份原活体至 _history/，
//    保留 createdAt，递增 revisionCount，落盘 _history/_index.json；
// 2. 批量导入自动记入 _history/_batches.json，支持整批一键撤销；
// 3. 单车无损回滚（先快照当前活体再恢复旧版）与检出为独立活体；
// 4. Tauri 环境优先走 Rust `commit_assets_batch`，非 Tauri / 测试回退 JS 实现。
// ============================================================

export interface CommitAssetItem {
    action: 'create' | 'update';
    /** create 模式：期望文件名基名（不含 .json），冲突时自动追加后缀 */
    baseName?: string;
    /** update 模式：现有活体文件名（含或不含 .json） */
    liveFileName?: string;
    productName: string;
    parameters: VehicleParameter[];
    variant?: string | null;
    source: AssetCommitSource;
    sourceFile?: string;
    note?: string;
    diffSummary?: HistoryDiffSummary;
}

export interface CommitResultItem {
    index: number;
    fileName: string;
    ok: boolean;
    error?: string;
    snapshotId?: string;
    snapshotRelativePath?: string;
    originalUpdatedAt?: string | null;
    revisionCount: number;
}

interface RustBatchCommitPayload {
    action: 'create' | 'update';
    baseName?: string;
    liveFileName?: string;
    productName: string;
    parameters: unknown[];
    variant?: string;
    source: string;
    batchId?: string;
    historyDirKey?: string;
    snapshotId?: string;
}

interface RustBatchCommitResult {
    index: number;
    fileName: string;
    ok: boolean;
    error?: string;
    snapshotId?: string;
    snapshotRelativePath?: string;
    originalUpdatedAt?: string | null;
    revisionCount: number;
}

export interface CommitBatchOptions {
    /** 本次批量提交的源 Excel 文件名（提供时自动写入 _history/_batches.json 以支持整批撤销） */
    recordBatch?: {
        sourceFileName: string;
        skippedCount?: number;
    };
    nowIso?: string;
}

export interface CommitBatchOutcome {
    batchId?: string;
    results: CommitResultItem[];
}

/**
 * 批量原子提交活体资产变更（批量导入 / 批量字段维护 / 存量迁移主路径）。
 */
export const commitAssetsBatch = async (
    libraryPath: string,
    items: CommitAssetItem[],
    options: CommitBatchOptions = {},
): Promise<CommitBatchOutcome> => {
    if (items.length === 0) return { results: [] };
    const nowIso = options.nowIso ?? new Date().toISOString();
    const batchId = options.recordBatch ? createBatchId(nowIso) : undefined;

    // 预分配 update 项的 snapshotId（Rust 与 JS 回退共用）
    const snapshotIds = items.map((item, idx) =>
        item.action === 'update' ? createSnapshotId(nowIso, idx) : undefined,
    );

    let results: CommitResultItem[] | null = null;

    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const payload: RustBatchCommitPayload[] = items.map((item, idx) => ({
                action: item.action,
                baseName: item.baseName,
                liveFileName: item.liveFileName,
                productName: item.productName,
                parameters: item.parameters,
                variant: item.variant?.trim() || undefined,
                source: item.source,
                batchId,
                historyDirKey: item.liveFileName ? historyDirKeyFor(
                    item.liveFileName.endsWith('.json') ? item.liveFileName : `${item.liveFileName}.json`,
                ) : undefined,
                snapshotId: snapshotIds[idx],
            }));
            const rustResults = await invoke<RustBatchCommitResult[]>('commit_assets_batch', {
                path: libraryPath,
                items: payload,
                nowIso,
            });
            results = rustResults;
        } catch (e) {
            console.warn('commit_assets_batch 失败，回退 JS 实现', e);
        }
    }

    if (!results) {
        results = await commitAssetsBatchJs(libraryPath, items, snapshotIds, nowIso, batchId);
    }

    // 同步落盘 _history/_index.json（仅对产生快照的 update 成功项）
    const snapshotRecords: Array<{ liveFile: string; entry: HistorySnapshotEntry }> = [];
    const createdFiles: string[] = [];
    const updatedFiles: Array<{ fileName: string; previousSnapshotId: string }> = [];

    results.forEach((res, idx) => {
        if (!res.ok) return;
        const item = items[idx];
        if (item.action === 'create') {
            createdFiles.push(res.fileName);
        } else if (res.snapshotId && res.snapshotRelativePath) {
            updatedFiles.push({ fileName: res.fileName, previousSnapshotId: res.snapshotId });
            snapshotRecords.push({
                liveFile: res.fileName,
                entry: {
                    id: res.snapshotId,
                    relativePath: res.snapshotRelativePath,
                    capturedAt: nowIso,
                    originalUpdatedAt: res.originalUpdatedAt ?? null,
                    source: item.source,
                    sourceFile: item.sourceFile,
                    batchId,
                    note: item.note,
                    diffSummary: item.diffSummary,
                },
            });
        }
    });

    if (snapshotRecords.length > 0) {
        const index = await loadHistoryIndex(libraryPath);
        for (const { liveFile, entry } of snapshotRecords) {
            const list = index[liveFile] ? [...index[liveFile]] : [];
            list.unshift(entry);
            index[liveFile] = list;
        }
        await saveHistoryIndex(libraryPath, index);
    }

    if (batchId && options.recordBatch && (createdFiles.length > 0 || updatedFiles.length > 0)) {
        const batchRecord: ImportBatchRecord = {
            batchId,
            createdAt: nowIso,
            sourceFileName: options.recordBatch.sourceFileName,
            stats: {
                created: createdFiles.length,
                merged: updatedFiles.length,
                skipped: options.recordBatch.skippedCount ?? 0,
            },
            createdFiles,
            updatedFiles,
        };
        await appendImportBatch(libraryPath, batchRecord);
    }

    if (results.some(r => r.ok)) {
        invalidateAssetScanCache();
    }

    return { batchId, results };
};

/** JS 回退实现（非 Tauri / dev:mock / Vitest 环境与 Rust 行为 100% 对齐） */
const commitAssetsBatchJs = async (
    libraryPath: string,
    items: CommitAssetItem[],
    snapshotIds: (string | undefined)[],
    nowIso: string,
    batchId?: string,
): Promise<CommitResultItem[]> => {
    const taken = new Set<string>();
    const results: CommitResultItem[] = [];

    for (let index = 0; index < items.length; index++) {
        const item = items[index];
        try {
            if (item.action === 'update') {
                const rawLive = (item.liveFileName || '').trim();
                if (!rawLive) {
                    results.push({ index, fileName: '', ok: false, error: '缺少 liveFileName', revisionCount: 1 });
                    continue;
                }
                const liveFileName = rawLive.endsWith('.json') ? rawLive : `${rawLive}.json`;
                const livePath = await join(libraryPath, liveFileName);

                let prevCreatedAt = nowIso;
                let prevUpdatedAt: string | null = null;
                let prevRevision = 1;
                let prevVariant: string | undefined;
                let snapshotId: string | undefined;
                let snapshotRelativePath: string | undefined;

                if (await exists(livePath)) {
                    const oldContent = await readTextFile(livePath);
                    try {
                        const oldDoc = JSON.parse(oldContent) as Partial<AssetFileFormat>;
                        if (oldDoc.createdAt?.trim()) prevCreatedAt = oldDoc.createdAt;
                        else if (oldDoc.updatedAt?.trim()) prevCreatedAt = oldDoc.updatedAt;
                        prevUpdatedAt = oldDoc.updatedAt || oldDoc.createdAt || null;
                        prevRevision = Math.max(1, oldDoc.revisionCount ?? 1);
                        if (oldDoc.variant?.trim()) prevVariant = oldDoc.variant.trim();
                    } catch {
                        // 损坏旧文件也照常备份原文
                    }
                    const sid = snapshotIds[index] ?? createSnapshotId(nowIso, index);
                    // 先写历史快照，失败直接抛出、绝不覆盖活体
                    snapshotRelativePath = await writeRawHistorySnapshot(libraryPath, liveFileName, sid, oldContent);
                    snapshotId = sid;
                }

                const nextRevision = snapshotId ? prevRevision + 1 : 1;
                const finalVariant = item.variant?.trim() || prevVariant;
                const doc: AssetFileFormat = {
                    version: '1.0',
                    productName: item.productName,
                    createdAt: prevCreatedAt,
                    updatedAt: nowIso,
                    revisionCount: nextRevision,
                    lastSource: item.source,
                    ...(batchId ? { lastBatchId: batchId } : {}),
                    ...(finalVariant ? { variant: finalVariant } : {}),
                    parameters: item.parameters,
                };
                await writeTextFile(livePath, JSON.stringify(doc, null, 2));
                taken.add(liveFileName);
                results.push({
                    index,
                    fileName: liveFileName,
                    ok: true,
                    snapshotId,
                    snapshotRelativePath,
                    originalUpdatedAt: prevUpdatedAt,
                    revisionCount: nextRevision,
                });
            } else {
                const base = getAssetBaseName(item.baseName || item.productName) || '未命名';
                let candidate = `${base}.json`;
                let i = 1;
                while (taken.has(candidate) || await checkAssetExists(libraryPath, candidate)) {
                    candidate = i === 1 ? `${base}-新版本.json` : `${base}-新版本${i}.json`;
                    i++;
                }
                taken.add(candidate);
                const doc: AssetFileFormat = {
                    version: '1.0',
                    productName: item.productName,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                    revisionCount: 1,
                    lastSource: item.source,
                    ...(batchId ? { lastBatchId: batchId } : {}),
                    ...(item.variant?.trim() ? { variant: item.variant.trim() } : {}),
                    parameters: item.parameters,
                };
                await writeTextFile(await join(libraryPath, candidate), JSON.stringify(doc, null, 2));
                results.push({
                    index,
                    fileName: candidate,
                    ok: true,
                    revisionCount: 1,
                });
            }
        } catch (e) {
            results.push({
                index,
                fileName: item.liveFileName || item.baseName || item.productName,
                ok: false,
                error: e instanceof Error ? e.message : String(e),
                revisionCount: 1,
            });
        }
    }

    return results;
};

/** 单资产便捷提交入口（数据体检、单车升级导入、检出独立车型共用） */
export const commitSingleAsset = async (
    libraryPath: string,
    item: CommitAssetItem,
    nowIso?: string,
): Promise<CommitResultItem> => {
    const { results } = await commitAssetsBatch(libraryPath, [item], { nowIso });
    return results[0] ?? { index: 0, fileName: item.liveFileName || '', ok: false, error: '提交未返回结果', revisionCount: 1 };
};

/**
 * 单车无损回滚：先将当前活体快照存入 _history/，再将选中历史快照内容恢复为活体。
 * 标签 / 别名 / 受控属性覆盖 / createdAt 全部保持不变。
 */
export const rollbackAssetToSnapshot = async (
    libraryPath: string,
    liveFileName: string,
    snapshot: HistorySnapshotEntry,
): Promise<CommitResultItem> => {
    const snapSheet = await loadHistorySnapshot(libraryPath, snapshot.relativePath);
    if (!snapSheet) {
        return { index: 0, fileName: liveFileName, ok: false, error: '无法读取历史快照文件', revisionCount: 1 };
    }
    return commitSingleAsset(libraryPath, {
        action: 'update',
        liveFileName,
        productName: snapSheet.productName || liveFileName.replace(/\.json$/i, ''),
        parameters: snapSheet.data,
        variant: snapSheet.variant,
        source: 'rollback',
        note: `回滚至快照 ${snapshot.capturedAt.slice(0, 16).replace('T', ' ')}`,
    });
};

/**
 * 将某个历史快照检出为根目录的独立活体车型（用于「事后想把历史版拿出来长期单独维护/对比」）。
 */
export const checkoutSnapshotAsNewAsset = async (
    libraryPath: string,
    snapshot: HistorySnapshotEntry,
    newBaseName: string,
    variant?: string,
): Promise<CommitResultItem> => {
    const snapSheet = await loadHistorySnapshot(libraryPath, snapshot.relativePath);
    if (!snapSheet) {
        return { index: 0, fileName: newBaseName, ok: false, error: '无法读取历史快照文件', revisionCount: 1 };
    }
    const cleanName = getAssetBaseName(newBaseName) || snapSheet.productName || '检出车型';
    return commitSingleAsset(libraryPath, {
        action: 'create',
        baseName: cleanName,
        productName: cleanName,
        parameters: snapSheet.data.map(p => ({ ...p, productName: cleanName })),
        variant: variant?.trim() || undefined,
        source: 'rollback',
        note: `从历史快照检出（${snapshot.capturedAt.slice(0, 10)}）`,
    });
};

/**
 * 整批导入一键撤销：
 * - 本批新增的活体 → 批量移入 _archive/；
 * - 本批合并更新的活体 → 回滚至本次更新前记录的快照（回滚前同样先备份当前状态进 _history/）。
 */
export const revertImportBatch = async (
    libraryPath: string,
    batchId: string,
): Promise<{ archivedCreated: number; restoredUpdated: number; failed: string[] }> => {
    const batches = await loadImportBatches(libraryPath);
    const target = batches.find(b => b.batchId === batchId);
    if (!target || target.revertedAt) {
        return { archivedCreated: 0, restoredUpdated: 0, failed: [] };
    }

    const failed: string[] = [];
    let archivedCreated = 0;
    let restoredUpdated = 0;

    if (target.createdFiles.length > 0) {
        const res = await batchArchiveAssetFiles(libraryPath, target.createdFiles);
        archivedCreated = res.archived.length;
        failed.push(...res.failed);
    }

    if (target.updatedFiles.length > 0) {
        const historyIndex = await loadHistoryIndex(libraryPath);
        for (const { fileName, previousSnapshotId } of target.updatedFiles) {
            const snap = (historyIndex[fileName] || []).find(s => s.id === previousSnapshotId);
            if (!snap) {
                failed.push(fileName);
                continue;
            }
            const r = await rollbackAssetToSnapshot(libraryPath, fileName, snap);
            if (r.ok) restoredUpdated += 1;
            else failed.push(fileName);
        }
    }

    const nowIso = new Date().toISOString();
    const updatedBatches = batches.map(b =>
        b.batchId === batchId ? { ...b, revertedAt: nowIso } : b,
    );
    await saveImportBatches(libraryPath, updatedBatches);
    invalidateAssetScanCache();

    return { archivedCreated, restoredUpdated, failed };
};
