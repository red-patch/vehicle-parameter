import { useCallback, useState } from 'react';
import { MAX_LV_ACCESSORY_DEVICES } from './engine/accessoryParser';
import {
  createDefaultBatteryRangeState,
  VEHICLE_PRESET_BATTERY_DEFAULTS,
} from './engine/constants';
import { sanitizeCandidatePacks } from './engine/rangeModel';
import type {
  BatteryRangeState,
  BenchmarkVehicle,
  DutyScenario,
  DutySegment,
  DynamicsWorkspaceState,
  LvAccessoryDevice,
  VehiclePhysicsParams,
  VehiclePresetId,
} from './types';

export const DYNAMICS_SNAPSHOT_STORAGE_KEY = 'vpw:dynamics:snapshots:v1';
export const DYNAMICS_SNAPSHOT_SCHEMA_VERSION = 1;
export const MAX_DYNAMICS_SNAPSHOTS = 20;

export interface DynamicsSnapshot {
  id: string;
  name: string;
  savedAt: string;
  workspace: DynamicsWorkspaceState;
  benchmarks: BenchmarkVehicle[];
  benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>;
}

interface SnapshotEnvelopeV1 {
  schemaVersion: 1;
  items: DynamicsSnapshot[];
}

export interface SnapshotSaveResult {
  ok: boolean;
  snapshot?: DynamicsSnapshot;
  evictedName?: string;
  error?: string;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function finiteOr(raw: unknown, fallback: number, min?: number, max?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  let val = raw;
  if (min !== undefined && val < min) val = min;
  if (max !== undefined && val > max) val = max;
  return val;
}

function sanitizeSegment(raw: unknown, idx: number): DutySegment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : `seg-${idx + 1}`,
    label: typeof obj.label === 'string' && obj.label.trim() ? obj.label : `分段 ${idx + 1}`,
    speedKmh: finiteOr(obj.speedKmh, 0, 0, 160),
    gradePct: finiteOr(obj.gradePct, 0, -40, 40),
    timeSharePct: finiteOr(obj.timeSharePct, 0, 0, 100),
  };
}

function sanitizeScenario(raw: unknown, idx: number): DutyScenario | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawSegs = Array.isArray(obj.segments) ? obj.segments : [];
  const segments = rawSegs
    .map((s, i) => sanitizeSegment(s, i))
    .filter((s): s is DutySegment => s !== null);
  if (segments.length === 0) return null;

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : `scenario-${idx + 1}`,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : `工况 ${idx + 1}`,
    dynamicFactor: finiteOr(obj.dynamicFactor, 1.2, 1.0, 2.0),
    segments,
    hvHvacKw: finiteOr(obj.hvHvacKw, 0, 0, 20),
    hvTmsKw: finiteOr(obj.hvTmsKw, 0, 0, 10),
    hvWorkKw: finiteOr(obj.hvWorkKw, 0, 0, 50),
    lvExtraWatts: finiteOr(obj.lvExtraWatts, 0, 0, 2000),
    tempCapacityRatio: finiteOr(obj.tempCapacityRatio, 1.0, 0.5, 1.0),
    regenPowerScale: finiteOr(obj.regenPowerScale, 1.0, 0, 1.0),
    includeInMatrix: typeof obj.includeInMatrix === 'boolean' ? obj.includeInMatrix : true,
  };
}

function sanitizeLvDevice(raw: unknown, idx: number): LvAccessoryDevice | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `设备 ${idx + 1}`;
  const subCategory =
    typeof obj.subCategory === 'string' && obj.subCategory.trim()
      ? obj.subCategory.trim()
      : undefined;
  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : `lv-${idx + 1}`,
    name,
    ...(subCategory ? { subCategory } : {}),
    workType: obj.workType === 'continuous' ? 'continuous' : 'intermittent',
    ratedWatts: finiteOr(obj.ratedWatts, 0, 0, 50000),
    dutyCycle: finiteOr(obj.dutyCycle, 0, 0, 1),
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
  };
}

/**
 * 纯函数清洗与向后兼容迁移（vpw:dynamics:snapshots:v1）：
 * - 旧快照无 batteryRange 字段时自动补齐默认值；
 * - 校验全部 Number.isFinite、限制 lvDevices 上限 200 条、自动修复悬空 activeScenarioId。
 */
export function sanitizeBatteryRangeState(
  raw: unknown,
  fallbackPresetId?: VehiclePresetId,
): BatteryRangeState {
  const base = createDefaultBatteryRangeState();
  if (fallbackPresetId && VEHICLE_PRESET_BATTERY_DEFAULTS[fallbackPresetId]) {
    const presetBattery = VEHICLE_PRESET_BATTERY_DEFAULTS[fallbackPresetId];
    base.referenceBatteryKwh = presetBattery.referenceBatteryKwh;
    base.selectedPackKwh = presetBattery.selectedPackKwh;
    base.candidatePacksKwh = [...presetBattery.candidatePacksKwh];
  }

  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const obj = raw as Record<string, unknown>;
  const referenceBatteryKwh = finiteOr(obj.referenceBatteryKwh, base.referenceBatteryKwh, 1, 1000);
  const selectedPackKwh = finiteOr(obj.selectedPackKwh, referenceBatteryKwh, 1, 2000);
  const candidatePacksKwh = Array.isArray(obj.candidatePacksKwh)
    ? sanitizeCandidatePacks(
        obj.candidatePacksKwh.filter((v): v is number => typeof v === 'number'),
        referenceBatteryKwh,
      )
    : base.candidatePacksKwh;

  const rawScenarios = Array.isArray(obj.scenarios) ? obj.scenarios : [];
  const sanitizedScenarios = rawScenarios
    .slice(0, 8)
    .map((sc, i) => sanitizeScenario(sc, i))
    .filter((sc): sc is DutyScenario => sc !== null);
  const scenarios = sanitizedScenarios.length > 0 ? sanitizedScenarios : base.scenarios;

  const rawActiveId = typeof obj.activeScenarioId === 'string' ? obj.activeScenarioId : '';
  const activeScenarioId = scenarios.some((sc) => sc.id === rawActiveId)
    ? rawActiveId
    : scenarios[0].id;

  const lvDevices = Array.isArray(obj.lvDevices)
    ? obj.lvDevices
        .slice(0, MAX_LV_ACCESSORY_DEVICES)
        .map((d, i) => sanitizeLvDevice(d, i))
        .filter((d): d is LvAccessoryDevice => d !== null)
    : base.lvDevices;

  return {
    referenceBatteryKwh,
    selectedPackKwh,
    packEnergyDensityWhKg: finiteOr(obj.packEnergyDensityWhKg, base.packEnergyDensityWhKg, 90, 250),
    enableMassCoupling:
      typeof obj.enableMassCoupling === 'boolean' ? obj.enableMassCoupling : base.enableMassCoupling,
    usableSocRatio: finiteOr(obj.usableSocRatio, base.usableSocRatio, 0.5, 1.0),
    sohRatio: finiteOr(obj.sohRatio, base.sohRatio, 0.6, 1.0),
    candidatePacksKwh,
    motorInverterEfficiency: finiteOr(
      obj.motorInverterEfficiency,
      base.motorInverterEfficiency,
      0.7,
      0.96,
    ),
    batteryDischargeEfficiency: finiteOr(
      obj.batteryDischargeEfficiency,
      base.batteryDischargeEfficiency,
      0.85,
      1.0,
    ),
    dcdcEfficiency: finiteOr(obj.dcdcEfficiency, base.dcdcEfficiency, 0.75, 0.96),
    scenarios,
    activeScenarioId,
    enableRegen: typeof obj.enableRegen === 'boolean' ? obj.enableRegen : base.enableRegen,
    regenRecoveryRatio: finiteOr(obj.regenRecoveryRatio, base.regenRecoveryRatio, 0, 0.6),
    accessoryMode: obj.accessoryMode === 'detail' ? 'detail' : 'summary',
    lvSummaryWatts: finiteOr(obj.lvSummaryWatts, base.lvSummaryWatts, 0, 5000),
    lvDevices,
    targetRangeKm: finiteOr(obj.targetRangeKm, base.targetRangeKm, 0, 1500),
    targetHours: finiteOr(obj.targetHours, base.targetHours, 0, 72),
    useRangeTarget:
      typeof obj.useRangeTarget === 'boolean' ? obj.useRangeTarget : base.useRangeTarget,
    useHoursTarget:
      typeof obj.useHoursTarget === 'boolean' ? obj.useHoursTarget : base.useHoursTarget,
  };
}

function isValidSnapshotItem(raw: unknown): raw is DynamicsSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.name === 'string' &&
    typeof obj.savedAt === 'string' &&
    !!obj.workspace &&
    typeof obj.workspace === 'object' &&
    Array.isArray(obj.benchmarks) &&
    !!obj.benchmarkOverrides &&
    typeof obj.benchmarkOverrides === 'object'
  );
}

function hydrateSnapshot(snap: DynamicsSnapshot): DynamicsSnapshot {
  return {
    ...snap,
    workspace: {
      ...snap.workspace,
      batteryRange: sanitizeBatteryRangeState(snap.workspace.batteryRange),
    },
  };
}

function loadSnapshotsFromStorage(): DynamicsSnapshot[] {
  try {
    const raw = window.localStorage.getItem(DYNAMICS_SNAPSHOT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<SnapshotEnvelopeV1>;
    if (
      !parsed ||
      parsed.schemaVersion !== DYNAMICS_SNAPSHOT_SCHEMA_VERSION ||
      !Array.isArray(parsed.items)
    ) {
      window.localStorage.removeItem(DYNAMICS_SNAPSHOT_STORAGE_KEY);
      return [];
    }
    return parsed.items
      .filter(isValidSnapshotItem)
      .slice(0, MAX_DYNAMICS_SNAPSHOTS)
      .map(hydrateSnapshot);
  } catch {
    try {
      window.localStorage.removeItem(DYNAMICS_SNAPSHOT_STORAGE_KEY);
    } catch {
      // ignore storage cleanup failure
    }
    return [];
  }
}

function persistSnapshotsToStorage(items: DynamicsSnapshot[]): { ok: boolean; error?: string } {
  const envelope: SnapshotEnvelopeV1 = {
    schemaVersion: DYNAMICS_SNAPSHOT_SCHEMA_VERSION,
    items,
  };
  try {
    window.localStorage.setItem(DYNAMICS_SNAPSHOT_STORAGE_KEY, JSON.stringify(envelope));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22);
    return {
      ok: false,
      error: isQuota
        ? '浏览器本地存储空间已满（QuotaExceededError），请删除旧存档后重试'
        : '保存本地研究存档失败，请检查浏览器存储权限',
    };
  }
}

export function useDynamicsSnapshots() {
  const [snapshots, setSnapshots] = useState<DynamicsSnapshot[]>(() => loadSnapshotsFromStorage());

  const saveSnapshot = useCallback(
    (
      name: string,
      payload: {
        workspace: DynamicsWorkspaceState;
        benchmarks: BenchmarkVehicle[];
        benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>;
      },
    ): SnapshotSaveResult => {
      const trimmed =
        name.trim() || `研究方案 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      const newItem: DynamicsSnapshot = {
        id: `dyn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        savedAt: new Date().toISOString(),
        workspace: deepClone({
          ...payload.workspace,
          batteryRange: sanitizeBatteryRangeState(payload.workspace.batteryRange),
        }),
        benchmarks: deepClone(payload.benchmarks),
        benchmarkOverrides: deepClone(payload.benchmarkOverrides),
      };

      // 最新在前；超出上限 20 条时 FIFO 淘汰最旧存档（数组末尾）
      let evictedName: string | undefined;
      const next = [newItem, ...snapshots];
      if (next.length > MAX_DYNAMICS_SNAPSHOTS) {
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
    (id: string): DynamicsSnapshot | null => {
      const target = snapshots.find((s) => s.id === id);
      return target ? hydrateSnapshot(deepClone(target)) : null;
    },
    [snapshots],
  );

  return {
    snapshots,
    maxSnapshots: MAX_DYNAMICS_SNAPSHOTS,
    saveSnapshot,
    renameSnapshot,
    deleteSnapshot,
    cloneSnapshotForRestore,
  };
}
