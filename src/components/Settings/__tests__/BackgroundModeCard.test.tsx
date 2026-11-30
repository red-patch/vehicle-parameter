import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';

const invokeMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
    invoke: (...args: unknown[]) => invokeMock(...args),
}));

import BackgroundModeCard, { type BackgroundSettingsView } from '../sections/BackgroundModeCard';

const baseSettings: BackgroundSettingsView = {
    closeBehavior: 'smart',
    confirmQuitWhenMobileRunning: true,
    hideDockWhenHidden: false,
    autoLaunch: false,
    autoLaunchSupported: true,
};

describe('BackgroundModeCard（后台运行与防误关）', () => {
    beforeEach(() => {
        (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
        invokeMock.mockReset();
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
        delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    });

    it('加载初始配置并支持切换关闭策略与防误关开关', async () => {
        let state: BackgroundSettingsView = { ...baseSettings };
        invokeMock.mockImplementation(async (cmd: string, args?: { patch?: Partial<BackgroundSettingsView> }) => {
            if (cmd === 'get_background_settings') {
                return state;
            }
            if (cmd === 'set_background_settings') {
                state = { ...state, ...(args?.patch ?? {}) };
                return state;
            }
            return null;
        });

        render(<BackgroundModeCard />);

        await waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith('get_background_settings');
        });
        expect(screen.getByText('手机开放时自动驻留')).toBeInTheDocument();

        // 切换关闭窗口策略到「始终转后台」
        fireEvent.click(screen.getByText('始终转后台'));
        await waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith('set_background_settings', {
                patch: { closeBehavior: 'always' },
            });
        });

        // 切换「退出前二次确认」开关
        const confirmSwitch = screen.getByRole('switch', { name: '退出前二次确认' });
        expect(confirmSwitch).toHaveAttribute('aria-checked', 'true');
        fireEvent.click(confirmSwitch);
        await waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith('set_background_settings', {
                patch: { confirmQuitWhenMobileRunning: false },
            });
        });

        // 切换「开机自动在后台启动」开关
        const autoLaunchSwitch = screen.getByRole('switch', { name: '开机自动在后台启动' });
        expect(autoLaunchSwitch).toHaveAttribute('aria-checked', 'false');
        fireEvent.click(autoLaunchSwitch);
        await waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith('set_background_settings', {
                patch: { autoLaunch: true },
            });
        });
        expect(autoLaunchSwitch).toHaveAttribute('aria-checked', 'true');
    });

    it('更新配置失败时弹出友好的错误提示并保持原值', async () => {
        const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => (() => {}) as never);
        invokeMock.mockImplementation(async (cmd: string) => {
            if (cmd === 'get_background_settings') {
                return baseSettings;
            }
            if (cmd === 'set_background_settings') {
                throw new Error('开启开机自启失败: permission denied');
            }
            return null;
        });

        render(<BackgroundModeCard />);

        await waitFor(() => {
            expect(invokeMock).toHaveBeenCalledWith('get_background_settings');
        });

        const autoLaunchSwitch = screen.getByRole('switch', { name: '开机自动在后台启动' });
        fireEvent.click(autoLaunchSwitch);

        await waitFor(() => {
            expect(errorSpy).toHaveBeenCalled();
        });
        expect(autoLaunchSwitch).toHaveAttribute('aria-checked', 'false');
    });
});
