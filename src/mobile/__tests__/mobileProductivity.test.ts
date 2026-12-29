import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { MobileApiError } from '../api';
import {
    clearMobileDetailCache,
    fetchAssetDetailsBatched,
    matchesSearchTokens,
    tokenizeSearchQuery,
} from '../searchHelpers';
import {
    clearRecentAssets,
    clearRecentSearches,
    createCompareGroupState,
    deleteCompareGroupState,
    deleteFilterPreset,
    getActiveCompareGroup,
    loadCompareState,
    loadFilterPresets,
    loadRecentAssets,
    loadRecentSearches,
    MAX_COMPARE_VEHICLES,
    MAX_RECENT_ASSETS,
    MAX_RECENT_SEARCHES,
    pruneCompareStateStaleFiles,
    pushRecentAsset,
    pushRecentSearch,
    removeRecentSearch,
    renameCompareGroupState,
    saveCompareState,
    saveFilterPreset,
    switchCompareGroupState,
    toggleActiveGroupPinnedFile,
    updateActiveGroupFiles,
} from '../storage';

describe('多词检索与分批详情拉取', () => {
    beforeEach(() => {
        clearMobileDetailCache();
    });

    it('tokenizeSearchQuery 与 matchesSearchTokens 支持任意词序 AND 匹配', () => {
        expect(tokenizeSearchQuery('   ')).toEqual([]);
        expect(tokenizeSearchQuery(' 轻卡  宁德 轻卡 H8E ')).toEqual(['轻卡', '宁德', 'h8e']);
        const tokens = tokenizeSearchQuery('宁德 轻卡');
        expect(matchesSearchTokens('远程轻卡 H8e 宁德时代 100kWh', tokens)).toBe(true);
        expect(matchesSearchTokens('远程轻卡 H8e 亿纬锂能', tokens)).toBe(false);
        expect(matchesSearchTokens('任意文本', [])).toBe(true);
    });

    it('fetchAssetDetailsBatched 限制并发 ≤ 6、复用缓存并支持离线快照降级', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const calls: string[] = [];

        const files = Array.from({ length: 14 }, (_, i) => `c-${i}.json`);
        const fetcher = async (fileName: string) => {
            calls.push(fileName);
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise((r) => setTimeout(r, 5));
            inFlight--;
            if (fileName === 'c-3.json') {
                throw new Error('network down');
            }
            return { productName: fileName, parameters: [{ group: '基本', name: 'k', value: fileName }] };
        };

        const first = await fetchAssetDetailsBatched(files, {
            concurrency: 6,
            fetcher,
            offlineSnapshots: {
                'c-3.json': {
                    fileName: 'c-3.json',
                    productName: '离线兜底车',
                    savedAtMs: 1,
                    detail: { parameters: [{ group: '基本', name: 'k', value: 'offline' }] },
                },
            },
        });
        expect(maxInFlight).toBeLessThanOrEqual(6);
        expect(first).toHaveLength(14);
        expect(first[3]).toMatchObject({ fileName: 'c-3.json', offline: true });
        expect(first[0]).toMatchObject({ fileName: 'c-0.json', offline: false });

        // 第二次追加 1 台新车时，已缓存的 13 台不应重复请求
        calls.length = 0;
        const second = await fetchAssetDetailsBatched(['c-0.json', 'c-1.json', 'c-new.json'], {
            fetcher,
        });
        expect(second).toHaveLength(3);
        expect(calls).toEqual(['c-new.json']);
    });

    it('fetchAssetDetailsBatched 遇到 401 鉴权错误时直接抛出而不吞掉或降级快照', async () => {
        const fetcher = async () => {
            throw new MobileApiError('auth', 401, '凭证已撤销');
        };
        await expect(
            fetchAssetDetailsBatched(['revoked.json'], {
                fetcher,
                offlineSnapshots: {
                    'revoked.json': {
                        fileName: 'revoked.json',
                        productName: '旧快照',
                        savedAtMs: 1,
                        detail: { parameters: [] },
                    },
                },
            }),
        ).rejects.toMatchObject({ kind: 'auth', status: 401 });
    });
});

describe('多对比组状态机与 20 车上限', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    it('平滑迁移旧版单一对比队列到默认组', () => {
        window.localStorage.setItem('vpw_mobile_compare_v1', JSON.stringify(['a.json', 'b.json']));
        const state = loadCompareState();
        expect(state.groups).toHaveLength(1);
        expect(getActiveCompareGroup(state).files).toEqual(['a.json', 'b.json']);
    });

    it('支持新建/切换/重命名/钉选基准车/删除兜底清空及跨组清理陈旧文件', () => {
        let state = loadCompareState();
        state = updateActiveGroupFiles(state, () => ['a.json', 'b.json', 'c.json']);
        state = toggleActiveGroupPinnedFile(state, 'b.json');
        expect(getActiveCompareGroup(state).pinnedFile).toBe('b.json');

        // 移出基准车时自动取消钉选
        state = updateActiveGroupFiles(state, (files) => files.filter((f) => f !== 'b.json'));
        expect(getActiveCompareGroup(state).pinnedFile).toBeNull();

        // 新建第二组并重命名
        const createdRes = createCompareGroupState(state, 'H8e 专项');
        expect(createdRes.created).not.toBeNull();
        state = createdRes.state;
        const g2Id = createdRes.created!.id;
        state = updateActiveGroupFiles(state, () => Array.from({ length: 25 }, (_, i) => `h-${i}.json`));
        // 上限 20 台
        expect(getActiveCompareGroup(state).files).toHaveLength(MAX_COMPARE_VEHICLES);
        state = renameCompareGroupState(state, g2Id, '轻卡 20 车');
        expect(getActiveCompareGroup(state).name).toBe('轻卡 20 车');

        // 切回第一组再保存持久化
        const firstId = state.groups[0].id;
        state = switchCompareGroupState(state, firstId);
        state = toggleActiveGroupPinnedFile(state, 'a.json');
        saveCompareState(state);
        const reloaded = loadCompareState();
        expect(reloaded.groups).toHaveLength(2);
        expect(getActiveCompareGroup(reloaded).pinnedFile).toBe('a.json');

        // 跨组清理陈旧文件时同时清除失效 pinnedFile
        const pruned = pruneCompareStateStaleFiles(reloaded, (f) => f !== 'a.json' && f !== 'h-0.json');
        expect(pruned.changed).toBe(true);
        expect(getActiveCompareGroup(pruned.state).files).toEqual(['c.json']);
        expect(getActiveCompareGroup(pruned.state).pinnedFile).toBeNull();
        expect(pruned.state.groups[1].files).toHaveLength(19);

        // 删除第二组后仅剩第一组，继续删除第一组兜底清空而非删光
        let single = deleteCompareGroupState(pruned.state, g2Id);
        expect(single.groups).toHaveLength(1);
        single = deleteCompareGroupState(single, firstId);
        expect(single.groups).toHaveLength(1);
        expect(single.groups[0].files).toEqual([]);
    });
});

describe('最近搜索词、最近看过与筛选预设', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    it('最近搜索词按域隔离、大小写去重置顶并限制 12 条', () => {
        for (let i = 1; i <= 14; i++) {
            pushRecentSearch('assets', `轻卡${i}`);
        }
        pushRecentSearch('global', 'H8e');
        pushRecentSearch('assets', '轻卡5');

        const assetsTerms = loadRecentSearches('assets');
        expect(assetsTerms).toHaveLength(MAX_RECENT_SEARCHES);
        expect(assetsTerms[0]).toBe('轻卡5');
        expect(loadRecentSearches('global')).toEqual(['H8e']);

        removeRecentSearch('assets', '轻卡5');
        expect(loadRecentSearches('assets')[0]).not.toBe('轻卡5');

        clearRecentSearches('assets');
        expect(loadRecentSearches('assets')).toEqual([]);
        expect(loadRecentSearches('global')).toEqual(['H8e']);
    });

    it('最近看过只存文件名与显示名且上限 12 条', () => {
        for (let i = 1; i <= 15; i++) {
            pushRecentAsset(`v-${i}.json`, `车型 ${i}`);
        }
        const list = loadRecentAssets();
        expect(list).toHaveLength(MAX_RECENT_ASSETS);
        expect(list[0].fileName).toBe('v-15.json');
        expect(Object.keys(list[0]).sort()).toEqual(['displayName', 'fileName', 'viewedAtMs']);

        clearRecentAssets();
        expect(loadRecentAssets()).toEqual([]);
    });

    it('筛选预设支持保存、读取与删除', () => {
        const saved = saveFilterPreset({
            name: '轻卡宁德',
            query: 'H8e',
            onlyStarred: false,
            onlyKeyVehicle: true,
            familyFilter: '轻卡',
            mfrFilter: '',
            batteryFilter: '宁德时代',
            levelFilter: '',
        });
        expect(saved).toHaveLength(1);
        expect(loadFilterPresets()[0]).toMatchObject({
            name: '轻卡宁德',
            familyFilter: '轻卡',
            batteryFilter: '宁德时代',
            onlyKeyVehicle: true,
        });
        deleteFilterPreset(saved[0].id);
        expect(loadFilterPresets()).toEqual([]);
    });
});
