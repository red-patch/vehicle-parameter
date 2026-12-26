import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  assignMediaBatchToSubject,
  attachRecordingAnchors,
  blobToSliceable,
  calibrateRecordingToPhoto,
  computeContentFingerprint,
  inferSurveyDate,
  parseIsoBmffMetadata,
  parsePhotoExifMetadata,
  planIncrementalImport,
  promoteMediaToAnchorView,
  reorderTimelineMedia,
  splitSubjectAtTimelineIndex,
  suggestTimelineBreaks,
  updatePinMeta,
  type MediaAssetMeta,
  type RecordingTrackMeta,
  type SurveyFindingTag,
  type SurveyManifestV1,
  type SurveyPin,
  type SurveySubject,
} from '../../utils/fieldSurvey';
import {
  estimateProjectMediaBytes,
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
import { getCurrentGeoPoint } from '../survey/haptics';
import {
  buildSurveyZipPackage,
  formatBytesCompact,
  type BuiltSurveyPackage,
} from '../survey/exportPackager';
import SurveyAnnotatorModal from './SurveyAnnotatorModal';
import SurveyTimelineTab from './SurveyTimelineTab';
import SurveySubjectsTab from './SurveySubjectsTab';
import SurveyExportTab from './SurveyExportTab';
import { IconChevronLeft, IconPlus } from './Icons';

interface FieldSurveyViewProps {
  onNotify: (msg: string) => void;
}

type DetailTab = 'timeline' | 'subjects' | 'export';

function detectFileKind(file: File): 'photo' | 'video' | 'audio' {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  if (mime.startsWith('video/') || /\.(mov|mp4|m4v|3gp)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(m4a|mp3|wav|aac|ogg)$/.test(name)) return 'audio';
  return 'photo';
}

const FieldSurveyView: React.FC<FieldSurveyViewProps> = ({ onNotify }) => {
  const [projects, setProjects] = useState<SurveyManifestV1[]>(() => loadSurveyManifests());
  const [cacheClearedIds, setCacheClearedIds] = useState<Set<string>>(() => loadCacheClearedProjectIds());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('timeline');

  const [newTitle, setNewTitle] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [importingStatus, setImportingStatus] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [editingMediaId, setEditingMediaId] = useState<string | null>(null);

  const [estimatedBytes, setEstimatedBytes] = useState<number>(0);
  const [lightPack, setLightPack] = useState(false);
  const [buildProgress, setBuildProgress] = useState<{ stage: string; pct: number } | null>(null);
  const [stagedPkg, setStagedPkg] = useState<BuiltSurveyPackage | null>(null);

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

  const commitProject = useCallback(
    (updated: SurveyManifestV1) => {
      const res = upsertSurveyManifest(updated);
      setProjects(res.list);
      setStagedPkg(null);
      if (!res.ok && res.error) {
        onNotify(res.error);
      }
    },
    [onNotify],
  );

  // 切换项目时清空旧缩略图与已处理集合
  useEffect(() => {
    setThumbs({});
    processedThumbIdsRef.current.clear();
  }, [activeId]);

  // 增量生成 360px 缩略图（thumbs 不进依赖数组，单轮稳态收敛）
  useEffect(() => {
    if (!activeProject) return;
    let cancelled = false;
    const pendingIds = Object.values(activeProject.media)
      .filter((m) => m.kind === 'photo' && !processedThumbIdsRef.current.has(m.id))
      .map((m) => m.id);
    if (pendingIds.length === 0) return;

    void (async () => {
      for (const id of pendingIds) {
        if (cancelled) return;
        processedThumbIdsRef.current.add(id);
        const blob = await readMediaBlob(activeProject.id, id);
        if (!blob || cancelled) continue;
        const dataUrl = await generateThumbnailDataUrl(blob, 360);
        if (dataUrl && !cancelled) {
          setThumbs((prev) => (prev[id] ? prev : { ...prev, [id]: dataUrl }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProject]);

  // 估算导出包体大小
  useEffect(() => {
    if (!activeProject || detailTab !== 'export') return;
    let alive = true;
    const keys = [
      ...Object.values(activeProject.media)
        .filter((m) => !m.excluded && !(lightPack && m.kind === 'video'))
        .map((m) => m.id),
      ...activeProject.recordings.map((r) => r.id),
    ];
    void estimateProjectMediaBytes(activeProject.id, keys).then((bytes) => {
      if (alive) setEstimatedBytes(bytes);
    });
    return () => {
      alive = false;
    };
  }, [activeProject, detailTab, lightPack]);

  const handleCreateProject = () => {
    const proj = createEmptySurveyProject(newTitle, newLocation);
    const res = upsertSurveyManifest(proj);
    setProjects(res.list);
    setActiveId(proj.id);
    setDetailTab('timeline');
    setNewTitle('');
    setNewLocation('');
    setShowCreateForm(false);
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

  const handleImportMediaFiles = async (fileList: FileList | null, fromCamera = false) => {
    if (!activeProject || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setImportingStatus(`正在解析并读取 ${files.length} 个文件…`);

    try {
      const geoFallbackPromise = fromCamera ? getCurrentGeoPoint(4000) : Promise.resolve(undefined);
      const incoming: MediaAssetMeta[] = [];
      const blobByTempId = new Map<string, File>();
      const baseOrder = Object.values(activeProject.media).reduce((m, x) => Math.max(m, x.orderIndex + 1), 0);

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setImportingStatus(`正在解析元数据 (${i + 1}/${files.length})：${file.name}`);
        const kind = detectFileKind(file);
        if (kind === 'audio') continue;

        const sliceable = blobToSliceable(file);
        const fingerprint = await computeContentFingerprint(sliceable);
        const id = createId(kind === 'video' ? 'vid' : 'img');
        blobByTempId.set(id, file);

        if (kind === 'photo') {
          const exif = await parsePhotoExifMetadata(file, {
            fileLastModifiedMs: file.lastModified || Date.now(),
          });
          const fallbackGeo = !exif.geo && fromCamera ? await geoFallbackPromise : undefined;
          incoming.push({
            id,
            kind: 'photo',
            contentFingerprint: fingerprint,
            originalRelPath: file.name || `${id}.jpg`,
            capturedAtMs: fromCamera && exif.capturedTimeSource === 'file_mtime' ? Date.now() : exif.capturedAtMs,
            capturedTimeSource: fromCamera && exif.capturedTimeSource === 'file_mtime' ? 'app_capture' : exif.capturedTimeSource,
            width: exif.width,
            height: exif.height,
            focalLength35mm: exif.focalLength35mm,
            geo: exif.geo ?? fallbackGeo,
            role: 'unclassified',
            tags: [],
            dimensions: [],
            orderIndex: baseOrder + i,
          });
        } else {
          const bmff = await parseIsoBmffMetadata(sliceable, { isAudio: false });
          const fallbackGeo = !bmff.geo && fromCamera ? await geoFallbackPromise : undefined;
          incoming.push({
            id,
            kind: 'video',
            contentFingerprint: fingerprint,
            originalRelPath: file.name || `${id}.mov`,
            capturedAtMs: bmff.startedAtMs ?? (fromCamera ? Date.now() : file.lastModified || Date.now()),
            capturedTimeSource:
              bmff.startedAtMs !== undefined ? 'quicktime' : fromCamera ? 'app_capture' : 'file_mtime',
            durationSec: bmff.durationSec,
            geo: bmff.geo ?? fallbackGeo,
            role: 'video',
            tags: [],
            dimensions: [],
            orderIndex: baseOrder + i,
          });
        }
      }

      const plan = planIncrementalImport(activeProject, incoming);
      const accepted = incoming.filter((m) => !plan.skippedDuplicateIds.includes(m.id));

      for (let i = 0; i < accepted.length; i++) {
        const item = accepted[i];
        setImportingStatus(`正在流式落盘至本机仓 (${i + 1}/${accepted.length})…`);
        const file = blobByTempId.get(item.id);
        if (file) {
          await saveMediaBlob(activeProject.id, item.id, file);
        }
      }

      const nextMedia: Record<string, MediaAssetMeta> = { ...activeProject.media };
      const nextSubjects = activeProject.subjects.map((s) => ({
        ...s,
        looseMediaIds: [...s.looseMediaIds],
      }));
      const nextInbox = [...activeProject.inboxMediaIds];

      for (const item of accepted) {
        const suggestedSubId = plan.suggestedSubjectByMediaId[item.id];
        if (suggestedSubId) {
          nextMedia[item.id] = { ...item, subjectId: suggestedSubId };
          const sub = nextSubjects.find((s) => s.id === suggestedSubId);
          if (sub && !sub.looseMediaIds.includes(item.id)) sub.looseMediaIds.push(item.id);
        } else {
          nextMedia[item.id] = item;
          if (!nextInbox.includes(item.id)) nextInbox.push(item.id);
        }
      }

      const anchoredMedia = attachRecordingAnchors(nextMedia, activeProject.recordings);
      const inferredDate = inferSurveyDate(anchoredMedia, activeProject.createdAtMs);
      commitProject({
        ...activeProject,
        surveyDate: inferredDate,
        subjects: nextSubjects,
        inboxMediaIds: nextInbox,
        media: anchoredMedia,
      });
      setCacheClearedIds(markProjectCacheCleared(activeProject.id, false));

      const skipMsg = plan.skippedDuplicateIds.length > 0 ? `，自动跳过 ${plan.skippedDuplicateIds.length} 个重复项` : '';
      onNotify(`已导入 ${accepted.length} 条素材${skipMsg}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImportingStatus(null);
      if (cameraInputRef.current) cameraInputRef.current.value = '';
      if (videoInputRef.current) videoInputRef.current.value = '';
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleImportRecordings = async (fileList: FileList | null) => {
    if (!activeProject || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setImportingStatus(`正在解析 ${files.length} 条长录音…`);
    try {
      const nextRecs: RecordingTrackMeta[] = [...activeProject.recordings];
      for (const file of files) {
        const id = createId('rec');
        const sliceable = blobToSliceable(file);
        const bmff = await parseIsoBmffMetadata(sliceable, { isAudio: true });
        await saveMediaBlob(activeProject.id, id, file);

        const dur = bmff.durationSec ?? 0;
        const fallbackEnd = file.lastModified || Date.now();
        nextRecs.push({
          id,
          originalRelPath: file.name,
          title: file.name.replace(/\.[^.]+$/, ''),
          startedAtMs: bmff.startedAtMs ?? Math.max(0, fallbackEnd - Math.round(dur * 1000)),
          endedAtMs: bmff.endedAtMs ?? fallbackEnd,
          durationSec: dur,
          timeSource: bmff.startedAtMs !== undefined ? 'quicktime' : 'file_mtime',
          needsCalibration: bmff.needsCalibration || bmff.startedAtMs === undefined,
          geo: bmff.geo,
        });
      }

      const anchoredMedia = attachRecordingAnchors(activeProject.media, nextRecs);
      commitProject({ ...activeProject, recordings: nextRecs, media: anchoredMedia });
      setCacheClearedIds(markProjectCacheCleared(activeProject.id, false));
      onNotify(`已导入 ${files.length} 条长录音并刷新锚点`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '录音导入失败');
    } finally {
      setImportingStatus(null);
      if (audioInputRef.current) audioInputRef.current.value = '';
    }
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

  const handleCaptureVideoFrame = async (
    videoItem: MediaAssetMeta,
    frameBlob: Blob,
    frameTimeSec: number,
    asAnchorView: boolean,
  ) => {
    if (!activeProject) return;
    const frameId = createId('frm');
    await saveMediaBlob(activeProject.id, frameId, frameBlob);
    const fingerprint = await computeContentFingerprint(blobToSliceable(frameBlob));
    const maxOrder = Object.values(activeProject.media).reduce((m, x) => Math.max(m, x.orderIndex), 0);

    const newFrame: MediaAssetMeta = {
      id: frameId,
      kind: 'photo',
      contentFingerprint: fingerprint,
      originalRelPath: `${videoItem.originalRelPath.replace(/\.[^.]+$/, '')}_f${Math.round(frameTimeSec)}s.jpg`,
      capturedAtMs: videoItem.capturedAtMs + Math.round(frameTimeSec * 1000),
      capturedTimeSource: videoItem.capturedTimeSource,
      geo: videoItem.geo,
      extractedFromVideo: { videoMediaId: videoItem.id, frameTimeSec: Math.round(frameTimeSec * 10) / 10 },
      subjectId: videoItem.subjectId,
      pinId: asAnchorView ? undefined : videoItem.pinId,
      role: asAnchorView ? 'overview' : 'closeup',
      caption: `视频截帧 ${Math.round(frameTimeSec)}s`,
      tags: [],
      dimensions: [],
      orderIndex: maxOrder + 1,
    };

    let working: SurveyManifestV1 = {
      ...activeProject,
      media: attachRecordingAnchors({ ...activeProject.media, [frameId]: newFrame }, activeProject.recordings),
    };
    if (asAnchorView && videoItem.subjectId) {
      working = promoteMediaToAnchorView(
        working,
        frameId,
        videoItem.subjectId,
        `截帧全景 ${Math.round(frameTimeSec)}s`,
        () => createId('view'),
      );
    } else if (videoItem.subjectId) {
      working = assignMediaBatchToSubject(working, [frameId], videoItem.subjectId, videoItem.pinId);
    } else {
      working = { ...working, inboxMediaIds: [...working.inboxMediaIds, frameId] };
    }
    commitProject(working);
    setEditingMediaId(frameId);
    onNotify(asAnchorView ? '已截帧并设为全景底图' : '已截取特写帧，可直接拉尺寸线');
  };

  const handleAddVoiceNote = async (
    parentItem: MediaAssetMeta,
    audioBlob: Blob,
    durationSec: number,
    ext: string,
  ) => {
    if (!activeProject) return;
    const voiceId = createId('voc');
    await saveMediaBlob(activeProject.id, voiceId, audioBlob);
    const fingerprint = await computeContentFingerprint(blobToSliceable(audioBlob));
    const maxOrder = Object.values(activeProject.media).reduce((m, x) => Math.max(m, x.orderIndex), 0);

    const voiceItem: MediaAssetMeta = {
      id: voiceId,
      kind: 'audio',
      contentFingerprint: fingerprint,
      originalRelPath: `voice_${Math.round(Date.now() / 1000)}.${ext}`,
      capturedAtMs: Date.now(),
      capturedTimeSource: 'app_capture',
      durationSec,
      geo: parentItem.geo,
      subjectId: parentItem.subjectId,
      pinId: parentItem.pinId,
      role: 'voice_note',
      caption: parentItem.caption ? `${parentItem.caption} 语音备注` : '现场短语音备注',
      tags: [],
      dimensions: [],
      orderIndex: maxOrder + 1,
    };

    const withMedia: SurveyManifestV1 = {
      ...activeProject,
      media: { ...activeProject.media, [voiceId]: voiceItem },
    };
    const nextManifest = parentItem.subjectId
      ? assignMediaBatchToSubject(withMedia, [voiceId], parentItem.subjectId, parentItem.pinId)
      : { ...withMedia, inboxMediaIds: [...withMedia.inboxMediaIds, voiceId] };
    commitProject(nextManifest);
    onNotify(`已保存 ${Math.round(durationSec)}s 短语音备注`);
  };

  const handleCalibrateRecording = (recId: string, photoCapturedAtMs: number) => {
    if (!activeProject) return;
    const nextRecs = activeProject.recordings.map((r) =>
      r.id === recId ? calibrateRecordingToPhoto(r, photoCapturedAtMs) : r,
    );
    const anchoredMedia = attachRecordingAnchors(activeProject.media, nextRecs);
    commitProject({ ...activeProject, recordings: nextRecs, media: anchoredMedia });
    onNotify('录音起点已对齐并重算全部锚点');
  };

  const handleBuildPackage = async () => {
    if (!activeProject) return;
    setBuildProgress({ stage: '正在初始化打包…', pct: 2 });
    setStagedPkg(null);
    try {
      const built = await buildSurveyZipPackage(activeProject, {
        lightPack,
        onProgress: (stage, pct) => setBuildProgress({ stage, pct }),
      });
      const res = upsertSurveyManifest(built.updatedManifest);
      setProjects(res.list);
      setStagedPkg(built);
      onNotify(`调研包已生成（${formatBytesCompact(built.handle.sizeBytes)}），请点击分享按钮`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包失败');
    } finally {
      setBuildProgress(null);
    }
  };

  const handleShareStagedPackage = async () => {
    if (!stagedPkg) return;
    try {
      const file = await stagedPkg.handle.getFile();
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({ files: [file], title: stagedPkg.handle.fileName });
        onNotify('已调起系统分享面板');
        return;
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      onNotify('已开始下载调研包');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      onNotify(err instanceof Error ? err.message : '分享失败，请重试');
    }
  };

  // ==================== 项目列表视图 ====================
  if (!activeProject) {
    return (
      <>
        <header className="m-header">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div>
              <h1 className="m-title">现场调研</h1>
              <div className="m-subtitle">离线直进 · 本机落盘 · AirDrop / iCloud 导出</div>
            </div>
            <button type="button" className="m-btn m-btn-primary" onClick={() => setShowCreateForm((v) => !v)}>
              <IconPlus size={14} /> 新建
            </button>
          </div>
        </header>

        <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {showCreateForm && (
            <section className="m-card">
              <div className="m-survey-section-title">新建现场调研项目</div>
              <input
                type="text"
                className="m-survey-input"
                placeholder="调研标题，如 雪峰冷链深圳月台调研"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
              <input
                type="text"
                className="m-survey-input"
                style={{ marginTop: 8 }}
                placeholder="地点备注（可选）"
                value={newLocation}
                onChange={(e) => setNewLocation(e.target.value)}
              />
              <div className="m-survey-actions" style={{ marginTop: 10 }}>
                <button type="button" className="m-btn m-btn-ghost" onClick={() => setShowCreateForm(false)}>
                  取消
                </button>
                <button type="button" className="m-btn m-btn-primary" onClick={handleCreateProject}>
                  创建并进入
                </button>
              </div>
            </section>
          )}

          {projects.length === 0 ? (
            <section className="m-card" style={{ textAlign: 'center', padding: '28px 16px' }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>还没有现场调研记录</div>
              <p className="m-subtitle" style={{ margin: '0 0 14px' }}>
                断网/冷库环境下也可直接新建项目、拍照片/视频或从相册批量回溯导入，打包后 AirDrop 给 Mac 桌面端。
              </p>
              <button type="button" className="m-btn m-btn-primary" onClick={() => setShowCreateForm(true)}>
                <IconPlus size={14} /> 新建第一次调研
              </button>
            </section>
          ) : (
            projects.map((proj) => {
              const activeCount = Object.values(proj.media).filter((m) => !m.excluded).length;
              const isExported = Boolean(proj.exportedAtMs);
              const isCleared = cacheClearedIds.has(proj.id);
              return (
                <section key={proj.id} className="m-card m-survey-project-card">
                  <button
                    type="button"
                    className="m-survey-project-main"
                    onClick={() => {
                      setActiveId(proj.id);
                      setDetailTab('timeline');
                      setStagedPkg(null);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600 }}>{proj.title}</span>
                      {isExported && <span className="m-survey-badge m-survey-badge-ok">已导出</span>}
                      {isCleared && <span className="m-survey-badge">已释缓存</span>}
                    </div>
                    <div className="m-subtitle" style={{ marginTop: 4 }}>
                      {proj.surveyDate ?? '未定日期'}
                      {proj.locationLabel ? ` · ${proj.locationLabel}` : ''} · {proj.subjects.length} 组 · {activeCount} 素材 · {proj.recordings.length} 录音
                    </div>
                  </button>
                  <div className="m-survey-project-footer">
                    {isExported && !isCleared && (
                      <button type="button" className="m-btn m-btn-ghost" onClick={() => void handlePurgeCache(proj.id)}>
                        释放本机缓存
                      </button>
                    )}
                    <button
                      type="button"
                      className="m-btn m-btn-ghost"
                      onClick={() => {
                        if (window.confirm(`确定删除调研「${proj.title}」及其本机缓存吗？`)) {
                          void handleDeleteProject(proj.id);
                        }
                      }}
                    >
                      删除
                    </button>
                  </div>
                </section>
              );
            })
          )}
        </main>
      </>
    );
  }

  // ==================== 项目详情视图 ====================
  const orderedMedia = Object.values(activeProject.media).sort(
    (a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs,
  );
  const breaks = suggestTimelineBreaks(orderedMedia);
  const editingMedia = editingMediaId ? activeProject.media[editingMediaId] : undefined;
  const editingAnchorView = editingMedia
    ? activeProject.subjects.flatMap((s) => s.anchorViews).find((v) => v.mediaId === editingMedia.id)
    : undefined;
  const timestampedPhotos = orderedMedia.filter(
    (m) => !m.excluded && m.kind === 'photo' && m.capturedTimeSource !== 'file_mtime',
  );

  return (
    <>
      <header className="m-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="m-btn m-btn-ghost"
            style={{ padding: '4px 8px' }}
            onClick={() => {
              setActiveId(null);
              setStagedPkg(null);
            }}
          >
            <IconChevronLeft size={16} /> 列表
          </button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h1 className="m-title m-survey-header-title">{activeProject.title}</h1>
            <div className="m-subtitle">
              {activeProject.surveyDate} · {orderedMedia.filter((m) => !m.excluded).length} 素材 · {activeProject.recordings.length} 录音
            </div>
          </div>
        </div>

        {/* 4 键快捷采集栏：拍照片 / 拍视频 / 相册导入 / 导长录音 */}
        <div className="m-survey-capture-bar-4">
          <button type="button" className="m-btn m-btn-primary" onClick={() => cameraInputRef.current?.click()}>
            拍照片
          </button>
          <button type="button" className="m-btn" onClick={() => videoInputRef.current?.click()}>
            拍视频
          </button>
          <button type="button" className="m-btn" onClick={() => galleryInputRef.current?.click()}>
            相册导入
          </button>
          <button type="button" className="m-btn" onClick={() => audioInputRef.current?.click()}>
            导录音
          </button>
        </div>

        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => void handleImportMediaFiles(e.target.files, true)}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => void handleImportMediaFiles(e.target.files, true)}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => void handleImportMediaFiles(e.target.files, false)}
        />
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.m4a,.mp3,.wav"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => void handleImportRecordings(e.target.files)}
        />

        <div className="m-survey-subtabs">
          <button
            type="button"
            className={`m-chip ${detailTab === 'timeline' ? 'm-chip-active' : ''}`}
            onClick={() => setDetailTab('timeline')}
          >
            时间轴 ({orderedMedia.length})
          </button>
          <button
            type="button"
            className={`m-chip ${detailTab === 'subjects' ? 'm-chip-active' : ''}`}
            onClick={() => setDetailTab('subjects')}
          >
            分组 ({activeProject.subjects.length})
          </button>
          <button
            type="button"
            className={`m-chip ${detailTab === 'export' ? 'm-chip-active' : ''}`}
            onClick={() => setDetailTab('export')}
          >
            录音与导出
          </button>
        </div>
      </header>

      <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {importingStatus && <div className="m-card m-survey-importing">{importingStatus}</div>}

        {detailTab === 'timeline' && (
          <SurveyTimelineTab
            project={activeProject}
            orderedMedia={orderedMedia}
            thumbs={thumbs}
            breaks={breaks}
            onOpenMedia={setEditingMediaId}
            onSplitFromIndex={handleSplitFromIndex}
            onReorder={(ids, from, to) => commitProject(reorderTimelineMedia(activeProject, ids, from, to))}
            onBatchAssign={handleAssignBatch}
            onBatchExclude={handleBatchExclude}
          />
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
            onToggleLightPack={(next) => {
              setLightPack(next);
              setStagedPkg(null);
            }}
            onCalibrateRecording={handleCalibrateRecording}
            onBuildPackage={() => void handleBuildPackage()}
            onShareStagedPackage={() => void handleShareStagedPackage()}
          />
        )}
      </main>

      {editingMedia && (
        <SurveyAnnotatorModal
          projectId={activeProject.id}
          item={editingMedia}
          subjects={activeProject.subjects}
          anchorView={editingAnchorView}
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
