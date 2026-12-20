// 双层解耦盲区仿真 Hook（位于 VehicleDesigner.tsx）：
// 1. Canonical Baseline（规范基准态）：0m / all / !includeRadar / 0.15m，拖拽预览期冻结，唯一驱动 frontBlindSpotM 与 healthChecks；
// 2. HUD View（交互视图态）：拖拽期 0.30m 快速预览，稳态默认模式下零开销复用 Canonical Baseline；
// 3. 多车对比切片缓存：clipped_side_by_side 按 id + params 引用独立稳态缓存，拖拽激活车不重算对比车。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SavedConfig, VehicleParams } from '../types';
import {
  evaluateBlindSpot,
  evaluateSideSlice,
  resolveActiveSensorKit,
  type EvaluateBlindSpotResult,
} from './blindSpotEngine';
import type {
  BlindSpotGrid,
  BlindSpotSummary,
  SensorHudState,
  SensorKitConfig,
  SideSliceGrid,
} from './types';

export const DEFAULT_SENSOR_HUD_STATE: SensorHudState = {
  evalHeightM: 0,
  modalityFilter: 'all',
  includeRadarLowStatic: false,
  frustumMode: 'selected',
  selectedSensorId: null,
  compareSliceMode: 'active_only',
};

interface UseSensorBlindSpotArgs {
  params: VehicleParams;
  selectedSlots: SavedConfig[];
  isDragging: boolean;
  needSideSlice: boolean;
}

export interface UseSensorBlindSpotResult {
  activeKit: SensorKitConfig;
  hudState: SensorHudState;
  setHudState: React.Dispatch<React.SetStateAction<SensorHudState>>;
  updateHud: (patch: Partial<SensorHudState>) => void;
  focusedCompareId: string;
  setFocusedCompareId: (id: string) => void;
  /** 规范基准态（唯一驱动 frontBlindSpotM 与 healthChecks） */
  canonicalResult: EvaluateBlindSpotResult;
  canonicalSummary: BlindSpotSummary;
  canonicalFrontBlindSpotM: number;
  /** 当前 HUD 视图态（供 3D / 2D TopView / ResultPanel 展示） */
  hudResult: EvaluateBlindSpotResult;
  hudGrid: BlindSpotGrid;
  hudSummary: BlindSpotSummary;
  /** 2D 纵剖面切片（仅 SideView 激活时按需计算） */
  sideSliceGrid: SideSliceGrid | null;
  /** 多车并排对比各车独立缓存切片 */
  compareGrids: Record<string, BlindSpotGrid>;
}

const COMPARE_GRID_CACHE = new WeakMap<VehicleParams, Map<string, BlindSpotGrid>>();

export function useSensorBlindSpot({
  params,
  selectedSlots,
  isDragging,
  needSideSlice,
}: UseSensorBlindSpotArgs): UseSensorBlindSpotResult {
  const [hudState, setHudState] = useState<SensorHudState>(DEFAULT_SENSOR_HUD_STATE);
  const [focusedCompareId, setFocusedCompareId] = useState<string>('current');

  // 拖拽结束后的 100ms 防抖稳态标记（异步回调同步，避免 react-hooks/set-state-in-effect）
  const [dragSettledParams, setDragSettledParams] = useState<VehicleParams>(params);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    // 拖拽预览期冻结 Canonical Baseline 100ms；非拖拽态异步同步快照供下次拖拽起手使用
    settleTimerRef.current = setTimeout(
      () => {
        setDragSettledParams(params);
      },
      isDragging ? 100 : 0,
    );
    return () => {
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    };
  }, [params, isDragging]);

  const settledParams = isDragging ? dragSettledParams : params;

  const activeKit = useMemo(() => resolveActiveSensorKit(params), [params]);
  const settledKit = useMemo(() => resolveActiveSensorKit(settledParams), [settledParams]);

  // 1. Canonical Baseline（固定 0m / all / !includeRadar / 0.15m，拖拽期冻结）
  const canonicalResult = useMemo<EvaluateBlindSpotResult>(() => {
    return evaluateBlindSpot(settledParams, settledKit, {
      evalHeightM: 0,
      modalityFilter: 'all',
      includeRadarLowStatic: false,
      stepM: 0.15,
      computeDiagnostics: true,
    });
  }, [settledParams, settledKit]);

  // 2. HUD View（拖拽期 0.30m 快速预览；稳态默认模式零开销复用 Canonical Baseline）
  const isDefaultHudView =
    hudState.evalHeightM === 0 &&
    hudState.modalityFilter === 'all' &&
    !hudState.includeRadarLowStatic;

  const hudResult = useMemo<EvaluateBlindSpotResult>(() => {
    if (!isDragging && isDefaultHudView && params === settledParams) {
      return canonicalResult;
    }
    return evaluateBlindSpot(params, activeKit, {
      evalHeightM: hudState.evalHeightM,
      modalityFilter: hudState.modalityFilter,
      includeRadarLowStatic: hudState.includeRadarLowStatic,
      stepM: isDragging ? 0.3 : 0.15,
      computeDiagnostics: false,
    });
  }, [
    isDragging,
    isDefaultHudView,
    params,
    settledParams,
    canonicalResult,
    activeKit,
    hudState.evalHeightM,
    hudState.modalityFilter,
    hudState.includeRadarLowStatic,
  ]);

  // 3. SideView 纵剖面按需计算
  const sideSliceGrid = useMemo<SideSliceGrid | null>(() => {
    if (!needSideSlice) return null;
    return evaluateSideSlice(params, activeKit, {
      modalityFilter: hudState.modalityFilter,
      includeRadarLowStatic: hudState.includeRadarLowStatic,
      stepM: isDragging ? 0.3 : 0.15,
    });
  }, [
    needSideSlice,
    params,
    activeKit,
    hudState.modalityFilter,
    hudState.includeRadarLowStatic,
    isDragging,
  ]);

  // 4. 多车对比切片按 params 引用 + viewKey 独立稳态缓存（WeakMap 自动 GC，无 render 期 ref 读写）
  const compareGrids = useMemo<Record<string, BlindSpotGrid>>(() => {
    const out: Record<string, BlindSpotGrid> = {
      current: hudResult.grid,
    };
    if (hudState.compareSliceMode !== 'clipped_side_by_side' && focusedCompareId === 'current') {
      return out;
    }

    const viewKey = `${hudState.evalHeightM}|${hudState.modalityFilter}|${hudState.includeRadarLowStatic ? 1 : 0}`;

    for (const slot of selectedSlots) {
      const slotId = String(slot.id);
      if (hudState.compareSliceMode === 'active_only' && focusedCompareId !== slotId) {
        continue;
      }
      let byView = COMPARE_GRID_CACHE.get(slot.params);
      if (!byView) {
        byView = new Map<string, BlindSpotGrid>();
        COMPARE_GRID_CACHE.set(slot.params, byView);
      }
      const cached = byView.get(viewKey);
      if (cached) {
        out[slotId] = cached;
      } else {
        const slotKit = resolveActiveSensorKit(slot.params);
        const res = evaluateBlindSpot(slot.params, slotKit, {
          evalHeightM: hudState.evalHeightM,
          modalityFilter: hudState.modalityFilter,
          includeRadarLowStatic: hudState.includeRadarLowStatic,
          stepM: 0.15,
          computeDiagnostics: false,
        });
        byView.set(viewKey, res.grid);
        out[slotId] = res.grid;
      }
    }

    return out;
  }, [
    hudResult.grid,
    hudState.compareSliceMode,
    hudState.evalHeightM,
    hudState.modalityFilter,
    hudState.includeRadarLowStatic,
    focusedCompareId,
    selectedSlots,
  ]);

  const updateHud = useCallback((patch: Partial<SensorHudState>) => {
    setHudState(prev => ({ ...prev, ...patch }));
  }, []);

  return {
    activeKit,
    hudState,
    setHudState,
    updateHud,
    focusedCompareId,
    setFocusedCompareId,
    canonicalResult,
    canonicalSummary: canonicalResult.summary,
    canonicalFrontBlindSpotM: canonicalResult.summary.frontMaxBlindM,
    hudResult,
    hudGrid: hudResult.grid,
    hudSummary: hudResult.summary,
    sideSliceGrid,
    compareGrids,
  };
}
