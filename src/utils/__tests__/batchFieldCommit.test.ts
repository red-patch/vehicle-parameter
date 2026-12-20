import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SheetData } from '../../types';
import type { FieldEditRow } from '../assetFieldEdit';

const mockLoadAssetFile = vi.fn();
const mockCommitAssetsBatch = vi.fn();

vi.mock('../assetManager', () => ({
    loadAssetFile: (...args: unknown[]) => mockLoadAssetFile(...args),
}));

vi.mock('../assetCommit', () => ({
    commitAssetsBatch: (...args: unknown[]) => mockCommitAssetsBatch(...args),
}));

const { commitBatchParamFieldEdit } = await import('../batchFieldCommit');

const makeRow = (fileName: string, currentValue: string | null): FieldEditRow => ({
    fileName,
    productName: fileName.replace(/\.json$/, ''),
    isLatest: true,
    currentValue,
    nextValue: '冷藏轻卡',
    verdict: 'overwrite',
    hitCount: 1,
});

const makeSheet = (fileName: string, value: string): SheetData => ({
    fileName,
    productName: fileName.replace(/\.json$/, ''),
    rawHeaders: [],
    data: [{ id: '基础信息::车型族群', group: '基础信息', name: '车型族群', value }],
    variant: '410批',
});

describe('commitBatchParamFieldEdit', () => {
    beforeEach(() => {
        mockLoadAssetFile.mockReset();
        mockCommitAssetsBatch.mockReset();
    });

    it('整批走 commitAssetsBatch 提交，跳过无实际改动项并汇总失败', async () => {
        mockLoadAssetFile.mockImplementation(async (_lib: string, fn: string) => {
            if (fn === 'same.json') return makeSheet(fn, '冷藏轻卡');
            if (fn === 'update.json') return makeSheet(fn, '轻卡');
            if (fn === 'missing.json') return null;
            if (fn === 'write-fail.json') return makeSheet(fn, '轻卡');
            return null;
        });
        mockCommitAssetsBatch.mockResolvedValue({
            batchId: 'batch-123',
            results: [
                { index: 0, fileName: 'update.json', ok: true, revisionCount: 2 },
                { index: 1, fileName: 'write-fail.json', ok: false, error: 'disk full', revisionCount: 1 },
            ],
        });

        const result = await commitBatchParamFieldEdit(
            '/tmp/lib',
            { layer: 'param', name: '车型族群', group: '基础信息' },
            '冷藏轻卡',
            [
                makeRow('same.json', '冷藏轻卡'),
                makeRow('update.json', '轻卡'),
                makeRow('missing.json', '轻卡'),
                makeRow('write-fail.json', '轻卡'),
            ],
            '2026-12-20T12:00:00.000Z',
        );

        expect(mockCommitAssetsBatch).toHaveBeenCalledTimes(1);
        const [, items, options] = mockCommitAssetsBatch.mock.calls[0];
        expect(items).toHaveLength(2);
        expect(items[0]).toMatchObject({
            action: 'update',
            liveFileName: 'update.json',
            variant: '410批',
            source: 'batch-field',
            note: '批量字段维护：车型族群 = 冷藏轻卡',
        });
        expect(items[0].parameters[0]).toMatchObject({
            value: '冷藏轻卡',
            editedBy: 'manual',
            updatedAt: '2026-12-20T12:00:00.000Z',
        });
        expect(options).toMatchObject({
            recordBatch: {
                sourceFileName: '批量字段维护：车型族群 = 冷藏轻卡',
                skippedCount: 1,
            },
            nowIso: '2026-12-20T12:00:00.000Z',
        });
        expect(result).toEqual({
            saved: 1,
            skipped: 1,
            failed: ['missing.json', 'write-fail.json'],
            batchId: 'batch-123',
        });
    });

    it('所有行无改动时不调用 commitAssetsBatch', async () => {
        mockLoadAssetFile.mockResolvedValue(makeSheet('same.json', '冷藏轻卡'));

        const result = await commitBatchParamFieldEdit(
            '/tmp/lib',
            { layer: 'param', name: '车型族群' },
            '冷藏轻卡',
            [makeRow('same.json', '冷藏轻卡')],
            '2026-12-20T12:00:00.000Z',
        );

        expect(mockCommitAssetsBatch).not.toHaveBeenCalled();
        expect(result).toEqual({ saved: 0, skipped: 1, failed: [] });
    });
});
