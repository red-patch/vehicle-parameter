import { useEffect, useRef } from 'react';
import { getTopmostOverlay } from '../../../utils/hotkeyScope';

/**
 * 资产池快捷键（设计文档 2026-10-13-asset-pool-fluid-iter-design §3.6）。
 *
 * 作用域守卫：
 * - 仅在资产面板可见时生效（enabled=false 时不绑定，由调用方按 activeTab + moduleActive 传入）；
 * - 存在打开的弹窗 / 抽屉时一律放行（避免在设置、批量编辑等弹层后方穿透操作卡片）；
 * - 输入框 / 文本域 / contentEditable 聚焦时一律不拦截（唯一例外 Esc，用于退出焦点）；
 * - 原生可激活控件（button / a / checkbox / switch）聚焦时不拦截 Enter / Space；
 * - handlers 经 ref 读取，监听只在 enabled 切换时注册一次，不随每次渲染反复解绑重绑。
 */
export interface AssetPoolHotkeyHandlers {
    onToggleSidebar: () => void;
    onMoveFocus: (delta: { dx: number; dy: number }) => void;
    onOpenInspector: () => void;
    onToggleActive: () => void;
    onEnterBatch: () => void;
    onToggleCart: () => void;
    onGoCompare: () => void;
    onRefresh: () => void;
    onShowCheatsheet: () => void;
    onEscape: () => void;
    /** ⌘⇧S：保存当前视图 */
    onSaveView: () => void;
    /** ⌘1/2/3：切换到第 N 个视图（index 0 起） */
    onSwitchView: (index: number) => void;
}

export interface UseAssetPoolHotkeysOptions extends AssetPoolHotkeyHandlers {
    /** 面板是否可见（PoolPane 未挂载/隐藏时传 false → 不绑定） */
    enabled: boolean;
}

/** 焦点是否在可编辑元素内 */
const isEditableTarget = (target: EventTarget | null): boolean => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
};

/** 焦点是否在原生可激活交互控件内（按 Enter/Space 应触发控件本身而非劫持卡片） */
const isInteractiveControlTarget = (target: EventTarget | null): boolean => {
    const el = target instanceof Element ? target : null;
    if (!el) return false;
    return el.closest('button, a[href], [role="button"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"]') !== null;
};

export function useAssetPoolHotkeys(opts: UseAssetPoolHotkeysOptions): void {
    const { enabled } = opts;
    const handlersRef = useRef<AssetPoolHotkeyHandlers>(opts);
    useEffect(() => {
        handlersRef.current = opts;
    });

    useEffect(() => {
        if (!enabled) return;

        const handler = (e: KeyboardEvent) => {
            // 有可见弹窗/抽屉时，资产池背景快捷键不穿透
            if (getTopmostOverlay()) return;

            const h = handlersRef.current;
            const mod = e.metaKey || e.ctrlKey;
            const editable = isEditableTarget(e.target);

            // Esc：可编辑元素内也允许（退出搜索框/输入态），但不阻止 antd 弹层自带 Esc
            if (e.key === 'Escape') {
                if (editable) {
                    (e.target as HTMLElement).blur();
                    return;
                }
                h.onEscape();
                return;
            }

            // 其余快捷键：输入态一律不拦截（不影响弹窗保存/表单输入）
            if (editable) return;

            // ⌘S：保存当前视图 —— macOS 由原生菜单消费并转发（见 lib.rs SAVE_VIEW_MENU_ID），
            // 走事件通道；此处不再用 JS 绑 ⌘S（否则与系统"保存页面"冲突，且菜单快捷键优先）。
            // ⌘⇧S 保留 JS 绑定作为跨平台兜底（Windows 无应用菜单）。
            if (mod && e.shiftKey && (e.key === 's' || e.key === 'S')) {
                e.preventDefault();
                h.onSaveView();
                return;
            }
            // ⌘B：隐藏/显示左栏（侧栏开关惯用键）
            if (mod && !e.shiftKey && (e.key === 'b' || e.key === 'B')) {
                e.preventDefault();
                h.onToggleSidebar();
                return;
            }
            // ⌘1/2/3：切换到第 N 个视图
            if (mod && !e.shiftKey && (e.key === '1' || e.key === '2' || e.key === '3')) {
                e.preventDefault();
                h.onSwitchView(Number(e.key) - 1);
                return;
            }
            // ⌘⇧A：批量选择
            if (mod && e.shiftKey && (e.key === 'a' || e.key === 'A')) {
                e.preventDefault();
                h.onEnterBatch();
                return;
            }
            // ⌘⇧C：已选浮层开关
            if (mod && e.shiftKey && (e.key === 'c' || e.key === 'C')) {
                e.preventDefault();
                h.onToggleCart();
                return;
            }
            // ⌘R：刷新资产库
            if (mod && !e.shiftKey && (e.key === 'r' || e.key === 'R')) {
                e.preventDefault();
                h.onRefresh();
                return;
            }
            // ⌘/：快捷键速查
            if (mod && e.key === '/') {
                e.preventDefault();
                h.onShowCheatsheet();
                return;
            }
            // ⌘Enter：去对比
            if (mod && e.key === 'Enter') {
                e.preventDefault();
                h.onGoCompare();
                return;
            }
            // 方向键：网格移动焦点
            if (!mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                e.preventDefault();
                const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
                const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
                h.onMoveFocus({ dx, dy });
                return;
            }
            // Enter：打开检查器（聚焦在按钮/链接等交互控件上时不劫持）
            if (!mod && e.key === 'Enter') {
                if (isInteractiveControlTarget(e.target)) return;
                e.preventDefault();
                h.onOpenInspector();
                return;
            }
            // Space：激活/移出（聚焦在按钮/复选框等交互控件上时不劫持）
            if (!mod && e.key === ' ') {
                if (isInteractiveControlTarget(e.target)) return;
                e.preventDefault();
                h.onToggleActive();
                return;
            }
        };

        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [enabled]);
}
