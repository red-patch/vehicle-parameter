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

/** 获取指定项目的本机媒体占用字节估算 */
export async function estimateProjectMediaBytes(projectId: string, keys: string[]): Promise<number> {
  let total = 0;
  for (const key of keys) {
    const blob = await readMediaBlob(projectId, key);
    if (blob) total += blob.size;
  }
  return total;
}

/** 删除本机媒体仓中的单个 Blob（OPFS 与 IndexedDB 同步清理） */
export async function deleteMediaBlob(projectId: string, key: string): Promise<void> {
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

/** 生成 360px 缩略图 DataURL，加速时间轴列表渲染 */
export async function generateThumbnailDataUrl(blob: Blob, maxEdge = 360, isVideo = blob.type.startsWith('video/')): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined;
  const url = URL.createObjectURL(blob);
  try {
    const img = isVideo ? await new Promise<HTMLVideoElement>((resolve,reject)=>{
      const video=document.createElement('video');
      video.muted=true;
      video.playsInline=true;
      const timeout=setTimeout(()=>{video.removeAttribute('src');reject(new Error('视频预览超时'));},4000);
      video.onloadeddata=()=>{clearTimeout(timeout);resolve(video);};
      video.onerror=()=>{clearTimeout(timeout);reject(new Error('无法读取视频'));};
      video.src=url;
    }) : await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = url;
    });
    const w = img instanceof HTMLVideoElement ? img.videoWidth : img.naturalWidth || img.width;
    const h = img instanceof HTMLVideoElement ? img.videoHeight : img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) return undefined;
    const scale = Math.max(w, h) > maxEdge ? maxEdge / Math.max(w, h) : 1;
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, tw, th);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}
