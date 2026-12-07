import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { GovernanceEngine } from './governance/engine';
import { buildGovernancePolicy } from './governance/guard';
import { discoverLibraryPath } from './provider/discovery';
import { LocalDiskProvider } from './provider/localProvider';
import { RemoteHttpProvider } from './provider/remoteProvider';
import type { VpwDataProvider } from './provider/types';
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
}

function parseCliArgs(argv: string[]): CliOptions {
    const opts: CliOptions = {
        help: false,
        allowGovernance: process.env.VPW_ALLOW_GOVERNANCE === '1' || process.env.VPW_ALLOW_GOVERNANCE === 'true',
        governanceScope: process.env.VPW_GOVERNANCE_SCOPE,
        remoteUrl: process.env.VPW_REMOTE_URL,
        remoteToken: process.env.VPW_REMOTE_TOKEN,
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
        else {
            throw new Error(`未知参数: ${arg}（使用 --help 查看帮助）`);
        }
    }

    return opts;
}

function printHelp(): void {
    console.error(`VPW MCP Server — 整车产品工作台只读数据与受控治理服务

用法:
  vpw-mcp [选项]

数据源选项（默认本地自动发现，无需 VPW 桌面端启动）:
  --library <path>          显式指定资产库目录（覆盖 VPW_LIBRARY_PATH 与自动发现）
  --url <url>               启用远程 HTTP/中继只读模式（覆盖 VPW_REMOTE_URL）
  --token <token>           远程设备 token（覆盖 VPW_REMOTE_TOKEN）

受控治理写保护选项（默认严格只读；仅本地模式允许启用）:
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

    let provider: VpwDataProvider;
    let governance: GovernanceEngine | undefined;

    if (opts.remoteUrl) {
        if (!opts.remoteToken) {
            throw new Error('远程模式指定了 --url，请同时提供 --token 或 VPW_REMOTE_TOKEN');
        }
        if (opts.allowGovernance) {
            throw new Error('安全拒绝：远程 HTTP/中继模式永久严格只读（ADR-0004），不能与 --allow-governance 同时使用。');
        }
        provider = new RemoteHttpProvider({
            baseUrl: opts.remoteUrl,
            token: opts.remoteToken,
        });
        console.error(`[vpw-mcp] 模式=远程只读 url=${opts.remoteUrl}`);
    } else {
        const discovered = discoverLibraryPath({ cliLibraryPath: opts.libraryPath });
        const local = new LocalDiskProvider(discovered.libraryPath);
        provider = local;
        const policy = buildGovernancePolicy({
            allowGovernance: opts.allowGovernance,
            providerMode: 'local',
            scopeRaw: opts.governanceScope,
            maxFilesPerPlan: opts.maxFilesPerPlan,
            maxFilesPerHour: opts.maxFilesPerHour,
        });
        governance = new GovernanceEngine(local, local, policy);
        console.error(
            `[vpw-mcp] 模式=本地(${discovered.source}) library=${discovered.libraryPath} governance=${policy.enabled ? Array.from(policy.allowedTiers).join(',') : 'read-only'}`,
        );
    }

    const server = createVpwMcpServer(provider, governance);
    const transport = new StdioServerTransport();
    await server.connect(transport);
}

main().catch(err => {
    console.error('[vpw-mcp] 启动失败:', err instanceof Error ? err.message : String(err));
    process.exit(1);
});
