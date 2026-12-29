import { useEffect, useState } from 'react';

export type ViewportTier = 'compact' | 'medium' | 'expanded';
export type LayoutOverride = 'auto' | 'single' | 'split';
export type ShellModePreference = 'auto' | 'desktop' | 'mobile';
export type ResolvedShellMode = 'desktop' | 'mobile';

export const MEDIUM_MIN_WIDTH = 640;
export const EXPANDED_MIN_WIDTH = 900;
export const DESKTOP_SHELL_MIN_WIDTH = 1024;

export interface ShellEnvInput {
    width: number;
    userAgent: string;
    hasFinePointer: boolean;
    maxTouchPoints: number;
}

const MOBILE_UA_RE = /iPhone|iPod|iPad|Android|Mobile|HarmonyOS|Windows Phone|MicroMessenger/i;
const DESKTOP_UA_RE = /Windows NT|Macintosh|X11|Linux|CrOS/i;

/** 判断运行环境是否为桌面浏览器（排除手机、平板、微信及伪装成 Mac 的 iPadOS 触控屏） */
export function isDesktopBrowserEnv(env: Omit<ShellEnvInput, 'width'>): boolean {
    const ua = env.userAgent || '';
    if (MOBILE_UA_RE.test(ua)) return false;
    if (/Macintosh/i.test(ua) && env.maxTouchPoints > 1 && !env.hasFinePointer) return false;
    if (DESKTOP_UA_RE.test(ua)) return true;
    return env.hasFinePointer && env.maxTouchPoints === 0;
}

/** 从 URL 查询参数 `?view=desktop|mobile` 读取临时壳模式覆盖 */
export function readQueryShellMode(search?: string): ResolvedShellMode | null {
    const rawSearch = search ?? (typeof window !== 'undefined' ? window.location.search : '');
    if (!rawSearch) return null;
    try {
        const view = new URLSearchParams(rawSearch).get('view')?.trim().toLowerCase();
        if (view === 'desktop' || view === 'mobile') return view;
        return null;
    } catch {
        return null;
    }
}

/**
 * 解析最终壳模式：
 * 优先级：URL `?view=` > 用户手动偏好 > 自动判断（桌面浏览器 + 视口 >= 1024px）。
 */
export function resolveShellMode(
    input: ShellEnvInput & { pref?: ShellModePreference; queryOverride?: ResolvedShellMode | null },
): ResolvedShellMode {
    if (input.queryOverride === 'desktop' || input.queryOverride === 'mobile') {
        return input.queryOverride;
    }
    if (input.pref === 'desktop') return 'desktop';
    if (input.pref === 'mobile') return 'mobile';
    return input.width >= DESKTOP_SHELL_MIN_WIDTH && isDesktopBrowserEnv(input)
        ? 'desktop'
        : 'mobile';
}

function readShellEnvSnapshot(): ShellEnvInput & { queryOverride: ResolvedShellMode | null } {
    if (typeof window === 'undefined') {
        return {
            width: 390,
            userAgent: '',
            hasFinePointer: false,
            maxTouchPoints: 0,
            queryOverride: null,
        };
    }
    return {
        width: window.innerWidth,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
        hasFinePointer:
            typeof window.matchMedia === 'function'
                ? window.matchMedia('(pointer: fine)').matches
                : false,
        maxTouchPoints:
            typeof navigator !== 'undefined' ? Number(navigator.maxTouchPoints) || 0 : 0,
        queryOverride: readQueryShellMode(),
    };
}

export function useShellMode(pref: ShellModePreference = 'auto'): ResolvedShellMode {
    const [env, setEnv] = useState(() => readShellEnvSnapshot());

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const update = () => setEnv(readShellEnvSnapshot());
        update();
        window.addEventListener('resize', update);
        window.addEventListener('orientationchange', update);
        window.addEventListener('popstate', update);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('orientationchange', update);
            window.removeEventListener('popstate', update);
        };
    }, []);

    return resolveShellMode({ ...env, pref });
}

export interface MobileViewportState {
    tier: ViewportTier;
    isCompact: boolean;
    isSplit: boolean;
    isExpanded: boolean;
}

/**
 * 纯函数：按扣除右侧导航后的内容宽度与用户手动覆盖偏好解析布局档位。
 * - compact: < 640px（iPhone Duo 外屏竖向 382×580 / 并排 385×571 / 外屏横向 594×368）
 * - medium: 640–899px（内屏竖向 669，横向 951 减去导航 96）
 * - expanded: >= 900px（大屏 / iPad）
 */
export function resolveViewportState(
    width: number,
    override: LayoutOverride = 'auto',
): MobileViewportState {
    const tier: ViewportTier =
        width < MEDIUM_MIN_WIDTH
            ? 'compact'
            : width < EXPANDED_MIN_WIDTH
                ? 'medium'
                : 'expanded';

    const isSplit =
        override === 'split'
            ? true
            : override === 'single'
                ? false
                : tier !== 'compact';

    const isExpanded = override === 'single' ? false : tier === 'expanded';

    return {
        tier,
        isCompact: !isSplit,
        isSplit,
        isExpanded,
    };
}

// 内屏横向才留导航列。普通手机横屏较矮，平板和桌面沿用原布局。
function railWidth() {
    const { innerWidth: w, innerHeight: h } = window;
    if (w <= h || w < 760 || h < 500) return 0;
    const phone = /iPhone/.test(navigator.userAgent);
    const compactTouch = w <= 1000 && h <= 700 && window.matchMedia?.('(pointer: coarse)').matches;
    return phone || compactTouch ? Math.max(96, Math.ceil(w * 0.09)) : 0;
}

function readViewportWidth() {
    return typeof window === 'undefined' ? 390 : window.innerWidth - railWidth();
}

export function useMobileViewport(
    override: LayoutOverride = 'auto',
    enabled = true,
): MobileViewportState {
    const [width, setWidth] = useState<number>(() => (enabled ? readViewportWidth() : (typeof window === 'undefined' ? 1280 : window.innerWidth)));

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const root = document.documentElement;

        if (!enabled) {
            root.removeAttribute('data-mobile-rail');
            root.style.removeProperty('--mobile-rail');
            root.style.removeProperty('--mobile-height');
            return;
        }

        const viewport = window.visualViewport;
        const recover = () => {
            if (document.hidden || (viewport && viewport.scale !== 1)) return;
            const rail = railWidth();
            root.toggleAttribute('data-mobile-rail', rail > 0);
            root.style.setProperty('--mobile-rail', rail + 'px');
            setWidth(window.innerWidth - rail);
            const height = viewport?.height || window.innerHeight;
            if (height > 0) root.style.setProperty('--mobile-height', height + 'px');

            // 只校正文档偏移，保留素材列表等内部滚动位置及键盘聚焦时的滚动。
            const page = document.scrollingElement ?? root;
            if (!page.scrollTop || !document.querySelector('.m-app[data-space]')) return;
            if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return;
            page.scrollTop = 0;
        };
        // 状态栏和键盘收起有时晚于第一帧，且不再触发 resize。
        let frame = 0;
        let settled = 0;
        const resume = () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(settled);
            if (document.hidden) return;
            recover();
            frame = requestAnimationFrame(recover);
            settled = window.setTimeout(recover, 350);
        };
        resume();
        window.addEventListener('focus', resume);
        document.addEventListener('focusout', resume);
        window.addEventListener('scroll', recover, { passive: true });
        viewport?.addEventListener('scroll', recover, { passive: true });
        viewport?.addEventListener('resize', recover);
        window.addEventListener('pageshow', resume);
        window.addEventListener('orientationchange', resume);
        document.addEventListener('visibilitychange', resume);
        window.addEventListener('resize', recover);
        return () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(settled);
            window.removeEventListener('focus', resume);
            document.removeEventListener('focusout', resume);
            window.removeEventListener('scroll', recover);
            viewport?.removeEventListener('scroll', recover);
            viewport?.removeEventListener('resize', recover);
            window.removeEventListener('pageshow', resume);
            window.removeEventListener('orientationchange', resume);
            document.removeEventListener('visibilitychange', resume);
            window.removeEventListener('resize', recover);
            root.removeAttribute('data-mobile-rail');
            root.style.removeProperty('--mobile-rail');
            root.style.removeProperty('--mobile-height');
        };
    }, [enabled]);

    return resolveViewportState(width, override);
}
