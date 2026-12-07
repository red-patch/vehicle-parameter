import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { analyzeEffectiveParams, deriveFileProfile } from '../../../src/utils/assetCompare';
import { buildCompareRows } from '../../../src/utils/compareMatrix';
import { diffParameterSnapshots } from '../domain/historyDiff';
import {
    loadVehicleIndex,
    resolveVehicleRef,
    toVehicleSummaryView,
    type EnrichedAsset,
} from '../domain/vehicleIndex';
import type { VpwDataProvider } from '../provider/types';
import { errResult, okResult, READ_ONLY_ANNOTATIONS } from './helpers';

export function registerCompareTools(server: McpServer, provider: VpwDataProvider): void {
    server.registerTool(
        'vpw_compare_vehicles',
        {
            title: '多车型参数矩阵对比',
            description:
                '对 2~10 台车型进行逐项参数对比（复用桌面端 buildCompareRows 与有效字段分析），默认只返回存在差异的字段，适合选型与配置差异分析。',
            inputSchema: z.object({
                vehicles: z.array(z.string().min(1)).min(2).max(10).describe('待对比的车型列表（2~10 台，fileName/别名/产品名/公告号）'),
                onlyDiff: z.boolean().optional().describe('是否仅返回存在差异的行，默认 true'),
                mergeByFieldName: z.boolean().optional().describe('是否跨总成按字段名合并（冲突字段自动退回分组），默认 false'),
                hideEmpty: z.boolean().optional().describe('是否隐藏全部车型均无值的行，默认 true'),
                groups: z.array(z.string()).optional().describe('仅对比指定参数分组'),
                fieldNames: z.array(z.string()).optional().describe('仅对比指定字段名'),
                query: z.string().optional().describe('按分组或字段名子串过滤'),
                limit: z.number().int().min(1).max(500).optional().describe('最多返回对比行数，默认 120'),
            }),
            annotations: READ_ONLY_ANNOTATIONS,
        },
        async args => {
            try {
                const index = await loadVehicleIndex(provider);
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
                if (resolvedAssets.length < 2) {
                    return errResult('去重后不足 2 台不同车型，请传入至少 2 台不同车型进行对比');
                }

                const details = await Promise.all(
                    resolvedAssets.map(a => provider.getAssetDetail(a.info.fileName)),
                );

                const inputs = resolvedAssets.map((a, i) => ({
                    instanceKey: a.info.fileName,
                    params: details[i].parameters,
                }));

                const allRows = buildCompareRows(inputs, {
                    mergeByFieldName: args.mergeByFieldName ?? false,
                });

                const onlyDiff = args.onlyDiff ?? true;
                const hideEmpty = args.hideEmpty ?? true;
                const groupFilter = args.groups?.length ? new Set(args.groups) : null;
                const norm = (s: string) => s.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();
                const fieldFilter = args.fieldNames?.length ? new Set(args.fieldNames.map(norm)) : null;
                const q = args.query?.trim().toLowerCase() ?? '';

                const filtered = allRows.filter(row => {
                    if (hideEmpty && !row.hasAnyValue) return false;
                    if (onlyDiff && !row.hasDiff) return false;
                    if (groupFilter && !groupFilter.has(row.group)) return false;
                    if (fieldFilter && !fieldFilter.has(norm(row.name))) return false;
                    if (q && !`${row.group} ${row.name}`.toLowerCase().includes(q)) return false;
                    return true;
                });

                const limit = args.limit ?? 120;
                const rows = filtered.slice(0, limit).map(row => {
                    const values: Record<string, string> = {};
                    for (const a of resolvedAssets) {
                        values[a.displayName] = String(row[a.info.fileName] ?? '');
                    }
                    return {
                        group: row.group,
                        name: row.name,
                        hasDiff: row.hasDiff,
                        values,
                    };
                });

                const profiles = resolvedAssets.map((a, i) => {
                    const eff = analyzeEffectiveParams(details[i].parameters);
                    return {
                        summary: toVehicleSummaryView(a),
                        effectiveStats: {
                            total: eff.total,
                            filled: eff.filled,
                            effective: eff.effective,
                            placeholder: eff.placeholder,
                        },
                        profile: deriveFileProfile(details[i].parameters),
                    };
                });

                return okResult({
                    vehicleCount: resolvedAssets.length,
                    totalRows: allRows.length,
                    diffRowCount: allRows.filter(r => r.hasDiff && r.hasAnyValue).length,
                    matchedCount: filtered.length,
                    returnedCount: rows.length,
                    truncated: filtered.length > limit,
                    vehicles: profiles,
                    rows,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );

    server.registerTool(
        'vpw_get_vehicle_history',
        {
            title: '查看车型历史快照与版本 Diff',
            description:
                '查询某台活体车型在 `_history/` 中的版本快照时间线；传入 `snapshotId` 时与当前活体（或 `compareToSnapshotId`）对比参数增删改明细。',
            inputSchema: z.object({
                vehicle: z.string().min(1).describe('车型定位符（fileName/别名/产品名/公告号）'),
                snapshotId: z.string().optional().describe('可选：指定快照 ID 以查看其与当前活体的参数差异'),
                compareToSnapshotId: z.string().optional().describe('可选：当指定 snapshotId 时，改为与另一快照对比而非当前活体'),
                onlyDiff: z.boolean().optional().describe('默认仅返回变更行（true）'),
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

                const fileName = resolved.asset.info.fileName;
                const entries = await provider.getAssetHistory(fileName);

                if (!args.snapshotId) {
                    return okResult({
                        vehicle: toVehicleSummaryView(resolved.asset),
                        historyCount: entries.length,
                        snapshots: entries,
                    });
                }

                const snapBefore = await provider.getAssetHistorySnapshot(fileName, args.snapshotId);
                const afterDoc = args.compareToSnapshotId
                    ? await provider.getAssetHistorySnapshot(fileName, args.compareToSnapshotId)
                    : await provider.getAssetDetail(fileName);

                const diff = diffParameterSnapshots(snapBefore.parameters, afterDoc.parameters);
                return okResult({
                    vehicle: toVehicleSummaryView(resolved.asset),
                    beforeRef: `${fileName}@${args.snapshotId}`,
                    afterRef: args.compareToSnapshotId ? `${fileName}@${args.compareToSnapshotId}` : `${fileName}@live`,
                    summary: {
                        addedCount: diff.addedCount,
                        removedCount: diff.removedCount,
                        changedCount: diff.changedCount,
                        unchangedCount: diff.unchangedCount,
                    },
                    diffs: diff.diffs,
                });
            } catch (e) {
                return errResult(e instanceof Error ? e.message : String(e));
            }
        },
    );
}
