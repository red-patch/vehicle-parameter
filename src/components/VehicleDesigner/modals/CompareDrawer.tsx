import { Drawer, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import StatusDot from '../../common/StatusDot';
import { compactPagination } from '../../common/tablePresets';
import { deriveAllMetrics, normalizeParams } from '../deriveParams';
import { evaluateHealth } from '../engine/healthChecks';
import { BODY_TYPE_META, CARGO_UNIT_SPECS } from '../engine/presets';
import type { DerivedMetrics, SavedConfig, VehicleParams } from '../types';

interface CompareDrawerProps {
  open: boolean;
  onClose: () => void;
  currentParams: VehicleParams;
  selectedSlots: SavedConfig[];
  savedConfigs: SavedConfig[];
}

interface CompareRow {
  key: string;
  group: string;
  metric: string;
  unit: string;
  values: Array<{ raw: string | number; numeric?: number; delta?: number; tone?: 'good' | 'bad' }>;
}

interface MetricSpec {
  group: string;
  metric: string;
  unit: string;
  higherIsBetter?: boolean;
  lowerIsBetter?: boolean;
  extract: (p: VehicleParams, d: DerivedMetrics, errorCount: number) => { raw: string | number; numeric?: number };
}

const METRICS: MetricSpec[] = [
  { group: '基本配置', metric: '上装形态', unit: '-', extract: p => ({ raw: BODY_TYPE_META[p.bodyType].label }) },
  { group: '几何包络', metric: '整车总长', unit: 'mm', extract: p => ({ raw: Math.round(p.actualOverallLength), numeric: Math.round(p.actualOverallLength) }) },
  { group: '几何包络', metric: '整车总宽', unit: 'mm', extract: p => ({ raw: Math.round(p.overallWidth), numeric: Math.round(p.overallWidth) }) },
  { group: '几何包络', metric: '整车总高', unit: 'mm', extract: p => ({ raw: Math.round(p.overallHeight), numeric: Math.round(p.overallHeight) }) },
  { group: '几何包络', metric: '轴距 / 后悬', unit: 'mm', extract: p => ({ raw: `${Math.round(p.wheelbase)} / ${Math.round(p.chassisOverhangRear)}` }) },
  { group: '几何包络', metric: '接近角 / 离去角', unit: '°', extract: p => ({ raw: `${p.approachAngle}° / ${p.departureAngle}°` }) },

  { group: '货厢装载', metric: '内空容积', unit: 'm³', higherIsBetter: true, extract: p => ({ raw: p.innerCargoVolume, numeric: p.innerCargoVolume }) },
  {
    group: '货厢装载',
    metric: '载具装入数',
    unit: '件',
    higherIsBetter: true,
    extract: (p, d) => ({
      raw: `${d.packingTotal} (${CARGO_UNIT_SPECS[p.cargoUnitType].shortName})`,
      numeric: d.packingTotal,
    }),
  },
  { group: '货厢装载', metric: '容积利用率', unit: '%', higherIsBetter: true, extract: (_, d) => ({ raw: d.packingUtilizationPct, numeric: d.packingUtilizationPct }) },

  { group: '三电续航', metric: '电池电量', unit: 'kWh', extract: p => ({ raw: p.batteryKwh, numeric: p.batteryKwh }) },
  { group: '三电续航', metric: '整备质量', unit: 'kg', lowerIsBetter: true, extract: (_, d) => ({ raw: d.curbWeightKg, numeric: d.curbWeightKg }) },
  { group: '三电续航', metric: '额定载重', unit: 'kg', higherIsBetter: true, extract: p => ({ raw: p.payloadKg, numeric: p.payloadKg }) },
  { group: '三电续航', metric: '满载预估续航', unit: 'km', higherIsBetter: true, extract: (_, d) => ({ raw: d.estimatedRangeKm, numeric: d.estimatedRangeKm }) },
  { group: '三电续航', metric: '百公里电耗', unit: 'kWh', lowerIsBetter: true, extract: (_, d) => ({ raw: d.energyPer100Km, numeric: d.energyPer100Km }) },
  { group: '三电续航', metric: '智驾功耗占比', unit: '%', lowerIsBetter: true, extract: (_, d) => ({ raw: d.autonomousEnergySharePct, numeric: d.autonomousEnergySharePct }) },

  { group: '机动感知', metric: '最小外廓转弯半径', unit: 'm', lowerIsBetter: true, extract: (_, d) => ({ raw: d.turningRadiusBodyOuterM, numeric: d.turningRadiusBodyOuterM }) },
  { group: '机动感知', metric: '最大爬坡度', unit: '%', higherIsBetter: true, extract: (_, d) => ({ raw: d.maxGradePct, numeric: d.maxGradePct }) },
  { group: '机动感知', metric: '抗侧翻 SSF', unit: '-', higherIsBetter: true, extract: (_, d) => ({ raw: d.staticStabilityFactor, numeric: d.staticStabilityFactor }) },
  { group: '机动感知', metric: '车头近场盲区', unit: 'm', lowerIsBetter: true, extract: (_, d) => ({ raw: d.frontBlindSpotM, numeric: d.frontBlindSpotM }) },
  { group: '体检状态', metric: '阻塞错误数', unit: '项', lowerIsBetter: true, extract: (_, __, err) => ({ raw: err, numeric: err }) },
];

const CompareDrawer = ({
  open,
  onClose,
  currentParams,
  selectedSlots,
  savedConfigs,
}: CompareDrawerProps) => {
  const candidates = [
    { id: 'current', name: '当前设计方案（基准）', params: currentParams },
    ...(selectedSlots.length > 0 ? selectedSlots : savedConfigs.slice(0, 3)).map(c => ({
      id: String(c.id),
      name: c.name,
      params: normalizeParams(c.params),
    })),
  ];

  const evaluated = candidates.map(c => {
    const derived = deriveAllMetrics(c.params);
    const issues = evaluateHealth(c.params, derived);
    const errors = issues.filter(i => i.severity === 'error').length;
    return { ...c, derived, errors };
  });

  const rows: CompareRow[] = METRICS.map((spec, idx) => {
    const extracted = evaluated.map(item => spec.extract(item.params, item.derived, item.errors));
    const baseNum = extracted[0]?.numeric;

    return {
      key: `${idx}-${spec.metric}`,
      group: spec.group,
      metric: spec.metric,
      unit: spec.unit,
      values: extracted.map((cell, colIdx) => {
        if (colIdx === 0 || baseNum === undefined || cell.numeric === undefined) {
          return { raw: cell.raw, numeric: cell.numeric };
        }
        const diff = parseFloat((cell.numeric - baseNum).toFixed(2));
        let tone: 'good' | 'bad' | undefined;
        if (Math.abs(diff) >= 0.01) {
          if (spec.higherIsBetter) tone = diff > 0 ? 'good' : 'bad';
          else if (spec.lowerIsBetter) tone = diff < 0 ? 'good' : 'bad';
        }
        return { raw: cell.raw, numeric: cell.numeric, delta: diff, tone };
      }),
    };
  });

  const columns: ColumnsType<CompareRow> = [
    {
      title: '维度',
      dataIndex: 'group',
      width: 90,
      render: v => <span className="cell-sub">{v}</span>,
    },
    {
      title: '核心指标',
      dataIndex: 'metric',
      width: 140,
      render: (v, rec) => (
        <span className="text-1 font-medium">
          {v}
          {rec.unit !== '-' && <span className="cell-sub ml-1">({rec.unit})</span>}
        </span>
      ),
    },
    ...evaluated.map((item, colIdx) => ({
      title: item.name,
      key: item.id,
      ellipsis: true,
      render: (_: unknown, rec: CompareRow) => {
        const cell = rec.values[colIdx];
        if (!cell) return '-';
        if (rec.metric === '阻塞错误数' && typeof cell.numeric === 'number') {
          return (
            <StatusDot tone={cell.numeric === 0 ? 'success' : 'danger'}>
              {cell.numeric === 0 ? '全部通过' : `${cell.numeric} 阻塞`}
            </StatusDot>
          );
        }
        return (
          <div className="flex items-center gap-1.5 tabular-nums" style={{ fontFamily: 'var(--font-mono)' }}>
            <span className="text-1 font-medium">{cell.raw}</span>
            {cell.delta !== undefined && Math.abs(cell.delta) >= 0.01 && (
              <span
                style={{
                  fontSize: 'var(--fs-caption)',
                  color:
                    cell.tone === 'good'
                      ? 'var(--success-text)'
                      : cell.tone === 'bad'
                        ? 'var(--danger-text)'
                        : 'var(--text-3)',
                }}
              >
                {cell.delta > 0 ? `+${cell.delta}` : cell.delta}
              </span>
            )}
          </div>
        );
      },
    })),
  ];

  return (
    <Drawer
      title={`多方案指标对比（共 ${evaluated.length} 套）`}
      open={open}
      onClose={onClose}
      width="min(92vw, 960px)"
      destroyOnHidden
    >
      {evaluated.length < 2 ? (
        <div className="text-2 py-8 text-center" style={{ fontSize: 'var(--fs-body)' }}>
          请先点击底栏「保存快照」留存至少 1 套对比方案，或勾选叠加方案后再打开对比。
        </div>
      ) : (
        <Table
          size="small"
          columns={columns}
          dataSource={rows}
          pagination={compactPagination()}
          scroll={{ x: 'max-content' }}
        />
      )}
    </Drawer>
  );
};

export default CompareDrawer;
