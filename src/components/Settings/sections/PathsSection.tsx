import React, { useState } from 'react';
import { Alert, Button, Space, message } from 'antd';
import { FolderOpenOutlined, SelectOutlined, SwapOutlined } from '@ant-design/icons';
import { useVehicleStore } from '../../../store/vehicleStore';
import { useRegulationStore } from '../../../store/regulationStore';
import { PLATFORM_COPY } from '../../../constants/copy';
import { formatErrorMessage } from '../../../utils/errorMessage';
import { ANNOUNCEMENT_DIR_NAME } from '../../../utils/announcementRecord';
import {
    REGULATION_DIR_NAME,
    isSameDirectoryPath,
    resolveRegulationRoot,
} from '../../../utils/regulationTypes';
import { migrateRegulationLibrary } from '../../../utils/regulationIO';
import StatusDot from '../../common/StatusDot';

const isTauri = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 选择本地目录，返回绝对路径或 null */
async function pickDirectory(title: string): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({ directory: true, multiple: false, title });
    return picked && typeof picked === 'string' ? picked : null;
}

/** 在系统文件管理器中定位该路径 */
async function revealPath(path: string) {
    try {
        const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
        await revealItemInDir(path);
    } catch (e) {
        message.error(formatErrorMessage('无法在文件管理器中打开该目录', e));
    }
}

/**
 * 路径与位置 —— 工作台统一根目录（设计 2026-11-22 §2.1）。
 *
 * 车型资产、词表配置、公告归档（公告PDF/）与法规标准（法规标准/）全部统一收口在
 * 「资产库目录」下，只需配置一次；若检测到旧版手动指定的独立法规目录，提供一键复制迁移。
 */
const PathsSection: React.FC = () => {
    const assetLibraryPath = useVehicleStore(s => s.assetLibraryPath);
    const setAssetLibraryPath = useVehicleStore(s => s.setAssetLibraryPath);
    const legacyRootPath = useRegulationStore(s => s.legacyRootPath ?? null);
    const clearLegacyRootPath = useRegulationStore(s => s.clearLegacyRootPath);
    const loadRegulations = useRegulationStore(s => s.load);
    const [migrating, setMigrating] = useState(false);

    const regulationRoot = resolveRegulationRoot(assetLibraryPath);
    const announcementRoot = assetLibraryPath
        ? `${assetLibraryPath.replace(/[\\/]+$/, '')}${assetLibraryPath.includes('\\') && !assetLibraryPath.includes('/') ? '\\' : '/'}${ANNOUNCEMENT_DIR_NAME}`
        : '';

    const showLegacyMigration = Boolean(
        assetLibraryPath &&
        legacyRootPath &&
        !isSameDirectoryPath(legacyRootPath, regulationRoot),
    );

    const pickAssetLibrary = async () => {
        try {
            const picked = await pickDirectory('选择资产库目录');
            if (picked) {
                setAssetLibraryPath(picked);
                const nextRegRoot = resolveRegulationRoot(picked);
                if (nextRegRoot) void loadRegulations(nextRegRoot);
                message.success(`已设置资产库目录：${picked}`);
            }
        } catch (e) {
            message.error(formatErrorMessage('选择目录失败', e));
        }
    };

    const handleMigrateLegacy = async () => {
        if (!legacyRootPath || !regulationRoot) return;
        setMigrating(true);
        try {
            const res = await migrateRegulationLibrary(legacyRootPath, regulationRoot);
            clearLegacyRootPath?.();
            await loadRegulations(regulationRoot);
            const parts = [
                `复制 ${res.copiedFiles} 个文件`,
                `合并 ${res.mergedRecords} 条记录`,
            ];
            if (res.skippedExistingFiles > 0) {
                parts.push(`跳过同名文件 ${res.skippedExistingFiles} 个`);
            }
            if (res.skippedDatalessFiles.length > 0) {
                parts.push(`未下载云端文件 ${res.skippedDatalessFiles.length} 个已跳过`);
            }
            message.success(`法规标准迁移完成（${parts.join('，')}），原目录保留未删`);
        } catch (e) {
            message.error(formatErrorMessage('迁移法规目录失败', e));
        } finally {
            setMigrating(false);
        }
    };

    if (!isTauri()) {
        return (
            <div className="rounded-lg border border-default surface-inset px-4 py-3 text-aux text-3">
                路径设置仅桌面端可用。
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <section className="rounded-lg border border-default surface-container p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="text-body font-medium text-1">资产库目录（统一根目录）</span>
                            {assetLibraryPath ? (
                                <StatusDot tone="success">
                                    <span className="text-aux">已配置</span>
                                </StatusDot>
                            ) : (
                                <StatusDot tone="warning">
                                    <span className="text-aux text-warning-text">未设置</span>
                                </StatusDot>
                            )}
                        </div>
                        <div className="text-aux text-3 mt-0.5">
                            车型资产、词表配置、公告归档与法规标准库均统一保存在此目录下，一次配置全模块可用。
                        </div>
                    </div>
                    <Space size="small" className="shrink-0">
                        {assetLibraryPath && (
                            <Button
                                size="small"
                                type="text"
                                icon={<FolderOpenOutlined />}
                                onClick={() => void revealPath(assetLibraryPath)}
                            >
                                {PLATFORM_COPY.revealInFileManager}
                            </Button>
                        )}
                        <Button size="small" icon={<SelectOutlined />} onClick={pickAssetLibrary}>
                            {assetLibraryPath ? '更换目录' : '选择目录'}
                        </Button>
                    </Space>
                </div>

                <div
                    className={`rounded-md border border-default surface-inset px-3 py-2 font-mono text-aux break-all select-all ${
                        assetLibraryPath ? 'text-2' : 'text-3'
                    }`}
                    title={assetLibraryPath ?? undefined}
                >
                    {assetLibraryPath ?? '尚未指定本地目录，点击右上角「选择目录」完成配置'}
                </div>

                {assetLibraryPath && (
                    <div className="pt-1 space-y-2 border-t border-default">
                        <div className="text-caption text-3">子目录分布（自动管理，无需单独配置）</div>
                        <div className="grid grid-cols-1 gap-2">
                            <div className="flex items-center justify-between gap-3 rounded-md border border-default surface-inset px-3 py-2">
                                <div className="min-w-0">
                                    <div className="text-aux font-medium text-1">公告归档</div>
                                    <div className="font-mono text-caption text-3 truncate" title={announcementRoot}>
                                        {ANNOUNCEMENT_DIR_NAME}/
                                    </div>
                                </div>
                                <Button
                                    size="small"
                                    type="text"
                                    icon={<FolderOpenOutlined />}
                                    onClick={() => void revealPath(announcementRoot)}
                                >
                                    {PLATFORM_COPY.revealInFileManager}
                                </Button>
                            </div>
                            <div className="flex items-center justify-between gap-3 rounded-md border border-default surface-inset px-3 py-2">
                                <div className="min-w-0">
                                    <div className="text-aux font-medium text-1">法规标准库</div>
                                    <div className="font-mono text-caption text-3 truncate" title={regulationRoot}>
                                        {REGULATION_DIR_NAME}/
                                    </div>
                                </div>
                                <Button
                                    size="small"
                                    type="text"
                                    icon={<FolderOpenOutlined />}
                                    onClick={() => void revealPath(regulationRoot)}
                                >
                                    {PLATFORM_COPY.revealInFileManager}
                                </Button>
                            </div>
                        </div>
                    </div>
                )}
            </section>

            {showLegacyMigration && legacyRootPath && (
                <Alert
                    type="info"
                    showIcon
                    message="检测到旧版独立法规标准库目录"
                    description={
                        <div className="space-y-2 mt-1">
                            <div className="text-aux text-2">
                                法规标准库现已统一收口到资产库根目录下的 <span className="font-mono">{REGULATION_DIR_NAME}/</span>。
                                可将旧目录中的 PDF 与已登记记录安全复制迁入根目录（保留原目录不动、不覆盖已有文件）。
                            </div>
                            <div className="rounded border border-default surface-inset px-2.5 py-1.5 font-mono text-caption text-3 break-all">
                                {legacyRootPath}
                            </div>
                            <Space size="small">
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={<SwapOutlined />}
                                    loading={migrating}
                                    onClick={() => void handleMigrateLegacy()}
                                >
                                    一键复制迁移到根目录
                                </Button>
                                <Button
                                    size="small"
                                    disabled={migrating}
                                    onClick={() => clearLegacyRootPath?.()}
                                >
                                    不再提示
                                </Button>
                            </Space>
                        </div>
                    }
                />
            )}
        </div>
    );
};

export default PathsSection;
