import { v5Uid } from './catalog';
import type { TimeBlock, TimeBlockType } from './types';

export interface SplitTimeSegment {
  fromMin: number;
  toMin: number;
  part: 'day1' | 'day2';
}

export function decimalToHHMM(val: number): string | null {
  if (!Number.isFinite(val)) return null;
  const clamped = Math.max(0, Math.min(24, val));
  const totalMin = Math.round(clamped * 60);
  if (totalMin === 1440) return '24:00';
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function hhmmToMin(str: string): number {
  if (typeof str !== 'string') return NaN;
  const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h === 24 && min === 0) return 1440;
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN;
  return h * 60 + min;
}

export function isValidTimeStr(str: string): boolean {
  return Number.isFinite(hhmmToMin(str));
}

export function splitTimeBlock(block: Pick<TimeBlock, 'start' | 'end' | 'overnight'>): SplitTimeSegment[] {
  const s = hhmmToMin(block?.start);
  const e = hhmmToMin(block?.end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return [];
  const overnight = Boolean(block.overnight || e < s);
  if (overnight) {
    const segs: SplitTimeSegment[] = [];
    if (s < 1440) segs.push({ fromMin: s, toMin: 1440, part: 'day1' });
    if (e > 0) segs.push({ fromMin: 0, toMin: e, part: 'day2' });
    return segs;
  }
  if (e === s) return [];
  return [{ fromMin: s, toMin: e, part: 'day1' }];
}

export function formatTimeBlockRange(block: Pick<TimeBlock, 'start' | 'end' | 'overnight'>): string {
  const s = hhmmToMin(block?.start);
  const e = hhmmToMin(block?.end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return '';
  const overnight = Boolean(block.overnight || e < s);
  return `${block.start}–${overnight ? '次日 ' : ''}${block.end}`;
}

export function parseLegacyPeriodsToBlocks(str: string, type: TimeBlockType): TimeBlock[] {
  if (!str || typeof str !== 'string') return [];
  return str
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((part): TimeBlock | null => {
      const [a, b] = part.split('-').map(Number);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      const start = decimalToHHMM(a);
      const end = decimalToHHMM(b);
      if (!start || !end) return null;
      return { id: v5Uid('tb'), type, start, end, overnight: b < a };
    })
    .filter((item): item is TimeBlock => item !== null);
}

export function parseDwellMinutes(str: number | string | null | undefined): number | null {
  if (typeof str === 'number' && Number.isFinite(str)) return str;
  if (typeof str !== 'string') return null;
  const m = str.match(/(\d+(?:\.\d+)?)\s*(?:min|分钟)/i);
  return m ? Number(m[1]) : null;
}

export function parseStopCount(str: number | string | null | undefined): number | null {
  if (typeof str === 'number' && Number.isFinite(str)) return str;
  if (typeof str !== 'string') return null;
  const m = str.match(/\d+/);
  return m ? Number(m[0]) : null;
}
