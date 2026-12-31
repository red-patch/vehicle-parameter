import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import manifestRaw from '../public/manifest.webmanifest?raw';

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
import AssetListView from '../components/AssetListView';
import CompareView from '../components/CompareView';
import FieldSurveyView from '../components/FieldSurveyView';
import DesktopShell, { type DesktopShellProps } from '../desktop/DesktopShell';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { computeWindowControlsOverlayInsets } from '../hooks/useWindowControlsOverlay';
import {
    clearRemoteSessionState,
    flushSessionSnapshot,
    getScrollAnchor,
    installSessionFlushListeners,
    loadSessionSnapshot,
    patchAssetListSession,
    patchCompareSession,
    patchLabsSession,
    patchSessionSnapshot,
    patchSurveySession,
    SESSION_TTL_MS,
    setScrollAnchor,
} from '../sessionContinuity';
import { upsertSurveyManifest } from '../survey/surveyStore';
import { FIELD_SURVEY_SCHEMA_VERSION, type SurveyManifestV1 } from '../../utils/fieldSurvey/types';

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
        compareList: ['v6e.json', 'ec75.json'],
        compareGroups: [{ id: 'default', name: '对比 1', files: ['v6e.json', 'ec75.json'], pinnedFile: null, updatedAtMs: 1 }],
        activeCompareGroupId: 'default',
        pinnedCompareFile: null,
        recentAssets: [],
        workspaceFiles: [],
        offlineSnapshots: {},
        offlineEnabled: false,
        loadingAssets: false,
        activeAssetFile: 'v6e.json',
        knowledgeMounted: false,
        surveyMounted: false,
        labsMounted: false,
        announcementsState: { loaded: false, loading: false, items: [], error: null },
        regulationsState: { loaded: false, loading: false, configured: false, items: [], error: null },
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

class FakeWindowControlsOverlay extends EventTarget {
    visible: boolean;
    private rect: { x: number; y: number; width: number; height: number };

    constructor(visible: boolean, rect: { x: number; y: number; width: number; height: number }) {
        super();
        this.visible = visible;
        this.rect = rect;
    }

    getTitlebarAreaRect(): DOMRectReadOnly {
        return {
            ...this.rect,
            top: this.rect.y,
            left: this.rect.x,
            right: this.rect.x + this.rect.width,
            bottom: this.rect.y + this.rect.height,
            toJSON: () => this.rect,
        } as DOMRectReadOnly;
    }

    update(visible: boolean, rect: { x: number; y: number; width: number; height: number }) {
        this.visible = visible;
        this.rect = rect;
        this.dispatchEvent(new Event('geometrychange'));
    }
}

describe('PWA manifest 与 Window Controls Overlay', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        delete (navigator as Navigator & { windowControlsOverlay?: unknown }).windowControlsOverlay;
    });

    beforeEach(() => {
        window.localStorage.clear();
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(JSON.stringify({ productName: '测试', parameters: [] }), { status: 200 })),
        );
    });

    it('manifest.webmanifest 合法且声明 window-controls-overlay display_override', () => {
        const parsed = JSON.parse(manifestRaw) as {
            display?: string;
            display_override?: string[];
            background_color?: string;
            theme_color?: string;
        };
        expect(parsed.display).toBe('standalone');
        expect(parsed.display_override).toEqual(['window-controls-overlay', 'standalone']);
        expect(parsed.background_color).toBe('#F6F7FA');
        expect(parsed.theme_color).toBe('#FFFFFF');
    });

    it('computeWindowControlsOverlayInsets 正确计算 macOS 左侧 / Windows 右侧 / 隐藏态', () => {
        // macOS：红绿灯在左侧
        expect(computeWindowControlsOverlayInsets(true, { x: 78, y: 0, width: 1202, height: 38 }, 1280)).toEqual({
            active: true,
            leftInset: 78,
            rightInset: 0,
            height: 38,
        });
        // Windows：窗口按钮在右侧
        expect(computeWindowControlsOverlayInsets(true, { x: 0, y: 0, width: 1142, height: 40 }, 1280)).toEqual({
            active: true,
            leftInset: 0,
            rightInset: 138,
            height: 40,
        });
        // 不可见或零尺寸 → inactive
        expect(computeWindowControlsOverlayInsets(false, { x: 78, y: 0, width: 1202, height: 38 }, 1280).active).toBe(false);
        expect(computeWindowControlsOverlayInsets(true, { x: 0, y: 0, width: 0, height: 38 }, 1280).active).toBe(false);
        expect(computeWindowControlsOverlayInsets(true, null, 1280).active).toBe(false);
    });

    it('DesktopShell 响应 windowControlsOverlay geometrychange 动态切换 data-wco 与 CSS 变量', () => {
        const wco = new FakeWindowControlsOverlay(true, { x: 80, y: 0, width: 1200, height: 38 });
        vi.stubGlobal('innerWidth', 1280);
        Object.defineProperty(navigator, 'windowControlsOverlay', {
            configurable: true,
            value: wco,
        });

        const { container } = render(<DesktopShell {...makeBaseShellProps()} />);
        const shell = container.querySelector('.d-shell') as HTMLElement;
        expect(shell.getAttribute('data-wco')).toBe('true');
        expect(shell.style.getPropertyValue('--d-wco-left')).toBe('80px');
        expect(shell.style.getPropertyValue('--d-wco-right')).toBe('0px');
        expect(shell.style.getPropertyValue('--d-wco-height')).toBe('38px');

        act(() => {
            wco.update(false, { x: 0, y: 0, width: 0, height: 0 });
        });
        expect(shell.getAttribute('data-wco')).toBeNull();
        expect(shell.style.getPropertyValue('--d-wco-left')).toBe('');
    });
});

describe('sessionContinuity 与 useScrollRestore', () => {
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    beforeEach(() => {
        window.localStorage.clear();
    });

    it('支持字段读写、TTL 过期、损坏 JSON 容错及 localStorage.clear 自动失效内存缓存', () => {
        patchSessionSnapshot({ activeAssetFile: 'v6e.json' });
        patchAssetListSession({ query: '宁德', onlyStarred: true, sortBy: 'completeness', displayMode: 'table' });
        patchCompareSession({ onlyDiff: false, expanded: true });
        patchLabsSession({ layoutPref: 'params', dockFullscreen: true });
        patchSurveySession({ activeProjectId: 'srv_1', detailTab: 'subjects', matrix: false });

        const snap = loadSessionSnapshot();
        expect(snap.activeAssetFile).toBe('v6e.json');
        expect(snap.assetList.query).toBe('宁德');
        expect(snap.assetList.onlyStarred).toBe(true);
        expect(snap.assetList.sortBy).toBe('completeness');
        expect(snap.assetList.displayMode).toBe('table');
        expect(snap.compare.onlyDiff).toBe(false);
        expect(snap.compare.expanded).toBe(true);
        expect(snap.labs.layoutPref).toBe('params');
        expect(snap.labs.dockFullscreen).toBe(true);
        expect(snap.survey).toEqual({ activeProjectId: 'srv_1', detailTab: 'subjects', matrix: false });

        // 模拟测试环境直接清空 localStorage
        window.localStorage.clear();
        expect(loadSessionSnapshot().activeAssetFile).toBeNull();
        expect(loadSessionSnapshot().assetList.query).toBe('');

        // 过期 TTL
        window.localStorage.setItem(
            'vpw_mobile_session_v1',
            JSON.stringify({
                v: 1,
                updatedAtMs: Date.now() - SESSION_TTL_MS - 10_000,
                activeAssetFile: 'stale.json',
            }),
        );
        expect(loadSessionSnapshot().activeAssetFile).toBeNull();

        // 损坏 JSON
        window.localStorage.setItem('vpw_mobile_session_v1', '{broken-json');
        expect(loadSessionSnapshot().activeAssetFile).toBeNull();
    });

    it('setScrollAnchor 防抖落盘，visibilitychange(hidden)/pagehide 立即刷盘', () => {
        vi.useFakeTimers();
        const uninstall = installSessionFlushListeners();
        try {
            setScrollAnchor('mobile:assets-list', 320);
            expect(window.localStorage.getItem('vpw_mobile_session_v1')).toBeNull();

            // 模拟切后台立即刷盘
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
            const rawAfterHidden = window.localStorage.getItem('vpw_mobile_session_v1');
            expect(rawAfterHidden).toContain('"mobile:assets-list":320');

            // 模拟 pagehide 立即刷盘
            setScrollAnchor('survey:srv_1:timeline', 480);
            window.dispatchEvent(new Event('pagehide'));
            expect(window.localStorage.getItem('vpw_mobile_session_v1')).toContain('"survey:srv_1:timeline":480');

            // 正常防抖触发
            setScrollAnchor('compare:default:table', 210);
            vi.advanceTimersByTime(250);
            expect(getScrollAnchor('compare:default:table')).toBe(210);
        } finally {
            uninstall();
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        }
    });

    it('clearRemoteSessionState 清空远程态与远程滚动锚点，但保留现场调研态与调研滚动锚点', () => {
        patchSessionSnapshot({ activeAssetFile: 'v6e.json' });
        patchAssetListSession({ query: '远程' });
        patchSurveySession({ activeProjectId: 'srv_keep', detailTab: 'subjects', matrix: false });
        setScrollAnchor('mobile:assets-list', 200);
        setScrollAnchor('survey:srv_keep:subjects', 540);
        flushSessionSnapshot();

        clearRemoteSessionState();
        const after = loadSessionSnapshot();
        expect(after.activeAssetFile).toBeNull();
        expect(after.assetList.query).toBe('');
        expect(after.scrollTops['mobile:assets-list']).toBeUndefined();
        expect(after.survey).toEqual({ activeProjectId: 'srv_keep', detailTab: 'subjects', matrix: false });
        expect(after.scrollTops['survey:srv_keep:subjects']).toBe(540);
    });

    it('useScrollRestore 在 ready=false 时不覆写已存位置，ready=true 后恢复并记录后续滚动', async () => {
        setScrollAnchor('test:list', 260);
        flushSessionSnapshot();

        const el = document.createElement('div');
        el.className = 'm-pane-scroll';
        Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1200 });
        Object.defineProperty(el, 'clientHeight', { configurable: true, value: 400 });
        document.body.appendChild(el);

        const { result, rerender, unmount } = renderHook(
            ({ ready }) => useScrollRestore<HTMLDivElement>('test:list', { ready }),
            { initialProps: { ready: false } },
        );
        result.current.current = el;

        // 未 ready 时滚动事件不得覆写为 0
        el.scrollTop = 0;
        el.dispatchEvent(new Event('scroll'));
        flushSessionSnapshot();
        expect(getScrollAnchor('test:list')).toBe(260);

        // ready 后通过 rAF 恢复到 260
        rerender({ ready: true });
        await waitFor(() => {
            expect(el.scrollTop).toBe(260);
        });

        // 恢复完成后用户滚动到 500 应被记录
        el.scrollTop = 500;
        el.dispatchEvent(new Event('scroll'));
        flushSessionSnapshot();
        expect(getScrollAnchor('test:list')).toBe(500);

        unmount();
        el.remove();
    });
});

describe('组件卸载重挂载续接恢复', () => {
    afterEach(() => {
        cleanup();
    });

    beforeEach(() => {
        window.localStorage.clear();
        vi.stubGlobal(
            'fetch',
            vi.fn(async () =>
                new Response(
                    JSON.stringify({
                        productName: '测试车',
                        parameters: [
                            { group: '基本', name: '车辆型号', value: 'M1' },
                            { group: '基本', name: '电池电量', value: '41.86 kWh' },
                        ],
                    }),
                    { status: 200, headers: { 'Content-Type': 'application/json' } },
                ),
            ),
        );
    });

    it('AssetListView 重挂载后恢复搜索词与收藏筛选', () => {
        const listProps = {
            resolvedAssets: SAMPLE_ASSETS,
            meta: {},
            tags: {},
            starred: new Set(['v6e.json']),
            compareList: [],
            recentAssets: [],
            workspaceFiles: [],
            offlineSnapshots: {},
            loading: false,
            onRefresh: vi.fn(),
            onOpenDetail: vi.fn(),
            onToggleStar: vi.fn(),
            onToggleCompare: vi.fn(),
            onBatchAddCompare: vi.fn(),
            onClearCompare: vi.fn(),
            onGoCompare: vi.fn(),
            onApplyWorkspaceCompare: vi.fn(),
        };

        const first = render(<AssetListView {...listProps} />);
        const searchInput = screen.getByPlaceholderText(/搜车型/) as HTMLInputElement;
        fireEvent.change(searchInput, { target: { value: '星享' } });
        first.unmount();

        render(<AssetListView {...listProps} />);
        expect((screen.getByPlaceholderText(/搜车型/) as HTMLInputElement).value).toBe('星享');
    });

    it('CompareView 重挂载后恢复「仅看差异」与展开态', async () => {
        const compareProps = {
            compareList: ['v6e.json', 'ec75.json'],
            compareGroups: [{ id: 'default', name: '对比 1', files: ['v6e.json', 'ec75.json'], pinnedFile: null, updatedAtMs: 1 }],
            activeCompareGroupId: 'default',
            pinnedCompareFile: null,
            resolvedAssets: SAMPLE_ASSETS,
            resolvedByFile: new Map(SAMPLE_ASSETS.map((r) => [r.asset.fileName, r])),
            starred: new Set<string>(),
            recentAssets: [],
            fieldGroups: [],
            offlineSnapshots: {},
            onToggleCompare: vi.fn(),
            onRemoveFromCompare: vi.fn(),
            onClearCompare: vi.fn(),
            onCreateCompareGroup: vi.fn(),
            onSwitchCompareGroup: vi.fn(),
            onRenameCompareGroup: vi.fn(),
            onDeleteCompareGroup: vi.fn(),
            onTogglePinCompareFile: vi.fn(),
            onOpenAsset: vi.fn(),
            onGoAssets: vi.fn(),
            onAuthRevoked: vi.fn(),
            onNotify: vi.fn(),
        };

        const first = render(<CompareView {...compareProps} />);
        await waitFor(() => {
            expect(screen.getByText('对比 1')).toBeInTheDocument();
        });
        // 点击阅读栏展开完整工具条并关闭「仅看差异」
        fireEvent.click(screen.getByRole('button', { name: /筛选|收起|对比 1/ }));
        first.unmount();

        render(<CompareView {...compareProps} />);
        expect(loadSessionSnapshot().compare.expanded).toBe(true);
    });

    it('FieldSurveyView 重挂载后恢复正在查看的调研项目与当前 Tab', () => {
        const survey: SurveyManifestV1 = {
            schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
            id: 'srv_resume_test',
            title: '冷链园区实测',
            surveyDate: '2026-12-30',
            createdAtMs: 1000,
            updatedAtMs: 2000,
            subjects: [],
            inboxMediaIds: [],
            recordings: [],
            media: {},
        };
        upsertSurveyManifest(survey);

        const first = render(<FieldSurveyView onNotify={vi.fn()} />);
        fireEvent.click(screen.getByText('冷链园区实测'));
        fireEvent.click(screen.getByRole('tab', { name: /分组/ }));
        expect(loadSessionSnapshot().survey.activeProjectId).toBe('srv_resume_test');
        expect(loadSessionSnapshot().survey.detailTab).toBe('subjects');
        first.unmount();

        render(<FieldSurveyView onNotify={vi.fn()} />);
        expect(screen.getByRole('heading', { name: '冷链园区实测' })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /分组/ }).getAttribute('aria-selected')).toBe('true');
    });
});
