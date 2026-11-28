import { useEffect, useState } from 'react';

/**
 * 延迟卸载：打开时同步挂载，关闭后等待退场动画结束再卸载；
 * 退场期间若重新打开，自动取消卸载并无缝折返。
 */
export function useDelayedUnmount(open: boolean, delayMs = 180): boolean {
    const [mounted, setMounted] = useState(open);

    if (open && !mounted) {
        setMounted(true);
    }

    useEffect(() => {
        if (open || !mounted) return;
        const timer = window.setTimeout(() => setMounted(false), delayMs);
        return () => window.clearTimeout(timer);
    }, [open, mounted, delayMs]);

    return open || mounted;
}
