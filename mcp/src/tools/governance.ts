import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { collectUnmappedValues } from '../../../src/utils/assetFacetsPure';
import { buildGovernanceReport } from '../../../src/utils/assetGovernance';
import { loadVehicleIndex } from '../domain/vehicleIndex';
import type { GovernanceEngine } from '../governance/engine';
import { GovernanceActionSchema } from '../governance/guard';
import type { VpwDataProvider } from '../provider/types';
import {
    errResult,
    GOVERNED_ROLLBACK_ANNOTATIONS,
    GOVERNED_WRITE_ANNOTATIONS,
    okResult,
    READ_ONLY_ANNOTATIONS,
} from './helpers';

const AUDIT_SECTIONS = [
    'unconverged',
    'duplicates',
    'rejected',
    'unmapped_vocab',
    'missing_facets',
    'missing_required',
    'naming',
    'deprecated',
] as const;

const normField = (name: string) =>
    name.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();

export function registerGovernanceTools(
    server: McpServer,
    provider: VpwDataProvider,
    governance?: GovernanceEngine,
): void {
    // 1. 始终注册只读治理体检工具
    server.registerTool(
        'vpw_governance_audit',
        {
            title: '资产库治理体检（只读）',
            description:
                '扫描全库治理健康度：未收敛多活体版本链、疑似重复车簇、审批驳回件、词表外待归类厂商/电池品牌、关键受控属性缺失、核心字段必填缺失、命名不规范及已软退役资产清单。',
            inputSchema: z.object({
                requiredFieldGroupName: z
                    .string()
                    .optional()
                    .describe('指定「字段与词表」中的核心字段组名/id 作为必填检查基准'),
                sections: z
                    .array(z.enum(AUDIT_SECTIONS))
                    .optional()
                    .describe('仅返回指定体检分区，默认全部返回'),
                limitPerSection: z.number().int().min(1).max(100).optional().describe('每个分区最多返回条目数，默认 30'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const [index, fieldGroups] = await Promise.all([
                    loadVehicleIndex(provider),
                    provider.getFieldGroups(),
                ]);

                const infos = index.assets.map(a => a.info);
                const report = buildGovernanceReport(infos, index.metaMap, index.brandNames);
                const limit = args.limitPerSection ?? 30;
                const wanted = new Set(args.sections ?? AUDIT_SECTIONS);

                const activeAssets = index.assets.filter(a => a.status === 'active');

                const unmappedManufacturers = collectUnmappedValues(
                    index.vocab.manufacturer,
                    activeAssets
                        .map(a => a.info.manufacturerRaw ?? '')
                        .filter(Boolean),
                );
                const unmappedBatteryBrands = collectUnmappedValues(
                    index.vocab.batteryBrand,
                    activeAssets
                        .map(a => a.info.batteryBrandRaw ?? '')
                        .filter(Boolean),
                );

                const missingFacets = activeAssets
                    .map(a => {
                        const missing: string[] = [];
                        if (!a.facets.vehicleFamily) missing.push('vehicleFamily');
                        if (!a.facets.manufacturer) missing.push('manufacturer');
                        if (!a.facets.batteryBrand) missing.push('batteryBrand');
                        if (a.facets.capacityKwh === null) missing.push('capacityKwh');
                        if (!a.facets.admissionLevel) missing.push('admissionLevel');
                        return { fileName: a.info.fileName, displayName: a.displayName, missing };
                    })
                    .filter(item => item.missing.length > 0);

                // 必填缺失检查（按需读取对应活体 JSON）
                let requiredSummary: unknown = null;
                if (wanted.has('missing_required')) {
                    const targetGroup = args.requiredFieldGroupName
                        ? fieldGroups.find(
                            g => g.name === args.requiredFieldGroupName || g.id === args.requiredFieldGroupName,
                        )
                        : fieldGroups.find(g => (g.required?.length ?? 0) > 0);

                    if (targetGroup && (targetGroup.required?.length ?? 0) > 0) {
                        const reqNames = targetGroup.required!;
                        const missingRows: Array<{ fileName: string; displayName: string; missingFields: string[] }> = [];
                        const CONCURRENCY = 16;
                        for (let i = 0; i < activeAssets.length; i += CONCURRENCY) {
                            const chunk = activeAssets.slice(i, i + CONCURRENCY);
                            const details = await Promise.all(
                                chunk.map(a => provider.getAssetDetail(a.info.fileName)),
                            );
                            chunk.forEach((asset, idx) => {
                                const filledSet = new Set(
                                    details[idx].parameters
                                        .filter(p => String(p.value ?? '').trim() !== '')
                                        .map(p => normField(p.name)),
                                );
                                const missingFields = reqNames.filter(r => !filledSet.has(normField(r)));
                                if (missingFields.length > 0) {
                                    missingRows.push({
                                        fileName: asset.info.fileName,
                                        displayName: asset.displayName,
                                        missingFields,
                                    });
                                }
                            });
                        }
                        requiredSummary = {
                            groupId: targetGroup.id,
                            groupName: targetGroup.name,
                            requiredCount: reqNames.length,
                            affectedAssetCount: missingRows.length,
                            items: missingRows.slice(0, limit),
                        };
                    } else {
                        requiredSummary = {
                            groupName: args.requiredFieldGroupName ?? null,
                            requiredCount: 0,
                            note: '未指定或未配置带必填字段的核心字段组',
                        };
                    }
                }

                const deprecatedAssets = index.assets
                    .filter(a => a.status === 'deprecated')
                    .map(a => ({
                        fileName: a.info.fileName,
                        displayName: a.displayName,
                        updatedAt: a.info.updatedAt,
                    }));

                const result: Record<string, unknown> = {
                    summary: {
                        totalFiles: report.totalFiles,
                        activeFiles: activeAssets.length,
                        latestFiles: report.latestFileNames.length,
                        unconvergedCarCount: report.unconvergedCars.length,
                        duplicateClusterCount: report.duplicateClusters.length,
                        rejectedCount: report.rejectedFiles.length,
                        unmappedManufacturerCount: unmappedManufacturers.length,
                        unmappedBatteryBrandCount: unmappedBatteryBrands.length,
                        missingFacetsCount: missingFacets.length,
                        namingNonCompliantCount: report.namingNonCompliant.length,
                        deprecatedCount: deprecatedAssets.length,
                    },
                };

                if (wanted.has('unconverged')) {
                    result.unconverged = report.unconvergedCars.slice(0, limit).map(c => ({
                        identityKey: c.identityKey,
                        latestFileName: c.latestFileName,
                        files: c.files.map(f => ({
                            fileName: f.info.fileName,
                            updatedAt: f.info.updatedAt,
                            filledParams: f.info.filledParams,
                        })),
                    }));
                }
                if (wanted.has('duplicates')) {
                    result.duplicates = report.duplicateClusters.slice(0, limit);
                }
                if (wanted.has('rejected')) {
                    result.rejected = report.rejectedFiles.slice(0, limit).map(f => ({
                        fileName: f.fileName,
                        productName: f.productName,
                        announceNos: f.announceNos,
                    }));
                }
                if (wanted.has('unmapped_vocab')) {
                    result.unmapped_vocab = {
                        manufacturer: unmappedManufacturers.slice(0, limit),
                        batteryBrand: unmappedBatteryBrands.slice(0, limit),
                    };
                }
                if (wanted.has('missing_facets')) {
                    result.missing_facets = missingFacets.slice(0, limit);
                }
                if (wanted.has('missing_required')) {
                    result.missing_required = requiredSummary;
                }
                if (wanted.has('naming')) {
                    result.naming = report.namingNonCompliant.slice(0, limit);
                }
                if (wanted.has('deprecated')) {
                    result.deprecated = deprecatedAssets.slice(0, limit);
                }

                return okResult(result);
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    // 2. 受控治理写工具：仅当本地模式且显式开启 --allow-governance 时注册
    if (!governance || !governance.getPolicy().enabled || provider.mode !== 'local') {
        return;
    }

    const policy = governance.getPolicy();

    server.registerTool(
        'vpw_governance_propose',
        {
            title: '创建资产治理变更提案（干跑预览，不写盘）',
            description:
                `生成受控治理变更提案并执行干跑预览与防清库熔断检查（当前允许权限: ${Array.from(policy.allowedTiers).join(', ')}；单次上限 ${policy.maxFilesPerPlan} 台）。此工具不写磁盘，必须向用户展示预览结果并获得明确确认后再调用 vpw_governance_apply。`,
            inputSchema: z.object({
                summary: z.string().min(1).max(300).describe('本次治理目的简述'),
                actions: z.array(GovernanceActionSchema).min(1).max(50).describe('受控动作列表'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const plan = await governance.propose(args.actions, args.summary);
                return okResult(plan);
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_governance_apply',
        {
            title: '执行已确认的资产治理提案',
            description:
                '凭提案返回的 planId、planHash 与用户明确确认标记（humanConfirmed: true）原子落盘旁路文件。落盘前自动保存前置快照以支持一键回滚，并校对磁盘指纹防并发冲突。',
            inputSchema: z.object({
                planId: z.string().min(1).describe('vpw_governance_propose 返回的 planId'),
                planHash: z.string().min(1).describe('vpw_governance_propose 返回的 planHash'),
                humanConfirmed: z
                    .boolean()
                    .describe('必须由人类用户在审阅变更预览后明确确认（true），严禁未经确认自动传 true'),
            }),
            annotations: GOVERNED_WRITE_ANNOTATIONS,
        },
        async args => {
            try {
                const res = await governance.apply(args);
                return okResult(res);
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_governance_rollback',
        {
            title: '一键撤销指定的治理操作',
            description:
                '根据 opId 读取 `_history/_agent_ops/` 下的前置快照，无损还原受影响的旁路文件（别名/标签/受控属性/词表/软退役状态）到操作前状态。',
            inputSchema: z.object({
                opId: z.string().min(1).describe('需要撤销的操作 opId（来自 apply 返回值或 vpw_governance_history）'),
            }),
            annotations: GOVERNED_ROLLBACK_ANNOTATIONS,
        },
        async args => {
            try {
                const res = await governance.rollback(args.opId);
                return okResult(res);
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_governance_history',
        {
            title: '查看 Agent 治理审计历史',
            description: '查看最近通过 MCP 治理引擎执行或回滚的操作审计日志（用于追溯与回滚定位 opId）。',
            inputSchema: z.object({
                limit: z.number().int().min(1).max(100).optional().describe('最多返回条数，默认 20'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const entries = await governance.listHistory(args.limit ?? 20);
                return okResult({ count: entries.length, entries });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
