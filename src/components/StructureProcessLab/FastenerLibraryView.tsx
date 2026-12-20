// ============================================================================
// VPW Phase 2「结构工艺」视图 ③：标准件与连接防错库
// - 上半区：5 条确定性防错推荐顾问（DIN 25201 / 频繁拆装 / 冷焊咬死 / 承重强度 / 电偶腐蚀）
// - 下半区：团队优选白名单 CRUD 台账 + JSON 备份导入/导出（严格遵守 R1–R22 列表规范）
// ============================================================================

import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Form,
  Input,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  StopOutlined,
} from '@ant-design/icons';
import ListToolbar from '../common/ListToolbar';
import SearchInput from '../common/SearchInput';
import FacetChips, { type FacetOption } from '../common/FacetChips';
import DataTable from '../common/DataTable';
import ExportActionButton from '../common/ExportActionButton';
import { pagePagination } from '../common/tablePresets';
import { saveTextFileCrossPlatform } from '../BomCostLab/engine/bomReportBuilder';
import { evaluateFastenerRules } from './engine/fastenerRules';
import { useWhitelistStore } from './useWhitelistStore';
import type {
  EnvironmentClass,
  FastenerMaterialPair,
  LoadClass,
  ServiceFrequency,
  StandardPartCategory,
  StandardPartWhitelistItem,
  TemperatureClass,
  VibrationLevel,
} from './types';

const CATEGORY_LABELS: Record<StandardPartCategory, string> = {
  bolt: '螺栓 / 螺钉',
  nut: '锁紧螺母',
  washer: '防松垫圈',
  insert: '热熔 / 压铆嵌件',
  gasket_seal: '密封圈 / 胶条',
  vent_valve: '防水透气阀',
  cable_gland: '防水格兰头',
};

interface WhitelistFormValues {
  category: StandardPartCategory;
  name: string;
  standardNo: string;
  sizeSpec: string;
  materialGrade: string;
  surfaceFinish: string;
  torqueNm?: string;
  typicalUse: string;
  forbidden?: boolean;
  remark?: string;
}

const FastenerLibraryView: React.FC = () => {
  // 防错顾问输入
  const [vibration, setVibration] = useState<VibrationLevel>('chassis_high');
  const [serviceFrequency, setServiceFrequency] = useState<ServiceFrequency>('periodic');
  const [tempClass, setTempClass] = useState<TemperatureClass>('ambient');
  const [loadClass, setLoadClass] = useState<LoadClass>('structural');
  const [environment, setEnvironment] = useState<EnvironmentClass>('outdoor_rain');
  const [materialPair, setMaterialPair] = useState<FastenerMaterialPair>('carbon_steel_dacromet_on_steel');
  const [paintedOrSoftSurface, setPaintedOrSoftSurface] = useState<boolean>(false);

  const advisorResult = useMemo(
    () =>
      evaluateFastenerRules({
        vibration,
        serviceFrequency,
        tempClass,
        loadClass,
        environment,
        materialPair,
        paintedOrSoftSurface,
      }),
    [vibration, serviceFrequency, tempClass, loadClass, environment, materialPair, paintedOrSoftSurface],
  );

  // 白名单 Store
  const {
    items,
    storageQuotaWarning,
    clearStorageQuotaWarning,
    upsertItem,
    deleteItem,
    exportSnapshot,
    importJson,
  } = useWhitelistStore();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<StandardPartWhitelistItem | null>(null);
  const [form] = Form.useForm<WhitelistFormValues>();
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const categoryOptions = useMemo<FacetOption[]>(() => {
    const counts = new Map<StandardPartCategory, number>();
    for (const item of items) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    return (Object.keys(CATEGORY_LABELS) as StandardPartCategory[])
      .filter((k) => (counts.get(k) ?? 0) > 0)
      .map((k) => ({
        value: k,
        label: CATEGORY_LABELS[k],
        count: counts.get(k) ?? 0,
      }));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter && item.category !== categoryFilter) return false;
      if (!q) return true;
      const hay = `${item.name} ${item.standardNo} ${item.sizeSpec} ${item.materialGrade} ${item.typicalUse} ${item.remark ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, search, categoryFilter]);

  const openAddDrawer = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({
      category: 'bolt',
      forbidden: false,
    });
    setDrawerOpen(true);
  };

  const openEditDrawer = (item: StandardPartWhitelistItem) => {
    setEditing(item);
    form.setFieldsValue({
      category: item.category,
      name: item.name,
      standardNo: item.standardNo,
      sizeSpec: item.sizeSpec,
      materialGrade: item.materialGrade,
      surfaceFinish: item.surfaceFinish,
      torqueNm: item.torqueNm,
      typicalUse: item.typicalUse,
      forbidden: Boolean(item.forbidden),
      remark: item.remark,
    });
    setDrawerOpen(true);
  };

  const handleSaveDrawer = async () => {
    const vals = await form.validateFields();
    const now = new Date();
    upsertItem({
      id: editing?.id ?? `wl-${now.getTime()}`,
      category: vals.category,
      name: vals.name.trim(),
      standardNo: vals.standardNo.trim(),
      sizeSpec: vals.sizeSpec.trim(),
      materialGrade: vals.materialGrade.trim(),
      surfaceFinish: vals.surfaceFinish.trim(),
      torqueNm: vals.torqueNm?.trim() || undefined,
      typicalUse: vals.typicalUse.trim(),
      forbidden: Boolean(vals.forbidden),
      remark: vals.remark?.trim() || undefined,
      updatedAt: now.toISOString().slice(0, 10),
    });
    setDrawerOpen(false);
    message.success(editing ? '标准件条目已更新' : '已加入团队优选白名单');
  };

  const handleExportCsv = async () => {
    const headers = ['类型', '状态', '名称', '标准号', '规格', '材质等级', '表面处理', '推荐扭矩', '典型部位', '备注'];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = filteredItems.map((i) =>
      [
        CATEGORY_LABELS[i.category],
        i.forbidden ? '禁用警示' : '优选',
        i.name,
        i.standardNo,
        i.sizeSpec,
        i.materialGrade,
        i.surfaceFinish,
        i.torqueNm ?? '-',
        i.typicalUse,
        i.remark ?? '',
      ]
        .map(esc)
        .join(','),
    );
    const csv = `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
    const ok = await saveTextFileCrossPlatform(
      csv,
      `VPW_标准件优选白名单_${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8',
      'CSV 表格',
      ['csv'],
    );
    if (ok) message.success('已导出标准件白名单 CSV');
  };

  const handleExportJson = async () => {
    const snap = exportSnapshot();
    const ok = await saveTextFileCrossPlatform(
      JSON.stringify(snap, null, 2),
      `VPW_标准件白名单备份_${new Date().toISOString().slice(0, 10)}.json`,
      'application/json;charset=utf-8',
      'JSON 备份',
      ['json'],
    );
    if (ok) {
      clearStorageQuotaWarning();
      message.success('已导出白名单 JSON 备份');
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const res = importJson(parsed);
      if (res.ok) message.success('标准件白名单备份已恢复');
      else message.error(res.error ?? '备份校验失败');
    } catch {
      message.error('无法解析 JSON 文件');
    }
    e.target.value = '';
  };

  const columns: ColumnsType<StandardPartWhitelistItem> = [
    {
      title: '类别',
      key: 'category',
      width: 118,
      render: (_, r) => <Tag className="m-0">{CATEGORY_LABELS[r.category]}</Tag>,
    },
    {
      title: '名称 / 标准号',
      key: 'name',
      width: 220,
      render: (_, r) => (
        <div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-medium text-1">{r.name}</span>
            {r.forbidden ? (
              <Tag color="error" icon={<StopOutlined />} className="m-0">
                禁用警示
              </Tag>
            ) : (
              <Tag color="success" icon={<CheckCircleOutlined />} className="m-0">
                优选
              </Tag>
            )}
          </div>
          <div className="text-caption font-mono text-3">{r.standardNo}</div>
        </div>
      ),
    },
    {
      title: '规格',
      dataIndex: 'sizeSpec',
      width: 120,
      render: (v: string) => <span className="font-mono text-aux text-2">{v}</span>,
    },
    {
      title: '材质与防腐',
      key: 'mat',
      width: 190,
      render: (_, r) => (
        <div className="text-caption">
          <div className="text-1">{r.materialGrade}</div>
          <div className="text-3">{r.surfaceFinish}</div>
        </div>
      ),
    },
    {
      title: '参考扭矩',
      dataIndex: 'torqueNm',
      width: 110,
      render: (v?: string) => <span className="font-mono text-caption text-2">{v || '-'}</span>,
    },
    {
      title: '典型应用 / 防错说明',
      key: 'use',
      width: 240,
      render: (_, r) => (
        <div className="text-caption">
          <div className="text-2">{r.typicalUse}</div>
          {r.remark && <div className="text-3 mt-0.5">{r.remark}</div>}
        </div>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 88,
      fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          <Tooltip title="编辑条目">
            <Button type="text" size="small" icon={<EditOutlined />} onClick={() => openEditDrawer(r)} />
          </Tooltip>
          <Popconfirm title={`删除「${r.name}」？`} onConfirm={() => deleteItem(r.id)}>
            <Tooltip title="删除条目">
              <Button type="text" size="small" danger icon={<DeleteOutlined />} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div className="h-full min-h-0 flex flex-col gap-3 overflow-y-auto pr-0.5">
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => void handleImportJson(e)}
      />

      {storageQuotaWarning && (
        <Alert
          type="warning"
          showIcon
          closable
          onClose={clearStorageQuotaWarning}
          title="本地存储空间不足，白名单修改仅保留在内存中，请尽快导出 JSON 备份"
        />
      )}

      {/* A. 防松与材料配对防错顾问 */}
      <div className="rounded-lg border border-default surface-container p-3.5 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-aux font-semibold text-1">
            连接与防松防错决策顾问（DIN 25201 / 冷焊咬死 / 电偶腐蚀 / 强度等级校核）
          </span>
          <span className="inline-flex items-center gap-1.5 text-caption text-2">
            <Switch size="small" checked={paintedOrSoftSurface} onChange={setPaintedOrSoftSurface} />
            <span>铝件 / 喷漆面（防啃伤防腐层）</span>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          <div className="space-y-1">
            <div className="text-caption text-2">振动等级</div>
            <Select
              size="small"
              className="w-full"
              value={vibration}
              onChange={setVibration}
              options={[
                { value: 'chassis_high', label: '底盘高振 / 悬架 / 车顶雷达（高风险）' },
                { value: 'body_medium', label: '车身中振 / 覆盖件支架' },
                { value: 'static_low', label: '舱内静态低振' },
              ]}
            />
          </div>

          <div className="space-y-1">
            <div className="text-caption text-2">紧固件与基体配对</div>
            <Select
              size="small"
              className="w-full"
              value={materialPair}
              onChange={setMaterialPair}
              options={[
                { value: 'carbon_steel_dacromet_on_steel', label: '达克罗碳钢螺栓 + 钢结构' },
                { value: 'carbon_steel_dacromet_on_al', label: '达克罗碳钢螺栓 + 铝合金' },
                { value: 'ss304_on_ss304', label: '304 不锈钢 + 304 不锈钢' },
                { value: 'ss316_on_ss316', label: '316 不锈钢 + 316 不锈钢' },
                { value: 'ss304_on_al', label: '304 不锈钢 + 铝合金' },
                { value: 'ss316_on_al', label: '316 不锈钢 + 铝合金' },
                { value: 'carbon_steel_on_plastic_insert', label: '碳钢螺钉 + 塑料热熔铜螺母' },
              ]}
            />
          </div>

          <div className="space-y-1">
            <div className="text-caption text-2">载荷等级 / 拆装频次 / 温度 / 环境</div>
            <div className="grid grid-cols-2 gap-1.5">
              <Select
                size="small"
                value={loadClass}
                onChange={setLoadClass}
                options={[
                  { value: 'structural', label: '主承重结构' },
                  { value: 'secondary', label: '次承重支架' },
                  { value: 'non_structural', label: '非承重外罩' },
                ]}
              />
              <Select
                size="small"
                value={serviceFrequency}
                onChange={setServiceFrequency}
                options={[
                  { value: 'once', label: '一次装配' },
                  { value: 'periodic', label: '定期维保' },
                  { value: 'frequent', label: '频繁快拆' },
                ]}
              />
              <Select
                size="small"
                value={tempClass}
                onChange={setTempClass}
                options={[
                  { value: 'ambient', label: '常温 ≤80°C' },
                  { value: 'warm', label: '温升 80–120°C' },
                  { value: 'high', label: '高温 >120°C' },
                ]}
              />
              <Select
                size="small"
                value={environment}
                onChange={setEnvironment}
                options={[
                  { value: 'indoor_dry', label: '舱内干燥' },
                  { value: 'outdoor_rain', label: '户外淋雨' },
                  { value: 'salt_spray', label: '沿海/融雪盐雾' },
                ]}
              />
            </div>
          </div>
        </div>

        {/* 推荐结果与禁用项 */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          <div className="rounded-md border border-default surface-inset p-3 space-y-1.5">
            <div className="text-caption font-semibold text-brand">推荐紧固与防松方案</div>
            <div className="text-aux font-medium text-1">{advisorResult.recommendedSpec}</div>
            <ul className="m-0 pl-4 space-y-0.5 text-caption text-2">
              {advisorResult.recommendedAntiLoose.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>

          <div className="rounded-md border border-default surface-inset p-3 space-y-1.5">
            <div className="text-caption font-semibold text-danger-text">本工况明确禁用项</div>
            {advisorResult.forbiddenItems.length === 0 ? (
              <div className="text-caption text-3">当前组合未触发禁用红线，请遵循常规扭矩规范。</div>
            ) : (
              <ul className="m-0 pl-4 space-y-0.5 text-caption text-danger-text">
                {advisorResult.forbiddenItems.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {advisorResult.alerts.length > 0 && (
          <div className="space-y-2">
            {advisorResult.alerts.map((alert) => (
              <Alert
                key={alert.id}
                type={alert.severity === 'danger' ? 'error' : alert.severity}
                showIcon
                title={alert.title}
                description={
                  <div className="text-caption space-y-0.5">
                    <div>{alert.detail}</div>
                    <div className="font-medium text-1">推荐对策：{alert.mitigation}</div>
                  </div>
                }
              />
            ))}
          </div>
        )}
      </div>

      {/* B. 团队标准件优选白名单台账 */}
      <div className="min-h-[360px] flex-1 flex flex-col">
        <ListToolbar
          title="团队标准件优选白名单"
          count={{ shown: filteredItems.length, total: items.length }}
          fill
          actions={
            <Space size={8}>
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openAddDrawer}>
                新增标准件
              </Button>
              <ExportActionButton
                size="small"
                items={[
                  { key: 'csv', label: '导出 CSV', onClick: () => void handleExportCsv() },
                  { key: 'json-out', label: '导出 JSON 备份', onClick: () => void handleExportJson() },
                  { key: 'json-in', label: '导入 JSON 备份', onClick: () => jsonInputRef.current?.click() },
                ]}
              />
            </Space>
          }
          filters={
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="搜索名称、标准号（DIN/ISO）、规格、用途…"
                width="md"
              />
              <FacetChips
                options={categoryOptions}
                value={categoryFilter}
                onChange={setCategoryFilter}
                clearable
              />
            </div>
          }
        >
          <DataTable<StandardPartWhitelistItem>
            dataSource={filteredItems}
            columns={columns}
            rowKey="id"
            scrollX={1080}
            fill
            pagination={pagePagination()}
            resetPageKey={`${search}|${categoryFilter}`}
          />
        </ListToolbar>
      </div>

      {/* 新增 / 编辑标准件抽屉 */}
      <Drawer
        title={editing ? `编辑标准件 · ${editing.name}` : '新增团队优选标准件'}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width={460}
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
        <Form form={form} layout="vertical">
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="category" label="标准件类别" rules={[{ required: true }]}>
              <Select
                options={(Object.keys(CATEGORY_LABELS) as StandardPartCategory[]).map((k) => ({
                  value: k,
                  label: CATEGORY_LABELS[k],
                }))}
              />
            </Form.Item>
            <Form.Item name="forbidden" label="是否为禁用警示项" valuePropName="checked">
              <Switch checkedChildren="禁用警示" unCheckedChildren="优选" />
            </Form.Item>
          </div>
          <Form.Item name="name" label="标准件名称" rules={[{ required: true, message: '请输入名称' }]}>
            <Input placeholder="例如：楔形防松垫圈" />
          </Form.Item>
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="standardNo" label="标准号 / 品牌型号" rules={[{ required: true, message: '请输入标准号' }]}>
              <Input placeholder="例如：DIN 25201 / Nord-Lock" />
            </Form.Item>
            <Form.Item name="sizeSpec" label="规格尺寸" rules={[{ required: true, message: '请输入规格' }]}>
              <Input placeholder="例如：M8 × 25" />
            </Form.Item>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Form.Item name="materialGrade" label="材质 / 性能等级" rules={[{ required: true }]}>
              <Input placeholder="例如：10.9 级合金钢" />
            </Form.Item>
            <Form.Item name="surfaceFinish" label="表面防腐处理" rules={[{ required: true }]}>
              <Input placeholder="例如：达克罗 ≥720h" />
            </Form.Item>
          </div>
          <Form.Item name="torqueNm" label="参考拧紧扭矩">
            <Input placeholder="例如：25 ± 2 N·m" />
          </Form.Item>
          <Form.Item name="typicalUse" label="典型适用部位" rules={[{ required: true }]}>
            <Input placeholder="例如：车顶激光雷达底座、底盘域控支架" />
          </Form.Item>
          <Form.Item name="remark" label="防错备注">
            <Input.TextArea rows={2} placeholder="如涂胶要求、禁用说明等" />
          </Form.Item>
        </Form>
      </Drawer>
    </div>
  );
};

export default FastenerLibraryView;
