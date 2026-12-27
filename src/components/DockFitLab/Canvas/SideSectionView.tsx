import { lipOnFloor, noTailgate, rampEnd, facility, slotMode, site } from '../../../utils/dockFit/ramp';
// 亮色 CAD 侧视剖面视图（SVG）：支持切换/定位到 Y 截面（中心线/加强筋/首次干涉）、两点测距与高差、字段聚焦高亮

import React, { useMemo, useRef, useState } from 'react';
import { Button, Slider, Space, Tag } from 'antd';
import { LIGHT_DOCK_PALETTE } from '../../../design-tokens';
import { buildSceneProxies, type ConvexPolyhedron } from '../../../utils/dockFit/geometryProxy';
import type {
  DockFitScenario,
  DockPoseSnapshot,
  InterferenceEvent,
  OverlapMetrics,
} from '../../../utils/dockFit/types';
import { slicePolygonXZ } from './section';
import { usePlotSize, svgPoint } from './usePlotSize';
import { buildMeasureGuide } from './measureGuides';

const P = LIGHT_DOCK_PALETTE;

interface SideSectionViewProps {
  scenario: DockFitScenario;
  pose: DockPoseSnapshot;
  overlap: OverlapMetrics;
  firstInterference: InterferenceEvent | null;
  activeInterferences: InterferenceEvent[];
  focusedFieldKey: string | null;
  ySliceMm: number;
  onChangeYSlice: (yMm: number) => void;
}

const SideSectionView: React.FC<SideSectionViewProps> = ({
  scenario,
  pose,
  overlap,
  firstInterference,
  activeInterferences,
  focusedFieldKey,
  ySliceMm,
  onChangeYSlice,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [pickPts, setPickPts] = useState<Array<[number, number]>>([]);

  const worldMinX = slotMode(scenario) ? Math.min(-3100, -site(scenario).slotDepthMm - 720) : -3100;
  const worldMaxX = Math.max(3200, rampEnd(scenario) + 700, pose.wheels[2][0] + 600);
  const worldMinZ = -180;
  const worldMaxZ = facility(scenario) ? 3200 : 2400;
  const { vbW, vbH } = usePlotSize(svgRef);
  const scale = Math.min((vbW - 40) / (worldMaxX - worldMinX), (vbH - 40) / (worldMaxZ - worldMinZ));
  const ox = vbW / 2 - ((worldMaxX + worldMinX) * scale) / 2;
  const oz = vbH / 2 + ((worldMaxZ + worldMinZ) * scale) / 2;

  const toSvg = (x: number, z: number): [number, number] => [ox + x * scale, oz - z * scale];
  const fromSvg = (sx: number, sy: number): [number, number] => [(sx - ox) / scale, (oz - sy) / scale];

  const proxies = useMemo(() => buildSceneProxies(scenario, pose), [scenario, pose]);
  const hitIds = useMemo(() => {
    const s = new Set<string>();
    for (const h of activeInterferences) {
      s.add(h.partA);
      s.add(h.partB);
    }
    return s;
  }, [activeInterferences]);

  const guide = useMemo(
    () => buildMeasureGuide(scenario, pose, focusedFieldKey),
    [scenario, pose, focusedFieldKey],
  );

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const { x: sx, y: sy } = svgPoint(svg, e);
    const wPt = fromSvg(sx, sy);
    setPickPts((prev) => (prev.length >= 2 ? [wPt] : [...prev, wPt]));
  };

  const measureInfo = useMemo(() => {
    if (pickPts.length < 2) return null;
    const [a, b] = pickPts;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const dist = Math.hypot(dx, dz);
    const angle = (Math.atan2(dz, dx) * 180) / Math.PI;
    return { a, b, dx, dz, dist, angle };
  }, [pickPts]);

  const quickRibY = noTailgate(scenario) ? null : scenario.tailgate.ribs[0]?.yCenterMm ?? null;
  const spacing = [500, 1000, 2000, 5000].find((n) => n * scale > 46) ?? 10000;
  const gridXs: number[] = [];
  for (let x = Math.ceil(worldMinX / spacing) * spacing; x < worldMaxX; x += spacing) gridXs.push(x);
  const gridZs = [0, 500, 1000, 1500, 2000];

  const getFillStroke = (poly: ConvexPolyhedron): { fill: string; stroke: string; dash?: string } => {
    switch (poly.category) {
      case 'mechanism':
        return { fill: P.guide, stroke: P.vehicleFrame };
      case 'dock_structure':
        return { fill: 'url(#dock-concrete-hatch)', stroke: P.concreteStroke };
      case 'bumper':
        return { fill: P.bumperBody, stroke: P.bumperStroke };
      case 'deck':
        return { fill: P.deckBody, stroke: P.deckStroke };
      case 'lip':
        return { fill: P.lipBody, stroke: P.lipStroke };
      case 'lip_bump':
        return { fill: P.hingeBump, stroke: P.bumperStroke };
      case 'vehicle_floor':
        return { fill: P.vehicleFrame, stroke: P.vehicleStroke };
      case 'vehicle_body':
        return { fill: P.white, stroke: P.vehicleStroke, dash: '4 3' };
      case 'rear_door':
        return { fill: P.rearDoor, stroke: P.rearDoorStroke };
      case 'tailgate':
        return { fill: P.tailgateBody, stroke: P.tailgateStroke };
      case 'tailgate_rib':
        return { fill: P.ribBody, stroke: P.ribStroke };
      default:
        return { fill: P.concrete, stroke: P.concreteStroke };
    }
  };

  return (
    <div className="relative w-full h-full flex flex-col" style={{ background: P.studioBg }}>
      {/* 顶部 Y 截面切换工具条 */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pl-[170px] pr-3 py-1.5 border-b border-default shrink-0"
        style={{ background: 'var(--surface-2)', fontSize: 'var(--fs-caption)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-2 font-medium whitespace-nowrap">
            侧视剖面 Y = {Number(ySliceMm.toFixed(1))} mm
          </span>
          <div className="w-[140px]">
            <Slider
              min={-1200}
              max={1200}
              step={10}
              value={ySliceMm}
              onChange={(v) => onChangeYSlice(v)}
              tooltip={{ formatter: (v) => `${v} mm` }}
            />
          </div>
          <Space size={4}>
            <Button size="small" onClick={() => onChangeYSlice(0)}>
              中心线
            </Button>
            {quickRibY !== null && (
              <Button size="small" onClick={() => onChangeYSlice(quickRibY)}>
                加强筋 ({quickRibY})
              </Button>
            )}
            {firstInterference && (
              <Button size="small" danger onClick={() => onChangeYSlice(firstInterference.ySliceMm)}>
                干涉面 ({firstInterference.ySliceMm})
              </Button>
            )}
          </Space>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {measureInfo ? (
            <Tag color="processing" className="m-0 font-mono tabular-nums">
              ΔX {Math.round(measureInfo.dx)} · ΔZ {Math.round(measureInfo.dz)} · L{' '}
              {Math.round(measureInfo.dist)} mm · {measureInfo.angle.toFixed(1)}°
            </Tag>
          ) : (
            <span className="text-3">点击画布两点测距与高差</span>
          )}
          {pickPts.length > 0 && (
            <Button size="small" type="text" onClick={() => setPickPts([])}>
              清除测量
            </Button>
          )}
        </div>
      </div>

      {/* SVG 工程剖面图 */}
      <div className="flex-1 min-h-0 relative">
        <svg
          data-dock-scene=""
          ref={svgRef}
          viewBox={`0 0 ${vbW} ${vbH}`}
          className="w-full h-full cursor-crosshair select-none"
          onClick={handleSvgClick}
        >
          <defs>
            <pattern
              id="dock-concrete-hatch"
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="8" height="8" fill={P.concrete} />
              <line x1="0" y1="0" x2="0" y2="8" stroke={P.concreteHatch} strokeWidth="2" />
            </pattern>
          </defs>

          {/* 背景网格 */}
          {gridXs.map((gx) => {
            const [sx] = toSvg(gx, 0);
            return (
              <g key={`gx-${gx}`}>
                <line
                  x1={sx}
                  y1={0}
                  x2={sx}
                  y2={vbH}
                  stroke={gx === 0 ? P.gridMajor : P.gridMinor}
                  strokeWidth={gx === 0 ? 1.4 : 0.8}
                  strokeDasharray={gx === 0 ? '4 3' : undefined}
                />
                <text x={sx + 2} y={vbH - 8} fill={P.dimMuted} fontSize="12">
                  {gx}
                </text>
              </g>
            );
          })}
          {gridZs.map((gz) => {
            const [, sy] = toSvg(0, gz);
            return (
              <g key={`gz-${gz}`}>
                <line
                  x1={0}
                  y1={sy}
                  x2={vbW}
                  y2={sy}
                  stroke={gz === 0 ? P.concreteStroke : P.gridMinor}
                  strokeWidth={gz === 0 ? 1.8 : 0.8}
                />
                <text x={4} y={sy - 3} fill={P.dimMuted} fontSize="12">
                  {gz}
                </text>
              </g>
            );
          })}

          {/* 刚体剖切多边形 */}
          {proxies.map((poly) => {
            if (poly.id === 'ground' || (poly.id.startsWith('dock_opening_') && !hitIds.has(poly.id)))
              return null;
            const rail = /^(rail|slope)_/.test(poly.id);
            const hull = slicePolygonXZ(poly, rail ? (poly.aabb.minY + poly.aabb.maxY) / 2 : ySliceMm);
            if (!hull) return null;
            const st = getFillStroke(poly);
            const ptsStr = hull.map(([x, z]) => toSvg(x, z).join(',')).join(' ');
            return (
              <polygon
                key={poly.id}
                points={ptsStr}
                fill={rail ? P.vehicleStroke : st.fill}
                stroke={st.stroke}
                strokeWidth={hitIds.has(poly.id) ? 2 : 1.2}
                strokeDasharray={st.dash}
                fillOpacity={poly.category === 'vehicle_body' ? 0.5 : 0.92}
              />
            );
          })}

          {pose.wheels
            .filter((_, i) => i % 2 === 0)
            .map(([x, , z], i) => {
              const [cx, cy] = toSvg(x, z),
                r = scenario.vehicle.wheelRadiusMm * scale;
              return (
                <g key={i}>
                  <circle cx={cx} cy={cy} r={r} fill={P.vehicleWheel} />
                  <circle cx={cx} cy={cy} r={r * 0.52} fill={P.vehicleWheelRim} />
                </g>
              );
            })}
          {facility(scenario) && (
            <text x={16} y={19} fill={P.textPrimary} fontSize={12}>
              钢台及车轮为侧投影 · 车身 {pose.vehiclePitchDeg.toFixed(1)}°
            </text>
          )}
          {/* 原点标注 */}
          {(() => {
            const [sx, sy] = toSvg(0, 0);
            return (
              <g>
                <circle cx={sx} cy={sy} r={4} fill={P.axisX} />
                <text x={sx - 48} y={sy + 18} fill={P.textPrimary} fontSize="12" fontWeight="600">
                  O(0,0) 月台前沿
                </text>
              </g>
            );
          })()}

          {/* 自动核心尺寸：停车距离 */}
          {guide?.fieldKey !== 'vehicle.parkingDistanceMm' && (() => {
            const zDim = 220;
            const [x1, y1] = toSvg(0, zDim);
            const [x2, y2] = toSvg(pose.vehicleRearCenter[0], zDim);
            return (
              <g>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={P.dimLine} strokeWidth={1.2} />
                <line x1={x1} y1={y1 - 5} x2={x1} y2={y1 + 5} stroke={P.dimLine} strokeWidth={1.2} />
                <line x1={x2} y1={y2 - 5} x2={x2} y2={y2 + 5} stroke={P.dimLine} strokeWidth={1.2} />
                <rect x={(x1 + x2) / 2 - 44} y={y1 - 18} width={88} height={15} rx={3} fill={P.guideBg} />
                <text x={(x1 + x2) / 2} y={y1 - 7} textAnchor="middle" fill={P.textPrimary} fontSize="12">
                  停车 {Math.round(pose.vehicleRearCenter[0])} mm
                </text>
              </g>
            );
          })()}

          {/* 自动核心尺寸：月台高 / 货台高 / C 模式槽深·槽高·钢台高 */}
          {(() => {
            const b = site(scenario);
            const isSlot = slotMode(scenario);
            const dockH = scenario.bay.dockHeightMm ?? 1100;
            const floorH = scenario.vehicle.cargoFloorHeightMm ?? 1010;
            const dockDimX = isSlot ? -b.slotDepthMm - 220 : -180;
            const floorDimX = pose.vehicleRearCenter[0] + 260;

            const renderVertDim = (
              xWorld: number,
              zBottom: number,
              zTop: number,
              text: string,
              color: string,
              labelSide: 'left' | 'right',
              witnessToX?: number,
            ) => {
              if (Math.abs(zTop - zBottom) < 20) return null;
              const [sx, sy1] = toSvg(xWorld, zBottom);
              const [, sy2] = toSvg(xWorld, zTop);
              const midY = (sy1 + sy2) / 2;
              const w = Math.max(66, text.length * 7 + 16);
              const rx = labelSide === 'left' ? sx - w - 6 : sx + 6;
              return (
                <g>
                  {witnessToX !== undefined && (
                    <>
                      <line
                        x1={sx}
                        y1={sy1}
                        x2={toSvg(witnessToX, zBottom)[0]}
                        y2={sy1}
                        stroke={color}
                        strokeWidth={0.8}
                        strokeDasharray="3 3"
                        opacity={0.6}
                      />
                      <line
                        x1={sx}
                        y1={sy2}
                        x2={toSvg(witnessToX, zTop)[0]}
                        y2={sy2}
                        stroke={color}
                        strokeWidth={0.8}
                        strokeDasharray="3 3"
                        opacity={0.6}
                      />
                    </>
                  )}
                  <line x1={sx} y1={sy1} x2={sx} y2={sy2} stroke={color} strokeWidth={1.1} />
                  <line x1={sx - 4} y1={sy1} x2={sx + 4} y2={sy1} stroke={color} strokeWidth={1.1} />
                  <line x1={sx - 4} y1={sy2} x2={sx + 4} y2={sy2} stroke={color} strokeWidth={1.1} />
                  <rect x={rx} y={midY - 8} width={w} height={16} rx={3} fill={P.guideBg} stroke={color} strokeWidth={0.7} />
                  <text
                    x={rx + w / 2}
                    y={midY + 4}
                    textAnchor="middle"
                    fill={color === P.dimLine ? P.textPrimary : color}
                    fontSize="11"
                  >
                    {text}
                  </text>
                </g>
              );
            };

            const renderHorizDim = (
              xA: number,
              xB: number,
              zWorld: number,
              text: string,
              color: string,
              witnessToZ?: number,
            ) => {
              if (Math.abs(xB - xA) < 20) return null;
              const [sx1, sy] = toSvg(xA, zWorld);
              const [sx2] = toSvg(xB, zWorld);
              const midX = (sx1 + sx2) / 2;
              const w = Math.max(66, text.length * 7 + 16);
              return (
                <g>
                  {witnessToZ !== undefined && (
                    <>
                      <line
                        x1={sx1}
                        y1={sy}
                        x2={sx1}
                        y2={toSvg(xA, witnessToZ)[1]}
                        stroke={color}
                        strokeWidth={0.8}
                        strokeDasharray="3 3"
                        opacity={0.6}
                      />
                      <line
                        x1={sx2}
                        y1={sy}
                        x2={sx2}
                        y2={toSvg(xB, witnessToZ)[1]}
                        stroke={color}
                        strokeWidth={0.8}
                        strokeDasharray="3 3"
                        opacity={0.6}
                      />
                    </>
                  )}
                  <line x1={sx1} y1={sy} x2={sx2} y2={sy} stroke={color} strokeWidth={1.1} />
                  <line x1={sx1} y1={sy - 4} x2={sx1} y2={sy + 4} stroke={color} strokeWidth={1.1} />
                  <line x1={sx2} y1={sy - 4} x2={sx2} y2={sy + 4} stroke={color} strokeWidth={1.1} />
                  <rect x={midX - w / 2} y={sy - 19} width={w} height={16} rx={3} fill={P.guideBg} stroke={color} strokeWidth={0.7} />
                  <text
                    x={midX}
                    y={sy - 7}
                    textAnchor="middle"
                    fill={color === P.dimLine ? P.textPrimary : color}
                    fontSize="11"
                  >
                    {text}
                  </text>
                </g>
              );
            };

            const slotTop = b.slotBottomMm + b.slotHeightMm;
            const fg = guide?.fieldKey ?? null;
            return (
              <g>
                {fg !== 'bay.dockHeightMm' &&
                  renderVertDim(dockDimX, 0, dockH, `月台高 ${Math.round(dockH)}`, P.dimLine, 'left', 0)}
                {fg !== 'vehicle.cargoFloorHeightMm' &&
                  renderVertDim(
                    floorDimX,
                    0,
                    floorH,
                    `货台高 ${Math.round(floorH)}`,
                    P.dimLine,
                    'right',
                    pose.vehicleRearCenter[0],
                  )}
                {isSlot && (
                  <>
                    {fg !== 'bay.slotDepthMm' &&
                      renderHorizDim(-b.slotDepthMm, 0, slotTop + 90, `槽深 ${Math.round(b.slotDepthMm)}`, P.slotCage, slotTop)}
                    {fg !== 'bay.slotHeightMm' &&
                      renderVertDim(
                        -b.slotDepthMm - 110,
                        b.slotBottomMm,
                        slotTop,
                        `槽高 ${Math.round(b.slotHeightMm)}`,
                        P.slotCage,
                        'left',
                        -b.slotDepthMm,
                      )}
                    {b.rampHeightMm > 0 &&
                      fg !== 'bay.rampHeightMm' &&
                      renderVertDim(
                        rampEnd(scenario) - 120,
                        0,
                        b.rampHeightMm,
                        `钢台 ${Math.round(b.rampHeightMm)}`,
                        P.slotCage,
                        'right',
                      )}
                  </>
                )}
              </g>
            );
          })()}

          {/* 自动核心标注：搭接与台阶 */}
          {!activeInterferences.length &&
            overlap.isProjectedOverlapping &&
            (() => {
              const px = lipOnFloor(scenario)
                ? (pose.vehicleRearCenter[0] + pose.lipTip[0]) / 2
                : (pose.deckFront[0] + pose.tailgateTip[0]) / 2;
              const pz = Math.max(pose.deckFront[2], pose.tailgateTip[2]) + 150;
              const [sx, sy] = toSvg(px, pz);
              const color = P.guide;
              return (
                <g>
                  <rect
                    x={sx - 93}
                    y={sy - 38}
                    width={186}
                    height={18}
                    rx={4}
                    fill={P.guideBg}
                    stroke={color}
                    strokeWidth={1}
                  />
                  <text x={sx} y={sy - 26} textAnchor="middle" fill={color} fontSize="12" fontWeight="600">
                    {`搭接 ${Math.round(overlap.longitudinalOverlapMm)} · 台阶 ${overlap.stepHeightMm} mm`}
                  </text>
                </g>
              );
            })()}

          {/* 干涉事件红圈标记 */}
          {activeInterferences
            .filter((h) => Math.abs(h.ySliceMm - ySliceMm) < 0.5)
            .slice(0, 1)
            .map((hit) => {
              if (Math.abs(hit.ySliceMm - ySliceMm) > 0.5) return null;
              const [sx, sy] = toSvg(hit.contactPoint[0], hit.contactPoint[2]);
              return (
                <g key={hit.id}>
                  <circle
                    cx={sx}
                    cy={sy}
                    r={10}
                    fill={P.interferenceFill}
                    stroke={P.interference}
                    strokeWidth={2}
                  />
                  <text
                    x={sx}
                    y={sy - 30}
                    textAnchor="middle"
                    stroke={P.white}
                    strokeWidth={4}
                    paintOrder="stroke"
                    fill={P.interference}
                    fontSize="13"
                    fontWeight="600"
                  >
                    {`干涉 ${hit.penetrationMm}mm`}
                  </text>
                </g>
              );
            })}

          {/* 聚焦字段测量高亮线 */}
          {guide &&
            (() => {
              const [x1, y1] = toSvg(guide.p1[0], guide.p1[2]);
              const [x2, y2] = toSvg(guide.p2[0], guide.p2[2]);
              return (
                <g>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={P.guide} strokeWidth={2.6} />
                  <circle cx={x1} cy={y1} r={4} fill={P.guide} />
                  <circle cx={x2} cy={y2} r={4} fill={P.guide} />
                  <rect
                    x={(x1 + x2) / 2 - 58}
                    y={(y1 + y2) / 2 - 22}
                    width={116}
                    height={18}
                    rx={4}
                    fill={P.guideBg}
                    stroke={P.guide}
                  />
                  <text
                    x={(x1 + x2) / 2}
                    y={(y1 + y2) / 2 - 9}
                    textAnchor="middle"
                    fill={P.guide}
                    fontSize="12"
                    fontWeight="600"
                  >
                    {`${guide.label} ${guide.valueText}`}
                  </text>
                </g>
              );
            })()}

          {/* 用户两点测距高亮 */}
          {pickPts.map((pt, i) => {
            const [sx, sy] = toSvg(pt[0], pt[1]);
            return (
              <circle key={i} cx={sx} cy={sy} r={4} fill={P.sliceLine} stroke={P.white} strokeWidth={1.2} />
            );
          })}
          {measureInfo &&
            (() => {
              const [x1, y1] = toSvg(measureInfo.a[0], measureInfo.a[1]);
              const [x2, y2] = toSvg(measureInfo.b[0], measureInfo.b[1]);
              return (
                <g>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={P.sliceLine}
                    strokeWidth={1.8}
                    strokeDasharray="4 2"
                  />
                  <line x1={x1} y1={y1} x2={x2} y2={y1} stroke={P.sliceLine} strokeWidth={1} opacity={0.6} />
                  <line x1={x2} y1={y1} x2={x2} y2={y2} stroke={P.sliceLine} strokeWidth={1} opacity={0.6} />
                </g>
              );
            })()}
        </svg>
      </div>
    </div>
  );
};

export default SideSectionView;
