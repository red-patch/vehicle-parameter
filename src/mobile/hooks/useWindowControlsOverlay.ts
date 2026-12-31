import { useEffect, useState } from 'react';

interface TitlebarAreaRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

interface NavigatorWindowControlsOverlay extends EventTarget {
    readonly visible: boolean;
    getTitlebarAreaRect(): DOMRectReadOnly;
}

type NavigatorWithWco = Navigator & {
    windowControlsOverlay?: NavigatorWindowControlsOverlay;
};

export interface WindowControlsOverlayState {
    active: boolean;
    leftInset: number;
    rightInset: number;
    height: number;
}

const INACTIVE_WCO: WindowControlsOverlayState = {
    active: false,
    leftInset: 0,
    rightInset: 0,
    height: 0,
};

/**
 * 纯函数：根据 Window Controls Overlay 的 titlebar rect 与窗口宽度计算左右避让与顶栏高度。
 * - macOS：红绿灯在左侧 → leftInset > 0
 * - Windows / Linux：最小化/最大化/关闭在右侧 → rightInset > 0
 */
export function computeWindowControlsOverlayInsets(
    visible: boolean,
    rect: TitlebarAreaRect | null | undefined,
    windowWidth: number,
): WindowControlsOverlayState {
    if (!visible || !rect || rect.width <= 0 || rect.height <= 0 || windowWidth <= 0) {
        return INACTIVE_WCO;
    }
    return {
        active: true,
        leftInset: Math.max(0, Math.round(rect.x)),
        rightInset: Math.max(0, Math.round(windowWidth - (rect.x + rect.width))),
        height: Math.max(0, Math.round(rect.y + rect.height)),
    };
}

function readWindowControlsOverlayState(): WindowControlsOverlayState {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        return INACTIVE_WCO;
    }
    const wco = (navigator as NavigatorWithWco).windowControlsOverlay;
    if (!wco || !wco.visible || typeof wco.getTitlebarAreaRect !== 'function') {
        return INACTIVE_WCO;
    }
    try {
        return computeWindowControlsOverlayInsets(
            Boolean(wco.visible),
            wco.getTitlebarAreaRect(),
            window.innerWidth,
        );
    } catch {
        return INACTIVE_WCO;
    }
}

export function useWindowControlsOverlay(enabled = true): WindowControlsOverlayState {
    const [state, setState] = useState<WindowControlsOverlayState>(() =>
        enabled ? readWindowControlsOverlayState() : INACTIVE_WCO,
    );

    useEffect(() => {
        if (!enabled || typeof window === 'undefined' || typeof navigator === 'undefined') {
            return;
        }
        const update = () => {
            setState(readWindowControlsOverlayState());
        };
        update();
        const wco = (navigator as NavigatorWithWco).windowControlsOverlay;
        wco?.addEventListener('geometrychange', update);
        window.addEventListener('resize', update);
        return () => {
            wco?.removeEventListener('geometrychange', update);
            window.removeEventListener('resize', update);
        };
    }, [enabled]);

    return enabled ? state : INACTIVE_WCO;
}
