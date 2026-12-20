import { loadAssetFile } from './assetManager';
import { commitAssetsBatch, type CommitAssetItem } from './assetCommit';
import { applyParamFieldEdit, type FieldEditRow } from './assetFieldEdit';

export interface BatchParamCommitResult {
    saved: number;
    skipped: number;
    failed: string[];
    batchId?: string;
}

/**
 * 批量原子提交参数字段修改（复用 commitAssetsBatch，整批写入一条批次记录，
 * 便于历史追溯与整批回滚）。
 */
export async function commitBatchParamFieldEdit(
    libraryPath: string,
    target: { layer: 'param'; name: string; group?: string; matchGroup?: boolean },
    value: string,
    rows: FieldEditRow[],
    nowIso: string = new Date().toISOString(),
): Promise<BatchParamCommitResult> {
    const failed: string[] = [];
    let skipped = 0;
    const commitItems: CommitAssetItem[] = [];
    const CHUNK = 12;

    for (let i = 0; i < rows.length; i += CHUNK) {
        const slice = rows.slice(i, i + CHUNK);
        const prepared = await Promise.all(slice.map(async row => {
            try {
                const sheet = await loadAssetFile(libraryPath, row.fileName);
                if (!sheet) return { status: 'failed' as const, fileName: row.fileName };
                const params = applyParamFieldEdit(sheet.data, target, value, nowIso);
                if (params === sheet.data) return { status: 'skipped' as const };
                return {
                    status: 'update' as const,
                    item: {
                        action: 'update' as const,
                        liveFileName: row.fileName,
                        productName: sheet.productName || row.fileName.replace(/\.json$/i, ''),
                        parameters: params,
                        variant: sheet.variant,
                        source: 'batch-field' as const,
                        note: `批量字段维护：${target.name} = ${value}`,
                    },
                };
            } catch (err) {
                console.error('批量读取或准备参数失败', row.fileName, err);
                return { status: 'failed' as const, fileName: row.fileName };
            }
        }));

        for (const entry of prepared) {
            if (entry.status === 'failed') failed.push(entry.fileName);
            else if (entry.status === 'skipped') skipped += 1;
            else commitItems.push(entry.item);
        }
    }

    if (commitItems.length === 0) {
        return { saved: 0, skipped, failed };
    }

    const { batchId, results } = await commitAssetsBatch(libraryPath, commitItems, {
        recordBatch: {
            sourceFileName: `批量字段维护：${target.name} = ${value}`,
            skippedCount: skipped,
        },
        nowIso,
    });

    let saved = 0;
    for (const res of results) {
        if (res.ok) saved += 1;
        else failed.push(res.fileName);
    }

    return { saved, skipped, failed, batchId };
}
