import { useCallback, useEffect, useRef, useState } from 'react';

export const MOBILE_STATUS_EVENT = 'mobile-status-changed';

export interface MobileDeviceInfo {
    id: string;
    name: string;
    createdAtMs: number;
    lastSeenAtMs?: number | null;
}

/** 与 `mobile_relay.rs` 的 `RelayStatus`（serde camelCase）对应 */
export interface RelayStatus {
    configured: boolean;
    enabled: boolean;
    hasRegisterKey?: boolean;
    url: string | null;
    publicUrl: string | null;
    /** idle / connecting / connected / error / disabled */
    state: string;
    message: string | null;
}

/** 与 `mobile.rs` 的 `MobileStatus`（serde camelCase）对应 */
export interface MobileStatus {
    running: boolean;
    port: number | null;
    preferredPort: number;
    paused: boolean;
    autoStart: boolean;
    allowLabWrites?: boolean;
    deviceCount: number;
    devices: MobileDeviceInfo[];
    publicUrl: string | null;
    manualPublicUrl: string | null;
    mobileUiVersion?: string | null;
    relay: RelayStatus;
}

export interface PairingCodeInfo {
    code: string;
    expiresInSec: number;
    expiresAtMs: number;
    pairUrl: string | null;
}

export const isTauriEnv = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function formatRemainingCountdown(sec: number): string {
    const safe = Math.max(0, Math.floor(sec));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDeviceTimestamp(ms?: number | null): string {
    if (!ms) return '从未活跃';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '—';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface UseMobileStatusOptions {
    /** 仅在应用根壳启用：发现 autoStart=true 且未运行时自动拉起一次 */
    autoStartOnMount?: boolean;
}

/**
 * 订阅 Rust 侧手机查看服务与自建中继状态：
 * - 挂载时拉取一次 `mobile_server_status`
 * - 监听 `mobile-status-changed` 事件实现实时刷新（避免卡在「正在连接」）
 */
export function useMobileStatus(
    assetLibraryPath: string | null,
    options?: UseMobileStatusOptions,
) {
    const [status, setStatus] = useState<MobileStatus | null>(null);
    const [loading, setLoading] = useState(false);
    const autoStartedRef = useRef<string | null>(null);

    const refresh = useCallback(async () => {
        if (!isTauriEnv()) return null;
        setLoading(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const next = await invoke<MobileStatus>('mobile_server_status', {
                libraryPath: assetLibraryPath ?? null,
            });
            setStatus(next);
            return next;
        } catch (err) {
            console.error('读取手机服务状态失败', err);
            return null;
        } finally {
            setLoading(false);
        }
    }, [assetLibraryPath]);

    useEffect(() => {
        let cancelled = false;
        const init = async () => {
            const current = await refresh();
            if (cancelled || !current) return;
            if (
                options?.autoStartOnMount &&
                assetLibraryPath &&
                current.autoStart &&
                !current.running &&
                autoStartedRef.current !== assetLibraryPath
            ) {
                autoStartedRef.current = assetLibraryPath;
                try {
                    const { invoke } = await import('@tauri-apps/api/core');
                    await invoke<number>('start_mobile_server', { libraryPath: assetLibraryPath });
                    if (!cancelled) await refresh();
                } catch (err) {
                    autoStartedRef.current = null;
                    console.warn('自动启动手机查看服务失败', err);
                }
            }
        };
        void init();
        return () => {
            cancelled = true;
        };
    }, [refresh, assetLibraryPath, options?.autoStartOnMount]);

    useEffect(() => {
        if (!isTauriEnv()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;

        void import('@tauri-apps/api/event').then(async ({ listen }) => {
            try {
                const stop = await listen(MOBILE_STATUS_EVENT, () => {
                    if (!disposed) {
                        void refresh();
                    }
                });
                if (disposed) {
                    stop();
                } else {
                    unlisten = stop;
                }
            } catch (err) {
                console.warn('订阅手机服务状态事件失败', err);
            }
        });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [refresh]);

    return { status, loading, refresh };
}
