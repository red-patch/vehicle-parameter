// 三态工程参数状态按钮：常规需求（默认极淡）→ 锁死（蓝实线 🔒，禁改）→ 待定（橙虚线，优先推算/调板厚）

import { LockOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import type { CargoParamCertainty } from '../../utils/cargoBox';

interface ParamCertaintyToggleProps {
  status?: CargoParamCertainty;
  /** 兼容旧调用点：仅当未传 status 时按 uncertain 推断 */
  uncertain?: boolean;
  label?: string;
  onToggle: () => void;
}

export function ParamCertaintyToggle({
  status,
  uncertain = false,
  label,
  onToggle,
}: ParamCertaintyToggleProps) {
  const resolved: CargoParamCertainty = status ?? (uncertain ? 'uncertain' : 'confirmed');
  const prefix = label ? `${label}：` : '';
  const tip =
    resolved === 'locked'
      ? `${prefix}已锁死（强制要求，禁止修改）· 点击切为待定`
      : resolved === 'uncertain'
        ? `${prefix}待确认尺寸（暂估，优先被推算/调板厚）· 点击恢复常规需求`
        : `${prefix}常规需求（可调整）· 点击锁死（强制要求）`;

  const stateClass =
    resolved === 'locked'
      ? ' is-locked'
      : resolved === 'uncertain'
        ? ' is-uncertain'
        : '';

  return (
    <Tooltip title={tip}>
      <button
        type="button"
        className={`cargo-certainty-btn${stateClass}`}
        aria-label={label ? `${label}确定状态` : '切换参数状态'}
        aria-pressed={resolved !== 'confirmed'}
        data-certainty={resolved}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        {resolved === 'locked' ? (
          <>
            <LockOutlined />
            <span>锁</span>
          </>
        ) : resolved === 'uncertain' ? (
          '待定'
        ) : (
          '○'
        )}
      </button>
    </Tooltip>
  );
}
