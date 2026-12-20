// ============================================================================
// 整车 BOM · 明细台账视图
// 严格遵循 VPW 列表区设计语言（ListToolbar + SearchInput + FacetChips(clearable) + DataTable + pagePagination）
// 支持：新增/编辑零件抽屉、打包主行删除/取消二选一保护弹窗、一键拆包、待核价/超标筛选
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  Button,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
  Tooltip,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ScissorOutlined,
  ToolOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { ENABLE_PROCESS_GUIDE } from '../../constants/featureFlags';
import ListToolbar from '../common/ListToolbar';
import SearchInput from '../common/SearchInput';
import FacetChips, { type FacetOption } from '../common/FacetChips';
import DataTable from '../common/DataTable';
import { NUMERIC_COLUMN, pagePagination } from '../common/tablePresets';
import type {
  BomCostBridgeResult,
  BomLineComputed,
  BomLineItem,
  BomLineStatus,
  BomPartType,
  BomPricingMode,
  BomTaxDisplayMode,
} from './types';
import {
  buildCanonicalKey,
  getActivePackageMembers,
  normalizeTaxedToUntaxed,
  round2,
  toDisplayAmount,
} from './engine/bomEngine';

interface BomLedgerViewProps {
  items: BomLineItem[];
  bridge: BomCostBridgeResult;
  taxDisplayMode: BomTaxDisplayMode;
  initialSubsystemFilter?: string;
  onClearInitialSubsystem?: () => void;
  onUpsertItem: (item: BomLineItem) => void;
  onDeleteItem: (lineId: string) => void;
  onCancelOrDeletePackageMaster: (
    masterId: string,
    strategy: 'cascade_cancel' | 'promote_first_member',
    deleteRow?: boolean,
  ) => void;
  onUnpackGroup: (packageGroupId: string) => void;
  onEvaluateProcess?: (item: BomLineItem) => void;
}

const SUBSYSTEM_OPTIONS = [
  '线控底盘',
  '感知硬件',
  '算力域控',
  '车身覆盖件',
  '三电电池',
  '低压线束',
  '辅材标准件',
  '其他',
];

const PART_TYPE_MAP: Record<BomPartType, string> = {
  purchased: '外购件',
  custom_molded: '开模/定制',
  standard: '标准件',
  consumable: '辅材耗材',
  other: '其他',
};

const fmtNum = (n: number | null | undefined): string => {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

interface LineFormValues {
  subsystem: string;
  name: string;
  spec?: string;
  supplier?: string;
  partType: BomPartType;
  quantity: number;
  unit: string;
  pricingMode: BomPricingMode;
  packageGroupId?: string;
  quotePriceDisplay?: number | null;
  targetPriceDisplay?: number | null;
  unitWeightKg?: number | null;
  unitPowerW?: number | null;
  status: BomLineStatus;
  remark?: string;
}

const BomLedgerView: React.FC<BomLedgerViewProps> = ({
  items,
  bridge,
  taxDisplayMode,
  initialSubsystemFilter,
  onClearInitialSubsystem,
  onUpsertItem,
  onDeleteItem,
  onCancelOrDeletePackageMaster,
  onUnpackGroup,
  onEvaluateProcess,
}) => {
  const [search, setSearch] = useState('');
  const [subsystemFilter, setSubsystemFilter] = useState<string>(initialSubsystemFilter ?? '');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<BomLineItem | null>(null);
  const [form] = Form.useForm<LineFormValues>();

  // 打包主行取消/删除二选一弹窗状态
  const [masterActionModal, setMasterActionModal] = useState<{
    master: BomLineItem;
    deleteRow: boolean;
    activeMemberCount: number;
  } | null>(null);

  React.useEffect(() => {
    if (initialSubsystemFilter) {
      setSubsystemFilter(initialSubsystemFilter);
      onClearInitialSubsystem?.();
    }
  }, [initialSubsystemFilter, onClearInitialSubsystem]);

  const subsystemChips = useMemo<FacetOption[]>(() => {
    const counts = new Map<string, number>();
    for (const c of bridge.lines) {
      const s = c.line.subsystem || '其他';
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([sub, count]) => ({
      value: sub,
      label: sub,
      count,
    }));
  }, [bridge.lines]);

  const statusChips = useMemo<FacetOption[]>(
    () => [
      { value: 'active', label: '生效', count: bridge.activeLineCount },
      { value: 'pending_verify', label: '待核价', count: bridge.pendingLineCount, tone: 'warning' },
      { value: 'cancelled', label: '已取消', count: bridge.cancelledLineCount },
      {
        value: 'over_target',
        label: '超目标价',
        count: bridge.lines.filter((c) => c.varianceUntaxed !== null && c.varianceUntaxed > 0.01).length,
        tone: 'danger',
      },
    ],
    [bridge],
  );

  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bridge.lines.filter((c) => {
      if (subsystemFilter && c.line.subsystem !== subsystemFilter) return false;
      if (statusFilter === 'over_target') {
        if (c.varianceUntaxed === null || c.varianceUntaxed <= 0.01) return false;
      } else if (statusFilter && c.effectiveStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = `${c.line.subsystem} ${c.line.name} ${c.line.spec ?? ''} ${c.line.supplier ?? ''} ${c.line.remark ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [bridge.lines, search, subsystemFilter, statusFilter]);

  const openAddDrawer = () => {
    setEditingItem(null);
    form.resetFields();
    form.setFieldsValue({
      subsystem: subsystemFilter || '感知硬件',
      partType: 'purchased',
      quantity: 1,
      unit: '个',
      pricingMode: 'unit',
      status: 'active',
    });
    setDrawerOpen(true);
  };

  const openEditDrawer = (item: BomLineItem) => {
    setEditingItem(item);
    const rawQuoteUntaxed =
      item.pricingMode === 'package_master'
        ? item.packageTotalQuoteUntaxed ?? null
        : item.unitQuotePriceUntaxed;
    const rawTargetUntaxed =
      item.pricingMode === 'package_master'
        ? item.packageTotalTargetUntaxed ?? null
        : item.unitTargetPriceUntaxed ?? null;

    form.setFieldsValue({
      subsystem: item.subsystem,
      name: item.name,
      spec: item.spec,
      supplier: item.supplier,
      partType: item.partType,
      quantity: item.quantity,
      unit: item.unit,
      pricingMode: item.pricingMode,
      packageGroupId: item.packageGroupId,
      quotePriceDisplay:
        rawQuoteUntaxed !== null
          ? toDisplayAmount(rawQuoteUntaxed, taxDisplayMode, bridge.taxRate)
          : null,
      targetPriceDisplay:
        rawTargetUntaxed !== null
          ? toDisplayAmount(rawTargetUntaxed, taxDisplayMode, bridge.taxRate)
          : null,
      unitWeightKg: item.unitWeightKg ?? null,
      unitPowerW: item.unitPowerW ?? null,
      status: item.status,
      remark: item.remark,
    });
    setDrawerOpen(true);
  };

  const handleSaveDrawer = async () => {
    const vals = await form.validateFields();

    // 若把打包主行改为 cancelled，走二选一确认弹窗
    if (
      editingItem &&
      editingItem.pricingMode === 'package_master' &&
      editingItem.status !== 'cancelled' &&
      vals.status === 'cancelled' &&
      editingItem.packageGroupId
    ) {
      const activeMembers = getActivePackageMembers(items, editingItem.packageGroupId);
      setDrawerOpen(false);
      setMasterActionModal({
        master: editingItem,
        deleteRow: false,
        activeMemberCount: activeMembers.length,
      });
      return;
    }

    const toUntaxed = (v: number | null | undefined): number | null => {
      if (v === null || v === undefined || !Number.isFinite(v)) return null;
      return taxDisplayMode === 'taxed' ? normalizeTaxedToUntaxed(v, bridge.taxRate) : v;
    };

    const quoteUntaxed = toUntaxed(vals.quotePriceDisplay);
    const targetUntaxed = toUntaxed(vals.targetPriceDisplay);

    const nextItem: BomLineItem = {
      id: editingItem?.id ?? `line-${Date.now()}`,
      canonicalKey:
        editingItem?.canonicalKey ?? buildCanonicalKey(vals.subsystem, vals.name, vals.spec),
      subsystem: vals.subsystem,
      name: vals.name.trim(),
      spec: vals.spec?.trim() || undefined,
      supplier: vals.supplier?.trim() || undefined,
      partType: vals.partType,
      quantity: vals.quantity,
      unit: vals.unit.trim() || '个',
      pricingMode: vals.pricingMode,
      packageGroupId:
        vals.pricingMode === 'unit' ? undefined : vals.packageGroupId?.trim() || editingItem?.packageGroupId,
      packageTotalQuoteUntaxed: vals.pricingMode === 'package_master' ? quoteUntaxed : undefined,
      packageTotalTargetUntaxed: vals.pricingMode === 'package_master' ? targetUntaxed : undefined,
      unitQuotePriceUntaxed: vals.pricingMode === 'unit' ? quoteUntaxed : null,
      unitTargetPriceUntaxed: vals.pricingMode === 'unit' ? targetUntaxed : editingItem?.unitTargetPriceUntaxed,
      unitWeightKg: vals.unitWeightKg ?? null,
      unitPowerW: vals.unitPowerW ?? null,
      status: vals.status,
      remark: vals.remark?.trim() || undefined,
      packageMemberCancelledWarning: editingItem?.packageMemberCancelledWarning,
      sourceRowIndex: editingItem?.sourceRowIndex,
    };

    onUpsertItem(nextItem);
    setDrawerOpen(false);
    message.success(editingItem ? '零件已更新' : '已新增零件');
  };

  const handleRequestDelete = (line: BomLineItem) => {
    if (line.pricingMode === 'package_master' && line.packageGroupId) {
      const activeMembers = getActivePackageMembers(items, line.packageGroupId);
      setMasterActionModal({
        master: line,
        deleteRow: true,
        activeMemberCount: activeMembers.length,
      });
      return;
    }
    onDeleteItem(line.id);
    message.success(`已删除「${line.name}」`);
  };

  const taxUnitLabel = taxDisplayMode === 'taxed' ? '含税' : '不含税';

  const columns: ColumnsType<BomLineComputed> = [
    {
      title: '子系统',
      dataIndex: ['line', 'subsystem'],
      width: 110,
      ellipsis: true,
    },
    {
      title: '零件名称 / 型号规格',
      key: 'nameSpec',
      width: 240,
      render: (_, record) => {
        const l = record.line;
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`font-medium ${record.effectiveStatus === 'cancelled' ? 'line-through text-3' : 'text-1'}`}>
                {l.name}
              </span>
              {l.pricingMode === 'package_master' && (
                <Tag color="geekblue" className="m-0">
                  打包主行
                </Tag>
              )}
              {l.pricingMode === 'package_member' && (
                <Tag className="m-0">打包子行</Tag>
              )}
              {l.packageMemberCancelledWarning && l.pricingMode === 'package_master' && (
                <Tooltip title="同打包组内有成员已取消或主行已变更，建议核对打包总价或一键拆包">
                  <Tag color="warning" icon={<WarningOutlined />} className="m-0">
                    需重核包价
                  </Tag>
                </Tooltip>
              )}
            </div>
            {l.spec && <div className="text-caption text-3 truncate">{l.spec}</div>}
          </div>
        );
      },
    },
    {
      title: '属性',
      key: 'partType',
      width: 92,
      render: (_, r) => <span className="text-aux text-2">{PART_TYPE_MAP[r.line.partType] ?? '其他'}</span>,
    },
    {
      title: '用量',
      key: 'qty',
      width: 82,
      ...NUMERIC_COLUMN,
      render: (_, r) => (
        <span className="font-mono tabular-nums">
          {r.line.quantity} {r.line.unit}
        </span>
      ),
    },
    {
      title: `报价小计(${taxUnitLabel})`,
      key: 'quoteSub',
      width: 136,
      ...NUMERIC_COLUMN,
      sorter: (a, b) => a.quoteSubtotalUntaxed - b.quoteSubtotalUntaxed,
      render: (_, r) => {
        if (r.line.pricingMode === 'package_member') {
          return <span className="text-caption text-3">归入主行</span>;
        }
        if (r.effectiveStatus === 'cancelled') {
          return <span className="text-caption text-3 font-mono tabular-nums">¥0.00</span>;
        }
        const display = toDisplayAmount(r.quoteSubtotalUntaxed, taxDisplayMode, bridge.taxRate);
        return (
          <div className="font-mono tabular-nums">
            <span className="font-medium text-1">{fmtNum(display)}</span>
            {r.usedTargetEstimate && (
              <div className="text-caption text-warning-text">按目标价估算</div>
            )}
          </div>
        );
      },
    },
    {
      title: `目标价(${taxUnitLabel})`,
      key: 'targetSub',
      width: 120,
      ...NUMERIC_COLUMN,
      render: (_, r) => {
        if (r.line.pricingMode === 'package_member' || r.targetSubtotalUntaxed === null) {
          return <span className="text-3">-</span>;
        }
        const display = toDisplayAmount(r.targetSubtotalUntaxed, taxDisplayMode, bridge.taxRate);
        return <span className="font-mono tabular-nums text-2">{fmtNum(display)}</span>;
      },
    },
    {
      title: '超目标差额',
      key: 'variance',
      width: 118,
      ...NUMERIC_COLUMN,
      sorter: (a, b) => (a.varianceUntaxed ?? -Infinity) - (b.varianceUntaxed ?? -Infinity),
      render: (_, r) => {
        if (r.varianceUntaxed === null) return <span className="text-3">-</span>;
        const display = toDisplayAmount(r.varianceUntaxed, taxDisplayMode, bridge.taxRate);
        const cls =
          display > 0.01 ? 'text-danger-text' : display < -0.01 ? 'text-success-text' : 'text-3';
        return (
          <span className={`font-mono tabular-nums ${cls}`}>
            {display > 0 ? '+' : ''}
            {fmtNum(display)}
          </span>
        );
      },
    },
    {
      title: '重/功',
      key: 'phys',
      width: 105,
      ...NUMERIC_COLUMN,
      render: (_, r) => (
        <span className="text-caption font-mono tabular-nums text-2">
          {r.weightSubtotalKg > 0 ? `${round2(r.weightSubtotalKg)}kg` : '-'} /{' '}
          {r.powerSubtotalW > 0 ? `${round2(r.powerSubtotalW)}W` : '-'}
        </span>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 86,
      render: (_, r) => {
        if (r.effectiveStatus === 'cancelled') return <Tag className="m-0">已取消</Tag>;
        if (r.effectiveStatus === 'pending_verify') {
          return (
            <Tooltip title={r.line.formulaCacheMissing ? 'Excel 公式缓存为空，已回退待核价' : '当前无有效报价'}>
              <Tag color="warning" className="m-0">
                待核价
              </Tag>
            </Tooltip>
          );
        }
        return (
          <Tag color="success" className="m-0">
            生效
          </Tag>
        );
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: ENABLE_PROCESS_GUIDE ? 136 : 112,
      fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          {ENABLE_PROCESS_GUIDE && onEvaluateProcess && r.effectiveStatus !== 'cancelled' && (
            <Tooltip title="工艺评估与开模 ROI 测算">
              <Button
                type="text"
                size="small"
                icon={<ToolOutlined />}
                onClick={() => onEvaluateProcess(r.line)}
              />
            </Tooltip>
          )}
          <Tooltip title="编辑零件">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openEditDrawer(r.line)}
            />
          </Tooltip>
          {r.line.pricingMode === 'package_master' && r.line.packageGroupId && (
            <Popconfirm
              title="一键拆包？"
              description="拆包后同组零件恢复为独立单价行，需重新核对各件单价。"
              onConfirm={() => {
                onUnpackGroup(r.line.packageGroupId!);
                message.success('已拆包为独立计价行');
              }}
            >
              <Tooltip title="一键拆包">
                <Button type="text" size="small" icon={<ScissorOutlined />} />
              </Tooltip>
            </Popconfirm>
          )}
          {r.line.pricingMode === 'package_master' ? (
            <Tooltip title="删除打包主行">
              <Button
                type="text"
                size="small"
                danger
                icon={<DeleteOutlined />}
                onClick={() => handleRequestDelete(r.line)}
              />
            </Tooltip>
          ) : (
            <Popconfirm
              title={`删除「${r.line.name}」？`}
              onConfirm={() => handleRequestDelete(r.line)}
            >
              <Tooltip title="删除零件">
                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
              </Tooltip>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const pricingModeWatched = Form.useWatch('pricingMode', form);

  return (
    <div className="h-full min-h-0 flex flex-col">
      <ListToolbar
        title="BOM 成本台账"
        count={{ shown: filteredLines.length, total: bridge.lines.length }}
        fill
        actions={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openAddDrawer}>
            新增零件
          </Button>
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="搜索零件名、规格、供应商、备注…"
              width="md"
            />
            <FacetChips
              options={statusChips}
              value={statusFilter}
              onChange={setStatusFilter}
              clearable
            />
            {subsystemChips.length > 0 && (
              <FacetChips
                options={subsystemChips}
                value={subsystemFilter}
                onChange={setSubsystemFilter}
                clearable
              />
            )}
          </div>
        }
      >
        <DataTable<BomLineComputed>
          dataSource={filteredLines}
          columns={columns}
          rowKey={(r) => r.line.id}
          scrollX={1200}
          fill
          pagination={pagePagination()}
          resetPageKey={`${search}|${subsystemFilter}|${statusFilter}`}
        />
      </ListToolbar>

      {/* 新增 / 编辑零件抽屉 */}
      <Drawer
        title={editingItem ? `编辑零件 · ${editingItem.name}` : '新增 BOM 零件'}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width={480}
        destroyOnHidden
        extra={
          <Space>
            <Button onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button type="primary" onClick={() => void handleSaveDrawer()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" size="middle">
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="subsystem" label="一级子系统" rules={[{ required: true, message: '请选择子系统' }]}>
              <Select
                options={SUBSYSTEM_OPTIONS.map((s) => ({ label: s, value: s }))}
              />
            </Form.Item>
            <Form.Item name="partType" label="零件属性" rules={[{ required: true }]}>
              <Select
                options={[
                  { label: '外购件', value: 'purchased' },
                  { label: '开模/定制件', value: 'custom_molded' },
                  { label: '标准件', value: 'standard' },
                  { label: '辅材耗材', value: 'consumable' },
                  { label: '其他', value: 'other' },
                ]}
              />
            </Form.Item>
          </div>

          <Form.Item name="name" label="零件名称" rules={[{ required: true, message: '请输入零件名称' }]}>
            <Input placeholder="例如：主激光雷达" />
          </Form.Item>

          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="spec" label="型号规格">
              <Input placeholder="品牌 / 型号 / 规格" />
            </Form.Item>
            <Form.Item name="supplier" label="供应商">
              <Input placeholder="供应商名称" />
            </Form.Item>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Form.Item name="quantity" label="单车用量" rules={[{ required: true }]}>
              <InputNumber min={0} step={1} className="w-full" />
            </Form.Item>
            <Form.Item name="unit" label="单位" rules={[{ required: true }]}>
              <Input placeholder="个/套" />
            </Form.Item>
            <Form.Item name="status" label="状态" rules={[{ required: true }]}>
              <Select
                options={[
                  { label: '生效', value: 'active' },
                  { label: '待核价', value: 'pending_verify' },
                  { label: '已取消', value: 'cancelled' },
                ]}
              />
            </Form.Item>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="pricingMode" label="计价模式" rules={[{ required: true }]}>
              <Select
                options={[
                  { label: '独立单价', value: 'unit' },
                  { label: '打包主行（承接包价）', value: 'package_master' },
                  { label: '打包子行（归入主行）', value: 'package_member' },
                ]}
              />
            </Form.Item>
            {pricingModeWatched !== 'unit' && (
              <Form.Item name="packageGroupId" label="打包组 ID">
                <Input placeholder="例如：pkg-body-01" />
              </Form.Item>
            )}
          </div>

          {pricingModeWatched !== 'package_member' && (
            <div className="grid grid-cols-2 gap-3">
              <Form.Item
                name="quotePriceDisplay"
                label={
                  pricingModeWatched === 'package_master'
                    ? `打包总报价(${taxUnitLabel},元)`
                    : `单件报价(${taxUnitLabel},元)`
                }
              >
                <InputNumber min={0} step={100} precision={2} className="w-full" placeholder="留空即待核价" />
              </Form.Item>
              <Form.Item
                name="targetPriceDisplay"
                label={
                  pricingModeWatched === 'package_master'
                    ? `打包目标价(${taxUnitLabel},元)`
                    : `单件目标价(${taxUnitLabel},元)`
                }
              >
                <InputNumber min={0} step={100} precision={2} className="w-full" placeholder="选填" />
              </Form.Item>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="unitWeightKg" label="单件自重 (kg)">
              <InputNumber min={0} step={0.5} precision={2} className="w-full" />
            </Form.Item>
            <Form.Item name="unitPowerW" label="单件额定功耗 (W)">
              <InputNumber min={0} step={1} precision={1} className="w-full" />
            </Form.Item>
          </div>

          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} placeholder="议价备注、替代方案说明等" />
          </Form.Item>
        </Form>
      </Drawer>

      {/* 打包主行删除/取消二选一弹窗 */}
      <Modal
        title={masterActionModal?.deleteRow ? '删除打包主行' : '取消打包主行'}
        open={Boolean(masterActionModal)}
        onCancel={() => setMasterActionModal(null)}
        footer={null}
        destroyOnHidden
      >
        {masterActionModal && (
          <div className="space-y-3">
            <div className="text-body text-2">
              「{masterActionModal.master.name}」是打包组{' '}
              <span className="font-mono text-1">{masterActionModal.master.packageGroupId}</span>{' '}
              的主行（当前仍有 {masterActionModal.activeMemberCount} 个有效子行）。请选择处理方式：
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <Button
                danger
                onClick={() => {
                  onCancelOrDeletePackageMaster(
                    masterActionModal.master.id,
                    'cascade_cancel',
                    masterActionModal.deleteRow,
                  );
                  setMasterActionModal(null);
                  message.success('已级联取消整个打包组');
                }}
              >
                级联取消同组全部成员（整包清零）
              </Button>
              {masterActionModal.activeMemberCount > 0 && (
                <Button
                  type="primary"
                  onClick={() => {
                    onCancelOrDeletePackageMaster(
                      masterActionModal.master.id,
                      'promote_first_member',
                      masterActionModal.deleteRow,
                    );
                    setMasterActionModal(null);
                    message.warning('已提拔首位有效子行承接打包总价，请核对重算包价');
                  }}
                >
                  提拔首位有效子行承接打包总价（并打上重核预警）
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default BomLedgerView;
