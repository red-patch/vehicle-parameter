import type {
  AdasSceneDocument,
  ScenarioCategory,
  VpwSceneBundle,
} from '../../types/adasScenario';
import {
  ADAS_BUNDLE_VERSION,
  AdasSceneSchema,
  MAX_BUNDLE_JSON_BYTES,
  MAX_SINGLE_ASSET_BYTES,
  MAX_TOTAL_ASSETS_BYTES,
  VpwSceneBundleSchema,
  isPresetScenarioId,
  isValidAssetFileName,
  isValidScenarioId,
  normalizeAssetFileName,
  sanitizeUserScenarioId,
} from './schema';

export const ADAS_SCENARIOS_SUBDIR = 'adas-scenarios';

// ==================== Runtime & FS Driver Abstraction ====================

export interface AdasFsDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
}

export interface AdasFsStat {
  size: number;
  mtimeMs: number;
}

export interface AdasFsDriver {
  join: (...parts: string[]) => Promise<string> | string;
  exists: (path: string) => Promise<boolean>;
  mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
  readDir: (path: string) => Promise<AdasFsDirEntry[]>;
  readTextFile: (path: string) => Promise<string>;
  writeTextFile: (path: string, content: string) => Promise<void>;
  readFile: (path: string) => Promise<Uint8Array>;
  writeFile: (path: string, data: Uint8Array) => Promise<void>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  remove: (path: string, options?: { recursive?: boolean }) => Promise<void>;
  stat: (path: string) => Promise<AdasFsStat>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let cachedTauriDriver: AdasFsDriver | null = null;

export async function getTauriFsDriver(): Promise<AdasFsDriver> {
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
      return entries.map((e) => ({
        name: e.name,
        isDirectory: e.isDirectory,
        isFile: e.isFile,
      }));
    },
    readTextFile: (p) => fsMod.readTextFile(p),
    writeTextFile: (p, content) => fsMod.writeTextFile(p, content),
    readFile: (p) => fsMod.readFile(p),
    writeFile: (p, data) => fsMod.writeFile(p, data),
    rename: (oldPath, newPath) => fsMod.rename(oldPath, newPath),
    remove: async (p, opts) => {
      await fsMod.remove(p, { recursive: opts?.recursive ?? false });
    },
    stat: async (p) => {
      const info = await fsMod.stat(p);
      const mtimeMs =
        info.mtime instanceof Date
          ? info.mtime.getTime()
          : typeof info.mtime === 'number'
            ? info.mtime
            : 0;
      return { size: info.size ?? 0, mtimeMs };
    },
  };
  return cachedTauriDriver;
}

export async function resolveAdasScenariosDir(
  libraryPath?: string | null,
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const pathMod = await import('@tauri-apps/api/path');
  const trimmed = libraryPath?.trim();
  if (trimmed) {
    return pathMod.join(trimmed, ADAS_SCENARIOS_SUBDIR);
  }
  const appData = await pathMod.appDataDir();
  return pathMod.join(appData, ADAS_SCENARIOS_SUBDIR);
}

// ==================== Path Traversal & Atomic Write Guards ====================

function normalizePosixPath(p: string): string {
  const unified = p.replace(/\\/g, '/').replace(/\/+/g, '/');
  return unified.length > 1 && unified.endsWith('/') ? unified.slice(0, -1) : unified;
}

/**
 * Verifies `targetPath` is strictly contained inside `rootDir` (blocks `..`,
 * prefix spoofing like `/root2`, and root-equals-target overwrites).
 */
export function assertSubPath(rootDir: string, targetPath: string): void {
  const root = normalizePosixPath(rootDir);
  const target = normalizePosixPath(targetPath);
  const parts = target.split('/');
  if (parts.includes('..')) {
    throw new StorageError('PATH_TRAVERSAL', `路径包含非法上级目录引用: ${targetPath}`);
  }
  const prefix = root.endsWith('/') ? root : `${root}/`;
  if (!target.startsWith(prefix) || target.length <= prefix.length) {
    throw new StorageError(
      'PATH_TRAVERSAL',
      `目标路径越出允许根目录: ${targetPath} (root=${rootDir})`,
    );
  }
}

export type StorageErrorCode =
  | 'INVALID_ID'
  | 'INVALID_FILENAME'
  | 'PRESET_READONLY'
  | 'INVALID_SCHEMA'
  | 'PATH_TRAVERSAL'
  | 'ASSET_TOO_LARGE'
  | 'BUNDLE_TOO_LARGE'
  | 'INVALID_ASSET_DATA'
  | 'NOT_FOUND'
  | 'IO_ERROR';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

function randomHex8(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  }
  return Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
}

function parentDirOf(filePath: string): string {
  const norm = normalizePosixPath(filePath);
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '/' : norm.slice(0, idx);
}

// Per-scenarioId in-memory serial write queue
const scenarioWriteQueues = new Map<string, Promise<unknown>>();

export function enqueueScenarioWrite<T>(scenarioId: string, task: () => Promise<T>): Promise<T> {
  const prev = scenarioWriteQueues.get(scenarioId) ?? Promise.resolve();
  const next = prev.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  scenarioWriteQueues.set(scenarioId, settled);
  settled.finally(() => {
    if (scenarioWriteQueues.get(scenarioId) === settled) {
      scenarioWriteQueues.delete(scenarioId);
    }
  });
  return next;
}

async function atomicWriteRaw(
  fs: AdasFsDriver,
  rootDir: string,
  targetPath: string,
  writeTmp: (tmpPath: string) => Promise<void>,
): Promise<void> {
  assertSubPath(rootDir, targetPath);
  const dir = parentDirOf(targetPath);
  // 不用前导点 `.`：Tauri v2 plugin-fs 的 `fs:scope` `**` 在 Unix 下默认不匹配隐藏文件
  const tmpName = `__tmp_${Date.now()}_${randomHex8()}.tmp`;
  const tmpPath = await fs.join(dir, tmpName);
  assertSubPath(rootDir, tmpPath);

  await fs.mkdir(dir, { recursive: true });
  try {
    await writeTmp(tmpPath);
    try {
      await fs.rename(tmpPath, targetPath);
    } catch {
      // Windows overwrite fallback: confirm tmp exists, remove target, retry rename
      if (!(await fs.exists(tmpPath))) {
        throw new StorageError('IO_ERROR', `原子写入临时文件丢失: ${tmpPath}`);
      }
      if (await fs.exists(targetPath)) {
        await fs.remove(targetPath);
      }
      await fs.rename(tmpPath, targetPath);
    }
  } finally {
    try {
      if (await fs.exists(tmpPath)) {
        await fs.remove(tmpPath);
      }
    } catch {
      // Best-effort cleanup of residual .tmp.*
    }
  }
}

export async function atomicWriteText(
  fs: AdasFsDriver,
  rootDir: string,
  targetPath: string,
  content: string,
): Promise<void> {
  await atomicWriteRaw(fs, rootDir, targetPath, (tmpPath) => fs.writeTextFile(tmpPath, content));
}

export async function atomicWriteBinary(
  fs: AdasFsDriver,
  rootDir: string,
  targetPath: string,
  data: Uint8Array,
): Promise<void> {
  await atomicWriteRaw(fs, rootDir, targetPath, (tmpPath) => fs.writeFile(tmpPath, data));
}

// ==================== Base64 & MIME Helpers ====================

export type AllowedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export function mimeFromFileName(fileName: string): AllowedImageMime | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

export function detectImageMimeFromBytes(bytes: Uint8Array): AllowedImageMime | null {
  if (bytes.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return 'image/png';
    }
  }
  if (bytes.length >= 3) {
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
  }
  if (bytes.length >= 12) {
    // WEBP: RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  return null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function encodeBytesToDataUrl(bytes: Uint8Array, fileName?: string): string {
  const mime =
    detectImageMimeFromBytes(bytes) ??
    (fileName ? mimeFromFileName(fileName) : null) ??
    'image/png';
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function decodeImageDataUrl(dataUrl: string): { mime: AllowedImageMime; bytes: Uint8Array } {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new StorageError('INVALID_ASSET_DATA', '仅支持 PNG/JPEG/WebP Base64 Data URL');
  }
  const mime = match[1].toLowerCase() as AllowedImageMime;
  const bytes = base64ToBytes(match[2].replace(/\s+/g, ''));
  if (bytes.byteLength === 0) {
    throw new StorageError('INVALID_ASSET_DATA', '图片资产内容为空');
  }
  if (bytes.byteLength > MAX_SINGLE_ASSET_BYTES) {
    throw new StorageError(
      'ASSET_TOO_LARGE',
      `单个图片资产超出 10MB 上限（当前 ${(bytes.byteLength / 1024 / 1024).toFixed(2)}MB）`,
    );
  }
  return { mime, bytes };
}

// ==================== Fingerprinting & External Change Detection ====================

export interface AssetFileFingerprint {
  fileName: string;
  mtimeMs: number;
  size: number;
}

export interface ScenarioFingerprint {
  sceneMtimeMs: number;
  sceneSize: number;
  assets: AssetFileFingerprint[];
}

export async function computeScenarioFingerprint(
  rootDir: string,
  scenarioId: string,
  fs: AdasFsDriver,
): Promise<ScenarioFingerprint | null> {
  if (!isValidScenarioId(scenarioId)) return null;
  const sceneDir = await fs.join(rootDir, scenarioId);
  const scenePath = await fs.join(sceneDir, 'scene.json');
  assertSubPath(rootDir, scenePath);
  if (!(await fs.exists(scenePath))) return null;

  const sceneStat = await fs.stat(scenePath);
  const assetsDir = await fs.join(sceneDir, 'assets');
  const assets: AssetFileFingerprint[] = [];

  if (await fs.exists(assetsDir)) {
    const entries = await fs.readDir(assetsDir);
    for (const entry of entries) {
      if (!entry.isFile || entry.name.startsWith('.tmp.') || entry.name.startsWith('__tmp_')) continue;
      if (!isValidAssetFileName(entry.name.toLowerCase())) continue;
      const assetPath = await fs.join(assetsDir, entry.name);
      assertSubPath(rootDir, assetPath);
      const st = await fs.stat(assetPath);
      assets.push({ fileName: entry.name, mtimeMs: st.mtimeMs, size: st.size });
    }
    assets.sort((a, b) => a.fileName.localeCompare(b.fileName));
  }

  return {
    sceneMtimeMs: sceneStat.mtimeMs,
    sceneSize: sceneStat.size,
    assets,
  };
}

export function fingerprintsEqual(a: ScenarioFingerprint, b: ScenarioFingerprint): boolean {
  if (a.sceneMtimeMs !== b.sceneMtimeMs || a.sceneSize !== b.sceneSize) return false;
  if (a.assets.length !== b.assets.length) return false;
  for (let i = 0; i < a.assets.length; i += 1) {
    const x = a.assets[i];
    const y = b.assets[i];
    if (x.fileName !== y.fileName || x.mtimeMs !== y.mtimeMs || x.size !== y.size) {
      return false;
    }
  }
  return true;
}

export type ExternalChangeStatus = 'unchanged' | 'modified' | 'deleted';

export async function detectExternalChange(
  rootDir: string,
  scenarioId: string,
  previous: ScenarioFingerprint,
  fs: AdasFsDriver,
): Promise<{ status: ExternalChangeStatus; current: ScenarioFingerprint | null }> {
  const current = await computeScenarioFingerprint(rootDir, scenarioId, fs);
  if (!current) {
    return { status: 'deleted', current: null };
  }
  return {
    status: fingerprintsEqual(previous, current) ? 'unchanged' : 'modified',
    current,
  };
}

// ==================== Directory Scan & Scenario CRUD ====================

export interface StoredScenarioSummary {
  id: string;
  title: string;
  category: ScenarioCategory;
  oddTags: string[];
  updatedAtMs: number;
  assetCount: number;
  forkedFromPresetId?: string;
}

export interface ListCustomScenariosResult {
  scenes: AdasSceneDocument[];
  summaries: StoredScenarioSummary[];
  errors: Array<{ dirName: string; message: string }>;
}

export async function listCustomScenarios(
  rootDir: string,
  fs: AdasFsDriver,
): Promise<ListCustomScenariosResult> {
  const scenes: AdasSceneDocument[] = [];
  const summaries: StoredScenarioSummary[] = [];
  const errors: Array<{ dirName: string; message: string }> = [];

  if (!(await fs.exists(rootDir))) {
    return { scenes, summaries, errors };
  }

  const entries = await fs.readDir(rootDir);
  for (const entry of entries) {
    if (!entry.isDirectory || entry.name.startsWith('.tmp.') || entry.name.startsWith('__tmp_')) continue;
    if (!isValidScenarioId(entry.name) || isPresetScenarioId(entry.name)) continue;

    const sceneDir = await fs.join(rootDir, entry.name);
    const scenePath = await fs.join(sceneDir, 'scene.json');
    try {
      assertSubPath(rootDir, scenePath);
      if (!(await fs.exists(scenePath))) continue;
      const raw = await fs.readTextFile(scenePath);
      const parsed = AdasSceneSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        errors.push({
          dirName: entry.name,
          message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
        continue;
      }
      const st = await fs.stat(scenePath);
      scenes.push(parsed.data);
      summaries.push({
        id: parsed.data.id,
        title: parsed.data.title,
        category: parsed.data.category,
        oddTags: parsed.data.oddTags,
        updatedAtMs: st.mtimeMs,
        assetCount: parsed.data.assets?.length ?? 0,
        forkedFromPresetId: parsed.data.forkedFromPresetId,
      });
    } catch (err) {
      errors.push({
        dirName: entry.name,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  summaries.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.id.localeCompare(b.id));
  return { scenes, summaries, errors };
}

export async function loadScenario(
  rootDir: string,
  scenarioId: string,
  fs: AdasFsDriver,
): Promise<{ scene: AdasSceneDocument; fingerprint: ScenarioFingerprint }> {
  if (!isValidScenarioId(scenarioId)) {
    throw new StorageError('INVALID_ID', `非法场景 ID: ${scenarioId}`);
  }
  const scenePath = await fs.join(rootDir, scenarioId, 'scene.json');
  assertSubPath(rootDir, scenePath);
  if (!(await fs.exists(scenePath))) {
    throw new StorageError('NOT_FOUND', `场景不存在: ${scenarioId}`);
  }
  const raw = await fs.readTextFile(scenePath);
  const parsed = AdasSceneSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new StorageError(
      'INVALID_SCHEMA',
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  const fingerprint = await computeScenarioFingerprint(rootDir, scenarioId, fs);
  if (!fingerprint) {
    throw new StorageError('NOT_FOUND', `场景文件状态读取失败: ${scenarioId}`);
  }
  return { scene: parsed.data, fingerprint };
}

export interface SaveScenarioOptions {
  /** New/updated binary assets keyed by fileName (will be lowercased & validated). */
  pendingAssets?: Record<string, Uint8Array | string>;
  /**
   * Optional source assets carried over from a `forkDraft` preset/base scenario.
   * Per R5-04: pruned strictly to fileNames referenced in final `doc.assets`.
   */
  forkSourceAssets?: Record<string, Uint8Array | string>;
}

function normalizeToBytes(val: Uint8Array | string): Uint8Array {
  if (val instanceof Uint8Array) {
    if (val.byteLength === 0) {
      throw new StorageError('INVALID_ASSET_DATA', '图片资产内容为空');
    }
    if (val.byteLength > MAX_SINGLE_ASSET_BYTES) {
      throw new StorageError(
        'ASSET_TOO_LARGE',
        `单个图片资产超出 10MB 上限（当前 ${(val.byteLength / 1024 / 1024).toFixed(2)}MB）`,
      );
    }
    return val;
  }
  return decodeImageDataUrl(val).bytes;
}

export async function saveScenario(
  rootDir: string,
  doc: AdasSceneDocument,
  options: SaveScenarioOptions,
  fs: AdasFsDriver,
): Promise<{ scene: AdasSceneDocument; fingerprint: ScenarioFingerprint; savedAssets: string[] }> {
  if (!isValidScenarioId(doc.id)) {
    throw new StorageError('INVALID_ID', `非法场景 ID: ${doc.id}`);
  }
  if (isPresetScenarioId(doc.id)) {
    throw new StorageError('PRESET_READONLY', `内置预设 ${doc.id} 为只读，请另存为自定义场景`);
  }

  // Normalize asset fileNames inside doc before schema validation
  const normalizedDoc: AdasSceneDocument = {
    ...doc,
    assets: doc.assets?.map((a) => ({
      ...a,
      fileName: normalizeAssetFileName(a.fileName),
    })),
  };

  const parsed = AdasSceneSchema.safeParse(normalizedDoc);
  if (!parsed.success) {
    throw new StorageError(
      'INVALID_SCHEMA',
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  const validDoc = parsed.data;
  const referencedFileNames = new Set((validDoc.assets ?? []).map((a) => a.fileName));

  // Assemble assets to write (pendingAssets overrides forkSourceAssets; R5-04 prunes unreferenced forkSourceAssets)
  const assetsToWrite = new Map<string, Uint8Array>();
  if (options.forkSourceAssets) {
    for (const [rawName, payload] of Object.entries(options.forkSourceAssets)) {
      const name = normalizeAssetFileName(rawName);
      if (!referencedFileNames.has(name)) continue;
      if (!isValidAssetFileName(name)) {
        throw new StorageError('INVALID_FILENAME', `非法资产文件名: ${rawName}`);
      }
      assetsToWrite.set(name, normalizeToBytes(payload));
    }
  }
  if (options.pendingAssets) {
    for (const [rawName, payload] of Object.entries(options.pendingAssets)) {
      const name = normalizeAssetFileName(rawName);
      if (!isValidAssetFileName(name)) {
        throw new StorageError('INVALID_FILENAME', `非法资产文件名: ${rawName}`);
      }
      assetsToWrite.set(name, normalizeToBytes(payload));
    }
  }

  let totalBytes = 0;
  for (const bytes of assetsToWrite.values()) {
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_TOTAL_ASSETS_BYTES) {
      throw new StorageError(
        'ASSET_TOO_LARGE',
        `场景资产总大小超出 20MB 上限（当前 ${(totalBytes / 1024 / 1024).toFixed(2)}MB）`,
      );
    }
  }

  return enqueueScenarioWrite(validDoc.id, async () => {
    const sceneDir = await fs.join(rootDir, validDoc.id);
    const assetsDir = await fs.join(sceneDir, 'assets');
    const scenePath = await fs.join(sceneDir, 'scene.json');
    assertSubPath(rootDir, sceneDir);
    assertSubPath(rootDir, scenePath);

    await fs.mkdir(sceneDir, { recursive: true });

    const savedAssets: string[] = [];
    if (assetsToWrite.size > 0) {
      await fs.mkdir(assetsDir, { recursive: true });
      for (const [fileName, bytes] of assetsToWrite.entries()) {
        const assetPath = await fs.join(assetsDir, fileName);
        await atomicWriteBinary(fs, rootDir, assetPath, bytes);
        savedAssets.push(fileName);
      }
    }

    // Cascade cleanup of orphan assets not referenced by final validDoc.assets
    if (await fs.exists(assetsDir)) {
      const existing = await fs.readDir(assetsDir);
      for (const entry of existing) {
        if (!entry.isFile || entry.name.startsWith('.tmp.') || entry.name.startsWith('__tmp_')) continue;
        if (!referencedFileNames.has(entry.name.toLowerCase())) {
          const orphanPath = await fs.join(assetsDir, entry.name);
          assertSubPath(rootDir, orphanPath);
          await fs.remove(orphanPath);
        }
      }
    }

    await atomicWriteText(fs, rootDir, scenePath, JSON.stringify(validDoc, null, 2));
    const fingerprint = (await computeScenarioFingerprint(rootDir, validDoc.id, fs)) ?? {
      sceneMtimeMs: Date.now(),
      sceneSize: 0,
      assets: [],
    };
    return { scene: validDoc, fingerprint, savedAssets };
  });
}

export async function deleteScenario(
  rootDir: string,
  scenarioId: string,
  fs: AdasFsDriver,
): Promise<void> {
  if (!isValidScenarioId(scenarioId)) {
    throw new StorageError('INVALID_ID', `非法场景 ID: ${scenarioId}`);
  }
  if (isPresetScenarioId(scenarioId)) {
    throw new StorageError('PRESET_READONLY', `内置预设 ${scenarioId} 不可删除`);
  }
  await enqueueScenarioWrite(scenarioId, async () => {
    const sceneDir = await fs.join(rootDir, scenarioId);
    assertSubPath(rootDir, sceneDir);
    if (await fs.exists(sceneDir)) {
      await fs.remove(sceneDir, { recursive: true });
    }
  });
}

export async function deleteScenarioAsset(
  rootDir: string,
  scenarioId: string,
  fileName: string,
  fs: AdasFsDriver,
): Promise<void> {
  if (!isValidScenarioId(scenarioId)) {
    throw new StorageError('INVALID_ID', `非法场景 ID: ${scenarioId}`);
  }
  if (isPresetScenarioId(scenarioId)) {
    throw new StorageError('PRESET_READONLY', `内置预设 ${scenarioId} 不可修改`);
  }
  const normalized = normalizeAssetFileName(fileName);
  if (!isValidAssetFileName(normalized)) {
    throw new StorageError('INVALID_FILENAME', `非法资产文件名: ${fileName}`);
  }
  await enqueueScenarioWrite(scenarioId, async () => {
    const assetPath = await fs.join(rootDir, scenarioId, 'assets', normalized);
    assertSubPath(rootDir, assetPath);
    if (await fs.exists(assetPath)) {
      await fs.remove(assetPath);
    }
  });
}

export async function readAssetAsDataUrl(
  rootDir: string,
  scenarioId: string,
  fileName: string,
  fs: AdasFsDriver,
): Promise<string | null> {
  if (!isValidScenarioId(scenarioId)) {
    throw new StorageError('INVALID_ID', `非法场景 ID: ${scenarioId}`);
  }
  const normalized = normalizeAssetFileName(fileName);
  if (!isValidAssetFileName(normalized)) {
    throw new StorageError('INVALID_FILENAME', `非法资产文件名: ${fileName}`);
  }
  const assetPath = await fs.join(rootDir, scenarioId, 'assets', normalized);
  assertSubPath(rootDir, assetPath);
  if (!(await fs.exists(assetPath))) return null;
  const bytes = await fs.readFile(assetPath);
  return encodeBytesToDataUrl(bytes, normalized);
}

// ==================== Zero-Dependency .vpwscene.json Exchange Bundle ====================

export function exportSceneBundle(
  doc: AdasSceneDocument,
  assetDataUrls: Record<string, string> = {},
): string {
  const parsed = AdasSceneSchema.safeParse(doc);
  if (!parsed.success) {
    throw new StorageError(
      'INVALID_SCHEMA',
      parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  const validScene = parsed.data;
  const embeddedAssets: Record<string, string> = {};
  let totalDecodedBytes = 0;

  for (const ref of validScene.assets ?? []) {
    const name = normalizeAssetFileName(ref.fileName);
    const dataUrl = assetDataUrls[name] ?? assetDataUrls[ref.fileName];
    if (!dataUrl) continue;
    const { bytes } = decodeImageDataUrl(dataUrl);
    totalDecodedBytes += bytes.byteLength;
    if (totalDecodedBytes > MAX_TOTAL_ASSETS_BYTES) {
      throw new StorageError('ASSET_TOO_LARGE', '内嵌资产总大小超出 20MB 上限');
    }
    embeddedAssets[name] = dataUrl;
  }

  const bundle: VpwSceneBundle = {
    bundleVersion: ADAS_BUNDLE_VERSION,
    scene: validScene,
    ...(Object.keys(embeddedAssets).length > 0 ? { embeddedAssets } : {}),
  };

  const json = JSON.stringify(bundle, null, 2);
  const rawByteLen = new TextEncoder().encode(json).byteLength;
  if (rawByteLen > MAX_BUNDLE_JSON_BYTES) {
    throw new StorageError('BUNDLE_TOO_LARGE', '导出 .vpwscene.json 整包超出 30MB 上限');
  }
  return json;
}

export interface ParsedSceneImport {
  scene: AdasSceneDocument;
  embeddedAssets: Record<string, Uint8Array>;
  wasPresetIdRenamed: boolean;
  originalId: string;
  missingAssets: string[];
  warnings: string[];
}

export function parseSceneBundle(rawJson: string): ParsedSceneImport {
  const rawBytes = new TextEncoder().encode(rawJson).byteLength;
  if (rawBytes > MAX_BUNDLE_JSON_BYTES) {
    throw new StorageError('BUNDLE_TOO_LARGE', '导入文件超出 30MB 硬上限');
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch (err) {
    throw new StorageError(
      'INVALID_SCHEMA',
      `JSON 语法解析失败: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsedRaw || typeof parsedRaw !== 'object') {
    throw new StorageError('INVALID_SCHEMA', '导入内容必须是 JSON 对象');
  }

  let rawScene: unknown;
  let rawAssets: Record<string, string> = {};

  if ('bundleVersion' in parsedRaw) {
    const bundleCheck = VpwSceneBundleSchema.safeParse(parsedRaw);
    if (!bundleCheck.success) {
      throw new StorageError(
        'INVALID_SCHEMA',
        bundleCheck.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      );
    }
    rawScene = bundleCheck.data.scene;
    rawAssets = bundleCheck.data.embeddedAssets ?? {};
  } else {
    rawScene = parsedRaw;
  }

  // Normalize asset filenames before final schema validation
  const sceneObj = { ...(rawScene as Record<string, unknown>) };
  if (Array.isArray(sceneObj.assets)) {
    sceneObj.assets = sceneObj.assets.map((item) => {
      if (item && typeof item === 'object' && 'fileName' in item && typeof item.fileName === 'string') {
        return { ...item, fileName: normalizeAssetFileName(item.fileName) };
      }
      return item;
    });
  }

  const originalId = typeof sceneObj.id === 'string' ? sceneObj.id : '';
  let wasPresetIdRenamed = false;
  const warnings: string[] = [];

  // Strip preset-* prefix & re-validate (R5-05)
  if (isPresetScenarioId(originalId)) {
    const sanitized = sanitizeUserScenarioId(originalId);
    sceneObj.id = sanitized ?? `scene-${randomHex8()}`;
    wasPresetIdRenamed = true;
    warnings.push(`导入场景 ID "${originalId}" 与内置预设前缀冲突，已自动重命名为 "${String(sceneObj.id)}"`);
  }

  const sceneCheck = AdasSceneSchema.safeParse(sceneObj);
  if (!sceneCheck.success) {
    throw new StorageError(
      'INVALID_SCHEMA',
      sceneCheck.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  const scene = sceneCheck.data;

  // Validate embeddedAssets
  const embeddedAssets: Record<string, Uint8Array> = {};
  let totalDecodedBytes = 0;
  for (const [rawKey, dataUrl] of Object.entries(rawAssets)) {
    const key = normalizeAssetFileName(rawKey);
    if (!isValidAssetFileName(key)) {
      throw new StorageError('INVALID_FILENAME', `交换包内嵌资产文件名非法: ${rawKey}`);
    }
    const { bytes } = decodeImageDataUrl(dataUrl);
    totalDecodedBytes += bytes.byteLength;
    if (totalDecodedBytes > MAX_TOTAL_ASSETS_BYTES) {
      throw new StorageError('ASSET_TOO_LARGE', '交换包内嵌资产总大小超出 20MB 上限');
    }
    embeddedAssets[key] = bytes;
  }

  // Detect missing referenced assets (e.g. plain scene.json import)
  const missingAssets: string[] = [];
  for (const ref of scene.assets ?? []) {
    if (!(ref.fileName in embeddedAssets)) {
      missingAssets.push(ref.fileName);
    }
  }
  if (missingAssets.length > 0) {
    warnings.push(`有 ${missingAssets.length} 项图片附件未随文件内嵌，将在资产面板中以占位状态显示`);
  }

  return {
    scene,
    embeddedAssets,
    wasPresetIdRenamed,
    originalId,
    missingAssets,
    warnings,
  };
}
