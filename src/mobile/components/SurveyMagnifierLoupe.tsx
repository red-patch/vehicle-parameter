import React, { useEffect, useRef } from 'react';
import { FIELD_SURVEY_OVERLAY_PALETTE } from '../../design-tokens/domains.js';

export interface LoupePoint {
  xNorm: number;
  yNorm: number;
  clientX: number;
  clientY: number;
}

interface SurveyMagnifierLoupeProps {
  imgEl: HTMLImageElement | null;
  point: LoupePoint | null;
  zoom?: number;
}

const LOUPE_SIZE_PX = 108;
const FINGER_OFFSET_PX = 72;

/**
 * 2.5x 圆形局部放大镜准星：
 * 拉尺寸线或拖动图钉时悬浮于触点上方 72px，避免手指遮挡卷尺刻度与棱边。
 * 靠近屏幕顶部边缘时自动翻到触点下方，防止被刘海/安全区裁切。
 */
const SurveyMagnifierLoupe: React.FC<SurveyMagnifierLoupeProps> = ({
  imgEl,
  point,
  zoom = 2.5,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgEl || !point) return;
    const natW = imgEl.naturalWidth || imgEl.width;
    const natH = imgEl.naturalHeight || imgEl.height;
    if (natW <= 0 || natH <= 0) return;

    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    canvas.width = Math.round(LOUPE_SIZE_PX * dpr);
    canvas.height = Math.round(LOUPE_SIZE_PX * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, LOUPE_SIZE_PX, LOUPE_SIZE_PX);

    // 按当前图片展示尺寸估算取样视野，保证恒定 zoom 倍率手感
    const rect = imgEl.getBoundingClientRect();
    const displayScaleX = rect.width > 0 ? natW / rect.width : 1;
    const displayScaleY = rect.height > 0 ? natH / rect.height : 1;
    const srcW = (LOUPE_SIZE_PX / zoom) * displayScaleX;
    const srcH = (LOUPE_SIZE_PX / zoom) * displayScaleY;

    const cx = point.xNorm * natW;
    const cy = point.yNorm * natH;
    const sx = cx - srcW / 2;
    const sy = cy - srcH / 2;

    ctx.fillStyle = FIELD_SURVEY_OVERLAY_PALETTE.pillBg;
    ctx.fillRect(0, 0, LOUPE_SIZE_PX, LOUPE_SIZE_PX);
    ctx.drawImage(imgEl, sx, sy, srcW, srcH, 0, 0, LOUPE_SIZE_PX, LOUPE_SIZE_PX);

    // 高对比十字准星
    const mid = LOUPE_SIZE_PX / 2;
    const drawCross = (color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(mid - 14, mid);
      ctx.lineTo(mid + 14, mid);
      ctx.moveTo(mid, mid - 14);
      ctx.lineTo(mid, mid + 14);
      ctx.stroke();
    };
    drawCross(FIELD_SURVEY_OVERLAY_PALETTE.strokeOuter, 3.2);
    drawCross(FIELD_SURVEY_OVERLAY_PALETTE.dimDraft, 1.4);
  }, [imgEl, point, zoom]);

  if (!imgEl || !point) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const left = Math.max(8, Math.min(vw - LOUPE_SIZE_PX - 8, point.clientX - LOUPE_SIZE_PX / 2));
  const preferTop = point.clientY - FINGER_OFFSET_PX - LOUPE_SIZE_PX;
  const top = preferTop >= 12 ? preferTop : point.clientY + 34;

  return (
    <div
      className="m-survey-loupe"
      style={{ left: `${left}px`, top: `${top}px` }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} />
    </div>
  );
};

export default SurveyMagnifierLoupe;
