import React, { useEffect, useState } from 'react';
import {
    Button,
    Collapse,
    Input,
    InputNumber,
    Modal,
    Popconfirm,
    QRCode,
    Space,
    Switch,
    Tooltip,
    Typography,
    message,
} from 'antd';
import {
    DeleteOutlined,
    MobileOutlined,
    QrcodeOutlined,
    ReloadOutlined,
    SafetyCertificateOutlined,
} from '@ant-design/icons';
import {
    formatDeviceTimestamp,
    formatRemainingCountdown,
    isTauriEnv,
    useMobileStatus,
    type PairingCodeInfo,
} from '../../../hooks/useMobileStatus';
import { useVehicleStore } from '../../../store/vehicleStore';
import { formatErrorMessage } from '../../../utils/errorMessage';
import { LIBRARY_PATH_MISSING_TEXT, openLibraryPathSettings } from '../../../utils/libraryPathPrompt';
import { resolveMobileAccessInfo } from '../../../utils/mobileAccessInfo';
import StatusDot, { type StatusTone } from '../../common/StatusDot';
import BackgroundModeCard from './BackgroundModeCard';
import MobileAccessCard from './MobileAccessCard';

const { Text, Title } = Typography;

const RELAY_STATE_META: Record<string, { text: string; tone: StatusTone }> = {
    connected: { text: '已连接', tone: 'success' },
    connecting: { text: '正在连接…', tone: 'info' },
    error: { text: '连接异常', tone: 'danger' },
    idle: { text: '未连接', tone: 'neutral' },
    disabled: { text: '已停用', tone: 'neutral' },
};

/**
 * 手机查看 2.0 设置面板（设计：`docs/plans/2026-11-22-mobile-viewer-v2-design.md`）：
 * - 自建中继为主路径，Cloudflare / 自定义隧道与本地端口收拢至底部折叠区
 * - 本地零联网 SVG 二维码 + 10 分钟实时倒计时
 * - 实时监听后端事件，展示已配对设备清单与单设备撤销
 * - 严格守住 ADR-0004 三条不变式（仅 127.0.0.1 / 严格只读 / 每设备独立令牌）
 */
const MobileSection: React.FC = () => {
    const assetLibraryPath = useVehicleStore((s) => s.assetLibraryPath);
    const { status, loading, refresh } = useMobileStatus(assetLibraryPath);

    const [busy, setBusy] = useState(false);
    const [pairing, setPairing] = useState<PairingCodeInfo | null>(null);
    const [pairBusy, setPairBusy] = useState(false);
    const [remainingSec, setRemainingSec] = useState(0);

    const [relayDraft, setRelayDraft] = useState('');
    const [relayKeyDraft, setRelayKeyDraft] = useState('');
    const [relayBusy, setRelayBusy] = useState(false);
    const [urlDraft, setUrlDraft] = useState('');
    const [portDraft, setPortDraft] = useState<number>(17890);
    const [advancedBusy, setAdvancedBusy] = useState(false);

    useEffect(() => {
        if (!status) return;
        setRelayDraft((prev) => (prev === '' && status.relay.url ? status.relay.url : status.relay.url ?? prev));
        setUrlDraft(status.manualPublicUrl ?? '');
        setPortDraft(status.preferredPort || 17890);
    }, [status]);

    useEffect(() => {
        if (!pairing) {
            setRemainingSec(0);
            return;
        }
        const tick = () => {
            setRemainingSec(Math.max(0, Math.ceil((pairing.expiresAtMs - Date.now()) / 1000)));
        };
        tick();
        const timer = window.setInterval(tick, 1000);
        return () => window.clearInterval(timer);
    }, [pairing]);

    const warnNeedLibraryPath = () => {
        message.warning({
            key: 'mobile-library-path-missing',
            content: (
                <span>
                    {LIBRARY_PATH_MISSING_TEXT}
                    <Button
                        type="link"
                        size="small"
                        onClick={() => {
                            message.destroy('mobile-library-path-missing');
                            openLibraryPathSettings();
                        }}
                    >
                        去设置
                    </Button>
                </span>
            ),
        });
    };

    const startServer = async () => {
        if (!assetLibraryPath) {
            warnNeedLibraryPath();
            return;
        }
        setBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const port = await invoke<number>('start_mobile_server', { libraryPath: assetLibraryPath });
            message.success(`手机只读服务已就绪（127.0.0.1:${port}）`);
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('启动失败', e));
        } finally {
            setBusy(false);
        }
    };

    const setEnabled = async (enabled: boolean) => {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_server_enabled', { enabled });
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('切换开放状态失败', e));
        }
    };

    const setAutoStart = async (autoStart: boolean) => {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_auto_start', { autoStart });
            message.success(autoStart ? '已开启应用启动自动运行' : '已关闭启动自动运行');
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('更新自动启动失败', e));
        }
    };

    const setAllowLabWrites = async (enabled: boolean) => {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_allow_lab_writes', { enabled });
            message.success(enabled ? '已允许远程保存设计与仿真方案' : '已切换为全量只读模式');
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('更新远程保存权限失败', e));
        }
    };

    const generateCode = async () => {
        setPairBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const info = await invoke<PairingCodeInfo>('create_mobile_pairing_code');
            setPairing(info);
        } catch (e) {
            message.error(formatErrorMessage('生成配对码失败', e));
        } finally {
            setPairBusy(false);
        }
    };

    const connectRelay = async () => {
        const url = relayDraft.trim();
        if (!url) {
            message.warning('请填写中继服务器地址');
            return;
        }
        if (!assetLibraryPath) {
            warnNeedLibraryPath();
            return;
        }
        setRelayBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            // 若本机只读服务还没启动，顺手一并拉起，减少一步操作
            if (!status?.running) {
                await invoke<number>('start_mobile_server', { libraryPath: assetLibraryPath });
            }
            // 注册密钥留空时传 null（保持已保存密钥不变，换 quick tunnel 域名免重填）
            const trimmedKey = relayKeyDraft.trim();
            await invoke('set_mobile_relay', {
                url,
                registerKey: trimmedKey ? trimmedKey : null,
                libraryPath: assetLibraryPath,
            });
            setRelayKeyDraft('');
            message.success('已保存中继配置，正在建立出站连接');
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('连接中继失败', e));
        } finally {
            setRelayBusy(false);
        }
    };

    const disconnectRelay = async () => {
        setRelayBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_relay', {
                url: null,
                registerKey: null,
                libraryPath: assetLibraryPath ?? null,
            });
            message.success('已断开自建中继');
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('断开中继失败', e));
        } finally {
            setRelayBusy(false);
        }
    };

    const rotateRelayToken = () => {
        Modal.confirm({
            title: '更换中继路由令牌？',
            content: '旧的手机访问地址会立即失效，所有手机需重新扫码配对。',
            okText: '确认更换',
            okType: 'danger',
            cancelText: '取消',
            onOk: async () => {
                try {
                    const { invoke } = await import('@tauri-apps/api/core');
                    await invoke('regenerate_mobile_relay_token', {
                        libraryPath: assetLibraryPath ?? null,
                    });
                    setPairing(null);
                    message.success('已更换中继令牌，请重新生成二维码扫码');
                    await refresh();
                } catch (e) {
                    message.error(formatErrorMessage('更换令牌失败', e));
                }
            },
        });
    };

    const savePublicUrl = async () => {
        setAdvancedBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_public_url', { url: urlDraft.trim() || null });
            message.success(urlDraft.trim() ? '已保存外部隧道地址' : '已清除外部隧道地址');
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('保存公网地址失败', e));
        } finally {
            setAdvancedBusy(false);
        }
    };

    const savePreferredPort = async () => {
        setAdvancedBusy(true);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('set_mobile_preferred_port', { port: portDraft });
            message.success('已保存首选本机端口（下次启动服务生效）');
            await refresh();
        } catch (e) {
            message.error(formatErrorMessage('保存端口失败', e));
        } finally {
            setAdvancedBusy(false);
        }
    };

    const revokeOne = async (deviceId: string, name: string) => {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const removed = await invoke<boolean>('revoke_mobile_device', { deviceId });
            if (removed) {
                message.success(`已撤销设备「${name}」`);
                await refresh();
            }
        } catch (e) {
            message.error(formatErrorMessage('撤销设备失败', e));
        }
    };

    const revokeAll = () => {
        Modal.confirm({
            title: '撤销全部已配对设备？',
            content: '所有手机会立刻失去访问权限，并清除移动端本地离线快照，需重新扫码配对。',
            okText: '全部撤销',
            okType: 'danger',
            cancelText: '取消',
            onOk: async () => {
                try {
                    const { invoke } = await import('@tauri-apps/api/core');
                    const n = await invoke<number>('revoke_all_mobile_devices');
                    message.success(`已撤销 ${n} 台设备`);
                    await refresh();
                } catch (e) {
                    message.error(formatErrorMessage('撤销失败', e));
                }
            },
        });
    };

    if (!isTauriEnv()) {
        return <Text type="secondary">手机查看仅桌面端可用。</Text>;
    }

    const relayMeta = status?.relay
        ? (RELAY_STATE_META[status.relay.state] ?? { text: status.relay.state, tone: 'neutral' as StatusTone })
        : null;

    const localFallbackUrl = status?.port && pairing
        ? `http://127.0.0.1:${status.port}/?pair=${pairing.code}`
        : null;
    const qrValue = pairing ? (pairing.pairUrl ?? localFallbackUrl) : null;
    const pairingExpired = Boolean(pairing && remainingSec <= 0);
    const devices = status?.devices ?? [];
    const accessInfo = resolveMobileAccessInfo(status);
    const activeRelayUrl = (status?.relay.enabled ? status.relay.url : relayDraft)?.trim() ?? '';
    const isHttpRelay = /^http:\/\//i.test(activeRelayUrl);

    return (
        <div className="space-y-5">
            {/* 1. 服务状态总览 */}
            <section className="rounded-lg border border-default surface-container p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                        <Title level={5} className="!m-0">只读服务状态</Title>
                        {status?.running ? (
                            <StatusDot tone={status.paused ? 'neutral' : 'success'}>
                                <span className="text-aux">
                                    {status.paused ? '已暂停' : `运行中 · 127.0.0.1:${status.port}`}
                                </span>
                            </StatusDot>
                        ) : (
                            <StatusDot tone="neutral">
                                <span className="text-aux">未启动</span>
                            </StatusDot>
                        )}
                    </div>
                    <Space size="small">
                        <Tooltip title="刷新状态">
                            <Button
                                size="small"
                                icon={<ReloadOutlined spin={loading} />}
                                onClick={() => void refresh()}
                            />
                        </Tooltip>
                        {!status?.running && (
                            <Button size="small" type="primary" loading={busy} onClick={() => void startServer()}>
                                启动服务
                            </Button>
                        )}
                    </Space>
                </div>

                {status?.mobileUiVersion && (
                    <div className="flex items-center justify-between gap-2 text-aux">
                        <span className="text-3">移动端前端版本（与手机端核对）</span>
                        <span className="font-mono text-1 tabular-nums">{status.mobileUiVersion}</span>
                    </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-default">
                    <div className="flex items-center justify-between gap-2">
                        <div>
                            <div className="text-body text-1">对手机开放访问</div>
                            <div className="text-caption text-3">暂停后手机立即显示离线提示</div>
                        </div>
                        <Switch
                            size="small"
                            checked={Boolean(status?.running && !status.paused)}
                            disabled={!status?.running}
                            onChange={(v) => void setEnabled(v)}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        <div>
                            <div className="text-body text-1">启动应用时自动运行</div>
                            <div className="text-caption text-3">打开桌面端后自动恢复服务与中继</div>
                        </div>
                        <Switch
                            size="small"
                            checked={Boolean(status?.autoStart)}
                            onChange={(v) => void setAutoStart(v)}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2 sm:col-span-2 pt-2 border-t border-default">
                        <div>
                            <div className="text-body text-1">允许远程保存设计与仿真</div>
                            <div className="text-caption text-3">远程保存月台适配、货箱设计与智驾场景（车型主库始终只读）</div>
                        </div>
                        <Switch
                            size="small"
                            checked={status?.allowLabWrites ?? true}
                            onChange={(v) => void setAllowLabWrites(v)}
                        />
                    </div>
                </div>

                <div className="flex items-center gap-1.5 text-caption text-3 pt-1">
                    <SafetyCertificateOutlined />
                    <span>仅监听本机回环 127.0.0.1 · 车型主库严格只读 · 仿真方案受控写入 · 每台设备独立令牌</span>
                </div>
            </section>

            {/* 1.2 访问入口与隧道地址速览 */}
            <MobileAccessCard status={status} />

            {/* 1.5 后台运行与防误关 */}
            <BackgroundModeCard />

            {/* 2. 自建中继（主路径） */}
            <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                    <Title level={5} className="!m-0">自建中继（推荐）</Title>
                    {status?.relay.configured && relayMeta && (
                        <StatusDot tone={relayMeta.tone}>
                            <span className="text-aux">{relayMeta.text}</span>
                        </StatusDot>
                    )}
                </div>
                <Text type="secondary" className="block text-aux">
                    连接到你部署的中继服务器。桌面主动出站连入，无需公网端口或额外客户端，国内网络直连稳定。
                </Text>
                <Space.Compact style={{ width: '100%' }}>
                    <Input
                        placeholder="https://relay.example.com 或 http://IP:端口"
                        value={relayDraft}
                        disabled={status?.relay.enabled}
                        onChange={(e) => setRelayDraft(e.target.value)}
                    />
                    {status?.relay.enabled ? (
                        <Button loading={relayBusy} onClick={() => void disconnectRelay()}>
                            断开
                        </Button>
                    ) : (
                        <Button type="primary" loading={relayBusy} onClick={() => void connectRelay()}>
                            连接中继
                        </Button>
                    )}
                </Space.Compact>

                {!status?.relay.enabled && (
                    <Input.Password
                        placeholder={
                            status?.relay.hasRegisterKey
                                ? '已保存注册密钥（留空沿用原密钥，填写新值将覆盖）'
                                : '注册密钥（可选，中继启用注册鉴权时填写）'
                        }
                        value={relayKeyDraft}
                        onChange={(e) => setRelayKeyDraft(e.target.value)}
                    />
                )}

                {status?.relay.hasRegisterKey && status.relay.enabled && (
                    <Text type="secondary" className="block text-caption">
                        已启用注册密钥鉴权（断开换域名时自动沿用，无需重复粘贴）
                    </Text>
                )}

                {isHttpRelay && (
                    <div className="text-caption text-warning-text">
                        当前使用 HTTP 明文连接：配对码、设备令牌与车型参数未加密传输，且移动端离线缓存（PWA）不可用；仅建议个人自用或内网环境。
                    </div>
                )}

                {status?.relay.enabled && status.relay.message && (
                    <Text type="secondary" className="block text-caption">
                        {status.relay.message}
                    </Text>
                )}

                {status?.relay.enabled && status.publicUrl && (
                    <div className="flex items-center justify-between gap-2 pt-1">
                        <Text type="secondary" className="text-caption">
                            若访问链接疑似泄露，可更换路由令牌作废旧链接（需重新扫码配对）。
                        </Text>
                        <Button size="small" danger type="text" onClick={rotateRelayToken}>
                            更换令牌
                        </Button>
                    </div>
                )}
            </section>

            {/* 3. 配对手机（本地零联网二维码 + 倒计时） */}
            <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                    <Title level={5} className="!m-0">配对手机</Title>
                    <Button
                        size="small"
                        icon={<QrcodeOutlined />}
                        loading={pairBusy}
                        disabled={!status?.running}
                        onClick={() => void generateCode()}
                    >
                        {pairing ? '重新生成配对码' : '生成配对二维码'}
                    </Button>
                </div>
                <Text type="secondary" className="block text-aux">
                    生成一次性 8 位配对码（10 分钟有效，用过即废）。手机微信或系统相机扫码即可自动完成绑定。
                </Text>

                {pairing && (
                    <div className="rounded-lg border border-default surface-container p-4 flex flex-col sm:flex-row items-center gap-4">
                        <div className="shrink-0">
                            {qrValue ? (
                                <QRCode
                                    type="svg"
                                    size={148}
                                    bordered={false}
                                    value={qrValue}
                                    status={pairingExpired ? 'expired' : 'active'}
                                    onRefresh={() => void generateCode()}
                                />
                            ) : null}
                        </div>
                        <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex items-center gap-2.5 flex-wrap">
                                <span className="font-mono text-lg font-semibold tracking-widest text-1">
                                    {pairing.code}
                                </span>
                                <StatusDot tone={pairingExpired ? 'danger' : 'info'}>
                                    <span className="text-aux font-mono tabular-nums">
                                        {pairingExpired
                                            ? '已过期'
                                            : `剩余 ${formatRemainingCountdown(remainingSec)}`}
                                    </span>
                                </StatusDot>
                            </div>
                            {pairing.pairUrl ? (
                                <div className="space-y-1">
                                    <div className="text-caption text-3">配对直达链接（手机打开自动绑定）</div>
                                    <Text copyable={{ text: pairing.pairUrl }} className="text-caption break-all">
                                        {pairing.pairUrl}
                                    </Text>
                                </div>
                            ) : (
                                <div className="space-y-1">
                                    <div className="text-caption text-warning-text">
                                        尚未配置公网中继或隧道地址，当前二维码仅限本机浏览器调试
                                    </div>
                                    {localFallbackUrl && (
                                        <Text copyable={{ text: localFallbackUrl }} className="text-caption break-all">
                                            {localFallbackUrl}
                                        </Text>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </section>

            {/* 4. 已配对设备列表（支持单设备撤销） */}
            <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                    <Title level={5} className="!m-0">
                        已配对设备 <span className="text-aux font-normal text-3 tabular-nums">{devices.length}</span>
                    </Title>
                    <Button
                        size="small"
                        danger
                        type="text"
                        disabled={devices.length === 0}
                        onClick={revokeAll}
                    >
                        撤销全部
                    </Button>
                </div>

                {devices.length === 0 ? (
                    <div className="rounded-md border border-default surface-inset px-3 py-3 text-aux text-3">
                        暂无已配对设备。点击上方「生成配对二维码」完成首台手机绑定。
                    </div>
                ) : (
                    <div className="rounded-lg border border-default divide-y divide-[var(--border-default)] overflow-hidden">
                        {devices.map((dev) => (
                            <div
                                key={dev.id}
                                className="px-3 py-2.5 flex items-center justify-between gap-3 surface-container"
                            >
                                <div className="min-w-0 flex items-center gap-2.5">
                                    <MobileOutlined className="text-3 shrink-0" />
                                    <div className="min-w-0">
                                        <div className="text-body font-medium text-1 truncate">{dev.name}</div>
                                        <div className="text-caption text-3 flex items-center gap-3 flex-wrap">
                                            <span>配对：{formatDeviceTimestamp(dev.createdAtMs)}</span>
                                            <span>最近活跃：{formatDeviceTimestamp(dev.lastSeenAtMs)}</span>
                                        </div>
                                    </div>
                                </div>
                                <Popconfirm
                                    title={`撤销设备「${dev.name}」？`}
                                    description="撤销后该设备将立即无法访问资产数据。"
                                    okText="撤销"
                                    okType="danger"
                                    cancelText="取消"
                                    onConfirm={() => void revokeOne(dev.id, dev.name)}
                                >
                                    <Tooltip title="撤销此设备">
                                        <Button
                                            size="small"
                                            type="text"
                                            icon={<DeleteOutlined />}
                                            aria-label={`撤销设备 ${dev.name}`}
                                        />
                                    </Tooltip>
                                </Popconfirm>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {/* 5. 其他隧道与高级配置（默认折叠） */}
            <Collapse
                ghost
                size="small"
                items={[
                    {
                        key: 'advanced',
                        label: <span className="text-aux text-2">其他隧道与高级配置（Cloudflare 隧道 / 本地端口）</span>,
                        children: (
                            <div className="space-y-4 pt-1">
                                <div className="space-y-1.5">
                                    <div className="text-body text-1">外部隧道公网地址</div>
                                    {status?.relay.enabled ? (
                                        <Text type="secondary" className="block text-caption">
                                            当前已启用自建中继，公网地址由中继提供；断开中继后可改用外部隧道地址。
                                        </Text>
                                    ) : (
                                        <>
                                            <Text type="secondary" className="block text-caption">
                                                若使用 Cloudflare Named Tunnel 或自有反向代理指向本机端口，可在此填写对外 HTTPS 地址。
                                            </Text>
                                            <Space.Compact style={{ width: '100%' }}>
                                                <Input
                                                    placeholder="https://vp-mobile.example.com"
                                                    value={urlDraft}
                                                    onChange={(e) => setUrlDraft(e.target.value)}
                                                />
                                                <Button loading={advancedBusy} onClick={() => void savePublicUrl()}>
                                                    保存
                                                </Button>
                                            </Space.Compact>
                                            {accessInfo.cloudflaredCommand && (
                                                <div className="rounded-md border border-default surface-inset px-2.5 py-2 space-y-1">
                                                    <div className="text-caption text-3">Cloudflare 具名隧道启动命令参考</div>
                                                    <Text
                                                        copyable={{ text: accessInfo.cloudflaredCommand }}
                                                        className="font-mono text-caption break-all"
                                                    >
                                                        {accessInfo.cloudflaredCommand}
                                                    </Text>
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <div className="text-body text-1">首选本机监听端口</div>
                                    <Text type="secondary" className="block text-caption">
                                        仅监听 127.0.0.1（默认 17890，被占用时自动顺延分配）。固定端口便于外部隧道长期指向。
                                    </Text>
                                    <Space size="small">
                                        <InputNumber
                                            min={1024}
                                            max={65535}
                                            value={portDraft}
                                            onChange={(v) => {
                                                if (typeof v === 'number') setPortDraft(v);
                                            }}
                                            style={{ width: 140 }}
                                        />
                                        <Button loading={advancedBusy} onClick={() => void savePreferredPort()}>
                                            保存端口
                                        </Button>
                                    </Space>
                                </div>
                            </div>
                        ),
                    },
                ]}
            />
        </div>
    );
};

export default MobileSection;
