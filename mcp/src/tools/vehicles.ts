import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    countFacetValues,
    filterByFacets,
    type FacetSelection,
} from '../../../src/utils/facetFilters';
import {
    loadVehicleIndex,
    resolveVehicleRef,
    toVehicleSummaryView,
} from '../domain/vehicleIndex';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

export function registerVehicleTools(server: McpServer, provider: VpwDataProvider): void {
    server.registerTool(
        'vpw_search_vehicles',
        {
            title: '车型资产检索与横切筛选',
            description:
                '按关键词、受控属性（车型族群/主机厂/电池品牌/电量区间/准入等级/公告号）、标签或关键车型标记筛选车型资产，返回精简摘要与各维度级联计数。',
            inputSchema: z.object({
                query: z.string().optional().describe('关键词（匹配显示名、别名、产品名、文件名、公告号、厂商、标签）'),
                vehicleFamilies: z.array(z.string()).optional().describe('车型族群列表，如 ["大面", "中面"]'),
                manufacturers: z.array(z.string()).optional().describe('主机厂规范名列表'),
                batteryBrands: z.array(z.string()).optional().describe('电池品牌规范名列表'),
                admissionLevels: z.array(z.string()).optional().describe('准入等级列表，如 ["Ⅲ", "Ⅳ"]'),
                announceNos: z.array(z.string()).optional().describe('公告号/车辆型号列表'),
                capacityMin: z.number().optional().describe('最小电量 kWh（含）'),
                capacityMax: z.number().optional().describe('最大电量 kWh（含）'),
                capacityNone: z.boolean().optional().describe('仅看电量缺失的车型'),
                tags: z.array(z.string()).optional().describe('必须同时包含的标签'),
                onlyKeyVehicles: z.boolean().optional().describe('仅看「关键车型」'),
                includeSuperseded: z.boolean().optional().describe('是否包含已取代（superseded）旧文件，默认 false'),
                includeDeprecated: z.boolean().optional().describe('是否包含已软退役（deprecated）资产，默认 false'),
                sortBy: z.enum(['updatedAt', 'completeness', 'capacity', 'name']).optional().describe('排序字段，默认 updatedAt'),
                limit: z.number().int().min(1).max(100).optional().describe('最多返回条数，默认 30'),
                offset: z.number().int().min(0).optional().describe('分页偏移，默认 0'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const index = await loadVehicleIndex(provider);
                const statusFiltered = index.assets.filter(a => {
                    if (a.status === 'deprecated' && !args.includeDeprecated) return false;
                    if (a.status === 'superseded' && !args.includeSuperseded) return false;
                    return true;
                });

                const q = args.query?.trim().toLowerCase() ?? '';
                const textFiltered = q
                    ? statusFiltered.filter(a => {
                        const fields = [
                            a.displayName,
                            a.info.productName,
                            a.info.fileName,
                            a.ownAlias ?? '',
                            a.facets.manufacturer ?? '',
                            a.facets.vehicleFamily ?? '',
                            a.facets.batteryBrand ?? '',
                            ...a.facets.announceNos,
                            ...a.tags,
                        ];
                        return fields.some(f => f.toLowerCase().includes(q));
                    })
                    : statusFiltered;

                const tagFiltered = textFiltered.filter(a => {
                    if (args.onlyKeyVehicles && !a.isKeyVehicle) return false;
                    if (args.tags && args.tags.length > 0) {
                        const hasAll = args.tags.every(t => a.tags.includes(t));
                        if (!hasAll) return false;
                    }
                    return true;
                });

                const sel: FacetSelection = {
                    families: args.vehicleFamilies ?? [],
                    manufacturers: args.manufacturers ?? [],
                    batteryBrands: args.batteryBrands ?? [],
                    admissionLevels: args.admissionLevels ?? [],
                    announceNos: args.announceNos ?? [],
                    capacityMin: args.capacityMin ?? null,
                    capacityMax: args.capacityMax ?? null,
                    capacityNone: args.capacityNone ?? false,
                };

                const matched = filterByFacets(tagFiltered, sel);
                const sortBy = args.sortBy ?? 'updatedAt';
                matched.sort((a, b) => {
                    if (sortBy === 'completeness') {
                        return b.completenessPct - a.completenessPct;
                    }
                    if (sortBy === 'capacity') {
                        return (b.facets.capacityKwh ?? -1) - (a.facets.capacityKwh ?? -1);
                    }
                    if (sortBy === 'name') {
                        return a.displayName.localeCompare(b.displayName, 'zh-Hans-CN');
                    }
                    const ta = a.info.updatedAt ? Date.parse(a.info.updatedAt) : 0;
                    const tb = b.info.updatedAt ? Date.parse(b.info.updatedAt) : 0;
                    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
                });

                const offset = args.offset ?? 0;
                const limit = args.limit ?? 30;
                const page = matched.slice(offset, offset + limit).map(toVehicleSummaryView);

                const mapToObj = (m: Map<string, number>) => Object.fromEntries(m.entries());

                return okResult({
                    total: matched.length,
                    offset,
                    limit,
                    returned: page.length,
                    items: page,
                    facetCounts: {
                        vehicleFamily: mapToObj(countFacetValues(tagFiltered, sel, 'vehicleFamily')),
                        manufacturer: mapToObj(countFacetValues(tagFiltered, sel, 'manufacturer')),
                        batteryBrand: mapToObj(countFacetValues(tagFiltered, sel, 'batteryBrand')),
                        admissionLevel: mapToObj(countFacetValues(tagFiltered, sel, 'admissionLevel')),
                    },
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_get_vehicle_params',
        {
            title: '获取单台车型参数明细',
            description:
                '读取单台车型活体资产的详细参数（支持按文件名/别名/产品名/公告号定位），可按参数分组、字段名列表、核心字段组或关键词过滤，避免一次返回过多无用空行。',
            inputSchema: z.object({
                vehicle: z.string().min(1).describe('车型定位符：fileName（推荐）、别名、productName 或唯一公告号'),
                groups: z.array(z.string()).optional().describe('仅返回指定参数分组（如 ["基本", "尺寸", "动力与电池"]）'),
                fieldNames: z.array(z.string()).optional().describe('仅返回指定参数名（忽略空白大小写匹配）'),
                fieldGroupName: z.string().optional().describe('引用「字段与词表」中定义的核心字段组名称或 id 过滤字段'),
                query: z.string().optional().describe('按参数名、分组或参数值子串过滤'),
                onlyFilled: z.boolean().optional().describe('仅返回有值参数，默认 true'),
                limit: z.number().int().min(1).max(1000).optional().describe('最多返回参数条数，默认 200'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const index = await loadVehicleIndex(provider);
                const resolved = resolveVehicleRef(args.vehicle, index.assets);
                if (!resolved.ok) {
                    return errResult(resolved.error, { candidates: resolved.candidates });
                }

                const [detail, fieldGroups] = await Promise.all([
                    provider.getAssetDetail(resolved.asset.info.fileName),
                    args.fieldGroupName ? provider.getFieldGroups() : Promise.resolve([]),
                ]);

                const normName = (s: string) => s.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();

                let fieldFilterSet: Set<string> | null = null;
                if (args.fieldNames && args.fieldNames.length > 0) {
                    fieldFilterSet = new Set(args.fieldNames.map(normName));
                }
                if (args.fieldGroupName) {
                    const fg = fieldGroups.find(
                        g => g.name === args.fieldGroupName || g.id === args.fieldGroupName,
                    );
                    if (!fg) {
                        return errResult(
                            `未找到核心字段组「${args.fieldGroupName}」`,
                            { availableGroups: fieldGroups.map(g => g.name) },
                        );
                    }
                    const fgSet = new Set(fg.fields.map(normName));
                    fieldFilterSet = fieldFilterSet
                        ? new Set(Array.from(fieldFilterSet).filter(x => fgSet.has(x)))
                        : fgSet;
                }

                const groupCounts: Record<string, { total: number; filled: number }> = {};
                for (const p of detail.parameters) {
                    const g = p.group || '未分组';
                    const entry = groupCounts[g] ?? { total: 0, filled: 0 };
                    entry.total += 1;
                    if (String(p.value ?? '').trim() !== '') entry.filled += 1;
                    groupCounts[g] = entry;
                }

                const onlyFilled = args.onlyFilled ?? true;
                const groupFilter = args.groups?.length ? new Set(args.groups) : null;
                const q = args.query?.trim().toLowerCase() ?? '';

                const filtered = detail.parameters.filter(p => {
                    const valStr = String(p.value ?? '').trim();
                    if (onlyFilled && valStr === '') return false;
                    if (groupFilter && !groupFilter.has(p.group || '未分组')) return false;
                    if (fieldFilterSet && !fieldFilterSet.has(normName(p.name))) return false;
                    if (q) {
                        const hay = `${p.group || ''} ${p.name} ${valStr}`.toLowerCase();
                        if (!hay.includes(q)) return false;
                    }
                    return true;
                });

                const limit = args.limit ?? 200;
                const sliced = filtered.slice(0, limit).map(p => ({
                    group: p.group || '未分组',
                    name: p.name,
                    value: p.value,
                    ...(p.editedBy === 'manual' ? { editedBy: 'manual' } : {}),
                }));

                return okResult({
                    vehicle: toVehicleSummaryView(resolved.asset),
                    groupSummary: groupCounts,
                    matchedCount: filtered.length,
                    returnedCount: sliced.length,
                    truncated: filtered.length > limit,
                    parameters: sliced,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
