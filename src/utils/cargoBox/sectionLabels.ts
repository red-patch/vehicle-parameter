import { mm, pair, shorten, type Draft } from './dimensionLines';
import type { SectionResult } from './types';

export function compactLabels(sec: SectionResult) {
  return sec.occupiedRects.length > 4 || sec.occupiedRects.some((r) => Array.from(r.label).length > 11);
}

export function memberSchedule(d: Draft, sec: SectionResult, y: number, wide: boolean) {
  const end = wide ? 1218 : 922;
  const col = (end - 42) / 2;
  d.path(`M42 ${y}H${end}`, d.pal.gridMajor);
  const coords = sec.axis === 'x' ? 'Y, Z' : sec.axis === 'y' ? 'X, Z' : 'X, Y';
  d.path(`M${42 + col - 8} ${y + 9}v${24 + Math.ceil(sec.occupiedRects.length / 2) * 28}`, d.pal.gridMinor);
  for (const start of [42, 42 + col]) {
    d.text(start, y + 25, '编号  构件', 15, d.pal.dimMuted);
    d.text(start + col * 0.56, y + 25, '截面尺寸', 15, d.pal.dimMuted, 'middle');
    d.text(start + col - 16, y + 25, '起点 (' + coords + ')', 15, d.pal.dimMuted, 'end');
  }
  sec.occupiedRects.forEach((r, i) => {
    const base = y + 53 + Math.floor(i / 2) * 28;
    const x = 42 + (i % 2) * col;
    d.parts.push(`<g data-member-row="${i + 1}">`);
    d.text(x, base, String(i + 1).padStart(2, '0'), 16, d.pal.memberRail, 'start', 650);
    d.text(x + 40, base, shorten(r.label, 16), 16, d.pal.textPrimary, 'start', 500, col * 0.4 - 44);
    d.text(x + col * 0.56, base, pair(r.uMax - r.uMin, r.vMax - r.vMin), 16, d.pal.dimLine, 'middle', 500, col * 0.26);
    d.text(x + col - 16, base, `(${mm(r.uMin)}, ${mm(r.vMin)})`, 16, d.pal.dimLine, 'end', 500, col * 0.25);
    d.parts.push('</g>');
  });
  return y + 35 + Math.ceil(sec.occupiedRects.length / 2) * 28;
}

// 按实际高度排序，先顺排再从末项反向收紧，避免相邻引线相交。
export function labelPositions(heights: number[], low: number, high: number, spacing: number) {
  const gap = Math.min(spacing, (high - low) / Math.max(1, heights.length - 1));
  let cursor = low;
  const values = heights.map((h) => {
    const value = Math.max(cursor, h);
    cursor = value + gap;
    return value;
  });
  cursor = high;
  for (let i = values.length - 1; i >= 0; i--) {
    values[i] = Math.min(values[i], cursor);
    cursor = values[i] - gap;
  }
  return values;
}
