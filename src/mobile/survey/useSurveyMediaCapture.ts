import { useCallback } from 'react';
import {
  assignMediaBatchToSubject,
  attachRecordingAnchors,
  blobToSliceable,
  computeContentFingerprint,
  promoteMediaToAnchorView,
  type MediaAssetMeta,
  type SurveyManifestV1,
} from '../../utils/fieldSurvey';
import { saveMediaBlob } from './mediaVault';
import { createId } from './surveyStore';

interface UseSurveyMediaCaptureOptions {
  activeProject: SurveyManifestV1 | null;
  commitProject: (updated: SurveyManifestV1) => void;
  onOpenEditor: (mediaId: string) => void;
  onNotify: (msg: string) => void;
}

export function useSurveyMediaCapture({
  activeProject,
  commitProject,
  onOpenEditor,
  onNotify,
}: UseSurveyMediaCaptureOptions) {
  const captureVideoFrame = useCallback(
    async (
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
      onOpenEditor(frameId);
      onNotify(asAnchorView ? '已截帧并设为全景底图' : '已截取特写帧，可直接拉尺寸线');
    },
    [activeProject, commitProject, onNotify, onOpenEditor],
  );

  const addVoiceNote = useCallback(
    async (parentItem: MediaAssetMeta, audioBlob: Blob, durationSec: number, ext: string) => {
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
        voiceParentId: parentItem.id,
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
    },
    [activeProject, commitProject, onNotify],
  );

  return { captureVideoFrame, addVoiceNote };
}
