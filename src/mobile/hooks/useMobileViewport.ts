import { useEffect, useState } from 'react';

export type ViewportTier = 'compact' | 'medium' | 'expanded';
export type LayoutOverride = 'auto' | 'single' | 'split';
export type RailOverride = 'auto' | 'on' | 'off';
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

export interface MobileViewportMetrics extends MobileViewportState {
    hasRail: boolean;
}

/**
 * 纯函数：按扣除右侧导航后的内容宽度与用户手动覆盖偏好解析布局档位。
 * - compact: < 640px（iPhone Duo 外屏竖向 382×580 / 并排 385×571 / 外屏横向 594×368）
 * - medium: 640–899px（内屏竖向 669，横向 951 减去导航 96）
 * - expanded: >= 900px（大屏 / iPad / 1280×900 展开内屏）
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

export interface MobileRailInput {
    width: number;
    height: number;
    userAgent: string;
    hasCoarsePointer: boolean;
    isStandalone: boolean;
    railOverride?: RailOverride;
}

/**
 * 计算 iPhone Duo 内屏横屏右侧保留区宽度（px）：
 * - off：始终 0
 * - on：横屏且空间足够时强制保留
 * - auto：识别 iPhone 横屏内屏、紧凑触控横屏，或宽高比处于折叠内屏区间（1.38–1.75）的触控 / 独立 PWA 设备，
 *         排除显式 iPad、4:3 平板（1024×768 = 1.33）及普通鼠标桌面窗口。
 */
export function computeMobileRailWidth(input: MobileRailInput): number {
    const mode = input.railOverride ?? 'auto';
    if (mode === 'off') return 0;
    const { width: w, height: h } = input;
    const clampedRail = Math.max(96, Math.min(128, Math.ceil(w * 0.095)));
    if (mode === 'on') {
        return w > h && w >= 600 && h >= 420 ? clampedRail : 0;
    }
    if (w <= h || w < 720 || h < 480) return 0;
    const ua = input.userAgent || '';
    if (/\biPad\b/i.test(ua)) return 0;
    const aspect = w / h;
    const isPhone = /\biPhone\b/i.test(ua);
    const isCompactTouch = w <= 1000 && h <= 700 && input.hasCoarsePointer;
    const isDuoAspectTouch =
        (input.hasCoarsePointer || input.isStandalone) &&
        w <= 1440 &&
        h <= 1024 &&
        aspect >= 1.38 &&
        aspect <= 1.75;
    return isPhone || isCompactTouch || isDuoAspectTouch ? clampedRail : 0;
}

function railWidth(railOverride: RailOverride = 'auto'): number {
    if (typeof window === 'undefined') return 0;
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const isStandalone = Boolean(
        (nav as { standalone?: boolean } | undefined)?.standalone ||
            window.matchMedia?.('(display-mode: standalone)').matches,
    );
    return computeMobileRailWidth({
        width: window.innerWidth,
        height: window.innerHeight,
        userAgent: nav?.userAgent || '',
        hasCoarsePointer: Boolean(window.matchMedia?.('(pointer: coarse)').matches),
        isStandalone,
        railOverride,
    });
}

function readViewportMetrics(railOverride: RailOverride = 'auto'): { width: number; hasRail: boolean } {
    if (typeof window === 'undefined') return { width: 390, hasRail: false };
    const rail = railWidth(railOverride);
    return { width: window.innerWidth - rail, hasRail: rail > 0 };
}

const NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
]);

/** 判断当前聚焦元素是否真的会唤起软键盘（排除 Antd Select 的 readOnly 搜索框、单选/复选/滑块等） */
export function isKeyboardTextEntry(el: Element | null): boolean {
    if (!el) return false;
    if (el.tagName === 'INPUT') {
        const input = el as HTMLInputElement;
        if (input.readOnly || input.disabled) return false;
        if (input.getAttribute('inputmode') === 'none') return false;
        const type = (input.getAttribute('type') || 'text').toLowerCase();
        return !NON_TEXT_INPUT_TYPES.has(type);
    }
    if (el.tagName === 'TEXTAREA') {
        const ta = el as HTMLTextAreaElement;
        return !ta.readOnly && !ta.disabled;
    }
    return el.matches('[contenteditable="true"]');
}

export function useMobileViewport(
    override: LayoutOverride = 'auto',
    enabled = true,
    railOverride: RailOverride = 'auto',
): MobileViewportMetrics {
    const [metrics, setMetrics] = useState<{ width: number; hasRail: boolean }>(() =>
        enabled
            ? readViewportMetrics(railOverride)
            : { width: typeof window === 'undefined' ? 1280 : window.innerWidth, hasRail: false },
    );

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
        let wasKeyboardShrunk = false;
        let keyboardClosedWhileFocused = false;

        const recover = (forceScrollReset = false) => {
            if (document.hidden) return;
            const isPinchZoomed = Boolean(viewport && viewport.scale > 1.05);
            // 无论缩放比例如何，始终更新右侧保留区与可用宽度，避免 scale < 1 时卡在 compact
            const rail = railWidth(railOverride);
            root.toggleAttribute('data-mobile-rail', rail > 0);
            root.style.setProperty('--mobile-rail', rail + 'px');
            setMetrics({ width: window.innerWidth - rail, hasRail: rail > 0 });

            // 双指放大期间不动高度和滚动偏移，避免重排与跳动
            if (isPinchZoomed) return;
            const height = viewport?.height || window.innerHeight;
            if (height > 0) root.style.setProperty('--mobile-height', height + 'px');

            const hasTextFocus = isKeyboardTextEntry(document.activeElement);
            if (!hasTextFocus) {
                wasKeyboardShrunk = false;
                keyboardClosedWhileFocused = false;
            } else if (viewport && window.innerHeight > 0) {
                if (viewport.height < window.innerHeight - 80) {
                    wasKeyboardShrunk = true;
                    keyboardClosedWhileFocused = false;
                } else if (wasKeyboardShrunk && viewport.height >= window.innerHeight - 40) {
                    // 折叠内屏 / iPad 系统「收起键盘」键关闭软键盘但未 blur 输入框：放行归位
                    wasKeyboardShrunk = false;
                    keyboardClosedWhileFocused = true;
                }
            }

            // 只校正文档偏移（含 iOS overflow:hidden 下 visualViewport.offsetTop / 原生 WKScrollView 偏移残留），保留内部滚动位置及软键盘输入期间的滚动。
            const appEl = document.querySelector<HTMLElement>('.m-app[data-space]');
            if (!appEl) return;
            if (hasTextFocus && !keyboardClosedWhileFocused) return;

            const page = document.scrollingElement ?? root;
            const bodyScrollTop = document.body ? document.body.scrollTop : 0;
            const vpOffsetTop =
                viewport && typeof viewport.offsetTop === 'number' ? viewport.offsetTop : 0;
            const vpPageTop =
                viewport &&
                'pageTop' in viewport &&
                typeof (viewport as { pageTop?: unknown }).pageTop === 'number'
                    ? (viewport as unknown as { pageTop: number }).pageTop
                    : 0;
            const appRectTop =
                typeof appEl.getBoundingClientRect === 'function'
                    ? appEl.getBoundingClientRect().top
                    : 0;
            const hasViewportOffset =
                window.scrollY !== 0 ||
                Math.abs(vpOffsetTop) > 0.5 ||
                Math.abs(vpPageTop) > 0.5 ||
                Math.abs(appRectTop) > 0.5;

            if (!forceScrollReset && !page.scrollTop && !bodyScrollTop && !hasViewportOffset) {
                return;
            }
            if (page.scrollTop) page.scrollTop = 0;
            if (document.body && document.body.scrollTop) document.body.scrollTop = 0;
            if (hasViewportOffset || forceScrollReset) {
                try {
                    window.scrollTo(0, 0);
                } catch {
                    // 忽略不支持 scrollTo 的测试环境
                }
            }
        };
        const onViewportChange = () => recover(false);
        // 状态栏、折叠展开弹簧动画和键盘收起有时晚于第一帧（甚至 800~1100ms 才稳定），且不再触发 resize。
        let frame = 0;
        let settledEarly = 0;
        let settled = 0;
        let settledLate = 0;
        let settledFinal = 0;
        const clearTimers = () => {
            cancelAnimationFrame(frame);
            window.clearTimeout(settledEarly);
            window.clearTimeout(settled);
            window.clearTimeout(settledLate);
            window.clearTimeout(settledFinal);
        };
        const resume = () => {
            clearTimers();
            if (document.hidden) return;
            const forceRecover = () => recover(true);
            forceRecover();
            frame = requestAnimationFrame(forceRecover);
            settledEarly = window.setTimeout(forceRecover, 120);
            settled = window.setTimeout(forceRecover, 350);
            settledLate = window.setTimeout(forceRecover, 700);
            settledFinal = window.setTimeout(forceRecover, 1200);
        };
        const onFocusOut = () => {
            wasKeyboardShrunk = false;
            keyboardClosedWhileFocused = false;
            resume();
        };
        resume();
        window.addEventListener('focus', resume);
        document.addEventListener('focusout', onFocusOut);
        window.addEventListener('scroll', onViewportChange, { passive: true });
        viewport?.addEventListener('scroll', onViewportChange, { passive: true });
        viewport?.addEventListener('resize', onViewportChange);
        window.addEventListener('pageshow', resume);
        window.addEventListener('orientationchange', resume);
        document.addEventListener('visibilitychange', resume);
        window.addEventListener('resize', onViewportChange);
        return () => {
            clearTimers();
            window.removeEventListener('focus', resume);
            document.removeEventListener('focusout', onFocusOut);
            window.removeEventListener('scroll', onViewportChange);
            viewport?.removeEventListener('scroll', onViewportChange);
            viewport?.removeEventListener('resize', onViewportChange);
            window.removeEventListener('pageshow', resume);
            window.removeEventListener('orientationchange', resume);
            document.removeEventListener('visibilitychange', resume);
            window.removeEventListener('resize', onViewportChange);
            root.removeAttribute('data-mobile-rail');
            root.style.removeProperty('--mobile-rail');
            root.style.removeProperty('--mobile-height');
        };
    }, [enabled, railOverride]);

    return {
        ...resolveViewportState(metrics.width, override),
        hasRail: enabled && metrics.hasRail,
    };
}
