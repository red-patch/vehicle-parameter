/**
 * 移动端本机存储持久化与空间健康检测：
 * - 主动向浏览器申请 `navigator.storage.persist()`，降低系统低空间自动驱逐风险；
 * - 识别 iOS 主屏幕独立 PWA（豁免 Safari 7 天清理策略）与普通标签页；
 * - 提供可读配额与已用空间快照，供「设置与离线」透明展示。
 */

export interface StorageHealthSnapshot {
    supported: boolean;
    persisted: boolean | null;
    usageBytes: number | null;
    quotaBytes: number | null;
    usagePct: number | null;
    isStandalonePwa: boolean;
    origin: string;
}

export function detectStandalonePwa(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        if (window.matchMedia?.('(display-mode: standalone)').matches) {
            return true;
        }
    } catch {
        // 忽略
    }
    const nav = typeof navigator !== 'undefined' ? (navigator as { standalone?: boolean }) : null;
    return nav?.standalone === true;
}

export function formatStorageBytes(bytes: number | null): string {
    if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * 静默申请持久化存储（幂等，若已授权则直接返回 true；不支持或受限则静默返回 false）。
 */
export async function requestPersistentStorageOnce(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.storage) return false;
    try {
        if (typeof navigator.storage.persisted === 'function') {
            const already = await navigator.storage.persisted();
            if (already) return true;
        }
        if (typeof navigator.storage.persist === 'function') {
            return await navigator.storage.persist();
        }
    } catch {
        // 忽略
    }
    return false;
}

/**
 * 采集当前浏览器 Origin 下的存储健康状态（持久化、已用/配额、是否主屏幕独立运行）。
 */
export async function inspectStorageHealth(): Promise<StorageHealthSnapshot> {
    const isStandalonePwa = detectStandalonePwa();
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;

    if (!storage) {
        return {
            supported: false,
            persisted: null,
            usageBytes: null,
            quotaBytes: null,
            usagePct: null,
            isStandalonePwa,
            origin,
        };
    }

    let persisted: boolean | null = null;
    let usageBytes: number | null = null;
    let quotaBytes: number | null = null;

    await Promise.all([
        (async () => {
            if (typeof storage.persisted === 'function') {
                try {
                    persisted = await storage.persisted();
                } catch {
                    persisted = null;
                }
            }
        })(),
        (async () => {
            if (typeof storage.estimate === 'function') {
                try {
                    const est = await storage.estimate();
                    usageBytes = typeof est.usage === 'number' && Number.isFinite(est.usage) ? est.usage : null;
                    quotaBytes = typeof est.quota === 'number' && Number.isFinite(est.quota) ? est.quota : null;
                } catch {
                    usageBytes = null;
                    quotaBytes = null;
                }
            }
        })(),
    ]);

    const usagePct =
        usageBytes !== null && quotaBytes !== null && quotaBytes > 0
            ? Math.min(100, Math.max(0, Math.round((usageBytes / quotaBytes) * 100)))
            : null;

    return {
        supported: true,
        persisted,
        usageBytes,
        quotaBytes,
        usagePct,
        isStandalonePwa,
        origin,
    };
}
