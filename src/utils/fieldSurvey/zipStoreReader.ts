import type { SliceableBinary } from './types';

/**
 * 零外部依赖、大文件流式切片 ZIP 读取器：
 * - 专为移动端恢复 `.vpwsurvey.zip` 调研包设计；
 * - STORE（method=0）条目直接 `file.slice()` 零内存拷贝；
 * - DEFLATE（method=8）条目优先复用浏览器原生 `DecompressionStream('deflate-raw')`；
 * - 严格过滤 `__MACOSX/` 与目录项，拦截含 `..` 或绝对路径的恶意条目。
 */

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const MAX_EOCD_SEARCH_BYTES = 22 + 65535;

export interface ZipCentralDirEntry {
  path: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  localHeaderOffset: number;
}

function validateZipEntryPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`压缩包内含非法绝对路径：「${rawPath}」`);
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) {
    throw new Error(`压缩包内含越权路径：「${rawPath}」`);
  }
  return normalized;
}

/**
 * 读取 ZIP Central Directory，返回过滤目录与 macOS 元数据垃圾后的文件条目列表。
 */
export async function readZipDirectory(source: SliceableBinary): Promise<ZipCentralDirEntry[]> {
  if (source.size < 22) {
    throw new Error('文件过小，不是有效的 ZIP 压缩包');
  }

  const tailLen = Math.min(source.size, MAX_EOCD_SEARCH_BYTES);
  const tailOffset = source.size - tailLen;
  const tailBytes = await source.slice(tailOffset, source.size);
  const tailView = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength);

  let eocdPos = -1;
  for (let i = tailBytes.byteLength - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === END_OF_CENTRAL_DIR_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('未找到 ZIP 目录索引，请确认选择的是有效的 .vpwsurvey.zip 文件');
  }

  const centralDirSize = tailView.getUint32(eocdPos + 12, true);
  const centralDirOffset = tailView.getUint32(eocdPos + 16, true);
  if (
    centralDirOffset === 0xffffffff ||
    centralDirSize === 0xffffffff
  ) {
    throw new Error('暂不支持超过 4 GB 的 ZIP64 压缩包');
  }
  if (centralDirOffset + centralDirSize > source.size) {
    throw new Error('ZIP 目录索引越界，压缩包可能已损坏或未完整下载');
  }

  const cdBytes = await source.slice(centralDirOffset, centralDirOffset + centralDirSize);
  const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries: ZipCentralDirEntry[] = [];

  let cursor = 0;
  while (cursor + 46 <= cdBytes.byteLength) {
    const sig = cdView.getUint32(cursor, true);
    if (sig !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error('ZIP Central Directory 签名损坏');
    }

    const compressionMethod = cdView.getUint16(cursor + 10, true);
    const crc32 = cdView.getUint32(cursor + 16, true);
    const compressedSize = cdView.getUint32(cursor + 20, true);
    const uncompressedSize = cdView.getUint32(cursor + 24, true);
    const nameLen = cdView.getUint16(cursor + 28, true);
    const extraLen = cdView.getUint16(cursor + 30, true);
    const commentLen = cdView.getUint16(cursor + 32, true);
    const localHeaderOffset = cdView.getUint32(cursor + 42, true);

    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > cdBytes.byteLength) {
      throw new Error('ZIP 文件条目元数据越界，压缩包可能已损坏');
    }

    const nameSlice = cdBytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const rawPath = decoder.decode(nameSlice);
    const safePath = validateZipEntryPath(rawPath);

    if (!safePath.endsWith('/') && !safePath.startsWith('__MACOSX/')) {
      entries.push({
        path: safePath,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        crc32,
        localHeaderOffset,
      });
    }

    cursor = nextCursor;
  }

  return entries;
}

/**
 * 从 Blob/File 中按条目偏移提取文件 Blob：
 * - STORE（method=0）零拷贝返回 `file.slice(...)`；
 * - DEFLATE（method=8）使用 `DecompressionStream('deflate-raw')` 解压。
 */
export async function extractZipEntryBlob(
  file: Blob,
  entry: ZipCentralDirEntry,
  mimeType?: string,
): Promise<Blob> {
  if (entry.localHeaderOffset + 30 > file.size) {
    throw new Error(`ZIP 条目「${entry.path}」本地头越界`);
  }

  const lfhBuf = await file.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer();
  const lfhView = new DataView(lfhBuf);
  if (lfhView.getUint32(0, true) !== LOCAL_FILE_HEADER_SIG) {
    throw new Error(`ZIP 条目「${entry.path}」本地头签名无效`);
  }

  const lfhNameLen = lfhView.getUint16(26, true);
  const lfhExtraLen = lfhView.getUint16(28, true);
  const dataOffset = entry.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;

  if (entry.compressionMethod === 0) {
    const end = dataOffset + entry.uncompressedSize;
    if (end > file.size) {
      throw new Error(`ZIP 条目「${entry.path}」数据越界，压缩包可能不完整`);
    }
    return mimeType ? file.slice(dataOffset, end, mimeType) : file.slice(dataOffset, end);
  }

  if (entry.compressionMethod === 8) {
    const end = dataOffset + entry.compressedSize;
    if (end > file.size) {
      throw new Error(`ZIP 条目「${entry.path}」压缩数据越界，压缩包可能不完整`);
    }
    if (typeof DecompressionStream !== 'function') {
      throw new Error(`当前浏览器不支持解压 DEFLATE 压缩条目（「${entry.path}」）`);
    }
    const compressedSlice = file.slice(dataOffset, end);
    const ds = new DecompressionStream('deflate-raw');
    const sourceStream =
      typeof compressedSlice.stream === 'function'
        ? compressedSlice.stream()
        : new ReadableStream<Uint8Array>({
            async start(controller) {
              const buf = await compressedSlice.arrayBuffer();
              controller.enqueue(new Uint8Array(buf));
              controller.close();
            },
          });
    const decompressedStream = sourceStream.pipeThrough(
      ds as unknown as TransformStream<Uint8Array, Uint8Array>,
    );
    const reader = decompressedStream.getReader();
    const outChunks: BlobPart[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) outChunks.push(new Uint8Array(value));
    }
    return new Blob(outChunks, mimeType ? { type: mimeType } : undefined);
  }

  throw new Error(`不支持的 ZIP 压缩方式（method=${entry.compressionMethod}）：「${entry.path}」`);
}

/** 从 ZIP 中读取 UTF-8 文本条目 */
export async function extractZipEntryText(
  file: Blob,
  entry: ZipCentralDirEntry,
): Promise<string> {
  const blob = await extractZipEntryBlob(file, entry, 'text/plain;charset=utf-8');
  if (typeof blob.text === 'function') {
    return await blob.text();
  }
  const buf = await blob.arrayBuffer();
  return new TextDecoder('utf-8').decode(new Uint8Array(buf));
}
