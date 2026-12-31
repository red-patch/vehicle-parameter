// 极简两态确定度标注按钮（已定 / 待定）：默认极淡零噪音，标为待定后呈现琥珀橙胶囊

import { Tooltip } from 'antd';

interface ParamCertaintyToggleProps {
  uncertain: boolean;
  label?: string;
  onToggle: () => void;
}

export function ParamCertaintyToggle({ uncertain, label, onToggle }: ParamCertaintyToggleProps) {
  const tip = uncertain
    ? `${label ? `${label}：` : ''}待确认尺寸（点击标回已确定）`
    : `${label ? `${label}：` : ''}标为待确认尺寸（暂估）`;
  return (
    <Tooltip title={tip}>
      <button
        type="button"
        className={`cargo-certainty-btn${uncertain ? ' is-uncertain' : ''}`}
        aria-label={label ? `${label}确定状态` : '切换待确认状态'}
        aria-pressed={uncertain}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        {uncertain ? '待定' : '?'}
      </button>
    </Tooltip>
  );
}
