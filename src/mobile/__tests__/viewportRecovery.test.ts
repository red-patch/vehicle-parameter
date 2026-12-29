import { expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useMobileViewport } from '../hooks/useMobileViewport';

it('重新进入和旋转后按可视高度布局，双指缩放不触发重排', () => {
    const viewport = Object.assign(new EventTarget(), { height: 585, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    const height = () => document.documentElement.style.getPropertyValue('--mobile-height');
    const { unmount } = renderHook(() => useMobileViewport());
    try {
        viewport.height = 530;
        window.dispatchEvent(new Event('pageshow'));
        expect(height()).toBe('530px');
        viewport.height = 867;
        viewport.dispatchEvent(new Event('resize'));
        expect(height()).toBe('867px');
        viewport.scale = 2;
        viewport.height = 400;
        viewport.dispatchEvent(new Event('resize'));
        expect(height()).toBe('867px');
    } finally {
        unmount();
        vi.unstubAllGlobals();
    }
    expect(height()).toBe('');
});

it('恢复时清除根页面回弹偏移，保留素材滚动位置，并补读延迟变化的高度', () => {
    vi.useFakeTimers();
    const viewport = Object.assign(new EventTarget(), { height: 585, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    const app = document.createElement('div');
    app.className = 'm-app';
    app.dataset.space = 'survey';
    document.body.append(app);
    app.scrollTop = 435;
    const root = document.documentElement;
    const { unmount } = renderHook(() => useMobileViewport());
    try {
        root.scrollTop = -96;
        window.dispatchEvent(new Event('pageshow'));
        expect(root.scrollTop).toBe(0);
        vi.advanceTimersByTime(80);
        viewport.height = 788;
        root.scrollTop = -48;
        vi.advanceTimersByTime(500);
        expect(root.scrollTop).toBe(0);
        expect(root.style.getPropertyValue('--mobile-height')).toBe('788px');
        expect(app.scrollTop).toBe(435);
        viewport.scale = 2;
        root.scrollTop = 120;
        window.dispatchEvent(new Event('focus'));
        expect(root.scrollTop).toBe(120);
    } finally {
        unmount();
        root.scrollTop = 0;
        app.remove();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    }
});

it('恢复结束后再发生页面偏移也能归位，输入期间不干预', () => {
    const app = document.createElement('div');
    app.className = 'm-app';
    app.dataset.space = 'labs';
    const input = document.createElement('input');
    app.append(input);
    document.body.append(app);
    const page = document.scrollingElement ?? document.documentElement;
    const { unmount } = renderHook(() => useMobileViewport());
    try {
        input.focus();
        page.scrollTop = 96;
        window.dispatchEvent(new Event('scroll'));
        expect(page.scrollTop).toBe(96);
        input.blur();
        page.scrollTop = -96;
        window.dispatchEvent(new Event('scroll'));
        expect(page.scrollTop).toBe(0);
    } finally {
        unmount();
        page.scrollTop = 0;
        app.remove();
    }
});

it('内屏横向按扣除右侧导航后的宽度分档，旋转后释放导航宽度', () => {
    vi.stubGlobal('innerWidth', 951);
    vi.stubGlobal('innerHeight', 585);
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('pointer: coarse') || query.includes('min-width'),
    }));
    const { result, unmount } = renderHook(() => useMobileViewport());
    try {
        expect(result.current.tier).toBe('medium');
        expect(document.documentElement.style.getPropertyValue('--mobile-rail')).toBe('96px');
        vi.stubGlobal('innerWidth', 669);
        vi.stubGlobal('innerHeight', 867);
        window.dispatchEvent(new Event('orientationchange'));
        expect(document.documentElement.style.getPropertyValue('--mobile-rail')).toBe('0px');
    } finally {
        unmount();
        vi.unstubAllGlobals();
    }
});

it.each([[844, 390], [1024, 768], [951, 585]])('普通手机、平板或鼠标窗口 %i × %i 不占用导航列', (width, height) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    vi.stubGlobal('matchMedia', () => ({ matches: width !== 951 }));
    const { unmount } = renderHook(() => useMobileViewport());
    try {
        expect(document.documentElement.hasAttribute('data-mobile-rail')).toBe(false);
    } finally {
        unmount();
        vi.unstubAllGlobals();
    }
});
