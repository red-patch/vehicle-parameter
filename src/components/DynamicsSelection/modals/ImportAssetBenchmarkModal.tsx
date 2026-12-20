import React, { useMemo, useState } from 'react';
import { Empty, Modal, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useVehicleStore } from '../../../store/vehicleStore';
import type { SheetData } from '../../../types';
import { buildVehicleInstanceKey } from '../../../utils/vehicleInstance';
import DataTable from '../../common/DataTable';
import SearchInput from '../../common/SearchInput';
import {
  MODAL_TABLE_SCROLL_Y,
  NUMERIC_COLUMN,
  compactPagination,
} from '../../common/tablePresets';
import {
  extractMeasuredPhysicsFromAsset,
  resolveAssetDisplayName,
} from '../engine/assetMapper';

export interface AssetCandidateRow {
  key: string;
  sourceType: 'asset' | 'excel';
  sheet: SheetData;
  displayName: string;
  fileName: string;
  curbWeightKg?: number;
  motorPeakPowerKw?: number;
  motorPeakTorqueNm?: number;
  wheelRadiusMm?: number;
  measuredCount: number;
  alreadyImported: boolean;
}

export interface ImportAssetBenchmarkModalProps {
  open: boolean;
  existingIds: string[];
  onCancel: () => void;
  onConfirm: (selected: Array<{ sheet: SheetData; sourceType: 'asset' | 'excel' }>) => void;
}

const ImportAssetBenchmarkModal: React.FC<ImportAssetBenchmarkModalProps> = ({
  open,
  existingIds,
  onCancel,
  onConfirm,
}) => {
  const assetFiles = useVehicleStore((s) => s.assetFiles);
  const uploadedFiles = useVehicleStore((s) => s.uploadedFiles);

  const [keyword, setKeyword] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  const existingSet = useMemo(() => new Set(existingIds), [existingIds]);

  const candidates = useMemo<AssetCandidateRow[]>(() => {
    const rows: AssetCandidateRow[] = [];
    const seen = new Set<string>();

    const appendSheets = (sheets: SheetData[], sourceType: 'asset' | 'excel') => {
      for (const sheet of sheets) {
        if (!sheet || !Array.isArray(sheet.data) || sheet.data.length === 0) continue;
        const displayName = resolveAssetDisplayName(sheet);
        const key = buildVehicleInstanceKey(sourceType, sheet.fileName, displayName);
        if (seen.has(key)) continue;
        seen.add(key);

        const measured = extractMeasuredPhysicsFromAsset(sheet);
        rows.push({
          key,
          sourceType,
          sheet,
          displayName,
          fileName: sheet.fileName,
          curbWeightKg:
            typeof measured.curbWeightKg === 'number' ? measured.curbWeightKg : undefined,
          motorPeakPowerKw:
            typeof measured.motorPeakPowerKw === 'number' ? measured.motorPeakPowerKw : undefined,
          motorPeakTorqueNm:
            typeof measured.motorPeakTorqueNm === 'number' ? measured.motorPeakTorqueNm : undefined,
          wheelRadiusMm:
            typeof measured.wheelRadiusMm === 'number' ? measured.wheelRadiusMm : undefined,
          measuredCount: Object.keys(measured).length,
          alreadyImported: existingSet.has(key),
        });
      }
    };

    appendSheets(assetFiles, 'asset');
    appendSheets(uploadedFiles, 'excel');
    return rows;
  }, [assetFiles, uploadedFiles, existingSet]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) || c.fileName.toLowerCase().includes(q),
    );
  }, [candidates, keyword]);

  const columns: ColumnsType<AssetCandidateRow> = [
    {
      title: '资产车型',
      dataIndex: 'displayName',
      key: 'displayName',
      ellipsis: true,
      render: (name: string, row) => (
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-1 truncate">{name}</span>
            <Tag className="m-0 text-caption">
              {row.sourceType === 'asset' ? '资产库' : '已上传'}
            </Tag>
            {row.alreadyImported && (
              <Tag color="blue" className="m-0 text-caption">
                已在对标组
              </Tag>
            )}
          </div>
          <div className="text-caption text-3 truncate">{row.fileName}</div>
        </div>
      ),
    },
    {
      title: '整备质量 (kg)',
      dataIndex: 'curbWeightKg',
      key: 'curbWeightKg',
      width: 112,
      ...NUMERIC_COLUMN,
      render: (v?: number) => (v !== undefined ? v.toFixed(0) : <span className="text-3">假设</span>),
    },
    {
      title: '峰值功率 (kW)',
      dataIndex: 'motorPeakPowerKw',
      key: 'motorPeakPowerKw',
      width: 112,
      ...NUMERIC_COLUMN,
      render: (v?: number) => (v !== undefined ? v.toFixed(1) : <span className="text-3">假设</span>),
    },
    {
      title: '峰值扭矩 (N·m)',
      dataIndex: 'motorPeakTorqueNm',
      key: 'motorPeakTorqueNm',
      width: 118,
      ...NUMERIC_COLUMN,
      render: (v?: number) => (v !== undefined ? v.toFixed(0) : <span className="text-3">假设</span>),
    },
    {
      title: '实测命中',
      dataIndex: 'measuredCount',
      key: 'measuredCount',
      width: 90,
      ...NUMERIC_COLUMN,
      render: (n: number) => <span className="tabular-nums">{n} / 20</span>,
    },
  ];

  const handleOk = () => {
    const picked = candidates
      .filter((c) => selectedKeys.includes(c.key))
      .map((c) => ({ sheet: c.sheet, sourceType: c.sourceType }));
    if (picked.length === 0) return;
    onConfirm(picked);
    setSelectedKeys([]);
    setKeyword('');
  };

  const handleClose = () => {
    setSelectedKeys([]);
    setKeyword('');
    onCancel();
  };

  return (
    <Modal
      title="从 VPW 资产库引入对标实车"
      open={open}
      width={780}
      onCancel={handleClose}
      onOk={handleOk}
      okText={`引入已选（${selectedKeys.length}）`}
      okButtonProps={{ disabled: selectedKeys.length === 0 }}
      cancelText="取消"
      destroyOnHidden
    >
      <div className="flex flex-col gap-3">
        <div className="text-caption text-3">
          仅只读抽取资产中的质量、功率、扭矩、轴距、轮胎半径等实测字段；缺失项沿用当前工作台基准假设，并支持在工作台内单车覆写（绝不回写资产库文件）。重复引入同一资产时刷新实测值并保留已有覆写。
        </div>

        <SearchInput
          value={keyword}
          onChange={setKeyword}
          placeholder="搜索资产名称或文件名…"
          className="w-full"
        />

        {candidates.length === 0 ? (
          <Empty description="当前资产库与上传列表为空，请先在「资产池」加载车型资产" />
        ) : (
          <DataTable<AssetCandidateRow>
            rowKey="key"
            size="small"
            columns={columns}
            dataSource={filtered}
            pagination={compactPagination()}
            scrollY={MODAL_TABLE_SCROLL_Y}
            rowSelection={{
              selectedRowKeys: selectedKeys,
              onChange: (keys) => setSelectedKeys(keys.map(String)),
            }}
          />
        )}
      </div>
    </Modal>
  );
};

export default ImportAssetBenchmarkModal;
