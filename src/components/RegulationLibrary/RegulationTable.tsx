import React from 'react';
import { Button, Space, Tag, Tooltip, Typography } from 'antd';
import {
    CloudDownloadOutlined,
    CopyOutlined,
    DeleteOutlined,
    ExclamationCircleOutlined,
    ExportOutlined,
    FileExcelOutlined,
    FilePdfOutlined,
    FileSearchOutlined,
    FolderOpenOutlined,
    ImportOutlined,
    LinkOutlined,
    PlusOutlined,
    SafetyCertificateOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import {
    buildVersionChains,
    deriveStatus,
    formatSize,
    isGbStandardNo,
    issueText,
    recordIssue,
    regulationRecordKey,
    STATUS_ORDER,
    type RegulationRecord,
} from '../../utils/regulationTypes';
import { PLATFORM_COPY } from '../../constants/copy';
import StatusDot, { type StatusTone } from '../common/StatusDot';
import DataTable from '../common/DataTable';
import GuideEmpty from '../common/GuideEmpty';
import RowActions, { type RowAction } from '../common/RowActions';
import { NUMERIC_COLUMN } from '../common/tablePresets';

const { Text } = Typography;

interface Props {
    records: RegulationRecord[];
    loading?: boolean;
    onOpen: (record: RegulationRecord) => void;
    onOpenFile?: (record: RegulationRecord) => void;
    onCopyFile?: (record: RegulationRecord) => void;
    onRevealFile?: (record: RegulationRecord) => void;
    onVerify?: (record: RegulationRecord) => void;
    onOpenAuthority?: (record: RegulationRecord) => void;
    onDelete?: (record: RegulationRecord) => void;
    /** 空库引导快捷入口 */
    onImportFiles?: () => void;
    onCreateManual?: () => void;
    /** 勾选批量操作 */
    selectedKeys?: string[];
    onSelectChange?: (keys: string[]) => void;
    /** 是否有激活筛选（用于区分「库里还没有记录」与「没有匹配的记录」） */
    hasFilters?: boolean;
    onResetFilters?: () => void;
    resetPageKey?: string;
    /**
     * 撑满外层剩余高度：表头固定、只有表体滚动（设计 2026-10-23-列表页表头固定 §2）。
     * 需要外层是 flex 纵向容器（ListToolbar 的 `fill` 会提供）。
     */
    fill?: boolean;
}

/**
 * 状态 → 圆点语义档（列表区设计语言 §9：状态 = 圆点 + 文字，不用彩色 Tag 涂满整列）。
 */
const STATUS_TONE: Record<string, StatusTone> = {
    现行: 'success',
    即将实施: 'info',
    草案: 'neutral',
    已被替代: 'warning',
    废止: 'danger',
    未知: 'neutral',
};

/** 健康告警图标（详情抽屉给整句，列表只给图标 + tooltip） */
const IssueIcon: React.FC<{ record: RegulationRecord }> = ({ record }) => {
    const issue = recordIssue(record);
    if (!issue) return null;
    const map = {
        'file-missing': { icon: <ExclamationCircleOutlined />, color: 'var(--danger)' },
        'no-file': { icon: <FileSearchOutlined />, color: 'var(--text-3)' },
        'not-downloaded': { icon: <CloudDownloadOutlined />, color: 'var(--warning)' },
        'no-text-layer': { icon: <FileExcelOutlined />, color: 'var(--text-3)' },
    } as const;
    const { icon, color } = map[issue];
    return (
        <Tooltip title={issueText[issue]}>
            <span style={{ color, marginLeft: 6 }}>{icon}</span>
        </Tooltip>
    );
};

/**
 * 法规列表（设计 Q13：单层表格，不造树；设计 2026-11-22 §2.3：补齐排序、行内快捷操作与多选）。
 *
 * 同身份多版本时主行显示最新版，并在标准号后标注「共 N 版」——版本链细节在详情抽屉里。
 */
const RegulationTable: React.FC<Props> = ({
    records,
    loading,
    onOpen,
    onOpenFile,
    onCopyFile,
    onRevealFile,
    onVerify,
    onOpenAuthority,
    onDelete,
    onImportFiles,
    onCreateManual,
    selectedKeys,
    onSelectChange,
    hasFilters = false,
    onResetFilters,
    resetPageKey,
    fill = false,
}) => {
    const chains = React.useMemo(() => buildVersionChains(records), [records]);
    const statusByKey = React.useMemo(() => {
        const map = new Map<string, string>();
        for (const rec of records) {
            map.set(regulationRecordKey(rec), deriveStatus(rec));
        }
        return map;
    }, [records]);

    const columns: ColumnsType<RegulationRecord> = React.useMemo(() => {
        const cols: ColumnsType<RegulationRecord> = [
            {
                title: '标准号',
                dataIndex: 'standardNo',
                width: 195,
                sorter: (a, b) =>
                    (a.standardNo || '').localeCompare(b.standardNo || '', 'zh-CN', { numeric: true }),
                render: (_, rec) => {
                    const chainLen = chains.get(rec.standardNo)?.length ?? 1;
                    return (
                        <Space size={6}>
                            <Text strong>{rec.standardNo || <Text type="secondary">（无标准号）</Text>}</Text>
                            {rec.year && <span className="cell-sub tabular-nums">{rec.year}</span>}
                            {chainLen > 1 && (
                                <Tooltip title={`同一标准号下有 ${chainLen} 个版本，详情里可看版本链`}>
                                    <span className="cell-sub">共 {chainLen} 版</span>
                                </Tooltip>
                            )}
                            <IssueIcon record={rec} />
                        </Space>
                    );
                },
            },
            {
                title: '名称',
                dataIndex: 'title',
                ellipsis: true,
                render: (t: string) => <Text ellipsis={{ tooltip: t }}>{t || '—'}</Text>,
            },
            {
                title: '层级',
                dataIndex: 'level',
                width: 92,
                responsive: ['lg'],
                sorter: (a, b) => (a.level || '').localeCompare(b.level || '', 'zh-CN'),
                render: (l: string) =>
                    l ? <span className="text-2 whitespace-nowrap">{l}</span> : <span className="text-3">—</span>,
            },
            {
                title: '主题域',
                dataIndex: 'domains',
                width: 210,
                responsive: ['xl'],
                render: (domains: string[]) =>
                    domains?.length
                        ? domains.map(d => (
                              <Tag key={d} style={{ marginBottom: 2 }}>
                                  {d}
                              </Tag>
                          ))
                        : <span className="text-3">—</span>,
            },
            {
                title: '状态',
                key: 'status',
                width: 100,
                sorter: (a, b) => {
                    const sa = statusByKey.get(regulationRecordKey(a)) ?? deriveStatus(a);
                    const sb = statusByKey.get(regulationRecordKey(b)) ?? deriveStatus(b);
                    return (STATUS_ORDER[sa] ?? 9) - (STATUS_ORDER[sb] ?? 9);
                },
                render: (_, rec) => {
                    const s = statusByKey.get(regulationRecordKey(rec)) ?? deriveStatus(rec);
                    return <StatusDot tone={STATUS_TONE[s] ?? 'neutral'}>{s}</StatusDot>;
                },
            },
            {
                title: '实施日期',
                dataIndex: 'effectiveAt',
                width: 112,
                responsive: ['xl'],
                sorter: (a, b) => {
                    const da = a.effectiveAt || a.publishedAt || '';
                    const db = b.effectiveAt || b.publishedAt || '';
                    if (!da && !db) return 0;
                    if (!da) return 1;
                    if (!db) return -1;
                    return da.localeCompare(db);
                },
                render: (d: string | null, rec) =>
                    d ? (
                        <span className="tabular-nums">{d}</span>
                    ) : (
                        <Text type="secondary" className="tabular-nums">
                            {rec.publishedAt ?? '—'}
                        </Text>
                    ),
            },
            {
                title: '文件',
                key: 'file',
                width: 96,
                responsive: ['lg'],
                ...NUMERIC_COLUMN,
                sorter: (a, b) => (a.fileSize ?? -1) - (b.fileSize ?? -1),
                render: (_, rec) => {
                    if (!rec.fileName) return <Text type="secondary">无文件</Text>;
                    return (
                        <Tooltip title={rec.fileName}>
                            <Space size={4}>
                                <LinkOutlined />
                                <Text type="secondary">{formatSize(rec.fileSize)}</Text>
                            </Space>
                        </Tooltip>
                    );
                },
            },
        ];

        const hasRowHandlers = Boolean(
            onOpenFile || onCopyFile || onRevealFile || onVerify || onOpenAuthority || onDelete,
        );
        if (hasRowHandlers) {
            cols.push({
                title: '操作',
                key: 'actions',
                width: 112,
                align: 'right',
                render: (_, rec) => {
                    const hasAccessibleFile = Boolean(rec.fileName && !rec.fileMissing && !rec.notDownloaded);
                    const fileDisabledReason = !rec.fileName
                        ? '该记录未关联 PDF 原件'
                        : rec.fileMissing
                            ? '原文件缺失，无法访问'
                            : rec.notDownloaded
                                ? '文件尚未下载到本机'
                                : undefined;
                    const canVerify = isGbStandardNo(rec.standardNo);

                    const actions: RowAction[] = [];
                    if (onOpenFile) {
                        actions.push({
                            key: 'open',
                            label: '打开原件',
                            icon: <FilePdfOutlined />,
                            disabled: !hasAccessibleFile,
                            disabledReason: fileDisabledReason,
                            onClick: () => onOpenFile(rec),
                        });
                    }
                    if (onCopyFile) {
                        actions.push({
                            key: 'copy',
                            label: '复制 PDF 文件（可直接粘贴到微信/邮件）',
                            icon: <CopyOutlined />,
                            disabled: !hasAccessibleFile,
                            disabledReason: fileDisabledReason,
                            onClick: () => onCopyFile(rec),
                        });
                    }
                    if (onVerify) {
                        actions.push({
                            key: 'verify',
                            label: '核验国标状态',
                            icon: <SafetyCertificateOutlined />,
                            disabled: !canVerify,
                            disabledReason: '仅国标（GB / GB/T / GB/Z）支持自动核验',
                            onClick: () => onVerify(rec),
                        });
                    }
                    if (onRevealFile) {
                        actions.push({
                            key: 'reveal',
                            label: PLATFORM_COPY.revealInFileManager,
                            icon: <FolderOpenOutlined />,
                            disabled: !rec.fileName || rec.fileMissing,
                            disabledReason: !rec.fileName ? '该记录未关联原件' : '原文件缺失',
                            onClick: () => onRevealFile(rec),
                        });
                    }
                    if (onOpenAuthority) {
                        actions.push({
                            key: 'authority',
                            label: '在浏览器权威查询',
                            icon: <ExportOutlined />,
                            onClick: () => onOpenAuthority(rec),
                        });
                    }
                    if (onDelete) {
                        actions.push({
                            key: 'delete',
                            label: '删除记录',
                            icon: <DeleteOutlined />,
                            danger: true,
                            confirm: `确认删除「${rec.standardNo}${rec.year ? `-${rec.year}` : ''}」的法规记录？（不会改动原 PDF 文件）`,
                            onClick: () => onDelete(rec),
                        });
                    }
                    return <RowActions actions={actions} maxVisible={2} />;
                },
            });
        }
        return cols;
    }, [
        chains,
        statusByKey,
        onOpenFile,
        onCopyFile,
        onRevealFile,
        onVerify,
        onOpenAuthority,
        onDelete,
    ]);

    return (
        <DataTable<RegulationRecord>
            fill={fill}
            rowKey={regulationRecordKey}
            loading={loading}
            columns={columns}
            dataSource={records}
            resetPageKey={resetPageKey}
            rowSelection={
                onSelectChange
                    ? {
                          selectedRowKeys: selectedKeys ?? [],
                          onChange: keys => onSelectChange(keys.map(String)),
                          preserveSelectedRowKeys: true,
                      }
                    : undefined
            }
            onRow={rec => ({
                onClick: () => onOpen(rec),
                style: { cursor: 'pointer' },
            })}
            locale={{
                emptyText: hasFilters ? (
                    <GuideEmpty
                        title="没有匹配的法规记录"
                        description="试试调整搜索词或清除筛选条件"
                        action={onResetFilters ? <Button onClick={onResetFilters}>清除筛选</Button> : undefined}
                        className="py-6"
                    />
                ) : (
                    <GuideEmpty
                        title="法规标准库还没有记录"
                        description="将 PDF 文件或文件夹直接拖入此页面，或点击下方按钮导入归档，即可自动识别标准号与版本。"
                        action={
                            <Space size={8}>
                                {onImportFiles && (
                                    <Button icon={<ImportOutlined />} onClick={onImportFiles}>
                                        导入法规文件
                                    </Button>
                                )}
                                {onCreateManual && (
                                    <Button icon={<PlusOutlined />} onClick={onCreateManual}>
                                        新建无文件记录
                                    </Button>
                                )}
                            </Space>
                        }
                        className="py-8"
                    />
                ),
            }}
            rowClassName={rec => {
                const s = statusByKey.get(regulationRecordKey(rec)) ?? deriveStatus(rec);
                return ['已被替代', '废止'].includes(s) ? 'opacity-50' : '';
            }}
            sortDirections={['descend', 'ascend']}
        />
    );
};

export default RegulationTable;
export { STATUS_TONE, STATUS_ORDER };
