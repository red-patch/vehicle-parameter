declare const __MOBILE_APP_VERSION__: string | undefined;
declare const __MOBILE_BUILD_ID__: string | undefined;

export const MOBILE_APP_VERSION =
    typeof __MOBILE_APP_VERSION__ === 'string' && __MOBILE_APP_VERSION__.trim()
        ? __MOBILE_APP_VERSION__.trim()
        : 'dev';

export const MOBILE_BUILD_ID =
    typeof __MOBILE_BUILD_ID__ === 'string' && __MOBILE_BUILD_ID__.trim()
        ? __MOBILE_BUILD_ID__.trim()
        : 'dev';

export const MOBILE_VERSION_BADGE = `v${MOBILE_APP_VERSION} · ${MOBILE_BUILD_ID}`;

export interface RemoteVersionInfo {
    version: string;
    buildId: string;
    builtAtMs?: number;
}

/**
 * 纯函数：判断远端构建是否与当前本地构建不同（开发态 `'dev'` 不触发新版横幅）。
 */
export function isNewerRemoteBuild(
    localBuildId: string,
    remote: RemoteVersionInfo | null,
): boolean {
    if (!remote || !remote.buildId) return false;
    const local = localBuildId.trim();
    const target = remote.buildId.trim();
    if (!local || !target || local === 'dev' || target === 'dev') return false;
    return target !== local;
}

/**
 * 纯函数：是否显示顶部「发现新版本」横幅。
 * - 若已拿到服务端 `version.json`，以其 buildId 与本地 buildId 比对为准（避免强刷后首次 `clients.claim()` 触发的 `controllerchange` 造成假阳性死循环）；
 * - 若服务端探测暂不可用，则仅在「旧 SW 被新 SW 接管替换」时提示更新。
 */
export function shouldShowUpdateBanner(params: {
    localBuildId: string;
    remote: RemoteVersionInfo | null;
    swControlledReplacement: boolean;
}): boolean {
    if (params.remote) {
        return isNewerRemoteBuild(params.localBuildId, params.remote);
    }
    return params.swControlledReplacement;
}

/** 静默探测服务端 `./version.json`（绕过浏览器与 SW 缓存） */
export async function checkRemoteMobileVersion(): Promise<RemoteVersionInfo | null> {
    if (typeof fetch !== 'function') return null;
    try {
        const res = await fetch(`./version.json?_v=${Date.now()}`, {
            cache: 'no-store',
            credentials: 'same-origin',
        });
        if (!res.ok) return null;
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('json')) return null;
        const data = (await res.json()) as Partial<RemoteVersionInfo>;
        if (typeof data.version !== 'string' || typeof data.buildId !== 'string') {
            return null;
        }
        return {
            version: data.version,
            buildId: data.buildId,
            builtAtMs: typeof data.builtAtMs === 'number' ? data.builtAtMs : undefined,
        };
    } catch {
        return null;
    }
}

/**
 * 安全强制更新移动端外壳：
 * 1. 注销旧 Service Worker；
 * 2. 仅清理 `vpw-mobile-shell-*` 壳缓存（绝不碰调研 IndexedDB、收藏、对比队列、离线快照与实验室缓存）；
 * 3. 重载页面拉取最新构建。
 */
export async function forceRefreshMobileApp(): Promise<void> {
    try {
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        }
    } catch {
        // 忽略
    }
    try {
        if (typeof window !== 'undefined' && typeof window.caches !== 'undefined') {
            const keys = await window.caches.keys();
            await Promise.all(
                keys
                    .filter((k) => k.startsWith('vpw-mobile-shell-'))
                    .map((k) => window.caches.delete(k)),
            );
        }
    } catch {
        // 忽略
    }
    if (typeof window !== 'undefined') {
        window.location.reload();
    }
}
