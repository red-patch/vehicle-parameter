import type { MobileAssetDetail, OfflineSnapshot } from './types';
import type { LayoutOverride, RailOverride, ShellModePreference } from './hooks/useMobileViewport';

const KEY_STARRED = 'vpw_mobile_starred_v1';
const KEY_COMPARE = 'vpw_mobile_compare_v1';
const KEY_COMPARE_GROUPS = 'vpw_mobile_compare_groups_v1';
const KEY_THEME = 'vpw_mobile_theme_v1';
const KEY_OFFLINE_ENABLED = 'vpw_mobile_offline_enabled_v1';
const KEY_OFFLINE_SNAPSHOTS = 'vpw_mobile_offline_snapshots_v1';
const KEY_LAST_ROUTE = 'vpw_mobile_last_route_v1';
const KEY_RECENT_MODULES = 'vpw_mobile_recent_v1';
const KEY_LAYOUT_OVERRIDE = 'vpw_mobile_layout_override_v1';
const KEY_RAIL_OVERRIDE = 'vpw_mobile_rail_override_v1';
const KEY_SHELL_MODE = 'vpw_mobile_shell_mode_v1';
const KEY_DESKTOP_SIDEBAR_COLLAPSED = 'vpw_desktop_sidebar_collapsed_v1';
const KEY_RECENT_SEARCHES = 'vpw_mobile_recent_searches_v1';
const KEY_RECENT_ASSETS = 'vpw_mobile_recent_assets_v1';
const KEY_FILTER_PRESETS = 'vpw_mobile_filter_presets_v1';

/** 离线只读快照硬上限：只存重点收藏车，绝不整库同步（ADR-0004） */
export const MAX_OFFLINE_SNAPSHOTS = 30;
export const MAX_COMPARE_VEHICLES = 20;
export const COMPARE_SOFT_WARN_THRESHOLD = 10;
export const MAX_COMPARE_GROUPS = 10;
export const MAX_RECENT_MODULES = 6;
export const MAX_RECENT_SEARCHES = 12;
export const MAX_RECENT_ASSETS = 12;
export const MAX_FILTER_PRESETS = 12;

export type MobileSearchScope = 'assets' | 'announcements' | 'regulations' | 'global';

export interface MobileCompareGroup {
    id: string;
    name: string;
    files: string[];
    pinnedFile: string | null;
    updatedAtMs: number;
}

export interface MobileCompareState {
    activeGroupId: string;
    groups: MobileCompareGroup[];
}

export interface RecentAssetEntry {
    fileName: string;
    displayName: string;
    viewedAtMs: number;
}

export interface MobileAssetFilterPreset {
    id: string;
    name: string;
    query: string;
    onlyStarred: boolean;
    onlyKeyVehicle: boolean;
    familyFilter: string;
    mfrFilter: string;
    batteryFilter: string;
    levelFilter: string;
    includeSuperseded?: boolean;
    createdAtMs: number;
}

export type MobileThemePref = 'system' | 'light' | 'dark';
export type MobileSpace = 'lookup' | 'survey' | 'labs';
export type LookupSubView = 'assets' | 'compare' | 'announcements' | 'regulations';
export type MobileLabId =
    | 'dock-fit'
    | 'cargo-box'
    | 'dynamics'
    | 'battery'
    | 'turning'
    | 'designer'
    | 'adas-scenario'
    | 'bom'
    | 'process';

export interface MobileRouteState {
    space: MobileSpace;
    lookupView: LookupSubView;
    activeLab: MobileLabId;
}

export interface RecentModuleEntry {
    key: string;
    space: MobileSpace;
    lookupView?: LookupSubView;
    labId?: MobileLabId;
    label: string;
    visitedAtMs: number;
}

export const DEFAULT_MOBILE_ROUTE: MobileRouteState = {
    space: 'lookup',
    lookupView: 'assets',
    activeLab: 'dock-fit',
};

const VALID_SPACES = new Set<string>(['lookup', 'survey', 'labs']);
const VALID_LOOKUP_VIEWS = new Set<string>(['assets', 'compare', 'announcements', 'regulations']);
const VALID_LAB_IDS = new Set<string>([
    'dock-fit',
    'cargo-box',
    'dynamics',
    'battery',
    'turning',
    'designer',
    'adas-scenario',
    'bom',
    'process',
]);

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
        // 隐私模式或存储空间满时返回 false 供上层如实提示
        return false;
    }
}

function safeRemove(key: string): void {
    try {
        window.localStorage.removeItem(key);
    } catch {
        // 忽略
    }
}

export function loadStarred(): string[] {
    const raw = safeGet(KEY_STARRED);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
}

export function saveStarred(list: string[]): void {
    safeSet(KEY_STARRED, JSON.stringify([...new Set(list)]));
}

export function loadCompareQueue(): string[] {
    const raw = safeGet(KEY_COMPARE);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_COMPARE_VEHICLES)
            : [];
    } catch {
        return [];
    }
}

export function saveCompareQueue(list: string[]): void {
    safeSet(KEY_COMPARE, JSON.stringify([...new Set(list)].slice(0, MAX_COMPARE_VEHICLES)));
}

export function loadThemePref(): MobileThemePref {
    const raw = safeGet(KEY_THEME);
    return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

export function saveThemePref(pref: MobileThemePref): void {
    safeSet(KEY_THEME, pref);
}

/** 可选增强开关：默认严格关闭（ADR-0004 零参数默认落盘） */
export function loadOfflineEnabled(): boolean {
    return safeGet(KEY_OFFLINE_ENABLED) === 'true';
}

export function saveOfflineEnabled(enabled: boolean): void {
    safeSet(KEY_OFFLINE_ENABLED, enabled ? 'true' : 'false');
    if (!enabled) {
        purgeAllOfflineSnapshots();
    }
}

export function loadOfflineSnapshots(): Record<string, OfflineSnapshot> {
    if (!loadOfflineEnabled()) return {};
    const raw = safeGet(KEY_OFFLINE_SNAPSHOTS);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        return parsed as Record<string, OfflineSnapshot>;
    } catch {
        return {};
    }
}

export function saveOfflineSnapshot(
    fileName: string,
    productName: string,
    detail: MobileAssetDetail,
): { ok: boolean; reason?: string; snapshots: Record<string, OfflineSnapshot> } {
    if (!loadOfflineEnabled()) {
        return { ok: false, reason: '请先在「设置与离线」中开启收藏车型离线只读快照', snapshots: {} };
    }
    const current = loadOfflineSnapshots();
    const exists = Boolean(current[fileName]);
    if (!exists && Object.keys(current).length >= MAX_OFFLINE_SNAPSHOTS) {
        return {
            ok: false,
            reason: `最多仅保留 ${MAX_OFFLINE_SNAPSHOTS} 台车的离线快照，请先移除部分旧快照`,
            snapshots: current,
        };
    }
    const next: Record<string, OfflineSnapshot> = {
        ...current,
        [fileName]: {
            fileName,
            productName,
            savedAtMs: Date.now(),
            detail,
        },
    };
    const ok = safeSet(KEY_OFFLINE_SNAPSHOTS, JSON.stringify(next));
    if (!ok) {
        return {
            ok: false,
            reason: '本地存储空间不足，请先移除部分旧离线快照',
            snapshots: current,
        };
    }
    return { ok: true, snapshots: next };
}

export function removeOfflineSnapshot(fileName: string): Record<string, OfflineSnapshot> {
    const current = loadOfflineSnapshots();
    const next = { ...current };
    delete next[fileName];
    safeSet(KEY_OFFLINE_SNAPSHOTS, JSON.stringify(next));
    return next;
}

/** 一键清空，或收到 401（桌面撤销此设备令牌）时立即自动清空 */
export function purgeAllOfflineSnapshots(): void {
    safeRemove(KEY_OFFLINE_SNAPSHOTS);
}

export function formatSnapshotClock(ms: number): string {
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function loadLastRoute(): MobileRouteState {
    const raw = safeGet(KEY_LAST_ROUTE);
    if (!raw) return { ...DEFAULT_MOBILE_ROUTE };
    try {
        const parsed = JSON.parse(raw) as Partial<MobileRouteState>;
        const space: MobileSpace =
            typeof parsed.space === 'string' && VALID_SPACES.has(parsed.space)
                ? parsed.space
                : DEFAULT_MOBILE_ROUTE.space;
        const lookupView: LookupSubView =
            typeof parsed.lookupView === 'string' && VALID_LOOKUP_VIEWS.has(parsed.lookupView)
                ? parsed.lookupView
                : DEFAULT_MOBILE_ROUTE.lookupView;
        const activeLab: MobileLabId =
            typeof parsed.activeLab === 'string' && VALID_LAB_IDS.has(parsed.activeLab)
                ? parsed.activeLab
                : DEFAULT_MOBILE_ROUTE.activeLab;
        return { space, lookupView, activeLab };
    } catch {
        return { ...DEFAULT_MOBILE_ROUTE };
    }
}

export function saveLastRoute(route: MobileRouteState): void {
    safeSet(KEY_LAST_ROUTE, JSON.stringify(route));
}

export function loadRecentModules(): RecentModuleEntry[] {
    const raw = safeGet(KEY_RECENT_MODULES);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter(
                (item): item is RecentModuleEntry =>
                    Boolean(item) &&
                    typeof item.key === 'string' &&
                    typeof item.label === 'string' &&
                    typeof item.space === 'string' &&
                    VALID_SPACES.has(item.space) &&
                    typeof item.visitedAtMs === 'number',
            )
            .slice(0, MAX_RECENT_MODULES);
    } catch {
        return [];
    }
}

export function pushRecentModule(
    entry: Omit<RecentModuleEntry, 'visitedAtMs'> & { visitedAtMs?: number },
): RecentModuleEntry[] {
    const current = loadRecentModules();
    const nextItem: RecentModuleEntry = {
        ...entry,
        visitedAtMs: entry.visitedAtMs ?? Date.now(),
    };
    const next = [nextItem, ...current.filter((x) => x.key !== entry.key)].slice(
        0,
        MAX_RECENT_MODULES,
    );
    safeSet(KEY_RECENT_MODULES, JSON.stringify(next));
    return next;
}

export function loadLayoutOverride(): LayoutOverride {
    const raw = safeGet(KEY_LAYOUT_OVERRIDE);
    return raw === 'single' || raw === 'split' || raw === 'auto' ? raw : 'auto';
}

export function saveLayoutOverride(pref: LayoutOverride): void {
    safeSet(KEY_LAYOUT_OVERRIDE, pref);
}

export function loadRailOverride(): RailOverride {
    const raw = safeGet(KEY_RAIL_OVERRIDE);
    return raw === 'on' || raw === 'off' || raw === 'auto' ? raw : 'auto';
}

export function saveRailOverride(pref: RailOverride): void {
    safeSet(KEY_RAIL_OVERRIDE, pref);
}

export function loadShellModePref(): ShellModePreference {
    const raw = safeGet(KEY_SHELL_MODE);
    return raw === 'desktop' || raw === 'mobile' || raw === 'auto' ? raw : 'auto';
}

export function saveShellModePref(pref: ShellModePreference): void {
    safeSet(KEY_SHELL_MODE, pref);
}

export function loadDesktopSidebarCollapsed(): boolean {
    return safeGet(KEY_DESKTOP_SIDEBAR_COLLAPSED) === 'true';
}

export function saveDesktopSidebarCollapsed(collapsed: boolean): void {
    safeSet(KEY_DESKTOP_SIDEBAR_COLLAPSED, collapsed ? 'true' : 'false');
}

// ---------------------------------------------------------------------------
// 多对比组持久化与纯状态转换
// ---------------------------------------------------------------------------

function normalizeCompareFiles(files: unknown): string[] {
    if (!Array.isArray(files)) return [];
    return [...new Set(files.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))].slice(
        0,
        MAX_COMPARE_VEHICLES,
    );
}

function makeDefaultCompareGroup(files: string[] = []): MobileCompareGroup {
    return {
        id: 'default',
        name: '对比 1',
        files: normalizeCompareFiles(files),
        pinnedFile: null,
        updatedAtMs: Date.now(),
    };
}

function normalizeCompareState(raw: unknown, fallbackLegacyFiles: string[]): MobileCompareState {
    if (!raw || typeof raw !== 'object') {
        const g = makeDefaultCompareGroup(fallbackLegacyFiles);
        return { activeGroupId: g.id, groups: [g] };
    }
    const obj = raw as Partial<MobileCompareState>;
    const rawGroups = Array.isArray(obj.groups) ? obj.groups : [];
    const seenIds = new Set<string>();
    const groups: MobileCompareGroup[] = [];
    for (const item of rawGroups) {
        if (!item || typeof item !== 'object') continue;
        const g = item as Partial<MobileCompareGroup>;
        const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim() : '';
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        const files = normalizeCompareFiles(g.files);
        const pinnedFile =
            typeof g.pinnedFile === 'string' && files.includes(g.pinnedFile) ? g.pinnedFile : null;
        groups.push({
            id,
            name: typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 24) : `对比 ${groups.length + 1}`,
            files,
            pinnedFile,
            updatedAtMs: typeof g.updatedAtMs === 'number' ? g.updatedAtMs : Date.now(),
        });
        if (groups.length >= MAX_COMPARE_GROUPS) break;
    }
    if (groups.length === 0) {
        const g = makeDefaultCompareGroup(fallbackLegacyFiles);
        return { activeGroupId: g.id, groups: [g] };
    }
    const activeGroupId =
        typeof obj.activeGroupId === 'string' && groups.some((g) => g.id === obj.activeGroupId)
            ? obj.activeGroupId
            : groups[0].id;
    return { activeGroupId, groups };
}

export function loadCompareState(): MobileCompareState {
    const legacy = loadCompareQueue();
    const raw = safeGet(KEY_COMPARE_GROUPS);
    if (!raw) {
        const g = makeDefaultCompareGroup(legacy);
        return { activeGroupId: g.id, groups: [g] };
    }
    try {
        return normalizeCompareState(JSON.parse(raw), legacy);
    } catch {
        const g = makeDefaultCompareGroup(legacy);
        return { activeGroupId: g.id, groups: [g] };
    }
}

export function saveCompareState(state: MobileCompareState): void {
    const normalized = normalizeCompareState(state, []);
    safeSet(KEY_COMPARE_GROUPS, JSON.stringify(normalized));
    const active = normalized.groups.find((g) => g.id === normalized.activeGroupId) ?? normalized.groups[0];
    if (active) {
        safeSet(KEY_COMPARE, JSON.stringify(active.files));
    }
}

export function getActiveCompareGroup(state: MobileCompareState): MobileCompareGroup {
    return state.groups.find((g) => g.id === state.activeGroupId) ?? state.groups[0];
}

export function createCompareGroupState(
    state: MobileCompareState,
    name?: string,
): { state: MobileCompareState; created: MobileCompareGroup | null } {
    if (state.groups.length >= MAX_COMPARE_GROUPS) {
        return { state, created: null };
    }
    const id = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    let nextNum = state.groups.length + 1;
    const existingNames = new Set(state.groups.map((g) => g.name));
    while (existingNames.has(`对比 ${nextNum}`)) {
        nextNum++;
    }
    const trimmed = name?.trim().slice(0, 24);
    const created: MobileCompareGroup = {
        id,
        name: trimmed || `对比 ${nextNum}`,
        files: [],
        pinnedFile: null,
        updatedAtMs: Date.now(),
    };
    return {
        state: {
            activeGroupId: created.id,
            groups: [...state.groups, created],
        },
        created,
    };
}

export function switchCompareGroupState(
    state: MobileCompareState,
    groupId: string,
): MobileCompareState {
    if (!state.groups.some((g) => g.id === groupId)) return state;
    return { ...state, activeGroupId: groupId };
}

export function renameCompareGroupState(
    state: MobileCompareState,
    groupId: string,
    newName: string,
): MobileCompareState {
    const trimmed = newName.trim().slice(0, 24);
    if (!trimmed) return state;
    return {
        ...state,
        groups: state.groups.map((g) =>
            g.id === groupId ? { ...g, name: trimmed, updatedAtMs: Date.now() } : g,
        ),
    };
}

/** 删除对比组；若仅剩最后 1 组则兜底清空该组而不移除 */
export function deleteCompareGroupState(
    state: MobileCompareState,
    groupId: string,
): MobileCompareState {
    if (state.groups.length <= 1) {
        return {
            ...state,
            groups: state.groups.map((g) =>
                g.id === groupId ? { ...g, files: [], pinnedFile: null, updatedAtMs: Date.now() } : g,
            ),
        };
    }
    const nextGroups = state.groups.filter((g) => g.id !== groupId);
    if (nextGroups.length === state.groups.length) return state;
    const nextActive =
        state.activeGroupId === groupId ? nextGroups[0].id : state.activeGroupId;
    return {
        activeGroupId: nextActive,
        groups: nextGroups,
    };
}

export function updateActiveGroupFiles(
    state: MobileCompareState,
    updater: (files: string[]) => string[],
): MobileCompareState {
    const active = getActiveCompareGroup(state);
    const nextFiles = normalizeCompareFiles(updater(active.files));
    const nextPinned = active.pinnedFile && nextFiles.includes(active.pinnedFile) ? active.pinnedFile : null;
    return {
        ...state,
        groups: state.groups.map((g) =>
            g.id === active.id
                ? { ...g, files: nextFiles, pinnedFile: nextPinned, updatedAtMs: Date.now() }
                : g,
        ),
    };
}

export function toggleActiveGroupPinnedFile(
    state: MobileCompareState,
    fileName: string,
): MobileCompareState {
    const active = getActiveCompareGroup(state);
    if (!active.files.includes(fileName)) return state;
    const nextPinned = active.pinnedFile === fileName ? null : fileName;
    return {
        ...state,
        groups: state.groups.map((g) =>
            g.id === active.id ? { ...g, pinnedFile: nextPinned, updatedAtMs: Date.now() } : g,
        ),
    };
}

export function pruneCompareStateStaleFiles(
    state: MobileCompareState,
    keepPredicate: (fileName: string) => boolean,
): { state: MobileCompareState; changed: boolean } {
    let changed = false;
    const groups = state.groups.map((g) => {
        const nextFiles = g.files.filter(keepPredicate);
        const nextPinned = g.pinnedFile && nextFiles.includes(g.pinnedFile) ? g.pinnedFile : null;
        if (nextFiles.length !== g.files.length || nextPinned !== g.pinnedFile) {
            changed = true;
            return { ...g, files: nextFiles, pinnedFile: nextPinned, updatedAtMs: Date.now() };
        }
        return g;
    });
    return { state: changed ? { ...state, groups } : state, changed };
}

// ---------------------------------------------------------------------------
// 最近搜索词（按域隔离，仅存查询词，不落参数明细）
// ---------------------------------------------------------------------------

type RecentSearchStore = Partial<Record<MobileSearchScope, string[]>>;

function loadRecentSearchStore(): RecentSearchStore {
    const raw = safeGet(KEY_RECENT_SEARCHES);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        return parsed as RecentSearchStore;
    } catch {
        return {};
    }
}

export function loadRecentSearches(scope: MobileSearchScope): string[] {
    const store = loadRecentSearchStore();
    const list = store[scope];
    if (!Array.isArray(list)) return [];
    return list.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT_SEARCHES);
}

export function pushRecentSearch(scope: MobileSearchScope, term: string): string[] {
    const trimmed = term.trim();
    if (!trimmed) return loadRecentSearches(scope);
    const store = loadRecentSearchStore();
    const existing = Array.isArray(store[scope]) ? store[scope]! : [];
    const lower = trimmed.toLowerCase();
    const next = [
        trimmed,
        ...existing.filter((item) => typeof item === 'string' && item.trim().toLowerCase() !== lower),
    ].slice(0, MAX_RECENT_SEARCHES);
    safeSet(KEY_RECENT_SEARCHES, JSON.stringify({ ...store, [scope]: next }));
    return next;
}

export function removeRecentSearch(scope: MobileSearchScope, term: string): string[] {
    const lower = term.trim().toLowerCase();
    const store = loadRecentSearchStore();
    const existing = Array.isArray(store[scope]) ? store[scope]! : [];
    const next = existing.filter((item) => typeof item === 'string' && item.trim().toLowerCase() !== lower);
    safeSet(KEY_RECENT_SEARCHES, JSON.stringify({ ...store, [scope]: next }));
    return next;
}

export function clearRecentSearches(scope: MobileSearchScope): void {
    const store = loadRecentSearchStore();
    safeSet(KEY_RECENT_SEARCHES, JSON.stringify({ ...store, [scope]: [] }));
}

// ---------------------------------------------------------------------------
// 最近看过车型（仅存文件名与显示名，不落参数明细）
// ---------------------------------------------------------------------------

export function loadRecentAssets(): RecentAssetEntry[] {
    const raw = safeGet(KEY_RECENT_ASSETS);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter(
                (item): item is RecentAssetEntry =>
                    Boolean(item) &&
                    typeof item.fileName === 'string' &&
                    typeof item.displayName === 'string' &&
                    typeof item.viewedAtMs === 'number',
            )
            .slice(0, MAX_RECENT_ASSETS);
    } catch {
        return [];
    }
}

export function pushRecentAsset(fileName: string, displayName: string): RecentAssetEntry[] {
    const trimmedFile = fileName.trim();
    if (!trimmedFile) return loadRecentAssets();
    const current = loadRecentAssets();
    const nextEntry: RecentAssetEntry = {
        fileName: trimmedFile,
        displayName: displayName.trim() || trimmedFile.replace(/\.json$/i, ''),
        viewedAtMs: Date.now(),
    };
    const next = [nextEntry, ...current.filter((x) => x.fileName !== trimmedFile)].slice(
        0,
        MAX_RECENT_ASSETS,
    );
    safeSet(KEY_RECENT_ASSETS, JSON.stringify(next));
    return next;
}

export function clearRecentAssets(): void {
    safeRemove(KEY_RECENT_ASSETS);
}

// ---------------------------------------------------------------------------
// 常用筛选预设（仅存筛选条件与名称）
// ---------------------------------------------------------------------------

export function loadFilterPresets(): MobileAssetFilterPreset[] {
    const raw = safeGet(KEY_FILTER_PRESETS);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter(
                (item): item is MobileAssetFilterPreset =>
                    Boolean(item) && typeof item.id === 'string' && typeof item.name === 'string',
            )
            .slice(0, MAX_FILTER_PRESETS);
    } catch {
        return [];
    }
}

export function saveFilterPreset(
    preset: Omit<MobileAssetFilterPreset, 'id' | 'createdAtMs'> & { id?: string; createdAtMs?: number },
): MobileAssetFilterPreset[] {
    const current = loadFilterPresets();
    const id = preset.id?.trim() || `fp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const nextItem: MobileAssetFilterPreset = {
        id,
        name: preset.name.trim().slice(0, 24) || '未命名筛选',
        query: preset.query,
        onlyStarred: preset.onlyStarred,
        onlyKeyVehicle: preset.onlyKeyVehicle,
        familyFilter: preset.familyFilter,
        mfrFilter: preset.mfrFilter,
        batteryFilter: preset.batteryFilter,
        levelFilter: preset.levelFilter,
        includeSuperseded: Boolean(preset.includeSuperseded),
        createdAtMs: preset.createdAtMs ?? Date.now(),
    };
    const next = [nextItem, ...current.filter((p) => p.id !== id)].slice(0, MAX_FILTER_PRESETS);
    safeSet(KEY_FILTER_PRESETS, JSON.stringify(next));
    return next;
}

export function deleteFilterPreset(id: string): MobileAssetFilterPreset[] {
    const next = loadFilterPresets().filter((p) => p.id !== id);
    safeSet(KEY_FILTER_PRESETS, JSON.stringify(next));
    return next;
}
