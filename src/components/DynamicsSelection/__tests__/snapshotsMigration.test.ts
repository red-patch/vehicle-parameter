import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import { computeLvAccessoryPowerWatts } from '../engine/rangeModel';
import {
  DYNAMICS_SNAPSHOT_SCHEMA_VERSION,
  DYNAMICS_SNAPSHOT_STORAGE_KEY,
  sanitizeBatteryRangeState,
  useDynamicsSnapshots,
} from '../useDynamicsSnapshots';

describe('Dynamics snapshots backward-compatible migration (v1)', () => {
  it('fills complete defaults when legacy v1 snapshot has no batteryRange field', () => {
    const hydrated = sanitizeBatteryRangeState(undefined);
    expect(hydrated.scenarios).toHaveLength(4);
    expect(hydrated.activeScenarioId).toBe(hydrated.scenarios[0].id);
    expect(hydrated.lvDevices).toHaveLength(34);
    expect(hydrated.candidatePacksKwh).toEqual([20, 30, 42, 53]);

    // 验证明细底表默认连续功耗精确等于 781.821 W
    const detailPower = computeLvAccessoryPowerWatts(
      { ...hydrated, accessoryMode: 'detail' },
      hydrated.scenarios[0],
    );
    expect(detailPower).toBeCloseTo(781.821, 3);
  });

  it('sanitizes corrupted/partial fields, clamps bounds, and repairs dangling activeScenarioId', () => {
    const oversizedDevices = Array.from({ length: 240 }, (_, i) => ({
      id: `d-${i}`,
      name: `Device ${i}`,
      workType: 'continuous',
      ratedWatts: 10,
      dutyCycle: 1,
      enabled: true,
    }));

    const cleaned = sanitizeBatteryRangeState({
      referenceBatteryKwh: Number.NaN,
      selectedPackKwh: Number.POSITIVE_INFINITY,
      packEnergyDensityWhKg: 999,
      usableSocRatio: 0.1,
      sohRatio: 2.5,
      candidatePacksKwh: [53, -10, 30, 30, 20, 42, 60, 80, 100],
      activeScenarioId: 'non_existent_scenario_id',
      lvDevices: oversizedDevices,
    });

    expect(Number.isFinite(cleaned.referenceBatteryKwh)).toBe(true);
    expect(Number.isFinite(cleaned.selectedPackKwh)).toBe(true);
    expect(cleaned.packEnergyDensityWhKg).toBe(250);
    expect(cleaned.usableSocRatio).toBe(0.5);
    expect(cleaned.sohRatio).toBe(1.0);
    expect(cleaned.candidatePacksKwh).toEqual([20, 30, 42, 53, 60, 80]);
    expect(cleaned.scenarios.some((sc) => sc.id === cleaned.activeScenarioId)).toBe(true);
    expect(cleaned.lvDevices).toHaveLength(200);
  });

  it('loads and restores legacy localStorage v1 snapshots without batteryRange seamlessly', () => {
    const legacyWorkspace = { ...DEFAULT_WORKSPACE_STATE };
    delete (legacyWorkspace as { batteryRange?: unknown }).batteryRange;

    const legacyEnvelope = {
      schemaVersion: DYNAMICS_SNAPSHOT_SCHEMA_VERSION,
      items: [
        {
          id: 'legacy-snap-1',
          name: '历史动力制动存档',
          savedAt: '2026-12-11T08:00:00.000Z',
          workspace: legacyWorkspace,
          benchmarks: [],
          benchmarkOverrides: {},
        },
      ],
    };

    const storageMap = new Map<string, string>([
      [DYNAMICS_SNAPSHOT_STORAGE_KEY, JSON.stringify(legacyEnvelope)],
    ]);
    const originalStorage = window.localStorage;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      },
    });

    try {
      const { result } = renderHook(() => useDynamicsSnapshots());
      expect(result.current.snapshots).toHaveLength(1);
      const restored = result.current.cloneSnapshotForRestore('legacy-snap-1');
      expect(restored).not.toBeNull();
      expect(restored?.workspace.batteryRange).toBeDefined();
      expect(restored?.workspace.batteryRange?.scenarios.length).toBeGreaterThanOrEqual(4);
      expect(
        restored?.workspace.batteryRange?.scenarios.some(
          (sc) => sc.id === restored.workspace.batteryRange?.activeScenarioId,
        ),
      ).toBe(true);
    } finally {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: originalStorage,
      });
    }
  });
});
