import React from 'react';
import { Button, Select } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { getDynamicsChartPalette } from './chartTheme';
import { SENSITIVITY_PRESETS } from '../engine/sensitivityGrid';
import type {
  BenchmarkVehicle,
  SensitivityAxisKey,
  SensitivityCellStatus,
  SensitivityGridResult,
  SensitivityPresetId,
} from '../types';

export interface FeasibleRegionChartProps {
  grid: SensitivityGridResult;
  currentX: number;
  currentY: number;
  activePreset: SensitivityPresetId | null;
  xAxisKey: SensitivityAxisKey;
  yAxisKey: SensitivityAxisKey;
  onSelectPreset: (presetId: SensitivityPresetId) => void;
  onChangeAxes: (xKey: SensitivityAxisKey, yKey: SensitivityAxisKey) => void;
  benchmarks: BenchmarkVehicle[];
  getBenchmarkAxisValue: (vehicle: BenchmarkVehicle, key: SensitivityAxisKey) => number;
  onOpenImportBenchmarks: () => void;
  isDarkMode: boolean;
}

const AXIS_OPTIONS: { value: SensitivityAxisKey; label: string }[] = [
  { value: 'totalMassKg', label: '当前工况总质量 (kg)' },
  { value: 'motorPeakTorqueNm', label: '电机峰值扭矩 (N·m)' },
  { value: 'motorPeakPowerKw', label: '电机峰值功率 (kW)' },
  { value: 'gearRatio', label: '主减速比' },
  { value: 'motorMaxRpm', label: '电机最高转速 (rpm)' },
  { value: 'brakeAebDecelMs2', label: 'AEB 减速度 (m/s²)' },
];

const FeasibleRegionChart: React.FC<FeasibleRegionChartProps> = ({
  grid,
  currentX,
  currentY,
  activePreset,
  xAxisKey,
  yAxisKey,
  onSelectPreset,
  onChangeAxes,
  benchmarks,
  getBenchmarkAxisValue,
  onOpenImportBenchmarks,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);

  const W = 760;
  const H = 400;
  const pad = { top: 24, right: 32, bottom: 44, left: 66 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const n = grid.resolution;
  const cellW = plotW / n;
  const cellH = plotH / n;

  const xSpan = Math.max(1e-9, grid.xAxis.max - grid.xAxis.min);
  const ySpan = Math.max(1e-9, grid.yAxis.max - grid.yAxis.min);

  const sx = (val: number) => pad.left + ((val - grid.xAxis.min) / xSpan) * plotW;
  const sy = (val: number) => pad.top + plotH - ((val - grid.yAxis.min) / ySpan) * plotH;

  const fillForStatus = (status: SensitivityCellStatus): string => {
    switch (status) {
      case 'ok':
        return palette.okFill;
      case 'grade':
        return palette.gradeFailFill;
      case 'vmax':
        return palette.vmaxFailFill;
      case 'brake':
        return palette.brakeFailFill;
      case 'adhesion':
        return palette.adhesionFailFill;
      case 'invalid':
        return palette.invalidFill;
    }
  };

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => grid.xAxis.min + r * xSpan);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => grid.yAxis.min + r * ySpan);

  const starX = sx(currentX);
  const starY = sy(currentY);
  const starInBounds =
    starX >= pad.left && starX <= W - pad.right && starY >= pad.top && starY <= H - pad.bottom;

  return (
    <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-3">
      {/* 顶部切片预设与自由选轴控制条 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.values(SENSITIVITY_PRESETS)).map((preset) => (
            <Button
              key={preset.id}
              size="small"
              type={activePreset === preset.id ? 'primary' : 'default'}
              onClick={() => onSelectPreset(preset.id)}
            >
              {preset.name}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-caption">
          <span className="text-3">X 轴</span>
          <Select
            size="small"
            value={xAxisKey}
            options={AXIS_OPTIONS}
            style={{ width: 160 }}
            onChange={(nextX) => onChangeAxes(nextX, yAxisKey)}
          />
          <span className="text-3">Y 轴</span>
          <Select
            size="small"
            value={yAxisKey}
            options={AXIS_OPTIONS}
            style={{ width: 160 }}
            onChange={(nextY) => onChangeAxes(xAxisKey, nextY)}
          />
        </div>
      </div>

      {/* 图例与可行域占比 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-sm border border-default" style={{ backgroundColor: palette.okFill }} />
            全域可行 ({(grid.feasibleRatio * 100).toFixed(1)}%)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-sm border border-default" style={{ backgroundColor: palette.gradeFailFill }} />
            爬坡不足
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-sm border border-default" style={{ backgroundColor: palette.vmaxFailFill }} />
            极速不足
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-sm border border-default" style={{ backgroundColor: palette.brakeFailFill }} />
            制动超距
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-3 rounded-sm border border-default" style={{ backgroundColor: palette.adhesionFailFill }} />
            附着打滑
          </span>
        </div>

        {benchmarks.length === 0 ? (
          <Button size="small" icon={<PlusOutlined />} onClick={onOpenImportBenchmarks}>
            引入资产库实车对标
          </Button>
        ) : (
          <span className="tabular-nums">
            已叠加 {benchmarks.length} 台实车散点 · {n}×{n} 耗时 {grid.computeTimeMs.toFixed(1)}ms
          </span>
        )}
      </div>

      {/* 50×50 SVG 热力网格 + 当前工作点标星 + 实车散点 */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label="二维可行域与敏感性分析图"
      >
        <rect x={0} y={0} width={W} height={H} rx={6} fill={palette.bg} />

        {/* 网格单元 */}
        {grid.cells.map((cell) => {
          const rx = pad.left + cell.xi * cellW;
          const ry = pad.top + (n - 1 - cell.yi) * cellH;
          return (
            <rect
              key={`${cell.xi}-${cell.yi}`}
              x={rx}
              y={ry}
              width={cellW + 0.4}
              height={cellH + 0.4}
              fill={fillForStatus(cell.status)}
            />
          );
        })}

        {/* 边框与坐标刻度 */}
        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="none"
          stroke={palette.axis}
          strokeWidth={1}
        />

        {xTicks.map((val, idx) => (
          <g key={`gx-${idx}`}>
            <line
              x1={sx(val)}
              y1={H - pad.bottom}
              x2={sx(val)}
              y2={H - pad.bottom + 5}
              stroke={palette.axis}
            />
            <text
              x={sx(val)}
              y={H - pad.bottom + 18}
              textAnchor="middle"
              fontSize={11}
              fill={palette.textMuted}
            >
              {val >= 100 ? val.toFixed(0) : val.toFixed(1)}
            </text>
          </g>
        ))}

        {yTicks.map((val, idx) => (
          <g key={`gy-${idx}`}>
            <line
              x1={pad.left - 5}
              y1={sy(val)}
              x2={pad.left}
              y2={sy(val)}
              stroke={palette.axis}
            />
            <text
              x={pad.left - 8}
              y={sy(val) + 4}
              textAnchor="end"
              fontSize={11}
              fill={palette.textMuted}
            >
              {val >= 100 ? val.toFixed(0) : val.toFixed(1)}
            </text>
          </g>
        ))}

        {/* 资产库实车对标散点 */}
        {benchmarks.map((vehicle) => {
          const bx = sx(getBenchmarkAxisValue(vehicle, xAxisKey));
          const by = sy(getBenchmarkAxisValue(vehicle, yAxisKey));
          if (bx < pad.left || bx > W - pad.right || by < pad.top || by > H - pad.bottom) {
            return null;
          }
          return (
            <g key={vehicle.id}>
              <circle
                cx={bx}
                cy={by}
                r={5}
                fill={palette.benchmarkDot}
                stroke={palette.starStroke}
                strokeWidth={1.5}
              />
              <text
                x={bx + 7}
                y={by + 3}
                fontSize={10}
                fontWeight={500}
                fill={palette.textPrimary}
              >
                {vehicle.displayName}
              </text>
            </g>
          );
        })}

        {/* 当前工作点标星（拖拽期间实时跟随） */}
        {starInBounds && (
          <g transform={`translate(${starX.toFixed(1)}, ${starY.toFixed(1)})`}>
            <polygon
              points="0,-8 2.4,-2.6 8,-2.2 3.6,1.6 4.9,7.2 0,4.2 -4.9,7.2 -3.6,1.6 -8,-2.2 -2.4,-2.6"
              fill={palette.starFill}
              stroke={palette.starStroke}
              strokeWidth={1.4}
            />
          </g>
        )}

        <text
          x={pad.left + plotW / 2}
          y={H - 8}
          textAnchor="middle"
          fontSize={11}
          fill={palette.textMuted}
        >
          {grid.xAxis.label} {grid.xAxis.unit ? `(${grid.xAxis.unit})` : ''}
        </text>
        <text
          x={16}
          y={pad.top + plotH / 2}
          textAnchor="middle"
          fontSize={11}
          fill={palette.textMuted}
          transform={`rotate(-90 16 ${pad.top + plotH / 2})`}
        >
          {grid.yAxis.label} {grid.yAxis.unit ? `(${grid.yAxis.unit})` : ''}
        </text>
      </svg>
    </div>
  );
};

export default FeasibleRegionChart;
