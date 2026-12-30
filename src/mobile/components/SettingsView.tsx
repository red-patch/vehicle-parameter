import { scrollPanelTo } from '../localScroll';
import React from 'react';
import type { LayoutOverride, RailOverride, ShellModePreference } from '../hooks/useMobileViewport';
import {
    formatBytesMB,
    type LabsCacheStatus,
    type LabsPreloadProgress,
} from '../labs/labsCacheManager';
import {
    formatSnapshotClock,
    MAX_OFFLINE_SNAPSHOTS,
    type MobileThemePref,
} from '../storage';
import { formatStorageBytes, type StorageHealthSnapshot } from '../storageHealth';
import type { MobileDeviceSession, OfflineSnapshot } from '../types';
import { MOBILE_VERSION_BADGE, type RemoteVersionInfo } from '../version';
import { IconChevronLeft, IconGauge, IconLink, IconRefresh } from './Icons';

interface SettingsViewProps {
    device: MobileDeviceSession | null;
    connectionState: 'online' | 'offline' | 'paused' | 'unpaired';
    themePref: MobileThemePref;
    layoutOverride?: LayoutOverride;
    railOverride?: RailOverride;
    shellModePref?: ShellModePreference;
    offlineEnabled: boolean;
    snapshots: Record<string, OfflineSnapshot>;
    labsCacheStatus?: LabsCacheStatus | null;
    labsPreloading?: boolean;
    labsPreloadProgress?: LabsPreloadProgress | null;
    remoteVersion?: RemoteVersionInfo | null;
    hasNewBuild?: boolean;
    checkingUpdate?: boolean;
    storageHealth?: StorageHealthSnapshot | null;
    onBack?: () => void;
    onChangeTheme: (pref: MobileThemePref) => void;
    onChangeLayoutOverride?: (pref: LayoutOverride) => void;
    onChangeRailOverride?: (pref: RailOverride) => void;
    onChangeShellModePref?: (pref: ShellModePreference) => void;
    onToggleOfflineEnabled: (enabled: boolean) => void;
    onOpenSnapshot: (snap: OfflineSnapshot) => void;
    onRemoveSnapshot: (fileName: string) => void;
    onPurgeAllSnapshots: () => void;
    onPreloadAllLabs?: () => void;
    onClearLabsCache?: () => void;
    onCheckUpdate?: () => void;
    onRequestPersistStorage?: () => void;
    onForceRefresh?: () => void;
    onReconnect: () => void;
    onOpenPairing?: () => void;
    onOpenPerfDiagnostics: () => void;
}

const SettingsView: React.FC<SettingsViewProps> = ({
    device,
    connectionState,
    themePref,
    layoutOverride = 'auto',
    railOverride = 'auto',
    shellModePref = 'auto',
    offlineEnabled,
    snapshots,
    labsCacheStatus = null,
    labsPreloading = false,
    labsPreloadProgress = null,
    remoteVersion = null,
    hasNewBuild = false,
    checkingUpdate = false,
    storageHealth = null,
    onBack,
    onChangeTheme,
    onChangeLayoutOverride,
    onChangeRailOverride,
    onChangeShellModePref,
    onToggleOfflineEnabled,
    onOpenSnapshot,
    onRemoveSnapshot,
    onPurgeAllSnapshots,
    onPreloadAllLabs,
    onClearLabsCache,
    onCheckUpdate,
    onRequestPersistStorage,
    onForceRefresh,
    onReconnect,
    onOpenPairing,
    onOpenPerfDiagnostics,
}) => {
    const snapList = Object.values(snapshots).sort((a, b) => b.savedAtMs - a.savedAtMs);
    const preloadPct =
        labsPreloadProgress && labsPreloadProgress.totalBytes > 0
            ? Math.min(100, Math.round((labsPreloadProgress.doneBytes / labsPreloadProgress.totalBytes) * 100))
            : 0;

    return (
        <div className="m-settings-page">
            <header className="m-header">
                <div className="m-header-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        {onBack && (
                            <button type="button" className="m-btn m-btn-sm" onClick={onBack}>
                                <IconChevronLeft size={16} />
                                <span>返回</span>
                            </button>
                        )}
                        <div style={{ minWidth: 0 }}>
                            <h1 className="m-title">设置与离线</h1>
                            <div className="m-subtitle">当前版本 {MOBILE_VERSION_BADGE}</div>
                        </div>
                    </div>
                </div>
            </header>

            <div className="m-settings-body">
            <nav aria-label="设置分区">
                {['连接', '外观', '存储', '仿真缓存', '离线车型'].map((label, index) => (
                    <button type="button" key={label} aria-controls={`pref-${index}`} onClick={(event) => {
                        const section = document.getElementById(`pref-${index}`);
                        scrollPanelTo(section);
                        if (event.detail === 0) section?.focus({ preventScroll: true });
                    }}>{label}</button>
                ))}
            </nav>
            <main className="m-content">
                <section className="m-card" id="pref-0" tabIndex={-1}>
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>桌面连接状态</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                {connectionState === 'online'
                                    ? '已连接电脑端实时只读服务'
                                    : connectionState === 'paused'
                                        ? '桌面端已暂停对手机开放'
                                        : connectionState === 'unpaired'
                                            ? '尚未配对桌面端（离线功能照常可用）'
                                            : '电脑端当前未在线'}
                            </div>
                        </div>
                        {connectionState === 'unpaired' && onOpenPairing ? (
                            <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={onOpenPairing}>
                                <IconLink size={14} />
                                <span>扫码配对</span>
                            </button>
                        ) : (
                            <button type="button" className="m-btn m-btn-sm" onClick={onReconnect}>
                                <IconRefresh size={14} />
                                <span>重连检查</span>
                            </button>
                        )}
                    </div>
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>前端版本</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                {MOBILE_VERSION_BADGE}
                                {hasNewBuild && remoteVersion
                                    ? ` · 发现新版 ${remoteVersion.buildId}`
                                    : hasNewBuild
                                        ? ' · 发现新版'
                                        : ' · 更新保留调研与收藏'}
                            </div>
                        </div>
                        <div className="m-setting-actions">
                            {onCheckUpdate && (
                                <button
                                    type="button"
                                    className="m-btn m-btn-sm"
                                    disabled={checkingUpdate}
                                    onClick={onCheckUpdate}
                                >
                                    <span>{checkingUpdate ? '检查中…' : '检查更新'}</span>
                                </button>
                            )}
                            {onForceRefresh && (
                                <button
                                    type="button"
                                    className={`m-btn m-btn-sm ${hasNewBuild ? 'm-btn-primary' : ''}`}
                                    onClick={onForceRefresh}
                                >
                                    <IconRefresh size={14} />
                                    <span>{hasNewBuild ? '立即更新' : '强制更新'}</span>
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>连接速度</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                检查网络延迟和多车对比速度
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

                <section className="m-card" id="pref-1" tabIndex={-1}>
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
                    {onChangeShellModePref && (
                        <div className="m-setting-row">
                            <div>
                                <div style={{ fontWeight: 600 }}>视图模式</div>
                                <div className="m-subtitle" style={{ marginTop: 2 }}>
                                    宽屏电脑自动展示完整桌面视图，手机保持移动三空间布局
                                </div>
                            </div>
                            <div className="m-seg" role="radiogroup" aria-label="视图模式">
                                {(['auto', 'desktop', 'mobile'] as const).map((opt) => (
                                    <button
                                        key={opt}
                                        type="button"
                                        role="radio"
                                        aria-checked={shellModePref === opt}
                                        className={`m-seg-btn ${shellModePref === opt ? 'm-seg-btn-active' : ''}`}
                                        onClick={() => onChangeShellModePref(opt)}
                                    >
                                        {opt === 'auto' ? '自动' : opt === 'desktop' ? '桌面' : '移动'}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    {onChangeLayoutOverride && (
                        <div className="m-setting-row">
                            <div>
                                <div style={{ fontWeight: 600 }}>折叠屏布局模式</div>
                                <div className="m-subtitle" style={{ marginTop: 2 }}>
                                    展开时自动分栏，也可固定布局
                                </div>
                            </div>
                            <div className="m-seg" role="radiogroup" aria-label="折叠屏布局模式">
                                {(['auto', 'single', 'split'] as const).map((opt) => (
                                    <button
                                        key={opt}
                                        type="button"
                                        role="radio"
                                        aria-checked={layoutOverride === opt}
                                        className={`m-seg-btn ${layoutOverride === opt ? 'm-seg-btn-active' : ''}`}
                                        onClick={() => onChangeLayoutOverride(opt)}
                                    >
                                        {opt === 'auto' ? '自动' : opt === 'single' ? '单栏' : '双栏'}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    {onChangeRailOverride && (
                        <div className="m-setting-row">
                            <div>
                                <div style={{ fontWeight: 600 }}>内屏右侧避让</div>
                                <div className="m-subtitle" style={{ marginTop: 2 }}>
                                    iPhone Duo 内屏横屏避开右侧灵动岛与状态区，并将空间与仿真快捷操作移至右侧下方
                                </div>
                            </div>
                            <div className="m-seg" role="radiogroup" aria-label="内屏右侧避让">
                                {(['auto', 'on', 'off'] as const).map((opt) => (
                                    <button
                                        key={opt}
                                        type="button"
                                        role="radio"
                                        aria-checked={railOverride === opt}
                                        className={`m-seg-btn ${railOverride === opt ? 'm-seg-btn-active' : ''}`}
                                        onClick={() => onChangeRailOverride(opt)}
                                    >
                                        {opt === 'auto' ? '自动' : opt === 'on' ? '开启' : '关闭'}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </section>

                <section className="m-card" id="pref-2" tabIndex={-1}>
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>本机数据安全与存储</div>
                            <div className="m-subtitle" style={{ marginTop: 3 }}>
                                {storageHealth?.isStandalonePwa
                                    ? '已从主屏幕打开，请定期导出重要调研'
                                    : '请从同一入口打开，浏览器和主屏幕的数据可能不同'}
                            </div>
                        </div>
                    </div>

                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>存储保护</div>
                            <div className="m-subtitle" style={{ marginTop: 2 }}>
                                {storageHealth?.persisted === true
                                    ? '已启用存储保护，建议定期导出备份'
                                    : storageHealth?.supported === false
                                        ? '请定期导出备份，当前浏览器不支持存储保护'
                                        : '可申请存储保护，降低本机数据被清理的风险'}
                            </div>
                        </div>
                        {storageHealth?.supported !== false &&
                            storageHealth?.persisted !== true &&
                            onRequestPersistStorage && (
                                <button
                                    type="button"
                                    className="m-btn m-btn-sm m-btn-primary"
                                    onClick={onRequestPersistStorage}
                                >
                                    申请保护
                                </button>
                            )}
                    </div>

                    <div className="m-storage-meta">
                        <div className="m-header-row">
                            <span className="m-subtitle">
                                本机已用空间：{formatStorageBytes(storageHealth?.usageBytes ?? null)} /{' '}
                                {formatStorageBytes(storageHealth?.quotaBytes ?? null)}
                            </span>
                            {storageHealth?.usagePct !== null && storageHealth?.usagePct !== undefined && (
                                <span className="m-subtitle">{storageHealth.usagePct}%</span>
                            )}
                        </div>
                        {storageHealth?.usagePct !== null && storageHealth?.usagePct !== undefined && (
                            <div
                                className="m-preload-track"
                                role="progressbar"
                                aria-valuenow={storageHealth.usagePct}
                                aria-valuemin={0}
                                aria-valuemax={100}
                            >
                                <div
                                    className="m-preload-fill"
                                    style={{ width: `${storageHealth.usagePct}%` }}
                                />
                            </div>
                        )}
                        {storageHealth?.origin && (
                            <div className="m-storage-origin">
                                当前数据沙箱入口：{storageHealth.origin}（更换域名或端口会隔离为新库）
                            </div>
                        )}
                    </div>
                </section>

                <section className="m-card" id="pref-3" tabIndex={-1}>
                    <div className="m-setting-row">
                        <div>
                            <div style={{ fontWeight: 600 }}>仿真实验室离线缓存</div>
                            <div className="m-subtitle" style={{ marginTop: 3 }}>
                                {labsCacheStatus?.manifestAvailable
                                    ? `已缓存 ${labsCacheStatus.cachedCount} / ${labsCacheStatus.totalCount} 个分片 · ${formatBytesMB(labsCacheStatus.cachedBytes)} / ${formatBytesMB(labsCacheStatus.totalBytes)}（${labsCacheStatus.cachedLabIds.length} / 8 个实验室可离线直开）`
                                    : labsCacheStatus?.supported === false
                                        ? '当前浏览器不支持本地离线缓存'
                                        : '生产构建后可在此一键预载全部 8 个仿真实验室（出差前 Wi-Fi 下执行一次即可全程断网使用）'}
                            </div>
                        </div>
                    </div>

                    {labsPreloading && labsPreloadProgress && (
                        <div className="m-preload-bar" style={{ paddingTop: 8 }}>
                            <div className="m-subtitle">
                                正在预载… {preloadPct}%（{labsPreloadProgress.done}/{labsPreloadProgress.total}）
                            </div>
                            <div className="m-preload-track" role="progressbar" aria-valuenow={preloadPct} aria-valuemin={0} aria-valuemax={100}>
                                <div className="m-preload-fill" style={{ width: `${preloadPct}%` }} />
                            </div>
                        </div>
                    )}

                    {labsCacheStatus?.manifestAvailable && (onPreloadAllLabs || onClearLabsCache) && (
                        <div className="m-actions-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
                            {onPreloadAllLabs && (
                                <button
                                    type="button"
                                    className={`m-btn m-btn-sm ${labsCacheStatus.allCached ? 'm-btn-soft' : 'm-btn-primary'}`}
                                    disabled={labsPreloading || labsCacheStatus.allCached}
                                    onClick={onPreloadAllLabs}
                                >
                                    {labsPreloading
                                        ? '正在预载…'
                                        : labsCacheStatus.allCached
                                            ? '全部已离线可用'
                                            : `离线预载全部实验室（${formatBytesMB(labsCacheStatus.totalBytes)}）`}
                                </button>
                            )}
                            {onClearLabsCache && labsCacheStatus.cachedCount > 0 && (
                                <button
                                    type="button"
                                    className="m-btn m-btn-sm"
                                    disabled={labsPreloading}
                                    onClick={onClearLabsCache}
                                >
                                    清理实验室缓存
                                </button>
                            )}
                        </div>
                    )}
                </section>

                <section className="m-card" id="pref-4" tabIndex={-1}>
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
        </div>
    );
};

export default SettingsView;
