import { memo, useState } from 'react';
import { InputNumber, Slider, Tooltip } from 'antd';
import { LinkOutlined } from '@ant-design/icons';
import type { LinkageDelta } from '../types';

interface ParamRowProps {
  paramKey: string;
  label: string;
  value: number;
  unit?: string;
  min: number;
  max: number;
  step?: number;
  formulaHint?: string;
  alert?: boolean;
  focused?: boolean;
  highlightedDelta?: LinkageDelta;
  onPreview: (v: number) => void;
  onCommitSlider: () => void;
  onCommitInput: (v: number) => void;
}

const formatSignedDelta = (delta?: LinkageDelta): string | null => {
  if (!delta || typeof delta.prev !== 'number' || typeof delta.next !== 'number') return null;
  const diff = delta.next - delta.prev;
  if (Math.abs(diff) < 0.01) return null;
  const rounded = Number.isInteger(diff) ? diff : parseFloat(diff.toFixed(1));
  return `${rounded > 0 ? '+' : ''}${rounded}${delta.unit ? delta.unit : ''}`;
};

/**
 * 精密单行参数控制项：
 * - 上行：标签 + 公式联动指示 + InputNumber + 单位 + 联动 Δ 徽标
 * - 下行：细长滑块（拖动实时 preview，松手 commit 压入一次撤销栈）
 */
const ParamRow = memo(
  ({
    paramKey,
    label,
    value,
    unit = 'mm',
    min,
    max,
    step = 1,
    formulaHint,
    alert = false,
    focused = false,
    highlightedDelta,
    onPreview,
    onCommitSlider,
    onCommitInput,
  }: ParamRowProps) => {
    const rounded = step < 1 ? parseFloat(value.toFixed(2)) : Math.round(value);
    const [editingDraft, setEditingDraft] = useState<number | null>(null);
    const displayedValue = editingDraft ?? rounded;

    const deltaText = formatSignedDelta(highlightedDelta);
    const isLinked = Boolean(deltaText) || focused;

    return (
      <div
        data-param-key={paramKey}
        className="rounded-lg border px-2.5 py-2 transition-colors"
        style={{
          borderColor: alert
            ? 'var(--danger)'
            : isLinked
              ? 'var(--brand)'
              : 'var(--border-default)',
          background: alert
            ? 'var(--danger-weak)'
            : isLinked
              ? 'var(--brand-weak)'
              : 'var(--surface-2)',
        }}
      >
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="flex items-center gap-1 min-w-0">
            <span
              className="truncate font-medium"
              style={{
                fontSize: 'var(--fs-aux)',
                color: alert ? 'var(--danger-text)' : 'var(--text-1)',
              }}
              title={label}
            >
              {label}
            </span>
            {formulaHint && (
              <Tooltip title={formulaHint}>
                <LinkOutlined
                  style={{ fontSize: "var(--fs-caption)", color: 'var(--brand)', flexShrink: 0 }}
                />
              </Tooltip>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {deltaText && (
              <span
                className="font-mono tabular-nums px-1 rounded text-brand"
                style={{ fontSize: 'var(--fs-caption)', background: 'var(--surface-2)' }}
              >
                {deltaText}
              </span>
            )}
            <InputNumber
              size="small"
              value={displayedValue}
              min={min}
              max={max}
              step={step}
              onChange={v => setEditingDraft(v)}
              onBlur={() => {
                const draft = editingDraft;
                setEditingDraft(null);
                if (draft == null || Number.isNaN(draft)) return;
                const clamped = Math.max(min, Math.min(max, draft));
                if (Math.abs(clamped - value) >= 0.001) {
                  onCommitInput(clamped);
                }
              }}
              onPressEnter={e => (e.target as HTMLInputElement).blur()}
              style={{ width: 68 }}
            />
            {unit && (
              <span
                className="text-3 tabular-nums"
                style={{ fontSize: 'var(--fs-caption)', minWidth: 20 }}
              >
                {unit}
              </span>
            )}
          </div>
        </div>

        <Slider
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={v => onPreview(v)}
          onChangeComplete={() => onCommitSlider()}
          style={{ margin: '2px 2px 0' }}
        />
      </div>
    );
  },
);

ParamRow.displayName = 'ParamRow';
export default ParamRow;
