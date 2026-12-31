import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { GovernanceEngine } from './governance/engine';
import type { VpwDataProvider, VpwLabProvider } from './provider/types';
import { createVpwMcpServer } from './server';

const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB（与 mobile.rs 一致）

export interface VpwMcpHttpServerOptions {
    provider: VpwDataProvider & Partial<VpwLabProvider>;
    governance?: GovernanceEngine;
    allowLabWrites: boolean;
    host?: string;
    port?: number;
    httpToken?: string;
    mcpPath?: string;
}

export interface RunningVpwMcpHttpServer {
    server: Server;
    host: string;
    port: number;
    url: string;
    close: () => Promise<void>;
}

function isLoopbackHost(host: string): boolean {
    const h = host.trim().toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function verifyBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
    if (!authHeader) return false;
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match) return false;
    const actual = Buffer.from(match[1].trim(), 'utf8');
    const expected = Buffer.from(expectedToken, 'utf8');
    if (actual.length !== expected.length) return false;
    return timingSafeEqual(actual, expected);
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
    const body = JSON.stringify(payload);
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(body);
}

function readJsonBodyLimited(req: IncomingMessage, maxBytes: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;

        req.on('data', (chunk: Buffer) => {
            if (settled) return;
            total += chunk.length;
            if (total > maxBytes) {
                settled = true;
                reject(new Error('PAYLOAD_TOO_LARGE'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (settled) return;
            settled = true;
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            if (!raw) {
                resolve(undefined);
                return;
            }
            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error('INVALID_JSON'));
            }
        });
        req.on('error', (err) => {
            if (settled) return;
            settled = true;
            reject(err);
        });
    });
}

/**
 * 启动无状态 Streamable HTTP MCP 服务：
 * - GET /health 返回运行态摘要
 * - POST /mcp 每次请求创建独立 McpServer + StreamableHTTPServerTransport（零会话泄漏）
 * - GET/DELETE /mcp 按无状态规范返回 405
 * - 非回环地址必须提供 httpToken，防止裸奔暴露
 */
export async function startVpwMcpHttpServer(
    options: VpwMcpHttpServerOptions,
): Promise<RunningVpwMcpHttpServer> {
    const host = (options.host ?? '127.0.0.1').trim() || '127.0.0.1';
    const port = options.port ?? 17891;
    const mcpPath = options.mcpPath ?? '/mcp';
    const httpToken = options.httpToken?.trim() || undefined;

    if (!isLoopbackHost(host) && !httpToken) {
        throw new Error(
            `安全拒绝：监听非回环地址 "${host}" 时必须指定 --http-token 或 VPW_MCP_HTTP_TOKEN。`,
        );
    }

    const server = createServer((req, res) => {
        void (async () => {
            const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
            const pathname = urlObj.pathname;
            const method = (req.method ?? 'GET').toUpperCase();

            if (pathname === '/health' && method === 'GET') {
                sendJson(res, 200, {
                    ok: true,
                    mode: options.provider.mode,
                    allowLabWrites: options.allowLabWrites,
                    transport: 'streamable-http',
                    mcpPath,
                });
                return;
            }

            if (pathname !== mcpPath) {
                sendJson(res, 404, { error: 'Not Found' });
                return;
            }

            if (httpToken && !verifyBearerToken(req.headers.authorization, httpToken)) {
                sendJson(res, 401, {
                    jsonrpc: '2.0',
                    error: { code: -32001, message: 'Unauthorized: invalid or missing Bearer token' },
                    id: null,
                });
                return;
            }

            if (method === 'GET' || method === 'DELETE') {
                sendJson(res, 405, {
                    jsonrpc: '2.0',
                    error: { code: -32000, message: 'Method not allowed in stateless Streamable HTTP mode.' },
                    id: null,
                });
                return;
            }

            if (method !== 'POST') {
                sendJson(res, 405, { error: 'Method Not Allowed' });
                return;
            }

            let parsedBody: unknown;
            try {
                parsedBody = await readJsonBodyLimited(req, MAX_HTTP_BODY_BYTES);
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (msg === 'PAYLOAD_TOO_LARGE') {
                    sendJson(res, 413, {
                        jsonrpc: '2.0',
                        error: { code: -32000, message: 'Request body exceeds 2 MiB limit.' },
                        id: null,
                    });
                    return;
                }
                sendJson(res, 400, {
                    jsonrpc: '2.0',
                    error: { code: -32700, message: 'Parse error: invalid JSON body.' },
                    id: null,
                });
                return;
            }

            const mcpServer = createVpwMcpServer(options.provider, options.governance, {
                allowLabWrites: options.allowLabWrites,
            });
            const transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: undefined,
                enableJsonResponse: true,
            });

            res.on('close', () => {
                void transport.close().catch(() => undefined);
                void mcpServer.close().catch(() => undefined);
            });

            try {
                await mcpServer.connect(transport);
                await transport.handleRequest(req, res, parsedBody);
            } catch (err) {
                if (!res.headersSent) {
                    sendJson(res, 500, {
                        jsonrpc: '2.0',
                        error: {
                            code: -32603,
                            message: err instanceof Error ? err.message : 'Internal MCP server error',
                        },
                        id: null,
                    });
                }
            }
        })();
    });

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.off('error', reject);
            resolve();
        });
    });

    const addr = server.address();
    if (!addr || typeof addr === 'string') {
        throw new Error('无法解析 HTTP 服务监听端口');
    }
    const displayHost = host.includes(':') ? `[${host}]` : host;
    const url = `http://${displayHost}:${addr.port}${mcpPath}`;

    return {
        server,
        host,
        port: addr.port,
        url,
        close: () => new Promise<void>((resolve, reject) => {
            server.close(err => (err ? reject(err) : resolve()));
        }),
    };
}
