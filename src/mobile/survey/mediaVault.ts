import {
  blobToSliceable,
  ensurePlayableBlobMime,
  inferKindHintFromVaultKey,
  type MediaMimeKindHint,
  type SliceableBinary,
} from '../../utils/fieldSurvey';

/**
 * 移动端现场调研本地媒体仓：
 * - 优先使用 OPFS（Origin Private File System）流式落盘，避免百兆视频常驻内存；
 * - 不支持 OPFS 时自动降级至 IndexedDB Blob 存储；
 * - 支持按项目维度一键释放已导出项目的本地缓存。
 */

const OPFS_ROOT_DIR = 'vpw-field-surveys';
const IDB_NAME = 'vpw_field_survey_vault_v1';
const IDB_STORE = 'blobs';

function thumbKey(mediaId: string): string {
  return `_thumb_${mediaId}`;
}

function safeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_');
}

async function getOpfsProjectDir(projectId: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
    return null;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const base = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create });
    return await base.getDirectoryHandle(safeSegment(projectId), { create });
  } catch {
    return null;
  }
}

function openVaultIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('无法打开本地 IndexedDB 媒体仓'));
  });
}

function idbKey(projectId: string, key: string): string {
  return `${safeSegment(projectId)}/${safeSegment(key)}`;
}

async function idbPut(fullKey: string, blob: Blob): Promise<void> {
  const db = await openVaultIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(blob, fullKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 写入失败'));
  });
  db.close();
}

async function idbGet(fullKey: string): Promise<Blob | null> {
  const db = await openVaultIdb();
  const result = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(fullKey);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 读取失败'));
  });
  db.close();
  return result;
}

async function idbDeletePrefix(prefix: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openVaultIdb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
        cursor.delete();
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 清理失败'));
  });
  db.close();
}

/** 将媒体 Blob/File 写入本机仓（OPFS 优先流式写入，自动降级 IndexedDB） */
export async function saveMediaBlob(projectId: string, key: string, blob: Blob): Promise<void> {
  const dir = await getOpfsProjectDir(projectId, true);
  if (dir) {
    try {
      const fileHandle = await dir.getFileHandle(safeSegment(key), { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch {
      // OPFS 写入受限时降级到 IndexedDB
    }
  }
  await idbPut(idbKey(projectId, key), blob);
}

/** 读取本机媒体 Blob/File（自动修复 OPFS 无后缀 File 的空 MIME，避免 iOS Safari 拒绝播放） */
export async function readMediaBlob(
  projectId: string,
  key: string,
  opts?: { hintPath?: string; kindHint?: MediaMimeKindHint },
): Promise<Blob | null> {
  let raw: Blob | null = null;
  const dir = await getOpfsProjectDir(projectId, false);
  if (dir) {
    try {
      const fileHandle = await dir.getFileHandle(safeSegment(key));
      raw = await fileHandle.getFile();
    } catch {
      // 尝试回退 IDB
    }
  }
  if (!raw && typeof indexedDB !== 'undefined') {
    try {
      raw = await idbGet(idbKey(projectId, key));
    } catch {
      return null;
    }
  }
  if (!raw) return null;
  const kindHint = opts?.kindHint ?? inferKindHintFromVaultKey(key);
  return ensurePlayableBlobMime(raw, { hintPath: opts?.hintPath, kindHint });
}

/** 以 SliceableBinary 形式读取本机媒体，供流式 ZIP 打包使用 */
export async function readMediaSliceable(projectId: string, key: string): Promise<SliceableBinary | null> {
  const blob = await readMediaBlob(projectId, key);
  return blob ? blobToSliceable(blob) : null;
}

async function readMediaByteSize(projectId: string, key: string): Promise<number> {
  const dir = await getOpfsProjectDir(projectId, false);
  if (dir) {
    try {
      const fileHandle = await dir.getFileHandle(safeSegment(key));
      const f = await fileHandle.getFile();
      return f.size;
    } catch {
      // 尝试回退 IDB
    }
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      const raw = await idbGet(idbKey(projectId, key));
      return raw ? raw.size : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

/** 获取指定项目的本机媒体占用字节估算（按并发 6 直接读 size，跳过 MIME 包装开销） */
export async function estimateProjectMediaBytes(projectId: string, keys: string[]): Promise<number> {
  if (keys.length === 0) return 0;
  let total = 0;
  let cursor = 0;
  const concurrency = Math.min(6, keys.length);
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (cursor < keys.length) {
        const key = keys[cursor++];
        total += await readMediaByteSize(projectId, key);
      }
    }),
  );
  return total;
}

async function deleteRawVaultEntry(projectId: string, key: string): Promise<void> {
  const dir = await getOpfsProjectDir(projectId, false);
  if (dir) {
    try {
      await dir.removeEntry(safeSegment(key));
    } catch {
      // 文件不存在或无权限时忽略
    }
  }
  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openVaultIdb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(idbKey(projectId, key));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 删除失败'));
      });
      db.close();
    } catch {
      // 忽略清理异常
    }
  }
}

/** 删除本机媒体仓中的单个 Blob（OPFS 与 IndexedDB 同步清理，并顺带移除持久化缩略图） */
export async function deleteMediaBlob(projectId: string, key: string): Promise<void> {
  await deleteRawVaultEntry(projectId, key);
  if (!key.startsWith('_thumb_')) {
    await deleteRawVaultEntry(projectId, thumbKey(key));
  }
}

/** 释放指定项目的本机媒体缓存（用于已导出项目空间治理） */
export async function purgeProjectMediaCache(projectId: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.getDirectory === 'function') {
    try {
      const root = await navigator.storage.getDirectory();
      const base = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: false });
      await base.removeEntry(safeSegment(projectId), { recursive: true });
    } catch {
      // 不存在或无权限时忽略
    }
  }
  try {
    await idbDeletePrefix(`${safeSegment(projectId)}/`);
  } catch {
    // 忽略
  }
}

export interface StagedZipHandle {
  fileName: string;
  sizeBytes: number;
  getFile: () => Promise<File>;
}

/**
 * 创建流式 ZIP 写入目标：优先直写 OPFS 文件，返回零延迟同步可取的 File 句柄供第二步 navigator.share 使用。
 */
export async function createZipStageSink(
  projectId: string,
  fileName: string,
): Promise<{
  writeChunk: (chunk: Uint8Array) => Promise<void>;
  finalize: (totalBytes: number) => Promise<StagedZipHandle>;
}> {
  const stageKey = `_export_${safeSegment(fileName)}`;
  const dir = await getOpfsProjectDir(projectId, true);
  if (dir) {
    try {
      const fileHandle = await dir.getFileHandle(stageKey, { create: true });
      const writable = await fileHandle.createWritable();
      return {
        async writeChunk(chunk: Uint8Array) {
          await writable.write(chunk as unknown as BufferSource);
        },
        async finalize(totalBytes: number) {
          await writable.close();
          return {
            fileName,
            sizeBytes: totalBytes,
            async getFile() {
              const raw = await fileHandle.getFile();
              return new File([raw], fileName, { type: 'application/zip' });
            },
          };
        },
      };
    } catch {
      // 降级到内存分块 + Blob
    }
  }

  const chunks: Uint8Array[] = [];
  return {
    async writeChunk(chunk: Uint8Array) {
      chunks.push(chunk);
    },
    async finalize(totalBytes: number) {
      const blobParts = chunks.map((c) => new Uint8Array(c));
      const zipFile = new File(blobParts, fileName, { type: 'application/zip' });
      return {
        fileName,
        sizeBytes: totalBytes,
        async getFile() {
          return zipFile;
        },
      };
    },
  };
}

/** 生成 360px 缩略图 Blob（图片优先使用 createImageBitmap 异步解码并立即释放 GPU 纹理） */
export async function generateThumbnailBlob(
  blob: Blob,
  maxEdge = 360,
  isVideo = blob.type.startsWith('video/'),
): Promise<Blob | undefined> {
  if (typeof document === 'undefined') return undefined;

  const drawToJpegBlob = async (
    source: CanvasImageSource,
    w: number,
    h: number,
  ): Promise<Blob | undefined> => {
    if (w <= 0 || h <= 0) return undefined;
    const scale = Math.max(w, h) > maxEdge ? maxEdge / Math.max(w, h) : 1;
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(source, 0, 0, tw, th);
    return await new Promise<Blob | undefined>((resolve) => {
      canvas.toBlob((out) => resolve(out ?? undefined), 'image/jpeg', 0.72);
    });
  };

  if (!isVideo && typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob);
      const out = await drawToJpegBlob(bitmap, bitmap.width, bitmap.height);
      if (out) return out;
    } catch {
      // 降级到 Image 解码
    } finally {
      bitmap?.close();
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = isVideo
      ? await new Promise<HTMLVideoElement>((resolve, reject) => {
          const video = document.createElement('video');
          video.muted = true;
          video.playsInline = true;
          const timeout = setTimeout(() => {
            video.removeAttribute('src');
            reject(new Error('视频预览超时'));
          }, 4000);
          video.onloadeddata = () => {
            clearTimeout(timeout);
            resolve(video);
          };
          video.onerror = () => {
            clearTimeout(timeout);
            reject(new Error('无法读取视频'));
          };
          video.src = url;
        })
      : await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('图片解码失败'));
          el.src = url;
        });
    const w = img instanceof HTMLVideoElement ? img.videoWidth : img.naturalWidth || img.width;
    const h = img instanceof HTMLVideoElement ? img.videoHeight : img.naturalHeight || img.height;
    return await drawToJpegBlob(img, w, h);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 读取或生成并持久化缓存 360px 缩略图，返回轻量的 ObjectURL（调用方卸载/切项目时需 revoke）。
 */
export async function getOrCreateThumbnailObjectUrl(
  projectId: string,
  mediaId: string,
  isVideo: boolean,
  maxEdge = 360,
): Promise<string | undefined> {
  const cacheKey = thumbKey(mediaId);
  const cached = await readMediaBlob(projectId, cacheKey, { kindHint: 'image' });
  if (cached && cached.size > 0) {
    return URL.createObjectURL(cached);
  }
  const orig = await readMediaBlob(projectId, mediaId);
  if (!orig) return undefined;
  const thumbBlob = await generateThumbnailBlob(orig, maxEdge, isVideo);
  if (!thumbBlob) return undefined;
  // 后台落盘持久化缩略图，不阻塞首帧返回
  void saveMediaBlob(projectId, cacheKey, thumbBlob).catch(() => {});
  return URL.createObjectURL(thumbBlob);
}

/** 生成 360px 缩略图 DataURL，兼容既有调用方 */
export async function generateThumbnailDataUrl(
  blob: Blob,
  maxEdge = 360,
  isVideo = blob.type.startsWith('video/'),
): Promise<string | undefined> {
  const thumbBlob = await generateThumbnailBlob(blob, maxEdge, isVideo);
  if (!thumbBlob) return undefined;
  return await new Promise<string | undefined>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(thumbBlob);
  });
}
