import React, { useRef, useState } from 'react';
import { Alert, Button, Input, InputNumber, Modal, Select, Switch, message } from 'antd';
import { DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import DataTable from '../../common/DataTable';
import { MODAL_TABLE_SCROLL_Y, compactPagination } from '../../common/tablePresets';
import {
  DEFAULT_LV_ACCESSORY_DEVICES,
  parseLvAccessoryWorkbook,
  sumLvDevicesContinuousWatts,
} from '../engine/accessoryParser';
import type { AccessoryParseResult, LvAccessoryDevice, LvWorkType } from '../types';

export interface AccessoryDetailModalProps {
  open: boolean;
  devices: LvAccessoryDevice[];
  onCancel: () => void;
  onConfirm: (nextDevices: LvAccessoryDevice[], switchToDetail: boolean) => void;
}

const AccessoryDetailModalBody: React.FC<{
  initialDevices: LvAccessoryDevice[];
  onCancel: () => void;
  onConfirm: (nextDevices: LvAccessoryDevice[], switchToDetail: boolean) => void;
}> = ({ initialDevices, onCancel, onConfirm }) => {
  const [draft, setDraft] = useState<LvAccessoryDevice[]>(() =>
    initialDevices.map((d) => ({ ...d })),
  );
  const [importPreview, setImportPreview] = useState<AccessoryParseResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const totalContinuousW = sumLvDevicesContinuousWatts(draft);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseLvAccessoryWorkbook(buffer);
      setImportPreview(parsed);
      if (parsed.valid) {
        setDraft(parsed.devices);
        message.success(
          `已解析工作表「${parsed.sheetName}」共 ${parsed.devices.length} 项设备，连续功耗 ${parsed.totalContinuousWatts.toFixed(2)} W`,
        );
      } else {
        message.error(parsed.errors[0] ?? 'Excel 解析失败');
      }
    } catch (err) {
      message.error(`读取文件失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const updateRow = <K extends keyof LvAccessoryDevice>(
    id: string,
    field: K,
    value: LvAccessoryDevice[K],
  ) => {
    setDraft((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  };

  const handleAddRow = () => {
    setDraft((prev) => [
      ...prev,
      {
        id: `lv-custom-${Date.now()}`,
        name: '新增低压设备',
        workType: 'continuous',
        ratedWatts: 10,
        dutyCycle: 1,
        enabled: true,
      },
    ]);
  };

  const handleResetDefault = () => {
    setDraft(DEFAULT_LV_ACCESSORY_DEVICES.map((d) => ({ ...d })));
    setImportPreview(null);
    message.info('已恢复默认 34 项低压设备底表（781.821 W）');
  };

  const columns: ColumnsType<LvAccessoryDevice> = [
    {
      title: '启用',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 56,
      render: (enabled: boolean, row) => (
        <Switch
          size="small"
          checked={enabled}
          onChange={(checked) => updateRow(row.id, 'enabled', checked)}
        />
      ),
    },
    {
      title: '设备名称',
      dataIndex: 'name',
      key: 'name',
      width: 150,
      render: (val: string, row) => (
        <Input
          size="small"
          value={val}
          onChange={(e) => updateRow(row.id, 'name', e.target.value)}
        />
      ),
    },
    {
      title: '小类 / 备注',
      dataIndex: 'subCategory',
      key: 'subCategory',
      width: 170,
      render: (val: string | undefined, row) => (
        <Input
          size="small"
          value={val ?? ''}
          placeholder="可选"
          onChange={(e) => updateRow(row.id, 'subCategory', e.target.value || undefined)}
        />
      ),
    },
    {
      title: '工作类型',
      dataIndex: 'workType',
      key: 'workType',
      width: 100,
      render: (val: LvWorkType, row) => (
        <Select<LvWorkType>
          size="small"
          value={val}
          style={{ width: 88 }}
          options={[
            { label: '连续', value: 'continuous' },
            { label: '间歇', value: 'intermittent' },
          ]}
          onChange={(next) => updateRow(row.id, 'workType', next)}
        />
      ),
    },
    {
      title: '额定功耗 (W)',
      dataIndex: 'ratedWatts',
      key: 'ratedWatts',
      width: 112,
      render: (val: number, row) => (
        <InputNumber
          size="small"
          min={0}
          max={50000}
          step={1}
          value={val}
          style={{ width: 92 }}
          onChange={(v) => {
            if (typeof v === 'number' && Number.isFinite(v)) {
              updateRow(row.id, 'ratedWatts', v);
            }
          }}
        />
      ),
    },
    {
      title: '占空比',
      dataIndex: 'dutyCycle',
      key: 'dutyCycle',
      width: 96,
      render: (val: number, row) => (
        <InputNumber
          size="small"
          min={0}
          max={1}
          step={0.05}
          value={Number(val.toFixed(4))}
          style={{ width: 78 }}
          onChange={(v) => {
            if (typeof v === 'number' && Number.isFinite(v)) {
              updateRow(row.id, 'dutyCycle', Math.min(1, Math.max(0, v)));
            }
          }}
        />
      ),
    },
    {
      title: '等效连续 (W)',
      key: 'effectiveW',
      width: 96,
      render: (_, row) => (
        <span className="tabular-nums text-1 font-medium">
          {row.enabled ? (row.ratedWatts * row.dutyCycle).toFixed(2) : '0.00'}
        </span>
      ),
    },
    {
      title: '',
      key: 'delete',
      width: 46,
      render: (_, row) => (
        <Button
          size="small"
          type="text"
          danger
          aria-label="删除设备"
          icon={<DeleteOutlined />}
          onClick={() => setDraft((prev) => prev.filter((r) => r.id !== row.id))}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={handleFileSelected}
          />
          <Button
            size="small"
            icon={<UploadOutlined />}
            onClick={() => fileInputRef.current?.click()}
          >
            导入 Excel（低压用电功耗.xlsx）
          </Button>
          <Button size="small" icon={<PlusOutlined />} onClick={handleAddRow}>
            新增设备
          </Button>
          <Button size="small" onClick={handleResetDefault}>
            恢复默认 34 项底表
          </Button>
        </div>
        <span className="text-caption text-3">
          确认应用将作为单次原子操作入栈，并保留原快速汇总功率值不被覆盖
        </span>
      </div>

      {importPreview && importPreview.warnings.length > 0 && (
        <Alert
          type="warning"
          showIcon
          message={`导入提示（${importPreview.warnings.length} 条）`}
          description={importPreview.warnings.slice(0, 4).join('；')}
        />
      )}

      <DataTable<LvAccessoryDevice>
        rowKey="id"
        size="small"
        columns={columns}
        dataSource={draft}
        pagination={compactPagination()}
        scrollY={MODAL_TABLE_SCROLL_Y}
      />

      <div className="flex items-center justify-between pt-2 border-t border-default">
        <div className="text-caption text-2 tabular-nums">
          共 {draft.length} 项设备（已启用 {draft.filter((d) => d.enabled).length} 项）｜ 等效连续功耗合计：
          <span className="text-1 font-semibold ml-1">{totalContinuousW.toFixed(3)} W</span>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={onCancel}>取消</Button>
          <Button type="primary" onClick={() => onConfirm(draft, true)}>
            应用并切至明细模式
          </Button>
        </div>
      </div>
    </div>
  );
};

const AccessoryDetailModal: React.FC<AccessoryDetailModalProps> = ({
  open,
  devices,
  onCancel,
  onConfirm,
}) => (
  <Modal
    title="低压附件明细底表管理（兼容导入《低压用电功耗.xlsx》）"
    open={open}
    width={920}
    onCancel={onCancel}
    footer={null}
    destroyOnHidden
  >
    {open && (
      <AccessoryDetailModalBody
        initialDevices={devices}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    )}
  </Modal>
);

export default AccessoryDetailModal;
