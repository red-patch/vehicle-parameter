import exifr from 'exifr';
import type { GeoPoint, ParsedExifMeta } from './types';

/**
 * 解析 EXIF DateTimeOriginal 字符串（如 "2026:12:23 18:49:11"）与可选 OffsetTimeOriginal（如 "+08:00"）。
 * - 含 OffsetTimeOriginal：按显式时区解析；
 * - 无 OffsetTimeOriginal：按指定 fallbackTimezoneOffsetMin 或设备当前本地时区解析，
 *   严禁将无时区 EXIF 字符串误按 UTC 解析导致与视频/录音时间轴错位。
 */
export function parseExifDateTime(
  raw: string | Date | undefined,
  offsetRaw?: string,
  fallbackTimezoneOffsetMin?: number,
): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : undefined;
  }

  const trimmed = String(raw).trim();
  const match = trimmed.match(/^(\d{4})[:-](\d{2})[:-](\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (!match) {
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fracMs = match[7] ? Number(match[7].slice(0, 3).padEnd(3, '0')) : 0;

  if (offsetRaw && /^[+-]\d{2}:?\d{2}$/.test(offsetRaw.trim())) {
    const normOffset = offsetRaw.trim().replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
    const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${String(fracMs).padStart(3, '0')}${normOffset}`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : undefined;
  }

  if (fallbackTimezoneOffsetMin !== undefined) {
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, fracMs);
    return utcMs - fallbackTimezoneOffsetMin * 60_000;
  }

  // 默认使用设备当前本地时区构造
  const localDate = new Date(year, month - 1, day, hour, minute, second, fracMs);
  const ms = localDate.getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

export interface ParsePhotoExifOptions {
  /** 无 EXIF 时回退使用的文件修改时间（Unix ms） */
  fileLastModifiedMs: number;
  /** 可选：无 OffsetTimeOriginal 时的固定时区偏移（分钟，如 UTC+8 为 +480） */
  fallbackTimezoneOffsetMin?: number;
}

interface ExifrRawOutput {
  DateTimeOriginal?: string | Date;
  CreateDate?: string | Date;
  OffsetTimeOriginal?: string;
  Orientation?: number;
  FocalLengthIn35mmFormat?: number;
  ExifImageWidth?: number;
  ExifImageHeight?: number;
  latitude?: number;
  longitude?: number;
  GPSLatitude?: number[] | Float64Array;
  GPSLongitude?: number[] | Float64Array;
  GPSLatitudeRef?: string;
  GPSLongitudeRef?: string;
  GPSAltitude?: number;
  GPSAltitudeRef?: number | Uint8Array;
}

/**
 * 保持 reviveValues: false，确保 DateTimeOriginal / CreateDate 以原始 EXIF 字符串返回，
 * 避免 exifr 提前按本机时区转成 Date 导致 OffsetTimeOriginal 与 fallbackTimezoneOffsetMin 失效。
 */
const EXIFR_PICK_OPTIONS = {
  gps: true,
  reviveValues: false,
  translateValues: false,
  pick: [
    'DateTimeOriginal',
    'CreateDate',
    'OffsetTimeOriginal',
    'Orientation',
    'FocalLengthIn35mmFormat',
    'ExifImageWidth',
    'ExifImageHeight',
    'GPSLatitude',
    'GPSLongitude',
    'GPSLatitudeRef',
    'GPSLongitudeRef',
    'GPSAltitude',
    'GPSAltitudeRef',
  ],
};

function dmsToDecimal(dms: number[] | Float64Array | undefined, ref: string | undefined): number | undefined {
  if (!dms || dms.length < 3) return undefined;
  const deg = Number(dms[0]);
  const min = Number(dms[1]);
  const sec = Number(dms[2]);
  if (!Number.isFinite(deg) || !Number.isFinite(min) || !Number.isFinite(sec)) return undefined;
  let dec = deg + min / 60 + sec / 3600;
  const normRef = (ref ?? '').trim().toUpperCase();
  if (normRef === 'S' || normRef === 'W') dec = -dec;
  return Number.isFinite(dec) ? dec : undefined;
}

// "Exif\0\0MM\0*" (big-endian TIFF) & "Exif\0\0II*\0" (little-endian TIFF)
const EXIF_TIFF_BE = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a];
const EXIF_TIFF_LE = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x49, 0x49, 0x2a, 0x00];

function indexOfSignature(haystack: Uint8Array, sig: readonly number[]): number {
  const limit = haystack.byteLength - sig.length;
  for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== sig[0]) continue;
    let matched = true;
    for (let j = 1; j < sig.length; j++) {
      if (haystack[i + j] !== sig[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

/**
 * 从新版 iPhone HEIC（如含 52B ftypheic/MiHB/MiHA 导致 exifr 直接报 Unknown file format）中
 * 提取内嵌的原始 TIFF EXIF 字节切片（从 Exif\0\0 后的 MM\0* 或 II*\0 起始，最多取 64KB）。
 */
export function extractEmbeddedExifTiffSlice(bytes: Uint8Array): Uint8Array | undefined {
  let idx = indexOfSignature(bytes, EXIF_TIFF_BE);
  if (idx === -1) idx = indexOfSignature(bytes, EXIF_TIFF_LE);
  if (idx === -1) return undefined;
  const tiffStart = idx + 6; // 跳过 "Exif\0\0"
  const tiffEnd = Math.min(bytes.byteLength, tiffStart + 65_536);
  return bytes.subarray(tiffStart, tiffEnd);
}

async function readHeadBytesForHeicFallback(
  input: Blob | Uint8Array | ArrayBuffer,
  maxBytes = 512 * 1024,
): Promise<Uint8Array> {
  if (input instanceof Uint8Array) {
    return input.subarray(0, Math.min(input.byteLength, maxBytes));
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input, 0, Math.min(input.byteLength, maxBytes));
  }
  const buf = await input.slice(0, Math.min(input.size, maxBytes)).arrayBuffer();
  return new Uint8Array(buf);
}

async function parseWithHeicFallback(
  input: Blob | Uint8Array | ArrayBuffer,
): Promise<ExifrRawOutput | undefined> {
  try {
    const direct = (await exifr.parse(input, EXIFR_PICK_OPTIONS)) as ExifrRawOutput | undefined;
    if (direct) return direct;
  } catch {
    // 部分新版 iOS HEIC（ftyp 含 MiHB/MiHA 等扩展品牌）会触发 exifr Unknown file format，进入内嵌 TIFF 回退
  }

  const head = await readHeadBytesForHeicFallback(input);
  const tiffSlice = extractEmbeddedExifTiffSlice(head);
  if (!tiffSlice) return undefined;

  try {
    return (await exifr.parse(tiffSlice, EXIFR_PICK_OPTIONS)) as ExifrRawOutput | undefined;
  } catch {
    return undefined;
  }
}

/**
 * 分块读取照片（JPEG / HEIC / PNG / WebP / TIFF）的 EXIF 时间、GPS、方向与焦距。
 * - 自动兼容新版 iPhone HEIC（ftyp 含 MiHB/MiHA）内嵌 TIFF EXIF 块提取；
 * - 无 EXIF 或被聊天软件剥离时安全回退到 fileLastModifiedMs 并标记 capturedTimeSource: 'file_mtime'。
 */
export async function parsePhotoExifMetadata(
  input: Blob | Uint8Array | ArrayBuffer,
  options: ParsePhotoExifOptions,
): Promise<ParsedExifMeta> {
  const raw = await parseWithHeicFallback(input);
  if (!raw) {
    return {
      capturedAtMs: options.fileLastModifiedMs,
      capturedTimeSource: 'file_mtime',
    };
  }

  const parsedMs =
    parseExifDateTime(raw.DateTimeOriginal, raw.OffsetTimeOriginal, options.fallbackTimezoneOffsetMin) ??
    parseExifDateTime(raw.CreateDate, raw.OffsetTimeOriginal, options.fallbackTimezoneOffsetMin);

  let geo: GeoPoint | undefined;
  const lat =
    typeof raw.latitude === 'number' && Number.isFinite(raw.latitude)
      ? raw.latitude
      : dmsToDecimal(raw.GPSLatitude, raw.GPSLatitudeRef);
  const lng =
    typeof raw.longitude === 'number' && Number.isFinite(raw.longitude)
      ? raw.longitude
      : dmsToDecimal(raw.GPSLongitude, raw.GPSLongitudeRef);

  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  ) {
    let altM: number | undefined;
    if (typeof raw.GPSAltitude === 'number' && Number.isFinite(raw.GPSAltitude)) {
      const isBelowSea =
        raw.GPSAltitudeRef === 1 ||
        (raw.GPSAltitudeRef instanceof Uint8Array && raw.GPSAltitudeRef[0] === 1);
      altM = isBelowSea ? -raw.GPSAltitude : raw.GPSAltitude;
    }
    geo = {
      lat,
      lng,
      altM,
      source: 'exif',
    };
  }

  return {
    capturedAtMs: parsedMs ?? options.fileLastModifiedMs,
    capturedTimeSource: parsedMs !== undefined ? 'exif' : 'file_mtime',
    width: typeof raw.ExifImageWidth === 'number' ? raw.ExifImageWidth : undefined,
    height: typeof raw.ExifImageHeight === 'number' ? raw.ExifImageHeight : undefined,
    orientation: typeof raw.Orientation === 'number' ? raw.Orientation : undefined,
    focalLength35mm:
      typeof raw.FocalLengthIn35mmFormat === 'number' ? raw.FocalLengthIn35mmFormat : undefined,
    geo,
  };
}
