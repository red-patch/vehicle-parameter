import React, { useEffect, useState } from 'react';
import { Button, Popover, QRCode, Switch, Typography, message } from 'antd';
import { MobileOutlined, QrcodeOutlined, SettingOutlined } from '@ant-design/icons';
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
import StatusDot, { type StatusTone } from '../common/StatusDot';

const { Text } = Typography;

interface MobileStatusPillProps {
    assetLibraryPath: string | null;
}

/**
 * 顶栏常驻暴露态指示器（ADR-0004）：
 * 仅在手机查看服务运行中显示，提供一目了然的暴露态提示、快捷关断与扫码入口。
 */
const MobileStatusPill: React.FC<MobileStatusPillProps> = ({ assetLibraryPath }) => {
    const openSettings = useSettingsStore((s) => s.open);
    const regulationRoot = resolveRegulationRoot(assetLibraryPath);
    const selectedProductNames = useVehicleStore((s) => s.selectedProductNames);
    const { status, refresh } = useMobileStatus(assetLibraryPath, { autoStartOnMount: true });
    const [open, setOpen] = useState(false);
    const [toggling, setToggling] = useState(false);
    const [pairing, setPairing] = useState<PairingCodeInfo | null>(null);
    const [pairBusy, setPairBusy] = useState(false);
    const [remainingSec, setRemainingSec] = useState(0);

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

    if (!isTauriEnv() || !status?.running) {
        return null;
    }

    const isPaused = status.paused;
    const relayError = status.relay.enabled && status.relay.state === 'error';
    const relayConnecting = status.relay.enabled && status.relay.state === 'connecting';

    const dotTone: StatusTone = isPaused
        ? 'neutral'
        : relayError
            ? 'warning'
            : relayConnecting
                ? 'info'
                : 'success';

    const pillLabel = isPaused
        ? '手机已暂停'
        : relayError
            ? '中继异常'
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
        } catch (err) {
            message.error(formatErrorMessage('生成配对码失败', err));
        } finally {
            setPairBusy(false);
        }
    };

    const localFallbackUrl = status.port && pairing
        ? `http://127.0.0.1:${status.port}/?pair=${pairing.code}`
        : null;
    const qrTarget = pairing ? (pairing.pairUrl ?? localFallbackUrl) : null;
    const isExpired = Boolean(pairing && remainingSec <= 0);

    const content = (
        <div className="w-[280px] space-y-3">
            <div className="flex items-center justify-between gap-2">
                <StatusDot tone={dotTone} pulse={relayConnecting}>
                    <span className="font-medium text-body">
                        {isPaused ? '手机查看已暂停' : '正在对手机开放（只读）'}
                    </span>
                </StatusDot>
                <Switch
                    size="small"
                    checked={!isPaused}
                    loading={toggling}
                    onChange={handleToggleEnabled}
                />
            </div>

            <div className="rounded-md border border-default surface-inset px-2.5 py-2 space-y-1 text-aux">
                <div className="flex items-center justify-between">
                    <span className="text-3">本机端口</span>
                    <span className="font-mono text-1">127.0.0.1:{status.port}</span>
                </div>
                <div className="flex items-center justify-between">
                    <span className="text-3">已配对设备</span>
                    <span className="font-mono text-1">{status.deviceCount} 台</span>
                </div>
                <div className="flex items-center justify-between">
                    <span className="text-3">中继通道</span>
                    <span className="text-1">
                        {status.relay.enabled
                            ? (status.relay.state === 'connected'
                                ? '已连接'
                                : status.relay.state === 'connecting'
                                    ? '连接中…'
                                    : '异常')
                            : (status.publicUrl ? '外部隧道' : '未配置公网地址')}
                    </span>
                </div>
            </div>

            {pairing && (
                <div className="rounded-md border border-default p-2.5 flex flex-col items-center gap-2 text-center vp-reveal-down">
                    {qrTarget && (
                        <QRCode
                            type="svg"
                            size={140}
                            bordered={false}
                            value={qrTarget}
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
                            尚未配置公网中继，二维码仅限本机测试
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
                    {pairing ? '刷新配对码' : '扫码配对'}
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
                if (!next) setPairing(null);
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
                            : relayError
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
