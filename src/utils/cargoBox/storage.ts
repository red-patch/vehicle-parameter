// 货箱设计持久化驱动：按项目拆分落盘 {assetLibraryPath}/cargo-box/<projectId>/project.json + schemes/<schemeId>.json
// 无库路径回退 appDataDir/cargo-box/；浏览器 / dev:mock 模式降级 localStorage；移动端只读拉取 ./api/cargo-box/projects。

import {
  CARGO_BOX_SCHEMA_VERSION,
  type CargoProject,
  type CargoScheme,
  type CargoTemplate,
} from './types';
import {
  isRemoteMobileWebMode,
  remoteDeleteLabItem,
  remotePutLabJson,
} from '../remoteLabSync';

export const CARGO_BOX_SUBDIR = 'cargo-box';
export const CARGO_BOX_LS_KEY = 'vpw-cargo-box-workspace-v1';
export const CARGO_BOX_TPL_LS_KEY = 'vpw-cargo-box-templates-v1';

export interface CargoFsDriver {
  join: (...parts: string[]) => Promise<string> | string;
  exists: (path: string) => Promise<boolean>;
  mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
  readDir: (path: string) => Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>>;
  readTextFile: (path: string) => Promise<string>;
  writeTextFile: (path: string, content: string) => Promise<void>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
}

export interface CargoWorkspaceBundle {
  projects: CargoProject[];
  schemes: CargoScheme[];
  templates: CargoTemplate[];
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function normalizePosix(p: string): string {
  const unified = p.replace(/\\/g, '/').replace(/\/+/g, '/');
  return unified.length > 1 && unified.endsWith('/') ? unified.slice(0, -1) : unified;
}

export function assertCargoSubPath(rootDir: string, targetPath: string): void {
  const root = normalizePosix(rootDir);
  const target = normalizePosix(targetPath);
  if (
    target.includes('/../') ||
    target.endsWith('/..') ||
    target === root ||
    !target.startsWith(`${root}/`)
  ) {
    throw new Error(`非法路径访问：${targetPath}`);
  }
}

export function sanitizeCargoId(rawId: string): string {
  const cleaned = rawId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `cb-${Date.now()}`;
}

let cachedDriver: CargoFsDriver | null = null;

async function getTauriDriver(): Promise<CargoFsDriver> {
  if (cachedDriver) return cachedDriver;
  const fsMod = await import('@tauri-apps/plugin-fs');
  const pathMod = await import('@tauri-apps/api/path');
  cachedDriver = {
    join: (...parts) => pathMod.join(...parts),
    exists: (p) => fsMod.exists(p),
    mkdir: async (p, opts) => {
      await fsMod.mkdir(p, { recursive: opts?.recursive ?? true });
    },
    readDir: async (p) => {
      const entries = await fsMod.readDir(p);
      return entries.map((e) => ({ name: e.name, isFile: e.isFile, isDirectory: e.isDirectory }));
    },
    readTextFile: (p) => fsMod.readTextFile(p),
    writeTextFile: (p, content) => fsMod.writeTextFile(p, content),
    rename: (o, n) => fsMod.rename(o, n),
    remove: async (p) => {
      await fsMod.remove(p, { recursive: true });
    },
  };
  return cachedDriver;
}

export async function resolveCargoBoxDir(libraryPath?: string | null): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const pathMod = await import('@tauri-apps/api/path');
  const trimmed = libraryPath?.trim();
  if (trimmed) return pathMod.join(trimmed, CARGO_BOX_SUBDIR);
  const appData = await pathMod.appDataDir();
  return pathMod.join(appData, CARGO_BOX_SUBDIR);
}

function readLocalBundle(): CargoWorkspaceBundle {
  try {
    if (typeof localStorage === 'undefined') return { projects: [], schemes: [], templates: [] };
    const raw = localStorage.getItem(CARGO_BOX_LS_KEY);
    const tplRaw = localStorage.getItem(CARGO_BOX_TPL_LS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<CargoWorkspaceBundle>) : {};
    const tpls = tplRaw ? (JSON.parse(tplRaw) as unknown) : [];
    return {
      projects: Array.isArray(parsed.projects)
        ? parsed.projects.filter((p) => p?.schemaVersion === CARGO_BOX_SCHEMA_VERSION)
        : [],
      schemes: Array.isArray(parsed.schemes)
        ? parsed.schemes.filter((s) => s?.schemaVersion === CARGO_BOX_SCHEMA_VERSION)
        : [],
      templates: Array.isArray(tpls) ? (tpls as CargoTemplate[]) : [],
    };
  } catch {
    return { projects: [], schemes: [], templates: [] };
  }
}

function writeLocalBundle(bundle: Partial<CargoWorkspaceBundle>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (bundle.projects !== undefined || bundle.schemes !== undefined) {
      const prev = readLocalBundle();
      localStorage.setItem(
        CARGO_BOX_LS_KEY,
        JSON.stringify({
          projects: bundle.projects ?? prev.projects,
          schemes: bundle.schemes ?? prev.schemes,
        }),
      );
    }
    if (bundle.templates !== undefined) {
      localStorage.setItem(CARGO_BOX_TPL_LS_KEY, JSON.stringify(bundle.templates));
    }
  } catch {
    /* ignore quota errors */
  }
}

export async function loadCargoWorkspace(options?: {
  libraryPath?: string | null;
  driver?: CargoFsDriver;
  dir?: string;
}): Promise<CargoWorkspaceBundle> {
  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriDriver() : null);
  const dir = options?.dir ?? (await resolveCargoBoxDir(options?.libraryPath));

  if (!driver || !dir) {
    const local = readLocalBundle();
    // 移动端模式只读拉取桌面端已保存项目，本地修改优先覆盖同名项（永不回写桌面）
    if (
      typeof window !== 'undefined' &&
      (window as { __VPW_MOBILE_MODE__?: boolean }).__VPW_MOBILE_MODE__
    ) {
      try {
        const res = await fetch('./api/cargo-box/projects', { credentials: 'same-origin' });
        if (res.ok) {
          const remote = (await res.json()) as { projects?: CargoProject[]; schemes?: CargoScheme[] };
          const projMap = new Map<string, CargoProject>();
          const schemeMap = new Map<string, CargoScheme>();
          for (const p of remote.projects ?? []) {
            if (p?.schemaVersion === CARGO_BOX_SCHEMA_VERSION && p.id) projMap.set(p.id, p);
          }
          for (const s of remote.schemes ?? []) {
            if (s?.schemaVersion === CARGO_BOX_SCHEMA_VERSION && s.id) schemeMap.set(s.id, s);
          }
          for (const p of local.projects) {
            const prev = projMap.get(p.id);
            if (!prev || (p.updatedAt || '') >= (prev.updatedAt || '')) projMap.set(p.id, p);
          }
          for (const s of local.schemes) {
            const prev = schemeMap.get(s.id);
            if (!prev || (s.updatedAt || '') >= (prev.updatedAt || '')) schemeMap.set(s.id, s);
          }
          return {
            projects: [...projMap.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
            schemes: [...schemeMap.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
            templates: local.templates,
          };
        }
      } catch {
        /* 离线或未配对时回退纯本地 */
      }
    }
    return local;
  }

  try {
    if (!(await driver.exists(dir))) {
      return { projects: [], schemes: [], templates: [] };
    }
    const entries = await driver.readDir(dir);
    const projects: CargoProject[] = [];
    const schemes: CargoScheme[] = [];
    let templates: CargoTemplate[] = [];

    for (const entry of entries) {
      if (entry.isFile && entry.name === '_templates.json') {
        try {
          const full = await driver.join(dir, entry.name);
          assertCargoSubPath(dir, full);
          const parsed = JSON.parse(await driver.readTextFile(full)) as unknown;
          if (Array.isArray(parsed)) templates = parsed as CargoTemplate[];
        } catch {
          /* ignore */
        }
        continue;
      }
      if (!entry.isDirectory || entry.name.startsWith('.') || entry.name.startsWith('__tmp_')) continue;
      const projDir = await driver.join(dir, entry.name);
      assertCargoSubPath(dir, projDir);
      const projFile = await driver.join(projDir, 'project.json');
      if (await driver.exists(projFile)) {
        try {
          const p = JSON.parse(await driver.readTextFile(projFile)) as CargoProject;
          if (p?.schemaVersion === CARGO_BOX_SCHEMA_VERSION && p.id) {
            projects.push(p);
          }
        } catch {
          /* ignore broken project.json */
        }
      }
      const schemesDir = await driver.join(projDir, 'schemes');
      if (await driver.exists(schemesDir)) {
        const sEntries = await driver.readDir(schemesDir);
        for (const se of sEntries) {
          if (!se.isFile || se.name.startsWith('.') || se.name.startsWith('__tmp_') || !se.name.endsWith('.json')) continue;
          const sf = await driver.join(schemesDir, se.name);
          assertCargoSubPath(dir, sf);
          try {
            const s = JSON.parse(await driver.readTextFile(sf)) as CargoScheme;
            if (s?.schemaVersion === CARGO_BOX_SCHEMA_VERSION && s.id) {
              schemes.push(s);
            }
          } catch {
            /* ignore broken scheme json */
          }
        }
      }
    }

    return {
      projects: projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      schemes: schemes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      templates,
    };
  } catch {
    return { projects: [], schemes: [], templates: [] };
  }
}

async function atomicWrite(driver: CargoFsDriver, rootDir: string, targetPath: string, data: unknown): Promise<void> {
  assertCargoSubPath(rootDir, targetPath);
  const parts = normalizePosix(targetPath).split('/');
  const fileName = parts.pop()!;
  // 不用前导点 `.`：Tauri v2 plugin-fs 的 `fs:scope` `**` 在 Unix 下默认不匹配隐藏文件
  const tmpName = `__tmp_${fileName}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  const tmpPath = await driver.join(parts.join('/'), tmpName);
  assertCargoSubPath(rootDir, tmpPath);
  try {
    await driver.writeTextFile(tmpPath, JSON.stringify(data, null, 2));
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
}

export async function saveCargoProject(
  project: CargoProject,
  options?: { libraryPath?: string | null; driver?: CargoFsDriver; dir?: string },
): Promise<CargoProject> {
  const safeId = sanitizeCargoId(project.id);
  const stamped: CargoProject = {
    ...project,
    schemaVersion: CARGO_BOX_SCHEMA_VERSION,
    id: safeId,
    updatedAt: new Date().toISOString(),
  };

  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriDriver() : null);
  const dir = options?.dir ?? (await resolveCargoBoxDir(options?.libraryPath));
  if (!driver || !dir) {
    if (!options?.driver && !options?.dir && isRemoteMobileWebMode()) {
      try {
        const { outcome, data } = await remotePutLabJson<CargoProject>(
          `./api/cargo-box/projects/${encodeURIComponent(safeId)}`,
          stamped,
        );
        if (outcome === 'synced') {
          const prev = readLocalBundle();
          writeLocalBundle({ projects: prev.projects.filter((p) => p.id !== safeId) });
          return data ?? stamped;
        }
      } catch {
        /* 冲突或异常时保留在本地缓冲，不阻断编辑 */
      }
    }
    const prev = readLocalBundle();
    writeLocalBundle({
      projects: [stamped, ...prev.projects.filter((p) => p.id !== safeId)],
    });
    return stamped;
  }

  const projDir = await driver.join(dir, safeId);
  const schemesDir = await driver.join(projDir, 'schemes');
  if (!(await driver.exists(schemesDir))) {
    await driver.mkdir(schemesDir, { recursive: true });
  }
  await atomicWrite(driver, dir, await driver.join(projDir, 'project.json'), stamped);
  return stamped;
}

export async function saveCargoScheme(
  scheme: CargoScheme,
  options?: { libraryPath?: string | null; driver?: CargoFsDriver; dir?: string },
): Promise<CargoScheme> {
  const safeProjId = sanitizeCargoId(scheme.projectId);
  const safeSchemeId = sanitizeCargoId(scheme.id);
  const stamped: CargoScheme = {
    ...scheme,
    schemaVersion: CARGO_BOX_SCHEMA_VERSION,
    projectId: safeProjId,
    id: safeSchemeId,
    updatedAt: new Date().toISOString(),
  };

  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriDriver() : null);
  const dir = options?.dir ?? (await resolveCargoBoxDir(options?.libraryPath));
  if (!driver || !dir) {
    if (!options?.driver && !options?.dir && isRemoteMobileWebMode()) {
      try {
        const { outcome, data } = await remotePutLabJson<CargoScheme>(
          `./api/cargo-box/projects/${encodeURIComponent(safeProjId)}/schemes/${encodeURIComponent(safeSchemeId)}`,
          stamped,
        );
        if (outcome === 'synced') {
          const prev = readLocalBundle();
          writeLocalBundle({ schemes: prev.schemes.filter((s) => s.id !== safeSchemeId) });
          return data ?? stamped;
        }
      } catch {
        /* 冲突或异常时保留在本地缓冲，不阻断编辑 */
      }
    }
    const prev = readLocalBundle();
    writeLocalBundle({
      schemes: [stamped, ...prev.schemes.filter((s) => s.id !== safeSchemeId)],
    });
    return stamped;
  }

  const schemesDir = await driver.join(dir, safeProjId, 'schemes');
  if (!(await driver.exists(schemesDir))) {
    await driver.mkdir(schemesDir, { recursive: true });
  }
  await atomicWrite(driver, dir, await driver.join(schemesDir, `${safeSchemeId}.json`), stamped);
  return stamped;
}

export async function deleteCargoScheme(
  projectId: string,
  schemeId: string,
  options?: { libraryPath?: string | null; driver?: CargoFsDriver; dir?: string },
): Promise<void> {
  const safeProjId = sanitizeCargoId(projectId);
  const safeSchemeId = sanitizeCargoId(schemeId);
  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriDriver() : null);
  const dir = options?.dir ?? (await resolveCargoBoxDir(options?.libraryPath));
  if (!driver || !dir) {
    const prev = readLocalBundle();
    writeLocalBundle({
      schemes: prev.schemes.filter((s) => s.id !== safeSchemeId),
    });
    if (!options?.driver && !options?.dir && isRemoteMobileWebMode()) {
      void remoteDeleteLabItem(
        `./api/cargo-box/projects/${encodeURIComponent(safeProjId)}/schemes/${encodeURIComponent(safeSchemeId)}`,
      );
    }
    return;
  }
  const target = await driver.join(dir, safeProjId, 'schemes', `${safeSchemeId}.json`);
  assertCargoSubPath(dir, target);
  if (await driver.exists(target)) await driver.remove(target);
}

export async function saveCargoTemplates(
  templates: CargoTemplate[],
  options?: { libraryPath?: string | null; driver?: CargoFsDriver; dir?: string },
): Promise<void> {
  const driver = options?.driver ?? (isTauriRuntime() ? await getTauriDriver() : null);
  const dir = options?.dir ?? (await resolveCargoBoxDir(options?.libraryPath));
  if (!driver || !dir) {
    writeLocalBundle({ templates });
    return;
  }
  if (!(await driver.exists(dir))) await driver.mkdir(dir, { recursive: true });
  await atomicWrite(driver, dir, await driver.join(dir, '_templates.json'), templates);
}

/** 校验并反序列化导出的 JSON 方案（往返保真，不携库路径/令牌） */
export function parseImportedSchemeJson(rawJson: string): { scheme: CargoScheme | null; error?: string } {
  try {
    const parsed = JSON.parse(rawJson) as Partial<CargoScheme>;
    if (!parsed || typeof parsed !== 'object') {
      return { scheme: null, error: 'JSON 内容不是有效对象' };
    }
    if (parsed.schemaVersion !== CARGO_BOX_SCHEMA_VERSION) {
      return { scheme: null, error: `不支持的方案版本：${String(parsed.schemaVersion)}` };
    }
    if (!parsed.id || !parsed.name || !parsed.box || !Array.isArray(parsed.doors)) {
      return { scheme: null, error: '方案缺少必填字段（id / name / box / doors）' };
    }
    return { scheme: parsed as CargoScheme };
  } catch (err) {
    return { scheme: null, error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}` };
  }
}

/** 脱敏用于离线 HTML / 导出 JSON（移除任何潜在本地路径或无关历史版本） */
export function sanitizeSchemeForExport(
  scheme: CargoScheme,
  options?: { stripVersions?: boolean },
): CargoScheme {
  const clean = structuredClone(scheme);
  clean.sourceNote = clean.sourceNote.replace(/\/Users\/[^\s]+/g, '[本地路径已脱敏]');
  if (options?.stripVersions) {
    clean.versions = [];
  }
  return clean;
}
