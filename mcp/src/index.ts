import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { GovernanceEngine } from './governance/engine';
import { buildGovernancePolicy } from './governance/guard';
import { startVpwMcpHttpServer } from './httpServer';
import { discoverLibraryPath } from './provider/discovery';
import { LocalDiskProvider } from './provider/localProvider';
import { RemoteHttpProvider } from './provider/remoteProvider';
import type { VpwDataProvider, VpwLabProvider } from './provider/types';
import { createVpwMcpServer } from './server';

interface CliOptions {
    help: boolean;
    libraryPath?: string;
    remoteUrl?: string;
    remoteToken?: string;
    allowGovernance: boolean;
    governanceScope?: string;
    maxFilesPerPlan?: number;
    maxFilesPerHour?: number;
    allowLabWrites?: boolean;
    httpMode: boolean;
    httpHost: string;
    httpPort: number;
    httpToken?: string;
}

function parseOptionalBool(raw: string | undefined): boolean | undefined {
    if (raw === undefined) return undefined;
    const normalized = raw.trim().toLowerCase();
    if (normalized === '1' || normalized === 'true' || normalized === 'yes') return true;
    if (normalized === '0' || normalized === 'false' || normalized === 'no') return false;
    return undefined;
}

function parseCliArgs(argv: string[]): CliOptions {
    const opts: CliOptions = {
        help: false,
        allowGovernance: process.env.VPW_ALLOW_GOVERNANCE === '1' || process.env.VPW_ALLOW_GOVERNANCE === 'true',
        governanceScope: process.env.VPW_GOVERNANCE_SCOPE,
        remoteUrl: process.env.VPW_REMOTE_URL,
        remoteToken: process.env.VPW_REMOTE_TOKEN,
        allowLabWrites: parseOptionalBool(process.env.VPW_ALLOW_LAB_WRITES),
        httpMode: false,
        httpHost: process.env.VPW_MCP_HTTP_HOST?.trim() || '127.0.0.1',
        httpPort: process.env.VPW_MCP_HTTP_PORT ? Number(process.env.VPW_MCP_HTTP_PORT) : 17891,
        httpToken: process.env.VPW_MCP_HTTP_TOKEN?.trim() || undefined,
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const next = () => {
            const val = argv[i + 1];
            if (!val || val.startsWith('--')) {
                throw new Error(`参数 ${arg} 缺少取值`);
            }
            i += 1;
            return val;
        };

        if (arg === '--help' || arg === '-h') opts.help = true;
        else if (arg === '--library') opts.libraryPath = next();
        else if (arg === '--url') opts.remoteUrl = next();
        else if (arg === '--token') opts.remoteToken = next();
        else if (arg === '--allow-governance') opts.allowGovernance = true;
        else if (arg === '--governance-scope') opts.governanceScope = next();
        else if (arg === '--max-files-per-plan') opts.maxFilesPerPlan = Number(next());
        else if (arg === '--max-files-per-hour') opts.maxFilesPerHour = Number(next());
        else if (arg === '--allow-lab-writes') opts.allowLabWrites = true;
        else if (arg === '--no-lab-writes') opts.allowLabWrites = false;
        else if (arg === '--http') opts.httpMode = true;
        else if (arg === '--host') opts.httpHost = next();
        else if (arg === '--port') opts.httpPort = Number(next());
        else if (arg === '--http-token') opts.httpToken = next();
        else {
            throw new Error(`未知参数: ${arg}（使用 --help 查看帮助）`);
        }
    }

    return opts;
}

function printHelp(): void {
    console.error(`VPW MCP Server — 整车产品工作台数据、受控治理与参数化设计服务

用法:
  vpw-mcp [选项]

数据源选项（默认本地自动发现，无需 VPW 桌面端启动）:
  --library <path>          显式指定资产库目录（覆盖 VPW_LIBRARY_PATH 与自动发现）
  --url <url>               启用远程 HTTP/中继模式（覆盖 VPW_REMOTE_URL）
  --token <token>           远程设备 token（覆盖 VPW_REMOTE_TOKEN）

B 类设计与仿真方案（货箱设计 / 智驾场景，遵循 ADR-0007）:
  --allow-lab-writes        启用货箱/智驾方案写回（本地默认开启；远程需显式开启且受桌面端开关与乐观锁保护）
  --no-lab-writes           强制关闭货箱/智驾方案写回（纯只读/试算/出图）

Streamable HTTP 远程接入模式（默认 stdio）:
  --http                    以无状态 Streamable HTTP 服务启动（免远程安装仓库）
  --host <host>             监听地址（默认 127.0.0.1；非回环地址必须提供 --http-token）
  --port <port>             监听端口（默认 17891）
  --http-token <token>      HTTP /mcp 端点 Bearer Token（覆盖 VPW_MCP_HTTP_TOKEN）

A 类权威主数据受控治理（默认严格只读；仅本地模式允许启用，ADR-0004）:
  --allow-governance        启用受控旁路治理（propose -> 人类确认 -> apply -> rollback）
  --governance-scope <list> 权限档位：tier1（默认，仅别名/标签/受控属性/词表）或 tier1,tier2（含软退役/恢复）
  --max-files-per-plan <n>  单次提案最多影响车型数（默认 20，硬上限 50）
  --max-files-per-hour <n>  每小时累计最多影响车型数（默认 50，硬上限 100）
  -h, --help                显示帮助
`);
}

async function main(): Promise<void> {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
        printHelp();
        process.exit(0);
    }

    let provider: VpwDataProvider & Partial<VpwLabProvider>;
    let governance: GovernanceEngine | undefined;
    let allowLabWrites: boolean;

    if (opts.remoteUrl) {
        if (!opts.remoteToken) {
            throw new Error('远程模式指定了 --url，请同时提供 --token 或 VPW_REMOTE_TOKEN');
        }
        if (opts.allowGovernance) {
            throw new Error('安全拒绝：远程 HTTP/中继模式 A 类主数据永久严格只读（ADR-0004），不能与 --allow-governance 同时使用。');
        }
        provider = new RemoteHttpProvider({
            baseUrl: opts.remoteUrl,
            token: opts.remoteToken,
        });
        allowLabWrites = opts.allowLabWrites ?? false;
        console.error(`[vpw-mcp] 模式=远程 url=${opts.remoteUrl} labWrites=${allowLabWrites ? 'enabled(ADR-0007)' : 'read-only'}`);
    } else {
        const discovered = discoverLibraryPath({ cliLibraryPath: opts.libraryPath });
        const local = new LocalDiskProvider(discovered.libraryPath);
        provider = local;
        allowLabWrites = opts.allowLabWrites ?? true;
        const policy = buildGovernancePolicy({
            allowGovernance: opts.allowGovernance,
            providerMode: 'local',
            scopeRaw: opts.governanceScope,
            maxFilesPerPlan: opts.maxFilesPerPlan,
            maxFilesPerHour: opts.maxFilesPerHour,
        });
        governance = new GovernanceEngine(local, local, policy);
        console.error(
            `[vpw-mcp] 模式=本地(${discovered.source}) library=${discovered.libraryPath} governance=${policy.enabled ? Array.from(policy.allowedTiers).join(',') : 'read-only'} labWrites=${allowLabWrites ? 'enabled' : 'read-only'}`,
        );
    }

    if (opts.httpMode) {
        const running = await startVpwMcpHttpServer({
            provider,
            governance,
            allowLabWrites,
            host: opts.httpHost,
            port: opts.httpPort,
            httpToken: opts.httpToken,
        });
        console.error(`[vpw-mcp] Streamable HTTP 已启动: ${running.url}（健康检查: /health）`);
        const shutdown = () => {
            void running.close().finally(() => process.exit(0));
        };
        process.on('SIGINT', shutdown);
        process.on('SIGTERM', shutdown);
        return;
    }

    const server = createVpwMcpServer(provider, governance, { allowLabWrites });
    const transport = new StdioServerTransport();
    await server.connect(transport);
}

main().catch(err => {
    console.error('[vpw-mcp] 启动失败:', err instanceof Error ? err.message : String(err));
    process.exit(1);
});
