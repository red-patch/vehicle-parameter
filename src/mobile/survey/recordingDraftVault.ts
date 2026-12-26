import type { RecordingMark } from '../../utils/fieldSurvey';

/**
 * 现场直录防丢草稿仓（IndexedDB 1 秒级分片增量落盘）：
 * - 录音期间每秒写入一个 chunk，即使遭遇锁屏强杀、页面崩溃或电量耗尽，下次打开仍可一键恢复；
 * - 正常停止或切后台自动封口入主仓后立即清理对应草稿。
 */

const DRAFT_IDB_NAME = 'vpw_field_survey_rec_draft_v1';
const DRAFT_STORE = 'drafts';

export interface RecordingDraftMeta {
  sessionId: string;
  projectId: string;
  startedAtMs: number;
  updatedAtMs: number;
  mimeType: string;
  ext: string;
  durationSec: number;
  marks: RecordingMark[];
  title: string;
  chunkCount: number;
  totalBytes: number;
}

function canUseIdb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDraftIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DRAFT_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRAFT_STORE)) {
        db.createObjectStore(DRAFT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('无法打开录音草稿库'));
  });
}

function metaKey(sessionId: string): string {
  return `meta:${sessionId}`;
}

function chunkPrefix(sessionId: string): string {
  return `chunk:${sessionId}:`;
}

function chunkKey(sessionId: string, seq: number): string {
  return `${chunkPrefix(sessionId)}${seq}`;
}

export async function saveDraftChunk(sessionId: string, seq: number, chunk: Blob): Promise<void> {
  if (!canUseIdb()) return;
  try {
    const db = await openDraftIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readwrite');
      tx.objectStore(DRAFT_STORE).put(chunk, chunkKey(sessionId, seq));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('分片写入失败'));
    });
    db.close();
  } catch {
    // 忽略瞬时配额/隐私模式异常，内存分片仍会兜底封口
  }
}

export async function saveDraftMeta(meta: RecordingDraftMeta): Promise<void> {
  if (!canUseIdb()) return;
  try {
    const db = await openDraftIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readwrite');
      tx.objectStore(DRAFT_STORE).put(meta, metaKey(meta.sessionId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('元数据写入失败'));
    });
    db.close();
  } catch {
    // 静默降级
  }
}

export async function listPendingDrafts(projectId: string): Promise<RecordingDraftMeta[]> {
  if (!canUseIdb()) return [];
  try {
    const db = await openDraftIdb();
    const list: RecordingDraftMeta[] = [];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readonly');
      const req = tx.objectStore(DRAFT_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && cursor.key.startsWith('meta:')) {
          const val = cursor.value as RecordingDraftMeta | undefined;
          if (val && val.projectId === projectId && val.chunkCount > 0) {
            list.push(val);
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('扫描录音草稿失败'));
    });
    db.close();
    return list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

export async function assembleDraftBlob(sessionId: string, mimeType: string): Promise<Blob | null> {
  if (!canUseIdb()) return null;
  try {
    const db = await openDraftIdb();
    const prefix = chunkPrefix(sessionId);
    const items: Array<{ seq: number; blob: Blob }> = [];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readonly');
      const req = tx.objectStore(DRAFT_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          const seq = Number(cursor.key.slice(prefix.length));
          const blob = cursor.value as Blob | undefined;
          if (Number.isFinite(seq) && blob && blob.size > 0) {
            items.push({ seq, blob });
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('读取分片失败'));
    });
    db.close();
    if (items.length === 0) return null;
    items.sort((a, b) => a.seq - b.seq);
    return new Blob(
      items.map((x) => x.blob),
      { type: mimeType || items[0].blob.type || 'audio/mp4' },
    );
  } catch {
    return null;
  }
}

export async function clearDraft(sessionId: string): Promise<void> {
  if (!canUseIdb()) return;
  try {
    const db = await openDraftIdb();
    const prefix = chunkPrefix(sessionId);
    const targetMeta = metaKey(sessionId);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DRAFT_STORE, 'readwrite');
      const store = tx.objectStore(DRAFT_STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && (cursor.key === targetMeta || cursor.key.startsWith(prefix))) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('清理草稿失败'));
    });
    db.close();
  } catch {
    // 忽略清理异常
  }
}
