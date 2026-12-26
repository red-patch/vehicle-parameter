import type { DimensionAnnotation, SurveyManifestV1 } from './types';

export interface AgentPromptInput {
  absDirPath: string;
  title: string;
  surveyDate?: string;
  hasPendingScale?: boolean;
  uncalibratedRecCount?: number;
}

/**
 * 生成即粘即用的外部 AI Agent（Alma / Claude Code / Codex / Antigravity）分析指令。
 * 包含本地调研目录绝对路径、Skill SOP 指引与关键数据缺口提醒。
 */
export function buildFieldSurveyAgentPrompt(input: AgentPromptInput): string {
  const lines: string[] = [
    `请使用 field-survey Skill（仓库路径：skills/field-survey/SKILL.md）分析以下现场调研包并生成 REPORT.md：`,
    ``,
    `- 调研项目：${input.title}${input.surveyDate ? `（${input.surveyDate}）` : ''}`,
    `- 本地目录：${input.absDirPath}`,
    ``,
    `请按五步 SOP 执行：`,
    `1. 先读取根目录 INDEX.md 与 survey_manifest.json，掌握对象、工况、#图钉关系与时间轴；`,
    `2. 对 recordings/ 长录音、分组内短语音及含解说视频执行带时间戳转写（缓存到 transcripts/）；`,
    `3. 结合 recordingAnchor (mm:ss) 把口述观察精准对齐到对应对象、#图钉与照片；`,
    `4. 核验主分组目录带标图（待看尺读数参考 _originals/ 无损原图，严禁臆测，补读数值一律标「待人工复核」）；`,
    `5. 在项目根目录写出 REPORT.md（全部文件引用必须使用相对路径，严禁修改原文件）。`,
  ];

  const tips: string[] = [];
  if (input.uncalibratedRecCount && input.uncalibratedRecCount > 0) {
    tips.push(`存在 ${input.uncalibratedRecCount} 条未校准起点（needsCalibration: true）的录音，挂载口述时请结合画面交叉核验。`);
  }
  if (input.hasPendingScale) {
    tips.push('存在标记为 pending_scale_read（待看尺读数）的尺寸标线，请优先检查 _originals/ 对应无损原图。');
  }
  if (tips.length > 0) {
    lines.push('', '特别提醒：', ...tips.map((t) => `- ${t}`));
  }
  return lines.join('\n');
}

interface FlatDimensionRow {
  subjectName: string;
  pinLabel: string;
  label: string;
  valueText: string;
  unit: string;
  confidence: string;
  checklistFieldKey: string;
  mediaRel: string;
}

const CONFIDENCE_LABEL: Record<DimensionAnnotation['confidence'], string> = {
  measured: '实测',
  estimated: '估算',
  pending_scale_read: '待看尺读数',
};

function collectFlatDimensions(manifest: SurveyManifestV1): FlatDimensionRow[] {
  const rows: FlatDimensionRow[] = [];
  const orderedSubjects = [...manifest.subjects].sort((a, b) => a.order - b.order);

  for (const subject of orderedSubjects) {
    const seen = new Set<string>();
    const visit = (mediaId: string, pinLabel: string) => {
      if (seen.has(mediaId)) return;
      seen.add(mediaId);
      const item = manifest.media[mediaId];
      if (!item || item.excluded || item.dimensions.length === 0) return;
      const rel = item.exportedRelPath || item.originalRelPath;
      for (const dim of item.dimensions) {
        rows.push({
          subjectName: subject.name,
          pinLabel,
          label: dim.label || '-',
          valueText: dim.value !== null && Number.isFinite(dim.value) ? String(dim.value) : '待看尺读数',
          unit: dim.unit,
          confidence: CONFIDENCE_LABEL[dim.confidence],
          checklistFieldKey: dim.checklistFieldKey || '-',
          mediaRel: rel,
        });
      }
    };

    for (const view of subject.anchorViews) {
      visit(view.mediaId, '全景');
      for (const pin of view.pins) {
        for (const mid of pin.mediaIds) {
          visit(mid, `#${pin.number}${pin.title ? ` ${pin.title}` : ''}`);
        }
      }
    }
    for (const mid of subject.looseMediaIds) {
      visit(mid, '-');
    }
  }
  return rows;
}

function escapeMd(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function buildDimensionsSummaryMarkdown(manifest: SurveyManifestV1): string {
  const rows = collectFlatDimensions(manifest);
  if (rows.length === 0) {
    return `# ${manifest.title} — 尺寸测量汇总\n\n_暂无尺寸测量标注_`;
  }
  const lines = [
    `# ${manifest.title} — 尺寸测量汇总`,
    '',
    '| 对象 | 图钉 | 测量项 | 数值 | 单位 | 可信度 | 清单字段键 | 来源图片 |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${escapeMd(r.subjectName)} | ${escapeMd(r.pinLabel)} | ${escapeMd(r.label)} | ${escapeMd(r.valueText)} | ${r.unit} | ${r.confidence} | ${escapeMd(r.checklistFieldKey)} | \`${escapeMd(r.mediaRel)}\` |`,
    ),
  ];
  return lines.join('\n');
}

function escapeCsvCell(s: string): string {
  const needsQuote = /[",\r\n]/.test(s);
  return needsQuote ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 导出带 UTF-8 BOM 的 CSV 尺寸汇总表（Excel 直接打开不乱码） */
export function buildDimensionsSummaryCsv(manifest: SurveyManifestV1): string {
  const rows = collectFlatDimensions(manifest);
  const header = ['对象', '图钉', '测量项', '数值', '单位', '可信度', '清单字段键', '来源图片'];
  const lines = [
    header.map(escapeCsvCell).join(','),
    ...rows.map((r) =>
      [r.subjectName, r.pinLabel, r.label, r.valueText, r.unit, r.confidence, r.checklistFieldKey, r.mediaRel]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}
