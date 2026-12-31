import { v5Clone } from './catalog';
import { createInitialDataset } from './initialData';
import { migrateDatasetToV5 } from './migration';
import type { UrbanDeliveryHistoryEntry, UrbanDeliveryStoreState } from './types';

export const URBAN_DELIVERY_STORAGE_KEY = 'vpw.urbanDelivery.v1';
export const URBAN_DELIVERY_SUBDIR = 'urban-delivery';
export const URBAN_DELIVERY_FILE_NAME = 'library.json';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function createInitialStoreState(): UrbanDeliveryStoreState {
  const initial = createInitialDataset();
  return {
    format: 5,
    draft: v5Clone(initial),
    published: v5Clone(initial),
    history: [],
    version: 1,
  };
}

export function normalizeStoreState(raw: unknown): UrbanDeliveryStoreState {
  if (!raw || typeof raw !== 'object') {
    return createInitialStoreState();
  }
  const obj = raw as Record<string, unknown>;
  const draft = migrateDatasetToV5(obj.draft);
  const published = migrateDatasetToV5(obj.published);
  const history = Array.isArray(obj.history)
    ? (obj.history as UrbanDeliveryHistoryEntry[])
        .filter((h) => h && typeof h === 'object' && h.data)
        .map((h) => ({
          v: Number(h.v) || 1,
          savedAt: typeof h.savedAt === 'string' ? h.savedAt : undefined,
          data: migrateDatasetToV5(h.data),
        }))
    : [];
  return {
    format: 5,
    draft,
    published,
    history,
    version: Math.max(1, Number(obj.version) || 1),
  };
}

export function loadUrbanDeliveryStoreFromLocal(): UrbanDeliveryStoreState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createInitialStoreState();
  }
  try {
    const raw = window.localStorage.getItem(URBAN_DELIVERY_STORAGE_KEY);
    if (!raw) return createInitialStoreState();
    return normalizeStoreState(JSON.parse(raw));
  } catch {
    return createInitialStoreState();
  }
}

export function saveUrbanDeliveryStoreToLocal(state: UrbanDeliveryStoreState): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    window.localStorage.setItem(URBAN_DELIVERY_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

async function resolveLibraryFilePath(libraryPath?: string | null): Promise<{
  dir: string;
  file: string;
} | null> {
  if (!isTauriRuntime()) return null;
  const pathMod = await import('@tauri-apps/api/path');
  const trimmed = libraryPath?.trim();
  const base = trimmed ? trimmed : await pathMod.appDataDir();
  const dir = await pathMod.join(base, URBAN_DELIVERY_SUBDIR);
  const file = await pathMod.join(dir, URBAN_DELIVERY_FILE_NAME);
  return { dir, file };
}

export async function loadUrbanDeliveryStoreFromDisk(
  libraryPath?: string | null,
): Promise<UrbanDeliveryStoreState | null> {
  const target = await resolveLibraryFilePath(libraryPath);
  if (!target) return null;
  try {
    const fsMod = await import('@tauri-apps/plugin-fs');
    if (!(await fsMod.exists(target.file))) return null;
    const raw = await fsMod.readTextFile(target.file);
    return normalizeStoreState(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function saveUrbanDeliveryStoreToDisk(
  state: UrbanDeliveryStoreState,
  libraryPath?: string | null,
): Promise<boolean> {
  const target = await resolveLibraryFilePath(libraryPath);
  if (!target) return false;
  try {
    const fsMod = await import('@tauri-apps/plugin-fs');
    const pathMod = await import('@tauri-apps/api/path');
    await fsMod.mkdir(target.dir, { recursive: true });
    // Avoid leading dot temp files so Tauri v2 Unix fs scope always allows writes
    const tmpName = `__tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tmp`;
    const tmpPath = await pathMod.join(target.dir, tmpName);
    await fsMod.writeTextFile(tmpPath, JSON.stringify(state, null, 2));
    try {
      await fsMod.rename(tmpPath, target.file);
    } catch {
      if (await fsMod.exists(target.file)) {
        await fsMod.remove(target.file);
      }
      await fsMod.rename(tmpPath, target.file);
    }
    return true;
  } catch {
    return false;
  }
}
