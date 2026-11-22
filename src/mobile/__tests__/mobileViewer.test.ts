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

    it('开启后硬上限 10 台车，关闭或清空时立即抹除全部快照', () => {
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
