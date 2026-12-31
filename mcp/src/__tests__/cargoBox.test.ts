// @vitest-environment node
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import {
    MAX_AUTO_VERSIONS,
    appendAutoVersionSnapshot,
    applySchemePatch,
    evaluateCargoSchemeSummary,
} from '../domain/cargoSemantic';
import { LocalDiskProvider } from '../provider/localProvider';
import { RemoteHttpProvider } from '../provider/remoteProvider';
import type { VpwDataProvider, VpwLabProvider } from '../provider/types';
import { createVpwMcpServer } from '../server';
import { BUILTIN_CARGO_TEMPLATES, instantiateSchemeFromTemplate } from '../../../src/utils/cargoBox/templates';

const tempDirs: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
    while (servers.length > 0) {
        const s = servers.pop()!;
        await new Promise<void>(resolve => s.close(() => resolve()));
    }
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

async function connect(
    provider: VpwDataProvider & Partial<VpwLabProvider>,
    allowLabWrites?: boolean,
) {
    const server = createVpwMcpServer(provider, undefined, { allowLabWrites });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'cargo-test', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([client.connect(ct), server.connect(st)]);
    return {
        client,
        close: async () => {
            await client.close();
            await server.close();
        },
    };
}

function parseRes(res: Awaited<ReturnType<Client['callTool']>>): Record<string, unknown> {
    const first = (res.content as Array<{ type: string; text?: string }>)[0];
    if (!first || first.type !== 'text' || !first.text) throw new Error('unexpected response');
    return JSON.parse(first.text) as Record<string, unknown>;
}

describe('CargoBox MCP local & semantic lifecycle', () => {
    it('supports templates, dryRun, create, validation guard, patch with snapshots, drawing SVG, HTML reports, and soft delete', async () => {
        const root = mkdtempSync(join(tmpdir(), 'vpw-cargo-mcp-'));
        tempDirs.push(root);
        mkdirSync(root, { recursive: true });
        const provider = new LocalDiskProvider(root);
        const { client, close } = await connect(provider, true);
        try {
            // 1. Templates
            const tplRes = parseRes(await client.callTool({ name: 'vpw_cargo_list_templates', arguments: {} }));
            expect(tplRes.count).toBe(BUILTIN_CARGO_TEMPLATES.length);

            // 2. Dry-run create does not persist
            const dry = parseRes(await client.callTool({
                name: 'vpw_cargo_create_scheme',
                arguments: {
                    projectId: 'proj-alpha',
                    schemeId: 'sch-dry',
                    name: '试算厢',
                    templateId: 'tpl-rear-double',
                    dryRun: true,
                    box: { inner: { length: 4000, width: 2100, height: 2000 } },
                },
            }));
            expect(dry.dryRun).toBe(true);
            expect(dry.saved).toBe(false);
            const afterDry = parseRes(await client.callTool({ name: 'vpw_cargo_list_projects', arguments: {} }));
            expect(afterDry.schemeCount).toBe(0);

            // 3. Invalid geometry blocked unless allowInvalidDraft
            const invalid = await client.callTool({
                name: 'vpw_cargo_create_scheme',
                arguments: {
                    projectId: 'proj-alpha',
                    schemeId: 'sch-bad',
                    name: '矛盾厢',
                    box: {
                        driveMode: 'outer',
                        outer: { length: 100, width: 100, height: 100 },
                        uniformThicknessMm: 60,
                    },
                },
            });
            expect(invalid.isError).toBe(true);

            // 4. Real create with semantic doors & members
            const created = parseRes(await client.callTool({
                name: 'vpw_cargo_create_scheme',
                arguments: {
                    projectId: 'proj-alpha',
                    projectName: '城配项目',
                    schemeId: 'sch-1',
                    name: '4.2米双飞翼厢',
                    templateId: 'tpl-blank',
                    targetVolumeM3: 15,
                    box: { inner: { length: 4000, width: 2050, height: 1900 }, uniformThicknessMm: 50 },
                    doors: [
                        { id: 'd-rear', face: 'rear', doorType: 'swing_double' },
                        { id: 'd-wing-1', face: 'right', doorType: 'gullwing', widthMm: 1600, hOffsetMm: 200 },
                    ],
                    members: [
                        { id: 'm-rail', kind: 'cargo_rail', side: 'both', depthMm: 80, zBottomMm: 800, heightMm: 100 },
                    ],
                },
            }));
            expect(created.saved).toBe(true);
            expect((created.summary as { doors: unknown[] }).doors).toHaveLength(2);
            expect((created.evaluation as { validation: { errorCount: number } }).validation.errorCount).toBe(0);

            // 5. Patch appends auto snapshot and enforces optimistic lock
            const patched = parseRes(await client.callTool({
                name: 'vpw_cargo_patch_scheme',
                arguments: {
                    schemeId: 'sch-1',
                    snapshotNote: '加高 100mm',
                    box: { inner: { height: 2000 } },
                    upsertMembers: [{ id: 'm-evap', kind: 'evaporator' }],
                },
            }));
            expect(patched.saved).toBe(true);
            expect(patched.versionCount).toBe(1);
            expect((patched.summary as { innerMm: { height: number } }).innerMm.height).toBe(2000);

            // Stale expectedUpdatedAt rejected
            const conflict = await client.callTool({
                name: 'vpw_cargo_patch_scheme',
                arguments: {
                    schemeId: 'sch-1',
                    expectedUpdatedAt: '1999-01-01T00:00:00.000Z',
                    name: '覆盖尝试',
                },
            });
            expect(conflict.isError).toBe(true);
            expect(parseRes(conflict).error).toContain('CONFLICT');

            // 6. Direct SVG rendering (summary / right / section_x)
            const svgPath = join(root, 'out', 'summary.svg');
            const svgRes = parseRes(await client.callTool({
                name: 'vpw_cargo_render_drawing',
                arguments: { schemeId: 'sch-1', view: 'summary', outputPath: svgPath },
            }));
            expect(svgRes.outputPath).toBe(svgPath);
            expect(svgRes.svg).toBeUndefined();
            const svgText = readFileSync(svgPath, 'utf8');
            expect(svgText).toContain('<svg');
            expect(svgText).toContain('</svg>');

            const rightRes = parseRes(await client.callTool({
                name: 'vpw_cargo_render_drawing',
                arguments: { schemeId: 'sch-1', view: 'right' },
            }));
            expect(String(rightRes.svg)).toContain('<svg');

            const secRes = parseRes(await client.callTool({
                name: 'vpw_cargo_render_drawing',
                arguments: { schemeId: 'sch-1', view: 'section_x', slicePositionMm: 1000 },
            }));
            expect(String(secRes.svg)).toContain('<svg');

            // 7. HTML report exports
            for (const format of ['single_html', 'compare_html', 'interactive_3d_html'] as const) {
                const outFile = join(root, 'out', `${format}.html`);
                const rep = parseRes(await client.callTool({
                    name: 'vpw_cargo_export_report',
                    arguments: { format, schemeIds: ['sch-1'], outputPath: outFile },
                }));
                expect(rep.outputPath).toBe(outFile);
                expect(readFileSync(outFile, 'utf8').toLowerCase()).toContain('<!doctype html>');
            }

            // 8. Soft delete moves file into .trash/
            const delRes = parseRes(await client.callTool({
                name: 'vpw_cargo_delete_scheme',
                arguments: { projectId: 'proj-alpha', schemeId: 'sch-1' },
            }));
            expect(delRes.deleted).toBe(true);
            const trashDir = join(root, 'cargo-box', '.trash');
            expect(existsSync(trashDir)).toBe(true);
            expect(readdirSync(trashDir).some(f => f.includes('proj-alpha__sch-1.json'))).toBe(true);
        } finally {
            await close();
        }
    });

    it('caps auto version snapshots at MAX_AUTO_VERSIONS', () => {
        let cur = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'p', 'v0', 's0');
        for (let i = 1; i <= MAX_AUTO_VERSIONS + 5; i++) {
            const next = applySchemePatch(cur, { name: `v${i}` });
            cur = appendAutoVersionSnapshot(cur, next, `snap-${i}`);
        }
        expect(cur.versions).toHaveLength(MAX_AUTO_VERSIONS);
        expect(cur.versions[0].name).toBe(`snap-${MAX_AUTO_VERSIONS + 5}`);
        const ev = evaluateCargoSchemeSummary(cur);
        expect(ev.validation.errorCount).toBe(0);
    });
});

describe('RemoteHttpProvider ADR-0007 lab writes (CargoBox + ADAS)', () => {
    it('hides lab write tools when remote allowLabWrites is false', async () => {
        const provider = new RemoteHttpProvider({ baseUrl: 'http://127.0.0.1:1', token: 't' });
        const { client, close } = await connect(provider, false);
        try {
            const names = (await client.listTools()).tools.map(t => t.name);
            expect(names).toContain('vpw_cargo_list_projects');
            expect(names).toContain('vpw_cargo_render_drawing');
            expect(names).not.toContain('vpw_cargo_create_scheme');
            expect(names).not.toContain('vpw_cargo_patch_scheme');
            expect(names).not.toContain('vpw_cargo_delete_scheme');
            expect(names).not.toContain('delete_adas_scenario');
        } finally {
            await close();
        }
    });

    it('syncs CargoBox and ADAS writes with X-VPW-Client: 1, optimistic lock, and 403/409 handling', async () => {
        let allowWrites = true;
        let seq = 1;
        const projects = new Map<string, Record<string, unknown>>();
        const schemes = new Map<string, Record<string, unknown>>();
        const adas = new Map<string, Record<string, unknown>>();
        const seenHeaders: Array<{ method: string; url: string; csrf: string | undefined; exp: string | undefined }> = [];

        const server = createServer((req, res) => {
            const chunks: Buffer[] = [];
            req.on('data', c => chunks.push(c));
            req.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
                const method = (req.method ?? 'GET').toUpperCase();
                const url = req.url ?? '/';
                const auth = req.headers.authorization;
                if (auth !== 'Bearer tok-lab') {
                    res.statusCode = 401;
                    res.end(JSON.stringify({ error: 'unauthorized' }));
                    return;
                }
                const send = (status: number, data: unknown) => {
                    res.statusCode = status;
                    res.setHeader('Content-Type', 'application/json');
                    res.end(JSON.stringify(data));
                };

                if (method === 'GET' && url === '/api/cargo-box/projects') {
                    send(200, { projects: [...projects.values()], schemes: [...schemes.values()] });
                    return;
                }
                if (method === 'GET' && url === '/api/adas-scenario/scenarios') {
                    send(200, [...adas.values()]);
                    return;
                }

                // Write endpoints mimic mobile.rs ADR-0007
                seenHeaders.push({
                    method,
                    url,
                    csrf: typeof req.headers['x-vpw-client'] === 'string' ? req.headers['x-vpw-client'] : undefined,
                    exp: typeof req.headers['x-vpw-expected-updated-at'] === 'string'
                        ? req.headers['x-vpw-expected-updated-at']
                        : undefined,
                });
                if (!allowWrites) {
                    send(403, { error: '桌面端已关闭远程保存设计与仿真方案' });
                    return;
                }
                if (req.headers['x-vpw-client'] !== '1') {
                    send(403, { error: '缺少安全请求头 X-VPW-Client' });
                    return;
                }

                const projMatch = /^\/api\/cargo-box\/projects\/([^/]+)$/.exec(url);
                if (method === 'PUT' && projMatch && body) {
                    const id = projMatch[1];
                    const stamped = { ...body, id, updatedAt: `2026-12-31T00:00:0${seq++}.000Z` };
                    projects.set(id, stamped);
                    send(200, stamped);
                    return;
                }

                const schMatch = /^\/api\/cargo-box\/projects\/([^/]+)\/schemes\/([^/]+)$/.exec(url);
                if (schMatch) {
                    const [, pid, sid] = schMatch;
                    const key = `${pid}/${sid}`;
                    if (method === 'PUT' && body) {
                        const existing = schemes.get(key);
                        const exp = req.headers['x-vpw-expected-updated-at'];
                        if (existing && typeof exp === 'string' && existing.updatedAt !== exp) {
                            send(409, { error: '冲突', currentUpdatedAt: existing.updatedAt });
                            return;
                        }
                        const stamped = { ...body, id: sid, projectId: pid, updatedAt: `2026-12-31T00:00:0${seq++}.000Z` };
                        schemes.set(key, stamped);
                        send(200, stamped);
                        return;
                    }
                    if (method === 'DELETE') {
                        const deleted = schemes.delete(key);
                        send(200, { ok: true, deleted });
                        return;
                    }
                }

                const adasMatch = /^\/api\/adas-scenario\/scenarios\/([^/]+)$/.exec(url);
                if (adasMatch) {
                    const id = adasMatch[1];
                    if (method === 'PUT' && body) {
                        // 与真实 mobile.rs 一致：adas-scenario 不注入 updatedAt（AdasSceneSchema 为 .strict()）
                        const stamped = { ...body, id };
                        adas.set(id, stamped);
                        send(200, stamped);
                        return;
                    }
                    if (method === 'DELETE') {
                        send(200, { ok: true, deleted: adas.delete(id) });
                        return;
                    }
                }

                send(404, { error: 'not found' });
            });
        });
        servers.push(server);
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
        const addr = server.address();
        if (!addr || typeof addr === 'string') throw new Error('bad addr');
        const provider = new RemoteHttpProvider({ baseUrl: `http://127.0.0.1:${addr.port}`, token: 'tok-lab' });
        const { client, close } = await connect(provider, true);
        try {
            // Create cargo scheme remotely
            const c = parseRes(await client.callTool({
                name: 'vpw_cargo_create_scheme',
                arguments: {
                    projectId: 'p-remote',
                    schemeId: 's-remote',
                    name: '远程厢',
                    templateId: 'tpl-rear-double',
                },
            }));
            expect(c.saved).toBe(true);
            const firstUpdated = String(c.updatedAt);

            // Patch carries expectedUpdatedAt from latest read
            const p = parseRes(await client.callTool({
                name: 'vpw_cargo_patch_scheme',
                arguments: { schemeId: 's-remote', box: { inner: { height: 2050 } } },
            }));
            expect(p.saved).toBe(true);
            const patchHeader = seenHeaders.find(h => h.url.includes('/schemes/s-remote') && h.exp !== undefined);
            expect(patchHeader?.csrf).toBe('1');
            expect(patchHeader?.exp).toBe(firstUpdated);

            // 409 conflict surfaced cleanly
            const bad = await client.callTool({
                name: 'vpw_cargo_patch_scheme',
                arguments: { schemeId: 's-remote', expectedUpdatedAt: 'stale', name: 'bad' },
            });
            expect(bad.isError).toBe(true);
            expect(String(parseRes(bad).error)).toContain('409');

            // ADAS remote save + delete
            const adasSave = parseRes(await client.callTool({
                name: 'save_adas_scenario',
                arguments: {
                    scene: {
                        schemaVersion: 1,
                        id: 'remote-adas-1',
                        title: '远程智驾场景',
                        summary: '测试',
                        category: 'narrow_road',
                        oddTags: ['园区内部路'],
                        viewport: { widthM: 20, heightM: 12, center: { x: 0, y: 0 } },
                        variants: [{ id: 'v1', title: '默认', roads: [], actors: [] }],
                    },
                },
            }));
            expect(adasSave.mode).toBe('remote');
            expect(adasSave.savedId).toBe('remote-adas-1');

            const adasList = parseRes(await client.callTool({ name: 'list_adas_scenarios', arguments: {} }));
            expect(adasList.count).toBe(1);

            const adasDel = parseRes(await client.callTool({
                name: 'delete_adas_scenario',
                arguments: { id: 'remote-adas-1' },
            }));
            expect(adasDel.deleted).toBe(true);

            // Desktop toggle off → 403
            allowWrites = false;
            const blocked = await client.callTool({
                name: 'vpw_cargo_patch_scheme',
                arguments: { schemeId: 's-remote', name: 'blocked' },
            });
            expect(blocked.isError).toBe(true);
            expect(String(parseRes(blocked).error)).toContain('403');
        } finally {
            await close();
        }
    });
});
