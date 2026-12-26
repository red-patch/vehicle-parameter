import type { GeoPoint, ParsedIsoBmffMeta, SliceableBinary } from './types';

/** QuickTime / ISO BMFF 纪元（1904-01-01T00:00:00Z）相对 Unix 纪元（1970-01-01T00:00:00Z）的秒偏移 */
export const QT_EPOCH_OFFSET_SEC = 2_082_844_800;

/** 将浏览器 Blob/File 包装为 SliceableBinary */
export function blobToSliceable(blob: Blob): SliceableBinary {
  return {
    size: blob.size,
    async slice(start: number, end: number): Promise<Uint8Array> {
      const clampedStart = Math.max(0, Math.min(start, blob.size));
      const clampedEnd = Math.max(clampedStart, Math.min(end, blob.size));
      const buf = await blob.slice(clampedStart, clampedEnd).arrayBuffer();
      return new Uint8Array(buf);
    },
  };
}

/** 将内存 Uint8Array 包装为 SliceableBinary（便于单元测试） */
export function bytesToSliceable(bytes: Uint8Array): SliceableBinary {
  return {
    size: bytes.byteLength,
    async slice(start: number, end: number): Promise<Uint8Array> {
      const clampedStart = Math.max(0, Math.min(start, bytes.byteLength));
      const clampedEnd = Math.max(clampedStart, Math.min(end, bytes.byteLength));
      return bytes.subarray(clampedStart, clampedEnd);
    },
  };
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readUint64BE(bytes: Uint8Array, offset: number): number {
  const hi = readUint32BE(bytes, offset);
  const lo = readUint32BE(bytes, offset + 4);
  return hi * 4_294_967_296 + lo;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * 解析 ISO-6709 坐标字符串，例如：
 * - "+22.7634+114.0272+058.347/"
 * - "+31.2304+121.4737/"
 * - "-33.8688+151.2093-012.5/"
 */
export function parseIso6709(raw: string, accuracyM?: number): GeoPoint | undefined {
  const trimmed = raw.trim();
  const match = trimmed.match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?\/?$/);
  if (!match) return undefined;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  const altM = match[3] !== undefined ? Number(match[3]) : undefined;
  return {
    lat,
    lng,
    altM: altM !== undefined && Number.isFinite(altM) ? altM : undefined,
    accuracyM: accuracyM !== undefined && Number.isFinite(accuracyM) ? accuracyM : undefined,
    source: 'quicktime',
  };
}

/**
 * 解析 Apple QuickTime creationdate 字符串（如 "2026-12-23T18:47:58+0800" 或带冒号时区）
 */
export function parseQuicktimeCreationDate(raw: string): number | undefined {
  const trimmed = raw.trim();
  // 规范化末尾 "+0800" -> "+08:00" 以确保全引擎兼容
  const normalized = trimmed.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface BoxHeader {
  offset: number;
  size: number;
  headerSize: number;
  type: string;
}

function iterBoxesInBuffer(bytes: Uint8Array, start: number, end: number): BoxHeader[] {
  const boxes: BoxHeader[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = readUint32BE(bytes, pos);
    const type = readAscii(bytes, pos + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = readUint64BE(bytes, pos + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    boxes.push({ offset: pos, size, headerSize, type });
    pos += size;
  }
  return boxes;
}

/**
 * 解析 moov -> meta（QuickTime mdta keys + ilst）
 * 提取 com.apple.quicktime.location.ISO6709 / accuracy.horizontal / creationdate
 */
function parseMdtaMetaBox(bytes: Uint8Array, payloadStart: number, payloadEnd: number): {
  creationDateRaw?: string;
  iso6709Raw?: string;
  accuracyM?: number;
} {
  // meta 可能是 FullBox（含 4 字节 version+flags，前 4 字节为 0）或直接容器
  let cursor = payloadStart;
  if (
    cursor + 4 <= payloadEnd &&
    bytes[cursor] === 0 &&
    bytes[cursor + 1] === 0 &&
    bytes[cursor + 2] === 0 &&
    bytes[cursor + 3] === 0
  ) {
    cursor += 4;
  }

  const children = iterBoxesInBuffer(bytes, cursor, payloadEnd);
  const keysBox = children.find((b) => b.type === 'keys');
  const ilstBox = children.find((b) => b.type === 'ilst');
  if (!keysBox || !ilstBox) return {};

  // 解析 keys：version(1) + flags(3) + entry_count(4) + entries[key_size(4) + namespace(4) + key_value]
  const kStart = keysBox.offset + keysBox.headerSize;
  const kEnd = keysBox.offset + keysBox.size;
  if (kStart + 8 > kEnd) return {};
  const entryCount = readUint32BE(bytes, kStart + 4);
  const keyNames: string[] = [];
  let kPos = kStart + 8;
  for (let i = 0; i < entryCount && kPos + 8 <= kEnd; i++) {
    const keySize = readUint32BE(bytes, kPos);
    if (keySize < 8 || kPos + keySize > kEnd) break;
    const keyName = decodeUtf8(bytes.subarray(kPos + 8, kPos + keySize));
    keyNames.push(keyName);
    kPos += keySize;
  }

  // 解析 ilst：每个子 box 的 type 4 字节为 1-based key index（uint32 BE）
  const iStart = ilstBox.offset + ilstBox.headerSize;
  const iEnd = ilstBox.offset + ilstBox.size;
  const result: { creationDateRaw?: string; iso6709Raw?: string; accuracyM?: number } = {};

  let iPos = iStart;
  while (iPos + 8 <= iEnd) {
    const itemSize = readUint32BE(bytes, iPos);
    if (itemSize < 8 || iPos + itemSize > iEnd) break;
    const keyIndex = readUint32BE(bytes, iPos + 4);
    const keyName = keyNames[keyIndex - 1];
    if (keyName) {
      const subBoxes = iterBoxesInBuffer(bytes, iPos + 8, iPos + itemSize);
      const dataBox = subBoxes.find((b) => b.type === 'data');
      if (dataBox) {
        // data box payload: type(4B) + locale(4B) + value bytes
        const dStart = dataBox.offset + dataBox.headerSize + 8;
        const dEnd = dataBox.offset + dataBox.size;
        if (dStart <= dEnd) {
          const valStr = decodeUtf8(bytes.subarray(dStart, dEnd)).replace(/\0+$/, '').trim();
          if (keyName === 'com.apple.quicktime.creationdate') {
            result.creationDateRaw = valStr;
          } else if (keyName === 'com.apple.quicktime.location.ISO6709') {
            result.iso6709Raw = valStr;
          } else if (keyName === 'com.apple.quicktime.location.accuracy.horizontal') {
            const num = Number(valStr);
            if (Number.isFinite(num)) result.accuracyM = num;
          }
        }
      }
    }
    iPos += itemSize;
  }

  return result;
}

/**
 * 兼容旧版 udta -> ©xyz 或 udta -> meta -> ilst -> ©xyz
 */
function parseLegacyUdtaGeo(bytes: Uint8Array, payloadStart: number, payloadEnd: number): string | undefined {
  const children = iterBoxesInBuffer(bytes, payloadStart, payloadEnd);
  for (const child of children) {
    if (child.type === '\xa9xyz') {
      // QuickTime international text: length(2B) + lang(2B) + utf8
      const start = child.offset + child.headerSize;
      const end = child.offset + child.size;
      if (start + 4 <= end) {
        const textLen = (bytes[start] << 8) | bytes[start + 1];
        const actualEnd = Math.min(end, start + 4 + textLen);
        return decodeUtf8(bytes.subarray(start + 4, actualEnd)).trim();
      }
    }
    if (child.type === 'meta') {
      const mStart = child.offset + child.headerSize;
      const mEnd = child.offset + child.size;
      const skip =
        mStart + 4 <= mEnd &&
        bytes[mStart] === 0 &&
        bytes[mStart + 1] === 0 &&
        bytes[mStart + 2] === 0 &&
        bytes[mStart + 3] === 0
          ? 4
          : 0;
      const found = parseLegacyUdtaGeo(bytes, mStart + skip, mEnd);
      if (found) return found;
    }
    if (child.type === 'ilst') {
      const iBoxes = iterBoxesInBuffer(bytes, child.offset + child.headerSize, child.offset + child.size);
      const xyz = iBoxes.find((b) => b.type === '\xa9xyz');
      if (xyz) {
        const dBoxes = iterBoxesInBuffer(bytes, xyz.offset + xyz.headerSize, xyz.offset + xyz.size);
        const dataBox = dBoxes.find((b) => b.type === 'data');
        if (dataBox && dataBox.offset + dataBox.headerSize + 8 <= dataBox.offset + dataBox.size) {
          return decodeUtf8(
            bytes.subarray(dataBox.offset + dataBox.headerSize + 8, dataBox.offset + dataBox.size),
          ).trim();
        }
      }
    }
  }
  return undefined;
}

export interface ParseIsoBmffOptions {
  /** 是否为音频文件（用于启用 iPhone 语音备忘录停录时间反推启发式） */
  isAudio?: boolean;
  /** 允许读入内存的最大 moov box 体积（默认 16 MB，防止异常大文件 OOM） */
  maxMoovBytes?: number;
}

/**
 * 流式跳跃定位顶层 moov box 并解析时间戳、时长与 GPS，绝不将百兆级媒体整体读入内存。
 */
export async function parseIsoBmffMetadata(
  source: SliceableBinary,
  options: ParseIsoBmffOptions = {},
): Promise<ParsedIsoBmffMeta> {
  const maxMoovBytes = options.maxMoovBytes ?? 16 * 1024 * 1024;
  let pos = 0;
  let moovOffset = -1;
  let moovSize = 0;
  let moovHeaderSize = 8;

  // 1. 仅按 16 字节头跳跃扫描顶层 box，定位 moov（支持 moov 在文件尾部）
  let guard = 0;
  while (pos + 8 <= source.size && guard < 2048) {
    guard++;
    const hdr = await source.slice(pos, Math.min(pos + 16, source.size));
    if (hdr.byteLength < 8) break;
    let size = readUint32BE(hdr, 0);
    const type = readAscii(hdr, 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (hdr.byteLength < 16) break;
      size = readUint64BE(hdr, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = source.size - pos;
    }
    if (size < headerSize || pos + size > source.size) break;

    if (type === 'moov') {
      moovOffset = pos;
      moovSize = size;
      moovHeaderSize = headerSize;
      break;
    }
    pos += size;
  }

  if (moovOffset < 0 || moovSize <= moovHeaderSize || moovSize > maxMoovBytes) {
    return { needsCalibration: false };
  }

  // 2. 只切片读取 moov 本体
  const moovBytes = await source.slice(moovOffset, moovOffset + moovSize);
  const moovChildren = iterBoxesInBuffer(moovBytes, moovHeaderSize, moovBytes.byteLength);

  let mvhdCreationMs: number | undefined;
  let mvhdModificationMs: number | undefined;
  let durationSec: number | undefined;

  const mvhd = moovChildren.find((b) => b.type === 'mvhd');
  if (mvhd) {
    const p = mvhd.offset + mvhd.headerSize;
    const end = mvhd.offset + mvhd.size;
    if (p + 20 <= end) {
      const version = moovBytes[p];
      let ctimeQt = 0;
      let mtimeQt = 0;
      let timescale = 0;
      let duration = 0;
      if (version === 1 && p + 32 <= end) {
        ctimeQt = readUint64BE(moovBytes, p + 4);
        mtimeQt = readUint64BE(moovBytes, p + 12);
        timescale = readUint32BE(moovBytes, p + 20);
        duration = readUint64BE(moovBytes, p + 24);
      } else {
        ctimeQt = readUint32BE(moovBytes, p + 4);
        mtimeQt = readUint32BE(moovBytes, p + 8);
        timescale = readUint32BE(moovBytes, p + 12);
        duration = readUint32BE(moovBytes, p + 16);
      }
      if (ctimeQt > QT_EPOCH_OFFSET_SEC) {
        mvhdCreationMs = (ctimeQt - QT_EPOCH_OFFSET_SEC) * 1000;
      }
      if (mtimeQt > QT_EPOCH_OFFSET_SEC) {
        mvhdModificationMs = (mtimeQt - QT_EPOCH_OFFSET_SEC) * 1000;
      }
      if (timescale > 0 && duration >= 0) {
        durationSec = Math.round((duration / timescale) * 1000) / 1000;
      }
    }
  }

  // 3. 主路径：解析 moov -> meta（mdta keys + ilst）
  let creationDateRaw: string | undefined;
  let iso6709Raw: string | undefined;
  let accuracyM: number | undefined;

  for (const child of moovChildren) {
    if (child.type === 'meta') {
      const mdta = parseMdtaMetaBox(
        moovBytes,
        child.offset + child.headerSize,
        child.offset + child.size,
      );
      if (mdta.creationDateRaw) creationDateRaw = mdta.creationDateRaw;
      if (mdta.iso6709Raw) iso6709Raw = mdta.iso6709Raw;
      if (mdta.accuracyM !== undefined) accuracyM = mdta.accuracyM;
    }
  }

  // 4. 兼容兜底：解析 moov -> udta -> ©xyz
  if (!iso6709Raw) {
    for (const child of moovChildren) {
      if (child.type === 'udta') {
        const legacy = parseLegacyUdtaGeo(
          moovBytes,
          child.offset + child.headerSize,
          child.offset + child.size,
        );
        if (legacy) {
          iso6709Raw = legacy;
          break;
        }
      }
    }
  }

  const geo = iso6709Raw ? parseIso6709(iso6709Raw, accuracyM) : undefined;
  const qtCreationMs = creationDateRaw ? parseQuicktimeCreationDate(creationDateRaw) : undefined;

  // 5. 推导起止时间（含 iPhone 语音备忘录 .m4a 停录/导出时刻反推启发式）
  let startedAtMs: number | undefined;
  let endedAtMs: number | undefined;
  let needsCalibration = false;

  const durationMs = durationSec !== undefined ? Math.round(durationSec * 1000) : 0;

  if (qtCreationMs !== undefined) {
    startedAtMs = qtCreationMs;
    endedAtMs = qtCreationMs + durationMs;
  } else if (mvhdCreationMs !== undefined) {
    const modDeltaSec =
      mvhdModificationMs !== undefined ? (mvhdModificationMs - mvhdCreationMs) / 1000 : undefined;
    const looksLikeExportEndTime =
      Boolean(options.isAudio) &&
      durationSec !== undefined &&
      durationSec >= 5 &&
      modDeltaSec !== undefined &&
      modDeltaSec >= -1 &&
      modDeltaSec <= 2;

    if (looksLikeExportEndTime) {
      endedAtMs = mvhdCreationMs;
      startedAtMs = mvhdCreationMs - durationMs;
      needsCalibration = true;
    } else {
      startedAtMs = mvhdCreationMs;
      endedAtMs = mvhdCreationMs + durationMs;
    }
  }

  return {
    startedAtMs,
    endedAtMs,
    mvhdCreationMs,
    mvhdModificationMs,
    quicktimeCreationDateRaw: creationDateRaw,
    durationSec,
    geo,
    needsCalibration,
  };
}
