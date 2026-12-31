/**
 * 移动端 / 远程桌面 PWA 会话续接状态（ADR-0004 合规）：
 * - 使用 localStorage（而非 sessionStorage），避免 iOS 独立 PWA 切后台被系统回收后会话状态清零；
 * - 严格只存 UI 导航、筛选条件、视图切换态与滚动锚点，绝不落盘任何车辆参数值或业务数据；
 * - 收到 401（设备被撤销）时，通过 clearRemoteSessionState() 清空远程相关态，同时保留本地离线调研现场。
 */

const KEY_SESSION = 'vpw_mobile_session_v1';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_SCROLL_ANCHORS = 24;
const SCROLL_FLUSH_DELAY_MS = 200;

export type AssetListSortMode = 'updated' | 'name' | 'completeness';
export type AssetListDisplayMode = 'split' | 'table';
export type AssetDetailTab = 'params' | 'history';
export type RegStatusFilter = 'all' | 'active' | 'inactive';
export type SurveyDetailTab = 'timeline' | 'subjects' | 'export';
export type LabLayoutPref = 'canvas' | 'params' | 'split' | 'result';

export interface AssetListSessionState {
    query: string;
    onlyStarred: boolean;
    onlyKeyVehicle: boolean;
    includeSuperseded: boolean;
    familyFilter: string;
    mfrFilter: string;
    batteryFilter: string;
    levelFilter: string;
    sortBy: AssetListSortMode;
    displayMode: AssetListDisplayMode;
}

export interface AssetDetailSessionState {
    tab: AssetDetailTab;
    query: string;
    hideEmpty: boolean;
    selectedGroupId: string;
}

export interface CompareSessionState {
    onlyDiff: boolean;
    hideEmpty: boolean;
    selectedGroupId: string;
    query: string;
    expanded: boolean;
}

export interface KnowledgeSessionState {
    annQuery: string;
    regQuery: string;
    regStatusFilter: RegStatusFilter;
    activeAnnKey: string | null;
    activeRegKey: string | null;
}

export interface SurveySessionState {
    activeProjectId: string | null;
    detailTab: SurveyDetailTab;
    matrix: boolean;
}

export interface LabsSessionState {
    layoutPref: LabLayoutPref | null;
    dockFullscreen: boolean;
}

export interface MobileSessionSnapshot {
    v: 1;
    updatedAtMs: number;
    activeAssetFile: string | null;
    assetList: AssetListSessionState;
    assetDetail: AssetDetailSessionState;
    compare: CompareSessionState;
    knowledge: KnowledgeSessionState;
    survey: SurveySessionState;
    labs: LabsSessionState;
    scrollTops: Record<string, number>;
}

const VALID_SORT_MODES = new Set<string>(['updated', 'name', 'completeness']);
const VALID_DISPLAY_MODES = new Set<string>(['split', 'table']);
const VALID_DETAIL_TABS = new Set<string>(['params', 'history']);
const VALID_REG_FILTERS = new Set<string>(['all', 'active', 'inactive']);
const VALID_SURVEY_TABS = new Set<string>(['timeline', 'subjects', 'export']);
const VALID_LAB_LAYOUTS = new Set<string>(['canvas', 'params', 'split', 'result']);

function createDefaultSession(nowMs = Date.now()): MobileSessionSnapshot {
    return {
        v: 1,
        updatedAtMs: nowMs,
        activeAssetFile: null,
        assetList: {
            query: '',
            onlyStarred: false,
            onlyKeyVehicle: false,
            includeSuperseded: false,
            familyFilter: '',
            mfrFilter: '',
            batteryFilter: '',
            levelFilter: '',
            sortBy: 'updated',
            displayMode: 'split',
        },
        assetDetail: {
            tab: 'params',
            query: '',
            hideEmpty: true,
            selectedGroupId: '',
        },
        compare: {
            onlyDiff: true,
            hideEmpty: true,
            selectedGroupId: '',
            query: '',
            expanded: false,
        },
        knowledge: {
            annQuery: '',
            regQuery: '',
            regStatusFilter: 'all',
            activeAnnKey: null,
            activeRegKey: null,
        },
        survey: {
            activeProjectId: null,
            detailTab: 'timeline',
            matrix: true,
        },
        labs: {
            layoutPref: null,
            dockFullscreen: false,
        },
        scrollTops: {},
    };
}

function safeGet(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function safeSet(key: string, value: string): boolean {
    try {
        window.localStorage.setItem(key, value);
        return true;
    } catch {
        return false;
    }
}

function safeStr(v: unknown, fallback = ''): string {
    return typeof v === 'string' ? v : fallback;
}

function safeNullableStr(v: unknown): string | null {
    return typeof v === 'string' && v.trim().length > 0 ? v : null;
}

function safeBool(v: unknown, fallback: boolean): boolean {
    return typeof v === 'boolean' ? v : fallback;
}

function normalizeScrollTops(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const entries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!k || typeof v !== 'number' || !Number.isFinite(v)) continue;
        const clamped = Math.max(0, Math.round(v));
        if (clamped > 0) {
            entries.push([k, clamped]);
        }
    }
    const sliced = entries.slice(-MAX_SCROLL_ANCHORS);
    return Object.fromEntries(sliced);
}

function normalizeSession(raw: unknown, nowMs = Date.now()): MobileSessionSnapshot | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const obj = raw as Partial<MobileSessionSnapshot>;
    if (obj.v !== 1) return null;
    const updatedAtMs =
        typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs)
            ? obj.updatedAtMs
            : 0;
    if (updatedAtMs <= 0 || nowMs - updatedAtMs > SESSION_TTL_MS) {
        return null;
    }

    const defaults = createDefaultSession(nowMs);
    const al = (obj.assetList ?? {}) as Partial<AssetListSessionState>;
    const ad = (obj.assetDetail ?? {}) as Partial<AssetDetailSessionState>;
    const cp = (obj.compare ?? {}) as Partial<CompareSessionState>;
    const kn = (obj.knowledge ?? {}) as Partial<KnowledgeSessionState>;
    const sv = (obj.survey ?? {}) as Partial<SurveySessionState>;
    const lb = (obj.labs ?? {}) as Partial<LabsSessionState>;

    return {
        v: 1,
        updatedAtMs,
        activeAssetFile: safeNullableStr(obj.activeAssetFile),
        assetList: {
            query: safeStr(al.query, defaults.assetList.query),
            onlyStarred: safeBool(al.onlyStarred, defaults.assetList.onlyStarred),
            onlyKeyVehicle: safeBool(al.onlyKeyVehicle, defaults.assetList.onlyKeyVehicle),
            includeSuperseded: safeBool(al.includeSuperseded, defaults.assetList.includeSuperseded),
            familyFilter: safeStr(al.familyFilter, defaults.assetList.familyFilter),
            mfrFilter: safeStr(al.mfrFilter, defaults.assetList.mfrFilter),
            batteryFilter: safeStr(al.batteryFilter, defaults.assetList.batteryFilter),
            levelFilter: safeStr(al.levelFilter, defaults.assetList.levelFilter),
            sortBy:
                typeof al.sortBy === 'string' && VALID_SORT_MODES.has(al.sortBy)
                    ? (al.sortBy as AssetListSortMode)
                    : defaults.assetList.sortBy,
            displayMode:
                typeof al.displayMode === 'string' && VALID_DISPLAY_MODES.has(al.displayMode)
                    ? (al.displayMode as AssetListDisplayMode)
                    : defaults.assetList.displayMode,
        },
        assetDetail: {
            tab:
                typeof ad.tab === 'string' && VALID_DETAIL_TABS.has(ad.tab)
                    ? (ad.tab as AssetDetailTab)
                    : defaults.assetDetail.tab,
            query: safeStr(ad.query, defaults.assetDetail.query),
            hideEmpty: safeBool(ad.hideEmpty, defaults.assetDetail.hideEmpty),
            selectedGroupId: safeStr(ad.selectedGroupId, defaults.assetDetail.selectedGroupId),
        },
        compare: {
            onlyDiff: safeBool(cp.onlyDiff, defaults.compare.onlyDiff),
            hideEmpty: safeBool(cp.hideEmpty, defaults.compare.hideEmpty),
            selectedGroupId: safeStr(cp.selectedGroupId, defaults.compare.selectedGroupId),
            query: safeStr(cp.query, defaults.compare.query),
            expanded: safeBool(cp.expanded, defaults.compare.expanded),
        },
        knowledge: {
            annQuery: safeStr(kn.annQuery, defaults.knowledge.annQuery),
            regQuery: safeStr(kn.regQuery, defaults.knowledge.regQuery),
            regStatusFilter:
                typeof kn.regStatusFilter === 'string' && VALID_REG_FILTERS.has(kn.regStatusFilter)
                    ? (kn.regStatusFilter as RegStatusFilter)
                    : defaults.knowledge.regStatusFilter,
            activeAnnKey: safeNullableStr(kn.activeAnnKey),
            activeRegKey: safeNullableStr(kn.activeRegKey),
        },
        survey: {
            activeProjectId: safeNullableStr(sv.activeProjectId),
            detailTab:
                typeof sv.detailTab === 'string' && VALID_SURVEY_TABS.has(sv.detailTab)
                    ? (sv.detailTab as SurveyDetailTab)
                    : defaults.survey.detailTab,
            matrix: safeBool(sv.matrix, defaults.survey.matrix),
        },
        labs: {
            layoutPref:
                typeof lb.layoutPref === 'string' && VALID_LAB_LAYOUTS.has(lb.layoutPref)
                    ? (lb.layoutPref as LabLayoutPref)
                    : null,
            dockFullscreen: safeBool(lb.dockFullscreen, defaults.labs.dockFullscreen),
        },
        scrollTops: normalizeScrollTops(obj.scrollTops),
    };
}

let cachedSnapshot: MobileSessionSnapshot | null = null;
let lastWrittenRaw: string | null = null;
let scrollFlushTimer: number | null = null;
let dirty = false;

function cancelScrollFlushTimer(): void {
    if (scrollFlushTimer !== null) {
        if (typeof window !== 'undefined') {
            window.clearTimeout(scrollFlushTimer);
        }
        scrollFlushTimer = null;
    }
}

function writeSnapshotSync(snapshot: MobileSessionSnapshot): void {
    snapshot.updatedAtMs = Date.now();
    const serialized = JSON.stringify(snapshot);
    cachedSnapshot = snapshot;
    dirty = false;
    cancelScrollFlushTimer();
    if (safeSet(KEY_SESSION, serialized)) {
        lastWrittenRaw = serialized;
    }
}

/** 读取并校验当前会话快照；若外部清空或修改了 localStorage，自动放弃内存缓存重新水合 */
export function loadSessionSnapshot(): MobileSessionSnapshot {
    const raw = typeof window === 'undefined' ? null : safeGet(KEY_SESSION);
    if (cachedSnapshot !== null && raw === lastWrittenRaw) {
        if (Date.now() - cachedSnapshot.updatedAtMs > SESSION_TTL_MS) {
            cancelScrollFlushTimer();
            dirty = false;
            cachedSnapshot = createDefaultSession();
            lastWrittenRaw = null;
        }
        return cachedSnapshot;
    }

    // 外部（如测试 localStorage.clear()、其他标签页写入）变更了底层存储 → 丢弃挂起的防抖写入
    cancelScrollFlushTimer();
    dirty = false;

    if (!raw) {
        cachedSnapshot = createDefaultSession();
        lastWrittenRaw = null;
        return cachedSnapshot;
    }

    try {
        const parsed = normalizeSession(JSON.parse(raw));
        if (parsed) {
            cachedSnapshot = parsed;
            lastWrittenRaw = raw;
            return cachedSnapshot;
        }
    } catch {
        // 损坏 JSON 直接回退默认状态
    }

    cachedSnapshot = createDefaultSession();
    lastWrittenRaw = null;
    return cachedSnapshot;
}

export function patchSessionSnapshot(
    patch: Partial<Pick<MobileSessionSnapshot, 'activeAssetFile'>>,
): void {
    const current = loadSessionSnapshot();
    const next: MobileSessionSnapshot = {
        ...current,
        ...patch,
    };
    writeSnapshotSync(next);
}

export function patchAssetListSession(patch: Partial<AssetListSessionState>): void {
    const current = loadSessionSnapshot();
    writeSnapshotSync({
        ...current,
        assetList: { ...current.assetList, ...patch },
    });
}

export function patchAssetDetailSession(patch: Partial<AssetDetailSessionState>): void {
    const current = loadSessionSnapshot();
    writeSnapshotSync({
        ...current,
        assetDetail: { ...current.assetDetail, ...patch },
    });
}

export function patchCompareSession(patch: Partial<CompareSessionState>): void {
    const current = loadSessionSnapshot();
    writeSnapshotSync({
        ...current,
        compare: { ...current.compare, ...patch },
    });
}

export function patchKnowledgeSession(patch: Partial<KnowledgeSessionState>): void {
    const current = loadSessionSnapshot();
    writeSnapshotSync({
        ...current,
        knowledge: { ...current.knowledge, ...patch },
    });
}

export function patchSurveySession(patch: Partial<SurveySessionState>): void {
    const current = loadSessionSnapshot();
    writeSnapshotSync({
        ...current,
        survey: { ...current.survey, ...patch },
    });
}

export function patchLabsSession(patch: Partial<LabsSessionState>): void {
    const current = loadSessionSnapshot();
    writeSnapshotSync({
        ...current,
        labs: { ...current.labs, ...patch },
    });
}

export function getScrollAnchor(key: string): number {
    if (!key) return 0;
    const snap = loadSessionSnapshot();
    const value = snap.scrollTops[key];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export function setScrollAnchor(key: string, top: number): void {
    if (!key || !Number.isFinite(top)) return;
    const current = loadSessionSnapshot();
    const clamped = Math.max(0, Math.round(top));
    const nextScrolls: Record<string, number> = { ...current.scrollTops };

    if (clamped <= 0) {
        if (!(key in nextScrolls)) return;
        delete nextScrolls[key];
    } else {
        if (nextScrolls[key] === clamped) return;
        delete nextScrolls[key];
        nextScrolls[key] = clamped;
        const keys = Object.keys(nextScrolls);
        while (keys.length > MAX_SCROLL_ANCHORS) {
            const oldest = keys.shift();
            if (oldest) delete nextScrolls[oldest];
        }
    }

    cachedSnapshot = {
        ...current,
        scrollTops: nextScrolls,
        updatedAtMs: Date.now(),
    };
    dirty = true;

    cancelScrollFlushTimer();
    if (typeof window !== 'undefined') {
        scrollFlushTimer = window.setTimeout(() => {
            flushSessionSnapshot();
        }, SCROLL_FLUSH_DELAY_MS);
    }
}

export function flushSessionSnapshot(): void {
    cancelScrollFlushTimer();
    if (!dirty || !cachedSnapshot) return;
    writeSnapshotSync(cachedSnapshot);
}

/**
 * 监听 iOS/桌面退后台与页面卸载事件，立即将防抖中的滚动锚点刷入 localStorage。
 */
export function installSessionFlushListeners(): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return () => {};
    }
    const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
            flushSessionSnapshot();
        }
    };
    const onFlush = () => {
        flushSessionSnapshot();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onFlush);
    window.addEventListener('beforeunload', onFlush);
    return () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('pagehide', onFlush);
        window.removeEventListener('beforeunload', onFlush);
        flushSessionSnapshot();
    };
}

/**
 * 收到 401（桌面端撤销该设备）时调用：清空全部远程相关续接态与滚动锚点，
 * 但完整保留本地离线「现场调研」状态与调研滚动锚点。
 */
export function clearRemoteSessionState(): void {
    const current = loadSessionSnapshot();
    const defaults = createDefaultSession();
    const keptScrolls: Record<string, number> = {};
    for (const [key, value] of Object.entries(current.scrollTops)) {
        if (key.startsWith('survey:')) {
            keptScrolls[key] = value;
        }
    }
    writeSnapshotSync({
        ...defaults,
        survey: { ...current.survey },
        scrollTops: keptScrolls,
    });
}
