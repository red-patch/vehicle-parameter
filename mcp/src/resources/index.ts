import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GovernanceEngine } from '../governance/engine';
import type { VpwDataProvider } from '../provider/types';
import { buildLibraryOverviewPayload } from '../tools/overviewAndSearch';

export function registerResources(
    server: McpServer,
    provider: VpwDataProvider,
    governance?: GovernanceEngine,
): void {
    server.registerResource(
        'vpw-overview',
        'vpw://overview',
        {
            title: 'VPW 资产库总览',
            description: '整车产品工作台 VPW 当前资产库规模、受控属性分布与配置摘要（只读 JSON）',
            mimeType: 'application/json',
        },
        async uri => {
            const payload = await buildLibraryOverviewPayload(provider, governance);
            return {
                contents: [
                    {
                        uri: uri.href,
                        mimeType: 'application/json',
                        text: JSON.stringify(payload, null, 2),
                    },
                ],
            };
        },
    );

    server.registerResource(
        'vpw-vocab',
        'vpw://vocab',
        {
            title: 'VPW 受控词表与映射方案',
            description: '受控属性词表（主机厂/电池品牌及别名、车型族群、准入等级）、法规词表、核心字段组与投标字段关联方案',
            mimeType: 'application/json',
        },
        async uri => {
            const [facets, fieldGroups, bidMappings, regulations] = await Promise.all([
                provider.getFacets(),
                provider.getFieldGroups(),
                provider.getBidMappings(),
                provider.listRegulations(),
            ]);
            return {
                contents: [
                    {
                        uri: uri.href,
                        mimeType: 'application/json',
                        text: JSON.stringify(
                            {
                                facetVocab: facets.vocab,
                                regulationVocab: regulations.sidecar.vocab,
                                fieldGroups,
                                bidMappings,
                            },
                            null,
                            2,
                        ),
                    },
                ],
            };
        },
    );
}
