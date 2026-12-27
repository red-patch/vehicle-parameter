import { mergeImportOrder } from '../../utils/fieldSurvey/timelineMatrix';
import { useCallback, useState } from 'react';
import {
  attachRecordingAnchors,
  blobToSliceable,
  computeContentFingerprint,
  inferSurveyDate,
  parseIsoBmffMetadata,
  parsePhotoExifMetadata,
  planIncrementalImport,
  type MediaAssetMeta,
  type RecordingTrackMeta,
  type SurveyManifestV1,
} from '../../utils/fieldSurvey';
import { saveMediaBlob } from './mediaVault';
import { createId } from './surveyStore';
import { getCurrentGeoPoint } from './haptics';

function detectFileKind(file: File): 'photo' | 'video' | 'audio' {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  if (mime.startsWith('video/') || /\.(mov|mp4|m4v|3gp)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(m4a|mp3|wav|aac|ogg)$/.test(name)) return 'audio';
  return 'photo';
}

interface UseSurveyImportOptions {
  activeProject: SurveyManifestV1 | null;
  commitProject: (updated: SurveyManifestV1) => void;
  onCacheRestored: (projectId: string) => void;
  onNotify: (msg: string) => void;
}

export function useSurveyImport({
  activeProject,
  commitProject,
  onCacheRestored,
  onNotify,
}: UseSurveyImportOptions) {
  const [importingStatus, setImportingStatus] = useState<string | null>(null);

  const importMediaFiles = useCallback(
    async (fileList: FileList | readonly File[] | null, fromCamera = false) => {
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

        const plan = planIncrementalImport(activeProject, incoming, fromCamera ? undefined : () => createId('sub'));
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
        const nextSubjects = [...activeProject.subjects, ...plan.newSubjects].map((s) => ({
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

        const anchoredMedia = attachRecordingAnchors(mergeImportOrder(nextMedia, new Set(accepted.map(m => m.id))), activeProject.recordings);
        const inferredDate = inferSurveyDate(anchoredMedia, activeProject.createdAtMs);
        commitProject({
          ...activeProject,
          surveyDate: inferredDate,
          subjects: nextSubjects,
          inboxMediaIds: nextInbox,
          media: anchoredMedia,
        });
        onCacheRestored(activeProject.id);

        const skipMsg = plan.skippedDuplicateIds.length > 0 ? `，自动跳过 ${plan.skippedDuplicateIds.length} 个重复项` : '';
        const groups = new Set(Object.values(plan.suggestedSubjectByMediaId)).size;
        const grouped = groups ? `，归入 ${groups} 组` : '';
        const pending = plan.inboxMediaIds.length ? `，${plan.inboxMediaIds.length} 条待归位` : '';
        onNotify(`已导入 ${accepted.length} 条${grouped}${pending}${skipMsg}`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '导入失败');
      } finally {
        setImportingStatus(null);
      }
    },
    [activeProject, commitProject, onCacheRestored, onNotify],
  );

  const importRecordings = useCallback(
    async (fileList: FileList | null) => {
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
        onCacheRestored(activeProject.id);
        onNotify(`已导入 ${files.length} 条长录音并刷新锚点`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '录音导入失败');
      } finally {
        setImportingStatus(null);
      }
    },
    [activeProject, commitProject, onCacheRestored, onNotify],
  );

  return { importingStatus, importMediaFiles, importRecordings };
}
