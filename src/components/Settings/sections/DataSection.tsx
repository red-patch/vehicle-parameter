import React, { useCallback, useEffect, useState } from 'react';
import { Button, InputNumber, Modal, Tag, Tooltip, message } from 'antd';
import { DeleteOutlined, FolderOpenOutlined, HistoryOutlined, ReloadOutlined, RollbackOutlined } from '@ant-design/icons';
import { useShallow } from 'zustand/react/shallow';
import { useVehicleStore } from '../../../store/vehicleStore';
import {
    loadHistoryIndex,
    loadImportBatches,
    pruneHistorySnapshots,
    type ImportBatchRecord,
} from '../../../utils/assetHistory';
import { revertImportBatch } from '../../../utils/assetCommit';
import { formatErrorMessage } from '../../../utils/errorMessage';

const isTauri = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 物理数据位置（用于提示用户手动彻底删除、以及「打开数据目录」的兜底展示） */
function physicalDataPath(): string {
    const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac');
    return mac
        ? '~/Library/Application Support/com.vehicle.parameter/'
        : '%LOCALAPPDATA%\\com.vehicle.parameter\\';
}

/** localStorage 序列化后的近似字节数——供用户判断重置的必要性（粗算，不追求精确） */
function estimateStorageBytes(): number {
    if (typeof localStorage === 'undefined') return 0;
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key == null) continue;
        const value = localStorage.getItem(key) ?? '';
        // UTF-16，每字符 2 字节
        total += (key.length + value.length) * 2;
    }
    return total;
}

function formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * 数据与危险操作（设计文档 §4.4）。
 *
 * 「重置本地数据」由 `MainLayout.handleClearCache` 迁入——放进设置面板后有清晰分组与隔离。
 */
const DataSection: React.FC = () => {
    const [bytes, setBytes] = useState(() => estimateStorageBytes());
    const { assetLibraryPath, assetVersion, bumpAssetVersion } = useVehicleStore(useShallow(state => ({
        assetLibraryPath: state.assetLibraryPath,
        assetVersion: state.assetVersion,
        bumpAssetVersion: state.bumpAssetVersion,
    })));
    const [historyStats, setHistoryStats] = useState<{ cars: number; snapshots: number }>({ cars: 0, snapshots: 0 });
    const [batches, setBatches] = useState<ImportBatchRecord[]>([]);
    const [keepLastN, setKeepLastN] = useState<number>(10);
    const [pruning, setPruning] = useState(false);
    const [revertingBatchId, setRevertingBatchId] = useState<string | null>(null);

    const refreshHistoryStats = useCallback(async () => {
        if (!assetLibraryPath) {
            setHistoryStats({ cars: 0, snapshots: 0 });
            setBatches([]);
            return;
        }
        try {
            const [idx, bList] = await Promise.all([
                loadHistoryIndex(assetLibraryPath),
                loadImportBatches(assetLibraryPath),
            ]);
            const cars = Object.keys(idx).length;
            const snapshots = Object.values(idx).reduce((sum, arr) => sum + arr.length, 0);
            setHistoryStats({ cars, snapshots });
            setBatches(bList.slice(0, 8));
        } catch {
            // 忽略读取异常
        }
    }, [assetLibraryPath]);

    useEffect(() => {
        void refreshHistoryStats();
    }, [refreshHistoryStats, assetVersion]);

    const handlePruneHistory = () => {
        if (!assetLibraryPath || historyStats.snapshots === 0) return;
        Modal.confirm({
            title: `清理旧历史快照（每车仅保留最近 ${keepLastN} 版）？`,
            content: '超出保留上限的更早快照文件将被物理删除，活体资产与最近快照不受影响。',
            okText: '确认清理',
            cancelText: '取消',
            onOk: async () => {
                setPruning(true);
                try {
                    const res = await pruneHistorySnapshots(assetLibraryPath, keepLastN);
                    await refreshHistoryStats();
                    message.success(
                        res.removedCount > 0
                            ? `已清理 ${res.removedCount} 份过期快照，剩余 ${res.remainingCount} 份`
                            : '当前每车快照均未超过保留上限，无需清理',
                    );
                } catch (e) {
                    message.error(formatErrorMessage('清理历史快照失败', e));
                } finally {
                    setPruning(false);
                }
            },
        });
    };

    const handleRevertBatch = (batch: ImportBatchRecord) => {
        if (!assetLibraryPath) return;
        Modal.confirm({
            title: `撤销批次「${batch.sourceFileName}」？`,
            content: `将把该批次新增的 ${batch.createdFiles.length} 台活体移入归档目录，并把合并更新的 ${batch.updatedFiles.length} 台活体回滚至导入前快照。`,
            okText: '确认撤销',
            okType: 'danger',
            cancelText: '取消',
            onOk: async () => {
                setRevertingBatchId(batch.batchId);
                try {
                    const res = await revertImportBatch(assetLibraryPath, batch.batchId);
                    bumpAssetVersion();
                    await refreshHistoryStats();
                    message.success(`已撤销导入批次：归档新增 ${res.archivedCreated} 台，回滚更新 ${res.restoredUpdated} 台`);
                } catch (e) {
                    message.error(formatErrorMessage('撤销批次失败', e));
                } finally {
                    setRevertingBatchId(null);
                }
            },
        });
    };

    const refreshUsage = () => setBytes(estimateStorageBytes());

    const openDataDir = async () => {
        try {
            const pathApi = await import('@tauri-apps/api/path');
            const opener = await import('@tauri-apps/plugin-opener');
            await opener.openPath(await pathApi.appDataDir());
        } catch (e) {
            message.error(formatErrorMessage('无法打开数据目录', e));
        }
    };

    const handleClearCache = () => {
        Modal.confirm({
            title: '确认重置本地数据？',
            icon: <DeleteOutlined style={{ color: 'var(--danger)' }} />,
            content: (
                <div className="text-body text-2 space-y-3">
                    <div>
                        <p className="m-0 mb-1.5">这将执行以下操作：</p>
                        <ul className="list-disc pl-4 m-0 space-y-1 text-aux">
                            <li>清空所有已上传的临时文件</li>
                            <li>重置已选车型、对比历史及填报配置</li>
                            <li>清除主题及界面状态偏好</li>
                        </ul>
                    </div>
                    <div className="surface-inset p-2.5 rounded-md border border-default">
                        <div className="text-caption font-medium text-2 mb-1">物理数据位置（用于手动彻底删除）</div>
                        <div className="font-mono text-caption text-3 select-all break-all">{physicalDataPath()}</div>
                    </div>
                    <p className="m-0 text-aux font-medium text-warning-text">
                        注意：此操作不可恢复，应用将自动重启。
                    </p>
                </div>
            ),
            okText: '立即重置',
            okType: 'danger',
            cancelText: '取消',
            onOk: () => {
                localStorage.clear();
                window.location.reload();
            },
        });
    };

    return (
        <div className="space-y-5">
            {/* 1. 本地存储与维护 */}
            <section className="rounded-lg border border-default surface-container overflow-hidden">
                <div className="px-4 py-3 border-b border-default surface-inset">
                    <div className="text-body font-medium text-1">本地存储</div>
                    <div className="text-caption text-3 mt-0.5">
                        应用偏好与本机缓存占用（不含资产库目录中的车型文件本身）。
                    </div>
                </div>

                <div className="divide-y divide-[var(--border-default)]">
                    <div className="px-4 py-3 flex items-center justify-between gap-3">
                        <div>
                            <div className="text-body text-2">偏好与缓存占用</div>
                            <div className="text-caption text-3 mt-0.5">当前本机持久化状态大小</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-body font-medium text-1 tabular-nums">
                                {formatBytes(bytes)}
                            </span>
                            <Tooltip title="重新计算占用">
                                <Button
                                    size="small"
                                    type="text"
                                    icon={<ReloadOutlined />}
                                    aria-label="重新计算占用"
                                    onClick={refreshUsage}
                                />
                            </Tooltip>
                        </div>
                    </div>

                    {isTauri() && (
                        <div className="px-4 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                                <div className="text-body text-2">应用数据目录</div>
                                <div
                                    className="font-mono text-caption text-3 truncate select-all mt-0.5"
                                    title={physicalDataPath()}
                                >
                                    {physicalDataPath()}
                                </div>
                            </div>
                            <Button
                                size="small"
                                icon={<FolderOpenOutlined />}
                                className="shrink-0"
                                onClick={() => void openDataDir()}
                            >
                                打开数据目录
                            </Button>
                        </div>
                    )}
                </div>
            </section>

            {/* 2. 资产版本历史仓与最近导入批次（资产治理 2.0） */}
            {assetLibraryPath && (
                <section className="rounded-lg border border-default surface-container overflow-hidden">
                    <div className="px-4 py-3 border-b border-default surface-inset flex items-center justify-between gap-2">
                        <div>
                            <div className="text-body font-medium text-1 flex items-center gap-1.5">
                                <HistoryOutlined className="text-brand" /> 版本历史与导入批次
                            </div>
                            <div className="text-caption text-3 mt-0.5">
                                资产更新自动留存旧活体至版本历史，可按策略瘦身或撤销整批导入。
                            </div>
                        </div>
                        <span className="text-caption text-2 tabular-nums shrink-0">
                            {historyStats.cars} 辆车 · {historyStats.snapshots} 份快照
                        </span>
                    </div>

                    <div className="divide-y divide-[var(--border-default)]">
                        <div className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                            <div>
                                <div className="text-body text-2">历史快照保留策略</div>
                                <div className="text-caption text-3 mt-0.5">每台活体保留最近 N 份历史快照，清理更早快照释放空间</div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <span className="text-caption text-3">保留最近</span>
                                <InputNumber
                                    size="small"
                                    min={1}
                                    max={100}
                                    value={keepLastN}
                                    onChange={v => setKeepLastN(v ?? 10)}
                                    style={{ width: 68 }}
                                />
                                <span className="text-caption text-3">版</span>
                                <Button
                                    size="small"
                                    loading={pruning}
                                    disabled={historyStats.snapshots === 0}
                                    onClick={handlePruneHistory}
                                >
                                    立即清理
                                </Button>
                            </div>
                        </div>

                        {batches.length > 0 && (
                            <div className="px-4 py-3 space-y-2">
                                <div className="text-body text-2">最近批量导入记录</div>
                                <div className="space-y-1.5">
                                    {batches.map(batch => (
                                        <div
                                            key={batch.batchId}
                                            className="flex items-center justify-between gap-2 rounded-md surface-inset border border-default px-2.5 py-1.5 text-caption"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <div className="text-1 truncate font-medium" title={batch.sourceFileName}>
                                                    {batch.sourceFileName}
                                                </div>
                                                <div className="text-3 tabular-nums">
                                                    {batch.createdAt.slice(0, 16).replace('T', ' ')} ·
                                                    新增 {batch.stats.created} / 合并 {batch.stats.merged} / 跳过 {batch.stats.skipped}
                                                </div>
                                            </div>
                                            {batch.revertedAt ? (
                                                <Tag className="m-0 shrink-0">已撤销</Tag>
                                            ) : (
                                                <Button
                                                    size="small"
                                                    icon={<RollbackOutlined />}
                                                    loading={revertingBatchId === batch.batchId}
                                                    onClick={() => handleRevertBatch(batch)}
                                                    className="shrink-0"
                                                >
                                                    撤销批次
                                                </Button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </section>
            )}

            {/* 3. 危险操作区（清晰隔离） */}
            <section className="rounded-lg border border-danger bg-danger-weak p-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                    <div className="text-body font-medium text-danger-text">危险操作</div>
                    <div className="text-aux text-2 mt-0.5">
                        重置将清空本机的全部临时会话数据与界面偏好，且不可恢复（不会删除资产库磁盘文件）。
                    </div>
                </div>
                <Button
                    danger
                    size="small"
                    icon={<DeleteOutlined />}
                    className="shrink-0"
                    onClick={handleClearCache}
                >
                    重置本地数据
                </Button>
            </section>
        </div>
    );
};

export default DataSection;
