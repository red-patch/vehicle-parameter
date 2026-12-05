import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MobileStatus } from '../../../hooks/useMobileStatus';

const invokeMock = vi.fn();
const listenMock = vi.fn(async (_event: string, _cb: (e?: unknown) => void) => () => {});
const openSettingsMock = vi.fn();
const copyPlainTextMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
    invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
    listen: (event: string, cb: (e?: unknown) => void) => listenMock(event, cb),
}));

const settingsState = { open: openSettingsMock };
vi.mock('../../../store/settingsStore', () => ({
    useSettingsStore: (selector: (s: typeof settingsState) => unknown) => selector(settingsState),
}));

const vehicleState = { selectedProductNames: [] as string[] };
vi.mock('../../../store/vehicleStore', () => ({
    useVehicleStore: (selector: (s: typeof vehicleState) => unknown) => selector(vehicleState),
}));

vi.mock('../../../utils/mobileAccessInfo', async () => {
    const actual = await vi.importActual<typeof import('../../../utils/mobileAccessInfo')>(
        '../../../utils/mobileAccessInfo',
    );
    return {
        ...actual,
        copyPlainText: (text: string) => copyPlainTextMock(text),
    };
});

import MobileStatusPill from '../MobileStatusPill';

function makeStatus(overrides: Partial<MobileStatus> = {}): MobileStatus {
    return {
        running: true,
        port: 17890,
        preferredPort: 17890,
        paused: false,
        autoStart: true,
        deviceCount: 2,
        devices: [],
        publicUrl: null,
        manualPublicUrl: null,
        relay: {
            configured: false,
            enabled: false,
            hasRegisterKey: false,
            url: null,
            publicUrl: null,
            state: 'idle',
            message: null,
        },
        ...overrides,
    };
}

describe('MobileStatusPill（顶栏手机服务指示器）', () => {
    beforeEach(() => {
        (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
        invokeMock.mockReset();
        listenMock.mockClear();
        openSettingsMock.mockReset();
        copyPlainTextMock.mockReset().mockResolvedValue(true);
    });

    afterEach(() => {
        cleanup();
        delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    });

    it('未配置公网通道时展示「仅本机」警告态并提供「去配置」直达入口', async () => {
        invokeMock.mockImplementation(async (cmd: string) => {
            if (cmd === 'mobile_server_status') return makeStatus();
            return null;
        });

        render(<MobileStatusPill assetLibraryPath="/tmp/vpw-assets" />);

        const pill = await screen.findByTestId('mobile-status-pill');
        expect(pill).toHaveAttribute('aria-label', '仅本机');

        fireEvent.click(pill);
        await waitFor(() => {
            expect(screen.getByText(/仅本机运行（未配公网通道）/)).toBeInTheDocument();
        });
        expect(screen.getByText('http://127.0.0.1:17890')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '去配置' }));
        expect(openSettingsMock).toHaveBeenCalledWith('mobile');
    });

    it('配置自建中继后展示并可复制手机访问地址与隧道目标，支持切换直连与配对二维码', async () => {
        invokeMock.mockImplementation(async (cmd: string) => {
            if (cmd === 'mobile_server_status') {
                return makeStatus({
                    publicUrl: 'https://relay.example.com/c/tok123',
                    relay: {
                        configured: true,
                        enabled: true,
                        url: 'https://relay.example.com',
                        publicUrl: 'https://relay.example.com/c/tok123',
                        state: 'connected',
                        message: null,
                    },
                });
            }
            if (cmd === 'create_mobile_pairing_code') {
                return {
                    code: 'WXYZ1234',
                    expiresInSec: 600,
                    expiresAtMs: Date.now() + 600_000,
                    pairUrl: 'https://relay.example.com/c/tok123/?pair=WXYZ1234',
                };
            }
            return null;
        });

        render(<MobileStatusPill assetLibraryPath="/tmp/vpw-assets" />);

        const pill = await screen.findByTestId('mobile-status-pill');
        expect(pill).toHaveAttribute('aria-label', '手机已开放');

        fireEvent.click(pill);
        await waitFor(() => {
            expect(screen.getByText('https://relay.example.com/c/tok123/')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /复制地址/ }));
        await waitFor(() => {
            expect(copyPlainTextMock).toHaveBeenCalledWith('https://relay.example.com/c/tok123/');
        });

        fireEvent.click(screen.getByRole('button', { name: '复制隧道转发地址' }));
        await waitFor(() => {
            expect(copyPlainTextMock).toHaveBeenCalledWith('http://127.0.0.1:17890');
        });

        fireEvent.click(screen.getByRole('button', { name: /访问二维码/ }));
        expect(screen.getByText(/已配对手机直接扫码打开/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /扫码配对/ }));
        await waitFor(() => {
            expect(screen.getByText('WXYZ1234')).toBeInTheDocument();
        });
        expect(screen.queryByText(/已配对手机直接扫码打开/)).not.toBeInTheDocument();
    });
});
