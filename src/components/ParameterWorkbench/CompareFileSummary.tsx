import React, { useMemo, useState } from 'react';
import { Button, Tooltip } from 'antd';
import { DownOutlined, HistoryOutlined, StopOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import DataTable from '../common/DataTable';
import StatusDot from '../common/StatusDot';
import RowActions, { type RowAction } from '../common/RowActions';
import { parseVehicleInstanceKey } from '../../utils/vehicleInstance';
import { hasSameVehicleGovernanceContext, type CompareFileSummary as FileSummaryRow } from '../../utils/assetCompare';

/**
 * 对比车型数据概览（转置矩阵：横坐标 = 车型，纵坐标 = 核心指标）。
 *
 * - 与主对比表保持一致的「列 = 车型、行 = 维度」阅读方向，2–4 款车免横向滚动；
 * - 「治理状态 / 快捷操作」仅在检测到同车多版本或已有历史/废弃标记时出现，
 *   不同车型横向对比时完全隐藏，避免无关操作干扰。
 */

export interface CompareFileSummaryProps {
    rows: FileSummaryRow[];
    /** 实例键 → 显示名（短标签） */
    labels: Map<string, string>;
    contentClassCount: number;
    unionSize: number;
    /** 仅资产来源可打生命周期状态；Excel 来源不出现操作 */
    statusByFile?: Record<string, 'superseded' | 'deprecated' | undefined>;
    onSetStatus?: (fileName: string, status: 'superseded' | 'deprecated') => void;
    /** 嵌入抽屉/弹窗展示：直接平铺表格，不渲染折叠外框 */
    embedded?: boolean;
}

interface MetricRow {
    key: string;
    label: string;
    /** 各车型在该指标上的可比较原始文本（用于判断跨车是否一致） */
    rawValues?: string[];
    renderCell: (row: FileSummaryRow) => React.ReactNode;
}

const textOrDash = (value: string, emphasis = false) =>
    value
        ? <span className={`whitespace-normal break-words leading-[1.45] ${emphasis ? 'text-1 font-medium' : 'text-1'}`}>{value}</span>
        : <span className="text-3">—</span>;

const hasRowDiff = (rawValues?: string[]): boolean => {
    if (!rawValues || rawValues.length < 2) return false;
    const normalized = rawValues.map(v => v.trim());
    return new Set(normalized).size > 1;
};

const CompareFileSummary: React.FC<CompareFileSummaryProps> = ({
    rows,
    labels,
    contentClassCount,
    unionSize,
    statusByFile = {},
    onSetStatus,
    embedded = false,
}) => {
    const [expanded, setExpanded] = useState(true);

    const showGovernanceRows = useMemo(
        () => Boolean(onSetStatus) && hasSameVehicleGovernanceContext(rows, statusByFile),
        [rows, statusByFile, onSetStatus],
    );

    const metricRows = useMemo<MetricRow[]>(() => {
        if (rows.length === 0) return [];
        const base: MetricRow[] = [
            {
                key: 'effective',
                label: '有效字段',
                rawValues: rows.map(r => String(r.effective)),
                renderCell: (row) => (
                    <Tooltip title={`已填 ${row.filled} · 占位 ${row.placeholder} · 总参数 ${row.total}`}>
                        <span className="tabular-nums font-medium text-1">
                            {row.effective}
                            <span className="text-3 font-normal ml-1">/ {row.total}</span>
                        </span>
                    </Tooltip>
                ),
            },
            {
                key: 'coverage',
                label: '字段覆盖率',
                rawValues: rows.map(r => String(Math.round(r.coverage * 100))),
                renderCell: (row) => {
                    const pct = Math.round(row.coverage * 100);
                    return (
                        <Tooltip title={`有效字段 ${row.effective} / 参与对比字段并集 ${unionSize}`}>
                            <div className="flex items-center gap-2">
                                <span className="tabular-nums text-1 font-medium w-9 shrink-0">{pct}%</span>
                                <div className="flex-1 max-w-[100px] h-1.5 rounded-full surface-inset overflow-hidden">
                                    <div
                                        className="h-full rounded-full"
                                        style={{
                                            width: `${Math.min(100, pct)}%`,
                                            backgroundColor: pct >= 85 ? 'var(--success)' : pct >= 60 ? 'var(--brand)' : 'var(--warning)',
                                        }}
                                    />
                                </div>
                            </div>
                        </Tooltip>
                    );
                },
            },
            {
                key: 'diff',
                label: '与基准差异',
                renderCell: (row) => {
                    if (row.isBaseline) return <span className="text-2">基准</span>;
                    if (row.identicalToBaseline) return <StatusDot tone="info">内容相同</StatusDot>;
                    return (
                        <Tooltip title="仅基准有 + 仅此份有 + 值不同（缺失与空等价）">
                            <span className="tabular-nums text-1">{row.diffCount} 项</span>
                        </Tooltip>
                    );
                },
            },
            {
                key: 'manufacturer',
                label: '品牌',
                rawValues: rows.map(r => r.profile.manufacturer),
                renderCell: (row) => textOrDash(row.profile.manufacturer),
            },
            {
                key: 'model',
                label: '车辆型号',
                rawValues: rows.map(r => r.profile.model),
                renderCell: (row) => textOrDash(row.profile.model),
            },
            {
                key: 'announceNo',
                label: '公告号',
                rawValues: rows.map(r => r.profile.announceNo),
                renderCell: (row) => textOrDash(row.profile.announceNo),
            },
            {
                key: 'admissionNo',
                label: '准入编号',
                rawValues: rows.map(r => r.profile.admissionNo),
                renderCell: (row) => textOrDash(row.profile.admissionNo),
            },
            {
                key: 'admissionLevel',
                label: '准入等级',
                rawValues: rows.map(r => r.profile.admissionLevel),
                renderCell: (row) => textOrDash(row.profile.admissionLevel),
            },
            {
                key: 'batteryBrand',
                label: '电池品牌',
                rawValues: rows.map(r => r.profile.batteryBrand),
                renderCell: (row) => textOrDash(row.profile.batteryBrand),
            },
            {
                key: 'capacity',
                label: '电量',
                rawValues: rows.map(r => r.profile.capacity),
                renderCell: (row) => textOrDash(row.profile.capacity),
            },
        ];

        if (showGovernanceRows) {
            base.push(
                {
                    key: 'status',
                    label: '资产状态',
                    renderCell: (row) => {
                        const parsed = parseVehicleInstanceKey(row.instanceKey);
                        if (!parsed || parsed.source !== 'asset') return <span className="text-3">—</span>;
                        const status = statusByFile[parsed.fileName];
                        if (status === 'superseded') return <StatusDot tone="neutral">历史版本</StatusDot>;
                        if (status === 'deprecated') return <StatusDot tone="neutral">废弃</StatusDot>;
                        return <StatusDot tone="success">活体</StatusDot>;
                    },
                },
                {
                    key: 'actions',
                    label: '同车治理',
                    renderCell: (row) => {
                        const parsed = parseVehicleInstanceKey(row.instanceKey);
                        if (!parsed || parsed.source !== 'asset' || !onSetStatus) return <span className="text-3">—</span>;
                        const status = statusByFile[parsed.fileName];
                        const actions: RowAction[] = [
                            {
                                key: 'superseded',
                                label: status === 'superseded' ? '清除历史版本标记' : '标记为历史版本',
                                icon: <HistoryOutlined />,
                                onClick: () => onSetStatus(parsed.fileName, 'superseded'),
                            },
                            {
                                key: 'deprecated',
                                label: status === 'deprecated' ? '清除废弃标记' : '标记为废弃',
                                icon: <StopOutlined />,
                                onClick: () => onSetStatus(parsed.fileName, 'deprecated'),
                            },
                        ];
                        return <RowActions actions={actions} maxVisible={2} />;
                    },
                },
            );
        }

        return base;
    }, [rows, unionSize, showGovernanceRows, statusByFile, onSetStatus]);

    const columns = useMemo<ColumnsType<MetricRow>>(() => {
        const useFluidVehicleWidth = rows.length <= 3;
        return [
            {
                title: '维度',
                dataIndex: 'label',
                key: 'label',
                width: 112,
                fixed: 'left',
                render: (label: string, metric) => (
                    <span className={`text-aux ${hasRowDiff(metric.rawValues) ? 'text-1 font-medium' : 'text-2'}`}>
                        {label}
                    </span>
                ),
            },
            ...rows.map(vehicle => {
                const name = labels.get(vehicle.instanceKey) || vehicle.instanceKey;
                return {
                    title: (
                        <div className="min-w-0 flex flex-col gap-0.5 py-0.5">
                            <Tooltip title={name} placement="topLeft">
                                <span className="block truncate font-semibold text-1 leading-snug">{name}</span>
                            </Tooltip>
                            {(vehicle.isBaseline || vehicle.identicalToBaseline) && (
                                <span className={`text-caption font-normal leading-tight ${vehicle.identicalToBaseline ? 'text-[var(--info-text)]' : 'text-3'}`}>
                                    {vehicle.isBaseline ? '字段最全（基准）' : '与基准内容相同'}
                                </span>
                            )}
                        </div>
                    ),
                    key: vehicle.instanceKey,
                    width: useFluidVehicleWidth ? undefined : 210,
                    render: (_: unknown, metric: MetricRow) => metric.renderCell(vehicle),
                };
            }),
        ];
    }, [rows, labels]);

    if (rows.length === 0) return null;

    const effectiveValues = rows.map(r => r.effective);
    const minEffective = Math.min(...effectiveValues);
    const maxEffective = Math.max(...effectiveValues);
    const scrollX = 112 + rows.length * (rows.length <= 3 ? 240 : 210);

    if (embedded) {
        return (
            <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-aux text-2 tabular-nums">
                    <span>参与对比 <strong className="text-1 font-medium">{rows.length}</strong> 款</span>
                    <span>·</span>
                    <span>内容去重 <strong className="text-1 font-medium">{contentClassCount}</strong> 种</span>
                    <span>·</span>
                    <span>有效字段 <strong className="text-1 font-medium">{minEffective === maxEffective ? minEffective : `${minEffective}–${maxEffective}`}</strong> / 并集 {unionSize}</span>
                </div>
                <DataTable
                    dataSource={metricRows}
                    columns={columns}
                    rowKey="key"
                    pagination={false}
                    tableLayout="fixed"
                    scrollX={scrollX}
                />
            </div>
        );
    }

    return (
        <div className="shrink-0 border-b border-default">
            <div className="flex items-center gap-2 px-3 py-1.5">
                <span className="text-body font-medium text-1">数据概览</span>
                <span className="text-caption text-3 tabular-nums">
                    {rows.length} 份 · 内容 {contentClassCount} 种 · 有效字段 {minEffective === maxEffective ? minEffective : `${minEffective}–${maxEffective}`}
                </span>
                <Button
                    type="text"
                    size="small"
                    className="ml-auto"
                    aria-label={expanded ? '收起数据概览' : '展开数据概览'}
                    icon={<DownOutlined className={`vp-caret ${expanded ? 'rotate-180' : ''}`} />}
                    onClick={() => setExpanded(v => !v)}
                />
            </div>
            {expanded && (
                <div className="px-3 pb-2 vp-reveal-down">
                    <DataTable
                        dataSource={metricRows}
                        columns={columns}
                        rowKey="key"
                        pagination={false}
                        tableLayout="fixed"
                        scrollX={scrollX}
                    />
                </div>
            )}
        </div>
    );
};

export default CompareFileSummary;
