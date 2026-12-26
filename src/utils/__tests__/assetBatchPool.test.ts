import { describe, expect, it } from 'vitest';
import type { AssetFileInfo } from '../assetManager';
import type { ResolvedFacets } from '../assetFacetsPure';
import {
    buildAssetGroupsMulti,
    GROUP_NONE_KEY,
    VISIBLE_ASSET_GROUP_DIMS,
    type AssetGroupDimContext,
} from '../assetGrouping';
import {
    ASSET_SORT_DEFAULT_DIR,
    ASSET_SORT_LABELS,
    sortAssetRows,
    type AssetSortRow,
} from '../assetSort';
import {
    buildMaxBatchByAnnounce,
    formatAssetBatchLabel,
    splitFoldedOldBatchRows,
} from '../assetBatchFold';
import { EMPTY_VIEW_STATE } from '../assetViews';

const mkInfo = (over: Partial<AssetFileInfo> & { fileName: string }): AssetFileInfo => ({
    productName: over.fileName.replace(/\.json$/i, ''),
    updatedAt: '2026-10-01T00:00:00.000Z',
    totalParams: 10,
    filledParams: 10,
    announceNos: [],
    vehicleModel: null,
    hasAdmissionInfo: false,
    approvalStatus: null,
    ...over,
});

const mkRow = (over: Partial<AssetFileInfo> & { fileName: string }): AssetSortRow => {
    const info = mkInfo(over);
    return { info, displayName: info.productName, groupKey: 'G' };
};

const mkFacets = (announceNos: string[], admissionLevel: string | null = null): ResolvedFacets => ({
    manufacturer: null,
    vehicleFamily: null,
    batteryBrand: null,
    capacityKwh: null,
    admissionLevel,
    announceNos,
});

describe('资产池公告号分组、公告批次排序与折叠老批次', () => {
    it('按公告号分组支持主公告号聚拢、无公告号垫底以及多层组合分组', () => {
        expect(VISIBLE_ASSET_GROUP_DIMS).toContain('announceNo');
        const rows = [
            mkRow({ fileName: 'a1.json', announceNos: ['SH5047XXY'] }),
            mkRow({ fileName: 'a2.json', announceNos: ['SH5047XXY'] }),
            mkRow({ fileName: 'b1.json', announceNos: ['DNC5037XXY'] }),
            mkRow({ fileName: 'none1.json', announceNos: [] }),
        ];
        const facets = new Map<string, ResolvedFacets>([
            ['a1.json', mkFacets(['SH5047XXY'], 'Ⅰ')],
            ['a2.json', mkFacets(['SH5047XXY'], 'Ⅲ')],
            ['b1.json', mkFacets(['DNC5037XXY'], 'Ⅲ')],
            ['none1.json', mkFacets([], null)],
        ]);
        const ctx: AssetGroupDimContext = {
            vehicleGroupKey: () => 'G',
            vehicleGroupLabel: () => 'G',
            facets,
            metaStatus: () => undefined,
            isRejected: () => false,
        };

        const single = buildAssetGroupsMulti(rows, ['announceNo'], ctx);
        expect(single.map(n => n.key)).toEqual(['SH5047XXY', 'DNC5037XXY', GROUP_NONE_KEY]);
        expect(single[0].rows?.map(r => r.info.fileName)).toEqual(['a1.json', 'a2.json']);

        const multi = buildAssetGroupsMulti(rows, ['announceNo', 'admissionLevel'], ctx);
        expect(multi[0].key).toBe('SH5047XXY');
        expect(multi[0].children?.map(c => c.key)).toEqual(['Ⅰ', 'Ⅲ']);
    });

    it('按公告批次数值排序：默认降序，缺批次项无论升降序均垫底', () => {
        expect(ASSET_SORT_LABELS.announcementBatch).toBe('公告批次');
        expect(ASSET_SORT_DEFAULT_DIR.announcementBatch).toBe('desc');

        const rows = [
            mkRow({ fileName: 'b99.json', announcementBatchRaw: '第99批' }),
            mkRow({ fileName: 'b406.json', announcementBatchRaw: '406' }),
            mkRow({ fileName: 'b_none.json', announcementBatchRaw: null }),
            mkRow({ fileName: 'b410_var.json', announcementBatchRaw: null, variant: '410批' }),
        ];

        const desc = sortAssetRows(rows, { dim: 'announcementBatch', dir: 'desc' });
        expect(desc.map(r => r.info.fileName)).toEqual(['b410_var.json', 'b406.json', 'b99.json', 'b_none.json']);

        const asc = sortAssetRows(rows, { dim: 'announcementBatch', dir: 'asc' });
        expect(asc.map(r => r.info.fileName)).toEqual(['b99.json', 'b406.json', 'b410_var.json', 'b_none.json']);
    });

    it('折叠老批次：仅折叠同公告号下小于最大批次的条目，已激活与缺批次永不折叠', () => {
        const rows = [
            mkRow({ fileName: 't2_410.json', announceNos: ['SH5047'], announcementBatchRaw: '410' }),
            mkRow({ fileName: 't2_406.json', announceNos: ['SH5047'], announcementBatchRaw: '406' }),
            mkRow({ fileName: 't2_399_active.json', announceNos: ['SH5047'], announcementBatchRaw: '399' }),
            mkRow({ fileName: 't2_nobatch.json', announceNos: ['SH5047'], announcementBatchRaw: null }),
            mkRow({ fileName: 'solo_395.json', announceNos: ['DNC5031'], announcementBatchRaw: '395' }),
        ];
        const facets = new Map<string, ResolvedFacets>(
            rows.map(r => [r.info.fileName, mkFacets(r.info.announceNos)]),
        );
        const maxMap = buildMaxBatchByAnnounce(rows.map(r => r.info), facets);
        expect(maxMap.get('SH5047')).toBe(410);
        expect(maxMap.get('DNC5031')).toBe(395);

        const activeSet = new Set(['t2_399_active.json']);
        const split = splitFoldedOldBatchRows(rows, maxMap, facets, activeSet);
        expect(split.visible.map(r => r.info.fileName)).toEqual([
            't2_410.json',
            't2_399_active.json',
            't2_nobatch.json',
            'solo_395.json',
        ]);
        expect(split.folded.map(r => r.info.fileName)).toEqual(['t2_406.json']);
        expect(split.foldedBatchLabels).toEqual(['406批']);
        expect(formatAssetBatchLabel(rows[0].info)).toBe('410批');
        expect(formatAssetBatchLabel(rows[3].info)).toBeNull();
    });

    it('视图默认状态包含 foldOldBatches=false 以兼容旧视图文件', () => {
        expect(EMPTY_VIEW_STATE.foldOldBatches).toBe(false);
    });
});
