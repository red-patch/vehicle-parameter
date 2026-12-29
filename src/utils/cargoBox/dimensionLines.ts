import type { getCargoPalette } from '../../design-tokens';
import { escapeHtml } from '../reportExport';

export const mm = (v: number) => +v.toFixed(2);
export const pair = (a: number, b: number) => `${mm(a)} × ${mm(b)}`;
export const shorten = (v: string, n: number) => Array.from(v).length > n ? Array.from(v).slice(0, n-1).join('') + '…' : v;

export function draftingTools(pal: ReturnType<typeof getCargoPalette>, paper: string) {
  const parts: string[] = [];
  const rect = (x: number, y: number, w: number, h: number, fill: string, stroke = 'none', sw = 1) => {
    if (w > 0 && h > 0) parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
  };
  const path = (d: string, color = pal.gridMajor, dash = '', weight = 1) =>
    parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${weight}" stroke-dasharray="${dash || 'none'}"/>`);
  const text = (x: number, y: number, value: string, size = 16, color = pal.textPrimary, anchor = 'start', weight = 400, maxWidth?: number) => {
    const units = Array.from(value).reduce((sum, ch) => sum + (ch.charCodeAt(0) < 128 ? 0.59 : 1), 0);
    const font = maxWidth ? Math.min(size, maxWidth / Math.max(units, 1)) : size;
    parts.push(`<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${color}" font-size="${font}" font-weight="${weight}">${escapeHtml(value)}</text>`);
  };

  // 局部横轴沿尺寸线，竖向尺寸从下往上读。短尺寸箭头外翻。
  function dimension(x: number, y: number, span: number, vertical: boolean, value: string,
    offset: number, color = pal.dimLine, size = 16) {
    if (span <= 0) return;
    const a = size * 0.52;
    const sign = Math.sign(offset);
    const short = span < (value.length * 0.7 + 2) * size;
    const dir = short ? -1 : 1;
    parts.push(`<g transform="translate(${x} ${y}) rotate(${vertical ? -90 : 0})">`);
    if (offset) path(`M0 ${sign*2}V${offset+sign*6} M${span} ${sign*2}V${offset+sign*6}`, color, '', 0.8);
    parts.push(`<g transform="translate(0 ${offset})">`);
    path(`M${short ? -2*a : 0} 0H${span+(short ? 2*a : 0)}`, color);
    parts.push(`<path fill="${color}" d="M0 0l${dir*a} ${-a/3}v${2*a/3}Z M${span} 0l${-dir*a} ${-a/3}v${2*a/3}Z"/>`);
    parts.push(`<g paint-order="stroke" stroke="${paper}" stroke-width="4" stroke-linejoin="round">`);
    text(span/2, -5, value, size, color, 'middle', 600);
    parts.push('</g></g></g>');
  }
  return { parts, rect, path, text, dimension, pal, paper };
}

export type Draft = ReturnType<typeof draftingTools>;
