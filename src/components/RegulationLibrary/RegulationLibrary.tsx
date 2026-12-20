import React from 'react';
import {
    Alert,
    Button,
    Checkbox,
    Dropdown,
    Modal,
    Segmented,
    Space,
    Tooltip,
    Typography,
    message,
} from 'antd';
import {
    EyeInvisibleOutlined,
    FolderOpenOutlined,
    ImportOutlined,
    MoreOutlined,
    PauseCircleOutlined,
    PlayCircleOutlined,
    PlusOutlined,
    ReloadOutlined,
    SafetyCertificateOutlined,
    SettingOutlined,
    SwapOutlined,
    SyncOutlined,
    TagsOutlined,
} from '@ant-design/icons';
import { useRegulationStore } from '../../store/regulationStore';
import { useVehicleStore } from '../../store/vehicleStore';
import { useSettingsStore } from '../../store/settingsStore';
import { PLATFORM_COPY } from '../../constants/copy';
import { formatErrorMessage } from '../../utils/errorMessage';
import { LIBRARY_PATH_MISSING_TEXT, openLibraryPathSettings } from '../../utils/libraryPathPrompt';
import {
    enqueueRegulationParse,
    estimateRegulationParse,
    getRegulationOcrConfig,
    getRegulationParseStatus,
    inspectExternalFiles,
    listRegulationParseStates,
    listenRegulationParseProgress,
    migrateRegulationLibrary,
    pauseRegulationParse,
    resumeRegulationParse,
    searchRegulationFulltext,
    syncRegulationFtsIndex,
} from '../../utils/regulationIO';
import {
    REGULATION_DIR_NAME,
    STATUS_VALUES,
    compareRegulationSearchRank,
    deriveStatus,
    filterRecords,
    isGbStandardNo,
    isSameDirectoryPath,
    regulationRecordKey,
    resolveRegulationRoot,
    statusLabel,
    tokenizeRegulationQuery,
    type ExternalRegulationCandidate,
    type OcrConfigPublic,
    type ParseQueueStatus,
    type ParseStateItem,
    type ParseTargetInput,
    type RegulationRecord,
    type SearchDocHit,
    type SearchScope,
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

const SUPERSEDED_STATUSES = new Set(['已被替代', '废止']);

function buildParseTargets(records: RegulationRecord[]): ParseTargetInput[] {
    const out: ParseTargetInput[] = [];
    const seen = new Set<string>();
    for (const r of records) {
        if (!r.fileName || r.fileMissing || r.notDownloaded || !r.contentSha256) continue;
        if (seen.has(r.contentSha256)) continue;
        seen.add(r.contentSha256);
        out.push({
            sha256: r.contentSha256,
            fileName: r.fileName,
            fileSize: r.fileSize ?? 0,
        });
    }
    return out;
}

/**
 * 法规标准库主视图（设计 2026-11-22 + v4 全文检索与百度文档解析集成）。
 *
 * 统一收口在 `{资产库根目录}/法规标准/` 下：
 * - 支持直接拖拽 PDF/文件夹或按钮选文件主动归档入库；
 * - 支持元数据与法规正文融合全文检索（全部 / 元数据 / 正文 + 含历史版本开关）；
 * - 支持后台持久化解析队列、额度估算与大批量二次确认、聚合命中摘要与内嵌消毒 Markdown 阅读器。
 */
const RegulationLibrary: React.FC = () => {
    const assetLibraryPath = useVehicleStore(s => s.assetLibraryPath);
    const pendingGlobalSearch = useVehicleStore(s => s.pendingGlobalSearch);
    const setPendingGlobalSearch = useVehicleStore(s => s.setPendingGlobalSearch);
    const settingsOpen = useSettingsStore(s => s.isOpen);
    const openSettings = useSettingsStore(s => s.open);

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
    const [drawerInitialTab, setDrawerInitialTab] = React.useState<'overview' | 'reader'>('overview');
    const [drawerInitialPage, setDrawerInitialPage] = React.useState<number | null>(null);
    const [selectedRowKeys, setSelectedRowKeys] = React.useState<string[]>([]);

    const [verifyOpen, setVerifyOpen] = React.useState(false);
    const [verifyTargets, setVerifyTargets] = React.useState<RegulationRecord[]>([]);
    const [vocabOpen, setVocabOpen] = React.useState(false);
    const [batchDomainOpen, setBatchDomainOpen] = React.useState(false);
    const [ignoredOpen, setIgnoredOpen] = React.useState(false);

    // 全文检索 & 解析队列状态
    const [searchScope, setSearchScope] = React.useState<SearchScope>('all');
    const [includeSuperseded, setIncludeSuperseded] = React.useState(false);
    const [ocrConfig, setOcrConfig] = React.useState<OcrConfigPublic | null>(null);
    const [parseStates, setParseStates] = React.useState<Record<string, ParseStateItem>>({});
    const [parseStatesLoaded, setParseStatesLoaded] = React.useState(false);
    const [queueStatus, setQueueStatus] = React.useState<ParseQueueStatus | null>(null);
    const [fulltextHitsBySha, setFulltextHitsBySha] = React.useState<Record<string, SearchDocHit>>({});
    const [searchingFulltext, setSearchingFulltext] = React.useState(false);
    const [expandingHitSha, setExpandingHitSha] = React.useState<string | null>(null);
    const [searchTick, setSearchTick] = React.useState(0);

    const autoQueuedShasRef = React.useRef<Set<string>>(new Set());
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

    // 加载 OCR 配置（挂载时与关闭设置弹窗后刷新）
    React.useEffect(() => {
        if (!isTauri() || settingsOpen) return;
        void getRegulationOcrConfig()
            .then(setOcrConfig)
            .catch(() => {
                // 静默忽略非桌面或首次读取失败
            });
    }, [settingsOpen]);

    const allRecordShas = React.useMemo(
        () =>
            Array.from(
                new Set(
                    sidecar.records
                        .map(r => r.contentSha256)
                        .filter((v): v is string => Boolean(v && v.trim())),
                ),
            ),
        [sidecar.records],
    );

    const refreshParseStates = React.useCallback(async () => {
        if (!rootPath || !isTauri()) return;
        try {
            const [states, status] = await Promise.all([
                listRegulationParseStates(rootPath, allRecordShas),
                getRegulationParseStatus(rootPath),
            ]);
            setParseStates(states);
            setQueueStatus(status);
            setParseStatesLoaded(true);
        } catch {
            // 静默处理
        }
    }, [rootPath, allRecordShas]);

    // 目录切换或扫描完成后：增量同步本地 FTS5 索引 + 拉取解析状态
    React.useEffect(() => {
        if (!rootPath || !isTauri()) return;
        let cancelled = false;
        void syncRegulationFtsIndex(rootPath)
            .then(() => {
                if (!cancelled) return refreshParseStates();
            })
            .catch(() => {
                if (!cancelled) void refreshParseStates();
            });
        return () => {
            cancelled = true;
        };
    }, [rootPath, refreshParseStates]);

    // 监听后台解析进度事件，单文档完成时即时刷新状态与当前全文检索命中
    React.useEffect(() => {
        if (!rootPath || !isTauri()) return;
        let disposed = false;
        let unlisten: (() => void) | undefined;

        void listenRegulationParseProgress(status => {
            if (disposed) return;
            setQueueStatus(status);
            if (status.justCompletedSha256 || status.state !== 'running') {
                void refreshParseStates();
                setSearchTick(t => t + 1);
            }
        }).then(fn => {
            if (disposed) fn();
            else unlisten = fn;
        });

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [rootPath, refreshParseStates]);

    // 统一的解析入队流程（含估算 + 大批量/近额度二次确认）
    const requestParseRecords = React.useCallback(
        async (
            targetRecords: RegulationRecord[],
            options?: { forceReparse?: boolean; retryFailed?: boolean; silentIfEmpty?: boolean },
        ) => {
            if (!rootPath || !isTauri()) return;
            if (!ocrConfig?.hasApiKey || !ocrConfig?.hasSecretKey) {
                Modal.confirm({
                    title: '尚未配置百度文档解析凭据',
                    content: '配置百度智能云文档解析（Unlimited-OCR 2）API Key / Secret Key 后即可解析法规正文（免费 2000 页/月）。',
                    okText: '去配置',
                    cancelText: '稍后',
                    onOk: () => openSettings('regulationOcr'),
                });
                return;
            }

            const targets = buildParseTargets(targetRecords);
            if (targets.length === 0) {
                if (!options?.silentIfEmpty) {
                    message.info('所选法规暂无可解析的本地 PDF 原件');
                }
                return;
            }

            try {
                const est = await estimateRegulationParse(rootPath, targets, {
                    forceReparse: options?.forceReparse,
                    retryFailed: options?.retryFailed,
                });
                if (est.actionableCount === 0) {
                    if (!options?.silentIfEmpty) {
                        message.info('所选法规均已完成解析或已在队列中');
                    }
                    return;
                }

                if (est.requiresConfirmation) {
                    const nearQuota = est.monthlyUsedPages + est.estimatedPages > Math.round(est.monthlyQuota * 0.9);
                    const reasonText = nearQuota
                        ? `本月已用 ${est.monthlyUsedPages} / ${est.monthlyQuota} 页，本次预计新增 ${est.estimatedPages} 页（共 ${est.actionableCount} 份文档），将接近或超过本月免费额度。`
                        : `本次预计解析 ${est.actionableCount} 份文档（约 ${est.estimatedPages} 页），超过批量确认阈值。`;
                    const confirmed = await new Promise<boolean>(resolve => {
                        Modal.confirm({
                            title: '确认提交批量正文解析？',
                            content: `${reasonText} 是否继续提交到后台队列？`,
                            okText: '确认提交',
                            cancelText: '取消',
                            onOk: () => resolve(true),
                            onCancel: () => resolve(false),
                        });
                    });
                    if (!confirmed) return;
                }

                const res = await enqueueRegulationParse(rootPath, targets, {
                    forceReparse: options?.forceReparse,
                    retryFailed: options?.retryFailed,
                });
                await refreshParseStates();
                if (res.queuedCount > 0) {
                    message.success(`已将 ${res.queuedCount} 份法规加入后台解析队列`);
                }
            } catch (e) {
                message.error(formatErrorMessage('提交正文解析失败', e));
            }
        },
        [rootPath, ocrConfig, openSettings, refreshParseStates],
    );

    // 新入库未解析法规自动排队（仅在已配置凭据 + 开启 autoQueueEnabled 时触发）
    React.useEffect(() => {
        if (!rootPath || !isTauri() || !parseStatesLoaded) return;
        if (!ocrConfig?.autoQueueEnabled || !ocrConfig.hasApiKey || !ocrConfig.hasSecretKey) return;
        if (queueStatus?.pausedReason) return;

        const unparsed = sidecar.records.filter(r => {
            if (!r.contentSha256 || !r.fileName || r.fileMissing || r.notDownloaded || r.skipOcr) {
                return false;
            }
            if (autoQueuedShasRef.current.has(r.contentSha256)) return false;
            const st = parseStates[r.contentSha256];
            return !st || st.status === 'unparsed';
        });
        if (unparsed.length === 0) return;

        for (const r of unparsed) {
            if (r.contentSha256) autoQueuedShasRef.current.add(r.contentSha256);
        }
        void requestParseRecords(unparsed, { silentIfEmpty: true });
    }, [rootPath, parseStatesLoaded, ocrConfig, queueStatus?.pausedReason, sidecar.records, parseStates, requestParseRecords]);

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

    const trimmedQuery = filters.query.trim();
    const isSearching = trimmedQuery.length > 0;
    const searchTokens = React.useMemo(
        () => tokenizeRegulationQuery(trimmedQuery),
        [trimmedQuery],
    );

    // 1. 先按层级/主题域/状态筛选，并在搜索态默认过滤历史版本（含历史版本关闭且未显式选状态时）
    const baseFilteredRecords = React.useMemo(() => {
        const byMetaFilters = filterRecords(sidecar.records, {
            ...filters,
            query: '',
        });
        if (!isSearching || includeSuperseded || filters.statuses.length > 0) {
            return byMetaFilters;
        }
        return byMetaFilters.filter(r => !SUPERSEDED_STATUSES.has(deriveStatus(r)));
    }, [sidecar.records, filters, isSearching, includeSuperseded]);

    const allowedSearchShas = React.useMemo(
        () =>
            Array.from(
                new Set(
                    baseFilteredRecords
                        .map(r => r.contentSha256)
                        .filter((v): v is string => Boolean(v && v.trim())),
                ),
            ),
        [baseFilteredRecords],
    );

    // 2. 防抖执行本地 SQLite FTS5 全文检索
    React.useEffect(() => {
        if (!rootPath || !isTauri() || !isSearching || searchScope === 'metadata' || allowedSearchShas.length === 0) {
            setFulltextHitsBySha({});
            setSearchingFulltext(false);
            return;
        }

        let cancelled = false;
        const timer = window.setTimeout(() => {
            setSearchingFulltext(true);
            void searchRegulationFulltext({
                root: rootPath,
                query: trimmedQuery,
                allowedSha256s: allowedSearchShas,
                maxSnippetsPerDoc: 3,
            })
                .then(res => {
                    if (cancelled) return;
                    const map: Record<string, SearchDocHit> = {};
                    for (const hit of res.docs) {
                        map[hit.sha256] = hit;
                    }
                    setFulltextHitsBySha(map);
                })
                .catch(() => {
                    if (!cancelled) setFulltextHitsBySha({});
                })
                .finally(() => {
                    if (!cancelled) setSearchingFulltext(false);
                });
        }, 200);

        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [rootPath, isSearching, searchScope, trimmedQuery, allowedSearchShas, searchTick]);

    // 3. 合并元数据与正文命中并按 v4 §6.3 五级优先级排序
    const displayedRecords = React.useMemo(() => {
        if (!isSearching) return baseFilteredRecords;

        const metaMatched = filterRecords(baseFilteredRecords, {
            levels: [],
            domains: [],
            statuses: [],
            query: trimmedQuery,
        });
        const metaKeySet = new Set(metaMatched.map(regulationRecordKey));

        if (searchScope === 'metadata') {
            return metaMatched;
        }

        const merged = baseFilteredRecords.filter(r => {
            const hasMeta = searchScope === 'all' && metaKeySet.has(regulationRecordKey(r));
            const hasBody = Boolean(r.contentSha256 && fulltextHitsBySha[r.contentSha256]);
            return hasMeta || hasBody;
        });

        return [...merged].sort((a, b) => {
            const hitA = a.contentSha256 ? fulltextHitsBySha[a.contentSha256] : undefined;
            const hitB = b.contentSha256 ? fulltextHitsBySha[b.contentSha256] : undefined;
            return compareRegulationSearchRank(
                { record: a, hit: hitA },
                { record: b, hit: hitB },
                searchTokens,
            );
        });
    }, [isSearching, baseFilteredRecords, trimmedQuery, searchScope, fulltextHitsBySha, searchTokens]);

    // 展开某文档全部命中（focusSha256）
    const handleExpandDocHits = async (rec: RegulationRecord) => {
        if (!rootPath || !rec.contentSha256 || !trimmedQuery) return;
        setExpandingHitSha(rec.contentSha256);
        try {
            const res = await searchRegulationFulltext({
                root: rootPath,
                query: trimmedQuery,
                allowedSha256s: [rec.contentSha256],
                maxSnippetsPerDoc: 200,
                focusSha256: rec.contentSha256,
            });
            const hit = res.docs[0];
            if (hit) {
                setFulltextHitsBySha(prev => ({
                    ...prev,
                    [hit.sha256]: hit,
                }));
            }
        } catch (e) {
            message.error(formatErrorMessage('展开全部命中失败', e));
        } finally {
            setExpandingHitSha(null);
        }
    };

    // 全文检索覆盖率统计（仅针对当前候选范围内有文件的法规）
    const coverageStats = React.useMemo(() => {
        let totalWithFile = 0;
        let parsedCount = 0;
        const uncoveredRecords: RegulationRecord[] = [];
        for (const r of baseFilteredRecords) {
            if (!r.fileName || r.fileMissing) continue;
            totalWithFile += 1;
            const st = r.contentSha256 ? parseStates[r.contentSha256] : undefined;
            if (st?.status === 'parsed') {
                parsedCount += 1;
            } else if (!r.notDownloaded && !r.skipOcr) {
                uncoveredRecords.push(r);
            }
        }
        return {
            totalWithFile,
            parsedCount,
            uncoveredCount: Math.max(0, totalWithFile - parsedCount),
            uncoveredRecords,
        };
    }, [baseFilteredRecords, parseStates]);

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

    const failedRecords = React.useMemo(
        () =>
            sidecar.records.filter(
                r => r.contentSha256 && parseStates[r.contentSha256]?.status === 'failed',
            ),
        [sidecar.records, parseStates],
    );

    const showQueueBar = Boolean(
        queueStatus &&
            (queueStatus.state === 'running' ||
                queueStatus.pendingCount > 0 ||
                Boolean(queueStatus.pausedReason) ||
                queueStatus.failedCount > 0),
    );

    const unregistered = scan?.unregistered ?? [];
    const ignoredList = sidecar.ignoredFiles ?? [];
    const filtersDirty =
        filters.levels.length > 0 ||
        filters.domains.length > 0 ||
        filters.statuses.length > 0 ||
        filters.query.trim() !== '';

    const selectedParseState = selectedLive?.contentSha256
        ? parseStates[selectedLive.contentSha256] ?? null
        : null;
    const selectedMatchedPages = selectedLive?.contentSha256
        ? fulltextHitsBySha[selectedLive.contentSha256]?.matchedPages ?? []
        : [];

    const handlePauseQueue = async () => {
        if (!rootPath) return;
        try {
            const st = await pauseRegulationParse(rootPath);
            setQueueStatus(st);
        } catch (e) {
            message.error(formatErrorMessage('暂停队列失败', e));
        }
    };

    const handleResumeQueue = async () => {
        if (!rootPath) return;
        try {
            const st = await resumeRegulationParse(rootPath);
            setQueueStatus(st);
        } catch (e) {
            message.error(formatErrorMessage('恢复队列失败', e));
        }
    };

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

                        {/* 后台解析队列状态条 */}
                        {showQueueBar && queueStatus && (
                            <div className="shrink-0 flex items-center justify-between gap-3 flex-wrap rounded-lg border border-default surface-container px-3 py-2">
                                <Space size={8} wrap>
                                    <SyncOutlined spin={queueStatus.state === 'running'} className="text-brand" />
                                    <span className="text-aux text-1 font-medium">
                                        {queueStatus.pausedReason === 'quota_exceeded'
                                            ? '正文解析队列已暂停：百度本月免费额度已用完'
                                            : queueStatus.pausedReason === 'network_error'
                                                ? '正文解析队列已暂停：网络或服务连续异常'
                                                : queueStatus.pausedReason === 'user'
                                                    ? '正文解析队列已手动暂停'
                                                    : queueStatus.state === 'running'
                                                        ? `正在解析正文${queueStatus.currentFile ? `（${queueStatus.currentFile}）` : ''}`
                                                        : '正文解析队列存在失败项'}
                                    </span>
                                    <span className="text-caption text-3 tabular-nums">
                                        已完成 {queueStatus.doneCount} · 排队 {queueStatus.pendingCount}
                                        {queueStatus.failedCount > 0 ? ` · 失败 ${queueStatus.failedCount}` : ''}
                                    </span>
                                </Space>
                                <Space size={6} wrap>
                                    {queueStatus.state === 'running' ? (
                                        <Button
                                            size="small"
                                            icon={<PauseCircleOutlined />}
                                            onClick={() => void handlePauseQueue()}
                                        >
                                            暂停
                                        </Button>
                                    ) : queueStatus.pausedReason || queueStatus.pendingCount > 0 ? (
                                        <Button
                                            size="small"
                                            type="primary"
                                            icon={<PlayCircleOutlined />}
                                            onClick={() => void handleResumeQueue()}
                                        >
                                            继续解析
                                        </Button>
                                    ) : null}
                                    {failedRecords.length > 0 && (
                                        <Button
                                            size="small"
                                            onClick={() => void requestParseRecords(failedRecords, { retryFailed: true })}
                                        >
                                            重试失败项（{failedRecords.length}）
                                        </Button>
                                    )}
                                    <Button
                                        size="small"
                                        type="text"
                                        icon={<SettingOutlined />}
                                        onClick={() => openSettings('regulationOcr')}
                                    >
                                        解析设置
                                    </Button>
                                </Space>
                            </div>
                        )}

                        {/* 全文检索覆盖率提示条 */}
                        {isSearching && searchScope !== 'metadata' && coverageStats.uncoveredCount > 0 && (
                            <div className="shrink-0 flex items-center justify-between gap-3 flex-wrap rounded-lg border border-default surface-inset px-3 py-1.5 text-aux">
                                <span className="text-2 tabular-nums">
                                    正文全文检索已覆盖 <strong className="text-1">{coverageStats.parsedCount} / {coverageStats.totalWithFile}</strong> 份法规
                                    （另有 {coverageStats.uncoveredCount} 份未解析、已跳过或云端未下载）
                                </span>
                                <Space size={8}>
                                    {coverageStats.uncoveredRecords.length > 0 && (
                                        <Button
                                            size="small"
                                            type="link"
                                            className="px-0 h-auto"
                                            onClick={() => void requestParseRecords(coverageStats.uncoveredRecords)}
                                        >
                                            {ocrConfig?.hasApiKey && ocrConfig?.hasSecretKey
                                                ? `解析其余 ${coverageStats.uncoveredRecords.length} 份`
                                                : '去配置解析凭据'}
                                        </Button>
                                    )}
                                </Space>
                            </div>
                        )}

                        {selectedRowKeys.length > 0 && (
                            <div className="shrink-0 flex items-center justify-between gap-3 rounded-lg border border-default surface-container px-3 py-2">
                                <Space size={8} wrap>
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
                                        icon={<SyncOutlined />}
                                        onClick={() => void requestParseRecords(selectedRecords)}
                                    >
                                        批量解析正文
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
                            count={{ shown: displayedRecords.length, total: sidecar.records.length }}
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
                                                { key: 'ocr-settings', icon: <SyncOutlined />, label: '法规正文解析设置' },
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
                                                } else if (key === 'ocr-settings') {
                                                    openSettings('regulationOcr');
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
                                    {isSearching && (
                                        <Tooltip title="默认搜索隐藏「已被替代 / 废止」的旧版本法规">
                                            <Checkbox
                                                checked={includeSuperseded}
                                                onChange={e => setIncludeSuperseded(e.target.checked)}
                                            >
                                                <span className="text-aux text-2">含历史版本</span>
                                            </Checkbox>
                                        </Tooltip>
                                    )}
                                    <Segmented<SearchScope>
                                        size="small"
                                        value={searchScope}
                                        onChange={v => setSearchScope(v)}
                                        options={[
                                            { label: '全部', value: 'all' },
                                            { label: '元数据', value: 'metadata' },
                                            { label: '正文', value: 'fulltext' },
                                        ]}
                                    />
                                    <SearchInput
                                        width="lg"
                                        placeholder="搜索标准号、名称、主题域或法规正文条款"
                                        value={filters.query}
                                        onChange={q => setFilters({ query: q })}
                                    />
                                </>
                            }
                        >
                            <RegulationTable
                                fill
                                records={displayedRecords}
                                loading={loading || searchingFulltext}
                                hasFilters={filtersDirty}
                                onResetFilters={resetFilters}
                                resetPageKey={`${filters.levels.join(',')}|${filters.domains.join(',')}|${filters.statuses.join(',')}|${filters.query}|${searchScope}|${includeSuperseded}`}
                                selectedKeys={selectedRowKeys}
                                onSelectChange={setSelectedRowKeys}
                                parseStates={parseStates}
                                fulltextHitsBySha={isSearching && searchScope !== 'metadata' ? fulltextHitsBySha : undefined}
                                expandingHitSha={expandingHitSha}
                                onOpen={rec => {
                                    setCreating(false);
                                    setDrawerInitialTab('overview');
                                    setDrawerInitialPage(null);
                                    setSelected(rec);
                                }}
                                onOpenHitSnippet={(rec, pageNum) => {
                                    setCreating(false);
                                    setDrawerInitialTab('reader');
                                    setDrawerInitialPage(pageNum);
                                    setSelected(rec);
                                }}
                                onExpandDocHits={rec => void handleExpandDocHits(rec)}
                                onParseRecord={(rec, force) =>
                                    void requestParseRecords([rec], {
                                        forceReparse: force,
                                        retryFailed: force,
                                    })
                                }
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
                rootPath={rootPath}
                parseState={selectedParseState}
                searchTokens={searchTokens}
                matchedPages={selectedMatchedPages}
                initialTab={drawerInitialTab}
                initialPage={drawerInitialPage}
                onOpenFile={rec => void openRegulationFile(rootPath, rec)}
                onCopyFile={rec => void copyRegulationFile(rootPath, rec)}
                onRevealFile={rec => void revealRegulationFile(rootPath, rec)}
                onRequestParse={(rec, force) =>
                    void requestParseRecords([rec], {
                        forceReparse: force,
                        retryFailed: force,
                    })
                }
                onSelectVersion={rec => {
                    setCreating(false);
                    setDrawerInitialTab('overview');
                    setDrawerInitialPage(null);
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
