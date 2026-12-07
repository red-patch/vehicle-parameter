import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    compareAssetWithAnnouncement,
    compareBatchParams,
} from '../../../src/utils/announcementCompare';
import {
    ANNOUNCEMENT_DIR_NAME,
    batchSeq,
    normalizeAnnounceNo,
} from '../../../src/utils/announcementPure';
import { loadVehicleIndex, resolveVehicleRef, toVehicleSummaryView } from '../domain/vehicleIndex';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

export function registerAnnouncementTools(server: McpServer, provider: VpwDataProvider): void {
    server.registerTool(
        'vpw_search_announcements',
        {
            title: '查询工信部公告记录',
            description:
                '查询本地归档的工信部公告记录（含公告号、批次、车型名、参数量、PDF 凭证），并自动关联匹配资产库中的对应活体车型。',
            inputSchema: z.object({
                query: z.string().optional().describe('关键词（匹配公告号、车型名、批次、文件名）'),
                announceNo: z.string().optional().describe('精确公告号过滤（忽略大小写与空白）'),
                batch: z.string().optional().describe('按公告批次过滤（如 "第389批" 或 "389"）'),
                includeOrphans: z.boolean().optional().describe('是否包含仅有 PDF 尚无 JSON 的孤儿件，默认 false'),
                limit: z.number().int().min(1).max(100).optional().describe('最多返回条数，默认 30'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const [infos, index] = await Promise.all([
                    provider.listAnnouncements(),
                    loadVehicleIndex(provider),
                ]);

                const byAnn = new Map<string, typeof index.assets>();
                for (const a of index.assets) {
                    if (a.status === 'deprecated') continue;
                    for (const no of a.facets.announceNos) {
                        const key = normalizeAnnounceNo(no);
                        if (!key) continue;
                        const list = byAnn.get(key) ?? [];
                        list.push(a);
                        byAnn.set(key, list);
                    }
                }

                const q = args.query?.trim().toLowerCase() ?? '';
                const exactAnn = args.announceNo ? normalizeAnnounceNo(args.announceNo) : '';
                const batchQ = args.batch?.trim().toLowerCase() ?? '';
                const includeOrphans = args.includeOrphans ?? false;

                const filtered = infos.filter(info => {
                    if (!includeOrphans && info.orphan) return false;
                    if (exactAnn && normalizeAnnounceNo(info.announceNo) !== exactAnn) return false;
                    if (batchQ && !(info.batch ?? '').toLowerCase().includes(batchQ)) return false;
                    if (q) {
                        const hay = `${info.announceNo} ${info.vehicleName ?? ''} ${info.batch ?? ''} ${info.jsonFile}`.toLowerCase();
                        if (!hay.includes(q)) return false;
                    }
                    return true;
                });

                // 最新批次排前
                filtered.sort((a, b) => batchSeq(b.batch) - batchSeq(a.batch) || a.announceNo.localeCompare(b.announceNo));

                const limit = args.limit ?? 30;
                const items = filtered.slice(0, limit).map(info => {
                    const linked = info.orphan
                        ? []
                        : (byAnn.get(normalizeAnnounceNo(info.announceNo)) ?? []).map(a => ({
                            fileName: a.info.fileName,
                            displayName: a.displayName,
                            status: a.status,
                        }));
                    return { ...info, linkedAssets: linked };
                });

                return okResult({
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
        'vpw_get_announcement_detail',
        {
            title: '获取公告记录参数明细',
            description:
                '读取一条公告记录的参数明细（自动对「其它」大格做键值拆解），并给出关联 PDF 本地路径（本地模式）。',
            inputSchema: z.object({
                jsonFile: z.string().optional().describe('公告记录 JSON 文件名（精确指定，推荐）'),
                announceNo: z.string().optional().describe('按公告号查找（未传 jsonFile 时使用；多批次时默认取最新批次）'),
                batch: z.string().optional().describe('配合 announceNo 指定具体批次'),
                query: z.string().optional().describe('过滤参数名/值关键词'),
                groups: z.array(z.string()).optional().describe('仅返回指定分组'),
                limit: z.number().int().min(1).max(1000).optional().describe('最多返回参数行数，默认 200'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                let targetJson = args.jsonFile?.trim() ?? '';
                if (!targetJson) {
                    if (!args.announceNo?.trim()) {
                        return errResult('请提供 jsonFile 或 announceNo 之一。');
                    }
                    const infos = await provider.listAnnouncements();
                    const key = normalizeAnnounceNo(args.announceNo);
                    const batchQ = args.batch?.trim().toLowerCase() ?? '';
                    const hits = infos.filter(i =>
                        !i.orphan
                        && normalizeAnnounceNo(i.announceNo) === key
                        && (!batchQ || (i.batch ?? '').toLowerCase().includes(batchQ)),
                    );
                    if (hits.length === 0) {
                        return errResult(`未找到公告号「${args.announceNo}」的归档记录`);
                    }
                    hits.sort((a, b) => batchSeq(b.batch) - batchSeq(a.batch));
                    targetJson = hits[0].jsonFile;
                }

                const [record, libInfo] = await Promise.all([
                    provider.getAnnouncementRecord(targetJson),
                    provider.getLibraryInfo(),
                ]);

                const groupFilter = args.groups?.length ? new Set(args.groups) : null;
                const q = args.query?.trim().toLowerCase() ?? '';
                const filtered = record.parameters.filter(p => {
                    if (groupFilter && !groupFilter.has(p.group || '未分组')) return false;
                    if (q && !`${p.group || ''} ${p.name} ${String(p.value ?? '')}`.toLowerCase().includes(q)) {
                        return false;
                    }
                    return true;
                });

                const limit = args.limit ?? 200;
                let pdfPath: string | null = null;
                if (libInfo.mode === 'local' && libInfo.libraryPath && record.pdfFile) {
                    const candidate = join(libInfo.libraryPath, ANNOUNCEMENT_DIR_NAME, record.pdfFile);
                    if (existsSync(candidate)) pdfPath = candidate;
                }

                return okResult({
                    jsonFile: targetJson,
                    announceNo: record.announceNo,
                    batch: record.batch || null,
                    vehicleName: record.vehicleName || null,
                    importedAt: record.importedAt || null,
                    sourceUrl: record.sourceUrl || null,
                    pdfFile: record.pdfFile,
                    pdfPath,
                    totalParams: record.parameters.length,
                    matchedCount: filtered.length,
                    parameters: filtered.slice(0, limit).map(p => ({
                        group: p.group || '未分组',
                        name: p.name,
                        value: p.value,
                    })),
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_compare_with_announcement',
        {
            title: '公告合规比对与批次对比',
            description:
                '支持两种只读比对模式：1) `asset_vs_announcement`：以工信部公告为基准逐项核对车型资产参数；2) `batch_vs_batch`：对比同公告号两个批次之间的参数变更。',
            inputSchema: z.object({
                mode: z.enum(['asset_vs_announcement', 'batch_vs_batch']).describe('比对模式'),
                vehicle: z.string().optional().describe('asset_vs_announcement 模式：待核对的车型（fileName/别名/产品名/公告号）'),
                announcementJsonFile: z.string().optional().describe('asset_vs_announcement 模式：指定公告记录 JSON（缺省则按车型公告号匹配最新批次）'),
                oldJsonFile: z.string().optional().describe('batch_vs_batch 模式：旧批次公告 JSON 文件名'),
                newJsonFile: z.string().optional().describe('batch_vs_batch 模式：新批次公告 JSON 文件名'),
                onlyMismatch: z.boolean().optional().describe('是否仅返回不一致/变更行，默认 true'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const onlyMismatch = args.onlyMismatch ?? true;

                if (args.mode === 'batch_vs_batch') {
                    if (!args.oldJsonFile || !args.newJsonFile) {
                        return errResult('batch_vs_batch 模式必须提供 oldJsonFile 与 newJsonFile');
                    }
                    const [oldRec, newRec] = await Promise.all([
                        provider.getAnnouncementRecord(args.oldJsonFile),
                        provider.getAnnouncementRecord(args.newJsonFile),
                    ]);
                    const res = compareBatchParams(oldRec.parameters, newRec.parameters);
                    const rows = onlyMismatch ? res.rows.filter(r => r.changed) : res.rows;
                    return okResult({
                        mode: 'batch_vs_batch',
                        oldRecord: { jsonFile: args.oldJsonFile, announceNo: oldRec.announceNo, batch: oldRec.batch },
                        newRecord: { jsonFile: args.newJsonFile, announceNo: newRec.announceNo, batch: newRec.batch },
                        sameCount: res.sameCount,
                        changedCount: res.changedCount,
                        rows,
                    });
                }

                if (!args.vehicle) {
                    return errResult('asset_vs_announcement 模式必须提供 vehicle');
                }
                const [index, announcements] = await Promise.all([
                    loadVehicleIndex(provider),
                    provider.listAnnouncements(),
                ]);
                const resolved = resolveVehicleRef(args.vehicle, index.assets);
                if (!resolved.ok) {
                    return errResult(resolved.error, { candidates: resolved.candidates });
                }

                let targetJson = args.announcementJsonFile?.trim() ?? '';
                if (!targetJson) {
                    const nos = new Set(resolved.asset.facets.announceNos.map(normalizeAnnounceNo));
                    const hits = announcements.filter(i => !i.orphan && nos.has(normalizeAnnounceNo(i.announceNo)));
                    if (hits.length === 0) {
                        return errResult(
                            `资产「${resolved.asset.displayName}」的公告号 (${Array.from(nos).join(', ') || '无'}) 在公告中心没有归档记录`,
                        );
                    }
                    hits.sort((a, b) => batchSeq(b.batch) - batchSeq(a.batch));
                    targetJson = hits[0].jsonFile;
                }

                const [assetDetail, annRecord] = await Promise.all([
                    provider.getAssetDetail(resolved.asset.info.fileName),
                    provider.getAnnouncementRecord(targetJson),
                ]);

                const cmp = compareAssetWithAnnouncement(assetDetail.parameters, annRecord.parameters);
                const rows = onlyMismatch ? cmp.rows.filter(r => !r.match) : cmp.rows;

                return okResult({
                    mode: 'asset_vs_announcement',
                    principle: '公告为准——不一致即资产侧疑似错误',
                    vehicle: toVehicleSummaryView(resolved.asset),
                    announcement: {
                        jsonFile: targetJson,
                        announceNo: annRecord.announceNo,
                        batch: annRecord.batch || null,
                        vehicleName: annRecord.vehicleName || null,
                    },
                    summary: {
                        comparedCount: cmp.comparedCount,
                        mismatchCount: cmp.mismatchCount,
                        onlyInAssetCount: cmp.onlyInAsset.length,
                        onlyInAnnounceCount: cmp.onlyInAnnounce.length,
                    },
                    rows,
                    onlyInAnnounce: cmp.onlyInAnnounce.slice(0, 50),
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
