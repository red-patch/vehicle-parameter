import React, { useEffect, useState } from 'react';
import { Segmented, Switch, Typography, message } from 'antd';
import { IS_MAC, PLATFORM_COPY } from '../../../constants/copy';
import { isTauriEnv } from '../../../hooks/useMobileStatus';
import { formatErrorMessage } from '../../../utils/errorMessage';
import StatusDot, { type StatusTone } from '../../common/StatusDot';

const { Text, Title } = Typography;

export type CloseBehavior = 'smart' | 'always' | 'exit';

export interface BackgroundSettingsView {
    closeBehavior: CloseBehavior;
    confirmQuitWhenMobileRunning: boolean;
    hideDockWhenHidden: boolean;
    autoLaunch: boolean;
    autoLaunchSupported: boolean;
}

export interface BackgroundSettingsPatch {
    closeBehavior?: CloseBehavior;
    confirmQuitWhenMobileRunning?: boolean;
    hideDockWhenHidden?: boolean;
    autoLaunch?: boolean;
}

const DEFAULT_SETTINGS: BackgroundSettingsView = {
    closeBehavior: 'smart',
    confirmQuitWhenMobileRunning: true,
    hideDockWhenHidden: false,
    autoLaunch: false,
    autoLaunchSupported: true,
};

const CLOSE_BEHAVIOR_OPTIONS: Array<{ value: CloseBehavior; label: string }> = [
    { value: 'smart', label: '手机开放时转后台（推荐）' },
    { value: 'always', label: '始终转后台' },
    { value: 'exit', label: '直接退出' },
];

const STATUS_BADGE: Record<CloseBehavior, { tone: StatusTone; text: string }> = {
    smart: { tone: 'info', text: '手机开放时自动驻留' },
    always: { tone: 'success', text: `常驻${PLATFORM_COPY.trayName}` },
    exit: { tone: 'neutral', text: '关窗直接退出' },
};

/**
 * 后台运行与防误关设置卡片（设计：`docs/plans/2026-11-30-background-mode-design.md`）。
 * 独立于 MobileSection 保持单文件简洁，所有行为偏好由 Rust 持久化在本机应用数据目录。
 */
const BackgroundModeCard: React.FC = () => {
    const [settings, setSettings] = useState<BackgroundSettingsView>(DEFAULT_SETTINGS);
    const [loading, setLoading] = useState(true);
    const [savingKey, setSavingKey] = useState<string | null>(null);

    useEffect(() => {
        if (!isTauriEnv()) {
            setLoading(false);
            return;
        }
        let cancelled = false;
        const load = async () => {
            try {
                const { invoke } = await import('@tauri-apps/api/core');
                const view = await invoke<BackgroundSettingsView | null>('get_background_settings');
                if (!cancelled && view) {
                    setSettings(view);
                }
            } catch (err) {
                if (!cancelled) {
                    message.error(formatErrorMessage('读取后台模式配置失败', err));
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, []);

    const applyPatch = async (key: string, patch: BackgroundSettingsPatch, successMsg?: string) => {
        setSavingKey(key);
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const next = await invoke<BackgroundSettingsView | null>('set_background_settings', { patch });
            if (next) {
                setSettings(next);
            } else {
                setSettings((prev) => ({ ...prev, ...patch }));
            }
            if (successMsg) {
                message.success(successMsg);
            }
        } catch (err) {
            message.error(formatErrorMessage('更新后台模式配置失败', err));
        } finally {
            setSavingKey(null);
        }
    };

    const badge = STATUS_BADGE[settings.closeBehavior];

    return (
        <section
            aria-label="后台运行与防误关"
            className="rounded-lg border border-default surface-container p-4 space-y-3"
        >
            <div className="flex items-center justify-between gap-2">
                <Title level={5} className="!m-0">后台运行与防误关</Title>
                <StatusDot tone={badge.tone}>
                    <span className="text-aux">{badge.text}</span>
                </StatusDot>
            </div>

            <div className="space-y-1.5">
                <div className="text-body text-1">关闭主窗口时</div>
                <Segmented<CloseBehavior>
                    block
                    size="small"
                    disabled={loading || savingKey !== null}
                    value={settings.closeBehavior}
                    options={CLOSE_BEHAVIOR_OPTIONS}
                    onChange={(val) => void applyPatch('closeBehavior', { closeBehavior: val })}
                />
                <div className="text-caption text-3">
                    {settings.closeBehavior === 'smart' &&
                        `手机服务正在开放时，关闭窗口会隐藏到${PLATFORM_COPY.trayName}，保持手机不断连。`}
                    {settings.closeBehavior === 'always' &&
                        `无论手机服务是否开启，关闭窗口都会藏入${PLATFORM_COPY.trayName}以便随时秒开。`}
                    {settings.closeBehavior === 'exit' &&
                        '关闭窗口将直接退出桌面端，手机查看会随之停止。'}
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-default">
                <div className="flex items-center justify-between gap-2">
                    <div>
                        <div className="text-body text-1">退出前二次确认</div>
                        <div className="text-caption text-3">手机开放中按退出时默认提示转为后台</div>
                    </div>
                    <Switch
                        size="small"
                        aria-label="退出前二次确认"
                        checked={settings.confirmQuitWhenMobileRunning}
                        loading={savingKey === 'confirmQuit'}
                        disabled={loading || (savingKey !== null && savingKey !== 'confirmQuit')}
                        onChange={(v) =>
                            void applyPatch('confirmQuit', { confirmQuitWhenMobileRunning: v })
                        }
                    />
                </div>

                <div className="flex items-center justify-between gap-2">
                    <div>
                        <div className="text-body text-1">开机自动在后台启动</div>
                        <div className="text-caption text-3">
                            登录后静默驻留{PLATFORM_COPY.trayName}并恢复服务
                        </div>
                    </div>
                    <Switch
                        size="small"
                        aria-label="开机自动在后台启动"
                        checked={settings.autoLaunch}
                        loading={savingKey === 'autoLaunch'}
                        disabled={
                            loading ||
                            !settings.autoLaunchSupported ||
                            (savingKey !== null && savingKey !== 'autoLaunch')
                        }
                        onChange={(v) =>
                            void applyPatch(
                                'autoLaunch',
                                { autoLaunch: v },
                                v ? '已开启开机后台自启' : '已关闭开机后台自启',
                            )
                        }
                    />
                </div>

                {IS_MAC && (
                    <div className="flex items-center justify-between gap-2 sm:col-span-2">
                        <div>
                            <div className="text-body text-1">
                                转入后台时隐藏{PLATFORM_COPY.dockName}图标
                            </div>
                            <div className="text-caption text-3">
                                仅保留{PLATFORM_COPY.trayName}图标，防止切换应用时误按退出
                            </div>
                        </div>
                        <Switch
                            size="small"
                            aria-label={`转入后台时隐藏${PLATFORM_COPY.dockName}图标`}
                            checked={settings.hideDockWhenHidden}
                            loading={savingKey === 'hideDock'}
                            disabled={loading || (savingKey !== null && savingKey !== 'hideDock')}
                            onChange={(v) =>
                                void applyPatch('hideDock', { hideDockWhenHidden: v })
                            }
                        />
                    </div>
                )}
            </div>

            <Text type="secondary" className="block text-caption">
                若电脑合盖或进入深度睡眠，系统会暂停网络，唤醒后中继将自动重连。
            </Text>
        </section>
    );
};

export default BackgroundModeCard;
