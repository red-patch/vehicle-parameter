// ============================================================================
// 整车 BOM · 降本沙盘（What-if 7 步确定性模拟视图）
// - 支持 4 类动作：单件覆盖（改价/改量/取消）、子系统批量折扣、成本桥覆写、整车调整额
// - 实时计算模拟前/后整车含税与不含税总价、降本额与降幅，展示互斥/重复计入预警
// - 一键「另存为新轮次」（通过 pre/postProfitAdjustmentUntaxed 持久化，绝不生成负单价行）
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Switch,
  Tag,
  message,
} from 'antd';
import {
  DeleteOutlined,
  PlusOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type {
  BomPendingPricingPolicy,
  BomProject,
  BomQuoteRound,
  BomTaxDisplayMode,
  WhatIfAction,
  WhatIfActionType,
} from './types';
import { evaluateWhatIfScenario, normalizeTaxedToUntaxed, round2 } from './engine/bomEngine';

interface WhatIfSandboxViewProps {
  project: BomProject;
  activeRound: BomQuoteRound;
  taxDisplayMode: BomTaxDisplayMode;
  pendingPricingPolicy: BomPendingPricingPolicy;
  onSelectScenario: (id: string | undefined) => void;
  onCreateScenario: (name: string, baseRoundId: string) => string;
  onDeleteScenario: (id: string) => void;
  onAddAction: (scenarioId: string, action: WhatIfAction) => void;
  onRemoveAction: (scenarioId: string, actionId: string) => void;
  onToggleAction: (scenarioId: string, actionId: string) => void;
  onSaveAsNewRound: (round: BomQuoteRound) => void;
}

const fmtYuan = (n: number): string =>
  `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ACTION_TYPE_META: Record<WhatIfActionType, { label: string; color: string }> = {
  override_item: { label: '单件调价/减配', color: 'blue' },
  volume_discount: { label: '批量折扣', color: 'purple' },
  bridge_override: { label: '成本桥调整', color: 'cyan' },
  delta_total: { label: '整车调整额', color: 'orange' },
};

interface AddActionFormValues {
  type: WhatIfActionType;
  label: string;
  targetLineId?: string;
  overrideMode?: 'price' | 'cancel';
  overridePriceDisplay?: number;
  overrideQuantity?: number;
  targetSubsystem?: string;
  discountPercent?: number;
  manufacturingAndConsumables?: number;
  otherOverhead?: number;
  profitRatePercent?: number;
  deltaUntaxed?: number;
  applyBeforeProfit?: boolean;
  relatedSubsystem?: string;
}

const WhatIfSandboxView: React.FC<WhatIfSandboxViewProps> = ({
  project,
  activeRound,
  taxDisplayMode,
  pendingPricingPolicy,
  onSelectScenario,
  onCreateScenario,
  onDeleteScenario,
  onAddAction,
  onRemoveAction,
  onToggleAction,
  onSaveAsNewRound,
}) => {
  const [newScenarioModalOpen, setNewScenarioModalOpen] = useState(false);
  const [newScenarioName, setNewScenarioName] = useState('');
  const [addActionModalOpen, setAddActionModalOpen] = useState(false);
  const [saveRoundModalOpen, setSaveRoundModalOpen] = useState(false);
  const [saveRoundName, setSaveRoundName] = useState('');
  const [actionForm] = Form.useForm<AddActionFormValues>();

  const activeScenario =
    project.scenarios.find((s) => s.id === project.activeScenarioId) ?? project.scenarios[0];

  const baseRound =
    (activeScenario && project.rounds.find((r) => r.id === activeScenario.baseRoundId)) ??
    activeRound;

  const evaluation = useMemo(() => {
    if (!activeScenario) return null;
    return evaluateWhatIfScenario(baseRound, activeScenario, pendingPricingPolicy);
  }, [baseRound, activeScenario, pendingPricingPolicy]);

  const subsystems = useMemo(() => {
    const set = new Set<string>();
    for (const item of baseRound.items) {
      if (item.subsystem) set.add(item.subsystem);
    }
    return Array.from(set);
  }, [baseRound.items]);

  // 可被 override_item 选中的零件（禁止覆写 package_member 价格，但允许选中取消）
  const lineOptions = useMemo(() => {
    return baseRound.items
      .filter((i) => i.status !== 'cancelled')
      .map((i) => ({
        value: i.id,
        label: `${i.subsystem} · ${i.name}${i.pricingMode === 'package_master' ? ' [打包主行]' : i.pricingMode === 'package_member' ? ' [打包子行]' : ''}`,
      }));
  }, [baseRound.items]);

  const handleCreateScenario = () => {
    const name = newScenarioName.trim() || `降本方案 ${project.scenarios.length + 1}`;
    onCreateScenario(name, activeRound.id);
    setNewScenarioName('');
    setNewScenarioModalOpen(false);
    message.success(`已创建方案「${name}」`);
  };

  const handleConfirmAddAction = async () => {
    if (!activeScenario) return;
    const vals = await actionForm.validateFields();
    const id = `act-${Date.now()}`;
    let action: WhatIfAction;

    if (vals.type === 'override_item') {
      const targetLine = baseRound.items.find((i) => i.id === vals.targetLineId);
      if (!targetLine) {
        message.error('请选择目标零件');
        return;
      }
      if (vals.overrideMode === 'cancel') {
        action = {
          id,
          label: vals.label.trim() || `取消「${targetLine.name}」`,
          enabled: true,
          type: 'override_item',
          targetLineId: targetLine.id,
          overrideStatus: 'cancelled',
        };
      } else {
        if (targetLine.pricingMode === 'package_member') {
          message.warning('打包子行不允许单独改价，请对打包主行调价或选择「取消该件」');
          return;
        }
        const priceUntaxed =
          typeof vals.overridePriceDisplay === 'number'
            ? taxDisplayMode === 'taxed'
              ? normalizeTaxedToUntaxed(vals.overridePriceDisplay, baseRound.bridgeSnapshot.taxRate)
              : vals.overridePriceDisplay
            : undefined;
        action = {
          id,
          label: vals.label.trim() || `调整「${targetLine.name}」报价`,
          enabled: true,
          type: 'override_item',
          targetLineId: targetLine.id,
          overridePriceUntaxed: priceUntaxed,
          overrideQuantity: vals.overrideQuantity,
        };
      }
    } else if (vals.type === 'volume_discount') {
      const targetSub = vals.targetSubsystem || '__ALL__';
      const pct = vals.discountPercent ?? 5;
      action = {
        id,
        label:
          vals.label.trim() ||
          `${targetSub === '__ALL__' ? '全车 BOM' : targetSub} 阶梯降价 ${pct}%`,
        enabled: true,
        type: 'volume_discount',
        targetSubsystem: targetSub,
        discountPercent: pct,
      };
    } else if (vals.type === 'bridge_override') {
      const patch: Partial<BomQuoteRound['bridgeSnapshot']> = {};
      if (typeof vals.manufacturingAndConsumables === 'number') {
        patch.manufacturingAndConsumables = vals.manufacturingAndConsumables;
      }
      if (typeof vals.otherOverhead === 'number') {
        patch.otherOverhead = vals.otherOverhead;
      }
      if (typeof vals.profitRatePercent === 'number') {
        patch.profitMode = 'rate';
        patch.profitValue = vals.profitRatePercent / 100;
      }
      action = {
        id,
        label: vals.label.trim() || '调整制费/管理/毛利率',
        enabled: true,
        type: 'bridge_override',
        bridgePatch: patch,
      };
    } else {
      const delta = vals.deltaUntaxed ?? -1000;
      action = {
        id,
        label: vals.label.trim() || `整车调整 ${delta >= 0 ? '+' : ''}${delta} 元（不含税）`,
        enabled: true,
        type: 'delta_total',
        deltaUntaxed: delta,
        applyBeforeProfit: vals.applyBeforeProfit !== false,
        relatedSubsystem: vals.relatedSubsystem || undefined,
      };
    }

    onAddAction(activeScenario.id, action);
    setAddActionModalOpen(false);
    actionForm.resetFields();
    message.success('已添加降本动作');
  };

  const handleSaveAsRound = () => {
    if (!evaluation || !activeScenario) return;
    const now = new Date();
    const roundName = saveRoundName.trim() || `${activeScenario.name}（转正）`;
    const newRound: BomQuoteRound = {
      ...evaluation.simulatedRound,
      id: `round-${Date.now()}`,
      name: roundName,
      date: now.toISOString().slice(0, 10),
      note: `由降本方案「${activeScenario.name}」基于「${baseRound.name}」模拟转正`,
      createdAt: now.toISOString(),
    };
    onSaveAsNewRound(newRound);
    setSaveRoundModalOpen(false);
    setSaveRoundName('');
    message.success(`已另存为新报价轮次「${roundName}」`);
  };

  const watchedType = Form.useWatch('type', actionForm) ?? 'volume_discount';
  const watchedOverrideMode = Form.useWatch('overrideMode', actionForm) ?? 'price';

  return (
    <div className="h-full min-h-0 flex flex-col gap-3 overflow-y-auto pr-1">
      {/* 顶部方案栏 */}
      <div className="rounded-lg border border-default surface-container p-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-aux text-3">当前降本方案</span>
          <Select
            size="small"
            value={activeScenario?.id}
            onChange={(v) => onSelectScenario(v)}
            placeholder="暂无方案"
            className="w-[220px]"
            options={project.scenarios.map((s) => ({
              value: s.id,
              label: `${s.name} (${s.actions.filter((a) => a.enabled).length}/${s.actions.length})`,
            }))}
          />
          <Button
            size="small"
            icon={<PlusOutlined />}
            onClick={() => setNewScenarioModalOpen(true)}
          >
            新建方案
          </Button>
          {activeScenario && (
            <Popconfirm
              title={`删除方案「${activeScenario.name}」？`}
              onConfirm={() => onDeleteScenario(activeScenario.id)}
            >
              <Button size="small" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          )}
        </div>

        {activeScenario && evaluation && (
          <Space size={8}>
            <Button
              size="small"
              icon={<PlusOutlined />}
              onClick={() => {
                actionForm.resetFields();
                actionForm.setFieldsValue({
                  type: 'volume_discount',
                  targetSubsystem: '__ALL__',
                  discountPercent: 10,
                  overrideMode: 'price',
                  applyBeforeProfit: true,
                });
                setAddActionModalOpen(true);
              }}
            >
              添加降本动作
            </Button>
            <Button
              size="small"
              type="primary"
              icon={<SaveOutlined />}
              onClick={() => {
                setSaveRoundName(`${activeScenario.name} · 模拟轮`);
                setSaveRoundModalOpen(true);
              }}
            >
              另存为新轮次
            </Button>
          </Space>
        )}
      </div>

      {!activeScenario || !evaluation ? (
        <div className="flex-1 flex items-center justify-center">
          <Alert
            type="info"
            showIcon
            title="尚未创建降本沙盘方案"
            description="点击「新建方案」即可基于当前轮次叠加阶梯折扣、零件减配、制费优化与返利测算，实时预览单车降本效果。"
          />
        </div>
      ) : (
        <>
          {/* 模拟前后 KPI 对比 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
            <div className="rounded-lg border border-default surface-container p-3.5">
              <div className="text-aux text-3">基准轮次（{baseRound.name}）</div>
              <div className="mt-1.5 text-[20px] font-semibold font-mono tabular-nums text-2">
                {fmtYuan(
                  taxDisplayMode === 'taxed'
                    ? evaluation.baseBridge.taxedTotal
                    : evaluation.baseBridge.untaxedTotal,
                )}
              </div>
              <div className="mt-1 text-caption text-3">
                {taxDisplayMode === 'taxed' ? '含税总价' : '不含税总价'}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--brand-border)] bg-brand-weak p-3.5">
              <div className="text-aux text-brand font-medium">模拟后预估总价</div>
              <div className="mt-1.5 text-[22px] font-semibold font-mono tabular-nums text-1">
                {fmtYuan(
                  taxDisplayMode === 'taxed'
                    ? evaluation.simulatedBridge.taxedTotal
                    : evaluation.simulatedBridge.untaxedTotal,
                )}
              </div>
              <div className="mt-1 text-caption text-2">
                已启用 {evaluation.effectiveActionIds.length} 项动作
              </div>
            </div>

            <div className="rounded-lg border border-default surface-container p-3.5">
              <div className="text-aux text-3">预计单车降本</div>
              <div
                className={`mt-1.5 text-[22px] font-semibold font-mono tabular-nums ${
                  evaluation.savingsTaxed > 0.01
                    ? 'text-success-text'
                    : evaluation.savingsTaxed < -0.01
                      ? 'text-danger-text'
                      : 'text-1'
                }`}
              >
                {evaluation.savingsTaxed >= 0 ? '省 ' : '增 '}
                {fmtYuan(
                  Math.abs(
                    taxDisplayMode === 'taxed'
                      ? evaluation.savingsTaxed
                      : evaluation.savingsUntaxed,
                  ),
                )}
              </div>
              <div className="mt-1 text-caption text-3 font-mono tabular-nums">
                降幅 {evaluation.savingsPercent}%
              </div>
            </div>
          </div>

          {evaluation.warnings.length > 0 && (
            <Alert
              type="warning"
              showIcon
              title="沙盘一致性提醒"
              description={
                <ul className="m-0 pl-4 space-y-0.5 text-aux">
                  {evaluation.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              }
            />
          )}

          {/* 动作卡片清单 */}
          <div className="rounded-lg border border-default surface-container p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-body font-semibold text-1">降本动作清单（按 7 步管道顺序求值）</span>
              <span className="text-caption text-3">开关即时重算，不污染基准轮次</span>
            </div>

            {activeScenario.actions.length === 0 ? (
              <div className="py-8 text-center text-aux text-3">
                暂无降本动作，点击上方「添加降本动作」开始推演。
              </div>
            ) : (
              <div className="space-y-2">
                {activeScenario.actions.map((act) => {
                  const meta = ACTION_TYPE_META[act.type];
                  return (
                    <div
                      key={act.id}
                      className={`rounded-md border px-3 py-2.5 flex items-center justify-between gap-3 ${
                        act.enabled ? 'border-default surface-inset' : 'border-default opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Switch
                          size="small"
                          checked={act.enabled}
                          onChange={() => onToggleAction(activeScenario.id, act.id)}
                        />
                        <Tag color={meta.color} className="m-0 shrink-0">
                          {meta.label}
                        </Tag>
                        <div className="min-w-0">
                          <div className="text-body font-medium text-1 truncate">{act.label}</div>
                          <div className="text-caption text-3">
                            {act.type === 'volume_discount' &&
                              `范围：${act.targetSubsystem === '__ALL__' ? '全车 BOM' : act.targetSubsystem} · 降价 ${act.discountPercent ?? 0}%`}
                            {act.type === 'override_item' &&
                              (act.overrideStatus === 'cancelled'
                                ? '状态覆写：取消该零件'
                                : `覆写不含税价：${act.overridePriceUntaxed !== undefined && act.overridePriceUntaxed !== null ? fmtYuan(round2(act.overridePriceUntaxed)) : '保持'}${act.overrideQuantity !== undefined ? ` · 用量 ${act.overrideQuantity}` : ''}`)}
                            {act.type === 'bridge_override' && '局部覆写制费、管理费或利润参数'}
                            {act.type === 'delta_total' &&
                              `不含税调整 ${act.deltaUntaxed ?? 0} 元（${act.applyBeforeProfit !== false ? '利润前扣减' : '利润后扣减'}）`}
                          </div>
                        </div>
                      </div>
                      <Button
                        type="text"
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={() => onRemoveAction(activeScenario.id, act.id)}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* 新建方案弹窗 */}
      <Modal
        title="新建降本方案"
        open={newScenarioModalOpen}
        onCancel={() => setNewScenarioModalOpen(false)}
        onOk={handleCreateScenario}
        destroyOnHidden
      >
        <div className="space-y-2 pt-2">
          <div className="text-aux text-2">将基于当前轮次「{activeRound.name}」创建独立模拟方案：</div>
          <Input
            value={newScenarioName}
            onChange={(e) => setNewScenarioName(e.target.value)}
            placeholder="例如：2000 台量产降本方案"
            onPressEnter={handleCreateScenario}
          />
        </div>
      </Modal>

      {/* 添加降本动作弹窗 */}
      <Modal
        title="添加降本动作"
        open={addActionModalOpen}
        onCancel={() => setAddActionModalOpen(false)}
        onOk={() => void handleConfirmAddAction()}
        width={520}
        destroyOnHidden
      >
        <Form form={actionForm} layout="vertical" className="pt-2">
          <Form.Item name="type" label="动作类型" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'volume_discount', label: '子系统/全车批量阶梯折扣（连乘）' },
                { value: 'override_item', label: '单件调价 / 改量 / 取消减配' },
                { value: 'bridge_override', label: '成本桥参数覆写（制费/管理/毛利率）' },
                { value: 'delta_total', label: '整车级绝对额调整（返利/打包减免）' },
              ]}
            />
          </Form.Item>

          <Form.Item name="label" label="动作名称（留空自动生成）">
            <Input placeholder="例如：感知硬件千台集采降价 15%" />
          </Form.Item>

          {watchedType === 'volume_discount' && (
            <div className="grid grid-cols-2 gap-3">
              <Form.Item name="targetSubsystem" label="作用范围">
                <Select
                  options={[
                    { value: '__ALL__', label: '全车所有有效件' },
                    ...subsystems.map((s) => ({ value: s, label: s })),
                  ]}
                />
              </Form.Item>
              <Form.Item name="discountPercent" label="降价百分比 (0~100%)">
                <InputNumber min={0} max={100} step={1} suffix="%" className="w-full" />
              </Form.Item>
            </div>
          )}

          {watchedType === 'override_item' && (
            <>
              <Form.Item
                name="targetLineId"
                label="目标零件"
                rules={[{ required: true, message: '请选择目标零件' }]}
              >
                <Select showSearch optionFilterProp="label" options={lineOptions} placeholder="选择零件" />
              </Form.Item>
              <Form.Item name="overrideMode" label="调整方式">
                <Radio.Group
                  options={[
                    { label: '调整单价 / 用量', value: 'price' },
                    { label: '取消该零件（减配）', value: 'cancel' },
                  ]}
                />
              </Form.Item>
              {watchedOverrideMode === 'price' && (
                <div className="grid grid-cols-2 gap-3">
                  <Form.Item
                    name="overridePriceDisplay"
                    label={`新报价（${taxDisplayMode === 'taxed' ? '含税' : '不含税'}, 元）`}
                  >
                    <InputNumber min={0} step={100} precision={2} className="w-full" />
                  </Form.Item>
                  <Form.Item name="overrideQuantity" label="新用量（留空不变）">
                    <InputNumber min={0} step={1} className="w-full" />
                  </Form.Item>
                </div>
              )}
            </>
          )}

          {watchedType === 'bridge_override' && (
            <div className="grid grid-cols-3 gap-3">
              <Form.Item name="manufacturingAndConsumables" label="制费与辅材(元)">
                <InputNumber min={0} step={100} className="w-full" />
              </Form.Item>
              <Form.Item name="otherOverhead" label="管理摊销(元)">
                <InputNumber min={0} step={100} className="w-full" />
              </Form.Item>
              <Form.Item name="profitRatePercent" label="毛利率(%)">
                <InputNumber min={0} max={200} step={1} className="w-full" />
              </Form.Item>
            </div>
          )}

          {watchedType === 'delta_total' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Form.Item name="deltaUntaxed" label="调整额（不含税，负数=降本）">
                  <InputNumber step={500} precision={2} className="w-full" />
                </Form.Item>
                <Form.Item name="relatedSubsystem" label="关联子系统（选填，防重算提醒）">
                  <Select
                    allowClear
                    placeholder="无"
                    options={subsystems.map((s) => ({ value: s, label: s }))}
                  />
                </Form.Item>
              </div>
              <Form.Item name="applyBeforeProfit" label="扣减时机">
                <Radio.Group
                  options={[
                    { label: '利润前扣减（同步压缩利润基数）', value: true },
                    { label: '利润后扣减（如年度返利/税前直减）', value: false },
                  ]}
                />
              </Form.Item>
            </>
          )}
        </Form>
      </Modal>

      {/* 另存为新轮次弹窗 */}
      <Modal
        title="将沙盘模拟另存为新报价轮次"
        open={saveRoundModalOpen}
        onCancel={() => setSaveRoundModalOpen(false)}
        onOk={handleSaveAsRound}
        destroyOnHidden
      >
        <div className="space-y-2 pt-2">
          <div className="text-aux text-2">
            保存后将在当前项目新增独立轮次（含税总价 {evaluation ? fmtYuan(evaluation.simulatedBridge.taxedTotal) : ''}），可直接用于「轮次对比」与导出。
          </div>
          <Input
            value={saveRoundName}
            onChange={(e) => setSaveRoundName(e.target.value)}
            placeholder="请输入新轮次名称"
            onPressEnter={handleSaveAsRound}
          />
        </div>
      </Modal>
    </div>
  );
};

export default WhatIfSandboxView;
