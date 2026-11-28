import React from 'react';
import { Alert, Button, Checkbox, Collapse, Input, Modal, Select, Space, Table, Tooltip, Typography, message } from 'antd';
import { EyeInvisibleOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import {
    findConflicts,
    splitStandardNoYear,
    type ExternalRegulationCandidate,
    type RegulationRecord,
    type RegulationVocab,
    type UnregisteredFile,
} from '../../utils/regulationTypes';
import { PLATFORM_COPY } from '../../constants/copy';
import { compactPagination } from '../common/tablePresets';
import StatusDot from '../common/StatusDot';

const { Text } = Typography;

/** 一行可编辑的登记/归档候选 */
interface Row {
    /** 行唯一键：扫描模式为相对文件名，归档模式为外部绝对路径 */
    rowKey: string;
    displayName: string;
    notDownloaded: boolean;
    file?: UnregisteredFile;
    external?: ExternalRegulationCandidate;
    standardNo: string;
    year: string;
    title: string;
    level: string;
    domains: string[];
    checked: boolean;
    /** 解析失败的进「未识别」折叠区（默认不勾） */
    recognized: boolean;
}

export interface ScanConfirmEntry {
    file: UnregisteredFile;
    overrides: Partial<RegulationRecord>;
}

export interface ArchiveConfirmEntry {
    candidate: ExternalRegulationCandidate;
    overrides: Partial<RegulationRecord>;
}

interface Props {
    open: boolean;
    mode?: 'scan' | 'archive';
    /** 扫描模式：盘上未登记文件 */
    files?: UnregisteredFile[];
    /** 归档模式：外部拖入/选取的 PDF 文件 */
    externalFiles?: ExternalRegulationCandidate[];
    /** 归档目标目录展示（仅 archive 模式提示用） */
    archiveDirLabel?: string;
    vocab: RegulationVocab;
    /** 库里已有记录，用于冲突检测（同一个「身份+版本」不得静默覆盖） */
    existing: RegulationRecord[];
    onCancel: () => void;
    /** 扫描模式确认登记 */
    onConfirm?: (entries: ScanConfirmEntry[]) => Promise<void>;
    /** 归档模式确认复制并登记 */
    onConfirmArchive?: (entries: ArchiveConfirmEntry[], trashOriginals: boolean) => Promise<void>;
    /** 扫描模式忽略盘上非标准文件（不再反复提示未登记） */
    onIgnoreFiles?: (fileNames: string[]) => Promise<void>;
}

const fromScanFile = (file: UnregisteredFile): Row => {
    const p = file.parsed;
    const recognized = !p.unparsedReason && !!p.standardNo;
    return {
        rowKey: file.fileName,
        displayName: file.fileName,
        notDownloaded: file.notDownloaded,
        file,
        standardNo: p.standardNo,
        year: p.year ?? '',
        title: p.title,
        level: p.level,
        domains: [],
        checked: recognized,
        recognized,
    };
};

const fromExternal = (candidate: ExternalRegulationCandidate): Row => {
    const p = candidate.parsed;
    const recognized = !p.unparsedReason && !!p.standardNo;
    return {
        rowKey: candidate.sourcePath,
        displayName: candidate.baseName,
        notDownloaded: candidate.notDownloaded,
        external: candidate,
        standardNo: p.standardNo,
        year: p.year ?? '',
        title: p.title,
        level: p.level,
        domains: [],
        // 主动拖入/选取时，未识别也给展开机会；有标准号的默认勾选
        checked: recognized && !candidate.notDownloaded,
        recognized,
    };
};

/**
 * 统一登记/归档弹窗（设计 2026-11-22 §2.2）。
 *
 * - `scan` 模式：登记目录里新扫描出的未登记文件，支持一键忽略研报/过程文件；
 * - `archive` 模式：拖拽或手动选择外部 PDF → 保留原名归档至 `{资产库}/法规标准/` 并同步登记。
 */
const RegulationImportModal: React.FC<Props> = ({
    open,
    mode = 'scan',
    files = [],
    externalFiles = [],
    archiveDirLabel,
    vocab,
    existing,
    onCancel,
    onConfirm,
    onConfirmArchive,
    onIgnoreFiles,
}) => {
    const [rows, setRows] = React.useState<Row[]>([]);
    const [submitting, setSubmitting] = React.useState(false);
    const [ignoring, setIgnoring] = React.useState(false);
    const [trashOriginals, setTrashOriginals] = React.useState(false);

    React.useEffect(() => {
        if (!open) return;
        setTrashOriginals(false);
        if (mode === 'archive') {
            setRows(externalFiles.map(fromExternal));
        } else {
            setRows(files.map(fromScanFile));
        }
    }, [open, mode, files, externalFiles]);

    const patch = (rowKey: string, p: Partial<Row>) =>
        setRows(prev => prev.map(r => (r.rowKey === rowKey ? { ...r, ...p } : r)));

    const recognized = rows.filter(r => r.recognized);
    const unrecognized = rows.filter(r => !r.recognized);
    const checkedCount = rows.filter(r => r.checked).length;

    const buildOverrides = (r: Row): Partial<RegulationRecord> => {
        const split = splitStandardNoYear(r.standardNo);
        const year = r.year.trim() || split.year || null;
        const marker = r.file?.parsed.marker ?? r.external?.parsed.marker ?? null;
        return {
            standardNo: split.standardNo,
            year,
            title: r.title.trim(),
            level: r.level,
            domains: r.domains,
            status: marker && /征求意见稿|报批稿|送审稿|草案/.test(marker) ? '草案' : '',
        };
    };

    const handleIgnore = async (fileNames: string[]) => {
        if (!onIgnoreFiles || fileNames.length === 0) return;
        setIgnoring(true);
        try {
            await onIgnoreFiles(fileNames);
            const drop = new Set(fileNames);
            setRows(prev => prev.filter(r => !drop.has(r.rowKey)));
            message.success(`已忽略 ${fileNames.length} 个文件，可在「更多 → 管理已忽略文件」恢复`);
        } finally {
            setIgnoring(false);
        }
    };

    const handleConfirm = async () => {
        const picked = rows.filter(r => r.checked);
        if (picked.length === 0) {
            message.warning(mode === 'archive' ? '请先勾选要归档登记的文件' : '请先勾选要登记的文件');
            return;
        }
        const missing = picked.find(r => !r.standardNo.trim());
        if (missing) {
            message.warning(`「${missing.displayName}」缺少标准号——标准号是身份键，必须填`);
            return;
        }
        if (mode === 'archive') {
            const dataless = picked.find(r => r.notDownloaded);
            if (dataless) {
                message.warning(`「${dataless.displayName}」尚未从云端下载到本机，请取消勾选或先下载`);
                return;
            }
        }

        const prepared = picked.map(r => ({ row: r, overrides: buildOverrides(r) }));

        // 冲突检测：同一个「身份+版本」已在库里 → 必须显式确认才覆盖（ADR-0002 永不静默覆盖）
        const conflicts = findConflicts(
            existing,
            prepared.map(e => ({ standardNo: e.overrides.standardNo ?? '', year: e.overrides.year ?? null })),
        );
        if (conflicts.length > 0) {
            const ok = await new Promise<boolean>(resolve => {
                Modal.confirm({
                    title: `有 ${conflicts.length} 条将替换库里已有的记录`,
                    content: (
                        <Space direction="vertical" size={2}>
                            <Text style={{ fontSize: 'var(--fs-aux)' }}>
                                同一个「标准号 + 年份」在库里已存在，继续操作将替换原有记录：
                            </Text>
                            {conflicts.slice(0, 8).map(c => (
                                <Text key={`${c.standardNo}-${c.year}`} style={{ fontSize: 'var(--fs-aux)' }}>
                                    · {c.standardNo} {c.year ?? ''}
                                </Text>
                            ))}
                            {conflicts.length > 8 && (
                                <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                                    …另有 {conflicts.length - 8} 条
                                </Text>
                            )}
                        </Space>
                    ),
                    okText: '替换',
                    cancelText: '取消',
                    onOk: () => resolve(true),
                    onCancel: () => resolve(false),
                });
            });
            if (!ok) return;
        }

        setSubmitting(true);
        try {
            if (mode === 'archive' && onConfirmArchive) {
                const entries: ArchiveConfirmEntry[] = prepared
                    .filter(p => Boolean(p.row.external))
                    .map(p => ({ candidate: p.row.external!, overrides: p.overrides }));
                await onConfirmArchive(entries, trashOriginals);
            } else if (onConfirm) {
                const entries: ScanConfirmEntry[] = prepared
                    .filter(p => Boolean(p.row.file))
                    .map(p => ({ file: p.row.file!, overrides: p.overrides }));
                await onConfirm(entries);
            }
        } finally {
            setSubmitting(false);
        }
    };

    const columns: ColumnsType<Row> = [
        {
            title: '标准号',
            dataIndex: 'standardNo',
            width: 170,
            render: (v: string, r) => (
                <Input
                    size="small"
                    value={v}
                    status={r.checked && !v.trim() ? 'error' : undefined}
                    placeholder="必填"
                    onChange={e => patch(r.rowKey, { standardNo: e.target.value })}
                />
            ),
        },
        {
            title: '版本',
            dataIndex: 'year',
            width: 80,
            render: (v: string, r) => (
                <Input
                    size="small"
                    value={v}
                    placeholder="年份"
                    onChange={e => patch(r.rowKey, { year: e.target.value })}
                />
            ),
        },
        {
            title: '名称',
            dataIndex: 'title',
            render: (v: string, r) => (
                <Input
                    size="small"
                    value={v}
                    onChange={e => patch(r.rowKey, { title: e.target.value })}
                />
            ),
        },
        {
            title: '层级',
            dataIndex: 'level',
            width: 96,
            render: (v: string, r) => (
                <Select
                    size="small"
                    style={{ width: '100%' }}
                    value={v || undefined}
                    placeholder="层级"
                    onChange={val => patch(r.rowKey, { level: val })}
                    options={vocab.levels.map(l => ({ label: l, value: l }))}
                />
            ),
        },
        {
            title: '主题域',
            dataIndex: 'domains',
            width: 190,
            render: (v: string[], r) => (
                <Select
                    size="small"
                    mode="multiple"
                    allowClear
                    style={{ width: '100%' }}
                    value={v}
                    placeholder="可多选"
                    onChange={val => patch(r.rowKey, { domains: val })}
                    options={vocab.domains.map(d => ({ label: d, value: d }))}
                />
            ),
        },
        {
            title: '文件名',
            key: 'file',
            width: 190,
            render: (_, r) => (
                <Space size={4}>
                    <Text type="secondary" ellipsis style={{ fontSize: 'var(--fs-aux)', maxWidth: 165 }} title={r.displayName}>
                        {r.displayName}
                    </Text>
                    {r.notDownloaded && (
                        <StatusDot tone="warning">
                            <span className="text-caption text-warning-text">未下载</span>
                        </StatusDot>
                    )}
                </Space>
            ),
        },
        ...(mode === 'scan' && onIgnoreFiles
            ? [
                  {
                      title: '忽略',
                      key: 'ignore',
                      width: 56,
                      align: 'center' as const,
                      render: (_: unknown, r: Row) => (
                          <Tooltip title="忽略此文件（不再提醒未登记）">
                              <Button
                                  type="text"
                                  size="small"
                                  icon={<EyeInvisibleOutlined />}
                                  aria-label={`忽略 ${r.displayName}`}
                                  disabled={ignoring}
                                  onClick={() => void handleIgnore([r.rowKey])}
                              />
                          </Tooltip>
                      ),
                  },
              ]
            : []),
    ];

    const rowSelection = {
        selectedRowKeys: rows.filter(r => r.checked).map(r => r.rowKey),
        onChange: (keys: React.Key[]) => {
            const set = new Set(keys.map(String));
            setRows(prev => prev.map(r => ({ ...r, checked: set.has(r.rowKey) })));
        },
        preserveSelectedRowKeys: true,
    };

    const totalCount = rows.length;
    const modalTitle =
        mode === 'archive'
            ? `导入并归档法规文件（共 ${totalCount} 个 PDF）`
            : `登记未登记文件（共 ${totalCount} 个）`;

    return (
        <Modal
            open={open}
            title={modalTitle}
            width={1120}
            onCancel={onCancel}
            destroyOnHidden
            footer={
                <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                        {mode === 'archive' && (
                            <Checkbox
                                checked={trashOriginals}
                                onChange={e => setTrashOriginals(e.target.checked)}
                            >
                                <span className="text-aux text-2">
                                    归档复制成功后，将原文件{PLATFORM_COPY.moveToTrash}
                                </span>
                            </Checkbox>
                        )}
                    </div>
                    <Space>
                        <Button key="cancel" onClick={onCancel}>
                            取消
                        </Button>
                        <Button
                            key="ok"
                            type="primary"
                            loading={submitting}
                            disabled={checkedCount === 0}
                            onClick={handleConfirm}
                        >
                            {mode === 'archive'
                                ? `归档并登记选中的 ${checkedCount} 条`
                                : `登记选中的 ${checkedCount} 条`}
                        </Button>
                    </Space>
                </div>
            }
        >
            <Alert
                type="info"
                showIcon
                style={{ marginBottom: 10 }}
                message={
                    mode === 'archive'
                        ? `将保留原文件名归档复制到 ${archiveDirLabel || '法规标准/'}（重名自动加序号，绝不静默覆盖），并同步登记。`
                        : '标准号是身份键，年份是版本——同一标准号的不同年份会是同一条记录的多个版本。识别结果仅供预填，请核对后再登记。'
                }
            />

            <Table<Row>
                size="small"
                rowKey="rowKey"
                rowSelection={rowSelection}
                columns={columns}
                dataSource={recognized}
                pagination={compactPagination()}
                locale={{ emptyText: '没有自动识别出标准号的文件，可在下方「未识别」中手动补全标准号后勾选' }}
            />

            {unrecognized.length > 0 && (
                <Collapse
                    style={{ marginTop: 12 }}
                    defaultActiveKey={recognized.length === 0 ? ['unrecognized'] : []}
                    items={[
                        {
                            key: 'unrecognized',
                            label: (
                                <div className="flex items-center justify-between gap-2 w-full pr-2">
                                    <Text type="secondary">
                                        未识别（{unrecognized.length}）——解析不出标准号的文件，不参与正式列表
                                    </Text>
                                    {mode === 'scan' && onIgnoreFiles && (
                                        <Button
                                            size="small"
                                            type="link"
                                            loading={ignoring}
                                            onClick={e => {
                                                e.stopPropagation();
                                                void handleIgnore(unrecognized.map(u => u.rowKey));
                                            }}
                                        >
                                            忽略全部未识别
                                        </Button>
                                    )}
                                </div>
                            ),
                            children: (
                                <>
                                    <Text type="secondary" style={{ fontSize: 'var(--fs-aux)' }}>
                                        这些多是政策文件、研究报告或过程文件。若其中确实有标准，手动补齐标准号并勾选即可登记。
                                    </Text>
                                    <Table<Row>
                                        size="small"
                                        style={{ marginTop: 8 }}
                                        rowKey="rowKey"
                                        rowSelection={rowSelection}
                                        columns={columns}
                                        dataSource={unrecognized}
                                        pagination={compactPagination()}
                                        locale={{ emptyText: '—' }}
                                    />
                                </>
                            ),
                        },
                    ]}
                />
            )}
        </Modal>
    );
};

export default RegulationImportModal;
