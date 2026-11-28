import { useState } from 'react';

/**
 * 仅在值于首次挂载后实际变化时递增序号（用于数字变化后的轻量跳动动画，首屏不触发）。
 */
export function useValueChanged<T>(value: T): number {
    const [state, setState] = useState<{ prev: T; bump: number }>(() => ({
        prev: value,
        bump: 0,
    }));

    if (!Object.is(state.prev, value)) {
        const nextBump = state.bump + 1;
        setState({ prev: value, bump: nextBump });
        return nextBump;
    }

    return state.bump;
}
