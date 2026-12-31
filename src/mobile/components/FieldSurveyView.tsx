import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assignMediaBatchToSubject,
  attachRecordingAnchors,
  buildNavSequence,
  buildUnifiedTimeline,
  calibrateRecordingToPhoto,
  promoteMediaToAnchorView,
  reorderTimelineMedia,
  splitSubjectAtTimelineIndex,
  suggestTimelineBreaks,
  updatePinMeta,
  type RecordingMark,
  type RecordingTrackMeta,
  type SurveyFindingTag,
  type SurveyManifestV1,
  type SurveyPin,
  type SurveySubject,
} from '../../utils/fieldSurvey';
import {
  deleteMediaBlob,
  getOrCreateThumbnailObjectUrl,
  purgeProjectMediaCache,
  saveMediaBlob,
} from '../survey/mediaVault';
import { importSurveyZipPackage } from '../survey/packageImporter';
import {
  createEmptySurveyProject,
  createId,
  hydrateSurveyManifestsFromIdb,
  loadCacheClearedProjectIds,
  loadSurveyManifests,
  markProjectCacheCleared,
  removeSurveyManifest,
  upsertSurveyManifest,
} from '../survey/surveyStore';
import { useScrollRestore } from '../hooks/useScrollRestore';
import { loadSessionSnapshot, patchSurveySession } from '../sessionContinuity';
import { useFieldRecorder, type FieldRecorderStatus, type FinalizedDirectRecording } from '../survey/useFieldRecorder';
import { useSurveyExport } from '../survey/useSurveyExport';
import { useSurveyImport } from '../survey/useSurveyImport';
import { useSurveyMediaCapture } from '../survey/useSurveyMediaCapture';
import { useWideLayout } from '../survey/useWideLayout';
import SurveyAnnotatorModal from './SurveyAnnotatorModal';
import SurveyCaptureMenu from './SurveyCaptureMenu';
import SurveyLiveRecorderBar from './SurveyLiveRecorderBar';
import SurveyProjectList from './SurveyProjectList';
import SurveyQuickInspector from './SurveyQuickInspector';
import SurveyTimelineTab from './SurveyTimelineTab';
import SurveySubjectsTab from './SurveySubjectsTab';
import SurveyExportTab from './SurveyExportTab';
import { IconChevronLeft } from './Icons';

interface FieldSurveyViewProps {
  onRecorderStatus?: (status: FieldRecorderStatus) => void;
  switcherTrigger?: React.ReactNode;
  onSendSubjectToDockFit?: (project: SurveyManifestV1, subject: SurveySubject) => void;
  onNotify: (msg: string) => void;
}

type DetailTab = 'timeline' | 'subjects' | 'export';

const FieldSurveyView: React.FC<FieldSurveyViewProps> = ({
  onRecorderStatus,
  switcherTrigger,
  onSendSubjectToDockFit,
  onNotify,
}) => {
  const [initialSession] = useState(() => loadSessionSnapshot().survey);
  const [projects, setProjects] = useState<SurveyManifestV1[]>(() => loadSurveyManifests());
  const [cacheClearedIds, setCacheClearedIds] = useState<Set<string>>(() => loadCacheClearedProjectIds());
  const [activeId, setActiveId] = useState<string | null>(initialSession.activeProjectId);
  const [detailTab, setDetailTab] = useState<DetailTab>(initialSession.detailTab);

  const [thumbState, setThumbState] = useState<{ projectId: string | null; map: Record<string, string> }>({
    projectId: null,
    map: {},
  });
  const thumbs = thumbState.projectId === activeId ? thumbState.map : {};
  const [importingPackageStatus, setImportingPackageStatus] = useState<string | null>(null);
  const [editingMediaId, setEditingMediaId] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const isWideLayout = useWideLayout();
  const [captureOpen, setCaptureOpen] = useState(false);
  const [matrix, setMatrix] = useState(initialSession.matrix);

  useEffect(() => {
    patchSurveySession({
      activeProjectId: activeId,
      detailTab,
      matrix,
    });
  }, [activeId, detailTab, matrix]);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  // 记录已处理/失败的缩略图 ID，彻底避免 useEffect 自取消循环与坏图无限重试
  const processedThumbIdsRef = useRef<Set<string>>(new Set());
  // 跟踪当前项目已创建的缩略图 ObjectURL，切项目或卸载时统一释放
  const thumbUrlsRef = useRef<{ projectId: string | null; urls: string[] }>({
    projectId: null,
    urls: [],
  });

  useEffect(() => {
    const holder = thumbUrlsRef.current;
    return () => {
      for (const u of holder.urls) URL.revokeObjectURL(u);
      holder.urls = [];
      holder.projectId = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void hydrateSurveyManifestsFromIdb().then((merged) => {
      if (alive && merged.length > 0) {
        setProjects(merged);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeId) ?? null,
    [projects, activeId],
  );
  const surveyScrollRef = useScrollRestore<HTMLElement>(
    activeId ? `survey:${activeId}:${detailTab}` : null,
    { ready: Boolean(activeProject) },
  );

  // 大图弹窗上下滑切换的导航序列：与时间轴同序（orderIndex → capturedAtMs），
  // 废片被过滤但当前打开的那条保留，时间不可信的条目排在最后（见 buildNavSequence）。
  const annotatorNavItems = useMemo(
    () =>
      activeProject
        ? buildNavSequence(Object.values(activeProject.media), editingMediaId)
        : [],
    [activeProject, editingMediaId],
  );

  const {
    estimatedBytes,
    lightPack,
    buildProgress,
    stagedPkg,
    clearStagedPkg,
    toggleLightPack,
    buildPackage,
    shareStagedPackage,
  } = useSurveyExport({
    activeProject,
    enabled: detailTab === 'export',
    onManifestsUpdated: setProjects,
    onNotify,
  });

  const commitProject = useCallback(
    (updated: SurveyManifestV1) => {
      const res = upsertSurveyManifest(updated);
      setProjects(res.list);
      clearStagedPkg();
      if (!res.ok && res.error) {
        onNotify(res.error);
      }
    },
    [clearStagedPkg, onNotify],
  );

  // 增量读取/生成并持久化缓存 360px 缩略图 ObjectURL（并发 3 路 + 批量合并刷新，减少重渲染与内存占用）
  useEffect(() => {
    if (!activeProject) {
      if (thumbUrlsRef.current.urls.length > 0) {
        for (const u of thumbUrlsRef.current.urls) URL.revokeObjectURL(u);
        thumbUrlsRef.current = { projectId: null, urls: [] };
      }
      return;
    }
    let cancelled = false;
    const projectId = activeProject.id;
    if (thumbUrlsRef.current.projectId !== projectId) {
      for (const u of thumbUrlsRef.current.urls) URL.revokeObjectURL(u);
      thumbUrlsRef.current = { projectId, urls: [] };
      processedThumbIdsRef.current.clear();
    }
    const pendingItems = Object.values(activeProject.media)
      .filter((m) => m.kind !== 'audio' && !processedThumbIdsRef.current.has(`${projectId}:${m.id}`))
      .map((m) => ({ id: m.id, isVideo: m.kind === 'video' }));
    if (pendingItems.length === 0) return;

    let cursor = 0;
    let pendingBatch: Record<string, string> = {};
    let pendingBatchCount = 0;
    let flushTimer: number | null = null;

    const flushBatch = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (pendingBatchCount === 0 || cancelled) return;
      const chunk = pendingBatch;
      pendingBatch = {};
      pendingBatchCount = 0;
      setThumbState((prev) => {
        const base = prev.projectId === projectId ? prev.map : {};
        return { projectId, map: { ...base, ...chunk } };
      });
    };

    const scheduleFlush = () => {
      if (pendingBatchCount >= 4) {
        flushBatch();
      } else if (flushTimer === null) {
        flushTimer = window.setTimeout(flushBatch, 100);
      }
    };

    const concurrency = Math.min(3, pendingItems.length);
    void (async () => {
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (!cancelled && cursor < pendingItems.length) {
            const item = pendingItems[cursor++];
            const objectUrl = await getOrCreateThumbnailObjectUrl(projectId, item.id, item.isVideo);
            if (cancelled) {
              if (objectUrl) URL.revokeObjectURL(objectUrl);
              return;
            }
            processedThumbIdsRef.current.add(`${projectId}:${item.id}`);
            if (objectUrl) {
              thumbUrlsRef.current.urls.push(objectUrl);
              pendingBatch[item.id] = objectUrl;
              pendingBatchCount++;
              scheduleFlush();
            }
          }
        }),
      );
      flushBatch();
    })();

    return () => {
      cancelled = true;
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
    };
  }, [activeProject]);

  const handleCacheRestored = useCallback((projectId: string) => {
    setCacheClearedIds(markProjectCacheCleared(projectId, false));
  }, []);

  const { importingStatus, importMediaFiles, importRecordings } = useSurveyImport({
    activeProject,
    commitProject,
    onCacheRestored: handleCacheRestored,
    onNotify,
  });

  const handleCreateProject = (title: string, location: string) => {
    const proj = createEmptySurveyProject(title, location);
    const res = upsertSurveyManifest(proj);
    setProjects(res.list);
    setActiveId(proj.id);
    setDetailTab('timeline');
    onNotify(res.ok ? '已新建离线调研项目' : (res.error ?? '保存异常'));
  };

  const handleImportPackage = useCallback(
    async (file: File) => {
      setImportingPackageStatus('正在校验并读取调研包…');
      try {
        const res = await importSurveyZipPackage(file, projects, (stage, pct) => {
          setImportingPackageStatus(`${stage}（${pct}%）`);
        });
        const refreshed = loadSurveyManifests();
        setProjects(refreshed.some((p) => p.id === res.manifest.id) ? refreshed : [res.manifest, ...projects]);
        setCacheClearedIds(markProjectCacheCleared(res.manifest.id, false));
        setActiveId(res.manifest.id);
        setDetailTab('timeline');
        clearStagedPkg();
        const conflictNote = res.renamedFromConflict ? '（已自动另存防覆盖）' : '';
        const missNote = res.missingMediaCount > 0 ? `，缺失 ${res.missingMediaCount} 项（可能为轻包）` : '';
        onNotify(
          `已恢复「${res.manifest.title}」${conflictNote}：${res.restoredMediaCount} 素材 / ${res.restoredRecordingCount} 录音${missNote}`,
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '导入调研包失败');
      } finally {
        setImportingPackageStatus(null);
      }
    },
    [projects, clearStagedPkg, onNotify],
  );

  const handlePurgeCache = async (projectId: string) => {
    await purgeProjectMediaCache(projectId);
    setCacheClearedIds(markProjectCacheCleared(projectId, true));
    onNotify('已释放本机媒体缓存');
  };

  const handleDeleteProject = async (projectId: string) => {
    await purgeProjectMediaCache(projectId);
    setCacheClearedIds(markProjectCacheCleared(projectId, false));
    const res = removeSurveyManifest(projectId);
    setProjects(res.list);
    if (activeId === projectId) setActiveId(null);
    onNotify('已删除调研项目');
  };

  const handleSplitFromIndex = (orderedIds: string[], startIdx: number) => {
    if (!activeProject) return;
    const res = splitSubjectAtTimelineIndex(activeProject, orderedIds, startIdx, createId);
    if (res.createdSubjectIds.length === 0) return;
    commitProject(res.manifest);
    onNotify(`已切出 ${res.createdSubjectIds.length} 个新分组`);
  };

  const handleAddSubject = (name: string, conditionTag: string, checklistTemplateId?: string) => {
    if (!activeProject) return;
    const nextOrder = activeProject.subjects.length + 1;
    const newSub: SurveySubject = {
      id: createId('sub'),
      order: nextOrder,
      name,
      conditionTag: conditionTag || undefined,
      checklistTemplateId,
      anchorViews: [],
      looseMediaIds: [],
    };
    commitProject({ ...activeProject, subjects: [...activeProject.subjects, newSub] });
    onNotify(`已创建对象「${name}」`);
  };

  const handleUpdateSubject = (
    subjectId: string,
    patch: { name?: string; conditionTag?: string; checklistTemplateId?: string },
  ) => {
    if (!activeProject) return;
    const nextSubjects = activeProject.subjects.map((s) =>
      s.id === subjectId ? { ...s, ...patch } : s,
    );
    commitProject({ ...activeProject, subjects: nextSubjects });
  };

  const handleAssignBatch = (mediaIds: string[], subjectId: string | undefined, pinId?: string) => {
    if (!activeProject) return;
    commitProject(assignMediaBatchToSubject(activeProject, mediaIds, subjectId, pinId));
    onNotify(`已移动 ${mediaIds.length} 条素材`);
  };

  const handleBatchExclude = (mediaIds: string[], excluded: boolean) => {
    if (!activeProject) return;
    const nextMedia = { ...activeProject.media };
    for (const id of mediaIds) {
      if (nextMedia[id]) nextMedia[id] = { ...nextMedia[id], excluded };
    }
    commitProject({ ...activeProject, media: nextMedia });
    onNotify(excluded ? `已标记 ${mediaIds.length} 条废片` : `已恢复 ${mediaIds.length} 条素材`);
  };

  const handleSetAsAnchorView = (mediaId: string, subjectId: string) => {
    if (!activeProject) return;
    commitProject(promoteMediaToAnchorView(activeProject, mediaId, subjectId, undefined, () => createId('view')));
    onNotify('已设为全景基准图，可直接在图上点击打图钉');
  };

  const handleAddPin = (anchorViewId: string, pin: SurveyPin) => {
    if (!activeProject) return;
    const nextSubjects = activeProject.subjects.map((s) => ({
      ...s,
      anchorViews: s.anchorViews.map((v) =>
        v.id === anchorViewId ? { ...v, pins: [...v.pins, pin] } : v,
      ),
    }));
    commitProject({ ...activeProject, subjects: nextSubjects });
  };

  const handleUpdatePin = (
    anchorViewId: string,
    pinId: string,
    patch: { title?: string; note?: string; tags?: SurveyFindingTag[]; xNorm?: number; yNorm?: number },
  ) => {
    if (!activeProject) return;
    commitProject(updatePinMeta(activeProject, anchorViewId, pinId, patch));
  };

  const handleDeletePin = (anchorViewId: string, pinId: string) => {
    if (!activeProject) return;
    const nextMedia = { ...activeProject.media };
    const nextSubjects = activeProject.subjects.map((s) => ({
      ...s,
      anchorViews: s.anchorViews.map((v) => {
        if (v.id !== anchorViewId) return v;
        const target = v.pins.find((p) => p.id === pinId);
        if (target) {
          for (const mid of target.mediaIds) {
            if (nextMedia[mid]) nextMedia[mid] = { ...nextMedia[mid], pinId: undefined };
          }
        }
        return { ...v, pins: v.pins.filter((p) => p.id !== pinId) };
      }),
    }));
    commitProject({ ...activeProject, subjects: nextSubjects, media: nextMedia });
  };

  const { captureVideoFrame: handleCaptureVideoFrame, addVoiceNote: handleAddVoiceNote } =
    useSurveyMediaCapture({
      activeProject,
      commitProject,
      onOpenEditor: setEditingMediaId,
      onNotify,
    });

  const handleFinalizeDirectRecording = useCallback(
    async (payload: FinalizedDirectRecording): Promise<string | null> => {
      if (!activeProject) return null;
      const recId = createId('rec');
      await saveMediaBlob(activeProject.id, recId, payload.blob);
      const newRec: RecordingTrackMeta = {
        id: recId,
        originalRelPath: `direct_${Math.round(payload.startedAtMs / 1000)}.${payload.ext}`,
        title: payload.title,
        startedAtMs: payload.startedAtMs,
        endedAtMs: payload.endedAtMs,
        durationSec: payload.durationSec,
        timeSource: 'app_capture',
        needsCalibration: false,
        marks: payload.marks.length > 0 ? payload.marks : undefined,
        interruptedReason: payload.interruptedReason,
      };
      const nextRecs = [...activeProject.recordings, newRec];
      const anchoredMedia = attachRecordingAnchors(activeProject.media, nextRecs);
      commitProject({ ...activeProject, recordings: nextRecs, media: anchoredMedia });
      handleCacheRestored(activeProject.id);
      setSelectedKey(`rec:${recId}`);
      onNotify(
        payload.interruptedReason === 'background_auto_saved'
          ? `已自动保存「${newRec.title}」`
          : payload.interruptedReason === 'crash_recovered'
            ? `已恢复录音草稿「${newRec.title}」`
            : `已保存录音「${newRec.title}」`,
      );
      return recId;
    },
    [activeProject, commitProject, handleCacheRestored, onNotify],
  );

  const recorder = useFieldRecorder({
    projectId: activeProject?.id ?? null,
    onFinalizeRecording: handleFinalizeDirectRecording,
    onNotify,
  });

  useEffect(() => {
    onRecorderStatus?.(recorder.status);
  }, [onRecorderStatus, recorder.status]);

  // 系统相机可能先于录音落盘返回。等录音提交后再用最新项目导入，避免相互覆盖。
  const pendingPhoto = useRef<File[] | null>(null);
  useEffect(() => {
    if (recorder.status !== 'idle' || !pendingPhoto.current) return;
    const files = pendingPhoto.current;
    pendingPhoto.current = null;
    void importMediaFiles(files, true);
  }, [recorder.status, importMediaFiles]);

  const handleUpdateRecording = useCallback((recId: string, patch: { title?: string; marks?: RecordingMark[] }) => {
    if (!activeProject) return;
    commitProject({ ...activeProject, recordings: activeProject.recordings.map((r) => (r.id === recId ? { ...r, ...patch } : r)) });
  }, [activeProject, commitProject]);

  const handleDeleteRecording = useCallback((recId: string) => {
    if (!activeProject) return;
    const target = activeProject.recordings.find((r) => r.id === recId);
    if (!window.confirm(`确定删除录音「${target?.title || target?.originalRelPath || recId}」吗？`)) return;
    const nextRecs = activeProject.recordings.filter((r) => r.id !== recId);
    commitProject({ ...activeProject, recordings: nextRecs, media: attachRecordingAnchors(activeProject.media, nextRecs) });
    void deleteMediaBlob(activeProject.id, recId);
    if (selectedKey === `rec:${recId}`) setSelectedKey(null);
    onNotify('已删除录音');
  }, [activeProject, commitProject, onNotify, selectedKey]);

  const handleCalibrateRecording = (recId: string, photoCapturedAtMs: number) => {
    if (!activeProject) return;
    const nextRecs = activeProject.recordings.map((r) =>
      r.id === recId ? calibrateRecordingToPhoto(r, photoCapturedAtMs) : r,
    );
    const anchoredMedia = attachRecordingAnchors(activeProject.media, nextRecs);
    commitProject({ ...activeProject, recordings: nextRecs, media: anchoredMedia });
    onNotify('录音起点已对齐并重算全部锚点');
  };

  // 缓存派生视图计算，防止直录音频每帧波形刷新时重排全量媒体与重建时间轴
  const orderedMedia = useMemo(() => {
    if (!activeProject) return [];
    return Object.values(activeProject.media).sort(
      (a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs,
    );
  }, [activeProject]);
  const breaks = useMemo(() => suggestTimelineBreaks(orderedMedia), [orderedMedia]);
  const unifiedEntries = useMemo(() => {
    if (!activeProject) return [];
    return buildUnifiedTimeline(orderedMedia, activeProject.recordings, 'all', 'all').entries;
  }, [orderedMedia, activeProject]);
  const timestampedPhotos = useMemo(
    () =>
      orderedMedia.filter(
        (m) => !m.excluded && m.kind === 'photo' && m.capturedTimeSource !== 'file_mtime',
      ),
    [orderedMedia],
  );
  const activeMediaCount = useMemo(
    () => orderedMedia.filter((m) => !m.excluded).length,
    [orderedMedia],
  );

  // ==================== 项目列表视图 ====================
  if (!activeProject) {
    return (
      <SurveyProjectList
        projects={projects}
        cacheClearedIds={cacheClearedIds}
        switcherTrigger={switcherTrigger}
        importingPackageStatus={importingPackageStatus}
        onCreateProject={handleCreateProject}
        onImportPackage={(file) => void handleImportPackage(file)}
        onSelectProject={(id) => {
          setActiveId(id);
          setDetailTab('timeline');
          clearStagedPkg();
        }}
        onPurgeCache={(id) => void handlePurgeCache(id)}
        onDeleteProject={(id) => void handleDeleteProject(id)}
      />
    );
  }

  // ==================== 项目详情视图 ====================
  const selectedEntry =
    unifiedEntries.find((e) => e.key === selectedKey) ?? unifiedEntries[0] ?? null;
  const effectiveSelectedKey = selectedEntry?.key ?? null;

  const canCollapse = unifiedEntries.length > 0 && !recorder.pendingDraft && !recorder.interruptedNotice;
  const showCapture = !canCollapse || captureOpen;
  const editingMedia = editingMediaId ? activeProject.media[editingMediaId] : undefined;
  const editingAnchorView = editingMedia
    ? activeProject.subjects.flatMap((s) => s.anchorViews).find((v) => v.mediaId === editingMedia.id)
    : undefined;

  const renderSegmentedTabs = (extraClass = '') => (
    <div className={`m-survey-seg ${extraClass}`} role="tablist" aria-label="调研视图切换">
      <button
        type="button"
        role="tab"
        aria-selected={detailTab === 'timeline'}
        className={`m-survey-seg-btn ${detailTab === 'timeline' ? 'm-survey-seg-btn-active' : ''}`}
        onClick={() => setDetailTab('timeline')}
      >
        时间轴
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={detailTab === 'subjects'}
        className={`m-survey-seg-btn ${detailTab === 'subjects' ? 'm-survey-seg-btn-active' : ''}`}
        onClick={() => setDetailTab('subjects')}
      >
        分组{activeProject.subjects.length > 0 && ' ' + activeProject.subjects.length}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={detailTab === 'export'}
        className={`m-survey-seg-btn ${detailTab === 'export' ? 'm-survey-seg-btn-active' : ''}`}
        onClick={() => setDetailTab('export')}
      >
        导出
      </button>
    </div>
  );

  return (
    <>
      <header className="m-header m-survey-header">
        <div className="m-survey-topbar">
          <div className="m-survey-topbar-left">
            {switcherTrigger}
            <button
              type="button"
              className="m-btn m-btn-ghost m-survey-back-btn" aria-label="返回项目列表"
              disabled={recorder.status !== 'idle' || Boolean(importingStatus)}
              onClick={() => {
                setCaptureOpen(false);
                setActiveId(null);
                setSelectedKey(null);
                clearStagedPkg();
              }}
            >
              <IconChevronLeft size={23} />
            </button>
            <div className="m-survey-heading">
              <h1 className="m-title m-survey-header-title">{activeProject.title}</h1>
              <div className="m-subtitle m-survey-header-meta">
                {activeProject.surveyDate} · {activeMediaCount} 条素材{activeProject.recordings.length > 0 && ` · ${activeProject.recordings.length} 段录音`}
              </div>
            </div>
          </div>

          {detailTab === 'timeline' && canCollapse && recorder.status === 'idle' && (
            <button type="button" className="m-btn m-btn-soft survey-toggle" aria-expanded={captureOpen}
              onClick={() => setCaptureOpen(open => !open)}>
              {captureOpen ? '收起' : '采集'}
            </button>
          )}
          {isWideLayout && renderSegmentedTabs('m-survey-seg-wide')}
        </div>

        {!isWideLayout && renderSegmentedTabs('m-survey-seg-mobile')}

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => {
            // 清空 input 会同步清空其 FileList，先持有文件本身。
            const files = Array.from(e.currentTarget.files ?? []);
            if (!files.length) return;
            if (recorder.status === 'idle') void importMediaFiles(files, true);
            else pendingPhoto.current = files;
            e.target.value = '';
          }}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => {
            void importMediaFiles(e.target.files, true).finally(() => {
              if (videoInputRef.current) videoInputRef.current.value = '';
            });
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            void importMediaFiles(e.target.files, false).finally(() => {
              if (galleryInputRef.current) galleryInputRef.current.value = '';
            });
          }}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.m4a,.mp3,.wav"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            void importRecordings(e.target.files).finally(() => {
              if (audioInputRef.current) audioInputRef.current.value = '';
            });
          }}
        />
      </header>

      <main
        ref={surveyScrollRef}
        className={`m-content ${detailTab === 'timeline' ? matrix ? 'm-survey-workspace smx-full' : 'm-survey-workspace' : 'm-survey-single-main'}`}
      >
        {importingStatus && <div className="m-card m-survey-importing">{importingStatus}</div>}

        {detailTab === 'timeline' && ((showCapture && recorder.status === 'idle') || recorder.status === 'starting') && (
          <SurveyCaptureMenu
            busy={Boolean(importingStatus) || recorder.status === 'starting'}
            starting={recorder.status === 'starting'}
            hasDraft={Boolean(recorder.pendingDraft)}
            resume={Boolean(recorder.interruptedNotice)}
            onCapturePhoto={() => cameraInputRef.current?.click()}
            onCaptureVideo={() => videoInputRef.current?.click()}
            onStartRecording={() => void recorder.startRecording()}
            onImportGallery={() => galleryInputRef.current?.click()}
            onImportAudio={() => audioInputRef.current?.click()}
          />
        )}

        <SurveyLiveRecorderBar
          status={recorder.status}
          elapsedSec={recorder.elapsedSec}
          levels={recorder.levels}
          marks={recorder.marks}
          wakeLockActive={recorder.wakeLockActive}
          interruptedNotice={recorder.interruptedNotice}
          pendingDraft={recorder.pendingDraft}
          onTogglePause={recorder.togglePause}
          onStop={recorder.stopRecording}
          onAddMark={recorder.addMark}
          onSaveAndShoot={() => {
            recorder.stopRecording();
            cameraInputRef.current?.click();
          }}
          onViewRecording={(recId) => {
            setDetailTab('timeline');
            setSelectedKey(`rec:${recId}`);
            recorder.dismissInterruptedNotice();
          }}
          onDismissNotice={recorder.dismissInterruptedNotice}
          onRecoverDraft={() => void recorder.recoverPendingDraft()}
          onDiscardDraft={() => void recorder.discardPendingDraft()}
        />

        {detailTab === 'timeline' && (
          <>
            <SurveyTimelineTab
              previewOpen={Boolean(editingMedia)}
              recordingActive={recorder.status !== 'idle'}
              matrix={matrix} onMatrix={setMatrix}
              project={activeProject}
              orderedMedia={orderedMedia}
              thumbs={thumbs}
              breaks={breaks}
              timestampedPhotos={timestampedPhotos}
              selectedKey={effectiveSelectedKey}
              isWideLayout={isWideLayout}
              onSelectEntry={(entry) => setSelectedKey(entry.key)}
              onOpenMedia={setEditingMediaId}
              onSplitFromIndex={handleSplitFromIndex}
              onReorder={(ids, from, to) => commitProject(reorderTimelineMedia(activeProject, ids, from, to))}
              onNewGroup={ids => {
                const order = activeProject.subjects.length+1;
                const subject: SurveySubject = {id:createId('sub'),name:'分组 '+order,order,anchorViews:[],looseMediaIds:[]};
                const next = {...activeProject, subjects:[...activeProject.subjects,subject]};
                commitProject(assignMediaBatchToSubject(next, ids, subject.id));
                onNotify('已移入'+subject.name+'，可在分组中改名');
              }}
              onBatchAssign={handleAssignBatch}
              onBatchExclude={handleBatchExclude}
              onCalibrateRecording={handleCalibrateRecording}
              onUpdateRecording={handleUpdateRecording}
              onDeleteRecording={handleDeleteRecording}
              onNotify={onNotify}
            />

            {!matrix && isWideLayout && (
              <SurveyQuickInspector
                project={activeProject}
                selectedEntry={selectedEntry}
                thumbs={thumbs}
                timestampedPhotos={timestampedPhotos}
                onOpenFullAnnotator={setEditingMediaId}
                onUpdateMedia={(updated) => {
                  commitProject({ ...activeProject, media: { ...activeProject.media, [updated.id]: updated } });
                }}
                onUpdateRecording={handleUpdateRecording}
                onDeleteRecording={handleDeleteRecording}
                onAssignSubject={(mid, sid, pid) =>
                  commitProject(assignMediaBatchToSubject(activeProject, [mid], sid, pid))
                }
                onSetAsAnchorView={handleSetAsAnchorView}
                onAddSubject={handleAddSubject}
                onCalibrateRecording={handleCalibrateRecording}
                onSelectMediaId={(mediaId) => setSelectedKey(`media:${mediaId}`)}
              />
            )}
          </>
        )}

        {detailTab === 'subjects' && (
          <SurveySubjectsTab
            project={activeProject}
            thumbs={thumbs}
            onAddSubject={handleAddSubject}
            onUpdateSubject={handleUpdateSubject}
            onOpenMedia={setEditingMediaId}
            onSendSubjectToDockFit={onSendSubjectToDockFit}
          />
        )}

        {detailTab === 'export' && (
          <SurveyExportTab
            project={activeProject}
            timestampedPhotos={timestampedPhotos}
            estimatedBytes={estimatedBytes}
            lightPack={lightPack}
            buildProgress={buildProgress}
            stagedPkg={stagedPkg}
            onToggleLightPack={toggleLightPack}
            onCalibrateRecording={handleCalibrateRecording}
            onBuildPackage={() => void buildPackage()}
            onShareStagedPackage={() => void shareStagedPackage()}
          />
        )}
      </main>

      {editingMedia && (
        <SurveyAnnotatorModal
          projectId={activeProject.id}
          item={editingMedia}
          project={activeProject}
          recordingActive={recorder.status !== 'idle'}
          subjects={activeProject.subjects}
          anchorView={editingAnchorView}
          navItems={annotatorNavItems}
          onNavigate={setEditingMediaId}
          onClose={() => setEditingMediaId(null)}
          onUpdateMedia={(updated) => {
            commitProject({
              ...activeProject,
              media: { ...activeProject.media, [updated.id]: updated },
            });
          }}
          onAssignSubject={(mid, sid, pid) => commitProject(assignMediaBatchToSubject(activeProject, [mid], sid, pid))}
          onSetAsAnchorView={handleSetAsAnchorView}
          onAddPin={handleAddPin}
          onUpdatePin={handleUpdatePin}
          onDeletePin={handleDeletePin}
          onCaptureVideoFrame={handleCaptureVideoFrame}
          onAddVoiceNote={handleAddVoiceNote}
          onNotify={onNotify}
        />
      )}
    </>
  );
};

export default FieldSurveyView;
