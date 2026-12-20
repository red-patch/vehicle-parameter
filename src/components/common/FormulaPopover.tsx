import React from 'react';
import { Popover } from 'antd';

export interface FormulaPopoverProps {
  /** 指标标题 */
  title: string;
  /** 通俗公式（符号/文字表达） */
  formula: string;
  /** 代入当前实时数值的计算式 */
  substitution: string;
  /** 可选的一句话补充解释 */
  note?: string;
}

/**
 * KPI 卡片就地「一行带数算式」气泡（表面极简、按需解惑）。
 * 常态为极淡微标，点击或悬停弹出代入当前实数的白盒算式，不堆砌满屏问号图标。
 */
const FormulaPopover: React.FC<FormulaPopoverProps> = ({
  title,
  formula,
  substitution,
  note,
}) => {
  const content = (
    <div className="max-w-[320px] flex flex-col gap-1.5 text-caption">
      <div className="text-2 font-medium">{formula}</div>
      <div className="rounded-md surface-inset px-2 py-1.5 font-mono text-1 tabular-nums break-words">
        {substitution}
      </div>
      {note && <div className="text-3 leading-relaxed">{note}</div>}
    </div>
  );

  return (
    <Popover
      trigger={['hover', 'click']}
      placement="bottomRight"
      mouseEnterDelay={0.25}
      title={<span className="text-caption font-semibold text-1">{title} · 计算式</span>}
      content={content}
    >
      <button
        type="button"
        className="vp-pressable px-1.5 py-0.5 rounded text-caption text-3 hover:text-brand hover:bg-brand-weak transition-colors shrink-0 leading-none"
        aria-label={`查看${title}计算式`}
      >
        算式
      </button>
    </Popover>
  );
};

export default FormulaPopover;
