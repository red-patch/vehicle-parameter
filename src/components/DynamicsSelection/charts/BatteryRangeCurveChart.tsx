import React, { useState } from 'react';
import { Segmented } from 'antd';
import { getDynamicsChartPalette } from './chartTheme';
import {
  renderBatteryRangeCurveSvgString,
  type CurveYAxisMode,
} from './batteryChartSvg';
import type { BatteryRangeCurvePoint, ReverseSizingResult } from '../types';

export interface BatteryRangeCurveChartProps {
  curve: BatteryRangeCurvePoint[];
  emptyCurve?: BatteryRangeCurvePoint[] | null;
  fullCurve?: BatteryRangeCurvePoint[] | null;
  showDualEnvelope?: boolean;
  candidatePacksKwh: number[];
  selectedPackKwh: number;
  reverse: ReverseSizingResult;
  targetRangeKm: number;
  targetHours: number;
  useRangeTarget: boolean;
  useHoursTarget: boolean;
  scenarioName: string;
  isDarkMode: boolean;
}

const BatteryRangeCurveChart: React.FC<BatteryRangeCurveChartProps> = ({
  curve,
  emptyCurve,
  fullCurve,
  showDualEnvelope,
  candidatePacksKwh,
  selectedPackKwh,
  reverse,
  targetRangeKm,
  targetHours,
  useRangeTarget,
  useHoursTarget,
  scenarioName,
  isDarkMode,
}) => {
  const [yMode, setYMode] = useState<CurveYAxisMode>('range');
  const palette = getDynamicsChartPalette(isDarkMode);

  const svgMarkup = renderBatteryRangeCurveSvgString({
    curve,
    emptyCurve,
    fullCurve,
    showDualEnvelope,
    candidatePacksKwh,
    selectedPackKwh,
    reverse,
    targetRangeKm,
    targetHours,
    useRangeTarget,
    useHoursTarget,
    scenarioName,
    yMode,
    palette,
    hideTitle: true,
  });

  return (
    <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-body font-medium text-1">
            ③ 电量–{yMode === 'range' ? '续航里程' : '作业时长'}关系曲线
          </span>
          <span className="text-caption text-3 truncate">{scenarioName}</span>
        </div>
        <Segmented
          size="small"
          value={yMode}
          options={[
            { label: '续航里程 (km)', value: 'range' },
            { label: '连续作业时长 (h)', value: 'hours' },
          ]}
          onChange={(v) => setYMode(v as CurveYAxisMode)}
        />
      </div>

      <div
        className="w-full overflow-hidden rounded-md"
        dangerouslySetInnerHTML={{ __html: svgMarkup }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-default/60 text-caption text-3">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0.5" style={{ backgroundColor: palette.peakLine }} />
            耦合电池自重
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block w-4 h-0.5 border-t border-dashed"
              style={{ borderColor: palette.axis }}
            />
            不耦合参考线
          </span>
          {showDualEnvelope && (
            <>
              <span className="flex items-center gap-1.5">
                <span
                  className="inline-block w-4 h-0.5 border-t border-dashed"
                  style={{ borderColor: palette.dualEmptyLine }}
                />
                空载包络
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="inline-block w-4 h-0.5 border-t border-dashed"
                  style={{ borderColor: palette.dualFullLine }}
                />
                满载包络
              </span>
            </>
          )}
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full"
              style={{ backgroundColor: palette.ratedLine }}
            />
            推荐标准包
          </span>
        </div>
        <span className="text-3">虚实线落差体现电池增重边际效应</span>
      </div>
    </div>
  );
};

export default BatteryRangeCurveChart;
