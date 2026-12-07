/**
 * VPW MCP 与 Skill 接入配置及「一句话安装提示词」纯函数生成器（供设置页「Agent 接入」复用，零 UI/Tauri 耦合）。
 */

export type McpAccessMode = 'local' | 'remote';
export type McpGovernanceMode = 'read_only' | 'tier1' | 'tier1_tier2';

export interface McpSnippetInput {
    accessMode: McpAccessMode;
    governanceMode: McpGovernanceMode;
    repoPath: string;
    libraryPath: string | null;
    remoteUrl: string | null;
}

export interface McpSetupBundle {
    entryPath: string;
    skillDirPath: string;
    effectiveGovernance: McpGovernanceMode;
    args: string[];
    oneLinePrompt: string;
    jsonConfig: string;
    tomlConfig: string;
    installCommand: string;
    hasPlaceholderRepoPath: boolean;
}

const DEFAULT_REPO_PLACEHOLDER = '<VPW项目路径>';

function joinPosixOrWin(base: string, ...parts: string[]): string {
    const cleaned = base.trim().replace(/[\\/]+$/, '');
    const sep = cleaned.includes('\\') && !cleaned.includes('/') ? '\\' : '/';
    return [cleaned, ...parts].join(sep);
}

export function buildMcpSetupBundle(input: McpSnippetInput): McpSetupBundle {
    const trimmedRepo = input.repoPath.trim().replace(/[\\/]+$/, '');
    const hasPlaceholderRepoPath = trimmedRepo.length === 0;
    const baseRepo = hasPlaceholderRepoPath ? DEFAULT_REPO_PLACEHOLDER : trimmedRepo;

    const entryPath = joinPosixOrWin(baseRepo, 'mcp', 'dist', 'vpw-mcp.mjs');
    const skillDirPath = joinPosixOrWin(baseRepo, 'skills', 'vpw-data');

    // ADR-0004 红线：远程 HTTP/中继模式永久严格只读
    const effectiveGovernance: McpGovernanceMode =
        input.accessMode === 'remote' ? 'read_only' : input.governanceMode;

    const args: string[] = [entryPath];
    if (input.accessMode === 'remote') {
        const url = input.remoteUrl?.trim() || '<你的VPW访问地址>';
        args.push('--url', url, '--token', '<你的设备Token>');
    } else {
        if (effectiveGovernance === 'tier1') {
            args.push('--allow-governance', '--governance-scope', 'tier1');
        } else if (effectiveGovernance === 'tier1_tier2') {
            args.push('--allow-governance', '--governance-scope', 'tier1,tier2');
        }
    }

    const jsonConfig = JSON.stringify(
        {
            mcpServers: {
                vpw: {
                    command: 'node',
                    args,
                },
            },
        },
        null,
        2,
    );

    const tomlArgs = args.map((a) => JSON.stringify(a)).join(', ');
    const tomlConfig = `[mcp_servers.vpw]\ncommand = "node"\nargs = [${tomlArgs}]`;

    const installFlags: string[] = [];
    if (input.accessMode === 'remote') {
        installFlags.push('--url', JSON.stringify(input.remoteUrl?.trim() || '<你的VPW访问地址>'), '--token', '"<你的设备Token>"');
    } else if (effectiveGovernance === 'tier1') {
        installFlags.push('--allow-governance', '--governance-scope', 'tier1');
    } else if (effectiveGovernance === 'tier1_tier2') {
        installFlags.push('--allow-governance', '--governance-scope', 'tier1,tier2');
    }
    const installSuffix = installFlags.length > 0 ? ` -- ${installFlags.join(' ')}` : '';
    const installCommand = `cd ${JSON.stringify(baseRepo)} && npm run mcp:install${installSuffix}`;

    const libraryClause = input.libraryPath?.trim()
        ? `资产库目录为 "${input.libraryPath.trim()}"（未显式传 --library 时也会从本机 VPW 配置自动发现）。`
        : '资产库路径会自动从本机 VPW 配置（app_behavior.json / session.json）发现。';

    const governanceClause = effectiveGovernance === 'read_only'
        ? '权限模式为「严格只读」，不要添加 --allow-governance 参数。'
        : effectiveGovernance === 'tier1'
            ? '权限模式为「本机受控标注（Tier 1）」：启动参数加上 --allow-governance --governance-scope tier1（仅允许改别名/标签/受控属性/词表，且须先 propose 预览并经我确认再 apply）。'
            : '权限模式为「本机受控治理（Tier 1+2）」：启动参数加上 --allow-governance --governance-scope tier1,tier2（含可撤销软退役/恢复，无物理删除，且须先 propose 预览并经我确认再 apply）。';

    const oneLinePrompt = input.accessMode === 'remote'
        ? [
            `请帮我一次性接入「整车产品工作台 VPW」的远程只读 MCP 与配套 Skill：`,
            `1) VPW 项目目录位于 "${baseRepo}"，如果 "${entryPath}" 尚未构建，请先在该目录运行 npm run build:mcp；`,
            `2) 在你当前客户端的 MCP 配置中新增名为 "vpw" 的 stdio server，命令为 node，参数为 ${JSON.stringify(args)}（请把 <你的设备Token> 替换成我在 VPW 配对得到的设备 token；远程模式严格只读，禁止加 --allow-governance）；`,
            `3) 把 "${skillDirPath}" 安装或软链到你的 skills 目录（如 ~/.agents/skills/vpw-data）；`,
            `4) 注册完成后调用一次 vpw_library_overview 验证连接是否正常并汇报库内统计。只需注册这一次，后续重启软件无需再手动启动。`,
        ].join('')
        : [
            `请帮我一次性接入「整车产品工作台 VPW」的本地 MCP 与配套 Skill：`,
            `1) VPW 项目目录位于 "${baseRepo}"，如果 "${entryPath}" 尚未构建，请先在该目录运行 npm run build:mcp；`,
            `2) ${libraryClause}${governanceClause}`,
            `3) 你可以直接在该目录运行 \`npm run mcp:install${installSuffix}\` 自动完成，或手动在当前客户端 MCP 配置中新增名为 "vpw" 的 stdio server（command: "node", args: ${JSON.stringify(args)}），并把 "${skillDirPath}" 软链到 ~/.agents/skills/vpw-data；`,
            `4) 完成后调用一次 vpw_library_overview 验证工具与资产库均可用并向我汇报统计结果。只需注册这一次，后续重启软件或电脑无需再手动启动。`,
        ].join('');

    return {
        entryPath,
        skillDirPath,
        effectiveGovernance,
        args,
        oneLinePrompt,
        jsonConfig,
        tomlConfig,
        installCommand,
        hasPlaceholderRepoPath,
    };
}
