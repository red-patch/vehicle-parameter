import type {
    MobileAssetDetail,
    MobileAssetMetaMap,
    MobileAssetSummary,
    MobileDeviceSession,
    MobileTagsPayload,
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

/** 根据浏览器 UA 生成可读的默认设备名 */
export function guessDeviceName(): string {
    if (typeof navigator === 'undefined') return '手机';
    const ua = navigator.userAgent || '';
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/HarmonyOS/i.test(ua)) return '华为手机';
    if (/MicroMessenger/i.test(ua)) return '微信内置浏览器';
    if (/Android/i.test(ua)) return 'Android 手机';
    if (/Macintosh/i.test(ua)) return 'Mac 浏览器';
    return '移动设备';
}
