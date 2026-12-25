import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  attachRecordingAnchors,
  blobToSliceable,
  calibrateRecordingToPhoto,
  computeContentFingerprint,
  formatHHmmss,
  formatOffsetMMSS,
  inferSurveyDate,
  parseIsoBmffMetadata,
  parsePhotoExifMetadata,
  planIncrementalImport,
  suggestTimelineBreaks,
  type MediaAssetMeta,
  type RecordingTrackMeta,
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
  loadCacheClearedProjectIds,
  loadSurveyManifests,
  markProjectCacheCleared,
  removeSurveyManifest,
  upsertSurveyManifest,
} from '../survey/surveyStore';
import {
  buildSurveyZipPackage,
  formatBytesCompact,
  LARGE_PACKAGE_THRESHOLD_BYTES,
  type BuiltSurveyPackage,
} from '../survey/exportPackager';
import SurveyAnnotatorModal from './SurveyAnnotatorModal';
import { IconChevronLeft, IconPlus, IconShare } from './Icons';

interface FieldSurveyViewProps {
  onNotify: (msg: string) => void;
}

type DetailTab = 'timeline' | 'subjects' | 'export';

function formatClock(ms: number): string {
  const raw = formatHHmmss(ms);
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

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

  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectCond, setNewSubjectCond] = useState('');

  const [calibratingRecId, setCalibratingRecId] = useState<string | null>(null);
  const [estimatedBytes, setEstimatedBytes] = useState<number>(0);
  const [lightPack, setLightPack] = useState(false);
  const [buildProgress, setBuildProgress] = useState<{ stage: string; pct: number } | null>(null);
  const [stagedPkg, setStagedPkg] = useState<BuiltSurveyPackage | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeId) ?? null,
    [projects, activeId],
  );

  const commitProject = useCallback((updated: SurveyManifestV1) => {
    const nextList = upsertSurveyManifest(updated);
    setProjects(nextList);
    setStagedPkg(null); // 清空旧的已生成包，提示重新生成
  }, []);

  // 按需为当前项目照片生成 360px 缩略图
  useEffect(() => {
    if (!activeProject) return;
    let cancelled = false;
    const photoIds = Object.values(activeProject.media)
      .filter((m) => m.kind === 'photo' && !thumbs[m.id])
      .map((m) => m.id);
    if (photoIds.length === 0) return;

    void (async () => {
      for (const id of photoIds) {
        if (cancelled) return;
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
  }, [activeProject, thumbs]);

  // 估算当前导出包体大小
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
    const next = upsertSurveyManifest(proj);
    setProjects(next);
    setActiveId(proj.id);
    setDetailTab('timeline');
    setNewTitle('');
    setNewLocation('');
    setShowCreateForm(false);
    onNotify('已新建离线调研项目');
  };

  const handlePurgeCache = async (projectId: string) => {
    await purgeProjectMediaCache(projectId);
    setCacheClearedIds(markProjectCacheCleared(projectId, true));
    onNotify('已释放本机媒体缓存');
  };

  const handleDeleteProject = async (projectId: string) => {
    await purgeProjectMediaCache(projectId);
    setCacheClearedIds(markProjectCacheCleared(projectId, false));
    setProjects(removeSurveyManifest(projectId));
    if (activeId === projectId) setActiveId(null);
    onNotify('已删除调研项目');
  };

  /** 导入照片 / 视频（自动计算指纹防重、EXIF/HEIC 或 ISO BMFF 元数据、推导历史日期与录音锚点） */
  const handleImportMediaFiles = async (fileList: FileList | null, fromCamera = false) => {
    if (!activeProject || !fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setImportingStatus(`正在从相册读取并解析 ${files.length} 个文件…`);

    try {
      const incoming: MediaAssetMeta[] = [];
      const blobByTempId = new Map<string, File>();
      const baseOrder = Object.keys(activeProject.media).length;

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
            geo: exif.geo,
            role: 'unclassified',
            tags: [],
            dimensions: [],
            orderIndex: baseOrder + i,
          });
        } else {
          const bmff = await parseIsoBmffMetadata(sliceable, { isAudio: false });
          incoming.push({
            id,
            kind: 'video',
            contentFingerprint: fingerprint,
            originalRelPath: file.name || `${id}.mov`,
            capturedAtMs: bmff.startedAtMs ?? (file.lastModified || Date.now()),
            capturedTimeSource: bmff.startedAtMs !== undefined ? 'quicktime' : 'file_mtime',
            durationSec: bmff.durationSec,
            geo: bmff.geo,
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
          if (sub && !sub.looseMediaIds.includes(item.id)) {
            sub.looseMediaIds.push(item.id);
          }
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
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  /** 导入外部长录音（.m4a/.mp3/.wav），自动解析 mvhd 与反推 iPhone 语音备忘录起点 */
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
        const startedAtMs = bmff.startedAtMs ?? Math.max(0, fallbackEnd - Math.round(dur * 1000));
        const endedAtMs = bmff.endedAtMs ?? fallbackEnd;
        const cleanTitle = file.name.replace(/\.[^.]+$/, '');

        nextRecs.push({
          id,
          originalRelPath: file.name,
          title: cleanTitle,
          startedAtMs,
          endedAtMs,
          durationSec: dur,
          timeSource: bmff.startedAtMs !== undefined ? 'quicktime' : 'file_mtime',
          needsCalibration: bmff.needsCalibration || bmff.startedAtMs === undefined,
          geo: bmff.geo,
        });
      }

      const anchoredMedia = attachRecordingAnchors(activeProject.media, nextRecs);
      commitProject({
        ...activeProject,
        recordings: nextRecs,
        media: anchoredMedia,
      });
      setCacheClearedIds(markProjectCacheCleared(activeProject.id, false));
      onNotify(`已导入 ${files.length} 条长录音并刷新锚点`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '录音导入失败');
    } finally {
      setImportingStatus(null);
      if (audioInputRef.current) audioInputRef.current.value = '';
    }
  };

  /** 在时间轴建议断点处一键切段新建对象分组 */
  const handleSplitSubjectFromIndex = (orderedItems: MediaAssetMeta[], startIdx: number) => {
    if (!activeProject) return;
    const nextOrder = activeProject.subjects.length + 1;
    const subId = createId('sub');
    const targetIds = orderedItems.slice(startIdx).map((m) => m.id);
    const targetSet = new Set(targetIds);

    const newSubject: SurveySubject = {
      id: subId,
      order: nextOrder,
      name: `分组 ${nextOrder}`,
      anchorViews: [],
      looseMediaIds: targetIds,
    };

    const nextSubjects = activeProject.subjects.map((s) => ({
      ...s,
      looseMediaIds: s.looseMediaIds.filter((id) => !targetSet.has(id)),
    }));
    const nextInbox = activeProject.inboxMediaIds.filter((id) => !targetSet.has(id));
    const nextMedia: Record<string, MediaAssetMeta> = { ...activeProject.media };
    for (const id of targetIds) {
      if (nextMedia[id]) {
        nextMedia[id] = { ...nextMedia[id], subjectId: subId, pinId: undefined };
      }
    }

    commitProject({
      ...activeProject,
      subjects: [...nextSubjects, newSubject],
      inboxMediaIds: nextInbox,
      media: nextMedia,
    });
    onNotify(`已切出「${newSubject.name}」（${targetIds.length} 条素材）`);
  };

  const handleAddSubject = () => {
    if (!activeProject) return;
    const name = newSubjectName.trim();
    if (!name) return;
    const nextOrder = activeProject.subjects.length + 1;
    const newSub: SurveySubject = {
      id: createId('sub'),
      order: nextOrder,
      name,
      conditionTag: newSubjectCond.trim() || undefined,
      anchorViews: [],
      looseMediaIds: [],
    };
    commitProject({
      ...activeProject,
      subjects: [...activeProject.subjects, newSub],
    });
    setNewSubjectName('');
    setNewSubjectCond('');
    onNotify(`已创建对象「${name}」`);
  };

  const handleAssignSubject = (mediaId: string, subjectId: string | undefined, pinId?: string) => {
    if (!activeProject || !activeProject.media[mediaId]) return;
    const nextSubjects = activeProject.subjects.map((s) => ({
      ...s,
      looseMediaIds: s.looseMediaIds.filter((id) => id !== mediaId),
      anchorViews: s.anchorViews.map((v) => ({
        ...v,
        pins: v.pins.map((p) => ({
          ...p,
          mediaIds: p.mediaIds.filter((id) => id !== mediaId),
        })),
      })),
    }));
    let nextInbox = activeProject.inboxMediaIds.filter((id) => id !== mediaId);

    if (subjectId) {
      const targetSub = nextSubjects.find((s) => s.id === subjectId);
      if (targetSub) {
        if (pinId) {
          for (const v of targetSub.anchorViews) {
            const targetPin = v.pins.find((p) => p.id === pinId);
            if (targetPin) {
              targetPin.mediaIds.push(mediaId);
              break;
            }
          }
        } else {
          targetSub.looseMediaIds.push(mediaId);
        }
      }
    } else {
      nextInbox = [...nextInbox, mediaId];
    }

    const cur = activeProject.media[mediaId];
    commitProject({
      ...activeProject,
      subjects: nextSubjects,
      inboxMediaIds: nextInbox,
      media: {
        ...activeProject.media,
        [mediaId]: {
          ...cur,
          subjectId,
          pinId,
          role: pinId && cur.role === 'unclassified' ? 'closeup' : cur.role,
        },
      },
    });
  };

  const handleSetAsAnchorView = (mediaId: string, subjectId: string) => {
    if (!activeProject) return;
    const nextSubjects = activeProject.subjects.map((s) => {
      if (s.id !== subjectId) return s;
      if (s.anchorViews.some((v) => v.mediaId === mediaId)) return s;
      return {
        ...s,
        looseMediaIds: s.looseMediaIds.filter((id) => id !== mediaId),
        anchorViews: [
          ...s.anchorViews,
          {
            id: createId('view'),
            title: `全景 ${s.anchorViews.length + 1}`,
            mediaId,
            pins: [],
          },
        ],
      };
    });
    const cur = activeProject.media[mediaId];
    commitProject({
      ...activeProject,
      subjects: nextSubjects,
      media: {
        ...activeProject.media,
        [mediaId]: { ...cur, subjectId, pinId: undefined, role: 'overview' },
      },
    });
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

  const handleCalibrateRecording = (recId: string, photoCapturedAtMs: number) => {
    if (!activeProject) return;
    const nextRecs = activeProject.recordings.map((r) =>
      r.id === recId ? calibrateRecordingToPhoto(r, photoCapturedAtMs) : r,
    );
    const anchoredMedia = attachRecordingAnchors(activeProject.media, nextRecs);
    commitProject({ ...activeProject, recordings: nextRecs, media: anchoredMedia });
    setCalibratingRecId(null);
    onNotify('录音起点已对齐并重算全部锚点');
  };

  /** 第一步：生成 .vpwsurvey.zip 落盘 OPFS */
  const handleBuildPackage = async () => {
    if (!activeProject) return;
    setBuildProgress({ stage: '正在初始化打包…', pct: 2 });
    setStagedPkg(null);
    try {
      const built = await buildSurveyZipPackage(activeProject, {
        lightPack,
        onProgress: (stage, pct) => setBuildProgress({ stage, pct }),
      });
      const nextList = upsertSurveyManifest(built.updatedManifest);
      setProjects(nextList);
      setStagedPkg(built);
      onNotify(`调研包已生成（${formatBytesCompact(built.handle.sizeBytes)}），请点击分享按钮`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包失败');
    } finally {
      setBuildProgress(null);
    }
  };

  /** 第二步：用户手势内零延迟同步拉起 navigator.share（或下载兜底） */
  const handleShareStagedPackage = async () => {
    if (!stagedPkg) return;
    try {
      const file = await stagedPkg.handle.getFile();
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          files: [file],
          title: stagedPkg.handle.fileName,
        });
        onNotify('已调起系统分享面板');
        return;
      }
      // 桌面浏览器等无 Web Share Files 环境回退下载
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
            <button
              type="button"
              className="m-btn m-btn-primary"
              onClick={() => setShowCreateForm((v) => !v)}
            >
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
                断网/冷库环境下也可直接新建项目、拍照片或从相册批量回溯导入，打包后 AirDrop 给 Mac 桌面端。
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
                      <button
                        type="button"
                        className="m-btn m-btn-ghost"
                        onClick={() => void handlePurgeCache(proj.id)}
                      >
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
    (a, b) => a.capturedAtMs - b.capturedAtMs || a.orderIndex - b.orderIndex,
  );
  const breaks = suggestTimelineBreaks(orderedMedia);
  const breakAfterId = new Map(breaks.map((b) => [b.prevMediaId, b]));
  const editingMedia = editingMediaId ? activeProject.media[editingMediaId] : undefined;
  const editingAnchorView = editingMedia
    ? activeProject.subjects.flatMap((s) => s.anchorViews).find((v) => v.mediaId === editingMedia.id)
    : undefined;
  const timestampedPhotos = orderedMedia.filter(
    (m) => !m.excluded && m.kind === 'photo' && m.capturedTimeSource !== 'file_mtime',
  );
  const isLargePack = estimatedBytes > LARGE_PACKAGE_THRESHOLD_BYTES;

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
            <h1 className="m-title" style={{ fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activeProject.title}
            </h1>
            <div className="m-subtitle">
              {activeProject.surveyDate} · {orderedMedia.filter((m) => !m.excluded).length} 素材 · {activeProject.recordings.length} 录音
            </div>
          </div>
        </div>

        {/* 快捷采集工具栏 */}
        <div className="m-survey-capture-bar">
          <button type="button" className="m-btn m-btn-primary" onClick={() => cameraInputRef.current?.click()}>
            拍照片
          </button>
          <button type="button" className="m-btn" onClick={() => galleryInputRef.current?.click()}>
            相册导入
          </button>
          <button type="button" className="m-btn" onClick={() => audioInputRef.current?.click()}>
            导长录音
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

        {/* 子 Tab 切换 */}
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
        {importingStatus && (
          <div className="m-card m-survey-importing">{importingStatus}</div>
        )}

        {/* 时间轴子页 */}
        {detailTab === 'timeline' && (
          orderedMedia.length === 0 ? (
            <section className="m-card" style={{ textAlign: 'center', padding: '26px 16px' }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>暂无素材</div>
              <div className="m-subtitle">
                点击上方「拍照片」或「相册导入」批量选入现场照片与视频，系统会自动按真实拍摄时间排轴并给出分段建议。
              </div>
            </section>
          ) : (
            <div className="m-survey-timeline">
              {orderedMedia.map((item, idx) => {
                const brk = breakAfterId.get(item.id);
                const sub = activeProject.subjects.find((s) => s.id === item.subjectId);
                return (
                  <React.Fragment key={item.id}>
                    <button
                      type="button"
                      className={`m-card m-survey-media-card ${item.excluded ? 'm-survey-media-excluded' : ''}`}
                      onClick={() => setEditingMediaId(item.id)}
                    >
                      <div className="m-survey-thumb">
                        {item.kind === 'photo' && thumbs[item.id] ? (
                          <img src={thumbs[item.id]} alt="" />
                        ) : (
                          <span>{item.kind === 'video' ? '视频' : '图'}</span>
                        )}
                      </div>
                      <div className="m-survey-media-info">
                        <div className="m-survey-media-top">
                          <span className="m-survey-time">
                            {item.capturedTimeSource === 'file_mtime' ? '时间待考' : formatClock(item.capturedAtMs)}
                          </span>
                          {sub ? (
                            <span className="m-survey-badge">{sub.name}</span>
                          ) : (
                            <span className="m-survey-badge">待归位</span>
                          )}
                          {item.role === 'overview' && <span className="m-survey-badge m-survey-badge-ok">全景</span>}
                          {item.dimensions.length > 0 && (
                            <span className="m-survey-badge m-survey-badge-ok">{item.dimensions.length} 尺寸</span>
                          )}
                          {item.recordingAnchor && (
                            <span className="m-survey-badge">
                              🎙 {formatOffsetMMSS(item.recordingAnchor.offsetSec)}
                            </span>
                          )}
                          {item.excluded && <span className="m-survey-badge m-survey-badge-warn">废片</span>}
                        </div>
                        <div className="m-subtitle" style={{ marginTop: 4 }}>
                          {item.caption || item.originalRelPath}
                        </div>
                      </div>
                    </button>

                    {brk && (
                      <div className="m-survey-break-card">
                        <span>
                          检测到
                          {brk.reason === 'time_gap'
                            ? `间隔 ${Math.round(brk.timeGapSec / 60)} 分钟`
                            : brk.reason === 'geo_jump'
                              ? `位移 ${brk.distanceMeters} 米`
                              : `间隔 ${Math.round(brk.timeGapSec / 60)} 分钟且位移 ${brk.distanceMeters} 米`}
                        </span>
                        <button
                          type="button"
                          className="m-btn m-btn-ghost"
                          onClick={() => handleSplitSubjectFromIndex(orderedMedia, idx + 1)}
                        >
                          在此切段建新组
                        </button>
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )
        )}

        {/* 分组与图钉子页 */}
        {detailTab === 'subjects' && (
          <>
            <section className="m-card">
              <div className="m-survey-section-title">新建被测对象 / 区域分组</div>
              <div className="m-survey-input-row">
                <input
                  type="text"
                  className="m-survey-input"
                  placeholder="对象名，如 1号冷库月台"
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                />
                <input
                  type="text"
                  className="m-survey-input"
                  style={{ maxWidth: 110 }}
                  placeholder="工况(空载)"
                  value={newSubjectCond}
                  onChange={(e) => setNewSubjectCond(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="m-btn m-btn-primary"
                style={{ marginTop: 8, width: '100%' }}
                onClick={handleAddSubject}
              >
                <IconPlus size={14} /> 添加分组
              </button>
            </section>

            {activeProject.subjects.map((sub) => {
              const pinCount = sub.anchorViews.reduce((s, v) => s + v.pins.length, 0);
              const mediaCount =
                sub.looseMediaIds.length +
                sub.anchorViews.length +
                sub.anchorViews.reduce((s, v) => s + v.pins.reduce((ps, p) => ps + p.mediaIds.length, 0), 0);
              return (
                <section key={sub.id} className="m-card">
                  <div style={{ fontWeight: 600 }}>
                    {String(sub.order).padStart(2, '0')}_{sub.name}
                    {sub.conditionTag ? ` [${sub.conditionTag}]` : ''}
                  </div>
                  <div className="m-subtitle" style={{ marginTop: 4 }}>
                    {sub.anchorViews.length} 张全景基准图 · {pinCount} 个图钉 · {mediaCount} 条素材
                  </div>
                </section>
              );
            })}
          </>
        )}

        {/* 录音校准与两步式导出子页 */}
        {detailTab === 'export' && (
          <>
            <section className="m-card">
              <div className="m-survey-section-title">外部长录音轨（{activeProject.recordings.length}）</div>
              {activeProject.recordings.length === 0 ? (
                <div className="m-subtitle">尚未导入「语音备忘录」长录音。导入后将自动为每张照片计算 mm:ss 锚点。</div>
              ) : (
                activeProject.recordings.map((rec) => (
                  <div key={rec.id} className="m-survey-rec-row">
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        {rec.title || rec.originalRelPath}
                        {rec.needsCalibration && (
                          <span className="m-survey-badge m-survey-badge-warn" style={{ marginLeft: 6 }}>
                            建议校准起点
                          </span>
                        )}
                      </div>
                      <div className="m-subtitle">
                        {formatClock(rec.startedAtMs)} ~ {formatClock(rec.endedAtMs)}（{Math.round(rec.durationSec)}s）
                      </div>
                    </div>
                    <button
                      type="button"
                      className="m-btn m-btn-ghost"
                      onClick={() => setCalibratingRecId(calibratingRecId === rec.id ? null : rec.id)}
                    >
                      对齐照片时刻
                    </button>
                    {calibratingRecId === rec.id && (
                      <div className="m-survey-calib-list">
                        {timestampedPhotos.length === 0 ? (
                          <div className="m-subtitle">请先导入至少一张带 EXIF 时间的照片</div>
                        ) : (
                          timestampedPhotos.slice(0, 12).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className="m-chip"
                              onClick={() => handleCalibrateRecording(rec.id, p.capturedAtMs)}
                            >
                              对齐到 {formatClock(p.capturedAtMs)} ({p.caption || p.originalRelPath})
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </section>

            <section className="m-card">
              <div className="m-survey-section-title">两步式打包导出（.vpwsurvey.zip）</div>
              <div className="m-subtitle" style={{ marginBottom: 10 }}>
                预计包体大小：<strong>{formatBytesCompact(estimatedBytes)}</strong>（STORE 零重压缩直写 OPFS）
              </div>

              {isLargePack && (
                <div className="m-survey-warn-box">
                  当前包体超过 200 MB，iOS 分享面板传输超大单文件可能触发内存限制。建议勾选「轻包导出」（排除大视频原片，大视频从系统相册单独 AirDrop）。
                </div>
              )}

              <label className="m-survey-checkbox">
                <input
                  type="checkbox"
                  checked={lightPack}
                  onChange={(e) => {
                    setLightPack(e.target.checked);
                    setStagedPkg(null);
                  }}
                />
                <span>轻包导出（排除大视频原片，保留带标图、长录音与 INDEX.md）</span>
              </label>

              {buildProgress && (
                <div className="m-survey-progress">
                  <div className="m-subtitle">{buildProgress.stage} ({buildProgress.pct}%)</div>
                  <div className="m-survey-progress-bar">
                    <div style={{ width: `${buildProgress.pct}%` }} />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                <button
                  type="button"
                  className="m-btn m-btn-primary"
                  disabled={Boolean(buildProgress)}
                  onClick={() => void handleBuildPackage()}
                >
                  {buildProgress ? '正在生成调研包…' : '第 1 步：生成调研包'}
                </button>

                {stagedPkg && (
                  <button
                    type="button"
                    className="m-btn m-survey-share-ready"
                    onClick={() => void handleShareStagedPackage()}
                  >
                    <IconShare size={15} /> 第 2 步：分享 / 存至 iCloud ({formatBytesCompact(stagedPkg.handle.sizeBytes)})
                  </button>
                )}
              </div>
            </section>
          </>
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
          onAssignSubject={handleAssignSubject}
          onSetAsAnchorView={handleSetAsAnchorView}
          onAddPin={handleAddPin}
          onDeletePin={handleDeletePin}
        />
      )}
    </>
  );
};

export default FieldSurveyView;
