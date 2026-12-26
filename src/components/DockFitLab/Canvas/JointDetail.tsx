import { useRef } from 'react';
import { LIGHT_DOCK_PALETTE as P } from '../../../design-tokens';
import { buildSceneProxies } from '../../../utils/dockFit/geometryProxy';
import type {
  DockFitScenario,
  DockPoseSnapshot,
  InterferenceEvent,
  OverlapMetrics,
} from '../../../utils/dockFit/types';
import { slicePolygonXZ } from './section';
import { usePlotSize } from './usePlotSize';

interface Props {
  scenario: DockFitScenario;
  pose: DockPoseSnapshot;
  overlap: OverlapMetrics;
  hit?: InterferenceEvent;
  onToggle?: () => void;
  onInspect?: (y: number) => void;
}

const colors = {
  mechanism: P.guide,
  deck: P.deckBody,
  lip: P.lipBody,
  tailgate: P.tailgateBody,
  tailgate_rib: P.ribBody,
  lip_bump: P.hingeBump,
  bumper: P.bumperBody,
  vehicle_floor: P.vehicleFrame,
  dock_structure: P.concrete,
  vehicle_body: P.vehicleBody,
  rear_door: P.rearDoor,
};

export function JointDetail({ scenario, pose, overlap, hit, onToggle, onInspect }: Props) {
  const sample = overlap.clearanceSample;
  const target = hit?.contactPoint ?? sample?.upper;
  if (!target || (!hit && !overlap.isProjectedOverlapping)) return null;
  return <DetailPlot {...{ scenario, pose, overlap, hit, onToggle, onInspect, target }} />;
}

function DetailPlot({
  scenario,
  pose,
  overlap,
  hit,
  onToggle,
  onInspect,
  target,
}: Props & { target: [number, number, number] }) {
  const ref = useRef<SVGSVGElement>(null);
  const { vbW: w, vbH: h } = usePlotSize(ref);
  const [cx, y, cz] = target;
  const lower = hit ? undefined : overlap.clearanceSample?.lower;
  const span = Math.abs(cz - (lower?.[2] ?? cz));
  const scale = Math.min(w / 370, h / Math.max(115, span * 1.7));
  const x = (v: number) => w / 2 + (v - cx) * scale;
  const z = (v: number) => h / 2 - (v - (cz + (lower?.[2] ?? cz)) / 2) * scale;
  const color = hit || overlap.penetrationMm > 0 ? P.interference : P.guide;
  const label = hit
    ? '干涉 ' + hit.penetrationMm
    : overlap.penetrationMm > 0
      ? '穿透 ' + overlap.penetrationMm
      : '净距 ' + overlap.verticalGapMm;
  const short = Math.max(0, scenario.equipment.minOverlapMm - overlap.longitudinalOverlapMm);
  const title = hit
    ? hit.partALabel.replace('板舌铰链凸起', '铰链') + ' × ' + hit.partBLabel.replace('尾板加强筋', '加强筋')
    : overlap.firstContactLabel + ' 至' + overlap.lowerPartLabel;
  return (
    <div
      className="flex h-full items-stretch border-t border-default"
      style={{ background: P.studioBg, fontSize: 'var(--fs-caption)' }}
    >
      <div
        className="flex flex-col justify-center gap-1 px-3 shrink-0 w-[176px]"
        style={{ color: P.textPrimary }}
      >
        <strong>
          {hit ? '干涉局部' : '接缝局部'} · Y {Number(y.toFixed(1))}
        </strong>
        <span className="truncate" title={title}>
          {title}
        </span>
        {!hit && (
          <>
            <span>投影搭接 {overlap.longitudinalOverlapMm} mm</span>
            <span style={{ color: short ? P.interference : P.textSecondary }}>
              {short
                ? '不足 ' + Number(short.toFixed(1)) + ' mm'
                : '接缝台阶 ' + overlap.stepHeightMm + ' mm'}
            </span>
          </>
        )}
        {onToggle && (
          <button className="text-left text-brand" onClick={onToggle}>
            {hit ? '查看净距' : '查看干涉'}
          </button>
        )}
        {onInspect && (
          <button className="text-left text-brand" onClick={() => onInspect(y)}>
            查看此截面 →
          </button>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <svg className="w-full h-full" ref={ref} viewBox={`0 0 ${w} ${h}`}>
          {buildSceneProxies(scenario, pose).map((p) => {
            const points = slicePolygonXZ(p, y);
            return (
              points && (
                <polygon
                  key={p.id}
                  points={points.map(([a, b]) => [x(a), z(b)].join(',')).join(' ')}
                  fill={colors[p.category]}
                  stroke={P.dimLine}
                  strokeWidth={0.7}
                />
              )
            );
          })}
          {lower && (
            <line x1={x(cx)} y1={z(cz)} x2={x(lower[0])} y2={z(lower[2])} stroke={color} strokeWidth={2} />
          )}
          <circle
            cx={x(cx)}
            cy={z(cz)}
            r={hit ? 7 : 3}
            fill={hit ? P.interferenceFill : color}
            stroke={color}
            strokeWidth={2}
          />
          <path
            d={`M${x(cx)} ${z(cz)} L${w / 2 + 24} 20 H${w - 12}`}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
          />
          <rect x={w - 122} y={7} width={114} height={24} rx={4} fill={P.white} stroke={color} />
          <text x={w - 65} y={23} textAnchor="middle" fontSize={12} fontWeight={600} fill={color}>
            {label} mm
          </text>
          <g transform={`translate(10,${h - 13})`}>
            <path d={`M0 -4 V0 H${50 * scale} V-4`} stroke={P.textPrimary} fill="none" />
            <text
              y={-6}
              fontSize={11}
              fill={P.textPrimary}
              stroke={P.white}
              strokeWidth={3}
              paintOrder="stroke"
            >
              50 mm
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}
