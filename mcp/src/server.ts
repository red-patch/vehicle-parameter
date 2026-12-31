import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GovernanceEngine } from './governance/engine';
import type { VpwDataProvider, VpwLabProvider } from './provider/types';
import { registerResources } from './resources/index';
import { registerAdasScenarioTools } from './tools/adasScenarios';
import { registerAnnouncementTools } from './tools/announcements';
import { registerCargoBoxTools } from './tools/cargoBox';
import { registerCompareTools } from './tools/compare';
import { registerGovernanceTools } from './tools/governance';
import { registerOverviewAndSearchTools } from './tools/overviewAndSearch';
import { registerRegulationTools } from './tools/regulations';
import { registerSmartExtractTools } from './tools/smartExtract';
import { registerVehicleTools } from './tools/vehicles';

export interface CreateVpwMcpServerOptions {
    /**
     * 是否启用 B 类设计与仿真方案写入（货箱设计、智驾场景）。
     * 本地模式默认 true；远程模式默认 false（需显式 --allow-lab-writes 开启，遵循 ADR-0007）。
     * 与 A 类主数据受控治理开关 `--allow-governance` 完全独立。
     */
    allowLabWrites?: boolean;
}

export function createVpwMcpServer(
    provider: VpwDataProvider & Partial<VpwLabProvider>,
    governance?: GovernanceEngine,
    options?: CreateVpwMcpServerOptions,
): McpServer {
    const allowLabWrites = options?.allowLabWrites ?? provider.mode === 'local';
    const server = new McpServer(
        {
            name: 'vpw-vehicle-parameter',
            version: '1.1.0',
        },
        {
            capabilities: {
                tools: {},
                resources: {},
            },
        },
    );

    registerOverviewAndSearchTools(server, provider, governance);
    registerVehicleTools(server, provider);
    registerCompareTools(server, provider);
    registerSmartExtractTools(server, provider);
    registerAnnouncementTools(server, provider);
    registerRegulationTools(server, provider);
    registerGovernanceTools(server, provider, governance);
    registerCargoBoxTools(server, provider, { allowLabWrites });
    registerAdasScenarioTools(server, provider, { allowLabWrites });
    registerResources(server, provider, governance);

    return server;
}
