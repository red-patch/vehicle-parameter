import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { readSidecar, scanRegulations, writeSidecar } from '../utils/regulationIO';
import {
    EMPTY_FILTERS,
    regulationRecordKey,
    type RegulationFilters,
    type RegulationRecord,
    type RegulationScanResult,
    type RegulationSidecar,
    type UnregisteredFile,
} from '../utils/regulationTypes';

/**
 * 法规标准库状态（设计文档 2026-11-22 §2.1）。
 *
 * 路径已统一收口为 `{资产库根目录}/法规标准/`（不再持久化独立 `rootPath`）：
 * - 运行时由 `assetLibraryPath` 派生并写入 `rootPath`，供本页 / ⌘K / 手机查看共用；
 * - 持久化仅保留 `legacyRootPath`（自动承接旧版存储中的独立 `rootPath`），
 *   用于一次性安全复制迁移引导，迁移或忽略后清空；
 * - 记录与词表的事实源仍在磁盘上的 `_regulations.json`，每次增删改显式 `persistSidecar()`。
 */

/** 缺省空库：仅当 Rust 不可用时兜底（正常路径下 Rust 会回带默认词表/站点） */
const emptySidecar = (rootPath: string): RegulationSidecar => ({
    version: '1.0',
    rootPath,
    vocab: { levels: [], domains: [] },
    sites: [],
    records: [],
    ignoredFiles: [],
});

interface RegulationState {
    /** 当前生效的法规库目录（运行时由 `{assetLibraryPath}/法规标准` 派生，不持久化） */
    rootPath: string;
    /** 历史版本中手动指定的独立法规目录（仅用于一次性迁移引导） */
    legacyRootPath: string | null;
    sidecar: RegulationSidecar;
    scan: RegulationScanResult | null;
    filters: RegulationFilters;
    loading: boolean;
    saving: boolean;
    /** 上次错误信息（界面以一句提示呈现） */
    error: string | null;

    setRootPath: (path: string) => void;
    clearLegacyRootPath: () => void;
    setFilters: (filters: Partial<RegulationFilters>) => void;
    resetFilters: () => void;
    /** 载入：读旁路文件 + 扫描目录 */
    load: (path?: string) => Promise<void>;
    /** 仅重扫目录（改词表/标签后无需重读旁路文件时用） */
    rescan: () => Promise<void>;
    /** 把内存中的 sidecar 写回磁盘 */
    persistSidecar: () => Promise<void>;
    /** 登记未登记文件（人工确认后调用） */
    registerFile: (file: UnregisteredFile, overrides?: Partial<RegulationRecord>) => void;
    /** 批量登记 */
    registerFiles: (entries: Array<{ file: UnregisteredFile; overrides?: Partial<RegulationRecord> }>) => void;
    /** 新增或就地更新一条记录（身份 + 版本定位；改号/改年份时传 previousKey 替换旧条目） */
    upsertRecord: (record: RegulationRecord, previousKey?: string) => void;
    /** 删除记录（只删元数据，不动盘上文件） */
    removeRecord: (standardNo: string, year: string | null) => void;
    /** 批量更新选中记录的主题域（追加或替换） */
    batchUpdateDomains: (keys: string[], domains: string[], mode: 'add' | 'replace') => void;
    /** 忽略未登记文件（不再反复弹出未登记提醒） */
    ignoreFiles: (fileNames: string[]) => void;
    /** 取消忽略某个文件（重新进入未登记扫描清单） */
    unignoreFile: (fileName: string) => void;
    /** 更新词表（主题域可增补） */
    setVocab: (vocab: Partial<RegulationSidecar['vocab']>) => void;
}

const recordKey = regulationRecordKey;

export const useRegulationStore = create<RegulationState>()(
    persist(
        (set, get) => ({
            rootPath: '',
            legacyRootPath: null,
            sidecar: emptySidecar(''),
            scan: null,
            filters: EMPTY_FILTERS,
            loading: false,
            saving: false,
            error: null,

            setRootPath: (path) => {
                set({ rootPath: path, scan: null });
            },

            clearLegacyRootPath: () => set({ legacyRootPath: null }),

            setFilters: (filters) => set({ filters: { ...get().filters, ...filters } }),
            resetFilters: () => set({ filters: EMPTY_FILTERS }),

            load: async (path) => {
                const root = path !== undefined ? path : get().rootPath;
                if (!root) {
                    set({ rootPath: '', sidecar: emptySidecar(''), scan: null, error: null, loading: false });
                    return;
                }
                set({ rootPath: root, loading: true, error: null });
                try {
                    const sidecar = await readSidecar(root);
                    const scan = await scanRegulations(root);
                    // 扫描结果里的 records 已重算过引用状态，以它为准
                    set({
                        rootPath: root,
                        sidecar: {
                            ...sidecar,
                            records: scan.records,
                            ignoredFiles: sidecar.ignoredFiles ?? [],
                        },
                        scan,
                        loading: false,
                    });
                } catch (e) {
                    set({ loading: false, error: e instanceof Error ? e.message : String(e) });
                }
            },

            rescan: async () => {
                const root = get().rootPath;
                if (!root) return;
                set({ loading: true, error: null });
                try {
                    const scan = await scanRegulations(root);
                    set({
                        sidecar: { ...get().sidecar, records: scan.records },
                        scan,
                        loading: false,
                    });
                } catch (e) {
                    set({ loading: false, error: e instanceof Error ? e.message : String(e) });
                }
            },

            persistSidecar: async () => {
                const { rootPath, sidecar } = get();
                if (!rootPath) return;
                set({ saving: true, error: null });
                try {
                    await writeSidecar(rootPath, sidecar);
                    set({ saving: false });
                } catch (e) {
                    set({ saving: false, error: e instanceof Error ? e.message : String(e) });
                    throw e;
                }
            },

            registerFile: (file, overrides) => get().registerFiles([{ file, overrides }]),

            registerFiles: (entries) => {
                const sidecar = get().sidecar;
                const byKey = new Map(sidecar.records.map(r => [recordKey(r), r]));
                const newlyClaimed = new Set<string>();
                for (const { file, overrides } of entries) {
                    const p = file.parsed;
                    const rec: RegulationRecord = {
                        version: '1.0',
                        standardNo: p.standardNo,
                        year: p.year,
                        title: p.title,
                        level: p.level,
                        domains: [],
                        publishedAt: null,
                        effectiveAt: null,
                        status: p.marker && /征求意见稿|报批稿|送审稿|草案/.test(p.marker) ? '草案' : '',
                        statusOverridden: false,
                        replaces: [],
                        fileName: file.fileName,
                        fileSize: file.fileSize,
                        fileMissing: false,
                        notDownloaded: file.notDownloaded,
                        textLayer: 'unknown',
                        knowledgeCards: [],
                        note: '',
                        updatedAt: new Date().toISOString(),
                        ...overrides,
                    };
                    if (rec.fileName) newlyClaimed.add(rec.fileName);
                    byKey.set(recordKey(rec), { ...(byKey.get(recordKey(rec)) ?? {}), ...rec });
                }
                const ignoredFiles = (sidecar.ignoredFiles ?? []).filter(f => !newlyClaimed.has(f));
                set({ sidecar: { ...sidecar, records: [...byKey.values()], ignoredFiles } });
            },

            upsertRecord: (record, previousKey) => {
                const sidecar = get().sidecar;
                const nextKey = recordKey(record);
                const stamped = { ...record, updatedAt: new Date().toISOString() };
                // 若修改了身份键/年份，先移除旧键对应项，同时覆盖目标键（确认重号后）
                const filtered = sidecar.records.filter(r => {
                    const k = recordKey(r);
                    if (previousKey && previousKey !== nextKey && k === previousKey) return false;
                    return true;
                });
                const idx = filtered.findIndex(r => recordKey(r) === nextKey);
                const records =
                    idx >= 0
                        ? filtered.map((r, i) => (i === idx ? stamped : r))
                        : [...filtered, stamped];
                set({ sidecar: { ...sidecar, records } });
            },

            removeRecord: (standardNo, year) => {
                const sidecar = get().sidecar;
                const key = recordKey({ standardNo, year });
                set({
                    sidecar: {
                        ...sidecar,
                        records: sidecar.records.filter(r => recordKey(r) !== key),
                    },
                });
            },

            batchUpdateDomains: (keys, domains, mode) => {
                const keySet = new Set(keys);
                const sidecar = get().sidecar;
                const now = new Date().toISOString();
                const records = sidecar.records.map(r => {
                    if (!keySet.has(recordKey(r))) return r;
                    const nextDomains =
                        mode === 'replace'
                            ? [...domains]
                            : Array.from(new Set([...(r.domains ?? []), ...domains]));
                    return { ...r, domains: nextDomains, updatedAt: now };
                });
                set({ sidecar: { ...sidecar, records } });
            },

            ignoreFiles: (fileNames) => {
                if (fileNames.length === 0) return;
                const sidecar = get().sidecar;
                const merged = Array.from(
                    new Set([...(sidecar.ignoredFiles ?? []), ...fileNames.map(f => f.replace(/\\/g, '/'))]),
                ).sort();
                set({ sidecar: { ...sidecar, ignoredFiles: merged } });
            },

            unignoreFile: (fileName) => {
                const sidecar = get().sidecar;
                const target = fileName.replace(/\\/g, '/');
                const next = (sidecar.ignoredFiles ?? []).filter(f => f !== target);
                set({ sidecar: { ...sidecar, ignoredFiles: next } });
            },

            setVocab: (vocab) =>
                set({ sidecar: { ...get().sidecar, vocab: { ...get().sidecar.vocab, ...vocab } } }),
        }),
        {
            name: 'regulation-library-storage',
            // 仅持久化历史独立路径（供老用户迁移引导），不再持久化独立 rootPath
            partialize: (s) => ({ legacyRootPath: s.legacyRootPath }),
            merge: (persisted, current) => {
                const raw = (persisted ?? {}) as {
                    legacyRootPath?: string | null;
                    rootPath?: string;
                };
                const legacy =
                    raw.legacyRootPath !== undefined
                        ? raw.legacyRootPath
                        : raw.rootPath?.trim()
                            ? raw.rootPath.trim()
                            : null;
                return {
                    ...current,
                    legacyRootPath: legacy,
                };
            },
        },
    ),
);
