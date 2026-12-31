// @vitest-environment node
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    it('exposes strictly read-only A-class + lab tools & 2 resources by default (no A-class governance writes)', async () => {
        const { client, close } = await connectClient(false);
        try {
            const toolsRes = await client.listTools();
            const names = toolsRes.tools.map(t => t.name).sort();
            expect(names).toEqual([
                'delete_adas_scenario',
                'get_adas_scenario',
                'get_adas_scene_schema',
                'list_adas_scenarios',
                'save_adas_scenario',
                'vpw_cargo_create_scheme',
                'vpw_cargo_delete_scheme',
                'vpw_cargo_evaluate',
                'vpw_cargo_export_report',
                'vpw_cargo_get_scheme',
                'vpw_cargo_list_projects',
                'vpw_cargo_list_templates',
                'vpw_cargo_patch_scheme',
                'vpw_cargo_render_drawing',
                'vpw_compare_vehicles',
                'vpw_compare_with_announcement',
                'vpw_get_announcement_detail',
                'vpw_get_regulation_detail',
                'vpw_get_vehicle_history',
                'vpw_get_vehicle_params',
                'vpw_global_search',
                'vpw_governance_audit',
                'vpw_library_overview',
                'vpw_read_regulation_pages',
                'vpw_search_announcements',
                'vpw_search_regulation_fulltext',
                'vpw_search_regulations',
                'vpw_search_vehicles',
                'vpw_smart_extract',
            ]);
            // 默认绝不注册任何 A 类治理写工具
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

    it('supports regulation fulltext search, superseded filtering, coverage cap, and bounded page reading', async () => {
        const { client, root, close } = await connectClient(false);
        try {
            const regDir = join(root, '法规标准');
            const parsedDir = join(regDir, '_parsed');
            mkdirSync(parsedDir, { recursive: true });

            const shaCurrent = 'aaaaaaaaaaaaaaaa111111111111111111111111111111111111111111111111';
            const shaOld = 'bbbbbbbbbbbbbbbb222222222222222222222222222222222222222222222222';
            const shaMultiOld = 'cccccccccccccccc333333333333333333333333333333333333333333333333';

            // 写入 12 页现行文档解析缓存（用于验证多词文档级 AND、纯文本片段无 <mark> 与 >10 页截断）
            const currentPages = Array.from({ length: 12 }, (_, idx) => ({
                pageNum: idx + 1,
                headings: [`第${idx + 1}章 技术要求`],
                markdown:
                    idx === 0
                        ? '# 第1章\n\n车辆在 **AEB** 触发后应保持横向稳定。'
                        : idx === 2
                            ? '## 试验方法\n\n热失控预警信号应在 5 min 内发出。'
                            : `第 ${idx + 1} 页常规条款说明。`,
                isBlank: false,
            }));
            writeFileSync(
                join(parsedDir, `${shaCurrent.slice(0, 16)}.json`),
                JSON.stringify({ schemaVersion: 1, sha256: shaCurrent, pageCount: 12, pages: currentPages }),
            );

            // 写入旧版已替代文档解析缓存（用于验证默认排除旧版 vs includeSuperseded=true）
            writeFileSync(
                join(parsedDir, `${shaOld.slice(0, 16)}.json`),
                JSON.stringify({
                    schemaVersion: 1,
                    sha256: shaOld,
                    pageCount: 2,
                    pages: [
                        { pageNum: 1, headings: ['旧版条款'], markdown: 'AEB 与 热失控 旧版条款。', isBlank: false },
                    ],
                }),
            );

            // 写入无现行版本的多版本废止标准（验证按版本降序回退）
            writeFileSync(
                join(parsedDir, `${shaMultiOld.slice(0, 16)}.json`),
                JSON.stringify({
                    schemaVersion: 1,
                    sha256: shaMultiOld,
                    pageCount: 2,
                    pages: [{ pageNum: 1, headings: ['2020版'], markdown: '2020版废止内容。', isBlank: false }],
                }),
            );

            // 更新 _regulations.json：绑定 sha256 并追加 25 条未解析记录以验证 unparsedSample 上限 20
            const sidecarPath = join(regDir, '_regulations.json');
            const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf-8')) as {
                records: Array<Record<string, unknown>>;
            };
            sidecar.records[0].contentSha256 = shaCurrent;
            sidecar.records[1].fileName = 'GB_T 40857-2021.pdf';
            sidecar.records[1].contentSha256 = shaOld;
            sidecar.records.push(
                {
                    version: '1.0',
                    standardNo: 'GB 99999',
                    year: '2020',
                    title: '仅存旧版标准',
                    level: '国标',
                    domains: ['信息安全'],
                    publishedAt: '2020-01-01',
                    effectiveAt: '2020-06-01',
                    status: '废止',
                    statusOverridden: true,
                    replaces: [],
                    fileName: 'GB 99999-2020.pdf',
                    contentSha256: shaMultiOld,
                    fileSize: 10,
                    fileMissing: false,
                    notDownloaded: false,
                    textLayer: 'has',
                    knowledgeCards: [],
                    note: '',
                    updatedAt: '2026-10-01T00:00:00.000Z',
                },
                {
                    version: '1.0',
                    standardNo: 'GB 99999',
                    year: '2015',
                    title: '仅存旧版标准（更早）',
                    level: '国标',
                    domains: ['信息安全'],
                    publishedAt: '2015-01-01',
                    effectiveAt: '2015-06-01',
                    status: '废止',
                    statusOverridden: true,
                    replaces: [],
                    fileName: 'GB 99999-2015.pdf',
                    contentSha256: null,
                    fileSize: 10,
                    fileMissing: false,
                    notDownloaded: false,
                    textLayer: 'has',
                    knowledgeCards: [],
                    note: '',
                    updatedAt: '2026-10-01T00:00:00.000Z',
                },
            );
            for (let i = 0; i < 25; i += 1) {
                sidecar.records.push({
                    version: '1.0',
                    standardNo: `QC/T ${1000 + i}`,
                    year: '2024',
                    title: `未解析示例标准 ${i}`,
                    level: '行标',
                    domains: ['智能驾驶'],
                    publishedAt: '2024-01-01',
                    effectiveAt: '2024-06-01',
                    status: '现行',
                    statusOverridden: false,
                    replaces: [],
                    fileName: `QCT_${1000 + i}.pdf`,
                    contentSha256: null,
                    fileSize: 10,
                    fileMissing: false,
                    notDownloaded: false,
                    textLayer: 'has',
                    knowledgeCards: [],
                    note: '',
                    updatedAt: '2026-10-01T00:00:00.000Z',
                });
            }
            writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2));

            // 1. 现有工具返回 parsed / pageCount / contentSha256
            const det = parseTextJson(await client.callTool({
                name: 'vpw_get_regulation_detail',
                arguments: { standardNo: 'GB 44495' },
            }));
            expect(det.parsed).toBe(true);
            expect(det.pageCount).toBe(12);
            expect(det.contentSha256).toBe(shaCurrent);

            // 2. 多词跨页文档级 AND + 默认排除旧版 + 纯文本片段无 <mark> + unparsedSample 封顶 20
            const ftDefault = parseTextJson(await client.callTool({
                name: 'vpw_search_regulation_fulltext',
                arguments: { query: 'aeb 热失控' },
            }));
            expect(ftDefault.totalMatchedDocs).toBe(1);
            const ftItems = ftDefault.items as Array<{ standardNo: string; snippets: Array<{ text: string }> }>;
            expect(ftItems[0].standardNo).toBe('GB 44495');
            expect(ftItems[0].snippets.every(s => !s.text.includes('<mark'))).toBe(true);
            const cov = ftDefault.coverage as { unparsedSample: unknown[]; unparsedCount: number };
            expect(cov.unparsedCount).toBe(25);
            expect(cov.unparsedSample.length).toBe(20);

            // 3. includeSuperseded=true 时可命中旧版
            const ftWithOld = parseTextJson(await client.callTool({
                name: 'vpw_search_regulation_fulltext',
                arguments: { query: 'AEB 热失控', includeSuperseded: true },
            }));
            expect(ftWithOld.totalMatchedDocs).toBe(2);

            // 4. 按页读取：省略 endPage 默认单页
            const singlePage = parseTextJson(await client.callTool({
                name: 'vpw_read_regulation_pages',
                arguments: { standardNo: 'GB 44495', startPage: 3 },
            }));
            expect(singlePage.startPage).toBe(3);
            expect(singlePage.endPage).toBe(3);
            expect(singlePage.truncated).toBe(false);
            expect((singlePage.pages as unknown[]).length).toBe(1);

            // 5. 按页读取：超过 10 页自动截断并返回 nextStartPage
            const trunc = parseTextJson(await client.callTool({
                name: 'vpw_read_regulation_pages',
                arguments: { standardNo: 'GB 44495', startPage: 1, endPage: 12 },
            }));
            expect(trunc.endPage).toBe(10);
            expect(trunc.truncated).toBe(true);
            expect(trunc.nextStartPage).toBe(11);
            expect((trunc.pages as unknown[]).length).toBe(10);

            // 6. 按页读取：startPage > pageCount 返回明确错误与总页数
            const outOfRangeRes = await client.callTool({
                name: 'vpw_read_regulation_pages',
                arguments: { standardNo: 'GB 44495', startPage: 99 },
            });
            expect(outOfRangeRes.isError).toBe(true);
            const outOfRange = parseTextJson(outOfRangeRes);
            expect((outOfRange.details as { pageCount: number }).pageCount).toBe(12);

            // 7. 无现行版本时按版本降序回退到 2020 版
            const fallback = parseTextJson(await client.callTool({
                name: 'vpw_read_regulation_pages',
                arguments: { standardNo: 'GB 99999', startPage: 1 },
            }));
            expect(fallback.year).toBe('2020');
        } finally {
            await close();
        }
    });
});
