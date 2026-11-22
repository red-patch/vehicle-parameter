import type { MobileAssetDetail, OfflineSnapshot } from './types';

const KEY_STARRED = 'vpw_mobile_starred_v1';
const KEY_COMPARE = 'vpw_mobile_compare_v1';
const KEY_THEME = 'vpw_mobile_theme_v1';
const KEY_OFFLINE_ENABLED = 'vpw_mobile_offline_enabled_v1';
const KEY_OFFLINE_SNAPSHOTS = 'vpw_mobile_offline_snapshots_v1';

/** 离线只读快照硬上限：只存重点收藏车，绝不整库同步（ADR-0004） */
export const MAX_OFFLINE_SNAPSHOTS = 10;
export const MAX_COMPARE_VEHICLES = 5;

export type MobileThemePref = 'system' | 'light' | 'dark';

function safeGet(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function safeSet(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // 隐私模式或存储空间满时静默降级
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
        return { ok: false, reason: '请先在「我的」中开启收藏车型离线只读快照', snapshots: {} };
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
    safeSet(KEY_OFFLINE_SNAPSHOTS, JSON.stringify(next));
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
