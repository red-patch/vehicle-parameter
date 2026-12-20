import React from 'react';
import { getDynamicsChartPalette } from './chartTheme';
import { buildEnergyBreakdownItems, computeEnergyBreakdownLayout } from './batteryChartSvg';
import type { ForwardRangeResult } from '../types';

export interface EnergyBreakdownChartProps {
  forward: ForwardRangeResult;
  scenarioName: string;
  packKwh: number;
  isDarkMode: boolean;
}

const EnergyBreakdownChart: React.FC<EnergyBreakdownChartProps> = ({
  forward,
  scenarioName,
  packKwh,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);
  const items = buildEnergyBreakdownItems(forward, palette);

  if (!forward.valid) {
    return (
      <div className="rounded-lg border border-default surface-container p-4 text-caption text-3">
        当前工况参数存在校验异常，修正后展示六维严格守恒能耗拆解。
      </div>
    );
  }

  const width = 680;
  const height = 68;
  const padL = 8;
  const padR = 8;
  const barY = 14;
  const barH = 28;
  const plotW = width - padL - padR;
  const { zeroX, negAbsSum, negRects, posRects } = computeEnergyBreakdownLayout(items, padL, plotW);

  const calcShare = (kw: number) =>
    Math.abs(forward.avgTotalPowerKw) > 1e-6 ? (kw / forward.avgTotalPowerKw) * 100 : 0;

  return (
    <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-body font-medium text-1">① 六维能耗构成拆解</span>
          <span className="text-caption text-3 truncate">
            {scenarioName} · {packKwh} kWh
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-caption text-3 tabular-nums">
          <span>
            净平均功率 <span className="text-1 font-semibold">{forward.avgTotalPowerKw.toFixed(2)} kW</span>
          </span>
          <span>·</span>
          <span>
            附件占比 <span className="text-1 font-medium">{forward.accessorySharePct.toFixed(1)}%</span>
          </span>
          {forward.breakdown.mechBrakeDissipationKw > 1e-4 && (
            <>
              <span>·</span>
              <span>
                机械制动耗散 <span className="text-2">{forward.breakdown.mechBrakeDissipationKw.toFixed(2)} kW</span>
              </span>
            </>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block rounded-md"
        style={{ background: palette.bg }}
      >
        <rect
          x={padL}
          y={barY}
          width={plotW}
          height={barH}
          rx={4}
          fill={palette.plotBg}
          stroke={palette.grid}
        />
        {[...negRects, ...posRects].map((r) => {
          const share = calcShare(r.kw);
          const showLabel = r.w >= 46;
          return (
            <g key={r.key}>
              <rect
                x={r.x}
                y={barY}
                width={Math.max(1.5, r.w)}
                height={barH}
                rx={3}
                fill={r.color}
              >
                <title>{`${r.label}: ${r.kw.toFixed(2)} kW (${share.toFixed(1)}%)`}</title>
              </rect>
              {showLabel && (
                <text
                  x={r.x + r.w / 2}
                  y={barY + barH / 2 + 4}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="#FFFFFF"
                  style={{ pointerEvents: 'none' }}
                >
                  {Math.abs(share).toFixed(0)}%
                </text>
              )}
            </g>
          );
        })}
        {negAbsSum > 1e-6 && (
          <line
            x1={zeroX}
            y1={barY - 5}
            x2={zeroX}
            y2={barY + barH + 5}
            stroke={palette.axis}
            strokeWidth={1.5}
            strokeDasharray="3,2"
          />
        )}
        <text x={padL} y={barY + barH + 18} fontSize={11} fill={palette.textMuted}>
          严格能量守恒：Σ(6 项) = {forward.breakdown.totalKw.toFixed(3)} kW
          {negAbsSum > 1e-6 ? '（虚线左侧为净再生回馈抵扣）' : ''}
        </text>
      </svg>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-caption">
        {items.map((it) => {
          const share = calcShare(it.kw);
          return (
            <div
              key={it.key}
              className="rounded-md surface-inset px-2.5 py-1.5 flex items-center justify-between gap-2 min-w-0"
            >
              <span className="flex items-center gap-1.5 text-2 truncate min-w-0">
                <span
                  className="inline-block w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: it.color }}
                />
                <span className="truncate">{it.label}</span>
              </span>
              <span className="text-1 font-medium tabular-nums shrink-0">
                {it.kw.toFixed(2)}
                <span className="text-3 font-normal ml-1">({share.toFixed(1)}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default EnergyBreakdownChart;
