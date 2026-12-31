// 32px 高密度单行参数控件：6px 可点击数据状态圆点（绿实测/琥珀估算/灰未知）+ 字段名 + InputNumber + 可选细长滑块

import React from 'react';
import { InputNumber, Slider, Tooltip } from 'antd';
import { getFieldQuality, getFieldSource } from '../../utils/dockFit/kinematics';
import type { DataQuality, DockFitScenario } from '../../utils/dockFit/types';

const QUALITY_CYCLE: Record<DataQuality, DataQuality> = {
  estimated: 'measured',
  measured: 'unknown',
  unknown: 'estimated',
};

const QUALITY_DOT_COLOR: Record<DataQuality, string> = {
  measured: 'var(--success)',
  estimated: 'var(--warning)',
  unknown: 'var(--text-4)',
};

const QUALITY_LABEL: Record<DataQuality, string> = {
  measured: '实测',
  estimated: '估算',
  unknown: '未知',
};

export interface CompactParamRowProps {
  fieldKey: string;
  label: string;
  value: number | null;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  slider?: boolean;
  scenario: DockFitScenario;
  focused?: boolean;
  onFocus?: (key: string) => void;
  onValueChange: (val: number | null) => void;
  onQualityChange: (q: DataQuality) => void;
}

const CompactParamRow: React.FC<CompactParamRowProps> = ({
  fieldKey,
  label,
  value,
  unit = 'mm',
  step = 10,
  min = -5000,
  max = 8000,
  slider = false,
  scenario,
  focused = false,
  onFocus,
  onValueChange,
  onQualityChange,
}) => {
  const quality = getFieldQuality(scenario, fieldKey);
  const source = getFieldSource(scenario, fieldKey);
  const isUnknown = value === null || quality === 'unknown';
  const tip = `${QUALITY_LABEL[quality]}${source ? ` · ${source}` : ''}（点击圆点切换状态）`;

  return (
    <div
      className="dock-field px-1.5 py-0.5 rounded border transition-colors"
      style={{
        borderColor: focused ? 'var(--brand)' : 'transparent',
        background: focused ? 'var(--brand-weak)' : 'transparent',
      }}
      onClick={() => onFocus?.(fieldKey)}
      onMouseEnter={() => onFocus?.(fieldKey)}
    >
      <div className="flex items-center justify-between gap-1.5 h-7">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <Tooltip title={tip} mouseEnterDelay={0.2}>
            <button
              type="button"
              aria-label={`${label}数据状态：${QUALITY_LABEL[quality]}`}
              className="dock-field-quality w-3.5 h-3.5 flex items-center justify-center shrink-0 rounded-full hover:bg-surface-hover"
              onClick={(e) => {
                e.stopPropagation();
                onQualityChange(QUALITY_CYCLE[quality]);
              }}
            >
              <span
                className="inline-block w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: QUALITY_DOT_COLOR[quality] }}
              />
              <span className="hidden dock-quality-label">{QUALITY_LABEL[quality]}</span>
            </button>
          </Tooltip>
          <span
            className={`truncate ${isUnknown ? 'text-3' : 'text-1'}`}
            style={{ fontSize: 'var(--fs-caption)' }}
            title={label}
          >
            {label}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <InputNumber
            size="small"
            aria-label={label}
            value={value}
            step={step}
            min={min}
            max={max}
            placeholder="未知"
            style={{ width: 76 }}
            onFocus={() => onFocus?.(fieldKey)}
            onChange={(v) => onValueChange(typeof v === 'number' && Number.isFinite(v) ? v : null)}
          />
          <span
            className="text-3 font-mono w-6 text-right shrink-0"
            style={{ fontSize: 'var(--fs-micro)' }}
          >
            {unit}
          </span>
        </div>
      </div>

      {slider && typeof value === 'number' && Number.isFinite(value) && (
        <div className="pl-4 pr-7 -mt-0.5 pb-0.5">
          <Slider
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(v) => onValueChange(v)}
            className="my-0"
            tooltip={{ formatter: (v) => `${v} ${unit}` }}
          />
        </div>
      )}
    </div>
  );
};

export default CompactParamRow;
