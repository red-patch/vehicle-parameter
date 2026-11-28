import React, { useCallback, useEffect, useState } from 'react';
import { Button, Empty, Input, Modal, Spin, Tag, Tooltip, message } from 'antd';
import {
    BranchesOutlined,
    DiffOutlined,
    HistoryOutlined,
    RollbackOutlined,
    SwapOutlined,
} from '@ant-design/icons';
import { useShallow } from 'zustand/react/shallow';
import { useVehicleStore } from '../../store/vehicleStore';
import {
    HISTORY_SOURCE_LABELS,
    loadHistoryIndex,
    loadHistorySnapshot,
    type HistorySnapshotEntry,
} from '../../utils/assetHistory';
import {
    checkoutSnapshotAsNewAsset,
    rollbackAssetToSnapshot,
} from '../../utils/assetCommit';
import { loadAssetFile, type AssetFileInfo } from '../../utils/assetManager';
import { buildVehicleInstanceKey } from '../../utils/vehicleInstance';
import { formatErrorMessage } from '../../utils/errorMessage';
import type { SheetData } from '../../types';
import ImportDiffModal from '../AssetLibrary/ImportDiffModal';

interface AssetHistoryTabProps {
    info: AssetFileInfo;
    displayName: string;
    onGoCompare: (instanceKey: string, extraKeys?: string[]) => void;
}

const formatIsoShort = (iso: string | null | undefined): string => {
    if (!iso) return '—';
    return iso.slice(0, 16).replace('T', ' ');
};

const AssetHistoryTab: React.FC<AssetHistoryTabProps> = ({ info, displayName, onGoCompare }) => {
    const {
        assetLibraryPath,
        assetVersion,
        addFile,
        addActiveAsset,
        setCompareProducts,
        bumpAssetVersion,
        activeAssets,
        assetFiles,
        setAssetFiles,
    } = useVehicleStore(useShallow(state => ({
        assetLibraryPath: state.assetLibraryPath,
        assetVersion: state.assetVersion,
        addFile: state.addFile,
        addActiveAsset: state.addActiveAsset,
        setCompareProducts: state.setCompareProducts,
        bumpAssetVersion: state.bumpAssetVersion,
        activeAssets: state.activeAssets,
        assetFiles: state.assetFiles,
        setAssetFiles: state.setAssetFiles,
    })));

    const [loading, setLoading] = useState(false);
    const [entries, setEntries] = useState<HistorySnapshotEntry[]>([]);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [diffModal, setDiffModal] = useState<{
        open: boolean;
        baseFileName: string;
        targetName: string;
        base: SheetData | null;
        target: SheetData | null;
    }>({ open: false, baseFileName: '', targetName: '', base: null, target: null });
    const [checkoutTarget, setCheckoutTarget] = useState<HistorySnapshotEntry | null>(null);
    const [checkoutName, setCheckoutName] = useState('');
    const [checkoutVariant, setCheckoutVariant] = useState('');

    const refresh = useCallback(async () => {
        if (!assetLibraryPath) return;
        setLoading(true);
        try {
            const index = await loadHistoryIndex(assetLibraryPath);
            setEntries(index[info.fileName] || []);
        } finally {
            setLoading(false);
        }
    }, [assetLibraryPath, info.fileName]);

    useEffect(() => {
        void refresh();
    }, [refresh, assetVersion]);

    const handleQuickDiff = async (snap: HistorySnapshotEntry) => {
        if (!assetLibraryPath) return;
        setBusyId(snap.id);
        try {
            const [snapSheet, liveSheet] = await Promise.all([
                loadHistorySnapshot(assetLibraryPath, snap.relativePath),
                loadAssetFile(assetLibraryPath, info.fileName),
            ]);
            if (!snapSheet || !liveSheet) {
                message.warning('无法读取历史快照或当前活体数据');
                return;
            }
            setDiffModal({
                open: true,
                baseFileName: `${displayName}（历史 ${formatIsoShort(snap.originalUpdatedAt || snap.capturedAt)}）`,
                targetName: `${displayName}（当前活体）`,
                base: snapSheet,
                target: liveSheet,
            });
        } catch (e) {
            message.error(formatErrorMessage('加载差异失败', e));
        } finally {
            setBusyId(null);
        }
    };

    const handleSendToCompare = async (snap: HistorySnapshotEntry) => {
        if (!assetLibraryPath) return;
        setBusyId(snap.id);
        try {
            const snapSheet = await loadHistorySnapshot(assetLibraryPath, snap.relativePath);
            if (!snapSheet) {
                message.warning('无法读取历史快照文件');
                return;
            }
            const dateTag = (snap.originalUpdatedAt || snap.capturedAt).slice(5, 16).replace('T', ' ');
            const histProductName = `${displayName}（历史 ${dateTag}）`;
            const histFileName = `[历史 ${snap.id.slice(0, 15)}] ${info.fileName}`;
            const histKey = buildVehicleInstanceKey('excel', histFileName, histProductName);
            const liveKey = buildVehicleInstanceKey('asset', info.fileName, info.productName);

            const sheetForCompare: SheetData = {
                ...snapSheet,
                fileName: histFileName,
                productName: histProductName,
                data: snapSheet.data.map(p => ({
                    ...p,
                    productName: histProductName,
                    instanceKey: histKey,
                })),
            };

            // 1. 临时加载历史快照到工作区内存（不写回资产库目录、不污染 activeAssets）
            addFile(sheetForCompare);
            // 2. 激活当前活体并确保两个实例都在选中集里
            if (!activeAssets.includes(info.fileName)) {
                addActiveAsset(info.fileName, info.productName);
            }
            const st = useVehicleStore.getState();
            const nextSelected = Array.from(new Set([...st.selectedProductNames, liveKey, histKey]));
            useVehicleStore.setState({ selectedProductNames: nextSelected });
            setCompareProducts([liveKey, histKey]);

            message.success('已将历史快照与当前活体并排载入「版本对比」');
            onGoCompare(liveKey, [histKey]);
        } catch (e) {
            message.error(formatErrorMessage('送入版本对比失败', e));
        } finally {
            setBusyId(null);
        }
    };

    const handleRollback = (snap: HistorySnapshotEntry) => {
        if (!assetLibraryPath) return;
        Modal.confirm({
            title: '确认恢复到此历史版本？',
            content: `恢复前会先将当前活体自动快照存入版本历史，标签、别名与受控属性全部保留（双向无损，随时可反悔）。`,
            okText: '确认恢复',
            cancelText: '取消',
            onOk: async () => {
                setBusyId(snap.id);
                try {
                    const res = await rollbackAssetToSnapshot(assetLibraryPath, info.fileName, snap);
                    if (!res.ok) {
                        message.error(res.error || '回滚失败');
                        return;
                    }
                    if (activeAssets.includes(info.fileName)) {
                        const reloaded = await loadAssetFile(assetLibraryPath, info.fileName);
                        if (reloaded) {
                            setAssetFiles(
                                assetFiles.some(f => f.fileName === info.fileName)
                                    ? assetFiles.map(f => (f.fileName === info.fileName ? reloaded : f))
                                    : [...assetFiles, reloaded],
                            );
                        }
                    }
                    bumpAssetVersion();
                    message.success('已无损恢复至选定历史版本（原活体已自动存入历史仓）');
                } catch (e) {
                    message.error(formatErrorMessage('回滚失败', e));
                } finally {
                    setBusyId(null);
                }
            },
        });
    };

    const handleConfirmCheckout = async () => {
        if (!assetLibraryPath || !checkoutTarget || !checkoutName.trim()) return;
        setBusyId(checkoutTarget.id);
        try {
            const res = await checkoutSnapshotAsNewAsset(
                assetLibraryPath,
                checkoutTarget,
                checkoutName.trim(),
                checkoutVariant.trim() || undefined,
            );
            if (!res.ok) {
                message.error(res.error || '检出失败');
                return;
            }
            bumpAssetVersion();
            message.success(`已检出为独立活体：${res.fileName}`);
            setCheckoutTarget(null);
        } catch (e) {
            message.error(formatErrorMessage('检出独立车型失败', e));
        } finally {
            setBusyId(null);
        }
    };

    return (
        <div className="space-y-4">
            {/* 当前活体头 */}
            <div className="rounded-xl border border-brand bg-brand-weak px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                    <div className="text-body font-semibold text-1 flex items-center gap-2">
                        <span>当前活体</span>
                        <Tag className="m-0 text-brand border-brand">v{info.revisionCount ?? 1}</Tag>
                        {info.lastSource && (
                            <Tag className="m-0">
                                {HISTORY_SOURCE_LABELS[info.lastSource as keyof typeof HISTORY_SOURCE_LABELS] ?? info.lastSource}
                            </Tag>
                        )}
                    </div>
                    <div className="text-caption text-3 mt-0.5 tabular-nums">
                        更新于 {formatIsoShort(info.updatedAt)} · 共 {entries.length} 个历史快照
                    </div>
                </div>
            </div>

            {loading ? (
                <div className="py-10 flex justify-center"><Spin /></div>
            ) : entries.length === 0 ? (
                <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="暂无历史版本快照（后续经导入合并、体检修复或批量改值时会自动留存旧版）"
                />
            ) : (
                <div className="space-y-2.5">
                    {entries.map((snap, idx) => (
                        <div
                            key={snap.id}
                            className="rounded-xl border border-default surface-inset px-3.5 py-2.5 space-y-2"
                        >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                    <HistoryOutlined className="text-3 text-[12px]" />
                                    <span className="text-body font-medium text-1 tabular-nums">
                                        {formatIsoShort(snap.originalUpdatedAt || snap.capturedAt)}
                                    </span>
                                    <Tag className="m-0">
                                        {HISTORY_SOURCE_LABELS[snap.source] ?? snap.source}
                                    </Tag>
                                    {snap.diffSummary && (
                                        <span className="text-caption text-3 tabular-nums">
                                            +{snap.diffSummary.added} ~{snap.diffSummary.modified}
                                            {snap.diffSummary.protectedManual > 0 && ` (保人工 ${snap.diffSummary.protectedManual})`}
                                        </span>
                                    )}
                                </div>
                                <span className="text-caption text-3">#{entries.length - idx}</span>
                            </div>

                            {(snap.note || snap.sourceFile) && (
                                <div className="text-caption text-2 truncate" title={snap.note || snap.sourceFile}>
                                    {snap.note || `来源：${snap.sourceFile}`}
                                </div>
                            )}

                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                <Button
                                    size="small"
                                    icon={<DiffOutlined />}
                                    loading={busyId === snap.id}
                                    onClick={() => void handleQuickDiff(snap)}
                                >
                                    快速对比
                                </Button>
                                <Tooltip title="把此历史版本以只读方式载入完整「版本对比」页，支持字段组筛选、必填高亮与导出报告">
                                    <Button
                                        size="small"
                                        icon={<SwapOutlined />}
                                        loading={busyId === snap.id}
                                        onClick={() => void handleSendToCompare(snap)}
                                    >
                                        加入版本对比
                                    </Button>
                                </Tooltip>
                                <Button
                                    size="small"
                                    icon={<RollbackOutlined />}
                                    loading={busyId === snap.id}
                                    onClick={() => handleRollback(snap)}
                                >
                                    恢复此版
                                </Button>
                                <Button
                                    size="small"
                                    icon={<BranchesOutlined />}
                                    loading={busyId === snap.id}
                                    onClick={() => {
                                        const tag = (snap.originalUpdatedAt || snap.capturedAt).slice(0, 10).replace(/-/g, '');
                                        setCheckoutName(`${displayName}_${tag}`);
                                        setCheckoutVariant(`检出_${tag}`);
                                        setCheckoutTarget(snap);
                                    }}
                                >
                                    检出独立车
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <ImportDiffModal
                open={diffModal.open}
                baseFileName={diffModal.baseFileName}
                targetName={diffModal.targetName}
                base={diffModal.base}
                target={diffModal.target}
                onClose={() => setDiffModal(prev => ({ ...prev, open: false, base: null, target: null }))}
            />

            <Modal
                open={Boolean(checkoutTarget)}
                title="从历史快照检出为独立车型"
                onCancel={() => setCheckoutTarget(null)}
                onOk={() => void handleConfirmCheckout()}
                okText="检出到根目录"
                cancelText="取消"
                confirmLoading={Boolean(busyId)}
                destroyOnHidden
            >
                <div className="space-y-3 py-2">
                    <div>
                        <div className="text-aux text-2 mb-1">新活体名称</div>
                        <Input value={checkoutName} onChange={e => setCheckoutName(e.target.value)} placeholder="新活体文件名" />
                    </div>
                    <div>
                        <div className="text-aux text-2 mb-1">区分版型（可选，避免下次全量导入自动合并回原车）</div>
                        <Input value={checkoutVariant} onChange={e => setCheckoutVariant(e.target.value)} placeholder="例如：2025老款 / 定制版" />
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export default AssetHistoryTab;
