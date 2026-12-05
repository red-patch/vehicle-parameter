import type { MobileStatus } from '../hooks/useMobileStatus';

export type MobileAccessChannel = 'relay' | 'tunnel' | 'local-only' | 'stopped';

export interface MobileAccessInfo {
    channel: MobileAccessChannel;
    channelLabel: string;
    /** 给手机浏览器打开的完整 HTTPS 地址（带尾斜杠）；未配公网通道时为 null */
    mobileUrl: string | null;
    /** 给外部隧道 / 反向代理指向的本机回环地址（http://127.0.0.1:<port>） */
    tunnelOrigin: string | null;
    /** tunnelOrigin 使用的是已监听的实际端口（true）还是尚未启动时的首选端口（false） */
    isActualPort: boolean;
    /** 服务正在开放，但既未启用中继也未填外部隧道，手机外网无法访问 */
    needsChannelSetup: boolean;
    /** 手机当前是否真正具备外网可访问条件 */
    readyForPhone: boolean;
    /** 带当前端口的 cloudflared 具名隧道启动命令参考 */
    cloudflaredCommand: string | null;
}

const normalizeTrailingSlash = (raw: string | null | undefined): string | null => {
    const trimmed = raw?.trim();
    if (!trimmed) return null;
    return `${trimmed.replace(/\/+$/, '')}/`;
};

/**
 * 统一解析当前手机查看服务的访问入口信息：
 * 1. 「手机访问地址」= 手机端实际打开的外部 HTTPS 地址（自建中继或外部隧道）；
 * 2. 「隧道转发目标」= 供 cloudflared / frp / 反向代理转发的本机回环地址（http://127.0.0.1:<port>）。
 */
export function resolveMobileAccessInfo(status: MobileStatus | null | undefined): MobileAccessInfo {
    if (!status) {
        return {
            channel: 'stopped',
            channelLabel: '未启动',
            mobileUrl: null,
            tunnelOrigin: null,
            isActualPort: false,
            needsChannelSetup: false,
            readyForPhone: false,
            cloudflaredCommand: null,
        };
    }

    const activePort = status.running && status.port ? status.port : null;
    const displayPort = activePort ?? (status.preferredPort || 17890);
    const isActualPort = Boolean(activePort);
    const tunnelOrigin = displayPort > 0 ? `http://127.0.0.1:${displayPort}` : null;
    const cloudflaredCommand = tunnelOrigin
        ? `cloudflared tunnel run --protocol http2 --url ${tunnelOrigin} <隧道名>`
        : null;

    const mobileUrl = normalizeTrailingSlash(status.publicUrl);
    const relayEnabled = Boolean(status.relay?.enabled);
    const relayState = status.relay?.state ?? 'idle';

    let channel: MobileAccessChannel;
    let channelLabel: string;
    if (!status.running) {
        channel = 'stopped';
        channelLabel = '未启动';
    } else if (relayEnabled) {
        channel = 'relay';
        channelLabel = '自建中继';
    } else if (mobileUrl) {
        channel = 'tunnel';
        channelLabel = '外部隧道';
    } else {
        channel = 'local-only';
        channelLabel = '仅本机回环';
    }

    const needsChannelSetup = Boolean(status.running && !status.paused && !mobileUrl);
    const readyForPhone = Boolean(
        status.running &&
            !status.paused &&
            mobileUrl &&
            (!relayEnabled || relayState === 'connected'),
    );

    return {
        channel,
        channelLabel,
        mobileUrl,
        tunnelOrigin,
        isActualPort,
        needsChannelSetup,
        readyForPhone,
        cloudflaredCommand,
    };
}

/**
 * 复制纯文本到剪贴板：优先 Clipboard API，不可用时回退隐藏 textarea。
 */
export async function copyPlainText(text: string): Promise<boolean> {
    if (!text) return false;
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // 降级到 execCommand
    }
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try {
        ok = document.execCommand('copy');
    } catch {
        ok = false;
    } finally {
        document.body.removeChild(textarea);
    }
    return ok;
}
