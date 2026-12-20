import { useCallback, useRef, useState } from 'react';
import {
  DEFAULT_BRAKING_ENV,
  DEFAULT_LOAD_VIEW,
  DEFAULT_VEHICLE_PHYSICS,
  VEHICLE_PRESETS,
  VEHICLE_PRESET_BATTERY_DEFAULTS,
  createDefaultBatteryRangeState,
} from '../DynamicsSelection/engine/constants';
import { normalizeSegmentWeights, sanitizeCandidatePacks } from '../DynamicsSelection/engine/rangeModel';
import type {
  BatteryRangeState,
  BenchmarkVehicle,
  DutyScenario,
  LoadViewState,
  LvAccessoryDevice,
  VehiclePhysicsParams,
  VehiclePresetId,
} from '../DynamicsSelection/types';

export interface BatteryLabWorkspace {
  vehiclePhysics: VehiclePhysicsParams;
  maxRegenPowerKw: number;
  loadView: LoadViewState;
  batteryRange: BatteryRangeState;
}

interface BatteryHistoryState {
  workspace: BatteryLabWorkspace;
  activeVehiclePresetId: VehiclePresetId | null;
}

const MAX_UNDO_STACK = 50;
const MERGE_WINDOW_MS = 300;

function cloneBatteryRange(br: BatteryRangeState): BatteryRangeState {
  return {
    ...br,
    candidatePacksKwh: [...br.candidatePacksKwh],
    scenarios: br.scenarios.map((sc) => ({
      ...sc,
      segments: sc.segments.map((seg) => ({ ...seg })),
    })),
    lvDevices: br.lvDevices.map((d) => ({ ...d })),
  };
}

function cloneWorkspace(ws: BatteryLabWorkspace): BatteryLabWorkspace {
  return {
    vehiclePhysics: { ...ws.vehiclePhysics },
    maxRegenPowerKw: ws.maxRegenPowerKw,
    loadView: { ...ws.loadView },
    batteryRange: cloneBatteryRange(ws.batteryRange),
  };
}

function createInitialWorkspace(): BatteryLabWorkspace {
  const fullDefault = createDefaultBatteryRangeState();
  // 1A 模板库收口：默认仅激活主工况 1 套，其余内置工况收进「+ 添加工况」模板库
  const primaryScenario = fullDefault.scenarios[0];
  return {
    vehiclePhysics: { ...DEFAULT_VEHICLE_PHYSICS },
    maxRegenPowerKw: DEFAULT_BRAKING_ENV.maxRegenPowerKw,
    loadView: { ...DEFAULT_LOAD_VIEW },
    batteryRange: {
      ...fullDefault,
      activeScenarioId: primaryScenario.id,
      scenarios: [primaryScenario],
    },
  };
}

export function useBatteryLabParams() {
  const [present, setPresent] = useState<BatteryHistoryState>(() => ({
    workspace: createInitialWorkspace(),
    activeVehiclePresetId: 'robovan_2t5',
  }));
  const [activeScenarioIdState, setActiveScenarioIdState] = useState<string>(
    () => createInitialWorkspace().batteryRange.activeScenarioId,
  );
  const [sourceLabel, setSourceLabel] = useState<string | null>(null);
  const [benchmarks, setBenchmarks] = useState<BenchmarkVehicle[]>([]);
  const [past, setPast] = useState<BatteryHistoryState[]>([]);
  const [future, setFuture] = useState<BatteryHistoryState[]>([]);

  const lastEditMetaRef = useRef<{ fieldKey: string; timestamp: number } | null>(null);

  const commit = useCallback(
    (
      updater: (prev: BatteryHistoryState) => BatteryHistoryState,
      options?: { fieldKey?: string; forceNewEntry?: boolean },
    ) => {
      const now = Date.now();
      const fieldKey = options?.fieldKey ?? 'atomic';
      const canMerge =
        !options?.forceNewEntry &&
        options?.fieldKey !== undefined &&
        lastEditMetaRef.current !== null &&
        lastEditMetaRef.current.fieldKey === fieldKey &&
        now - lastEditMetaRef.current.timestamp < MERGE_WINDOW_MS;

      setPresent((prev) => {
        const next = updater(prev);
        if (!canMerge) {
          setPast((prevPast) => {
            const appended = [...prevPast, { ...prev, workspace: cloneWorkspace(prev.workspace) }];
            return appended.length > MAX_UNDO_STACK
              ? appended.slice(appended.length - MAX_UNDO_STACK)
              : appended;
          });
        }
        setFuture([]);
        lastEditMetaRef.current = { fieldKey, timestamp: now };
        return next;
      });
    },
    [],
  );

  const ensureValidActiveScenarioId = useCallback((scenarios: DutyScenario[], preferredId?: string) => {
    setActiveScenarioIdState((prevId) => {
      const target = preferredId ?? prevId;
      if (scenarios.some((sc) => sc.id === target)) return target;
      return scenarios[0]?.id ?? 'urban_delivery';
    });
  }, []);

  const updatePhysicsField = useCallback(
    <K extends keyof VehiclePhysicsParams>(key: K, value: VehiclePhysicsParams[K]) => {
      commit(
        (prev) => ({
          ...prev,
          activeVehiclePresetId: null,
          workspace: {
            ...prev.workspace,
            vehiclePhysics: { ...prev.workspace.vehiclePhysics, [key]: value },
          },
        }),
        { fieldKey: `physics.${String(key)}` },
      );
    },
    [commit],
  );

  const updateMaxRegenPowerKw = useCallback(
    (value: number) => {
      commit(
        (prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            maxRegenPowerKw: value,
          },
        }),
        { fieldKey: 'maxRegenPowerKw' },
      );
    },
    [commit],
  );

  const updateLoadView = useCallback(
    (patch: Partial<LoadViewState>) => {
      commit(
        (prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            loadView: { ...prev.workspace.loadView, ...patch },
          },
        }),
        { fieldKey: 'loadView', forceNewEntry: true },
      );
    },
    [commit],
  );

  const updateBatteryRangeField = useCallback(
    <K extends keyof BatteryRangeState>(key: K, value: BatteryRangeState[K]) => {
      commit(
        (prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            batteryRange: {
              ...prev.workspace.batteryRange,
              [key]: value,
            },
          },
        }),
        { fieldKey: `battery.${String(key)}` },
      );
    },
    [commit],
  );

  const setActiveScenarioId = useCallback((scenarioId: string) => {
    setActiveScenarioIdState(scenarioId);
  }, []);

  const updateBatteryScenario = useCallback(
    (scenarioId: string, updater: (prev: DutyScenario) => DutyScenario, fieldKey?: string) => {
      commit(
        (prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            batteryRange: {
              ...prev.workspace.batteryRange,
              scenarios: prev.workspace.batteryRange.scenarios.map((sc) =>
                sc.id === scenarioId ? updater(sc) : sc,
              ),
            },
          },
        }),
        { fieldKey: fieldKey ?? `battery.scenario.${scenarioId}` },
      );
    },
    [commit],
  );

  const addBatteryScenario = useCallback(
    (newScenario: DutyScenario) => {
      commit(
        (prev) => {
          if (prev.workspace.batteryRange.scenarios.length >= 8) return prev;
          return {
            ...prev,
            workspace: {
              ...prev.workspace,
              batteryRange: {
                ...prev.workspace.batteryRange,
                scenarios: [...prev.workspace.batteryRange.scenarios, newScenario],
              },
            },
          };
        },
        { forceNewEntry: true },
      );
      setActiveScenarioIdState(newScenario.id);
    },
    [commit],
  );

  const deleteBatteryScenario = useCallback(
    (scenarioId: string) => {
      commit(
        (prev) => {
          const list = prev.workspace.batteryRange.scenarios;
          if (list.length <= 1) return prev;
          const nextList = list.filter((sc) => sc.id !== scenarioId);
          ensureValidActiveScenarioId(nextList);
          return {
            ...prev,
            workspace: {
              ...prev.workspace,
              batteryRange: {
                ...prev.workspace.batteryRange,
                scenarios: nextList,
              },
            },
          };
        },
        { forceNewEntry: true },
      );
    },
    [commit, ensureValidActiveScenarioId],
  );

  const normalizeScenarioWeightsAtomic = useCallback(
    (scenarioId: string) => {
      commit(
        (prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            batteryRange: {
              ...prev.workspace.batteryRange,
              scenarios: prev.workspace.batteryRange.scenarios.map((sc) =>
                sc.id === scenarioId
                  ? { ...sc, segments: normalizeSegmentWeights(sc.segments) }
                  : sc,
              ),
            },
          },
        }),
        { forceNewEntry: true },
      );
    },
    [commit],
  );

  const replaceLvDevicesAtomic = useCallback(
    (devices: LvAccessoryDevice[], switchToDetailMode = true) => {
      commit(
        (prev) => ({
          ...prev,
          workspace: {
            ...prev.workspace,
            batteryRange: {
              ...prev.workspace.batteryRange,
              lvDevices: devices.map((d) => ({ ...d })),
              accessoryMode: switchToDetailMode
                ? 'detail'
                : prev.workspace.batteryRange.accessoryMode,
            },
          },
        }),
        { forceNewEntry: true },
      );
    },
    [commit],
  );

  const addCandidatePackKwh = useCallback(
    (packKwh: number, selectPack = false) => {
      if (!Number.isFinite(packKwh) || packKwh <= 0) return;
      commit(
        (prev) => {
          const cur = prev.workspace.batteryRange;
          const nextPacks = sanitizeCandidatePacks(
            [...cur.candidatePacksKwh, packKwh],
            cur.referenceBatteryKwh,
          );
          return {
            ...prev,
            workspace: {
              ...prev.workspace,
              batteryRange: {
                ...cur,
                candidatePacksKwh: nextPacks,
                selectedPackKwh: selectPack ? packKwh : cur.selectedPackKwh,
              },
            },
          };
        },
        { forceNewEntry: true },
      );
    },
    [commit],
  );

  const applyVehiclePreset = useCallback(
    (presetId: VehiclePresetId) => {
      const preset = VEHICLE_PRESETS[presetId];
      const batteryDefaults = VEHICLE_PRESET_BATTERY_DEFAULTS[presetId];
      if (!preset) return;
      setSourceLabel(null);
      commit(
        (prev) => ({
          ...prev,
          activeVehiclePresetId: presetId,
          workspace: {
            ...prev.workspace,
            vehiclePhysics: { ...preset.physics },
            batteryRange: {
              ...prev.workspace.batteryRange,
              referenceBatteryKwh: batteryDefaults.referenceBatteryKwh,
              selectedPackKwh: batteryDefaults.selectedPackKwh,
              candidatePacksKwh: [...batteryDefaults.candidatePacksKwh],
            },
          },
        }),
        { forceNewEntry: true },
      );
    },
    [commit],
  );

  const applyPhysicsPartial = useCallback(
    (patch: Partial<VehiclePhysicsParams>, nextSourceLabel?: string) => {
      if (nextSourceLabel !== undefined) {
        setSourceLabel(nextSourceLabel);
      }
      commit(
        (prev) => ({
          ...prev,
          activeVehiclePresetId: null,
          workspace: {
            ...prev.workspace,
            vehiclePhysics: { ...prev.workspace.vehiclePhysics, ...patch },
          },
        }),
        { forceNewEntry: true },
      );
    },
    [commit],
  );

  const restoreSnapshotAtomic = useCallback(
    (nextWorkspace: BatteryLabWorkspace, nextBenchmarks: BenchmarkVehicle[], snapName?: string) => {
      setSourceLabel(snapName ? `存档 · ${snapName}` : null);
      commit(
        () => ({
          workspace: cloneWorkspace(nextWorkspace),
          activeVehiclePresetId: null,
        }),
        { forceNewEntry: true },
      );
      setBenchmarks(nextBenchmarks.map((b) => ({ ...b })));
      ensureValidActiveScenarioId(
        nextWorkspace.batteryRange.scenarios,
        nextWorkspace.batteryRange.activeScenarioId,
      );
    },
    [commit, ensureValidActiveScenarioId],
  );

  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      setPresent((curr) => {
        setFuture((prevFuture) => [{ ...curr, workspace: cloneWorkspace(curr.workspace) }, ...prevFuture]);
        return previous;
      });
      ensureValidActiveScenarioId(previous.workspace.batteryRange.scenarios);
      lastEditMetaRef.current = null;
      return prevPast.slice(0, -1);
    });
  }, [ensureValidActiveScenarioId]);

  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      setPresent((curr) => {
        setPast((prevPast) => [...prevPast, { ...curr, workspace: cloneWorkspace(curr.workspace) }]);
        return next;
      });
      ensureValidActiveScenarioId(next.workspace.batteryRange.scenarios);
      lastEditMetaRef.current = null;
      return prevFuture.slice(1);
    });
  }, [ensureValidActiveScenarioId]);

  const resetAll = useCallback(() => {
    const fresh = createInitialWorkspace();
    setSourceLabel(null);
    commit(
      () => ({
        workspace: fresh,
        activeVehiclePresetId: 'robovan_2t5',
      }),
      { forceNewEntry: true },
    );
    setActiveScenarioIdState(fresh.batteryRange.activeScenarioId);
  }, [commit]);

  const effectiveActiveScenarioId = present.workspace.batteryRange.scenarios.some(
    (sc) => sc.id === activeScenarioIdState,
  )
    ? activeScenarioIdState
    : (present.workspace.batteryRange.scenarios[0]?.id ?? 'urban_delivery');

  const effectiveBatteryRange: BatteryRangeState = {
    ...present.workspace.batteryRange,
    activeScenarioId: effectiveActiveScenarioId,
  };

  const effectiveWorkspace: BatteryLabWorkspace = {
    ...present.workspace,
    batteryRange: effectiveBatteryRange,
  };

  return {
    workspace: effectiveWorkspace,
    batteryRange: effectiveBatteryRange,
    benchmarks,
    activeVehiclePresetId: present.activeVehiclePresetId,
    sourceLabel,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    updatePhysicsField,
    updateMaxRegenPowerKw,
    updateLoadView,
    updateBatteryRangeField,
    setActiveScenarioId,
    updateBatteryScenario,
    addBatteryScenario,
    deleteBatteryScenario,
    normalizeScenarioWeightsAtomic,
    replaceLvDevicesAtomic,
    addCandidatePackKwh,
    applyVehiclePreset,
    applyPhysicsPartial,
    setBenchmarks,
    restoreSnapshotAtomic,
    undo,
    redo,
    resetAll,
  };
}
