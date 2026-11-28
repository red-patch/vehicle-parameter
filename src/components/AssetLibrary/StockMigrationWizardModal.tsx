import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Checkbox, Empty, Modal, Segmented, Select, Tag, message } from 'antd';
import { CheckCircleOutlined, DeleteOutlined, HistoryOutlined, MergeOutlined, TagOutlined } from '@ant-design/icons';
import {
    executeStockMigration,
    type ExecuteMigrationResult,
    type StockMigrationPlan,
} from '../../utils/assetMigrationV2';
import { formatErrorMessage } from '../../utils/errorMessage';
import CountLabel from '../common/CountLabel';

interface StockMigrationWizardModalProps {
    open: boolean;
    libraryPath: string;
    plan: StockMigrationPlan | null;
    onClose: () => void;
    onCompleted: () => void;
}

type WizardTab = 'merge' | 'archive' | 'suspect' | 'tags';

const StockMigrationWizardModal: React.FC<StockMigrationWizardModalProps> = ({
    open,
    libraryPath,
    plan,
    onClose,
    onCompleted,
}) => {
    const [tab, setTab] = useState<WizardTab>('merge');
    const [selectedMergeIds, setSelectedMergeIds] = useState<Set<string>>(new Set());
    const [mergeComplementary, setMergeComplementary] = useState(true);
    const [selectedArchiveFiles, setSelectedArchiveFiles] = useState<Set<string>>(new Set());
    /** suspectCluster.id → 选定的主活体文件名，空串表示暂不合并 */
    const [suspectWinners, setSuspectWinners] = useState<Record<string, string>>({});
    const [cleanupLegacyTags, setCleanupLegacyTags] = useState(true);
    const [running, setRunning] = useState(false);
    const [result, setResult] = useState<ExecuteMigrationResult | null>(null);

    useEffect(() => {
        if (!open || !plan) return;
        setSelectedMergeIds(new Set(plan.mergeClusters.map(c => c.id)));
        setSelectedArchiveFiles(new Set(plan.archiveCandidates.map(c => c.info.fileName)));
        setSuspectWinners({});
        setMergeComplementary(true);
        setCleanupLegacyTags(plan.legacyTagCleanup.redundantTags.length > 0 || plan.legacyTagCleanup.legacyGroupIds.length > 0);
        setResult(null);
        if (plan.mergeClusters.length > 0) setTab('merge');
        else if (plan.archiveCandidates.length > 0) setTab('archive');
        else if (plan.suspectClusters.length > 0) setTab('suspect');
        else setTab('tags');
    }, [open, plan]);

    const manualSuspectMerges = useMemo(() => {
        if (!plan) return [];
        const list: Array<{ winnerFileName: string; siblingFileNames: string[] }> = [];
        for (const sc of plan.suspectClusters) {
            const winner = suspectWinners[sc.id];
            if (!winner) continue;
            const siblings = sc.files.map(f => f.fileName).filter(n => n !== winner);
            if (siblings.length > 0) list.push({ winnerFileName: winner, siblingFileNames: siblings });
        }
        return list;
    }, [plan, suspectWinners]);

    const totalActions = selectedMergeIds.size
        + selectedArchiveFiles.size
        + manualSuspectMerges.length
        + (cleanupLegacyTags && plan && (plan.legacyTagCleanup.redundantTags.length > 0 || plan.legacyTagCleanup.legacyGroupIds.length > 0) ? 1 : 0);

    const handleExecute = async () => {
        if (!plan || !libraryPath || running) return;
        setRunning(true);
        try {
            const res = await executeStockMigration(libraryPath, plan, {
                selectedMergeIds: Array.from(selectedMergeIds),
                mergeComplementary,
                selectedArchiveFiles: Array.from(selectedArchiveFiles),
                manualSuspectMerges,
                cleanupLegacyTags,
            });
            setResult(res);
            if (res.errors.length > 0) {
                message.warning(`瘦身执行完成，但有 ${res.errors.length} 项失败，请查看报告`);
            } else {
                message.success('存量瘦身迁移完成');
            }
            onCompleted();
        } catch (e) {
            message.error(formatErrorMessage('执行存量瘦身失败', e));
        } finally {
            setRunning(false);
        }
    };

    return (
        <Modal
            open={open}
            title="存量资产瘦身治理向导（一车一活体）"
            width={860}
            closable={!running}
            maskClosable={!running}
            keyboard={!running}
            onCancel={() => { if (!running) onClose(); }}
            footer={
                result ? (
                    <Button type="primary" onClick={onClose}>完成并关闭</Button>
                ) : (
                    <div className="flex items-center justify-between gap-3">
                        <span className="text-caption text-3">
                            所有被归并旧版均先原子迁入版本历史，废弃/驳回件移入归档目录，零不可逆删除。
                        </span>
                        <div className="flex items-center gap-2">
                            <Button disabled={running} onClick={onClose}>取消</Button>
                            <Button
                                type="primary"
                                loading={running}
                                disabled={!plan || totalActions === 0}
                                onClick={() => void handleExecute()}
                            >
                                执行瘦身迁移
                            </Button>
                        </div>
                    </div>
                )
            }
            destroyOnHidden
        >
            {!plan ? (
                <Empty description="暂无可分析的资产数据" className="py-8" />
            ) : result ? (
                <div className="space-y-3 py-2">
                    <Alert
                        type={result.errors.length > 0 ? 'warning' : 'success'}
                        showIcon
                        icon={<CheckCircleOutlined />}
                        message="存量瘦身迁移已执行完毕"
                        description={
                            <div className="space-y-1 text-body">
                                <div>· 归并同车版本组：<b>{result.mergedGroups}</b> 组（<b>{result.archivedHistoryCount}</b> 份旧版已安全迁入版本历史）</div>
                                <div>· 自动补全空缺互补字段：<b>{result.complementaryFieldsFilled}</b> 项；抢救标签/别名/受控属性：<b>{result.rescuedMetaCount}</b> 处</div>
                                <div>· 批量归档废弃/驳回件：<b>{result.archivedDeprecatedCount}</b> 份（已移入归档目录）</div>
                                <div>· 清洗冗余旧标签与来源标签：<b>{result.cleanedTagAssets}</b> 台活体</div>
                            </div>
                        }
                    />
                    {result.errors.length > 0 && (
                        <div className="surface-inset border border-default rounded-lg p-3 text-aux text-danger space-y-1 max-h-[180px] overflow-y-auto">
                            {result.errors.map((err, i) => <div key={i}>· {err}</div>)}
                        </div>
                    )}
                </div>
            ) : (
                <div className="space-y-3 py-1">
                    {/* 概览条 */}
                    <div className="surface-inset border border-default rounded-lg px-3 py-2 flex items-center justify-between flex-wrap gap-2 text-body">
                        <span>
                            当前根目录 <b className="tabular-nums">{plan.totalFiles}</b> 份文件 →
                            预计收敛为 <b className="tabular-nums text-brand">{plan.projectedLiveCount}</b> 台活体资产
                        </span>
                        <Segmented
                            size="small"
                            value={tab}
                            onChange={v => setTab(v as WizardTab)}
                            options={[
                                { label: <CountLabel label="同车归并" count={plan.mergeClusters.length} />, value: 'merge' },
                                { label: <CountLabel label="废弃/驳回" count={plan.archiveCandidates.length} />, value: 'archive' },
                                { label: <CountLabel label="疑似裁定" count={plan.suspectClusters.length} />, value: 'suspect' },
                                { label: <CountLabel label="旧标签清洗" count={plan.legacyTagCleanup.redundantTags.length} />, value: 'tags' },
                            ]}
                        />
                    </div>

                    <div className="max-h-[52vh] overflow-y-auto custom-scrollbar pr-1 space-y-2">
                        {tab === 'merge' && (
                            <>
                                {plan.mergeClusters.length === 0 ? (
                                    <Empty description="当前资产库没有待归并的同车历史/多版本文件" className="py-6" />
                                ) : (
                                    <>
                                        <div className="flex items-center justify-between px-1">
                                            <Checkbox
                                                checked={selectedMergeIds.size === plan.mergeClusters.length}
                                                indeterminate={selectedMergeIds.size > 0 && selectedMergeIds.size < plan.mergeClusters.length}
                                                onChange={e => setSelectedMergeIds(e.target.checked ? new Set(plan.mergeClusters.map(c => c.id)) : new Set())}
                                            >
                                                全选归并组（{selectedMergeIds.size} / {plan.mergeClusters.length}）
                                            </Checkbox>
                                            <Checkbox checked={mergeComplementary} onChange={e => setMergeComplementary(e.target.checked)}>
                                                归并前自动将旧版非空互补字段补回主活体
                                            </Checkbox>
                                        </div>
                                        {plan.mergeClusters.map(cluster => (
                                            <div key={cluster.id} className="surface-inset border border-default rounded-lg px-3 py-2 space-y-1">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <Checkbox
                                                        checked={selectedMergeIds.has(cluster.id)}
                                                        onChange={e => {
                                                            const next = new Set(selectedMergeIds);
                                                            if (e.target.checked) next.add(cluster.id);
                                                            else next.delete(cluster.id);
                                                            setSelectedMergeIds(next);
                                                        }}
                                                    />
                                                    <MergeOutlined className="text-brand" />
                                                    <span className="font-medium text-1 text-body">{cluster.identityLabel}</span>
                                                    <Tag className="m-0">{cluster.reason}</Tag>
                                                    <span className="text-caption text-3 ml-auto">
                                                        保留 1 活体 · 迁入历史 {cluster.siblings.length} 份
                                                    </span>
                                                </div>
                                                <div className="pl-6 text-aux space-y-0.5">
                                                    <div className="text-1 truncate" title={cluster.winner.fileName}>
                                                        <Tag className="m-0 mr-1.5 text-brand border-brand">主活体</Tag>
                                                        {cluster.winner.fileName}
                                                    </div>
                                                    {cluster.siblings.map(s => (
                                                        <div key={s.fileName} className="text-3 truncate" title={s.fileName}>
                                                            <HistoryOutlined className="mr-1.5" />
                                                            迁入版本历史：{s.fileName}
                                                        </div>
                                                    ))}
                                                    {(cluster.rescuedTags.length > 0 || cluster.rescuedAlias || cluster.rescuedGroupName || cluster.rescuedFacetDims.length > 0) && (
                                                        <div className="text-caption text-brand pt-0.5">
                                                            自动抢救：
                                                            {cluster.rescuedTags.length > 0 && ` 标签[${cluster.rescuedTags.join('、')}]`}
                                                            {cluster.rescuedAlias && ` 别名[${cluster.rescuedAlias}]`}
                                                            {cluster.rescuedGroupName && ` 组名[${cluster.rescuedGroupName}]`}
                                                            {cluster.rescuedFacetDims.length > 0 && ` 受控属性[${cluster.rescuedFacetDims.join('、')}]`}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </>
                                )}
                            </>
                        )}

                        {tab === 'archive' && (
                            <>
                                {plan.archiveCandidates.length === 0 ? (
                                    <Empty description="当前没有已废弃或审批驳回的资产" className="py-6" />
                                ) : (
                                    <>
                                        <div className="px-1">
                                            <Checkbox
                                                checked={selectedArchiveFiles.size === plan.archiveCandidates.length}
                                                indeterminate={selectedArchiveFiles.size > 0 && selectedArchiveFiles.size < plan.archiveCandidates.length}
                                                onChange={e => setSelectedArchiveFiles(
                                                    e.target.checked ? new Set(plan.archiveCandidates.map(c => c.info.fileName)) : new Set(),
                                                )}
                                            >
                                                全选待归档文件（{selectedArchiveFiles.size} / {plan.archiveCandidates.length}）
                                            </Checkbox>
                                        </div>
                                        <div className="surface-inset border border-default rounded-lg divide-y divide-[color:var(--border-default)]">
                                            {plan.archiveCandidates.map(({ info, reason }) => (
                                                <div key={info.fileName} className="flex items-center gap-2 px-3 py-1.5 min-w-0">
                                                    <Checkbox
                                                        checked={selectedArchiveFiles.has(info.fileName)}
                                                        onChange={e => {
                                                            const next = new Set(selectedArchiveFiles);
                                                            if (e.target.checked) next.add(info.fileName);
                                                            else next.delete(info.fileName);
                                                            setSelectedArchiveFiles(next);
                                                        }}
                                                    />
                                                    <DeleteOutlined className="text-3 text-[12px] flex-shrink-0" />
                                                    <span className="text-aux text-1 truncate flex-1" title={info.fileName}>{info.fileName}</span>
                                                    <Tag className="m-0 flex-shrink-0">{reason === 'deprecated' ? '已废弃' : '审批驳回'}</Tag>
                                                </div>
                                            ))}
                                        </div>
                                    </>
                                )}
                            </>
                        )}

                        {tab === 'suspect' && (
                            <>
                                {plan.suspectClusters.length === 0 ? (
                                    <Empty description="排除合法多电量/多电池/跨等级/跨年款配置后，暂无待人工裁定的疑似重复" className="py-6" />
                                ) : (
                                    plan.suspectClusters.map(sc => (
                                        <div key={sc.id} className="surface-inset border border-default rounded-lg px-3 py-2 space-y-1.5">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-medium text-1 text-body">{sc.label}</span>
                                                    <Tag className="m-0">{sc.reason}</Tag>
                                                </div>
                                                <Select
                                                    size="small"
                                                    style={{ width: 260 }}
                                                    value={suspectWinners[sc.id] ?? ''}
                                                    onChange={v => setSuspectWinners(prev => ({ ...prev, [sc.id]: v }))}
                                                    options={[
                                                        { value: '', label: '暂不合并（保持独立活体）' },
                                                        ...sc.files.map(f => ({
                                                            value: f.fileName,
                                                            label: `合并到：${f.fileName}`,
                                                        })),
                                                    ]}
                                                />
                                            </div>
                                            <div className="text-aux text-3 space-y-0.5 pl-1">
                                                {sc.files.map(f => (
                                                    <div key={f.fileName} className="truncate" title={f.fileName}>
                                                        · {f.fileName}（{f.capacityRaw || '无电量'} / {f.batteryBrandRaw || '无电池'} / {f.admissionLevelRaw || '未定级'}）
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ))
                                )}
                            </>
                        )}

                        {tab === 'tags' && (
                            <div className="surface-inset border border-default rounded-lg p-3 space-y-2">
                                <div className="flex items-center gap-2">
                                    <TagOutlined className="text-brand" />
                                    <Checkbox
                                        checked={cleanupLegacyTags}
                                        disabled={plan.legacyTagCleanup.redundantTags.length === 0 && plan.legacyTagCleanup.legacyGroupIds.length === 0}
                                        onChange={e => setCleanupLegacyTags(e.target.checked)}
                                    >
                                        收编冗余客观属性旧标签（厂商 / 族群 / 准入等级）进受控属性，并移除已退役系统来源标签
                                    </Checkbox>
                                </div>
                                {plan.legacyTagCleanup.redundantTags.length === 0 ? (
                                    <div className="text-aux text-3 pl-6">当前标签体系已干净，无冗余旧标签需要清理。</div>
                                ) : (
                                    <div className="pl-6 space-y-1.5">
                                        <div className="text-aux text-2">
                                            涉及 <b>{plan.legacyTagCleanup.affectedAssets}</b> 台活体，以下 <b>{plan.legacyTagCleanup.redundantTags.length}</b> 个标签将在回填受控属性后移除（保留「关键车型」与全部自定义业务标签）：
                                        </div>
                                        <div className="flex flex-wrap gap-1">
                                            {plan.legacyTagCleanup.redundantTags.map(t => (
                                                <Tag key={t} className="m-0">{t}</Tag>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Modal>
    );
};

export default StockMigrationWizardModal;
