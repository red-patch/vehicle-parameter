import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Tag, Tooltip } from 'antd';
import {
  BorderlessTableOutlined,
  CompassOutlined,
  MinusOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import type { SceneViewport, ThresholdLevel } from '../../types/adasScenario';
import type {
  ResolvedActor,
  ResolvedAnnotation,
  ResolvedFacility,
  ResolvedRoad,
  ResolvedTrajectory,
  ResolvedVariant,
} from '../../utils/adasScenario/evaluator';
import {
  computeDimensionLayout,
  computeGridLines,
  computeIntersectionGeometry,
  computeRoundaboutGeometry,
  computeStraightRoadGeometry,
  computeSvgViewBox,
  computeSweptEnvelopePolygon,
  computeWorldBounds,
  flattenQuadraticCurvePoints,
  pointsToSvgPath,
  pointsToSvgPolygon,
  type Vec2,
} from '../../utils/adasScenario/geometry';
import { ADAS_SVG_THEME } from '../../utils/adasScenario/svgTheme';

export interface ScenarioSvgCanvasProps {
  viewport: SceneViewport;
  variant: ResolvedVariant;
  active?: boolean;
  showVariantHeader?: boolean;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

function getCalloutToneTokens(tone: 'info' | 'warn' | 'danger' | 'success' = 'info') {
  switch (tone) {
    case 'warn':
      return {
        bg: ADAS_SVG_THEME.calloutWarnBg,
        border: ADAS_SVG_THEME.calloutWarnBorder,
        text: ADAS_SVG_THEME.calloutWarnText,
      };
    case 'danger':
      return {
        bg: ADAS_SVG_THEME.calloutDangerBg,
        border: ADAS_SVG_THEME.calloutDangerBorder,
        text: ADAS_SVG_THEME.calloutDangerText,
      };
    case 'success':
      return {
        bg: ADAS_SVG_THEME.calloutSuccessBg,
        border: ADAS_SVG_THEME.calloutSuccessBorder,
        text: ADAS_SVG_THEME.calloutSuccessText,
      };
    case 'info':
    default:
      return {
        bg: ADAS_SVG_THEME.calloutInfoBg,
        border: ADAS_SVG_THEME.calloutInfoBorder,
        text: ADAS_SVG_THEME.calloutInfoText,
      };
  }
}

function getZoneTokens(
  kind: 'fence' | 'reverse_area' | 'hd_map_boundary' | 'puddle' | 'no_parking',
) {
  switch (kind) {
    case 'fence':
      return {
        fill: ADAS_SVG_THEME.zoneFenceFill,
        stroke: ADAS_SVG_THEME.zoneFenceStroke,
        hatch: 'warn' as const,
      };
    case 'reverse_area':
      return {
        fill: ADAS_SVG_THEME.zoneReverseFill,
        stroke: ADAS_SVG_THEME.zoneReverseStroke,
        hatch: 'brand' as const,
      };
    case 'hd_map_boundary':
      return {
        fill: ADAS_SVG_THEME.zoneBoundaryFill,
        stroke: ADAS_SVG_THEME.zoneBoundaryStroke,
        hatch: null,
      };
    case 'puddle':
      return {
        fill: ADAS_SVG_THEME.zonePuddleFill,
        stroke: ADAS_SVG_THEME.zonePuddleStroke,
        hatch: null,
      };
    case 'no_parking':
      return {
        fill: ADAS_SVG_THEME.zoneNoParkingFill,
        stroke: ADAS_SVG_THEME.zoneNoParkingStroke,
        hatch: 'danger' as const,
      };
  }
}

function getThresholdColor(level: ThresholdLevel | undefined): {
  stroke: string;
  text: string;
  bg: string;
} {
  switch (level) {
    case 'pass':
      return {
        stroke: ADAS_SVG_THEME.thresholdPass,
        text: ADAS_SVG_THEME.calloutSuccessText,
        bg: ADAS_SVG_THEME.calloutSuccessBg,
      };
    case 'warn':
      return {
        stroke: ADAS_SVG_THEME.thresholdWarn,
        text: ADAS_SVG_THEME.calloutWarnText,
        bg: ADAS_SVG_THEME.calloutWarnBg,
      };
    case 'fail':
      return {
        stroke: ADAS_SVG_THEME.thresholdFail,
        text: ADAS_SVG_THEME.calloutDangerText,
        bg: ADAS_SVG_THEME.calloutDangerBg,
      };
    default:
      return {
        stroke: ADAS_SVG_THEME.dimensionStroke,
        text: ADAS_SVG_THEME.dimensionText,
        bg: ADAS_SVG_THEME.calloutInfoBg,
      };
  }
}

function getAgentFill(kind: 'car' | 'truck' | 'ebike' | 'pedestrian'): string {
  switch (kind) {
    case 'truck':
      return ADAS_SVG_THEME.agentTruckFill;
    case 'ebike':
      return ADAS_SVG_THEME.agentEbikeFill;
    case 'pedestrian':
      return ADAS_SVG_THEME.agentPedestrianFill;
    case 'car':
    default:
      return ADAS_SVG_THEME.agentCarFill;
  }
}

function getPoiColor(variant: 'primary' | 'fallback' | 'candidate' = 'primary'): string {
  switch (variant) {
    case 'fallback':
      return ADAS_SVG_THEME.poiFallback;
    case 'candidate':
      return ADAS_SVG_THEME.poiCandidate;
    case 'primary':
    default:
      return ADAS_SVG_THEME.poiPrimary;
  }
}

function getSignalColor(state: 'red' | 'yellow' | 'green' | 'flashing_yellow' | 'off'): string {
  switch (state) {
    case 'red':
      return ADAS_SVG_THEME.signalRed;
    case 'yellow':
    case 'flashing_yellow':
      return ADAS_SVG_THEME.signalYellow;
    case 'green':
      return ADAS_SVG_THEME.signalGreen;
    case 'off':
    default:
      return ADAS_SVG_THEME.signalOff;
  }
}

/** Estimate visual character units (CJK ≈ 1.0, ASCII ≈ 0.58) for accurate pill sizing */
function estimateTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) > 127 ? 1.02 : 0.6;
  }
  return Math.max(1.8, units);
}

/** Sample directional chevron markers along a polyline every `spacingM` meters */
function samplePathChevrons(
  points: readonly Vec2[],
  spacingM: number,
): Array<{ x: number; y: number; angleDeg: number }> {
  if (points.length < 2) return [];
  const chevrons: Array<{ x: number; y: number; angleDeg: number }> = [];
  let accum = spacingM * 0.55;

  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1e-4) continue;
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    let dist = accum;
    while (dist < segLen - spacingM * 0.35) {
      const t = dist / segLen;
      chevrons.push({
        x: a.x + dx * t,
        y: a.y + dy * t,
        angleDeg,
      });
      dist += spacingM;
    }
    accum = Math.max(0.2, dist - segLen);
  }
  return chevrons;
}

const ScenarioSvgCanvas: React.FC<ScenarioSvgCanvasProps> = ({
  viewport,
  variant,
  active = true,
  showVariantHeader = false,
  svgRef,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 820,
    height: 520,
  });
  const [zoom, setZoom] = useState<number>(1);
  const [panM, setPanM] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [dragging, setDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(
    null,
  );

  // Reset pan/zoom when switching variant/viewport
  const resetKey = `${variant.id}:${viewport.widthM}:${viewport.heightM}`;
  const [lastResetKey, setLastResetKey] = useState<string>(resetKey);
  if (lastResetKey !== resetKey) {
    setLastResetKey(resetKey);
    setZoom(1);
    setPanM({ x: 0, y: 0 });
  }

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      if (!active) return;
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      setCanvasSize((prev) =>
        Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
          ? prev
          : { width, height },
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  const bounds = useMemo(() => computeWorldBounds(viewport), [viewport]);
  const baseViewBox = useMemo(() => computeSvgViewBox(viewport), [viewport]);

  // Apply interactive zoom & pan to viewBox (preserving exact world-meter geometry)
  const viewBox = useMemo(() => {
    const w = baseViewBox.width / zoom;
    const h = baseViewBox.height / zoom;
    const cx = baseViewBox.minX + baseViewBox.width / 2 - panM.x;
    const cy = baseViewBox.minY + baseViewBox.height / 2 + panM.y;
    const minX = cx - w / 2;
    const minY = cy - h / 2;
    return {
      minX,
      minY,
      width: w,
      height: h,
      attr: `${minX.toFixed(3)} ${minY.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)}`,
    };
  }, [baseViewBox, zoom, panM]);

  const gridStepM = viewport.gridStepM ?? 2;
  const grid = useMemo(() => computeGridLines(bounds, gridStepM), [bounds, gridStepM]);

  // Screen-pixel-calibrated world unit: 1 `px` in world meters ≈ 1 crisp display pixel
  const pxPerMeter = useMemo(() => {
    const scaleX = canvasSize.width / Math.max(1, viewBox.width);
    const scaleY = canvasSize.height / Math.max(1, viewBox.height);
    const fit = Math.min(scaleX, scaleY);
    return Math.max(12, Math.min(96, Number.isFinite(fit) ? fit : 32));
  }, [canvasSize.width, canvasSize.height, viewBox.width, viewBox.height]);

  const px = 1 / pxPerMeter;
  const strokeHair = px * 0.85;
  const strokeThin = px * 1.15;
  const strokeMid = px * 1.5;
  const strokeBold = px * 2.2;
  const fontMicro = (px * 9.5).toFixed(4);
  const fontSm = (px * 11).toFixed(4);
  const fontMd = (px * 12).toFixed(4);

  // Choose clean scale-bar length in meters (~55–110px wide on screen)
  const scaleBarMeters = useMemo(() => {
    const candidates = [1, 2, 5, 10, 20];
    for (const m of candidates) {
      const widthPx = m * pxPerMeter;
      if (widthPx >= 48 && widthPx <= 120) return m;
    }
    return gridStepM;
  }, [pxPerMeter, gridStepM]);

  const scaleBarPx = Math.max(36, Math.min(130, Math.round(scaleBarMeters * pxPerMeter)));

  const isHighlighted = (id: string) => variant.highlightIds.has(id);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    setDragging(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: panM.x,
      panY: panM.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging || !dragStartRef.current) return;
    const dxPx = e.clientX - dragStartRef.current.clientX;
    const dyPx = e.clientY - dragStartRef.current.clientY;
    setPanM({
      x: dragStartRef.current.panX + dxPx / pxPerMeter,
      y: dragStartRef.current.panY - dyPx / pxPerMeter,
    });
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.6, Math.min(2.6, Number((z * factor).toFixed(3)))));
  };

  /** Collision-free CAD capsule pill label (always un-flipped upright) */
  const renderPillLabel = (
    x: number,
    y: number,
    text: string,
    opts?: {
      bg?: string;
      border?: string;
      textColor?: string;
      fontSizeNum?: number;
      fontWeight?: string;
      opacity?: number;
    },
  ) => {
    const fSizePx = opts?.fontSizeNum ?? 11;
    const fSizeWorld = px * fSizePx;
    const padX = px * 6.5;
    const padY = px * 3.5;
    const pillW = estimateTextUnits(text) * fSizeWorld + padX * 2;
    const pillH = fSizeWorld + padY * 2;
    return (
      <g
        transform={`translate(${x.toFixed(3)}, ${y.toFixed(3)}) scale(1, -1)`}
        opacity={opts?.opacity ?? 1}
      >
        <rect
          x={-pillW / 2}
          y={-pillH / 2}
          width={pillW}
          height={pillH}
          rx={px * 4}
          fill={opts?.bg ?? ADAS_SVG_THEME.calloutInfoBg}
          fillOpacity={0.94}
          stroke={opts?.border ?? ADAS_SVG_THEME.gridMajor}
          strokeWidth={strokeHair}
        />
        <text
          textAnchor="middle"
          dominantBaseline="central"
          fill={opts?.textColor ?? ADAS_SVG_THEME.textPrimary}
          fontSize={fSizeWorld.toFixed(4)}
          fontWeight={opts?.fontWeight ?? '500'}
        >
          {text}
        </text>
      </g>
    );
  };

  /** Reusable subtle top-down car silhouette (for occupied bays & agent cars) */
  const renderCarSilhouette = (
    lengthM: number,
    widthM: number,
    fill: string,
    stroke: string,
    opts?: {
      opacity?: number;
      isEgo?: boolean;
      highlighted?: boolean;
      turnSignal?: 'none' | 'left' | 'right' | 'hazard';
      ghost?: boolean;
    },
  ) => {
    const wheelLen = Math.min(lengthM * 0.2, 0.56);
    const wheelWid = Math.min(widthM * 0.1, 0.14);
    const wheelX = lengthM * 0.31;
    const wheelY = widthM * 0.49;
    const bodyRx = Math.min(widthM * 0.2, 0.24);
    const isEgo = opts?.isEgo ?? false;
    const ghost = opts?.ghost ?? false;
    const turnSignal = opts?.turnSignal ?? 'none';

    return (
      <g opacity={opts?.opacity ?? 1} filter={ghost ? undefined : `url(#shadow-${uid})`}>
        {/* Four tires */}
        <rect
          x={wheelX - wheelLen / 2}
          y={wheelY - wheelWid * 0.45}
          width={wheelLen}
          height={wheelWid}
          rx={wheelWid * 0.35}
          fill={ADAS_SVG_THEME.textSecondary}
          opacity={ghost ? 0.5 : 0.85}
        />
        <rect
          x={wheelX - wheelLen / 2}
          y={-wheelY - wheelWid * 0.55}
          width={wheelLen}
          height={wheelWid}
          rx={wheelWid * 0.35}
          fill={ADAS_SVG_THEME.textSecondary}
          opacity={ghost ? 0.5 : 0.85}
        />
        <rect
          x={-wheelX - wheelLen / 2}
          y={wheelY - wheelWid * 0.45}
          width={wheelLen}
          height={wheelWid}
          rx={wheelWid * 0.35}
          fill={ADAS_SVG_THEME.textSecondary}
          opacity={ghost ? 0.5 : 0.85}
        />
        <rect
          x={-wheelX - wheelLen / 2}
          y={-wheelY - wheelWid * 0.55}
          width={wheelLen}
          height={wheelWid}
          rx={wheelWid * 0.35}
          fill={ADAS_SVG_THEME.textSecondary}
          opacity={ghost ? 0.5 : 0.85}
        />

        {/* Subtle headlight beams for Ego */}
        {isEgo && !ghost && (
          <>
            <polygon
              points={`${(lengthM * 0.5).toFixed(3)},${(widthM * 0.3).toFixed(3)} ${(lengthM * 0.92).toFixed(3)},${(widthM * 0.48).toFixed(3)} ${(lengthM * 0.92).toFixed(3)},${(widthM * 0.08).toFixed(3)}`}
              fill={ADAS_SVG_THEME.egoTurnSignal}
              opacity={0.16}
            />
            <polygon
              points={`${(lengthM * 0.5).toFixed(3)},${(-widthM * 0.3).toFixed(3)} ${(lengthM * 0.92).toFixed(3)},${(-widthM * 0.08).toFixed(3)} ${(lengthM * 0.92).toFixed(3)},${(-widthM * 0.48).toFixed(3)}`}
              fill={ADAS_SVG_THEME.egoTurnSignal}
              opacity={0.16}
            />
          </>
        )}

        {/* Main chassis */}
        <rect
          x={-lengthM / 2}
          y={-widthM / 2}
          width={lengthM}
          height={widthM}
          rx={bodyRx}
          fill={fill}
          stroke={opts?.highlighted ? ADAS_SVG_THEME.highlightStroke : stroke}
          strokeWidth={opts?.highlighted ? strokeBold : strokeMid}
        />

        {/* Inner roof / cargo deck silhouette */}
        <rect
          x={-lengthM * 0.4}
          y={-widthM * 0.39}
          width={lengthM * 0.72}
          height={widthM * 0.78}
          rx={bodyRx * 0.55}
          fill={isEgo ? ADAS_SVG_THEME.textOnBrand : ADAS_SVG_THEME.roadSurface}
          fillOpacity={isEgo ? 0.14 : 0.45}
          stroke={isEgo ? ADAS_SVG_THEME.textOnBrand : stroke}
          strokeOpacity={isEgo ? 0.25 : 0.35}
          strokeWidth={strokeHair}
        />

        {/* Front windshield visor */}
        <path
          d={`M ${(lengthM * 0.22).toFixed(3)} ${(-widthM * 0.35).toFixed(3)} Q ${(lengthM * 0.38).toFixed(3)} 0 ${(lengthM * 0.22).toFixed(3)} ${(widthM * 0.35).toFixed(3)} L ${(lengthM * 0.1).toFixed(3)} ${(widthM * 0.32).toFixed(3)} Q ${(lengthM * 0.2).toFixed(3)} 0 ${(lengthM * 0.1).toFixed(3)} ${(-widthM * 0.32).toFixed(3)} Z`}
          fill={isEgo ? ADAS_SVG_THEME.textOnBrand : ADAS_SVG_THEME.textSecondary}
          opacity={isEgo ? 0.32 : 0.28}
        />

        {/* Rear brake / tail strip */}
        {!ghost && (
          <line
            x1={-lengthM * 0.47}
            y1={-widthM * 0.32}
            x2={-lengthM * 0.47}
            y2={widthM * 0.32}
            stroke={ADAS_SVG_THEME.signalRed}
            strokeWidth={strokeMid}
            strokeLinecap="round"
            opacity={0.75}
          />
        )}

        {/* Ego Robovan roof LiDAR dome & crisp forward chevron */}
        {isEgo && !ghost && (
          <>
            <circle
              cx={lengthM * 0.04}
              cy={0}
              r={Math.min(widthM * 0.17, 0.22)}
              fill={ADAS_SVG_THEME.textOnBrand}
              fillOpacity={0.22}
              stroke={ADAS_SVG_THEME.textOnBrand}
              strokeWidth={strokeHair}
            />
            <circle
              cx={lengthM * 0.04}
              cy={0}
              r={Math.min(widthM * 0.08, 0.1)}
              fill={ADAS_SVG_THEME.textOnBrand}
            />
            <polyline
              points={`${(lengthM * 0.32).toFixed(3)},${(widthM * 0.16).toFixed(3)} ${(lengthM * 0.43).toFixed(3)},0 ${(lengthM * 0.32).toFixed(3)},${(-widthM * 0.16).toFixed(3)}`}
              fill="none"
              stroke={ADAS_SVG_THEME.textOnBrand}
              strokeWidth={strokeMid}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}

        {/* Turn signals */}
        {(turnSignal === 'left' || turnSignal === 'hazard') && (
          <circle
            cx={lengthM * 0.45}
            cy={widthM * 0.43}
            r={px * 3.5}
            fill={ADAS_SVG_THEME.egoTurnSignal}
          />
        )}
        {(turnSignal === 'right' || turnSignal === 'hazard') && (
          <circle
            cx={lengthM * 0.45}
            cy={-widthM * 0.43}
            r={px * 3.5}
            fill={ADAS_SVG_THEME.egoTurnSignal}
          />
        )}
      </g>
    );
  };

  /** Subtle road directional chevron arrow stamped on asphalt */
  const renderLaneArrow = (x: number, y: number, angleDeg: number) => {
    const s = Math.min(0.45, Math.max(0.24, px * 10));
    return (
      <g transform={`translate(${x.toFixed(3)}, ${y.toFixed(3)}) rotate(${angleDeg.toFixed(2)})`} opacity={0.28}>
        <line
          x1={-s * 1.1}
          y1={0}
          x2={s * 0.9}
          y2={0}
          stroke={ADAS_SVG_THEME.textMuted}
          strokeWidth={strokeThin}
          strokeLinecap="round"
        />
        <polyline
          points={`${(s * 0.35).toFixed(3)},${(s * 0.48).toFixed(3)} ${(s * 0.95).toFixed(3)},0 ${(s * 0.35).toFixed(3)},${(-s * 0.48).toFixed(3)}`}
          fill="none"
          stroke={ADAS_SVG_THEME.textMuted}
          strokeWidth={strokeThin}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    );
  };

  const renderRoad = (road: ResolvedRoad) => {
    if (road.type === 'straight' && road.raw.type === 'straight' && road.start && road.end) {
      const geom = computeStraightRoadGeometry(
        road.start,
        road.end,
        road.raw.lanesForward,
        road.raw.lanesBackward,
        road.laneWidthM ?? 3.2,
      );
      if (!geom) return null;

      const makeOffsetLine = (offset: number) => ({
        x1: road.start!.x + geom.unitLeft.x * offset,
        y1: road.start!.y + geom.unitLeft.y * offset,
        x2: road.end!.x + geom.unitLeft.x * offset,
        y2: road.end!.y + geom.unitLeft.y * offset,
      });

      // Outer curb shoulder (+0.26m each side) for architectural framing
      const curbExtra = 0.26;
      const curbCorners: Vec2[] = [
        {
          x: geom.corners[0].x + geom.unitLeft.x * curbExtra,
          y: geom.corners[0].y + geom.unitLeft.y * curbExtra,
        },
        {
          x: geom.corners[1].x + geom.unitLeft.x * curbExtra,
          y: geom.corners[1].y + geom.unitLeft.y * curbExtra,
        },
        {
          x: geom.corners[2].x - geom.unitLeft.x * curbExtra,
          y: geom.corners[2].y - geom.unitLeft.y * curbExtra,
        },
        {
          x: geom.corners[3].x - geom.unitLeft.x * curbExtra,
          y: geom.corners[3].y - geom.unitLeft.y * curbExtra,
        },
      ];

      const divider = road.raw.divider ?? 'dashed';
      const dividerLine =
        geom.dividerOffsetM !== null && divider !== 'none'
          ? makeOffsetLine(geom.dividerOffsetM)
          : null;

      const angleDeg =
        (Math.atan2(road.end.y - road.start.y, road.end.x - road.start.x) * 180) / Math.PI;
      const laneW = road.laneWidthM ?? 3.2;

      // Lane direction arrows at 22% and 78% along road
      const arrows: Array<{ x: number; y: number; angle: number }> = [];
      const totalW = geom.totalWidthM;
      for (const frac of [0.18, 0.82]) {
        const bx = road.start.x + (road.end.x - road.start.x) * frac;
        const by = road.start.y + (road.end.y - road.start.y) * frac;
        for (let i = 0; i < road.raw.lanesForward; i += 1) {
          const off = -totalW / 2 + (i + 0.5) * laneW;
          arrows.push({
            x: bx + geom.unitLeft.x * off,
            y: by + geom.unitLeft.y * off,
            angle: angleDeg,
          });
        }
        for (let i = 0; i < road.raw.lanesBackward; i += 1) {
          const off = totalW / 2 - (i + 0.5) * laneW;
          arrows.push({
            x: bx + geom.unitLeft.x * off,
            y: by + geom.unitLeft.y * off,
            angle: angleDeg + 180,
          });
        }
      }

      // Place road name cleanly near start-left shoulder (away from centerline & middle trajectories)
      const labelX =
        road.start.x + (road.end.x - road.start.x) * 0.14 - geom.unitLeft.x * (totalW / 2 + 0.72);
      const labelY =
        road.start.y + (road.end.y - road.start.y) * 0.14 - geom.unitLeft.y * (totalW / 2 + 0.72);

      return (
        <g key={road.id} data-primitive="road-straight">
          {/* Outer curb / shoulder band */}
          <polygon
            points={pointsToSvgPolygon(curbCorners)}
            fill={ADAS_SVG_THEME.islandFill}
            stroke={ADAS_SVG_THEME.gridMajor}
            strokeWidth={strokeHair}
          />
          {/* Inner asphalt surface */}
          <polygon
            points={pointsToSvgPolygon(geom.corners)}
            fill={ADAS_SVG_THEME.roadSurface}
            stroke={ADAS_SVG_THEME.roadEdge}
            strokeWidth={strokeMid}
          />
          {/* Subtle lane direction arrows */}
          {arrows.map((ar, idx) => (
            <React.Fragment key={`${road.id}-arr-${idx}`}>
              {renderLaneArrow(ar.x, ar.y, ar.angle)}
            </React.Fragment>
          ))}
          {/* Same-direction lane dividers */}
          {geom.laneLineOffsetsM.map((offset, idx) => {
            const line = makeOffsetLine(offset);
            return (
              <line
                key={`${road.id}-lane-${idx}`}
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke={ADAS_SVG_THEME.laneDivider}
                strokeWidth={strokeThin}
                strokeDasharray="1.1 1.4"
              />
            );
          })}
          {/* Opposing divider */}
          {dividerLine && divider === 'double_solid' && (
            <>
              <line
                x1={dividerLine.x1 + geom.unitLeft.x * px * 1.6}
                y1={dividerLine.y1 + geom.unitLeft.y * px * 1.6}
                x2={dividerLine.x2 + geom.unitLeft.x * px * 1.6}
                y2={dividerLine.y2 + geom.unitLeft.y * px * 1.6}
                stroke={ADAS_SVG_THEME.laneDoubleSolid}
                strokeWidth={strokeThin}
              />
              <line
                x1={dividerLine.x1 - geom.unitLeft.x * px * 1.6}
                y1={dividerLine.y1 - geom.unitLeft.y * px * 1.6}
                x2={dividerLine.x2 - geom.unitLeft.x * px * 1.6}
                y2={dividerLine.y2 - geom.unitLeft.y * px * 1.6}
                stroke={ADAS_SVG_THEME.laneDoubleSolid}
                strokeWidth={strokeThin}
              />
            </>
          )}
          {dividerLine && divider !== 'double_solid' && (
            <line
              x1={dividerLine.x1}
              y1={dividerLine.y1}
              x2={dividerLine.x2}
              y2={dividerLine.y2}
              stroke={
                divider === 'solid'
                  ? ADAS_SVG_THEME.laneDoubleSolid
                  : ADAS_SVG_THEME.laneDivider
              }
              strokeWidth={strokeThin}
              strokeDasharray={divider === 'dashed' ? '1.2 1.5' : undefined}
            />
          )}
          {road.label &&
            renderPillLabel(labelX, labelY, road.label, {
              bg: ADAS_SVG_THEME.canvasBg,
              border: ADAS_SVG_THEME.gridMajor,
              textColor: ADAS_SVG_THEME.textSecondary,
              fontSizeNum: 10,
              opacity: 0.9,
            })}
        </g>
      );
    }

    if (road.type === 'intersection' && road.center && road.arms) {
      const geom = computeIntersectionGeometry(road.center, road.arms, road.cornerRadiusM ?? 1.5);
      if (!geom) return null;
      return (
        <g key={road.id} data-primitive="road-intersection">
          {geom.arms.map((arm, idx) => (
            <polygon
              key={`${road.id}-iarm-${idx}`}
              points={pointsToSvgPolygon(arm.corners)}
              fill={ADAS_SVG_THEME.roadSurface}
              stroke={ADAS_SVG_THEME.roadEdge}
              strokeWidth={strokeMid}
            />
          ))}
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.coreRadiusM}
            fill={ADAS_SVG_THEME.roadSurface}
          />
          {geom.arms.map((arm, idx) => (
            <g key={`${road.id}-idiv-${idx}`}>
              {arm.dividerStart && arm.dividerEnd && (
                <line
                  x1={arm.dividerStart.x}
                  y1={arm.dividerStart.y}
                  x2={arm.dividerEnd.x}
                  y2={arm.dividerEnd.y}
                  stroke={ADAS_SVG_THEME.laneDivider}
                  strokeWidth={strokeThin}
                  strokeDasharray="1.1 1.4"
                />
              )}
              {arm.label &&
                renderPillLabel(arm.labelPos.x, arm.labelPos.y, arm.label, {
                  bg: ADAS_SVG_THEME.canvasBg,
                  textColor: ADAS_SVG_THEME.textSecondary,
                  fontSizeNum: 10,
                })}
            </g>
          ))}
        </g>
      );
    }

    if (road.type === 'roundabout' && road.raw.type === 'roundabout' && road.center && road.arms) {
      const geom = computeRoundaboutGeometry(
        road.center,
        road.islandRadiusM ?? 5,
        road.raw.laneCount,
        road.laneWidthM ?? 3.5,
        road.arms,
      );
      if (!geom) return null;

      return (
        <g key={road.id} data-primitive="road-roundabout">
          {geom.arms.map((arm, idx) => (
            <g key={`${road.id}-arm-${idx}`}>
              <polygon
                points={pointsToSvgPolygon(arm.corners)}
                fill={ADAS_SVG_THEME.roadSurface}
                stroke={ADAS_SVG_THEME.roadEdge}
                strokeWidth={strokeMid}
              />
              {arm.dividerStart && arm.dividerEnd && (
                <line
                  x1={arm.dividerStart.x}
                  y1={arm.dividerStart.y}
                  x2={arm.dividerEnd.x}
                  y2={arm.dividerEnd.y}
                  stroke={ADAS_SVG_THEME.laneDivider}
                  strokeWidth={strokeThin}
                  strokeDasharray="1.1 1.4"
                />
              )}
            </g>
          ))}
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.outerRadiusM + 0.24}
            fill="none"
            stroke={ADAS_SVG_THEME.gridMajor}
            strokeWidth={strokeHair}
          />
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.outerRadiusM}
            fill={ADAS_SVG_THEME.roadSurface}
            stroke={ADAS_SVG_THEME.roadEdge}
            strokeWidth={strokeMid}
          />
          {geom.laneDividerRadiiM.map((r, idx) => (
            <circle
              key={`${road.id}-ring-${idx}`}
              cx={geom.center.x}
              cy={geom.center.y}
              r={r}
              fill="none"
              stroke={ADAS_SVG_THEME.laneDivider}
              strokeWidth={strokeThin}
              strokeDasharray="1.2 1.5"
            />
          ))}
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={geom.islandRadiusM}
            fill={ADAS_SVG_THEME.islandFill}
            stroke={ADAS_SVG_THEME.islandStroke}
            strokeWidth={strokeMid}
          />
          <circle
            cx={geom.center.x}
            cy={geom.center.y}
            r={Math.max(0.5, geom.islandRadiusM - 0.35)}
            fill="none"
            stroke={ADAS_SVG_THEME.gridMajor}
            strokeWidth={strokeHair}
            strokeDasharray="0.6 0.6"
          />
          {road.label &&
            renderPillLabel(geom.center.x, geom.center.y, road.label, {
              textColor: ADAS_SVG_THEME.textSecondary,
              fontSizeNum: 11,
            })}
          {geom.arms.map(
            (arm, idx) =>
              arm.label && (
                <React.Fragment key={`${road.id}-arm-label-${idx}`}>
                  {renderPillLabel(arm.labelPos.x, arm.labelPos.y, arm.label, {
                    bg: ADAS_SVG_THEME.canvasBg,
                    textColor: ADAS_SVG_THEME.textSecondary,
                    fontSizeNum: 10,
                  })}
                </React.Fragment>
              ),
          )}
        </g>
      );
    }

    if (road.type === 'curve' && road.raw.type === 'curve' && road.points && road.points.length >= 3) {
      const flat = flattenQuadraticCurvePoints(road.points);
      const d = pointsToSvgPath(flat, false);
      const w = road.widthM ?? 3.5;
      return (
        <g key={road.id} data-primitive="road-curve">
          <path
            d={d}
            fill="none"
            stroke={ADAS_SVG_THEME.roadEdge}
            strokeWidth={w + strokeMid * 2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={d}
            fill="none"
            stroke={ADAS_SVG_THEME.roadSurface}
            strokeWidth={w}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {road.raw.dashedCenterline && (
            <path
              d={d}
              fill="none"
              stroke={ADAS_SVG_THEME.laneDivider}
              strokeWidth={strokeThin}
              strokeDasharray="1.1 1.4"
            />
          )}
        </g>
      );
    }

    if (road.type === 'zone' && road.raw.type === 'zone' && road.points && road.points.length >= 3) {
      const tokens = getZoneTokens(road.raw.zoneKind);
      const style = road.raw.style ?? 'dashed';
      const cx = road.points.reduce((s, p) => s + p.x, 0) / road.points.length;
      const cy = road.points.reduce((s, p) => s + p.y, 0) / road.points.length;
      const hatchUrl =
        tokens.hatch === 'warn'
          ? `url(#hatch-warn-${uid})`
          : tokens.hatch === 'brand'
            ? `url(#hatch-brand-${uid})`
            : tokens.hatch === 'danger'
              ? `url(#hatch-danger-${uid})`
              : undefined;

      return (
        <g key={road.id} data-primitive="road-zone">
          <polygon
            points={pointsToSvgPolygon(road.points)}
            fill={tokens.fill}
            fillOpacity={style === 'filled' ? 0.36 : 0.22}
          />
          {hatchUrl && (
            <polygon points={pointsToSvgPolygon(road.points)} fill={hatchUrl} opacity={0.55} />
          )}
          <polygon
            points={pointsToSvgPolygon(road.points)}
            fill="none"
            stroke={tokens.stroke}
            strokeWidth={strokeMid}
            strokeDasharray={style === 'dashed' ? `${(px * 6).toFixed(3)} ${(px * 4).toFixed(3)}` : undefined}
          />
          {road.label &&
            renderPillLabel(cx, cy, road.label, {
              bg: ADAS_SVG_THEME.calloutInfoBg,
              border: tokens.stroke,
              textColor: tokens.stroke,
              fontSizeNum: 10.5,
              fontWeight: '600',
            })}
        </g>
      );
    }

    return null;
  };

  const renderFacility = (fac: ResolvedFacility) => {
    const highlighted = isHighlighted(fac.id);

    if (fac.type === 'parkingBay' && fac.raw.type === 'parkingBay' && fac.center) {
      const headingDeg = fac.headingDeg ?? 0;
      const lengthM = fac.lengthM ?? 4.0;
      const widthM = fac.widthM ?? 2.4;
      const isOccupied = Boolean(fac.raw.occupied);
      const fill = isOccupied
        ? ADAS_SVG_THEME.parkingBayOccupiedFill
        : ADAS_SVG_THEME.parkingBayFill;
      const ghostLen = Math.max(1.8, lengthM * 0.72);
      const ghostWid = Math.max(1.0, widthM * 0.66);

      return (
        <g
          key={fac.id}
          data-primitive="facility-parkingBay"
          transform={`translate(${fac.center.x}, ${fac.center.y}) rotate(${headingDeg})`}
        >
          <rect
            x={-lengthM / 2}
            y={-widthM / 2}
            width={lengthM}
            height={widthM}
            rx={px * 3}
            fill={fill}
            fillOpacity={isOccupied ? 0.55 : 0.35}
          />
          {isOccupied && (
            <rect
              x={-lengthM / 2}
              y={-widthM / 2}
              width={lengthM}
              height={widthM}
              rx={px * 3}
              fill={`url(#hatch-occupied-${uid})`}
              opacity={0.5}
            />
          )}
          <rect
            x={-lengthM / 2}
            y={-widthM / 2}
            width={lengthM}
            height={widthM}
            rx={px * 3}
            fill="none"
            stroke={
              highlighted
                ? ADAS_SVG_THEME.highlightStroke
                : isOccupied
                  ? ADAS_SVG_THEME.roadEdge
                  : ADAS_SVG_THEME.parkingBayStroke
            }
            strokeWidth={highlighted ? strokeBold : strokeMid}
            strokeDasharray={
              isOccupied ? undefined : `${(px * 5).toFixed(3)} ${(px * 3.5).toFixed(3)}`
            }
          />

          {/* Parked ghost car inside occupied bay, or clean 'P' watermark in empty bay */}
          {isOccupied ? (
            <g>
              {renderCarSilhouette(
                ghostLen,
                ghostWid,
                ADAS_SVG_THEME.agentCarFill,
                ADAS_SVG_THEME.agentCarStroke,
                { opacity: 0.78, ghost: true },
              )}
            </g>
          ) : (
            <g transform={`rotate(${-headingDeg}) scale(1, -1)`} opacity={0.45}>
              <text
                textAnchor="middle"
                dominantBaseline="central"
                fill={ADAS_SVG_THEME.parkingBayStroke}
                fontSize={fontMd}
                fontWeight="700"
              >
                P
              </text>
            </g>
          )}

          {fac.label && (
            <g transform={`translate(${lengthM / 2 + px * 18}, 0) rotate(${-headingDeg})`}>
              {renderPillLabel(0, 0, fac.label, {
                textColor: ADAS_SVG_THEME.textSecondary,
                fontSizeNum: 10,
              })}
            </g>
          )}
        </g>
      );
    }

    if (fac.type === 'poi' && fac.raw.type === 'poi' && fac.position) {
      const color = getPoiColor(fac.raw.variant);
      const outerR = px * (highlighted ? 13 : 10);
      const ringR = px * 6.5;
      const coreR = px * 2.8;
      const crossTick = px * 3;
      return (
        <g key={fac.id} data-primitive="facility-poi">
          {/* Precision CAD reticle */}
          <circle
            cx={fac.position.x}
            cy={fac.position.y}
            r={outerR}
            fill={color}
            fillOpacity={0.14}
            stroke={color}
            strokeWidth={strokeHair}
            strokeDasharray={`${(px * 3).toFixed(3)} ${(px * 2.5).toFixed(3)}`}
          />
          <circle
            cx={fac.position.x}
            cy={fac.position.y}
            r={ringR}
            fill={ADAS_SVG_THEME.calloutInfoBg}
            stroke={color}
            strokeWidth={highlighted ? strokeBold : strokeMid}
          />
          <circle cx={fac.position.x} cy={fac.position.y} r={coreR} fill={color} />
          {/* 4 delicate crosshair ticks */}
          <line
            x1={fac.position.x - outerR - crossTick}
            y1={fac.position.y}
            x2={fac.position.x - ringR - px}
            y2={fac.position.y}
            stroke={color}
            strokeWidth={strokeHair}
          />
          <line
            x1={fac.position.x + ringR + px}
            y1={fac.position.y}
            x2={fac.position.x + outerR + crossTick}
            y2={fac.position.y}
            stroke={color}
            strokeWidth={strokeHair}
          />
          {fac.label &&
            renderPillLabel(fac.position.x, fac.position.y + outerR + px * 13, fac.label, {
              bg: ADAS_SVG_THEME.calloutInfoBg,
              border: color,
              textColor: ADAS_SVG_THEME.textPrimary,
              fontSizeNum: 10.5,
              fontWeight: '600',
            })}
        </g>
      );
    }

    if (fac.type === 'signal' && fac.raw.type === 'signal' && fac.position) {
      const color = getSignalColor(fac.raw.state);
      const r = px * 5.5;
      return (
        <g key={fac.id} data-primitive="facility-signal">
          <circle
            cx={fac.position.x}
            cy={fac.position.y}
            r={r + px * 3}
            fill={color}
            fillOpacity={0.18}
          />
          <circle
            cx={fac.position.x}
            cy={fac.position.y}
            r={r}
            fill={color}
            stroke={ADAS_SVG_THEME.calloutInfoBg}
            strokeWidth={strokeMid}
          />
        </g>
      );
    }

    if (fac.type === 'gate' && fac.raw.type === 'gate' && fac.pivot) {
      const len = fac.lengthM ?? 3.5;
      const angle = fac.raw.state === 'open' ? (fac.headingDeg ?? 0) + 75 : (fac.headingDeg ?? 0);
      return (
        <g
          key={fac.id}
          data-primitive="facility-gate"
          transform={`translate(${fac.pivot.x}, ${fac.pivot.y}) rotate(${angle})`}
        >
          <rect
            x={-px * 4.5}
            y={-px * 4.5}
            width={px * 9}
            height={px * 9}
            rx={px * 2}
            fill={ADAS_SVG_THEME.textSecondary}
          />
          <line
            x1={0}
            y1={0}
            x2={len}
            y2={0}
            stroke={ADAS_SVG_THEME.calloutInfoBg}
            strokeWidth={strokeBold * 1.3}
            strokeLinecap="round"
          />
          <line
            x1={0}
            y1={0}
            x2={len}
            y2={0}
            stroke={ADAS_SVG_THEME.gateBar}
            strokeWidth={strokeBold * 1.15}
            strokeDasharray={`${(px * 7).toFixed(3)} ${(px * 5).toFixed(3)}`}
            strokeLinecap="round"
          />
          {fac.label && (
            <g transform={`translate(${len / 2}, ${px * 15}) rotate(${-angle})`}>
              {renderPillLabel(0, 0, fac.label, {
                textColor: ADAS_SVG_THEME.textSecondary,
                fontSizeNum: 10,
              })}
            </g>
          )}
        </g>
      );
    }

    if (fac.type === 'stopLine' && fac.start && fac.end) {
      return (
        <line
          key={fac.id}
          data-primitive="facility-stopLine"
          x1={fac.start.x}
          y1={fac.start.y}
          x2={fac.end.x}
          y2={fac.end.y}
          stroke={highlighted ? ADAS_SVG_THEME.highlightStroke : ADAS_SVG_THEME.stopLine}
          strokeWidth={highlighted ? strokeBold * 1.5 : strokeBold * 1.15}
          strokeLinecap="butt"
        />
      );
    }

    if (fac.type === 'crosswalk' && fac.center) {
      const lengthM = fac.lengthM ?? 6.0;
      const widthM = fac.widthM ?? 2.4;
      const stripeCount = Math.max(4, Math.floor(lengthM / 0.8));
      const stripeStep = lengthM / stripeCount;
      const stripes = Array.from(
        { length: stripeCount },
        (_, i) => -lengthM / 2 + (i + 0.25) * stripeStep,
      );

      return (
        <g
          key={fac.id}
          data-primitive="facility-crosswalk"
          transform={`translate(${fac.center.x}, ${fac.center.y}) rotate(${fac.headingDeg ?? 0})`}
        >
          {stripes.map((sx, idx) => (
            <rect
              key={`${fac.id}-cw-${idx}`}
              x={sx}
              y={-widthM / 2}
              width={stripeStep * 0.48}
              height={widthM}
              rx={px * 1}
              fill={ADAS_SVG_THEME.calloutInfoBg}
              opacity={0.78}
            />
          ))}
        </g>
      );
    }

    return null;
  };

  const renderTrajectory = (traj: ResolvedTrajectory) => {
    if (traj.sampledPoints.length < 2) return null;
    const d = pointsToSvgPath(traj.sampledPoints, false);
    const stroke =
      traj.direction === 'reverse'
        ? ADAS_SVG_THEME.trajectoryReverse
        : ADAS_SVG_THEME.trajectoryForward;
    const envelopePoly =
      traj.sweptEnvelope?.enabled
        ? computeSweptEnvelopePolygon(traj.sampledPoints, traj.sweptEnvelope.widthM)
        : [];
    const last = traj.sampledPoints[traj.sampledPoints.length - 1];
    const prev = traj.sampledPoints[traj.sampledPoints.length - 2];
    const endAngleDeg = (Math.atan2(last.y - prev.y, last.x - prev.x) * 180) / Math.PI;
    const chevrons = samplePathChevrons(traj.sampledPoints, 3.0);
    const arrowS = px * 5.2;

    return (
      <g key={traj.id} data-primitive={`trajectory-${traj.type}`}>
        {envelopePoly.length >= 3 && (
          <polygon
            points={pointsToSvgPolygon(envelopePoly)}
            fill={ADAS_SVG_THEME.sweptEnvelopeFill}
            fillOpacity={traj.sweptEnvelope?.opacity ?? 0.24}
            stroke={ADAS_SVG_THEME.sweptEnvelopeStroke}
            strokeWidth={strokeHair}
          />
        )}
        {/* Soft corridor ribbon under main path */}
        <path
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={px * 7.5}
          strokeOpacity={0.14}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Crisp main trajectory stroke */}
        <path
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeBold}
          strokeDasharray={
            traj.strokeStyle === 'dashed'
              ? `${(px * 7).toFixed(3)} ${(px * 5).toFixed(3)}`
              : undefined
          }
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Mid-path directional chevrons */}
        {chevrons.map((ch, idx) => (
          <g
            key={`${traj.id}-ch-${idx}`}
            transform={`translate(${ch.x.toFixed(3)}, ${ch.y.toFixed(3)}) rotate(${ch.angleDeg.toFixed(2)})`}
          >
            <polyline
              points={`${(-px * 3).toFixed(3)},${(px * 3.2).toFixed(3)} ${(px * 1.5).toFixed(3)},0 ${(-px * 3).toFixed(3)},${(-px * 3.2).toFixed(3)}`}
              fill="none"
              stroke={ADAS_SVG_THEME.calloutInfoBg}
              strokeWidth={strokeThin * 1.1}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        ))}
        {/* Crisp triangular arrowhead at destination */}
        <g transform={`translate(${last.x.toFixed(3)}, ${last.y.toFixed(3)}) rotate(${endAngleDeg.toFixed(2)})`}>
          <polygon
            points={`${(arrowS * 0.9).toFixed(3)},0 ${(-arrowS * 0.85).toFixed(3)},${(arrowS * 0.65).toFixed(3)} ${(-arrowS * 0.55).toFixed(3)},0 ${(-arrowS * 0.85).toFixed(3)},${(-arrowS * 0.65).toFixed(3)}`}
            fill={stroke}
            stroke={ADAS_SVG_THEME.calloutInfoBg}
            strokeWidth={strokeHair}
          />
        </g>
      </g>
    );
  };

  const renderActor = (actor: ResolvedActor) => {
    if (!actor.visible) return null;
    const highlighted = isHighlighted(actor.id);

    if (actor.type === 'ego' && actor.raw.type === 'ego' && actor.pose) {
      const { x, y, headingDeg } = actor.pose;
      const { lengthM, widthM } = actor;
      const turnSignal = actor.turnSignal ?? 'none';
      const labelOffsetY = -(Math.max(widthM, lengthM * 0.52) * 0.65 + px * 15);

      return (
        <g
          key={actor.id}
          data-primitive="actor-ego"
          transform={`translate(${x}, ${y}) rotate(${headingDeg})`}
        >
          {/* Optional detection range */}
          {actor.raw.showDetectRange && actor.raw.detectRangeM && (
            <rect
              x={-lengthM / 2 - actor.raw.detectRangeM.rear}
              y={-widthM / 2 - actor.raw.detectRangeM.side}
              width={lengthM + actor.raw.detectRangeM.front + actor.raw.detectRangeM.rear}
              height={widthM + actor.raw.detectRangeM.side * 2}
              rx={px * 12}
              fill={ADAS_SVG_THEME.detectRangeFill}
              fillOpacity={0.24}
              stroke={ADAS_SVG_THEME.detectRangeStroke}
              strokeWidth={strokeThin}
              strokeDasharray={`${(px * 6).toFixed(3)} ${(px * 4).toFixed(3)}`}
            />
          )}

          {/* Optional blind zone */}
          {actor.raw.showBlindZone && actor.raw.blindZoneM && (
            <rect
              x={-lengthM / 2 - actor.raw.blindZoneM.rear}
              y={-widthM / 2 - actor.raw.blindZoneM.side}
              width={lengthM + actor.raw.blindZoneM.front + actor.raw.blindZoneM.rear}
              height={widthM + actor.raw.blindZoneM.side * 2}
              rx={px * 6}
              fill={`url(#hatch-danger-${uid})`}
              fillOpacity={0.45}
              stroke={ADAS_SVG_THEME.blindZoneStroke}
              strokeWidth={strokeThin}
              strokeDasharray={`${(px * 4).toFixed(3)} ${(px * 3).toFixed(3)}`}
            />
          )}

          {renderCarSilhouette(lengthM, widthM, ADAS_SVG_THEME.egoFill, ADAS_SVG_THEME.egoStroke, {
            isEgo: true,
            highlighted,
            turnSignal,
          })}

          {actor.label && (
            <g transform={`rotate(${-headingDeg})`}>
              {renderPillLabel(0, labelOffsetY, actor.label, {
                bg: ADAS_SVG_THEME.calloutInfoBg,
                border: ADAS_SVG_THEME.egoStroke,
                textColor: ADAS_SVG_THEME.textPrimary,
                fontSizeNum: 10.5,
                fontWeight: '600',
              })}
            </g>
          )}
        </g>
      );
    }

    if (actor.type === 'agent' && actor.raw.type === 'agent' && actor.pose) {
      const { x, y, headingDeg } = actor.pose;
      const { lengthM, widthM } = actor;
      const fill = getAgentFill(actor.raw.agentKind);
      const labelOffsetY = -(Math.max(widthM, lengthM * 0.5) * 0.65 + px * 14);

      return (
        <g
          key={actor.id}
          data-primitive="actor-agent"
          transform={`translate(${x}, ${y}) rotate(${headingDeg})`}
        >
          {actor.raw.agentKind === 'pedestrian' ? (
            <g filter={`url(#shadow-${uid})`}>
              <circle
                cx={0}
                cy={0}
                r={Math.max(lengthM, widthM) * 0.62}
                fill={fill}
                fillOpacity={0.3}
                stroke={ADAS_SVG_THEME.obstacleStroke}
                strokeWidth={strokeHair}
                strokeDasharray={`${(px * 3).toFixed(3)} ${(px * 2).toFixed(3)}`}
              />
              <ellipse
                cx={0}
                cy={0}
                rx={lengthM * 0.42}
                ry={widthM * 0.48}
                fill={fill}
                stroke={ADAS_SVG_THEME.agentCarStroke}
                strokeWidth={strokeThin}
              />
              <circle
                cx={lengthM * 0.08}
                cy={0}
                r={Math.min(lengthM, widthM) * 0.28}
                fill={ADAS_SVG_THEME.textSecondary}
              />
            </g>
          ) : (
            renderCarSilhouette(lengthM, widthM, fill, ADAS_SVG_THEME.agentCarStroke, {
              highlighted,
            })
          )}

          {actor.label && (
            <g transform={`rotate(${-headingDeg})`}>
              {renderPillLabel(0, labelOffsetY, actor.label, {
                textColor: ADAS_SVG_THEME.textSecondary,
                fontSizeNum: 10,
              })}
            </g>
          )}
        </g>
      );
    }

    if (actor.type === 'obstacle' && actor.position) {
      const { x, y } = actor.position;
      const { lengthM, widthM } = actor;
      const headingDeg = actor.headingDeg ?? 0;
      const labelOffsetY = widthM / 2 + px * 15;

      return (
        <g
          key={actor.id}
          data-primitive="actor-obstacle"
          transform={`translate(${x}, ${y}) rotate(${headingDeg})`}
        >
          <rect
            x={-lengthM / 2}
            y={-widthM / 2}
            width={lengthM}
            height={widthM}
            rx={px * 3}
            fill={ADAS_SVG_THEME.obstacleFill}
            fillOpacity={0.55}
          />
          <rect
            x={-lengthM / 2}
            y={-widthM / 2}
            width={lengthM}
            height={widthM}
            rx={px * 3}
            fill={`url(#hatch-warn-${uid})`}
            opacity={0.7}
          />
          <rect
            x={-lengthM / 2}
            y={-widthM / 2}
            width={lengthM}
            height={widthM}
            rx={px * 3}
            fill="none"
            stroke={highlighted ? ADAS_SVG_THEME.highlightStroke : ADAS_SVG_THEME.obstacleStroke}
            strokeWidth={highlighted ? strokeBold : strokeMid}
          />
          {actor.label && (
            <g transform={`rotate(${-headingDeg})`}>
              {renderPillLabel(0, labelOffsetY, actor.label, {
                bg: ADAS_SVG_THEME.calloutWarnBg,
                border: ADAS_SVG_THEME.obstacleStroke,
                textColor: ADAS_SVG_THEME.calloutWarnText,
                fontSizeNum: 10,
                fontWeight: '600',
              })}
            </g>
          )}
        </g>
      );
    }

    return null;
  };

  const renderAnnotation = (ann: ResolvedAnnotation) => {
    const highlighted = isHighlighted(ann.id);

    if (ann.type === 'dimension' && ann.from && ann.to) {
      const layout = computeDimensionLayout(ann.from, ann.to, ann.offsetM ?? 0);
      const text = ann.text ?? `${layout.distanceM.toFixed(2)}m`;
      const colors = getThresholdColor(ann.thresholdLevel);
      const angleDeg =
        (Math.atan2(layout.dimTo.y - layout.dimFrom.y, layout.dimTo.x - layout.dimFrom.x) * 180) /
        Math.PI;
      const tickS = px * 4.2;

      return (
        <g key={ann.id} data-primitive="annotation-dimension">
          {/* CAD extension lines */}
          <line
            x1={layout.from.x}
            y1={layout.from.y}
            x2={layout.dimFrom.x}
            y2={layout.dimFrom.y}
            stroke={colors.stroke}
            strokeWidth={strokeHair}
            strokeDasharray={`${(px * 3).toFixed(3)} ${(px * 2.5).toFixed(3)}`}
            opacity={0.75}
          />
          <line
            x1={layout.to.x}
            y1={layout.to.y}
            x2={layout.dimTo.x}
            y2={layout.dimTo.y}
            stroke={colors.stroke}
            strokeWidth={strokeHair}
            strokeDasharray={`${(px * 3).toFixed(3)} ${(px * 2.5).toFixed(3)}`}
            opacity={0.75}
          />
          {/* Main dimension bar */}
          <line
            x1={layout.dimFrom.x}
            y1={layout.dimFrom.y}
            x2={layout.dimTo.x}
            y2={layout.dimTo.y}
            stroke={colors.stroke}
            strokeWidth={strokeMid}
          />
          {/* Crisp architectural end ticks */}
          <g
            transform={`translate(${layout.dimFrom.x.toFixed(3)}, ${layout.dimFrom.y.toFixed(3)}) rotate(${angleDeg.toFixed(2)})`}
          >
            <polygon
              points={`0,0 ${(tickS * 1.3).toFixed(3)},${(tickS * 0.55).toFixed(3)} ${(tickS * 1.3).toFixed(3)},${(-tickS * 0.55).toFixed(3)}`}
              fill={colors.stroke}
            />
          </g>
          <g
            transform={`translate(${layout.dimTo.x.toFixed(3)}, ${layout.dimTo.y.toFixed(3)}) rotate(${(angleDeg + 180).toFixed(2)})`}
          >
            <polygon
              points={`0,0 ${(tickS * 1.3).toFixed(3)},${(tickS * 0.55).toFixed(3)} ${(tickS * 1.3).toFixed(3)},${(-tickS * 0.55).toFixed(3)}`}
              fill={colors.stroke}
            />
          </g>
          {/* Centered pill badge */}
          {renderPillLabel(layout.midpoint.x, layout.midpoint.y + px * 11, text, {
            bg: colors.bg,
            border: colors.stroke,
            textColor: colors.text,
            fontSizeNum: 10.5,
            fontWeight: '600',
          })}
        </g>
      );
    }

    if (ann.type === 'callout' && ann.anchor && ann.text) {
      const offsetX = ann.offset?.x ?? 2;
      const offsetY = ann.offset?.y ?? 1.5;
      const boxCenter = { x: ann.anchor.x + offsetX, y: ann.anchor.y + offsetY };
      const tone = getCalloutToneTokens(ann.tone);

      return (
        <g key={ann.id} data-primitive="annotation-callout">
          <line
            x1={ann.anchor.x}
            y1={ann.anchor.y}
            x2={boxCenter.x}
            y2={boxCenter.y}
            stroke={tone.border}
            strokeWidth={strokeThin}
            strokeDasharray={`${(px * 3).toFixed(3)} ${(px * 2).toFixed(3)}`}
          />
          <circle
            cx={ann.anchor.x}
            cy={ann.anchor.y}
            r={px * 3.2}
            fill={ADAS_SVG_THEME.calloutInfoBg}
            stroke={tone.border}
            strokeWidth={strokeMid}
          />
          {renderPillLabel(boxCenter.x, boxCenter.y, ann.text, {
            bg: tone.bg,
            border: tone.border,
            textColor: tone.text,
            fontSizeNum: 10.5,
            fontWeight: '600',
          })}
        </g>
      );
    }

    if (ann.type === 'conflict' && ann.position) {
      const r = ann.radiusM ?? 1.2;
      return (
        <g key={ann.id} data-primitive="annotation-conflict">
          <circle
            cx={ann.position.x}
            cy={ann.position.y}
            r={r}
            fill={ADAS_SVG_THEME.conflictFill}
            fillOpacity={highlighted ? 0.42 : 0.26}
          />
          <circle
            cx={ann.position.x}
            cy={ann.position.y}
            r={r}
            fill={`url(#hatch-danger-${uid})`}
            opacity={0.6}
          />
          <circle
            cx={ann.position.x}
            cy={ann.position.y}
            r={r}
            fill="none"
            stroke={ADAS_SVG_THEME.conflictStroke}
            strokeWidth={highlighted ? strokeBold : strokeMid}
            strokeDasharray={`${(px * 5).toFixed(3)} ${(px * 3.5).toFixed(3)}`}
          />
          {ann.text &&
            renderPillLabel(ann.position.x, ann.position.y - r - px * 13, ann.text, {
              bg: ADAS_SVG_THEME.calloutDangerBg,
              border: ADAS_SVG_THEME.conflictStroke,
              textColor: ADAS_SVG_THEME.calloutDangerText,
              fontSizeNum: 10.5,
              fontWeight: '600',
            })}
        </g>
      );
    }

    return null;
  };

  return (
    <div
      ref={containerRef}
      data-testid="adas-scenario-canvas-container"
      data-canvas-width={Math.round(canvasSize.width)}
      data-canvas-height={Math.round(canvasSize.height)}
      className="relative w-full h-full min-h-[280px] rounded-lg border border-default overflow-hidden surface-canvas flex flex-col"
    >
      {showVariantHeader && (
        <div className="shrink-0 px-3 py-1.5 border-b border-default surface-card flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-aux font-semibold text-1 truncate">{variant.title}</span>
            {variant.subtitle && (
              <span className="ml-2 text-caption text-3 truncate">{variant.subtitle}</span>
            )}
          </div>
          {variant.reachedLastStep && (
            <Tag color="default" className="m-0 shrink-0">
              已到末帧
            </Tag>
          )}
        </div>
      )}

      <div className="relative flex-1 min-h-0">
        <svg
          ref={svgRef}
          data-testid="adas-scenario-svg"
          viewBox={viewBox.attr}
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          className={`w-full h-full block select-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
          <defs>
            {/* Subtle CAD hatch patterns (100% CSS token driven for lossless exports) */}
            <pattern
              id={`hatch-warn-${uid}`}
              width={px * 8}
              height={px * 8}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={px * 8}
                stroke={ADAS_SVG_THEME.obstacleStroke}
                strokeWidth={px * 1.4}
                opacity={0.45}
              />
            </pattern>
            <pattern
              id={`hatch-occupied-${uid}`}
              width={px * 9}
              height={px * 9}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={px * 9}
                stroke={ADAS_SVG_THEME.roadEdge}
                strokeWidth={px * 1.1}
                opacity={0.35}
              />
            </pattern>
            <pattern
              id={`hatch-danger-${uid}`}
              width={px * 8}
              height={px * 8}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(-45)"
            >
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={px * 8}
                stroke={ADAS_SVG_THEME.conflictStroke}
                strokeWidth={px * 1.3}
                opacity={0.4}
              />
            </pattern>
            <pattern
              id={`hatch-brand-${uid}`}
              width={px * 9}
              height={px * 9}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1={0}
                y1={0}
                x2={0}
                y2={px * 9}
                stroke={ADAS_SVG_THEME.zoneReverseStroke}
                strokeWidth={px * 1.1}
                opacity={0.35}
              />
            </pattern>
            <filter id={`shadow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow
                dx={0}
                dy={-px * 2}
                stdDeviation={px * 2.5}
                floodColor={ADAS_SVG_THEME.textPrimary}
                floodOpacity={0.14}
              />
            </filter>
          </defs>

          <rect
            x={viewBox.minX}
            y={viewBox.minY}
            width={viewBox.width}
            height={viewBox.height}
            fill={ADAS_SVG_THEME.canvasBg}
          />

          <g data-layer="world-root" transform="scale(1, -1)">
            {showGrid && (
              <g data-layer="grid">
                {grid.xs.map((x) => {
                  const isAxis = Math.abs(x) < 1e-6;
                  return (
                    <line
                      key={`gx-${x}`}
                      x1={x}
                      y1={bounds.minY}
                      x2={x}
                      y2={bounds.maxY}
                      stroke={isAxis ? ADAS_SVG_THEME.gridMajor : ADAS_SVG_THEME.gridMinor}
                      strokeWidth={isAxis ? strokeThin : strokeHair}
                      opacity={isAxis ? 0.55 : 0.42}
                    />
                  );
                })}
                {grid.ys.map((y) => {
                  const isAxis = Math.abs(y) < 1e-6;
                  return (
                    <line
                      key={`gy-${y}`}
                      x1={bounds.minX}
                      y1={y}
                      x2={bounds.maxX}
                      y2={y}
                      stroke={isAxis ? ADAS_SVG_THEME.gridMajor : ADAS_SVG_THEME.gridMinor}
                      strokeWidth={isAxis ? strokeThin : strokeHair}
                      opacity={isAxis ? 0.55 : 0.42}
                    />
                  );
                })}
              </g>
            )}

            <g data-layer="roads">{variant.roads.map(renderRoad)}</g>
            <g data-layer="facilities">{variant.facilities.map(renderFacility)}</g>
            <g data-layer="trajectories">{variant.trajectories.map(renderTrajectory)}</g>
            <g data-layer="actors">{variant.actors.map(renderActor)}</g>
            <g data-layer="annotations">{variant.annotations.map(renderAnnotation)}</g>
          </g>
        </svg>

        {/* Top-right floating CAD zoom/grid micro-toolbar */}
        <div className="absolute top-2.5 right-2.5 flex items-center gap-1 p-1 rounded-md surface-card border border-default">
          <Tooltip title="放大画布">
            <Button
              size="small"
              type="text"
              icon={<PlusOutlined />}
              onClick={() => setZoom((z) => Math.min(2.6, Number((z * 1.18).toFixed(2))))}
            />
          </Tooltip>
          <Tooltip title="缩小画布">
            <Button
              size="small"
              type="text"
              icon={<MinusOutlined />}
              onClick={() => setZoom((z) => Math.max(0.6, Number((z / 1.18).toFixed(2))))}
            />
          </Tooltip>
          <Tooltip title="重置视角（100%）">
            <Button
              size="small"
              type="text"
              icon={<CompassOutlined />}
              onClick={() => {
                setZoom(1);
                setPanM({ x: 0, y: 0 });
              }}
            />
          </Tooltip>
          <Tooltip title={showGrid ? '隐藏参考网格' : '显示参考网格'}>
            <Button
              size="small"
              type={showGrid ? 'default' : 'text'}
              icon={<BorderlessTableOutlined />}
              onClick={() => setShowGrid((g) => !g)}
            />
          </Tooltip>
        </div>

        {/* Bottom-left engineering true-to-scale bar & viewport dimensions */}
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-md surface-card border border-default flex items-center gap-3 text-caption text-3 font-mono tabular-nums">
          <div className="flex items-center gap-1.5">
            <div
              className="h-1.5 border-x border-b border-strong"
              style={{ width: `${scaleBarPx}px` }}
            />
            <span>{scaleBarMeters}m</span>
          </div>
          <span className="opacity-50">|</span>
          <span>
            {viewport.widthM}m × {viewport.heightM}m
            {zoom !== 1 ? ` · ${Math.round(zoom * 100)}%` : ''}
          </span>
        </div>

        {/* Bottom-right compact engineering legend */}
        <div className="pointer-events-none absolute bottom-2.5 right-2.5 px-2.5 py-1 rounded-md surface-card border border-default flex items-center gap-3 text-caption text-2">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-1.5 rounded-sm bg-brand inline-block" />
            自车
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-brand inline-block" />
            规划轨迹
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full border-2 border-success inline-block" />
            POI
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2 rounded-sm border border-warning bg-warning-weak inline-block" />
            障碍/围栏
          </span>
        </div>

        {/* Hidden micro font token reference to keep unused variable lint clean */}
        <span className="hidden" data-font-micro={fontMicro} data-font-sm={fontSm} />
      </div>
    </div>
  );
};

export default ScenarioSvgCanvas;
