import { normalizeMechanism } from './linkage';
import {
  isRemoteMobileWebMode,
  remoteDeleteLabItem,
  remotePutLabJson,
  type RemoteLabSyncOutcome,
} from '../remoteLabSync';
// 月台适配仿真场景持久化驱动（沿用 adasScenario 文件系统抽象风格）
// Tauri 运行时：落盘 {assetLibraryPath}/dock-fit/<id>.json（未设库路径回退 appDataDir/dock-fit/）
// 浏览器 / dev:mock：降级 localStorage（key: vpw-dock-fit-scenarios-v1）

import {
  DOCK_FIT_SCHEMA_VERSION,
  type DockFitScenario,
} from './types';

export const DOCK_FIT_SUBDIR = 'dock-fit';
export const DOCK_FIT_LOCAL_STORAGE_KEY = 'vpw-dock-fit-scenarios-v1';

export interface DockFitFsDriver {
  join: (...parts: string[]) => Promise<string> | string;
  exists: (path: string) => Promise<boolean>;
  mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
  readDir: (path: string) => Promise<Array<{ name: string; isFile: boolean }>>;
  readTextFile: (path: string) => Promise<string>;
  writeTextFile: (path: string, content: string) => Promise<void>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function normalizePosix(p: string): string {
  const unified = p.replace(/\\/g, '/').replace(/\/+/g, '/');
  return unified.length > 1 && unified.endsWith('/') ? unified.slice(0, -1) : unified;
}

/** 路径穿越防护：保证目标文件严格位于 rootDir 内 */
export function assertDockSubPath(rootDir: string, targetPath: string): void {
  const root = normalizePosix(rootDir);
  const target = normalizePosix(targetPath);
  if (target.includes('/../') || target.endsWith('/..') || target === root || !target.startsWith(`${root}/`)) {
    throw new Error(`非法路径访问：${targetPath}`);
  }
}

export function sanitizeScenarioId(rawId: string): string {
  const cleaned = rawId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `dock-${Date.now()}`;
}

let cachedTauriDriver: DockFitFsDriver | null = null;

async function getTauriFsDriver(): Promise<DockFitFsDriver> {
  if (cachedTauriDriver) return cachedTauriDriver;
  const fsMod = await import('@tauri-apps/plugin-fs');
  const pathMod = await import('@tauri-apps/api/path');
  cachedTauriDriver = {
    join: (...parts) => pathMod.join(...parts),
    exists: (p) => fsMod.exists(p),
    mkdir: async (p, opts) => {
      await fsMod.mkdir(p, { recursive: opts?.recursive ?? true });
    },
    readDir: async (p) => {
      const entries = await fsMod.readDir(p);
      return entries.map((e) => ({ name: e.name, isFile: e.isFile }));
    },
    readTextFile: (p) => fsMod.readTextFile(p),
    writeTextFile: (p, content) => fsMod.writeTextFile(p, content),
    rename: (oldPath, newPath) => fsMod.rename(oldPath, newPath),
    remove: async (p) => {
      await fsMod.remove(p, { recursive: false });
    },
  };
  return cachedTauriDriver;
}

export async function resolveDockFitDir(libraryPath?: string | null): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const pathMod = await import('@tauri-apps/api/path');
  const trimmed = libraryPath?.trim();
  if (trimmed) return pathMod.join(trimmed, DOCK_FIT_SUBDIR);
  const appData = await pathMod.appDataDir();
  return pathMod.join(appData, DOCK_FIT_SUBDIR);
}

function readLocalScenarios(): DockFitScenario[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(DOCK_FIT_LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DockFitScenario =>
        Boolean(item) &&
        typeof item === 'object' &&
        (item as DockFitScenario).schemaVersion === DOCK_FIT_SCHEMA_VERSION &&
        typeof (item as DockFitScenario).id === 'string',
    );
  } catch {
    return [];
  }
}

function writeLocalScenarios(items: DockFitScenario[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DOCK_FIT_LOCAL_STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* ignore storage quota errors */
  }
}

/** 从指定目录列出全部已保存场景（支持注入测试 driver） */
export async function listDockFitScenarios(options?: {
  libraryPath?: string | null;
  driver?: DockFitFsDriver;
  dir?: string;
}): Promise<DockFitScenario[]> {
  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriFsDriver() : null);
  const dir = options?.dir ?? (await resolveDockFitDir(options?.libraryPath));

  if (!driver || !dir) {
    const localItems = readLocalScenarios().map(normalizeMechanism);
    const merged = new Map<string, DockFitScenario>();
    // 移动端模式额外只读拉取桌面端已保存场景，本地 localStorage 修改优先覆盖同名项（永不回写桌面）
    if (
      typeof window !== 'undefined' &&
      (window as { __VPW_MOBILE_MODE__?: boolean }).__VPW_MOBILE_MODE__
    ) {
      try {
        const res = await fetch('./api/dock-fit/scenarios', { credentials: 'same-origin' });
        if (res.ok) {
          const remote = (await res.json()) as unknown;
          if (Array.isArray(remote)) {
            for (const item of remote) {
              if (
                item &&
                typeof item === 'object' &&
                (item as DockFitScenario).schemaVersion === DOCK_FIT_SCHEMA_VERSION &&
                typeof (item as DockFitScenario).id === 'string'
              ) {
                const norm = normalizeMechanism(item as DockFitScenario);
                merged.set(norm.id, norm);
              }
            }
          }
        }
      } catch {
        /* 离线或未配对时静默降级为纯本地场景 */
      }
    }
    for (const local of localItems) {
      const prev = merged.get(local.id);
      if (!prev || (local.updatedAt || '') >= (prev.updatedAt || '')) {
        merged.set(local.id, local);
      }
    }
    return [...merged.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  try {
    if (!(await driver.exists(dir))) return [];
    const entries = await driver.readDir(dir);
    const items: DockFitScenario[] = [];
    for (const entry of entries) {
      if (!entry.isFile || !entry.name.endsWith('.json')) continue;
      const fullPath = await driver.join(dir, entry.name);
      assertDockSubPath(dir, fullPath);
      try {
        const text = await driver.readTextFile(fullPath);
        const parsed = JSON.parse(text) as DockFitScenario;
        if (parsed && parsed.schemaVersion === DOCK_FIT_SCHEMA_VERSION && typeof parsed.id === 'string') {
          items.push(normalizeMechanism(parsed));
        }
      } catch {
        /* 跳过损坏 JSON 文件，不影响其他场景 */
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

/** 保存单个场景（原子临时文件替换；远程浏览器按 ADR-0007 受控写回桌面，离线或禁用时降级 localStorage） */
export async function saveDockFitScenario(
  scenario: DockFitScenario,
  options?: {
    libraryPath?: string | null;
    driver?: DockFitFsDriver;
    dir?: string;
    onSyncOutcome?: (outcome: RemoteLabSyncOutcome) => void;
  },
): Promise<DockFitScenario> {
  const safeId = sanitizeScenarioId(scenario.id);
  const prevUpdatedAt = scenario.updatedAt;
  const stamped: DockFitScenario = {
    ...scenario,
    schemaVersion: DOCK_FIT_SCHEMA_VERSION,
    id: safeId,
    updatedAt: new Date().toISOString(),
  };

  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriFsDriver() : null);
  const dir = options?.dir ?? (await resolveDockFitDir(options?.libraryPath));

  if (!driver || !dir) {
    if (!options?.driver && !options?.dir && isRemoteMobileWebMode()) {
      const { outcome, data } = await remotePutLabJson<DockFitScenario>(
        `./api/dock-fit/scenarios/${encodeURIComponent(safeId)}`,
        stamped,
        { expectedUpdatedAt: prevUpdatedAt || undefined },
      );
      options?.onSyncOutcome?.(outcome);
      if (outcome === 'synced') {
        const remaining = readLocalScenarios().filter((s) => s.id !== safeId);
        writeLocalScenarios(remaining);
        return normalizeMechanism(data ?? stamped);
      }
    }
    const existing = readLocalScenarios().filter((s) => s.id !== safeId);
    writeLocalScenarios([stamped, ...existing]);
    return stamped;
  }

  if (!(await driver.exists(dir))) {
    await driver.mkdir(dir, { recursive: true });
  }
  const targetPath = await driver.join(dir, `${safeId}.json`);
  // 不用前导点 `.`：Tauri v2 plugin-fs 的 `fs:scope` `**` 在 Unix 下默认不匹配隐藏文件
  const tmpName = `__tmp_${safeId}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  const tmpPath = await driver.join(dir, tmpName);
  assertDockSubPath(dir, targetPath);
  assertDockSubPath(dir, tmpPath);

  try {
    await driver.writeTextFile(tmpPath, JSON.stringify(stamped, null, 2));
    try {
      await driver.rename(tmpPath, targetPath);
    } catch {
      if (!(await driver.exists(tmpPath))) {
        throw new Error(`原子写入临时文件丢失：${tmpPath}`);
      }
      if (await driver.exists(targetPath)) {
        await driver.remove(targetPath);
      }
      await driver.rename(tmpPath, targetPath);
    }
  } finally {
    try {
      if (await driver.exists(tmpPath)) {
        await driver.remove(tmpPath);
      }
    } catch {
      // 忽略临时文件清理失败
    }
  }
  return stamped;
}

/** 删除已保存场景 */
export async function deleteDockFitScenario(
  scenarioId: string,
  options?: {
    libraryPath?: string | null;
    driver?: DockFitFsDriver;
    dir?: string;
    onSyncOutcome?: (outcome: RemoteLabSyncOutcome) => void;
  },
): Promise<void> {
  const safeId = sanitizeScenarioId(scenarioId);
  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriFsDriver() : null);
  const dir = options?.dir ?? (await resolveDockFitDir(options?.libraryPath));

  if (!driver || !dir) {
    const existing = readLocalScenarios().filter((s) => s.id !== safeId);
    writeLocalScenarios(existing);
    if (!options?.driver && !options?.dir && isRemoteMobileWebMode()) {
      const outcome = await remoteDeleteLabItem(`./api/dock-fit/scenarios/${encodeURIComponent(safeId)}`);
      options?.onSyncOutcome?.(outcome);
    }
    return;
  }

  const targetPath = await driver.join(dir, `${safeId}.json`);
  assertDockSubPath(dir, targetPath);
  if (await driver.exists(targetPath)) {
    await driver.remove(targetPath);
  }
}
