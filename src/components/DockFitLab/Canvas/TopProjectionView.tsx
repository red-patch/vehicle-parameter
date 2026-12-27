import { rampEnd } from '../../../utils/dockFit/ramp';
import { usePlotSize, svgPoint } from './usePlotSize';
// 亮色 CAD 俯视投影视图（SVG）：左右防撞块净距、搭接投影裁剪区、偏航最窄宽度、可点击设置 Y 剖切线

import React, { useMemo, useRef, useState } from 'react';
import { Button, Tag } from 'antd';
import { LIGHT_DOCK_PALETTE } from '../../../design-tokens';
import { buildSceneProxies, type ConvexPolyhedron } from '../../../utils/dockFit/geometryProxy';
import type {
  DockFitScenario,
  DockPoseSnapshot,
  InterferenceEvent,
  OverlapMetrics,
} from '../../../utils/dockFit/types';
import { transformPoint } from '../../../utils/dockFit/math3d';

const P = LIGHT_DOCK_PALETTE;

const DRAW_ORDER = [
  'dock_structure',
  'bumper',
  'deck',
  'lip',
  'lip_bump',
  'vehicle_floor',
  'vehicle_body',
  'rear_door',
  'tailgate',
  'tailgate_rib',
  'mechanism',
];

interface TopProjectionViewProps {
  scenario: DockFitScenario;
  pose: DockPoseSnapshot;
  overlap: OverlapMetrics;
  activeInterferences: InterferenceEvent[];
  ySliceMm: number;
  onChangeYSlice: (yMm: number) => void;
}

function hullXY(poly: ConvexPolyhedron): Array<[number, number]> | null {
  const pts: Array<[number, number]> = poly.vertices.map((v) => [v[0], v[1]]);
  const sorted = [...pts].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const uniq: Array<[number, number]> = [];
  for (const pt of sorted) {
    const prev = uniq[uniq.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.5) uniq.push(pt);
  }
  if (uniq.length < 3) return null;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const pt of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop();
    lower.push(pt);
  }
  const upper: Array<[number, number]> = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const pt = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) upper.pop();
    upper.push(pt);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

const TopProjectionView: React.FC<TopProjectionViewProps> = ({
  scenario,
  pose,
  overlap,
  activeInterferences,
  ySliceMm,
  onChangeYSlice,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [pickPts, setPickPts] = useState<Array<[number, number]>>([]);

  const worldMinX = -2700;
  const worldMaxX = Math.max(3100, rampEnd(scenario) + 900);
  const worldMinY = -1700;
  const worldMaxY = 1700;
  const { vbW, vbH } = usePlotSize(svgRef);
  const scale = Math.min((vbW - 40) / (worldMaxX - worldMinX), (vbH - 40) / (worldMaxY - worldMinY));
  const ox = vbW / 2 - ((worldMaxX + worldMinX) * scale) / 2;
  const oy = vbH / 2;

  // 右手系俯视：+X 向右，+Y 向上（即 SVG -y）
  const toSvg = (x: number, y: number): [number, number] => [ox + x * scale, oy - y * scale];
  const fromSvg = (sx: number, sy: number): [number, number] => [(sx - ox) / scale, (oy - sy) / scale];

  const proxies = useMemo(() => buildSceneProxies(scenario, pose), [scenario, pose]);
  const hitIds = useMemo(() => {
    const s = new Set<string>();
    for (const e of activeInterferences) {
      s.add(e.partA);
      s.add(e.partB);
    }
    return s;
  }, [activeInterferences]);

  const overlapWorldPoly = useMemo(() => {
    if (overlap.overlapPolygon2D.length < 3) return null;
    const lowerTf =
      scenario.scenarioType === 'D_plain_dock'
        ? {
            origin: [0, 0, scenario.bay.dockHeightMm ?? 980] as [number, number, number],
            ux: [1, 0, 0] as [number, number, number],
            uy: [0, 1, 0] as [number, number, number],
            uz: [0, 0, 1] as [number, number, number],
          }
        : scenario.scenarioType === 'C_slot' || scenario.scenarioType === 'E_direct_floor'
          ? pose.vehicleTransform
          : scenario.scenarioType === 'A_lip_on_tailgate'
            ? pose.tailgateTransform
            : pose.deckTransform;
    return overlap.overlapPolygon2D.map(([lx, ly]) => {
      const wp = transformPoint(lowerTf, [lx, ly, 0]);
      return [wp[0], wp[1]] as [number, number];
    });
  }, [
    overlap,
    pose.vehicleTransform,
    scenario.scenarioType,
    scenario.bay.dockHeightMm,
    pose.tailgateTransform,
    pose.deckTransform,
  ]);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const { x: sx, y: sy } = svgPoint(svg, e);
    const [wx, wy] = fromSvg(sx, sy);
    if (e.shiftKey) {
      setPickPts((prev) => (prev.length >= 2 ? [[wx, wy]] : [...prev, [wx, wy]]));
    } else {
      onChangeYSlice(Math.round(Math.max(-1200, Math.min(1200, wy))));
    }
  };

  const sortedProxies = useMemo(
    () => [...proxies].sort((a, b) => DRAW_ORDER.indexOf(a.category) - DRAW_ORDER.indexOf(b.category)),
    [proxies],
  );

  const innerGap = scenario.bumper.innerGapMm ?? 2060;
  const bumpProt = scenario.bumper.protrusionMm ?? 120;

  return (
    <div className="relative w-full h-full flex flex-col" style={{ background: P.studioBg }}>
      <div
        className="flex flex-wrap items-center justify-between gap-2 pl-[170px] pr-3 py-1.5 border-b border-default shrink-0"
        style={{ background: 'var(--surface-2)', fontSize: 'var(--fs-caption)' }}
      >
        <div className="flex items-center gap-2">
          <span className="text-2 font-medium">俯视投影（+X 向右 · +Y 向上）</span>
          <Tag className="m-0 font-mono tabular-nums">
            有效搭接宽 {Math.round(overlap.effectiveWidthMm)} mm · 最窄通行宽{' '}
            {Math.round(overlap.narrowestPassWidthMm)} mm
          </Tag>
        </div>
        <div className="flex items-center gap-2">
          {pickPts.length === 2 ? (() => {
            const dx = pickPts[1][0] - pickPts[0][0];
            const dy = pickPts[1][1] - pickPts[0][1];
            const dist = Math.hypot(dx, dy);
            return (
              <Tag color="processing" className="m-0 font-mono tabular-nums">
                ΔX {Math.round(dx)} · ΔY {Math.round(dy)} · L {Math.round(dist)} mm
              </Tag>
            );
          })() : (
            <span className="text-3">单击设定剖切线 Y={ySliceMm} mm · Shift+单击两点测距</span>
          )}
          {pickPts.length > 0 && (
            <Button size="small" type="text" onClick={() => setPickPts([])}>
              清除测量
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 relative">
        <svg
          data-dock-scene=""
          ref={svgRef}
          viewBox={`0 0 ${vbW} ${vbH}`}
          className="w-full h-full cursor-crosshair select-none"
          onClick={handleSvgClick}
        >
          {/* 中心线与月台前沿基准 */}
          {(() => {
            const [x0] = toSvg(0, 0);
            const [, yc] = toSvg(0, 0);
            return (
              <g>
                <line
                  x1={x0}
                  y1={0}
                  x2={x0}
                  y2={vbH}
                  stroke={P.concreteStroke}
                  strokeWidth={1.6}
                  strokeDasharray="5 3"
                />
                <line
                  x1={0}
                  y1={yc}
                  x2={vbW}
                  y2={yc}
                  stroke={P.gridMajor}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
                <text x={x0 + 4} y={14} fill={P.textSecondary} fontSize="12">
                  月台前沿 X=0
                </text>
              </g>
            );
          })()}

          {sortedProxies.map((poly) => {
            if (
              poly.id === 'ground' ||
              poly.id === 'dock_pit_floor' ||
              (poly.id.startsWith('dock_opening_') && !hitIds.has(poly.id))
            )
              return null;
            const hull = hullXY(poly);
            if (!hull) return null;
            const ptsStr = hull.map(([x, y]) => toSvg(x, y).join(',')).join(' ');
            const isHit = hitIds.has(poly.id);
            let fill = P.concrete;
            let stroke = P.concreteStroke;
            let fillOpacity = 0.65;

            if (/^(rail|slope)_/.test(poly.id)) {
              fill = P.vehicleStroke;
              stroke = P.guide;
            } else if (poly.category === 'bumper') {
              fill = P.bumperBody;
              stroke = P.bumperStroke;
              fillOpacity = 1;
            } else if (poly.category === 'deck') {
              fill = P.deckBody;
              stroke = P.deckStroke;
              fillOpacity = 0.72;
            } else if (poly.category === 'lip') {
              fill = P.lipBody;
              stroke = P.lipStroke;
              fillOpacity = 0.82;
            } else if (poly.category === 'tailgate') {
              fill = P.tailgateBody;
              stroke = P.tailgateStroke;
              fillOpacity = 0.75;
            } else if (poly.category === 'tailgate_rib') {
              fill = P.ribBody;
              stroke = P.ribStroke;
              fillOpacity = 0.95;
            } else if (poly.category === 'vehicle_body') {
              fill = P.white;
              stroke = P.vehicleStroke;
              fillOpacity = 0.25;
            } else if (poly.category === 'vehicle_floor') {
              fill = P.vehicleFrame;
              stroke = P.vehicleStroke;
              fillOpacity = 0.3;
            } else if (poly.category === 'rear_door') {
              fill = P.rearDoor;
              stroke = P.rearDoorStroke;
              fillOpacity = 0.85;
            }

            return (
              <polygon
                key={poly.id}
                points={ptsStr}
                fill={fill}
                fillOpacity={fillOpacity}
                stroke={stroke}
                strokeWidth={isHit ? 2 : 1.1}
              />
            );
          })}

          {/* 下板平面有效搭接裁剪高亮区 */}
          {overlapWorldPoly && (
            <polygon
              points={overlapWorldPoly.map(([x, y]) => toSvg(x, y).join(',')).join(' ')}
              fill={P.overlapFill}
              stroke={P.overlapStroke}
              strokeWidth={2}
            />
          )}

          {/* 防撞块净距标注 */}
          {(() => {
            const [x, yTop] = toSvg(bumpProt + 80, innerGap / 2);
            const [, yBot] = toSvg(bumpProt + 80, -innerGap / 2);
            return (
              <g>
                <line x1={x} y1={yTop} x2={x} y2={yBot} stroke={P.dimLine} strokeWidth={1} />
                <text
                  x={x + 6}
                  y={yTop - 12}
                  stroke={P.white}
                  strokeWidth={4}
                  paintOrder="stroke"
                  fill={P.textPrimary}
                  fontSize="12"
                >
                  防撞块净距 {Math.round(innerGap)} mm
                </text>
              </g>
            );
          })()}

          {/* 当前侧视剖面 Y 剖切线 */}
          {(() => {
            const [, sy] = toSvg(0, ySliceMm);
            return (
              <g>
                <line
                  x1={0}
                  y1={sy}
                  x2={vbW}
                  y2={sy}
                  stroke={P.sliceLine}
                  strokeWidth={1.8}
                  strokeDasharray="6 3"
                />
                <rect
                  x={8}
                  y={sy - 17}
                  width={138}
                  height={15}
                  rx={3}
                  fill={P.guideBg}
                  stroke={P.sliceLine}
                  strokeWidth={0.8}
                />
                <text x={14} y={sy - 6} fill={P.sliceLine} fontSize="12" fontWeight="600">
                  剖切面 Y={ySliceMm} mm
                </text>
              </g>
            );
          })()}

          {/* 干涉标记 */}
          {activeInterferences.map((hit) => {
            const [sx, sy] = toSvg(hit.contactPoint[0], hit.contactPoint[1]);
            return (
              <circle
                key={hit.id}
                cx={sx}
                cy={sy}
                r={7}
                fill={P.interferenceFill}
                stroke={P.interference}
                strokeWidth={2}
              />
            );
          })}

          {/* Shift+点击测距 */}
          {pickPts.map((pt, i) => {
            const [sx, sy] = toSvg(pt[0], pt[1]);
            return <circle key={i} cx={sx} cy={sy} r={4} fill={P.guide} stroke={P.white} strokeWidth={1} />;
          })}
          {pickPts.length === 2 &&
            (() => {
              const [x1, y1] = toSvg(pickPts[0][0], pickPts[0][1]);
              const [x2, y2] = toSvg(pickPts[1][0], pickPts[1][1]);
              const dist = Math.hypot(pickPts[1][0] - pickPts[0][0], pickPts[1][1] - pickPts[0][1]);
              return (
                <g>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={P.guide} strokeWidth={1.8} />
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 6}
                    textAnchor="middle"
                    fill={P.guide}
                    fontSize="11"
                    fontWeight="600"
                  >
                    {Math.round(dist)} mm
                  </text>
                </g>
              );
            })()}
        </svg>
      </div>
    </div>
  );
};

export default TopProjectionView;
