import React from 'react';
import { Alert, Button, Checkbox, Modal, Progress, Space, Table, Tag, Tooltip, Typography, message } from 'antd';
import { ExportOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import {
    applyVerifyResult,
    deriveStatus,
    hasVerifyUpdates,
    isGbStandardNo,
    regulationRecordKey,
    type GbVerifyResult,
    type RegulationRecord,
    type SamrStandardItem,
} from '../../utils/regulationTypes';
import { verifyGbStandard } from '../../utils/regulationIO';
import { formatErrorMessage } from '../../utils/errorMessage';
import { compactPagination } from '../common/tablePresets';
import StatusDot, { type StatusTone } from '../common/StatusDot';

const { Text } = Typography;

type VerifyRowState =
    | 'pending'
    | 'running'
    | 'outdated'
    | 'updatable'
    | 'synced'
    | 'not-found'
    | 'error';

interface VerifyRow {
    key: string;
    record: RegulationRecord;
    state: VerifyRowState;
    result?: GbVerifyResult;
    error?: string;
    checked: boolean;
}

interface Props {
    open: boolean;
    /** 本次待核验的记录（组件内部自动筛选国标） */
    records: RegulationRecord[];
    onCancel: () => void;
    /** 人工确认回填：提交已合并权威字段的更新记录列表 */
    onApply: (updatedRecords: RegulationRecord[]) => Promise<void>;
}

const STATE_META: Record<VerifyRowState, { label: string; tone: StatusTone; order: number }> = {
    outdated: { label: '有新版 / 已废止', tone: 'danger', order: 0 },
    updatable: { label: '可补全更新', tone: 'info', order: 1 },
    error: { label: '核验失败', tone: 'warning', order: 2 },
    'not-found': { label: '未命中', tone: 'neutral', order: 3 },
    synced: { label: '已一致', tone: 'success', order: 4 },
    running: { label: '核验中…', tone: 'info', order: 5 },
    pending: { label: '等待核验', tone: 'neutral', order: 6 },
};

const classifyVerifyResult = (
    rec: RegulationRecord,
    res: GbVerifyResult,
): { state: VerifyRowState; defaultChecked: boolean } => {
    const m = res.matched;
    if (!m) return { state: 'not-found', defaultChecked: false };

    const outdated =
        res.newerVersions.length > 0 ||
        m.status === '废止' ||
        m.status === '已被替代';
    const updatable = hasVerifyUpdates(rec, m);

    if (outdated) return { state: 'outdated', defaultChecked: updatable };
    if (updatable) return { state: 'updatable', defaultChecked: true };
    return { state: 'synced', defaultChecked: false };
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const openExternal = async (url: string) => {
    try {
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(url);
    } catch (e) {
        message.error(formatErrorMessage('打开权威详情页失败', e));
    }
};

/**
 * 国标一键核验与过期体检弹窗（设计 2026-11-22 §2.4）。
 *
 * 串行低速请求全国标准信息公共服务平台（SAMR），展示差异与新版提醒；
 * **所有回填必须人工勾选确认后才落盘**，绝不静默覆盖。
 */
const RegulationVerifyModal: React.FC<Props> = ({ open, records, onCancel, onApply }) => {
    const gbRecords = React.useMemo(
        () => records.filter(r => isGbStandardNo(r.standardNo)),
        [records],
    );
    const skippedCount = records.length - gbRecords.length;

    const [rows, setRows] = React.useState<VerifyRow[]>([]);
    const [running, setRunning] = React.useState(false);
    const [applying, setApplying] = React.useState(false);
    const [doneCount, setDoneCount] = React.useState(0);
    const cancelledRef = React.useRef(false);

    const runVerification = React.useCallback(async (targets: RegulationRecord[]) => {
        cancelledRef.current = false;
        const initial: VerifyRow[] = targets.map(record => ({
            key: regulationRecordKey(record),
            record,
            state: 'pending',
            checked: false,
        }));
        setRows(initial);
        setDoneCount(0);
        if (targets.length === 0) return;

        setRunning(true);
        for (let i = 0; i < targets.length; i++) {
            if (cancelledRef.current) break;
            const rec = targets[i];
            const key = regulationRecordKey(rec);
            setRows(prev => prev.map(r => (r.key === key ? { ...r, state: 'running' } : r)));

            try {
                const res = await verifyGbStandard(rec.standardNo, rec.year);
                if (cancelledRef.current) break;
                const { state, defaultChecked } = classifyVerifyResult(rec, res);
                setRows(prev =>
                    prev.map(r =>
                        r.key === key
                            ? { ...r, state, result: res, checked: defaultChecked, error: undefined }
                            : r,
                    ),
                );
            } catch (e) {
                if (cancelledRef.current) break;
                setRows(prev =>
                    prev.map(r =>
                        r.key === key
                            ? {
                                  ...r,
                                  state: 'error',
                                  error: e instanceof Error ? e.message : String(e),
                                  checked: false,
                              }
                            : r,
                    ),
                );
            }
            setDoneCount(i + 1);
            // 温和限流，尊重 SAMR 站点配额
            if (i < targets.length - 1 && !cancelledRef.current) {
                await sleep(150);
            }
        }
        setRunning(false);
    }, []);

    React.useEffect(() => {
        if (open) {
            void runVerification(gbRecords);
        } else {
            cancelledRef.current = true;
            setRunning(false);
        }
        return () => {
            cancelledRef.current = true;
        };
    }, [open, gbRecords, runVerification]);

    const sortedRows = React.useMemo(
        () => [...rows].sort((a, b) => STATE_META[a.state].order - STATE_META[b.state].order),
        [rows],
    );

    const selectableRows = rows.filter(r => r.result?.matched && hasVerifyUpdates(r.record, r.result.matched));
    const checkedRows = rows.filter(r => r.checked && r.result?.matched);

    const summary = React.useMemo(() => {
        let outdated = 0;
        let updatable = 0;
        let synced = 0;
        let failed = 0;
        for (const r of rows) {
            if (r.state === 'outdated') outdated++;
            else if (r.state === 'updatable') updatable++;
            else if (r.state === 'synced') synced++;
            else if (r.state === 'error' || r.state === 'not-found') failed++;
        }
        return { outdated, updatable, synced, failed };
    }, [rows]);

    const handleApply = async () => {
        const updates: RegulationRecord[] = [];
        for (const r of checkedRows) {
            const matched = r.result?.matched;
            if (!matched) continue;
            updates.push(applyVerifyResult(r.record, matched));
        }
        if (updates.length === 0) {
            message.info('没有需要回填的变更项');
            return;
        }
        setApplying(true);
        try {
            await onApply(updates);
            message.success(`已回填更新 ${updates.length} 条国标记录`);
            onCancel();
        } catch (e) {
            message.error(formatErrorMessage('回填保存失败', e));
        } finally {
            setApplying(false);
        }
    };

    const renderDiffSummary = (rec: RegulationRecord, matched: SamrStandardItem, exactYear: boolean) => {
        const parts: string[] = [];
        const curStatus = deriveStatus(rec);
        if (matched.status && matched.status !== '未知' && matched.status !== curStatus) {
            parts.push(`状态：${curStatus} → ${matched.status}`);
        }
        if (matched.publishedAt && matched.publishedAt !== rec.publishedAt) {
            parts.push(`发布：${rec.publishedAt ?? '空'} → ${matched.publishedAt}`);
        }
        if (matched.effectiveAt && matched.effectiveAt !== rec.effectiveAt) {
            parts.push(`实施：${rec.effectiveAt ?? '空'} → ${matched.effectiveAt}`);
        }
        if (!rec.year && matched.year) {
            parts.push(`年份：空 → ${matched.year}`);
        }
        return (
            <div className="space-y-1">
                {!exactYear && rec.year && (
                    <div className="text-caption text-warning-text">
                        库内年份 {rec.year} 未在官网找到对应正式版，以下为权威推荐版 {matched.fullCode}
                    </div>
                )}
                {parts.length > 0 ? (
                    <div className="text-aux text-1">{parts.join('；')}</div>
                ) : (
                    <div className="text-aux text-3">状态与日期已与权威记录一致</div>
                )}
            </div>
        );
    };

    const columns: ColumnsType<VerifyRow> = [
        {
            title: (
                <Checkbox
                    disabled={running || selectableRows.length === 0}
                    checked={selectableRows.length > 0 && checkedRows.length === selectableRows.length}
                    indeterminate={checkedRows.length > 0 && checkedRows.length < selectableRows.length}
                    onChange={e => {
                        const checked = e.target.checked;
                        setRows(prev =>
                            prev.map(r => {
                                const canCheck = Boolean(
                                    r.result?.matched && hasVerifyUpdates(r.record, r.result.matched),
                                );
                                return canCheck ? { ...r, checked } : r;
                            }),
                        );
                    }}
                />
            ),
            key: 'select',
            width: 44,
            render: (_, r) => {
                const canCheck = Boolean(r.result?.matched && hasVerifyUpdates(r.record, r.result.matched));
                return (
                    <Checkbox
                        disabled={running || !canCheck}
                        checked={r.checked}
                        onChange={e =>
                            setRows(prev =>
                                prev.map(row => (row.key === r.key ? { ...row, checked: e.target.checked } : row)),
                            )
                        }
                    />
                );
            },
        },
        {
            title: '标准号',
            key: 'standardNo',
            width: 185,
            render: (_, r) => (
                <Space size={6}>
                    <Text strong>{r.record.standardNo}</Text>
                    {r.record.year && <span className="cell-sub tabular-nums">{r.record.year}</span>}
                </Space>
            ),
        },
        {
            title: '体检结论',
            key: 'state',
            width: 140,
            render: (_, r) => {
                const meta = STATE_META[r.state];
                return <StatusDot tone={meta.tone}>{meta.label}</StatusDot>;
            },
        },
        {
            title: '权威核验详情与新版预警',
            key: 'detail',
            render: (_, r) => {
                if (r.state === 'pending') return <span className="text-3">排队中…</span>;
                if (r.state === 'running') return <span className="text-3">正在查询全国标准信息公共服务平台…</span>;
                if (r.state === 'error') {
                    return <span className="text-danger">{r.error || '查询失败'}</span>;
                }
                if (r.state === 'not-found' || !r.result?.matched) {
                    return <span className="text-3">未在国标权威平台找到精确匹配的标准号</span>;
                }
                const { matched, newerVersions, exactYearMatch } = r.result;
                return (
                    <div className="space-y-1">
                        {renderDiffSummary(r.record, matched, exactYearMatch)}
                        {newerVersions.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                                <Tag color="orange" style={{ marginInlineEnd: 0 }}>
                                    发现更新版本
                                </Tag>
                                {newerVersions.map(nv => (
                                    <Tooltip key={nv.fullCode} title={`点击在浏览器查看 ${nv.fullCode} 官网详情`}>
                                        <Button
                                            type="link"
                                            size="small"
                                            className="px-1 h-auto"
                                            icon={<ExportOutlined />}
                                            onClick={() => void openExternal(nv.detailUrl)}
                                        >
                                            {nv.fullCode}（{nv.status}
                                            {nv.effectiveAt ? ` · ${nv.effectiveAt}` : ''}）
                                        </Button>
                                    </Tooltip>
                                ))}
                            </div>
                        )}
                    </div>
                );
            },
        },
        {
            title: '官网',
            key: 'link',
            width: 68,
            align: 'center',
            render: (_, r) =>
                r.result?.matched ? (
                    <Tooltip title="在浏览器查看全国标准信息公共服务平台详情">
                        <Button
                            type="text"
                            size="small"
                            icon={<ExportOutlined />}
                            aria-label="打开官网详情"
                            onClick={() => void openExternal(r.result!.matched!.detailUrl)}
                        />
                    </Tooltip>
                ) : (
                    <span className="text-3">—</span>
                ),
        },
    ];

    const percent = gbRecords.length > 0 ? Math.round((doneCount / gbRecords.length) * 100) : 100;

    return (
        <Modal
            open={open}
            title={
                <Space size={8}>
                    <SafetyCertificateOutlined />
                    <span>国标权威核验与过期体检</span>
                </Space>
            }
            width={980}
            onCancel={() => {
                cancelledRef.current = true;
                onCancel();
            }}
            destroyOnHidden
            footer={[
                <Button
                    key="retry"
                    icon={<ReloadOutlined />}
                    disabled={running || gbRecords.length === 0}
                    onClick={() => void runVerification(gbRecords)}
                >
                    重新核验
                </Button>,
                <Button
                    key="cancel"
                    onClick={() => {
                        cancelledRef.current = true;
                        onCancel();
                    }}
                >
                    {running ? '停止并关闭' : '关闭'}
                </Button>,
                <Button
                    key="apply"
                    type="primary"
                    loading={applying}
                    disabled={running || checkedRows.length === 0}
                    onClick={() => void handleApply()}
                >
                    采纳选中的 {checkedRows.length} 条回填
                </Button>,
            ]}
        >
            <div className="space-y-3">
                <Alert
                    type="info"
                    showIcon
                    message="数据源：全国标准信息公共服务平台（仅核验 GB / GB/T / GB/Z 国标）"
                    description={
                        skippedCount > 0
                            ? `本次共选中 ${records.length} 条，其中 ${gbRecords.length} 条国标参与自动核验，${skippedCount} 条非国标（行标/团标/地标/国际）已跳过。发现的新版仅作提示，不自动建档。`
                            : '核验结果仅供核对，勾选后点击「采纳回填」才写入本地记录；发现的新版仅作预警提示，不自动建档。'
                    }
                />

                {gbRecords.length > 0 && (
                    <div className="flex items-center justify-between gap-4 rounded-lg border border-default surface-inset px-3 py-2">
                        <div className="flex-1 min-w-0">
                            <Progress
                                percent={percent}
                                size="small"
                                status={running ? 'active' : 'normal'}
                                format={() => `${doneCount} / ${gbRecords.length}`}
                            />
                        </div>
                        <Space size={12} className="shrink-0 text-aux">
                            {summary.outdated > 0 && (
                                <StatusDot tone="danger">有新版/废止 {summary.outdated}</StatusDot>
                            )}
                            {summary.updatable > 0 && (
                                <StatusDot tone="info">可补全 {summary.updatable}</StatusDot>
                            )}
                            {summary.synced > 0 && (
                                <StatusDot tone="success">已一致 {summary.synced}</StatusDot>
                            )}
                            {summary.failed > 0 && (
                                <StatusDot tone="warning">未命中/失败 {summary.failed}</StatusDot>
                            )}
                        </Space>
                    </div>
                )}

                <Table<VerifyRow>
                    size="small"
                    rowKey="key"
                    columns={columns}
                    dataSource={sortedRows}
                    pagination={compactPagination()}
                    locale={{
                        emptyText: '当前范围内没有可核验的国标记录（GB / GB/T / GB/Z）',
                    }}
                />
            </div>
        </Modal>
    );
};

export default RegulationVerifyModal;
