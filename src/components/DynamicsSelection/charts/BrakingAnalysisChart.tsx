import React, { useMemo, useState } from 'react';
import { Empty, Switch } from 'antd';
import StatusDot from '../../common/StatusDot';
import { getDynamicsChartPalette } from './chartTheme';
import BrakingAuditPanel from '../views/BrakingAuditPanel';
import {
  DEFAULT_SPEC_GROUP_A,
  DEFAULT_SPEC_GROUP_B,
  ISO_DECEL_REFS,
  computeIsoDecelDistanceM,
  fitBrakingKinematics,
  predictFittedDistanceM,
  type BrakingSpecPoint,
} from '../engine/brakingAudit';
import type {
  BrakingAnalysisResult,
  BrakingEnvParams,
  VehiclePhysicsParams,
} from '../types';

export interface BrakingAnalysisChartProps {
  analysis: BrakingAnalysisResult;
  brakingEnv: BrakingEnvParams;
  physics?: VehiclePhysicsParams;
  isDarkMode: boolean;
  onApplyFittedAeb?: (aSteadyMs2: number, t0Ms: number, label: string) => void;
}

function buildPolyline(points: { x: number; y: number }[]): string {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

const BrakingAnalysisChart: React.FC<BrakingAnalysisChartProps> = ({
  analysis,
  brakingEnv,
  physics,
  isDarkMode,
  onApplyFittedAeb,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);
  const [showIsoRefs, setShowIsoRefs] = useState(true);
  const [specGroupA, setSpecGroupA] = useState<BrakingSpecPoint[]>(DEFAULT_SPEC_GROUP_A);
  const [specGroupB, setSpecGroupB] = useState<BrakingSpecPoint[]>(DEFAULT_SPEC_GROUP_B);
  const [enableGroupB, setEnableGroupB] = useState(true);
  const [overlaySpecOnMainChart, setOverlaySpecOnMainChart] = useState(false);

  const fitA = useMemo(() => fitBrakingKinematics(specGroupA), [specGroupA]);
  const fitB = useMemo(
    () => (enableGroupB ? fitBrakingKinematics(specGroupB) : null),
    [specGroupB, enableGroupB],
  );

  if (!analysis.valid || !analysis.modes) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <Empty description={analysis.errors[0]?.message ?? '当前参数非法，无法计算 L4 制动分析'} />
      </div>
    );
  }

  const { normal, aeb, mrm } = analysis.modes;
  const W = 760;
  const H = 290;
  const pad = { top: 26, right: 64, bottom: 38, left: 54 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const curve = analysis.curve;
  const maxSpeed = Math.max(...curve.map((p) => p.speedKmh), 40);
  const allStops = curve
    .flatMap((p) => [p.normalStopM, p.aebStopM, p.mrmStopM])
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const maxDist = Math.max(
    brakingEnv.senseRangeM * 1.25,
    Math.ceil(Math.max(...allStops, 20) / 10) * 10,
  );

  const sx = (v: number) => pad.left + (v / maxSpeed) * plotW;
  const sy = (d: number) => pad.top + plotH - (Math.min(Math.max(d, 0), maxDist) / maxDist) * plotH;

  const normalPts = buildPolyline(
    curve
      .filter((p) => p.normalStopM !== null)
      .map((p) => ({ x: sx(p.speedKmh), y: sy(p.normalStopM!) })),
  );
  const mrmPts = buildPolyline(
    curve
      .filter((p) => p.mrmStopM !== null)
      .map((p) => ({ x: sx(p.speedKmh), y: sy(p.mrmStopM!) })),
  );
  const aebPts = buildPolyline(
    curve
      .filter((p) => p.aebStopM !== null)
      .map((p) => ({ x: sx(p.speedKmh), y: sy(p.aebStopM!) })),
  );

  // 等减速度背景抛物线（裁剪在绘图区 maxDist 以内）
  const isoCurves = showIsoRefs
    ? ISO_DECEL_REFS.map((ref) => {
        const pts: { x: number; y: number }[] = [];
        const samples = 40;
        let lastInBounds: { x: number; y: number } | null = null;
        for (let i = 0; i <= samples; i++) {
          const v = (maxSpeed * i) / samples;
          const d = computeIsoDecelDistanceM(v, ref.g);
          if (d <= maxDist) {
            const pt = { x: sx(v), y: sy(d) };
            pts.push(pt);
            lastInBounds = pt;
          } else if (pts.length > 0) {
            // 精确求交于 d = maxDist 处
            const vEdgeMs = Math.sqrt(2 * ref.g * 9.81 * maxDist);
            const vEdgeKmh = Math.min(maxSpeed, vEdgeMs * 3.6);
            const edgePt = { x: sx(vEdgeKmh), y: sy(maxDist) };
            pts.push(edgePt);
            lastInBounds = edgePt;
            break;
          }
        }
        return {
          ref,
          points: buildPolyline(pts),
          labelPos: lastInBounds,
        };
      })
    : [];

  // 规格/实测点拟合曲线（可选叠加）
  const buildFitLine = (t0Sec: number, aMs2: number): string => {
    const pts: { x: number; y: number }[] = [];
    const samples = 40;
    for (let i = 0; i <= samples; i++) {
      const v = (maxSpeed * i) / samples;
      const d = predictFittedDistanceM(v, t0Sec, aMs2);
      if (d <= maxDist) {
        pts.push({ x: sx(v), y: sy(d) });
      }
    }
    return buildPolyline(pts);
  };

  const specALine =
    overlaySpecOnMainChart && fitA.valid
      ? buildFitLine(fitA.t0Sec, fitA.aSteadyMs2)
      : '';
  const specBLine =
    overlaySpecOnMainChart && enableGroupB && fitB?.valid
      ? buildFitLine(fitB.t0Sec, fitB.aSteadyMs2)
      : '';

  const specAColor = isDarkMode ? '#CBD5E1' : '#0F172A';
  const specBColor = isDarkMode ? '#FB7185' : '#DC2626';

  // AEB 三段堆叠面积（系统延迟 + 建压爬坡 + 稳态减速）
  const validAebCurve = curve.filter((p) => p.aebStopM !== null);
  const buildArea = (
    topFn: (p: (typeof validAebCurve)[number]) => number,
    botFn: (p: (typeof validAebCurve)[number]) => number,
  ): string => {
    if (validAebCurve.length < 2) return '';
    const upper = validAebCurve.map((p) => `${sx(p.speedKmh).toFixed(1)},${sy(topFn(p)).toFixed(1)}`);
    const lower = [...validAebCurve]
      .reverse()
      .map((p) => `${sx(p.speedKmh).toFixed(1)},${sy(botFn(p)).toFixed(1)}`);
    return [...upper, ...lower].join(' ');
  };

  const areaSys = buildArea((p) => p.aebSysM, () => 0);
  const areaRise = buildArea((p) => p.aebSysM + p.aebRiseM, (p) => p.aebSysM);
  const areaFull = buildArea(
    (p) => p.aebSysM + p.aebRiseM + p.aebFullM,
    (p) => p.aebSysM + p.aebRiseM,
  );

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => r * maxSpeed);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => r * maxDist);

  // 轴荷分布百分比（用于图 B 直观对比）
  const totalFz = Math.max(1, aeb.frontAxleLoadN + aeb.rearAxleLoadN);
  const frontPct = (aeb.frontAxleLoadN / totalFz) * 100;
  const rearPct = (aeb.rearAxleLoadN / totalFz) * 100;

  return (
    <div className="flex flex-col gap-3">
      {/* 图 A：常规 / AEB / MRM 停车距离曲线 + 三段分解 + 等减速度法规线 + 感知距离红线 */}
      <div className="rounded-lg border border-default surface-container p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-body font-medium text-1">
              L4 全链路停车距离曲线与 AEB 三段运动学分解
            </div>
            <label className="inline-flex items-center gap-1.5 text-caption text-2 cursor-pointer">
              <Switch size="small" checked={showIsoRefs} onChange={setShowIsoRefs} />
              <span>等减速度参考线 (0.40g–0.90g)</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-caption text-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5" style={{ backgroundColor: palette.normalBrake }} />
              常规 ({normal.actualNetDecelMs2.toFixed(2)} m/s²)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5" style={{ backgroundColor: palette.mrmBrake }} />
              MRM ({mrm.actualNetDecelMs2.toFixed(2)} m/s²)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5" style={{ backgroundColor: palette.aebBrake }} />
              AEB ({aeb.actualNetDecelMs2.toFixed(2)} m/s²)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0.5 border-t border-dashed"
                style={{ borderColor: palette.senseRangeLine }}
              />
              感知距离 {brakingEnv.senseRangeM}m (AEB v_safe {analysis.vSafeByMode.aeb.toFixed(1)} km/h)
            </span>
          </div>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="L4 全链路停车距离曲线"
        >
          <rect x={0} y={0} width={W} height={H} rx={6} fill={palette.bg} />
          <rect x={pad.left} y={pad.top} width={plotW} height={plotH} fill={palette.plotBg} />

          {yTicks.map((d) => (
            <g key={`yd-${d}`}>
              <line
                x1={pad.left}
                y1={sy(d)}
                x2={W - pad.right}
                y2={sy(d)}
                stroke={palette.grid}
                strokeWidth={1}
              />
              <text
                x={pad.left - 8}
                y={sy(d) + 4}
                textAnchor="end"
                fontSize={11}
                fill={palette.textMuted}
              >
                {d.toFixed(0)}m
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <g key={`xv-${v}`}>
              <line
                x1={sx(v)}
                y1={pad.top}
                x2={sx(v)}
                y2={H - pad.bottom}
                stroke={palette.grid}
                strokeWidth={1}
              />
              <text
                x={sx(v)}
                y={H - pad.bottom + 16}
                textAnchor="middle"
                fontSize={11}
                fill={palette.textMuted}
              >
                {v.toFixed(0)}
              </text>
            </g>
          ))}

          {/* 等减速度背景抛物线（0.40g / 0.65g ECE R13-H / 0.80g / 0.90g） */}
          {isoCurves.map(({ ref, points, labelPos }) => (
            <g key={`iso-${ref.g}`}>
              {points && (
                <polyline
                  fill="none"
                  stroke={ref.isRegulatory ? palette.warnLine : palette.axis}
                  strokeWidth={ref.isRegulatory ? 1.3 : 1}
                  strokeDasharray={ref.isRegulatory ? '6 3' : '3 3'}
                  opacity={ref.isRegulatory ? 0.85 : 0.45}
                  points={points}
                />
              )}
              {labelPos && (
                <text
                  x={Math.min(W - 4, labelPos.x + 4)}
                  y={Math.max(pad.top + 10, labelPos.y + 3)}
                  textAnchor={labelPos.x > W - pad.right - 6 ? 'start' : 'middle'}
                  fontSize={11}
                  fill={ref.isRegulatory ? palette.warnLine : palette.textMuted}
                  opacity={ref.isRegulatory ? 0.95 : 0.8}
                >
                  {ref.isRegulatory ? '0.65g法规' : ref.label}
                </text>
              )}
            </g>
          ))}

          {/* AEB 三段堆叠面积 */}
          {areaSys && <polygon points={areaSys} fill={palette.stageSysFill} opacity={0.18} />}
          {areaRise && <polygon points={areaRise} fill={palette.stageRiseFill} opacity={0.18} />}
          {areaFull && <polygon points={areaFull} fill={palette.stageFullFill} opacity={0.14} />}

          {/* 感知距离红线 */}
          {brakingEnv.senseRangeM <= maxDist && (
            <line
              x1={pad.left}
              y1={sy(brakingEnv.senseRangeM)}
              x2={W - pad.right}
              y2={sy(brakingEnv.senseRangeM)}
              stroke={palette.senseRangeLine}
              strokeWidth={1.4}
              strokeDasharray="5 4"
            />
          )}

          {/* 三档制动曲线 */}
          {normalPts && (
            <polyline fill="none" stroke={palette.normalBrake} strokeWidth={1.8} points={normalPts} />
          )}
          {mrmPts && (
            <polyline fill="none" stroke={palette.mrmBrake} strokeWidth={1.8} points={mrmPts} />
          )}
          {aebPts && (
            <polyline fill="none" stroke={palette.aebBrake} strokeWidth={2.4} points={aebPts} />
          )}

          {/* 规格/实测点叠加与拟合曲线 */}
          {overlaySpecOnMainChart && (
            <g>
              {specALine && (
                <polyline
                  fill="none"
                  stroke={specAColor}
                  strokeWidth={1.6}
                  strokeDasharray="2 3"
                  points={specALine}
                />
              )}
              {fitA.points
                .filter((p) => p.speedKmh <= maxSpeed && p.distanceM <= maxDist)
                .map((p) => (
                  <circle
                    key={`spec-a-${p.id}`}
                    cx={sx(p.speedKmh)}
                    cy={sy(p.distanceM)}
                    r={4}
                    fill={specAColor}
                    stroke={palette.plotBg}
                    strokeWidth={1.2}
                  />
                ))}

              {enableGroupB && specBLine && (
                <polyline
                  fill="none"
                  stroke={specBColor}
                  strokeWidth={1.6}
                  strokeDasharray="2 3"
                  points={specBLine}
                />
              )}
              {enableGroupB &&
                fitB?.points
                  .filter((p) => p.speedKmh <= maxSpeed && p.distanceM <= maxDist)
                  .map((p) => (
                    <rect
                      key={`spec-b-${p.id}`}
                      x={sx(p.speedKmh) - 3.5}
                      y={sy(p.distanceM) - 3.5}
                      width={7}
                      height={7}
                      fill={specBColor}
                      stroke={palette.plotBg}
                      strokeWidth={1.2}
                    />
                  ))}
            </g>
          )}

          <text
            x={pad.left + plotW / 2}
            y={H - 6}
            textAnchor="middle"
            fontSize={11}
            fill={palette.textMuted}
          >
            制动初速 v₀ (km/h)（填充区为 AEB 延迟段 / 建压段 / 稳态段三段距离分解）
          </text>
        </svg>
      </div>

      {/* 图 B：AEB 制动轴荷前移、后轴防翘尾/防抱死诊断与电/机械热能分解 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-body font-medium text-1">AEB 制动轴荷前移与防抱死诊断</span>
            <StatusDot
              tone={
                aeb.status === 'runaway' || aeb.stoppieWarning || aeb.rearLockupFirst
                  ? 'danger'
                  : 'success'
              }
            >
              {aeb.status === 'runaway'
                ? '下坡失控'
                : aeb.stoppieWarning
                  ? '翘尾告警 (<5%)'
                  : aeb.rearLockupFirst
                    ? '后轴先抱死风险'
                    : '轴荷稳定'}
            </StatusDot>
          </div>

          <div className="w-full h-4 rounded overflow-hidden flex border border-default">
            <div
              className="h-full transition-all"
              style={{ width: `${frontPct.toFixed(1)}%`, backgroundColor: palette.peakLine }}
              title={`前轴荷 ${frontPct.toFixed(1)}%`}
            />
            <div
              className="h-full transition-all"
              style={{
                width: `${rearPct.toFixed(1)}%`,
                backgroundColor: rearPct < 5 ? palette.dangerLine : palette.ratedLine,
              }}
              title={`后轴荷 ${rearPct.toFixed(1)}%`}
            />
          </div>

          <div className="grid grid-cols-2 gap-2 text-caption text-2 tabular-nums">
            <div>前轴动态荷载：{(aeb.frontAxleLoadN / 1000).toFixed(2)} kN ({frontPct.toFixed(1)}%)</div>
            <div>后轴动态荷载：{(aeb.rearAxleLoadN / 1000).toFixed(2)} kN ({rearPct.toFixed(1)}%)</div>
            <div>理想前轴分配 β_ideal：{(aeb.idealFrontRatio * 100).toFixed(1)}%</div>
            <div>
              当前模式：
              {brakingEnv.brakeAllocationMode === 'ideal_ebd'
                ? '理想 EBD'
                : `固定比 β_f=${(brakingEnv.frontBrakeRatio * 100).toFixed(0)}%`}
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-body font-medium text-1">机械制动硬件需求与单次热能核算</span>
            <span className="text-caption text-3">
              {brakingEnv.brakeEnergyMode === 'mechanical_only' ? '纯机械安全底线' : '电机制动混合'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-caption text-2 tabular-nums">
            <div>前轴需求制动力矩：<strong className="text-1">{aeb.frontBrakeTorqueNm.toFixed(0)} N·m</strong></div>
            <div>后轴需求制动力矩：<strong className="text-1">{aeb.rearBrakeTorqueNm.toFixed(0)} N·m</strong></div>
            <div>单次峰值制动功率：<strong className="text-1">{aeb.peakBrakePowerKw.toFixed(1)} kW</strong></div>
            <div>机械摩擦热能：<strong className="text-1">{aeb.totalFrictionHeatKj.toFixed(1)} kJ</strong></div>
            <div>电制动回馈能量：<strong className="text-1">{aeb.regenEnergyKj.toFixed(1)} kJ</strong></div>
            <div>回馈能量占比：<strong className="text-1">{aeb.regenSharePct.toFixed(1)}%</strong></div>
          </div>
        </div>
      </div>

      {/* 图 C：典型初速验收速查表 + 规格/实测点反推与 A/B 对照 */}
      {physics && analysis.massState && (
        <BrakingAuditPanel
          physics={physics}
          brakingEnv={brakingEnv}
          massState={analysis.massState}
          isDarkMode={isDarkMode}
          specGroupA={specGroupA}
          specGroupB={specGroupB}
          enableGroupB={enableGroupB}
          overlaySpecOnMainChart={overlaySpecOnMainChart}
          fitA={fitA}
          fitB={fitB}
          onChangeSpecGroupA={setSpecGroupA}
          onChangeSpecGroupB={setSpecGroupB}
          onToggleGroupB={setEnableGroupB}
          onToggleOverlaySpec={setOverlaySpecOnMainChart}
          onApplyFittedAeb={onApplyFittedAeb}
        />
      )}
    </div>
  );
};

export default BrakingAnalysisChart;
