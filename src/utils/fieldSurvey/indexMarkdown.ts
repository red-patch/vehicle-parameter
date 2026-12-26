import type {
  DimensionAnnotation,
  MediaAssetMeta,
  SurveyAnchorView,
  SurveyFindingTag,
  SurveyManifestV1,
  SurveyMediaRole,
  SurveyPin,
} from './types';
import { buildExportPathPlan, formatHHmmss, formatSubjectFolderName } from './naming';

const ROLE_LABELS: Record<SurveyMediaRole, string> = {
  overview: '全景',
  closeup: '特写',
  video: '视频',
  voice_note: '语音',
  unclassified: '未分类',
};

const CONFIDENCE_LABELS: Record<DimensionAnnotation['confidence'], string> = {
  measured: '实测',
  estimated: '估算',
  pending_scale_read: '待看尺读数',
};

const TAG_LABELS: Record<SurveyFindingTag, string> = {
  risk: '风险',
  question: '疑问',
  highlight: '亮点',
};

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function formatOffsetMMSS(offsetSec: number): string {
  const s = Math.max(0, Math.round(offsetSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDurationReadable(sec: number): string {
  const rounded = Math.max(0, Math.round(sec));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return mins > 0 ? `${mins}m${String(secs).padStart(2, '0')}s` : `${secs}s`;
}

function formatClock(ms: number, timezoneOffsetMin?: number): string {
  const raw = formatHHmmss(ms, timezoneOffsetMin);
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

function formatDimensionShort(d: DimensionAnnotation): string {
  const val = d.value !== null ? `${d.value}${d.unit}` : '待看尺读数';
  return d.label ? `${d.label}: ${val}` : val;
}

export interface GenerateIndexOptions {
  timezoneOffsetMin?: number;
}

/**
 * 生成人与外部 AI Agent 共用的标准 INDEX.md（必含 5 段结构）
 */
export function generateIndexMarkdown(
  manifest: SurveyManifestV1,
  options: GenerateIndexOptions = {},
): string {
  const tz = options.timezoneOffsetMin;
  const plan = buildExportPathPlan(manifest, tz);
  const lines: string[] = [];

  const getRelPath = (mediaId: string): string =>
    manifest.media[mediaId]?.exportedRelPath || plan.mediaExportedPaths[mediaId] || manifest.media[mediaId]?.originalRelPath || mediaId;

  const getRecRelPath = (recId: string): string => {
    const rec = manifest.recordings.find((r) => r.id === recId);
    return rec?.exportedRelPath || plan.recordingExportedPaths[recId] || rec?.originalRelPath || recId;
  };

  // 构建 pin 索引
  const pinMetaById = new Map<string, { pin: SurveyPin; viewTitle: string; subjectName: string }>();
  for (const subject of manifest.subjects) {
    for (const view of subject.anchorViews) {
      for (const pin of view.pins) {
        pinMetaById.set(pin.id, { pin, viewTitle: view.title, subjectName: subject.name });
      }
    }
  }

  // ==================== 1. 项目头部元信息 ====================
  lines.push(`# ${manifest.title || '现场调研记录'}`);
  lines.push('');
  lines.push('## 1. 项目元信息');
  lines.push('');
  lines.push(`- **调研日期**：${manifest.surveyDate ?? '未指定'}`);
  if (manifest.locationLabel) {
    lines.push(`- **地点**：${manifest.locationLabel}`);
  }

  const geoPoints = Object.values(manifest.media)
    .filter((m) => !m.excluded && m.geo)
    .map((m) => m.geo!);
  if (geoPoints.length > 0) {
    const minLat = Math.min(...geoPoints.map((g) => g.lat));
    const maxLat = Math.max(...geoPoints.map((g) => g.lat));
    const minLng = Math.min(...geoPoints.map((g) => g.lng));
    const maxLng = Math.max(...geoPoints.map((g) => g.lng));
    const centerLat = ((minLat + maxLat) / 2).toFixed(6);
    const centerLng = ((minLng + maxLng) / 2).toFixed(6);
    lines.push(
      `- **GPS 坐标范围**：\`${minLat.toFixed(5)}, ${minLng.toFixed(5)}\` ~ \`${maxLat.toFixed(5)}, ${maxLng.toFixed(5)}\`（[地图中心点](https://maps.google.com/?q=${centerLat},${centerLng})）`,
    );
  }

  if (manifest.recordings.length > 0) {
    lines.push('- **关联外部长录音**：');
    for (const rec of manifest.recordings) {
      const rel = getRecRelPath(rec.id);
      const startClock = formatClock(rec.startedAtMs, tz);
      const endClock = formatClock(rec.endedAtMs, tz);
      const calibNote = rec.needsCalibration ? '（⚠ 起点为反推估计，建议复核校准）' : '';
      const sourceNote =
        rec.timeSource === 'app_capture'
          ? rec.interruptedReason === 'background_auto_saved'
            ? '（工具直录 · 切后台自动封口）'
            : rec.interruptedReason === 'crash_recovered'
              ? '（工具直录 · 中断草稿恢复）'
              : '（工具直录）'
          : '';
      lines.push(
        `  - \`${rel}\`｜${rec.title || '现场录音'}｜${startClock} ~ ${endClock}（${formatDurationReadable(rec.durationSec)}）${sourceNote}${calibNote}`,
      );
      if (rec.marks && rec.marks.length > 0) {
        const sortedMarks = [...rec.marks].sort((a, b) => a.offsetSec - b.offsetSec);
        const formatted = sortedMarks
          .map((m) => {
            const tagSuffix = m.tag ? ` [${TAG_LABELS[m.tag]}]` : '';
            return `${formatOffsetMMSS(m.offsetSec)} ${m.label}${tagSuffix}`;
          })
          .join('；');
        lines.push(`    - 重点标记：${formatted}`);
      }
    }
  } else {
    lines.push('- **关联外部长录音**：无');
  }
  lines.push('');

  // ==================== 2. 分章节素材时间轴总表 ====================
  lines.push('## 2. 分章节素材时间轴总表');
  lines.push('');

  const renderTimelineTable = (mediaItems: MediaAssetMeta[]) => {
    if (mediaItems.length === 0) {
      lines.push('_（本节暂无有效素材）_');
      lines.push('');
      return;
    }
    lines.push('| 序号 | 时间 | 文件 | 角色与图钉归属 | 对应长录音锚点 | 尺寸 / 标签 / 备注 |');
    lines.push('|---|---|---|---|---|---|');
    mediaItems.forEach((item, idx) => {
      const seq = String(idx + 1).padStart(3, '0');
      const timeStr =
        item.capturedTimeSource === 'file_mtime'
          ? '时间待考（无原始 EXIF）'
          : formatClock(item.capturedAtMs, tz);
      const itemMeta = item;
      const fileCell = itemMeta.omittedInLightPack
        ? `轻包已跳过大视频（原片：${escapeCell(itemMeta.originalRelPath)}，请单独 AirDrop）`
        : `\`${escapeCell(getRelPath(itemMeta.id))}\``;
      const pinInfo = item.pinId ? pinMetaById.get(item.pinId) : undefined;
      const roleBase = ROLE_LABELS[item.role] ?? '未分类';
      const roleCol = pinInfo
        ? `${roleBase}（#${pinInfo.pin.number}${pinInfo.pin.title ? ` ${pinInfo.pin.title}` : ''}）`
        : roleBase;

      let anchorCol = '-';
      if (item.recordingAnchor) {
        const recRel = getRecRelPath(item.recordingAnchor.recordingId);
        const recName = recRel.split('/').pop() ?? recRel;
        anchorCol = `\`${formatOffsetMMSS(item.recordingAnchor.offsetSec)}\` (${recName})`;
      }

      const notes: string[] = [];
      if (item.dimensions.length > 0) {
        notes.push(item.dimensions.map(formatDimensionShort).join('；'));
      }
      if (item.tags.length > 0) {
        notes.push(item.tags.map((t) => `[${TAG_LABELS[t]}]`).join(' '));
      }
      if (item.caption) {
        notes.push(item.caption);
      }
      const noteCol = notes.length > 0 ? escapeCell(notes.join('｜')) : '-';

      lines.push(
        `| ${seq} | ${escapeCell(timeStr)} | ${fileCell} | ${escapeCell(roleCol)} | ${escapeCell(anchorCol)} | ${noteCol} |`,
      );
    });
    lines.push('');
  };

  const orderedSubjects = [...manifest.subjects].sort((a, b) => a.order - b.order);
  const visitedIds = new Set<string>();

  for (const subject of orderedSubjects) {
    const folder = formatSubjectFolderName(subject);
    const condSuffix = subject.conditionTag ? ` [${subject.conditionTag}]` : '';
    lines.push(`### ${folder}${condSuffix}`);
    if (subject.note) {
      lines.push(`> ${subject.note}`);
    }
    lines.push('');

    const ids: string[] = [];
    for (const view of subject.anchorViews) {
      if (!ids.includes(view.mediaId)) ids.push(view.mediaId);
      for (const pin of view.pins) {
        for (const mid of pin.mediaIds) {
          if (!ids.includes(mid)) ids.push(mid);
        }
      }
    }
    for (const mid of subject.looseMediaIds) {
      if (!ids.includes(mid)) ids.push(mid);
    }

    const items = ids
      .map((id) => manifest.media[id])
      .filter((m): m is MediaAssetMeta => Boolean(m) && !m.excluded)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs);
    items.forEach((m) => visitedIds.add(m.id));
    renderTimelineTable(items);
  }

  const inboxItems = manifest.inboxMediaIds
    .filter((id) => !visitedIds.has(id))
    .map((id) => manifest.media[id])
    .filter((m): m is MediaAssetMeta => Boolean(m) && !m.excluded)
    .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs);
  if (inboxItems.length > 0) {
    lines.push('### 00_待归位（尚未归属对象的临时素材）');
    lines.push('');
    renderTimelineTable(inboxItems);
  }

  // ==================== 3. 全景图钉空间关系表 ====================
  lines.push('## 3. 全景图钉空间关系表');
  lines.push('');

  const allViews: Array<{ subjectName: string; view: SurveyAnchorView }> = [];
  for (const subject of orderedSubjects) {
    for (const view of subject.anchorViews) {
      allViews.push({ subjectName: subject.name, view });
    }
  }

  if (allViews.length === 0) {
    lines.push('_（暂无全景基准图与图钉锚点）_');
    lines.push('');
  } else {
    lines.push('| 对象 | 全景基准图 | 图钉编号 | 位置 (x, y) | 说明 / 子底图 | 挂载媒体 |');
    lines.push('|---|---|---|---|---|---|');
    for (const { subjectName, view } of allViews) {
      const baseRel = getRelPath(view.mediaId);
      const viewLabel = view.parentPinId
        ? `${view.title}（子底图） \`${baseRel}\``
        : `${view.title} \`${baseRel}\``;
      if (view.pins.length === 0) {
        lines.push(`| ${escapeCell(subjectName)} | ${escapeCell(viewLabel)} | - | - | - | - |`);
        continue;
      }
      for (const pin of [...view.pins].sort((a, b) => a.number - b.number)) {
        const coord = `(${pin.xNorm.toFixed(2)}, ${pin.yNorm.toFixed(2)})`;
        const descParts: string[] = [];
        if (pin.title) descParts.push(pin.title);
        if (pin.note) descParts.push(pin.note);
        if (pin.childAnchorViewId) descParts.push(`含二级子底图 ${pin.childAnchorViewId}`);
        const mediaPaths = pin.mediaIds
          .filter((mid) => manifest.media[mid] && !manifest.media[mid].excluded)
          .map((mid) => `\`${getRelPath(mid)}\``)
          .join('<br>');
        lines.push(
          `| ${escapeCell(subjectName)} | ${escapeCell(viewLabel)} | #${pin.number} | ${coord} | ${escapeCell(descParts.join('｜') || '-')} | ${mediaPaths || '-'} |`,
        );
      }
    }
    lines.push('');
  }

  // ==================== 4. 尺寸测量汇总表 ====================
  lines.push('## 4. 尺寸测量汇总表');
  lines.push('');

  const dimRows: Array<{
    subjectName: string;
    pinLabel: string;
    dim: DimensionAnnotation;
    mediaRel: string;
  }> = [];

  for (const subject of orderedSubjects) {
    const seen = new Set<string>();
    const collectMedia = (mid: string, pinLabel: string) => {
      if (seen.has(mid)) return;
      seen.add(mid);
      const m = manifest.media[mid];
      if (!m || m.excluded || m.dimensions.length === 0) return;
      for (const dim of m.dimensions) {
        dimRows.push({ subjectName: subject.name, pinLabel, dim, mediaRel: getRelPath(mid) });
      }
    };
    for (const view of subject.anchorViews) {
      collectMedia(view.mediaId, '全景');
      for (const pin of view.pins) {
        for (const mid of pin.mediaIds) {
          collectMedia(mid, `#${pin.number}${pin.title ? ` ${pin.title}` : ''}`);
        }
      }
    }
    for (const mid of subject.looseMediaIds) {
      collectMedia(mid, '-');
    }
  }

  if (dimRows.length === 0) {
    lines.push('_（暂无尺寸测量标注）_');
    lines.push('');
  } else {
    lines.push('| 对象 | 图钉 | 名称 | 数值 | 可信度 | 清单字段键 | 来源图片 |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const row of dimRows) {
      const valStr = row.dim.value !== null ? `${row.dim.value} ${row.dim.unit}` : '待看尺读数';
      lines.push(
        `| ${escapeCell(row.subjectName)} | ${escapeCell(row.pinLabel)} | ${escapeCell(row.dim.label || '-')} | ${escapeCell(valStr)} | ${CONFIDENCE_LABELS[row.dim.confidence]} | ${escapeCell(row.dim.checklistFieldKey || '-')} | \`${escapeCell(row.mediaRel)}\` |`,
      );
    }
    lines.push('');
  }

  // ==================== 5. 风险 / 疑问 / 亮点汇总清单 ====================
  lines.push('## 5. 风险 / 疑问 / 亮点汇总清单');
  lines.push('');

  const groupedFindings: Record<SurveyFindingTag, string[]> = {
    risk: [],
    question: [],
    highlight: [],
  };

  for (const item of Object.values(manifest.media)) {
    if (item.excluded || item.tags.length === 0) continue;
    const rel = getRelPath(item.id);
    const pinInfo = item.pinId ? pinMetaById.get(item.pinId) : undefined;
    const loc = pinInfo ? `${pinInfo.subjectName} #${pinInfo.pin.number}` : item.subjectId ?? '待归位';
    const desc = item.caption || (item.dimensions.length > 0 ? item.dimensions.map(formatDimensionShort).join('；') : ROLE_LABELS[item.role]);
    for (const tag of item.tags) {
      groupedFindings[tag].push(`- **[${loc}]** ${desc}（\`${rel}\`）`);
    }
  }

  for (const subject of orderedSubjects) {
    for (const view of subject.anchorViews) {
      for (const pin of view.pins) {
        if (pin.tags.length === 0) continue;
        const desc = [pin.title, pin.note].filter(Boolean).join('：') || `图钉 #${pin.number}`;
        for (const tag of pin.tags) {
          groupedFindings[tag].push(`- **[${subject.name} #${pin.number}]** ${desc}`);
        }
      }
    }
  }

  const hasAnyFindings =
    groupedFindings.risk.length + groupedFindings.question.length + groupedFindings.highlight.length > 0;
  if (!hasAnyFindings) {
    lines.push('_（暂无标记的风险、疑问或亮点）_');
    lines.push('');
  } else {
    const sections: Array<[SurveyFindingTag, string]> = [
      ['risk', '### 风险项'],
      ['question', '### 待确认疑问'],
      ['highlight', '### 亮点观察'],
    ];
    for (const [tag, heading] of sections) {
      if (groupedFindings[tag].length === 0) continue;
      lines.push(heading);
      lines.push('');
      lines.push(...groupedFindings[tag]);
      lines.push('');
    }
  }

  return lines.join('\n');
}
