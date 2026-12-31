// 三态参数（锁死 / 待定 / 需求）汇总与自动推算提示条：白盒展示工程恒等式推导，支持一键采纳

import { useMemo } from 'react';
import { Button, Space, message } from 'antd';
import { CheckOutlined, ThunderboltOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  applyInferredValues,
  clearAllParamCertainty,
  inferUncertainParams,
  type CargoScheme,
  type ParamInferenceItem,
  type ResolvedBoxGeometry,
} from '../../utils/cargoBox';

interface ParamInferenceBannerProps {
  scheme: CargoScheme;
  boxGeo: ResolvedBoxGeometry;
  onUpdateScheme: (fn: (prev: CargoScheme) => CargoScheme) => void;
  compact?: boolean;
}

export function ParamInferenceBanner({
  scheme,
  boxGeo,
  onUpdateScheme,
  compact = false,
}: ParamInferenceBannerProps) {
  const report = useMemo(() => inferUncertainParams(scheme, boxGeo), [scheme, boxGeo]);

  if (report.uncertainCount === 0 && report.lockedCount === 0 && report.items.length === 0) {
    return null;
  }

  const handleApply = (item: ParamInferenceItem, markConfirmed: boolean) => {
    if (!item.suggestedValues) return;
    onUpdateScheme((prev) => applyInferredValues(prev, item.suggestedValues!, { markConfirmed }));
    message.success(markConfirmed ? `已采纳并恢复为需求：${item.title}` : `已采纳推算值：${item.title}`);
  };

  const hasDanger = report.items.some((i) => i.severity === 'danger');
  const lockedOnly = report.uncertainCount === 0 && report.lockedCount > 0 && !hasDanger;

  return (
    <div
      className={`cargo-inference-card${lockedOnly ? ' is-locked-only' : ''}`}
      role="region"
      aria-label="待定参数自动推算"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <Space size={8} wrap>
          {report.lockedCount > 0 && (
            <StatusDot tone="info">
              <span className="font-medium">已锁死 {report.lockedCount} 项</span>
            </StatusDot>
          )}
          {report.uncertainCount > 0 && (
            <StatusDot tone={hasDanger ? 'danger' : 'warning'}>
              <span className="font-medium">待确认 {report.uncertainCount} 项</span>
            </StatusDot>
          )}
          {report.lockedCount === 0 && report.uncertainCount === 0 && hasDanger && (
            <StatusDot tone="danger">
              <span className="font-medium">参数约束冲突提示</span>
            </StatusDot>
          )}
        </Space>
        {(report.uncertainCount > 0 || report.lockedCount > 0) && (
          <Button
            size="small"
            type="link"
            className="px-1 h-auto text-caption"
            onClick={() => {
              onUpdateScheme((prev) => clearAllParamCertainty(prev));
              message.success('已全部恢复为常规需求');
            }}
          >
            全部恢复常规
          </Button>
        )}
      </div>

      {report.items.length > 0 ? (
        <div className="flex flex-col gap-1.5 mt-1.5">
          {report.items.map((item) => (
            <div
              key={item.id}
              className={`cargo-inference-item ${item.severity === 'danger' ? 'is-danger' : ''}`}
            >
              <div className="text-caption font-medium text-1">{item.title}</div>
              <div className="text-caption text-3 tabular-nums">{item.formula}</div>
              {!compact && <div className="text-caption text-2">{item.detail}</div>}
              {item.canApply && item.suggestedValues && (
                <Space size={6} className="mt-1">
                  <Button
                    size="small"
                    icon={<ThunderboltOutlined />}
                    onClick={() => handleApply(item, false)}
                  >
                    一键采纳
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    icon={<CheckOutlined />}
                    onClick={() => handleApply(item, true)}
                  >
                    采纳并确定
                  </Button>
                </Space>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="text-caption text-3 mt-1">
          {lockedOnly
            ? '锁死项已禁改防误触；调整同轴其他尺寸时将优先保持锁死项不动，自动调节未锁板厚。'
            : '图纸与 3D 已区分蓝实线（锁死）与橙虚线（待定）；设外廓/车高/门框红线后将自动反推允许上限。'}
        </div>
      )}
    </div>
  );
}
