import { useCallback, useState } from 'react';
import { sanitizeBatteryRangeState } from '../DynamicsSelection/useDynamicsSnapshots';
import type { BenchmarkVehicle } from '../DynamicsSelection/types';
import type { BatteryLabWorkspace } from './useBatteryLabParams';

export const BATTERY_SNAPSHOT_STORAGE_KEY = 'vpw:battery-range:snapshots:v1';
export const BATTERY_SNAPSHOT_SCHEMA_VERSION = 1;
export const MAX_BATTERY_SNAPSHOTS = 20;

export interface BatteryLabSnapshot {
  id: string;
  name: string;
  savedAt: string;
  workspace: BatteryLabWorkspace;
  benchmarks: BenchmarkVehicle[];
}

interface BatterySnapshotEnvelopeV1 {
  schemaVersion: 1;
  items: BatteryLabSnapshot[];
}

export interface BatterySnapshotSaveResult {
  ok: boolean;
  snapshot?: BatteryLabSnapshot;
  evictedName?: string;
  error?: string;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isValidSnapshotItem(raw: unknown): raw is BatteryLabSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    typeof obj.savedAt === 'string' &&
    !!obj.workspace &&
    typeof obj.workspace === 'object' &&
    Array.isArray(obj.benchmarks)
  );
}

function hydrateSnapshot(snap: BatteryLabSnapshot): BatteryLabSnapshot {
  return {
    ...snap,
    workspace: {
      ...snap.workspace,
      batteryRange: sanitizeBatteryRangeState(snap.workspace.batteryRange),
    },
  };
}

function loadSnapshotsFromStorage(): BatteryLabSnapshot[] {
  try {
    const raw = window.localStorage.getItem(BATTERY_SNAPSHOT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<BatterySnapshotEnvelopeV1>;
    if (
      !parsed ||
      parsed.schemaVersion !== BATTERY_SNAPSHOT_SCHEMA_VERSION ||
      !Array.isArray(parsed.items)
    ) {
      window.localStorage.removeItem(BATTERY_SNAPSHOT_STORAGE_KEY);
      return [];
    }
    return parsed.items
      .filter(isValidSnapshotItem)
      .slice(0, MAX_BATTERY_SNAPSHOTS)
      .map(hydrateSnapshot);
  } catch {
    try {
      window.localStorage.removeItem(BATTERY_SNAPSHOT_STORAGE_KEY);
    } catch {
      // ignore storage cleanup failure
    }
    return [];
  }
}

function persistSnapshotsToStorage(items: BatteryLabSnapshot[]): { ok: boolean; error?: string } {
  const envelope: BatterySnapshotEnvelopeV1 = {
    schemaVersion: BATTERY_SNAPSHOT_SCHEMA_VERSION,
    items,
  };
  try {
    window.localStorage.setItem(BATTERY_SNAPSHOT_STORAGE_KEY, JSON.stringify(envelope));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22);
    return {
      ok: false,
      error: isQuota
        ? '浏览器本地存储空间已满（QuotaExceededError），请删除旧存档后重试'
        : '保存电池研究存档失败，请检查浏览器存储权限',
    };
  }
}

export function useBatterySnapshots() {
  const [snapshots, setSnapshots] = useState<BatteryLabSnapshot[]>(() => loadSnapshotsFromStorage());

  const saveSnapshot = useCallback(
    (
      name: string,
      payload: { workspace: BatteryLabWorkspace; benchmarks: BenchmarkVehicle[] },
    ): BatterySnapshotSaveResult => {
      const trimmed =
        name.trim() || `续航方案 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      const newItem: BatteryLabSnapshot = {
        id: `bat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        savedAt: new Date().toISOString(),
        workspace: deepClone({
          ...payload.workspace,
          batteryRange: sanitizeBatteryRangeState(payload.workspace.batteryRange),
        }),
        benchmarks: deepClone(payload.benchmarks),
      };

      let evictedName: string | undefined;
      const next = [newItem, ...snapshots];
      if (next.length > MAX_BATTERY_SNAPSHOTS) {
        const evicted = next.pop();
        evictedName = evicted?.name;
      }

      const persisted = persistSnapshotsToStorage(next);
      if (!persisted.ok) {
        return { ok: false, error: persisted.error };
      }
      setSnapshots(next);
      return { ok: true, snapshot: newItem, evictedName };
    },
    [snapshots],
  );

  const renameSnapshot = useCallback(
    (id: string, nextName: string): boolean => {
      const trimmed = nextName.trim();
      if (!trimmed) return false;
      const next = snapshots.map((s) => (s.id === id ? { ...s, name: trimmed } : s));
      const persisted = persistSnapshotsToStorage(next);
      if (!persisted.ok) return false;
      setSnapshots(next);
      return true;
    },
    [snapshots],
  );

  const deleteSnapshot = useCallback(
    (id: string): boolean => {
      const next = snapshots.filter((s) => s.id !== id);
      const persisted = persistSnapshotsToStorage(next);
      if (!persisted.ok) return false;
      setSnapshots(next);
      return true;
    },
    [snapshots],
  );

  const cloneSnapshotForRestore = useCallback(
    (id: string): BatteryLabSnapshot | null => {
      const target = snapshots.find((s) => s.id === id);
      return target ? hydrateSnapshot(deepClone(target)) : null;
    },
    [snapshots],
  );

  return {
    snapshots,
    maxSnapshots: MAX_BATTERY_SNAPSHOTS,
    saveSnapshot,
    renameSnapshot,
    deleteSnapshot,
    cloneSnapshotForRestore,
  };
}
