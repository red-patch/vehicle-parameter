import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Popover, Slider, Tooltip } from 'antd';
import {
  AimOutlined,
  AppstoreOutlined,
  DownloadOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import { computeLTurnMinWidth, type EnvelopeMode } from '../../utils/turningGeometry';
import { SCENARIO_META, type EvaluatedTurningSlot, type TurningScenario } from './types';

export interface TurningCanvasLayers {
  ackermannRays: boolean;
  regulationRing: boolean;
  safetyRing: boolean;
  tailSwing: boolean;
}

interface TurningCanvasProps {
  evaluatedSlots: EvaluatedTurningSlot[];
  layers: TurningCanvasLayers;
  onChangeLayers: (next: TurningCanvasLayers) => void;
  scenario: TurningScenario;
  roadWidthM: number;
  onChangeRoadWidth: (val: number) => void;
  filletRadiusM: number;
  onChangeFilletRadius: (val: number) => void;
  envelopeMode: EnvelopeMode;
  active: boolean;
  svgRef?: React.RefObject<SVGSVGElement | null>;
  onExportPng?: () => void;
}

const VB_W = 960;
const VB_H = 580;

const formatM = (val: number | null | undefined, digits = 3): string =>
  val === null || val === undefined || !Number.isFinite(val) ? '—' : `${val.toFixed(digits)} m`;

const getEnvHalfWidth = (item: EvaluatedTurningSlot, mode: EnvelopeMode): number =>
  mode === 'safety'
    ? item.slot.input.bodyWidthM / 2 + item.slot.input.sideProtrusionM + item.slot.input.safetyMarginM
    : item.slot.input.bodyWidthM / 2;

const TurningCanvas: React.FC<TurningCanvasProps> = ({
  evaluatedSlots,
  layers,
  onChangeLayers,
  scenario,
  roadWidthM,
  onChangeRoadWidth,
  filletRadiusM,
  onChangeFilletRadius,
  envelopeMode,
  active,
  svgRef,
  onExportPng,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({
    dragging: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const handleReset = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        handleReset();
      } else if (e.key === '=' || e.key === '+') {
        setZoom((z) => Math.min(3.5, parseFloat((z * 1.15).toFixed(2))));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.3, parseFloat((z / 1.15).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, handleReset]);

  const primary = evaluatedSlots[0];
  const visibleCompetitors = useMemo(
    () => evaluatedSlots.slice(1).filter((item) => item.slot.visible),
    [evaluatedSlots],
  );

  const input = primary.slot.input;
  const result = primary.result;
  const activeEnv =
    envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
  const primaryHalfW = getEnvHalfWidth(primary, envelopeMode);
  const primaryFrontX = input.wheelbaseM + input.frontOverhangM;
  const primaryOuterY = -primaryHalfW;
  const scenarioMeta = SCENARIO_META[scenario];

  const scenarioEval = useMemo(() => {
    if (!result.valid || result.motionMode !== 'turning' || !activeEnv) {
      return { minRequiredM: null, pass: true, label: '当前非稳态转弯' };
    }
    if (scenario === 'u_turn_180') {
      const minW = activeEnv.uTurnMinWidthM;
      return {
        minRequiredM: minW,
        pass: minW <= roadWidthM + 1e-6,
        label: '180° 掉头最小路宽',
      };
    }
    if (scenario === 'l_turn_90') {
      const minW = computeLTurnMinWidth(
        activeEnv.outerRadiusM,
        activeEnv.innerRadiusM,
        primaryHalfW * 2,
        filletRadiusM,
      );
      return {
        minRequiredM: minW,
        pass: minW <= roadWidthM + 1e-6,
        label:
          filletRadiusM > 0
            ? `90° 直角弯最小路宽 (r_f=${filletRadiusM.toFixed(1)}m)`
            : '90° 直角弯最小路宽',
      };
    }
    if (scenario === 'gb1589') {
      return {
        minRequiredM: result.regulationEnvelope?.outerRadiusM ?? null,
        pass: result.gb1589.overallPass,
        label: 'GB 1589-2016 外圆半径',
      };
    }
    return {
      minRequiredM: activeEnv.corridorWidthM,
      pass: true,
      label: '稳态转弯通道宽',
    };
  }, [result, activeEnv, scenario, roadWidthM, filletRadiusM, primaryHalfW]);

  const viewMetrics = useMemo(() => {
    const L = input.wheelbaseM;
    const Lf = input.frontOverhangM;
    const Lr = input.rearOverhangM;
    const W = input.bodyWidthM;

    let minX = -Lr - 1.8;
    let maxX = L + Lf + 1.8;
    let minY = -W / 2 - 2.0;
    let maxY = W / 2 + 2.0;

    if (
      result.valid &&
      result.motionMode === 'turning' &&
      result.icrX !== null &&
      result.icrY !== null
    ) {
      const clampIcrY = Math.max(-18, Math.min(18, result.icrY));
      const clampIcrX = Math.max(-10, Math.min(14, result.icrX));
      minX = Math.min(minX, clampIcrX - 2.0);
      maxX = Math.max(maxX, clampIcrX + 2.0);
      minY = Math.min(minY, clampIcrY - 2.0);
      maxY = Math.max(maxY, clampIcrY + 2.0);

      if (scenario === 'u_turn_180' && activeEnv) {
        const r = Math.min(16, activeEnv.outerRadiusM);
        minX = Math.min(minX, result.icrX - r - 1.5);
        maxX = Math.max(maxX, result.icrX + r + 1.5);
        minY = Math.min(minY, primaryOuterY - 1.5);
        maxY = Math.max(maxY, primaryOuterY + Math.max(roadWidthM, activeEnv.uTurnMinWidthM) + 1.5);
      } else if (scenario === 'l_turn_90' && activeEnv) {
        const r = Math.min(16, activeEnv.outerRadiusM);
        minX = Math.min(minX, result.icrX - r * 0.5 - 2);
        maxX = Math.max(maxX, result.icrX + r + 1.8);
        minY = Math.min(minY, primaryOuterY - 1.5);
        maxY = Math.max(maxY, primaryOuterY + roadWidthM + 4.5);
      } else if (scenario === 'gb1589') {
        minX = Math.min(minX, result.icrX - 13.5);
        maxX = Math.max(maxX, result.icrX + 13.5);
        minY = Math.min(minY, result.icrY - 13.5);
        maxY = Math.max(maxY, result.icrY + 13.5);
      }
    }

    const spanX = Math.max(6, maxX - minX);
    const spanY = Math.max(6, maxY - minY);
    const scaleX = (VB_W * 0.84) / spanX;
    const scaleY = (VB_H * 0.82) / spanY;
    const scale = Math.min(scaleX, scaleY);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    return { cx, cy, scale };
  }, [input, result, scenario, activeEnv, roadWidthM, primaryOuterY]);

  const toSvg = useCallback(
    (wx: number, wy: number): [number, number] => {
      const sx = VB_W / 2 + (wx - viewMetrics.cx) * viewMetrics.scale * zoom + pan.x;
      const sy = VB_H / 2 - (wy - viewMetrics.cy) * viewMetrics.scale * zoom + pan.y;
      return [sx, sy];
    },
    [viewMetrics, zoom, pan],
  );

  const pxPerM = viewMetrics.scale * zoom;

  const L = input.wheelbaseM;
  const halfBf = input.frontTrackM / 2;
  const halfBr = input.rearTrackM / 2;
  const halfW = input.bodyWidthM / 2;
  const xMin = -input.rearOverhangM;
  const xMax = L + input.frontOverhangM;

  const wheelAngles = useMemo(() => {
    if (!result.valid) return { fl: 0, fr: 0, rl: 0, rr: 0 };
    const leftTurn = result.turnSign >= 0;
    if (input.inputMode === 'engineering') {
      return {
        fl: leftTurn ? input.frontInnerDeg : input.frontOuterDeg,
        fr: leftTurn ? input.frontOuterDeg : input.frontInnerDeg,
        rl: leftTurn ? input.rearInnerDeg : input.rearOuterDeg,
        rr: leftTurn ? input.rearOuterDeg : input.rearInnerDeg,
      };
    }
    const fi = result.idealAngles.frontInnerDeg ?? result.effectiveFrontDeg;
    const fo = result.idealAngles.frontOuterDeg ?? result.effectiveFrontDeg;
    const ri = result.idealAngles.rearInnerDeg ?? result.effectiveRearDeg;
    const ro = result.idealAngles.rearOuterDeg ?? result.effectiveRearDeg;
    return {
      fl: leftTurn ? fi : fo,
      fr: leftTurn ? fo : fi,
      rl: leftTurn ? ri : ro,
      rr: leftTurn ? ro : ri,
    };
  }, [input, result]);

  const [flX, flY] = toSvg(L, halfBf);
  const [frX, frY] = toSvg(L, -halfBf);
  const [rlX, rlY] = toSvg(0, halfBr);
  const [rrX, rrY] = toSvg(0, -halfBr);
  const [centerX, centerY] = toSvg(L / 2, 0);

  const [bodyTopLeftX, bodyTopLeftY] = toSvg(xMin, halfW);
  const bodyWpx = (xMax - xMin) * pxPerM;
  const bodyHpx = input.bodyWidthM * pxPerM;

  const safeHalfW = halfW + input.sideProtrusionM + input.safetyMarginM;
  const [safeTLX, safeTLY] = toSvg(xMin - input.safetyMarginM, safeHalfW);
  const safeWpx = (xMax - xMin + 2 * input.safetyMarginM) * pxPerM;
  const safeHpx = safeHalfW * 2 * pxPerM;

  const hasIcr =
    result.valid && result.motionMode === 'turning' && result.icrX !== null && result.icrY !== null;
  const [icrSx, icrSy] = hasIcr ? toSvg(result.icrX!, result.icrY!) : [0, 0];

  const tireLenPx = Math.max(14, Math.min(36, 0.56 * pxPerM));
  const tireWpx = Math.max(5.5, Math.min(13, Math.max(0.18, input.tireWidthM) * pxPerM));

  const getSlotOffset = (item: EvaluatedTurningSlot): [number, number] => {
    if (scenario === 'icr') return [0, 0];
    const cFrontX = item.slot.input.wheelbaseM + item.slot.input.frontOverhangM;
    const cOuterY = -getEnvHalfWidth(item, envelopeMode);
    return [primaryFrontX - cFrontX, primaryOuterY - cOuterY];
  };

  // 计算画布左下角比例尺长度（1m / 2m / 5m 自适应）
  const scaleBarMeters = pxPerM > 60 ? 1 : pxPerM > 28 ? 2 : 5;
  const scaleBarPx = Math.max(36, Math.min(140, scaleBarMeters * pxPerM));

  const textHaloStyle: React.CSSProperties = {
    paintOrder: 'stroke',
    stroke: 'var(--surface-canvas)',
    strokeWidth: 3.5,
    strokeLinejoin: 'round',
  };

  const renderScenarioBackdrop = () => {
    if (!hasIcr || !activeEnv) return null;

    if (scenario === 'u_turn_180') {
      const yBottom = primaryOuterY;
      const yTop = yBottom + roadWidthM;
      const [, syTop] = toSvg(0, yTop);
      const [, syBottom] = toSvg(0, yBottom);
      const [, syMid] = toSvg(0, (yTop + yBottom) / 2);

      const rNear =
        result.icrX! > -input.rearOverhangM ? activeEnv.rearOuterRadiusM : Math.abs(result.icrY!) + primaryHalfW;
      const rFar =
        result.icrX! < primaryFrontX ? activeEnv.frontOuterRadiusM : Math.abs(result.icrY!) + primaryHalfW;
      const farReachY = result.icrY! + rFar;
      const nearReachY = result.icrY! - rNear;
      const breachTop = farReachY > yTop + 1e-4;
      const breachBottom = nearReachY < yBottom - 1e-4;
      const [, syFarReach] = toSvg(0, farReachY);
      const [, syNearReach] = toSvg(0, nearReachY);

      return (
        <g>
          {/* 路面基底 */}
          <rect
            x={8}
            y={syTop}
            width={VB_W - 16}
            height={Math.max(1, syBottom - syTop)}
            fill="var(--surface-2)"
            fillOpacity={0.42}
          />
          {/* 上下墙体/路缘建筑剖面厚度带 */}
          <rect
            x={8}
            y={syTop - 10}
            width={VB_W - 16}
            height={10}
            fill={`url(#tc-wall-${uid})`}
          />
          <rect
            x={8}
            y={syBottom}
            width={VB_W - 16}
            height={10}
            fill={`url(#tc-wall-${uid})`}
          />
          {/* 道路双黄/中心虚线（单色墨线克制） */}
          <line
            x1={8}
            y1={syMid}
            x2={VB_W - 8}
            y2={syMid}
            stroke="var(--text-3)"
            strokeWidth={0.9}
            strokeDasharray="12 6 2 6"
            opacity={0.7}
          />
          {/* 路缘实线 */}
          <line
            x1={8}
            y1={syTop}
            x2={VB_W - 8}
            y2={syTop}
            stroke={breachTop ? 'var(--danger)' : 'var(--text-1)'}
            strokeWidth={breachTop ? 2 : 1.4}
          />
          <line
            x1={8}
            y1={syBottom}
            x2={VB_W - 8}
            y2={syBottom}
            stroke={breachBottom ? 'var(--danger)' : 'var(--text-1)'}
            strokeWidth={breachBottom ? 2 : 1.4}
          />
          {/* 越界干涉警示带 */}
          {breachTop && (
            <rect
              x={Math.max(8, icrSx - rFar * pxPerM)}
              y={syFarReach}
              width={Math.min(VB_W - 16, rFar * 2 * pxPerM)}
              height={Math.max(2, syTop - syFarReach)}
              fill={`url(#tc-breach-${uid})`}
              stroke="var(--danger)"
              strokeWidth={1.1}
              strokeDasharray="4 3"
            />
          )}
          {breachBottom && (
            <rect
              x={Math.max(8, icrSx - rNear * pxPerM)}
              y={syBottom}
              width={Math.min(VB_W - 16, rNear * 2 * pxPerM)}
              height={Math.max(2, syNearReach - syBottom)}
              fill={`url(#tc-breach-${uid})`}
              stroke="var(--danger)"
              strokeWidth={1.1}
              strokeDasharray="4 3"
            />
          )}
          <text
            x={22}
            y={syTop - 15}
            fill={breachTop ? 'var(--danger)' : 'var(--text-2)'}
            className="font-mono text-[10.5px] font-semibold"
            style={textHaloStyle}
          >
            CURB TOP · W = {roadWidthM.toFixed(1)} m
            {breachTop ? ` · 越界 +${(farReachY - yTop).toFixed(2)} m` : ''}
          </text>
          <text
            x={22}
            y={syBottom + 23}
            fill={breachBottom ? 'var(--danger)' : 'var(--text-2)'}
            className="font-mono text-[10.5px] font-semibold"
            style={textHaloStyle}
          >
            CURB BASE · 起始外侧路缘线
            {breachBottom ? ` · 车尾外摆越界 +${(yBottom - nearReachY).toFixed(2)} m` : ''}
          </text>
        </g>
      );
    }

    if (scenario === 'l_turn_90') {
      const yOuterWall = primaryOuterY;
      const xOuterWall = result.icrX! + activeEnv.outerRadiusM;
      const yInnerWall = yOuterWall + roadWidthM;
      const xInnerWall = xOuterWall - roadWidthM;
      const rf = Math.max(0, Math.min(filletRadiusM, roadWidthM * 2));

      const [sxOuter, syOuter] = toSvg(xOuterWall, yOuterWall);
      const [sxInner, syInner] = toSvg(xInnerWall, yInnerWall);
      const rfPx = rf * pxPerM;
      const collision = !scenarioEval.pass;

      const innerCornerPath =
        rf > 0.01
          ? `M 8 ${syInner} L ${sxInner - rfPx} ${syInner} A ${rfPx} ${rfPx} 0 0 0 ${sxInner} ${syInner - rfPx} L ${sxInner} 8`
          : `M 8 ${syInner} L ${sxInner} ${syInner} L ${sxInner} 8`;

      return (
        <g>
          {/* L 型巷道路面 */}
          <path
            d={`M 8 ${syOuter} L ${sxOuter} ${syOuter} L ${sxOuter} 8 L ${sxInner} 8 ${
              rf > 0.01
                ? `L ${sxInner} ${syInner - rfPx} A ${rfPx} ${rfPx} 0 0 1 ${sxInner - rfPx} ${syInner}`
                : `L ${sxInner} ${syInner}`
            } L 8 ${syInner} Z`}
            fill="var(--surface-2)"
            fillOpacity={0.44}
          />
          {/* 外墙边缘 */}
          <path
            d={`M 8 ${syOuter} L ${sxOuter} ${syOuter} L ${sxOuter} 8`}
            fill="none"
            stroke="var(--text-1)"
            strokeWidth={1.6}
          />
          {/* 内转角墙体边缘 */}
          <path
            d={innerCornerPath}
            fill="none"
            stroke={collision ? 'var(--danger)' : 'var(--text-1)'}
            strokeWidth={collision ? 2.2 : 1.6}
          />
          {collision && (
            <g>
              <circle
                cx={sxInner}
                cy={syInner}
                r={Math.max(16, Math.min(44, (scenarioEval.minRequiredM! - roadWidthM) * pxPerM + 14))}
                fill={`url(#tc-breach-${uid})`}
                stroke="var(--danger)"
                strokeWidth={1.25}
                strokeDasharray="4 3"
              />
              <text
                x={sxInner - 12}
                y={syInner - 14}
                textAnchor="end"
                fill="var(--danger)"
                className="font-mono text-[10.5px] font-semibold"
                style={textHaloStyle}
              >
                内侧干涉 · 差 {(scenarioEval.minRequiredM! - roadWidthM).toFixed(2)} m
              </text>
            </g>
          )}
          <text
            x={sxOuter - 8}
            y={syOuter + 18}
            textAnchor="end"
            fill="var(--text-2)"
            className="font-mono text-[10.5px] font-medium"
            style={textHaloStyle}
          >
            90° CORRIDOR · W = {roadWidthM.toFixed(1)} m{rf > 0 ? ` · r_f = ${rf.toFixed(1)} m` : ''}
          </text>
        </g>
      );
    }

    if (scenario === 'gb1589') {
      const r12_5Px = 12.5 * pxPerM;
      const r5_3Px = 5.3 * pxPerM;
      const tailLimitY = primaryOuterY - result.gb1589.tailSwingLimitM;
      const [, syTailLimit] = toSvg(0, tailLimitY);
      const [, syStartLine] = toSvg(0, primaryOuterY);

      return (
        <g>
          <circle
            cx={icrSx}
            cy={icrSy}
            r={r12_5Px}
            fill={result.gb1589.outerPass ? 'var(--surface-2)' : 'var(--danger-weak)'}
            fillOpacity={result.gb1589.outerPass ? 0.25 : 0.35}
            stroke={result.gb1589.outerPass ? 'var(--text-1)' : 'var(--danger)'}
            strokeWidth={1.5}
            strokeDasharray="8 5"
          />
          <circle
            cx={icrSx}
            cy={icrSy}
            r={r5_3Px}
            fill="none"
            stroke={result.gb1589.innerPass ? 'var(--brand)' : 'var(--danger)'}
            strokeWidth={1.4}
            strokeDasharray="6 4"
          />
          <line
            x1={8}
            y1={syStartLine}
            x2={VB_W - 8}
            y2={syStartLine}
            stroke="var(--text-3)"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
          <rect
            x={8}
            y={syStartLine}
            width={VB_W - 16}
            height={Math.max(2, syTailLimit - syStartLine)}
            fill={result.gb1589.tailSwingPass ? 'var(--brand-weak)' : `url(#tc-breach-${uid})`}
            fillOpacity={0.45}
          />
          <line
            x1={8}
            y1={syTailLimit}
            x2={VB_W - 8}
            y2={syTailLimit}
            stroke={result.gb1589.tailSwingPass ? 'var(--brand)' : 'var(--danger)'}
            strokeWidth={1.3}
          />
          <text
            x={icrSx}
            y={icrSy - r12_5Px - 7}
            textAnchor="middle"
            fill={result.gb1589.outerPass ? 'var(--text-1)' : 'var(--danger)'}
            className="font-mono text-[10.5px] font-semibold"
            style={textHaloStyle}
          >
            GB 1589 MAX OUTER R = 12.50 m
          </text>
          <text
            x={icrSx}
            y={icrSy - r5_3Px + 15}
            textAnchor="middle"
            fill={result.gb1589.innerPass ? 'var(--brand)' : 'var(--danger)'}
            className="font-mono text-[10.5px] font-semibold"
            style={textHaloStyle}
          >
            GB 1589 MIN INNER R = 5.30 m
          </text>
          <text
            x={22}
            y={syTailLimit + 15}
            fill={result.gb1589.tailSwingPass ? 'var(--brand)' : 'var(--danger)'}
            className="font-mono text-caption font-semibold"
            style={textHaloStyle}
          >
            TAIL SWING LIMIT ≤ {result.gb1589.tailSwingLimitM} m
          </text>
        </g>
      );
    }

    return null;
  };

  const renderWheel = (cx: number, cy: number, deg: number, label: string, labelOffsetY: number) => (
    <g key={label}>
      <g transform={`translate(${cx}, ${cy}) rotate(${-deg})`}>
        <rect
          x={-tireLenPx / 2}
          y={-tireWpx / 2}
          width={tireLenPx}
          height={tireWpx}
          rx={tireWpx * 0.32}
          fill="var(--text-1)"
          stroke="var(--surface-canvas)"
          strokeWidth={0.8}
        />
        <line
          x1={-tireLenPx * 0.3}
          y1={0}
          x2={tireLenPx * 0.3}
          y2={0}
          stroke="var(--surface-canvas)"
          strokeWidth={0.7}
          strokeOpacity={0.45}
        />
      </g>
      <circle cx={cx} cy={cy} r={2} fill="var(--surface-canvas)" stroke="var(--text-1)" strokeWidth={0.8} />
      <text
        x={cx}
        y={cy + labelOffsetY}
        textAnchor="middle"
        fill="var(--text-2)"
        className="font-mono text-[9.5px] font-semibold select-none"
        style={textHaloStyle}
      >
        {deg.toFixed(1)}°
      </text>
    </g>
  );

  const layersPopoverContent = (
    <div className="flex flex-col gap-1.5 text-caption">
      <Checkbox
        checked={layers.ackermannRays}
        onChange={(e) => onChangeLayers({ ...layers, ackermannRays: e.target.checked })}
      >
        阿克曼几何射线
      </Checkbox>
      <Checkbox
        checked={layers.regulationRing}
        onChange={(e) => onChangeLayers({ ...layers, regulationRing: e.target.checked })}
      >
        法规车身扫掠环
      </Checkbox>
      <Checkbox
        checked={layers.safetyRing}
        onChange={(e) => onChangeLayers({ ...layers, safetyRing: e.target.checked })}
      >
        实车安全包络环
      </Checkbox>
      <Checkbox
        checked={layers.tailSwing}
        onChange={(e) => onChangeLayers({ ...layers, tailSwing: e.target.checked })}
      >
        车尾外摆参考圆
      </Checkbox>
    </div>
  );

  const windshieldX = bodyTopLeftX + bodyWpx * 0.72;
  const windshieldW = bodyWpx * 0.14;
  const rearGlassX = bodyTopLeftX + bodyWpx * 0.1;
  const rearGlassW = bodyWpx * 0.08;
  const lidarX = bodyTopLeftX + bodyWpx * 0.54;
  const bodyRx = Math.max(5, Math.min(13, bodyHpx * 0.14));

  return (
    <div
      className="relative flex-1 min-w-0 h-full rounded-lg border border-default surface-container overflow-hidden select-none"
      onWheel={(e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        setZoom((z) => Math.max(0.3, Math.min(3.5, parseFloat((z * factor).toFixed(3)))));
      }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button, .ant-slider, .turning-hud')) return;
        dragRef.current = {
          dragging: true,
          startX: e.clientX,
          startY: e.clientY,
          origX: pan.x,
          origY: pan.y,
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current.dragging) return;
        setPan({
          x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
          y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
        });
      }}
      onPointerUp={() => {
        dragRef.current.dragging = false;
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        className="w-full h-full cursor-grab active:cursor-grabbing block"
      >
        <defs>
          {/* 出版级极细点阵工程底纹 */}
          <pattern id={`tc-dot-${uid}`} width="18" height="18" patternUnits="userSpaceOnUse">
            <circle cx="9" cy="9" r="0.6" fill="var(--border-control)" opacity="0.48" />
          </pattern>
          {/* 建筑墙体 / 路缘 45° 剖面斜纹 */}
          <pattern
            id={`tc-wall-${uid}`}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--text-3)" strokeWidth="0.75" opacity="0.55" />
          </pattern>
          {/* 碰撞 / 越界干涉警示斜纹 */}
          <pattern
            id={`tc-breach-${uid}`}
            width="7"
            height="7"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-45)"
          >
            <rect width="7" height="7" fill="var(--danger-weak)" fillOpacity="0.45" />
            <line x1="0" y1="0" x2="0" y2="7" stroke="var(--danger)" strokeWidth="0.9" opacity="0.55" />
          </pattern>
          {/* 扫掠包络环极淡建筑斜纹 */}
          <pattern
            id={`tc-swept-${uid}`}
            width="9"
            height="9"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="9" stroke="var(--brand)" strokeWidth="0.55" opacity="0.16" />
          </pattern>
        </defs>

        {/* 图纸底板 + 瑞士极简工程边框 */}
        <rect width={VB_W} height={VB_H} fill="var(--surface-canvas)" />
        <rect
          x="8"
          y="8"
          width={VB_W - 16}
          height={VB_H - 16}
          rx="2"
          fill={`url(#tc-dot-${uid})`}
          stroke="var(--border-strong)"
          strokeWidth="0.85"
        />

        {/* 3 大真实路况场景底图与碰撞高亮 */}
        {renderScenarioBackdrop()}

        {/* 竞品叠图（最多 3 台） */}
        {visibleCompetitors.map((comp) => {
          const cRes = comp.result;
          const cIn = comp.slot.input;
          if (!cRes.valid || cRes.motionMode !== 'turning' || cRes.icrX === null || cRes.icrY === null) {
            return null;
          }
          const cEnv = envelopeMode === 'safety' ? cRes.safetyEnvelope : cRes.regulationEnvelope;
          if (!cEnv) return null;
          const [dx, dy] = getSlotOffset(comp);
          const [cIcrSx, cIcrSy] = toSvg(cRes.icrX + dx, cRes.icrY + dy);
          const [cTLX, cTLY] = toSvg(-cIn.rearOverhangM + dx, cIn.bodyWidthM / 2 + dy);
          const cBodyW = (cIn.frontOverhangM + cIn.wheelbaseM + cIn.rearOverhangM) * pxPerM;
          const cBodyH = cIn.bodyWidthM * pxPerM;

          return (
            <g key={comp.slot.id} opacity={0.82}>
              <circle
                cx={cIcrSx}
                cy={cIcrSy}
                r={cEnv.outerRadiusM * pxPerM}
                fill="none"
                stroke={comp.slot.color}
                strokeWidth={1.3}
                strokeDasharray="7 4"
              />
              {!cEnv.icrInsideBody && cEnv.innerRadiusM > 0.05 && (
                <circle
                  cx={cIcrSx}
                  cy={cIcrSy}
                  r={cEnv.innerRadiusM * pxPerM}
                  fill="none"
                  stroke={comp.slot.color}
                  strokeWidth={0.95}
                  strokeDasharray="3 4"
                  strokeOpacity={0.65}
                />
              )}
              <rect
                x={cTLX}
                y={cTLY}
                width={cBodyW}
                height={cBodyH}
                rx={5}
                fill={comp.slot.color}
                fillOpacity={0.06}
                stroke={comp.slot.color}
                strokeWidth={1.15}
                strokeDasharray="4 2.5"
              />
              <circle cx={cIcrSx} cy={cIcrSy} r={2.8} fill={comp.slot.color} />
            </g>
          );
        })}

        {/* 主车法规扫掠圆环（单色墨线 + 单一焦点信号色扫掠斜纹） */}
        {hasIcr && layers.regulationRing && result.regulationEnvelope && (
          <g>
            <circle
              cx={icrSx}
              cy={icrSy}
              r={result.regulationEnvelope.outerRadiusM * pxPerM}
              fill={
                scenario !== 'icr' && !scenarioEval.pass
                  ? `url(#tc-breach-${uid})`
                  : `url(#tc-swept-${uid})`
              }
              stroke={scenario !== 'icr' && !scenarioEval.pass ? 'var(--danger)' : 'var(--brand)'}
              strokeWidth={1.7}
            />
            {!result.regulationEnvelope.icrInsideBody && result.regulationEnvelope.innerRadiusM > 0.05 && (
              <circle
                cx={icrSx}
                cy={icrSy}
                r={result.regulationEnvelope.innerRadiusM * pxPerM}
                fill="var(--surface-canvas)"
                fillOpacity={0.78}
                stroke="var(--text-2)"
                strokeWidth={1.2}
                strokeDasharray="6 3.5"
              />
            )}
          </g>
        )}

        {/* 主车实车安全包络缓冲环（石墨虚线） */}
        {hasIcr && layers.safetyRing && result.safetyEnvelope && (
          <g>
            <circle
              cx={icrSx}
              cy={icrSy}
              r={result.safetyEnvelope.outerRadiusM * pxPerM}
              fill="none"
              stroke="var(--text-2)"
              strokeWidth={1.2}
              strokeDasharray="6 4"
            />
            {!result.safetyEnvelope.icrInsideBody && result.safetyEnvelope.innerRadiusM > 0.05 && (
              <circle
                cx={icrSx}
                cy={icrSy}
                r={result.safetyEnvelope.innerRadiusM * pxPerM}
                fill="none"
                stroke="var(--text-3)"
                strokeWidth={0.95}
                strokeDasharray="4 4"
              />
            )}
          </g>
        )}

        {/* 车尾外摆参考圆 */}
        {hasIcr && layers.tailSwing && result.regulationEnvelope && result.regulationEnvelope.tailSwingM > 0.01 && (
          <circle
            cx={icrSx}
            cy={icrSy}
            r={result.regulationEnvelope.rearOuterRadiusM * pxPerM}
            fill="none"
            stroke="var(--danger)"
            strokeWidth={1.05}
            strokeDasharray="3 3"
            strokeOpacity={0.78}
          />
        )}

        {/* 阿克曼几何投影射线（克制墨线 + 单一焦点信号色 R_fo） */}
        {hasIcr && layers.ackermannRays && (
          <g>
            <line x1={icrSx} y1={icrSy} x2={frX} y2={frY} stroke="var(--brand)" strokeWidth={1.25} strokeOpacity={0.85} />
            <line x1={icrSx} y1={icrSy} x2={flX} y2={flY} stroke="var(--text-2)" strokeWidth={1.05} strokeOpacity={0.75} />
            <line x1={icrSx} y1={icrSy} x2={centerX} y2={centerY} stroke="var(--text-2)" strokeWidth={1} strokeDasharray="6 3" strokeOpacity={0.7} />
            <line x1={icrSx} y1={icrSy} x2={rlX} y2={rlY} stroke="var(--text-3)" strokeWidth={0.9} strokeDasharray="3 3" />
            {scenario === 'icr' && (
              <>
                <text
                  x={(icrSx + frX) / 2 + 10}
                  y={(icrSy + frY) / 2}
                  fill="var(--brand)"
                  className="font-mono text-caption font-semibold"
                  style={textHaloStyle}
                >
                  R_fo {formatM(result.wheelOuterRadiusM, 2)}
                </text>
                <text
                  x={(icrSx + flX) / 2 + 6}
                  y={(icrSy + flY) / 2 - 10}
                  fill="var(--text-1)"
                  className="font-mono text-caption font-semibold"
                  style={textHaloStyle}
                >
                  R_fi {formatM(result.wheelInnerRadiusM, 2)}
                </text>
                <text
                  x={(icrSx + centerX) / 2 - 52}
                  y={(icrSy + centerY) / 2 - 4}
                  fill="var(--text-2)"
                  className="font-mono text-caption font-semibold"
                  style={textHaloStyle}
                >
                  R_c {formatM(result.centerRadiusM, 2)}
                </text>
              </>
            )}
          </g>
        )}

        {/* 纯蟹行指示 */}
        {result.valid && result.motionMode === 'crab' && (
          <g>
            <line
              x1={centerX}
              y1={centerY}
              x2={centerX + Math.cos((result.crabAngleDeg * Math.PI) / 180) * 120}
              y2={centerY - Math.sin((result.crabAngleDeg * Math.PI) / 180) * 120}
              stroke="var(--brand)"
              strokeWidth={2}
              strokeDasharray="6 3"
            />
            <text
              x={centerX + 16}
              y={centerY - 56}
              fill="var(--brand)"
              className="font-mono text-[11px] font-semibold"
              style={textHaloStyle}
            >
              CRAB β = {result.crabAngleDeg.toFixed(1)}° · 扫掠宽 {formatM(result.crabSweptWidthM, 2)}
            </text>
          </g>
        )}

        {/* 主车实车安全包络外框 */}
        {layers.safetyRing && (
          <rect
            x={safeTLX}
            y={safeTLY}
            width={safeWpx}
            height={safeHpx}
            rx={Math.max(8, bodyRx + 3)}
            fill="none"
            stroke="var(--text-3)"
            strokeWidth={1}
            strokeDasharray="5 3"
          />
        )}

        {/* 主车出版级俯视 CAD 车身轮廓 */}
        <g>
          {/* 外廓车身 */}
          <rect
            x={bodyTopLeftX}
            y={bodyTopLeftY}
            width={bodyWpx}
            height={bodyHpx}
            rx={bodyRx}
            fill="var(--surface-elevated)"
            stroke="var(--text-1)"
            strokeWidth={1.6}
          />
          {/* 前挡风玻璃 */}
          <rect
            x={windshieldX}
            y={bodyTopLeftY + bodyHpx * 0.12}
            width={windshieldW}
            height={bodyHpx * 0.76}
            rx={2.5}
            fill="var(--surface-2)"
            stroke="var(--text-2)"
            strokeWidth={0.85}
          />
          {/* 后视窗 / 尾门线 */}
          <rect
            x={rearGlassX}
            y={bodyTopLeftY + bodyHpx * 0.16}
            width={rearGlassW}
            height={bodyHpx * 0.68}
            rx={2}
            fill="var(--surface-2)"
            stroke="var(--text-3)"
            strokeWidth={0.75}
          />
          {/* 车身纵向中轴 CL 虚线 */}
          <line
            x1={bodyTopLeftX - 8}
            y1={centerY}
            x2={bodyTopLeftX + bodyWpx + 12}
            y2={centerY}
            stroke="var(--text-3)"
            strokeWidth={0.8}
            strokeDasharray="10 3 2 3"
            opacity={0.75}
          />
          {/* 底盘轮轴与纵梁骨架 */}
          <line x1={rlX} y1={rlY} x2={flX} y2={flY} stroke="var(--text-3)" strokeWidth={1} strokeOpacity={0.65} />
          <line x1={rrX} y1={rrY} x2={frX} y2={frY} stroke="var(--text-3)" strokeWidth={1} strokeOpacity={0.65} />
          <line x1={rlX} y1={rlY} x2={rrX} y2={rrY} stroke="var(--text-2)" strokeWidth={1.35} />
          <line x1={flX} y1={flY} x2={frX} y2={frY} stroke="var(--text-2)" strokeWidth={1.35} />

          {/* 车顶感知吊舱微符号 */}
          <circle cx={lidarX} cy={centerY} r={Math.max(3, Math.min(5.5, bodyHpx * 0.08))} fill="var(--brand-weak)" stroke="var(--brand)" strokeWidth={1} />

          {/* 车头前进方向箭头（信号强调色） */}
          <polygon
            points={`${bodyTopLeftX + bodyWpx + 11},${centerY} ${bodyTopLeftX + bodyWpx + 2},${centerY - 4.5} ${bodyTopLeftX + bodyWpx + 2},${centerY + 4.5}`}
            fill="var(--brand)"
          />

          {/* 几何中心点 */}
          <circle cx={centerX} cy={centerY} r={3} fill="var(--text-1)" stroke="var(--surface-canvas)" strokeWidth={1.1} />
        </g>

        {renderWheel(flX, flY, wheelAngles.fl, 'fl', -14)}
        {renderWheel(frX, frY, wheelAngles.fr, 'fr', 20)}
        {renderWheel(rlX, rlY, wheelAngles.rl, 'rl', -14)}
        {renderWheel(rrX, rrY, wheelAngles.rr, 'rr', 20)}

        {/* 主车 ICR 精密准星十字 */}
        {hasIcr && (
          <g>
            <circle cx={icrSx} cy={icrSy} r={8.5} fill="none" stroke="var(--brand)" strokeWidth={0.9} strokeDasharray="3 2" opacity={0.75} />
            <line x1={icrSx - 12} y1={icrSy} x2={icrSx + 12} y2={icrSy} stroke="var(--brand)" strokeWidth={1.1} />
            <line x1={icrSx} y1={icrSy - 12} x2={icrSx} y2={icrSy + 12} stroke="var(--brand)" strokeWidth={1.1} />
            <circle cx={icrSx} cy={icrSy} r={3.5} fill="var(--brand)" stroke="var(--surface-canvas)" strokeWidth={1.2} />
            <text
              x={icrSx}
              y={icrSy - 15}
              textAnchor="middle"
              fill="var(--brand)"
              className="font-mono text-caption font-semibold"
              style={textHaloStyle}
            >
              ICR ({result.icrX!.toFixed(2)}, {result.icrY!.toFixed(2)})
            </text>
          </g>
        )}
      </svg>

      {/* 左上角极简图纸标题块 */}
      <div className="absolute top-3.5 left-3.5 flex items-center gap-2 pointer-events-none">
        <span className="px-2 py-0.5 rounded border border-default surface-container/92 backdrop-blur font-mono text-[11px] font-semibold text-1">
          PLAN · {scenarioMeta.label}
        </span>
        <span className="hidden md:inline px-2 py-0.5 rounded border border-default surface-inset/90 font-mono text-[10.5px] text-3">
          {scenario === 'icr' ? 'ALIGN: REAR AXLE' : 'ALIGN: OUTER CURB + FRONT'}
        </span>
      </div>

      {/* 右上角悬浮场景路宽调节 HUD（仅 180°/90° 场景出现） */}
      {(scenario === 'u_turn_180' || scenario === 'l_turn_90') && (
        <div className="turning-hud absolute top-3.5 right-3.5 px-3 py-1.5 rounded-lg border border-default surface-container/95 backdrop-blur flex items-center gap-4">
          <div className="flex items-center gap-2 w-[180px]">
            <span className="text-caption text-2 whitespace-nowrap">
              {scenario === 'u_turn_180' ? '路宽' : '巷道宽'}
            </span>
            <Slider
              className="flex-1 m-0"
              min={scenarioMeta.minWidthM}
              max={scenarioMeta.maxWidthM}
              step={0.1}
              value={roadWidthM}
              onChange={onChangeRoadWidth}
            />
            <span className="font-mono text-caption font-medium text-1 tabular-nums w-[40px] text-right">
              {roadWidthM.toFixed(1)}m
            </span>
          </div>

          {scenario === 'l_turn_90' && (
            <div className="flex items-center gap-2 w-[155px] border-l border-default pl-3">
              <span className="text-caption text-2 whitespace-nowrap">内倒圆</span>
              <Slider
                className="flex-1 m-0"
                min={0}
                max={8}
                step={0.5}
                value={filletRadiusM}
                onChange={onChangeFilletRadius}
              />
              <span className="font-mono text-caption font-medium text-1 tabular-nums w-[34px] text-right">
                {filletRadiusM.toFixed(1)}m
              </span>
            </div>
          )}
        </div>
      )}

      {/* 左下角：状态判定 + 图例 + 工程比例尺 */}
      <div className="absolute bottom-3.5 left-3.5 flex flex-col gap-1.5 pointer-events-none max-w-[70%]">
        <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-default surface-container/95 backdrop-blur w-fit">
          <span className="text-caption text-3">{scenarioEval.label}</span>
          <span className="font-mono text-body font-semibold text-1 tabular-nums">
            {formatM(scenarioEval.minRequiredM, 2)}
          </span>
          {scenario !== 'icr' && (
            <StatusDot tone={scenarioEval.pass ? 'success' : 'danger'}>
              <span className="text-caption font-medium">
                {scenarioEval.pass ? '可通过' : '碰撞干涉'}
              </span>
            </StatusDot>
          )}
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="px-2.5 py-1 rounded-md border border-default surface-container/90 backdrop-blur text-caption text-2 flex items-center gap-3 flex-wrap">
            {evaluatedSlots
              .filter((s) => s.slot.role === 'primary' || s.slot.visible)
              .map(({ slot }) => (
                <span key={slot.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2 h-2 rounded-full inline-block"
                    style={{
                      backgroundColor: slot.role === 'primary' ? 'var(--brand)' : slot.color,
                    }}
                  />
                  <span>{slot.role === 'primary' ? `主 · ${slot.input.name}` : slot.input.name}</span>
                </span>
              ))}
          </div>

          <div className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-md border border-default surface-container/85 font-mono text-[10.5px] text-3 tabular-nums">
            <span
              className="inline-block border-b-2 border-l border-r border-current h-1.5"
              style={{ width: `${scaleBarPx}px` }}
            />
            <span>{scaleBarMeters} m</span>
          </div>
        </div>
      </div>

      {/* 右下角：图层 Popover + 缩放 + PNG 导出 */}
      <div className="turning-hud absolute bottom-3.5 right-3.5 flex items-center gap-0.5 surface-container/95 backdrop-blur border border-default rounded-lg p-1">
        <Popover content={layersPopoverContent} title="画板图层" trigger="click" placement="topRight">
          <Tooltip title="图层显示控制">
            <Button size="small" type="text" icon={<AppstoreOutlined />} />
          </Tooltip>
        </Popover>
        <span className="w-px h-3.5 bg-[var(--border-default)] mx-0.5" />
        <Tooltip title="缩小 (-)">
          <Button
            size="small"
            type="text"
            icon={<ZoomOutOutlined />}
            onClick={() => setZoom((z) => Math.max(0.3, parseFloat((z / 1.15).toFixed(2))))}
          />
        </Tooltip>
        <span className="font-mono text-caption tabular-nums text-2 px-1 min-w-[38px] text-center">
          {Math.round(zoom * 100)}%
        </span>
        <Tooltip title="放大 (+)">
          <Button
            size="small"
            type="text"
            icon={<ZoomInOutlined />}
            onClick={() => setZoom((z) => Math.min(3.5, parseFloat((z * 1.15).toFixed(2))))}
          />
        </Tooltip>
        <Tooltip title="居中复位 (R)">
          <Button size="small" type="text" icon={<AimOutlined />} onClick={handleReset} />
        </Tooltip>
        {onExportPng && (
          <>
            <span className="w-px h-3.5 bg-[var(--border-default)] mx-0.5" />
            <Tooltip title="导出 2x 白底高清 PNG 图纸">
              <Button size="small" type="text" icon={<DownloadOutlined />} onClick={onExportPng} />
            </Tooltip>
          </>
        )}
      </div>
    </div>
  );
};

export default TurningCanvas;
