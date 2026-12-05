import React, { useEffect, useState } from 'react';
import { Button, QRCode, Typography, message } from 'antd';
import { CheckOutlined, CopyOutlined, QrcodeOutlined } from '@ant-design/icons';
import type { MobileStatus } from '../../../hooks/useMobileStatus';
import { copyPlainText, resolveMobileAccessInfo } from '../../../utils/mobileAccessInfo';
import StatusDot, { type StatusTone } from '../../common/StatusDot';

const { Text, Title } = Typography;

interface MobileAccessCardProps {
    status: MobileStatus | null;
}

/**
 * 访问入口与隧道地址速览卡片（置于「设置 → 手机查看」首屏）：
 * 明确区分「手机访问地址（外部 HTTPS）」与「隧道转发目标（本机回环 http://127.0.0.1:<port>）」，
 * 避免用户开启服务后分不清手机该打开哪个地址、隧道该指向哪个本地端口。
 */
const MobileAccessCard: React.FC<MobileAccessCardProps> = ({ status }) => {
    const [qrUrl, setQrUrl] = useState<string | null>(null);
    const [copiedKind, setCopiedKind] = useState<'mobile' | 'tunnel' | null>(null);

    const access = resolveMobileAccessInfo(status);
    const showQr = Boolean(access.mobileUrl) && qrUrl === access.mobileUrl;

    useEffect(() => {
        if (!copiedKind) return;
        const timer = window.setTimeout(() => setCopiedKind(null), 1800);
        return () => window.clearTimeout(timer);
    }, [copiedKind]);

    const handleCopy = async (kind: 'mobile' | 'tunnel', text: string) => {
        const ok = await copyPlainText(text);
        if (ok) {
            setCopiedKind(kind);
            message.success(kind === 'mobile' ? '已复制手机访问地址' : '已复制隧道转发地址');
        } else {
            message.error('复制失败，请手动选中复制');
        }
    };

    const badge: { tone: StatusTone; text: string } = !status?.running
        ? { tone: 'neutral', text: '服务未启动' }
        : status.paused
            ? { tone: 'neutral', text: '已暂停开放' }
            : access.needsChannelSetup
                ? { tone: 'warning', text: '未配置公网通道' }
                : status.relay.enabled && status.relay.state !== 'connected'
                    ? {
                        tone: status.relay.state === 'error' ? 'danger' : 'info',
                        text: status.relay.state === 'error' ? '中继连接异常' : '中继连接中…',
                    }
                    : { tone: 'success', text: `${access.channelLabel}可用` };

    return (
        <section
            aria-label="访问入口与隧道地址"
            className="rounded-lg border border-default surface-container p-4 space-y-3"
        >
            <div className="flex items-center justify-between gap-2">
                <Title level={5} className="!m-0">访问入口与隧道地址</Title>
                <StatusDot tone={badge.tone}>
                    <span className="text-aux">{badge.text}</span>
                </StatusDot>
            </div>

            {/* 1. 手机访问地址（给手机浏览器打开） */}
            <div className="rounded-md border border-default surface-inset p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-body font-medium text-1">手机访问地址</span>
                    <span className="text-caption text-3">
                        {access.mobileUrl ? `给手机浏览器打开 · ${access.channelLabel}` : '需要公网通道'}
                    </span>
                </div>

                {access.mobileUrl ? (
                    <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-aux text-1 break-all select-all flex-1 min-w-0">
                                {access.mobileUrl}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                                <Button
                                    size="small"
                                    aria-label="复制手机访问地址"
                                    icon={copiedKind === 'mobile' ? <CheckOutlined /> : <CopyOutlined />}
                                    onClick={() => void handleCopy('mobile', access.mobileUrl!)}
                                >
                                    {copiedKind === 'mobile' ? '已复制' : '复制地址'}
                                </Button>
                                <Button
                                    size="small"
                                    icon={<QrcodeOutlined />}
                                    onClick={() =>
                                        setQrUrl((prev) => (prev === access.mobileUrl ? null : access.mobileUrl))
                                    }
                                >
                                    {showQr ? '收起二维码' : '显示访问二维码'}
                                </Button>
                            </div>
                        </div>

                        {showQr && (
                            <div className="pt-2 border-t border-default flex flex-col sm:flex-row items-center gap-3">
                                <QRCode
                                    type="svg"
                                    size={128}
                                    bordered={false}
                                    value={access.mobileUrl}
                                />
                                <div className="space-y-1 text-center sm:text-left">
                                    <div className="text-body font-medium text-1">已配对手机扫码直达</div>
                                    <Text type="secondary" className="block text-caption">
                                        可直接用手机系统相机扫码或在浏览器收藏此地址；若尚未绑定新手机，请使用下方「生成配对二维码」。
                                    </Text>
                                </div>
                            </div>
                        )}
                    </>
                ) : (
                    <Text type="secondary" className="block text-caption">
                        尚未配置公网通道，手机暂时无法从外网访问。请在下方连接「自建中继」，或展开底部高级配置填写「外部隧道公网地址」。
                    </Text>
                )}
            </div>

            {/* 2. 隧道转发目标（给 Cloudflare / frp / 反向代理指向） */}
            {access.tunnelOrigin && (
                <div className="rounded-md border border-default surface-inset p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-body font-medium text-1">隧道转发目标</span>
                        <span className="text-caption text-3">
                            {access.isActualPort ? '当前监听地址' : '未启动 · 预计使用首选端口'}
                        </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-aux text-1 break-all select-all">
                            {access.tunnelOrigin}
                        </span>
                        <Button
                            size="small"
                            aria-label="复制隧道转发地址"
                            icon={copiedKind === 'tunnel' ? <CheckOutlined /> : <CopyOutlined />}
                            onClick={() => void handleCopy('tunnel', access.tunnelOrigin!)}
                        >
                            {copiedKind === 'tunnel' ? '已复制' : '复制'}
                        </Button>
                    </div>
                    <Text type="secondary" className="block text-caption">
                        仅监听本机回环；若使用外部隧道或反向代理请将上游指向此地址，使用上方自建中继则无需手动配隧道。
                    </Text>
                </div>
            )}
        </section>
    );
};

export default MobileAccessCard;
