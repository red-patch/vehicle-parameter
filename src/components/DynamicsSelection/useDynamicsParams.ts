import { useCallback, useRef, useState } from 'react';
import {
  createDefaultBatteryRangeState,
  DEFAULT_WORKSPACE_STATE,
  ROAD_PRESETS,
  VEHICLE_PRESET_BATTERY_DEFAULTS,
  VEHICLE_PRESETS,
} from './engine/constants';
import { normalizeSegmentWeights, sanitizeCandidatePacks } from './engine/rangeModel';
import { sanitizeBatteryRangeState } from './useDynamicsSnapshots';
import type {
  BatteryRangeState,
  BenchmarkVehicle,
  BrakingEnvParams,
  DutyScenario,
  DynamicsWorkspaceState,
  InverseApplyPatch,
  LoadViewState,
  LvAccessoryDevice,
  RoadPresetId,
  SizingTargets,
  VehiclePhysicsParams,
  VehiclePresetId,
} from './types';

const MAX_UNDO_STEPS = 50;
const MERGE_WINDOW_MS = 300;

export interface DynamicsHistorySnapshot {
  workspace: DynamicsWorkspaceState;
  benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>;
}

export type RollingResistanceSource = 'vehicle_preset' | 'road_preset' | 'custom';

interface HistoryState {
  workspace: DynamicsWorkspaceState;
  benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>;
  undoStack: DynamicsHistorySnapshot[];
  redoStack: DynamicsHistorySnapshot[];
}

function cloneBatteryRange(br?: BatteryRangeState): BatteryRangeState {
  const src = br ?? createDefaultBatteryRangeState();
  const scenarios = src.scenarios.map((sc) => ({
    ...sc,
    segments: sc.segments.map((seg) => ({ ...seg })),
  }));
  const activeScenarioId = scenarios.some((sc) => sc.id === src.activeScenarioId)
    ? src.activeScenarioId
    : (scenarios[0]?.id ?? '');
  return {
    ...src,
    candidatePacksKwh: [...src.candidatePacksKwh],
    scenarios,
    activeScenarioId,
    lvDevices: src.lvDevices.map((d) => ({ ...d })),
  };
}

function cloneWorkspace(ws: DynamicsWorkspaceState): DynamicsWorkspaceState {
  return {
    vehiclePhysics: { ...ws.vehiclePhysics },
    brakingEnv: { ...ws.brakingEnv },
    loadView: { ...ws.loadView },
    sizingTargets: { ...ws.sizingTargets },
    batteryRange: cloneBatteryRange(ws.batteryRange),
  };
}

function cloneOverrides(
  overrides: Record<string, Partial<VehiclePhysicsParams>>,
): Record<string, Partial<VehiclePhysicsParams>> {
  const next: Record<string, Partial<VehiclePhysicsParams>> = {};
  for (const [k, v] of Object.entries(overrides)) {
    next[k] = { ...v };
  }
  return next;
}

export interface UseDynamicsParamsReturn {
  workspace: DynamicsWorkspaceState;
  batteryRange: BatteryRangeState;
  benchmarks: BenchmarkVehicle[];
  benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>;
  activeVehiclePresetId: VehiclePresetId | null;
  activeRoadPresetId: RoadPresetId | null;
  rollingResistanceSource: RollingResistanceSource;
  canUndo: boolean;
  canRedo: boolean;
  updatePhysicsField: <K extends keyof VehiclePhysicsParams>(
    field: K,
    value: VehiclePhysicsParams[K],
  ) => void;
  updateBrakingField: <K extends keyof BrakingEnvParams>(
    field: K,
    value: BrakingEnvParams[K],
  ) => void;
  updateLoadView: (patch: Partial<LoadViewState>) => void;
  updateSizingField: <K extends keyof SizingTargets>(field: K, value: SizingTargets[K]) => void;
  updateBatteryRangeField: <K extends keyof BatteryRangeState>(
    field: K,
    value: BatteryRangeState[K],
  ) => void;
  setActiveScenarioId: (scenarioId: string) => void;
  updateBatteryScenario: (
    scenarioId: string,
    updater: (prev: DutyScenario) => DutyScenario,
    fieldKey?: string,
  ) => void;
  addBatteryScenario: (scenario: DutyScenario) => void;
  deleteBatteryScenario: (scenarioId: string) => void;
  normalizeScenarioWeightsAtomic: (scenarioId: string) => void;
  replaceLvDevicesAtomic: (devices: LvAccessoryDevice[], switchToDetail?: boolean) => void;
  addCandidatePackKwh: (packKwh: number, selectPack?: boolean) => void;
  applyVehiclePreset: (presetId: VehiclePresetId, syncTargetVmax?: boolean) => void;
  applyRoadPreset: (presetId: RoadPresetId) => void;
  applyInversePatch: (patch: InverseApplyPatch) => void;
  applyPhysicsPartial: (patch: Partial<VehiclePhysicsParams>, targetMaxSpeedKmh?: number) => void;
  setBenchmarks: React.Dispatch<React.SetStateAction<BenchmarkVehicle[]>>;
  updateBenchmarkOverride: <K extends keyof VehiclePhysicsParams>(
    vehicleId: string,
    field: K,
    value: VehiclePhysicsParams[K],
  ) => void;
  clearBenchmarkOverride: (vehicleId: string, field?: keyof VehiclePhysicsParams) => void;
  restoreSnapshotAtomic: (
    nextWorkspace: DynamicsWorkspaceState,
    nextBenchmarks: BenchmarkVehicle[],
    nextOverrides: Record<string, Partial<VehiclePhysicsParams>>,
  ) => void;
  undo: () => void;
  redo: () => void;
  resetAll: () => void;
}

export function useDynamicsParams(): UseDynamicsParamsReturn {
  const [history, setHistory] = useState<HistoryState>(() => ({
    workspace: cloneWorkspace({
      ...DEFAULT_WORKSPACE_STATE,
      batteryRange: createDefaultBatteryRangeState(),
    }),
    benchmarkOverrides: {},
    undoStack: [],
    redoStack: [],
  }));
  const [benchmarks, setBenchmarks] = useState<BenchmarkVehicle[]>([]);
  const [activeVehiclePresetId, setActiveVehiclePresetId] = useState<VehiclePresetId | null>(
    'robovan_2t5',
  );
  const [activeRoadPresetId, setActiveRoadPresetId] = useState<RoadPresetId | null>('dry_asphalt');
  const [rollingResistanceSource, setRollingResistanceSource] =
    useState<RollingResistanceSource>('vehicle_preset');

  const lastMergeRef = useRef<{ fieldKey: string; timestamp: number } | null>(null);

  const commitChange = useCallback(
    (
      updater: (
        prevWorkspace: DynamicsWorkspaceState,
        prevOverrides: Record<string, Partial<VehiclePhysicsParams>>,
      ) => {
        workspace: DynamicsWorkspaceState;
        benchmarkOverrides: Record<string, Partial<VehiclePhysicsParams>>;
      },
      fieldKey?: string,
    ) => {
      const now = Date.now();
      const canMerge =
        Boolean(fieldKey) &&
        lastMergeRef.current !== null &&
        lastMergeRef.current.fieldKey === fieldKey &&
        now - lastMergeRef.current.timestamp <= MERGE_WINDOW_MS;

      lastMergeRef.current = fieldKey ? { fieldKey, timestamp: now } : null;

      setHistory((prev) => {
        const next = updater(prev.workspace, prev.benchmarkOverrides);
        if (canMerge) {
          return {
            ...prev,
            workspace: next.workspace,
            benchmarkOverrides: next.benchmarkOverrides,
          };
        }
        const snap: DynamicsHistorySnapshot = {
          workspace: cloneWorkspace(prev.workspace),
          benchmarkOverrides: cloneOverrides(prev.benchmarkOverrides),
        };
        const nextUndo = [...prev.undoStack, snap];
        if (nextUndo.length > MAX_UNDO_STEPS) {
          nextUndo.splice(0, nextUndo.length - MAX_UNDO_STEPS);
        }
        return {
          workspace: next.workspace,
          benchmarkOverrides: next.benchmarkOverrides,
          undoStack: nextUndo,
          redoStack: [],
        };
      });
    },
    [],
  );

  const updatePhysicsField = useCallback(
    <K extends keyof VehiclePhysicsParams>(field: K, value: VehiclePhysicsParams[K]) => {
      commitChange(
        (ws, ov) => ({
          workspace: { ...ws, vehiclePhysics: { ...ws.vehiclePhysics, [field]: value } },
          benchmarkOverrides: ov,
        }),
        `physics:self:${String(field)}`,
      );
      setActiveVehiclePresetId(null);
      if (field === 'rollingResistance') {
        setRollingResistanceSource('custom');
      }
    },
    [commitChange],
  );

  const updateBrakingField = useCallback(
    <K extends keyof BrakingEnvParams>(field: K, value: BrakingEnvParams[K]) => {
      commitChange(
        (ws, ov) => ({
          workspace: { ...ws, brakingEnv: { ...ws.brakingEnv, [field]: value } },
          benchmarkOverrides: ov,
        }),
        `braking:self:${String(field)}`,
      );
      if (field === 'roadFrictionMu') {
        setActiveRoadPresetId(null);
      }
    },
    [commitChange],
  );

  const updateLoadView = useCallback(
    (patch: Partial<LoadViewState>) => {
      commitChange(
        (ws, ov) => ({
          workspace: { ...ws, loadView: { ...ws.loadView, ...patch } },
          benchmarkOverrides: ov,
        }),
        'loadView:self:mode',
      );
    },
    [commitChange],
  );

  const updateSizingField = useCallback(
    <K extends keyof SizingTargets>(field: K, value: SizingTargets[K]) => {
      commitChange(
        (ws, ov) => ({
          workspace: { ...ws, sizingTargets: { ...ws.sizingTargets, [field]: value } },
          benchmarkOverrides: ov,
        }),
        `sizing:self:${String(field)}`,
      );
    },
    [commitChange],
  );

  /** 纯视图选态切换 activeScenarioId，不压入 Undo 栈 */
  const setActiveScenarioId = useCallback((scenarioId: string) => {
    setHistory((prev) => {
      const br = cloneBatteryRange(prev.workspace.batteryRange);
      if (!br.scenarios.some((sc) => sc.id === scenarioId)) return prev;
      return {
        ...prev,
        workspace: {
          ...prev.workspace,
          batteryRange: { ...br, activeScenarioId: scenarioId },
        },
      };
    });
  }, []);

  const updateBatteryRangeField = useCallback(
    <K extends keyof BatteryRangeState>(field: K, value: BatteryRangeState[K]) => {
      if (field === 'activeScenarioId') {
        setActiveScenarioId(String(value));
        return;
      }
      commitChange(
        (ws, ov) => {
          const br = cloneBatteryRange(ws.batteryRange);
          const nextBr: BatteryRangeState = { ...br, [field]: value };
          if (field === 'candidatePacksKwh' && Array.isArray(value)) {
            nextBr.candidatePacksKwh = sanitizeCandidatePacks(
              value as number[],
              nextBr.referenceBatteryKwh,
            );
          }
          return {
            workspace: { ...ws, batteryRange: nextBr },
            benchmarkOverrides: ov,
          };
        },
        `battery:self:${String(field)}`,
      );
    },
    [commitChange, setActiveScenarioId],
  );

  const updateBatteryScenario = useCallback(
    (
      scenarioId: string,
      updater: (prev: DutyScenario) => DutyScenario,
      fieldKey?: string,
    ) => {
      commitChange(
        (ws, ov) => {
          const br = cloneBatteryRange(ws.batteryRange);
          const scenarios = br.scenarios.map((sc) => (sc.id === scenarioId ? updater(sc) : sc));
          return {
            workspace: { ...ws, batteryRange: { ...br, scenarios } },
            benchmarkOverrides: ov,
          };
        },
        fieldKey ? `battery:scenario:${scenarioId}:${fieldKey}` : undefined,
      );
    },
    [commitChange],
  );

  const addBatteryScenario = useCallback(
    (scenario: DutyScenario) => {
      commitChange((ws, ov) => {
        const br = cloneBatteryRange(ws.batteryRange);
        if (br.scenarios.length >= 8) return { workspace: ws, benchmarkOverrides: ov };
        return {
          workspace: {
            ...ws,
            batteryRange: {
              ...br,
              scenarios: [...br.scenarios, scenario],
              activeScenarioId: scenario.id,
            },
          },
          benchmarkOverrides: ov,
        };
      });
    },
    [commitChange],
  );

  const deleteBatteryScenario = useCallback(
    (scenarioId: string) => {
      commitChange((ws, ov) => {
        const br = cloneBatteryRange(ws.batteryRange);
        if (br.scenarios.length <= 1) return { workspace: ws, benchmarkOverrides: ov };
        const scenarios = br.scenarios.filter((sc) => sc.id !== scenarioId);
        const activeScenarioId = scenarios.some((sc) => sc.id === br.activeScenarioId)
          ? br.activeScenarioId
          : scenarios[0].id;
        return {
          workspace: {
            ...ws,
            batteryRange: { ...br, scenarios, activeScenarioId },
          },
          benchmarkOverrides: ov,
        };
      });
    },
    [commitChange],
  );

  /** 一键归一化当前工况分段占比（单次原子 Undo） */
  const normalizeScenarioWeightsAtomic = useCallback(
    (scenarioId: string) => {
      commitChange((ws, ov) => {
        const br = cloneBatteryRange(ws.batteryRange);
        const scenarios = br.scenarios.map((sc) =>
          sc.id === scenarioId
            ? { ...sc, segments: normalizeSegmentWeights(sc.segments) }
            : sc,
        );
        return {
          workspace: { ...ws, batteryRange: { ...br, scenarios } },
          benchmarkOverrides: ov,
        };
      });
    },
    [commitChange],
  );

  /** 原子替换低压设备明细并可选切换为明细模式（保留原 lvSummaryWatts） */
  const replaceLvDevicesAtomic = useCallback(
    (devices: LvAccessoryDevice[], switchToDetail = true) => {
      commitChange((ws, ov) => {
        const br = cloneBatteryRange(ws.batteryRange);
        return {
          workspace: {
            ...ws,
            batteryRange: {
              ...br,
              lvDevices: devices.map((d) => ({ ...d })),
              accessoryMode: switchToDetail ? 'detail' : br.accessoryMode,
            },
          },
          benchmarkOverrides: ov,
        };
      });
    },
    [commitChange],
  );

  /** 从资产库或用户输入加入候选电量档位（去重升序，不覆写 referenceBatteryKwh） */
  const addCandidatePackKwh = useCallback(
    (packKwh: number, selectPack = false) => {
      if (!Number.isFinite(packKwh) || packKwh <= 0) return;
      commitChange((ws, ov) => {
        const br = cloneBatteryRange(ws.batteryRange);
        const merged = sanitizeCandidatePacks(
          [...br.candidatePacksKwh, packKwh],
          br.referenceBatteryKwh,
        );
        return {
          workspace: {
            ...ws,
            batteryRange: {
              ...br,
              candidatePacksKwh: merged,
              selectedPackKwh: selectPack ? packKwh : br.selectedPackKwh,
            },
          },
          benchmarkOverrides: ov,
        };
      });
    },
    [commitChange],
  );

  const applyVehiclePreset = useCallback(
    (presetId: VehiclePresetId, syncTargetVmax = true) => {
      const preset = VEHICLE_PRESETS[presetId];
      if (!preset) return;
      const presetBattery = VEHICLE_PRESET_BATTERY_DEFAULTS[presetId];
      commitChange((ws, ov) => {
        const br = cloneBatteryRange(ws.batteryRange);
        return {
          workspace: {
            ...ws,
            vehiclePhysics: { ...preset.physics },
            sizingTargets: syncTargetVmax
              ? { ...ws.sizingTargets, targetMaxSpeedKmh: preset.targetMaxSpeedKmh }
              : ws.sizingTargets,
            batteryRange: presetBattery
              ? {
                  ...br,
                  referenceBatteryKwh: presetBattery.referenceBatteryKwh,
                  selectedPackKwh: presetBattery.selectedPackKwh,
                  candidatePacksKwh: [...presetBattery.candidatePacksKwh],
                }
              : br,
          },
          benchmarkOverrides: ov,
        };
      });
      setActiveVehiclePresetId(presetId);
      setRollingResistanceSource('vehicle_preset');
    },
    [commitChange],
  );

  const applyRoadPreset = useCallback(
    (presetId: RoadPresetId) => {
      const preset = ROAD_PRESETS[presetId];
      if (!preset) return;
      commitChange((ws, ov) => ({
        workspace: {
          ...ws,
          vehiclePhysics: {
            ...ws.vehiclePhysics,
            rollingResistance: preset.rollingResistance,
          },
          brakingEnv: {
            ...ws.brakingEnv,
            roadFrictionMu: preset.roadFrictionMu,
          },
        },
        benchmarkOverrides: ov,
      }));
      setActiveRoadPresetId(presetId);
      setRollingResistanceSource('road_preset');
    },
    [commitChange],
  );

  const applyInversePatch = useCallback(
    (patch: InverseApplyPatch) => {
      commitChange((ws, ov) => ({
        workspace: {
          ...ws,
          vehiclePhysics: {
            ...ws.vehiclePhysics,
            gearRatio: patch.gearRatio,
            motorPeakTorqueNm: patch.motorPeakTorqueNm,
            motorRatedPowerKw: patch.motorRatedPowerKw,
            motorPeakPowerKw: patch.motorPeakPowerKw,
            motorRatedTorqueNm: patch.motorRatedTorqueNm,
          },
        },
        benchmarkOverrides: ov,
      }));
      setActiveVehiclePresetId(null);
    },
    [commitChange],
  );

  const applyPhysicsPartial = useCallback(
    (patch: Partial<VehiclePhysicsParams>, targetMaxSpeedKmh?: number) => {
      commitChange((ws, ov) => ({
        workspace: {
          ...ws,
          vehiclePhysics: { ...ws.vehiclePhysics, ...patch },
          sizingTargets:
            targetMaxSpeedKmh !== undefined
              ? { ...ws.sizingTargets, targetMaxSpeedKmh }
              : ws.sizingTargets,
        },
        benchmarkOverrides: ov,
      }));
      setActiveVehiclePresetId(null);
    },
    [commitChange],
  );

  const updateBenchmarkOverride = useCallback(
    <K extends keyof VehiclePhysicsParams>(
      vehicleId: string,
      field: K,
      value: VehiclePhysicsParams[K],
    ) => {
      commitChange(
        (ws, ov) => ({
          workspace: ws,
          benchmarkOverrides: {
            ...ov,
            [vehicleId]: {
              ...(ov[vehicleId] ?? {}),
              [field]: value,
            },
          },
        }),
        `override:${vehicleId}:${String(field)}`,
      );
    },
    [commitChange],
  );

  const clearBenchmarkOverride = useCallback(
    (vehicleId: string, field?: keyof VehiclePhysicsParams) => {
      commitChange((ws, ov) => {
        const existing = ov[vehicleId];
        if (!existing) return { workspace: ws, benchmarkOverrides: ov };
        const next = { ...ov };
        if (!field) {
          delete next[vehicleId];
          return { workspace: ws, benchmarkOverrides: next };
        }
        const entry = { ...existing };
        delete entry[field];
        if (Object.keys(entry).length === 0) {
          delete next[vehicleId];
        } else {
          next[vehicleId] = entry;
        }
        return { workspace: ws, benchmarkOverrides: next };
      });
    },
    [commitChange],
  );

  const restoreSnapshotAtomic = useCallback(
    (
      nextWorkspace: DynamicsWorkspaceState,
      nextBenchmarks: BenchmarkVehicle[],
      nextOverrides: Record<string, Partial<VehiclePhysicsParams>>,
    ) => {
      const sanitizedWorkspace: DynamicsWorkspaceState = {
        ...nextWorkspace,
        batteryRange: sanitizeBatteryRangeState(nextWorkspace.batteryRange),
      };
      commitChange(() => ({
        workspace: cloneWorkspace(sanitizedWorkspace),
        benchmarkOverrides: cloneOverrides(nextOverrides),
      }));
      setBenchmarks(
        nextBenchmarks.map((b) => ({
          ...b,
          physics: { ...b.physics },
          sources: { ...b.sources },
          measuredValues: { ...b.measuredValues },
        })),
      );
      setActiveVehiclePresetId(null);
    },
    [commitChange],
  );

  const undo = useCallback(() => {
    lastMergeRef.current = null;
    setHistory((prev) => {
      if (prev.undoStack.length === 0) return prev;
      const target = prev.undoStack[prev.undoStack.length - 1];
      const currentActiveId = prev.workspace.batteryRange?.activeScenarioId;
      const restored = cloneWorkspace(target.workspace);
      if (restored.batteryRange) {
        // N2-4：保持视图态 activeScenarioId，若已不在 scenarios 中则自动回退 scenarios[0].id
        const validId =
          currentActiveId && restored.batteryRange.scenarios.some((sc) => sc.id === currentActiveId)
            ? currentActiveId
            : restored.batteryRange.scenarios[0].id;
        restored.batteryRange.activeScenarioId = validId;
      }
      return {
        workspace: restored,
        benchmarkOverrides: cloneOverrides(target.benchmarkOverrides),
        undoStack: prev.undoStack.slice(0, -1),
        redoStack: [
          ...prev.redoStack,
          {
            workspace: cloneWorkspace(prev.workspace),
            benchmarkOverrides: cloneOverrides(prev.benchmarkOverrides),
          },
        ],
      };
    });
  }, []);

  const redo = useCallback(() => {
    lastMergeRef.current = null;
    setHistory((prev) => {
      if (prev.redoStack.length === 0) return prev;
      const target = prev.redoStack[prev.redoStack.length - 1];
      const currentActiveId = prev.workspace.batteryRange?.activeScenarioId;
      const restored = cloneWorkspace(target.workspace);
      if (restored.batteryRange) {
        const validId =
          currentActiveId && restored.batteryRange.scenarios.some((sc) => sc.id === currentActiveId)
            ? currentActiveId
            : restored.batteryRange.scenarios[0].id;
        restored.batteryRange.activeScenarioId = validId;
      }
      return {
        workspace: restored,
        benchmarkOverrides: cloneOverrides(target.benchmarkOverrides),
        undoStack: [
          ...prev.undoStack,
          {
            workspace: cloneWorkspace(prev.workspace),
            benchmarkOverrides: cloneOverrides(prev.benchmarkOverrides),
          },
        ],
        redoStack: prev.redoStack.slice(0, -1),
      };
    });
  }, []);

  const resetAll = useCallback(() => {
    commitChange((_, ov) => ({
      workspace: cloneWorkspace({
        ...DEFAULT_WORKSPACE_STATE,
        batteryRange: createDefaultBatteryRangeState(),
      }),
      benchmarkOverrides: ov,
    }));
    setActiveVehiclePresetId('robovan_2t5');
    setActiveRoadPresetId('dry_asphalt');
    setRollingResistanceSource('vehicle_preset');
  }, [commitChange]);

  const batteryRange = history.workspace.batteryRange ?? createDefaultBatteryRangeState();

  return {
    workspace: history.workspace,
    batteryRange,
    benchmarks,
    benchmarkOverrides: history.benchmarkOverrides,
    activeVehiclePresetId,
    activeRoadPresetId,
    rollingResistanceSource,
    canUndo: history.undoStack.length > 0,
    canRedo: history.redoStack.length > 0,
    updatePhysicsField,
    updateBrakingField,
    updateLoadView,
    updateSizingField,
    updateBatteryRangeField,
    setActiveScenarioId,
    updateBatteryScenario,
    addBatteryScenario,
    deleteBatteryScenario,
    normalizeScenarioWeightsAtomic,
    replaceLvDevicesAtomic,
    addCandidatePackKwh,
    applyVehiclePreset,
    applyRoadPreset,
    applyInversePatch,
    applyPhysicsPartial,
    setBenchmarks,
    updateBenchmarkOverride,
    clearBenchmarkOverride,
    restoreSnapshotAtomic,
    undo,
    redo,
    resetAll,
  };
}
