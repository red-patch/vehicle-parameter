/**
 * 法规标准库 —— 类型与纯函数（设计文档 docs/plans/2026-10-08-regulation-library-design.md）
 *
 * 与 src-tauri/src/regulations.rs 的 serde(camelCase) 结构同构。
 * **文件名解析不在这里**——那是 Rust 的单源职责（设计 §5.1 / Q18），
 * 本文件只做「消费 Rust 结果」的展示层逻辑：状态推导、站点 URL、筛选、版本链。
 */

// ==================== 数据模型 ====================

/** 法规标准库在资产库根目录下的固定子目录名（设计 2026-11-22 §2.1） */
export const REGULATION_DIR_NAME = '法规标准';

/** 由资产库根目录派生法规标准库目录（跨平台兼容 `/` 与 `\`） */
export const resolveRegulationRoot = (assetLibraryPath: string | null | undefined): string => {
    if (typeof assetLibraryPath !== 'string') return '';
    const base = assetLibraryPath.trim().replace(/[\\/]+$/, '');
    if (!base) return '';
    const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
    return `${base}${sep}${REGULATION_DIR_NAME}`;
};

/** 路径等价判定（忽略斜杠方向与尾斜杠，供历史目录迁移比对） */
export const isSameDirectoryPath = (
    a: string | null | undefined,
    b: string | null | undefined,
): boolean => {
    const norm = (s: string | null | undefined) =>
        typeof s === 'string' ? s.trim().replace(/\\/g, '/').replace(/\/+$/, '') : '';
    const na = norm(a);
    const nb = norm(b);
    return Boolean(na && nb && na === nb);
};

/** 法规记录。身份 = standardNo（含部分号），year 是版本（设计 §4.2 / Q5） */
export interface RegulationRecord {
    version: string;
    /** 身份键：规范化标准号（含部分号）—— "GB 44495"、"GB/T 18386.1" */
    standardNo: string;
    /** 版本：发布年份；无年份为 null */
    year: string | null;
    title: string;
    /** 受控属性：标准层级（单值，由标准号前缀推导——数据决定的事实） */
    level: string;
    /** 受控词表主题：主题域（多值，人工从词表选定——非受控属性，见 CONTEXT.md） */
    domains: string[];
    publishedAt: string | null;
    effectiveAt: string | null;
    /** 现行 / 即将实施 / 已被替代 / 废止 / 草案（空串 = 未知） */
    status: string;
    /** true = 已被人工覆盖，不再随日期自动推导 */
    statusOverridden: boolean;
    /** 本记录替代的标准号 */
    replaces: string[];
    /** 相对法规库根的文件名；null = 无 PDF（合法状态，Q8） */
    fileName: string | null;
    fileSize: number | null;
    /** 引用失效：文件被移走/改名（扫描算出，不持久） */
    fileMissing: boolean;
    /** iCloud 未下载占位文件 */
    notDownloaded: boolean;
    /** has / none / unknown */
    textLayer: string;
    /** 知识卡相对文件名（P2 自动填充） */
    knowledgeCards: string[];
    unparsedReason?: string;
    /** PDF 文件内容 64 位小写 SHA-256（打通 _parsed/<hash16>.json 与 MCP） */
    contentSha256?: string | null;
    /** 显式跳过云端全文解析 */
    skipOcr?: boolean;
    note: string;
    updatedAt: string;
}

export interface RegulationVocab {
    levels: string[];
    domains: string[];
}

/** 权威查询站点模板（设计 §5.4 / Q26） */
export interface SiteTemplate {
    name: string;
    /** 适用层级（空 = 全部） */
    levels: string[];
    /** URL 模板，占位符 {no} / {compact} / {lower} */
    urlTemplate: string;
    /** 是否支持自动回填（仅国标 true） */
    supportsVerify: boolean;
}

export interface RegulationSidecar {
    version: string;
    rootPath: string;
    vocab: RegulationVocab;
    sites: SiteTemplate[];
    records: RegulationRecord[];
    /** 用户显式忽略的相对路径（扫描时不再反复提示未登记） */
    ignoredFiles?: string[];
}

/** 文件名解析结果（Rust 回传） */
export interface ParsedName {
    standardNo: string;
    year: string | null;
    title: string;
    level: string;
    marker: string | null;
    unparsedReason: string | null;
}

/** 盘上未登记的文件 */
export interface UnregisteredFile {
    fileName: string;
    fileSize: number;
    notDownloaded: boolean;
    parsed: ParsedName;
}

/** 外部拖入/选取的候选 PDF 文件（归档确认用） */
export interface ExternalRegulationCandidate {
    sourcePath: string;
    baseName: string;
    fileSize: number;
    notDownloaded: boolean;
    parsed: ParsedName;
}

/** 外部 PDF 归档复制结果 */
export interface ArchiveRegulationResult {
    sourcePath: string;
    fileName: string;
    fileSize: number;
    notDownloaded: boolean;
    alreadyInLibrary: boolean;
    trashed: boolean;
    error: string | null;
}

/** 旧独立目录 → 根目录安全迁移摘要 */
export interface RegulationMigrationResult {
    copiedFiles: number;
    skippedExistingFiles: number;
    skippedDatalessFiles: string[];
    mergedRecords: number;
    skippedConflictRecords: number;
}

/** SAMR 单条国标权威信息 */
export interface SamrStandardItem {
    id: string;
    fullCode: string;
    standardNo: string;
    year: string | null;
    title: string;
    status: string;
    rawStatus: string;
    publishedAt: string | null;
    effectiveAt: string | null;
    nature: string;
    detailUrl: string;
}

/** 单条国标 SAMR 核验结果 */
export interface GbVerifyResult {
    queryStandardNo: string;
    matched: SamrStandardItem | null;
    exactYearMatch: boolean;
    newerVersions: SamrStandardItem[];
    allVersions: SamrStandardItem[];
}

export interface RegulationScanResult {
    rootExists: boolean;
    records: RegulationRecord[];
    unregistered: UnregisteredFile[];
    sidecarExists: boolean;
    ignoredCount?: number;
}

/**
 * 首页预填线索（设计 Q16）。Rust 从标准 PDF 首页抽出，**仅供预填**——
 * 人工确认后才入库。抽不出时 Rust 返回 null。
 */
export interface FirstPageHints {
    publishedAt: string | null;
    effectiveAt: string | null;
    replaces: string[];
    isDraft: boolean;
    /** `has` / `none`——本工具能否从这份 PDF 抽出正文 */
    textLayer: string;
}

/** 把线索并进一条记录（不覆盖已填的值——人工填的优先） */
export const applyHints = (rec: RegulationRecord, hints: FirstPageHints | null): RegulationRecord => {
    if (!hints) return rec;
    return {
        ...rec,
        publishedAt: rec.publishedAt ?? hints.publishedAt,
        effectiveAt: rec.effectiveAt ?? hints.effectiveAt,
        replaces: rec.replaces.length ? rec.replaces : hints.replaces,
        status: rec.status || (hints.isDraft ? '草案' : ''),
        // 文本层只在原本未知时采纳探测结果；不把 has/none 降级成 unknown
        textLayer:
            rec.textLayer === 'unknown' && hints.textLayer ? hints.textLayer : rec.textLayer,
    };
};

// ==================== 状态推导（设计 Q7：日期推导 + 人工覆盖位） ====================

export const STATUS_VALUES = ['现行', '即将实施', '已被替代', '废止', '草案', '未知'] as const;
export type StatusValue = (typeof STATUS_VALUES)[number];

/** 状态展示顺序（筛选项按此排列） */
export const STATUS_ORDER: Record<string, number> = {
    现行: 0,
    即将实施: 1,
    草案: 2,
    已被替代: 3,
    废止: 4,
    未知: 9,
};

export const statusLabel = (s: string): string => (s && s.trim() ? s : '未知');

/** 稿别判定：标记文本或显式状态为「草案」都算 */
const DRAFT_RE = /征求意见稿|报批稿|送审稿|草案/;

/**
 * 推导状态（纯函数）。
 *
 * 顺序即优先级：人工覆盖 > 稿别（草案）> 日期推导 > 显式状态 > 未知。
 *
 * 「已被替代 / 废止」**无法从日期推出**——那要靠权威核验（P1）或人工标注，
 * 所以这里只覆盖「现行 / 即将实施 / 草案」三档，其余交给 `statusOverridden`。
 *
 * 草案优先于日期：登记时对征求意见稿预填了 `status='草案'`（Q7/Q16），
 * 若让日期先判，这份草案一旦填了实施日期就会被显示成「现行」——把稿别丢了。
 */
export const deriveStatus = (
    rec: Pick<RegulationRecord, 'status' | 'statusOverridden' | 'publishedAt' | 'effectiveAt'> & {
        marker?: string | null;
    },
    today: string = new Date().toISOString().slice(0, 10),
): StatusValue => {
    if (rec.statusOverridden && rec.status?.trim()) return rec.status.trim() as StatusValue;

    const explicit = rec.status?.trim() ?? '';
    const isDraft = DRAFT_RE.test(rec.marker?.trim() ?? '') || explicit === '草案';
    if (isDraft) return '草案';

    const eff = rec.effectiveAt?.trim();
    if (eff && /^\d{4}-\d{2}-\d{2}$/.test(eff)) {
        return today < eff ? '即将实施' : '现行';
    }
    // 只有发布日期、没有实施日期：标准已发布（如早年未标注实施日的文件）
    const pub = rec.publishedAt?.trim();
    if (pub && /^\d{4}-\d{2}-\d{2}$/.test(pub)) return '现行';

    // 显式写死的状态（人工填了但没勾"覆盖"）也认
    if (explicit && explicit !== '未知') return explicit as StatusValue;
    return '未知';
};

// ==================== 权威查询站点（设计 §5.4） ====================

/**
 * 填充站点 URL 模板。
 *
 * 占位符：
 * - `{no}`      原样标准号（"GB 44495"）
 * - `{compact}` 去空格（"GB/T18386.1"）
 * - `{lower}`   去空格小写（"gbt18386.1"）
 * - `{code}`    **去掉发布机构前缀后的代号**，小写（"SAE J3016" → "j3016"）。
 *   SAE 规范页只认代号（实测 `…/content/j3016/` 200，`…/content/saej3016/` 不存在）。
 */
export const formatSiteUrl = (template: string, standardNo: string): string => {
    const no = (standardNo ?? '').trim();
    const parts = no.split(/\s+/).filter(Boolean);
    const code = (parts.length > 1 ? parts[parts.length - 1] : no).toLowerCase();
    return template
        .replace(/\{no\}/g, encodeURIComponent(no))
        .replace(/\{compact\}/g, encodeURIComponent(no.replace(/\s+/g, '')))
        .replace(/\{lower\}/g, encodeURIComponent(no.replace(/\s+/g, '').toLowerCase()))
        .replace(/\{code\}/g, encodeURIComponent(code));
};

/** 按层级挑站点：levels 命中优先，空 levels 视为通用兜底 */
export const pickSite = (sites: SiteTemplate[], level: string): SiteTemplate | null => {
    if (!sites.length) return null;
    const exact = sites.find(s => s.levels.includes(level));
    if (exact) return exact;
    return sites.find(s => s.levels.length === 0) ?? null;
};

/** 该记录可用的全部站点入口（精确匹配 + 通用），供「权威查询」下拉 */
export const sitesForLevel = (sites: SiteTemplate[], level: string): SiteTemplate[] => {
    const exact = sites.filter(s => s.levels.includes(level));
    const generic = sites.filter(s => s.levels.length === 0);
    return [...exact, ...generic];
};

// ==================== 版本链（设计 Q6 / Q13） ====================

/**
 * 取身份键：标准号本身（年份是版本，不是身份——设计 Q5）。
 *
 * 会**去掉尾部 4 位年份**：用户若把 `GB 44495-2024` 整串填进标准号，
 * 年份会同时落在 standardNo 和 year 上，身份键就废了（同一标准的不同版本会被当成两条）。
 * 部分号**保留**（`GB/T 34590.1-2022` → `GB/T 34590.1`）——部分号属身份本身。
 * 非 4 位尾部不去年份（`SAE J3016-202104` 是修订代号）。
 */
export const identityOf = (rec: Pick<RegulationRecord, 'standardNo'>): string => {
    const s = (rec.standardNo ?? '').trim();
    const m = /^(.*?)-\s*(\d{4})$/.exec(s);
    return m ? m[1].trim() : s;
};

/**
 * 把「标准号整串」拆成身份 + 版本：`GB 44495-2024` → `{standardNo:'GB 44495', year:'2024'}`。
 * 用于用户把标准号和年份连在一起填进一个输入框时自动归位（部分号不受影响：
 * `GB/T 34590.1` 尾部不是 4 位数字，不会被拆）。
 */
export const splitStandardNoYear = (raw: string): { standardNo: string; year: string | null } => {
    const s = (raw ?? '').trim();
    const m = /^(.*?\S)\s*-\s*(\d{4})$/.exec(s);
    return m ? { standardNo: m[1].trim(), year: m[2] } : { standardNo: s, year: null };
};

/** 冲突判定的归一键：身份 + 版本；年份连写在标准号里也先拆开 */
const conflictKey = (r: Pick<RegulationRecord, 'standardNo' | 'year'>): string => {
    const split = splitStandardNoYear(r.standardNo);
    const year = r.year ?? split.year;
    return `${identityOf({ standardNo: split.standardNo })}@${year ?? ''}`;
};

/** 待登记项与已有记录的身份+版本冲突（设计 ADR-0002：永不静默覆盖） */
export const findConflicts = (
    existing: RegulationRecord[],
    incoming: Array<Pick<RegulationRecord, 'standardNo' | 'year'>>,
): Array<Pick<RegulationRecord, 'standardNo' | 'year'>> => {
    const taken = new Set(existing.map(conflictKey));
    const seen = new Set<string>();
    const out: Array<Pick<RegulationRecord, 'standardNo' | 'year'>> = [];
    for (const inc of incoming) {
        const key = conflictKey(inc);
        if ((taken.has(key) || seen.has(key)) && !out.some(o => conflictKey(o) === key)) {
            out.push(inc);
        }
        seen.add(key);
    }
    return out;
};

/** 版本排序：年份新在前；无年份排最后 */
export const compareVersionDesc = (a: RegulationRecord, b: RegulationRecord): number => {
    const ya = a.year ?? '';
    const yb = b.year ?? '';
    if (ya !== yb) return yb.localeCompare(ya);
    return (a.title ?? '').localeCompare(b.title ?? '');
};

/** 按身份分组出「版本链」：同 standardNo 的多条记录 */
export const buildVersionChains = (
    records: RegulationRecord[],
): Map<string, RegulationRecord[]> => {
    const map = new Map<string, RegulationRecord[]>();
    for (const rec of records) {
        const key = identityOf(rec);
        const list = map.get(key);
        if (list) list.push(rec);
        else map.set(key, [rec]);
    }
    for (const list of map.values()) list.sort(compareVersionDesc);
    return map;
};

/** 同身份下的最新版本（列表主行用） */
export const latestOfChain = (chain: RegulationRecord[]): RegulationRecord =>
    [...chain].sort(compareVersionDesc)[0];

// ==================== 筛选与搜索（纯函数） ====================

export interface RegulationFilters {
    levels: string[];
    domains: string[];
    statuses: string[];
    /** 关键词：标准号 / 名称 / 主题域 / 备注 */
    query: string;
}

export const EMPTY_FILTERS: RegulationFilters = { levels: [], domains: [], statuses: [], query: '' };

/** 多值 facet 语义：空筛选 = 不过滤；命中「任一」即通过（与资产受控属性一致） */
const hitsAny = (selected: string[], values: string[]): boolean =>
    selected.length === 0 || selected.some(s => values.includes(s));

export const filterRecords = (
    records: RegulationRecord[],
    filters: RegulationFilters,
    today?: string,
): RegulationRecord[] => {
    const q = filters.query.trim().toLowerCase();
    return records.filter(rec => {
        const status = deriveStatus(rec, today);
        if (!hitsAny(filters.levels, rec.level ? [rec.level] : [])) return false;
        if (!hitsAny(filters.domains, rec.domains ?? [])) return false;
        if (!hitsAny(filters.statuses, [statusLabel(status)])) return false;
        if (!q) return true;
        const haystack = [rec.standardNo, rec.title, ...(rec.domains ?? []), rec.note ?? '']
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });
};

// ==================== 其它展示助手 ====================

/** 人类可读文件大小 */
export const formatSize = (bytes: number | null | undefined): string => {
    if (!bytes || bytes <= 0) return '—';
    const mb = bytes / 1024 / 1024;
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/** 从相对路径取末段文件名 */
export const baseNameOf = (relPath: string): string =>
    relPath.split('/').filter(Boolean).pop() ?? relPath;

/** 记录的健康告警（列表行上以图标提示，详情抽屉给整句） */
export type RecordIssue = 'file-missing' | 'no-file' | 'not-downloaded' | 'no-text-layer' | null;

export const recordIssue = (rec: RegulationRecord): RecordIssue => {
    if (rec.fileMissing) return 'file-missing';
    if (!rec.fileName) return 'no-file';
    if (rec.notDownloaded) return 'not-downloaded';
    if (rec.textLayer === 'none') return 'no-text-layer';
    return null;
};

export const issueText: Record<Exclude<RecordIssue, null>, string> = {
    'file-missing': '文件缺失：登记的文件不在库目录里，可能已被移动或改名',
    'no-file': '未收录文件：仅有元数据（如标准需购买，或只留了知识卡）',
    'not-downloaded': '文件未下载到本机（iCloud 占位），打开前需先下载',
    'no-text-layer': '扫描件：无可提取文本，正文检索覆盖不到这一份',
};

/** 记录定位键（身份 + 版本） */
export const regulationRecordKey = (r: Pick<RegulationRecord, 'standardNo' | 'year'>): string =>
    `${identityOf(r)}@${r.year ?? ''}`;

/** 是否为支持 SAMR 自动核验的国标（GB / GB/T / GB/Z） */
export const isGbStandardNo = (standardNo: string | null | undefined): boolean => {
    const s = (standardNo ?? '').trim().toUpperCase();
    return /^GB(?:\/[A-Z]+)?\s+\d/.test(s) || /^GB\/[A-Z]+\d/.test(s);
};

/**
 * 将 SAMR 权威条目合并到本地记录（人工确认后调用）。
 * - 权威发布/实施日期直接回填；
 * - 权威状态为「已被替代 / 废止」时自动锁定 `statusOverridden`（防止被日期推导覆盖）；
 * - 权威名称在本地缺省时补齐，本地已有名称保留不动。
 */
export const applyVerifyResult = (
    rec: RegulationRecord,
    item: SamrStandardItem,
): RegulationRecord => {
    const nextStatus = item.status && item.status !== '未知' ? item.status : rec.status;
    const lockStatus =
        nextStatus === '已被替代' || nextStatus === '废止'
            ? true
            : nextStatus === '现行' || nextStatus === '即将实施'
                ? false
                : rec.statusOverridden;
    return {
        ...rec,
        year: rec.year ?? item.year,
        title: rec.title?.trim() ? rec.title : item.title,
        publishedAt: item.publishedAt ?? rec.publishedAt,
        effectiveAt: item.effectiveAt ?? rec.effectiveAt,
        status: nextStatus,
        statusOverridden: lockStatus,
    };
};

/** 判断权威条目是否与本地记录存在可回填差异 */
export const hasVerifyUpdates = (
    rec: RegulationRecord,
    item: SamrStandardItem,
): boolean => {
    const curStatus = deriveStatus(rec);
    const nextStatus = item.status && item.status !== '未知' ? item.status : curStatus;
    if (nextStatus !== curStatus) return true;
    if (item.publishedAt && item.publishedAt !== rec.publishedAt) return true;
    if (item.effectiveAt && item.effectiveAt !== rec.effectiveAt) return true;
    if (!rec.year && item.year) return true;
    if (!rec.title?.trim() && item.title) return true;
    return false;
};

/** 生成新记录的空模板（登记未识别文件 / 手工新增用） */
export const emptyRecord = (over: Partial<RegulationRecord> = {}): RegulationRecord => ({
    version: '1.0',
    standardNo: '',
    year: null,
    title: '',
    level: '',
    domains: [],
    publishedAt: null,
    effectiveAt: null,
    status: '',
    statusOverridden: false,
    replaces: [],
    fileName: null,
    fileSize: null,
    fileMissing: false,
    notDownloaded: false,
    textLayer: 'unknown',
    knowledgeCards: [],
    contentSha256: null,
    skipOcr: false,
    note: '',
    updatedAt: new Date().toISOString(),
    ...over,
});

// ==================== 全文解析与 FTS5 检索类型（v4 设计 §4.3 & §4.4） ====================

export type SearchScope = 'all' | 'metadata' | 'fulltext';

export interface OcrConfigPublic {
    provider: string;
    hasApiKey: boolean;
    apiKeyMasked: string;
    hasSecretKey: boolean;
    secretKeyMasked: string;
    autoQueueEnabled: boolean;
    batchConfirmPageThreshold: number;
    monthlyUsedPages: number;
    monthlyQuota: number;
}

export interface SaveOcrConfigInput {
    apiKey?: string | null;
    secretKey?: string | null;
    clearCredentials?: boolean;
    autoQueueEnabled?: boolean;
    batchConfirmPageThreshold?: number;
}

export interface TestOcrConnectionResult {
    ok: boolean;
    message: string;
}

export interface ParseTargetInput {
    sha256: string;
    fileName: string;
    fileSize: number;
}

export interface EstimateParseResult {
    actionableCount: number;
    skippedCount: number;
    estimatedPages: number;
    estimatedFallbackCount: number;
    monthlyUsedPages: number;
    monthlyQuota: number;
    requiresConfirmation: boolean;
}

export interface EnqueueParseResult {
    queuedCount: number;
    skippedCount: number;
    estimatedPages: number;
}

export interface FailedItemPayload {
    sha256: string;
    fileName: string;
    error: string;
}

export interface ParseQueueStatus {
    state: 'idle' | 'running' | 'paused';
    pausedReason: 'user' | 'quota_exceeded' | 'network_error' | null;
    pendingCount: number;
    doneCount: number;
    failedCount: number;
    currentSha256: string | null;
    currentFile: string | null;
    currentChunk: number;
    totalChunks: number;
    monthlyUsedPages: number;
    justCompletedSha256?: string;
    failedItem?: FailedItemPayload;
}

export type ParseStatusKind =
    | 'parsed'
    | 'pending'
    | 'running'
    | 'failed'
    | 'dataless'
    | 'corrupt'
    | 'unparsed';

export interface ParseStateItem {
    status: ParseStatusKind;
    pageCount: number | null;
    errorMessage: string | null;
}

export interface SyncFtsResult {
    indexedDocs: number;
    totalPages: number;
    datalessParsedFiles: number;
    corruptFiles: string[];
}

export interface CleanupCacheResult {
    removedFiles: number;
    freedBytes: number;
    removedIndexDocs: number;
}

export interface HighlightSpan {
    /** UTF-16 码元起始偏移（含） */
    start: number;
    /** UTF-16 码元结束偏移（不含） */
    end: number;
}

export interface SnippetItem {
    pageNum: number;
    headings: string[];
    text: string;
    highlights: HighlightSpan[];
}

export interface MatchedPageHit {
    pageNum: number;
    hitCount: number;
}

export interface SearchDocHit {
    sha256: string;
    totalHits: number;
    samePageAllHit: boolean;
    matchedPages: MatchedPageHit[];
    snippets: SnippetItem[];
}

export interface SearchFulltextResult {
    queryTokens: string[];
    docs: SearchDocHit[];
}

export interface ParsedPage {
    pageNum: number;
    headings: string[];
    markdown: string;
}

export interface ReadParsedPagesResult {
    sha256: string;
    pageCount: number;
    pages: ParsedPage[];
}

/** 全文排序状态位次（v4 §4.3：现行(0) < 即将实施(1) < 草案(2) < 未知(3) < 已被替代(4) < 废止(5)） */
export const SEARCH_STATUS_RANK: Record<string, number> = {
    现行: 0,
    即将实施: 1,
    草案: 2,
    未知: 3,
    已被替代: 4,
    废止: 5,
};

/**
 * 与 Rust 侧完全同构的查询词法切分（v4 §4.3 & §6）：
 * - 全角双引号 “” 规范为 "
 * - 成对双引号内提取精确短语（未闭合引号按普通词处理）
 * - NFKC 全角转半角 + ASCII 小写 + 去重保序
 */
export const tokenizeRegulationQuery = (query: string): string[] => {
    const nfkc = query.replace(/[“”]/g, '"').normalize('NFKC');
    const raw: string[] = [];
    let i = 0;
    while (i < nfkc.length) {
        if (/\s/.test(nfkc[i])) {
            i++;
            continue;
        }
        if (nfkc[i] === '"') {
            const closeIdx = nfkc.indexOf('"', i + 1);
            if (closeIdx !== -1) {
                const phrase = nfkc.slice(i + 1, closeIdx).trim().replace(/\s+/g, ' ');
                if (phrase) raw.push(phrase);
                i = closeIdx + 1;
                continue;
            }
            i++;
            continue;
        }
        const start = i;
        while (i < nfkc.length && !/\s/.test(nfkc[i]) && nfkc[i] !== '"') {
            i++;
        }
        const word = nfkc.slice(start, i);
        if (word) raw.push(word);
    }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tok of raw) {
        const lower = tok.replace(/[A-Z]/g, ch => ch.toLowerCase());
        if (lower && !seen.has(lower)) {
            seen.add(lower);
            out.push(lower);
        }
    }
    return out;
};

/** 与 Rust `markdown_to_plain_text` 同构的纯文本清洗（保留原始大小写 + NFKC） */
export const markdownToPlainText = (md: string): string => {
    const stripped = md
        .replace(/<\/?(?:tr|td|th|br|p|div|li|table|thead|tbody|h[1-6])[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/gm, ' ')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/\*\*|__|`/g, '')
        .replace(/\|/g, ' ');
    return stripped.normalize('NFKC').replace(/\s+/g, ' ').trim();
};

/** 仅将 ASCII A-Z 转小写（确保与原文 UTF-16/UTF-8 长度 1:1 对齐） */
export const toAsciiLower = (s: string): string => s.replace(/[A-Z]/g, ch => ch.toLowerCase());

/** 判断标准号或标题是否同时包含所有查询词（v4 §4.3 五级排序第一维） */
export const matchesTitleOrNoAllTokens = (
    rec: Pick<RegulationRecord, 'standardNo' | 'year' | 'title'>,
    tokens: string[],
): boolean => {
    if (tokens.length === 0) return false;
    const hay = toAsciiLower(
        `${rec.standardNo ?? ''} ${rec.year ?? ''} ${rec.title ?? ''}`.normalize('NFKC'),
    );
    return tokens.every(t => hay.includes(t));
};

/**
 * 确定性五级排序比较器（v4 §4.3）：
 * (titleOrNoExactMatch DESC, samePageAllHit DESC, totalHits DESC, statusRank ASC, standardNo ASC)
 */
export const compareRegulationSearchRank = (
    a: { record: RegulationRecord; hit?: SearchDocHit },
    b: { record: RegulationRecord; hit?: SearchDocHit },
    tokens: string[],
    today?: string,
): number => {
    const aTitle = matchesTitleOrNoAllTokens(a.record, tokens) ? 1 : 0;
    const bTitle = matchesTitleOrNoAllTokens(b.record, tokens) ? 1 : 0;
    if (aTitle !== bTitle) return bTitle - aTitle;

    const aSame = a.hit?.samePageAllHit ? 1 : 0;
    const bSame = b.hit?.samePageAllHit ? 1 : 0;
    if (aSame !== bSame) return bSame - aSame;

    const aHits = a.hit?.totalHits ?? 0;
    const bHits = b.hit?.totalHits ?? 0;
    if (aHits !== bHits) return bHits - aHits;

    const aRank = SEARCH_STATUS_RANK[deriveStatus(a.record, today)] ?? 3;
    const bRank = SEARCH_STATUS_RANK[deriveStatus(b.record, today)] ?? 3;
    if (aRank !== bRank) return aRank - bRank;

    return (a.record.standardNo || '').localeCompare(b.record.standardNo || '', 'zh-CN', {
        numeric: true,
    });
};
