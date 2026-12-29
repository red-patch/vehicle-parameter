import React, { useEffect, useState } from 'react';
import { Button, Popover, QRCode, Switch, Tooltip, Typography, message } from 'antd';
import {
    CheckOutlined,
    CopyOutlined,
    MobileOutlined,
    QrcodeOutlined,
    SettingOutlined,
} from '@ant-design/icons';
import {
    formatRemainingCountdown,
    isTauriEnv,
    useMobileStatus,
    type PairingCodeInfo,
} from '../../hooks/useMobileStatus';
import { useSettingsStore } from '../../store/settingsStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { resolveRegulationRoot } from '../../utils/regulationTypes';
import { getVehicleProductName } from '../../utils/vehicleInstance';
import { formatErrorMessage } from '../../utils/errorMessage';
import { copyPlainText, resolveMobileAccessInfo } from '../../utils/mobileAccessInfo';
import StatusDot, { type StatusTone } from '../common/StatusDot';

const { Text } = Typography;

const MOBILE_URL_COPIED_EVENT = 'mobile-url-copied';

interface MobileStatusPillProps {
    assetLibraryPath: string | null;
}

type QrViewMode = 'access' | 'pair' | null;

/**
 * 顶栏常驻暴露态指示器（ADR-0004）：
 * 仅在手机查看服务运行中显示，区分「手机访问地址」与「隧道转发目标」，
 * 并提供一键复制、直连访问二维码、一次性扫码配对与快捷关断入口。
 */
const MobileStatusPill: React.FC<MobileStatusPillProps> = ({ assetLibraryPath }) => {
    const openSettings = useSettingsStore((s) => s.open);
    const regulationRoot = resolveRegulationRoot(assetLibraryPath);
    const selectedProductNames = useVehicleStore((s) => s.selectedProductNames);
    const { status, refresh } = useMobileStatus(assetLibraryPath, { autoStartOnMount: true });
    const [open, setOpen] = useState(false);
    const [toggling, setToggling] = useState(false);
    const [qrMode, setQrMode] = useState<QrViewMode>(null);
    const [pairing, setPairing] = useState<PairingCodeInfo | null>(null);
    const [pairBusy, setPairBusy] = useState(false);
    const [remainingSec, setRemainingSec] = useState(0);
    const [copiedKind, setCopiedKind] = useState<'mobile' | 'tunnel' | null>(null);

    // 静默把桌面当前工作集与法规库路径同步给只读手机服务端，供移动端只读查阅
    useEffect(() => {
        if (!isTauriEnv()) return;
        const products = (selectedProductNames ?? []).map((k) => getVehicleProductName(k)).filter(Boolean);
        void import('@tauri-apps/api/core')
            .then(({ invoke }) =>
                invoke('sync_mobile_desktop_context', {
                    regulationRoot: regulationRoot || '',
                    workspaceProducts: products,
                }),
            )
            .catch(() => {
                // 非关键同步，静默忽略
            });
    }, [regulationRoot, selectedProductNames, status?.running]);

    // 同步本机最近使用的资产库路径，供开机后台静默启动时 Rust 直接恢复手机服务
    useEffect(() => {
        if (!isTauriEnv()) return;
        void import('@tauri-apps/api/core')
            .then(({ invoke }) =>
                invoke('sync_last_library_path', {
                    libraryPath: assetLibraryPath ?? null,
                }),
            )
            .catch(() => {
                // 非关键同步，静默忽略
            });
    }, [assetLibraryPath]);

    // 响应系统托盘 / 菜单栏触发的一键复制，在主窗口内给出一句轻提示
    useEffect(() => {
        if (!isTauriEnv()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;
        void import('@tauri-apps/api/event')
            .then(({ listen }) =>
                listen<{ kind?: string }>(MOBILE_URL_COPIED_EVENT, (event) => {
                    if (disposed) return;
                    const kind = event?.payload?.kind;
                    message.success(
                        kind === 'tunnel' ? '已复制隧道转发地址' : '已复制手机访问地址',
                    );
                }),
            )
            .then((stop) => {
                if (disposed) stop();
                else unlisten = stop;
            })
            .catch(() => {
                // 静默忽略
            });
        return () => {
            disposed = true;
            unlisten?.();
        };
    }, []);

    useEffect(() => {
        if (!pairing) {
            setRemainingSec(0);
            return;
        }
        const tick = () => {
            const left = Math.max(0, Math.ceil((pairing.expiresAtMs - Date.now()) / 1000));
            setRemainingSec(left);
        };
        tick();
        const timer = window.setInterval(tick, 1000);
        return () => window.clearInterval(timer);
    }, [pairing]);

    useEffect(() => {
        if (!copiedKind) return;
        const timer = window.setTimeout(() => setCopiedKind(null), 1800);
        return () => window.clearTimeout(timer);
    }, [copiedKind]);

    if (!isTauriEnv() || !status?.running) {
        return null;
    }

    const access = resolveMobileAccessInfo(status);
    const isPaused = status.paused;
    const relayError = status.relay.enabled && status.relay.state === 'error';
    const relayConnecting = status.relay.enabled && status.relay.state === 'connecting';

    const dotTone: StatusTone = isPaused
        ? 'neutral'
        : relayError || access.needsChannelSetup
            ? 'warning'
            : relayConnecting
                ? 'info'
                : 'success';

    const pillLabel = isPaused
        ? '手机已暂停'
        : relayError
            ? '中继异常'
            : access.needsChannelSetup
                ? '仅本机'
                : '手机已开放';

    const handleToggleEnabled = async (enabled: boolean) => {
        setToggling(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_server_enabled', { enabled });
            await refresh();
        } catch (err) {
            message.error(formatErrorMessage('切换手机访问状态失败', err));
        } finally {
            setToggling(false);
        }
    };

    const handleGeneratePair = async () => {
        setPairBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const info = await invoke<PairingCodeInfo>('create_mobile_pairing_code');
            setPairing(info);
            setQrMode('pair');
        } catch (err) {
            message.error(formatErrorMessage('生成配对码失败', err));
        } finally {
            setPairBusy(false);
        }
    };

    const handleCopy = async (kind: 'mobile' | 'tunnel', text: string) => {
        const ok = await copyPlainText(text);
        if (ok) {
            setCopiedKind(kind);
            message.success(kind === 'mobile' ? '已复制手机访问地址' : '已复制隧道转发地址');
        } else {
            message.error('复制失败，请手动选中复制');
        }
    };

    const localFallbackUrl = status.port && pairing
        ? `http://127.0.0.1:${status.port}/?pair=${pairing.code}`
        : null;
    const pairQrTarget = pairing ? (pairing.pairUrl ?? localFallbackUrl) : null;
    const isExpired = Boolean(pairing && remainingSec <= 0);

    const statusHeadline = isPaused
        ? '手机查看已暂停'
        : access.needsChannelSetup
            ? '仅本机运行（未配公网通道）'
            : '正在对手机开放（只读）';

    const channelSummary = status.relay.enabled
        ? status.relay.state === 'connected'
            ? '自建中继 · 已连接'
            : status.relay.state === 'connecting'
                ? '自建中继 · 连接中…'
                : '自建中继 · 异常'
        : access.mobileUrl
            ? '外部隧道'
            : '未配置公网通道';

    const content = (
        <div className="w-[320px] space-y-3">
            <div className="flex items-center justify-between gap-2">
                <StatusDot tone={dotTone} pulse={relayConnecting}>
                    <span className="font-medium text-body">{statusHeadline}</span>
                </StatusDot>
                <Switch
                    size="small"
                    checked={!isPaused}
                    loading={toggling}
                    onChange={handleToggleEnabled}
                />
            </div>

            {/* 1. 手机访问地址（给手机浏览器打开） */}
            {access.mobileUrl ? (
                <div className="rounded-md border border-default surface-inset px-2.5 py-2 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-caption text-3">手机访问地址</span>
                        <span className="text-caption text-2">{access.channelLabel}</span>
                    </div>
                    <div className="font-mono text-caption text-1 break-all select-all">
                        {access.mobileUrl}
                    </div>
                    <div className="flex items-center gap-1.5">
                        <Button
                            size="small"
                            className="flex-1"
                            icon={copiedKind === 'mobile' ? <CheckOutlined /> : <CopyOutlined />}
                            onClick={() => void handleCopy('mobile', access.mobileUrl!)}
                        >
                            {copiedKind === 'mobile' ? '已复制' : '复制地址'}
                        </Button>
                        <Button
                            size="small"
                            icon={<QrcodeOutlined />}
                            onClick={() => setQrMode((prev) => (prev === 'access' ? null : 'access'))}
                        >
                            {qrMode === 'access' ? '收起二维码' : '访问二维码'}
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="rounded-md border border-default surface-inset px-2.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-caption text-2 leading-snug">
                        当前仅本机可用，手机外网访问请先配置自建中继或外部隧道
                    </span>
                    <Button
                        size="small"
                        className="shrink-0"
                        onClick={() => {
                            setOpen(false);
                            openSettings('mobile');
                        }}
                    >
                        去配置
                    </Button>
                </div>
            )}

            {/* 2. 隧道转发目标与连接概况 */}
            <div className="rounded-md border border-default surface-inset px-2.5 py-2 space-y-1.5 text-aux">
                {access.tunnelOrigin && (
                    <div className="flex items-center justify-between gap-2">
                        <Tooltip title="给 Cloudflare / frp / 反向代理填写的本机上游地址">
                            <span className="text-3">隧道转发目标</span>
                        </Tooltip>
                        <div className="flex items-center gap-1 min-w-0">
                            <span className="font-mono text-1 truncate">{access.tunnelOrigin}</span>
                            <Tooltip title="复制隧道转发地址">
                                <Button
                                    size="small"
                                    type="text"
                                    aria-label="复制隧道转发地址"
                                    icon={copiedKind === 'tunnel' ? <CheckOutlined /> : <CopyOutlined />}
                                    onClick={() => void handleCopy('tunnel', access.tunnelOrigin!)}
                                />
                            </Tooltip>
                        </div>
                    </div>
                )}
                <div className="flex items-center justify-between">
                    <span className="text-3">已配对设备</span>
                    <span className="font-mono text-1">{status.deviceCount} 台</span>
                </div>
                <div className="flex items-center justify-between">
                    <span className="text-3">通道状态</span>
                    <span className="text-1">{channelSummary}</span>
                </div>
                <div className="flex items-center justify-between">
                    <span className="text-3">移动端版本</span>
                    <span className="font-mono text-1 tabular-nums">
                        {status.mobileUiVersion ?? '未构建'}
                    </span>
                </div>
            </div>

            {/* 3. 二维码区（直连访问 vs 一次性扫码配对） */}
            {qrMode === 'access' && access.mobileUrl && (
                <div className="rounded-md border border-default p-2.5 flex flex-col items-center gap-1.5 text-center vp-reveal-down">
                    <QRCode
                        type="svg"
                        size={140}
                        bordered={false}
                        value={access.mobileUrl}
                    />
                    <span className="text-caption text-3">
                        已配对手机直接扫码打开（未配对请点下方「扫码配对」）
                    </span>
                </div>
            )}

            {qrMode === 'pair' && pairing && (
                <div className="rounded-md border border-default p-2.5 flex flex-col items-center gap-2 text-center vp-reveal-down">
                    {pairQrTarget && (
                        <QRCode
                            type="svg"
                            size={140}
                            bordered={false}
                            value={pairQrTarget}
                            status={isExpired ? 'expired' : 'active'}
                            onRefresh={() => void handleGeneratePair()}
                        />
                    )}
                    <div className="flex items-center gap-2">
                        <span className="font-mono text-body font-semibold tracking-widest text-1">
                            {pairing.code}
                        </span>
                        <span className="text-caption text-3 font-mono tabular-nums">
                            {isExpired ? '已过期' : formatRemainingCountdown(remainingSec)}
                        </span>
                    </div>
                    {pairing.pairUrl ? (
                        <Text copyable={{ text: pairing.pairUrl }} className="text-caption break-all">
                            复制配对链接
                        </Text>
                    ) : (
                        <span className="text-caption text-3">
                            尚未配置公网中继或隧道地址，当前二维码仅限本机测试
                        </span>
                    )}
                </div>
            )}

            <div className="flex items-center gap-2 pt-2 border-t border-default">
                <Button
                    size="small"
                    icon={<QrcodeOutlined />}
                    loading={pairBusy}
                    className="flex-1"
                    onClick={() => void handleGeneratePair()}
                >
                    {pairing && qrMode === 'pair' ? '刷新配对码' : '扫码配对'}
                </Button>
                <Button
                    size="small"
                    icon={<SettingOutlined />}
                    onClick={() => {
                        setOpen(false);
                        openSettings('mobile');
                    }}
                >
                    设置
                </Button>
            </div>
        </div>
    );

    return (
        <Popover
            trigger="click"
            placement="bottomRight"
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (!next) {
                    setPairing(null);
                    setQrMode(null);
                }
            }}
            content={content}
        >
            <button
                type="button"
                data-testid="mobile-status-pill"
                aria-label={pillLabel}
                className="vp-topbar-pill h-7 px-2.5 rounded-md inline-flex items-center gap-1.5 border border-default surface-layout hover:border-line-hover text-aux text-2 hover:text-1 transition-colors"
            >
                <span
                    aria-hidden
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${relayConnecting ? 'vp-dot-pulse' : ''}`}
                    style={{
                        backgroundColor: isPaused
                            ? 'var(--text-4)'
                            : relayError || access.needsChannelSetup
                                ? 'var(--warning)'
                                : relayConnecting
                                    ? 'var(--info)'
                                    : 'var(--success)',
                        color: relayConnecting ? 'var(--info)' : undefined,
                    }}
                />
                <MobileOutlined className="text-3" />
                <span className="hidden lg:inline">{pillLabel}</span>
            </button>
        </Popover>
    );
};

export default MobileStatusPill;
