import type { SliceableBinary } from './types';

/**
 * 流式 ZIP STORE（compression method = 0，无压缩）写入器：
 * - 专为百兆级已压缩媒体（JPEG/HEIC/MP4/MOV/M4A）设计，零 deflate 内存开销；
 * - 支持分块写入任意目标（如 OPFS FileSystemWritableFileStream 或内存数组）；
 * - 严格设置 UTF-8 文件名标志位（bit 11 = 0x0800），兼容 macOS Finder / unzip / Rust zip crate。
 */

const CHUNK_SIZE_BYTES = 1024 * 1024; // 1 MiB 流式读取切片
const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const UTF8_FLAG = 0x0800;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Update(crc: number, chunk: Uint8Array): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < chunk.byteLength; i++) {
    c = CRC32_TABLE[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function crc32Bytes(data: Uint8Array): number {
  return crc32Update(0, data);
}

function toDosTimeDate(ms: number): { dosTime: number; dosDate: number } {
  const d = new Date(ms);
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

export interface ZipStoreEntryInput {
  /** ZIP 内相对路径（使用 `/` 分隔，禁止以 `/` 开头或含 `..`） */
  path: string;
  /** 可传入内存字节、文本字符串或支持流式切片的大文件 */
  data: Uint8Array | string | SliceableBinary;
  /** 可选修改时间戳（Unix ms），默认当前时间 */
  mtimeMs?: number;
}

export type ZipChunkSink = (chunk: Uint8Array) => void | Promise<void>;

interface CentralDirRecord {
  nameBytes: Uint8Array;
  crc32: number;
  size: number;
  localHeaderOffset: number;
  dosTime: number;
  dosDate: number;
}

function normalizeZipPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.split('/').some((seg) => seg === '..')) {
    throw new Error(`Invalid ZIP entry path: "${rawPath}"`);
  }
  return normalized;
}

function isSliceable(data: Uint8Array | string | SliceableBinary): data is SliceableBinary {
  return (
    typeof data === 'object' &&
    data !== null &&
    !ArrayBuffer.isView(data) &&
    typeof data.slice === 'function' &&
    typeof data.size === 'number'
  );
}

const MAX_UINT32 = 0xffffffff;
const MAX_UINT16 = 0xffff;

/**
 * 流式写出标准 ZIP（STORE 模式）到指定 sink，返回总字节数。
 * 若条目数超 65,535 或总字节/单文件超 4 GiB（32-bit ZIP 格式上限），抛出明确中文错误避免静默截断回绕。
 */
export async function writeZipStoreStream(
  entries: ZipStoreEntryInput[],
  sink: ZipChunkSink,
): Promise<number> {
  if (entries.length > MAX_UINT16) {
    throw new Error(`ZIP 条目数超出标准上限（${entries.length} > ${MAX_UINT16}），请拆分为多个调研包`);
  }
  const encoder = new TextEncoder();
  const records: CentralDirRecord[] = [];
  let offset = 0;

  const emit = async (chunk: Uint8Array) => {
    if (chunk.byteLength === 0) return;
    if (offset + chunk.byteLength > MAX_UINT32) {
      throw new Error('调研包体积超出标准 32-bit ZIP 上限（4 GB），请开启轻包导出或分段归档');
    }
    await sink(chunk);
    offset += chunk.byteLength;
  };

  for (const entry of entries) {
    const safePath = normalizeZipPath(entry.path);
    const nameBytes = encoder.encode(safePath);
    const { dosTime, dosDate } = toDosTimeDate(entry.mtimeMs ?? Date.now());
    const localHeaderOffset = offset;

    let size = 0;
    let crc = 0;

    if (isSliceable(entry.data)) {
      size = entry.data.size;
      if (size > MAX_UINT32) {
        throw new Error(`单文件「${safePath}」超出 4 GB ZIP 上限，请开启轻包导出`);
      }
      // 第一遍流式计算 CRC32（不占大内存），确保 Local File Header 携带真实 CRC/Size（兼容所有解压器）
      for (let pos = 0; pos < size; pos += CHUNK_SIZE_BYTES) {
        const chunk = await entry.data.slice(pos, Math.min(size, pos + CHUNK_SIZE_BYTES));
        crc = crc32Update(crc, chunk);
      }

      const lfh = buildLocalFileHeader(nameBytes, crc, size, dosTime, dosDate);
      await emit(lfh);

      for (let pos = 0; pos < size; pos += CHUNK_SIZE_BYTES) {
        const chunk = await entry.data.slice(pos, Math.min(size, pos + CHUNK_SIZE_BYTES));
        await emit(chunk);
      }
    } else {
      const payload = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
      size = payload.byteLength;
      crc = crc32Bytes(payload);
      const lfh = buildLocalFileHeader(nameBytes, crc, size, dosTime, dosDate);
      await emit(lfh);
      await emit(payload);
    }

    records.push({
      nameBytes,
      crc32: crc,
      size,
      localHeaderOffset,
      dosTime,
      dosDate,
    });
  }

  // Central Directory
  const centralDirOffset = offset;
  for (const rec of records) {
    const cdh = new Uint8Array(46 + rec.nameBytes.byteLength);
    const view = new DataView(cdh.buffer);
    view.setUint32(0, CENTRAL_DIR_HEADER_SIG, true);
    view.setUint16(4, 20, true); // version made by
    view.setUint16(6, 20, true); // version needed
    view.setUint16(8, UTF8_FLAG, true);
    view.setUint16(10, 0, true); // compression method: STORE
    view.setUint16(12, rec.dosTime, true);
    view.setUint16(14, rec.dosDate, true);
    view.setUint32(16, rec.crc32, true);
    view.setUint32(20, rec.size, true);
    view.setUint32(24, rec.size, true);
    view.setUint16(28, rec.nameBytes.byteLength, true);
    view.setUint16(30, 0, true); // extra len
    view.setUint16(32, 0, true); // comment len
    view.setUint16(34, 0, true); // disk start
    view.setUint16(36, 0, true); // internal attrs
    view.setUint32(38, 0, true); // external attrs
    view.setUint32(42, rec.localHeaderOffset, true);
    cdh.set(rec.nameBytes, 46);
    await emit(cdh);
  }
  const centralDirSize = offset - centralDirOffset;

  // End of Central Directory Record
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, END_OF_CENTRAL_DIR_SIG, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, records.length, true);
  eocdView.setUint16(10, records.length, true);
  eocdView.setUint32(12, centralDirSize, true);
  eocdView.setUint32(16, centralDirOffset, true);
  eocdView.setUint16(20, 0, true);
  await emit(eocd);

  return offset;
}

function buildLocalFileHeader(
  nameBytes: Uint8Array,
  crc: number,
  size: number,
  dosTime: number,
  dosDate: number,
): Uint8Array {
  const buf = new Uint8Array(30 + nameBytes.byteLength);
  const view = new DataView(buf.buffer);
  view.setUint32(0, LOCAL_FILE_HEADER_SIG, true);
  view.setUint16(4, 20, true); // version needed
  view.setUint16(6, UTF8_FLAG, true);
  view.setUint16(8, 0, true); // compression method: STORE
  view.setUint16(10, dosTime, true);
  view.setUint16(12, dosDate, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, nameBytes.byteLength, true);
  view.setUint16(28, 0, true); // extra field len
  buf.set(nameBytes, 30);
  return buf;
}

/** 便捷封装：将小型条目直接打包成单个 Uint8Array（测试或轻包使用） */
export async function buildZipStoreBuffer(entries: ZipStoreEntryInput[]): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  await writeZipStoreStream(entries, (chunk) => {
    chunks.push(chunk);
    total += chunk.byteLength;
  });
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.byteLength;
  }
  return out;
}
