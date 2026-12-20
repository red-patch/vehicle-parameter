import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GovernanceEngine } from './governance/engine';
import type { VpwDataProvider } from './provider/types';
import { registerResources } from './resources/index';
import { registerAdasScenarioTools } from './tools/adasScenarios';
import { registerAnnouncementTools } from './tools/announcements';
import { registerCompareTools } from './tools/compare';
import { registerGovernanceTools } from './tools/governance';
import { registerOverviewAndSearchTools } from './tools/overviewAndSearch';
import { registerRegulationTools } from './tools/regulations';
import { registerSmartExtractTools } from './tools/smartExtract';
import { registerVehicleTools } from './tools/vehicles';

export function createVpwMcpServer(
    provider: VpwDataProvider,
    governance?: GovernanceEngine,
): McpServer {
    const server = new McpServer(
        {
            name: 'vpw-vehicle-parameter',
            version: '1.0.0',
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
    registerAdasScenarioTools(server, provider);
    registerResources(server, provider, governance);

    return server;
}
