import React from 'react';
import { useSettingsStore, type SettingsSection } from '../../store/settingsStore';

const VALID_SECTIONS: ReadonlySet<string> = new Set<SettingsSection>([
    'appearance',
    'paths',
    'mobile',
    'shortcuts',
    'data',
]);

const isTauri = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * 设置面板的键盘入口（设计文档 §3.3）。
 *
 * 两条通道并存，因为平台能力不同：
 * - **macOS**：Rust 侧 App 菜单项「设置…」带 `CmdOrCtrl+,` 加速键，`on_menu_event`
 *   发 `open-settings` 事件。走原生菜单 = 菜单栏里能看见，且 webview 无焦点也生效。
 * - **Windows**：无应用菜单栏，直接监听窗口 `keydown` 的 `Ctrl+,`。
 *
 * macOS 上仍保留 JS 监听作为兜底（菜单项若被移除仍可用），两路都只调 `open()`，
 * 重复触发只是把已开的面板再 `open` 一次，无副作用。
 */
export function useSettingsHotkey(): void {
    React.useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const isCmd = e.metaKey || e.ctrlKey;
            if (isCmd && e.key === ',') {
                e.preventDefault();
                useSettingsStore.getState().open();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    React.useEffect(() => {
        if (!isTauri()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;
        import('@tauri-apps/api/event')
            .then(({ listen }) =>
                listen<SettingsSection | null | undefined>('open-settings', (event) => {
                    const payload = event?.payload;
                    const section =
                        typeof payload === 'string' && VALID_SECTIONS.has(payload)
                            ? (payload as SettingsSection)
                            : undefined;
                    useSettingsStore.getState().open(section);
                }),
            )
            .then(fn => {
                if (disposed) fn();
                else unlisten = fn;
            })
            .catch(() => { /* 非 Tauri 或无事件权限：静默降级到键盘通道 */ });
        return () => {
            disposed = true;
            unlisten?.();
        };
    }, []);
}
