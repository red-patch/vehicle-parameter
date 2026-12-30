import type {
    MobileAnnouncementDetail,
    MobileAnnouncementInfo,
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetsBatchPayload,
    MobileAssetSummary,
    MobileBootstrapPayload,
    MobileDeviceSession,
    MobileFacetsPayload,
    MobileFieldGroup,
    MobileHistoryEntry,
    MobileRegulationRecord,
    MobileRegulationsPayload,
    MobileTagsPayload,
    MobileWorkspacePayload,
    PerfPingPayload,
} from './types';

export type MobileErrorKind = 'auth' | 'paused' | 'offline' | 'rate_limit' | 'other';

export class MobileApiError extends Error {
    readonly kind: MobileErrorKind;
    readonly status: number;

    constructor(kind: MobileErrorKind, status: number, message: string) {
        super(message);
        this.name = 'MobileApiError';
        this.kind = kind;
        this.status = status;
    }
}

async function parseErrorMessage(res: Response): Promise<string> {
    try {
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
            const data = (await res.json()) as { error?: string; message?: string };
            if (typeof data.error === 'string' && data.error.trim()) return data.error;
            if (typeof data.message === 'string' && data.message.trim()) return data.message;
        }
    } catch {
        // 忽略非 JSON 错误体
    }
    return '';
}

async function requestJson<T>(relativePath: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
        res = await fetch(relativePath, {
            credentials: 'same-origin',
            ...init,
        });
    } catch {
        throw new MobileApiError('offline', 0, '无法连接到电脑端，请确认 VPW 已启动且网络畅通');
    }

    if (res.ok) {
        return (await res.json()) as T;
    }

    const detail = await parseErrorMessage(res);
    const lower = detail.toLowerCase();

    if (res.status === 401) {
        throw new MobileApiError('auth', 401, detail || '设备未配对或已被桌面端撤销');
    }
    if (res.status === 429) {
        throw new MobileApiError('rate_limit', 429, detail || '尝试过于频繁，请稍后再试');
    }
    if (res.status === 502 || res.status === 504 || lower.includes('offline')) {
        throw new MobileApiError('offline', res.status, '电脑端当前未在线，请唤醒电脑上的 VPW 后刷新');
    }
    if (res.status === 503) {
        if (detail.includes('暂停') || detail.includes('关闭')) {
            throw new MobileApiError('paused', 503, '桌面端已暂停对手机开放访问');
        }
        throw new MobileApiError('offline', 503, detail || '电脑端服务暂不可用');
    }
    throw new MobileApiError('other', res.status, detail || `请求失败（HTTP ${res.status}）`);
}

export async function getAuthStatus(): Promise<{ authenticated: boolean; device: MobileDeviceSession }> {
    return requestJson('./api/auth/status');
}

export async function pairDevice(code: string, name: string): Promise<{ ok: boolean; device?: MobileDeviceSession }> {
    return requestJson('./api/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), name: name.trim() || '手机' }),
    });
}

export async function fetchAssets(): Promise<MobileAssetSummary[]> {
    return requestJson('./api/assets');
}

export async function fetchAssetDetail(fileName: string): Promise<MobileAssetDetail> {
    return requestJson(`./api/assets/${encodeURIComponent(fileName)}`);
}

export async function fetchAssetHistory(fileName: string): Promise<MobileHistoryEntry[]> {
    try {
        const list = await requestJson<MobileHistoryEntry[]>(
            `./api/assets/${encodeURIComponent(fileName)}/history`,
        );
        return Array.isArray(list) ? list : [];
    } catch (err) {
        if (err instanceof MobileApiError && (err.kind === 'auth' || err.kind === 'offline' || err.kind === 'paused')) {
            throw err;
        }
        return [];
    }
}

export async function fetchAssetHistorySnapshot(
    fileName: string,
    snapshotId: string,
): Promise<MobileAssetDetail> {
    return requestJson(
        `./api/assets/${encodeURIComponent(fileName)}/history/${encodeURIComponent(snapshotId)}`,
    );
}

export async function fetchAssetFacets(): Promise<MobileFacetsPayload> {
    try {
        return await requestJson('./api/facets');
    } catch (err) {
        if (err instanceof MobileApiError && (err.kind === 'auth' || err.kind === 'offline' || err.kind === 'paused')) {
            throw err;
        }
        return {};
    }
}

export async function fetchAssetMeta(): Promise<MobileAssetMetaMap> {
    try {
        return await requestJson('./api/meta');
    } catch (err) {
        if (err instanceof MobileApiError && (err.kind === 'auth' || err.kind === 'offline' || err.kind === 'paused')) {
            throw err;
        }
        return {};
    }
}

export async function fetchAssetTags(): Promise<MobileTagsPayload> {
    try {
        return await requestJson('./api/tags');
    } catch (err) {
        if (err instanceof MobileApiError && (err.kind === 'auth' || err.kind === 'offline' || err.kind === 'paused')) {
            throw err;
        }
        return { tags: {}, tagGroups: {} };
    }
}

export function normalizeFieldGroups(raw: unknown): MobileFieldGroup[] {
    const groups = (raw as { groups?: Array<{ id?: string; name?: string; fields?: string[]; required?: string[] }> } | null)?.groups;
    if (!Array.isArray(groups) || groups.length === 0) return [];
    return groups
        .filter((g) => g && g.id && g.name && Array.isArray(g.fields) && g.fields.length > 0)
        .map((g) => ({
            id: String(g.id),
            name: String(g.name),
            fields: g.fields!.map((f) => String(f).trim()).filter(Boolean),
            required: Array.isArray(g.required) ? g.required.map(String) : undefined,
        }));
}

export async function fetchBootstrap(): Promise<MobileBootstrapPayload> {
    const raw = await requestJson<{
        authenticated: boolean;
        device: MobileDeviceSession;
        capabilities?: { labWrites?: boolean };
        assets?: MobileAssetSummary[];
        meta?: MobileAssetMetaMap;
        tags?: Record<string, string[]>;
        tagGroups?: Record<string, unknown>;
        facets?: MobileFacetsPayload;
        fieldGroups?: unknown;
        workspace?: MobileWorkspacePayload;
    }>('./api/bootstrap');

    return {
        authenticated: Boolean(raw.authenticated),
        device: raw.device,
        capabilities: raw.capabilities,
        assets: Array.isArray(raw.assets) ? raw.assets : [],
        meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : {},
        tags: raw.tags && typeof raw.tags === 'object' ? raw.tags : {},
        tagGroups: raw.tagGroups && typeof raw.tagGroups === 'object' ? raw.tagGroups : {},
        facets: raw.facets && typeof raw.facets === 'object' ? raw.facets : {},
        fieldGroups: normalizeFieldGroups(raw.fieldGroups),
        workspace:
            raw.workspace && Array.isArray(raw.workspace.products)
                ? raw.workspace
                : { products: [], updatedAtMs: 0 },
    };
}

const BATCH_CHUNK_MAX_FILES = 8;
const BATCH_CHUNK_MAX_QUERY_LEN = 3500;

/** 批量拉取多车详情（自动按 ≤8 车且 query ≤3500 字符切块并发，防止超长中文名撞 URL 限制） */
export async function fetchAssetsBatch(fileNames: string[]): Promise<MobileAssetsBatchPayload> {
    const unique = [...new Set(fileNames.filter((f) => f && f.trim()))];
    if (unique.length === 0) return { items: {}, missing: [] };

    const chunks: string[][] = [];
    let current: string[] = [];
    let currentLen = 0;

    for (const file of unique) {
        const partLen = 6 + encodeURIComponent(file).length; // "&file=" + encoded
        if (
            current.length > 0 &&
            (current.length >= BATCH_CHUNK_MAX_FILES || currentLen + partLen > BATCH_CHUNK_MAX_QUERY_LEN)
        ) {
            chunks.push(current);
            current = [];
            currentLen = 0;
        }
        current.push(file);
        currentLen += partLen;
    }
    if (current.length > 0) chunks.push(current);

    const payloads = await Promise.all(
        chunks.map((chunk) => {
            const qs = chunk.map((f) => `file=${encodeURIComponent(f)}`).join('&');
            return requestJson<MobileAssetsBatchPayload>(`./api/assets/batch?${qs}`);
        }),
    );

    const items: Record<string, MobileAssetDetail> = {};
    const missing: string[] = [];
    for (const p of payloads) {
        if (p?.items && typeof p.items === 'object') {
            Object.assign(items, p.items);
        }
        if (Array.isArray(p?.missing)) {
            missing.push(...p.missing);
        }
    }
    return { items, missing };
}

export async function fetchFieldGroups(): Promise<MobileFieldGroup[]> {
    try {
        const raw = await requestJson('./api/field-groups');
        return normalizeFieldGroups(raw);
    } catch {
        return [];
    }
}

export async function fetchWorkspace(): Promise<MobileWorkspacePayload> {
    try {
        return await requestJson('./api/workspace');
    } catch {
        return { products: [], updatedAtMs: 0 };
    }
}

/** 只读拉取桌面端已保存的月台适配场景（ADR-0004：仅 GET，离线返回空数组） */
export async function fetchDockFitScenarios<T = unknown>(): Promise<T[]> {
    try {
        const list = await requestJson<T[]>('./api/dock-fit/scenarios');
        return Array.isArray(list) ? list : [];
    } catch (err) {
        if (err instanceof MobileApiError && err.kind === 'auth') {
            throw err;
        }
        return [];
    }
}

/** 只读拉取桌面端已保存的智驾自定义场景（ADR-0004：仅 GET，离线返回空数组） */
export async function fetchAdasScenarios<T = unknown>(): Promise<T[]> {
    try {
        const list = await requestJson<T[]>('./api/adas-scenario/scenarios');
        return Array.isArray(list) ? list : [];
    } catch (err) {
        if (err instanceof MobileApiError && err.kind === 'auth') {
            throw err;
        }
        return [];
    }
}

export async function fetchAnnouncements(): Promise<MobileAnnouncementInfo[]> {
    return requestJson('./api/announcements');
}

export async function fetchAnnouncementDetail(jsonFile: string): Promise<MobileAnnouncementDetail> {
    return requestJson(`./api/announcements/record/${encodeURIComponent(jsonFile)}`);
}

export function announcementPdfUrl(pdfFile: string): string {
    return `./api/announcements/pdf/${encodeURIComponent(pdfFile)}`;
}

export async function fetchRegulations(): Promise<MobileRegulationsPayload> {
    const raw = await requestJson<{
        configured?: boolean;
        sidecar?: { records?: MobileRegulationRecord[] };
    }>('./api/regulations');
    return {
        configured: Boolean(raw.configured),
        records: Array.isArray(raw.sidecar?.records) ? raw.sidecar!.records! : [],
    };
}

export async function pingPerf(): Promise<PerfPingPayload> {
    return requestJson(`./api/perf/ping?t=${Date.now()}`, { cache: 'no-store' });
}

export interface MeasuredFetchResult<T> {
    data: T;
    status: number;
    networkMs: number;
    parseMs: number;
    totalMs: number;
    rawBytes: number;
    transferBytes: number | null;
    contentEncoding: string | null;
    etag: string | null;
}

/** 带端到端耗时、JSON 解析耗时与 gzip 传输字节观测的只读请求测量器 */
export async function measureFetchJson<T>(
    relativePath: string,
    options?: { bypassCache?: boolean },
): Promise<MeasuredFetchResult<T>> {
    const url = options?.bypassCache
        ? `${relativePath}${relativePath.includes('?') ? '&' : '?'}_perf=${Date.now()}`
        : relativePath;

    const absUrl = typeof window !== 'undefined' ? new URL(url, window.location.href).href : url;
    const t0 = performance.now();
    const res = await fetch(url, {
        credentials: 'same-origin',
        cache: options?.bypassCache ? 'no-store' : 'default',
    });
    if (!res.ok) {
        const msg = await parseErrorMessage(res);
        throw new MobileApiError(res.status === 401 ? 'auth' : 'other', res.status, msg || `HTTP ${res.status}`);
    }
    const text = await res.text();
    const t1 = performance.now();
    const data = JSON.parse(text) as T;
    const t2 = performance.now();

    const rawBytes = new TextEncoder().encode(text).byteLength;
    let transferBytes: number | null = null;
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByName === 'function') {
        const entries = performance.getEntriesByName(absUrl, 'resource') as PerformanceResourceTiming[];
        const latest = entries[entries.length - 1];
        if (latest && typeof latest.encodedBodySize === 'number' && latest.encodedBodySize > 0) {
            transferBytes = latest.encodedBodySize;
        } else if (latest && typeof latest.transferSize === 'number' && latest.transferSize > 0) {
            transferBytes = latest.transferSize;
        }
    }

    return {
        data,
        status: res.status,
        networkMs: Math.max(0, t1 - t0),
        parseMs: Math.max(0, t2 - t1),
        totalMs: Math.max(0, t2 - t0),
        rawBytes,
        transferBytes,
        contentEncoding: res.headers.get('content-encoding'),
        etag: res.headers.get('etag'),
    };
}

/** 根据浏览器 UA 生成可读的默认设备名 */
export function guessDeviceName(): string {
    if (typeof navigator === 'undefined') return '手机';
    const ua = navigator.userAgent || '';
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/HarmonyOS/i.test(ua)) return '华为手机';
    if (/MicroMessenger/i.test(ua)) return '微信内置浏览器';
    if (/Android/i.test(ua)) return 'Android 手机';
    if (/Windows NT/i.test(ua)) return 'Windows 浏览器';
    if (/Macintosh/i.test(ua)) return 'Mac 浏览器';
    if (/Linux|CrOS/i.test(ua)) return 'Linux 浏览器';
    return '移动设备';
}
