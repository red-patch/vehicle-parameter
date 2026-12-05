import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';
import type { MobileStatus } from '../../../hooks/useMobileStatus';

const copyPlainTextMock = vi.fn();

vi.mock('../../../utils/mobileAccessInfo', async () => {
    const actual = await vi.importActual<typeof import('../../../utils/mobileAccessInfo')>(
        '../../../utils/mobileAccessInfo',
    );
    return {
        ...actual,
        copyPlainText: (text: string) => copyPlainTextMock(text),
    };
});

import MobileAccessCard from '../sections/MobileAccessCard';

function makeStatus(overrides: Partial<MobileStatus> = {}): MobileStatus {
    return {
        running: true,
        port: 17890,
        preferredPort: 17890,
        paused: false,
        autoStart: true,
        deviceCount: 1,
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

describe('MobileAccessCard（访问入口与隧道地址速览）', () => {
    beforeEach(() => {
        copyPlainTextMock.mockReset().mockResolvedValue(true);
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('自建中继可用时同时展示手机访问地址、隧道转发目标，并支持复制与展开二维码', async () => {
        const successSpy = vi.spyOn(message, 'success').mockImplementation(() => (() => {}) as never);
        render(
            <MobileAccessCard
                status={makeStatus({
                    port: 17891,
                    publicUrl: 'https://relay.example.com/c/tok999',
                    relay: {
                        configured: true,
                        enabled: true,
                        url: 'https://relay.example.com',
                        publicUrl: 'https://relay.example.com/c/tok999',
                        state: 'connected',
                        message: null,
                    },
                })}
            />,
        );

        expect(screen.getByText('自建中继可用')).toBeInTheDocument();
        expect(screen.getByText('https://relay.example.com/c/tok999/')).toBeInTheDocument();
        expect(screen.getByText('http://127.0.0.1:17891')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '复制手机访问地址' }));
        await waitFor(() => {
            expect(copyPlainTextMock).toHaveBeenCalledWith('https://relay.example.com/c/tok999/');
        });
        expect(successSpy).toHaveBeenCalledWith('已复制手机访问地址');

        fireEvent.click(screen.getByRole('button', { name: '复制隧道转发地址' }));
        await waitFor(() => {
            expect(copyPlainTextMock).toHaveBeenCalledWith('http://127.0.0.1:17891');
        });
        expect(successSpy).toHaveBeenCalledWith('已复制隧道转发地址');

        fireEvent.click(screen.getByRole('button', { name: /显示访问二维码/ }));
        expect(screen.getByText('已配对手机扫码直达')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /收起二维码/ }));
        expect(screen.queryByText('已配对手机扫码直达')).not.toBeInTheDocument();
    });

    it('外部隧道已配置时显示外部隧道可用标签', () => {
        render(
            <MobileAccessCard
                status={makeStatus({
                    publicUrl: 'https://vp.example.com',
                    manualPublicUrl: 'https://vp.example.com',
                })}
            />,
        );
        expect(screen.getByText('外部隧道可用')).toBeInTheDocument();
        expect(screen.getByText('https://vp.example.com/')).toBeInTheDocument();
    });

    it('未配置公网通道时明确提示外网不可访问并保留本机隧道目标', () => {
        render(<MobileAccessCard status={makeStatus()} />);
        expect(screen.getByText('未配置公网通道')).toBeInTheDocument();
        expect(screen.getByText(/尚未配置公网通道，手机暂时无法从外网访问/)).toBeInTheDocument();
        expect(screen.getByText('http://127.0.0.1:17890')).toBeInTheDocument();
    });
});
