// @vitest-environment node
import { rmSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { GovernanceEngine } from '../governance/engine';
import { buildGovernancePolicy, createReadOnlyGovernancePolicy } from '../governance/guard';
import { LocalDiskProvider } from '../provider/localProvider';
import { createVpwMcpServer } from '../server';
import { createFixtureLibrary } from './fixtures';

const tempDirs: string[] = [];
afterEach(() => {
    while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

async function connectClient(allowGovernance = false) {
    const { root } = createFixtureLibrary();
    tempDirs.push(root);
    const provider = new LocalDiskProvider(root);
    const policy = allowGovernance
        ? buildGovernancePolicy({ allowGovernance: true, providerMode: 'local', scopeRaw: 'tier1,tier2' })
        : createReadOnlyGovernancePolicy();
    const governance = new GovernanceEngine(provider, provider, policy);
    const server = createVpwMcpServer(provider, governance);

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    return {
        client,
        root,
        close: async () => {
            await client.close();
            await server.close();
        },
    };
}

function parseTextJson(res: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
    const content = res.content as Array<{ type: string; text?: string }>;
    const first = content[0];
    if (!first || first.type !== 'text' || !first.text) {
        throw new Error('Unexpected tool response');
    }
    return JSON.parse(first.text) as Record<string, unknown>;
}

describe('VPW MCP end-to-end via InMemoryTransport', () => {
    it('exposes strictly 13 read-only tools & 2 resources by default and serves all workflows', async () => {
        const { client, close } = await connectClient(false);
        try {
            const toolsRes = await client.listTools();
            const names = toolsRes.tools.map(t => t.name).sort();
            expect(names).toEqual([
                'vpw_compare_vehicles',
                'vpw_compare_with_announcement',
                'vpw_get_announcement_detail',
                'vpw_get_regulation_detail',
                'vpw_get_vehicle_history',
                'vpw_get_vehicle_params',
                'vpw_global_search',
                'vpw_governance_audit',
                'vpw_library_overview',
                'vpw_search_announcements',
                'vpw_search_regulations',
                'vpw_search_vehicles',
                'vpw_smart_extract',
            ]);
            // 默认绝不注册任何写工具
            expect(names.some(n => n.includes('apply') || n.includes('propose') || n.includes('rollback'))).toBe(false);

            const resList = await client.listResources();
            expect(resList.resources.map(r => r.uri).sort()).toEqual(['vpw://overview', 'vpw://vocab']);
            const ovRes = await client.readResource({ uri: 'vpw://overview' });
            const ovContent = ovRes.contents[0];
            if (!('text' in ovContent)) throw new Error('Expected text resource');
            expect(JSON.parse(ovContent.text).counts.assetsActive).toBe(2);

            // 1. 总览
            const ov = parseTextJson(await client.callTool({ name: 'vpw_library_overview', arguments: {} }));
            expect((ov.counts as Record<string, number>).assetsDeprecated).toBe(1);

            // 2. 全局搜索
            const gs = parseTextJson(await client.callTool({
                name: 'vpw_global_search',
                arguments: { query: 'GB 44495' },
            }));
            expect((gs.regulations as { total: number }).total).toBe(1);

            // 3. 横切找车
            const sv = parseTextJson(await client.callTool({
                name: 'vpw_search_vehicles',
                arguments: { vehicleFamilies: ['大面'], capacityMin: 80, capacityMax: 100 },
            }));
            expect(sv.total).toBe(1);
            expect((sv.items as Array<{ alias: string }>)[0].alias).toBe('大通V8E-89度');

            // 4. 查参数（按别名定位）
            const gp = parseTextJson(await client.callTool({
                name: 'vpw_get_vehicle_params',
                arguments: { vehicle: '大通V8E-89度', fieldGroupName: '投标核心字段' },
            }));
            expect((gp.parameters as Array<{ name: string }>).some(p => p.name === '总质量')).toBe(false);
            expect((gp.parameters as Array<{ name: string }>).some(p => p.name === '外形尺寸长')).toBe(true);

            // 5. 多车对比（默认仅返回差异）
            const cmp = parseTextJson(await client.callTool({
                name: 'vpw_compare_vehicles',
                arguments: { vehicles: ['V8E_89_宁德.json', 'V6E_50_国轩.json'], onlyDiff: true },
            }));
            expect((cmp.rows as Array<{ name: string }>).some(r => r.name === '最高车速')).toBe(true);

            // 6. 历史版本 Diff
            const hist = parseTextJson(await client.callTool({
                name: 'vpw_get_vehicle_history',
                arguments: { vehicle: 'V8E_89_宁德.json', snapshotId: 'snap_001' },
            }));
            expect((hist.summary as { changedCount: number }).changedCount).toBe(2);

            // 7. 智能取数（方案 + 同义词）
            const ext = parseTextJson(await client.callTool({
                name: 'vpw_smart_extract',
                arguments: { vehicles: ['V8E_89_宁德.json'], fields: ['车长'], schemeName: '标准投标方案' },
            }));
            expect((ext.fieldMatches as Array<{ vehicles: Record<string, { value: string }> }>)[0].vehicles['大通V8E-89度'].value).toBe('5490');
            expect((ext.ruleMatches as Array<{ vehicles: Record<string, { text: string }> }>)[0].vehicles['大通V8E-89度'].text).toBe('5490×1998×2550');

            // 8. 公告查询 + 细节 + 公告比对 + 批次比对
            const sa = parseTextJson(await client.callTool({
                name: 'vpw_search_announcements',
                arguments: { announceNo: 'sh5033xxybev1' },
            }));
            expect(sa.total).toBe(2);

            const gad = parseTextJson(await client.callTool({
                name: 'vpw_get_announcement_detail',
                arguments: { jsonFile: 'V8E_SH5033XXYBEV1_第389批.json' },
            }));
            expect(gad.pdfPath).toBeTruthy();

            const cwa = parseTextJson(await client.callTool({
                name: 'vpw_compare_with_announcement',
                arguments: { mode: 'asset_vs_announcement', vehicle: 'V8E_89_宁德.json', onlyMismatch: true },
            }));
            // 第389批总质量 3500 vs 资产 3495 -> 检出 1 项不一致
            expect((cwa.summary as { mismatchCount: number }).mismatchCount).toBe(1);

            const bvb = parseTextJson(await client.callTool({
                name: 'vpw_compare_with_announcement',
                arguments: {
                    mode: 'batch_vs_batch',
                    oldJsonFile: 'V8E_SH5033XXYBEV1_第388批.json',
                    newJsonFile: 'V8E_SH5033XXYBEV1_第389批.json',
                },
            }));
            expect((bvb.changedCount as number)).toBeGreaterThanOrEqual(1);

            // 9. 法规查询与详情（含反向 replacedBy）
            const sr = parseTextJson(await client.callTool({
                name: 'vpw_search_regulations',
                arguments: { domains: ['信息安全'] },
            }));
            expect(sr.total).toBe(2);

            const grd = parseTextJson(await client.callTool({
                name: 'vpw_get_regulation_detail',
                arguments: { standardNo: 'GB/T 40857' },
            }));
            expect((grd.replacedBy as Array<{ standardNo: string }>)[0].standardNo).toBe('GB 44495');

            // 10. 治理体检（检出未归类电池品牌 & 必填缺失 & 软退役数）
            const audit = parseTextJson(await client.callTool({
                name: 'vpw_governance_audit',
                arguments: { requiredFieldGroupName: '投标核心字段' },
            }));
            expect((audit.summary as { unmappedBatteryBrandCount: number }).unmappedBatteryBrandCount).toBe(1);
            expect((audit.summary as { deprecatedCount: number }).deprecatedCount).toBe(1);
            expect((audit.missing_required as { affectedAssetCount: number }).affectedAssetCount).toBe(2);
        } finally {
            await close();
        }
    });

    it('registers 4 governance tools only when enabled and executes propose -> apply -> rollback', async () => {
        const { client, close } = await connectClient(true);
        try {
            const toolsRes = await client.listTools();
            const names = toolsRes.tools.map(t => t.name);
            expect(names).toContain('vpw_governance_propose');
            expect(names).toContain('vpw_governance_apply');
            expect(names).toContain('vpw_governance_rollback');
            expect(names).toContain('vpw_governance_history');

            const prop = parseTextJson(await client.callTool({
                name: 'vpw_governance_propose',
                arguments: {
                    summary: '软退役测试车并打标签',
                    actions: [
                        { type: 'add_tags', fileName: 'V6E_50_国轩.json', tags: ['待清理'], reason: '标记' },
                    ],
                },
            }));

            const app = parseTextJson(await client.callTool({
                name: 'vpw_governance_apply',
                arguments: {
                    planId: prop.planId,
                    planHash: prop.planHash,
                    humanConfirmed: true,
                },
            }));
            expect(app.opId).toBeTruthy();

            const hist = parseTextJson(await client.callTool({
                name: 'vpw_governance_history',
                arguments: { limit: 5 },
            }));
            expect((hist.count as number)).toBe(1);

            const rb = parseTextJson(await client.callTool({
                name: 'vpw_governance_rollback',
                arguments: { opId: app.opId },
            }));
            expect(rb.targetOpId).toBe(app.opId);
        } finally {
            await close();
        }
    });
});
