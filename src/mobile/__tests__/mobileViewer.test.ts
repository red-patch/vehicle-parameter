import { beforeEach, describe, expect, it, vi } from 'vitest';

// 兜底 Node 环境可能存在的无方法 localStorage
vi.hoisted(() => {
    if (typeof (globalThis.localStorage as Storage | undefined)?.setItem !== 'function') {
        const mem = new Map<string, string>();
        const fake: Storage = {
            getItem: (k) => mem.get(k) ?? null,
            setItem: (k, v) => void mem.set(k, String(v)),
            removeItem: (k) => void mem.delete(k),
            clear: () => mem.clear(),
            key: (i) => Array.from(mem.keys())[i] ?? null,
            get length() {
                return mem.size;
            },
        };
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fake });
        Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fake });
    }
});

import {
    buildCompareMatrix,
    COMPARE_SUMMARY_MAX_DIFFS,
    generateCompareTextSummary,
    generateSingleVehicleCardHtml,
    generateStandaloneCompareHtml,
} from '../compareReport';
import {
    loadOfflineEnabled,
    loadOfflineSnapshots,
    MAX_OFFLINE_SNAPSHOTS,
    purgeAllOfflineSnapshots,
    saveOfflineEnabled,
    saveOfflineSnapshot,
} from '../storage';
import { fetchAssets } from '../api';
import {
    buildMobileDisambiguatedLabels,
    compactMobileCompareLabel,
    diffParamsAgainstSnapshot,
    pruneStaleCompareList,
    resolveMobileAsset,
} from '../assetHelpers';
import type { MobileAssetSummary } from '../types';

describe('移动端对比报告与矩阵', () => {
    it('准确识别差异项与全空项，并生成防 XSS 转义的独立 HTML', () => {
        const entries = [
            {
                fileName: 'a.json',
                productName: '车型 <A>',
                detail: {
                    parameters: [
                        { group: '基本', name: '整备质量', value: '1850' },
                        { group: '基本', name: '电池容量', value: '86.55' },
                        { group: '基本', name: '备注', value: '' },
                    ],
                },
            },
            {
                fileName: 'b.json',
                productName: '车型 B',
                detail: {
                    parameters: [
                        { group: '基本', name: '整备质量', value: '1850' },
                        { group: '基本', name: '电池容量', value: '100.07' },
                        { group: '基本', name: '备注', value: '' },
                    ],
                },
            },
        ];

        const rows = buildCompareMatrix(entries);
        const weight = rows.find((r) => r.name === '整备质量')!;
        const cap = rows.find((r) => r.name === '电池容量')!;
        const note = rows.find((r) => r.name === '备注')!;

        expect(weight.hasDiff).toBe(false);
        expect(cap.hasDiff).toBe(true);
        expect(note.allEmpty).toBe(true);

        const html = generateStandaloneCompareHtml(entries, rows, true);
        expect(html).toContain('车型 &lt;A&gt;');
        expect(html).toContain('电池容量');
        expect(html).not.toContain('整备质量'); // onlyDiff=true 时排除一致项

        const summary = generateCompareTextSummary(entries, rows);
        expect(summary).toContain('电池容量');
        expect(summary).toContain('86.55');
        expect(summary).toContain('100.07');

        const cardHtml = generateSingleVehicleCardHtml('车型 <A>', entries[0].detail, {
            id: 'bid',
            name: '投标核心字段',
            fields: ['电池容量'],
        });
        expect(cardHtml).toContain('车型 &lt;A&gt;');
        expect(cardHtml).toContain('投标核心字段');
        expect(cardHtml).toContain('86.55');
        expect(cardHtml).not.toContain('整备质量');
    });

    it('generateCompareTextSummary 放宽至最多输出 80 条差异', () => {
        const makeParams = (prefix: string) =>
            Array.from({ length: 95 }, (_, i) => ({
                group: '参数',
                name: `字段${i + 1}`,
                value: `${prefix}-${i + 1}`,
            }));
        const entries = [
            { fileName: 'a.json', productName: '车 A', detail: { parameters: makeParams('A') } },
            { fileName: 'b.json', productName: '车 B', detail: { parameters: makeParams('B') } },
        ];
        const rows = buildCompareMatrix(entries);
        const summary = generateCompareTextSummary(entries, rows);
        expect(summary).toContain(`共 95 项，展示前 ${COMPARE_SUMMARY_MAX_DIFFS} 项`);
        expect(summary).toContain('• 字段80：');
        expect(summary).not.toContain('• 字段81：');
    });
});

describe('移动端离线快照边界（ADR-0004）', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    it('默认严格关闭，未开启时不允许写入任何离线快照', () => {
        expect(loadOfflineEnabled()).toBe(false);
        const res = saveOfflineSnapshot('a.json', '车 A', { parameters: [] });
        expect(res.ok).toBe(false);
        expect(Object.keys(loadOfflineSnapshots())).toHaveLength(0);
    });

    it('开启后硬上限 30 台车，存储配额满时如实报错，关闭或清空时立即抹除全部快照', () => {
        saveOfflineEnabled(true);
        for (let i = 0; i < MAX_OFFLINE_SNAPSHOTS; i++) {
            const r = saveOfflineSnapshot(`car-${i}.json`, `车 ${i}`, { parameters: [] });
            expect(r.ok).toBe(true);
        }
        const overflow = saveOfflineSnapshot('car-overflow.json', '超限车', { parameters: [] });
        expect(overflow.ok).toBe(false);
        expect(Object.keys(loadOfflineSnapshots())).toHaveLength(MAX_OFFLINE_SNAPSHOTS);

        purgeAllOfflineSnapshots();
        expect(Object.keys(loadOfflineSnapshots())).toHaveLength(0);

        const setItemSpy = vi.spyOn(window.localStorage, 'setItem').mockImplementationOnce(() => {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
        });
        const quotaFail = saveOfflineSnapshot('car-quota.json', '配额满车', { parameters: [] });
        expect(quotaFail.ok).toBe(false);
        expect(quotaFail.reason).toContain('存储空间不足');
        setItemSpy.mockRestore();

        saveOfflineSnapshot('car-0.json', '车 0', { parameters: [] });
        expect(Object.keys(loadOfflineSnapshots())).toHaveLength(1);
        // 关闭总开关自动清空已有快照
        saveOfflineEnabled(false);
        expect(Object.keys(loadOfflineSnapshots())).toHaveLength(0);
    });
});

describe('移动端 API 错误分类', () => {
    it('精准区分 401 撤销 / 503 暂停 / 502 中继离线', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');

        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ error: '未配对或凭证已失效' }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
        await expect(fetchAssets()).rejects.toMatchObject({
            kind: 'auth',
            status: 401,
        });

        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ error: '服务已暂停' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
        await expect(fetchAssets()).rejects.toMatchObject({
            kind: 'paused',
            status: 503,
        });

        fetchMock.mockResolvedValueOnce(
            new Response(JSON.stringify({ error: 'offline' }), {
                status: 502,
                headers: { 'Content-Type': 'application/json' },
            }),
        );
        await expect(fetchAssets()).rejects.toMatchObject({
            kind: 'offline',
            status: 502,
        });

        fetchMock.mockRestore();
    });
});

describe('移动端资产治理 2.0 同步（别名 / 车型族群 / 对比自清理 / 只读快照 Diff）', () => {
    const sampleAsset = (overrides: Partial<MobileAssetSummary> = {}): MobileAssetSummary => ({
        fileName: 'v6e.json',
        productName: 'V6E 宁德时代新能源科技股份有限公司 41.86 AAA111 Ⅱ',
        updatedAt: '2026-11-22T10:00:00Z',
        totalParams: 100,
        filledParams: 82,
        announceNos: ['AAA111'],
        vehicleModel: 'V6E',
        hasAdmissionInfo: true,
        approvalStatus: '已审核',
        manufacturerRaw: '吉利四川商用车有限公司',
        vehicleFamilyRaw: '中面',
        batteryBrandRaw: '宁德时代新能源科技股份有限公司',
        capacityRaw: '41.86（1/3C）',
        admissionLevelRaw: 'VI',
        modelYearRaw: '2026年款',
        admissionNos: [],
        revisionCount: 3,
        ...overrides,
    });

    it('resolveMobileAsset 优先取别名、资产级族群覆盖与词表归一厂商', () => {
        const resolved = resolveMobileAsset(
            sampleAsset(),
            { 'v6e.json': { alias: '远程 V6E 41.86度' } },
            { 'v6e.json': ['关键车型'] },
            {
                vocab: {
                    vehicleFamily: ['大面', '中面', '轻卡'],
                    manufacturer: [{ name: '远程新能源', aliases: ['吉利四川商用车有限公司'] }],
                    batteryBrand: [{ name: '宁德时代', aliases: ['宁德时代新能源科技股份有限公司'] }],
                },
                values: {
                    assetLevel: { 'v6e.json': { vehicleFamily: '大面' } },
                },
            },
        );
        expect(resolved.displayName).toBe('远程 V6E 41.86度');
        expect(resolved.isAliased).toBe(true);
        expect(resolved.vehicleFamily).toBe('大面'); // 资产级覆盖胜过 vehicleFamilyRaw
        expect(resolved.manufacturer).toBe('远程新能源');
        expect(resolved.batteryBrand).toBe('宁德时代');
        expect(resolved.capacityLabel).toBe('41.86 kWh');
        expect(resolved.admissionLevel).toBe('Ⅳ'); // VI → Ⅳ
        expect(resolved.modelYear).toBe('2026款');
        expect(resolved.isKeyVehicle).toBe(true);
        expect(resolved.completenessPct).toBe(82);
    });

    it('pruneStaleCompareList 清理已迁移/归档旧文件但保留有离线快照的项', () => {
        const assetsByFile = new Map([['live.json', sampleAsset({ fileName: 'live.json' })]]);
        const offline = {
            'offline-only.json': {
                fileName: 'offline-only.json',
                productName: '离线车',
                savedAtMs: 1,
                detail: { parameters: [] },
            },
        };
        expect(
            pruneStaleCompareList(['live.json', 'archived.json', 'offline-only.json'], assetsByFile, offline),
        ).toEqual(['live.json', 'offline-only.json']);
    });

    it('diffParamsAgainstSnapshot 精准识别历史快照相对当前活体的新增/移除/变更', () => {
        const snap = [
            { group: '基本', name: '电量', value: '41.86' },
            { group: '基本', name: '旧备注', value: '初准' },
            { group: '基本', name: '轴距', value: '3100' },
        ];
        const live = [
            { group: '基本', name: '电量', value: '50.23' },
            { group: '基本', name: '轴距', value: '3100' },
            { group: '准入', name: '准入等级', value: 'Ⅲ' },
        ];
        const diff = diffParamsAgainstSnapshot(live, snap);
        expect(diff).toEqual([
            { key: '基本::电量', group: '基本', name: '电量', kind: 'changed', before: '41.86', after: '50.23' },
            { key: '基本::旧备注', group: '基本', name: '旧备注', kind: 'removed', before: '初准', after: '' },
            { key: '准入::准入等级', group: '准入', name: '准入等级', kind: 'added', before: '', after: 'Ⅲ' },
        ]);
    });

    it('compactMobileCompareLabel 剥离冗长法人后缀、保留用户别名', () => {
        expect(
            compactMobileCompareLabel('V8E 宁德时代新能源科技股份有限公司 50.23 DNC5037XXYBEVGR5 Ⅱ', false),
        ).toBe('V8E 宁德时代 50.23 DNC5037XXYBEVGR5 Ⅱ');
        expect(compactMobileCompareLabel('远程 V8E 50度', true)).toBe('远程 V8E 50度');
    });

    it('buildMobileDisambiguatedLabels 自动剥离公共前缀、只留组内真正区分维度', () => {
        const a1 = sampleAsset({
            fileName: 'v8e-1.json',
            productName: 'V8E 宁德时代新能源科技股份有限公司 50.23 DNC5037XXYBEVGR5 Ⅱ',
            capacityRaw: '50.23',
            admissionLevelRaw: 'Ⅱ',
            announceNos: ['DNC5037XXYBEVGR5'],
            admissionNos: ['ZR202609160001'],
        });
        const a2 = sampleAsset({
            fileName: 'v8e-2.json',
            productName: 'V8E 宁德时代新能源科技股份有限公司 50.23 DNC5037XXYBEVGR5 Ⅱ (ZR202509280007)',
            capacityRaw: '50.23',
            admissionLevelRaw: 'Ⅱ',
            announceNos: ['DNC5037XXYBEVGR5'],
            admissionNos: ['ZR202509280007'],
        });
        const e6 = sampleAsset({
            fileName: 'e6.json',
            productName: 'E6 宁德时代新能源科技股份有限公司 50.23 HZK5030 Ⅱ',
            capacityRaw: '50.23',
            admissionLevelRaw: 'Ⅱ',
            announceNos: ['HZK5030'],
            admissionNos: ['ZR20230001'],
        });

        const r1 = resolveMobileAsset(a1, {}, {}, {});
        const r2 = resolveMobileAsset(a2, {}, {}, {});
        const r3 = resolveMobileAsset(e6, {}, {}, {});

        const labels = buildMobileDisambiguatedLabels([
            { fileName: a1.fileName, displayName: r1.displayName, resolved: r1 },
            { fileName: a2.fileName, displayName: r2.displayName, resolved: r2 },
            { fileName: e6.fileName, displayName: r3.displayName, resolved: r3 },
        ]);

        // 两台同前缀 V8E 只留准入号尾码区分，单台 E6 直接显示 E6
        expect(labels).toEqual(['V8E · ZR…0001', 'V8E · ZR…0007', 'E6']);

        // 同车型不同电量 → 直接以电量区分
        const c1 = sampleAsset({ fileName: 'v6-41.json', productName: 'V6E 宁德时代 41.86', capacityRaw: '41.86', admissionNos: [] });
        const c2 = sampleAsset({ fileName: 'v6-50.json', productName: 'V6E 宁德时代 50.23', capacityRaw: '50.23', admissionNos: [] });
        const rc1 = resolveMobileAsset(c1, {}, {}, {});
        const rc2 = resolveMobileAsset(c2, {}, {}, {});
        expect(
            buildMobileDisambiguatedLabels([
                { fileName: c1.fileName, displayName: rc1.displayName, resolved: rc1 },
                { fileName: c2.fileName, displayName: rc2.displayName, resolved: rc2 },
            ]),
        ).toEqual(['V6E · 41.86度', 'V6E · 50.23度']);
    });
});
