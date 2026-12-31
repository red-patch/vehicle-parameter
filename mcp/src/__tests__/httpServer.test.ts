// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { startVpwMcpHttpServer, type RunningVpwMcpHttpServer } from '../httpServer';
import { LocalDiskProvider } from '../provider/localProvider';

const tempDirs: string[] = [];
const runningServers: RunningVpwMcpHttpServer[] = [];

afterEach(async () => {
    while (runningServers.length > 0) {
        await runningServers.pop()!.close();
    }
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('VPW MCP Streamable HTTP server', () => {
    it('rejects non-loopback bind without httpToken', async () => {
        const root = mkdtempSync(join(tmpdir(), 'vpw-http-mcp-'));
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);
        await expect(startVpwMcpHttpServer({
            provider,
            allowLabWrites: false,
            host: '0.0.0.0',
            port: 0,
        })).rejects.toThrow('http-token');
    });

    it('serves /health, enforces Bearer auth, and completes MCP client calls over Streamable HTTP', async () => {
        const root = mkdtempSync(join(tmpdir(), 'vpw-http-mcp-'));
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);
        const running = await startVpwMcpHttpServer({
            provider,
            allowLabWrites: true,
            host: '127.0.0.1',
            port: 0,
            httpToken: 'secret-http-tok',
        });
        runningServers.push(running);

        // 1. Health endpoint
        const health = await fetch(`http://127.0.0.1:${running.port}/health`);
        expect(health.status).toBe(200);
        const healthJson = (await health.json()) as { ok: boolean; transport: string; allowLabWrites: boolean };
        expect(healthJson).toMatchObject({ ok: true, transport: 'streamable-http', allowLabWrites: true });

        // 2. Missing / wrong token rejected with 401
        const unauth = await fetch(running.url, { method: 'POST', body: '{}' });
        expect(unauth.status).toBe(401);

        // 3. Stateless GET returns 405
        const getRes = await fetch(running.url, {
            method: 'GET',
            headers: { Authorization: 'Bearer secret-http-tok' },
        });
        expect(getRes.status).toBe(405);

        // 4. Official MCP StreamableHTTPClientTransport connects and calls tools
        const transport = new StreamableHTTPClientTransport(new URL(running.url), {
            requestInit: {
                headers: { Authorization: 'Bearer secret-http-tok' },
            },
        });
        const client = new Client({ name: 'http-test', version: '1.0.0' }, { capabilities: {} });
        await client.connect(transport);
        try {
            const tools = await client.listTools();
            expect(tools.tools.map(t => t.name)).toContain('vpw_cargo_list_templates');
            expect(tools.tools.map(t => t.name)).toContain('vpw_cargo_create_scheme');

            const tpls = await client.callTool({ name: 'vpw_cargo_list_templates', arguments: {} });
            const text = (tpls.content as Array<{ type: string; text?: string }>)[0]?.text ?? '{}';
            expect((JSON.parse(text) as { count: number }).count).toBeGreaterThanOrEqual(8);

            const evalRes = await client.callTool({
                name: 'vpw_cargo_evaluate',
                arguments: { templateId: 'tpl-sample-dual-wing' },
            });
            const evalText = (evalRes.content as Array<{ type: string; text?: string }>)[0]?.text ?? '{}';
            const evalJson = JSON.parse(evalText) as { evaluation: { validation: { errorCount: number } } };
            expect(evalJson.evaluation.validation.errorCount).toBe(0);
        } finally {
            await client.close();
        }
    });
});
