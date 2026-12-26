import { formatHHmmss, formatYYYYMMDD } from './naming';
import type { MediaAssetMeta, RecordingTrackMeta } from './types';

export type TimelineMediaFilter = 'all' | 'photo' | 'video' | 'audio';
export type TimelineScopeFilter = 'all' | 'inbox' | 'risk' | 'trash';

export type UnifiedTimelineEntry =
  | {
      entryType: 'media';
      key: string;
      id: string;
      timestampMs: number;
      dayKey: string;
      isDayStart: boolean;
      media: MediaAssetMeta;
      mediaIndex: number;
    }
  | {
      entryType: 'recording';
      key: string;
      id: string;
      timestampMs: number;
      dayKey: string;
      isDayStart: boolean;
      recording: RecordingTrackMeta;
      linkedPhotoCount: number;
    };

export interface TimelineCategoryCounts {
  all: number;
  photo: number;
  video: number;
  audio: number;
  inbox: number;
  risk: number;
}

export function formatLocalDayKey(ms: number, timezoneOffsetMin?: number): string {
  return formatYYYYMMDD(ms, timezoneOffsetMin);
}

export function formatTimeParts(
  ms: number,
  timezoneOffsetMin?: number,
): { hm: string; sec: string; full: string } {
  const raw = formatHHmmss(ms, timezoneOffsetMin);
  const hh = raw.slice(0, 2);
  const mm = raw.slice(2, 4);
  const ss = raw.slice(4, 6);
  return { hm: `${hh}:${mm}`, sec: `:${ss}`, full: `${hh}:${mm}:${ss}` };
}

export function formatDurationCompact(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}h${m}m` : `${h}h`;
  return s > 0 ? `${m}m${s}s` : `${m}m`;
}

export function buildMediaDisplayTitle(item: MediaAssetMeta): string {
  const trimmedCaption = item.caption?.trim();
  if (trimmedCaption) return trimmedCaption;

  if (item.role === 'overview') return '全景基准图';
  if (item.extractedFromVideo) {
    return `视频截帧 ${Math.round(item.extractedFromVideo.frameTimeSec)}s`;
  }
  if (item.kind === 'video') {
    const dur = formatDurationCompact(item.durationSec);
    return dur ? `现场视频 · ${dur}` : '现场视频';
  }
  if (item.kind === 'audio') {
    const dur = formatDurationCompact(item.durationSec);
    return dur ? `现场语音备注 · ${dur}` : '现场语音备注';
  }
  if (item.dimensions.length > 0) {
    const summary = item.dimensions
      .map((d) => (d.value !== null ? `${d.value}${d.unit}` : '待读尺'))
      .slice(0, 2)
      .join(' / ');
    return `尺寸特写 · ${summary}`;
  }
  return '现场照片';
}

export function buildUnifiedTimeline(
  orderedMedia: MediaAssetMeta[],
  recordings: RecordingTrackMeta[],
  category: TimelineMediaFilter,
  scope: TimelineScopeFilter,
  timezoneOffsetMin?: number,
): { entries: UnifiedTimelineEntry[]; counts: TimelineCategoryCounts } {
  let photoCount = 0;
  let videoCount = 0;
  let shortAudioCount = 0;
  let inboxCount = 0;
  let riskCount = 0;
  const linkedByRecId = new Map<string, number>();

  for (const item of orderedMedia) {
    if (item.excluded) continue;
    if (item.kind === 'photo') photoCount += 1;
    else if (item.kind === 'video') videoCount += 1;
    else if (item.kind === 'audio') shortAudioCount += 1;

    if (!item.subjectId && !item.excluded) inboxCount += 1;
    if (item.tags.includes('risk')) riskCount += 1;

    const recId = item.recordingAnchor?.recordingId;
    if (recId) {
      linkedByRecId.set(recId, (linkedByRecId.get(recId) ?? 0) + 1);
    }
  }

  const counts: TimelineCategoryCounts = {
    all: photoCount + videoCount + shortAudioCount + recordings.length,
    photo: photoCount,
    video: videoCount,
    audio: shortAudioCount + recordings.length,
    inbox: inboxCount,
    risk: riskCount,
  };

  // 将长录音按 startedAtMs 穿插进保持用户手动 orderIndex 顺序的媒体序列中
  const sortedRecs = [...recordings].sort((a, b) => a.startedAtMs - b.startedAtMs);
  const rawMerged: Array<
    | { entryType: 'media'; media: MediaAssetMeta; mediaIndex: number; timestampMs: number }
    | { entryType: 'recording'; recording: RecordingTrackMeta; linkedPhotoCount: number; timestampMs: number }
  > = [];

  let recCursor = 0;
  for (let i = 0; i < orderedMedia.length; i++) {
    const media = orderedMedia[i];
    while (recCursor < sortedRecs.length && sortedRecs[recCursor].startedAtMs <= media.capturedAtMs) {
      const rec = sortedRecs[recCursor];
      rawMerged.push({
        entryType: 'recording',
        recording: rec,
        linkedPhotoCount: linkedByRecId.get(rec.id) ?? 0,
        timestampMs: rec.startedAtMs,
      });
      recCursor += 1;
    }
    rawMerged.push({
      entryType: 'media',
      media,
      mediaIndex: i,
      timestampMs: media.capturedAtMs,
    });
  }
  while (recCursor < sortedRecs.length) {
    const rec = sortedRecs[recCursor];
    rawMerged.push({
      entryType: 'recording',
      recording: rec,
      linkedPhotoCount: linkedByRecId.get(rec.id) ?? 0,
      timestampMs: rec.startedAtMs,
    });
    recCursor += 1;
  }

  const filtered = rawMerged.filter((item) => {
    if (item.entryType === 'recording') {
      if (scope !== 'all') return false;
      return category === 'all' || category === 'audio';
    }
    const { media } = item;
    if (category !== 'all' && media.kind !== category) return false;
    if (scope === 'trash') return Boolean(media.excluded);
    if (media.excluded) return false;
    if (scope === 'inbox') return !media.subjectId;
    if (scope === 'risk') return media.tags.includes('risk');
    return true;
  });

  let prevDayKey: string | null = null;
  const entries: UnifiedTimelineEntry[] = filtered.map((item) => {
    const dayKey = formatLocalDayKey(item.timestampMs, timezoneOffsetMin);
    const isDayStart = prevDayKey === null || prevDayKey !== dayKey;
    prevDayKey = dayKey;
    if (item.entryType === 'recording') {
      return {
        entryType: 'recording',
        key: `rec:${item.recording.id}`,
        id: item.recording.id,
        timestampMs: item.timestampMs,
        dayKey,
        isDayStart,
        recording: item.recording,
        linkedPhotoCount: item.linkedPhotoCount,
      };
    }
    return {
      entryType: 'media',
      key: `media:${item.media.id}`,
      id: item.media.id,
      timestampMs: item.timestampMs,
      dayKey,
      isDayStart,
      media: item.media,
      mediaIndex: item.mediaIndex,
    };
  });

  return { entries, counts };
}
