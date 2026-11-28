import React, { useMemo, useState } from 'react';
import { Button, Modal, Segmented, Table, Tag, Tooltip } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import {
    applyConflictStrategyToPlan,
    setFieldDecisionInPlan,
    type FieldMergeItem,
    type FieldMergePlan,
    type MergeFieldDecision,
} from '../../utils/assetMerge';
import { compactPagination, MODAL_TABLE_SCROLL_Y } from '../common/tablePresets';
import StatusDot from '../common/StatusDot';
import CountLabel from '../common/CountLabel';

interface FieldMergeModalProps {
    open: boolean;
    liveFileName: string;
    incomingName: string;
    plan: FieldMergePlan | null;
    onChangePlan: (next: FieldMergePlan) => void;
    onClose: () => void;
}

type MergeFilter = 'diff' | 'conflict' | 'manual' | 'increment';

const FieldMergeModal: React.FC<FieldMergeModalProps> = ({
    open,
    liveFileName,
    incomingName,
    plan,
    onChangePlan,
    onClose,
}) => {
    const [filter, setFilter] = useState<MergeFilter>('diff');

    const diffItems = useMemo(
        () => (plan ? plan.items.filter(i => i.category !== 'same' && i.category !== 'old_only') : []),
        [plan],
    );

    const counts = useMemo(() => ({
        diff: diffItems.length,
        conflict: diffItems.filter(i => i.category === 'conflict').length,
        manual: diffItems.filter(i => i.conflictKind === 'manual_protected').length,
        increment: diffItems.filter(i => i.category === 'fill_empty' || i.category === 'new_field').length,
    }), [diffItems]);

    const rows = useMemo(() => {
        switch (filter) {
            case 'conflict':
                return diffItems.filter(i => i.category === 'conflict');
            case 'manual':
                return diffItems.filter(i => i.conflictKind === 'manual_protected');
            case 'increment':
                return diffItems.filter(i => i.category === 'fill_empty' || i.category === 'new_field');
            default:
                return diffItems;
        }
    }, [diffItems, filter]);

    const columns: ColumnsType<FieldMergeItem> = [
        {
            title: '性质',
            key: 'category',
            width: 112,
            render: (_, item) => {
                if (item.conflictKind === 'manual_protected') {
                    return (
                        <Tooltip title="此字段此前经人工精校，默认保留旧值防止被系统全量表覆盖">
                            <span className="inline-flex items-center gap-1">
                                <StatusDot tone="danger">人工精校</StatusDot>
                                <LockOutlined className="text-[11px] text-danger" />
                            </span>
                        </Tooltip>
                    );
                }
                if (item.category === 'conflict') {
                    return <StatusDot tone="warning">系统变更</StatusDot>;
                }
                if (item.category === 'fill_empty') {
                    return <StatusDot tone="success">空位补全</StatusDot>;
                }
                return <StatusDot tone="success">新增字段</StatusDot>;
            },
        },
        {
            title: '参数名',
            dataIndex: 'fieldName',
            width: 170,
            ellipsis: true,
        },
        {
            title: '现有活体值',
            dataIndex: 'oldValue',
            ellipsis: true,
            render: (v: string) => v || <span className="text-3">—</span>,
        },
        {
            title: '本次导入值',
            dataIndex: 'newValue',
            ellipsis: true,
            render: (v: string) => v || <span className="text-3">—</span>,
        },
        {
            title: '合并决策',
            key: 'decision',
            width: 148,
            render: (_, item) => (
                <Segmented
                    size="small"
                    value={item.decision}
                    onChange={val => {
                        if (!plan) return;
                        onChangePlan(setFieldDecisionInPlan(plan, item.key, val as MergeFieldDecision));
                    }}
                    options={[
                        { label: '留旧', value: 'keep_old' },
                        { label: '用新', value: 'use_new' },
                    ]}
                />
            ),
        },
    ];

    return (
        <Modal
            open={open}
            title={`字段级增量合并：${liveFileName} ← ${incomingName}`}
            width={820}
            onCancel={onClose}
            footer={
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                        {plan && counts.conflict > 0 && (
                            <>
                                <Button
                                    size="small"
                                    onClick={() => onChangePlan(applyConflictStrategyToPlan(plan, 'use_new', false))}
                                >
                                    采纳系统变更（保护人工精校）
                                </Button>
                                <Button
                                    size="small"
                                    onClick={() => onChangePlan(applyConflictStrategyToPlan(plan, 'keep_old', true))}
                                >
                                    冲突全部留旧
                                </Button>
                                {counts.manual > 0 && (
                                    <Button
                                        size="small"
                                        danger
                                        onClick={() => onChangePlan(applyConflictStrategyToPlan(plan, 'use_new', true))}
                                    >
                                        强制全用导入值
                                    </Button>
                                )}
                            </>
                        )}
                    </div>
                    <Button type="primary" onClick={onClose}>
                        确认方案
                    </Button>
                </div>
            }
            destroyOnHidden
        >
            {plan && (
                <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <Segmented
                            value={filter}
                            onChange={v => setFilter(v as MergeFilter)}
                            options={[
                                { label: <CountLabel label="全部差异" count={counts.diff} />, value: 'diff' },
                                { label: <CountLabel label="冲突" count={counts.conflict} />, value: 'conflict' },
                                { label: <CountLabel label="人工精校" count={counts.manual} />, value: 'manual' },
                                { label: <CountLabel label="安全增量" count={counts.increment} />, value: 'increment' },
                            ]}
                        />
                        <div className="flex items-center gap-1.5 text-aux text-3">
                            <Tag className="m-0">保留独有 {plan.summary.oldOnly}</Tag>
                            <Tag className="m-0">一致 {plan.summary.same}</Tag>
                        </div>
                    </div>
                    <Table<FieldMergeItem>
                        size="small"
                        rowKey="key"
                        dataSource={rows}
                        columns={columns}
                        pagination={compactPagination()}
                        scroll={{ y: MODAL_TABLE_SCROLL_Y }}
                        locale={{ emptyText: '当前筛选下无差异字段' }}
                    />
                    <div className="text-caption text-3">
                        说明：导入空值不会清空已有值；旧活体独有字段默认保留；确认保存时旧活体会先原子备份至版本历史。
                    </div>
                </div>
            )}
        </Modal>
    );
};

export default FieldMergeModal;
