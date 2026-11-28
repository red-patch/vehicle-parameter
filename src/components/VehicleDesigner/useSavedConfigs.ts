import { useState, useCallback, type Dispatch, type SetStateAction } from 'react';
import { message } from 'antd';
import { deriveAllMetrics, normalizeParams } from './deriveParams';
import type { SavedConfig, VehicleParams } from './types';

const STORAGE_KEY = 'l4-vehicle-saved-configs';
const MAX_SAVED_CONFIGS = 30;
const MAX_OVERLAY_SLOTS = 4;

const loadSavedConfigs = (): SavedConfig[] => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const raw = JSON.parse(stored) as Array<Partial<SavedConfig>>;
      if (Array.isArray(raw)) {
        return raw.map((item, idx) => ({
          id: typeof item.id === 'number' ? item.id : Date.now() + idx,
          name: item.name || `方案 ${idx + 1}`,
          timestamp: item.timestamp || new Date().toISOString(),
          params: normalizeParams(item.params),
        }));
      }
    }
  } catch {
    /* ignore */
  }
  return [];
};

export const useSavedConfigs = (params: VehicleParams) => {
  const [savedConfigs, setSavedConfigs] = useState<SavedConfig[]>(loadSavedConfigs);
  const [showSaveModal, setShowSaveModal] = useState<boolean>(false);
  const [saveName, setSaveName] = useState<string>('');
  const [selectedSlots, setSelectedSlots] = useState<SavedConfig[]>([]);

  const persistConfigs = useCallback((configs: SavedConfig[]) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configs));
  }, []);

  const saveCurrentConfig = useCallback(() => {
    const fallbackName = `方案 ${new Date().toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })}`;
    const name = saveName.trim() || fallbackName;
    const newConfig: SavedConfig = {
      id: Date.now(),
      name,
      timestamp: new Date().toISOString(),
      params: normalizeParams(params),
    };
    setSavedConfigs(prev => {
      const updated = [newConfig, ...prev].slice(0, MAX_SAVED_CONFIGS);
      persistConfigs(updated);
      return updated;
    });
    setShowSaveModal(false);
    setSaveName('');
    message.success(`已保存快照「${name}」`);
  }, [saveName, params, persistConfigs]);

  const restoreConfig = useCallback(
    (config: SavedConfig, setParams: Dispatch<SetStateAction<VehicleParams>>) => {
      setParams(normalizeParams(config.params));
    },
    [],
  );

  const renameConfig = useCallback(
    (id: number, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      setSavedConfigs(prev => {
        const updated = prev.map(c => (c.id === id ? { ...c, name: trimmed } : c));
        persistConfigs(updated);
        return updated;
      });
      setSelectedSlots(prev => prev.map(s => (s.id === id ? { ...s, name: trimmed } : s)));
    },
    [persistConfigs],
  );

  const duplicateConfig = useCallback(
    (config: SavedConfig) => {
      const copy: SavedConfig = {
        id: Date.now(),
        name: `${config.name} 副本`,
        timestamp: new Date().toISOString(),
        params: normalizeParams(config.params),
      };
      setSavedConfigs(prev => {
        const updated = [copy, ...prev].slice(0, MAX_SAVED_CONFIGS);
        persistConfigs(updated);
        return updated;
      });
      message.success(`已复制「${copy.name}」`);
    },
    [persistConfigs],
  );

  const deleteConfig = useCallback(
    (id: number) => {
      setSavedConfigs(prev => {
        const updated = prev.filter(c => c.id !== id);
        persistConfigs(updated);
        return updated;
      });
      // 修复旧版删除方案后叠加槽位仍残留的 Bug
      setSelectedSlots(prev => prev.filter(s => s.id !== id));
    },
    [persistConfigs],
  );

  const exportConfigsToCSV = useCallback(() => {
    const list: Array<{ name: string; timestamp: string; params: VehicleParams }> =
      savedConfigs.length > 0
        ? savedConfigs
        : [{ name: '当前设计方案', timestamp: new Date().toISOString(), params }];

    const headers = [
      '方案名称',
      '保存时间',
      '整车总长(mm)',
      '整车总宽(mm)',
      '整车总高(mm)',
      '底盘长(mm)',
      '轴距(mm)',
      '轮距(mm)',
      '前悬(mm)',
      '后悬(mm)',
      '货厢内空容积(m3)',
      '电池电量(kWh)',
      '整备质量(kg)',
      '额定载重(kg)',
      '满载总重(kg)',
      '预估续航(km)',
      '最小转弯半径(m)',
      '最大爬坡度(%)',
      '近场盲区(m)',
      '标准载具装入(件)',
      '轮胎规格',
    ];

    const escapeCsv = (v: unknown) => {
      const s = String(v ?? '');
      return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const rows = list.map(item => {
      const p = normalizeParams(item.params);
      const d = deriveAllMetrics(p);
      return [
        item.name,
        new Date(item.timestamp).toLocaleString('zh-CN'),
        Math.round(p.actualOverallLength),
        Math.round(p.overallWidth),
        Math.round(p.overallHeight),
        Math.round(p.chassisLength),
        Math.round(p.wheelbase),
        Math.round(p.trackWidth),
        Math.round(p.chassisOverhangFront),
        Math.round(p.chassisOverhangRear),
        p.innerCargoVolume,
        p.batteryKwh,
        d.curbWeightKg,
        p.payloadKg,
        d.gvwKg,
        d.estimatedRangeKm,
        d.turningRadiusOuterM,
        d.maxGradePct,
        d.frontBlindSpotM,
        d.packingTotal,
        p.tireSpec,
      ].map(escapeCsv);
    });

    const csvContent = [headers.map(escapeCsv).join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `L4_整车设计方案_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [params, savedConfigs]);

  const toggleSlot = useCallback((config: SavedConfig) => {
    setSelectedSlots(prev => {
      const exists = prev.find(s => s.id === config.id);
      if (exists) {
        return prev.filter(s => s.id !== config.id);
      }
      if (prev.length < MAX_OVERLAY_SLOTS) {
        return [...prev, config];
      }
      return prev;
    });
  }, []);

  const getSlotIndex = useCallback(
    (configId: number) => selectedSlots.findIndex(s => s.id === configId) + 1,
    [selectedSlots],
  );

  return {
    savedConfigs,
    showSaveModal,
    setShowSaveModal,
    saveName,
    setSaveName,
    selectedSlots,
    setSelectedSlots,
    saveCurrentConfig,
    restoreConfig,
    renameConfig,
    duplicateConfig,
    deleteConfig,
    exportConfigsToCSV,
    toggleSlot,
    getSlotIndex,
  };
};
