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
    SyncOutlined,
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
    type HighlightSpan,
    type ParseStateItem,
    type RegulationRecord,
    type SearchDocHit,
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
    /** 全文解析状态（按 contentSha256 索引） */
    parseStates?: Record<string, ParseStateItem>;
    /** 全文检索命中结果（按 contentSha256 索引） */
    fulltextHitsBySha?: Record<string, SearchDocHit>;
    /** 正在展开全部命中的文档 sha256 */
    expandingHitSha?: string | null;
    /** 点击单条命中摘要跳转正文阅读器指定页 */
    onOpenHitSnippet?: (record: RegulationRecord, pageNum: number) => void;
    /** 展开某文档的其余全部命中（调用 focusSha256） */
    onExpandDocHits?: (record: RegulationRecord) => void;
    /** 触发单条法规正文解析或重解析 */
    onParseRecord?: (record: RegulationRecord, forceReparse: boolean) => void;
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

/** 用 UTF-16 偏移 `[start, end)` 安全渲染 `<mark>` 摘要片段（零 dangerouslySetInnerHTML） */
function renderHighlightedSnippet(text: string, highlights: HighlightSpan[]): React.ReactNode {
    if (!highlights || highlights.length === 0) return text;
    const parts: React.ReactNode[] = [];
    let cursor = 0;
    highlights.forEach((span, idx) => {
        const s = Math.max(cursor, Math.min(text.length, span.start));
        const e = Math.max(s, Math.min(text.length, span.end));
        if (s > cursor) {
            parts.push(text.slice(cursor, s));
        }
        if (e > s) {
            parts.push(
                <mark
                    key={idx}
                    className="rounded-sm px-0.5 bg-brand-weak text-brand font-medium"
                >
                    {text.slice(s, e)}
                </mark>,
            );
        }
        cursor = e;
    });
    if (cursor < text.length) {
        parts.push(text.slice(cursor));
    }
    return parts;
}

const ParseStatusBadge: React.FC<{
    record: RegulationRecord;
    state?: ParseStateItem;
    onRetry?: () => void;
}> = ({ record, state, onRetry }) => {
    if (!record.fileName || record.fileMissing) {
        return <span className="text-3">—</span>;
    }
    if (record.notDownloaded || state?.status === 'dataless') {
        return (
            <Tooltip title="云端文件或解析缓存尚未下载到本机，下载后即可使用">
                <span>
                    <StatusDot tone="warning">未下载</StatusDot>
                </span>
            </Tooltip>
        );
    }
    if (record.skipOcr && state?.status !== 'parsed') {
        return (
            <Tooltip title="已标记跳过自动正文解析，可在详情中关闭或手动解析">
                <span>
                    <StatusDot tone="neutral">已跳过</StatusDot>
                </span>
            </Tooltip>
        );
    }
    const status = state?.status ?? 'unparsed';
    switch (status) {
        case 'parsed':
            return (
                <Tooltip title={`已完成正文解析（共 ${state?.pageCount ?? 0} 页），支持全文检索`}>
                    <span>
                        <StatusDot tone="success">已解析</StatusDot>
                    </span>
                </Tooltip>
            );
        case 'running':
            return (
                <Tooltip title="正在后台调用百度文档解析…">
                    <span>
                        <StatusDot tone="info">解析中</StatusDot>
                    </span>
                </Tooltip>
            );
        case 'pending':
            return (
                <Tooltip title="已加入后台解析队列，等待处理">
                    <span>
                        <StatusDot tone="info">排队中</StatusDot>
                    </span>
                </Tooltip>
            );
        case 'failed':
            return (
                <Tooltip
                    title={
                        state?.errorMessage
                            ? `解析失败：${state.errorMessage}（点击重试）`
                            : '解析失败（点击重试）'
                    }
                >
                    <button
                        type="button"
                        className="inline-flex items-center bg-transparent border-0 p-0 cursor-pointer"
                        onClick={e => {
                            e.stopPropagation();
                            onRetry?.();
                        }}
                    >
                        <StatusDot tone="danger">失败</StatusDot>
                    </button>
                </Tooltip>
            );
        default:
            return (
                <Tooltip title="尚未解析正文，点击右侧操作或打开详情可立即解析">
                    <span>
                        <StatusDot tone="neutral">待解析</StatusDot>
                    </span>
                </Tooltip>
            );
    }
};

/**
 * 法规列表（设计 Q13：单层表格，不造树；设计 2026-11-22 §2.3 + v4 全文检索集成）。
 *
 * 同身份多版本时主行显示最新版，并在标准号后标注「共 N 版」——版本链细节在详情抽屉里；
 * 全文检索命中时在对应行下方直接展开聚合命中文段（页码 + 章节面包屑 + `<mark>` 高亮）。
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
    parseStates,
    fulltextHitsBySha,
    expandingHitSha,
    onOpenHitSnippet,
    onExpandDocHits,
    onParseRecord,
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

    const expandedHitRowKeys = React.useMemo(() => {
        if (!fulltextHitsBySha) return [];
        const keys: string[] = [];
        for (const rec of records) {
            if (rec.contentSha256 && fulltextHitsBySha[rec.contentSha256]?.snippets?.length) {
                keys.push(regulationRecordKey(rec));
            }
        }
        return keys;
    }, [records, fulltextHitsBySha]);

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
                width: 88,
                responsive: ['lg'],
                sorter: (a, b) => (a.level || '').localeCompare(b.level || '', 'zh-CN'),
                render: (l: string) =>
                    l ? <span className="text-2 whitespace-nowrap">{l}</span> : <span className="text-3">—</span>,
            },
            {
                title: '主题域',
                dataIndex: 'domains',
                width: 190,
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
                width: 96,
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
                title: '正文',
                key: 'parseStatus',
                width: 86,
                responsive: ['lg'],
                render: (_, rec) => {
                    const st = rec.contentSha256 ? parseStates?.[rec.contentSha256] : undefined;
                    return (
                        <ParseStatusBadge
                            record={rec}
                            state={st}
                            onRetry={
                                onParseRecord
                                    ? () => onParseRecord(rec, true)
                                    : undefined
                            }
                        />
                    );
                },
            },
            {
                title: '实施日期',
                dataIndex: 'effectiveAt',
                width: 108,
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
                width: 90,
                responsive: ['xl'],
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
            onOpenFile || onCopyFile || onRevealFile || onVerify || onOpenAuthority || onDelete || onParseRecord,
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
                    const st = rec.contentSha256 ? parseStates?.[rec.contentSha256] : undefined;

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
                    if (onParseRecord) {
                        actions.push({
                            key: 'parse',
                            label: st?.status === 'parsed' ? '重新解析正文' : '解析正文',
                            icon: <SyncOutlined />,
                            disabled: !hasAccessibleFile || st?.status === 'running',
                            disabledReason:
                                st?.status === 'running'
                                    ? '正在解析中'
                                    : fileDisabledReason,
                            onClick: () => onParseRecord(rec, st?.status === 'parsed' || st?.status === 'failed'),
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
        parseStates,
        onOpenFile,
        onCopyFile,
        onRevealFile,
        onVerify,
        onOpenAuthority,
        onDelete,
        onParseRecord,
    ]);

    return (
        <DataTable<RegulationRecord>
            fill={fill}
            rowKey={regulationRecordKey}
            loading={loading}
            columns={columns}
            dataSource={records}
            resetPageKey={resetPageKey}
            expandable={
                expandedHitRowKeys.length > 0
                    ? {
                          expandedRowKeys: expandedHitRowKeys,
                          showExpandColumn: false,
                          expandedRowRender: rec => {
                              const hit = rec.contentSha256
                                  ? fulltextHitsBySha?.[rec.contentSha256]
                                  : undefined;
                              if (!hit || hit.snippets.length === 0) return null;
                              const remaining = Math.max(0, hit.totalHits - hit.snippets.length);
                              const isExpanding = expandingHitSha === rec.contentSha256;
                              return (
                                  <div className="pl-2 pr-2 py-1 space-y-1.5">
                                      {hit.snippets.map((snip, idx) => (
                                          <button
                                              key={`${snip.pageNum}-${idx}`}
                                              type="button"
                                              onClick={e => {
                                                  e.stopPropagation();
                                                  onOpenHitSnippet?.(rec, snip.pageNum);
                                              }}
                                              className="w-full text-left rounded-md border border-default surface-inset hover:bg-surface-hover px-2.5 py-1.5 transition-colors cursor-pointer block"
                                          >
                                              <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                                                  <span className="px-1.5 py-0.2 rounded surface-container border border-default font-mono text-caption text-2 tabular-nums">
                                                      P.{snip.pageNum}
                                                  </span>
                                                  {snip.headings.length > 0 && (
                                                      <span className="text-caption text-3 truncate max-w-[460px]">
                                                          {snip.headings.join(' › ')}
                                                      </span>
                                                  )}
                                              </div>
                                              <div className="text-aux text-2 leading-relaxed break-words">
                                                  {renderHighlightedSnippet(snip.text, snip.highlights)}
                                              </div>
                                          </button>
                                      ))}
                                      {remaining > 0 && onExpandDocHits && (
                                          <div>
                                              <Button
                                                  size="small"
                                                  type="link"
                                                  className="px-0 h-auto text-aux"
                                                  loading={isExpanding}
                                                  onClick={e => {
                                                      e.stopPropagation();
                                                      onExpandDocHits(rec);
                                                  }}
                                              >
                                                  展开其余 {remaining} 处命中（共 {hit.matchedPages.length} 页）
                                              </Button>
                                          </div>
                                      )}
                                  </div>
                              );
                          },
                      }
                    : undefined
            }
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
