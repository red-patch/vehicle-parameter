// 月台适配仿真工作台（DockFitLab 亮色进化版：单行顶栏 + 高频/完整双层参数 + 影棚 3D + 内嵌右栏 V1.5）

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './DockFitLab.css';
import { Button, message, Modal, Segmented } from 'antd';
import { DockViewTools } from './DockViewTools';
import { useShallow } from 'zustand/react/shallow';
import { useViewportPaneHeight } from '../../hooks/useViewportPaneHeight';
import { useVehicleStore } from '../../store/vehicleStore';
import {
  applyDockFitTransfer,
  applyExtractedDockAsset,
  type ExtractedDockAsset,
} from '../../utils/dockFit/assetBridge';
import { evaluateDockFit } from '../../utils/dockFit/evaluator';
import { buildSceneProxies, type ConvexPolyhedron } from '../../utils/dockFit/geometryProxy';
import { evaluatePoseAt } from '../../utils/dockFit/kinematics';
import { computeOverlapMetrics } from '../../utils/dockFit/overlapAndPass';
import { debugSheet, formatSheet } from '../../utils/dockFit/parameterSheet';
import { saveExportedFile } from '../../utils/adasScenario/exportUtils';
import { cloneScenario, createPassingDemoAPreset, DOCK_FIT_PRESETS } from '../../utils/dockFit/presets';
import { loadDockFitResume, saveDockFitResume } from '../../utils/workspaceResume';
import { withBridge } from '../../utils/dockFit/linkage';
import { getTargetDoorOpenAngleDeg } from '../../utils/dockFit/rearDoor';
import { checkFrameInterferences } from '../../utils/dockFit/satCollision';
import {
  deleteDockFitScenario,
  listDockFitScenarios,
  saveDockFitScenario,
} from '../../utils/dockFit/storage';
import { RemoteLabConflictError, type RemoteLabSyncOutcome } from '../../utils/remoteLabSync';
import type { TimingCandidateInterval } from '../../utils/dockFit/timingSolver';
import type {
  DockFitScenario,
  FreeDebugOverrides,
  InterferenceEvent,
  ParkingStrategy,
} from '../../utils/dockFit/types';
import { JointDetail } from './Canvas/JointDetail';
import { locateHit } from './Canvas/section';
import SideSectionView from './Canvas/SideSectionView';
import TopProjectionView from './Canvas/TopProjectionView';
import DockTopBar, { type DockViewMode, type DockWorkMode } from './DockTopBar';
import { LimitsPanel } from './LimitsPanel';
import ImportAssetDockModal from './modals/ImportAssetDockModal';
import ParameterSidebar from './ParameterSidebar';
import { ParameterPasteModal } from './ParameterTransfer';
import TimelineBar from './TimelineBar';
import TimingSearchDrawer from './TimingSearchDrawer';
import VerdictPanel from './VerdictPanel';
import {
  buildVideoFileName,
  DockVideoRecorder,
  pickSupportedVideoMime,
  type SupportedVideoFormat,
  type VideoFrameMeta,
} from './videoRecorder';

const DockScene3D = lazy(() => import('./Canvas/DockScene3D'));

interface DockFitLabProps {
  compact?: boolean;
  active?: boolean;
}

const PART_TO_GROUP: Partial<Record<ConvexPolyhedron['category'], string>> = {
  dock_structure: 'bay_deck',
  deck: 'bay_deck',
  lip: 'bay_deck',
  lip_bump: 'bay_deck',
  bumper: 'bumper_door',
  rear_door: 'bumper_door',
  vehicle_floor: 'vehicle_gate',
  vehicle_body: 'vehicle_gate',
  tailgate: 'vehicle_gate',
  tailgate_rib: 'notch',
  mechanism: 'mechanism',
};

const DockFitLab: React.FC<DockFitLabProps> = ({ active = true, compact = false }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const paneHeight = useViewportPaneHeight(rootRef);

  const { assetLibraryPath, pendingDockFitTransfer, setPendingDockFitTransfer, latestDockFitSnapshot } =
    useVehicleStore(
      useShallow((s) => ({
        assetLibraryPath: s.assetLibraryPath,
        pendingDockFitTransfer: s.pendingDockFitTransfer,
        setPendingDockFitTransfer: s.setPendingDockFitTransfer,
        latestDockFitSnapshot: s.latestDockFitSnapshot,
      })),
    );

  const initialResumeRef = useRef(loadDockFitResume());
  const [scenario, setScenario] = useState<DockFitScenario>(() => {
    const targetId = initialResumeRef.current.scenarioId;
    if (targetId) {
      const preset = DOCK_FIT_PRESETS.find((p) => p.id === targetId);
      if (preset) return cloneScenario(preset);
    }
    return createPassingDemoAPreset();
  });
  const initialScenarioIdRef = useRef(scenario.id);
  const userChangedScenarioRef = useRef(false);
  const [scenariosLoaded, setScenariosLoaded] = useState(false);
  const [savedScenarios, setSavedScenarios] = useState<DockFitScenario[]>([]);
  const [viewMode, setViewMode] = useState<DockViewMode>(
    () => initialResumeRef.current.viewMode ?? '3d',
  );
  const [workMode, setWorkMode] = useState<DockWorkMode>(
    () => initialResumeRef.current.workMode ?? 'playback',
  );
  const [focusedFieldKey, setFocusedFieldKey] = useState<string | null>(null);
  const [ySliceMm, setYSliceMm] = useState<number>(0);
  const [showAssetModal, setShowAssetModal] = useState(false);

  // 升级包 A：左右栏折展 + 右栏内嵌 V1.5 页签 + 受控粘贴弹窗
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [rightTab, setRightTab] = useState<'verdict' | 'timing'>('verdict');
  const [pasteModal, setPasteModal] = useState<{ open: boolean; initialText: string }>({
    open: false,
    initialText: '',
  });
  const [activeGroupSignal, setActiveGroupSignal] = useState<{ group: string; seq: number } | null>(null);
  const groupSeqRef = useRef(0);

  // 升级包 B：3D 透视、轨迹、CAD 标尺与两点手动测距开关
  const [xrayDock, setXrayDock] = useState(false);
  const [showTrajectory, setShowTrajectory] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [measureMode, setMeasureMode] = useState(false);

  const [previewCandidate, setPreviewCandidate] = useState<TimingCandidateInterval | null>(null);
  const [preferSample, setPreferSample] = useState(false);
  const [panel, setPanel] = useState('画布');
  const [seekTime, setCurrentTimeSec] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  // 本地动画视频录制状态（MP4/WebM，适合插入调研材料）
  const viewportCaptureRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<DockVideoRecorder | null>(null);
  const recordFmtRef = useRef<SupportedVideoFormat | null>(null);
  const isRecordingRef = useRef(false);
  const finishTimerRef = useRef<number | null>(null);
  const prevPanelsBeforeRecordRef = useRef<{ left: boolean; right: boolean } | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const frameMetaRef = useRef<VideoFrameMeta>({
    title: '',
    viewLabel: '3D 工程视图',
    phaseLabel: '',
    currentTimeSec: 0,
    totalDurationSec: 1,
    verdictLabel: '待确认',
    verdictTone: 'warn',
    metricsText: '',
  });

  const [freeDebug, setFreeDebug] = useState({
    parkingDistanceMm: scenario.vehicle.parkingDistanceMm ?? 1580,
    lateralOffsetMm: scenario.vehicle.lateralOffsetMm,
    yawDeg: scenario.vehicle.yawDeg,
    deckPitchDeg: scenario.deck.pitchDeg ?? 0,
    lipFlipAngleDeg: scenario.lip.flipAngleDeg ?? 0,
    tailgateLiftOffsetMm: scenario.tailgate.liftOffsetMm ?? 0,
    tailgatePitchDeg: scenario.tailgate.pitchDeg ?? 0,
    doorOpenAngleDeg: getTargetDoorOpenAngleDeg(scenario),
  });

  const syncFreeDebugFromScenario = useCallback((s: DockFitScenario) => {
    setFreeDebug({
      parkingDistanceMm: s.vehicle.parkingDistanceMm ?? 1580,
      lateralOffsetMm: s.vehicle.lateralOffsetMm,
      yawDeg: s.vehicle.yawDeg,
      deckPitchDeg: s.deck.pitchDeg ?? 0,
      lipFlipAngleDeg:
        s.lip.flipAngleDeg ??
        (s.scenarioType !== 'B_tailgate_on_deck' && s.scenarioType !== 'D_plain_dock' ? 0 : -90),
      tailgateLiftOffsetMm: s.tailgate.liftOffsetMm ?? 0,
      tailgatePitchDeg: s.tailgate.pitchDeg ?? 0,
      doorOpenAngleDeg: getTargetDoorOpenAngleDeg(s),
    });
  }, []);

  useEffect(() => {
    if (scenario.id !== initialScenarioIdRef.current) {
      userChangedScenarioRef.current = true;
    }
  }, [scenario.id]);

  useEffect(() => {
    let cancelled = false;
    void listDockFitScenarios({ libraryPath: assetLibraryPath })
      .then((list) => {
        if (cancelled) return;
        setSavedScenarios(list);
        const resumeId = initialResumeRef.current.scenarioId;
        if (
          resumeId &&
          !userChangedScenarioRef.current &&
          !pendingDockFitTransfer
        ) {
          const hit = list.find((item) => item.id === resumeId);
          if (hit) {
            initialScenarioIdRef.current = hit.id;
            setScenario(hit);
            syncFreeDebugFromScenario(hit);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setScenariosLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [assetLibraryPath, pendingDockFitTransfer, syncFreeDebugFromScenario]);

  useEffect(() => {
    if (!scenariosLoaded) return;
    saveDockFitResume({
      scenarioId: scenario.id,
      viewMode,
      workMode,
    });
  }, [scenariosLoaded, scenario.id, viewMode, workMode]);

  useEffect(() => {
    if (!pendingDockFitTransfer) return;
    const payload = pendingDockFitTransfer;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      userChangedScenarioRef.current = true;
      setScenario((prev) => applyDockFitTransfer(prev, payload));
      message.success(compact ? '已导入车端参数' : `已从「${payload.sourceLabel}」单向导入车端参数`);
      setPendingDockFitTransfer(null);
    });
    return () => {
      cancelled = true;
    };
  }, [compact, pendingDockFitTransfer, setPendingDockFitTransfer]);

  const scenarioSignature = useMemo(
    () => JSON.stringify({ ...scenario, name: '', updatedAt: '' }),
    [scenario],
  );

  const activeScenario = useMemo<DockFitScenario>(() => {
    if (!previewCandidate) return scenario;
    const next = cloneScenario(scenario);
    next.vehicle.parkingDistanceMm = previewCandidate.representativeParkingMm;
    next.tailgate.lowerStartMm = previewCandidate.lowerStartMm;
    next.tailgate.lowerEndMm = previewCandidate.lowerEndMm;
    return next;
  }, [scenario, previewCandidate]);

  const evaluation = useMemo(
    () =>
      evaluateDockFit(activeScenario, {
        freeDebugOverrides: workMode === 'free_debug' ? freeDebug : undefined,
      }),
    [activeScenario, workMode, freeDebug],
  );

  const timeline = evaluation.fullProcess.timeline;
  const loading = timeline.segments.find((seg) => seg.id === 'loading');
  const currentTimeSec = seekTime ?? (loading ? (loading.startSec + loading.endSec) / 2 : 0);

  const activePose = useMemo(() => {
    if (workMode === 'free_debug') {
      return evaluatePoseAt(activeScenario, freeDebug, 'loading', 0, true);
    }
    const { segment, overrides } = timeline.sampleAt(currentTimeSec);
    return evaluatePoseAt(activeScenario, overrides, segment.id, currentTimeSec, false);
  }, [workMode, activeScenario, freeDebug, timeline, currentTimeSec]);

  const liveOverlap = useMemo(
    () =>
      workMode === 'playback'
        ? computeOverlapMetrics(activeScenario, activePose)
        : evaluation.finalDocking.overlap,
    [workMode, activeScenario, activePose, evaluation.finalDocking.overlap],
  );

  const activeInterferences = useMemo(() => {
    const parts = buildSceneProxies(activeScenario, activePose);
    const seg = timeline.sampleAt(currentTimeSec).segment;
    const events = checkFrameInterferences(
      activeScenario,
      parts,
      new Set(workMode === 'playback' ? seg.allowedContactPairs : []),
      activePose.tSec,
      activePose.phase,
      workMode === 'playback' ? seg.label : '自由调试',
    );
    const exact =
      workMode === 'playback'
        ? evaluation.fullProcess.allInterferences.filter((ev) => ev.tSec === currentTimeSec)
        : [];
    return (exact.length ? exact : events).map((ev) => locateHit(parts, ev));
  }, [workMode, activeScenario, activePose, timeline, evaluation.fullProcess.allInterferences, currentTimeSec]);

  const selectedHit =
    activeInterferences.find((ev) => Math.abs(ev.ySliceMm - ySliceMm) < 0.5) ?? activeInterferences[0];
  const showSample = preferSample && activePose.phase === 'loading' && !!liveOverlap.clearanceSample;
  const orderedHits = selectedHit
    ? [selectedHit, ...activeInterferences.filter((h) => h !== selectedHit)]
    : [];

  const inspect = (y: number, sample = false) => {
    setPreferSample(sample);
    setPanel('画布');
    setIsPlaying(false);
    setYSliceMm(y);
    setViewMode('side');
  };

  const playhead = useRef(0);
  useEffect(() => {
    if (!isPlaying) playhead.current = currentTimeSec;
  }, [isPlaying, currentTimeSec]);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const firstHit = evaluation.fullProcess.firstInterference;

  const finishRecording = useCallback(async () => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    const prevPanels = prevPanelsBeforeRecordRef.current;
    prevPanelsBeforeRecordRef.current = null;
    if (prevPanels) {
      setLeftCollapsed(prevPanels.left);
      setRightCollapsed(prevPanels.right);
    }
    const recorder = recorderRef.current;
    const fmt = recordFmtRef.current;
    recorderRef.current = null;
    recordFmtRef.current = null;
    isRecordingRef.current = false;
    setIsRecording(false);
    if (!recorder || !fmt) {
      recorder?.dispose();
      return;
    }
    try {
      const blob = await recorder.stop();
      if (!blob || blob.size === 0) {
        message.warning('录制的视频为空，请重试');
        return;
      }
      const fileName = buildVideoFileName(frameMetaRef.current.title || 'dock-fit', viewMode, fmt.ext);
      const isMockBrowser = typeof window !== 'undefined' && '__VPW_MOCK_FS__' in window;
      let saved = false;
      if (isMockBrowser) {
        const url = URL.createObjectURL(blob);
        try {
          const a = document.createElement('a');
          a.href = url;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          saved = true;
        } finally {
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      } else {
        saved = await saveExportedFile({
          data: blob,
          defaultFileName: fileName,
          filterName: '动画视频',
          extensions: [fmt.ext],
        });
      }
      if (saved) {
        message.success(`已保存 1080P 高清动画视频：${fileName}（${(blob.size / 1024 / 1024).toFixed(2)} MB）`);
      } else {
        message.info('已取消保存视频');
      }
    } catch {
      message.error('保存动画视频失败，请重试');
    }
  }, [viewMode]);

  useEffect(() => {
    const segLabel = timeline.sampleAt(currentTimeSec).segment.label;
    const vStatus = evaluation.finalDocking.status;
    const verdictLabel =
      evaluation.overallVerdict === 'fail'
        ? '不通过'
        : vStatus === 'pass'
          ? '最终搭接通过'
          : '待确认';
    const verdictTone: VideoFrameMeta['verdictTone'] =
      evaluation.overallVerdict === 'fail'
        ? 'fail'
        : vStatus === 'pass'
          ? 'pass'
          : 'warn';
    const dockH = Math.round(activeScenario.bay.dockHeightMm ?? 1100);
    const floorH = Math.round(activeScenario.vehicle.cargoFloorHeightMm ?? 1010);
    const overlapMm = Math.round(liveOverlap.longitudinalOverlapMm);
    const slopePct = evaluation.finalDocking.passability.maxAbsSlopePct;
    frameMetaRef.current = {
      title: activeScenario.name,
      viewLabel: viewMode === '3d' ? '3D 工程视图' : viewMode === 'side' ? '2D 侧视剖面' : '2D 俯视投影',
      phaseLabel: segLabel,
      currentTimeSec,
      totalDurationSec: timeline.totalDurationSec,
      verdictLabel,
      verdictTone,
      metricsText: `月台 ${dockH} · 货台 ${floorH} · 搭接 ${overlapMm} mm · 坡度 ${slopePct}%`,
    };
  }, [activeScenario, currentTimeSec, evaluation, liveOverlap.longitudinalOverlapMm, timeline, viewMode]);

  useEffect(() => {
    if (!isRecording) return;
    let rafId = 0;
    const recorder = recorderRef.current;
    if (!recorder) return;
    const deadline = performance.now() + 5000;
    let lastCap = 0;
    const pump = (now: number) => {
      if (now - lastCap >= 32) {
        lastCap = now;
        const container = viewportCaptureRef.current;
        const source =
          viewMode === '3d'
            ? container?.querySelector('canvas') ?? null
            : container?.querySelector<SVGSVGElement>('svg[data-dock-scene]') ?? null;
        if (recordFmtRef.current) {
          recorder.captureFrame(source, frameMetaRef.current);
        } else {
          try {
            const fmt = recorder.start(source, frameMetaRef.current);
            if (fmt) {
              recordFmtRef.current = fmt;
              setIsPlaying(true);
              message.info(`开始录制 1080P 高清动画（${fmt.ext.toUpperCase()}），播放结束后将自动保存…`);
            } else if (now >= deadline) {
              throw new Error('等待场景超时');
            }
          } catch {
            void finishRecording();
            message.error('启动视频录制失败，请重试');
            return;
          }
        }
      }
      rafId = requestAnimationFrame(pump);
    };
    // 先留一帧让侧栏收起后的 ResizeObserver 更新 SVG 视口和 3D 画布尺寸。
    rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(pump);
    });
    return () => cancelAnimationFrame(rafId);
  }, [isRecording, viewMode, finishRecording]);

  useEffect(() => {
    return () => {
      if (finishTimerRef.current !== null) {
        window.clearTimeout(finishTimerRef.current);
        finishTimerRef.current = null;
      }
      prevPanelsBeforeRecordRef.current = null;
      isRecordingRef.current = false;
      recorderRef.current?.dispose();
      recorderRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isPlaying || workMode !== 'playback' || !active) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastFrameRef.current = null;
      return;
    }
    const tick = (now: number) => {
      const prevNow = lastFrameRef.current ?? now;
      lastFrameRef.current = now;
      const dt = Math.min(0.1, (now - prevNow) / 1000) * playbackSpeed;
      const nextT = playhead.current + dt;
      if (!isRecordingRef.current && firstHit && playhead.current < firstHit.tSec && nextT >= firstHit.tSec) {
        setCurrentTimeSec(firstHit.tSec);
        setIsPlaying(false);
        setYSliceMm(firstHit.ySliceMm);
        message.warning(`在${firstHit.phaseLabel}检出首次干涉，已自动暂停`);
        return;
      }
      if (nextT >= timeline.totalDurationSec) {
        playhead.current = timeline.totalDurationSec;
        setCurrentTimeSec(timeline.totalDurationSec);
        setIsPlaying(false);
        if (isRecordingRef.current && finishTimerRef.current === null) {
          finishTimerRef.current = window.setTimeout(() => {
            void finishRecording();
          }, 550);
        }
        return;
      }
      playhead.current = nextT;
      setCurrentTimeSec(nextT);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastFrameRef.current = null;
    };
  }, [isPlaying, workMode, active, playbackSpeed, timeline.totalDurationSec, firstHit, finishRecording]);

  const handleToggleRecord = () => {
    if (isRecordingRef.current) {
      setIsPlaying(false);
      void finishRecording();
      return;
    }
    const fmt = pickSupportedVideoMime();
    if (!fmt) {
      message.error('当前环境不支持本地视频录制');
      return;
    }
    prevPanelsBeforeRecordRef.current = { left: leftCollapsed, right: rightCollapsed };
    setLeftCollapsed(true);
    setRightCollapsed(true);
    setWorkMode('playback');
    setPanel('画布');
    setPreferSample(false);
    playhead.current = 0;
    setCurrentTimeSec(0);
    setIsPlaying(false);
    try {
      recorderRef.current = new DockVideoRecorder();
      isRecordingRef.current = true;
      setIsRecording(true);
    } catch {
      void finishRecording();
      message.error('启动视频录制失败，请重试');
    }
  };

  const handleSelectScenario = (target: DockFitScenario) => {
    const cloned = cloneScenario(target);
    setPreferSample(false);
    setPreviewCandidate(null);
    setScenario(cloned);
    syncFreeDebugFromScenario(cloned);
    setIsPlaying(false);
    setCurrentTimeSec(null);
    setYSliceMm(0);
    if (cloned.scenarioType !== 'C_slot') setRightTab('verdict');
  };

  const handleApplyCandidate = (candidate: TimingCandidateInterval) => {
    setScenario((prev) => ({
      ...prev,
      vehicle: { ...prev.vehicle, parkingDistanceMm: candidate.representativeParkingMm },
      tailgate: {
        ...prev.tailgate,
        lowerStartMm: candidate.lowerStartMm,
        lowerEndMm: candidate.lowerEndMm,
      },
    }));
    setPreviewCandidate(null);
    setCurrentTimeSec(null);
    setIsPlaying(false);
    message.success(`已应用 S=${candidate.lowerStartMm} / E=${candidate.lowerEndMm} / P=${candidate.representativeParkingMm} mm`);
  };

  const handleSaveScenario = async () => {
    let syncOutcome: RemoteLabSyncOutcome | null = null;
    try {
      const saved = await saveDockFitScenario(
        { ...scenario, id: scenario.id.startsWith('preset-') ? `dock-${Date.now()}` : scenario.id },
        {
          libraryPath: assetLibraryPath,
          onSyncOutcome: (outcome) => {
            syncOutcome = outcome;
          },
        },
      );
      setScenario(saved);
      setSavedScenarios(await listDockFitScenarios({ libraryPath: assetLibraryPath }));
      if (syncOutcome === 'synced') {
        message.success(`已保存并同步到桌面端「${saved.name}」`);
      } else if (syncOutcome === 'disabled_local') {
        message.warning(`已暂存本机浏览器「${saved.name}」（桌面端未开启远程保存）`);
      } else if (syncOutcome === 'offline_local') {
        message.warning(`已暂存本机浏览器「${saved.name}」（桌面端暂未在线）`);
      } else {
        message.success(`已保存场景「${saved.name}」`);
      }
    } catch (err) {
      if (err instanceof RemoteLabConflictError) {
        Modal.confirm({
          title: '桌面端已更新该场景',
          content: `${err.message}。为避免静默覆盖桌面端修改，是否另存为新副本？`,
          okText: '另存为副本',
          cancelText: '取消',
          onOk: async () => {
            const copy = await saveDockFitScenario(
              { ...scenario, id: `dock-${Date.now()}`, name: `${scenario.name}（远程副本）` },
              { libraryPath: assetLibraryPath },
            );
            setScenario(copy);
            setSavedScenarios(await listDockFitScenarios({ libraryPath: assetLibraryPath }));
            message.success(`已另存为副本「${copy.name}」`);
          },
        });
        return;
      }
      message.error('保存场景失败，请检查目录权限');
    }
  };

  const handleDeleteSaved = async (id: string) => {
    let syncOutcome: RemoteLabSyncOutcome | null = null;
    await deleteDockFitScenario(id, {
      libraryPath: assetLibraryPath,
      onSyncOutcome: (outcome) => {
        syncOutcome = outcome;
      },
    });
    setSavedScenarios(await listDockFitScenarios({ libraryPath: assetLibraryPath }));
    if (scenario.id === id) handleSelectScenario(createPassingDemoAPreset());
    if (syncOutcome === 'synced') {
      message.success('已删除并移入桌面端回收站');
    } else if (syncOutcome === 'disabled_local') {
      message.warning('仅从本机缓存移除（桌面端未开启远程保存）');
    } else {
      message.success('已删除场景');
    }
  };

  const handleImportFromDesigner = () => {
    if (!latestDockFitSnapshot) return;
    setScenario((prev) => applyDockFitTransfer(prev, latestDockFitSnapshot));
    message.success(`已从「${latestDockFitSnapshot.sourceLabel}」单向导入车端参数`);
  };

  const handleImportAsset = (extracted: ExtractedDockAsset) => {
    setScenario((prev) => applyExtractedDockAsset(prev, extracted));
    message.success(`已从「${extracted.sourceLabel}」单向导入`);
  };

  const handleJumpToInterference = (ev: InterferenceEvent) => {
    setWorkMode('playback');
    setIsPlaying(false);
    setCurrentTimeSec(ev.tSec);
    const { segment, overrides } = timeline.sampleAt(ev.tSec);
    const frame = evaluatePoseAt(activeScenario, overrides, segment.id, ev.tSec, false);
    inspect(locateHit(buildSceneProxies(activeScenario, frame), ev).ySliceMm);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${scenario.id}.dock-fit.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopySummary = async () => {
    const text = [
      `月台适配仿真评估：${scenario.name}`,
      `综合结论：${evaluation.overallHeadline}`,
      `纵向搭接：${evaluation.finalDocking.overlap.longitudinalOverlapMm} mm | 最窄通行宽：${evaluation.finalDocking.overlap.narrowestPassWidthMm} mm`,
      `竖向净距：${evaluation.finalDocking.overlap.verticalGapMm} mm | 接缝台阶：${evaluation.finalDocking.overlap.stepHeightMm} mm`,
      `最大坡度：${evaluation.finalDocking.passability.maxAbsSlopePct}% | 最大凸折角：${evaluation.finalDocking.passability.maxConvexCrestDeg}°`,
      `说明：含 ${evaluation.estimatedFieldsCount} 项估算 / ${evaluation.unknownFieldsCount} 项未知，仅供方案比较。`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      message.success('已复制评估摘要');
    } catch {
      message.warning('剪贴板不可用');
    }
  };

  const handleSelect3DPart = (category: ConvexPolyhedron['category']) => {
    const group = PART_TO_GROUP[category];
    if (!group) return;
    setLeftCollapsed(false);
    groupSeqRef.current += 1;
    setActiveGroupSignal({ group, seq: groupSeqRef.current });
  };

  const sheetSource = workMode === 'free_debug' ? debugSheet(scenario, freeDebug) : scenario;
  const isSlotMode = scenario.scenarioType === 'C_slot';

  return (
    <div
      ref={rootRef}
      data-compact={compact}
      data-pane={panel}
      className="dock-workspace h-full min-h-0 flex flex-col surface-container text-1 rounded-lg border border-default overflow-hidden"
      style={paneHeight ? { height: paneHeight } : undefined}
    >
      <DockTopBar
        compact={compact}
        scenario={scenario}
        savedScenarios={savedScenarios}
        hasDesignerSnapshot={Boolean(latestDockFitSnapshot)}
        leftCollapsed={leftCollapsed}
        rightCollapsed={rightCollapsed}
        onToggleLeft={() => { setPanel('画布'); setLeftCollapsed((c) => !c); }}
        onToggleRight={() => { setPanel('画布'); setRightCollapsed((c) => !c); }}
        onBridge={(mode) => {
          const next = withBridge(scenario, mode);
          setFocusedFieldKey(null);
          setScenario(next);
          setPreviewCandidate(null);
          if (mode !== 'C_slot') setRightTab('verdict');
          setFreeDebug((prev) => ({
            ...prev,
            lipFlipAngleDeg:
              next.lip.flipAngleDeg ??
              (mode !== 'B_tailgate_on_deck' && mode !== 'D_plain_dock' ? 0 : -90),
          }));
          setCurrentTimeSec(null);
          setIsPlaying(false);
          setPreferSample(false);
          setYSliceMm(0);
          setPanel('画布');
        }}
        onSelectScenario={handleSelectScenario}
        onDeleteSavedScenario={handleDeleteSaved}
        onImportFromDesigner={handleImportFromDesigner}
        onOpenAssetImport={() => setShowAssetModal(true)}
        onCopySheet={async () => {
          const sheet = formatSheet(sheetSource);
          try {
            await navigator.clipboard.writeText(sheet);
            message.success('已复制参数和测量说明');
          } catch {
            setPasteModal({ open: true, initialText: sheet });
            message.info('请在文本框中全选复制');
          }
        }}
        onOpenPasteSheet={() => setPasteModal({ open: true, initialText: '' })}
        onSaveScenario={handleSaveScenario}
        onExportJson={handleExportJson}
        onCopySummary={handleCopySummary}
        isRecording={isRecording}
        onRecordVideo={handleToggleRecord}
      />

      <div className="dock-tabs">
        <Segmented size="small" aria-label="月台工作区" options={['参数', '画布', '判定']} value={panel} onChange={(next) => {
          if (next === '参数') setLeftCollapsed(false);
          if (next === '判定') setRightCollapsed(false);
          setPanel(next);
        }} />
      </div>

      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {!leftCollapsed && (
          <div className={`dock-pane ${panel === '参数' ? 'open' : ''}`}>
            <ParameterSidebar
              evaluation={evaluation}
              scenario={scenario}
              focusedFieldKey={focusedFieldKey}
              activeGroupSignal={activeGroupSignal}
              onFocusField={setFocusedFieldKey}
              onChange={(update) => {
                const next = update(scenario);
                setScenario(next);
                setIsPlaying(false);
                if (workMode === 'free_debug') {
                  setFreeDebug((prev) => ({
                    ...prev,
                    ...(next.lip.flipAngleDeg !== scenario.lip.flipAngleDeg ? { lipFlipAngleDeg: next.lip.flipAngleDeg ?? 0 } : {}),
                    ...(next.deck.pitchDeg !== scenario.deck.pitchDeg ? { deckPitchDeg: next.deck.pitchDeg ?? 0 } : {}),
                    ...(next.vehicle.parkingDistanceMm !== scenario.vehicle.parkingDistanceMm ? { parkingDistanceMm: next.vehicle.parkingDistanceMm ?? 0 } : {}),
                    ...(next.tailgate.liftOffsetMm !== scenario.tailgate.liftOffsetMm ? { tailgateLiftOffsetMm: next.tailgate.liftOffsetMm ?? 0 } : {}),
                    ...(next.tailgate.pitchDeg !== scenario.tailgate.pitchDeg ? { tailgatePitchDeg: next.tailgate.pitchDeg ?? 0 } : {}),
                  }));
                }
              }}
            />
          </div>
        )}

        <div className={`flex flex-col flex-1 min-w-0 min-h-0 relative overflow-hidden dock-${viewMode}`}>
          <div
            ref={viewportCaptureRef}
            className="flex-1 min-h-0 relative"
            onPointerDown={() => setFocusedFieldKey(null)}
          >
            <DockViewTools
              view={viewMode}
              onView={(v) => { setViewMode(v); setPanel('画布'); }}
              xray={xrayDock}
              onXray={setXrayDock}
              trajectory={showTrajectory}
              onTrajectory={setShowTrajectory}
              dimensions={showDimensions}
              onDimensions={setShowDimensions}
              measuring={measureMode}
              onMeasure={setMeasureMode}
            />

            {/* V1.5 预览浮条（底部居中，避开右侧机位栏与左下角图例） */}
            {previewCandidate && (
              <div
                className="absolute bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-2 px-2.5 py-1 rounded-md border border-brand"
                style={{ background: 'var(--surface-elevated)', zIndex: 'var(--z-sticky)', fontSize: 'var(--fs-caption)' }}
              >
                <span className="text-1 font-mono tabular-nums whitespace-nowrap">
                  预览 S={previewCandidate.lowerStartMm} · E={previewCandidate.lowerEndMm} · P={previewCandidate.representativeParkingMm}
                </span>
                <Button size="small" type="primary" onClick={() => handleApplyCandidate(previewCandidate)}>
                  应用
                </Button>
                <Button size="small" onClick={() => setPreviewCandidate(null)}>
                  取消
                </Button>
              </div>
            )}

            {viewMode === 'side' && (
              <SideSectionView
                scenario={activeScenario}
                pose={activePose}
                overlap={liveOverlap}
                firstInterference={evaluation.fullProcess.firstInterference}
                activeInterferences={orderedHits}
                focusedFieldKey={focusedFieldKey}
                ySliceMm={ySliceMm}
                onChangeYSlice={setYSliceMm}
              />
            )}

            {viewMode === 'top' && (
              <TopProjectionView
                scenario={activeScenario}
                pose={activePose}
                overlap={liveOverlap}
                activeInterferences={orderedHits}
                ySliceMm={ySliceMm}
                onChangeYSlice={setYSliceMm}
              />
            )}

            {viewMode === '3d' && (
              <Suspense
                fallback={
                  <div className="w-full h-full flex items-center justify-center text-3">
                    正在加载 3D 工程视图…
                  </div>
                }
              >
                <DockScene3D
                  scenario={activeScenario}
                  pose={activePose}
                  timeline={timeline}
                  overlap={liveOverlap}
                  passability={evaluation.finalDocking.passability}
                  activeInterferences={orderedHits}
                  focusedFieldKey={focusedFieldKey}
                  ySliceMm={ySliceMm}
                  showSlicePlane={false}
                  xrayDock={xrayDock}
                  showTrajectory={showTrajectory}
                  showDimensions={showDimensions}
                  measureMode={measureMode}
                  recording={isRecording}
                  onExitMeasureMode={() => setMeasureMode(false)}
                  onSelectPart={handleSelect3DPart}
                />
              </Suspense>
            )}
          </div>

          {viewMode !== 'top' &&
            !isPlaying && !isRecording &&
            (selectedHit ||
              (activePose.phase === 'loading' &&
                liveOverlap.isProjectedOverlapping &&
                liveOverlap.clearanceSample)) && (
              <div className="dock-joint shrink-0">
                <JointDetail
                  scenario={activeScenario}
                  pose={activePose}
                  overlap={liveOverlap}
                  hit={showSample ? undefined : selectedHit}
                  onInspect={viewMode === 'side' ? undefined : (y) => inspect(y, showSample)}
                  onToggle={
                    selectedHit &&
                    activePose.phase === 'loading' &&
                    liveOverlap.clearanceSample &&
                    liveOverlap.isProjectedOverlapping
                      ? () => {
                          setPreferSample(!showSample);
                          setYSliceMm(showSample ? selectedHit.ySliceMm : liveOverlap.clearanceSample!.upper[1]);
                        }
                      : undefined
                  }
                />
              </div>
            )}
        </div>

        {/* 右栏：支持一键折叠 + C 模式下内嵌切换「当前判定 | 反算时机」，完全不遮挡画布 */}
        {!rightCollapsed && (
          <div className={`dock-pane right ${panel === '判定' ? 'open' : ''}`}>
            <div className="w-[308px] shrink-0 flex flex-col min-h-0 border-l border-default" style={{ background: 'var(--surface-2)' }}>
              {isSlotMode && (
                <div className="px-2.5 py-1.5 border-b border-default shrink-0">
                  <Segmented
                    block
                    size="small"
                    value={rightTab}
                    onChange={(v) => setRightTab(v as 'verdict' | 'timing')}
                    options={[
                      { label: '当前判定', value: 'verdict' },
                      { label: '反算时机 (V1.5)', value: 'timing' },
                    ]}
                  />
                </div>
              )}

              {rightTab === 'timing' && isSlotMode ? (
                <TimingSearchDrawer
                  inline
                  scenario={scenario}
                  scenarioSignature={scenarioSignature}
                  activePreviewId={previewCandidate?.id ?? null}
                  onPreview={(cand) => {
                    setWorkMode('playback');
                    setIsPlaying(false);
                    setCurrentTimeSec(null);
                    setPreviewCandidate(cand);
                    setPanel('画布');
                  }}
                  onApply={handleApplyCandidate}
                  onJumpToInterference={(ev) => {
                    setPreviewCandidate(null);
                    handleJumpToInterference(ev);
                  }}
                />
              ) : (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <VerdictPanel
                    limits={
                      <LimitsPanel
                        scenario={activeScenario}
                        evaluation={evaluation}
                        pose={activePose}
                        pause={() => setIsPlaying(false)}
                        onOpenTimingSearch={() => {
                          setRightTab('timing');
                          setRightCollapsed(false);
                        }}
                      />
                    }
                    onInspect={() => {
                      setCurrentTimeSec(null);
                      inspect(evaluation.finalDocking.overlap.clearanceSample?.upper[1] ?? 0, true);
                    }}
                    evaluation={evaluation}
                    onJumpToInterference={handleJumpToInterference}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <TimelineBar
        compact={compact}
        scenarioType={scenario.scenarioType}
        strategy={scenario.strategy}
        gate={scenario.tailgate}
        rearDoorType={scenario.vehicle.rearDoorType}
        onJump={handleJumpToInterference}
        workMode={workMode}
        timeline={timeline}
        currentTimeSec={currentTimeSec}
        isPlaying={isPlaying}
        playbackSpeed={playbackSpeed}
        allInterferences={evaluation.fullProcess.allInterferences}
        freeDebug={freeDebug}
        limitViolations={activePose.limitViolations}
        onChangeWorkMode={(m) => {
          setWorkMode(m);
          setIsPlaying(false);
          if (m === 'free_debug') syncFreeDebugFromScenario(scenario);
        }}
        onChangeStrategy={(strategy: ParkingStrategy) => {
          setScenario((prev) => ({ ...prev, strategy }));
          setIsPlaying(false);
          setCurrentTimeSec(null);
        }}
        onTogglePlay={() => {
          setPanel('画布');
          setPreferSample(false);
          if (seekTime === null || currentTimeSec >= timeline.totalDurationSec) {
            playhead.current = 0;
            setCurrentTimeSec(0);
          }
          setIsPlaying((p) => !p);
        }}
        onReplay={() => {
          playhead.current = 0;
          setPanel('画布');
          setPreferSample(false);
          setCurrentTimeSec(0);
          setIsPlaying(true);
        }}
        onSeek={(t) => {
          setIsPlaying(false);
          setPreferSample(false);
          setCurrentTimeSec(t);
        }}
        onChangeSpeed={setPlaybackSpeed}
        onChangeFreeDebug={(patch: Partial<FreeDebugOverrides>) =>
          setFreeDebug((prev) => ({ ...prev, ...patch }))
        }
        isRecording={isRecording}
        onToggleRecord={handleToggleRecord}
      />

      <ParameterPasteModal
        scenario={sheetSource}
        open={pasteModal.open}
        initialText={pasteModal.initialText}
        onClose={() => setPasteModal({ open: false, initialText: '' })}
        onApply={handleSelectScenario}
      />

      <ImportAssetDockModal
        open={showAssetModal}
        onClose={() => setShowAssetModal(false)}
        onImport={handleImportAsset}
      />
    </div>
  );
};

export default DockFitLab;
