import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assignMediaBatchToSubject,
  attachRecordingAnchors,
  buildNavSequence,
  buildUnifiedTimeline,
  calibrateRecordingToPhoto,
  formatOffsetMMSS,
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
  generateThumbnailDataUrl,
  purgeProjectMediaCache,
  readMediaBlob,
  saveMediaBlob,
} from '../survey/mediaVault';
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
import { useFieldRecorder, type FinalizedDirectRecording } from '../survey/useFieldRecorder';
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
import { IconChevronLeft, IconMic } from './Icons';

interface FieldSurveyViewProps {
  onNotify: (msg: string) => void;
}

type DetailTab = 'timeline' | 'subjects' | 'export';

const FieldSurveyView: React.FC<FieldSurveyViewProps> = ({ onNotify }) => {
  const [projects, setProjects] = useState<SurveyManifestV1[]>(() => loadSurveyManifests());
  const [cacheClearedIds, setCacheClearedIds] = useState<Set<string>>(() => loadCacheClearedProjectIds());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('timeline');

  const [thumbState, setThumbState] = useState<{ projectId: string | null; map: Record<string, string> }>({
    projectId: null,
    map: {},
  });
  const thumbs = thumbState.projectId === activeId ? thumbState.map : {};
  const [editingMediaId, setEditingMediaId] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const isWideLayout = useWideLayout();
  const [matrix, setMatrix] = useState(true);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  // 记录已处理/失败的缩略图 ID，彻底避免 useEffect 自取消循环与坏图无限重试
  const processedThumbIdsRef = useRef<Set<string>>(new Set());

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

  // 增量生成 360px 缩略图（按 projectId:mediaId 去重，避免同步 setState effect 与坏图重试）
  useEffect(() => {
    if (!activeProject) return;
    let cancelled = false;
    const projectId = activeProject.id;
    if (thumbState.projectId !== projectId) processedThumbIdsRef.current.clear();
    const pendingIds = Object.values(activeProject.media)
      .filter((m) => m.kind !== 'audio' && !processedThumbIdsRef.current.has(`${projectId}:${m.id}`))
      .map((m) => m.id);
    if (pendingIds.length === 0) return;

    void (async () => {
      for (const id of pendingIds) {
        if (cancelled) return;

        const blob = await readMediaBlob(projectId, id);
        if (!blob || cancelled) continue;
        const dataUrl = await generateThumbnailDataUrl(blob, 360, activeProject.media[id].kind === 'video');
        if (cancelled) return;
        processedThumbIdsRef.current.add(`${projectId}:${id}`);
        if (dataUrl) {
          setThumbState((prev) => {
            const base = prev.projectId === projectId ? prev.map : {};
            if (base[id]) return prev;
            return { projectId, map: { ...base, [id]: dataUrl } };
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProject, thumbState.projectId]);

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

  const handleAddSubject = (name: string, conditionTag: string) => {
    if (!activeProject) return;
    const nextOrder = activeProject.subjects.length + 1;
    const newSub: SurveySubject = {
      id: createId('sub'),
      order: nextOrder,
      name,
      conditionTag: conditionTag || undefined,
      anchorViews: [],
      looseMediaIds: [],
    };
    commitProject({ ...activeProject, subjects: [...activeProject.subjects, newSub] });
    onNotify(`已创建对象「${name}」`);
  };

  const handleUpdateSubject = (subjectId: string, patch: { name?: string; conditionTag?: string }) => {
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
          ? `切后台已自动封口保存「${newRec.title}」`
          : payload.interruptedReason === 'crash_recovered'
            ? `已恢复录音草稿「${newRec.title}」`
            : `已保存直录「${newRec.title}」`,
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

  const handleUpdateRecording = useCallback(
    (recId: string, patch: { title?: string; marks?: RecordingMark[] }) => {
      if (!activeProject) return;
      const nextRecs = activeProject.recordings.map((r) => (r.id === recId ? { ...r, ...patch } : r));
      commitProject({ ...activeProject, recordings: nextRecs });
    },
    [activeProject, commitProject],
  );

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

  // ==================== 项目列表视图 ====================
  if (!activeProject) {
    return (
      <SurveyProjectList
        projects={projects}
        cacheClearedIds={cacheClearedIds}
        onCreateProject={handleCreateProject}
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
  const orderedMedia = Object.values(activeProject.media).sort(
    (a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs,
  );
  const breaks = suggestTimelineBreaks(orderedMedia);
  const unifiedEntries = buildUnifiedTimeline(
    orderedMedia,
    activeProject.recordings,
    'all',
    'all',
  ).entries;
  const selectedEntry =
    unifiedEntries.find((e) => e.key === selectedKey) ?? unifiedEntries[0] ?? null;
  const effectiveSelectedKey = selectedEntry?.key ?? null;

  const editingMedia = editingMediaId ? activeProject.media[editingMediaId] : undefined;
  const editingAnchorView = editingMedia
    ? activeProject.subjects.flatMap((s) => s.anchorViews).find((v) => v.mediaId === editingMedia.id)
    : undefined;
  const timestampedPhotos = orderedMedia.filter(
    (m) => !m.excluded && m.kind === 'photo' && m.capturedTimeSource !== 'file_mtime',
  );
  const activeMediaCount = orderedMedia.filter((m) => !m.excluded).length;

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
            <button
              type="button"
              className="m-btn m-btn-ghost m-survey-back-btn" aria-label="返回项目列表"
              onClick={() => {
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

          {isWideLayout && renderSegmentedTabs('m-survey-seg-wide')}

          <div className="m-survey-topbar-actions">
            <button
              type="button"
              className={`m-btn m-survey-rec-trigger ${
                recorder.status === 'recording' || recorder.status === 'paused'
                  ? 'm-survey-rec-trigger-live'
                  : ''
              }`}
              aria-label={
                recorder.status === 'recording' || recorder.status === 'paused'
                  ? '停止并保存录音'
                  : '开始现场直录'
              }
              onClick={() => {
                if (recorder.status === 'idle') void recorder.startRecording();
                else recorder.stopRecording();
              }}
            >
              {recorder.status === 'recording' || recorder.status === 'paused' ? (
                <>
                  <span
                    className={`m-rec-live-dot ${recorder.status === 'paused' ? 'm-rec-live-dot-idle' : ''}`}
                  />
                  <span className="m-insp-mono">{formatOffsetMMSS(recorder.elapsedSec)}</span>
                </>
              ) : (
                <>
                  <IconMic size={15} />
                  {isWideLayout && <span>录音</span>}
                </>
              )}
            </button>

            <SurveyCaptureMenu
              onCapturePhoto={() => cameraInputRef.current?.click()}
              onCaptureVideo={() => videoInputRef.current?.click()}
              onStartRecording={() => void recorder.startRecording()}
              onImportGallery={() => galleryInputRef.current?.click()}
              onImportAudio={() => audioInputRef.current?.click()}
            />
          </div>
        </div>

        {!isWideLayout && renderSegmentedTabs('m-survey-seg-mobile')}

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => {
            void importMediaFiles(e.target.files, true).finally(() => {
              if (cameraInputRef.current) cameraInputRef.current.value = '';
            });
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
        className={`m-content ${detailTab === 'timeline' ? matrix ? 'm-survey-workspace smx-full' : 'm-survey-workspace' : 'm-survey-single-main'}`}
      >
        {importingStatus && <div className="m-card m-survey-importing">{importingStatus}</div>}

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
          onContinueRecording={() => void recorder.startRecording()}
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
              matrix={matrix} onMatrix={setMatrix}
              project={activeProject}
              orderedMedia={orderedMedia}
              thumbs={thumbs}
              breaks={breaks}
              timestampedPhotos={timestampedPhotos}
              selectedKey={effectiveSelectedKey}
              isWideLayout={isWideLayout}
              isRecordingActive={recorder.status !== 'idle'}
              onSelectEntry={(entry) => setSelectedKey(entry.key)}
              onOpenMedia={setEditingMediaId}
              onStartRecording={() => void recorder.startRecording()}
              onImportAudio={() => audioInputRef.current?.click()}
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
                  commitProject({
                    ...activeProject,
                    media: { ...activeProject.media, [updated.id]: updated },
                  });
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
