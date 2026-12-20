import { existsSync, readFileSync, statSync } from 'node:fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    compareRegulationSearchRank,
    compareVersionDesc,
    deriveStatus,
    filterRecords,
    identityOf,
    markdownToPlainText,
    statusLabel,
    toAsciiLower,
    tokenizeRegulationQuery,
    type RegulationRecord,
    type SearchDocHit,
} from '../../../src/utils/regulationTypes';
import { resolveSafeSubpath } from '../provider/localProvider';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

const SUPERSEDED_STATUSES = new Set(['已被替代', '废止']);
const MAX_READ_PAGES = 10;
const MAX_UNPARSED_SAMPLE = 20;

interface ParsedPageDisk {
    pageNum: number;
    headings?: string[];
    markdown?: string;
    plainText?: string;
    isBlank?: boolean;
}

interface ParsedDocDisk {
    schemaVersion: number;
    sha256: string;
    pageCount: number;
    pages: ParsedPageDisk[];
}

type ParsedDocLoadResult =
    | { status: 'parsed'; doc: ParsedDocDisk }
    | { status: 'unparsed' }
    | { status: 'not_downloaded' }
    | { status: 'corrupt' };

function sameStandard(a: string, b: string): boolean {
    const norm = (s: string) => identityOf({ standardNo: s }).replace(/\s+/g, '').toUpperCase();
    return Boolean(norm(a)) && norm(a) === norm(b);
}

/** APFS / iCloud Drive dataless 占位文件检测（blocks === 0 && size > 0） */
function isDatalessFile(fullPath: string): boolean {
    try {
        const st = statSync(fullPath);
        return typeof st.blocks === 'number' && st.blocks === 0 && st.size > 0;
    } catch {
        return false;
    }
}

function loadParsedDoc(
    rootPath: string | undefined,
    sha256: string | null | undefined,
    mode: 'local' | 'remote',
): ParsedDocLoadResult {
    if (mode !== 'local' || !rootPath || !sha256 || sha256.trim().length < 16) {
        return { status: 'unparsed' };
    }
    const prefix = sha256.trim().slice(0, 16);
    if (!/^[a-fA-F0-9]{16}$/.test(prefix)) {
        return { status: 'unparsed' };
    }
    const parsedPath = resolveSafeSubpath(rootPath, `_parsed/${prefix}.json`);
    if (!parsedPath || !existsSync(parsedPath)) {
        return { status: 'unparsed' };
    }
    if (isDatalessFile(parsedPath)) {
        return { status: 'not_downloaded' };
    }
    try {
        const raw = readFileSync(parsedPath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<ParsedDocDisk>;
        if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.pages)) {
            return { status: 'corrupt' };
        }
        return {
            status: 'parsed',
            doc: {
                schemaVersion: 1,
                sha256: typeof parsed.sha256 === 'string' ? parsed.sha256 : sha256,
                pageCount: typeof parsed.pageCount === 'number' ? parsed.pageCount : parsed.pages.length,
                pages: parsed.pages,
            },
        };
    } catch {
        return { status: 'corrupt' };
    }
}

function resolveRegulationLocalPaths(
    rec: RegulationRecord,
    rootPath: string | undefined,
    mode: 'local' | 'remote',
) {
    if (mode !== 'local' || !rootPath) {
        return { filePath: null, knowledgeCardPaths: [] as string[] };
    }
    let filePath: string | null = null;
    if (rec.fileName) {
        const candidate = resolveSafeSubpath(rootPath, rec.fileName);
        if (candidate && existsSync(candidate)) filePath = candidate;
    }
    const knowledgeCardPaths: string[] = [];
    for (const card of rec.knowledgeCards ?? []) {
        const candidate = resolveSafeSubpath(rootPath, card);
        if (candidate && existsSync(candidate)) knowledgeCardPaths.push(candidate);
    }
    return { filePath, knowledgeCardPaths };
}

function buildPlainSnippet(plainText: string, lowerTokens: string[]): { text: string; hitCount: number } | null {
    if (!plainText) return null;
    const lowered = toAsciiLower(plainText);
    let firstPos = -1;
    let totalHits = 0;

    for (const token of lowerTokens) {
        let idx = lowered.indexOf(token);
        while (idx !== -1) {
            totalHits += 1;
            if (firstPos === -1 || idx < firstPos) firstPos = idx;
            idx = lowered.indexOf(token, idx + token.length);
        }
    }
    if (firstPos === -1) return null;

    const before = 45;
    const after = 75;
    const start = Math.max(0, firstPos - before);
    const end = Math.min(plainText.length, firstPos + after);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < plainText.length ? '…' : '';
    return {
        text: `${prefix}${plainText.slice(start, end).trim()}${suffix}`,
        hitCount: totalHits,
    };
}

export function registerRegulationTools(server: McpServer, provider: VpwDataProvider): void {
    server.registerTool(
        'vpw_search_regulations',
        {
            title: '检索法规标准库',
            description:
                '按标准号（含部分号如 GB/T 18386.1）、关键词、标准层级、主题域或现行状态检索法规标准记录，返回元数据、正文解析状态及本地 PDF/知识卡路径。',
            inputSchema: z.object({
                query: z.string().optional().describe('搜索关键词（标准号、标题、备注）'),
                standardNo: z.string().optional().describe('按标准号过滤（规范化匹配，部分号严格区分）'),
                levels: z.array(z.string()).optional().describe('标准层级（如 ["国标", "行标", "国际"]）'),
                domains: z.array(z.string()).optional().describe('主题域（如 ["智能驾驶", "功能安全"]）'),
                statuses: z.array(z.string()).optional().describe('状态（现行/即将实施/已被替代/废止/草案）'),
                onlyWithFile: z.boolean().optional().describe('仅返回关联有本地 PDF 文件的记录'),
                limit: z.number().int().min(1).max(100).optional().describe('最多返回条数，默认 30'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const payload = await provider.listRegulations();
                const all = payload.sidecar.records;
                const filtered = filterRecords(all, {
                    query: args.query ?? '',
                    levels: args.levels ?? [],
                    domains: args.domains ?? [],
                    statuses: args.statuses ?? [],
                }).filter(rec => {
                    if (args.standardNo && !sameStandard(rec.standardNo, args.standardNo)) {
                        return false;
                    }
                    if (args.onlyWithFile && (!rec.fileName || rec.fileMissing)) {
                        return false;
                    }
                    return true;
                });

                const limit = args.limit ?? 30;
                const items = filtered.slice(0, limit).map(rec => {
                    const paths = resolveRegulationLocalPaths(rec, payload.rootPath, provider.mode);
                    const loaded = loadParsedDoc(payload.rootPath, rec.contentSha256, provider.mode);
                    return {
                        standardNo: rec.standardNo,
                        year: rec.year,
                        title: rec.title,
                        level: rec.level,
                        domains: rec.domains,
                        effectiveStatus: statusLabel(deriveStatus(rec)),
                        publishedAt: rec.publishedAt,
                        effectiveAt: rec.effectiveAt,
                        replaces: rec.replaces,
                        fileName: rec.fileName,
                        fileMissing: rec.fileMissing,
                        contentSha256: rec.contentSha256 ?? null,
                        parsed: loaded.status === 'parsed',
                        pageCount: loaded.status === 'parsed' ? loaded.doc.pageCount : null,
                        knowledgeCards: rec.knowledgeCards,
                        ...paths,
                    };
                });

                return okResult({
                    configured: payload.configured,
                    rootPath: payload.rootPath ?? null,
                    vocab: payload.sidecar.vocab,
                    total: filtered.length,
                    returned: items.length,
                    items,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_get_regulation_detail',
        {
            title: '获取法规标准详情与替代关系链',
            description:
                '根据标准号（及可选年份）获取法规完整元数据、替代关系链（replaces 与库内反向 replacedBy）、正文解析状态以及本地 PDF / 知识卡文件路径。',
            inputSchema: z.object({
                standardNo: z.string().min(1).describe('标准号（如 "GB 44495"、"GB/T 18386.1"）'),
                year: z.string().optional().describe('可选年份（同一标准号存在多版本时精确指定）'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const payload = await provider.listRegulations();
                const matches = payload.sidecar.records.filter(r => sameStandard(r.standardNo, args.standardNo));
                if (matches.length === 0) {
                    return errResult(`法规库中未找到标准号「${args.standardNo}」`);
                }

                const sorted = matches.slice().sort(compareVersionDesc);
                const target = args.year
                    ? sorted.find(m => m.year === args.year)
                    : sorted[0];
                if (!target) {
                    return errResult(
                        `标准「${args.standardNo}」不存在年份「${args.year}」`,
                        { availableYears: sorted.map(m => m.year) },
                    );
                }

                const replacedBy = payload.sidecar.records
                    .filter(r => r.replaces?.some(oldNo => sameStandard(oldNo, target.standardNo)))
                    .map(r => ({
                        standardNo: r.standardNo,
                        year: r.year,
                        title: r.title,
                        effectiveStatus: statusLabel(deriveStatus(r)),
                    }));

                const paths = resolveRegulationLocalPaths(target, payload.rootPath, provider.mode);
                const loaded = loadParsedDoc(payload.rootPath, target.contentSha256, provider.mode);
                return okResult({
                    record: {
                        ...target,
                        effectiveStatus: statusLabel(deriveStatus(target)),
                    },
                    contentSha256: target.contentSha256 ?? null,
                    parsed: loaded.status === 'parsed',
                    pageCount: loaded.status === 'parsed' ? loaded.doc.pageCount : null,
                    otherVersions: sorted
                        .filter(m => m !== target)
                        .map(m => ({
                            year: m.year,
                            effectiveStatus: statusLabel(deriveStatus(m)),
                            fileName: m.fileName,
                        })),
                    replacedBy,
                    ...paths,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_search_regulation_fulltext',
        {
            title: '法规标准正文全文检索',
            description:
                '在已解析的法规标准正文中按关键词（支持空格分隔多词文档级 AND）检索条款，返回命中页码、章节标题与纯文本摘要片段（不含 HTML 标签）及解析覆盖率。默认排除已被替代/废止的旧版本。',
            inputSchema: z.object({
                query: z.string().min(1).describe('搜索关键词，多个词以空格分隔执行文档级 AND 匹配'),
                standardNo: z.string().optional().describe('限定在指定标准号内检索'),
                levels: z.array(z.string()).optional().describe('按标准层级过滤'),
                domains: z.array(z.string()).optional().describe('按主题域过滤'),
                statuses: z.array(z.string()).optional().describe('按状态过滤（显式传入时覆盖默认排除旧版行为）'),
                includeSuperseded: z
                    .boolean()
                    .optional()
                    .describe('是否包含已被替代/废止的历史版本，默认 false'),
                limit: z.number().int().min(1).max(50).optional().describe('最多返回命中文档数，默认 10'),
                maxSnippetsPerDoc: z
                    .number()
                    .int()
                    .min(1)
                    .max(20)
                    .optional()
                    .describe('每份文档最多返回的命中片段数，默认 3'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const tokens = tokenizeRegulationQuery(args.query);
                if (tokens.length === 0) {
                    return errResult('搜索关键词不能为空');
                }
                const lowerTokens = tokens.map(toAsciiLower);

                const payload = await provider.listRegulations();
                const includeSuperseded = args.includeSuperseded ?? false;
                const explicitStatuses = args.statuses ?? [];

                const candidates = filterRecords(payload.sidecar.records, {
                    query: '',
                    levels: args.levels ?? [],
                    domains: args.domains ?? [],
                    statuses: explicitStatuses,
                }).filter(rec => {
                    if (args.standardNo && !sameStandard(rec.standardNo, args.standardNo)) {
                        return false;
                    }
                    if (!includeSuperseded && explicitStatuses.length === 0) {
                        if (SUPERSEDED_STATUSES.has(deriveStatus(rec))) return false;
                    }
                    return true;
                });

                let parsedCount = 0;
                let unparsedCount = 0;
                let notDownloadedCount = 0;
                const unparsedSample: Array<{
                    standardNo: string;
                    year: string | null;
                    title: string;
                    reason: 'unparsed' | 'not_downloaded' | 'no_file' | 'corrupt';
                }> = [];

                const pushSample = (
                    rec: RegulationRecord,
                    reason: 'unparsed' | 'not_downloaded' | 'no_file' | 'corrupt',
                ) => {
                    if (unparsedSample.length < MAX_UNPARSED_SAMPLE) {
                        unparsedSample.push({
                            standardNo: rec.standardNo,
                            year: rec.year,
                            title: rec.title,
                            reason,
                        });
                    }
                };

                const maxSnippetsPerDoc = args.maxSnippetsPerDoc ?? 3;
                const matchedDocs: Array<{
                    record: RegulationRecord;
                    pageCount: number;
                    totalHitCount: number;
                    samePageAllHit: boolean;
                    matchedPages: Array<{ pageNum: number; hitCount: number }>;
                    snippets: Array<{ pageNum: number; headings: string[]; text: string }>;
                }> = [];

                for (const rec of candidates) {
                    if (!rec.fileName || rec.fileMissing) {
                        unparsedCount += 1;
                        pushSample(rec, 'no_file');
                        continue;
                    }
                    if (rec.notDownloaded) {
                        notDownloadedCount += 1;
                        pushSample(rec, 'not_downloaded');
                        continue;
                    }
                    const loaded = loadParsedDoc(payload.rootPath, rec.contentSha256, provider.mode);
                    if (loaded.status === 'not_downloaded') {
                        notDownloadedCount += 1;
                        pushSample(rec, 'not_downloaded');
                        continue;
                    }
                    if (loaded.status !== 'parsed') {
                        unparsedCount += 1;
                        pushSample(rec, loaded.status === 'corrupt' ? 'corrupt' : 'unparsed');
                        continue;
                    }

                    parsedCount += 1;
                    const doc = loaded.doc;

                    // 先检查文档级 AND：每个 token 必须在文档中至少出现一次
                    const tokenSeen = new Array<boolean>(lowerTokens.length).fill(false);
                    const pagePlains: Array<{ page: ParsedPageDisk; plain: string }> = [];
                    for (const page of doc.pages) {
                        const plain =
                            typeof page.plainText === 'string' && page.plainText.length > 0
                                ? page.plainText
                                : markdownToPlainText(page.markdown ?? '');
                        pagePlains.push({ page, plain });
                        const lowered = toAsciiLower(plain);
                        for (let i = 0; i < lowerTokens.length; i += 1) {
                            if (!tokenSeen[i] && lowered.includes(lowerTokens[i])) {
                                tokenSeen[i] = true;
                            }
                        }
                    }

                    if (!tokenSeen.every(Boolean)) continue;

                    const matchedPages: Array<{ pageNum: number; hitCount: number }> = [];
                    const snippets: Array<{ pageNum: number; headings: string[]; text: string }> = [];
                    let totalHitCount = 0;
                    let samePageAllHit = false;

                    for (const { page, plain } of pagePlains) {
                        const snip = buildPlainSnippet(plain, lowerTokens);
                        if (!snip) continue;
                        const loweredPage = toAsciiLower(plain);
                        if (!samePageAllHit && lowerTokens.every(t => loweredPage.includes(t))) {
                            samePageAllHit = true;
                        }
                        totalHitCount += snip.hitCount;
                        matchedPages.push({ pageNum: page.pageNum, hitCount: snip.hitCount });
                        if (snippets.length < maxSnippetsPerDoc) {
                            snippets.push({
                                pageNum: page.pageNum,
                                headings: Array.isArray(page.headings) ? page.headings : [],
                                text: snip.text,
                            });
                        }
                    }

                    if (totalHitCount > 0) {
                        matchedDocs.push({
                            record: rec,
                            pageCount: doc.pageCount,
                            totalHitCount,
                            samePageAllHit,
                            matchedPages,
                            snippets,
                        });
                    }
                }

                const toRankHit = (m: (typeof matchedDocs)[number]): SearchDocHit => ({
                    sha256: m.record.contentSha256 ?? '',
                    totalHits: m.totalHitCount,
                    samePageAllHit: m.samePageAllHit,
                    matchedPages: m.matchedPages,
                    snippets: [],
                });

                matchedDocs.sort((a, b) =>
                    compareRegulationSearchRank(
                        { record: a.record, hit: toRankHit(a) },
                        { record: b.record, hit: toRankHit(b) },
                        tokens,
                    ),
                );

                const limit = args.limit ?? 10;
                const items = matchedDocs.slice(0, limit).map(m => ({
                    standardNo: m.record.standardNo,
                    year: m.record.year,
                    title: m.record.title,
                    level: m.record.level,
                    domains: m.record.domains,
                    effectiveStatus: statusLabel(deriveStatus(m.record)),
                    contentSha256: m.record.contentSha256 ?? null,
                    pageCount: m.pageCount,
                    totalHitCount: m.totalHitCount,
                    matchedPages: m.matchedPages,
                    snippets: m.snippets,
                }));

                return okResult({
                    query: args.query,
                    tokens,
                    includeSuperseded,
                    totalMatchedDocs: matchedDocs.length,
                    returnedDocs: items.length,
                    coverage: {
                        totalCandidates: candidates.length,
                        parsedCount,
                        unparsedCount,
                        notDownloadedCount,
                        unparsedSample,
                    },
                    items,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_read_regulation_pages',
        {
            title: '按页读取法规标准正文',
            description:
                '读取指定法规标准（默认优先现行最新版）指定页码范围的结构化 Markdown 正文。不传 endPage 时默认只读单页；单次最多返回 10 页，超出时自动截断并返回 nextStartPage。',
            inputSchema: z.object({
                standardNo: z.string().min(1).describe('标准号（如 "GB 44495"、"GB/T 18386.1"）'),
                year: z.string().optional().describe('可选年份；不传时优先选现行最新版，否则按版本降序取最新'),
                startPage: z.number().int().min(1).describe('起始页码（1-based）'),
                endPage: z
                    .number()
                    .int()
                    .min(1)
                    .optional()
                    .describe('结束页码（1-based，含）；省略时默认仅读取 startPage 单页'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const payload = await provider.listRegulations();
                const matches = payload.sidecar.records.filter(r => sameStandard(r.standardNo, args.standardNo));
                if (matches.length === 0) {
                    return errResult(`法规库中未找到标准号「${args.standardNo}」`);
                }

                let target: RegulationRecord | undefined;
                if (args.year) {
                    target = matches.find(m => m.year === args.year);
                    if (!target) {
                        return errResult(`标准「${args.standardNo}」不存在年份「${args.year}」`, {
                            availableYears: matches.slice().sort(compareVersionDesc).map(m => m.year),
                        });
                    }
                } else {
                    const active = matches
                        .filter(m => deriveStatus(m) === '现行')
                        .sort(compareVersionDesc);
                    target = active[0] ?? matches.slice().sort(compareVersionDesc)[0];
                }

                const loaded = loadParsedDoc(payload.rootPath, target.contentSha256, provider.mode);
                if (loaded.status === 'not_downloaded') {
                    return errResult(`标准「${target.standardNo}」的正文解析缓存尚未从云端下载到本机`);
                }
                if (loaded.status !== 'parsed') {
                    return errResult(`标准「${target.standardNo}」尚未完成正文解析，请先在 VPW 桌面端解析后再读取`);
                }

                const doc = loaded.doc;
                const pageCount = doc.pageCount;
                if (args.startPage > pageCount) {
                    return errResult(
                        `请求的起始页 ${args.startPage} 超出文档总页数（共 ${pageCount} 页）`,
                        { pageCount, requestedStartPage: args.startPage },
                    );
                }

                const requestedEnd = Math.min(pageCount, Math.max(args.startPage, args.endPage ?? args.startPage));
                const maxEnd = Math.min(pageCount, args.startPage + MAX_READ_PAGES - 1);
                const truncated = requestedEnd > maxEnd;
                const actualEnd = truncated ? maxEnd : requestedEnd;
                const nextStartPage = truncated ? actualEnd + 1 : null;

                const pages = doc.pages
                    .filter(p => p.pageNum >= args.startPage && p.pageNum <= actualEnd)
                    .sort((a, b) => a.pageNum - b.pageNum)
                    .map(p => ({
                        pageNum: p.pageNum,
                        headings: Array.isArray(p.headings) ? p.headings : [],
                        markdown: p.markdown ?? '',
                        isBlank: Boolean(p.isBlank),
                    }));

                return okResult({
                    standardNo: target.standardNo,
                    year: target.year,
                    title: target.title,
                    effectiveStatus: statusLabel(deriveStatus(target)),
                    contentSha256: target.contentSha256 ?? null,
                    pageCount,
                    startPage: args.startPage,
                    endPage: actualEnd,
                    truncated,
                    nextStartPage,
                    pages,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
