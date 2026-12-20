import React, { useMemo, useState } from 'react';
import { Alert, Button, InputNumber, Popconfirm, Select, Space, Tag, Tooltip, message } from 'antd';
import {
  DatabaseOutlined,
  DeleteOutlined,
  SlidersOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import DataTable from '../../common/DataTable';
import FacetChips, { type FacetOption } from '../../common/FacetChips';
import SearchInput from '../../common/SearchInput';
import StatusDot, { type StatusTone } from '../../common/StatusDot';
import { NUMERIC_COLUMN, pagePagination } from '../../common/tablePresets';
import { computeBrakingAnalysis } from '../engine/brakingModel';
import { countBenchmarkSources } from '../engine/assetMapper';
import { computeLongitudinalEnvelope, resolveLoadAlpha } from '../engine/longitudinalModel';
import { solveInverseSizing } from '../engine/inverseSolver';
import type {
  BenchmarkParamKey,
  BenchmarkVehicle,
  DriveType,
  DynamicsWorkspaceState,
  InverseSizingResult,
  ParamSource,
  VehiclePhysicsParams,
} from '../types';

export interface InverseBenchmarkViewProps {
  workspace: DynamicsWorkspaceState;
  inverse: InverseSizingResult;
  benchmarks: BenchmarkVehicle[];
  onApplyInversePatch: () => void;
  onOpenImportBenchmarks: () => void;
  onUpdateBenchmarkField: <K extends BenchmarkParamKey>(
    vehicleId: string,
    key: K,
    value: VehiclePhysicsParams[K],
  ) => void;
  onOpenOverrideModal: (vehicleId: string) => void;
  onRemoveBenchmark: (vehicleId: string) => void;
}

interface ComparisonRow {
  key: string;
  isCurrent: boolean;
  displayName: string;
  sourceFileName: string;
  vehicle?: BenchmarkVehicle;
  physics: VehiclePhysicsParams;
  totalMassKg: number;
  peakGradePct: number | null;
  ratedGradePct: number | null;
  maxSpeedKmh: number;
  accelTimeSec: number | null;
  aebStopM: number | null;
  safetyMarginM: number | null;
  feasible: boolean;
  measuredCount: number;
  overrideCount: number;
  sources?: Record<BenchmarkParamKey, ParamSource>;
}

const SOURCE_DOT_TEXT: Record<ParamSource, { label: string; color: string }> = {
  measured: { label: '实', color: 'green' },
  assumed: { label: '假', color: 'default' },
  override: { label: '覆', color: 'blue' },
};

/** 严格限定 4 字段的行内快改数值控件：非法或越界失焦自动回滚并轻提示 */
const InlineNumericCell: React.FC<{
  value: number;
  min: number;
  max: number;
  step: number;
  label: string;
  source: ParamSource;
  onCommit: (next: number) => void;
}> = ({ value, min, max, step, label, source, onCommit }) => {
  const [draft, setDraft] = useState<string>(String(value));
  const [focused, setFocused] = useState(false);

  const displayed = focused ? draft : String(value);
  const tag = SOURCE_DOT_TEXT[source];

  const handleBlur = () => {
    setFocused(false);
    const parsed = Number(draft);
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
      message.warning(`${label} 需在 [${min}, ${max}] 范围内，已自动回滚至 ${value}`);
      setDraft(String(value));
      return;
    }
    if (parsed !== value) {
      onCommit(parsed);
    }
  };

  return (
    <div className="flex items-center justify-end gap-1">
      <InputNumber
        size="small"
        className="w-20"
        controls={false}
        value={displayed === '' ? null : Number(displayed)}
        stringMode={false}
        onFocus={() => {
          setDraft(String(value));
          setFocused(true);
        }}
        onChange={(v) => {
          setDraft(v === null || v === undefined ? '' : String(v));
        }}
        onBlur={handleBlur}
        onPressEnter={(e) => {
          (e.currentTarget as HTMLInputElement).blur();
        }}
        step={step}
      />
      <Tag color={tag.color} className="m-0 px-1 text-caption">
        {tag.label}
      </Tag>
    </div>
  );
};

const INFEASIBLE_LABEL: Record<string, string> = {
  invalid_input: '参数存在结构性非法值',
  adhesion_insufficient: '驱动轴附着力不足以克服目标爬坡',
  infeasible_torque_or_adhesion: '目标加速时间在当前扭矩/附着或功率上限内无解',
  stoppie_infeasible: '目标制动减速度超过后轴物理防翘尾极限',
};

const InverseBenchmarkView: React.FC<InverseBenchmarkViewProps> = ({
  workspace,
  inverse,
  benchmarks,
  onApplyInversePatch,
  onOpenImportBenchmarks,
  onUpdateBenchmarkField,
  onOpenOverrideModal,
  onRemoveBenchmark,
}) => {
  const [searchText, setSearchText] = useState('');
  const [driveFilter, setDriveFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const activeAlpha = resolveLoadAlpha(workspace.loadView);

  const rows = useMemo<ComparisonRow[]>(() => {
    const buildRow = (
      key: string,
      displayName: string,
      sourceFileName: string,
      physics: VehiclePhysicsParams,
      isCurrent: boolean,
      vehicle?: BenchmarkVehicle,
    ): ComparisonRow => {
      const longi = computeLongitudinalEnvelope(
        physics,
        workspace.brakingEnv.roadFrictionMu,
        activeAlpha,
      );
      const brk = computeBrakingAnalysis(
        physics,
        workspace.brakingEnv,
        activeAlpha,
        Math.max(100, workspace.sizingTargets.targetMaxSpeedKmh + 20),
      );
      const inv = isCurrent
        ? inverse
        : solveInverseSizing({
            ...workspace,
            vehiclePhysics: physics,
          });
      const targetAcc =
        workspace.sizingTargets.targetAccSpeedKmh === 30
          ? longi.accel30
          : workspace.sizingTargets.targetAccSpeedKmh === 50
            ? longi.accel50
            : longi.accel80;

      const aeb = brk.modes?.aeb ?? null;
      const counts = vehicle
        ? countBenchmarkSources(vehicle)
        : { measured: 20, assumed: 0, override: 0 };

      const peakGradePct = longi.maxPeakGrade?.gradePct ?? null;
      const ratedGradePct = longi.maxRatedGrade?.gradePct ?? null;
      const feasible =
        longi.valid &&
        brk.valid &&
        inv.driveFeasible &&
        inv.brakingFeasible &&
        (peakGradePct ?? 0) >= workspace.sizingTargets.targetPeakGradePct - 0.1 &&
        (ratedGradePct ?? 0) >= workspace.sizingTargets.targetSustainedGradePct - 0.1 &&
        longi.maxSpeedFlatPeakKmh >= workspace.sizingTargets.targetMaxSpeedKmh - 0.5 &&
        (aeb?.safetyMarginM ?? -1) >= 0;

      return {
        key,
        isCurrent,
        displayName,
        sourceFileName,
        vehicle,
        physics,
        totalMassKg: physics.curbWeightKg + activeAlpha * physics.payloadKg,
        peakGradePct,
        ratedGradePct,
        maxSpeedKmh: longi.maxSpeedFlatPeakKmh,
        accelTimeSec: targetAcc.reachable ? targetAcc.timeSec : null,
        aebStopM: aeb?.stopDistanceM ?? null,
        safetyMarginM: aeb?.safetyMarginM ?? null,
        feasible,
        measuredCount: counts.measured,
        overrideCount: counts.override,
        sources: vehicle?.sources,
      };
    };

    const list: ComparisonRow[] = [
      buildRow(
        '__current__',
        '当前研究方案',
        '工作台实时参数',
        workspace.vehiclePhysics,
        true,
      ),
    ];

    for (const v of benchmarks) {
      list.push(buildRow(v.id, v.displayName, v.sourceFileName, v.physics, false, v));
    }
    return list;
  }, [workspace, inverse, benchmarks, activeAlpha]);

  const driveOptions = useMemo<FacetOption[]>(() => {
    const count = (dt: DriveType) => rows.filter((r) => r.physics.driveType === dt).length;
    return [
      { value: 'RWD', label: '后驱 RWD', count: count('RWD') },
      { value: 'FWD', label: '前驱 FWD', count: count('FWD') },
      { value: 'AWD', label: '四驱 AWD', count: count('AWD') },
    ];
  }, [rows]);

  const statusOptions = useMemo<FacetOption[]>(
    () => [
      {
        value: 'feasible',
        label: '达标方案',
        count: rows.filter((r) => r.feasible).length,
      },
      {
        value: 'infeasible',
        label: '存在短板',
        count: rows.filter((r) => !r.feasible).length,
        tone: 'warning',
      },
      {
        value: 'overridden',
        label: '含手工覆写',
        count: rows.filter((r) => !r.isCurrent && r.overrideCount > 0).length,
      },
    ],
    [rows],
  );

  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return rows.filter((r) => {
      if (q) {
        const hit =
          r.displayName.toLowerCase().includes(q) ||
          r.sourceFileName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (driveFilter && r.physics.driveType !== driveFilter) return false;
      if (statusFilter === 'feasible' && !r.feasible) return false;
      if (statusFilter === 'infeasible' && r.feasible) return false;
      if (statusFilter === 'overridden' && (r.isCurrent || r.overrideCount === 0)) return false;
      return true;
    });
  }, [rows, searchText, driveFilter, statusFilter]);

  const columns: ColumnsType<ComparisonRow> = [
    {
      title: '方案 / 资产车型',
      dataIndex: 'displayName',
      key: 'displayName',
      fixed: 'left',
      width: 210,
      render: (name: string, row) => {
        const tone: StatusTone = row.feasible ? 'success' : 'warning';
        return (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <StatusDot tone={tone}>
                <span className="font-medium text-1 truncate">{name}</span>
              </StatusDot>
              {row.isCurrent && (
                <Tag color="blue" className="m-0 text-caption">
                  当前
                </Tag>
              )}
            </div>
            <div className="text-caption text-3 truncate">
              {row.isCurrent
                ? '工作台主方案'
                : `${row.sourceFileName} · 实测 ${row.measuredCount}/20${
                    row.overrideCount > 0 ? ` · 覆写 ${row.overrideCount}` : ''
                  }`}
            </div>
          </div>
        );
      },
    },
    {
      title: '总质量 (kg)',
      dataIndex: 'totalMassKg',
      key: 'totalMassKg',
      width: 96,
      ...NUMERIC_COLUMN,
      render: (v: number) => Math.round(v),
    },
    {
      title: '驱动形式',
      key: 'driveType',
      width: 126,
      render: (_, row) => {
        if (row.isCurrent || !row.vehicle) {
          return <Tag className="m-0">{row.physics.driveType}</Tag>;
        }
        const src = row.sources?.driveType ?? 'assumed';
        const tag = SOURCE_DOT_TEXT[src];
        return (
          <div className="flex items-center gap-1">
            <Select<DriveType>
              size="small"
              className="w-20"
              value={row.physics.driveType}
              options={[
                { label: 'RWD', value: 'RWD' },
                { label: 'FWD', value: 'FWD' },
                { label: 'AWD', value: 'AWD' },
              ]}
              onChange={(val) => onUpdateBenchmarkField(row.vehicle!.id, 'driveType', val)}
            />
            <Tag color={tag.color} className="m-0 px-1 text-caption">
              {tag.label}
            </Tag>
          </div>
        );
      },
    },
    {
      title: '主减速比 i_g',
      key: 'gearRatio',
      width: 132,
      ...NUMERIC_COLUMN,
      render: (_, row) => {
        if (row.isCurrent || !row.vehicle) {
          return row.physics.gearRatio.toFixed(2);
        }
        return (
          <InlineNumericCell
            value={row.physics.gearRatio}
            min={1.5}
            max={45}
            step={0.1}
            label="主减速比"
            source={row.sources?.gearRatio ?? 'assumed'}
            onCommit={(val) => onUpdateBenchmarkField(row.vehicle!.id, 'gearRatio', val)}
          />
        );
      },
    },
    {
      title: '最高转速 (rpm)',
      key: 'motorMaxRpm',
      width: 138,
      ...NUMERIC_COLUMN,
      render: (_, row) => {
        if (row.isCurrent || !row.vehicle) {
          return Math.round(row.physics.motorMaxRpm);
        }
        return (
          <InlineNumericCell
            value={row.physics.motorMaxRpm}
            min={1000}
            max={25000}
            step={500}
            label="最高转速"
            source={row.sources?.motorMaxRpm ?? 'assumed'}
            onCommit={(val) => onUpdateBenchmarkField(row.vehicle!.id, 'motorMaxRpm', val)}
          />
        );
      },
    },
    {
      title: '空载质心高 (mm)',
      key: 'cgHeightEmptyMm',
      width: 140,
      ...NUMERIC_COLUMN,
      render: (_, row) => {
        if (row.isCurrent || !row.vehicle) {
          return Math.round(row.physics.cgHeightEmptyMm);
        }
        return (
          <InlineNumericCell
            value={row.physics.cgHeightEmptyMm}
            min={150}
            max={2200}
            step={10}
            label="空载质心高"
            source={row.sources?.cgHeightEmptyMm ?? 'assumed'}
            onCommit={(val) => onUpdateBenchmarkField(row.vehicle!.id, 'cgHeightEmptyMm', val)}
          />
        );
      },
    },
    {
      title: '峰/额爬坡 (%)',
      key: 'grade',
      width: 118,
      ...NUMERIC_COLUMN,
      render: (_, row) =>
        row.peakGradePct !== null && row.ratedGradePct !== null
          ? `${row.peakGradePct.toFixed(1)} / ${row.ratedGradePct.toFixed(1)}`
          : '--',
    },
    {
      title: '极速 (km/h)',
      dataIndex: 'maxSpeedKmh',
      key: 'maxSpeedKmh',
      width: 96,
      ...NUMERIC_COLUMN,
      render: (v: number) => v.toFixed(1),
    },
    {
      title: `0-${workspace.sizingTargets.targetAccSpeedKmh}s`,
      dataIndex: 'accelTimeSec',
      key: 'accelTimeSec',
      width: 92,
      ...NUMERIC_COLUMN,
      render: (v: number | null) => (v !== null ? `${v.toFixed(2)}s` : '不可达'),
    },
    {
      title: 'AEB 距离 / 裕度 (m)',
      key: 'aeb',
      width: 142,
      ...NUMERIC_COLUMN,
      render: (_, row) => {
        if (row.aebStopM === null || row.safetyMarginM === null) {
          return <span className="text-danger-text">失控</span>;
        }
        const ok = row.safetyMarginM >= 0;
        return (
          <span className={ok ? 'text-1' : 'text-danger-text font-medium'}>
            {row.aebStopM.toFixed(1)} / {row.safetyMarginM >= 0 ? '+' : ''}
            {row.safetyMarginM.toFixed(1)}
          </span>
        );
      },
    },
    {
      title: '操作',
      key: 'actions',
      fixed: 'right',
      width: 120,
      render: (_, row) => {
        if (row.isCurrent || !row.vehicle) {
          return <span className="text-caption text-3">左侧栏调节</span>;
        }
        return (
          <Space size={2}>
            <Tooltip title="编辑全部 20 项参数并核对实测来源">
              <Button
                size="small"
                type="link"
                icon={<SlidersOutlined />}
                onClick={() => onOpenOverrideModal(row.vehicle!.id)}
              >
                全量
              </Button>
            </Tooltip>
            <Popconfirm
              title={`从对标组移除「${row.displayName}」？`}
              onConfirm={() => onRemoveBenchmark(row.vehicle!.id)}
              okText="移除"
              cancelText="取消"
            >
              <Button size="small" type="text" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* 上半区：反向指标选型硬件边界汇总卡片 */}
      <div className="rounded-lg border border-default surface-container p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-body font-semibold text-1">
              反向指标选型硬件边界汇总（跨包络 α ∈ {`{${inverse.envelopeAlphas.join(', ')}}`}）
            </div>
            <div className="text-caption text-3">
              {inverse.gearWindowEmpty
                ? '提示：当前电机峰值扭矩仅调速比无可行窗口，可通过一键回填升级电机与速比参数'
                : `当前电机速比可行窗口：[${inverse.iGearMinCurrentMotor.toFixed(2)}, ${inverse.iGearMax.toFixed(2)}]，建议有效速比 ${inverse.iGearEff.toFixed(2)}`}
            </div>
          </div>
          <Button
            type="primary"
            icon={<ThunderboltOutlined />}
            disabled={!inverse.canApplyPatch}
            onClick={onApplyInversePatch}
          >
            一键按反向推荐值回填左侧参数
          </Button>
        </div>

        {inverse.infeasibleReasons.length > 0 && (
          <Alert
            type="error"
            showIcon
            message={`存在物理约束冲突：${inverse.infeasibleReasons
              .map((r) => INFEASIBLE_LABEL[r] ?? r)
              .join('；')}`}
          />
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-caption tabular-nums">
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">最低峰值扭矩 T_pk,min</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.tPeakMinNm.toFixed(1)} N·m
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">最低持续扭矩 T_rt,min</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.tRatedMinNm.toFixed(1)} N·m
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">最低额定功率 P_rt,min</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.pRatedMinKw.toFixed(1)} kW
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">最低峰值功率 P_pk,min</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.pPeakMinKw !== null ? `${inverse.pPeakMinKw.toFixed(1)} kW` : '物理不可行'}
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">最低路面附着 μ_min</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.muMin !== null ? inverse.muMin.toFixed(3) : '翘尾不可行'}
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">前轴最低制动力矩</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.frontBrakeTorqueMinNm !== null
                ? `${inverse.frontBrakeTorqueMinNm.toFixed(0)} N·m`
                : '--'}
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">后轴最低制动力矩</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.rearBrakeTorqueMinNm !== null
                ? `${inverse.rearBrakeTorqueMinNm.toFixed(0)} N·m`
                : '--'}
            </div>
          </div>
          <div className="rounded border border-default surface-layout p-2.5">
            <div className="text-3">最高安全巡航车速 v_safe</div>
            <div className="text-base font-semibold text-1 mt-0.5">
              {inverse.vSafeKmh.toFixed(1)} km/h
            </div>
          </div>
        </div>
      </div>

      {/* 下半区：多方案横向对标表 */}
      <div className="rounded-lg border border-default surface-container p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-body font-semibold text-1">
              多方案与实车横向对标表（{filteredRows.length} / {rows.length}）
            </div>
            <div className="text-caption text-3">
              行内支持快速调节主减速比、驱动形式、最高转速与空载质心高（非法值失焦自动回滚）；点击「全量」可覆写全部 20 项物理参数并一键恢复实测值
            </div>
          </div>
          <Button size="small" icon={<DatabaseOutlined />} onClick={onOpenImportBenchmarks}>
            引入资产库实车（已入组 {benchmarks.length}）
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SearchInput
            value={searchText}
            onChange={setSearchText}
            placeholder="搜索方案或资产车型…"
            className="w-60"
          />
          <FacetChips
            value={driveFilter}
            onChange={setDriveFilter}
            options={driveOptions}
            clearable
          />
          <FacetChips
            value={statusFilter}
            onChange={setStatusFilter}
            options={statusOptions}
            clearable
          />
        </div>

        <DataTable<ComparisonRow>
          rowKey="key"
          size="small"
          columns={columns}
          dataSource={filteredRows}
          pagination={pagePagination()}
          scrollX={1320}
        />
      </div>
    </div>
  );
};

export default InverseBenchmarkView;
