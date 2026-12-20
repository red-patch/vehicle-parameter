import React from 'react';
import {
    formatSnapshotClock,
    MAX_OFFLINE_SNAPSHOTS,
    type MobileThemePref,
} from '../storage';
import type { MobileDeviceSession, OfflineSnapshot } from '../types';
import { IconGauge, IconRefresh } from './Icons';

interface SettingsViewProps {
    device: MobileDeviceSession | null;
    connectionState: 'online' | 'offline' | 'paused';
    themePref: MobileThemePref;
    offlineEnabled: boolean;
    snapshots: Record<string, OfflineSnapshot>;
    onChangeTheme: (pref: MobileThemePref) => void;
    onToggleOfflineEnabled: (enabled: boolean) => void;
    onOpenSnapshot: (snap: OfflineSnapshot) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onPurgeAllSnapshots: () => void;
    onReconnect: () => void;
    onOpenPerfDiagnostics: () => void;
}

const SettingsView: React.FC<SettingsViewProps> = ({
    device,
    connectionState,
    themePref,
    offlineEnabled,
    snapshots,
    onChangeTheme,
    onToggleOfflineEnabled,
    onOpenSnapshot,
    onRemoveSnapshot,
    onPurgeAllSnapshots,
    onReconnect,
    onOpenPerfDiagnostics,
}) => {
    const snapList = Object.values(snapshots).sort((a, b) => b.savedAtMs - a.savedAtMs);

    return (
        <div>
            <header className="m-header">
                <h1 className="m-title">本机与离线</h1>
                <div className="m-subtitle">只读远程视图 · 数据主权归属桌面端 VPW</div>
            </header>

            <main className="m-content" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <section className="m-card">
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>桌面连接状态</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                {connectionState === 'online'
                                    ? '已连接电脑端实时只读服务'
                                    : connectionState === 'paused'
                                        ? '桌面端已暂停对手机开放'
                                        : '电脑端当前未在线'}
                            </div>
                        </div>
                        <button type="button" className="m-btn m-btn-sm" onClick={onReconnect}>
                            <IconRefresh size={14} />
                            <span>重连检查</span>
                        </button>
                    </div>
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>全链路性能诊断</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                实测中继 RTT 延迟、gzip 压缩比与 5 车并发对比耗时
                            </div>
                        </div>
                        <button
                            type="button"
                            className="m-btn m-btn-sm m-btn-soft"
                            onClick={onOpenPerfDiagnostics}
                        >
                            <IconGauge size={15} />
                            <span>开始诊断</span>
                        </button>
                    </div>
                    {device && (
                        <div className="m-setting-row">
                            <div>
                                <div style={{ fontWeight: 600 }}>已配对设备</div>
                                <div className="m-subtitle" style={{ marginTop: 2 }}>
                                    {device.name} · 令牌 ID {device.id}
                                </div>
                            </div>
                        </div>
                    )}
                </section>

                <section className="m-card">
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>界面外观</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                跟随系统或固定亮/暗色
                            </div>
                        </div>
                        <div className="m-seg" role="radiogroup" aria-label="界面外观">
                            {(['system', 'light', 'dark'] as const).map((opt) => (
                                <button
                                    key={opt}
                                    type="button"
                                    role="radio"
                                    aria-checked={themePref === opt}
                                    className={`m-seg-btn ${themePref === opt ? 'm-seg-btn-active' : ''}`}
                                    onClick={() => onChangeTheme(opt)}
                                >
                                    {opt === 'system' ? '自动' : opt === 'light' ? '亮色' : '暗色'}
                                </button>
                            ))}
                        </div>
                    </div>
                </section>

                <section className="m-card">
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>收藏车型离线只读快照</div>
                            <div className="m-subtitle" style={{ marginTop: 3 }}>
                                默认关闭。开启后可在详情页为最多 {MAX_OFFLINE_SNAPSHOTS} 台重点车保留只读快照，电脑合盖也能应急查阅；桌面撤销本设备后自动清空。
                            </div>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={offlineEnabled}
                            aria-label="切换收藏车型离线只读快照"
                            className="m-switch-hit"
                            onClick={() => onToggleOfflineEnabled(!offlineEnabled)}
                        >
                            <span className={`m-switch ${offlineEnabled ? 'm-switch-on' : ''}`} />
                        </button>
                    </div>

                    {offlineEnabled && (
                        <div style={{ paddingTop: 12 }}>
                            <div className="m-header-row" style={{ marginBottom: 8 }}>
                                <span className="m-subtitle">
                                    已缓存 {snapList.length} / {MAX_OFFLINE_SNAPSHOTS} 台
                                </span>
                                {snapList.length > 0 && (
                                    <button
                                        type="button"
                                        className="m-btn m-btn-sm m-btn-danger"
                                        onClick={onPurgeAllSnapshots}
                                    >
                                        一键清空
                                    </button>
                                )}
                            </div>
                            {snapList.length === 0 ? (
                                <div className="m-subtitle">
                                    暂无离线快照。进入任意车型详情页点「离线保留」即可保存。
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    {snapList.map((snap) => (
                                        <div
                                            key={snap.fileName}
                                            className="m-setting-row"
                                            style={{ padding: '8px 0' }}
                                        >
                                            <button
                                                type="button"
                                                className="m-asset-name"
                                                style={{ fontSize: "var(--fs-title)" }}
                                                onClick={() => onOpenSnapshot(snap)}
                                            >
                                                <div>{snap.productName}</div>
                                                <div className="m-subtitle">
                                                    同步于 {formatSnapshotClock(snap.savedAtMs)}
                                                </div>
                                            </button>
                                            <button
                                                type="button"
                                                className="m-btn m-btn-sm"
                                                onClick={() => onRemoveSnapshot(snap.fileName)}
                                            >
                                                移除
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </section>
            </main>
        </div>
    );
};

export default SettingsView;
