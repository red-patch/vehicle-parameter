/**
 * 法规库 IO 薄封装（设计 §5.3：Tauri 命令，无 JS 回退）
 *
 * **刻意不做 JS 回退**（与 announcementRecord.ts 不同）：公告中心有 plugin-fs 回退，
 * 是因为它只读目录、不解析命名；法规库的**文件名解析是 Rust 单源**（Q18），
 * 在浏览器里重写一遍解析就等于把双实现漂移带回来——那正是本设计要消灭的东西。
 * 非桌面环境下宁可明确报错，也不给一份行为不同的实现。
 */

import type {
    ArchiveRegulationResult,
    CleanupCacheResult,
    EnqueueParseResult,
    EstimateParseResult,
    ExternalRegulationCandidate,
    FirstPageHints,
    GbVerifyResult,
    OcrConfigPublic,
    ParseQueueStatus,
    ParseStateItem,
    ParseTargetInput,
    ReadParsedPagesResult,
    RegulationMigrationResult,
    RegulationScanResult,
    RegulationSidecar,
    SaveOcrConfigInput,
    SearchFulltextResult,
    SyncFtsResult,
    TestOcrConnectionResult,
} from './regulationTypes';

export class NotDesktopError extends Error {
    constructor() {
        super('法规标准库仅在桌面端可用');
        this.name = 'NotDesktopError';
    }
}

const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const invokeCore = async <T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> => {
    if (!isTauri()) throw new NotDesktopError();
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
};

/** 读取旁路文件；不存在时 Rust 返回带默认词表/站点模板的空库 */
export const readSidecar = (root: string): Promise<RegulationSidecar> =>
    invokeCore<RegulationSidecar>('read_regulation_sidecar', { root });

/** 整库写入（单文件旁路，一次 IPC） */
export const writeSidecar = (root: string, sidecar: RegulationSidecar): Promise<string> =>
    invokeCore<string>('write_regulation_sidecar', { root, sidecar });

/** 扫描：遍历目录 + 解析文件名 + 重算引用状态 + 列出未登记文件 */
export const scanRegulations = (root: string): Promise<RegulationScanResult> =>
    invokeCore<RegulationScanResult>('scan_regulations', { root });

/**
 * 从标准 PDF 首页抽预填线索（发布/实施日期、代替 XXX、稿别）。
 * best-effort：Rust 侧读不了/无文本层/过大一律返回 null，不抛错。
 */
export const extractHints = async (fullPath: string): Promise<FirstPageHints | null> => {
    try {
        return await invokeCore<FirstPageHints | null>('extract_regulation_hints', { path: fullPath });
    } catch {
        // 预填是锦上添花，失败不该打断登记流程
        return null;
    }
};

/** 预览外部拖入或选取的 PDF 文件（Rust 单源解析文件名，支持目录自动展开） */
export const inspectExternalFiles = (paths: string[]): Promise<ExternalRegulationCandidate[]> =>
    invokeCore<ExternalRegulationCandidate[]>('inspect_external_regulation_files', { paths });

/** 将外部 PDF 归档复制到 `{资产库}/法规标准/`（保留原文件名，重名自动加序号） */
export const archiveRegulationFiles = (
    root: string,
    sources: string[],
    trashOriginals = false,
): Promise<ArchiveRegulationResult[]> =>
    invokeCore<ArchiveRegulationResult[]>('archive_regulation_files', {
        root,
        sources,
        trashOriginals,
    });

/** 将旧独立法规目录安全复制迁移至 `{资产库}/法规标准/` */
export const migrateRegulationLibrary = (
    fromRoot: string,
    toRoot: string,
): Promise<RegulationMigrationResult> =>
    invokeCore<RegulationMigrationResult>('migrate_regulation_library', { fromRoot, toRoot });

/** 向全国标准信息公共服务平台（SAMR）核验单条国标 */
export const verifyGbStandard = (
    standardNo: string,
    year?: string | null,
): Promise<GbVerifyResult> =>
    invokeCore<GbVerifyResult>('verify_gb_standard', {
        standardNo,
        year: year ?? null,
    });

// ==================== 全文解析与 FTS5 索引 IPC（v4 §4.4） ====================

export const getRegulationOcrConfig = (): Promise<OcrConfigPublic> =>
    invokeCore<OcrConfigPublic>('get_regulation_ocr_config');

export const saveRegulationOcrConfig = (input: SaveOcrConfigInput): Promise<OcrConfigPublic> =>
    invokeCore<OcrConfigPublic>('save_regulation_ocr_config', { input });

export const testRegulationOcrConnection = (
    apiKey?: string | null,
    secretKey?: string | null,
): Promise<TestOcrConnectionResult> =>
    invokeCore<TestOcrConnectionResult>('test_regulation_ocr_connection', {
        apiKey: apiKey ?? null,
        secretKey: secretKey ?? null,
    });

export const estimateRegulationParse = (
    root: string,
    targets: ParseTargetInput[],
    options?: { forceReparse?: boolean; retryFailed?: boolean },
): Promise<EstimateParseResult> =>
    invokeCore<EstimateParseResult>('estimate_regulation_parse', {
        root,
        targets,
        forceReparse: options?.forceReparse ?? false,
        retryFailed: options?.retryFailed ?? false,
    });

export const enqueueRegulationParse = (
    root: string,
    targets: ParseTargetInput[],
    options?: { forceReparse?: boolean; retryFailed?: boolean },
): Promise<EnqueueParseResult> =>
    invokeCore<EnqueueParseResult>('enqueue_regulation_parse', {
        root,
        targets,
        forceReparse: options?.forceReparse ?? false,
        retryFailed: options?.retryFailed ?? false,
    });

export const pauseRegulationParse = (root: string): Promise<ParseQueueStatus> =>
    invokeCore<ParseQueueStatus>('pause_regulation_parse', { root });

export const resumeRegulationParse = (root: string): Promise<ParseQueueStatus> =>
    invokeCore<ParseQueueStatus>('resume_regulation_parse', { root });

export const getRegulationParseStatus = (root: string): Promise<ParseQueueStatus> =>
    invokeCore<ParseQueueStatus>('get_regulation_parse_status', { root });

export const listRegulationParseStates = (
    root: string,
    sha256s: string[],
): Promise<Record<string, ParseStateItem>> =>
    invokeCore<Record<string, ParseStateItem>>('list_regulation_parse_states', { root, sha256s });

export const syncRegulationFtsIndex = (root: string): Promise<SyncFtsResult> =>
    invokeCore<SyncFtsResult>('sync_regulation_fts_index', { root });

export const cleanupUnreferencedParsedCache = (
    root: string,
    activeSha256s: string[],
): Promise<CleanupCacheResult> =>
    invokeCore<CleanupCacheResult>('cleanup_unreferenced_parsed_cache', { root, activeSha256s });

export const searchRegulationFulltext = (params: {
    root: string;
    query: string;
    allowedSha256s: string[];
    maxSnippetsPerDoc?: number;
    focusSha256?: string;
}): Promise<SearchFulltextResult> =>
    invokeCore<SearchFulltextResult>('search_regulation_fulltext', {
        root: params.root,
        query: params.query,
        allowedSha256s: params.allowedSha256s,
        maxSnippetsPerDoc: params.maxSnippetsPerDoc ?? 3,
        focusSha256: params.focusSha256 ?? null,
    });

export const readRegulationParsedPages = (
    root: string,
    sha256: string,
    startPage: number,
    endPage: number,
): Promise<ReadParsedPagesResult> =>
    invokeCore<ReadParsedPagesResult>('read_regulation_parsed_pages', {
        root,
        sha256,
        startPage,
        endPage,
    });

export const listenRegulationParseProgress = async (
    handler: (status: ParseQueueStatus) => void,
): Promise<() => void> => {
    if (!isTauri()) return () => {};
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<ParseQueueStatus>('regulation-parse-progress', e => {
        handler(e.payload);
    });
    return unlisten;
};
