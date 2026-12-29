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

import type { ResolvedMobileAsset } from '../assetHelpers';
import { resolveViewportState } from '../hooks/useMobileViewport';
import {
    buildGlobalQuickSearchResults,
    getRouteLabel,
    MAX_QSEARCH_ANNOUNCEMENTS,
    MAX_QSEARCH_ASSETS,
    MAX_QSEARCH_REGULATIONS,
    MOBILE_LABS,
} from '../navigation';
import {
    DEFAULT_MOBILE_ROUTE,
    loadLastRoute,
    loadLayoutOverride,
    loadRecentModules,
    MAX_RECENT_MODULES,
    pushRecentModule,
    saveLastRoute,
    saveLayoutOverride,
} from '../storage';
import { isNewerRemoteBuild, shouldShowUpdateBanner } from '../version';
import type { MobileAnnouncementInfo, MobileRegulationRecord } from '../types';

describe('iPhone Duo 三态视口解析', () => {
    it('按 640px / 900px 断点准确划分 compact / medium / expanded', () => {
        expect(resolveViewportState(382, 'auto')).toEqual({
            tier: 'compact',
            isCompact: true,
            isSplit: false,
            isExpanded: false,
        });
        expect(resolveViewportState(594, 'auto').tier).toBe('compact');
        expect(resolveViewportState(640, 'auto')).toEqual({
            tier: 'medium',
            isCompact: false,
            isSplit: true,
            isExpanded: false,
        });
        expect(resolveViewportState(669, 'auto').isSplit).toBe(true);
        expect(resolveViewportState(899, 'auto').tier).toBe('medium');
        expect(resolveViewportState(900, 'auto')).toEqual({
            tier: 'expanded',
            isCompact: false,
            isSplit: true,
            isExpanded: true,
        });
        expect(resolveViewportState(951, 'auto').isExpanded).toBe(true);
    });

    it('支持手动覆盖单栏 / 双栏而不篡改真实视口 tier', () => {
        expect(resolveViewportState(382, 'split')).toEqual({
            tier: 'compact',
            isCompact: false,
            isSplit: true,
            isExpanded: false,
        });
        expect(resolveViewportState(951, 'single')).toEqual({
            tier: 'expanded',
            isCompact: true,
            isSplit: false,
            isExpanded: false,
        });
        expect(resolveViewportState(669, 'single').isSplit).toBe(false);
    });
});

describe('移动端路由记忆、最近使用与布局覆盖持久化', () => {
    beforeEach(() => {
        window.localStorage.clear();
    });

    it('默认路由指向查数车型页，读写非法值自动回退默认', () => {
        expect(loadLastRoute()).toEqual(DEFAULT_MOBILE_ROUTE);
        saveLastRoute({ space: 'labs', lookupView: 'compare', activeLab: 'turning' });
        expect(loadLastRoute()).toEqual({
            space: 'labs',
            lookupView: 'compare',
            activeLab: 'turning',
        });

        window.localStorage.setItem('vpw_mobile_last_route_v1', '{"space":"bad","activeLab":"x"}');
        expect(loadLastRoute()).toEqual(DEFAULT_MOBILE_ROUTE);
    });

    it('最近使用按 key 去重并置顶，上限 6 条', () => {
        for (let i = 1; i <= 7; i++) {
            pushRecentModule({
                key: `m${i}`,
                space: i % 2 === 0 ? 'survey' : 'lookup',
                lookupView: i % 2 === 0 ? undefined : 'assets',
                label: `M${i}`,
                visitedAtMs: i,
            });
        }
        const afterSeven = loadRecentModules();
        expect(afterSeven).toHaveLength(MAX_RECENT_MODULES);
        expect(afterSeven).toHaveLength(6);
        expect(afterSeven.map((x) => x.key)).toEqual(['m7', 'm6', 'm5', 'm4', 'm3', 'm2']);

        pushRecentModule({ key: 'm3', space: 'lookup', lookupView: 'assets', label: 'M3', visitedAtMs: 99 });
        expect(loadRecentModules().map((x) => x.key)).toEqual(['m3', 'm7', 'm6', 'm5', 'm4', 'm2']);
    });

    it('持久化折叠屏布局覆盖偏好', () => {
        expect(loadLayoutOverride()).toBe('auto');
        saveLayoutOverride('split');
        expect(loadLayoutOverride()).toBe('split');
        saveLayoutOverride('single');
        expect(loadLayoutOverride()).toBe('single');
    });
});

describe('模块注册表与跨三域全局快搜', () => {
    it('完整登记 9 个实验室（第一批 5 个 + 第二批 4 个，含货箱设计）', () => {
        expect(MOBILE_LABS).toHaveLength(9);
        expect(MOBILE_LABS.filter((l) => l.batch === 1)).toHaveLength(5);
        expect(MOBILE_LABS.filter((l) => l.batch === 2)).toHaveLength(4);
        expect(getRouteLabel({ space: 'lookup', lookupView: 'regulations', activeLab: 'dock-fit' }, false)).toBe('资料');
        expect(getRouteLabel({ space: 'lookup', lookupView: 'regulations', activeLab: 'dock-fit' }, true)).toBe('法规');
        expect(getRouteLabel({ space: 'labs', lookupView: 'assets', activeLab: 'dock-fit' }, true)).toBe('月台适配');
        expect(getRouteLabel({ space: 'labs', lookupView: 'assets', activeLab: 'cargo-box' }, true)).toBe('货箱设计');
    });

    it('同时命中车型资产、公告记录、法规标准与仿真实验室', () => {
        const resolvedAssets: ResolvedMobileAsset[] = [
            {
                asset: {
                    fileName: 'v6e.json',
                    productName: '远程星享 V6E 厢式物流车',
                    updatedAt: null,
                    totalParams: 100,
                    filledParams: 90,
                    announceNos: ['ZQC202600'],
                    vehicleModel: 'DNC5031',
                    hasAdmissionInfo: true,
                    approvalStatus: '已审核',
                    manufacturerRaw: '吉利四川商用车',
                    batteryBrandRaw: '宁德时代',
                    capacityRaw: '41.86 kWh',
                    admissionLevelRaw: 'I 类',
                    admissionNos: [],
                },
                displayName: '远程星享 V6E',
                isAliased: true,
                manufacturer: '吉利',
                vehicleFamily: '微面',
                batteryBrand: '宁德时代',
                capacityLabel: '41.86 kWh',
                admissionLevel: 'I 类',
                modelYear: '2026',
                isKeyVehicle: true,
                completenessPct: 90,
            },
        ];
        const announcements: MobileAnnouncementInfo[] = [
            {
                jsonFile: 'ann.json',
                announceNo: 'ZQC202600',
                batch: '第388批',
                vehicleName: '远程星享 V6E 纯电动',
                importedAt: null,
                sourceUrl: null,
                hasPdf: true,
                pdfFile: 'ann.pdf',
                paramCount: 20,
                orphan: false,
            },
        ];
        const regulations: MobileRegulationRecord[] = [
            {
                standardNo: 'GB 1589',
                year: '2016',
                title: '汽车外廓尺寸限值',
                level: '强制性国标',
                domains: ['月台适配与尺寸'],
                publishedAt: null,
                effectiveAt: null,
                status: '现行',
                replaces: [],
                fileName: null,
                note: '',
            },
        ];

        const hitVehicle = buildGlobalQuickSearchResults({
            query: 'zqc2026',
            resolvedAssets,
            announcements,
            regulations,
        });
        expect(hitVehicle.assets).toHaveLength(1);
        expect(hitVehicle.announcements).toHaveLength(1);

        const hitDock = buildGlobalQuickSearchResults({
            query: '月台',
            resolvedAssets,
            announcements,
            regulations,
        });
        expect(hitDock.regulations).toHaveLength(1);
        expect(hitDock.labs.some((l) => l.id === 'dock-fit')).toBe(true);

        const emptyQuery = buildGlobalQuickSearchResults({
            query: '  ',
            resolvedAssets,
            announcements,
            regulations,
        });
        expect(emptyQuery.assets).toHaveLength(0);
        expect(emptyQuery.labs).toHaveLength(6);

        // 支持空格多词任意顺序匹配
        const multiToken = buildGlobalQuickSearchResults({
            query: '宁德 远程',
            resolvedAssets,
            announcements,
            regulations,
        });
        expect(multiToken.assets).toHaveLength(1);

        // 放宽命中条数上限（20 / 12 / 12）
        const manyAssets: ResolvedMobileAsset[] = Array.from({ length: 30 }, (_, i) => ({
            ...resolvedAssets[0],
            asset: { ...resolvedAssets[0].asset, fileName: `car-${i}.json` },
            displayName: `轻卡 ${i}`,
        }));
        const manyAnns: MobileAnnouncementInfo[] = Array.from({ length: 20 }, (_, i) => ({
            ...announcements[0],
            jsonFile: `ann-${i}.json`,
            vehicleName: `轻卡公告 ${i}`,
        }));
        const manyRegs: MobileRegulationRecord[] = Array.from({ length: 20 }, (_, i) => ({
            ...regulations[0],
            standardNo: `GB ${1000 + i}`,
            title: `轻卡标准 ${i}`,
        }));
        const capped = buildGlobalQuickSearchResults({
            query: '轻卡',
            resolvedAssets: manyAssets,
            announcements: manyAnns,
            regulations: manyRegs,
        });
        expect(capped.assets).toHaveLength(MAX_QSEARCH_ASSETS);
        expect(capped.announcements).toHaveLength(MAX_QSEARCH_ANNOUNCEMENTS);
        expect(capped.regulations).toHaveLength(MAX_QSEARCH_REGULATIONS);
    });
});

describe('移动端构建版本比对', () => {
    it('忽略 dev 构建，并在远端 buildId 与本地不同时提示更新', () => {
        expect(isNewerRemoteBuild('dev', { version: '4.17.0', buildId: '1227-1522' })).toBe(false);
        expect(isNewerRemoteBuild('1227-1522', { version: '4.17.0', buildId: 'dev' })).toBe(false);
        expect(isNewerRemoteBuild('1227-1522', null)).toBe(false);
        expect(isNewerRemoteBuild('1227-1522', { version: '4.17.0', buildId: '1227-1522' })).toBe(false);
        expect(isNewerRemoteBuild('1227-1522', { version: '4.17.0', buildId: '1227-1535' })).toBe(true);
    });

    it('shouldShowUpdateBanner 以服务端 version.json 为单一真源，避免 controllerchange 假阳性死循环', () => {
        // 远端版本已与本地一致，即使 SW 触发替换也不再显示横幅
        expect(
            shouldShowUpdateBanner({
                localBuildId: '1227-1528',
                remote: { version: '4.17.0', buildId: '1227-1528' },
                swControlledReplacement: true,
            }),
        ).toBe(false);
        // 远端版本高于/不同于本地，即使未收到 controllerchange 也要提示更新
        expect(
            shouldShowUpdateBanner({
                localBuildId: '1227-1528',
                remote: { version: '4.17.0', buildId: '1227-1535' },
                swControlledReplacement: false,
            }),
        ).toBe(true);
        // 远端探测失败时回退到 SW 接管信号
        expect(
            shouldShowUpdateBanner({
                localBuildId: '1227-1528',
                remote: null,
                swControlledReplacement: true,
            }),
        ).toBe(true);
        expect(
            shouldShowUpdateBanner({
                localBuildId: '1227-1528',
                remote: null,
                swControlledReplacement: false,
            }),
        ).toBe(false);
    });
});
