import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listenMock = vi.fn(async (_event: string, _cb: () => void) => () => {});

vi.mock('@tauri-apps/api/core', () => ({
    invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
    listen: (event: string, cb: () => void) => listenMock(event, cb),
}));

const vehicleState = { assetLibraryPath: '/tmp/vpw-assets' as string | null };
vi.mock('../../../store/vehicleStore', () => ({
    useVehicleStore: (selector: (s: typeof vehicleState) => unknown) => selector(vehicleState),
}));

import MobileSection from '../sections/MobileSection';

const mockStatus = {
    running: true,
    port: 17890,
    preferredPort: 17890,
    paused: false,
    autoStart: true,
    deviceCount: 1,
    devices: [
        {
            id: 'dev-1',
            name: 'Ethan 的 iPhone',
            createdAtMs: 1_760_000_000_000,
            lastSeenAtMs: 1_760_001_000_000,
        },
    ],
    publicUrl: 'https://relay.example.com/c/tok123',
    manualPublicUrl: null,
    relay: {
        configured: true,
        enabled: true,
        hasRegisterKey: true,
        url: 'https://relay.example.com',
        publicUrl: 'https://relay.example.com/c/tok123',
        state: 'connected',
        message: null,
    },
};

describe('MobileSection（手机查看 2.0 设置页）', () => {
    beforeEach(() => {
        (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};
        invokeMock.mockReset();
        listenMock.mockClear();
        invokeMock.mockImplementation(async (cmd: string) => {
            if (cmd === 'mobile_server_status') return mockStatus;
            if (cmd === 'create_mobile_pairing_code') {
                return {
                    code: 'ABCD5678',
                    expiresInSec: 600,
                    expiresAtMs: Date.now() + 600_000,
                    pairUrl: 'https://relay.example.com/c/tok123/?pair=ABCD5678',
                };
            }
            if (cmd === 'revoke_mobile_device') return true;
            return null;
        });
    });

    afterEach(() => {
        cleanup();
        delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    });

    it('渲染运行状态、自建中继主通道、设备清单，并支持生成二维码配对', async () => {
        render(<MobileSection />);

        await waitFor(() => {
            expect(screen.getAllByText(/127\.0\.0\.1:17890/).length).toBeGreaterThanOrEqual(1);
        });
        expect(screen.getByText('访问入口与隧道地址')).toBeInTheDocument();
        expect(screen.getByText('https://relay.example.com/c/tok123/')).toBeInTheDocument();
        expect(screen.getByText('http://127.0.0.1:17890')).toBeInTheDocument();
        expect(screen.getByText('已连接')).toBeInTheDocument();
        expect(screen.getByText(/已启用注册密钥鉴权/)).toBeInTheDocument();
        expect(screen.getByText('Ethan 的 iPhone')).toBeInTheDocument();
        expect(listenMock).toHaveBeenCalledWith('mobile-status-changed', expect.any(Function));

        // 生成配对二维码 + 展示 8 位配对码与直达链接
        fireEvent.click(screen.getByRole('button', { name: /生成配对二维码/ }));
        await waitFor(() => {
            expect(screen.getByText('ABCD5678')).toBeInTheDocument();
        });
        expect(
            screen.getByText('https://relay.example.com/c/tok123/?pair=ABCD5678'),
        ).toBeInTheDocument();
        expect(screen.queryByText(/当前使用 HTTP 明文连接/)).not.toBeInTheDocument();
    });

    it('输入或连接 http:// 中继地址时显示明文风险与 PWA 不可用提示', async () => {
        invokeMock.mockImplementation(async (cmd: string) => {
            if (cmd === 'mobile_server_status') {
                return {
                    ...mockStatus,
                    publicUrl: null,
                    relay: {
                        configured: false,
                        enabled: false,
                        hasRegisterKey: false,
                        url: null,
                        publicUrl: null,
                        state: 'idle',
                        message: null,
                    },
                };
            }
            return null;
        });

        render(<MobileSection />);
        const input = await screen.findByPlaceholderText('https://relay.example.com 或 http://IP:端口');
        expect(screen.queryByText(/当前使用 HTTP 明文连接/)).not.toBeInTheDocument();

        fireEvent.change(input, { target: { value: 'http://203.0.113.10:8787' } });
        expect(screen.getByText(/当前使用 HTTP 明文连接/)).toBeInTheDocument();

        fireEvent.change(input, { target: { value: 'https://relay.example.com' } });
        expect(screen.queryByText(/当前使用 HTTP 明文连接/)).not.toBeInTheDocument();
    });
});
