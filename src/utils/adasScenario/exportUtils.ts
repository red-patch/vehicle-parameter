import { ADAS_SVG_THEME, resolveCssColor, type CssStyleReader } from './svgTheme';
import { isTauriRuntime } from './storage';

/**
 * Replaces every CSS `var(--...)` expression (including nested `var(--a, var(--b, fallback))`)
 * inside an SVG markup string with concrete resolved color values.
 * Zero residual `var(--...)` remains in the output string.
 */
export function inlineSvgTokensInString(
  svgMarkup: string,
  styleReader?: CssStyleReader,
  fallbackColor = 'currentColor',
): string {
  let out = '';
  let i = 0;
  const len = svgMarkup.length;

  while (i < len) {
    const idx = svgMarkup.indexOf('var(', i);
    if (idx === -1) {
      out += svgMarkup.slice(i);
      break;
    }
    out += svgMarkup.slice(i, idx);

    // Find matching closing parenthesis for this var(...)
    let depth = 0;
    let end = idx;
    while (end < len) {
      const ch = svgMarkup[end];
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          end += 1;
          break;
        }
      }
      end += 1;
    }

    const expr = svgMarkup.slice(idx, end);
    const resolved = resolveCssColor(expr, styleReader, fallbackColor);
    out += resolved;
    i = end;
  }

  return out;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface StandaloneSvgOptions {
  width?: number;
  height?: number;
  title?: string;
  subtitle?: string;
  vehicleBadge?: string;
  styleReader?: CssStyleReader;
  includeHeader?: boolean;
}

/**
 * Serializes an SVG element or markup string into a lossless, standalone SVG document:
 * - Resolves all `var(--...)` CSS custom properties to concrete colors
 * - Injects explicit solid background `<rect>`
 * - Optionally wraps with a clean title + vehicle badge header
 */
export function serializeStandaloneSvg(
  svgSource: SVGSVGElement | string,
  options: StandaloneSvgOptions = {},
): string {
  const rawMarkup =
    typeof svgSource === 'string'
      ? svgSource
      : new XMLSerializer().serializeToString(svgSource);

  const bgColor = resolveCssColor(ADAS_SVG_THEME.canvasBg, options.styleReader, 'white');
  const textPrimary = resolveCssColor(ADAS_SVG_THEME.textPrimary, options.styleReader, 'black');
  const textSecondary = resolveCssColor(ADAS_SVG_THEME.textSecondary, options.styleReader, 'gray');
  const borderColor = resolveCssColor(ADAS_SVG_THEME.gridMajor, options.styleReader, 'lightgray');

  const inlined = inlineSvgTokensInString(rawMarkup, options.styleReader, textPrimary);

  // Extract viewBox / width / height from source <svg>
  const viewBoxMatch = /viewBox="([^"]+)"/.exec(inlined);
  const widthMatch = /\bwidth="([0-9.]+)"/.exec(inlined);
  const heightMatch = /\bheight="([0-9.]+)"/.exec(inlined);

  const width = options.width ?? (widthMatch ? Number(widthMatch[1]) : 1200);
  const height = options.height ?? (heightMatch ? Number(heightMatch[1]) : 760);

  if (options.includeHeader && options.title) {
    const headerH = 56;
    const totalH = height + headerH;
    const innerContent = extractSvgInner(inlined);
    const vbAttr = viewBoxMatch ? ` viewBox="${viewBoxMatch[1]}"` : '';
    const badge = options.vehicleBadge
      ? `<text x="${width - 20}" y="34" text-anchor="end" font-size="12" font-family="system-ui, -apple-system, sans-serif" fill="${textSecondary}">${escapeXml(options.vehicleBadge)}</text>`
      : '';
    const sub = options.subtitle
      ? `<text x="20" y="45" font-size="11" font-family="system-ui, -apple-system, sans-serif" fill="${textSecondary}">${escapeXml(options.subtitle)}</text>`
      : '';

    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalH}" viewBox="0 0 ${width} ${totalH}">`,
      `  <rect x="0" y="0" width="${width}" height="${totalH}" fill="${bgColor}" />`,
      `  <text x="20" y="${options.subtitle ? 24 : 34}" font-size="16" font-weight="600" font-family="system-ui, -apple-system, sans-serif" fill="${textPrimary}">${escapeXml(options.title)}</text>`,
      `  ${sub}`,
      `  ${badge}`,
      `  <line x1="0" y1="${headerH - 1}" x2="${width}" y2="${headerH - 1}" stroke="${borderColor}" stroke-width="1" />`,
      `  <svg x="0" y="${headerH}" width="${width}" height="${height}"${vbAttr}>`,
      `    <rect x="-10000" y="-10000" width="20000" height="20000" fill="${bgColor}" />`,
      `    ${innerContent}`,
      `  </svg>`,
      `</svg>`,
    ].join('\n');
  }

  // Ensure xmlns and explicit width/height + background rect right after opening <svg ...>
  let result = inlined;
  if (!/xmlns=/.test(result)) {
    result = result.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  const openTagEnd = result.indexOf('>');
  if (openTagEnd !== -1) {
    const openTag = result.slice(0, openTagEnd + 1);
    const rest = result.slice(openTagEnd + 1);
    const bgRect = `<rect data-export-bg="true" x="-10000" y="-10000" width="20000" height="20000" fill="${bgColor}" />`;
    result = `${openTag}${bgRect}${rest}`;
  }
  return result;
}

function extractSvgInner(svgMarkup: string): string {
  const start = svgMarkup.indexOf('>');
  const end = svgMarkup.lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return svgMarkup;
  return svgMarkup.slice(start + 1, end);
}

// ==================== Multi-Variant Collage Layout ====================

export interface CollagePanelInput {
  title: string;
  subtitle?: string;
  svgSource: SVGSVGElement | string;
  width?: number;
  height?: number;
}

export interface CollageLayoutResult {
  svg: string;
  cols: number;
  rows: number;
  totalWidth: number;
  totalHeight: number;
}

/**
 * Builds a lossless multi-variant collage SVG per spec §5.2:
 * - `panels.length <= 3`: single horizontal row (`1 × N`)
 * - `panels.length >= 4`: `2 × ceil(N / 2)` grid
 */
export function buildMultiVariantCollageSvg(
  panels: readonly CollagePanelInput[],
  options: {
    sceneTitle?: string;
    vehicleBadge?: string;
    panelWidth?: number;
    panelHeight?: number;
    gap?: number;
    padding?: number;
    styleReader?: CssStyleReader;
  } = {},
): CollageLayoutResult {
  const count = Math.max(1, panels.length);
  const cols = count <= 3 ? count : Math.ceil(count / 2);
  const rows = count <= 3 ? 1 : 2;
  const panelW = options.panelWidth ?? 720;
  const panelH = options.panelHeight ?? 460;
  const panelHeaderH = 38;
  const cellH = panelH + panelHeaderH;
  const gap = options.gap ?? 16;
  const padding = options.padding ?? 20;
  const topTitleH = options.sceneTitle ? 48 : 0;

  const totalWidth = padding * 2 + cols * panelW + (cols - 1) * gap;
  const totalHeight = padding * 2 + topTitleH + rows * cellH + (rows - 1) * gap;

  const bgColor = resolveCssColor(ADAS_SVG_THEME.canvasBg, options.styleReader, 'white');
  const cardBorder = resolveCssColor(ADAS_SVG_THEME.gridMajor, options.styleReader, 'lightgray');
  const headerBg = resolveCssColor(ADAS_SVG_THEME.islandFill, options.styleReader, 'whitesmoke');
  const textPrimary = resolveCssColor(ADAS_SVG_THEME.textPrimary, options.styleReader, 'black');
  const textSecondary = resolveCssColor(ADAS_SVG_THEME.textSecondary, options.styleReader, 'gray');

  const chunks: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}">`,
    `  <rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${bgColor}" />`,
  ];

  if (options.sceneTitle) {
    chunks.push(
      `  <text x="${padding}" y="${padding + 22}" font-size="18" font-weight="600" font-family="system-ui, -apple-system, sans-serif" fill="${textPrimary}">${escapeXml(options.sceneTitle)}</text>`,
    );
    if (options.vehicleBadge) {
      chunks.push(
        `  <text x="${totalWidth - padding}" y="${padding + 22}" text-anchor="end" font-size="12" font-family="system-ui, -apple-system, sans-serif" fill="${textSecondary}">${escapeXml(options.vehicleBadge)}</text>`,
      );
    }
  }

  panels.forEach((panel, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = padding + col * (panelW + gap);
    const y = padding + topTitleH + row * (cellH + gap);

    const raw =
      typeof panel.svgSource === 'string'
        ? panel.svgSource
        : new XMLSerializer().serializeToString(panel.svgSource);
    const inlined = inlineSvgTokensInString(raw, options.styleReader, textPrimary);
    const vbMatch = /viewBox="([^"]+)"/.exec(inlined);
    const vbAttr = vbMatch ? ` viewBox="${vbMatch[1]}"` : '';
    const inner = extractSvgInner(inlined);

    chunks.push(
      `  <g transform="translate(${x}, ${y})">`,
      `    <rect x="0" y="0" width="${panelW}" height="${cellH}" rx="8" fill="${bgColor}" stroke="${cardBorder}" stroke-width="1" />`,
      `    <rect x="0" y="0" width="${panelW}" height="${panelHeaderH}" rx="8" fill="${headerBg}" />`,
      `    <line x1="0" y1="${panelHeaderH}" x2="${panelW}" y2="${panelHeaderH}" stroke="${cardBorder}" stroke-width="1" />`,
      `    <text x="12" y="${panel.subtitle ? 16 : 24}" font-size="13" font-weight="600" font-family="system-ui, -apple-system, sans-serif" fill="${textPrimary}">${escapeXml(panel.title)}</text>`,
      panel.subtitle
        ? `    <text x="12" y="31" font-size="10.5" font-family="system-ui, -apple-system, sans-serif" fill="${textSecondary}">${escapeXml(panel.subtitle)}</text>`
        : '',
      `    <svg x="0" y="${panelHeaderH}" width="${panelW}" height="${panelH}"${vbAttr}>`,
      `      ${inner}`,
      `    </svg>`,
      `  </g>`,
    );
  });

  chunks.push('</svg>');
  return {
    svg: chunks.filter(Boolean).join('\n'),
    cols,
    rows,
    totalWidth,
    totalHeight,
  };
}

// ==================== PNG Rasterization & File Save Helpers ====================

export async function rasterizeSvgToPngBlob(
  standaloneSvg: string,
  options: { scale?: 1 | 2 | 3; width?: number; height?: number } = {},
): Promise<Blob> {
  const scale = options.scale ?? 2;
  const wMatch = /\bwidth="([0-9.]+)"/.exec(standaloneSvg);
  const hMatch = /\bheight="([0-9.]+)"/.exec(standaloneSvg);
  const width = Math.max(1, Math.round(options.width ?? (wMatch ? Number(wMatch[1]) : 1200)));
  const height = Math.max(1, Math.round(options.height ?? (hMatch ? Number(hMatch[1]) : 760)));

  const encoded = btoa(unescape(encodeURIComponent(standaloneSvg)));
  const dataUrl = `data:image/svg+xml;base64,${encoded}`;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('SVG 光栅化加载失败'));
    el.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('PNG 导出失败'));
      else resolve(blob);
    }, 'image/png');
  });
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
    throw new Error('当前环境不支持剪贴板图片写入');
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

export async function saveExportedFile(options: {
  data: string | Blob | Uint8Array;
  defaultFileName: string;
  filterName: string;
  extensions: string[];
}): Promise<boolean> {
  if (isTauriRuntime()) {
    const dialogMod = await import('@tauri-apps/plugin-dialog');
    const fsMod = await import('@tauri-apps/plugin-fs');
    const chosen = await dialogMod.save({
      defaultPath: options.defaultFileName,
      filters: [{ name: options.filterName, extensions: options.extensions }],
    });
    if (!chosen) return false;

    if (typeof options.data === 'string') {
      await fsMod.writeTextFile(chosen, options.data);
    } else if (options.data instanceof Uint8Array) {
      await fsMod.writeFile(chosen, options.data);
    } else {
      const buf = new Uint8Array(await options.data.arrayBuffer());
      await fsMod.writeFile(chosen, buf);
    }
    return true;
  }

  // Web browser download fallback
  const blob =
    options.data instanceof Blob
      ? options.data
      : typeof options.data === 'string'
        ? new Blob([options.data], { type: 'text/plain;charset=utf-8' })
        : new Blob([new Uint8Array(options.data)]);
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = options.defaultFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(url);
  }
  return true;
}
