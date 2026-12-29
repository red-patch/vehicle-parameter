import { useEffect, useState } from 'react';
import { APP_BUILD_ID } from '../constants/app';

/**
 * 读取桌面端构建号（`MMDD-HHmm`）：
 * - 生产构建直接使用 Vite `define` 注入的 `__APP_BUILD_ID__`；
 * - 开发态（`tauri dev` / `vite`）同时订阅 HMR 自定义事件并拉取 `/__vpw_dev_build_id`，
 *   只要 `src/` 代码变动就会实时更新构建号，无需重启 dev server。
 */
export function useDesktopBuildId(): string {
    const [buildId, setBuildId] = useState<string>(APP_BUILD_ID);

    useEffect(() => {
        if (!import.meta.env.DEV || import.meta.env.MODE === 'test' || typeof window === 'undefined') {
            return;
        }
        let alive = true;

        if (typeof fetch === 'function') {
            void fetch('/__vpw_dev_build_id', { cache: 'no-store' })
                .then(async (res) => {
                    if (!res.ok) return;
                    const ct = res.headers.get('content-type') ?? '';
                    if (!ct.includes('json')) return;
                    const data = (await res.json()) as { buildId?: unknown };
                    if (alive && typeof data.buildId === 'string' && data.buildId.trim()) {
                        setBuildId(data.buildId.trim());
                    }
                })
                .catch(() => {
                    // 非 dev 服务或单测环境静默忽略
                });
        }

        const hot = import.meta.hot;
        const onBuildIdUpdate = (payload?: { buildId?: unknown }) => {
            if (alive && payload && typeof payload.buildId === 'string' && payload.buildId.trim()) {
                setBuildId(payload.buildId.trim());
            }
        };
        hot?.on?.('vpw:desktop-build-id', onBuildIdUpdate);

        return () => {
            alive = false;
            hot?.off?.('vpw:desktop-build-id', onBuildIdUpdate);
        };
    }, []);

    return buildId;
}
