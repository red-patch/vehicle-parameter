import { Button, Tooltip } from 'antd';
import {
  AimOutlined,
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  ToolOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import { BODY_TYPE_META, CARGO_UNIT_SPECS } from './engine/presets';
import type { BlindSpotSummary } from './sensorKit/types';
import type {
  DerivedMetrics,
  DesignerDomain,
  HealthIssue,
  LinkageDelta,
  VehicleParams,
} from './types';

interface ResultPanelProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  healthIssues: HealthIssue[];
  recentDeltas: LinkageDelta[];
  highlightedKeys: Set<string>;
  onLocateParam: (key: keyof VehicleParams, domain: DesignerDomain) => void;
  onApplyQuickFix: (patch: Partial<VehicleParams>, label: string) => void;
  hudSummary?: BlindSpotSummary;
  canonicalSummary?: BlindSpotSummary;
  evalHeightM?: number;
  onSelectSensor?: (sensorId: string) => void;
}

interface KpiCardProps {
  label: string;
  value: string | number;
  unit?: string;
  sub?: string;
  delta?: LinkageDelta;
  highlighted?: boolean;
}

const formatDeltaBadge = (delta?: LinkageDelta) => {
  if (!delta || typeof delta.prev !== 'number' || typeof delta.next !== 'number') return null;
  const diff = delta.next - delta.prev;
  if (Math.abs(diff) < 0.01) return null;
  const rounded = Number.isInteger(diff) ? diff : parseFloat(diff.toFixed(2));
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}${delta.unit ? delta.unit : ''}`;
};

const KpiCard = ({ label, value, unit, sub, delta, highlighted }: KpiCardProps) => {
  const deltaText = formatDeltaBadge(delta);
  return (
    <div
      className="rounded-lg border p-2.5 transition-colors"
      style={{
        background: highlighted ? 'var(--brand-weak)' : 'var(--surface-2)',
        borderColor: highlighted ? 'var(--brand)' : 'var(--border-default)',
      }}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-3 truncate" style={{ fontSize: 'var(--fs-caption)' }}>
          {label}
        </span>
        {deltaText && (
          <span
            className="text-brand font-mono tabular-nums px-1 rounded"
            style={{ fontSize: 'var(--fs-caption)', background: 'var(--brand-weak)' }}
          >
            {deltaText}
          </span>
        )}
      </div>
      <div
        className="text-1 font-bold tabular-nums mt-0.5"
        style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-page)', lineHeight: 1.2 }}
      >
        {value}
        {unit && (
          <span className="text-3 font-normal ml-1" style={{ fontSize: 'var(--fs-caption)' }}>
            {unit}
          </span>
        )}
      </div>
      {sub && (
        <div className="text-3 truncate mt-1" style={{ fontSize: 'var(--fs-caption)' }}>
          {sub}
        </div>
      )}
    </div>
  );
};

const ResultPanel = ({
  params,
  derived,
  healthIssues,
  recentDeltas,
  highlightedKeys,
  onLocateParam,
  onApplyQuickFix,
  hudSummary,
  canonicalSummary,
  evalHeightM = 0,
  onSelectSensor,
}: ResultPanelProps) => {
  const deltaByKey = new Map(recentDeltas.map(d => [d.key, d]));
  const bodyMeta = BODY_TYPE_META[params.bodyType] ?? BODY_TYPE_META.logistics;
  const unitSpec = CARGO_UNIT_SPECS[params.cargoUnitType] ?? CARGO_UNIT_SPECS.cage;
  const errorCount = healthIssues.filter(i => i.severity === 'error').length;
  const warningCount = healthIssues.filter(i => i.severity === 'warning').length;
  const occlusionWarnings = (canonicalSummary?.occlusionDiagnostics ?? [])
    .filter(d => !d.skippedLowSample && d.occludedRatio >= 0.1)
    .sort((a, b) => b.occludedRatio - a.occludedRatio)
    .slice(0, 3);

  const specRows: Array<{ label: string; value: string }> = [
    {
      label: '外廓尺寸',
      value: `${Math.round(params.actualOverallLength)}×${Math.round(params.overallWidth)}×${Math.round(params.overallHeight)}`,
    },
    {
      label: `${bodyMeta.cargoLabel}内空`,
      value: `${Math.round(params.innerCargoLength)}×${Math.round(params.innerCargoWidth)}×${Math.round(params.innerCargoHeight)}`,
    },
    {
      label: '整备 / 满载',
      value: `${derived.curbWeightKg} / ${derived.gvwKg} kg`,
    },
    {
      label: '前 / 后轴荷',
      value: `${Math.round(derived.frontAxleLoadRatio * 100)}% / ${Math.round(derived.rearAxleLoadRatio * 100)}%`,
    },
    {
      label: '后悬 / 超出',
      value: `${Math.round(params.chassisOverhangRear)} / +${Math.round(params.cargoRearOverhang)} mm`,
    },
    {
      label: '最大爬坡度',
      value: `${derived.maxGradePct}% · SSF ${derived.staticStabilityFactor}`,
    },
    {
      label: '近场盲区',
      value: `${derived.frontBlindSpotM} m${derived.rearLidarBlocked ? ' (后遮挡)' : ''}`,
    },
    {
      label: '智驾功耗占比',
      value: `${derived.autonomousEnergySharePct}% · ${derived.energyPer100Km} kWh/百km`,
    },
    {
      label: `${unitSpec.shortName}装载`,
      value: `${derived.packingTotal} 件 (${derived.packingUtilizationPct}%)`,
    },
    {
      label: '三通过角 α/β/θ',
      value: `${params.approachAngle}° / ${params.departureAngle}° / ${derived.breakoverAngle}°`,
    },
  ];

  return (
    <div
      data-lab-sidebar="result"
      className="w-[264px] xl:w-[296px] shrink-0 surface-container border-l border-default flex flex-col gap-3 overflow-y-auto p-3"
    >
      {/* 标题 */}
      <div className="flex items-center justify-between">
        <span className="text-1 font-semibold" style={{ fontSize: 'var(--fs-title)' }}>
          L4 决策驾驶舱
        </span>
        <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
          {bodyMeta.label}
        </span>
      </div>

      {/* 2×2 核心 KPI */}
      <div className="grid grid-cols-2 gap-2">
        <KpiCard
          label="内空容积"
          value={params.innerCargoVolume}
          unit="m³"
          sub={`利用 ${derived.packingUtilizationPct}%`}
          delta={deltaByKey.get('innerCargoVolume')}
          highlighted={highlightedKeys.has('innerCargoVolume')}
        />
        <KpiCard
          label="满载续航"
          value={derived.estimatedRangeKm}
          unit="km"
          sub={`作业 ${derived.operatingHours}h · ${params.batteryKwh}kWh`}
          delta={deltaByKey.get('estimatedRangeKm')}
          highlighted={highlightedKeys.has('estimatedRangeKm')}
        />
        <KpiCard
          label="额定载重"
          value={params.payloadKg}
          unit="kg"
          sub={`总重 ${derived.gvwKg} kg`}
          delta={deltaByKey.get('gvwKg')}
          highlighted={highlightedKeys.has('gvwKg')}
        />
        <KpiCard
          label="最小转弯半径"
          value={derived.turningRadiusOuterM}
          unit="m"
          sub={`${params.isFourWheelSteer ? '4WS' : '2WS'} · 通道 ${derived.uTurnCorridorM}m`}
          delta={deltaByKey.get('turningRadiusOuterM')}
          highlighted={highlightedKeys.has('turningRadiusOuterM')}
        />
      </div>

      {/* 多传感器盲区与冗余评估卡 */}
      {hudSummary && (
        <div
          className="rounded-lg border border-default px-2.5 py-2 flex flex-col gap-1.5"
          style={{ background: 'var(--surface-2)' }}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-1 font-semibold" style={{ fontSize: 'var(--fs-aux)' }}>
              感知盲区评估
            </span>
            <span
              className="text-3 font-mono tabular-nums"
              style={{ fontSize: 'var(--fs-caption)' }}
            >
              切片 {evalHeightM}m
            </span>
          </div>

          <div
            className="grid grid-cols-2 gap-x-2 gap-y-1 tabular-nums"
            style={{ fontSize: 'var(--fs-caption)', fontFamily: 'var(--font-mono)' }}
          >
            <span className="text-2">前 {hudSummary.frontMaxBlindM}m · 后 {hudSummary.rearMaxBlindM}m</span>
            <span className="text-2 text-right">左 {hudSummary.leftMaxBlindM}m · 右 {hudSummary.rightMaxBlindM}m</span>
            <span className="text-3 col-span-2">四角最大径向盲区 {hudSummary.cornerMaxBlindM}m</span>
          </div>

          <div
            className="flex items-center justify-between gap-1 pt-1 border-t border-default"
            style={{ fontSize: 'var(--fs-caption)' }}
          >
            <span className="text-3">0–3m 近场盲区</span>
            <span className="text-1 font-mono tabular-nums">
              {hudSummary.nearBlindAreaM2}m² · 覆盖 {hudSummary.nearCoveragePct}%
            </span>
          </div>

          <div
            className="flex items-center justify-between gap-1"
            style={{ fontSize: 'var(--fs-caption)' }}
          >
            <span className="text-3">0–5m 冗余 / 异构</span>
            <span className="text-1 font-mono tabular-nums">
              {hudSummary.redundancy5mPct}% / {hudSummary.heteroRedundancy5mPct}%
            </span>
          </div>

          {occlusionWarnings.length > 0 && (
            <div className="flex flex-col gap-1 pt-1 border-t border-default">
              <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                自遮挡提示（点击定位）
              </span>
              {occlusionWarnings.map(diag => (
                <button
                  key={diag.sensorId}
                  type="button"
                  className="flex items-center justify-between gap-1 text-left rounded px-1.5 py-0.5 border border-default cursor-pointer"
                  style={{
                    background: 'var(--surface-3)',
                    fontSize: 'var(--fs-caption)',
                    color: 'var(--warning-text)',
                  }}
                  onClick={() => onSelectSensor?.(diag.sensorId)}
                >
                  <span className="truncate">
                    {diag.code} {diag.name}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {Math.round(diag.occludedRatio * 100)}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 紧凑规格明细 */}
      <div
        className="rounded-lg border border-default px-2.5 py-2 flex flex-col gap-1.5"
        style={{ background: 'var(--surface-3)' }}
      >
        {specRows.map(row => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-2"
            style={{ fontSize: 'var(--fs-aux)' }}
          >
            <span className="text-3 shrink-0">{row.label}</span>
            <span
              className="text-1 font-medium tabular-nums truncate text-right"
              style={{ fontFamily: 'var(--font-mono)' }}
              title={row.value}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>

      {/* 工程与法规体检 */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-1 font-semibold" style={{ fontSize: 'var(--fs-body)' }}>
            工程与法规体检
          </span>
          {healthIssues.length === 0 ? (
            <StatusDot tone="success">全部通过</StatusDot>
          ) : (
            <span className="text-3 tabular-nums" style={{ fontSize: 'var(--fs-caption)' }}>
              {errorCount > 0 ? `${errorCount} 阻塞` : ''}
              {errorCount > 0 && warningCount > 0 ? ' · ' : ''}
              {warningCount > 0 ? `${warningCount} 提示` : ''}
            </span>
          )}
        </div>

        {healthIssues.length === 0 ? (
          <div
            className="rounded-lg border border-default p-2.5 flex items-center gap-2 text-2"
            style={{ background: 'var(--surface-2)', fontSize: 'var(--fs-aux)' }}
          >
            <CheckCircleOutlined style={{ color: 'var(--success)' }} />
            <span>几何、三电、感知盲区与法规红线均在合理区间。</span>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {healthIssues.map(issue => {
              const isErr = issue.severity === 'error';
              return (
                <div
                  key={issue.id}
                  className="rounded-lg border p-2 flex flex-col gap-1 transition-colors"
                  style={{
                    background: 'var(--surface-2)',
                    borderColor: 'var(--border-default)',
                    borderLeft: `3px solid ${isErr ? 'var(--danger)' : 'var(--warning)'}`,
                  }}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div
                      className="flex items-start gap-1.5 font-medium cursor-pointer hover:underline"
                      style={{
                        fontSize: 'var(--fs-aux)',
                        color: isErr ? 'var(--danger-text)' : 'var(--warning-text)',
                      }}
                      onClick={() => onLocateParam(issue.targetKey, issue.domain)}
                    >
                      {isErr ? (
                        <ExclamationCircleOutlined style={{ marginTop: 2, flexShrink: 0 }} />
                      ) : (
                        <WarningOutlined style={{ marginTop: 2, flexShrink: 0 }} />
                      )}
                      <span>{issue.title}</span>
                    </div>

                    <Tooltip title="定位到参数">
                      <Button
                        type="text"
                        size="small"
                        icon={<AimOutlined />}
                        onClick={() => onLocateParam(issue.targetKey, issue.domain)}
                        style={{ padding: 0, width: 20, height: 20, flexShrink: 0 }}
                      />
                    </Tooltip>
                  </div>

                  <div className="text-3" style={{ fontSize: 'var(--fs-caption)', lineHeight: 1.4 }}>
                    {issue.detail}
                  </div>

                  {issue.quickFix && (
                    <div className="mt-0.5">
                      <Button
                        size="small"
                        icon={<ToolOutlined />}
                        onClick={() =>
                          onApplyQuickFix(issue.quickFix!.patch, issue.quickFix!.label)
                        }
                        style={{ fontSize: 'var(--fs-caption)', height: 22, padding: '0 8px' }}
                      >
                        {issue.quickFix.label}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default ResultPanel;
