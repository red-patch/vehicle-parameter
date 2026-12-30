import {
    fetchAnnouncementDetail,
    fetchAssetDetail,
    fetchAssetHistory,
    fetchAssetHistorySnapshot,
    fetchAssetsBatch,
    MobileApiError,
} from './api';
import type {
    MobileAnnouncementDetail,
    MobileAssetDetail,
    MobileHistoryEntry,
    OfflineSnapshot,
} from './types';

/** 详情拉取最大并发数，避免 10–20 车同时打满服务端与中继 */
export const MOBILE_DETAIL_FETCH_CONCURRENCY = 6;

/** 会话级只读内存缓存（刷新列表或收到 401 撤销时清空，绝不默认落盘） */
const detailCache = new Map<string, MobileAssetDetail>();
/** 进行中的单车详情请求去重表（避免列表快切 / 对比并行拉取重复打网络） */
const inflightDetailRequests = new Map<string, Promise<MobileAssetDetail>>();
const historyCache = new Map<string, MobileHistoryEntry[]>();
const historySnapshotCache = new Map<string, MobileAssetDetail>();
const announcementDetailCache = new Map<string, MobileAnnouncementDetail>();
/** 复用 zh-CN 排序器，避免大列表 sort() 回调里重复构建 Intl.Collator */
const zhCollator = new Intl.Collator('zh-CN');

export function compareZhCN(a: string, b: string): number {
    return zhCollator.compare(a, b);
}

export function tokenizeSearchQuery(query: string): string[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return [];
    const seen = new Set<string>();
    const tokens: string[] = [];
    for (const part of trimmed.split(/\s+/)) {
        if (!part || seen.has(part)) continue;
        seen.add(part);
        tokens.push(part);
    }
    return tokens;
}

export function matchesSearchTokens(haystack: string, tokens: string[]): boolean {
    if (tokens.length === 0) return true;
    const lower = haystack.toLowerCase();
    return tokens.every((token) => lower.includes(token));
}

/** 对已预先转小写的检索串进行多词匹配（零额外字符串分配） */
export function matchesLowercaseTokens(lowerHaystack: string, tokens: string[]): boolean {
    if (tokens.length === 0) return true;
    return tokens.every((token) => lowerHaystack.includes(token));
}

export function getCachedMobileAssetDetail(fileName: string): MobileAssetDetail | undefined {
    return detailCache.get(fileName);
}

export function setCachedMobileAssetDetail(fileName: string, detail: MobileAssetDetail): void {
    detailCache.set(fileName, detail);
}

export function clearMobileDetailCache(): void {
    detailCache.clear();
    inflightDetailRequests.clear();
    historyCache.clear();
    historySnapshotCache.clear();
    announcementDetailCache.clear();
}

export async function fetchAssetHistoryCached(fileName: string): Promise<MobileHistoryEntry[]> {
    const cached = historyCache.get(fileName);
    if (cached) return cached;
    const list = await fetchAssetHistory(fileName);
    historyCache.set(fileName, list);
    return list;
}

export async function fetchAssetHistorySnapshotCached(
    fileName: string,
    snapshotId: string,
): Promise<MobileAssetDetail> {
    const key = `${fileName}::${snapshotId}`;
    const cached = historySnapshotCache.get(key);
    if (cached) return cached;
    const detail = await fetchAssetHistorySnapshot(fileName, snapshotId);
    historySnapshotCache.set(key, detail);
    return detail;
}

export async function fetchAnnouncementDetailCached(
    jsonFile: string,
): Promise<MobileAnnouncementDetail> {
    const cached = announcementDetailCache.get(jsonFile);
    if (cached) return cached;
    const detail = await fetchAnnouncementDetail(jsonFile);
    announcementDetailCache.set(jsonFile, detail);
    return detail;
}

export interface FetchCachedDetailOptions {
    bypassCache?: boolean;
    fetcher?: (fileName: string) => Promise<MobileAssetDetail>;
}

/**
 * 读取单车详情并做「会话内存缓存 + 同键并发去重」。
 * - `bypassCache` 为 false 时优先命中 `detailCache`；
 * - 若相同 `fileName` 请求正在飞行中，直接复用同一 Promise。
 */
export async function fetchMobileAssetDetailCached(
    fileName: string,
    options: FetchCachedDetailOptions = {},
): Promise<MobileAssetDetail> {
    const { bypassCache = false, fetcher = fetchAssetDetail } = options;
    if (!bypassCache) {
        const cached = detailCache.get(fileName);
        if (cached) return cached;
        const inflight = inflightDetailRequests.get(fileName);
        if (inflight) return inflight;
    }

    const promise = fetcher(fileName)
        .then((detail) => {
            detailCache.set(fileName, detail);
            return detail;
        })
        .finally(() => {
            if (inflightDetailRequests.get(fileName) === promise) {
                inflightDetailRequests.delete(fileName);
            }
        });

    if (!bypassCache) {
        inflightDetailRequests.set(fileName, promise);
    }
    return promise;
}

export interface BatchDetailResultItem {
    fileName: string;
    detail: MobileAssetDetail;
    offline: boolean;
}

export interface FetchAssetDetailsBatchedOptions {
    offlineSnapshots?: Record<string, OfflineSnapshot>;
    concurrency?: number;
    fetcher?: (fileName: string) => Promise<MobileAssetDetail>;
    batchFetcher?: (fileNames: string[]) => Promise<{ items: Record<string, MobileAssetDetail>; missing: string[] }>;
    bypassCache?: boolean;
}

/**
 * 分批并发拉取车型详情，优先命中会话级内存缓存；
 * 对 ≥2 个未命中车型优先走 `GET /api/assets/batch` 一次 RTT 拉回并共享 gzip 字典；
 * 若遇到 404（旧版服务端）或非 401 网络错误，平滑降级到单车并发与离线快照兜底。
 */
export async function fetchAssetDetailsBatched(
    fileNames: string[],
    options: FetchAssetDetailsBatchedOptions = {},
): Promise<BatchDetailResultItem[]> {
    if (fileNames.length === 0) return [];
    const {
        offlineSnapshots = {},
        concurrency = MOBILE_DETAIL_FETCH_CONCURRENCY,
        fetcher,
        batchFetcher = fetchAssetsBatch,
        bypassCache = false,
    } = options;

    const results: Array<BatchDetailResultItem | undefined> = new Array(fileNames.length);
    const pendingIndices: number[] = [];

    for (let i = 0; i < fileNames.length; i++) {
        const fileName = fileNames[i];
        if (!bypassCache) {
            const cached = detailCache.get(fileName);
            if (cached) {
                results[i] = { fileName, detail: cached, offline: false };
                continue;
            }
        }
        pendingIndices.push(i);
    }

    // 未传自定义单车 fetcher 且未命中 ≥ 2 台时，优先走批量接口一次往返拉回
    let remainingIndices = pendingIndices;
    if (!fetcher && pendingIndices.length >= 2) {
        const uncachedFiles = pendingIndices.map((idx) => fileNames[idx]);
        try {
            const batch = await batchFetcher(uncachedFiles);
            const stillMissing: number[] = [];
            for (const idx of pendingIndices) {
                const fileName = fileNames[idx];
                const hit = batch.items[fileName];
                if (hit) {
                    detailCache.set(fileName, hit);
                    results[idx] = { fileName, detail: hit, offline: false };
                } else {
                    const snap = offlineSnapshots[fileName];
                    if (snap) {
                        results[idx] = { fileName, detail: snap.detail, offline: true };
                    } else {
                        stillMissing.push(idx);
                    }
                }
            }
            if (stillMissing.length === 0) {
                return results.filter((item): item is BatchDetailResultItem => item !== undefined);
            }
            remainingIndices = stillMissing;
        } catch (err) {
            if (err instanceof MobileApiError && err.kind === 'auth') {
                throw err;
            }
            // 旧版服务端 404 或批量网络波动 → 平滑回退到单车并发 / 离线快照
            remainingIndices = pendingIndices;
        }
    }

    const singleFetcher = fetcher ?? fetchAssetDetail;
    const limit = Math.max(1, Math.min(concurrency, remainingIndices.length));
    let cursor = 0;
    let firstError: unknown = null;

    const runWorker = async (): Promise<void> => {
        while (firstError === null) {
            const pos = cursor++;
            if (pos >= remainingIndices.length) return;
            const idx = remainingIndices[pos];
            const fileName = fileNames[idx];

            try {
                const detail = await fetchMobileAssetDetailCached(fileName, {
                    bypassCache,
                    fetcher: singleFetcher,
                });
                results[idx] = { fileName, detail, offline: false };
            } catch (err) {
                if (err instanceof MobileApiError && err.kind === 'auth') {
                    firstError = err;
                    return;
                }
                const snap = offlineSnapshots[fileName];
                if (snap) {
                    results[idx] = { fileName, detail: snap.detail, offline: true };
                    continue;
                }
                firstError = err;
                return;
            }
        }
    };

    if (remainingIndices.length > 0) {
        await Promise.all(Array.from({ length: limit }, () => runWorker()));
    }
    if (firstError !== null) {
        throw firstError;
    }
    return results.filter((item): item is BatchDetailResultItem => item !== undefined);
}
