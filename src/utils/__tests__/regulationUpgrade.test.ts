import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
            setItem: (k: string, v: string) => { store.set(k, String(v)); },
            removeItem: (k: string) => { store.delete(k); },
            clear: () => { store.clear(); },
            key: (i: number) => Array.from(store.keys())[i] ?? null,
            get length() { return store.size; },
        },
    });
});

import {
    applyVerifyResult,
    emptyRecord,
    hasVerifyUpdates,
    isGbStandardNo,
    isSameDirectoryPath,
    regulationRecordKey,
    resolveRegulationRoot,
    type SamrStandardItem,
} from '../regulationTypes';
import { useRegulationStore } from '../../store/regulationStore';

describe('法规标准库升级：路径派生、SAMR 回填与 store 操作', () => {
    it('resolveRegulationRoot 跨平台拼接固定子目录「法规标准」', () => {
        expect(resolveRegulationRoot('/Users/ethan/vpw')).toBe('/Users/ethan/vpw/法规标准');
        expect(resolveRegulationRoot('/Users/ethan/vpw/')).toBe('/Users/ethan/vpw/法规标准');
        expect(resolveRegulationRoot('D:\\work\\vpw\\')).toBe('D:\\work\\vpw\\法规标准');
        expect(resolveRegulationRoot('')).toBe('');
        expect(resolveRegulationRoot(null)).toBe('');
    });

    it('isSameDirectoryPath 忽略斜杠方向与尾斜杠差异', () => {
        expect(isSameDirectoryPath('/a/b/法规标准/', '/a/b/法规标准')).toBe(true);
        expect(isSameDirectoryPath('C:\\a\\b\\', 'C:/a/b')).toBe(true);
        expect(isSameDirectoryPath('/a/b', '/a/c')).toBe(false);
        expect(isSameDirectoryPath('', '')).toBe(false);
    });

    it('isGbStandardNo 只匹配 GB / GB/T / GB/Z 国标', () => {
        expect(isGbStandardNo('GB 1589')).toBe(true);
        expect(isGbStandardNo('GB/T 34590.1')).toBe(true);
        expect(isGbStandardNo('GB/Z 43202')).toBe(true);
        expect(isGbStandardNo('ISO 26262')).toBe(false);
        expect(isGbStandardNo('DB4403/T 357')).toBe(false);
        expect(isGbStandardNo('T/CSAE 286.2')).toBe(false);
    });

    it('applyVerifyResult 回填废止/替代状态时自动锁定 statusOverridden，且不覆盖已有中文名', () => {
        const local = emptyRecord({
            standardNo: 'GB 1589',
            year: '2016',
            title: '本地已校对标题',
            status: '现行',
            statusOverridden: false,
            publishedAt: null,
            effectiveAt: '2016-07-26',
        });
        const official: SamrStandardItem = {
            id: 'ABC',
            fullCode: 'GB 1589-2016',
            standardNo: 'GB 1589',
            year: '2016',
            title: '官网标题',
            status: '已被替代',
            rawStatus: '被代替',
            publishedAt: '2016-07-26',
            effectiveAt: '2016-07-26',
            nature: '强制性',
            detailUrl: 'https://std.samr.gov.cn/gb/search/gbDetailed?id=ABC',
        };

        expect(hasVerifyUpdates(local, official)).toBe(true);
        const merged = applyVerifyResult(local, official);
        expect(merged.title).toBe('本地已校对标题');
        expect(merged.publishedAt).toBe('2016-07-26');
        expect(merged.status).toBe('已被替代');
        expect(merged.statusOverridden).toBe(true);
        expect(hasVerifyUpdates(merged, official)).toBe(false);
    });

    it('store 批量设主题域（追加与替换）、忽略/恢复文件与改号替换旧键', () => {
        const r1 = emptyRecord({ standardNo: 'GB 1589', year: '2016', title: '外廓', domains: ['整车安全'] });
        const r2 = emptyRecord({ standardNo: 'GB 7258', year: '2017', title: '运行安全', domains: [] });
        useRegulationStore.setState({
            sidecar: {
                version: '1.0',
                rootPath: '/tmp/reg',
                vocab: { levels: ['国标'], domains: ['整车安全', '智能驾驶'] },
                sites: [],
                records: [r1, r2],
                ignoredFiles: [],
            },
        });

        const k1 = regulationRecordKey(r1);
        const k2 = regulationRecordKey(r2);

        // 追加主题域
        useRegulationStore.getState().batchUpdateDomains([k1, k2], ['智能驾驶'], 'add');
        const afterAdd = useRegulationStore.getState().sidecar.records;
        expect(afterAdd.find(r => r.standardNo === 'GB 1589')?.domains).toEqual(['整车安全', '智能驾驶']);
        expect(afterAdd.find(r => r.standardNo === 'GB 7258')?.domains).toEqual(['智能驾驶']);

        // 替换主题域
        useRegulationStore.getState().batchUpdateDomains([k1], ['信息安全'], 'replace');
        expect(
            useRegulationStore.getState().sidecar.records.find(r => r.standardNo === 'GB 1589')?.domains,
        ).toEqual(['信息安全']);

        // 修改标准号/年份时传入 previousKey，替换旧条目不残留重复
        const renamed = { ...r2, year: '2025' };
        useRegulationStore.getState().upsertRecord(renamed, k2);
        const recs = useRegulationStore.getState().sidecar.records;
        expect(recs.filter(r => r.standardNo === 'GB 7258')).toHaveLength(1);
        expect(recs.find(r => r.standardNo === 'GB 7258')?.year).toBe('2025');

        // 忽略与取消忽略
        useRegulationStore.getState().ignoreFiles(['研报.pdf', '草稿.pdf']);
        expect(useRegulationStore.getState().sidecar.ignoredFiles).toEqual(['研报.pdf', '草稿.pdf']);
        useRegulationStore.getState().unignoreFile('研报.pdf');
        expect(useRegulationStore.getState().sidecar.ignoredFiles).toEqual(['草稿.pdf']);
    });
});
