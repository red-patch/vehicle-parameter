import React, { useEffect, useMemo, useState } from 'react';
import { Button, Collapse, Input, Segmented, Typography, message } from 'antd';
import {
    CheckOutlined,
    CopyOutlined,
    FolderOpenOutlined,
    SafetyCertificateOutlined,
} from '@ant-design/icons';
import { isTauriEnv, useMobileStatus } from '../../../hooks/useMobileStatus';
import { useAdasScenarioStore } from '../../../store/adasScenarioStore';
import { useSettingsStore } from '../../../store/settingsStore';
import { useVehicleStore } from '../../../store/vehicleStore';
import { formatErrorMessage } from '../../../utils/errorMessage';
import { openLibraryPathSettings } from '../../../utils/libraryPathPrompt';
import {
    buildMcpSetupBundle,
    type McpAccessMode,
    type McpGovernanceMode,
} from '../../../utils/mcpSetupSnippet';
import { copyPlainText, resolveMobileAccessInfo } from '../../../utils/mobileAccessInfo';
import StatusDot, { type StatusTone } from '../../common/StatusDot';

const { Text, Title } = Typography;

type CopyTarget = 'prompt' | 'json' | 'toml' | 'cli';

const MODE_BADGE: Record<string, { tone: StatusTone; text: string }> = {
    'local:read_only': { tone: 'success', text: '本机只读（推荐）' },
    'local:tier1': { tone: 'info', text: '本机受控标注 · Tier 1' },
    'local:tier1_tier2': { tone: 'warning', text: '本机受控治理 · Tier 1+2' },
    'remote:read_only': { tone: 'info', text: '远程只读' },
};

/**
 * Agent 接入设置区（MCP + Skill 一句话安装提示词）：
 * 只需一次性注册进 Claude Code / Codex / Antigravity / Cursor / Alma，
 * 后续重启电脑或 VPW 都由客户端按 stdio 自动拉起，无需手动启动服务。
 */
const AgentSection: React.FC = () => {
    const assetLibraryPath = useVehicleStore((s) => s.assetLibraryPath);
    const mcpRepoPath = useSettingsStore((s) => s.mcpRepoPath);
    const setMcpRepoPath = useSettingsStore((s) => s.setMcpRepoPath);
    const textModel = useAdasScenarioStore((s) => s.textModel);
    const imageModel = useAdasScenarioStore((s) => s.imageModel);
    const setTextModel = useAdasScenarioStore((s) => s.setTextModel);
    const setImageModel = useAdasScenarioStore((s) => s.setImageModel);
    const { status } = useMobileStatus(assetLibraryPath);

    const [accessMode, setAccessMode] = useState<McpAccessMode>('local');
    const [governanceMode, setGovernanceMode] = useState<McpGovernanceMode>('read_only');
    const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);

    const mobileAccess = useMemo(() => resolveMobileAccessInfo(status), [status]);
    const bundle = useMemo(
        () =>
            buildMcpSetupBundle({
                accessMode,
                governanceMode,
                repoPath: mcpRepoPath,
                libraryPath: assetLibraryPath,
                remoteUrl: mobileAccess.mobileUrl,
            }),
        [accessMode, governanceMode, mcpRepoPath, assetLibraryPath, mobileAccess.mobileUrl],
    );

    useEffect(() => {
        if (!copiedTarget) return;
        const timer = window.setTimeout(() => setCopiedTarget(null), 1800);
        return () => window.clearTimeout(timer);
    }, [copiedTarget]);

    const handleCopy = async (target: CopyTarget, text: string, label: string) => {
        const ok = await copyPlainText(text);
        if (ok) {
            setCopiedTarget(target);
            message.success(`已复制${label}`);
        } else {
            message.error('复制失败，请手动选中文本复制');
        }
    };

    const pickRepoDir = async () => {
        if (!isTauriEnv()) return;
        try {
            const { open } = await import('@tauri-apps/plugin-dialog');
            const picked = await open({ directory: true, multiple: false, title: '选择 VPW 项目仓库目录' });
            if (picked && typeof picked === 'string') {
                setMcpRepoPath(picked);
            }
        } catch (e) {
            message.error(formatErrorMessage('选择目录失败', e));
        }
    };

    const badge = MODE_BADGE[`${accessMode}:${bundle.effectiveGovernance}`] ?? MODE_BADGE['local:read_only'];

    return (
        <div className="space-y-4">
            {/* Hero 卡片：一句话安装提示词 */}
            <section
                aria-label="一句话给其他 Agent 安装"
                className="rounded-lg border border-default surface-container p-4 space-y-3"
            >
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <Title level={5} className="!m-0">一句话给其他 Agent 安装</Title>
                    <StatusDot tone={badge.tone}>
                        <span className="text-aux">{badge.text}</span>
                    </StatusDot>
                </div>

                <Text type="secondary" className="block text-caption">
                    只需在目标 Agent 注册这一次；之后重启电脑、重启 VPW 或重开 Agent，都会按需自动拉起并直接读取本地资产库，无需手动启动服务。
                </Text>

                <div className="rounded-md border border-default surface-inset p-3 text-caption text-1 leading-relaxed whitespace-pre-wrap break-all select-all">
                    {bundle.oneLinePrompt}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-caption text-3">
                        {bundle.hasPlaceholderRepoPath
                            ? '提示：在下方填入 VPW 项目路径后，提示词会自动替换为绝对路径。'
                            : '把这段话直接发给 Claude Code / Codex / Antigravity / Cursor / Alma 即可完成接入。'}
                    </span>
                    <Button
                        type="primary"
                        icon={copiedTarget === 'prompt' ? <CheckOutlined /> : <CopyOutlined />}
                        onClick={() => void handleCopy('prompt', bundle.oneLinePrompt, '一句话安装提示词')}
                    >
                        {copiedTarget === 'prompt' ? '已复制提示词' : '复制一句话安装提示词'}
                    </Button>
                </div>
            </section>

            {/* 接入选项卡片 */}
            <section
                aria-label="接入选项"
                className="rounded-lg border border-default surface-container p-4 space-y-3"
            >
                <Title level={5} className="!m-0">接入选项</Title>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-body text-1 font-medium shrink-0">接入方式</span>
                    <Segmented
                        value={accessMode}
                        onChange={(v) => setAccessMode(v as McpAccessMode)}
                        options={[
                            { label: '本机直读（推荐）', value: 'local' },
                            { label: '远程只读', value: 'remote' },
                        ]}
                    />
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-body text-1 font-medium shrink-0">权限范围</span>
                    {accessMode === 'remote' ? (
                        <span className="text-caption text-2">
                            远程模式依据 ADR-0004 强制严格只读（禁止写入）
                        </span>
                    ) : (
                        <Segmented
                            value={governanceMode}
                            onChange={(v) => setGovernanceMode(v as McpGovernanceMode)}
                            options={[
                                { label: '严格只读', value: 'read_only' },
                                { label: '受控标注 Tier 1', value: 'tier1' },
                                { label: '含软退役 Tier 1+2', value: 'tier1_tier2' },
                            ]}
                        />
                    )}
                </div>

                {accessMode === 'local' && governanceMode !== 'read_only' && (
                    <div className="rounded-md border border-default surface-inset px-3 py-2 flex items-start gap-2 text-caption text-2">
                        <SafetyCertificateOutlined className="text-brand mt-0.5 shrink-0" />
                        <span>
                            已启用 6 道防误删护栏：无物理删除能力；每次写操作须先 propose 干跑预览并经你明确确认才能 apply；单次上限 20 台（软退役上限 10%）；自动写前置快照至 <code className="font-mono">_history/_agent_ops/</code>，支持一键回滚。
                        </span>
                    </div>
                )}

                {accessMode === 'remote' && !mobileAccess.mobileUrl && (
                    <div className="rounded-md border border-default surface-inset px-3 py-2 text-caption text-2">
                        尚未检测到远程访问地址，请先在「手机查看」开启服务并连接中继或填写隧道地址。
                    </div>
                )}

                <div className="space-y-1.5 pt-1 border-t border-default">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-body text-1 font-medium">VPW 项目仓库路径</span>
                        <span className="text-caption text-3">用于定位 mcp/dist/vpw-mcp.mjs 与 skills/vpw-data</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <Input
                            value={mcpRepoPath}
                            onChange={(e) => setMcpRepoPath(e.target.value)}
                            placeholder="例如 /Users/yourname/code/vehicle-parameter"
                        />
                        {isTauriEnv() && (
                            <Button
                                icon={<FolderOpenOutlined />}
                                onClick={() => void pickRepoDir()}
                            >
                                选择目录
                            </Button>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-3 pt-1">
                    <span>
                        当前资产库：
                        {assetLibraryPath
                            ? <span className="font-mono text-2">{assetLibraryPath}</span>
                            : '未设置（本地 Agent 需传入 --library 或先在「路径与位置」设置）'}
                    </span>
                    {!assetLibraryPath && (
                        <Button type="link" size="small" className="!px-0" onClick={openLibraryPathSettings}>
                            去设置路径
                        </Button>
                    )}
                </div>
            </section>

            {/* 折叠高级配置：手动 JSON / TOML / 终端命令 */}
            <Collapse
                size="small"
                items={[
                    {
                        key: 'manual-snippets',
                        label: '手动配置片段（JSON / TOML / 终端一键安装）',
                        children: (
                            <div className="space-y-3">
                                <div className="space-y-1">
                                    <div className="flex items-center justify-between">
                                        <span className="text-caption font-medium text-2">通用 JSON 配置（Claude Code / Cursor / Antigravity / Alma）</span>
                                        <Button
                                            size="small"
                                            icon={copiedTarget === 'json' ? <CheckOutlined /> : <CopyOutlined />}
                                            onClick={() => void handleCopy('json', bundle.jsonConfig, 'JSON 配置')}
                                        >
                                            {copiedTarget === 'json' ? '已复制' : '复制'}
                                        </Button>
                                    </div>
                                    <pre className="m-0 rounded border border-default surface-inset p-2.5 text-caption font-mono overflow-x-auto select-all">
                                        {bundle.jsonConfig}
                                    </pre>
                                </div>

                                <div className="space-y-1">
                                    <div className="flex items-center justify-between">
                                        <span className="text-caption font-medium text-2">Codex TOML 配置（~/.codex/config.toml）</span>
                                        <Button
                                            size="small"
                                            icon={copiedTarget === 'toml' ? <CheckOutlined /> : <CopyOutlined />}
                                            onClick={() => void handleCopy('toml', bundle.tomlConfig, 'TOML 配置')}
                                        >
                                            {copiedTarget === 'toml' ? '已复制' : '复制'}
                                        </Button>
                                    </div>
                                    <pre className="m-0 rounded border border-default surface-inset p-2.5 text-caption font-mono overflow-x-auto select-all">
                                        {bundle.tomlConfig}
                                    </pre>
                                </div>

                                <div className="space-y-1">
                                    <div className="flex items-center justify-between">
                                        <span className="text-caption font-medium text-2">终端一键安装命令</span>
                                        <Button
                                            size="small"
                                            icon={copiedTarget === 'cli' ? <CheckOutlined /> : <CopyOutlined />}
                                            onClick={() => void handleCopy('cli', bundle.installCommand, '安装命令')}
                                        >
                                            {copiedTarget === 'cli' ? '已复制' : '复制'}
                                        </Button>
                                    </div>
                                    <pre className="m-0 rounded border border-default surface-inset p-2.5 text-caption font-mono overflow-x-auto select-all">
                                        {bundle.installCommand}
                                    </pre>
                                </div>
                            </div>
                        ),
                    },
                    {
                        key: 'adas-ai-models',
                        label: '智驾场景 AI 模型配置（可选 · OpenAI 兼容协议）',
                        children: (
                            <div className="space-y-4">
                                <Text type="secondary" className="block text-caption">
                                    仅用于「智驾场景」模块应用内生成 DSL 与工程图美化。API Key 仅保存在本机配置（浏览器预览模式仅存内存），严禁写入场景文件或导出包。
                                </Text>

                                <div className="space-y-2">
                                    <div className="text-caption font-semibold text-1">文本模型（DSL 生成）</div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <Input
                                            size="small"
                                            addonBefore="Base URL"
                                            value={textModel.baseUrl}
                                            onChange={(e) => setTextModel({ baseUrl: e.target.value })}
                                            placeholder="https://api.openai.com/v1"
                                        />
                                        <Input
                                            size="small"
                                            addonBefore="Model"
                                            value={textModel.model}
                                            onChange={(e) => setTextModel({ model: e.target.value })}
                                            placeholder="gpt-4o-mini"
                                        />
                                    </div>
                                    <Input.Password
                                        size="small"
                                        addonBefore="API Key"
                                        value={textModel.apiKey}
                                        onChange={(e) => setTextModel({ apiKey: e.target.value })}
                                        placeholder="sk-..."
                                        autoComplete="off"
                                    />
                                </div>

                                <div className="space-y-2 pt-2 border-t border-default">
                                    <div className="text-caption font-semibold text-1">生图模型（SVG 底图美化 / 文生图）</div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <Input
                                            size="small"
                                            addonBefore="Base URL"
                                            value={imageModel.baseUrl}
                                            onChange={(e) => setImageModel({ baseUrl: e.target.value })}
                                            placeholder="https://api.openai.com/v1"
                                        />
                                        <Input
                                            size="small"
                                            addonBefore="Model"
                                            value={imageModel.model}
                                            onChange={(e) => setImageModel({ model: e.target.value })}
                                            placeholder="gpt-image-1"
                                        />
                                    </div>
                                    <Input.Password
                                        size="small"
                                        addonBefore="API Key"
                                        value={imageModel.apiKey}
                                        onChange={(e) => setImageModel({ apiKey: e.target.value })}
                                        placeholder="sk-..."
                                        autoComplete="off"
                                    />
                                </div>
                            </div>
                        ),
                    },
                ]}
            />
        </div>
    );
};

export default AgentSection;
