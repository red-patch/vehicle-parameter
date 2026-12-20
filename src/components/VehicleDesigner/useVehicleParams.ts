import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { message } from 'antd';
import {
  deriveAllMetrics,
  deriveParams,
  INITIAL_PARAMS,
  normalizeParams,
} from './deriveParams';
import { VEHICLE_PRESETS } from './engine/presets';
import { evaluateHealth } from './engine/healthChecks';
import { applyParamEdit, applyTargetVolume, type MasterAngleModes } from './engine/solver';
import { validateImportLines, parseConfigText } from './parseParams';
import type { SensorKitConfig } from './sensorKit/types';
import type {
  DesignerDomain,
  LinkageDelta,
  VehicleParams,
} from './types';

const MAX_HISTORY = 50;

export const useVehicleParams = () => {
  const [params, setParams] = useState<VehicleParams>(INITIAL_PARAMS);
  const [lastEditedKey, setLastEditedKey] = useState<string>('approachAngle');
  const [activeDomain, setActiveDomain] = useState<DesignerDomain>('geometry');
  const [focusedParamKey, setFocusedParamKey] = useState<keyof VehicleParams | null>(null);
  const [recentDeltas, setRecentDeltas] = useState<LinkageDelta[]>([]);
  const [highlightedKeys, setHighlightedKeys] = useState<Set<string>>(() => new Set());
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const historyRef = useRef({ past: [] as VehicleParams[], future: [] as VehicleParams[] });
  const dragBaseRef = useRef<VehicleParams | null>(null);
  const paramsRef = useRef<VehicleParams>(params);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const masterAnglesRef = useRef<MasterAngleModes>({ front: 'clearance', rear: 'clearance' });

  useEffect(() => {
    paramsRef.current = params;
  });

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
  }, []);

  const flashDeltas = useCallback((deltas: LinkageDelta[]) => {
    setRecentDeltas(deltas);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    if (deltas.length === 0) {
      setHighlightedKeys(new Set());
      return;
    }
    setHighlightedKeys(new Set(deltas.map(d => d.key)));
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedKeys(new Set());
    }, 1800);
  }, []);

  const pushHistory = useCallback((snapshot: VehicleParams) => {
    const hist = historyRef.current;
    hist.past = [...hist.past, structuredClone(snapshot)].slice(-MAX_HISTORY);
    hist.future = [];
    setCanUndo(hist.past.length > 0);
    setCanRedo(false);
  }, []);

  const undo = useCallback(() => {
    const hist = historyRef.current;
    if (hist.past.length === 0) return;
    const prevSnapshot = hist.past[hist.past.length - 1];
    hist.past = hist.past.slice(0, -1);
    hist.future = [structuredClone(paramsRef.current), ...hist.future];
    setCanUndo(hist.past.length > 0);
    setCanRedo(hist.future.length > 0);
    dragBaseRef.current = null;
    setIsDragging(false);
    const restored = deriveParams(structuredClone(prevSnapshot));
    paramsRef.current = restored;
    setParams(restored);
    setRecentDeltas([]);
    setHighlightedKeys(new Set());
  }, []);

  const redo = useCallback(() => {
    const hist = historyRef.current;
    if (hist.future.length === 0) return;
    const nextSnapshot = hist.future[0];
    hist.future = hist.future.slice(1);
    hist.past = [...hist.past, structuredClone(paramsRef.current)];
    setCanUndo(hist.past.length > 0);
    setCanRedo(hist.future.length > 0);
    dragBaseRef.current = null;
    setIsDragging(false);
    const restored = deriveParams(structuredClone(nextSnapshot));
    paramsRef.current = restored;
    setParams(restored);
    setRecentDeltas([]);
    setHighlightedKeys(new Set());
  }, []);

  const updateMasterMode = (key: keyof VehicleParams) => {
    if (key === 'approachAngle') masterAnglesRef.current.front = 'angle';
    else if (key === 'frontMinGroundClearance') masterAnglesRef.current.front = 'clearance';
    else if (key === 'departureAngle') masterAnglesRef.current.rear = 'angle';
    else if (key === 'rearMinGroundClearance') masterAnglesRef.current.rear = 'clearance';
  };

  /** 滑块拖动实时预览（不立即压入撤销栈，等松手后一次性压栈） */
  const previewChange = useCallback(
    (key: keyof VehicleParams, value: number | string | boolean | null) => {
      if (!dragBaseRef.current) {
        dragBaseRef.current = structuredClone(paramsRef.current);
      }
      setIsDragging(true);
      updateMasterMode(key);
      setLastEditedKey(String(key));
      const { next, deltas } = applyParamEdit(
        paramsRef.current,
        key,
        value,
        masterAnglesRef.current,
      );
      paramsRef.current = next;
      setParams(next);
      flashDeltas(deltas);
    },
    [flashDeltas],
  );

  /** 滑块松手后提交一次历史快照 */
  const commitSlider = useCallback(() => {
    setIsDragging(false);
    if (dragBaseRef.current) {
      pushHistory(dragBaseRef.current);
      dragBaseRef.current = null;
    }
  }, [pushHistory]);

  /** 离散编辑（输入框失焦、切换开关/下拉）：直接压栈并求解 */
  const commitChange = useCallback(
    (key: keyof VehicleParams, value: number | string | boolean | null) => {
      const baseSnapshot = dragBaseRef.current ?? paramsRef.current;
      dragBaseRef.current = null;
      setIsDragging(false);
      updateMasterMode(key);
      setLastEditedKey(String(key));
      const { next, deltas } = applyParamEdit(
        paramsRef.current,
        key,
        value,
        masterAnglesRef.current,
      );
      pushHistory(baseSnapshot);
      paramsRef.current = next;
      setParams(next);
      flashDeltas(deltas);
    },
    [flashDeltas, pushHistory],
  );

  /** 传感器套件实时拖拽预览（隔离嵌套引用，不压栈，触发 0.30m 预览降级） */
  const previewSensorKit = useCallback((nextKit: SensorKitConfig) => {
    if (!dragBaseRef.current) {
      dragBaseRef.current = structuredClone(paramsRef.current);
    }
    setIsDragging(true);
    setLastEditedKey('sensorKit');
    const next: VehicleParams = { ...paramsRef.current, sensorKit: structuredClone(nextKit) };
    paramsRef.current = next;
    setParams(next);
  }, []);

  /** 传感器套件离散提交（经 pushHistory + structuredClone 深拷贝入撤销栈） */
  const commitSensorKit = useCallback(
    (nextKit: SensorKitConfig, reason?: string) => {
      const baseSnapshot = dragBaseRef.current ?? paramsRef.current;
      dragBaseRef.current = null;
      setIsDragging(false);
      setLastEditedKey('sensorKit');
      pushHistory(baseSnapshot);
      const next: VehicleParams = { ...paramsRef.current, sensorKit: structuredClone(nextKit) };
      paramsRef.current = next;
      setParams(next);
      if (reason) {
        flashDeltas([
          {
            key: 'sensorKit',
            label: '感知套件',
            prev: '-',
            next: nextKit.name,
            reason,
          },
        ]);
      }
    },
    [flashDeltas, pushHistory],
  );

  const handleTireChange = useCallback(
    (val: string) => {
      commitChange('tireSpec', val);
    },
    [commitChange],
  );

  const applyPreset = useCallback(
    (presetId: string) => {
      const preset = VEHICLE_PRESETS.find(item => item.id === presetId);
      if (!preset) return;
      pushHistory(paramsRef.current);
      dragBaseRef.current = null;
      setIsDragging(false);
      // 切换车型几何预设时保留用户当前 sensorKit（锚点自适应贴合新车身）
      const preservedKit = paramsRef.current.sensorKit
        ? structuredClone(paramsRef.current.sensorKit)
        : undefined;
      const next = deriveParams({ ...preset.params, sensorKit: preservedKit });
      paramsRef.current = next;
      setParams(next);
      flashDeltas([
        {
          key: 'innerCargoVolume',
          label: '预设模板',
          prev: '-',
          next: preset.name,
          reason: `已切换至「${preset.name}」`,
        },
      ]);
    },
    [flashDeltas, pushHistory],
  );

  const solveTargetVolume = useCallback(
    (targetVolumeM3: number) => {
      pushHistory(paramsRef.current);
      dragBaseRef.current = null;
      const { next, deltas } = applyTargetVolume(paramsRef.current, targetVolumeM3);
      paramsRef.current = next;
      setParams(next);
      flashDeltas(deltas);
    },
    [flashDeltas, pushHistory],
  );

  const applyQuickFix = useCallback(
    (patch: Partial<VehicleParams>, reasonLabel = '一键体检修复') => {
      pushHistory(paramsRef.current);
      dragBaseRef.current = null;
      let current = paramsRef.current;
      const allDeltas: LinkageDelta[] = [];
      for (const [k, v] of Object.entries(patch)) {
        const res = applyParamEdit(
          current,
          k as keyof VehicleParams,
          v as number | string | boolean | null,
          masterAnglesRef.current,
        );
        current = res.next;
        allDeltas.push(...res.deltas);
      }
      paramsRef.current = current;
      setParams(current);
      flashDeltas(
        allDeltas.length > 0
          ? allDeltas
          : [{ key: 'platformHeight', label: reasonLabel, prev: '-', next: '已修复', reason: reasonLabel }],
      );
    },
    [flashDeltas, pushHistory],
  );

  const applyAssetPatch = useCallback(
    (patch: Partial<VehicleParams>, sourceLabel: string) => {
      pushHistory(paramsRef.current);
      dragBaseRef.current = null;
      const next = normalizeParams({ ...paramsRef.current, ...patch });
      paramsRef.current = next;
      setParams(next);
      flashDeltas([
        {
          key: 'chassisLength',
          label: '资产导入基准',
          prev: '-',
          next: sourceLabel,
          reason: `已从车型资产「${sourceLabel}」导入参数`,
        },
      ]);
    },
    [flashDeltas, pushHistory],
  );

  const applyDynamicsTransferPatch = useCallback(
    (patch: Partial<VehicleParams>, sourceLabel = '动力制动选型工作台') => {
      pushHistory(paramsRef.current);
      dragBaseRef.current = null;
      const next = normalizeParams({ ...paramsRef.current, ...patch });
      paramsRef.current = next;
      setParams(next);
      flashDeltas([
        {
          key: 'motorPeakPowerKw',
          label: '动力选型同步',
          prev: '-',
          next: sourceLabel,
          reason: `已从「${sourceLabel}」同步动力与底盘参数`,
        },
      ]);
    },
    [flashDeltas, pushHistory],
  );

  const parseAndApplyConfig = useCallback(
    (importText: string) => {
      if (!importText.trim()) return { count: 0, errorLines: new Set<number>() };
      const { updates, errorLines } = parseConfigText(importText);
      const count = Object.keys(updates).length;
      if (count > 0) {
        pushHistory(paramsRef.current);
        dragBaseRef.current = null;
        const next = normalizeParams({ ...paramsRef.current, ...updates });
        paramsRef.current = next;
        setParams(next);
        flashDeltas([
          {
            key: 'overallLength',
            label: '文本批量导入',
            prev: '-',
            next: `${count} 项`,
            reason: `成功解析并应用 ${count} 个参数`,
          },
        ]);
        return { count, errorLines };
      }
      return { count: 0, errorLines };
    },
    [flashDeltas, pushHistory],
  );

  const derived = useMemo(() => deriveAllMetrics(params), [params]);
  const healthIssues = useMemo(() => evaluateHealth(params, derived), [params, derived]);

  const locateParam = useCallback((key: keyof VehicleParams, domain: DesignerDomain) => {
    setActiveDomain(domain);
    setFocusedParamKey(key);
    setTimeout(() => setFocusedParamKey(prev => (prev === key ? null : prev)), 2000);
  }, []);

  const copyToClipboard = useCallback(async () => {
    const text = [
      'L4 无人车概念设计参数',
      `整车=${Math.round(params.actualOverallLength)}*${Math.round(params.overallWidth)}*${Math.round(params.overallHeight)}`,
      `底盘=${params.chassisLength}*${params.chassisWidth}`,
      `货箱=${Math.round(params.cargoLength)}*${Math.round(params.cargoWidth)}*${Math.round(params.cargoHeight)}`,
      `货箱内空=${Math.round(params.innerCargoLength)}*${Math.round(params.innerCargoWidth)}*${Math.round(params.innerCargoHeight)}=${params.innerCargoVolume}m³`,
      `轴距=${params.wheelbase} 轮距=${params.trackWidth}`,
      `前悬=${Math.round(params.chassisOverhangFront)} 后悬=${Math.round(params.chassisOverhangRear)}`,
      `货台高=${params.platformHeight} 离地=${params.chassisGroundClearance}`,
      `接近角=${params.approachAngle}° 离去角=${params.departureAngle}° 通过角=${derived.breakoverAngle}°`,
      `智驾=${params.frontModuleLength}*${params.sensorTopHeight} 近场盲区=${derived.frontBlindSpotM}m`,
      `壁厚=${params.cargoWallThickness} 间隙=${params.cargoGap} 轮胎=${params.tireSpec}`,
      `电量=${params.batteryKwh}kWh 载重=${params.payloadKg}kg 整备=${derived.curbWeightKg}kg 续航=${derived.estimatedRangeKm}km`,
      `转弯半径=${derived.turningRadiusOuterM}m 爬坡=${derived.maxGradePct}% 装入=${derived.packingTotal}件(${derived.packingUtilizationPct}%)`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    message.success('L4 概念配置参数已复制到剪贴板');
  }, [derived, params]);

  const resetParams = useCallback(() => {
    pushHistory(paramsRef.current);
    dragBaseRef.current = null;
    paramsRef.current = INITIAL_PARAMS;
    setParams(INITIAL_PARAMS);
    setLastEditedKey('approachAngle');
    flashDeltas([]);
  }, [flashDeltas, pushHistory]);

  return {
    params,
    setParams,
    derived,
    healthIssues,
    recentDeltas,
    highlightedKeys,
    activeDomain,
    setActiveDomain,
    focusedParamKey,
    locateParam,
    isDragging,
    previewChange,
    commitSlider,
    commitChange,
    previewSensorKit,
    commitSensorKit,
    handleTireChange,
    applyPreset,
    solveTargetVolume,
    applyQuickFix,
    applyAssetPatch,
    applyDynamicsTransferPatch,
    parseAndApplyConfig,
    validateImportLines,
    copyToClipboard,
    resetParams,
    lastEditedKey,
    undo,
    redo,
    canUndo,
    canRedo,
    pushHistory,
    MAX_HISTORY,
  };
};
