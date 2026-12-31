// 货箱设计工作台状态管理 Hook：项目/方案/版本、自动草稿、按方案隔离的内存 Undo/Redo（支持拖动快照/Escape 回滚）、Worker 竞态调度

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import { useVehicleStore } from '../../store/vehicleStore';
import { loadCargoBoxResume, saveCargoBoxResume } from '../../utils/workspaceResume';
import {
  BUILTIN_CARGO_TEMPLATES,
  CARGO_BOX_SCHEMA_VERSION,
  computeChassisPreview,
  computeMeasurementReport,
  evaluateOpeningMetrics,
  instantiateSchemeFromTemplate,
  loadCargoWorkspace,
  resolveBoxGeometry,
  saveCargoProject,
  saveCargoScheme,
  saveCargoTemplates,
  deleteCargoScheme,
  scanDoorCollisions,
  solveMaxInscribedCuboid,
  validateScheme,
  type CargoProject,
  type CargoScheme,
  type CargoTemplate,
  type CargoViewMode,
  type DoorCollisionScanResult,
  type MaxCuboidResult,
  type SavedView,
  type SchemeVersion,
  type SliceState,
} from '../../utils/cargoBox';
import type { CargoWorkerResponse } from '../../workers/cargoBoxCuboid.worker';

export type CargoWorkspaceMode = 'design' | 'estimate' | 'demo' | 'compare';
export type CargoSaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type SelectedEntity =
  | { kind: 'box' }
  | { kind: 'door'; id: string }
  | { kind: 'member'; id: string }
  | { kind: 'env'; id: string }
  | { kind: 'chassis' }
  | null;

const MAX_UNDO = 60;

function makeInitialBundle(): { project: CargoProject; scheme: CargoScheme } {
  const now = new Date().toISOString();
  const projectId = 'proj-default';
  const scheme = instantiateSchemeFromTemplate(
    BUILTIN_CARGO_TEMPLATES[0],
    projectId,
    '样车 V1 · 双小飞翼+双管货槽',
    'scheme-sample-1',
  );
  const project: CargoProject = {
    schemaVersion: CARGO_BOX_SCHEMA_VERSION,
    id: projectId,
    name: '默认项目',
    description: '包含验收样车（内 3500×2100×1900、双小飞翼、尾对开、双管货槽）',
    createdAt: now,
    updatedAt: now,
    schemeIds: [scheme.id],
  };
  return { project, scheme };
}

export function useCargoBoxState() {
  const assetLibraryPath = useVehicleStore((s) => s.assetLibraryPath);
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<CargoProject[]>([]);
  const [schemes, setSchemes] = useState<CargoScheme[]>([]);
  const [templates, setTemplates] = useState<CargoTemplate[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [activeSchemeId, setActiveSchemeId] = useState<string>('');

  const initialResumeRef = useRef(loadCargoBoxResume());
  const [workspaceMode, setWorkspaceMode] = useState<CargoWorkspaceMode>(
    () => initialResumeRef.current.workspaceMode ?? 'design',
  );
  const [previewMode, setPreviewMode] = useState<'box' | 'vehicle'>(
    () => initialResumeRef.current.previewMode ?? 'box',
  );
  const [viewMode, setViewMode] = useState<CargoViewMode>(
    () => initialResumeRef.current.viewMode ?? '3d',
  );
  const [projection, setProjection] = useState<'perspective' | 'ortho'>('perspective');
  const [selected, setSelected] = useState<SelectedEntity>({ kind: 'box' });
  const [highlightedMeasureKey, setHighlightedMeasureKey] = useState<string | null>(null);
  const [slice, setSlice] = useState<SliceState>({ axis: null, positionMm: 1750 });
  const [compareSchemeIds, setCompareSchemeIds] = useState<string[]>([]);
  const [syncOpenRatio, setSyncOpenRatio] = useState(0);
  const [playingViews, setPlayingViews] = useState(false);

  // 内存级按方案隔离的 Undo/Redo 栈
  const undoStacksRef = useRef<Record<string, CargoScheme[]>>({});
  const redoStacksRef = useRef<Record<string, CargoScheme[]>>({});
  const dragSnapshotRef = useRef<CargoScheme | null>(null);
  const [historyTick, setHistoryTick] = useState(0);

  // 演示模式前快照（退出演示恢复编辑现场）
  const preDemoSnapshotRef = useRef<{
    viewMode: CargoViewMode;
    previewMode: 'box' | 'vehicle';
    selected: SelectedEntity;
  } | null>(null);

  // Worker 调度（可取消，旧结果不覆盖新模型）
  const workerRef = useRef<Worker | null>(null);
  const requestSeqRef = useRef(0);
  const [cuboidResult, setCuboidResult] = useState<MaxCuboidResult | null>(null);
  const [collisionResult, setCollisionResult] = useState<DoorCollisionScanResult | null>(null);
  const [workerBusy, setWorkerBusy] = useState(false);

  // 保存状态与统一错误提示（避免磁盘权限或 IO 错误被静默吞掉）
  const [saveStatus, setSaveStatus] = useState<CargoSaveStatus>('saved');
  const saveTimerRef = useRef<number | null>(null);
  const pendingSchemeRef = useRef<CargoScheme | null>(null);
  const mountedRef = useRef(true);
  const saveStatusRef = useRef<CargoSaveStatus>('saved');
  const lastRefreshAtRef = useRef(0);
  const lastSignatureRef = useRef('');
  const activeIdsRef = useRef({ projectId: '', schemeId: '' });

  useEffect(() => {
    saveStatusRef.current = saveStatus;
  }, [saveStatus]);

  useEffect(() => {
    activeIdsRef.current = { projectId: activeProjectId, schemeId: activeSchemeId };
  }, [activeProjectId, activeSchemeId]);

  useEffect(() => {
    const pSig = projects.map((p) => `${p.id}@${p.updatedAt}`).sort().join('|');
    const sSig = schemes.map((s) => `${s.projectId}/${s.id}@${s.updatedAt}`).sort().join('|');
    lastSignatureRef.current = `${pSig}||${sSig}`;
  }, [projects, schemes]);

  const reportSaveError = useCallback((action: string, err: unknown) => {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`[CargoBoxLab] ${action}失败:`, err);
    if (mountedRef.current) setSaveStatus('error');
    message.error(`${action}失败：${detail}`);
  }, []);

  // 加载工作区
  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadCargoWorkspace({ libraryPath: assetLibraryPath })
      .then((bundle) => {
        if (!alive) return;
        if (bundle.projects.length === 0 || bundle.schemes.length === 0) {
          const init = makeInitialBundle();
          setProjects([init.project]);
          setSchemes([init.scheme]);
          setActiveProjectId(init.project.id);
          setActiveSchemeId(init.scheme.id);
          setCompareSchemeIds([init.scheme.id]);
          void saveCargoProject(init.project, { libraryPath: assetLibraryPath }).catch((err) =>
            reportSaveError('初始化默认项目', err),
          );
          void saveCargoScheme(init.scheme, { libraryPath: assetLibraryPath }).catch((err) =>
            reportSaveError('初始化默认方案', err),
          );
        } else {
          setProjects(bundle.projects);
          setSchemes(bundle.schemes);
          setTemplates(bundle.templates);
          const resume = initialResumeRef.current;
          const schemeHit = resume.schemeId
            ? bundle.schemes.find((s) => s.id === resume.schemeId)
            : undefined;
          const projectHit = resume.projectId
            ? bundle.projects.find((p) => p.id === resume.projectId)
            : undefined;
          const resolvedProject =
            (schemeHit ? bundle.projects.find((p) => p.id === schemeHit.projectId) : undefined) ??
            projectHit ??
            bundle.projects[0];
          const pId = resolvedProject.id;
          const sHit =
            schemeHit ??
            bundle.schemes.find((s) => s.projectId === pId) ??
            bundle.schemes[0];
          setActiveProjectId(pId);
          setActiveSchemeId(sHit.id);
          setCompareSchemeIds(bundle.schemes.slice(0, 3).map((s) => s.id));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [assetLibraryPath, reportSaveError]);

  // 窗口聚焦 / 页面重新可见时自动检测磁盘或远端变更（MCP 远程/本地写入后切回即见）
  const refreshFromDisk = useCallback(() => {
    const now = Date.now();
    if (now - lastRefreshAtRef.current < 1500) return;
    if (
      pendingSchemeRef.current !== null
      || dragSnapshotRef.current !== null
      || saveStatusRef.current === 'saving'
    ) {
      return;
    }
    lastRefreshAtRef.current = now;
    void loadCargoWorkspace({ libraryPath: assetLibraryPath })
      .then((bundle) => {
        if (!mountedRef.current) return;
        if (
          pendingSchemeRef.current !== null
          || dragSnapshotRef.current !== null
          || saveStatusRef.current === 'saving'
        ) {
          return;
        }
        if (bundle.projects.length === 0 || bundle.schemes.length === 0) return;
        const pSig = bundle.projects.map((p) => `${p.id}@${p.updatedAt}`).sort().join('|');
        const sSig = bundle.schemes.map((s) => `${s.projectId}/${s.id}@${s.updatedAt}`).sort().join('|');
        const sig = `${pSig}||${sSig}`;
        if (sig === lastSignatureRef.current) return;
        lastSignatureRef.current = sig;
        setProjects(bundle.projects);
        setSchemes(bundle.schemes);
        setTemplates(bundle.templates);
        const cur = activeIdsRef.current;
        const schemeHit = cur.schemeId
          ? bundle.schemes.find((s) => s.id === cur.schemeId)
          : undefined;
        const projHit = (schemeHit
          ? bundle.projects.find((p) => p.id === schemeHit.projectId)
          : undefined)
          ?? (cur.projectId ? bundle.projects.find((p) => p.id === cur.projectId) : undefined)
          ?? bundle.projects[0];
        const nextScheme = schemeHit
          ?? bundle.schemes.find((s) => s.projectId === projHit.id)
          ?? bundle.schemes[0];
        setActiveProjectId(projHit.id);
        setActiveSchemeId(nextScheme.id);
      })
      .catch(() => {
        // 静默忽略后台刷新失败，不影响当前编辑态
      });
  }, [assetLibraryPath]);

  useEffect(() => {
    const onFocus = () => refreshFromDisk();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshFromDisk();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshFromDisk]);

  // 记住上次打开的项目、方案、视图与工作模式，重启后接回现场
  useEffect(() => {
    if (loading || !activeProjectId || !activeSchemeId) return;
    saveCargoBoxResume({
      projectId: activeProjectId,
      schemeId: activeSchemeId,
      viewMode,
      workspaceMode,
      previewMode,
    });
  }, [loading, activeProjectId, activeSchemeId, viewMode, workspaceMode, previewMode]);

  const activeScheme = useMemo(
    () => schemes.find((s) => s.id === activeSchemeId) ?? schemes[0] ?? null,
    [schemes, activeSchemeId],
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId],
  );

  const projectSchemes = useMemo(
    () => (activeProject ? schemes.filter((s) => s.projectId === activeProject.id) : schemes),
    [schemes, activeProject],
  );

  // 纯几何派生（Render / SVG / Measure / Export 同源）
  const boxGeo = useMemo(
    () => (activeScheme ? resolveBoxGeometry(activeScheme.box) : null),
    [activeScheme],
  );

  const openings = useMemo(
    () => (activeScheme && boxGeo ? activeScheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo)) : []),
    [activeScheme, boxGeo],
  );

  const validationIssues = useMemo(
    () => (activeScheme && boxGeo ? validateScheme(activeScheme, boxGeo) : []),
    [activeScheme, boxGeo],
  );

  const measurementReport = useMemo(
    () => (activeScheme && boxGeo ? computeMeasurementReport(activeScheme, boxGeo) : null),
    [activeScheme, boxGeo],
  );

  const chassisPreviewResult = useMemo(
    () =>
      activeScheme && boxGeo ? computeChassisPreview(boxGeo, activeScheme.chassisPreview) : null,
    [activeScheme, boxGeo],
  );

  // 防抖自动保存当前方案草稿 + 页面关闭/卸载前冲刷
  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSchemeRef.current;
    if (!pending) return;
    pendingSchemeRef.current = null;
    void saveCargoScheme(pending, { libraryPath: assetLibraryPath })
      .then(() => {
        if (mountedRef.current) setSaveStatus('saved');
      })
      .catch((err) => {
        reportSaveError('保存货箱方案', err);
      });
  }, [assetLibraryPath, reportSaveError]);

  const persistScheme = useCallback(
    (scheme: CargoScheme) => {
      pendingSchemeRef.current = scheme;
      setSaveStatus('saving');
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        flushPendingSave();
      }, 300);
    },
    [flushPendingSave],
  );

  useEffect(() => {
    mountedRef.current = true;
    const onUnload = () => flushPendingSave();
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // 初始化 Worker 并在方案几何变化时触发异步重算（jsdom/不支持 Worker 环境自动降级同步）
  useEffect(() => {
    if (typeof Worker !== 'undefined') {
      try {
        const w = new Worker(new URL('../../workers/cargoBoxCuboid.worker.ts', import.meta.url), {
          type: 'module',
        });
        w.onmessage = (e: MessageEvent<CargoWorkerResponse>) => {
          if (e.data.requestId !== requestSeqRef.current) return;
          if (e.data.cuboid) setCuboidResult(e.data.cuboid);
          if (e.data.collision) setCollisionResult(e.data.collision);
          setWorkerBusy(false);
        };
        workerRef.current = w;
        return () => {
          w.terminate();
          workerRef.current = null;
        };
      } catch {
        workerRef.current = null;
      }
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (!activeScheme || !boxGeo) return;
    const reqId = ++requestSeqRef.current;
    const timer = window.setTimeout(() => {
      if (workerRef.current) {
        setWorkerBusy(true);
        workerRef.current.postMessage({ requestId: reqId, task: 'both', scheme: activeScheme });
      } else {
        setCuboidResult(solveMaxInscribedCuboid(activeScheme, boxGeo));
        setCollisionResult(scanDoorCollisions(activeScheme, boxGeo));
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeScheme, boxGeo]);

  // 更新方案并推入 Undo 栈
  const updateActiveScheme = useCallback(
    (updater: (prev: CargoScheme) => CargoScheme, options?: { recordUndo?: boolean }) => {
      setSchemes((prevList) => {
        const idx = prevList.findIndex((s) => s.id === activeSchemeId);
        if (idx === -1) return prevList;
        const current = prevList[idx];
        const next = { ...updater(current), updatedAt: new Date().toISOString() };
        if (options?.recordUndo !== false) {
          const stack = (undoStacksRef.current[current.id] ??= []);
          stack.push(structuredClone(current));
          if (stack.length > MAX_UNDO) stack.shift();
          redoStacksRef.current[current.id] = [];
          setHistoryTick((t) => t + 1);
        }
        persistScheme(next);
        const out = [...prevList];
        out[idx] = next;
        return out;
      });
    },
    [activeSchemeId, persistScheme],
  );

  // 拖动事务：pointerdown 暂存快照 → pointerup 入栈单条 Undo → Escape 取消回滚
  const beginDrag = useCallback(() => {
    if (!activeScheme) return;
    dragSnapshotRef.current = structuredClone(activeScheme);
  }, [activeScheme]);

  const commitDrag = useCallback(() => {
    const snap = dragSnapshotRef.current;
    dragSnapshotRef.current = null;
    if (!snap) return;
    const stack = (undoStacksRef.current[snap.id] ??= []);
    stack.push(snap);
    if (stack.length > MAX_UNDO) stack.shift();
    redoStacksRef.current[snap.id] = [];
    setHistoryTick((t) => t + 1);
    const latest = schemes.find((s) => s.id === snap.id);
    if (latest) persistScheme(latest);
  }, [persistScheme, schemes]);

  const cancelDrag = useCallback(() => {
    const snap = dragSnapshotRef.current;
    dragSnapshotRef.current = null;
    if (!snap) return;
    setSchemes((prev) => prev.map((s) => (s.id === snap.id ? snap : s)));
  }, []);

  const canUndo = useMemo(
    () => (activeScheme ? (undoStacksRef.current[activeScheme.id]?.length ?? 0) > 0 : false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeScheme, historyTick],
  );

  const canRedo = useMemo(
    () => (activeScheme ? (redoStacksRef.current[activeScheme.id]?.length ?? 0) > 0 : false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeScheme, historyTick],
  );

  const undo = useCallback(() => {
    if (!activeScheme) return;
    const stack = undoStacksRef.current[activeScheme.id];
    if (!stack || stack.length === 0) return;
    const prev = stack.pop()!;
    const rStack = (redoStacksRef.current[activeScheme.id] ??= []);
    rStack.push(structuredClone(activeScheme));
    setHistoryTick((t) => t + 1);
    setSchemes((list) => list.map((s) => (s.id === activeScheme.id ? prev : s)));
    persistScheme(prev);
  }, [activeScheme, persistScheme]);

  const redo = useCallback(() => {
    if (!activeScheme) return;
    const rStack = redoStacksRef.current[activeScheme.id];
    if (!rStack || rStack.length === 0) return;
    const next = rStack.pop()!;
    const uStack = (undoStacksRef.current[activeScheme.id] ??= []);
    uStack.push(structuredClone(activeScheme));
    setHistoryTick((t) => t + 1);
    setSchemes((list) => list.map((s) => (s.id === activeScheme.id ? next : s)));
    persistScheme(next);
  }, [activeScheme, persistScheme]);

  // 演示模式切换（退出演示恢复编辑现场）
  const switchWorkspaceMode = useCallback(
    (mode: CargoWorkspaceMode) => {
      if (mode === 'demo' && workspaceMode !== 'demo') {
        preDemoSnapshotRef.current = { viewMode, previewMode, selected };
      } else if (mode !== 'demo' && workspaceMode === 'demo' && preDemoSnapshotRef.current) {
        setViewMode(preDemoSnapshotRef.current.viewMode);
        setPreviewMode(preDemoSnapshotRef.current.previewMode);
        setSelected(preDemoSnapshotRef.current.selected);
        preDemoSnapshotRef.current = null;
      }
      setWorkspaceMode(mode);
    },
    [previewMode, selected, viewMode, workspaceMode],
  );

  // 保存 / 恢复 / 逐个播放视角
  const saveCurrentView = useCallback(
    (name: string) => {
      if (!activeScheme) return;
      const doorRatios: Record<string, number> = {};
      activeScheme.doors.forEach((d) =>
        d.leaves.forEach((l) => {
          doorRatios[l.id] = l.openRatio;
        }),
      );
      const view: SavedView = {
        id: `view-${Date.now()}`,
        name: name.trim() || `视角 ${activeScheme.savedViews.length + 1}`,
        viewMode,
        projection,
        slice: { ...slice },
        layerVisibility: structuredClone(activeScheme.layerVisibility),
        annotationPreset: activeScheme.annotationPreset,
        doorRatios,
        chassisPreviewEnabled: previewMode === 'vehicle',
      };
      updateActiveScheme((prev) => ({ ...prev, savedViews: [...prev.savedViews, view] }));
      message.success(`已保存视角「${view.name}」`);
    },
    [activeScheme, previewMode, projection, slice, updateActiveScheme, viewMode],
  );

  const applySavedView = useCallback(
    (view: SavedView) => {
      setViewMode(view.viewMode);
      setProjection(view.projection);
      setSlice({ ...view.slice });
      if (view.chassisPreviewEnabled !== undefined) {
        setPreviewMode(view.chassisPreviewEnabled ? 'vehicle' : 'box');
      }
      updateActiveScheme(
        (prev) => ({
          ...prev,
          layerVisibility: structuredClone(view.layerVisibility),
          annotationPreset: view.annotationPreset,
          doors: prev.doors.map((d) => ({
            ...d,
            leaves: d.leaves.map((l) => ({
              ...l,
              openRatio: view.doorRatios[l.id] ?? l.openRatio,
            })),
          })),
        }),
        { recordUndo: false },
      );
    },
    [updateActiveScheme],
  );

  // 逐个播放已保存视角
  useEffect(() => {
    if (!playingViews || !activeScheme || activeScheme.savedViews.length === 0) {
      if (playingViews) setPlayingViews(false);
      return undefined;
    }
    let idx = 0;
    applySavedView(activeScheme.savedViews[0]);
    const id = window.setInterval(() => {
      idx = (idx + 1) % activeScheme.savedViews.length;
      applySavedView(activeScheme.savedViews[idx]);
    }, 2400);
    return () => window.clearInterval(id);
  }, [activeScheme, applySavedView, playingViews]);

  // 项目 / 方案 / 版本 CRUD
  const createProject = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = new Date().toISOString();
      const projectId = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const schemeId = `scheme-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const initScheme = instantiateSchemeFromTemplate(
        BUILTIN_CARGO_TEMPLATES[0],
        projectId,
        '方案 V1',
        schemeId,
      );
      const newProject: CargoProject = {
        schemaVersion: CARGO_BOX_SCHEMA_VERSION,
        id: projectId,
        name: trimmed,
        description: '',
        createdAt: now,
        updatedAt: now,
        schemeIds: [initScheme.id],
      };
      setProjects((prev) => [newProject, ...prev]);
      setSchemes((prev) => [initScheme, ...prev]);
      setActiveProjectId(newProject.id);
      setActiveSchemeId(initScheme.id);
      setCompareSchemeIds((prev) => (prev.length < 3 ? [...prev, initScheme.id] : prev));
      setSaveStatus('saving');
      void Promise.all([
        saveCargoProject(newProject, { libraryPath: assetLibraryPath }),
        saveCargoScheme(initScheme, { libraryPath: assetLibraryPath }),
      ])
        .then(() => {
          if (mountedRef.current) setSaveStatus('saved');
        })
        .catch((err) => {
          reportSaveError('新建货箱项目', err);
        });
      message.success(`已新建项目「${trimmed}」`);
    },
    [assetLibraryPath, reportSaveError],
  );

  const renameProject = useCallback(
    (projectId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;
      const nextProject: CargoProject = {
        ...target,
        name: trimmed,
        updatedAt: new Date().toISOString(),
      };
      setProjects((prev) => prev.map((p) => (p.id === projectId ? nextProject : p)));
      setSaveStatus('saving');
      void saveCargoProject(nextProject, { libraryPath: assetLibraryPath })
        .then(() => {
          if (mountedRef.current) setSaveStatus('saved');
        })
        .catch((err) => {
          reportSaveError('重命名项目', err);
        });
      message.success(`项目已重命名为「${trimmed}」`);
    },
    [assetLibraryPath, projects, reportSaveError],
  );

  const renameScheme = useCallback(
    (schemeId: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      if (schemeId === activeSchemeId) {
        updateActiveScheme((prev) => ({ ...prev, name: trimmed }));
      } else {
        const target = schemes.find((s) => s.id === schemeId);
        if (!target) return;
        const nextScheme: CargoScheme = {
          ...target,
          name: trimmed,
          updatedAt: new Date().toISOString(),
        };
        setSchemes((prev) => prev.map((s) => (s.id === schemeId ? nextScheme : s)));
        persistScheme(nextScheme);
      }
      message.success(`方案已重命名为「${trimmed}」`);
    },
    [activeSchemeId, persistScheme, schemes, updateActiveScheme],
  );

  const addScheme = useCallback(
    (scheme: CargoScheme) => {
      setSchemes((prev) => [scheme, ...prev]);
      setActiveSchemeId(scheme.id);
      setCompareSchemeIds((prev) => (prev.includes(scheme.id) ? prev : [...prev.slice(0, 2), scheme.id]));
      setSaveStatus('saving');
      const projectSaves: Array<Promise<unknown>> = [
        saveCargoScheme(scheme, { libraryPath: assetLibraryPath }),
      ];
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== scheme.projectId) return p;
          const nextP = { ...p, schemeIds: [scheme.id, ...p.schemeIds], updatedAt: new Date().toISOString() };
          projectSaves.push(saveCargoProject(nextP, { libraryPath: assetLibraryPath }));
          return nextP;
        }),
      );
      void Promise.all(projectSaves)
        .then(() => {
          if (mountedRef.current) setSaveStatus('saved');
        })
        .catch((err) => {
          reportSaveError('保存新方案', err);
        });
    },
    [assetLibraryPath, reportSaveError],
  );

  const duplicateActiveScheme = useCallback(() => {
    if (!activeScheme) return;
    const now = new Date().toISOString();
    const copy: CargoScheme = {
      ...structuredClone(activeScheme),
      id: `scheme-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${activeScheme.name} 副本`,
      sourceNote: `复制自：${activeScheme.name}`,
      createdAt: now,
      updatedAt: now,
      versions: [],
    };
    addScheme(copy);
    message.success(`已复制为「${copy.name}」`);
  }, [activeScheme, addScheme]);

  const removeScheme = useCallback(
    (schemeId: string) => {
      const target = schemes.find((s) => s.id === schemeId);
      if (!target) return;
      const sameProject = schemes.filter((s) => s.projectId === target.projectId);
      if (sameProject.length <= 1) {
        message.warning('当前项目至少保留一个方案');
        return;
      }
      const nextList = schemes.filter((s) => s.id !== schemeId);
      setSchemes(nextList);
      if (activeSchemeId === schemeId) {
        const fallback = sameProject.find((s) => s.id !== schemeId) ?? nextList[0];
        setActiveSchemeId(fallback.id);
      }
      setCompareSchemeIds((prev) => prev.filter((id) => id !== schemeId));
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== target.projectId) return p;
          const nextP = {
            ...p,
            schemeIds: p.schemeIds.filter((id) => id !== schemeId),
            updatedAt: new Date().toISOString(),
          };
          void saveCargoProject(nextP, { libraryPath: assetLibraryPath }).catch((err) =>
            reportSaveError('更新项目方案索引', err),
          );
          return nextP;
        }),
      );
      void deleteCargoScheme(target.projectId, schemeId, { libraryPath: assetLibraryPath }).catch((err) =>
        reportSaveError('删除货箱方案', err),
      );
      message.success(`已删除方案「${target.name}」`);
    },
    [activeSchemeId, assetLibraryPath, reportSaveError, schemes],
  );

  const createVersionSnapshot = useCallback(
    (note: string) => {
      if (!activeScheme) return;
      const { versions, ...rest } = activeScheme;
      const ver: SchemeVersion = {
        id: `ver-${Date.now()}`,
        name: `V${versions.length + 1}`,
        note: note.trim() || '手动快照',
        createdAt: new Date().toISOString(),
        snapshot: structuredClone(rest),
      };
      updateActiveScheme((prev) => ({ ...prev, versions: [ver, ...prev.versions] }));
      message.success(`已保存版本快照 ${ver.name}`);
    },
    [activeScheme, updateActiveScheme],
  );

  const restoreVersion = useCallback(
    (versionId: string) => {
      if (!activeScheme) return;
      const hit = activeScheme.versions.find((v) => v.id === versionId);
      if (!hit) return;
      // 恢复前保留当前内容为自动快照
      const { versions, ...currentSnap } = activeScheme;
      const backup: SchemeVersion = {
        id: `ver-backup-${Date.now()}`,
        name: `备份-${versions.length + 1}`,
        note: `恢复 ${hit.name} 前自动保留`,
        createdAt: new Date().toISOString(),
        snapshot: structuredClone(currentSnap),
      };
      updateActiveScheme(() => ({
        ...structuredClone(hit.snapshot),
        versions: [backup, ...versions],
      }));
      message.success(`已恢复到 ${hit.name}（当前内容已备份）`);
    },
    [activeScheme, updateActiveScheme],
  );

  const saveAsPersonalTemplate = useCallback(
    (name: string) => {
      if (!activeScheme) return;
      const tpl: CargoTemplate = {
        id: `tpl-user-${Date.now()}`,
        name: name.trim() || `${activeScheme.name} 模板`,
        description: `保存自 ${activeScheme.name}`,
        isBuiltin: false,
        box: structuredClone(activeScheme.box),
        doors: structuredClone(activeScheme.doors),
        members: structuredClone(activeScheme.members),
        measurement: structuredClone(activeScheme.measurement),
      };
      const next = [tpl, ...templates];
      setTemplates(next);
      void saveCargoTemplates(next, { libraryPath: assetLibraryPath });
      message.success(`已保存个人模板「${tpl.name}」`);
    },
    [activeScheme, assetLibraryPath, templates],
  );

  return {
    loading,
    projects,
    schemes,
    projectSchemes,
    templates,
    activeProject,
    activeScheme,
    activeProjectId,
    activeSchemeId,
    setActiveProjectId,
    setActiveSchemeId,
    workspaceMode,
    switchWorkspaceMode,
    previewMode,
    setPreviewMode,
    viewMode,
    setViewMode,
    projection,
    setProjection,
    selected,
    setSelected,
    highlightedMeasureKey,
    setHighlightedMeasureKey,
    slice,
    setSlice: (next: SliceState) => setSlice(prev => ({
      ...next,
      positions: { ...prev.positions, ...(next.axis ? { [next.axis]: next.positionMm } : {}) },
    })),
    compareSchemeIds,
    setCompareSchemeIds,
    syncOpenRatio,
    setSyncOpenRatio,
    playingViews,
    setPlayingViews,
    boxGeo,
    openings,
    validationIssues,
    measurementReport,
    cuboidResult,
    collisionResult,
    chassisPreviewResult,
    saveStatus,
    workerBusy,
    updateActiveScheme,
    beginDrag,
    commitDrag,
    cancelDrag,
    canUndo,
    canRedo,
    undo,
    redo,
    saveCurrentView,
    applySavedView,
    createProject,
    renameProject,
    renameScheme,
    addScheme,
    duplicateActiveScheme,
    removeScheme,
    createVersionSnapshot,
    restoreVersion,
    saveAsPersonalTemplate,
  };
}
