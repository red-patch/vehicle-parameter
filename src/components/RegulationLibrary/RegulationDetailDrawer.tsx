import React from 'react';
import {
    Alert,
    Button,
    Divider,
    Drawer,
    Empty,
    Form,
    Input,
    Modal,
    Select,
    Space,
    Switch,
    Tabs,
    Tag,
    Typography,
    message,
} from 'antd';
import {
    CopyOutlined,
    DeleteOutlined,
    EditOutlined,
    ExportOutlined,
    FilePdfOutlined,
    FolderOpenOutlined,
    LinkOutlined,
    SafetyCertificateOutlined,
    SyncOutlined,
} from '@ant-design/icons';
import { formatErrorMessage } from '../../utils/errorMessage';
import { PLATFORM_COPY } from '../../constants/copy';
import { verifyGbStandard } from '../../utils/regulationIO';
import {
    applyVerifyResult,
    baseNameOf,
    buildVersionChains,
    deriveStatus,
    emptyRecord,
    formatSize,
    isGbStandardNo,
    issueText,
    recordIssue,
    regulationRecordKey,
    sitesForLevel,
    splitStandardNoYear,
    STATUS_VALUES,
    type GbVerifyResult,
    type MatchedPageHit,
    type ParseStateItem,
    type RegulationRecord,
    type RegulationVocab,
    type SiteTemplate,
} from '../../utils/regulationTypes';
import { STATUS_TONE } from './RegulationTable';
import RegulationVerifyCard from './RegulationVerifyCard';
import RegulationMarkdownReader from './RegulationMarkdownReader';
import StatusDot from '../common/StatusDot';

const { Text, Title } = Typography;

interface Props {
    open: boolean;
    /** true = 手工新建无 PDF 的法规记录（设计 Q8） */
    creating?: boolean;
    record: RegulationRecord | null;
    allRecords: RegulationRecord[];
    sites: SiteTemplate[];
    vocab: RegulationVocab;
    /** 法规根目录（用于正文阅读器按页读取） */
    rootPath?: string;
    /** 当前记录的正文解析状态 */
    parseState?: ParseStateItem | null;
    /** 当前搜索词 token 列表（用于正文阅读器文本节点级高亮） */
    searchTokens?: string[];
    /** 当前搜索在该文档的命中页列表（用于跨页上一处/下一处跳转） */
    matchedPages?: MatchedPageHit[];
    /** 打开抽屉时的初始 Tab */
    initialTab?: 'overview' | 'reader';
    /** 打开正文阅读器时的初始定位页码 */
    initialPage?: number | null;
    /** 打开原件（系统默认应用；设计 Q17：无法定位到命中页） */
    onOpenFile: (record: RegulationRecord) => void;
    /** 复制 PDF 文件引用进系统剪贴板 */
    onCopyFile?: (record: RegulationRecord) => void;
    /** 在文件管理器中定位该原件 */
    onRevealFile?: (record: RegulationRecord) => void;
    /** 触发正文解析 / 重解析 */
    onRequestParse?: (record: RegulationRecord, forceReparse: boolean) => void;
    /** 切到版本链里的另一版 */
    onSelectVersion: (record: RegulationRecord) => void;
    /** 保存编辑或新建（previousKey 为编辑前的定位键，改号/改年份时替换旧条目） */
    onSave: (record: RegulationRecord, previousKey?: string) => Promise<void>;
    /** 删除该记录（只删元数据，不动文件） */
    onDelete: (record: RegulationRecord) => Promise<void>;
    onClose: () => void;
}

interface FormValues {
    standardNo: string;
    year: string;
    title: string;
    level: string;
    domains: string[];
    publishedAt: string;
    effectiveAt: string;
    status: string;
    statusOverridden: boolean;
    skipOcr: boolean;
    replacesText: string;
    note: string;
}

const toForm = (r: RegulationRecord): FormValues => ({
    standardNo: r.standardNo,
    year: r.year ?? '',
    title: r.title,
    level: r.level,
    domains: r.domains ?? [],
    publishedAt: r.publishedAt ?? '',
    effectiveAt: r.effectiveAt ?? '',
    status: r.status,
    statusOverridden: r.statusOverridden,
    skipOcr: Boolean(r.skipOcr),
    replacesText: (r.replaces ?? []).join('、'),
    note: r.note ?? '',
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 记录详情、正文阅读与新建抽屉（设计 Q8/Q13/Q17 + 2026-11-22 + v4 §6.5）。
 *
 * 承载：基本信息、快捷文件操作（打开/复制/定位）、单条国标权威核验与人工确认回填、
 * 内嵌白名单消毒 Markdown 正文阅读器（按页加载 + 高亮跳转）、版本链、手工新建与编辑删除。
 */
const RegulationDetailDrawer: React.FC<Props> = ({
    open,
    creating = false,
    record,
    allRecords,
    sites,
    vocab,
    rootPath = '',
    parseState,
    searchTokens = [],
    matchedPages = [],
    initialTab = 'overview',
    initialPage = null,
    onOpenFile,
    onCopyFile,
    onRevealFile,
    onRequestParse,
    onSelectVersion,
    onSave,
    onDelete,
    onClose,
}) => {
    const [form] = Form.useForm<FormValues>();
    const [editing, setEditing] = React.useState(false);
    const [activeTab, setActiveTab] = React.useState<'overview' | 'reader'>('overview');
    const [saving, setSaving] = React.useState(false);
    const [verifying, setVerifying] = React.useState(false);
    const [verifyResult, setVerifyResult] = React.useState<GbVerifyResult | null>(null);
    const [verifyError, setVerifyError] = React.useState<string | null>(null);
    const [applyingVerify, setApplyingVerify] = React.useState(false);

    const activeRecord = React.useMemo(
        () => (creating ? emptyRecord({ level: vocab.levels[0] ?? '国标' }) : record),
        [creating, record, vocab.levels],
    );

    // 打开/切换记录时重置编辑态、核验结果与激活 Tab
    React.useEffect(() => {
        setEditing(creating);
        setVerifyResult(null);
        setVerifyError(null);
        setActiveTab(creating ? 'overview' : initialTab);
    }, [creating, record?.standardNo, record?.year, open, initialTab]);

    React.useEffect(() => {
        if (open && activeRecord) {
            form.setFieldsValue(toForm(activeRecord));
        }
    }, [open, activeRecord, form]);

    const chain = React.useMemo(() => {
        if (!activeRecord || creating) return [];
        const chains = buildVersionChains(allRecords);
        return chains.get(activeRecord.standardNo) ?? [activeRecord];
    }, [activeRecord, creating, allRecords]);

    if (!activeRecord) return null;

    const status = deriveStatus(activeRecord);
    const issue = recordIssue(activeRecord);
    const entries = sitesForLevel(sites, activeRecord.level);
    const canVerify = !creating && isGbStandardNo(activeRecord.standardNo);
    const hasAccessibleFile = Boolean(
        activeRecord.fileName && !activeRecord.fileMissing && !activeRecord.notDownloaded,
    );
    const pageCount = parseState?.pageCount ?? 0;

    const openExternalUrl = async (url: string) => {
        try {
            const { openUrl } = await import('@tauri-apps/plugin-opener');
            await openUrl(url);
        } catch (e) {
            message.error(formatErrorMessage('打开权威站点失败', e));
        }
    };

    const openAuthority = async (site: SiteTemplate) => {
        try {
            const { formatSiteUrl } = await import('../../utils/regulationTypes');
            const url = formatSiteUrl(site.urlTemplate, activeRecord.standardNo);
            await openExternalUrl(url);
        } catch (e) {
            message.error(formatErrorMessage('打开权威站点失败', e));
        }
    };

    const handleVerifySingle = async () => {
        setVerifying(true);
        setVerifyError(null);
        try {
            const res = await verifyGbStandard(activeRecord.standardNo, activeRecord.year);
            setVerifyResult(res);
        } catch (e) {
            setVerifyResult(null);
            setVerifyError(e instanceof Error ? e.message : String(e));
        } finally {
            setVerifying(false);
        }
    };

    const handleApplySingleVerify = async () => {
        const matched = verifyResult?.matched;
        if (!matched) return;
        setApplyingVerify(true);
        try {
            const next = applyVerifyResult(activeRecord, matched);
            await onSave(next, regulationRecordKey(activeRecord));
            message.success('已采纳权威信息并保存');
            setVerifyResult(null);
        } catch (e) {
            message.error(formatErrorMessage('回填保存失败', e));
        } finally {
            setApplyingVerify(false);
        }
    };

    const handleRequestClose = () => {
        if (editing && form.isFieldsTouched()) {
            Modal.confirm({
                title: '放弃未保存的修改？',
                content: creating
                    ? '当前正在新建法规记录，关闭后填写的内容会丢失。'
                    : '当前正在编辑法规记录，关闭后未保存的修改会丢失。',
                okText: '放弃并关闭',
                okType: 'danger',
                cancelText: '继续编辑',
                onOk: () => {
                    setEditing(false);
                    form.setFieldsValue(toForm(activeRecord));
                    onClose();
                },
            });
            return;
        }
        onClose();
    };

    const handleSave = async () => {
        let values: FormValues;
        try {
            values = await form.validateFields();
        } catch {
            return;
        }
        const split = splitStandardNoYear(values.standardNo);
        const next: RegulationRecord = {
            ...activeRecord,
            standardNo: split.standardNo,
            year: values.year.trim() || split.year || null,
            title: values.title.trim(),
            level: values.level,
            domains: values.domains ?? [],
            publishedAt: values.publishedAt.trim() || null,
            effectiveAt: values.effectiveAt.trim() || null,
            status: values.status ?? '',
            statusOverridden: values.statusOverridden,
            skipOcr: Boolean(values.skipOcr),
            replaces: values.replacesText
                .split(/[、,，\s]+/)
                .map(s => s.trim())
                .filter(Boolean),
            note: values.note,
        };

        const prevKey = creating ? undefined : regulationRecordKey(activeRecord);
        const nextKey = regulationRecordKey(next);

        // 身份+版本若改动或新建撞上已有记录 → 必须显式确认（ADR-0002 永不静默覆盖）
        const clash = allRecords.find(r => {
            const k = regulationRecordKey(r);
            return k === nextKey && k !== prevKey;
        });
        if (clash) {
            const ok = await new Promise<boolean>(resolve => {
                Modal.confirm({
                    title: '这会与库里另一条记录重号',
                    content: `「${clash.standardNo} ${clash.year ?? ''}」已存在，继续将把它替换掉。`,
                    okText: '替换',
                    cancelText: '取消',
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                });
            });
            if (!ok) return;
        }

        setSaving(true);
        try {
            await onSave(next, prevKey);
            setEditing(false);
            message.success(creating ? '已新建法规记录' : '已保存');
            if (creating) onClose();
        } catch (e) {
            message.error(formatErrorMessage('保存失败', e));
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        const ok = await new Promise<boolean>(resolve => {
            Modal.confirm({
                title: '删除这条记录？',
                content: '仅删除法规记录，不会改动原 PDF 文件。',
                okText: '删除',
                okButtonProps: { danger: true },
                cancelText: '取消',
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
        if (!ok) return;
        try {
            await onDelete(activeRecord);
            message.success('已删除');
            onClose();
        } catch (e) {
            message.error(formatErrorMessage('删除失败', e));
        }
    };

    const overviewBody = (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Text className="text-body font-medium text-1">
                {activeRecord.title || '（无名称）'}
            </Text>

            {issue && (
                <Alert
                    type={issue === 'file-missing' ? 'error' : 'warning'}
                    showIcon
                    message={issueText[issue]}
                />
            )}

            {/* 快捷动作条：打开 / 复制文件 / 定位文件 / 解析正文 / 国标核验 */}
            <Space wrap size={8}>
                {activeRecord.fileName && !activeRecord.fileMissing && (
                    <Button
                        icon={<FilePdfOutlined />}
                        onClick={() => onOpenFile(activeRecord)}
                        disabled={activeRecord.notDownloaded}
                    >
                        {activeRecord.notDownloaded ? '文件未下载到本机' : '打开原件'}
                    </Button>
                )}
                {onCopyFile && hasAccessibleFile && (
                    <Button
                        icon={<CopyOutlined />}
                        onClick={() => onCopyFile(activeRecord)}
                    >
                        复制文件
                    </Button>
                )}
                {onRevealFile && activeRecord.fileName && !activeRecord.fileMissing && (
                    <Button
                        icon={<FolderOpenOutlined />}
                        onClick={() => onRevealFile(activeRecord)}
                    >
                        {PLATFORM_COPY.revealInFileManager}
                    </Button>
                )}
                {onRequestParse && hasAccessibleFile && parseState?.status !== 'running' && (
                    <Button
                        icon={<SyncOutlined />}
                        onClick={() =>
                            onRequestParse(
                                activeRecord,
                                parseState?.status === 'parsed' || parseState?.status === 'failed',
                            )
                        }
                    >
                        {parseState?.status === 'parsed'
                            ? '重新解析正文'
                            : parseState?.status === 'failed'
                                ? '重试解析正文'
                                : '解析正文'}
                    </Button>
                )}
                {canVerify && (
                    <Button
                        icon={<SafetyCertificateOutlined />}
                        loading={verifying}
                        onClick={() => void handleVerifySingle()}
                    >
                        核验国标状态
                    </Button>
                )}
            </Space>

            {/* 单条国标核验结果对比卡 */}
            <RegulationVerifyCard
                record={activeRecord}
                result={verifyResult}
                error={verifyError}
                applying={applyingVerify}
                onApply={() => void handleApplySingleVerify()}
                onDismissError={() => setVerifyError(null)}
                onDismissResult={() => setVerifyResult(null)}
            />

            <div className="rounded-lg border border-default surface-container divide-y divide-[var(--border-default)] overflow-hidden">
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-aux text-3">层级</span>
                    <div className="flex-1 min-w-0 text-body text-1">
                        {activeRecord.level ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded surface-inset border border-default text-aux text-2">
                                {activeRecord.level}
                            </span>
                        ) : (
                            <span className="text-3">—</span>
                        )}
                    </div>
                </div>
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-aux text-3">主题域</span>
                    <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
                        {activeRecord.domains?.length
                            ? activeRecord.domains.map(d => (
                                  <span
                                      key={d}
                                      className="inline-flex items-center px-2 py-0.5 rounded bg-brand-weak text-brand text-aux"
                                  >
                                      {d}
                                  </span>
                              ))
                            : <span className="text-body text-3">—</span>}
                    </div>
                </div>
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-aux text-3">发布日期</span>
                    <span className="flex-1 min-w-0 text-body text-1 tabular-nums">{activeRecord.publishedAt || '—'}</span>
                </div>
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-aux text-3">实施日期</span>
                    <span className="flex-1 min-w-0 text-body text-1 tabular-nums">{activeRecord.effectiveAt || '—'}</span>
                </div>
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-aux text-3">替代</span>
                    <span className="flex-1 min-w-0 text-body text-1">
                        {activeRecord.replaces?.length ? activeRecord.replaces.join('、') : '—'}
                    </span>
                </div>
                <div className="flex items-start gap-3 px-3.5 py-2.5">
                    <span className="w-16 shrink-0 text-aux text-3">文件</span>
                    <div className="flex-1 min-w-0">
                        {activeRecord.fileName ? (
                            <div className="space-y-0.5">
                                <div className="text-aux text-1 break-all">{baseNameOf(activeRecord.fileName)}</div>
                                <div className="text-caption text-3 tabular-nums">
                                    {formatSize(activeRecord.fileSize)}
                                    {parseState?.status === 'parsed'
                                        ? ` · 已解析正文（${pageCount} 页）`
                                        : activeRecord.skipOcr
                                            ? ' · 已跳过自动解析'
                                            : activeRecord.textLayer === 'none'
                                                ? ' · 扫描件（需百度文档解析后可全文检索）'
                                                : ''}
                                </div>
                            </div>
                        ) : (
                            <span className="text-aux text-3">未关联原件</span>
                        )}
                    </div>
                </div>
                {activeRecord.note && (
                    <div className="flex items-start gap-3 px-3.5 py-2.5">
                        <span className="w-16 shrink-0 text-aux text-3">备注</span>
                        <span className="flex-1 min-w-0 text-body text-2 whitespace-pre-wrap">{activeRecord.note}</span>
                    </div>
                )}
            </div>

            <div>
                <Title level={5} style={{ marginBottom: 6 }}>
                    权威查询
                </Title>
                {entries.length === 0 ? (
                    <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                        该层级暂无已配置的权威站点
                    </Text>
                ) : (
                    <Space wrap>
                        {entries.map(s => (
                            <Button
                                key={s.name}
                                size="small"
                                icon={<ExportOutlined />}
                                onClick={() => void openAuthority(s)}
                            >
                                {s.name}
                            </Button>
                        ))}
                    </Space>
                )}
                <div style={{ marginTop: 4 }}>
                    <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                        在浏览器中打开对应权威站点核对版本与原文；国标也可直接点击上方「核验国标状态」自动查询。
                    </Text>
                </div>
            </div>

            <Divider style={{ margin: '4px 0' }} />

            <div>
                <Title level={5} style={{ marginBottom: 6 }}>
                    版本链（{chain.length}）
                </Title>
                {chain.length <= 1 ? (
                    <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                        该标准号下只有这一版
                    </Text>
                ) : (
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                        {chain.map(v => {
                            const vs = deriveStatus(v);
                            const current = v.year === activeRecord.year;
                            return (
                                <Space key={v.year ?? 'none'} size={8}>
                                    <Tag color={current ? 'blue' : 'default'}>{v.year ?? '无年份'}</Tag>
                                    <StatusDot tone={STATUS_TONE[vs] ?? 'neutral'}>{vs}</StatusDot>
                                    <Text
                                        style={{
                                            fontSize: 'var(--fs-aux)',
                                            cursor: current ? 'default' : 'pointer',
                                            color: current ? undefined : 'var(--brand)',
                                        }}
                                        onClick={() => !current && onSelectVersion(v)}
                                    >
                                        {current ? '当前查看' : '查看此版本'}
                                    </Text>
                                </Space>
                            );
                        })}
                    </Space>
                )}
            </div>

            <Divider style={{ margin: '4px 0' }} />

            <div>
                <Title level={5} style={{ marginBottom: 6 }}>
                    知识卡
                </Title>
                {activeRecord.knowledgeCards?.length ? (
                    <Space direction="vertical" size={2}>
                        {activeRecord.knowledgeCards.map(c => (
                            <Space key={c} size={4}>
                                <LinkOutlined />
                                <Text style={{ fontSize: 'var(--fs-aux)' }}>{baseNameOf(c)}</Text>
                            </Space>
                        ))}
                    </Space>
                ) : (
                    <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={<Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>暂无解读卡</Text>}
                    />
                )}
            </div>
        </Space>
    );

    return (
        <Drawer
            open={open}
            onClose={handleRequestClose}
            width={activeTab === 'reader' && !editing ? 760 : 640}
            title={
                creating ? (
                    <Text strong>新建法规记录（无文件）</Text>
                ) : (
                    <Space size={8} wrap>
                        <Text strong>{activeRecord.standardNo || '（无标准号）'}</Text>
                        {activeRecord.year && <Tag>{activeRecord.year}</Tag>}
                        <StatusDot tone={STATUS_TONE[status] ?? 'neutral'}>{status}</StatusDot>
                    </Space>
                )
            }
            extra={
                editing ? (
                    <Space>
                        <Button
                            size="small"
                            onClick={() => {
                                if (creating) {
                                    handleRequestClose();
                                } else {
                                    setEditing(false);
                                    form.setFieldsValue(toForm(activeRecord));
                                }
                            }}
                        >
                            取消
                        </Button>
                        <Button size="small" type="primary" loading={saving} onClick={() => void handleSave()}>
                            保存
                        </Button>
                    </Space>
                ) : (
                    <Space>
                        {activeTab === 'reader' && hasAccessibleFile && (
                            <Button
                                size="small"
                                icon={<FilePdfOutlined />}
                                onClick={() => onOpenFile(activeRecord)}
                            >
                                打开原件
                            </Button>
                        )}
                        <Button size="small" icon={<EditOutlined />} onClick={() => setEditing(true)}>
                            编辑
                        </Button>
                        <Button size="small" danger icon={<DeleteOutlined />} onClick={() => void handleDelete()}>
                            删除
                        </Button>
                    </Space>
                )
            }
        >
            {editing ? (
                <Form
                    form={form}
                    layout="vertical"
                    size="small"
                    initialValues={toForm(activeRecord)}
                    onValuesChange={(changed: Partial<FormValues>) => {
                        // 选定「已被替代 / 废止」时自动开启锁定状态，防止保存后被日期推导覆盖回去
                        if (changed.status === '已被替代' || changed.status === '废止') {
                            form.setFieldValue('statusOverridden', true);
                        }
                    }}
                >
                    <Form.Item
                        name="standardNo"
                        label="标准号（身份键）"
                        rules={[{ required: true, message: '标准号是身份键，必须填' }]}
                        extra="年份属于版本，不属于标准号；若连写（如 GB 44495-2024）保存时会自动拆开"
                    >
                        <Input placeholder="GB 44495" />
                    </Form.Item>
                    <Space size={12} style={{ width: '100%' }} align="start">
                        <Form.Item name="year" label="版本（年份）" style={{ flex: 1 }}>
                            <Input placeholder="留空表示无年份" />
                        </Form.Item>
                        <Form.Item name="level" label="层级" style={{ flex: 1 }} rules={[{ required: true, message: '请选层级' }]}>
                            <Select options={vocab.levels.map(l => ({ label: l, value: l }))} placeholder="选择层级" />
                        </Form.Item>
                    </Space>
                    <Form.Item name="title" label="名称" rules={[{ required: true, message: '请填名称' }]}>
                        <Input placeholder="标准中文全称" />
                    </Form.Item>
                    <Form.Item name="domains" label="主题域（可多选）">
                        <Select
                            mode="multiple"
                            allowClear
                            placeholder="按主题域横切"
                            options={vocab.domains.map(d => ({ label: d, value: d }))}
                        />
                    </Form.Item>
                    <Space size={12} style={{ width: '100%' }} align="start">
                        <Form.Item
                            name="publishedAt"
                            label="发布日期"
                            style={{ flex: 1 }}
                            rules={[
                                {
                                    validator: (_, v: string) =>
                                        !v || DATE_RE.test(v.trim())
                                            ? Promise.resolve()
                                            : Promise.reject(new Error('格式应为 YYYY-MM-DD')),
                                },
                            ]}
                        >
                            <Input placeholder="2024-08-23" allowClear />
                        </Form.Item>
                        <Form.Item
                            name="effectiveAt"
                            label="实施日期"
                            style={{ flex: 1 }}
                            extra="填了实施日期后，状态会按「今天」自动推导"
                            rules={[
                                {
                                    validator: (_, v: string) =>
                                        !v || DATE_RE.test(v.trim())
                                            ? Promise.resolve()
                                            : Promise.reject(new Error('格式应为 YYYY-MM-DD')),
                                },
                            ]}
                        >
                            <Input placeholder="2026-01-01" allowClear />
                        </Form.Item>
                    </Space>
                    <Form.Item name="status" label="状态">
                        <Select
                            allowClear
                            placeholder="留空表示按日期自动推导"
                            options={STATUS_VALUES.map(s => ({ label: s, value: s }))}
                        />
                    </Form.Item>
                    <Form.Item
                        name="statusOverridden"
                        label="锁定状态（人工覆盖）"
                        valuePropName="checked"
                        extra="选择「已被替代 / 废止」时会自动开启，开启后不再随实施日期覆盖"
                    >
                        <Switch />
                    </Form.Item>
                    <Form.Item
                        name="skipOcr"
                        label="跳过自动正文解析"
                        valuePropName="checked"
                        extra="开启后自动后台队列将跳过该文档（如纯附图、超大非核心附录），仍可随时手动解析"
                    >
                        <Switch />
                    </Form.Item>
                    <Form.Item name="replacesText" label="替代（旧标准号，顿号或空格分隔）">
                        <Input placeholder="GB 1589-2016" />
                    </Form.Item>
                    <Form.Item name="note" label="备注">
                        <Input.TextArea rows={3} placeholder="关键条款摘录、适用车型或待购说明" />
                    </Form.Item>
                </Form>
            ) : (
                <Tabs
                    activeKey={activeTab}
                    onChange={k => setActiveTab(k as 'overview' | 'reader')}
                    items={[
                        {
                            key: 'overview',
                            label: '概览与属性',
                            children: overviewBody,
                        },
                        {
                            key: 'reader',
                            label: pageCount > 0 ? `正文阅读（共 ${pageCount} 页）` : '正文阅读',
                            children: (
                                <RegulationMarkdownReader
                                    rootPath={rootPath}
                                    record={activeRecord}
                                    parseState={parseState}
                                    searchTokens={searchTokens}
                                    matchedPages={matchedPages}
                                    initialPage={initialPage}
                                    onOpenFile={onOpenFile}
                                    onRequestParse={(rec, force) => onRequestParse?.(rec, force)}
                                />
                            ),
                        },
                    ]}
                />
            )}
        </Drawer>
    );
};

export default RegulationDetailDrawer;
