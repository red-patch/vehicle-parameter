import { existsSync } from 'node:fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    compareVersionDesc,
    deriveStatus,
    filterRecords,
    identityOf,
    statusLabel,
    type RegulationRecord,
} from '../../../src/utils/regulationTypes';
import { resolveSafeSubpath } from '../provider/localProvider';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

function sameStandard(a: string, b: string): boolean {
    const norm = (s: string) => identityOf({ standardNo: s }).replace(/\s+/g, '').toUpperCase();
    return Boolean(norm(a)) && norm(a) === norm(b);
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

export function registerRegulationTools(server: McpServer, provider: VpwDataProvider): void {
    server.registerTool(
        'vpw_search_regulations',
        {
            title: '检索法规标准库',
            description:
                '按标准号（含部分号如 GB/T 18386.1）、关键词、标准层级、主题域或现行状态检索法规标准记录，返回元数据及本地 PDF/知识卡路径。',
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
                '根据标准号（及可选年份）获取法规完整元数据、替代关系链（replaces 与库内反向 replacedBy）以及本地 PDF / 知识卡文件路径。',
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
                return okResult({
                    record: {
                        ...target,
                        effectiveStatus: statusLabel(deriveStatus(target)),
                    },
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
}
