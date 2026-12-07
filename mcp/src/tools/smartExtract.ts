import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
    composeRuleValue,
    resolveRuleSources,
    type BidFieldRule,
} from '../../../src/utils/bidFieldMappingPure';
import { findBestMatch } from '../../../src/utils/matchingEngine';
import {
    loadVehicleIndex,
    resolveVehicleRef,
    toVehicleSummaryView,
    type EnrichedAsset,
} from '../domain/vehicleIndex';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

export function registerSmartExtractTools(server: McpServer, provider: VpwDataProvider): void {
    server.registerTool(
        'vpw_smart_extract',
        {
            title: '智能取数与投标字段匹配',
            description:
                '复用 VPW 同义词库（PARAMETER_ALIASES）与 Fuse 模糊匹配引擎，为多台车型批量抽取指定需求字段或投标映射方案的值，明确标出精确/归一/同义词/模糊候选/未命中状态（不臆造缺失值）。',
            inputSchema: z.object({
                vehicles: z.array(z.string().min(1)).min(1).max(20).describe('目标车型列表（1~20 台）'),
                fields: z.array(z.string().min(1)).optional().describe('直接传入需求字段名列表（如 ["车长", "总质量", "动力电池电量"]）'),
                schemeName: z.string().optional().describe('使用已保存的投标映射方案名称'),
                schemeId: z.string().optional().describe('使用已保存的投标映射方案 id'),
                rules: z
                    .array(
                        z.object({
                            target: z.string().min(1).describe('目标输出字段名'),
                            sources: z.array(z.string().min(1)).min(1).describe('来源系统字段名（1..N 个）'),
                            template: z.string().optional().describe('多来源组合模板，如 "{0}×{1}×{2}"'),
                        }),
                    )
                    .optional()
                    .describe('自定义临时取数规则（支持多来源组合）'),
                fuzzyThreshold: z.number().min(0.1).max(0.8).optional().describe('Fuse 模糊匹配阈值，默认 0.4'),
                includeAlternatives: z.boolean().optional().describe('当命中 fuzzy 时是否附带 Top-N 备选参数，默认 true'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                if (!args.fields?.length && !args.schemeName && !args.schemeId && !args.rules?.length) {
                    return errResult('请至少提供 fields、schemeName、schemeId 或 rules 之一。');
                }

                const [index, bidSchemes] = await Promise.all([
                    loadVehicleIndex(provider),
                    args.schemeName || args.schemeId ? provider.getBidMappings() : Promise.resolve([]),
                ]);

                const resolvedAssets: EnrichedAsset[] = [];
                for (const ref of args.vehicles) {
                    const res = resolveVehicleRef(ref, index.assets);
                    if (!res.ok) {
                        return errResult(`定位车型「${ref}」失败: ${res.error}`, { candidates: res.candidates });
                    }
                    if (!resolvedAssets.some(a => a.info.fileName === res.asset.info.fileName)) {
                        resolvedAssets.push(res.asset);
                    }
                }

                const details = await Promise.all(
                    resolvedAssets.map(a => provider.getAssetDetail(a.info.fileName)),
                );

                const includeAlternatives = args.includeAlternatives ?? true;
                const threshold = args.fuzzyThreshold ?? 0.4;

                // 1. 构建组合规则列表（来自 scheme 或 custom rules）
                let activeRules: BidFieldRule[] = [];
                let usedScheme: { id: string; name: string } | null = null;
                if (args.schemeId || args.schemeName) {
                    const scheme = bidSchemes.find(
                        s => (args.schemeId && s.id === args.schemeId) || (args.schemeName && s.name === args.schemeName),
                    );
                    if (!scheme) {
                        return errResult(
                            `未找到投标映射方案「${args.schemeId || args.schemeName}」`,
                            { availableSchemes: bidSchemes.map(s => ({ id: s.id, name: s.name })) },
                        );
                    }
                    usedScheme = { id: scheme.id, name: scheme.name };
                    activeRules = scheme.rules;
                }
                if (args.rules?.length) {
                    const customRules: BidFieldRule[] = args.rules.map((r, i) => ({
                        id: `adhoc-${i}`,
                        target: r.target,
                        sources: r.sources,
                        template: r.template,
                    }));
                    activeRules = [...activeRules, ...customRules];
                }

                const fieldResults = (args.fields ?? []).map(reqField => {
                    const byVehicle: Record<string, unknown> = {};
                    resolvedAssets.forEach((asset, idx) => {
                        const match = findBestMatch(reqField, details[idx].parameters, threshold);
                        byVehicle[asset.displayName] = {
                            fileName: asset.info.fileName,
                            matchType: match.matchType,
                            confidence: Number(match.score.toFixed(3)),
                            matchedParamName: match.matchedParam?.name ?? null,
                            group: match.matchedParam?.group ?? null,
                            value: match.matchedParam?.value ?? null,
                            needsReview: match.matchType === 'fuzzy' || match.matchType === 'none',
                            ...(includeAlternatives && match.alternatives?.length
                                ? { alternatives: match.alternatives }
                                : {}),
                        };
                    });
                    return { requirement: reqField, vehicles: byVehicle };
                });

                const ruleResults = activeRules.map(rule => {
                    const byVehicle: Record<string, unknown> = {};
                    resolvedAssets.forEach((asset, idx) => {
                        if (rule.sources.length === 0) {
                            byVehicle[asset.displayName] = {
                                fileName: asset.info.fileName,
                                ready: false,
                                text: '',
                                note: '规则尚未绑定系统来源字段',
                            };
                            return;
                        }
                        const resolutions = resolveRuleSources(rule, details[idx].parameters);
                        const composed = composeRuleValue(rule, resolutions);
                        byVehicle[asset.displayName] = {
                            fileName: asset.info.fileName,
                            ready: composed.ready,
                            text: composed.text,
                            missingCount: composed.missingCount,
                            sources: resolutions.map(r => ({
                                source: r.source,
                                status: r.status,
                                matchType: r.matchType ?? null,
                                resolvedName: r.resolvedName ?? null,
                                value: r.value ?? null,
                                ...(includeAlternatives && r.alternatives?.length
                                    ? { alternatives: r.alternatives }
                                    : {}),
                            })),
                        };
                    });
                    return {
                        target: rule.target,
                        sources: rule.sources,
                        template: rule.template ?? null,
                        vehicles: byVehicle,
                    };
                });

                return okResult({
                    usedScheme,
                    vehicles: resolvedAssets.map(toVehicleSummaryView),
                    fieldMatches: fieldResults,
                    ruleMatches: ruleResults,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
