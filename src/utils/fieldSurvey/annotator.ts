import { FIELD_SURVEY_OVERLAY_PALETTE } from '../../design-tokens/domains.js';
import type { DimensionAnnotation, SurveyPin } from './types';

/** 工作图默认长边上限（兼顾清晰度与体积） */
export const MAX_WORKING_LONG_EDGE = 2560;
/** iOS WebKit 单 Canvas 最大像素面积上限（16,777,216 px = 4096 * 4096） */
export const WEBKIT_MAX_CANVAS_AREA = 16_777_216;

export interface WorkingDimensions {
  width: number;
  height: number;
  scale: number;
}

/**
 * 计算安全的 Canvas 工作尺寸：
 * 同时满足「长边 <= maxLongEdge」与「总像素面积 <= WEBKIT_MAX_CANVAS_AREA」，
 * 防止 iPhone Safari 渲染超宽全景图或 48MP 原图时触发 Canvas 白屏/崩溃。
 */
export function computeWorkingDimensions(
  origWidth: number,
  origHeight: number,
  maxLongEdge = MAX_WORKING_LONG_EDGE,
): WorkingDimensions {
  const safeW = Math.max(1, Math.round(origWidth));
  const safeH = Math.max(1, Math.round(origHeight));
  const longEdge = Math.max(safeW, safeH);

  let scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
  let width = Math.max(1, Math.round(safeW * scale));
  let height = Math.max(1, Math.round(safeH * scale));

  if (width * height > WEBKIT_MAX_CANVAS_AREA) {
    const areaScale = Math.sqrt(WEBKIT_MAX_CANVAS_AREA / (width * height));
    scale *= areaScale;
    width = Math.max(1, Math.floor(safeW * scale));
    height = Math.max(1, Math.floor(safeH * scale));
  }

  return { width, height, scale };
}

export interface AnnotationRenderInput {
  pins?: SurveyPin[];
  dimensions?: DimensionAnnotation[];
}

export interface Canvas2DLike {
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  stroke(): void;
  fill(): void;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
}

function drawRoundedRectPath(
  ctx: Canvas2DLike,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.lineTo(x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.lineTo(x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.lineTo(x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.closePath();
}

export function formatDimensionPillLabel(dim: DimensionAnnotation): string {
  const valueText =
    dim.value !== null && Number.isFinite(dim.value)
      ? `${dim.value} ${dim.unit}`
      : '待看尺读数';
  const suffix = dim.confidence === 'estimated' ? ' (估)' : '';
  return dim.label ? `${dim.label} ${valueText}${suffix}` : `${valueText}${suffix}`;
}

/**
 * 双端共用（iPhone PWA + Mac VPW 桌面端）的带标图矢量绘制契约：
 * 使用双描边高对比配色，确保在暗冷车厢与高亮反光金属表面均清晰可读。
 */
export function renderAnnotationsToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  input: AnnotationRenderInput,
): void {
  const baseUnit = Math.max(12, Math.min(width, height) * 0.018);

  // 1. 绘制矢量尺寸标线（A↔B）
  for (const dim of input.dimensions ?? []) {
    const x1 = dim.p1.xNorm * width;
    const y1 = dim.p1.yNorm * height;
    const x2 = dim.p2.xNorm * width;
    const y2 = dim.p2.yNorm * height;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const angle = Math.atan2(dy, dx);
    const arrowLen = baseUnit * 0.9;
    const arrowHalfAngle = Math.PI / 6;

    const strokeLine = (color: string, lineW: number) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      // 端点 1 箭头
      ctx.moveTo(x1 + Math.cos(angle + arrowHalfAngle) * arrowLen, y1 + Math.sin(angle + arrowHalfAngle) * arrowLen);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1 + Math.cos(angle - arrowHalfAngle) * arrowLen, y1 + Math.sin(angle - arrowHalfAngle) * arrowLen);
      // 端点 2 箭头
      ctx.moveTo(x2 - Math.cos(angle + arrowHalfAngle) * arrowLen, y2 - Math.sin(angle + arrowHalfAngle) * arrowLen);
      ctx.lineTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(angle - arrowHalfAngle) * arrowLen, y2 - Math.sin(angle - arrowHalfAngle) * arrowLen);
      ctx.stroke();
      ctx.restore();
    };

    // 深色外描边 + 高亮安全内线（待看尺读数用琥珀色提醒）
    const accentColor =
      dim.confidence === 'pending_scale_read'
        ? FIELD_SURVEY_OVERLAY_PALETTE.dimPending
        : FIELD_SURVEY_OVERLAY_PALETTE.dimMeasured;
    strokeLine(FIELD_SURVEY_OVERLAY_PALETTE.strokeOuter, Math.max(4, baseUnit * 0.34));
    strokeLine(accentColor, Math.max(2, baseUnit * 0.16));

    // 居中胶囊文字
    const label = formatDimensionPillLabel(dim);
    const fontSize = Math.round(Math.max(14, baseUnit * 0.95));
    ctx.save();
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textW = ctx.measureText(label).width;
    const padX = fontSize * 0.55;
    const padY = fontSize * 0.32;
    const pillW = textW + padX * 2;
    const pillH = fontSize + padY * 2;
    const mx = Math.max(pillW / 2 + 6, Math.min(width - pillW / 2 - 6, (x1 + x2) / 2));
    const my = Math.max(pillH / 2 + 6, Math.min(height - pillH / 2 - 6, (y1 + y2) / 2));

    drawRoundedRectPath(ctx, mx - pillW / 2, my - pillH / 2, pillW, pillH, pillH / 2);
    ctx.fillStyle = FIELD_SURVEY_OVERLAY_PALETTE.pillBg;
    ctx.fill();
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = Math.max(1.5, baseUnit * 0.1);
    ctx.stroke();

    ctx.fillStyle = FIELD_SURVEY_OVERLAY_PALETTE.textLight;
    ctx.fillText(label, mx, my);
    ctx.restore();
  }

  // 2. 绘制编号图钉（#1, #2...）
  for (const pin of input.pins ?? []) {
    const cx = pin.xNorm * width;
    const cy = pin.yNorm * height;
    const radius = Math.max(14, baseUnit * 0.95);
    const isRisk = pin.tags.includes('risk');
    const fillColor = isRisk ? FIELD_SURVEY_OVERLAY_PALETTE.pinRisk : FIELD_SURVEY_OVERLAY_PALETTE.pinDefault;

    ctx.save();
    // 暗色外环
    ctx.beginPath();
    ctx.arc(cx, cy, radius + Math.max(2, baseUnit * 0.16), 0, Math.PI * 2);
    ctx.fillStyle = FIELD_SURVEY_OVERLAY_PALETTE.strokeOuter;
    ctx.fill();

    // 白色中环 + 彩色内核
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.strokeStyle = FIELD_SURVEY_OVERLAY_PALETTE.ringStroke;
    ctx.lineWidth = Math.max(2, baseUnit * 0.12);
    ctx.stroke();

    const fontSize = Math.round(radius * 1.05);
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    ctx.fillStyle = FIELD_SURVEY_OVERLAY_PALETTE.textLight;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${pin.number}`, cx, cy + 0.5);
    ctx.restore();
  }
}
