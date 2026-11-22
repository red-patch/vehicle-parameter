import React from 'react';
import { getTopmostOverlay } from '../../../utils/hotkeyScope';

const isTauri = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * ⌘S = 保存当前视图 的原生通道（设计：macOS 系统保留键由菜单消费再转发）。
 *
 * 仅在资产池可见且无顶层弹层时响应：在数据体检 / 法规标准等页面按 ⌘S 时，
 * 不应从隐藏的资产池里弹出「保存视图」弹窗。
 */
export function useSaveViewMenuEvent(onSaveView: () => void, enabled = true): void {
    const enabledRef = React.useRef(enabled);
    const handlerRef = React.useRef(onSaveView);
    React.useEffect(() => {
        enabledRef.current = enabled;
        handlerRef.current = onSaveView;
    });

    React.useEffect(() => {
        if (!isTauri()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;
        import('@tauri-apps/api/event')
            .then(({ listen }) => listen('save-view', () => {
                if (!enabledRef.current || getTopmostOverlay()) return;
                handlerRef.current();
            }))
            .then(fn => {
                if (disposed) fn();
                else unlisten = fn;
            })
            .catch(() => { /* 非 Tauri 或无事件权限：静默降级 */ });
        return () => {
            disposed = true;
            unlisten?.();
        };
    }, []);
}
