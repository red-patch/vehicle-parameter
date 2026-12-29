import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
import { guessDeviceName } from '../api';
import DesktopAnnouncementsView from '../desktop/DesktopAnnouncementsView';
import DesktopAssetsView from '../desktop/DesktopAssetsView';
import DesktopRegulationsView from '../desktop/DesktopRegulationsView';
import DesktopShell, { type DesktopShellProps } from '../desktop/DesktopShell';
import {
    DESKTOP_SHELL_MIN_WIDTH,
    isDesktopBrowserEnv,
    readQueryShellMode,
    resolveShellMode,
} from '../hooks/useMobileViewport';
import {
    loadDesktopSidebarCollapsed,
    loadShellModePref,
    saveDesktopSidebarCollapsed,
    saveShellModePref,
} from '../storage';
import type { MobileAnnouncementInfo, MobileRegulationRecord } from '../types';

const SAMPLE_ASSETS: ResolvedMobileAsset[] = [
    {
        asset: {
            fileName: 'v6e.json',
            productName: '远程星享 V6E 厢式物流车',
            updatedAt: '2026-11-22T10:00:00.000Z',
            totalParams: 100,
            filledParams: 92,
            announceNos: ['ZQC202600'],
            vehicleModel: 'DNC5031XXYBEV',
            hasAdmissionInfo: true,
            approvalStatus: '已审核',
            manufacturerRaw: '吉利四川商用车',
            batteryBrandRaw: '宁德时代',
            capacityRaw: '41.86 kWh',
            admissionLevelRaw: 'Ⅰ',
            admissionNos: ['ZR20261001'],
            revisionCount: 2,
        },
        displayName: '远程星享 V6E',
        isAliased: true,
        vehicleFamily: '微面',
        manufacturer: '吉利',
        batteryBrand: '宁德时代',
        capacityLabel: '41.86 kWh',
        admissionLevel: 'Ⅰ',
        modelYear: '2026款',
        isKeyVehicle: true,
        completenessPct: 92,
    },
    {
        asset: {
            fileName: 'ec75.json',
            productName: '瑞驰 EC75 标准厢式版',
            updatedAt: '2026-11-20T09:00:00.000Z',
            totalParams: 100,
            filledParams: 84,
            announceNos: ['ZQC202601'],
            vehicleModel: 'CRC5032XXYBEV',
            hasAdmissionInfo: true,
            approvalStatus: '已审核',
            manufacturerRaw: '重庆瑞驰',
            batteryBrandRaw: '国轩高科',
            capacityRaw: '50.23 kWh',
            admissionLevelRaw: 'Ⅱ',
            admissionNos: ['ZR20261002'],
            revisionCount: 1,
        },
        displayName: '瑞驰 EC75',
        isAliased: false,
        vehicleFamily: '中面',
        manufacturer: '瑞驰',
        batteryBrand: '国轩高科',
        capacityLabel: '50.23 kWh',
        admissionLevel: 'Ⅱ',
        modelYear: '2026款',
        isKeyVehicle: false,
        completenessPct: 84,
    },
];

const SAMPLE_ANNOUNCEMENTS: MobileAnnouncementInfo[] = [
    {
        jsonFile: 'ZQC202600.json',
        announceNo: 'ZQC202600',
        batch: '第388批',
        vehicleName: '远程星享 V6E 纯电动厢式运输车',
        importedAt: '2026-11-18T08:30:00.000Z',
        sourceUrl: null,
        hasPdf: true,
        pdfFile: 'ZQC202600.pdf',
        paramCount: 28,
        orphan: false,
    },
];

const SAMPLE_REGULATIONS: MobileRegulationRecord[] = [
    {
        standardNo: 'GB 1589',
        year: '2016',
        title: '汽车、挂车及汽车列车外廓尺寸、轴荷及质量限值',
        level: '强制性国标',
        domains: ['整车尺寸与质量'],
        publishedAt: '2016-07-26',
        effectiveAt: '2016-07-26',
        status: '现行',
        replaces: ['GB 1589-2004'],
        fileName: 'GB 1589-2016.pdf',
        note: '轻卡微面尺寸限值',
    },
    {
        standardNo: 'GB 38031',
        year: '2020',
        title: '电动汽车用动力蓄电池安全要求（旧版）',
        level: '强制性国标',
        domains: ['动力电池'],
        publishedAt: '2020-05-12',
        effectiveAt: '2021-01-01',
        status: '废止',
        replaces: [],
        fileName: null,
        note: '已被新版替代',
    },
];

function makeBaseShellProps(overrides: Partial<DesktopShellProps> = {}): DesktopShellProps {
    return {
        route: { space: 'lookup', lookupView: 'assets', activeLab: 'dock-fit' },
        phase: 'ready',
        device: { id: 'dev-1', name: 'Mac 浏览器', createdAtMs: 1 },
        authReason: null,
        initialPairCode: null,
        assets: SAMPLE_ASSETS.map((r) => r.asset),
        resolvedAssets: SAMPLE_ASSETS,
        resolvedByFile: new Map(SAMPLE_ASSETS.map((r) => [r.asset.fileName, r])),
        meta: {},
        tags: {},
        fieldGroups: [{ id: 'core', name: '核心字段', fields: ['车辆型号', '电池电量'] }],
        starred: new Set(),
        compareList: ['v6e.json'],
        compareGroups: [{ id: 'default', name: '对比 1', files: ['v6e.json'], pinnedFile: null, updatedAtMs: 1 }],
        activeCompareGroupId: 'default',
        pinnedCompareFile: null,
        recentAssets: [],
        workspaceFiles: [],
        offlineSnapshots: {},
        offlineEnabled: false,
        loadingAssets: false,
        activeAssetFile: 'v6e.json',
        knowledgeMounted: true,
        surveyMounted: false,
        labsMounted: false,
        announcementsState: { loaded: true, loading: false, items: SAMPLE_ANNOUNCEMENTS, error: null },
        regulationsState: { loaded: true, loading: false, configured: true, items: SAMPLE_REGULATIONS, error: null },
        focusAnnouncementKey: null,
        focusRegulationKey: null,
        recordingStatus: 'idle',
        showPairing: false,
        showSettings: false,
        showPerfDiagnostics: false,
        themePref: 'system',
        layoutOverride: 'auto',
        shellModePref: 'auto',
        labsCacheStatus: null,
        labsPreloading: false,
        labsPreloadProgress: null,
        remoteVersion: null,
        hasNewBuild: false,
        checkingUpdate: false,
        storageHealth: null,
        onSelectSpace: vi.fn(),
        onSelectLookupView: vi.fn(),
        onSelectLab: vi.fn(),
        onOpenQuickSearch: vi.fn(),
        onRefreshAssets: vi.fn(),
        onRefreshAnnouncements: vi.fn(),
        onRefreshRegulations: vi.fn(),
        onSelectAssetFile: vi.fn(),
        onToggleStar: vi.fn(),
        onToggleCompare: vi.fn(),
        onBatchAddCompare: vi.fn(),
        onClearCompare: vi.fn(),
        onCreateCompareGroup: vi.fn(),
        onSwitchCompareGroup: vi.fn(),
        onRenameCompareGroup: vi.fn(),
        onDeleteCompareGroup: vi.fn(),
        onTogglePinCompareFile: vi.fn(),
        onApplyWorkspaceCompare: vi.fn(),
        onSaveSnapshot: vi.fn(),
        onRemoveSnapshot: vi.fn(),
        onPurgeAllSnapshots: vi.fn(),
        onToggleOfflineEnabled: vi.fn(),
        onSendToLab: vi.fn(),
        onSendSubjectToDockFit: vi.fn(),
        onRecorderStatus: vi.fn(),
        onChangeTheme: vi.fn(),
        onChangeLayoutOverride: vi.fn(),
        onChangeShellModePref: vi.fn(),
        onPreloadAllLabs: vi.fn(),
        onClearLabsCache: vi.fn(),
        onCheckUpdate: vi.fn(),
        onRequestPersistStorage: vi.fn(),
        onForceRefresh: vi.fn(),
        onOpenPairing: vi.fn(),
        onClosePairing: vi.fn(),
        onPaired: vi.fn(),
        onOpenSettings: vi.fn(),
        onCloseSettings: vi.fn(),
        onOpenPerfDiagnostics: vi.fn(),
        onClosePerfDiagnostics: vi.fn(),
        onAuthRevoked: vi.fn(),
        onNotify: vi.fn(),
        ...overrides,
    };
}

describe('壳模式识别与持久化', () => {
    beforeEach(() => {
        window.localStorage.clear();
        vi.restoreAllMocks();
    });

    it('桌面浏览器 + 宽屏自动进入 desktop，窄屏或移动设备保留 mobile', () => {
        expect(DESKTOP_SHELL_MIN_WIDTH).toBe(1024);
        const macDesktop = {
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
            hasFinePointer: true,
            maxTouchPoints: 0,
        };
        const winDesktop = {
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            hasFinePointer: true,
            maxTouchPoints: 0,
        };
        const linuxDesktop = {
            userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
            hasFinePointer: true,
            maxTouchPoints: 0,
        };

        expect(isDesktopBrowserEnv(macDesktop)).toBe(true);
        expect(isDesktopBrowserEnv(winDesktop)).toBe(true);
        expect(isDesktopBrowserEnv(linuxDesktop)).toBe(true);
        expect(resolveShellMode({ ...macDesktop, width: 1280, pref: 'auto' })).toBe('desktop');
        expect(resolveShellMode({ ...winDesktop, width: 1024, pref: 'auto' })).toBe('desktop');
        expect(resolveShellMode({ ...macDesktop, width: 960, pref: 'auto' })).toBe('mobile');

        // 手机 / 平板 / 微信 / iPadOS 伪装 Mac 触控屏
        expect(
            resolveShellMode({
                width: 1280,
                userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
                hasFinePointer: false,
                maxTouchPoints: 5,
                pref: 'auto',
            }),
        ).toBe('mobile');
        expect(
            resolveShellMode({
                width: 1280,
                userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
                hasFinePointer: false,
                maxTouchPoints: 5,
                pref: 'auto',
            }),
        ).toBe('mobile');
        expect(
            resolveShellMode({
                width: 1280,
                userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
                hasFinePointer: false,
                maxTouchPoints: 5,
                pref: 'auto',
            }),
        ).toBe('mobile');
    });

    it('支持 URL ?view= 与用户手动偏好覆盖', () => {
        expect(readQueryShellMode('?view=desktop')).toBe('desktop');
        expect(readQueryShellMode('?foo=1&view=MOBILE')).toBe('mobile');
        expect(readQueryShellMode('?foo=1')).toBeNull();

        expect(
            resolveShellMode({
                width: 390,
                userAgent: 'iPhone',
                hasFinePointer: false,
                maxTouchPoints: 5,
                pref: 'desktop',
            }),
        ).toBe('desktop');
        expect(
            resolveShellMode({
                width: 1440,
                userAgent: 'Windows NT 10.0',
                hasFinePointer: true,
                maxTouchPoints: 0,
                pref: 'mobile',
            }),
        ).toBe('mobile');
        expect(
            resolveShellMode({
                width: 1440,
                userAgent: 'Windows NT 10.0',
                hasFinePointer: true,
                maxTouchPoints: 0,
                pref: 'mobile',
                queryOverride: 'desktop',
            }),
        ).toBe('desktop');
    });

    it('持久化壳模式与侧栏折叠状态', () => {
        expect(loadShellModePref()).toBe('auto');
        saveShellModePref('desktop');
        expect(loadShellModePref()).toBe('desktop');
        saveShellModePref('mobile');
        expect(loadShellModePref()).toBe('mobile');

        expect(loadDesktopSidebarCollapsed()).toBe(false);
        saveDesktopSidebarCollapsed(true);
        expect(loadDesktopSidebarCollapsed()).toBe(true);
    });

    it('guessDeviceName 覆盖 Windows / Linux / Mac / iPhone / Android', () => {
        const cases: Array<[string, string]> = [
            ['Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Windows 浏览器'],
            ['Mozilla/5.0 (X11; Linux x86_64)', 'Linux 浏览器'],
            ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'Mac 浏览器'],
            ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 'iPhone'],
            ['Mozilla/5.0 (Linux; Android 14)', 'Android 手机'],
        ];
        for (const [ua, expected] of cases) {
            vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua);
            expect(guessDeviceName()).toBe(expected);
        }
    });
});

describe('DesktopShell 与桌面视图组件', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        window.localStorage.clear();
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes('/api/assets/')) {
                    return new Response(
                        JSON.stringify({
                            productName: '远程星享 V6E',
                            updatedAt: '2026-11-22T10:00:00.000Z',
                            parameters: [
                                { group: '基本参数', name: '车辆型号', value: 'DNC5031XXYBEV' },
                                { group: '三电', name: '电池电量', value: '41.86 kWh' },
                                { group: '三电', name: '工况续航', value: '285 km' },
                                { group: '尺寸', name: '货厢容积', value: '5.9 m³' },
                            ],
                        }),
                        { status: 200, headers: { 'Content-Type': 'application/json' } },
                    );
                }
                if (url.includes('/api/announcements/record/')) {
                    return new Response(
                        JSON.stringify({
                            announceNo: 'ZQC202600',
                            parameters: [{ name: '产品型号', value: 'DNC5031XXYBEV' }],
                        }),
                        { status: 200, headers: { 'Content-Type': 'application/json' } },
                    );
                }
                return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
            }),
        );
    });

    it('DesktopShell 侧栏直出全部 4 组 14 个模块，支持折叠与切回移动视图', () => {
        const props = makeBaseShellProps();
        const { container } = render(<DesktopShell {...props} />);

        const navLabels = [
            '车型资产',
            '参数对比',
            '公告中心',
            '法规标准',
            '现场调研',
            '整车设计',
            '货箱设计',
            '动力制动',
            '电池续航',
            '转弯半径',
            '月台适配',
            '智驾场景',
            '整车 BOM',
            '结构工艺',
        ];
        for (const label of navLabels) {
            expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
        }

        const sidebar = container.querySelector('.d-sidebar');
        expect(sidebar?.getAttribute('data-collapsed')).toBe('false');
        fireEvent.click(screen.getByRole('button', { name: '折叠导航栏' }));
        expect(sidebar?.getAttribute('data-collapsed')).toBe('true');

        fireEvent.click(screen.getByRole('button', { name: '移动视图' }));
        expect(props.onChangeShellModePref).toHaveBeenCalledWith('mobile');
    });

    it('DesktopAssetsView 支持筛选、分栏/全宽表格切换，以及双列参数检视', async () => {
        render(
            <DesktopAssetsView
                resolvedAssets={SAMPLE_ASSETS}
                resolvedByFile={new Map(SAMPLE_ASSETS.map((r) => [r.asset.fileName, r]))}
                meta={{}}
                tags={{}}
                fieldGroups={[{ id: 'core', name: '核心字段', fields: ['车辆型号', '电池电量'] }]}
                starred={new Set()}
                compareList={[]}
                recentAssets={[]}
                workspaceFiles={[]}
                offlineSnapshots={{}}
                offlineEnabled={false}
                loadingAssets={false}
                activeAssetFile="v6e.json"
                phase="ready"
                onSelectAssetFile={vi.fn()}
                onToggleStar={vi.fn()}
                onToggleCompare={vi.fn()}
                onBatchAddCompare={vi.fn()}
                onClearCompare={vi.fn()}
                onGoCompare={vi.fn()}
                onApplyWorkspaceCompare={vi.fn()}
                onSaveSnapshot={vi.fn()}
                onRemoveSnapshot={vi.fn()}
                onRefreshAssets={vi.fn()}
                onOpenPairing={vi.fn()}
                onAuthRevoked={vi.fn()}
                onNotify={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(screen.getByText('车辆型号')).toBeInTheDocument();
        });
        expect(document.querySelector('.d-param-grid')?.getAttribute('data-cols')).toBe('2');

        // 筛选面板按族群过滤
        const facetRail = screen.getByLabelText('车型筛选面板');
        fireEvent.click(within(facetRail).getByRole('button', { name: /中面/ }));
        expect(screen.getByText('共 1 / 2 款车型')).toBeInTheDocument();

        // 切换全宽表格视图
        fireEvent.click(screen.getByRole('tab', { name: /全宽表格/ }));
        expect(screen.getByRole('table')).toBeInTheDocument();
    });

    it('DesktopAnnouncementsView 展示多列表格并支持内嵌 PDF 预览 iframe', async () => {
        render(
            <DesktopAnnouncementsView
                announcementsState={{ loaded: true, loading: false, items: SAMPLE_ANNOUNCEMENTS, error: null }}
                resolvedAssets={SAMPLE_ASSETS}
                meta={{}}
                compareList={[]}
                focusAnnouncementKey={null}
                onRefresh={vi.fn()}
                onOpenAsset={vi.fn()}
                onToggleCompare={vi.fn()}
                onAuthRevoked={vi.fn()}
                onNotify={vi.fn()}
            />,
        );

        await waitFor(() => {
            expect(screen.getByText('产品型号')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('tab', { name: '内嵌 PDF 预览' }));
        const iframe = screen.getByTitle('公告 PDF 预览 · ZQC202600');
        expect(iframe.tagName).toBe('IFRAME');
        expect(iframe.getAttribute('src')).toContain('ZQC202600.pdf');
    });

    it('DesktopRegulationsView 支持按状态筛选并展示详情', () => {
        render(
            <DesktopRegulationsView
                regulationsState={{ loaded: true, loading: false, configured: true, items: SAMPLE_REGULATIONS, error: null }}
                focusRegulationKey={null}
                onRefresh={vi.fn()}
                onNotify={vi.fn()}
            />,
        );

        expect(screen.getByText('共 2 / 2 条')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('tab', { name: '现行/即将实施' }));
        expect(screen.getByText('共 1 / 2 条')).toBeInTheDocument();
        expect(screen.getByText('轻卡微面尺寸限值')).toBeInTheDocument();
    });
});
