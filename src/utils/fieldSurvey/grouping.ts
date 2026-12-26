import type {
  GeoPoint,
  MediaAssetMeta,
  RecordingTrackMeta,
  SliceableBinary,
  SurveyManifestV1,
  SurveySubject,
  TimelineBreakSuggestion,
} from './types';
import { formatYYYYMMDD } from './naming';

const EARTH_RADIUS_M = 6_371_000;
const FINGERPRINT_SAMPLE_BYTES = 4096;

/** 计算两点 GPS 坐标的球面 Haversine 距离（米） */
export function haversineDistanceMeters(
  a: Pick<GeoPoint, 'lat' | 'lng'>,
  b: Pick<GeoPoint, 'lat' | 'lng'>,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 基于文件大小 + 首尾 4KB 的快速内容指纹（FNV-1a 双 32-bit 通道，不依赖 WebCrypto）
 * 用于增量后补导入自动去重，绝不读取整个大视频。
 */
export async function computeContentFingerprint(source: SliceableBinary): Promise<string> {
  const headEnd = Math.min(source.size, FINGERPRINT_SAMPLE_BYTES);
  const head = await source.slice(0, headEnd);
  const tailStart = Math.max(headEnd, source.size - FINGERPRINT_SAMPLE_BYTES);
  const tail = tailStart < source.size ? await source.slice(tailStart, source.size) : new Uint8Array(0);

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;

  const mix = (chunk: Uint8Array) => {
    for (let i = 0; i < chunk.byteLength; i++) {
      const b = chunk[i];
      h1 ^= b;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= b ^ (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
  };

  mix(head);
  mix(tail);

  return `${source.size.toString(16)}_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export interface TimelineBreakOptions {
  /** 时间断档阈值（秒），默认 15 分钟 = 900s */
  timeGapSec?: number;
  /** GPS 位移阈值（米），默认 200m */
  distanceMeters?: number;
}

/**
 * 按拍摄时间升序扫描媒体列表，自动给出分段建议：
 * - 相邻素材时间断档 > 15 分钟
 * - 或 GPS Haversine 距离 > 200 米
 * 无原始拍摄时间（file_mtime）的素材不参与自动切段判断，避免误触发。
 */
export function suggestTimelineBreaks(
  items: MediaAssetMeta[],
  options: TimelineBreakOptions = {},
): TimelineBreakSuggestion[] {
  const timeThresholdSec = options.timeGapSec ?? 15 * 60;
  const distThresholdM = options.distanceMeters ?? 200;

  const valid = items
    .filter((m) => !m.excluded && m.capturedTimeSource !== 'file_mtime')
    .sort((a, b) => a.capturedAtMs - b.capturedAtMs);

  const suggestions: TimelineBreakSuggestion[] = [];
  for (let i = 0; i < valid.length - 1; i++) {
    const prev = valid[i];
    const next = valid[i + 1];
    const timeGapSec = Math.max(0, (next.capturedAtMs - prev.capturedAtMs) / 1000);
    const distanceMeters =
      prev.geo && next.geo ? Math.round(haversineDistanceMeters(prev.geo, next.geo)) : undefined;

    const isTimeGap = timeGapSec > timeThresholdSec;
    const isGeoJump = distanceMeters !== undefined && distanceMeters > distThresholdM;

    if (isTimeGap || isGeoJump) {
      suggestions.push({
        afterIndex: i,
        prevMediaId: prev.id,
        nextMediaId: next.id,
        reason: isTimeGap && isGeoJump ? 'both' : isTimeGap ? 'time_gap' : 'geo_jump',
        timeGapSec: Math.round(timeGapSec),
        distanceMeters,
      });
    }
  }
  return suggestions;
}

/** 计算指定拍摄时刻在外部长录音轨上的偏移锚点（秒） */
export function computeRecordingAnchor(
  capturedAtMs: number,
  recordings: RecordingTrackMeta[],
): { recordingId: string; offsetSec: number } | undefined {
  for (const rec of recordings) {
    if (capturedAtMs >= rec.startedAtMs && capturedAtMs <= rec.endedAtMs) {
      return {
        recordingId: rec.id,
        offsetSec: Math.max(0, Math.round((capturedAtMs - rec.startedAtMs) / 1000)),
      };
    }
  }
  return undefined;
}

/** 为项目内全部带真实拍摄时间的媒体重算长录音锚点 */
export function attachRecordingAnchors(
  mediaMap: Record<string, MediaAssetMeta>,
  recordings: RecordingTrackMeta[],
): Record<string, MediaAssetMeta> {
  const next: Record<string, MediaAssetMeta> = {};
  for (const [id, item] of Object.entries(mediaMap)) {
    if (item.capturedTimeSource === 'file_mtime') {
      next[id] = { ...item, recordingAnchor: undefined };
    } else {
      const anchor = computeRecordingAnchor(item.capturedAtMs, recordings);
      next[id] = { ...item, recordingAnchor: anchor };
    }
  }
  return next;
}

/**
 * 将长录音起点一键对齐到某张照片的拍摄时刻（解决 iPhone 语音备忘录导出时间偏移）
 */
export function calibrateRecordingToPhoto(
  recording: RecordingTrackMeta,
  photoCapturedAtMs: number,
): RecordingTrackMeta {
  const durationMs = Math.round(recording.durationSec * 1000);
  return {
    ...recording,
    startedAtMs: photoCapturedAtMs,
    endedAtMs: photoCapturedAtMs + durationMs,
    timeSource: 'manual',
    needsCalibration: false,
  };
}

/**
 * 推导项目真实调研发生日期（YYYY-MM-DD）：
 * 优先取最早一条非 file_mtime 有效素材的历史拍摄日期，避免事后补录导致日期错位。
 */
export function inferSurveyDate(
  mediaMap: Record<string, MediaAssetMeta>,
  fallbackMs: number,
  timezoneOffsetMin?: number,
): string {
  const active = Object.values(mediaMap).filter((m) => !m.excluded);
  const trustworthy = active.filter((m) => m.capturedTimeSource !== 'file_mtime');
  const pool = trustworthy.length > 0 ? trustworthy : active;
  if (pool.length === 0) {
    return formatYYYYMMDD(fallbackMs, timezoneOffsetMin);
  }
  const earliest = pool.reduce((min, cur) => (cur.capturedAtMs < min.capturedAtMs ? cur : min));
  return formatYYYYMMDD(earliest.capturedAtMs, timezoneOffsetMin);
}

export interface IncrementalImportPlan {
  /** 因指纹重复而自动跳过的媒体 ID */
  skippedDuplicateIds: string[];
  newSubjects: SurveySubject[];
  /** 建议直接归入分组的映射（mediaId -> subjectId） */
  suggestedSubjectByMediaId: Record<string, string>;
  /** 建议放入待归位槽的媒体 ID（含无 EXIF 转发图与不在已有对象时间跨度内的新素材） */
  inboxMediaIds: string[];
}

/**
 * 已有项目增量追补规划：
 * 1. 按 contentFingerprint 自动去重；
 * 2. 无原始拍摄时间（file_mtime）的转发素材强制进入待归位槽；
 * 3. 带真实历史时间戳的新素材，若落入已有某 SurveySubject 的拍摄时间跨度内，建议归入该分组。
 */
export function planIncrementalImport(
  manifest: SurveyManifestV1,
  incoming: MediaAssetMeta[],
  createSubjectId?: () => string,
): IncrementalImportPlan {
  const existingFingerprints = new Set(
    Object.values(manifest.media).map((m) => m.contentFingerprint),
  );

  // 计算每个既有对象的时间跨度（仅统计非 file_mtime 且未排除的素材）
  const subjectSpans: Array<{ subjectId: string; minMs: number; maxMs: number }> = [];
  for (const subject of manifest.subjects) {
    const ids = new Set<string>(subject.looseMediaIds);
    for (const view of subject.anchorViews) {
      ids.add(view.mediaId);
      for (const pin of view.pins) {
        for (const mid of pin.mediaIds) ids.add(mid);
      }
    }
    const times = [...ids]
      .map((id) => manifest.media[id])
      .filter((m): m is MediaAssetMeta => Boolean(m) && !m.excluded && m.capturedTimeSource !== 'file_mtime')
      .map((m) => m.capturedAtMs);
    if (times.length > 0) {
      subjectSpans.push({
        subjectId: subject.id,
        minMs: Math.min(...times),
        maxMs: Math.max(...times),
      });
    }
  }

  const skippedDuplicateIds: string[] = [];
  const suggestedSubjectByMediaId: Record<string, string> = {};
  const inboxMediaIds: string[] = [];

  for (const item of incoming) {
    if (existingFingerprints.has(item.contentFingerprint)) {
      skippedDuplicateIds.push(item.id);
      continue;
    }
    existingFingerprints.add(item.contentFingerprint);

    if (item.capturedTimeSource === 'file_mtime') {
      inboxMediaIds.push(item.id);
      continue;
    }

    const matchedSpan = subjectSpans.find(
      (s) => item.capturedAtMs >= s.minMs && item.capturedAtMs <= s.maxMs,
    );
    if (matchedSpan) {
      suggestedSubjectByMediaId[item.id] = matchedSpan.subjectId;
    } else {
      inboxMediaIds.push(item.id);
    }
  }

  const newSubjects: SurveySubject[] = [];
  if (createSubjectId && incoming.length - skippedDuplicateIds.length > 1) {
    const pending = new Set(inboxMediaIds);
    const candidates = incoming.filter(m => pending.has(m.id) && !m.excluded &&
      m.kind !== 'audio' && m.capturedTimeSource !== 'file_mtime').sort((a,b)=>a.capturedAtMs-b.capturedAtMs);
    const starts = new Set(suggestTimelineBreaks(candidates).map(b=>b.nextMediaId));
    let current: SurveySubject | undefined;
    for (const item of candidates) {
      if (!current || starts.has(item.id)) {
        const order = manifest.subjects.length + newSubjects.length + 1;
        current = {id:createSubjectId(), order, name:'分组 '+order, anchorViews:[], looseMediaIds:[]};
        newSubjects.push(current);
      }
      suggestedSubjectByMediaId[item.id] = current.id;
      pending.delete(item.id);
    }
    inboxMediaIds.splice(0, inboxMediaIds.length, ...pending);
  }
  return {
    newSubjects,
    skippedDuplicateIds,
    suggestedSubjectByMediaId,
    inboxMediaIds,
  };
}
