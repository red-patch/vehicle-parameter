import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    if (typeof (globalThis.localStorage as Storage | undefined)?.setItem !== 'function') {
        const memory = new Map<string, string>();
        const fakeStorage: Storage = {
            getItem: (k) => memory.get(k) ?? null,
            setItem: (k, v) => void memory.set(k, String(v)),
            removeItem: (k) => void memory.delete(k),
            clear: () => memory.clear(),
            key: (i) => Array.from(memory.keys())[i] ?? null,
            get length() {
                return memory.size;
            },
        };
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fakeStorage });
        Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fakeStorage });
    }
});

const { default: CollapsibleContextBar } = await import('../CollapsibleContextBar');
const { default: ExportActionButton } = await import('../ExportActionButton');
const { useSettingsStore } = await import('../../../store/settingsStore');

afterEach(() => {
    cleanup();
    useSettingsStore.setState({ collapsedContextBars: {} });
});

describe('桌面工作台跨页交互原语（Stage 3）', () => {
    it('CollapsibleContextBar 支持一键收起为单行摘要条并记忆各页折叠偏好', () => {
        render(
            <CollapsibleContextBar
                storageKey="compare"
                title="对比车型"
                count={3}
                summary="XH-X1、XH-X2、XH-X3"
            >
                <div>车型选择器正文</div>
            </CollapsibleContextBar>,
        );

        expect(screen.getByText('车型选择器正文')).toBeInTheDocument();
        expect(screen.getByTestId('context-bar-compare').getAttribute('data-collapsed')).toBe('false');

        fireEvent.click(screen.getByRole('button', { name: /收起/ }));
        expect(screen.queryByText('车型选择器正文')).not.toBeInTheDocument();
        expect(screen.getByText('XH-X1、XH-X2、XH-X3')).toBeInTheDocument();
        expect(useSettingsStore.getState().collapsedContextBars.compare).toBe(true);

        fireEvent.click(screen.getByRole('button', { name: /展开配置/ }));
        expect(screen.getByText('车型选择器正文')).toBeInTheDocument();
        expect(useSettingsStore.getState().collapsedContextBars.compare).toBe(false);
    });

    it('ExportActionButton 单格式直接触发、多格式收进下拉菜单', async () => {
        const onCsv = vi.fn();
        const onExcel = vi.fn();

        const { rerender } = render(
            <ExportActionButton
                items={[{ key: 'csv', label: '导出 CSV', onClick: onCsv }]}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: /导出 CSV/ }));
        await waitFor(() => expect(onCsv).toHaveBeenCalledTimes(1));

        rerender(
            <ExportActionButton
                items={[
                    { key: 'xlsx', label: '导出 Excel', onClick: onExcel },
                    { key: 'csv', label: '导出 CSV', onClick: onCsv },
                ]}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: /导出/ }));
        const excelOption = await screen.findByText('导出 Excel');
        fireEvent.click(excelOption);
        await waitFor(() => expect(onExcel).toHaveBeenCalledTimes(1));
    });
});
