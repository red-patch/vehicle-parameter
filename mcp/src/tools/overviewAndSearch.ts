import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    announcementToSearchItem,
    assetToSearchItem,
    regulationToSearchItem,
    searchAllDomains,
} from '../../../src/utils/globalSearch';
import { loadVehicleIndex } from '../domain/vehicleIndex';
import type { GovernanceEngine } from '../governance/engine';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

export async function buildLibraryOverviewPayload(
    provider: VpwDataProvider,
    governance?: GovernanceEngine,
) {
    const [info, index, fieldGroups, bidSchemes, announcements, regPayload] = await Promise.all([
        provider.getLibraryInfo(),
        loadVehicleIndex(provider),
        provider.getFieldGroups(),
        provider.getBidMappings(),
        provider.listAnnouncements(),
        provider.listRegulations(),
    ]);

    const activeCount = index.assets.filter(a => a.status === 'active').length;
    const deprecatedCount = index.assets.filter(a => a.status === 'deprecated').length;
    const supersededCount = index.assets.filter(a => a.status === 'superseded').length;
    const keyVehicleCount = index.assets.filter(a => a.status === 'active' && a.isKeyVehicle).length;

    const countBy = (getter: (a: (typeof index.assets)[number]) => string | null) => {
        const counts: Record<string, number> = {};
        for (const a of index.assets) {
            if (a.status !== 'active') continue;
            const key = getter(a) ?? '（无）';
            counts[key] = (counts[key] ?? 0) + 1;
        }
        return counts;
    };

    const tagSet = new Set<string>();
    for (const tags of Object.values(index.tagsMap)) {
        for (const t of tags) tagSet.add(t);
    }

    const policy = governance?.getPolicy();

    return {
        connection: info,
        governanceWriteMode: policy?.enabled
            ? {
                enabled: true,
                allowedTiers: Array.from(policy.allowedTiers),
                maxFilesPerPlan: policy.maxFilesPerPlan,
                maxFilesPerHour: policy.maxFilesPerHour,
            }
            : { enabled: false, mode: 'read-only' },
        counts: {
            assetsTotal: index.assets.length,
            assetsActive: activeCount,
            assetsSuperseded: supersededCount,
            assetsDeprecated: deprecatedCount,
            keyVehicles: keyVehicleCount,
            announcements: announcements.filter(a => !a.orphan).length,
            announcementOrphanPdfs: announcements.filter(a => a.orphan).length,
            regulations: regPayload.sidecar.records.length,
        },
        facetDistributionActive: {
            vehicleFamily: countBy(a => a.facets.vehicleFamily),
            manufacturer: countBy(a => a.facets.manufacturer),
            batteryBrand: countBy(a => a.facets.batteryBrand),
            admissionLevel: countBy(a => a.facets.admissionLevel),
        },
        vocab: index.vocab,
        tags: Array.from(tagSet).sort(),
        fieldGroups: fieldGroups.map(g => ({
            id: g.id,
            name: g.name,
            fieldCount: g.fields.length,
            requiredCount: g.required?.length ?? 0,
        })),
        bidMappingSchemes: bidSchemes.map(s => ({
            id: s.id,
            name: s.name,
            ruleCount: s.rules.length,
        })),
    };
}

export function registerOverviewAndSearchTools(
    server: McpServer,
    provider: VpwDataProvider,
    governance?: GovernanceEngine,
): void {
    server.registerTool(
        'vpw_library_overview',
        {
            title: '获取 VPW 资产库总览',
            description:
                '获取资产库连接模式、车型资产/公告/法规数量统计、受控属性词表与实际分布、标签列表、核心字段组及投标映射方案。在首次检索前调用以了解真实词表名。',
            inputSchema: z.object({}),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async () => {
            try {
                return okResult(await buildLibraryOverviewPayload(provider, governance));
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_global_search',
        {
            title: '跨三域全局检索',
            description:
                '按关键字同时检索车型资产、工信部公告记录与法规标准三大领域（复用桌面端 ⌘K 打分口径），返回按匹配度排序的命中条目。',
            inputSchema: z.object({
                query: z.string().min(1).describe('搜索关键词（车型名、别名、公告号、标准号、厂商或标签）'),
                domains: z
                    .array(z.enum(['assets', 'announcements', 'regulations']))
                    .optional()
                    .describe('限定搜索的领域，默认全部三域'),
                limit: z.number().int().min(1).max(50).optional().describe('每域最多返回条数，默认 10'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const limit = args.limit ?? 10;
                const wanted = new Set(args.domains ?? ['assets', 'announcements', 'regulations']);
                const [index, announcements, regPayload] = await Promise.all([
                    wanted.has('assets') ? loadVehicleIndex(provider) : Promise.resolve(null),
                    wanted.has('announcements') ? provider.listAnnouncements() : Promise.resolve([]),
                    wanted.has('regulations') ? provider.listRegulations() : Promise.resolve(null),
                ]);

                const assetItems = index
                    ? index.assets
                        .filter(a => a.status !== 'deprecated')
                        .map(a => assetToSearchItem(a.info, a.displayName, a.tags, a.facets.manufacturer))
                    : [];
                const announcementItems = announcements
                    .filter(a => !a.orphan)
                    .map(announcementToSearchItem);
                const regulationItems = regPayload
                    ? regPayload.sidecar.records.map(regulationToSearchItem)
                    : [];

                const results = searchAllDomains(
                    {
                        assets: assetItems,
                        announcements: announcementItems,
                        regulations: regulationItems,
                    },
                    args.query,
                );

                return okResult({
                    query: args.query,
                    assets: wanted.has('assets')
                        ? { total: results.assets.total, items: results.assets.items.slice(0, limit) }
                        : undefined,
                    announcements: wanted.has('announcements')
                        ? { total: results.announcements.total, items: results.announcements.items.slice(0, limit) }
                        : undefined,
                    regulations: wanted.has('regulations')
                        ? { total: results.regulations.total, items: results.regulations.items.slice(0, limit) }
                        : undefined,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
