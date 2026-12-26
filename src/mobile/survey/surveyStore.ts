import {
  FIELD_SURVEY_SCHEMA_VERSION,
  formatYYYYMMDD,
  type SurveyManifestV1,
} from '../../utils/fieldSurvey';

const SURVEY_MANIFESTS_KEY = 'vpw_field_survey_manifests_v1';
const SURVEY_CACHE_CLEARED_KEY = 'vpw_field_survey_cache_cleared_v1';
const MANIFEST_IDB_NAME = 'vpw_field_survey_manifests_idb_v1';
const MANIFEST_IDB_STORE = 'manifests';
const MANIFEST_IDB_RECORD_KEY = 'list_v1';

export interface SaveManifestsResult {
  ok: boolean;
  list: SurveyManifestV1[];
  error?: string;
}

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeManifestList(raw: unknown): SurveyManifestV1[] {
  if (!Array.isArray(raw)) return [];
  return (raw as SurveyManifestV1[])
    .filter((m) => m && m.schemaVersion === FIELD_SURVEY_SCHEMA_VERSION && typeof m.id === 'string')
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

function openManifestIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MANIFEST_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MANIFEST_IDB_STORE)) {
        db.createObjectStore(MANIFEST_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('无法打开调研元数据 IndexedDB'));
  });
}

async function writeManifestsToIdb(manifests: SurveyManifestV1[]): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openManifestIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MANIFEST_IDB_STORE, 'readwrite');
      tx.objectStore(MANIFEST_IDB_STORE).put(manifests, MANIFEST_IDB_RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 元数据写入失败'));
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function hydrateSurveyManifestsFromIdb(): Promise<SurveyManifestV1[]> {
  if (typeof indexedDB === 'undefined') return loadSurveyManifests();
  try {
    const db = await openManifestIdb();
    const stored = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(MANIFEST_IDB_STORE, 'readonly');
      const req = tx.objectStore(MANIFEST_IDB_STORE).get(MANIFEST_IDB_RECORD_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB 元数据读取失败'));
    });
    db.close();
    const idbList = normalizeManifestList(stored);
    const lsList = loadSurveyManifests();
    // 以较新的快照合并，防止 localStorage 超配额后丢失最近改动
    const merged = new Map<string, SurveyManifestV1>();
    for (const item of lsList) merged.set(item.id, item);
    for (const item of idbList) {
      const existing = merged.get(item.id);
      if (!existing || item.updatedAtMs > existing.updatedAtMs) {
        merged.set(item.id, item);
      }
    }
    return [...merged.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return loadSurveyManifests();
  }
}

export function loadSurveyManifests(): SurveyManifestV1[] {
  try {
    const raw = localStorage.getItem(SURVEY_MANIFESTS_KEY);
    if (!raw) return [];
    return normalizeManifestList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveSurveyManifests(manifests: SurveyManifestV1[]): { ok: boolean; error?: string } {
  // 异步双写 IndexedDB 兜底（不受 5 MB localStorage 上限约束）
  void writeManifestsToIdb(manifests);
  try {
    localStorage.setItem(SURVEY_MANIFESTS_KEY, JSON.stringify(manifests));
    return { ok: true };
  } catch (err) {
    const isQuota =
      err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22);
    return {
      ok: false,
      error: isQuota
        ? '本地元数据存储空间不足（已尝试写入 IndexedDB 兜底），请尽快导出并清理已归档项目'
        : err instanceof Error
          ? err.message
          : '保存调研数据失败',
    };
  }
}

export function upsertSurveyManifest(manifest: SurveyManifestV1): SaveManifestsResult {
  const list = loadSurveyManifests();
  const nextItem: SurveyManifestV1 = { ...manifest, updatedAtMs: Date.now() };
  const idx = list.findIndex((m) => m.id === manifest.id);
  const next = idx >= 0 ? list.map((m, i) => (i === idx ? nextItem : m)) : [nextItem, ...list];
  const sorted = next.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const res = saveSurveyManifests(sorted);
  return { ...res, list: sorted };
}

export function removeSurveyManifest(projectId: string): SaveManifestsResult {
  const next = loadSurveyManifests().filter((m) => m.id !== projectId);
  const res = saveSurveyManifests(next);
  return { ...res, list: next };
}

export function createEmptySurveyProject(title?: string, locationLabel?: string): SurveyManifestV1 {
  const now = Date.now();
  return {
    schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
    id: createId('srv'),
    title: (title ?? '').trim() || `现场调研 ${formatYYYYMMDD(now)}`,
    surveyDate: formatYYYYMMDD(now),
    locationLabel: locationLabel?.trim() || undefined,
    createdAtMs: now,
    updatedAtMs: now,
    subjects: [],
    inboxMediaIds: [],
    recordings: [],
    media: {},
  };
}

export function loadCacheClearedProjectIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SURVEY_CACHE_CLEARED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markProjectCacheCleared(projectId: string, cleared: boolean): Set<string> {
  const next = loadCacheClearedProjectIds();
  if (cleared) next.add(projectId);
  else next.delete(projectId);
  try {
    localStorage.setItem(SURVEY_CACHE_CLEARED_KEY, JSON.stringify([...next]));
  } catch {
    // ignore
  }
  return next;
}
