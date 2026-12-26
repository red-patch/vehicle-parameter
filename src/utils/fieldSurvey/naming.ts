import type {
  DimensionAnnotation,
  MediaAssetMeta,
  SurveyFindingTag,
  SurveyManifestV1,
  SurveyMediaRole,
  SurveySubject,
} from './types';

const ROLE_LABELS: Record<SurveyMediaRole, string> = {
  overview: '全景',
  closeup: '特写',
  video: '视频',
  voice_note: '语音',
  unclassified: '未分类',
};

const TAG_PRIORITY: readonly SurveyFindingTag[] = ['risk', 'question', 'highlight'];

const TAG_LABELS: Record<SurveyFindingTag, string> = {
  risk: '风险',
  question: '疑问',
  highlight: '亮点',
};

const MAX_STEM_LENGTH = 64;

/** 清洗路径段：去除非法字符与控制字符，折叠连续空格/下划线 */
export function sanitizeFilenameSegment(input: string, maxLen?: number): string {
  const cleaned = input
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/[\s_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (maxLen !== undefined && cleaned.length > maxLen) {
    return cleaned.slice(0, maxLen).replace(/_+$/g, '');
  }
  return cleaned;
}

/** 提取小写扩展名（不含点），默认回退 jpg */
export function extractFileExtension(relPath: string, fallback = 'jpg'): string {
  const base = relPath.split('/').pop() ?? relPath;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return fallback;
  const ext = base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  return ext || fallback;
}

/** 格式化 HHmmss；支持传入固定时区偏移（分钟，UTC+8 为 +480）用于确定性测试 */
export function formatHHmmss(ms: number, timezoneOffsetMin?: number): string {
  const date =
    timezoneOffsetMin !== undefined
      ? new Date(ms + timezoneOffsetMin * 60_000)
      : new Date(ms);
  const hh = String(timezoneOffsetMin !== undefined ? date.getUTCHours() : date.getHours()).padStart(2, '0');
  const mm = String(timezoneOffsetMin !== undefined ? date.getUTCMinutes() : date.getMinutes()).padStart(2, '0');
  const ss = String(timezoneOffsetMin !== undefined ? date.getUTCSeconds() : date.getSeconds()).padStart(2, '0');
  return `${hh}${mm}${ss}`;
}

export function formatYYYYMMDD(ms: number, timezoneOffsetMin?: number): string {
  const date =
    timezoneOffsetMin !== undefined
      ? new Date(ms + timezoneOffsetMin * 60_000)
      : new Date(ms);
  const y = timezoneOffsetMin !== undefined ? date.getUTCFullYear() : date.getFullYear();
  const m = String((timezoneOffsetMin !== undefined ? date.getUTCMonth() : date.getMonth()) + 1).padStart(2, '0');
  const d = String(timezoneOffsetMin !== undefined ? date.getUTCDate() : date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatNumberCompact(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

/** 构造尺寸摘要：最多取前 2 条有值标线；若同单位拼成 325x85mm，否则 325mm_1.2m；全待读数输出 待看尺读数 */
export function summarizeDimensions(dimensions: DimensionAnnotation[]): string | undefined {
  if (dimensions.length === 0) return undefined;
  const valued = dimensions.filter((d) => d.value !== null && Number.isFinite(d.value));
  if (valued.length === 0) {
    return dimensions.some((d) => d.confidence === 'pending_scale_read') ? '待看尺读数' : undefined;
  }
  const top = valued.slice(0, 2);
  if (top.length === 2 && top[0].unit === top[1].unit) {
    return `${formatNumberCompact(top[0].value!)}x${formatNumberCompact(top[1].value!)}${top[0].unit}`;
  }
  return top.map((d) => `${formatNumberCompact(d.value!)}${d.unit}`).join('_');
}

export interface FormatMediaFilenameOptions {
  seqNumber: number;
  pinNumber?: number;
  /** 输出扩展名覆盖（例如 HEIC 烘焙带标图后输出 jpg） */
  outputExt?: string;
  timezoneOffsetMin?: number;
}

/**
 * 拼装规范文件名：
 * {三位序号}_{HHmmss|时间待考}[_#{图钉号}]_{角色}[_{尺寸摘要或简注}][_{定性标签}].{ext}
 */
export function formatMediaFilename(
  item: MediaAssetMeta,
  options: FormatMediaFilenameOptions,
): string {
  const seq = String(Math.max(1, options.seqNumber)).padStart(3, '0');
  const timePart =
    item.capturedTimeSource === 'file_mtime'
      ? '时间待考'
      : formatHHmmss(item.capturedAtMs, options.timezoneOffsetMin);

  const parts: string[] = [seq, timePart];

  if (options.pinNumber !== undefined && options.pinNumber > 0) {
    parts.push(`#${options.pinNumber}`);
  }

  const baseRole = ROLE_LABELS[item.role] ?? '未分类';
  if ((item.role === 'video' || item.role === 'voice_note') && item.durationSec !== undefined) {
    parts.push(`${baseRole}_${Math.max(1, Math.round(item.durationSec))}s`);
  } else {
    parts.push(baseRole);
  }

  const dimSummary = summarizeDimensions(item.dimensions);
  if (dimSummary) {
    parts.push(sanitizeFilenameSegment(dimSummary));
  } else if (item.caption && item.caption.trim()) {
    const shortCaption = sanitizeFilenameSegment(item.caption.trim(), 12);
    if (shortCaption) parts.push(shortCaption);
  }

  const topTag = TAG_PRIORITY.find((t) => item.tags.includes(t));
  if (topTag) {
    parts.push(TAG_LABELS[topTag]);
  }

  const stem = sanitizeFilenameSegment(parts.join('_'), MAX_STEM_LENGTH);
  const ext = options.outputExt ?? extractFileExtension(item.originalRelPath, item.kind === 'photo' ? 'jpg' : item.kind === 'video' ? 'mp4' : 'm4a');
  return `${stem}.${ext}`;
}

export function formatSubjectFolderName(subject: Pick<SurveySubject, 'order' | 'name' | 'conditionTag'>): string {
  const order = String(Math.max(1, subject.order)).padStart(2, '0');
  const name = sanitizeFilenameSegment(subject.name || `对象${order}`, 32) || `对象${order}`;
  const cond = subject.conditionTag ? sanitizeFilenameSegment(subject.conditionTag, 16) : '';
  return cond ? `${order}_${name}_${cond}` : `${order}_${name}`;
}

export function formatProjectRootFolderName(
  manifest: Pick<SurveyManifestV1, 'title' | 'surveyDate' | 'createdAtMs'>,
  timezoneOffsetMin?: number,
): string {
  const datePart = manifest.surveyDate || formatYYYYMMDD(manifest.createdAtMs, timezoneOffsetMin);
  const titlePart = sanitizeFilenameSegment(manifest.title || '现场调研', 40) || '现场调研';
  return `${datePart}_${titlePart}`;
}

export interface ExportPathPlan {
  /** mediaId -> 主目录导出相对路径 */
  mediaExportedPaths: Record<string, string>;
  /** mediaId -> _originals/ 备份相对路径（所有非排除媒体均有） */
  mediaOriginalBackupPaths: Record<string, string>;
  /** recordingId -> recordings/ 导出相对路径 */
  recordingExportedPaths: Record<string, string>;
}

/** 判断某张照片是否需要烘焙带标图（挂有图钉的全景底图，或含矢量尺寸线的特写图） */
export function mediaNeedsBakedAnnotation(
  mediaId: string,
  manifest: SurveyManifestV1,
): boolean {
  const item = manifest.media[mediaId];
  if (!item || item.kind !== 'photo') return false;
  if (item.dimensions.length > 0) return true;
  for (const subject of manifest.subjects) {
    for (const view of subject.anchorViews) {
      if (view.mediaId === mediaId && view.pins.length > 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 为整个 SurveyManifestV1 规划确定性、无重名的导出相对路径表
 */
export function buildExportPathPlan(
  manifest: SurveyManifestV1,
  timezoneOffsetMin?: number,
): ExportPathPlan {
  const mediaExportedPaths: Record<string, string> = {};
  const mediaOriginalBackupPaths: Record<string, string> = {};
  const recordingExportedPaths: Record<string, string> = {};
  const usedPaths = new Set<string>();

  const claimUnique = (candidate: string): string => {
    if (!usedPaths.has(candidate)) {
      usedPaths.add(candidate);
      return candidate;
    }
    const dot = candidate.lastIndexOf('.');
    const base = dot > 0 ? candidate.slice(0, dot) : candidate;
    const ext = dot > 0 ? candidate.slice(dot) : '';
    let suffix = 2;
    while (usedPaths.has(`${base}_${suffix}${ext}`)) {
      suffix++;
    }
    const unique = `${base}_${suffix}${ext}`;
    usedPaths.add(unique);
    return unique;
  };

  // 构建 pinId -> pinNumber 映射
  const pinNumberById = new Map<string, number>();
  for (const subject of manifest.subjects) {
    for (const view of subject.anchorViews) {
      for (const pin of view.pins) {
        pinNumberById.set(pin.id, pin.number);
      }
    }
  }

  const orderedSubjects = [...manifest.subjects].sort((a, b) => a.order - b.order);
  const assignedMediaIds = new Set<string>();

  for (const subject of orderedSubjects) {
    const folder = formatSubjectFolderName(subject);
    const subjectMediaIds: string[] = [];

    for (const view of subject.anchorViews) {
      if (!subjectMediaIds.includes(view.mediaId)) subjectMediaIds.push(view.mediaId);
      for (const pin of view.pins) {
        for (const mid of pin.mediaIds) {
          if (!subjectMediaIds.includes(mid)) subjectMediaIds.push(mid);
        }
      }
    }
    for (const mid of subject.looseMediaIds) {
      if (!subjectMediaIds.includes(mid)) subjectMediaIds.push(mid);
    }

    const activeItems = subjectMediaIds
      .filter((id) => !assignedMediaIds.has(id))
      .map((id) => manifest.media[id])
      .filter((m): m is MediaAssetMeta => Boolean(m) && !m.excluded)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs);

    activeItems.forEach((item, idx) => {
      assignedMediaIds.add(item.id);
      const pinNumber = item.pinId ? pinNumberById.get(item.pinId) : undefined;
      const needsBake = mediaNeedsBakedAnnotation(item.id, manifest);
      const origExt = extractFileExtension(item.originalRelPath, item.kind === 'photo' ? 'jpg' : item.kind === 'video' ? 'mp4' : 'm4a');
      const fileName = formatMediaFilename(item, {
        seqNumber: idx + 1,
        pinNumber,
        outputExt: needsBake ? 'jpg' : origExt,
        timezoneOffsetMin,
      });
      const relPath = claimUnique(`${folder}/${fileName}`);
      mediaExportedPaths[item.id] = relPath;

      const origFileName = formatMediaFilename(item, {
        seqNumber: idx + 1,
        pinNumber,
        outputExt: origExt,
        timezoneOffsetMin,
      });
      mediaOriginalBackupPaths[item.id] = claimUnique(`_originals/${folder}__${origFileName}`);
    });
  }

  // 待归位槽素材（若有未排除项，输出到 00_待归位/）
  const inboxItems = manifest.inboxMediaIds
    .filter((id) => !assignedMediaIds.has(id))
    .map((id) => manifest.media[id])
    .filter((m): m is MediaAssetMeta => Boolean(m) && !m.excluded)
    .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs);

  inboxItems.forEach((item, idx) => {
    const needsBake = mediaNeedsBakedAnnotation(item.id, manifest);
    const origExt = extractFileExtension(item.originalRelPath, item.kind === 'photo' ? 'jpg' : item.kind === 'video' ? 'mp4' : 'm4a');
    const fileName = formatMediaFilename(item, {
      seqNumber: idx + 1,
      outputExt: needsBake ? 'jpg' : origExt,
      timezoneOffsetMin,
    });
    mediaExportedPaths[item.id] = claimUnique(`00_待归位/${fileName}`);
    const origFileName = formatMediaFilename(item, {
      seqNumber: idx + 1,
      outputExt: origExt,
      timezoneOffsetMin,
    });
    mediaOriginalBackupPaths[item.id] = claimUnique(`_originals/00_待归位__${origFileName}`);
  });

  // 外部长录音
  const sortedRecs = [...manifest.recordings].sort((a, b) => a.startedAtMs - b.startedAtMs);
  for (const rec of sortedRecs) {
    const dateCompact = formatYYYYMMDD(rec.startedAtMs, timezoneOffsetMin).replace(/-/g, '');
    const timeCompact = formatHHmmss(rec.startedAtMs, timezoneOffsetMin);
    const title = sanitizeFilenameSegment(rec.title || '现场录音', 24) || '现场录音';
    const mins = Math.floor(rec.durationSec / 60);
    const secs = Math.round(rec.durationSec % 60);
    const durLabel = mins > 0 ? `${mins}m${String(secs).padStart(2, '0')}s` : `${secs}s`;
    const ext = extractFileExtension(rec.originalRelPath, 'm4a');
    recordingExportedPaths[rec.id] = claimUnique(
      `recordings/${dateCompact}_${timeCompact}_${title}_${durLabel}.${ext}`,
    );
  }

  return {
    mediaExportedPaths,
    mediaOriginalBackupPaths,
    recordingExportedPaths,
  };
}
