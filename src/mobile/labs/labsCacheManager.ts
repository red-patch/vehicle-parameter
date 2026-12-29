import type { MobileLabId } from '../storage';

export interface LabsManifestFile {
    path: string;
    bytes: number;
}

export interface LabsManifest {
    cacheName: string;
    totalBytes: number;
    files: LabsManifestFile[];
}

export interface LabsPreloadProgress {
    done: number;
    total: number;
    doneBytes: number;
    totalBytes: number;
}

export interface LabsCacheStatus {
    supported: boolean;
    manifestAvailable: boolean;
    cacheName: string | null;
    cachedCount: number;
    totalCount: number;
    cachedBytes: number;
    totalBytes: number;
    allCached: boolean;
    cachedLabIds: MobileLabId[];
}

const LAB_CHUNK_PREFIX: Record<MobileLabId, string> = {
    'dock-fit': 'DockFitLab-',
    'cargo-box': 'CargoBoxLab-',
    dynamics: 'DynamicsSelection-',
    battery: 'BatteryRangeLab-',
    turning: 'TurningRadiusLab-',
    designer: 'VehicleDesigner-',
    'adas-scenario': 'AdasScenarioLab-',
    bom: 'BomCostLab-',
    process: 'StructureProcessLab-',
};

const LABS_3D_IDS = new Set<MobileLabId>(['dock-fit', 'cargo-box', 'designer']);
const ALL_LAB_IDS = Object.keys(LAB_CHUNK_PREFIX) as MobileLabId[];

export function formatBytesMB(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
    const mb = bytes / (1024 * 1024);
    return mb < 0.1 ? '<0.1 MB' : `${mb.toFixed(1)} MB`;
}

function normalizeAssetPath(path: string): string {
    return path.replace(/^\.?\//, '/');
}

function hasPrefix(paths: Set<string>, prefix: string): boolean {
    for (const p of paths) {
        const idx = p.lastIndexOf('/');
        const base = idx >= 0 ? p.slice(idx + 1) : p;
        if (base.startsWith(prefix)) return true;
    }
    return false;
}

/**
 * 纯函数：根据清单与已缓存资源路径集合，准确推导哪些实验室已完整离线可用。
 * 要求：共享基座（`MobileLabHost-`、`vendor-antd-`）+ 目标实验室主 chunk 均在缓存；
 * 3D 实验室额外要求 `vendor-three-`。
 */
export function computeCachedLabIds(
    manifest: LabsManifest | null,
    cachedPaths: Set<string>,
): MobileLabId[] {
    if (!manifest || cachedPaths.size === 0) return [];
    const normalized = new Set([...cachedPaths].map(normalizeAssetPath));

    const hasHost = hasPrefix(normalized, 'MobileLabHost-');
    const hasAntd = hasPrefix(normalized, 'vendor-antd-');
    if (!hasHost || !hasAntd) return [];

    const hasThree = hasPrefix(normalized, 'vendor-three-');
    return ALL_LAB_IDS.filter((labId) => {
        if (LABS_3D_IDS.has(labId) && !hasThree) return false;
        return hasPrefix(normalized, LAB_CHUNK_PREFIX[labId]);
    });
}

function isCacheApiSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.caches !== 'undefined';
}

export async function fetchLabsManifest(): Promise<LabsManifest | null> {
    if (typeof fetch !== 'function') return null;
    try {
        const res = await fetch('./labs-manifest.json', { cache: 'no-cache' });
        if (!res.ok) return null;
        const data = (await res.json()) as Partial<LabsManifest>;
        if (
            typeof data.cacheName !== 'string' ||
            !Array.isArray(data.files)
        ) {
            return null;
        }
        return {
            cacheName: data.cacheName,
            totalBytes: typeof data.totalBytes === 'number' ? data.totalBytes : 0,
            files: data.files.filter(
                (f): f is LabsManifestFile =>
                    Boolean(f) && typeof f.path === 'string' && typeof f.bytes === 'number',
            ),
        };
    } catch {
        return null;
    }
}

function emptyStatus(supported: boolean): LabsCacheStatus {
    return {
        supported,
        manifestAvailable: false,
        cacheName: null,
        cachedCount: 0,
        totalCount: 0,
        cachedBytes: 0,
        totalBytes: 0,
        allCached: false,
        cachedLabIds: [],
    };
}

export async function inspectLabsCacheStatus(): Promise<LabsCacheStatus> {
    if (!isCacheApiSupported()) return emptyStatus(false);
    const manifest = await fetchLabsManifest();
    if (!manifest) return emptyStatus(true);

    try {
        const cache = await window.caches.open(manifest.cacheName);
        const keys = await cache.keys();
        const cachedSet = new Set<string>();
        for (const req of keys) {
            try {
                const u = new URL(req.url);
                cachedSet.add(u.pathname);
            } catch {
                cachedSet.add(normalizeAssetPath(req.url));
            }
        }

        let cachedCount = 0;
        let cachedBytes = 0;
        const matchedManifestPaths = new Set<string>();
        for (const file of manifest.files) {
            const suffix = normalizeAssetPath(file.path);
            let hit = false;
            for (const p of cachedSet) {
                if (p.endsWith(suffix)) {
                    hit = true;
                    break;
                }
            }
            if (hit) {
                cachedCount += 1;
                cachedBytes += file.bytes;
                matchedManifestPaths.add(suffix);
            }
        }

        const totalCount = manifest.files.length;
        const totalBytes = manifest.totalBytes || manifest.files.reduce((a, f) => a + f.bytes, 0);
        return {
            supported: true,
            manifestAvailable: true,
            cacheName: manifest.cacheName,
            cachedCount,
            totalCount,
            cachedBytes,
            totalBytes,
            allCached: totalCount > 0 && cachedCount >= totalCount,
            cachedLabIds: computeCachedLabIds(manifest, matchedManifestPaths),
        };
    } catch {
        return emptyStatus(true);
    }
}

export interface PreloadLabsResult {
    status: LabsCacheStatus;
    failedCount: number;
}

/** 一键预载全部实验室异步分片到 Tier 2 Cache（并发度 3，跳过已缓存项） */
export async function preloadAllLabs(
    onProgress?: (progress: LabsPreloadProgress) => void,
    signal?: AbortSignal,
): Promise<PreloadLabsResult> {
    if (!isCacheApiSupported()) {
        return { status: emptyStatus(false), failedCount: 0 };
    }
    const manifest = await fetchLabsManifest();
    if (!manifest || manifest.files.length === 0) {
        return { status: emptyStatus(true), failedCount: 0 };
    }

    const total = manifest.files.length;
    const totalBytes = manifest.totalBytes || manifest.files.reduce((a, f) => a + f.bytes, 0);
    const cache = await window.caches.open(manifest.cacheName);
    const existingKeys = await cache.keys();
    const existingPaths = existingKeys.map((req) => {
        try {
            return new URL(req.url).pathname;
        } catch {
            return normalizeAssetPath(req.url);
        }
    });

    let done = 0;
    let doneBytes = 0;
    let failedCount = 0;
    const pending: LabsManifestFile[] = [];

    for (const file of manifest.files) {
        const suffix = normalizeAssetPath(file.path);
        if (existingPaths.some((p) => p.endsWith(suffix))) {
            done += 1;
            doneBytes += file.bytes;
        } else {
            pending.push(file);
        }
    }

    onProgress?.({ done, total, doneBytes, totalBytes });

    let cursor = 0;
    const worker = async () => {
        while (cursor < pending.length) {
            if (signal?.aborted) return;
            const file = pending[cursor++];
            try {
                const res = await fetch(file.path, { credentials: 'same-origin', signal });
                if (res.ok) {
                    await cache.put(file.path, res.clone());
                } else {
                    failedCount += 1;
                }
            } catch {
                if (!signal?.aborted) failedCount += 1;
            } finally {
                done += 1;
                doneBytes += file.bytes;
                onProgress?.({ done, total, doneBytes, totalBytes });
            }
        }
    };

    const concurrency = Math.min(3, Math.max(1, pending.length));
    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const status = await inspectLabsCacheStatus();
    return { status, failedCount };
}

export async function clearLabsCache(): Promise<LabsCacheStatus> {
    if (!isCacheApiSupported()) return emptyStatus(false);
    try {
        const keys = await window.caches.keys();
        await Promise.all(
            keys.filter((k) => k.startsWith('vpw-mobile-labs-')).map((k) => window.caches.delete(k)),
        );
    } catch {
        // ignore
    }
    return inspectLabsCacheStatus();
}
