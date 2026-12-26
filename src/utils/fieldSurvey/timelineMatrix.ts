import type { MediaAssetMeta } from './types';
import type { UnifiedTimelineEntry } from './timelineView';

type MediaEntry = Extract<UnifiedTimelineEntry, { entryType: 'media' }>;
type MatrixRow =
  | Extract<UnifiedTimelineEntry, { entryType: 'recording' }>
  | {
      entryType: 'block';
      key: string;
      dayKey: string;
      bucket: number;
      recordingId?: string;
      items: MediaEntry[];
    };

// 只合并相邻项。拖动后允许重复出现同一时段，不按时间重排已有素材。
export function matrixRows(
  entries: UnifiedTimelineEntry[],
  minutes: number | 'auto',
  starts: Set<string>,
) {
  const rows: MatrixRow[] = [];
  for (const entry of entries) {
    if (entry.entryType === 'recording') {
      rows.push(entry);
      continue;
    }
    const known = entry.media.capturedTimeSource !== 'file_mtime';
    const bucket = known && minutes !== 'auto' ? Math.floor(entry.timestampMs / (minutes * 60000)) : -1;
    const dayKey = known ? entry.dayKey : '';
    const recordingId = known ? entry.media.recordingAnchor?.recordingId : undefined;
    const last = rows.at(-1);
    const previous = last?.entryType === 'block' ? last.items.at(-1) : undefined;
    // 自动模式按连续拍摄归段，手动时仍使用整点刻度。
    const continuous =
      minutes !== 'auto' ||
      !previous ||
      (previous.media.subjectId === entry.media.subjectId &&
        (!known ||
          (Math.abs(previous.timestampMs - entry.timestampMs) <= 5 * 60000 &&
            last?.entryType === 'block' &&
            Math.abs(last.items[0].timestampMs - entry.timestampMs) <= 15 * 60000)));
    if (
      continuous &&
      last?.entryType === 'block' &&
      last.dayKey === dayKey &&
      last.bucket === bucket &&
      last.recordingId === recordingId &&
      !starts.has(entry.id)
    ) {
      last.items.push(entry);
    } else {
      rows.push({ entryType: 'block', key: entry.key, dayKey, bucket, recordingId, items: [entry] });
    }
  }
  return rows;
}

export function mergeImportOrder(media: Record<string, MediaAssetMeta>, added: Set<string>) {
  if (!added.size) return media;
  const time = (m: MediaAssetMeta) => (m.capturedTimeSource === 'file_mtime' ? Infinity : m.capturedAtMs);
  const existing = Object.values(media)
    .filter((m) => !added.has(m.id))
    .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs);
  const incoming = Object.values(media)
    .filter((m) => added.has(m.id))
    .sort((a, b) => time(a) - time(b));
  const merged: MediaAssetMeta[] = [];
  let i = 0;
  for (const item of existing) {
    while (i < incoming.length && time(incoming[i]) < time(item)) merged.push(incoming[i++]);
    merged.push(item);
  }
  return Object.fromEntries(
    merged.concat(incoming.slice(i)).map((item, orderIndex) => [item.id, { ...item, orderIndex }]),
  );
}
