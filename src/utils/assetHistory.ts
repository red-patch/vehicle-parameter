import { exists, mkdir, readTextFile, remove, writeTextFile } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import type { AssetCommitSource, SheetData, VehicleParameter } from '../types';
import type { AssetFileFormat } from './assetManager';
import { historyDirKeyFor } from './assetIdentity';

// ============================================================
// 资产治理 2.0：_history/ 活态版本仓与批次日志 IO
//
// 见 docs/plans/2026-11-22-asset-governance-v2-design.md §4
// - 资产库根目录仅留活体，历史快照存 _history/<dirKey>/<snapshotId>.json
// - _history/_index.json 记录每车时间线（按时间倒序）
// - _history/_batches.json 记录批量导入批次（支撑一键撤销）
// - `_` 前缀天然不被 Rust/JS/Mobile 主扫描加载
// ============================================================

export const HISTORY_DIR = '_history';
export const HISTORY_INDEX_FILE = '_index.json';
export const HISTORY_BATCHES_FILE = '_batches.json';

export interface HistoryDiffSummary {
    added: number;
    modified: number;
    protectedManual: number;
}

export interface HistorySnapshotEntry {
    id: string;
    /** 相对 _history/ 的路径，如 `V8E_50_23_a1b2c3d4/20261122T143000_0001.json` */
    relativePath: string;
    /** 被替代写入历史仓的时刻（ISO） */
    capturedAt: string;
    /** 该快照自身原来的 updatedAt */
    originalUpdatedAt: string | null;
    /** 触发本次归档的操作来源 */
    source: AssetCommitSource;
    /** 来源 Excel 文件名（如有） */
    sourceFile?: string;
    /** 所属导入批次 ID（如有） */
    batchId?: string;
    /** 简短备注（如「初准转正 → Ⅲ级」「存量瘦身归并」） */
    note?: string;
    diffSummary?: HistoryDiffSummary;
}

/** 活体文件名 → 按 capturedAt 倒序排列的历史快照条目 */
export type HistoryIndexMap = Record<string, HistorySnapshotEntry[]>;

export interface ImportBatchRecord {
    batchId: string;
    createdAt: string;
    sourceFileName: string;
    stats: {
        created: number;
        merged: number;
        skipped: number;
    };
    /** 本批次新增的活体文件名（撤销时移入 _archive/） */
    createdFiles: string[];
    /** 本批次更新的活体 → 更新前快照 id（撤销时从该快照恢复） */
    updatedFiles: Array<{
        fileName: string;
        previousSnapshotId: string;
    }>;
    revertedAt?: string;
}

/** 生成文件安全的快照 ID（按时间单调递增，附随机尾缀防同毫秒碰撞） */
export const createSnapshotId = (nowIso: string = new Date().toISOString(), seq = 0): string => {
    const compact = nowIso.replace(/[-:]/g, '').replace(/\.\d+Z?$/, '').replace(/Z$/, '');
    const suffix = `${String(seq).padStart(3, '0')}_${Math.random().toString(36).slice(2, 6)}`;
    return `${compact}_${suffix}`;
};

export const createBatchId = (nowIso: string = new Date().toISOString()): string => {
    const compact = nowIso.replace(/[-:]/g, '').replace(/\.\d+Z?$/, '').replace(/Z$/, '');
    return `batch_${compact}_${Math.random().toString(36).slice(2, 6)}`;
};

const ensureHistoryDir = async (libraryPath: string, subDir?: string): Promise<string> => {
    const base = await join(libraryPath, HISTORY_DIR);
    if (!await exists(base)) {
        await mkdir(base, { recursive: true });
    }
    if (!subDir) return base;
    const target = await join(base, subDir);
    if (!await exists(target)) {
        await mkdir(target, { recursive: true });
    }
    return target;
};

// ==================== _history/_index.json ====================

export const loadHistoryIndex = async (libraryPath: string): Promise<HistoryIndexMap> => {
    try {
        if (!libraryPath) return {};
        const fullPath = await join(libraryPath, HISTORY_DIR, HISTORY_INDEX_FILE);
        if (!await exists(fullPath)) return {};
        const content = await readTextFile(fullPath);
        const parsed = JSON.parse(content) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        return parsed as HistoryIndexMap;
    } catch (e) {
        console.warn('加载版本历史索引失败', e);
        return {};
    }
};

export const saveHistoryIndex = async (libraryPath: string, index: HistoryIndexMap): Promise<void> => {
    try {
        await ensureHistoryDir(libraryPath);
        const fullPath = await join(libraryPath, HISTORY_DIR, HISTORY_INDEX_FILE);
        await writeTextFile(fullPath, JSON.stringify(index, null, 2));
    } catch (e) {
        console.error('保存版本历史索引失败', e);
    }
};

// ==================== _history/_batches.json ====================

export const loadImportBatches = async (libraryPath: string): Promise<ImportBatchRecord[]> => {
    try {
        if (!libraryPath) return [];
        const fullPath = await join(libraryPath, HISTORY_DIR, HISTORY_BATCHES_FILE);
        if (!await exists(fullPath)) return [];
        const content = await readTextFile(fullPath);
        const parsed = JSON.parse(content) as unknown;
        return Array.isArray(parsed) ? (parsed as ImportBatchRecord[]) : [];
    } catch (e) {
        console.warn('加载导入批次日志失败', e);
        return [];
    }
};

export const saveImportBatches = async (libraryPath: string, batches: ImportBatchRecord[]): Promise<void> => {
    try {
        await ensureHistoryDir(libraryPath);
        const fullPath = await join(libraryPath, HISTORY_DIR, HISTORY_BATCHES_FILE);
        // 保留最近 100 条批次记录，防止无限增长
        const trimmed = batches.slice(0, 100);
        await writeTextFile(fullPath, JSON.stringify(trimmed, null, 2));
    } catch (e) {
        console.error('保存导入批次日志失败', e);
    }
};

export const appendImportBatch = async (libraryPath: string, batch: ImportBatchRecord): Promise<void> => {
    const existing = await loadImportBatches(libraryPath);
    await saveImportBatches(libraryPath, [batch, ...existing]);
};

// ==================== 快照读写 ====================

/** 将原始资产 JSON 字符串写入 _history/<dirKey>/<snapshotId>.json，返回相对路径 */
export const writeRawHistorySnapshot = async (
    libraryPath: string,
    liveFileName: string,
    snapshotId: string,
    rawJsonContent: string,
): Promise<string> => {
    const dirKey = historyDirKeyFor(liveFileName);
    const subDir = await ensureHistoryDir(libraryPath, dirKey);
    const snapFile = `${snapshotId}.json`;
    await writeTextFile(await join(subDir, snapFile), rawJsonContent);
    return `${dirKey}/${snapFile}`;
};

/** 读取指定历史快照，解析为标准 SheetData（供 Diff / CompareView / 回滚复用） */
export const loadHistorySnapshot = async (
    libraryPath: string,
    relativePath: string,
): Promise<SheetData | null> => {
    try {
        if (!libraryPath || !relativePath || relativePath.includes('..')) return null;
        const segments = relativePath.split('/').filter(Boolean);
        if (segments.length === 0) return null;
        const fullPath = await join(libraryPath, HISTORY_DIR, ...segments);
        if (!await exists(fullPath)) return null;
        const content = await readTextFile(fullPath);
        const parsed = JSON.parse(content) as AssetFileFormat;
        const fileName = segments[segments.length - 1];
        const productName = parsed.productName || fileName.replace(/\.json$/i, '');
        const normalized: VehicleParameter[] = (parsed.parameters || []).map(p => ({
            ...p,
            productName: p.productName || productName,
        }));
        return {
            fileName,
            data: normalized,
            rawHeaders: ['参数分组', '参数名称', '参数值'],
            productName: parsed.productName,
            createdAt: parsed.createdAt,
            updatedAt: parsed.updatedAt,
            variant: parsed.variant,
            revisionCount: parsed.revisionCount,
            lastSource: parsed.lastSource,
            lastBatchId: parsed.lastBatchId,
        };
    } catch (e) {
        console.error('读取历史快照失败', relativePath, e);
        return null;
    }
};

/** 历史实例键格式（送入 CompareView 的只读快照键，永不混入 activeAssets） */
export const HISTORY_INSTANCE_PREFIX = 'history::';

export const buildHistoryInstanceKey = (liveFileName: string, snapshotId: string): string =>
    `${HISTORY_INSTANCE_PREFIX}${liveFileName}::${snapshotId}`;

export const isHistoryInstanceKey = (key: string): boolean =>
    key.startsWith(HISTORY_INSTANCE_PREFIX);

// ==================== 索引同步与清理 ====================

/** 活体文件重命名时同步迁移 _history/_index.json 键（快照文件本身留在原相对路径不搬移） */
export const syncHistoryIndexOnRename = async (
    libraryPath: string,
    oldFileName: string,
    newFileName: string,
): Promise<void> => {
    try {
        const index = await loadHistoryIndex(libraryPath);
        if (!index[oldFileName]) return;
        const merged = [...(index[newFileName] || []), ...index[oldFileName]];
        merged.sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''));
        index[newFileName] = merged;
        delete index[oldFileName];
        await saveHistoryIndex(libraryPath, index);
    } catch (e) {
        console.warn('同步历史索引重命名失败', e);
    }
};

/** 活体文件彻底删除/归档时清理其历史索引键（快照文件留盘可手工找回） */
export const syncHistoryIndexOnDelete = async (
    libraryPath: string,
    fileName: string,
): Promise<void> => {
    try {
        const index = await loadHistoryIndex(libraryPath);
        if (!index[fileName]) return;
        delete index[fileName];
        await saveHistoryIndex(libraryPath, index);
    } catch (e) {
        console.warn('同步历史索引删除失败', e);
    }
};

/** 扫描对账：清除 _history/_index.json 中指向已不存在活体的悬空条目 */
export const reconcileHistoryIndex = async (
    libraryPath: string,
    aliveFileNames: Set<string>,
): Promise<void> => {
    try {
        const index = await loadHistoryIndex(libraryPath);
        const dangling = Object.keys(index).filter(k => !aliveFileNames.has(k));
        if (dangling.length === 0) return;
        dangling.forEach(k => delete index[k]);
        await saveHistoryIndex(libraryPath, index);
    } catch (e) {
        console.warn('对账历史索引失败', e);
    }
};

/**
 * 历史空间清理策略：每台活体仅保留最近 keepLastN 个快照，删除超出部分的快照文件并更新索引。
 * 返回清理掉的快照总数。
 */
export const pruneHistorySnapshots = async (
    libraryPath: string,
    keepLastN: number,
): Promise<{ removedCount: number; remainingCount: number }> => {
    const keep = Math.max(1, Math.floor(keepLastN));
    const index = await loadHistoryIndex(libraryPath);
    let removedCount = 0;
    let remainingCount = 0;

    for (const [liveFile, entries] of Object.entries(index)) {
        const sorted = [...entries].sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''));
        const toKeep = sorted.slice(0, keep);
        const toDrop = sorted.slice(keep);
        for (const drop of toDrop) {
            try {
                const segs = drop.relativePath.split('/').filter(Boolean);
                if (segs.length > 0 && !drop.relativePath.includes('..')) {
                    const p = await join(libraryPath, HISTORY_DIR, ...segs);
                    if (await exists(p)) await remove(p);
                }
                removedCount++;
            } catch (e) {
                console.warn('删除旧历史快照失败', drop.relativePath, e);
            }
        }
        if (toKeep.length > 0) {
            index[liveFile] = toKeep;
            remainingCount += toKeep.length;
        } else {
            delete index[liveFile];
        }
    }

    if (removedCount > 0) {
        await saveHistoryIndex(libraryPath, index);
    }
    return { removedCount, remainingCount };
};

export const HISTORY_SOURCE_LABELS: Record<AssetCommitSource, string> = {
    'batch-import': '批量导入',
    'upgrade-import': '升级导入',
    'data-purify': '数据体检',
    'batch-field': '批量字段维护',
    migration: '存量瘦身归并',
    rollback: '版本回滚',
};
