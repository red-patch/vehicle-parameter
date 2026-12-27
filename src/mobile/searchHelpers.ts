import { fetchAssetDetail, MobileApiError } from './api';
import type { MobileAssetDetail, OfflineSnapshot } from './types';

/** 详情拉取最大并发数，避免 10–20 车同时打满 Rust 8 线程池与中继 */
export const MOBILE_DETAIL_FETCH_CONCURRENCY = 6;

/** 会话级单车详情内存缓存（刷新列表或收到 401 撤销时清空） */
const detailCache = new Map<string, MobileAssetDetail>();
/** 进行中的单车详情请求去重表（避免列表快切 / 对比并行拉取重复打网络） */
const inflightDetailRequests = new Map<string, Promise<MobileAssetDetail>>();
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
    bypassCache?: boolean;
}

/**
 * 分批并发拉取车型详情，优先命中会话级内存缓存并自动去重在途请求；
 * 若非 401 错误且存在本地只读离线快照，则平滑降级读取快照并标记 offline。
 */
export async function fetchAssetDetailsBatched(
    fileNames: string[],
    options: FetchAssetDetailsBatchedOptions = {},
): Promise<BatchDetailResultItem[]> {
    if (fileNames.length === 0) return [];
    const {
        offlineSnapshots = {},
        concurrency = MOBILE_DETAIL_FETCH_CONCURRENCY,
        fetcher = fetchAssetDetail,
        bypassCache = false,
    } = options;

    const results: Array<BatchDetailResultItem | undefined> = new Array(fileNames.length);
    const limit = Math.max(1, Math.min(concurrency, fileNames.length));
    let nextIdx = 0;
    let firstError: unknown = null;

    const runWorker = async (): Promise<void> => {
        while (firstError === null) {
            const idx = nextIdx++;
            if (idx >= fileNames.length) return;
            const fileName = fileNames[idx];

            if (!bypassCache) {
                const cached = detailCache.get(fileName);
                if (cached) {
                    results[idx] = { fileName, detail: cached, offline: false };
                    continue;
                }
            }

            try {
                const detail = await fetchMobileAssetDetailCached(fileName, {
                    bypassCache,
                    fetcher,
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

    await Promise.all(Array.from({ length: limit }, () => runWorker()));
    if (firstError !== null) {
        throw firstError;
    }
    return results.filter((item): item is BatchDetailResultItem => item !== undefined);
}
