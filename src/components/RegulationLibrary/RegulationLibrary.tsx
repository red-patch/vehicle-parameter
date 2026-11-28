import React from 'react';
import { Alert, Button, Dropdown, Space, Tooltip, Typography, message } from 'antd';
import {
    EyeInvisibleOutlined,
    FolderOpenOutlined,
    ImportOutlined,
    MoreOutlined,
    PlusOutlined,
    ReloadOutlined,
    SafetyCertificateOutlined,
    SettingOutlined,
    SwapOutlined,
    TagsOutlined,
} from '@ant-design/icons';
import { useRegulationStore } from '../../store/regulationStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { PLATFORM_COPY } from '../../constants/copy';
import { formatErrorMessage } from '../../utils/errorMessage';
import { LIBRARY_PATH_MISSING_TEXT, openLibraryPathSettings } from '../../utils/libraryPathPrompt';
import {
    inspectExternalFiles,
    migrateRegulationLibrary,
} from '../../utils/regulationIO';
import {
    REGULATION_DIR_NAME,
    STATUS_VALUES,
    deriveStatus,
    filterRecords,
    isGbStandardNo,
    isSameDirectoryPath,
    regulationRecordKey,
    resolveRegulationRoot,
    statusLabel,
    type ExternalRegulationCandidate,
    type RegulationRecord,
} from '../../utils/regulationTypes';
import { useViewportPaneHeight } from '../../hooks/useViewportPaneHeight';
import ListToolbar from '../common/ListToolbar';
import SearchInput from '../common/SearchInput';
import GuideEmpty from '../common/GuideEmpty';
import RegulationFilterPanel from './RegulationFilterPanel';
import RegulationTable from './RegulationTable';
import RegulationImportModal, {
    type ArchiveConfirmEntry,
    type ScanConfirmEntry,
} from './RegulationImportModal';
import RegulationDetailDrawer from './RegulationDetailDrawer';
import RegulationVerifyModal from './RegulationVerifyModal';
import { BatchDomainModal, IgnoredFilesModal, VocabModal } from './RegulationAuxModals';
import {
    archiveAndRegisterRegulations,
    copyRegulationFile,
    enrichRegulationHints,
    openRegulationAuthority,
    openRegulationFile,
    pickRegulationPdfFiles,
    revealRegulationFile,
    revealRegulationRootDir,
} from './regulationActions';

const { Text } = Typography;

const isTauri = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * 法规标准库主视图（设计 2026-11-22）。
 *
 * 统一收口在 `{资产库根目录}/法规标准/` 下：
 * - 支持直接拖拽 PDF/文件夹或按钮选文件主动归档入库；
 * - 支持行内一键打开/复制 PDF/定位文件/国标权威核验与批量过期体检；
 * - 检测到历史独立目录时提供安全复制迁移引导。
 */
const RegulationLibrary: React.FC = () => {
    const assetLibraryPath = useVehicleStore(s => s.assetLibraryPath);
    const pendingGlobalSearch = useVehicleStore(s => s.pendingGlobalSearch);
    const setPendingGlobalSearch = useVehicleStore(s => s.setPendingGlobalSearch);

    const storeRootPath = useRegulationStore(s => s.rootPath);
    const legacyRootPath = useRegulationStore(s => s.legacyRootPath);
    const sidecar = useRegulationStore(s => s.sidecar);
    const scan = useRegulationStore(s => s.scan);
    const filters = useRegulationStore(s => s.filters);
    const loading = useRegulationStore(s => s.loading);
    const saving = useRegulationStore(s => s.saving);
    const error = useRegulationStore(s => s.error);

    const clearLegacyRootPath = useRegulationStore(s => s.clearLegacyRootPath);
    const setFilters = useRegulationStore(s => s.setFilters);
    const resetFilters = useRegulationStore(s => s.resetFilters);
    const load = useRegulationStore(s => s.load);
    const rescan = useRegulationStore(s => s.rescan);
    const persistSidecar = useRegulationStore(s => s.persistSidecar);
    const registerFiles = useRegulationStore(s => s.registerFiles);
    const upsertRecord = useRegulationStore(s => s.upsertRecord);
    const removeRecord = useRegulationStore(s => s.removeRecord);
    const batchUpdateDomains = useRegulationStore(s => s.batchUpdateDomains);
    const ignoreFiles = useRegulationStore(s => s.ignoreFiles);
    const unignoreFile = useRegulationStore(s => s.unignoreFile);
    const setVocab = useRegulationStore(s => s.setVocab);

    const rootPath = resolveRegulationRoot(assetLibraryPath);
    const showLegacyMigration = Boolean(
        rootPath && legacyRootPath && !isSameDirectoryPath(legacyRootPath, rootPath),
    );

    const [importOpen, setImportOpen] = React.useState(false);
    const [importMode, setImportMode] = React.useState<'scan' | 'archive'>('scan');
    const [externalCandidates, setExternalCandidates] = React.useState<ExternalRegulationCandidate[]>([]);
    const [draggingOver, setDraggingOver] = React.useState(false);
    const [migrating, setMigrating] = React.useState(false);

    const [selected, setSelected] = React.useState<RegulationRecord | null>(null);
    const [creating, setCreating] = React.useState(false);
    const [selectedRowKeys, setSelectedRowKeys] = React.useState<string[]>([]);

    const [verifyOpen, setVerifyOpen] = React.useState(false);
    const [verifyTargets, setVerifyTargets] = React.useState<RegulationRecord[]>([]);
    const [vocabOpen, setVocabOpen] = React.useState(false);
    const [batchDomainOpen, setBatchDomainOpen] = React.useState(false);
    const [ignoredOpen, setIgnoredOpen] = React.useState(false);

    const paneRef = React.useRef<HTMLDivElement>(null);
    const paneHeight = useViewportPaneHeight(paneRef);

    const selectedLive = React.useMemo(() => {
        if (!selected) return null;
        const targetKey = regulationRecordKey(selected);
        return sidecar.records.find(r => regulationRecordKey(r) === targetKey) ?? null;
    }, [selected, sidecar.records]);

    React.useEffect(() => {
        if (!rootPath) return;
        if (storeRootPath !== rootPath || (!scan && !loading)) {
            void load(rootPath);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 只随派生目录变化触发载入
    }, [rootPath]);

    React.useEffect(() => {
        if (pendingGlobalSearch && pendingGlobalSearch.tab === 'regulation') {
            setFilters({ query: pendingGlobalSearch.keyword });
            setPendingGlobalSearch(null);
        }
    }, [pendingGlobalSearch, setPendingGlobalSearch, setFilters]);

    const openArchiveCandidates = React.useCallback(async (paths: string[]) => {
        if (paths.length === 0) return;
        try {
            const candidates = await inspectExternalFiles(paths);
            if (candidates.length === 0) {
                message.info('未在选定内容中发现 PDF 文件');
                return;
            }
            setExternalCandidates(candidates);
            setImportMode('archive');
            setImportOpen(true);
        } catch (e) {
            message.error(formatErrorMessage('解析待导入文件失败', e));
        }
    }, []);

    // Tauri 原生拖拽归档监听（支持拖入单个/多个 PDF 或整个文件夹）
    React.useEffect(() => {
        if (!rootPath || !isTauri()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;

        void import('@tauri-apps/api/webview')
            .then(({ getCurrentWebview }) =>
                getCurrentWebview().onDragDropEvent(event => {
                    if (disposed) return;
                    const { payload } = event;
                    if (payload.type === 'enter') setDraggingOver(true);
                    else if (payload.type === 'leave') setDraggingOver(false);
                    else if (payload.type === 'drop') {
                        setDraggingOver(false);
                        if (payload.paths.length > 0) void openArchiveCandidates(payload.paths);
                    }
                }),
            )
            .then(fn => {
                if (disposed) fn();
                else unlisten = fn;
            })
            .catch(() => {
                // 非桌面环境静默降级
            });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [rootPath, openArchiveCandidates]);

    const handlePickImportFiles = async () => {
        if (!isTauri()) {
            message.info('导入归档仅桌面端可用');
            return;
        }
        try {
            const paths = await pickRegulationPdfFiles();
            if (paths.length > 0) await openArchiveCandidates(paths);
        } catch (e) {
            message.error(formatErrorMessage('选择法规文件失败', e));
        }
    };

    const handleRegisterScan = async (entries: ScanConfirmEntry[]) => {
        try {
            registerFiles(entries);
            await persistSidecar();
            setImportOpen(false);
            await rescan();
            message.success(`已登记 ${entries.length} 条法规记录`);
            void enrichRegulationHints(rootPath, entries.map(e => e.file.fileName));
        } catch (e) {
            message.error(formatErrorMessage('写入失败', e));
        }
    };

    const handleConfirmArchive = async (entries: ArchiveConfirmEntry[], trashOriginals: boolean) => {
        if (!rootPath) return;
        try {
            await archiveAndRegisterRegulations(rootPath, entries, trashOriginals);
            setImportOpen(false);
        } catch (e) {
            message.error(formatErrorMessage('归档导入失败', e));
        }
    };

    const handleIgnoreFiles = async (fileNames: string[]) => {
        ignoreFiles(fileNames);
        await persistSidecar();
        await rescan();
    };

    const handleUnignoreFile = async (fileName: string) => {
        try {
            unignoreFile(fileName);
            await persistSidecar();
            await rescan();
            message.success('已恢复到未登记扫描清单');
        } catch (e) {
            message.error(formatErrorMessage('恢复失败', e));
        }
    };

    const handleMigrateLegacy = async () => {
        if (!legacyRootPath || !rootPath) return;
        setMigrating(true);
        try {
            const res = await migrateRegulationLibrary(legacyRootPath, rootPath);
            clearLegacyRootPath();
            await load(rootPath);
            message.success(
                `迁移完成：复制 ${res.copiedFiles} 个文件，合并 ${res.mergedRecords} 条记录（原目录已保留）`,
            );
        } catch (e) {
            message.error(formatErrorMessage('迁移旧法规目录失败', e));
        } finally {
            setMigrating(false);
        }
    };

    const handleSaveRecord = async (next: RegulationRecord, previousKey?: string) => {
        upsertRecord(next, previousKey);
        await persistSidecar();
        await rescan();
        if (!creating) setSelected(next);
    };

    const handleDeleteRecord = async (rec: RegulationRecord) => {
        removeRecord(rec.standardNo, rec.year);
        await persistSidecar();
        await rescan();
        const key = regulationRecordKey(rec);
        setSelectedRowKeys(prev => prev.filter(k => k !== key));
    };

    const handleBatchApplyDomains = async (domains: string[], mode: 'add' | 'replace') => {
        if (selectedRowKeys.length === 0) return;
        try {
            batchUpdateDomains(selectedRowKeys, domains, mode);
            await persistSidecar();
            setBatchDomainOpen(false);
            message.success(`已更新 ${selectedRowKeys.length} 条记录的主题域`);
        } catch (e) {
            message.error(formatErrorMessage('批量更新主题域失败', e));
        }
    };

    const handleSaveVocab = async (domains: string[]) => {
        const prevDomains = sidecar.vocab.domains;
        try {
            setVocab({ domains });
            await persistSidecar();
            setVocabOpen(false);
            message.success('已保存词表');
        } catch (e) {
            setVocab({ domains: prevDomains });
            message.error(formatErrorMessage('保存失败', e));
        }
    };

    const handleApplyVerifyUpdates = async (updatedRecords: RegulationRecord[]) => {
        for (const rec of updatedRecords) upsertRecord(rec);
        await persistSidecar();
        await rescan();
    };

    const openVerifyFor = (targets: RegulationRecord[]) => {
        if (!targets.some(r => isGbStandardNo(r.standardNo))) {
            message.info('所选范围内没有可自动核验的国标（GB / GB/T / GB/Z）');
            return;
        }
        setVerifyTargets(targets);
        setVerifyOpen(true);
    };

    const filtered = React.useMemo(
        () => filterRecords(sidecar.records, filters),
        [sidecar.records, filters],
    );

    const statusCounts = React.useMemo(() => {
        const counts: Record<string, number> = {};
        for (const s of STATUS_VALUES) counts[s] = 0;
        for (const r of sidecar.records) {
            const s = statusLabel(deriveStatus(r));
            counts[s] = (counts[s] ?? 0) + 1;
        }
        return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
    }, [sidecar.records]);

    const gbCount = React.useMemo(
        () => sidecar.records.filter(r => isGbStandardNo(r.standardNo)).length,
        [sidecar.records],
    );

    const selectedRecords = React.useMemo(() => {
        if (selectedRowKeys.length === 0) return [];
        const set = new Set(selectedRowKeys);
        return sidecar.records.filter(r => set.has(regulationRecordKey(r)));
    }, [selectedRowKeys, sidecar.records]);

    const unregistered = scan?.unregistered ?? [];
    const ignoredList = sidecar.ignoredFiles ?? [];
    const filtersDirty =
        filters.levels.length > 0 ||
        filters.domains.length > 0 ||
        filters.statuses.length > 0 ||
        filters.query.trim() !== '';

    return (
        <div
            ref={paneRef}
            className="h-full min-h-0 flex flex-col relative"
            style={paneHeight ? { height: paneHeight } : undefined}
        >
            {draggingOver && (
                <div
                    className="absolute inset-0 flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-brand bg-[var(--surface-1)]/90 pointer-events-none"
                    style={{ zIndex: 'var(--z-popover)' }}
                >
                    <ImportOutlined className="text-3xl text-brand mb-2" />
                    <div className="text-section font-semibold text-1">
                        松开即可导入并归档至「{REGULATION_DIR_NAME}/」
                    </div>
                    <div className="text-aux text-3 mt-1">
                        支持单个/多个 PDF 或整个文件夹，保留原文件名并自动识别标准号
                    </div>
                </div>
            )}

            <div className="flex flex-col gap-3 flex-1 min-h-0">
                {error && (
                    <div className="shrink-0">
                        <Alert
                            type={error.includes('桌面端') ? 'info' : 'error'}
                            showIcon
                            closable
                            message={error}
                        />
                    </div>
                )}

                {!rootPath ? (
                    <ListToolbar title="法规标准">
                        <GuideEmpty
                            title={LIBRARY_PATH_MISSING_TEXT}
                            description={`设置资产库目录后，法规标准库将自动建立在其下的「${REGULATION_DIR_NAME}/」子目录中，支持直接拖入 PDF 归档。`}
                            action={<Button onClick={openLibraryPathSettings}>去设置</Button>}
                        />
                    </ListToolbar>
                ) : (
                    <div className="flex flex-col gap-3 flex-1 min-h-0">
                        {showLegacyMigration && legacyRootPath && (
                            <div className="shrink-0">
                                <Alert
                                    type="info"
                                    showIcon
                                    message="检测到旧版独立法规标准库目录，可一键复制迁入统一根目录"
                                    description={
                                        <Space size={8} wrap>
                                            <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                                                原目录：{legacyRootPath}（迁移保留原目录不动、绝不覆盖同名文件）
                                            </Text>
                                            <Button
                                                size="small"
                                                type="primary"
                                                icon={<SwapOutlined />}
                                                loading={migrating}
                                                onClick={() => void handleMigrateLegacy()}
                                            >
                                                一键迁移到根目录
                                            </Button>
                                            <Button size="small" disabled={migrating} onClick={clearLegacyRootPath}>
                                                不再提示
                                            </Button>
                                        </Space>
                                    }
                                />
                            </div>
                        )}

                        {unregistered.length > 0 && (
                            <div className="shrink-0">
                                <Alert
                                    type="warning"
                                    showIcon
                                    message={`发现 ${unregistered.length} 个未登记文件`}
                                    description={
                                        <Space size={8} wrap>
                                            <Text style={{ fontSize: 'var(--fs-aux)' }}>
                                                法规目录中有尚未登记的 PDF。登记后进入列表，非标准文件可标记忽略。
                                            </Text>
                                            <Button
                                                size="small"
                                                type="primary"
                                                onClick={() => {
                                                    setImportMode('scan');
                                                    setImportOpen(true);
                                                }}
                                            >
                                                查看并登记
                                            </Button>
                                        </Space>
                                    }
                                />
                            </div>
                        )}

                        {selectedRowKeys.length > 0 && (
                            <div className="shrink-0 flex items-center justify-between gap-3 rounded-lg border border-default surface-container px-3 py-2">
                                <Space size={8}>
                                    <span className="text-aux font-medium text-1">
                                        已选 {selectedRowKeys.length} 条法规
                                    </span>
                                    <Button
                                        size="small"
                                        icon={<TagsOutlined />}
                                        onClick={() => setBatchDomainOpen(true)}
                                    >
                                        批量设主题域
                                    </Button>
                                    <Button
                                        size="small"
                                        icon={<SafetyCertificateOutlined />}
                                        onClick={() => openVerifyFor(selectedRecords)}
                                    >
                                        批量核验国标
                                    </Button>
                                </Space>
                                <Button size="small" type="link" onClick={() => setSelectedRowKeys([])}>
                                    取消选择
                                </Button>
                            </div>
                        )}

                        <ListToolbar
                            fill
                            padded={false}
                            title="法规标准"
                            count={{ shown: filtered.length, total: sidecar.records.length }}
                            subtitle={<span title={rootPath}>{rootPath}</span>}
                            actions={
                                <>
                                    <Button icon={<ImportOutlined />} onClick={() => void handlePickImportFiles()}>
                                        导入法规
                                    </Button>
                                    <Tooltip
                                        title={
                                            gbCount > 0
                                                ? `向全国标准信息公共服务平台核验全部 ${gbCount} 条国标状态与新版`
                                                : '暂无国标记录可核验'
                                        }
                                    >
                                        <Button
                                            icon={<SafetyCertificateOutlined />}
                                            disabled={gbCount === 0}
                                            onClick={() => openVerifyFor(sidecar.records)}
                                        >
                                            核验国标
                                        </Button>
                                    </Tooltip>
                                    <Dropdown
                                        trigger={['click']}
                                        menu={{
                                            items: [
                                                { key: 'create', icon: <PlusOutlined />, label: '新建无文件记录' },
                                                { key: 'vocab', icon: <SettingOutlined />, label: '主题域词表设置' },
                                                {
                                                    key: 'ignored',
                                                    icon: <EyeInvisibleOutlined />,
                                                    label: `管理已忽略文件（${ignoredList.length}）`,
                                                },
                                                { type: 'divider' },
                                                {
                                                    key: 'reveal-root',
                                                    icon: <FolderOpenOutlined />,
                                                    label: PLATFORM_COPY.revealInFileManager,
                                                },
                                            ],
                                            onClick: ({ key }) => {
                                                if (key === 'create') {
                                                    setSelected(null);
                                                    setCreating(true);
                                                } else if (key === 'vocab') {
                                                    setVocabOpen(true);
                                                } else if (key === 'ignored') {
                                                    setIgnoredOpen(true);
                                                } else if (key === 'reveal-root') {
                                                    void revealRegulationRootDir(rootPath);
                                                }
                                            },
                                        }}
                                    >
                                        <Button icon={<MoreOutlined />} aria-label="更多操作" />
                                    </Dropdown>
                                    <Tooltip title="重新扫描法规目录">
                                        <Button
                                            icon={<ReloadOutlined />}
                                            aria-label="重新扫描法规目录"
                                            disabled={!rootPath}
                                            loading={loading}
                                            onClick={() => void rescan()}
                                        />
                                    </Tooltip>
                                </>
                            }
                            filters={
                                <>
                                    <RegulationFilterPanel
                                        filters={filters}
                                        vocab={sidecar.vocab}
                                        statusCounts={statusCounts}
                                        onChange={setFilters}
                                    />
                                    {filtersDirty && (
                                        <Button type="link" size="small" className="px-0" onClick={resetFilters}>
                                            清除筛选
                                        </Button>
                                    )}
                                    <span className="ml-auto" />
                                    <SearchInput
                                        width="md"
                                        placeholder="搜索标准号、名称、主题域"
                                        value={filters.query}
                                        onChange={q => setFilters({ query: q })}
                                    />
                                </>
                            }
                        >
                            <RegulationTable
                                fill
                                records={filtered}
                                loading={loading}
                                hasFilters={filtersDirty}
                                onResetFilters={resetFilters}
                                resetPageKey={`${filters.levels.join(',')}|${filters.domains.join(',')}|${filters.statuses.join(',')}|${filters.query}`}
                                selectedKeys={selectedRowKeys}
                                onSelectChange={setSelectedRowKeys}
                                onOpen={rec => {
                                    setCreating(false);
                                    setSelected(rec);
                                }}
                                onOpenFile={rec => void openRegulationFile(rootPath, rec)}
                                onCopyFile={rec => void copyRegulationFile(rootPath, rec)}
                                onRevealFile={rec => void revealRegulationFile(rootPath, rec)}
                                onVerify={rec => openVerifyFor([rec])}
                                onOpenAuthority={rec => void openRegulationAuthority(sidecar.sites, rec)}
                                onDelete={rec => void handleDeleteRecord(rec)}
                                onImportFiles={() => void handlePickImportFiles()}
                                onCreateManual={() => {
                                    setSelected(null);
                                    setCreating(true);
                                }}
                            />
                        </ListToolbar>
                    </div>
                )}
            </div>

            <RegulationImportModal
                open={importOpen}
                mode={importMode}
                files={unregistered}
                externalFiles={externalCandidates}
                archiveDirLabel={rootPath}
                vocab={sidecar.vocab}
                existing={sidecar.records}
                onCancel={() => setImportOpen(false)}
                onConfirm={handleRegisterScan}
                onConfirmArchive={handleConfirmArchive}
                onIgnoreFiles={handleIgnoreFiles}
            />

            <RegulationDetailDrawer
                open={creating || !!selected}
                creating={creating}
                record={selectedLive}
                allRecords={sidecar.records}
                sites={sidecar.sites}
                vocab={sidecar.vocab}
                onOpenFile={rec => void openRegulationFile(rootPath, rec)}
                onCopyFile={rec => void copyRegulationFile(rootPath, rec)}
                onRevealFile={rec => void revealRegulationFile(rootPath, rec)}
                onSelectVersion={rec => {
                    setCreating(false);
                    setSelected(rec);
                }}
                onSave={handleSaveRecord}
                onDelete={handleDeleteRecord}
                onClose={() => {
                    setCreating(false);
                    setSelected(null);
                }}
            />

            <RegulationVerifyModal
                open={verifyOpen}
                records={verifyTargets}
                onCancel={() => setVerifyOpen(false)}
                onApply={handleApplyVerifyUpdates}
            />

            <BatchDomainModal
                open={batchDomainOpen}
                count={selectedRowKeys.length}
                vocab={sidecar.vocab}
                saving={saving}
                onCancel={() => setBatchDomainOpen(false)}
                onConfirm={handleBatchApplyDomains}
            />

            <VocabModal
                open={vocabOpen}
                vocab={sidecar.vocab}
                saving={saving}
                onCancel={() => setVocabOpen(false)}
                onSave={handleSaveVocab}
            />

            <IgnoredFilesModal
                open={ignoredOpen}
                files={ignoredList}
                onCancel={() => setIgnoredOpen(false)}
                onUnignore={handleUnignoreFile}
            />
        </div>
    );
};

export default RegulationLibrary;
