import { describe, expect, it } from 'vitest';
import { buildCompareRows } from '../compareMatrix';
import { classifyImportBatch } from '../assetImportDedup';
import { buildGovernanceReport } from '../assetGovernance';
import { findBestMatch, findUniqueMatch } from '../matchingEngine';
import type { AssetFileInfo } from '../assetManager';
import type { VehicleParameter } from '../../types';

const makeInfo = (overrides: Partial<AssetFileInfo> & { fileName: string; productName: string }): AssetFileInfo => ({
    updatedAt: '2026-10-01T00:00:00Z',
    totalParams: 10,
    filledParams: 10,
    announceNos: [],
    vehicleModel: null,
    hasAdmissionInfo: false,
    approvalStatus: null,
    ...overrides,
});

describe('性能与正确性回归测试', () => {
    it('buildCompareRows 按字段名合并时 O(V×P) 正确汇总多组总成且在大规模数据下保持毫秒级', () => {
        const cars = Array.from({ length: 40 }, (_, c) => ({
            instanceKey: `car-${c}`,
            params: Array.from({ length: 200 }, (_, p) => ({
                id: `${c}-${p}`,
                group: c % 2 === 0 ? '总成A' : '总成B',
                name: `参数${p}`,
                value: `值${c}-${p}`,
            })),
        }));

        const start = performance.now();
        const rows = buildCompareRows(cars, { mergeByFieldName: true });
        const elapsed = performance.now() - start;

        expect(rows).toHaveLength(200);
        expect(rows[0].group).toBe('多组');
        expect(rows[0].groups).toEqual(['总成A', '总成B']);
        expect(elapsed).toBeLessThan(500);
    });

    it('buildDuplicateClusters 正确合并传递重复簇（修复并查集 union 重置父节点缺陷）', () => {
        // A 与 B 共享 NO1，B 与 C 共享 NO2 → 三者应落在同一个重复簇内
        const infos: AssetFileInfo[] = [
            makeInfo({ fileName: 'a.json', productName: '车A', announceNos: ['NO1'] }),
            makeInfo({ fileName: 'b.json', productName: '车B', announceNos: ['NO1', 'NO2'] }),
            makeInfo({ fileName: 'c.json', productName: '车C', announceNos: ['NO2'] }),
        ];
        const report = buildGovernanceReport(infos, {});
        expect(report.duplicateClusters).toHaveLength(1);
        expect(report.duplicateClusters[0].fileNames).toEqual(['a.json', 'b.json', 'c.json']);
    });

    it('classifyImportBatch 索引加速下保持精确三分类与大规模响应速度', () => {
        const existing: AssetFileInfo[] = Array.from({ length: 200 }, (_, i) =>
            makeInfo({
                fileName: `car_${i}.json`,
                productName: `车型_${i}`,
                announceNos: [`ANN${String(i).padStart(4, '0')}`],
            }),
        );
        const candidates = [
            { fileName: 'car_10', productName: '车型_10', announceNos: ['ANN0010'] },
            { fileName: 'car_10_renamed', productName: '车型_10_改名', announceNos: ['ANN0010'] },
            { fileName: 'brand_new', productName: '全新车型', announceNos: ['ANN9999'] },
        ];

        const start = performance.now();
        const results = classifyImportBatch(candidates, existing);
        const elapsed = performance.now() - start;

        expect(results[0].verdict).toBe('updated');
        expect(results[1].verdict).toBe('suspect');
        expect(results[2].verdict).toBe('new');
        expect(elapsed).toBeLessThan(300);
    });

    it('matchingEngine 预计算同义词与 WeakMap 索引下精确/同义词/唯一匹配准确', () => {
        const candidates: VehicleParameter[] = [
            { id: '1', group: '尺寸', name: '外形尺寸长', value: '5000' },
            { id: '2', group: '质量', name: '整备质量(kg)', value: '1800' },
        ];
        expect(findBestMatch('车长', candidates).matchedParam?.name).toBe('外形尺寸长');
        expect(findBestMatch('整备质量', candidates).matchedParam?.name).toBe('整备质量(kg)');
        expect(findUniqueMatch('车长', candidates)?.name).toBe('外形尺寸长');
        // 跨组歧义别名「状态」必须返回 undefined
        expect(findUniqueMatch('状态', candidates)).toBeUndefined();
    });
});
