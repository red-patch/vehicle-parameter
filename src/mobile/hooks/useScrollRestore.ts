import { useEffect, useRef } from 'react';
import { getScrollAnchor, setScrollAnchor } from '../sessionContinuity';

const KNOWN_SCROLL_CLASS_RE =
    /\b(m-pane-scroll|m-lookup-pane-scroll|m-split-detail|m-compare-wrap|d-master-scroll|d-detail-scroll|d-table-wrap)\b/;

/**
 * 解析目标节点实际承载纵向滚动的容器元素：
 * - 若自身为已知滚动容器或 computed overflowY 可滚动，则直接返回自身；
 * - 否则向上寻找最近的分栏/面板滚动容器（如窄屏详情外层 .m-lookup-pane-scroll 或分栏 .m-split-detail）。
 */
export function resolveScrollElement(el: HTMLElement | null): HTMLElement | null {
    if (!el) return null;
    if (KNOWN_SCROLL_CLASS_RE.test(el.className)) {
        return el;
    }
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const overflowY = window.getComputedStyle(el).overflowY;
        if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
            return el;
        }
    }
    return el.closest<HTMLElement>('.m-split-detail, .m-lookup-pane-scroll, .m-pane-scroll') ?? el;
}

export interface UseScrollRestoreOptions {
    ready: boolean;
    active?: boolean;
}

/**
 * 为独立滚动容器提供 iOS PWA 后台重启后的滚动锚点恢复与记录能力。
 * - 在 ready === false 或 active === false（加载中 / display: none 保活隐藏）时绝不覆写已存位置；
 * - 若内容尚未撑高（scrollHeight <= clientHeight），仅在下一帧重试一次；
 * - 一旦用户开始触控/滚轮/点击，立即取消挂起的恢复重试，绝不与用户争抢滚动权。
 */
export function useScrollRestore<T extends HTMLElement = HTMLElement>(
    anchorKey: string | null,
    options: UseScrollRestoreOptions,
): React.RefObject<T | null> {
    const { ready, active = true } = options;
    const ref = useRef<T | null>(null);
    const restoredKeyRef = useRef<string | null>(null);

    useEffect(() => {
        if (!anchorKey || !ready || !active) return;
        const scrollEl = resolveScrollElement(ref.current);
        if (!scrollEl) return;

        let cancelled = false;
        let raf1 = 0;
        let raf2 = 0;

        const cancelPending = () => {
            cancelled = true;
            if (raf1) {
                cancelAnimationFrame(raf1);
                raf1 = 0;
            }
            if (raf2) {
                cancelAnimationFrame(raf2);
                raf2 = 0;
            }
            restoredKeyRef.current = anchorKey;
        };

        const target = getScrollAnchor(anchorKey);
        if (target <= 0) {
            restoredKeyRef.current = anchorKey;
        } else {
            restoredKeyRef.current = null;
            const applyRestore = (allowRetry: boolean) => {
                if (cancelled) return;
                if (allowRetry && scrollEl.scrollHeight <= scrollEl.clientHeight) {
                    raf2 = requestAnimationFrame(() => applyRestore(false));
                    return;
                }
                scrollEl.scrollTop = target;
                restoredKeyRef.current = anchorKey;
            };
            raf1 = requestAnimationFrame(() => applyRestore(true));
        }

        const onScroll = () => {
            if (restoredKeyRef.current !== anchorKey) return;
            setScrollAnchor(anchorKey, scrollEl.scrollTop);
        };

        scrollEl.addEventListener('scroll', onScroll, { passive: true });
        scrollEl.addEventListener('pointerdown', cancelPending, { passive: true, once: true });
        scrollEl.addEventListener('touchstart', cancelPending, { passive: true, once: true });
        scrollEl.addEventListener('wheel', cancelPending, { passive: true, once: true });

        return () => {
            cancelled = true;
            if (raf1) cancelAnimationFrame(raf1);
            if (raf2) cancelAnimationFrame(raf2);
            scrollEl.removeEventListener('scroll', onScroll);
            scrollEl.removeEventListener('pointerdown', cancelPending);
            scrollEl.removeEventListener('touchstart', cancelPending);
            scrollEl.removeEventListener('wheel', cancelPending);
        };
    }, [anchorKey, ready, active]);

    return ref;
}
