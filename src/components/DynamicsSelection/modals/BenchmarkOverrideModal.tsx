import React from 'react';
import { Button, InputNumber, Modal, Popconfirm, Select, Tag } from 'antd';
import { RollbackOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import DataTable from '../../common/DataTable';
import { MODAL_TABLE_SCROLL_Y, compactPagination } from '../../common/tablePresets';
import type {
  BenchmarkParamKey,
  BenchmarkVehicle,
  DriveType,
  ParamSource,
  VehiclePhysicsParams,
} from '../types';

export interface BenchmarkOverrideModalProps {
  open: boolean;
  vehicle: BenchmarkVehicle | null;
  baselinePhysics: VehiclePhysicsParams;
  onCancel: () => void;
  onUpdateField: <K extends BenchmarkParamKey>(
    vehicleId: string,
    key: K,
    value: VehiclePhysicsParams[K],
  ) => void;
  onClearField: (vehicleId: string, key: BenchmarkParamKey) => void;
  onClearAll: (vehicleId: string) => void;
}

interface ParamFieldMeta {
  key: BenchmarkParamKey;
  label: string;
  unit: string;
  min?: number;
  max?: number;
  step?: number;
  isDriveType?: boolean;
}

const PARAM_FIELDS: ParamFieldMeta[] = [
  { key: 'curbWeightKg', label: '整备质量 m₀', unit: 'kg', min: 100, max: 35000, step: 10 },
  { key: 'payloadKg', label: '额定载重 m_p', unit: 'kg', min: 0, max: 45000, step: 10 },
  { key: 'wheelbaseMm', label: '轴距 L', unit: 'mm', min: 800, max: 8000, step: 10 },
  { key: 'cgEmptyFromFrontMm', label: '空载质心距前轴 a₀', unit: 'mm', min: 200, max: 6000, step: 10 },
  { key: 'cgHeightEmptyMm', label: '空载质心高度 h_g0', unit: 'mm', min: 150, max: 2200, step: 10 },
  { key: 'payloadCgFromFrontMm', label: '载荷质心距前轴 a_p', unit: 'mm', min: 200, max: 6500, step: 10 },
  { key: 'payloadCgHeightMm', label: '载荷质心高度 h_gp', unit: 'mm', min: 150, max: 2800, step: 10 },
  { key: 'driveType', label: '驱动形式', unit: '-', isDriveType: true },
  { key: 'motorPeakPowerKw', label: '电机峰值功率 P_pk', unit: 'kW', min: 1, max: 1000, step: 1 },
  { key: 'motorRatedPowerKw', label: '电机额定功率 P_rt', unit: 'kW', min: 1, max: 600, step: 1 },
  { key: 'motorPeakTorqueNm', label: '电机峰值扭矩 T_pk', unit: 'N·m', min: 10, max: 3500, step: 5 },
  { key: 'motorRatedTorqueNm', label: '电机额定扭矩 T_rt', unit: 'N·m', min: 5, max: 2000, step: 5 },
  { key: 'motorMaxRpm', label: '电机最高转速 n_max', unit: 'rpm', min: 1000, max: 25000, step: 500 },
  { key: 'gearRatio', label: '主减速比 i_g', unit: '-', min: 1.5, max: 45, step: 0.1 },
  { key: 'drivetrainEfficiency', label: '传动效率 η_t', unit: '-', min: 0.5, max: 0.99, step: 0.01 },
  { key: 'wheelRadiusMm', label: '车轮滚动半径 r_w', unit: 'mm', min: 120, max: 700, step: 1 },
  { key: 'rotationalMassFactor', label: '旋转质量系数 δ', unit: '-', min: 1.0, max: 1.3, step: 0.01 },
  { key: 'rollingResistance', label: '滚动阻力系数 f', unit: '-', min: 0.004, max: 0.08, step: 0.001 },
  { key: 'dragCoeff', label: '风阻系数 Cd', unit: '-', min: 0.15, max: 1.2, step: 0.01 },
  { key: 'frontalAreaM2', label: '迎风面积 A', unit: 'm²', min: 0.4, max: 12, step: 0.05 },
];

const SOURCE_TAG: Record<ParamSource, { label: string; color: string }> = {
  measured: { label: '实测', color: 'green' },
  assumed: { label: '假设', color: 'default' },
  override: { label: '已覆写', color: 'blue' },
};

const BenchmarkOverrideModal: React.FC<BenchmarkOverrideModalProps> = ({
  open,
  vehicle,
  baselinePhysics,
  onCancel,
  onUpdateField,
  onClearField,
  onClearAll,
}) => {
  if (!vehicle) return null;

  const hasAnyOverride = PARAM_FIELDS.some((f) => vehicle.sources[f.key] === 'override');

  const columns: ColumnsType<ParamFieldMeta> = [
    {
      title: '参数名称',
      dataIndex: 'label',
      key: 'label',
      width: 180,
      render: (label: string, row) => (
        <span className="text-body text-1">
          {label}
          {row.unit !== '-' && <span className="text-caption text-3 ml-1">({row.unit})</span>}
        </span>
      ),
    },
    {
      title: '来源',
      key: 'source',
      width: 82,
      render: (_, row) => {
        const src = vehicle.sources[row.key];
        const meta = SOURCE_TAG[src];
        return (
          <Tag color={meta.color} className="m-0 text-caption">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: '当前生效值（可覆写）',
      key: 'value',
      width: 170,
      render: (_, row) => {
        if (row.isDriveType) {
          return (
            <Select<DriveType>
              size="small"
              className="w-28"
              value={vehicle.physics.driveType}
              options={[
                { label: 'FWD 前驱', value: 'FWD' },
                { label: 'RWD 后驱', value: 'RWD' },
                { label: 'AWD 四驱', value: 'AWD' },
              ]}
              onChange={(val) => onUpdateField(vehicle.id, 'driveType', val)}
            />
          );
        }
        const current = vehicle.physics[row.key] as number;
        return (
          <InputNumber
            size="small"
            className="w-32"
            value={current}
            min={row.min}
            max={row.max}
            step={row.step}
            onChange={(val) => {
              if (typeof val === 'number' && Number.isFinite(val)) {
                onUpdateField(
                  vehicle.id,
                  row.key,
                  val as VehiclePhysicsParams[typeof row.key],
                );
              }
            }}
          />
        );
      },
    },
    {
      title: '实测 / 基准参考',
      key: 'reference',
      width: 150,
      render: (_, row) => {
        const measured = vehicle.measuredValues[row.key];
        if (measured !== undefined) {
          return <span className="text-caption text-2 tabular-nums">实测：{String(measured)}</span>;
        }
        return (
          <span className="text-caption text-3 tabular-nums">
            假设：{String(baselinePhysics[row.key])}
          </span>
        );
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_, row) => {
        if (vehicle.sources[row.key] !== 'override') {
          return <span className="text-caption text-3">--</span>;
        }
        return (
          <Button
            size="small"
            type="link"
            icon={<RollbackOutlined />}
            onClick={() => onClearField(vehicle.id, row.key)}
          >
            恢复
          </Button>
        );
      },
    },
  ];

  return (
    <Modal
      title={`全量参数覆写 — ${vehicle.displayName}`}
      open={open}
      width={760}
      onCancel={onCancel}
      footer={
        <div className="flex items-center justify-between">
          <Popconfirm
            title="确认恢复该车全部覆写参数？"
            description="将清除本车所有手工覆写，回落至资产实测值或当前基准假设。"
            onConfirm={() => onClearAll(vehicle.id)}
            okText="确认恢复"
            cancelText="取消"
            disabled={!hasAnyOverride}
          >
            <Button icon={<RollbackOutlined />} disabled={!hasAnyOverride}>
              一键恢复全部实测/假设值
            </Button>
          </Popconfirm>
          <Button type="primary" onClick={onCancel}>
            完成
          </Button>
        </div>
      }
      destroyOnHidden
    >
      <div className="flex flex-col gap-2.5">
        <div className="text-caption text-3 flex flex-wrap items-center justify-between gap-2">
          <span>
            溯源资产文件：<span className="text-2">{vehicle.sourceFileName}</span>（覆写仅保存在当前工作台与本地研究存档，绝不反向写入 VPW 资产库磁盘文件）
          </span>
          {vehicle.batteryCapacityKwh !== undefined && (
            <Tag className="m-0 text-caption tabular-nums">
              受控属性电量：{vehicle.batteryCapacityKwh} kWh（只读）
            </Tag>
          )}
        </div>
        <DataTable<ParamFieldMeta>
          rowKey="key"
          size="small"
          columns={columns}
          dataSource={PARAM_FIELDS}
          pagination={compactPagination()}
          scrollY={MODAL_TABLE_SCROLL_Y}
        />
      </div>
    </Modal>
  );
};

export default BenchmarkOverrideModal;
