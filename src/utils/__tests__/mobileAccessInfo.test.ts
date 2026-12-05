import { describe, expect, it } from 'vitest';
import type { MobileStatus } from '../../hooks/useMobileStatus';
import { resolveMobileAccessInfo } from '../mobileAccessInfo';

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

describe('resolveMobileAccessInfo', () => {
    it('未加载状态返回 stopped 且无地址', () => {
        expect(resolveMobileAccessInfo(null)).toEqual({
            channel: 'stopped',
            channelLabel: '未启动',
            mobileUrl: null,
            tunnelOrigin: null,
            isActualPort: false,
            needsChannelSetup: false,
            readyForPhone: false,
            cloudflaredCommand: null,
        });
    });

    it('自建中继已连接时补齐尾斜杠并标记 readyForPhone', () => {
        const info = resolveMobileAccessInfo(
            makeStatus({
                port: 17892,
                publicUrl: 'https://relay.example.com/c/tok123///',
                relay: {
                    configured: true,
                    enabled: true,
                    url: 'https://relay.example.com',
                    publicUrl: 'https://relay.example.com/c/tok123',
                    state: 'connected',
                    message: null,
                },
            }),
        );
        expect(info.channel).toBe('relay');
        expect(info.channelLabel).toBe('自建中继');
        expect(info.mobileUrl).toBe('https://relay.example.com/c/tok123/');
        expect(info.tunnelOrigin).toBe('http://127.0.0.1:17892');
        expect(info.isActualPort).toBe(true);
        expect(info.needsChannelSetup).toBe(false);
        expect(info.readyForPhone).toBe(true);
    });

    it('自建中继正在连接中时 readyForPhone 为 false 但仍输出地址', () => {
        const info = resolveMobileAccessInfo(
            makeStatus({
                publicUrl: 'https://relay.example.com/c/tok123',
                relay: {
                    configured: true,
                    enabled: true,
                    url: 'https://relay.example.com',
                    publicUrl: 'https://relay.example.com/c/tok123',
                    state: 'connecting',
                    message: null,
                },
            }),
        );
        expect(info.channel).toBe('relay');
        expect(info.mobileUrl).toBe('https://relay.example.com/c/tok123/');
        expect(info.readyForPhone).toBe(false);
        expect(info.needsChannelSetup).toBe(false);
    });

    it('配置了外部隧道时识别为 tunnel 并带出 cloudflared 命令参考', () => {
        const info = resolveMobileAccessInfo(
            makeStatus({
                publicUrl: 'https://vp.example.com',
                manualPublicUrl: 'https://vp.example.com',
            }),
        );
        expect(info.channel).toBe('tunnel');
        expect(info.channelLabel).toBe('外部隧道');
        expect(info.mobileUrl).toBe('https://vp.example.com/');
        expect(info.readyForPhone).toBe(true);
        expect(info.needsChannelSetup).toBe(false);
        expect(info.cloudflaredCommand).toBe(
            'cloudflared tunnel run --protocol http2 --url http://127.0.0.1:17890 <隧道名>',
        );
    });

    it('仅本机运行且未配公网通道时标记 needsChannelSetup', () => {
        const info = resolveMobileAccessInfo(makeStatus());
        expect(info.channel).toBe('local-only');
        expect(info.channelLabel).toBe('仅本机回环');
        expect(info.mobileUrl).toBeNull();
        expect(info.tunnelOrigin).toBe('http://127.0.0.1:17890');
        expect(info.needsChannelSetup).toBe(true);
        expect(info.readyForPhone).toBe(false);
    });

    it('已暂停时不标记 needsChannelSetup 或 readyForPhone', () => {
        const info = resolveMobileAccessInfo(makeStatus({ paused: true }));
        expect(info.needsChannelSetup).toBe(false);
        expect(info.readyForPhone).toBe(false);
    });

    it('服务未启动时仍回退首选端口作为隧道转发参考地址', () => {
        const info = resolveMobileAccessInfo(
            makeStatus({
                running: false,
                port: null,
                preferredPort: 18888,
                publicUrl: 'https://vp.example.com',
            }),
        );
        expect(info.channel).toBe('stopped');
        expect(info.isActualPort).toBe(false);
        expect(info.tunnelOrigin).toBe('http://127.0.0.1:18888');
        expect(info.mobileUrl).toBe('https://vp.example.com/');
        expect(info.readyForPhone).toBe(false);
    });
});
