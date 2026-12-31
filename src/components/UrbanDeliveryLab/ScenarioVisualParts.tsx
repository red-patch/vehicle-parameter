import React from 'react';
import {
  DEFAULT_CATALOG,
  nodeDisplayName,
  v5Catalog,
  v5FindById,
  v5Valid,
  V5_RETURN_MODES,
  V5_TIME_TYPES,
} from '../../utils/urbanDelivery/catalog';
import {
  drawCarV5Svg,
  drawLegacyCarSvg,
  renderOpsIconSvg,
  renderRouteSvg,
  resolveVehicleSpec,
} from '../../utils/urbanDelivery/svgRender';
import {
  formatTimeBlockRange,
  hhmmToMin,
  parseLegacyPeriodsToBlocks,
  splitTimeBlock,
} from '../../utils/urbanDelivery/time';
import type {
  EvidenceLevel,
  RobovanStatus,
  UrbanDeliveryCatalog,
  UrbanDeliveryScenario,
} from '../../utils/urbanDelivery/types';
import { validateFleetGroupsV5 } from '../../utils/urbanDelivery/validation';

export const EvidenceBadge: React.FC<{ level: EvidenceLevel }> = ({ level }) => {
  const cls =
    level === '现场实测'
      ? 'ud-chip ud-chip-success'
      : level === '访谈校准'
        ? 'ud-chip ud-chip-info'
        : 'ud-chip';
  return <span className={cls}>{level}</span>;
};

export const CutInBadge: React.FC<{ status: RobovanStatus | string }> = ({ status }) => {
  const cls =
    status === '直接可切'
      ? 'ud-chip ud-chip-success'
      : status === '需核实卸货责任'
        ? 'ud-chip ud-chip-warning'
        : status === '待评估'
          ? 'ud-chip'
          : 'ud-chip ud-chip-info';
  return <span className={cls}>{status}</span>;
};

export const RouteVisual: React.FC<{
  scenario: UrbanDeliveryScenario;
  catalog?: UrbanDeliveryCatalog;
  compact?: boolean;
}> = ({ scenario, catalog = DEFAULT_CATALOG, compact = false }) => {
  const cat = v5Catalog(catalog);
  const segs = Array.isArray(scenario.segments) ? scenario.segments : [];
  if (!segs.length) {
    return <span className="ud-muted">暂未配置运输路段</span>;
  }
  const svg = renderRouteSvg(scenario, cat, compact);
  const modeMap = new Map(cat.routeModes.map((m) => [m.id, m.name]));
  const retMap = new Map(V5_RETURN_MODES.map((m) => [m.id, m.name]));

  return (
    <div>
      {svg && <div dangerouslySetInnerHTML={{ __html: svg }} />}
      {!compact && (
        <div className="ud-route-list">
          {segs.map((seg) => {
            const fn = nodeDisplayName(seg.fromNodeId, seg.fromCustomName, cat) || '未指定起点';
            const tn = nodeDisplayName(seg.toNodeId, seg.toCustomName, cat) || '未指定终点';
            const mLabel = modeMap.get(seg.mode) || seg.mode;
            const cLabel =
              seg.count !== null && seg.count !== undefined ? `${seg.count} 点` : seg.countText || '';
            const rLabel = retMap.get(seg.returnMode as never) || '';
            const dockLabel = [seg.dockFrom, seg.dockTo].filter(Boolean).join(' → ');
            return (
              <div key={seg.id} className="ud-route-item">
                <div className="font-medium text-1">
                  {fn} → {tn}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                  <span className="ud-chip ud-chip-brand">{mLabel}</span>
                  {cLabel && <span className="ud-muted">{cLabel}</span>}
                  {rLabel && rLabel !== '待采集' && <span className="ud-muted">{rLabel}</span>}
                  {dockLabel && <span className="ud-muted">{dockLabel}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const FleetVisual: React.FC<{
  scenario: UrbanDeliveryScenario;
  catalog?: UrbanDeliveryCatalog;
  compact?: boolean;
}> = ({ scenario, catalog = DEFAULT_CATALOG, compact = false }) => {
  const cat = v5Catalog(catalog);
  const groups = Array.isArray(scenario.fleetGroupsV5) ? scenario.fleetGroupsV5 : [];

  if (!groups.length) {
    if (scenario.blueprint) {
      const legacySvg = drawLegacyCarSvg(scenario.blueprint);
      return (
        <div className="ud-car-line">
          {legacySvg && (
            <div className="ud-car-sketch" dangerouslySetInnerHTML={{ __html: legacySvg }} />
          )}
          <div className="ud-car-info">{scenario.fleet || <span className="ud-muted">待采集</span>}</div>
        </div>
      );
    }
    return <span className="ud-muted">{scenario.fleet || scenario.mix || '待采集'}</span>;
  }

  const segMap = new Map((scenario.segments || []).map((seg) => [seg.id, seg]));
  const vRes = validateFleetGroupsV5(groups);
  const notes = [...vRes.errors, ...vRes.warnings];

  const groupModels: Array<{
    g: (typeof groups)[number];
    segLabel: string;
    cars: Array<{ spec: ReturnType<typeof resolveVehicleSpec>; svg: string }>;
    hasPct: boolean;
    pctText: string;
    metaText: string;
  }> = [];
  let drawn = 0;
  for (const g of groups) {
    const seg = g.segmentId ? segMap.get(g.segmentId) : null;
    const segLabel = seg
      ? `${nodeDisplayName(seg.fromNodeId, seg.fromCustomName, cat) || '起点'}→${nodeDisplayName(seg.toNodeId, seg.toCustomName, cat) || '终点'}`
      : '';
    const cars: Array<{ spec: ReturnType<typeof resolveVehicleSpec>; svg: string }> = [];
    for (const v of g.vehicles || []) {
      const spec = resolveVehicleSpec(v, cat);
      const svg = !compact || drawn < 2 ? drawCarV5Svg(spec, cat) : '';
      if (svg) drawn += 1;
      cars.push({ spec, svg });
    }
    const hasPct = g.pct !== null && g.pct !== undefined;
    const pctText = hasPct
      ? `${cars.length > 1 ? '合计 ' : ''}${g.pct}%${g.basis ? ` · ${g.basis}` : ''}`
      : '占比待填';
    const metaText = [segLabel, g.purpose, g.role].filter(Boolean).join(' · ');
    groupModels.push({ g, segLabel, cars, hasPct, pctText, metaText });
  }

  return (
    <div className="ud-fleet-wrap">
      {groupModels.map(({ g, segLabel, cars, hasPct, pctText, metaText }) => (
        <div key={g.id} className={`ud-fleet-group${compact ? ' is-compact' : ''}`}>
          <div className="ud-fg-head">
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              {compact ? (
                metaText && <span className="ud-muted">{metaText}</span>
              ) : (
                <>
                  {segLabel && <span className="ud-chip ud-chip-brand">{segLabel}</span>}
                  {g.purpose && <span className="ud-sub">{g.purpose}</span>}
                  {g.role && <span className="ud-chip">{g.role}</span>}
                </>
              )}
            </div>
            <span className={`ud-fg-pct${hasPct ? '' : ' is-missing'}`}>{pctText}</span>
          </div>

          <div className="flex flex-col gap-1">
            {cars.map(({ spec, svg }) => {
              const lenHint = spec.lengthM ? `${spec.lengthM}m（${spec.lengthType || '标称规格'}）` : '';
              return (
                <div key={spec.id} className="ud-car-line">
                  {svg && (
                    <div className="ud-car-sketch" dangerouslySetInnerHTML={{ __html: svg }} />
                  )}
                  <div className="ud-car-info">
                    <div className="font-medium text-1">{spec.label}</div>
                    {!compact && lenHint && <div className="ud-muted">{lenHint}</div>}
                    {!compact && (spec.partNames.length > 0 || spec.customParts.length > 0) && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {spec.partNames.map((n, i) => {
                          const pid = spec.partIds[i];
                          const cls =
                            pid === 'part_reefer' || pid === 'part_dual_temp'
                              ? 'ud-chip ud-chip-info'
                              : pid === 'part_taillift'
                                ? 'ud-chip ud-chip-brand'
                                : 'ud-chip';
                          return (
                            <span key={`${spec.id}-${pid}`} className={cls}>
                              {n}
                            </span>
                          );
                        })}
                        {spec.customParts.map((cp) => (
                          <span key={`${spec.id}-${cp}`} className="ud-chip ud-chip-dashed">
                            {cp}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {!compact && notes.length > 0 && (
        <div
          className={`px-2 py-1 rounded text-caption border ${
            vRes.errors.length
              ? 'border-danger bg-danger-weak text-danger-text'
              : 'border-warning bg-warning-weak text-warning-text'
          }`}
        >
          {notes.join('；')}
        </div>
      )}
    </div>
  );
};

export const OperationsVisual: React.FC<{
  scenario: UrbanDeliveryScenario;
  catalog?: UrbanDeliveryCatalog;
}> = ({ scenario, catalog = DEFAULT_CATALOG }) => {
  const cat = v5Catalog(catalog);
  const ops = scenario.operations;
  const groups = [
    {
      label: '货类',
      ids: ops?.cargoTypeIds || [],
      list: cat.cargoTypes,
      customs: ops?.customCargoTypes || [],
    },
    {
      label: '包装',
      ids: ops?.packageIds || [],
      list: cat.packages,
      customs: ops?.customPackages || [],
    },
    {
      label: '装卸',
      ids: ops?.handlingToolIds || [],
      list: cat.handlingTools,
      customs: ops?.customHandlingTools || [],
    },
  ].filter((g) => g.ids.length > 0 || g.customs.filter(Boolean).length > 0);

  if (!groups.length) return <span className="ud-muted">待采集</span>;

  return (
    <div className="ud-ops-wrap">
      {groups.map((g) => (
        <div key={g.label} className="ud-ops-row">
          <span className="ud-ops-label">{g.label}</span>
          {g.ids.map((id) => {
            const item = v5FindById(g.list, id);
            return (
              <span key={id} className="ud-ops-item">
                {item?.icon && (
                  <span
                    className="inline-flex items-center"
                    dangerouslySetInnerHTML={{ __html: renderOpsIconSvg(item.icon) }}
                  />
                )}
                {item ? item.name : id}
              </span>
            );
          })}
          {g.customs.filter(Boolean).map((name) => (
            <span key={name} className="ud-ops-item is-custom">
              {name}
            </span>
          ))}
        </div>
      ))}
      {scenario.role && <div className="ud-muted">分工：{scenario.role}</div>}
    </div>
  );
};

export const TimelineVisual: React.FC<{
  scenario: UrbanDeliveryScenario;
  compact?: boolean;
}> = ({ scenario, compact = false }) => {
  const blocks = scenario.schedule?.blocks || [];
  const hasLegacy = Boolean(scenario.drive || scenario.wait);
  if (!blocks.length && !hasLegacy) {
    return (
      <div>
        {scenario.window ? <div className="ud-sub">{scenario.window}</div> : <span className="ud-muted">待采集</span>}
        <div className="ud-muted">时段待采集</div>
      </div>
    );
  }

  const effective = blocks.length
    ? blocks
    : [
        ...parseLegacyPeriodsToBlocks(scenario.drive, 'drive'),
        ...parseLegacyPeriodsToBlocks(scenario.wait, 'load'),
      ];

  const segs: Array<{ fromMin: number; toMin: number; type: string }> = [];
  const labels: string[] = [];
  let hasOvernight = false;

  for (const b of effective) {
    const startMin = hhmmToMin(b.start);
    const endMin = hhmmToMin(b.end);
    if (b.overnight || endMin < startMin) hasOvernight = true;
    for (const seg of splitTimeBlock(b)) {
      segs.push({ ...seg, type: b.type || 'drive' });
    }
    const r = formatTimeBlockRange(b);
    if (r) {
      const name = V5_TIME_TYPES.find((t) => t.id === b.type)?.name || b.type;
      labels.push(`${name} ${r}`);
    }
  }

  return (
    <div>
      <div className="flex items-center gap-1 flex-wrap text-caption text-1">
        <span>{scenario.window || labels[0] || ''}</span>
        {hasOvernight && <span className="ud-chip ud-chip-warning">跨午夜</span>}
      </div>
      <div className="ud-tl-bar">
        {segs.map((seg, i) => {
          const left = (seg.fromMin / 1440) * 100;
          const width = Math.max(0.8, ((seg.toMin - seg.fromMin) / 1440) * 100);
          return (
            <i
              key={`${seg.type}-${i}`}
              className={`ud-tl-seg ${seg.type}`}
              style={{ left: `${left.toFixed(2)}%`, width: `${width.toFixed(2)}%` }}
            />
          );
        })}
      </div>
      <div className="ud-axis">
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>
      {!compact && (
        <>
          <div className="ud-tl-legend">
            <span>
              <i className="ud-tl-swatch drive" />
              行驶
            </span>
            <span>
              <i className="ud-tl-swatch wait" />
              等待
            </span>
            <span>
              <i className="ud-tl-swatch load" />
              装卸
            </span>
            <span>
              <i className="ud-tl-swatch charge" />
              充电
            </span>
          </div>
          {labels.length > 0 && <div className="ud-muted mt-1">{labels.join(' · ')}</div>}
        </>
      )}
    </div>
  );
};

export const MetricsVisual: React.FC<{ scenario: UrbanDeliveryScenario }> = ({ scenario }) => {
  const scale = (v: number | null) =>
    v === null || !Number.isFinite(v) ? 0 : Math.max(0, Math.min(v / 3, 100));
  const hasDaily = v5Valid(scenario.daily);
  const hasTrip = v5Valid(scenario.trip);
  const hasRadius = v5Valid(scenario.radius);
  const dwellMinText = v5Valid(scenario.dwellMinutes)
    ? `${scenario.dwellMinutes} min`
    : scenario.minutes || '待采集';

  return (
    <div>
      <div className="ud-between">
        <span className="ud-mono-num text-1">
          {hasDaily ? `${scenario.daily} km` : <span className="ud-muted font-normal">待采集</span>}
        </span>
        <span className="ud-muted">半径 {hasRadius ? `${scenario.radius} km` : '待采集'}</span>
      </div>
      <div className="ud-barline">
        {hasDaily && <i className="ud-barline-daily" style={{ width: `${scale(scenario.daily)}%` }} />}
        {hasTrip && <i className="ud-barline-trip" style={{ width: `${scale(scenario.trip)}%` }} />}
        {hasRadius && (
          <b className="ud-barline-radius" style={{ left: `${scale(scenario.radius)}%` }} />
        )}
      </div>
      <div className="ud-between">
        <span className="ud-muted">单趟 {hasTrip ? `${scenario.trip} km` : '待采集'}</span>
        <span className="ud-muted">单点 {dwellMinText}</span>
      </div>
    </div>
  );
};

export const DwellRatioVisual: React.FC<{ scenario: UrbanDeliveryScenario }> = ({ scenario }) => {
  if (!v5Valid(scenario.dwell)) return <span className="ud-muted">待采集</span>;
  const dwell = Number(scenario.dwell);
  const drive = Number((100 - dwell).toFixed(2));
  const dwellMin = v5Valid(scenario.dwellMinutes) ? `${scenario.dwellMinutes} min/点` : scenario.minutes;

  return (
    <div>
      <div className="ud-between">
        <span className="font-medium text-1">{scenario.stops || '—'}</span>
        <span className="ud-muted">{dwellMin || '待采集'}</span>
      </div>
      <div className="ud-ratio-track">
        <div className="ud-ratio-fill" style={{ width: `${Math.max(0, Math.min(100, drive))}%` }} />
      </div>
      <div className="ud-between">
        <span className="ud-muted text-brand">行驶 {drive}%</span>
        <span className={dwell >= 60 ? 'text-warning-text font-medium text-caption' : 'ud-muted'}>
          停靠 {dwell}%
        </span>
      </div>
    </div>
  );
};
