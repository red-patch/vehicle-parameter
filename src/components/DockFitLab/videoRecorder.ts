// 月台适配仿真本地动画录制器（1920×1080 Full HD 16:9 演示版，含标题/阶段/结论/进度条/关键指标叠层）
// 优先输出 High/Main Profile MP4（18 Mbps），否则回退 WebM；颜色全部来自 LIGHT_DOCK_PALETTE。

import { LIGHT_DOCK_PALETTE } from '../../design-tokens';

const P = LIGHT_DOCK_PALETTE;

export interface SupportedVideoFormat {
  mimeType: string;
  ext: 'mp4' | 'webm';
}

export interface VideoFrameMeta {
  title: string;
  viewLabel: string;
  phaseLabel: string;
  currentTimeSec: number;
  totalDurationSec: number;
  verdictLabel: string;
  verdictTone: 'pass' | 'warn' | 'fail';
  metricsText: string;
}

const MIME_CANDIDATES: Array<SupportedVideoFormat> = [
  { mimeType: 'video/mp4;codecs=avc1.64002a', ext: 'mp4' },
  { mimeType: 'video/mp4;codecs=avc1.640028', ext: 'mp4' },
  { mimeType: 'video/mp4;codecs=avc1.4d002a', ext: 'mp4' },
  { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
  { mimeType: 'video/mp4', ext: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
  { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
  { mimeType: 'video/webm', ext: 'webm' },
];

/** 探测当前运行环境支持的录制格式（优先 MP4，兼容 WebM） */
export function pickSupportedVideoMime(): SupportedVideoFormat | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const item of MIME_CANDIDATES) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(item.mimeType)) {
      return item;
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

/** 生成安全的导出视频文件名 */
export function buildVideoFileName(
  scenarioName: string,
  viewMode: string,
  ext: 'mp4' | 'webm',
  now: Date = new Date(),
): string {
  const safeName = scenarioName
    .trim()
    .replace(/[\\/:*?"<>|·\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40) || 'dock-fit';
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const viewTag = viewMode === '3d' ? '3D' : viewMode === 'side' ? '侧视' : '俯视';
  return `${safeName}_${viewTag}_${stamp}.${ext}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

const VIDEO_W = 1920;
const VIDEO_H = 1080;
const HEADER_H = 64;
const FOOTER_H = 52;

export class DockVideoRecorder {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private format: SupportedVideoFormat | null = null;
  private stopPromise: Promise<Blob> | null = null;
  private cachedSvgImg: HTMLImageElement | null = null;
  private pendingSvg: HTMLImageElement | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = VIDEO_W;
    this.canvas.height = VIDEO_H;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法创建视频合成画布上下文');
    }
    this.ctx = ctx;
  }

  start(source: HTMLCanvasElement | SVGSVGElement | null, meta: VideoFrameMeta, fps = 30): SupportedVideoFormat | null {
    // 侧栏收起后，Three.js 的绘图缓冲区可能仍沿用上一次布局。
    if (source instanceof HTMLCanvasElement && source.parentElement) {
      const { width, height } = source.parentElement.getBoundingClientRect();
      if (!width || !height || Math.abs(source.width / source.height - width / height) > 0.01) return null;
    }
    // captureStream 可能立即采样，必须先画好零秒的完整画面。
    if (!this.captureFrame(source, meta)) return null;
    if (source instanceof HTMLCanvasElement) {
      // WebGL 调整分辨率后可能暂时只有清屏色。只在启动时检查画面中央横线。
      const row = this.ctx.getImageData(0, VIDEO_H / 2, VIDEO_W, 1).data;
      if (!row.some((value, i) => value !== row[i % 4])) return null;
    }
    const fmt = pickSupportedVideoMime();
    if (!fmt) {
      throw new Error('当前环境不支持本地视频录制（缺少 MediaRecorder）');
    }
    if (typeof this.canvas.captureStream !== 'function') {
      throw new Error('当前环境不支持画布视频流采集（captureStream）');
    }
    this.format = fmt;
    this.chunks = [];
    this.stopPromise = null;
    this.stream = this.canvas.captureStream(fps);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    const recorder = new MediaRecorder(this.stream, {
      mimeType: fmt.mimeType,
      videoBitsPerSecond: 18_000_000,
    });
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    recorder.start(1000);
    this.recorder = recorder;
    return fmt;
  }

  private scheduleSvgRaster(svg: SVGSVGElement) {
    if (this.pendingSvg) return;
    try {
      const clone = svg.cloneNode(true) as SVGSVGElement;
      const vb = svg.viewBox?.baseVal;
      const rect = svg.getBoundingClientRect();
      const srcW = vb && vb.width > 0 ? vb.width : rect.width || VIDEO_W;
      const srcH = vb && vb.height > 0 ? vb.height : rect.height || VIDEO_H - HEADER_H - FOOTER_H;
      const areaW = VIDEO_W;
      const areaH = VIDEO_H - HEADER_H - FOOTER_H;
      const scale = Math.min(areaW / srcW, areaH / srcH);
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));
      clone.setAttribute('width', String(targetW));
      clone.setAttribute('height', String(targetH));

      const serializer = new XMLSerializer();
      const xml = serializer.serializeToString(clone);
      const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      this.pendingSvg = img;
      img.onload = () => {
        URL.revokeObjectURL(url);
        this.cachedSvgImg = img;
        this.pendingSvg = null;
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        this.pendingSvg = null;
      };
      img.src = url;
    } catch {
      this.pendingSvg = null;
    }
  }

  private drawSourceFit(
    img: CanvasImageSource,
    srcW: number,
    srcH: number,
  ) {
    if (srcW <= 0 || srcH <= 0) return;
    const areaX = 0;
    const areaY = HEADER_H;
    const areaW = VIDEO_W;
    const areaH = VIDEO_H - HEADER_H - FOOTER_H;
    const scale = Math.min(areaW / srcW, areaH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const dx = areaX + (areaW - drawW) / 2;
    const dy = areaY + (areaH - drawH) / 2;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
    this.ctx.drawImage(img, dx, dy, drawW, drawH);
  }

  captureFrame(
    source: HTMLCanvasElement | SVGSVGElement | null,
    meta: VideoFrameMeta,
  ) {
    if (!source) return false;
    if (source instanceof SVGSVGElement) this.scheduleSvgRaster(source);
    const image = source instanceof HTMLCanvasElement ? source : this.cachedSvgImg;
    if (!image) return false;
    const w = image instanceof HTMLCanvasElement ? image.width : image.naturalWidth;
    const h = image instanceof HTMLCanvasElement ? image.height : image.naturalHeight;
    if (!w || !h) return false;

    const ctx = this.ctx;
    ctx.fillStyle = P.studioBg;
    ctx.fillRect(0, 0, VIDEO_W, VIDEO_H);
    this.drawSourceFit(image, w, h);

    // 2) 顶栏信息条（64px）
    ctx.fillStyle = P.white;
    ctx.fillRect(0, 0, VIDEO_W, HEADER_H);
    ctx.fillStyle = P.gridMinor;
    ctx.fillRect(0, HEADER_H - 1, VIDEO_W, 1);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '600 24px "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = P.textPrimary;
    const titleStr = meta.title.slice(0, 36);
    ctx.fillText(titleStr, 28, HEADER_H / 2 + 0.5);

    const titleW = ctx.measureText(titleStr).width;
    ctx.font = '500 18px "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = P.textSecondary;
    ctx.fillText(meta.viewLabel, 28 + titleW + 20, HEADER_H / 2 + 0.5);

    // 右侧时间戳 + 判定胶囊
    const timeStr = `${meta.currentTimeSec.toFixed(1)}s / ${Math.max(0.1, meta.totalDurationSec).toFixed(1)}s`;
    ctx.font = '600 18px "SF Mono", "Menlo", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = P.textSecondary;
    ctx.fillText(timeStr, VIDEO_W - 28, HEADER_H / 2 + 0.5);
    const timeW = ctx.measureText(timeStr).width;

    const pillBg =
      meta.verdictTone === 'pass'
        ? P.contactOkFill
        : meta.verdictTone === 'fail'
          ? P.interferenceFill
          : P.warningFill;
    const pillFg =
      meta.verdictTone === 'pass'
        ? P.contactOk
        : meta.verdictTone === 'fail'
          ? P.interference
          : P.warning;
    ctx.font = '600 18px "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif';
    const badgeW = Math.ceil(ctx.measureText(meta.verdictLabel).width + 28);
    const badgeH = 34;
    const badgeX = VIDEO_W - 28 - timeW - 20 - badgeW;
    const badgeY = (HEADER_H - badgeH) / 2;
    drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 8);
    ctx.fillStyle = pillBg;
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = pillFg;
    ctx.fillText(meta.verdictLabel, badgeX + badgeW / 2, HEADER_H / 2 + 0.5);

    // 3) 底栏与进度条（52px）
    const footY = VIDEO_H - FOOTER_H;
    ctx.fillStyle = P.white;
    ctx.fillRect(0, footY, VIDEO_W, FOOTER_H);

    const ratio =
      meta.totalDurationSec > 0
        ? Math.max(0, Math.min(1, meta.currentTimeSec / meta.totalDurationSec))
        : 0;
    ctx.fillStyle = P.gridMinor;
    ctx.fillRect(0, footY, VIDEO_W, 4);
    ctx.fillStyle = P.guide;
    ctx.fillRect(0, footY, Math.round(VIDEO_W * ratio), 4);

    ctx.textAlign = 'left';
    ctx.font = '500 18px "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = P.textPrimary;
    ctx.fillText(`当前阶段：${meta.phaseLabel}`, 28, footY + FOOTER_H / 2 + 2);

    ctx.textAlign = 'right';
    ctx.font = '500 18px "SF Mono", "Menlo", monospace';
    ctx.fillStyle = P.textSecondary;
    ctx.fillText(meta.metricsText, VIDEO_W - 28, footY + FOOTER_H / 2 + 2);
    return true;
  }

  stop(): Promise<Blob> {
    if (this.stopPromise) return this.stopPromise;
    const recorder = this.recorder;
    const mimeType = this.format?.mimeType ?? 'video/webm';
    this.stopPromise = new Promise<Blob>((resolve) => {
      if (!recorder || recorder.state === 'inactive') {
        this.cleanupTracks();
        resolve(new Blob(this.chunks, { type: mimeType }));
        return;
      }
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: mimeType });
        this.cleanupTracks();
        resolve(blob);
      };
      try {
        recorder.stop();
      } catch {
        this.cleanupTracks();
        resolve(new Blob(this.chunks, { type: mimeType }));
      }
    });
    return this.stopPromise;
  }

  private cleanupTracks() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track stop error
        }
      }
      this.stream = null;
    }
    this.recorder = null;
    if (this.pendingSvg) {
      this.pendingSvg.onload = this.pendingSvg.onerror = null;
      URL.revokeObjectURL(this.pendingSvg.src);
      this.pendingSvg = null;
    }
    this.cachedSvgImg = null;
  }

  dispose() {
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // ignore dispose stop error
      }
    }
    this.cleanupTracks();
    this.chunks = [];
  }
}
