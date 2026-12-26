import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VehicleParameter } from '../../types';
import type { AssetFileInfo } from '../assetManager';

// ==================== 内存虚拟文件系统（模拟 @tauri-apps/plugin-fs） ====================
const memFs = new Map<string, string>();

vi.mock('@tauri-apps/plugin-fs', () => ({
    exists: vi.fn(async (p: string) => {
        if (memFs.has(p)) return true;
        const prefix = p.endsWith('/') ? p : `${p}/`;
        for (const k of memFs.keys()) {
            if (k.startsWith(prefix)) return true;
        }
        return false;
    }),
    mkdir: vi.fn(async () => undefined),
    readTextFile: vi.fn(async (p: string) => {
        const v = memFs.get(p);
        if (v === undefined) throw new Error(`ENOENT: ${p}`);
        return v;
    }),
    writeTextFile: vi.fn(async (p: string, content: string) => {
        memFs.set(p, content);
    }),
    remove: vi.fn(async (p: string) => {
        memFs.delete(p);
    }),
    rename: vi.fn(async (oldP: string, newP: string) => {
        const v = memFs.get(oldP);
        if (v === undefined) throw new Error(`ENOENT: ${oldP}`);
        memFs.delete(oldP);
        memFs.set(newP, v);
    }),
    readDir: vi.fn(async (dir: string) => {
        const prefix = dir.endsWith('/') ? dir : `${dir}/`;
        const names = new Set<string>();
        for (const k of memFs.keys()) {
            if (!k.startsWith(prefix)) continue;
            const rest = k.slice(prefix.length);
            const first = rest.split('/')[0];
            if (first) names.add(first);
        }
        return Array.from(names).map(name => ({ name }));
    }),
}));

vi.mock('@tauri-apps/api/path', () => ({
    join: vi.fn(async (...parts: string[]) =>
        parts.filter(Boolean).join('/').replace(/\/+/g, '/'),
    ),
}));

import {
    buildAssetIdentity,
    classifyImportCandidatesV2,
    computeParamsContentHash,
    detectModelNameConflict,
    extractShortModelCode,
    isDeprecatedAssetFileName,
    matchCandidateAgainstLive,
    normalizeAnnouncementBatch,
    normalizeModelYear,
    type LiveAssetIndexEntry,
} from '../assetIdentity';
import {
    analyzeBatchChangeImpact,
    applyConflictStrategyToPlan,
    applyFieldMergePlan,
    buildFieldMergePlan,
    findCoreHardwareConflicts,
    mergeComplementaryFields,
    normalizeComparableParamValue,
} from '../assetMerge';
import {
    checkoutSnapshotAsNewAsset,
    commitAssetsBatch,
    commitSingleAsset,
    revertImportBatch,
    rollbackAssetToSnapshot,
} from '../assetCommit';
import {
    loadHistoryIndex,
    loadHistorySnapshot,
    loadImportBatches,
    pruneHistorySnapshots,
} from '../assetHistory';
import {
    buildStockMigrationPlan,
    executeStockMigration,
} from '../assetMigrationV2';
import {
    loadAssetFile,
    loadAssetMeta,
    loadAssetTags,
} from '../assetManager';
import { loadFacetValues } from '../assetFacets';

const p = (name: string, value: string | number, extra: Partial<VehicleParameter> = {}): VehicleParameter => ({
    id: `${name}-${String(value)}`,
    group: '基础信息',
    name,
    value,
    ...extra,
});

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

const mkLive = (over: Partial<AssetFileInfo> & { fileName: string }, groupKey = 'V8E'): LiveAssetIndexEntry => {
    const info = mkInfo(over);
    return {
        info,
        identity: buildAssetIdentity({
            fileName: info.fileName,
            productName: info.productName,
            groupKey,
            announceNos: info.announceNos,
            vehicleModel: info.vehicleModel,
            capacityRaw: info.capacityRaw,
            batteryBrandRaw: info.batteryBrandRaw,
            modelYearRaw: info.modelYearRaw,
            admissionLevelRaw: info.admissionLevelRaw,
            variant: info.variant,
        }),
    };
};

describe('assetIdentity（两段式身份与 4 场景槽位匹配）', () => {
    it('normalizeModelYear 正确归一多种年款写法', () => {
        expect(normalizeModelYear('2025款')).toBe('2025');
        expect(normalizeModelYear('25款')).toBe('2025');
        expect(normalizeModelYear('V6E 2026年款')).toBe('2026');
        expect(normalizeModelYear('50.23kWh')).toBeNull();
    });

    it('computeParamsContentHash 忽略顺序、空白、全半角括号与空值', () => {
        const h1 = computeParamsContentHash([
            p('动力电池包电量（kWh）', ' 50.23 '),
            p('续航里程', 280),
            p('空模板列', '   '),
        ]);
        const h2 = computeParamsContentHash([
            p('续航里程', '280'),
            p('动力电池包电量(kWh)', '50.23'),
        ]);
        expect(h1).toBe(h2);
        expect(h1).toHaveLength(16);
        const h3 = computeParamsContentHash([
            p('续航里程', '295'),
            p('动力电池包电量(kWh)', '50.23'),
        ]);
        expect(h3).not.toBe(h1);
    });

    it('同公告号不同电量或不同电池品牌判定为不同新款车', () => {
        const live = [
            mkLive({
                fileName: 'V8E_41.86.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '41.86',
                batteryBrandRaw: '宁德时代',
            }),
        ];
        const diffCap = buildAssetIdentity({
            fileName: 'V8E_50.23',
            productName: 'V8E 50.23',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德时代新能源科技股份有限公司',
        });
        expect(matchCandidateAgainstLive(diffCap, live).kind).toBe('distinct_new');

        const diffBrand = buildAssetIdentity({
            fileName: 'V8E_41.86_fd',
            productName: 'V8E 41.86 弗迪',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '41.86',
            batteryBrandRaw: '弗迪电池有限公司',
        });
        expect(matchCandidateAgainstLive(diffBrand, live).kind).toBe('distinct_new');
    });

    it('ZR 准入编号不再拆车，且产品名写法微调仍确定命中（带改名提示）', () => {
        const live = [
            mkLive({
                fileName: 'V8E_50.json',
                productName: 'V8E 老命名 (ZR202501)',
                announceNos: ['DNC5037XXYBEVGR5'],
                admissionNos: ['ZR202501'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                admissionLevelRaw: 'Ⅲ',
            }),
        ];
        const cand = buildAssetIdentity({
            fileName: 'V8E_新命名',
            productName: 'V8E 新系统导出命名 (ZR202599)',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德',
            admissionLevelRaw: 'Ⅲ',
        });
        const res = matchCandidateAgainstLive(cand, live);
        expect(res.kind).toBe('exact_match');
        expect(res.matchedFiles).toEqual(['V8E_50.json']);
        expect(res.productNameChanged).toBe(true);
    });

    it('场景② 初准转正（库里无等级 → 导入带 Ⅲ 级）原地升级不造重复车', () => {
        const live = [
            mkLive({
                fileName: 'V8E_初准.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                admissionLevelRaw: null,
            }),
        ];
        const cand = buildAssetIdentity({
            fileName: 'V8E_3级',
            productName: 'V8E Ⅲ',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德时代',
            admissionLevelRaw: 'Ⅲ',
        });
        const res = matchCandidateAgainstLive(cand, live);
        expect(res.kind).toBe('promote_upgrade');
        expect(res.matchedFiles).toEqual(['V8E_初准.json']);
        expect(res.promotedSlots?.admissionLevel).toBe('Ⅲ');
    });

    it('场景③ 跨等级开发（库里 Ⅲ 级 → 导入 Ⅰ 级）与跨年款（2025 → 2026）独立并存', () => {
        const live = [
            mkLive({
                fileName: 'V8E_3级.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                admissionLevelRaw: 'Ⅲ',
                modelYearRaw: '2025款',
            }),
        ];
        const level1 = buildAssetIdentity({
            fileName: 'V8E_1级',
            productName: 'V8E Ⅰ',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德时代',
            admissionLevelRaw: 'Ⅰ',
            modelYearRaw: '2025款',
        });
        expect(matchCandidateAgainstLive(level1, live).kind).toBe('distinct_new');

        const year2026 = buildAssetIdentity({
            fileName: 'V8E_2026',
            productName: 'V8E 2026款',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德时代',
            admissionLevelRaw: 'Ⅲ',
            modelYearRaw: '2026款',
        });
        expect(matchCandidateAgainstLive(year2026, live).kind).toBe('distinct_new');
    });

    it('场景④ 供应商无等级回导：单等级自动归属、多等级进 multi_slot_attach', () => {
        const liveSingle = [
            mkLive({
                fileName: 'V8E_3级.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                admissionLevelRaw: 'Ⅲ',
            }),
        ];
        const candNoLevel = buildAssetIdentity({
            fileName: 'V8E_供应商表',
            productName: 'V8E',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德时代',
            admissionLevelRaw: null,
        });
        const r1 = matchCandidateAgainstLive(candNoLevel, liveSingle);
        expect(r1.kind).toBe('supplier_attach');
        expect(r1.matchedFiles).toEqual(['V8E_3级.json']);

        const liveMulti = [
            ...liveSingle,
            mkLive({
                fileName: 'V8E_1级.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                admissionLevelRaw: 'Ⅰ',
            }),
        ];
        const r2 = matchCandidateAgainstLive(candNoLevel, liveMulti);
        expect(r2.kind).toBe('multi_slot_attach');
        expect(r2.matchedFiles).toEqual(['V8E_3级.json', 'V8E_1级.json']);
    });

    it('电量近似（50 vs 50.23）进疑似归属；无公告号车型按年款区分', () => {
        const live = [
            mkLive({
                fileName: 'V8E_50.23.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
            }),
        ];
        const nearCap = buildAssetIdentity({
            fileName: 'V8E_50',
            productName: 'V8E 50',
            groupKey: 'V8E',
            announceNos: ['DNC5037XXYBEVGR5'],
            capacityRaw: '50',
            batteryBrandRaw: '宁德时代',
        });
        expect(matchCandidateAgainstLive(nearCap, live).kind).toBe('suspect_partial');

        const liveNoAnnounce = [
            mkLive({
                fileName: 'X3_2025.json',
                productName: '新石器 X3 2025款',
                capacityRaw: '15.4',
                batteryBrandRaw: '宁德时代',
                modelYearRaw: '2025',
            }, 'X3'),
        ];
        const x3_2026 = buildAssetIdentity({
            fileName: 'X3_2026',
            productName: '新石器 X3 2026款',
            groupKey: 'X3',
            announceNos: [],
            capacityRaw: '15.4',
            batteryBrandRaw: '宁德时代',
            modelYearRaw: '2026',
        });
        expect(matchCandidateAgainstLive(x3_2026, liveNoAnnounce).kind).toBe('distinct_new');
    });

    it('classifyImportCandidatesV2 仅用活体建索引，且内容指纹命中直接判 unchanged', () => {
        const params = [
            p('公告号', 'DNC5037XXYBEVGR5'),
            p('动力电池包电量（kWh）', '50.23'),
            p('动力电池包厂商', '宁德时代'),
        ];
        const hash = computeParamsContentHash(params);
        const existing = [
            mkInfo({
                fileName: 'old_superseded.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                contentHash: '0000000000000000',
            }),
            mkInfo({
                fileName: 'live.json',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                contentHash: hash,
            }),
        ];
        const results = classifyImportCandidatesV2(
            [{ fileName: 'import1', productName: 'V8E', params, groupKey: 'V8E' }],
            existing,
            { 'old_superseded.json': { status: 'superseded' } },
            () => 'V8E',
        );
        expect(results[0].verdict).toBe('unchanged');
        expect(results[0].matchedFiles).toEqual(['live.json']);
    });
});

describe('assetMerge（字段级增量合并与 manual 人工精校保护）', () => {
    it('空值不抹有值、保留 old_only、保护 manual 人工精校字段', () => {
        const liveParams: VehicleParameter[] = [
            p('公告号', 'DNC5037'),
            p('续航里程', '280', { editedBy: 'import' }),
            p('货厢容积', '7.2', { editedBy: 'manual' }),
            p('人工备注配置', '加装尾板'),
            p('快充时间', ''),
        ];
        const incomingParams: VehicleParameter[] = [
            p('公告号', 'DNC5037'),
            p('续航里程', '295'),       // 普通系统更新
            p('货厢容积', '6.8'),       // 触碰 manual 字段
            p('快充时间', '0.5h'),      // fill_empty
            p('新增有效字段', '标配'),   // new_field
            p('空模板列', ''),          // 忽略
            p('人工备注配置', ''),      // 空值不抹有值
        ];

        const plan = buildFieldMergePlan(liveParams, incomingParams);
        expect(plan.category).toBe('conflict');
        expect(plan.summary.fillEmpty).toBe(1);
        expect(plan.summary.newField).toBe(1);
        expect(plan.summary.sourceConflict).toBe(1);
        expect(plan.summary.manualConflict).toBe(1);

        // 批量采纳普通冲突但继续保护 manual
        const adjusted = applyConflictStrategyToPlan(plan, 'use_new', false);
        const { mergedParams, diffSummary } = applyFieldMergePlan(liveParams, adjusted, 'V8E', '2026-11-22T12:00:00Z');
        const map = new Map(mergedParams.map(x => [x.name, x]));

        expect(map.get('续航里程')?.value).toBe('295');
        expect(map.get('货厢容积')?.value).toBe('7.2');          // manual 受保护！
        expect(map.get('货厢容积')?.editedBy).toBe('manual');
        expect(map.get('人工备注配置')?.value).toBe('加装尾板');  // 空值不抹有值！
        expect(map.get('快充时间')?.value).toBe('0.5h');
        expect(map.get('新增有效字段')?.value).toBe('标配');
        expect(map.has('空模板列')).toBe(false);
        expect(diffSummary).toEqual({ added: 2, modified: 1, protectedManual: 1 });
    });

    it('mergeComplementaryFields 仅补全空缺，绝不覆盖主活体已有值', () => {
        const winner = [p('续航里程', '300'), p('货厢容积', '')];
        const sibling = [p('续航里程', '260'), p('货厢容积', '7.5'), p('老独有字段', '有值')];
        const { mergedParams, filledCount } = mergeComplementaryFields(winner, [sibling], 'V8E');
        expect(filledCount).toBe(2);
        const map = new Map(mergedParams.map(x => [x.name, x.value]));
        expect(map.get('续航里程')).toBe('300');
        expect(map.get('货厢容积')).toBe('7.5');
        expect(map.get('老独有字段')).toBe('有值');
    });
});

describe('assetCommit & assetHistory & assetMigrationV2（原子提交、回滚、批次撤销与存量瘦身）', () => {
    const LIB = '/mock/lib';

    beforeEach(() => {
        memFs.clear();
    });

    it('更新活体先写 _history/ 快照并保留 createdAt；支持回滚、检出、批次撤销与历史清理', async () => {
        // 1. 首批导入新增 1 台车
        const b1 = await commitAssetsBatch(
            LIB,
            [{
                action: 'create',
                baseName: 'V8E_50',
                productName: 'V8E 50',
                parameters: [p('续航里程', '280')],
                source: 'batch-import',
            }],
            { recordBatch: { sourceFileName: 'full_v1.xlsx' }, nowIso: '2026-11-20T10:00:00.000Z' },
        );
        expect(b1.results[0].ok).toBe(true);
        const liveFile = b1.results[0].fileName;

        // 2. 第二批导入更新同一活体 + 新增 1 台车
        const b2 = await commitAssetsBatch(
            LIB,
            [
                {
                    action: 'update',
                    liveFileName: liveFile,
                    productName: 'V8E 50',
                    parameters: [p('续航里程', '300')],
                    source: 'batch-import',
                    sourceFile: 'full_v2.xlsx',
                    diffSummary: { added: 0, modified: 1, protectedManual: 0 },
                },
                {
                    action: 'create',
                    baseName: 'V6E_41',
                    productName: 'V6E 41',
                    parameters: [p('续航里程', '250')],
                    source: 'batch-import',
                },
            ],
            { recordBatch: { sourceFileName: 'full_v2.xlsx', skippedCount: 10 }, nowIso: '2026-11-22T10:00:00.000Z' },
        );
        expect(b2.batchId).toBeTruthy();

        // 验证活体保留 createdAt 且 revisionCount=2，历史索引有 1 条快照
        const liveSheet = await loadAssetFile(LIB, liveFile);
        expect(liveSheet?.createdAt).toBe('2026-11-20T10:00:00.000Z');
        expect(liveSheet?.revisionCount).toBe(2);
        expect(liveSheet?.data[0].value).toBe('300');

        const histIdx = await loadHistoryIndex(LIB);
        expect(histIdx[liveFile]).toHaveLength(1);
        const snap = histIdx[liveFile][0];
        const snapSheet = await loadHistorySnapshot(LIB, snap.relativePath);
        expect(snapSheet?.data[0].value).toBe('280');

        // 3. 检出历史快照为独立车型
        const checkedOut = await checkoutSnapshotAsNewAsset(LIB, snap, 'V8E_50_旧款检出', '老款');
        expect(checkedOut.ok).toBe(true);
        expect(checkedOut.fileName).toBe('V8E_50_旧款检出.json');

        // 4. 单车无损回滚 → 恢复 280，且把 300 也存进 _history/
        const rb = await rollbackAssetToSnapshot(LIB, liveFile, snap);
        expect(rb.ok).toBe(true);
        expect((await loadAssetFile(LIB, liveFile))?.data[0].value).toBe('280');
        expect((await loadHistoryIndex(LIB))[liveFile]).toHaveLength(2);

        // 5. 历史保留清理（只保留最近 1 版）
        const pruned = await pruneHistorySnapshots(LIB, 1);
        expect(pruned.removedCount).toBe(1);
        expect(pruned.remainingCount).toBe(1);

        // 6. 整批撤销第二批：V6E_41 移入 _archive/
        const batchesBefore = await loadImportBatches(LIB);
        expect(batchesBefore).toHaveLength(2);
        // 再建一个干净批次测试撤销
        const b3 = await commitAssetsBatch(
            LIB,
            [{
                action: 'update',
                liveFileName: liveFile,
                productName: 'V8E 50',
                parameters: [p('续航里程', '320')],
                source: 'batch-import',
            }],
            { recordBatch: { sourceFileName: 'full_v3.xlsx' }, nowIso: '2026-11-22T11:00:00.000Z' },
        );
        expect((await loadAssetFile(LIB, liveFile))?.data[0].value).toBe('320');
        const reverted = await revertImportBatch(LIB, b3.batchId!);
        expect(reverted.restoredUpdated).toBe(1);
        expect((await loadAssetFile(LIB, liveFile))?.data[0].value).toBe('280');
    });

    it('存量瘦身治理向导：合并同车旧版至 _history/、抢救标签别名与互补字段、批量归档废弃驳回并清洗冗余标签', async () => {
        // 准备 3 个文件：v1（带关键车型标签 + 别名 + 独有字段）、v2（最新活体，缺标签别名和独有字段）、rejected（驳回件）
        await commitSingleAsset(LIB, {
            action: 'create',
            baseName: 'V8E_old',
            productName: 'V8E old',
            parameters: [
                p('公告号', 'DNC5037'),
                p('动力电池包电量（kWh）', '50.23'),
                p('动力电池包厂商', '宁德时代'),
                p('货厢容积', '7.6'),
            ],
            source: 'batch-import',
        }, '2026-09-01T00:00:00.000Z');
        await commitSingleAsset(LIB, {
            action: 'create',
            baseName: 'V8E_new',
            productName: 'V8E new',
            parameters: [
                p('公告号', 'DNC5037'),
                p('动力电池包电量（kWh）', '50.23'),
                p('动力电池包厂商', '宁德时代'),
                p('产品等级标准', 'Ⅲ'),
                p('货厢容积', ''),
            ],
            source: 'batch-import',
        }, '2026-10-01T00:00:00.000Z');
        await commitSingleAsset(LIB, {
            action: 'create',
            baseName: 'ET50_rejected',
            productName: 'ET50',
            parameters: [p('审批状态', '驳回')],
            source: 'batch-import',
        }, '2026-08-01T00:00:00.000Z');

        memFs.set(`${LIB}/_asset_tags.json`, JSON.stringify({
            'V8E_old.json': ['关键车型', '主推', '上汽大通', '工作区导入'],
            'V8E_new.json': ['数据体检'],
        }));
        memFs.set(`${LIB}/_asset_meta.json`, JSON.stringify({
            'V8E_old.json': { status: 'superseded', alias: 'V8E 50度', groupName: 'V8E' },
        }));
        memFs.set(`${LIB}/_facet_values.json`, JSON.stringify({
            groupLevel: {},
            assetLevel: { 'V8E_old.json': { manufacturer: '上汽大通汽车有限公司' } },
        }));

        const infos: AssetFileInfo[] = [
            mkInfo({
                fileName: 'V8E_old.json',
                announceNos: ['DNC5037'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                updatedAt: '2026-09-01T00:00:00.000Z',
            }),
            mkInfo({
                fileName: 'V8E_new.json',
                announceNos: ['DNC5037'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                admissionLevelRaw: 'Ⅲ',
                updatedAt: '2026-10-01T00:00:00.000Z',
            }),
            mkInfo({
                fileName: 'ET50_rejected.json',
                approvalStatus: '驳回',
                updatedAt: '2026-08-01T00:00:00.000Z',
            }),
        ];

        const plan = buildStockMigrationPlan(
            infos,
            await loadAssetMeta(LIB),
            await loadAssetTags(LIB),
            undefined,
            await loadFacetValues(LIB),
        );
        expect(plan.mergeClusters).toHaveLength(1);
        expect(plan.mergeClusters[0].winner.fileName).toBe('V8E_new.json');
        expect(plan.mergeClusters[0].siblings.map(s => s.fileName)).toEqual(['V8E_old.json']);
        expect(plan.mergeClusters[0].rescuedTags).toContain('关键车型');
        expect(plan.mergeClusters[0].rescuedAlias).toBe('V8E 50度');
        expect(plan.archiveCandidates).toHaveLength(1);
        expect(plan.projectedLiveCount).toBe(1);

        const exec = await executeStockMigration(LIB, plan, {
            selectedMergeIds: plan.mergeClusters.map(c => c.id),
            selectedArchiveFiles: plan.archiveCandidates.map(c => c.info.fileName),
            mergeComplementary: true,
            cleanupLegacyTags: true,
        });

        expect(exec.errors).toEqual([]);
        expect(exec.mergedGroups).toBe(1);
        expect(exec.archivedHistoryCount).toBe(1);
        expect(exec.archivedDeprecatedCount).toBe(1);
        expect(exec.complementaryFieldsFilled).toBe(1);

        // 验证根目录只剩 V8E_new.json，旧版已进 _history/，互补字段、标签、别名、受控属性全部抢救成功
        expect(memFs.has(`${LIB}/V8E_old.json`)).toBe(false);
        expect(memFs.has(`${LIB}/ET50_rejected.json`)).toBe(false);
        expect(memFs.has(`${LIB}/V8E_new.json`)).toBe(true);

        const winnerSheet = await loadAssetFile(LIB, 'V8E_new.json');
        expect(winnerSheet?.data.find(x => x.name === '货厢容积')?.value).toBe('7.6');

        const finalTags = await loadAssetTags(LIB);
        expect(finalTags['V8E_new.json']).toEqual(['关键车型', '主推']); // 冗余厂商和来源标签已清除
        expect((await loadAssetMeta(LIB))['V8E_new.json']?.alias).toBe('V8E 50度');
        expect((await loadFacetValues(LIB)).assetLevel['V8E_new.json']?.manufacturer).toBe('上汽大通汽车有限公司');
        expect((await loadHistoryIndex(LIB))['V8E_new.json'].length).toBeGreaterThanOrEqual(1);
    });
});

describe('导入冲突与跨公告批次智能决策（4 条防误合规则）', () => {
    it('规则 1a：跨公告批次（399 → 410）且电机厂商/轮胎数量等关键零部件变更 → 建议新批次独立入库', () => {
        const liveParams = [
            p('公告号', 'SH5047XXYZFEVMZA'),
            p('公告批次', '399'),
            p('电机厂商', '中创（安徽）动力科技'),
            p('轮胎数量', '6+1'),
            p('驱动型式', '后置后驱(RR)'),
        ];
        const incomingParams = [
            p('公告号', 'SH5047XXYZFEVMZA'),
            p('公告批次', '410'),
            p('电机厂商', '上汽大通汽车有限公司'),
            p('轮胎数量', '6'),
            p('驱动型式', '后置后驱（RR）'),
        ];
        const plan = buildFieldMergePlan(liveParams, incomingParams);
        const impact = analyzeBatchChangeImpact(liveParams, incomingParams, plan);

        expect(normalizeAnnouncementBatch('第399批')).toBe('399');
        expect(impact.batchChanged).toBe(true);
        expect(impact.liveBatch).toBe('399');
        expect(impact.incomingBatch).toBe('410');
        expect(impact.coreHardwareConflicts).toContain('电机厂商');
        expect(impact.coreHardwareConflicts).toContain('轮胎数量');
        expect(impact.coreHardwareConflicts).not.toContain('驱动型式'); // 仅全半角括号差异，已去噪
        expect(impact.recommendNewAsset).toBe(true);
        expect(impact.suggestedVariant).toBe('410批');
    });

    it('规则 1b：跨公告批次（399 → 410）即使核心件一致且冲突 < 10，也统一默认按新批次独立款保留活体（存量 ≡ 导入幂等）', () => {
        const liveParams = [
            p('公告号', 'SH5047XXYZFEVMZA'),
            p('公告批次', '399'),
            p('电机厂商', '上汽大通'),
            p('申报联系人', '张三'),
            p('备注说明', '初版'),
        ];
        const incomingParams = [
            p('公告号', 'SH5047XXYZFEVMZA'),
            p('公告批次', '410'),
            p('电机厂商', '上汽大通'),
            p('申报联系人', '李四'),
            p('备注说明', '合规修订'),
        ];
        const plan = buildFieldMergePlan(liveParams, incomingParams);
        const impact = analyzeBatchChangeImpact(liveParams, incomingParams, plan);

        expect(impact.batchChanged).toBe(true);
        expect(impact.coreHardwareConflicts).toEqual([]);
        expect(impact.totalConflicts).toBe(2);
        expect(impact.recommendNewAsset).toBe(true);
        expect(impact.suggestedVariant).toBe('410批');
    });

    it('规则 1d：matchCandidateAgainstLive 跨批次返回 cross_batch_new，双批次并存后重复全量导入 100% 幂等跳过', () => {
        const params399 = [
            p('公告号', 'SH5047XXYZFEVMZA'),
            p('公告批次', '399'),
            p('动力电池包电量（kWh）', '81.12'),
            p('动力电池包厂商', '宁德时代'),
        ];
        const params410 = [
            p('公告号', 'SH5047XXYZFEVMZA'),
            p('公告批次', '410'),
            p('动力电池包电量（kWh）', '81.12'),
            p('动力电池包厂商', '宁德时代'),
        ];
        const existing399Only: AssetFileInfo[] = [
            mkInfo({
                fileName: '大拿T2-399.json',
                productName: '大拿T2 399',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '399',
                contentHash: computeParamsContentHash(params399),
            }),
        ];

        // 仅有 399 活体时导入 410：判定为 cross_batch_new（新批次独立入库），且保留旧批次引用供手动改为合并
        const firstImport = classifyImportCandidatesV2(
            [{ fileName: '大拿T2 410', productName: '大拿T2 410', params: params410, groupKey: 'T2' }],
            existing399Only,
            {},
            () => 'T2',
        );
        expect(firstImport[0].verdict).toBe('new');
        expect(firstImport[0].matchKind).toBe('cross_batch_new');
        expect(firstImport[0].matchedFiles).toEqual(['大拿T2-399.json']);
        expect(firstImport[0].suggestedVariant).toBe('410批');

        // 399 与 410 均作为活体入库后，再次全量导入同一份含 399 + 410 的表：100% 幂等全部 unchanged
        const existingBoth: AssetFileInfo[] = [
            ...existing399Only,
            mkInfo({
                fileName: '大拿T2-410.json',
                productName: '大拿T2 410',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '410',
                variant: '410批',
                contentHash: computeParamsContentHash(params410),
            }),
        ];
        const reImport = classifyImportCandidatesV2(
            [
                { fileName: '大拿T2 399', productName: '大拿T2 399', params: params399, groupKey: 'T2' },
                { fileName: '大拿T2 410', productName: '大拿T2 410', params: params410, groupKey: 'T2' },
            ],
            existingBoth,
            {},
            () => 'T2',
        );
        expect(reImport.map(r => r.verdict)).toEqual(['unchanged', 'unchanged']);
        expect(reImport[0].matchedFiles).toEqual(['大拿T2-399.json']);
        expect(reImport[1].matchedFiles).toEqual(['大拿T2-410.json']);
    });

    it('规则 5：存量瘦身与导入规则 100% 同源（【废弃】前缀归档、跨批次不合并、同批次车型代号/核心件冲突拦截）', () => {
        const infos: AssetFileInfo[] = [
            // 【废弃】前缀直接归档，不参与归并
            mkInfo({
                fileName: '【废弃】T2_old.json',
                productName: 'T2',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '399',
            }),
            // 跨批次（399 vs 410）必须保留双活体，不进 mergeClusters 也不进 suspectClusters
            mkInfo({
                fileName: 'T2_399.json',
                productName: '大拿T2 399',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '399',
            }),
            mkInfo({
                fileName: 'T2_410.json',
                productName: '大拿T2 410',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '410',
            }),
            // 同公告同批次但主车型代号不同（H8E vs H9E）→ 拦截进 suspectClusters
            mkInfo({
                fileName: 'H8E_400.json',
                productName: 'H8E 50.23',
                announceNos: ['HZK5030XXYBEV'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '400',
            }),
            mkInfo({
                fileName: 'H9E_400.json',
                productName: 'H9E 50.23',
                announceNos: ['HZK5030XXYBEV'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '400',
            }),
            // 同公告同批次但核心硬件冲突（电机厂商不同）→ 拦截进 suspectClusters
            mkInfo({
                fileName: 'V8E_405_a.json',
                productName: 'V8E 50.23 A',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '405',
            }),
            mkInfo({
                fileName: 'V8E_405_b.json',
                productName: 'V8E 50.23 B',
                announceNos: ['DNC5037XXYBEVGR5'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '405',
            }),
            // 同公告同批次且零核心硬件冲突 → 正常进 mergeClusters
            mkInfo({
                fileName: 'V6E_406_a.json',
                productName: 'V6E 41.86 A',
                announceNos: ['DNC5031XXYBEV'],
                capacityRaw: '41.86',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '406',
                updatedAt: '2026-10-01T00:00:00.000Z',
            }),
            mkInfo({
                fileName: 'V6E_406_b.json',
                productName: 'V6E 41.86 B',
                announceNos: ['DNC5031XXYBEV'],
                capacityRaw: '41.86',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '406',
                updatedAt: '2026-10-10T00:00:00.000Z',
            }),
        ];

        const paramsByFile: Record<string, VehicleParameter[]> = {
            'V8E_405_a.json': [p('电机厂商', '苏州汇川'), p('续航里程', '280')],
            'V8E_405_b.json': [p('电机厂商', '卧龙采埃孚'), p('续航里程', '280')],
            'V6E_406_a.json': [p('电机厂商', '苏州汇川'), p('备注说明', '初版')],
            'V6E_406_b.json': [p('电机厂商', '苏州汇川'), p('备注说明', '修订版')],
        };

        expect(findCoreHardwareConflicts(buildFieldMergePlan(paramsByFile['V8E_405_a.json'], paramsByFile['V8E_405_b.json']))).toEqual(['电机厂商']);

        const plan = buildStockMigrationPlan(infos, {}, {}, undefined, undefined, undefined, paramsByFile);
        expect(plan.archiveCandidates.map(c => c.info.fileName)).toEqual(['【废弃】T2_old.json']);
        expect(plan.mergeClusters).toHaveLength(1);
        expect(plan.mergeClusters[0].winner.fileName).toBe('V6E_406_b.json');
        expect(plan.mergeClusters[0].siblings.map(s => s.fileName)).toEqual(['V6E_406_a.json']);
        expect(plan.suspectClusters.some(s => s.reason.includes('H8E') && s.reason.includes('H9E'))).toBe(true);
        expect(plan.suspectClusters.some(s => s.reason.includes('电机厂商'))).toBe(true);
        // 跨批次 399 vs 410 不出现在任何归并或疑似簇中
        expect(plan.suspectClusters.some(s => s.files.some(f => f.fileName === 'T2_399.json'))).toBe(false);
    });

    it('规则 1c：库内同时存在 399 批与 410批（variant=410批）活体时，再次导入 410 批精准命中 410 批', () => {
        const live: LiveAssetIndexEntry[] = [
            mkLive({
                fileName: '大拿T2-399.json',
                productName: '大拿T2-SH5047XXYZFEVMZA',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '399',
                admissionLevelRaw: null,
            }, 'T2'),
            mkLive({
                fileName: '大拿T2-410.json',
                productName: '大拿T2 宁德时代 81.12 SH5047XXYZFEVMZA I',
                announceNos: ['SH5047XXYZFEVMZA'],
                capacityRaw: '81.12',
                batteryBrandRaw: '宁德时代',
                announcementBatchRaw: '410',
                admissionLevelRaw: 'Ⅰ',
                variant: '410批',
            }, 'T2'),
        ];
        const cand410 = buildAssetIdentity({
            fileName: '大拿T2 410',
            productName: '大拿T2 宁德时代新能源科技股份有限公司 81.12 SH5047XXYZFEVMZA Ⅰ',
            groupKey: 'T2',
            announceNos: ['SH5047XXYZFEVMZA'],
            capacityRaw: '81.12',
            batteryBrandRaw: '宁德时代',
            admissionLevelRaw: 'Ⅰ',
            announcementBatchRaw: '410',
        });
        const match = matchCandidateAgainstLive(cand410, live);
        expect(match.kind).toBe('exact_match');
        expect(match.matchedFiles).toEqual(['大拿T2-410.json']);
    });

    it('规则 2：同公告号但主车型代号不同（H8E vs H9E）降级疑似归属；V8E vs 远程V8E 正常命中', () => {
        expect(extractShortModelCode('H8E 宁德时代 50.23')).toBe('H8E');
        expect(extractShortModelCode('H9E 宁德时代 50.23')).toBe('H9E');
        expect(extractShortModelCode('远程V8E 宁德 66.67')).toBe('V8E');
        expect(extractShortModelCode('大拿T2-SH5047XXYZFEVMZA')).toBe('T2');
        expect(detectModelNameConflict('H8E 宁德时代', 'H9E 宁德时代')).toContain('H8E vs H9E');
        expect(detectModelNameConflict('V8E 宁德时代', '远程V8E 宁德')).toBeNull();

        const live = [
            mkLive({
                fileName: 'H9E.json',
                productName: 'H9E 宁德时代新能源科技股份有限公司 50.23',
                announceNos: ['HZK5030XXYBEV'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
            }, 'H9E'),
        ];
        const candH8E = buildAssetIdentity({
            fileName: 'H8E',
            productName: 'H8E 宁德时代新能源科技股份有限公司 50.23',
            groupKey: 'H8E',
            announceNos: ['HZK5030XXYBEV'],
            capacityRaw: '50.23',
            batteryBrandRaw: '宁德时代',
        });
        const res = matchCandidateAgainstLive(candH8E, live);
        expect(res.kind).toBe('suspect_partial');
        expect(res.reason).toContain('H8E vs H9E');
    });

    it('规则 3：文件名带【废弃】前缀的存量文件不参与活体查重索引', () => {
        expect(isDeprecatedAssetFileName('【废弃】V7E客运版-25款.json')).toBe(true);
        expect(isDeprecatedAssetFileName('V7E客运版-25款.json')).toBe(false);

        const existingInfos: AssetFileInfo[] = [
            mkInfo({
                fileName: '【废弃】V7E客运版-25款.json',
                productName: 'V7E客运版-25款',
                announceNos: ['JHC6507BEVR2'],
                capacityRaw: '50.23',
                batteryBrandRaw: '宁德时代',
            }),
        ];
        const [res] = classifyImportCandidatesV2(
            [{
                fileName: 'V7E客运版-25款',
                productName: 'V7E客运版-25款 宁德时代',
                groupKey: 'V7E',
                params: [
                    p('公告号', 'JHC6507BEVR2'),
                    p('动力电池包电量（kWh）', '50.23'),
                    p('动力电池包厂商', '宁德时代'),
                ],
            }],
            existingInfos,
            {},
            () => 'V7E',
        );
        expect(res.verdict).toBe('new');
        expect(res.matchedFiles).toEqual([]);
    });

    it('规则 4：纯全半角括号/分号/空白差异在字段合并中视为一致，不产生假冲突', () => {
        expect(normalizeComparableParamValue('后置后驱（RR）')).toBe(normalizeComparableParamValue('后置后驱(RR)'));
        const plan = buildFieldMergePlan(
            [p('驱动型式', '后置后驱(RR)'), p('轴荷（kg）', '1760； 2735')],
            [p('驱动型式', '后置后驱（RR）'), p('轴荷(kg)', '1760;2735')],
        );
        expect(plan.category).toBe('unchanged');
        expect(plan.summary.sourceConflict).toBe(0);
    });
});
