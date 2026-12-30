import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Dropdown, Modal, Popconfirm, Segmented, Select, Tag, Tooltip, message } from 'antd';
import type { MenuProps } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FileImageOutlined,
  ImportOutlined,
  NodeIndexOutlined,
  RobotOutlined,
  RollbackOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { useVehicleStore } from '../../store/vehicleStore';
import type {
  AdasSceneDocument,
  ScenarioCategory,
  SceneAssetRef,
} from '../../types/adasScenario';
import {
  buildDefaultParamValues,
  evaluateSceneSet,
  type ParamValuesMap,
} from '../../utils/adasScenario/evaluator';
import {
  buildMultiVariantCollageSvg,
  copyPngBlobToClipboard,
  rasterizeSvgToPngBlob,
  saveExportedFile,
  serializeStandaloneSvg,
} from '../../utils/adasScenario/exportUtils';
import { ADAS_PRESET_SCENES } from '../../utils/adasScenario/presets';
import { isRemoteMobileWebMode, remoteDeleteLabItem, remotePutLabJson } from '../../utils/remoteLabSync';
import { AdasSceneSchema, isPresetScenarioId, sanitizeUserScenarioId } from '../../utils/adasScenario/schema';
import {
  deleteScenario,
  deleteScenarioAsset,
  detectExternalChange,
  exportSceneBundle,
  getTauriFsDriver,
  isTauriRuntime,
  listCustomScenarios,
  loadScenario,
  parseSceneBundle,
  readAssetAsDataUrl,
  resolveAdasScenariosDir,
  saveScenario,
  type ScenarioFingerprint,
} from '../../utils/adasScenario/storage';
import {
  buildVehicleOptions,
  resolveEgoVehicle,
  toVehicleSnapshot,
} from '../../utils/adasScenario/vehicleAdapter';
import AiGenerateModal from './AiGenerateModal';
import ScenarioAssetsPanel from './ScenarioAssetsPanel';
import ScenarioInspector from './ScenarioInspector';
import ScenarioSvgCanvas from './ScenarioSvgCanvas';
import StepPlaybackBar from './StepPlaybackBar';

export interface AdasScenarioLabProps {
  active: boolean;
}

type ViewLayer = 'engineering' | 'ai_render' | 'reference';

const CATEGORY_LABELS: Record<ScenarioCategory, string> = {
  parking: '泊车末端',
  intersection: '路口交互',
  roundabout: '环岛通行',
  narrow_road: '窄路靠边',
  mapping: '制图围栏',
  odd_special: '特殊 ODD',
};

function makeUniqueCustomId(baseId: string, existingIds: Set<string>): string {
  const cleanBase = sanitizeUserScenarioId(baseId) ?? 'custom-scene';
  if (!existingIds.has(cleanBase)) return cleanBase;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${cleanBase}-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${cleanBase}-${Date.now().toString(36).slice(-4)}`;
}

const AdasScenarioLab: React.FC<AdasScenarioLabProps> = ({ active }) => {
  const assetFiles = useVehicleStore((s) => s.assetFiles);
  const uploadedFiles = useVehicleStore((s) => s.uploadedFiles);
  const assetLibraryPath = useVehicleStore((s) => s.assetLibraryPath);

  const [customScenes, setCustomScenes] = useState<AdasSceneDocument[]>([]);
  const [selectedId, setSelectedId] = useState<string>(ADAS_PRESET_SCENES[0].id);
  // In-memory forkDraft / DSL edit overlays per sceneId (no orphan disk dirs until explicit Save)
  const [draftOverridesByScene, setDraftOverridesByScene] = useState<
    Record<string, AdasSceneDocument>
  >({});
  // Pending unsaved image assets (Data URLs) keyed by sceneId -> fileName -> dataUrl
  const [pendingAssetsByScene, setPendingAssetsByScene] = useState<
    Record<string, Record<string, string>>
  >({});
  // Loaded disk asset Data URLs for the currently active custom scene only (freed on scene switch)
  const [diskAssetDataUrls, setDiskAssetDataUrls] = useState<Record<string, string>>({});

  const [paramOverridesByScene, setParamOverridesByScene] = useState<
    Record<string, ParamValuesMap>
  >({});
  const [selectedVariantIdx, setSelectedVariantIdx] = useState<number>(0);
  const [compareModeOverride, setCompareModeOverride] = useState<'tabs' | 'side_by_side' | null>(
    null,
  );
  const [viewLayer, setViewLayer] = useState<ViewLayer>('engineering');
  const [activeStepIndex, setActiveStepIndex] = useState<number>(0);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('scene-default');
  const [saving, setSaving] = useState<boolean>(false);
  const [aiModalOpen, setAiModalOpen] = useState<boolean>(false);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fingerprintByIdRef = useRef<Map<string, ScenarioFingerprint>>(new Map());
  const externalPromptOpenRef = useRef<boolean>(false);

  const isDesktop = isTauriRuntime();

  const allScenes = useMemo(
    () => [...customScenes, ...ADAS_PRESET_SCENES],
    [customScenes],
  );

  const baseScene = useMemo(
    () => allScenes.find((s) => s.id === selectedId) ?? ADAS_PRESET_SCENES[0],
    [allScenes, selectedId],
  );

  const currentScene = draftOverridesByScene[baseScene.id] ?? baseScene;
  const isCurrentPreset = isPresetScenarioId(baseScene.id);
  const hasDirtyChanges = Boolean(
    paramOverridesByScene[baseScene.id] ||
      draftOverridesByScene[baseScene.id] ||
      (pendingAssetsByScene[baseScene.id] &&
        Object.keys(pendingAssetsByScene[baseScene.id]).length > 0),
  );

  // Dual-source asset addressing: pendingAssets > diskAssetDataUrls
  const activeAssetDataUrls = useMemo<Record<string, string>>(
    () => ({
      ...diskAssetDataUrls,
      ...(pendingAssetsByScene[baseScene.id] ?? {}),
    }),
    [diskAssetDataUrls, pendingAssetsByScene, baseScene.id],
  );

  // Load custom scenarios from <SCENARIOS_ROOT>/adas-scenarios/ (or readonly mobile API)
  const refreshCustomScenarios = useCallback(async () => {
    if (!isDesktop) {
      if (
        typeof window !== 'undefined' &&
        (window as { __VPW_MOBILE_MODE__?: boolean }).__VPW_MOBILE_MODE__
      ) {
        try {
          const res = await fetch('./api/adas-scenario/scenarios', { credentials: 'same-origin' });
          if (res.ok) {
            const raw = (await res.json()) as unknown;
            if (Array.isArray(raw)) {
              const valid: AdasSceneDocument[] = [];
              for (const item of raw) {
                const parsed = AdasSceneSchema.safeParse(item);
                if (parsed.success) valid.push(parsed.data);
              }
              setCustomScenes(valid);
            }
          }
        } catch {
          // Offline or unpaired: presets remain fully usable
        }
      }
      return;
    }
    try {
      const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
      if (!rootDir) return;
      const fs = await getTauriFsDriver();
      const { scenes } = await listCustomScenarios(rootDir, fs);
      setCustomScenes(scenes);
    } catch {
      // Non-blocking: presets remain fully usable
    }
  }, [isDesktop, assetLibraryPath]);

  useEffect(() => {
    void refreshCustomScenarios();
  }, [refreshCustomScenarios]);

  // Cache fingerprint & load disk assets for active custom scene only (release memory on switch)
  useEffect(() => {
    let cancelled = false;
    if (!isDesktop || isCurrentPreset) {
      Promise.resolve().then(() => {
        if (!cancelled) setDiskAssetDataUrls({});
      });
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      try {
        const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
        if (!rootDir) return;
        const fs = await getTauriFsDriver();
        const loaded = await loadScenario(rootDir, baseScene.id, fs);
        if (!cancelled) {
          fingerprintByIdRef.current.set(baseScene.id, loaded.fingerprint);
        }

        const urls: Record<string, string> = {};
        for (const ref of loaded.scene.assets ?? []) {
          const url = await readAssetAsDataUrl(rootDir, baseScene.id, ref.fileName, fs);
          if (url) urls[ref.fileName] = url;
        }
        if (!cancelled) {
          setDiskAssetDataUrls(urls);
        }
      } catch {
        if (!cancelled) setDiskAssetDataUrls({});
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isDesktop, isCurrentPreset, assetLibraryPath, baseScene.id]);

  // External change check on tab activation or window focus
  const checkExternalChanges = useCallback(async () => {
    if (!isDesktop || !active || isCurrentPreset || externalPromptOpenRef.current) return;
    const prevFp = fingerprintByIdRef.current.get(baseScene.id);
    if (!prevFp) return;

    try {
      const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
      if (!rootDir) return;
      const fs = await getTauriFsDriver();
      const { status, current } = await detectExternalChange(rootDir, baseScene.id, prevFp, fs);
      if (status === 'unchanged') return;

      if (status === 'modified' && !hasDirtyChanges && current) {
        const loaded = await loadScenario(rootDir, baseScene.id, fs);
        fingerprintByIdRef.current.set(baseScene.id, loaded.fingerprint);
        setCustomScenes((prev) =>
          prev.map((s) => (s.id === loaded.scene.id ? loaded.scene : s)),
        );
        message.info(`已自动同步外部更新的场景「${loaded.scene.title}」`);
        return;
      }

      externalPromptOpenRef.current = true;
      if (status === 'deleted') {
        Modal.confirm({
          title: '场景文件已被外部移除',
          content: `磁盘上的「${currentScene.title}」已被外部删除，是否保留当前内容并重新保存？`,
          okText: '重新保存到磁盘',
          cancelText: '返回预设',
          onOk: async () => {
            try {
              const saved = await saveScenario(rootDir, currentScene, {}, fs);
              fingerprintByIdRef.current.set(saved.scene.id, saved.fingerprint);
              message.success('已重新保存场景到磁盘');
            } finally {
              externalPromptOpenRef.current = false;
            }
          },
          onCancel: () => {
            externalPromptOpenRef.current = false;
            setCustomScenes((prev) => prev.filter((s) => s.id !== baseScene.id));
            setSelectedId(ADAS_PRESET_SCENES[0].id);
          },
        });
      } else {
        Modal.confirm({
          title: '检测到外部修改',
          content: `「${currentScene.title}」在磁盘上已被外部工具（如 vpw-mcp）更新，是否加载最新版本？`,
          okText: '加载外部最新',
          cancelText: '保留本地编辑',
          onOk: async () => {
            try {
              const loaded = await loadScenario(rootDir, baseScene.id, fs);
              fingerprintByIdRef.current.set(loaded.scene.id, loaded.fingerprint);
              setCustomScenes((prev) =>
                prev.map((s) => (s.id === loaded.scene.id ? loaded.scene : s)),
              );
              setParamOverridesByScene((prev) => {
                const next = { ...prev };
                delete next[baseScene.id];
                return next;
              });
              setDraftOverridesByScene((prev) => {
                const next = { ...prev };
                delete next[baseScene.id];
                return next;
              });
              message.success('已加载外部最新场景');
            } finally {
              externalPromptOpenRef.current = false;
            }
          },
          onCancel: () => {
            if (current) fingerprintByIdRef.current.set(baseScene.id, current);
            externalPromptOpenRef.current = false;
          },
        });
      }
    } catch {
      externalPromptOpenRef.current = false;
    }
  }, [isDesktop, active, isCurrentPreset, baseScene.id, currentScene, assetLibraryPath, hasDirtyChanges]);

  useEffect(() => {
    if (!active) return;
    void checkExternalChanges();
    const onFocus = () => {
      void checkExternalChanges();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [active, checkExternalChanges]);

  const vehicleOptions = useMemo(
    () => buildVehicleOptions(assetFiles, uploadedFiles),
    [assetFiles, uploadedFiles],
  );

  const resolvedEgoVehicle = useMemo(() => {
    const picked = vehicleOptions.find((v) => v.id === selectedVehicleId);
    if (picked) {
      return resolveEgoVehicle({ asset: picked.override });
    }
    if (currentScene.vehicleSnapshot) {
      return resolveEgoVehicle({ estimated: currentScene.vehicleSnapshot });
    }
    return resolveEgoVehicle({});
  }, [vehicleOptions, selectedVehicleId, currentScene.vehicleSnapshot]);

  const activeParamValues = useMemo<ParamValuesMap>(() => {
    const defaults = buildDefaultParamValues(currentScene);
    const overrides = paramOverridesByScene[baseScene.id];
    return overrides ? { ...defaults, ...overrides } : defaults;
  }, [currentScene, paramOverridesByScene, baseScene.id]);

  const resolvedSet = useMemo(
    () => evaluateSceneSet(currentScene, activeParamValues, resolvedEgoVehicle, activeStepIndex),
    [currentScene, activeParamValues, resolvedEgoVehicle, activeStepIndex],
  );

  const hasMultipleVariants = resolvedSet.variants.length > 1;
  const effectiveCompareMode: 'tabs' | 'side_by_side' =
    hasMultipleVariants
      ? (compareModeOverride ?? currentScene.variantCompareMode ?? 'tabs')
      : 'tabs';

  const safeVariantIdx = Math.max(
    0,
    Math.min(selectedVariantIdx, Math.max(0, resolvedSet.variants.length - 1)),
  );
  const activeVariant = resolvedSet.variants[safeVariantIdx];

  const playbackSteps = useMemo(() => {
    if (effectiveCompareMode === 'side_by_side') {
      return resolvedSet.variants.reduce(
        (longest, v) => (v.steps.length > longest.length ? v.steps : longest),
        resolvedSet.variants[0]?.steps ?? [],
      );
    }
    return activeVariant?.steps ?? [];
  }, [effectiveCompareMode, resolvedSet.variants, activeVariant]);

  const handleSelectScene = (id: string) => {
    setSelectedId(id);
    setSelectedVariantIdx(0);
    setCompareModeOverride(null);
    setActiveStepIndex(0);
    setViewLayer('engineering');
  };

  const handleChangeParam = (key: string, value: number | boolean | string) => {
    setParamOverridesByScene((prev) => ({
      ...prev,
      [baseScene.id]: {
        ...(prev[baseScene.id] ?? {}),
        [key]: value,
      },
    }));
  };

  const handleResetParams = () => {
    setParamOverridesByScene((prev) => {
      const next = { ...prev };
      delete next[baseScene.id];
      return next;
    });
    setSelectedVehicleId('scene-default');
  };

  const handleApplyDslScene = (nextScene: AdasSceneDocument) => {
    // Store in memory draft (forkDraft for presets) without creating orphan disk dirs
    setDraftOverridesByScene((prev) => ({
      ...prev,
      [baseScene.id]: {
        ...nextScene,
        id: baseScene.id,
        forkedFromPresetId: isCurrentPreset
          ? baseScene.id
          : (nextScene.forkedFromPresetId ?? baseScene.forkedFromPresetId),
      },
    }));
  };

  const handleApplyAiGeneratedScene = async (generated: AdasSceneDocument) => {
    const existingIds = new Set(customScenes.map((s) => s.id));
    const uniqueId = makeUniqueCustomId(generated.id, existingIds);
    const sceneToSave: AdasSceneDocument = { ...generated, id: uniqueId };

    if (isDesktop) {
      try {
        const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
        if (rootDir) {
          const fs = await getTauriFsDriver();
          const saved = await saveScenario(rootDir, sceneToSave, {}, fs);
          fingerprintByIdRef.current.set(saved.scene.id, saved.fingerprint);
          setCustomScenes((prev) => [saved.scene, ...prev.filter((s) => s.id !== saved.scene.id)]);
          handleSelectScene(saved.scene.id);
          message.success(`已创建并保存新场景「${saved.scene.title}」`);
          return;
        }
      } catch (err) {
        message.error(`落盘失败，已暂存内存：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!isDesktop && isRemoteMobileWebMode()) {
      const { outcome } = await remotePutLabJson<AdasSceneDocument>(
        `./api/adas-scenario/scenarios/${encodeURIComponent(sceneToSave.id)}`,
        sceneToSave,
      );
      setCustomScenes((prev) => [sceneToSave, ...prev.filter((s) => s.id !== sceneToSave.id)]);
      handleSelectScene(sceneToSave.id);
      if (outcome === 'synced') {
        message.success(`已创建并同步到桌面端「${sceneToSave.title}」`);
      } else if (outcome === 'disabled_local') {
        message.warning(`已暂存当前会话「${sceneToSave.title}」（桌面端未开启远程保存）`);
      } else {
        message.warning(`已暂存当前会话「${sceneToSave.title}」（桌面端暂未在线）`);
      }
      return;
    }
    setCustomScenes((prev) => [sceneToSave, ...prev.filter((s) => s.id !== sceneToSave.id)]);
    handleSelectScene(sceneToSave.id);
    message.success(`已加载生成场景「${sceneToSave.title}」`);
  };

  const handleAddAsset = (ref: SceneAssetRef, dataUrl: string) => {
    setPendingAssetsByScene((prev) => ({
      ...prev,
      [baseScene.id]: {
        ...(prev[baseScene.id] ?? {}),
        [ref.fileName]: dataUrl,
      },
    }));
    setDraftOverridesByScene((prev) => ({
      ...prev,
      [baseScene.id]: {
        ...currentScene,
        assets: [...(currentScene.assets ?? []), ref],
      },
    }));
  };

  const handleDeleteAsset = async (assetId: string) => {
    const target = (currentScene.assets ?? []).find((a) => a.id === assetId);
    if (!target) return;

    setDraftOverridesByScene((prev) => ({
      ...prev,
      [baseScene.id]: {
        ...currentScene,
        assets: (currentScene.assets ?? []).filter((a) => a.id !== assetId),
      },
    }));
    setPendingAssetsByScene((prev) => {
      const sceneMap = { ...(prev[baseScene.id] ?? {}) };
      delete sceneMap[target.fileName];
      return { ...prev, [baseScene.id]: sceneMap };
    });

    if (isDesktop && !isCurrentPreset) {
      try {
        const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
        if (rootDir) {
          const fs = await getTauriFsDriver();
          await deleteScenarioAsset(rootDir, baseScene.id, target.fileName, fs);
        }
      } catch {
        // Cascade cleanup also runs on Save
      }
    }
    message.success('已移除附件');
  };

  const buildDocToSave = (): AdasSceneDocument => {
    const existingIds = new Set(customScenes.map((s) => s.id));
    const targetId = isCurrentPreset
      ? makeUniqueCustomId(baseScene.id, existingIds)
      : baseScene.id;

    return {
      ...currentScene,
      id: targetId,
      forkedFromPresetId: isCurrentPreset
        ? baseScene.id
        : currentScene.forkedFromPresetId,
      title: isCurrentPreset ? `${currentScene.title}（副本）` : currentScene.title,
      variantCompareMode: effectiveCompareMode,
      vehicleSnapshot: toVehicleSnapshot(resolvedEgoVehicle),
      tunableParams: currentScene.tunableParams?.map((p) => ({
        ...p,
        value: activeParamValues[p.key] ?? p.value,
      })),
    };
  };

  const handleSaveCurrent = async () => {
    const nextDoc = buildDocToSave();
    const pendingForScene = pendingAssetsByScene[baseScene.id] ?? {};
    setSaving(true);
    try {
      if (isDesktop) {
        const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
        if (!rootDir) throw new Error('未能解析场景存储目录');
        const fs = await getTauriFsDriver();
        const saved = await saveScenario(
          rootDir,
          nextDoc,
          { pendingAssets: pendingForScene },
          fs,
        );
        fingerprintByIdRef.current.set(saved.scene.id, saved.fingerprint);
        setCustomScenes((prev) => [
          saved.scene,
          ...prev.filter((s) => s.id !== saved.scene.id),
        ]);
        setSelectedId(saved.scene.id);
        setDraftOverridesByScene((prev) => {
          const next = { ...prev };
          delete next[baseScene.id];
          delete next[saved.scene.id];
          return next;
        });
        setPendingAssetsByScene((prev) => {
          const next = { ...prev };
          delete next[baseScene.id];
          return next;
        });
        setParamOverridesByScene((prev) => {
          const next = { ...prev };
          delete next[baseScene.id];
          delete next[saved.scene.id];
          return next;
        });
        message.success(isCurrentPreset ? `已另存为自定义场景「${saved.scene.title}」` : '已保存场景修改');
      } else if (isRemoteMobileWebMode()) {
        const { outcome } = await remotePutLabJson<AdasSceneDocument>(
          `./api/adas-scenario/scenarios/${encodeURIComponent(nextDoc.id)}`,
          nextDoc,
        );
        setCustomScenes((prev) => [
          nextDoc,
          ...prev.filter((s) => s.id !== nextDoc.id),
        ]);
        if (nextDoc.id !== baseScene.id && Object.keys(pendingForScene).length > 0) {
          setPendingAssetsByScene((prev) => ({
            ...prev,
            [nextDoc.id]: pendingForScene,
          }));
        }
        setSelectedId(nextDoc.id);
        if (outcome === 'synced') {
          setDraftOverridesByScene((prev) => {
            const next = { ...prev };
            delete next[baseScene.id];
            delete next[nextDoc.id];
            return next;
          });
          message.success(isCurrentPreset ? `已另存并同步到桌面端「${nextDoc.title}」` : '已保存并同步到桌面端');
        } else if (outcome === 'disabled_local') {
          message.warning('桌面端未开启远程保存，已暂存在当前会话中');
        } else {
          message.warning('桌面端暂未在线，已暂存在当前会话中');
        }
      } else {
        setCustomScenes((prev) => [
          nextDoc,
          ...prev.filter((s) => s.id !== nextDoc.id),
        ]);
        if (nextDoc.id !== baseScene.id && Object.keys(pendingForScene).length > 0) {
          setPendingAssetsByScene((prev) => ({
            ...prev,
            [nextDoc.id]: pendingForScene,
          }));
        }
        setSelectedId(nextDoc.id);
        message.info('浏览器预览模式：已保存在当前内存会话中（刷新后清空）');
      }
    } catch (err) {
      message.error(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomScene = async (id: string) => {
    try {
      if (isDesktop) {
        const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
        if (rootDir) {
          const fs = await getTauriFsDriver();
          await deleteScenario(rootDir, id, fs);
        }
      } else if (isRemoteMobileWebMode()) {
        const outcome = await remoteDeleteLabItem(
          `./api/adas-scenario/scenarios/${encodeURIComponent(id)}`,
        );
        if (outcome === 'disabled_local') {
          message.warning('桌面端未开启远程保存，仅从当前会话移除');
        }
      }
      fingerprintByIdRef.current.delete(id);
      setCustomScenes((prev) => prev.filter((s) => s.id !== id));
      if (selectedId === id) {
        setSelectedId(ADAS_PRESET_SCENES[0].id);
      }
      message.success('已删除自定义场景');
    } catch (err) {
      message.error(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleResetToPresetBaseline = () => {
    if (!currentScene.forkedFromPresetId) return;
    const baseline = ADAS_PRESET_SCENES.find((p) => p.id === currentScene.forkedFromPresetId);
    if (!baseline) return;

    Modal.confirm({
      title: '重置为内置基线',
      content: '将把该副本的几何与参数恢复为内置预设基线。是否同时删除本副本的本地图片资产？',
      okText: '恢复并清空资产',
      cancelText: '仅恢复场景（保留资产）',
      onOk: async () => {
        const resetDoc: AdasSceneDocument = {
          ...baseline,
          id: baseScene.id,
          forkedFromPresetId: baseline.id,
          title: currentScene.title,
          assets: [],
        };
        if (isDesktop) {
          const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
          if (rootDir) {
            const fs = await getTauriFsDriver();
            const saved = await saveScenario(rootDir, resetDoc, {}, fs);
            fingerprintByIdRef.current.set(saved.scene.id, saved.fingerprint);
          }
        }
        setCustomScenes((prev) => prev.map((s) => (s.id === resetDoc.id ? resetDoc : s)));
        setDraftOverridesByScene((prev) => {
          const next = { ...prev };
          delete next[baseScene.id];
          return next;
        });
        handleResetParams();
        message.success('已重置为内置基线并清理副本资产');
      },
      onCancel: async () => {
        const resetDoc: AdasSceneDocument = {
          ...baseline,
          id: baseScene.id,
          forkedFromPresetId: baseline.id,
          title: currentScene.title,
          assets: currentScene.assets,
        };
        if (isDesktop) {
          const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
          if (rootDir) {
            const fs = await getTauriFsDriver();
            const saved = await saveScenario(rootDir, resetDoc, {}, fs);
            fingerprintByIdRef.current.set(saved.scene.id, saved.fingerprint);
          }
        }
        setCustomScenes((prev) => prev.map((s) => (s.id === resetDoc.id ? resetDoc : s)));
        setDraftOverridesByScene((prev) => {
          const next = { ...prev };
          delete next[baseScene.id];
          return next;
        });
        handleResetParams();
        message.success('已重置场景为内置基线（保留本地图片资产）');
      },
    });
  };

  // Import .vpwscene.json / scene.json
  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = parseSceneBundle(text);
      const existingIds = new Set(customScenes.map((s) => s.id));

      const commitImport = async (targetScene: AdasSceneDocument) => {
        if (isDesktop) {
          const rootDir = await resolveAdasScenariosDir(assetLibraryPath);
          if (!rootDir) throw new Error('未能解析场景存储目录');
          const fs = await getTauriFsDriver();
          const saved = await saveScenario(
            rootDir,
            targetScene,
            { pendingAssets: parsed.embeddedAssets },
            fs,
          );
          fingerprintByIdRef.current.set(saved.scene.id, saved.fingerprint);
          setCustomScenes((prev) => [
            saved.scene,
            ...prev.filter((s) => s.id !== saved.scene.id),
          ]);
          handleSelectScene(saved.scene.id);
        } else {
          setCustomScenes((prev) => [
            targetScene,
            ...prev.filter((s) => s.id !== targetScene.id),
          ]);
          handleSelectScene(targetScene.id);
        }
        if (parsed.warnings.length > 0) {
          message.warning(parsed.warnings[0]);
        } else {
          message.success(`已导入场景「${targetScene.title}」`);
        }
      };

      if (existingIds.has(parsed.scene.id)) {
        const renamedId = makeUniqueCustomId(parsed.scene.id, existingIds);
        Modal.confirm({
          title: '场景 ID 冲突',
          content: `本地已存在 ID 为「${parsed.scene.id}」的场景，请选择处理方式：`,
          okText: `另存为新场景 (${renamedId})`,
          cancelText: '覆盖原场景',
          onOk: () => commitImport({ ...parsed.scene, id: renamedId }),
          onCancel: () => commitImport(parsed.scene),
        });
      } else {
        await commitImport(parsed.scene);
      }
    } catch (err) {
      message.error(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Export helpers
  const buildCurrentExportSvg = (): string | null => {
    const svgs = canvasHostRef.current?.querySelectorAll<SVGSVGElement>(
      'svg[data-testid="adas-scenario-svg"]',
    );
    if (!svgs || svgs.length === 0) return null;

    const vehicleBadge = `${resolvedEgoVehicle.name} · ${resolvedEgoVehicle.lengthM.toFixed(2)}×${resolvedEgoVehicle.widthM.toFixed(2)}m`;
    if (effectiveCompareMode === 'side_by_side' && svgs.length > 1) {
      const panels = resolvedSet.variants.map((v, idx) => ({
        title: v.title,
        subtitle: v.subtitle,
        svgSource: svgs[idx] ?? svgs[0],
      }));
      return buildMultiVariantCollageSvg(panels, {
        sceneTitle: currentScene.title,
        vehicleBadge,
      }).svg;
    }

    return serializeStandaloneSvg(svgs[0], {
      includeHeader: true,
      title: `${currentScene.title}${activeVariant ? ` · ${activeVariant.title}` : ''}`,
      subtitle: activeVariant?.subtitle ?? currentScene.summary,
      vehicleBadge,
    });
  };

  const handleExportAction = async (key: string) => {
    try {
      if (key === 'bundle') {
        const rawBundle = exportSceneBundle(currentScene, activeAssetDataUrls);
        const saved = await saveExportedFile({
          data: rawBundle,
          defaultFileName: `${currentScene.id}.vpwscene.json`,
          filterName: 'VPW 智驾场景包',
          extensions: ['json'],
        });
        if (saved) message.success('已导出 .vpwscene.json 场景交换包');
        return;
      }

      const svgString = buildCurrentExportSvg();
      if (!svgString) {
        message.warning('请先切回「工程视图」后再导出矢量图或 PNG');
        return;
      }

      if (key === 'svg') {
        const saved = await saveExportedFile({
          data: svgString,
          defaultFileName: `${currentScene.id}.svg`,
          filterName: 'SVG 矢量图',
          extensions: ['svg'],
        });
        if (saved) message.success('已导出无损 SVG');
      } else if (key === 'png-2x' || key === 'png-3x') {
        const scale = key === 'png-3x' ? 3 : 2;
        const blob = await rasterizeSvgToPngBlob(svgString, { scale });
        const saved = await saveExportedFile({
          data: blob,
          defaultFileName: `${currentScene.id}-${scale}x.png`,
          filterName: 'PNG 图片',
          extensions: ['png'],
        });
        if (saved) message.success(`已导出 ${scale}x 高清 PNG`);
      } else if (key === 'copy-png') {
        const blob = await rasterizeSvgToPngBlob(svgString, { scale: 2 });
        await copyPngBlobToClipboard(blob);
        message.success('已复制 2x 高清 PNG 到剪贴板');
      }
    } catch (err) {
      message.error(`导出失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const exportMenuItems: MenuProps['items'] = [
    { key: 'svg', icon: <FileImageOutlined />, label: '导出无损 SVG（含色值内联）' },
    { key: 'png-2x', icon: <DownloadOutlined />, label: '导出 2x 高清 PNG' },
    { key: 'png-3x', icon: <DownloadOutlined />, label: '导出 3x 高清 PNG' },
    { key: 'copy-png', icon: <CopyOutlined />, label: '复制 2x PNG 到剪贴板' },
    { type: 'divider' },
    { key: 'bundle', icon: <DownloadOutlined />, label: '导出 .vpwscene.json 交换包' },
  ];

  const renderCount = (currentScene.assets ?? []).filter((a) => a.kind === 'ai_render').length;
  const refCount = (currentScene.assets ?? []).filter((a) => a.kind !== 'ai_render').length;

  return (
    <div
      data-testid="adas-scenario-lab"
      className="h-full min-h-0 flex flex-col gap-[var(--panel-gap)] overflow-hidden"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.vpwscene.json"
        className="hidden"
        onChange={handleImportFileChange}
      />

      {!isDesktop && (
        <Alert
          type="info"
          showIcon
          banner
          message="浏览器预览模式：支持调参、导出与临时保存，刷新后修改不落盘（桌面客户端支持本地目录持久化与 vpw-mcp 互通）。"
        />
      )}

      <div className="flex-1 min-h-0 flex gap-[var(--panel-gap)] overflow-hidden">
        {/* Left scenario list rail */}
        <aside className="w-[252px] shrink-0 h-full min-h-0 flex flex-col rounded-lg border border-default surface-card overflow-hidden">
          <div className="px-3 py-2.5 border-b border-default flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <NodeIndexOutlined className="text-brand shrink-0" />
              <span className="text-title font-semibold text-1 truncate">智驾场景库</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Tooltip title="AI / Prompt 生成新场景">
                <Button
                  size="small"
                  type="primary"
                  icon={<RobotOutlined />}
                  onClick={() => setAiModalOpen(true)}
                />
              </Tooltip>
              <Tooltip title="导入 .vpwscene.json 或 scene.json">
                <Button
                  size="small"
                  icon={<ImportOutlined />}
                  onClick={() => fileInputRef.current?.click()}
                />
              </Tooltip>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5">
            {allScenes.map((scene) => {
              const isSelected = scene.id === baseScene.id;
              const isPreset = isPresetScenarioId(scene.id);
              return (
                <div
                  key={scene.id}
                  onClick={() => handleSelectScene(scene.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') handleSelectScene(scene.id);
                  }}
                  className={`w-full text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-brand bg-brand-weak text-1'
                      : 'border-transparent hover:bg-surface-hover text-2'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <span className="text-body font-medium text-1 truncate">{scene.title}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <Tag color={isPreset ? undefined : 'geekblue'} className="m-0">
                        {isPreset ? '内置' : '自定义'}
                      </Tag>
                      {!isPreset && (
                        <Popconfirm
                          title="确认删除该自定义场景及本地附件？"
                          okText="删除"
                          cancelText="取消"
                          onConfirm={(ev) => {
                            ev?.stopPropagation();
                            void handleDeleteCustomScene(scene.id);
                          }}
                        >
                          <Button
                            size="small"
                            type="text"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={(ev) => ev.stopPropagation()}
                          />
                        </Popconfirm>
                      )}
                    </div>
                  </div>
                  <div className="text-caption text-3 line-clamp-2">{scene.summary}</div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center workspace: Top bar + View layer (Engineering SVG / AI Render / Real Reference) + Step playback */}
        <section className="flex-1 min-w-0 h-full min-h-0 flex flex-col gap-[var(--panel-gap)] overflow-hidden">
          <header className="shrink-0 px-3.5 py-2.5 rounded-lg border border-default surface-card flex flex-col gap-2">
            {/* Row 1: Full untruncated title + primary actions */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="m-0 text-title font-semibold text-1 leading-snug">
                    {currentScene.title}
                  </h2>
                  <Tag color="blue" className="m-0 shrink-0">
                    {CATEGORY_LABELS[currentScene.category]}
                  </Tag>
                  {hasDirtyChanges && (
                    <Tag color="warning" className="m-0 shrink-0">
                      未保存
                    </Tag>
                  )}
                </div>
                <p className="m-0 mt-0.5 text-caption text-3 truncate">
                  {activeVariant?.subtitle ?? currentScene.summary}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {!isCurrentPreset && currentScene.forkedFromPresetId && (
                  <Tooltip title="恢复该副本为内置预设基线">
                    <Button
                      size="small"
                      icon={<RollbackOutlined />}
                      onClick={handleResetToPresetBaseline}
                    />
                  </Tooltip>
                )}
                <Button
                  size="small"
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={saving}
                  onClick={() => void handleSaveCurrent()}
                >
                  {isCurrentPreset ? '另存为副本' : '保存'}
                </Button>
                <Dropdown
                  menu={{
                    items: exportMenuItems,
                    onClick: ({ key }) => void handleExportAction(key),
                  }}
                  trigger={['click']}
                >
                  <Button size="small" icon={<DownloadOutlined />}>
                    导出
                  </Button>
                </Dropdown>
              </div>
            </div>

            {/* Row 2: View layer + variant switch + vehicle selector */}
            <div className="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-default">
              <div className="flex items-center gap-2 flex-wrap">
                <Segmented
                  size="small"
                  value={viewLayer}
                  onChange={(v) => setViewLayer(v as ViewLayer)}
                  options={[
                    { label: '工程视图', value: 'engineering' },
                    { label: `渲染图${renderCount > 0 ? ` (${renderCount})` : ''}`, value: 'ai_render' },
                    { label: `实景参考${refCount > 0 ? ` (${refCount})` : ''}`, value: 'reference' },
                  ]}
                />
                {viewLayer === 'engineering' && hasMultipleVariants && (
                  <>
                    <Segmented
                      size="small"
                      value={effectiveCompareMode}
                      onChange={(val) => setCompareModeOverride(val as 'tabs' | 'side_by_side')}
                      options={[
                        { label: '单图切换', value: 'tabs' },
                        { label: '并排对比', value: 'side_by_side' },
                      ]}
                    />
                    {effectiveCompareMode === 'tabs' && (
                      <Segmented
                        size="small"
                        value={safeVariantIdx}
                        onChange={(val) => {
                          setSelectedVariantIdx(Number(val));
                          setActiveStepIndex(0);
                        }}
                        options={resolvedSet.variants.map((v, idx) => ({
                          label: v.title,
                          value: idx,
                        }))}
                      />
                    )}
                  </>
                )}
              </div>

              <Select
                size="small"
                value={selectedVehicleId}
                onChange={setSelectedVehicleId}
                className="w-[196px] shrink-0"
                options={[
                  { label: '场景默认车型快照', value: 'scene-default' },
                  ...vehicleOptions.map((o) => ({ label: o.label, value: o.id })),
                ]}
              />
            </div>
          </header>

          {/* Main viewport: keep engineering canvas mounted (hidden when viewing assets) so SVG rasterization works seamlessly */}
          <div className="flex-1 min-h-0 relative">
            <div
              ref={canvasHostRef}
              className={`w-full h-full ${viewLayer === 'engineering' ? 'block' : 'hidden'}`}
            >
              {effectiveCompareMode === 'side_by_side' ? (
                <div
                  data-testid="side-by-side-grid"
                  className="w-full h-full grid grid-cols-2 gap-[var(--panel-gap)]"
                >
                  {resolvedSet.variants.map((variant) => (
                    <ScenarioSvgCanvas
                      key={variant.id}
                      viewport={resolvedSet.unifiedViewport}
                      variant={variant}
                      active={active && viewLayer === 'engineering'}
                      showVariantHeader
                    />
                  ))}
                </div>
              ) : (
                activeVariant && (
                  <ScenarioSvgCanvas
                    viewport={resolvedSet.unifiedViewport}
                    variant={activeVariant}
                    active={active && viewLayer === 'engineering'}
                  />
                )
              )}
            </div>

            {viewLayer !== 'engineering' && (
              <div className="w-full h-full">
                <ScenarioAssetsPanel
                  scene={currentScene}
                  filterKind={viewLayer === 'ai_render' ? 'ai_render' : 'reference'}
                  assetDataUrls={activeAssetDataUrls}
                  getExportSvg={buildCurrentExportSvg}
                  onAddAsset={handleAddAsset}
                  onDeleteAsset={(id) => void handleDeleteAsset(id)}
                />
              </div>
            )}
          </div>

          {/* Step playback bar */}
          {viewLayer === 'engineering' && (
            <StepPlaybackBar
              steps={playbackSteps}
              activeStepIndex={activeStepIndex}
              onChangeStep={setActiveStepIndex}
              active={active && viewLayer === 'engineering'}
            />
          )}
        </section>

        {/* Right inspector */}
        <ScenarioInspector
          scene={currentScene}
          paramValues={activeParamValues}
          onChangeParam={handleChangeParam}
          onResetParams={handleResetParams}
          onApplyDslScene={handleApplyDslScene}
          computedMetrics={activeVariant?.computedMetrics ?? {}}
          thresholdResults={activeVariant?.thresholdResults ?? {}}
          egoVehicle={resolvedEgoVehicle}
          diagnostics={resolvedSet.diagnostics}
          activeVariantTitle={activeVariant?.title}
          activeVariantSubtitle={activeVariant?.subtitle}
          steps={playbackSteps}
          activeStepIndex={activeStepIndex}
          onSelectStep={setActiveStepIndex}
        />
      </div>

      <AiGenerateModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        onApplyScene={(scene) => void handleApplyAiGeneratedScene(scene)}
      />
    </div>
  );
};

export default AdasScenarioLab;
