import { describe, expect, it } from 'vitest';
import { buildMcpSetupBundle } from '../mcpSetupSnippet';

describe('buildMcpSetupBundle', () => {
    it('builds local read-only config and one-line prompt', () => {
        const res = buildMcpSetupBundle({
            accessMode: 'local',
            governanceMode: 'read_only',
            repoPath: '/Users/ethan/code/vehicle-parameter/',
            libraryPath: '/Users/ethan/车型数据库',
            remoteUrl: null,
        });

        expect(res.hasPlaceholderRepoPath).toBe(false);
        expect(res.entryPath).toBe('/Users/ethan/code/vehicle-parameter/mcp/dist/vpw-mcp.mjs');
        expect(res.skillDirPath).toBe('/Users/ethan/code/vehicle-parameter/skills/vpw-data');
        expect(res.args).toEqual(['/Users/ethan/code/vehicle-parameter/mcp/dist/vpw-mcp.mjs']);
        expect(res.oneLinePrompt).toContain('严格只读');
        expect(res.oneLinePrompt).toContain('vpw_library_overview');
        expect(res.oneLinePrompt).toContain('/Users/ethan/车型数据库');

        const parsed = JSON.parse(res.jsonConfig) as { mcpServers: { vpw: { command: string; args: string[] } } };
        expect(parsed.mcpServers.vpw.command).toBe('node');
        expect(parsed.mcpServers.vpw.args).toEqual(res.args);
        expect(res.tomlConfig).toContain('[mcp_servers.vpw]');
    });

    it('appends governance flags for tier1 and tier1_tier2 in local mode', () => {
        const tier1 = buildMcpSetupBundle({
            accessMode: 'local',
            governanceMode: 'tier1',
            repoPath: '/repo',
            libraryPath: null,
            remoteUrl: null,
        });
        expect(tier1.args).toEqual(['/repo/mcp/dist/vpw-mcp.mjs', '--allow-governance', '--governance-scope', 'tier1']);
        expect(tier1.installCommand).toContain('--allow-governance --governance-scope tier1');

        const tier2 = buildMcpSetupBundle({
            accessMode: 'local',
            governanceMode: 'tier1_tier2',
            repoPath: '/repo',
            libraryPath: null,
            remoteUrl: null,
        });
        expect(tier2.args).toEqual([
            '/repo/mcp/dist/vpw-mcp.mjs',
            '--allow-governance',
            '--governance-scope',
            'tier1,tier2',
        ]);
        expect(tier2.oneLinePrompt).toContain('Tier 1+2');
    });

    it('forces read-only in remote mode even when tier1_tier2 is selected (ADR-0004)', () => {
        const res = buildMcpSetupBundle({
            accessMode: 'remote',
            governanceMode: 'tier1_tier2',
            repoPath: '',
            libraryPath: null,
            remoteUrl: 'https://vpw.example.com/c/abc',
        });

        expect(res.hasPlaceholderRepoPath).toBe(true);
        expect(res.effectiveGovernance).toBe('read_only');
        expect(res.args).not.toContain('--allow-governance');
        expect(res.args).toContain('--url');
        expect(res.args).toContain('https://vpw.example.com/c/abc');
        expect(res.oneLinePrompt).toContain('禁止加 --allow-governance');
    });
});
