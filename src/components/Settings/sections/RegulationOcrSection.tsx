import React from 'react';
import { Alert, Button, Input, InputNumber, Modal, Progress, Space, Switch, Typography, message } from 'antd';
import {
    ApiOutlined,
    ClearOutlined,
    DeleteOutlined,
    ExportOutlined,
    QuestionCircleOutlined,
    SaveOutlined,
} from '@ant-design/icons';
import { useVehicleStore } from '../../../store/vehicleStore';
import { useRegulationStore } from '../../../store/regulationStore';
import { formatErrorMessage } from '../../../utils/errorMessage';
import {
    cleanupUnreferencedParsedCache,
    getRegulationOcrConfig,
    saveRegulationOcrConfig,
    testRegulationOcrConnection,
} from '../../../utils/regulationIO';
import {
    formatSize,
    resolveRegulationRoot,
    type OcrConfigPublic,
} from '../../../utils/regulationTypes';
import StatusDot from '../../common/StatusDot';

const { Text } = Typography;

const BAIDU_OCR_CONSOLE_URL = 'https://console.bce.baidu.com/ai/#/ai/ocr/overview/index';
const BAIDU_OCR_DOC_URL = 'https://cloud.baidu.com/doc/OCR/s/fmr1p39gb';

const isTauri = (): boolean =>
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function openExternalLink(url: string): Promise<void> {
    try {
        if (isTauri()) {
            const { openUrl } = await import('@tauri-apps/plugin-opener');
            await openUrl(url);
            return;
        }
    } catch {
        // 回退浏览器打开
    }
    window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * 法规正文解析设置分区（v4 §6.1）。
 *
 * 管理百度文档解析（Unlimited-OCR 2）本机凭据、自动解析队列、大批量确认阈值、
 * 本月免费额度消耗与未引用解析缓存清理。凭据仅存于本机应用配置目录（0600），绝不入 iCloud。
 */
const RegulationOcrSection: React.FC = () => {
    const assetLibraryPath = useVehicleStore(s => s.assetLibraryPath);
    const records = useRegulationStore(s => s.sidecar.records);
    const rootPath = resolveRegulationRoot(assetLibraryPath);

    const [config, setConfig] = React.useState<OcrConfigPublic | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [testing, setTesting] = React.useState(false);
    const [cleaning, setCleaning] = React.useState(false);
    const [testResult, setTestResult] = React.useState<{ ok: boolean; msg: string } | null>(null);

    const [apiKeyInput, setApiKeyInput] = React.useState('');
    const [secretKeyInput, setSecretKeyInput] = React.useState('');
    const [thresholdInput, setThresholdInput] = React.useState<number>(200);

    const loadConfig = React.useCallback(async () => {
        if (!isTauri()) return;
        setLoading(true);
        try {
            const cfg = await getRegulationOcrConfig();
            setConfig(cfg);
            setThresholdInput(cfg.batchConfirmPageThreshold);
        } catch (e) {
            message.error(formatErrorMessage('读取法规解析配置失败', e));
        } finally {
            setLoading(false);
        }
    }, []);

    React.useEffect(() => {
        void loadConfig();
    }, [loadConfig]);

    if (!isTauri()) {
        return (
            <div className="rounded-lg border border-default surface-inset px-4 py-3 text-aux text-3">
                法规正文解析配置仅桌面端可用。
            </div>
        );
    }

    const configured = Boolean(config?.hasApiKey && config?.hasSecretKey);
    const quotaPercent = config && config.monthlyQuota > 0
        ? Math.min(100, Math.round((config.monthlyUsedPages / config.monthlyQuota) * 100))
        : 0;
    const quotaNearLimit = Boolean(config && config.monthlyUsedPages >= Math.round(config.monthlyQuota * 0.9));

    const handleSaveCredentials = async () => {
        const ak = apiKeyInput.trim();
        const sk = secretKeyInput.trim();
        if (!ak && !sk) {
            message.info('请输入需要更新的 API Key 或 Secret Key');
            return;
        }
        setSaving(true);
        setTestResult(null);
        try {
            const next = await saveRegulationOcrConfig({
                ...(ak ? { apiKey: ak } : {}),
                ...(sk ? { secretKey: sk } : {}),
            });
            setConfig(next);
            setApiKeyInput('');
            setSecretKeyInput('');
            message.success('已保存百度文档解析凭据（仅保存在本机）');
        } catch (e) {
            message.error(formatErrorMessage('保存凭据失败', e));
        } finally {
            setSaving(false);
        }
    };

    const handleTestConnection = async () => {
        setTesting(true);
        setTestResult(null);
        try {
            const res = await testRegulationOcrConnection(
                apiKeyInput.trim() || null,
                secretKeyInput.trim() || null,
            );
            setTestResult({ ok: res.ok, msg: res.message });
        } catch (e) {
            setTestResult({ ok: false, msg: formatErrorMessage('连通性测试失败', e) });
        } finally {
            setTesting(false);
        }
    };

    const handleClearCredentials = () => {
        Modal.confirm({
            title: '清空本机百度文档解析凭据？',
            content: '清空后将暂停自动解析新入库法规，已生成的正文解析缓存不受影响。',
            okText: '确认清空',
            okButtonProps: { danger: true },
            cancelText: '取消',
            onOk: async () => {
                setSaving(true);
                setTestResult(null);
                try {
                    const next = await saveRegulationOcrConfig({ clearCredentials: true });
                    setConfig(next);
                    setApiKeyInput('');
                    setSecretKeyInput('');
                    message.success('已清空本机凭据');
                } catch (e) {
                    message.error(formatErrorMessage('清空凭据失败', e));
                } finally {
                    setSaving(false);
                }
            },
        });
    };

    const handleToggleAutoQueue = async (checked: boolean) => {
        setSaving(true);
        try {
            const next = await saveRegulationOcrConfig({ autoQueueEnabled: checked });
            setConfig(next);
            message.success(checked ? '已开启自动后台解析' : '已关闭自动后台解析');
        } catch (e) {
            message.error(formatErrorMessage('更新自动解析开关失败', e));
        } finally {
            setSaving(false);
        }
    };

    const handleSaveThreshold = async () => {
        if (!config || thresholdInput === config.batchConfirmPageThreshold) return;
        const clamped = Math.max(10, Math.min(2000, Math.round(thresholdInput || 200)));
        setThresholdInput(clamped);
        setSaving(true);
        try {
            const next = await saveRegulationOcrConfig({ batchConfirmPageThreshold: clamped });
            setConfig(next);
            message.success(`已将批量解析确认阈值设为 ${clamped} 页`);
        } catch (e) {
            message.error(formatErrorMessage('保存阈值失败', e));
        } finally {
            setSaving(false);
        }
    };

    const handleCleanupCache = async () => {
        if (!rootPath) {
            message.info('请先在「路径与位置」中设置资产库目录');
            return;
        }
        setCleaning(true);
        try {
            const activeSha256s = Array.from(
                new Set(
                    records
                        .map(r => r.contentSha256)
                        .filter((v): v is string => Boolean(v && v.trim())),
                ),
            );
            const res = await cleanupUnreferencedParsedCache(rootPath, activeSha256s);
            if (res.removedFiles === 0) {
                message.info('没有发现未引用的孤立解析缓存');
            } else {
                message.success(`已清理 ${res.removedFiles} 个未引用解析缓存，释放 ${formatSize(res.freedBytes)}`);
            }
        } catch (e) {
            message.error(formatErrorMessage('清理缓存失败', e));
        } finally {
            setCleaning(false);
        }
    };

    return (
        <div className="space-y-4">
            {/* 凭据配置 */}
            <section className="rounded-lg border border-default surface-container p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="text-body font-medium text-1">
                                百度文档解析（Unlimited-OCR 2）
                            </span>
                            {configured ? (
                                <StatusDot tone="success">
                                    <span className="text-aux">已配置</span>
                                </StatusDot>
                            ) : (
                                <StatusDot tone="warning">
                                    <span className="text-aux text-warning-text">未配置</span>
                                </StatusDot>
                            )}
                        </div>
                        <div className="text-aux text-3 mt-0.5">
                            同时覆盖文本层与扫描件 PDF，输出结构化 Markdown（含页码、章节与跨页表格），免费额度 2000 页/月。
                        </div>
                    </div>
                </div>

                {/* 申请指引与直达入口 */}
                <div className="rounded-md border border-default surface-inset px-3 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-aux font-medium text-1">
                            <QuestionCircleOutlined className="text-3" />
                            如何申请 API Key 与 Secret Key
                        </span>
                        <Space size={4} wrap>
                            <Button
                                type="link"
                                size="small"
                                icon={<ExportOutlined />}
                                className="px-1.5 h-auto text-aux"
                                onClick={() => void openExternalLink(BAIDU_OCR_CONSOLE_URL)}
                            >
                                百度文字识别控制台
                            </Button>
                            <Button
                                type="link"
                                size="small"
                                icon={<ExportOutlined />}
                                className="px-1.5 h-auto text-aux"
                                onClick={() => void openExternalLink(BAIDU_OCR_DOC_URL)}
                            >
                                文档解析说明
                            </Button>
                        </Space>
                    </div>
                    <ol className="list-decimal pl-4 m-0 space-y-0.5 text-caption text-2">
                        <li>打开上方「百度文字识别控制台」，登录百度智能云并完成实名认证（新用户自动下发 2000 页/月免费额度）。</li>
                        <li>在左侧导航进入「应用列表」，点击「创建应用」，接口列表勾选「文字识别 / 文档解析」相关能力。</li>
                        <li>创建完成后在应用列表中复制该应用的 API Key 和 Secret Key，粘贴到下方并点击「测试连通性」。</li>
                    </ol>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                    <div className="space-y-1">
                        <label className="block text-aux font-medium text-2">API Key</label>
                        <Input.Password
                            value={apiKeyInput}
                            onChange={e => setApiKeyInput(e.target.value)}
                            disabled={loading || saving}
                            placeholder={
                                config?.hasApiKey
                                    ? `已保存（${config.apiKeyMasked ?? '****'}），留空则保持不变`
                                    : '请输入百度智能云应用 API Key'
                            }
                            autoComplete="off"
                        />
                    </div>
                    <div className="space-y-1">
                        <label className="block text-aux font-medium text-2">Secret Key</label>
                        <Input.Password
                            value={secretKeyInput}
                            onChange={e => setSecretKeyInput(e.target.value)}
                            disabled={loading || saving}
                            placeholder={
                                config?.hasSecretKey
                                    ? `已保存（${config.secretKeyMasked ?? '****'}），留空则保持不变`
                                    : '请输入百度智能云应用 Secret Key'
                            }
                            autoComplete="off"
                        />
                    </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                    <Space size={8} wrap>
                        <Button
                            type="primary"
                            size="small"
                            icon={<SaveOutlined />}
                            loading={saving}
                            disabled={!apiKeyInput.trim() && !secretKeyInput.trim()}
                            onClick={() => void handleSaveCredentials()}
                        >
                            保存凭据
                        </Button>
                        <Button
                            size="small"
                            icon={<ApiOutlined />}
                            loading={testing}
                            disabled={!configured && (!apiKeyInput.trim() || !secretKeyInput.trim())}
                            onClick={() => void handleTestConnection()}
                        >
                            测试连通性
                        </Button>
                    </Space>

                    {(config?.hasApiKey || config?.hasSecretKey) && (
                        <Button
                            size="small"
                            danger
                            type="text"
                            icon={<ClearOutlined />}
                            disabled={saving}
                            onClick={handleClearCredentials}
                        >
                            清空凭据
                        </Button>
                    )}
                </div>

                {testResult && (
                    <Alert
                        type={testResult.ok ? 'success' : 'error'}
                        showIcon
                        closable
                        onClose={() => setTestResult(null)}
                        message={testResult.msg}
                    />
                )}

                <div className="text-caption text-3">
                    凭据仅以受限权限（0600）保存在本机应用配置目录，绝不写入法规索引或同步到 iCloud。
                </div>
            </section>

            {/* 策略与本月额度 */}
            <section className="rounded-lg border border-default surface-container p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-body font-medium text-1">新入库法规自动后台解析</div>
                        <div className="text-aux text-3 mt-0.5">
                            配置凭据后默认开启；导入或扫描到未解析 PDF 时自动排队解析，单条法规可在详情中勾选「跳过解析」。
                        </div>
                    </div>
                    <Switch
                        checked={config?.autoQueueEnabled ?? true}
                        loading={saving}
                        disabled={loading}
                        onChange={checked => void handleToggleAutoQueue(checked)}
                    />
                </div>

                <div className="border-t border-default pt-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-body font-medium text-1">单次批量解析确认阈值（页）</div>
                        <div className="text-aux text-3 mt-0.5">
                            单次预计解析页数超过阈值，或本月累计将超过 1800 页时，会先弹窗确认再提交。
                        </div>
                    </div>
                    <Space size={6} className="shrink-0">
                        <InputNumber
                            size="small"
                            min={10}
                            max={2000}
                            step={50}
                            value={thresholdInput}
                            disabled={loading || saving}
                            onChange={val => setThresholdInput(typeof val === 'number' ? val : 200)}
                            onBlur={() => void handleSaveThreshold()}
                            onPressEnter={() => void handleSaveThreshold()}
                            className="w-24"
                        />
                    </Space>
                </div>

                <div className="border-t border-default pt-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-aux">
                        <span className="font-medium text-1">
                            本月额度消耗
                        </span>
                        <Text className="tabular-nums text-aux text-2">
                            {config?.monthlyUsedPages ?? 0} / {config?.monthlyQuota ?? 2000} 页
                        </Text>
                    </div>
                    <Progress
                        percent={quotaPercent}
                        showInfo={false}
                        size="small"
                        status={quotaNearLimit ? 'exception' : 'normal'}
                    />
                    <div className="text-caption text-3">
                        按已提交的百度解析任务 ID 去重统计，用于保护免费额度；实际计费以百度智能云控制台为准。
                    </div>
                </div>
            </section>

            {/* 缓存维护 */}
            <section className="rounded-lg border border-default surface-container p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="text-body font-medium text-1">清理未引用的解析缓存</div>
                    <div className="text-aux text-3 mt-0.5">
                        删除法规目录 <span className="font-mono">_parsed/</span> 下不再被任何法规记录引用的旧版 JSON 缓存与本地索引条目。
                    </div>
                </div>
                <Button
                    size="small"
                    icon={<DeleteOutlined />}
                    loading={cleaning}
                    disabled={!rootPath}
                    onClick={() => void handleCleanupCache()}
                >
                    清理缓存
                </Button>
            </section>
        </div>
    );
};

export default RegulationOcrSection;
