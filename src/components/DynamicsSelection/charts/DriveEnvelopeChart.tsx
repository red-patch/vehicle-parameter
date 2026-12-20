import React from 'react';
import { Empty } from 'antd';
import { getDynamicsChartPalette } from './chartTheme';
import type { LongitudinalEnvelopeResult } from '../types';

export interface DriveEnvelopeChartProps {
  primary: LongitudinalEnvelopeResult;
  emptyEnvelope?: LongitudinalEnvelopeResult | null;
  fullEnvelope?: LongitudinalEnvelopeResult | null;
  showDualEnvelope: boolean;
  isDarkMode: boolean;
}

function buildPolyline(
  points: { x: number; y: number }[],
): string {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

const DriveEnvelopeChart: React.FC<DriveEnvelopeChartProps> = ({
  primary,
  emptyEnvelope,
  fullEnvelope,
  showDualEnvelope,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);

  if (!primary.valid || primary.peakCurve.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-6">
        <Empty description={primary.errors[0]?.message ?? '当前参数存在物理不变量越界，无法绘制外特性包络'} />
      </div>
    );
  }

  // 主图：车速 vs 爬坡度 (%)（峰值实线 + 额定虚线 + 空/满载双包络虚线）
  const W = 760;
  const H1 = 290;
  const pad = { top: 26, right: 56, bottom: 38, left: 54 };
  const plotW = W - pad.left - pad.right;
  const plotH1 = H1 - pad.top - pad.bottom;

  const maxSpeed = Math.max(
    primary.vMaxRpmKmh,
    ...primary.peakCurve.map((p) => p.speedKmh),
    20,
  );
  const allGrades = [
    ...primary.peakCurve.map((p) => p.gradePct),
    ...primary.ratedCurve.map((p) => p.gradePct),
    ...(showDualEnvelope && emptyEnvelope?.valid
      ? emptyEnvelope.peakCurve.map((p) => p.gradePct)
      : []),
    ...(showDualEnvelope && fullEnvelope?.valid
      ? fullEnvelope.peakCurve.map((p) => p.gradePct)
      : []),
    25,
  ];
  const maxGrade = Math.min(100, Math.ceil(Math.max(...allGrades) / 5) * 5 + 5);

  const sx1 = (v: number) => pad.left + (Math.min(v, maxSpeed) / maxSpeed) * plotW;
  const sy1 = (g: number) => pad.top + plotH1 - (Math.min(Math.max(g, 0), maxGrade) / maxGrade) * plotH1;

  const peakPts = buildPolyline(
    primary.peakCurve.map((p) => ({ x: sx1(p.speedKmh), y: sy1(p.gradePct) })),
  );
  const ratedPts = buildPolyline(
    primary.ratedCurve.map((p) => ({ x: sx1(p.speedKmh), y: sy1(p.gradePct) })),
  );
  const emptyPts =
    showDualEnvelope && emptyEnvelope?.valid
      ? buildPolyline(emptyEnvelope.peakCurve.map((p) => ({ x: sx1(p.speedKmh), y: sy1(p.gradePct) })))
      : '';
  const fullPts =
    showDualEnvelope && fullEnvelope?.valid
      ? buildPolyline(fullEnvelope.peakCurve.map((p) => ({ x: sx1(p.speedKmh), y: sy1(p.gradePct) })))
      : '';

  // 副图：平路瞬时加速度 a_x(v) 与累计加速时间 t(v)
  const H2 = 220;
  const plotH2 = H2 - pad.top - pad.bottom;
  const accelPtsData = primary.accelCurve;
  const maxAccel = Math.max(
    1.5,
    Math.ceil(Math.max(...accelPtsData.map((p) => Math.max(0, p.accelMs2))) * 2) / 2 + 0.5,
  );
  const validTimes = accelPtsData
    .map((p) => p.timeSec)
    .filter((t): t is number => t !== null && Number.isFinite(t));
  const maxTime = Math.max(5, Math.ceil((Math.max(...validTimes, 5) + 1) / 5) * 5);

  const sx2 = (v: number) => pad.left + (Math.min(v, maxSpeed) / maxSpeed) * plotW;
  const syAccel = (a: number) =>
    pad.top + plotH2 - (Math.min(Math.max(a, 0), maxAccel) / maxAccel) * plotH2;
  const syTime = (t: number) =>
    pad.top + plotH2 - (Math.min(Math.max(t, 0), maxTime) / maxTime) * plotH2;

  const accelLinePts = buildPolyline(
    accelPtsData
      .filter((p) => p.speedKmh <= maxSpeed + 1e-6)
      .map((p) => ({ x: sx2(p.speedKmh), y: syAccel(p.accelMs2) })),
  );
  const timeLinePts = buildPolyline(
    accelPtsData
      .filter((p) => p.timeSec !== null && p.speedKmh <= maxSpeed + 1e-6)
      .map((p) => ({ x: sx2(p.speedKmh), y: syTime(p.timeSec!) })),
  );

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => r * maxSpeed);
  const y1Ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => r * maxGrade);
  const y2Ticks = [0, 0.5, 1].map((r) => r * maxAccel);
  const y2RightTicks = [0, 0.5, 1].map((r) => r * maxTime);

  return (
    <div className="flex flex-col gap-3">
      {/* 图 1：爬坡外特性包络 */}
      <div className="rounded-lg border border-default surface-container p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="text-body font-medium text-1">
            驱动-爬坡外特性包络（峰值 / 额定 / 附着极限）
          </div>
          <div className="flex flex-wrap items-center gap-3 text-caption text-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5" style={{ backgroundColor: palette.peakLine }} />
              峰值爬坡
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0.5 border-t border-dashed"
                style={{ borderColor: palette.ratedLine }}
              />
              持续额定
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-0.5 border-t border-dotted"
                style={{ borderColor: palette.adhesionLine }}
              />
              低速附着极限 ({primary.lowSpeedAdhesionGradePct.toFixed(1)}%)
            </span>
            {showDualEnvelope && (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-3 h-0.5 border-t border-dashed"
                    style={{ borderColor: palette.dualEmptyLine }}
                  />
                  空载包络
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-3 h-0.5 border-t border-dashed"
                    style={{ borderColor: palette.dualFullLine }}
                  />
                  满载包络
                </span>
              </>
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H1}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="驱动-爬坡外特性包络图"
        >
          <rect x={0} y={0} width={W} height={H1} rx={6} fill={palette.bg} />
          <rect x={pad.left} y={pad.top} width={plotW} height={plotH1} fill={palette.plotBg} />

          {/* 网格线 */}
          {y1Ticks.map((g) => (
            <g key={`y1-${g}`}>
              <line
                x1={pad.left}
                y1={sy1(g)}
                x2={W - pad.right}
                y2={sy1(g)}
                stroke={palette.grid}
                strokeWidth={1}
              />
              <text
                x={pad.left - 8}
                y={sy1(g) + 4}
                textAnchor="end"
                fontSize={11}
                fill={palette.textMuted}
              >
                {g.toFixed(0)}%
              </text>
            </g>
          ))}
          {xTicks.map((v) => (
            <g key={`x1-${v}`}>
              <line
                x1={sx1(v)}
                y1={pad.top}
                x2={sx1(v)}
                y2={H1 - pad.bottom}
                stroke={palette.grid}
                strokeWidth={1}
              />
              <text
                x={sx1(v)}
                y={H1 - pad.bottom + 16}
                textAnchor="middle"
                fontSize={11}
                fill={palette.textMuted}
              >
                {v.toFixed(0)}
              </text>
            </g>
          ))}

          {/* 低速附着极限水平参考线 */}
          {primary.lowSpeedAdhesionGradePct <= maxGrade && (
            <line
              x1={pad.left}
              y1={sy1(primary.lowSpeedAdhesionGradePct)}
              x2={W - pad.right}
              y2={sy1(primary.lowSpeedAdhesionGradePct)}
              stroke={palette.adhesionLine}
              strokeWidth={1.25}
              strokeDasharray="3 3"
            />
          )}

          {/* 基速 v_base 与最高转速限速 v_nmax 竖向标线 */}
          {primary.vBasePeakKmh > 0 && primary.vBasePeakKmh <= maxSpeed && (
            <g>
              <line
                x1={sx1(primary.vBasePeakKmh)}
                y1={pad.top}
                x2={sx1(primary.vBasePeakKmh)}
                y2={H1 - pad.bottom}
                stroke={palette.resistLine}
                strokeWidth={1}
                strokeDasharray="4 4"
              />
              <text
                x={sx1(primary.vBasePeakKmh) + 4}
                y={pad.top + 13}
                fontSize={10}
                fill={palette.resistLine}
              >
                v_base {primary.vBasePeakKmh.toFixed(1)}
              </text>
            </g>
          )}

          {/* 双包络虚线 */}
          {emptyPts && (
            <polyline
              fill="none"
              stroke={palette.dualEmptyLine}
              strokeWidth={1.5}
              strokeDasharray="5 3"
              opacity={0.75}
              points={emptyPts}
            />
          )}
          {fullPts && (
            <polyline
              fill="none"
              stroke={palette.dualFullLine}
              strokeWidth={1.5}
              strokeDasharray="5 3"
              opacity={0.75}
              points={fullPts}
            />
          )}

          {/* 额定与峰值主曲线 */}
          <polyline
            fill="none"
            stroke={palette.ratedLine}
            strokeWidth={2}
            strokeDasharray="6 4"
            points={ratedPts}
          />
          <polyline
            fill="none"
            stroke={palette.peakLine}
            strokeWidth={2.5}
            points={peakPts}
          />

          {/* 坐标轴标签 */}
          <text
            x={pad.left + plotW / 2}
            y={H1 - 6}
            textAnchor="middle"
            fontSize={11}
            fill={palette.textMuted}
          >
            车速 v (km/h) ｜ 最高转速限速 {primary.vMaxRpmKmh.toFixed(1)} km/h
          </text>
          <text
            x={14}
            y={pad.top + plotH1 / 2}
            textAnchor="middle"
            fontSize={11}
            fill={palette.textMuted}
            transform={`rotate(-90 14 ${pad.top + plotH1 / 2})`}
          >
            最大爬坡度 (%)
          </text>
        </svg>
      </div>

      {/* 图 2：平路加速度 a_x(v) 与累计加速时间 t(v) */}
      <div className="rounded-lg border border-default surface-container p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="text-body font-medium text-1">
            平路加速外特性（动态轴荷耦合 $a_x(v)$ 与累计加速时间）
          </div>
          <div className="flex items-center gap-3 text-caption text-3 tabular-nums">
            <span>
              0–30 km/h: <strong className="text-1">{primary.accel30.reachable ? `${primary.accel30.timeSec?.toFixed(2)}s` : '不可达'}</strong>
            </span>
            <span>
              0–50 km/h: <strong className="text-1">{primary.accel50.reachable ? `${primary.accel50.timeSec?.toFixed(2)}s` : '不可达'}</strong>
            </span>
            <span>
              0–80 km/h: <strong className="text-1">{primary.accel80.reachable ? `${primary.accel80.timeSec?.toFixed(2)}s` : '不可达'}</strong>
            </span>
          </div>
        </div>

        <svg
          viewBox={`0 0 ${W} ${H2}`}
          className="w-full h-auto block select-none"
          role="img"
          aria-label="平路加速度与时间曲线"
        >
          <rect x={0} y={0} width={W} height={H2} rx={6} fill={palette.bg} />
          <rect x={pad.left} y={pad.top} width={plotW} height={plotH2} fill={palette.plotBg} />

          {y2Ticks.map((a) => (
            <g key={`y2l-${a}`}>
              <line
                x1={pad.left}
                y1={syAccel(a)}
                x2={W - pad.right}
                y2={syAccel(a)}
                stroke={palette.grid}
                strokeWidth={1}
              />
              <text
                x={pad.left - 8}
                y={syAccel(a) + 4}
                textAnchor="end"
                fontSize={11}
                fill={palette.accelLine}
              >
                {a.toFixed(1)}
              </text>
            </g>
          ))}
          {y2RightTicks.map((t) => (
            <text
              key={`y2r-${t}`}
              x={W - pad.right + 8}
              y={syTime(t) + 4}
              textAnchor="start"
              fontSize={11}
              fill={palette.timeLine}
            >
              {t.toFixed(0)}s
            </text>
          ))}
          {xTicks.map((v) => (
            <text
              key={`x2-${v}`}
              x={sx2(v)}
              y={H2 - pad.bottom + 16}
              textAnchor="middle"
              fontSize={11}
              fill={palette.textMuted}
            >
              {v.toFixed(0)}
            </text>
          ))}

          {accelLinePts && (
            <polyline
              fill="none"
              stroke={palette.accelLine}
              strokeWidth={2.2}
              points={accelLinePts}
            />
          )}
          {timeLinePts && (
            <polyline
              fill="none"
              stroke={palette.timeLine}
              strokeWidth={2}
              strokeDasharray="5 3"
              points={timeLinePts}
            />
          )}

          <text
            x={pad.left + plotW / 2}
            y={H2 - 6}
            textAnchor="middle"
            fontSize={11}
            fill={palette.textMuted}
          >
            车速 v (km/h)（左轴：加速度 m/s²；右轴：累计加速时间 s）
          </text>
        </svg>
      </div>
    </div>
  );
};

export default DriveEnvelopeChart;
