// @vitest-environment node
import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { RemoteHttpProvider } from '../provider/remoteProvider';

const servers: Server[] = [];

afterEach(async () => {
    while (servers.length > 0) {
        const s = servers.pop()!;
        await new Promise<void>(resolve => s.close(() => resolve()));
    }
});

async function startMockServer(handler: (reqUrl: string, auth: string | undefined, ifNoneMatch: string | undefined) => {
    status: number;
    etag?: string;
    body?: unknown;
}): Promise<string> {
    const server = createServer((req, res) => {
        const result = handler(
            req.url ?? '/',
            req.headers.authorization,
            typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined,
        );
        res.statusCode = result.status;
        if (result.etag) res.setHeader('ETag', result.etag);
        if (result.status === 304) {
            res.end();
            return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(result.body ?? {}));
    });
    servers.push(server);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bad address');
    return `http://127.0.0.1:${addr.port}`;
}

describe('RemoteHttpProvider', () => {
    it('sends Bearer token, caches with ETag 304, and reads /api/bid-mappings', async () => {
        let assetsHitCount = 0;
        const baseUrl = await startMockServer((url, auth, inm) => {
            if (auth !== 'Bearer tok-secret') {
                return { status: 401, body: { error: '未配对或凭证已失效' } };
            }
            if (url === '/api/assets') {
                assetsHitCount += 1;
                if (inm === '"etag-assets-1"') {
                    return { status: 304, etag: '"etag-assets-1"' };
                }
                return {
                    status: 200,
                    etag: '"etag-assets-1"',
                    body: [{ fileName: 'Car1.json', productName: '车1', updatedAt: null, totalParams: 2, filledParams: 2, announceNos: [], vehicleModel: null, hasAdmissionInfo: false, approvalStatus: null }],
                };
            }
            if (url === '/api/bid-mappings') {
                return {
                    status: 200,
                    body: {
                        schemes: [{ id: 's1', name: '远程投标方案', rules: [{ id: 'r1', target: '长', sources: ['外形尺寸长'] }] }],
                    },
                };
            }
            return { status: 404, body: { error: 'Not found' } };
        });

        const provider = new RemoteHttpProvider({ baseUrl, token: 'tok-secret' });
        const first = await provider.listAssets();
        expect(first).toHaveLength(1);
        const second = await provider.listAssets();
        expect(second).toEqual(first);
        expect(assetsHitCount).toBe(2);

        const schemes = await provider.getBidMappings();
        expect(schemes[0].name).toBe('远程投标方案');
    });

    it('surfaces clear 401 and 503 errors', async () => {
        const baseUrl = await startMockServer((url) => {
            if (url === '/api/assets') return { status: 503, body: { error: '服务已暂停' } };
            return { status: 401, body: { error: '凭证失效' } };
        });

        const provider = new RemoteHttpProvider({ baseUrl, token: 'bad' });
        await expect(provider.listAssets()).rejects.toThrow('503');
        await expect(provider.getMeta()).rejects.toThrow('401');
    });
});
