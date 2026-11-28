import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAssetPoolHotkeys } from '../useAssetPoolHotkeys';

const makeHandlers = () => ({
    onToggleSidebar: vi.fn(),
    onMoveFocus: vi.fn(),
    onOpenInspector: vi.fn(),
    onToggleActive: vi.fn(),
    onEnterBatch: vi.fn(),
    onToggleCart: vi.fn(),
    onGoCompare: vi.fn(),
    onRefresh: vi.fn(),
    onShowCheatsheet: vi.fn(),
    onEscape: vi.fn(),
    onSaveView: vi.fn(),
    onSwitchView: vi.fn(),
});

function Harness({ enabled, handlers }: { enabled: boolean; handlers: ReturnType<typeof makeHandlers> }) {
    useAssetPoolHotkeys({ enabled, ...handlers });
    return (
        <div>
            <button type="button">普通按钮</button>
        </div>
    );
}

describe('useAssetPoolHotkeys 作用域与弹层守卫', () => {
    afterEach(() => {
        cleanup();
        document.body.innerHTML = '';
        vi.restoreAllMocks();
    });

    it('enabled=false 时不响应任何资产池快捷键（切到其他页签后不劫持按键）', () => {
        const handlers = makeHandlers();
        render(<Harness enabled={false} handlers={handlers} />);

        fireEvent.keyDown(window, { key: 'ArrowDown' });
        fireEvent.keyDown(window, { key: 'b', metaKey: true });
        fireEvent.keyDown(window, { key: 'Enter' });
        fireEvent.keyDown(window, { key: ' ' });

        expect(handlers.onMoveFocus).not.toHaveBeenCalled();
        expect(handlers.onToggleSidebar).not.toHaveBeenCalled();
        expect(handlers.onOpenInspector).not.toHaveBeenCalled();
        expect(handlers.onToggleActive).not.toHaveBeenCalled();
    });

    it('存在可见弹层（Modal/Drawer）时不穿透触发后台快捷键', () => {
        const handlers = makeHandlers();
        render(<Harness enabled handlers={handlers} />);

        const overlay = document.createElement('div');
        overlay.className = 'ant-modal-wrap';
        document.body.appendChild(overlay);

        fireEvent.keyDown(window, { key: 'ArrowDown' });
        fireEvent.keyDown(window, { key: 'r', metaKey: true });
        fireEvent.keyDown(window, { key: 'Escape' });

        expect(handlers.onMoveFocus).not.toHaveBeenCalled();
        expect(handlers.onRefresh).not.toHaveBeenCalled();
        expect(handlers.onEscape).not.toHaveBeenCalled();
    });

    it('焦点在普通按钮上按 Enter/Space 不被资产池劫持', () => {
        const handlers = makeHandlers();
        const { getByRole } = render(<Harness enabled handlers={handlers} />);
        const btn = getByRole('button', { name: '普通按钮' });

        fireEvent.keyDown(btn, { key: 'Enter' });
        fireEvent.keyDown(btn, { key: ' ' });

        expect(handlers.onOpenInspector).not.toHaveBeenCalled();
        expect(handlers.onToggleActive).not.toHaveBeenCalled();
    });

    it('重渲染传入新 handler 引用时不重复解绑/重绑 window keydown 监听', () => {
        const addSpy = vi.spyOn(window, 'addEventListener');
        const h1 = makeHandlers();
        const { rerender } = render(<Harness enabled handlers={h1} />);
        const countAfterMount = addSpy.mock.calls.filter(c => c[0] === 'keydown').length;

        const h2 = makeHandlers();
        rerender(<Harness enabled handlers={h2} />);
        const countAfterRerender = addSpy.mock.calls.filter(c => c[0] === 'keydown').length;

        expect(countAfterRerender).toBe(countAfterMount);
        // 仍调用最新传入的 handler
        fireEvent.keyDown(window, { key: 'ArrowRight' });
        expect(h1.onMoveFocus).not.toHaveBeenCalled();
        expect(h2.onMoveFocus).toHaveBeenCalledWith({ dx: 1, dy: 0 });
    });
});
