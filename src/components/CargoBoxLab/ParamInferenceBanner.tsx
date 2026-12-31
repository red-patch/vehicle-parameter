// 自动推算与待定参数汇总提示条：白盒展示工程恒等式推导，支持一键采纳或采纳并标定为已确定

import { useMemo } from 'react';
import { Button, Space, message } from 'antd';
import { CheckOutlined, ThunderboltOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  applyInferredValues,
  clearAllUncertainParams,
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

  if (report.uncertainCount === 0 && report.items.length === 0) {
    return null;
  }

  const handleApply = (item: ParamInferenceItem, markConfirmed: boolean) => {
    if (!item.suggestedValues) return;
    onUpdateScheme((prev) => applyInferredValues(prev, item.suggestedValues!, { markConfirmed }));
    message.success(markConfirmed ? `已采纳并标为已定：${item.title}` : `已采纳推算值：${item.title}`);
  };

  return (
    <div className="cargo-inference-card" role="region" aria-label="待定参数自动推算">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <StatusDot tone={report.items.some((i) => i.severity === 'danger') ? 'danger' : 'warning'}>
          <span className="font-medium">
            {report.uncertainCount > 0 ? `待确认尺寸 ${report.uncertainCount} 项` : '参数约束冲突提示'}
          </span>
        </StatusDot>
        {report.uncertainCount > 0 && (
          <Button
            size="small"
            type="link"
            className="px-1 h-auto text-caption"
            onClick={() => {
              onUpdateScheme((prev) => clearAllUncertainParams(prev));
              message.success('已将全部参数标回已确定');
            }}
          >
            全部标为已定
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
          图纸与 3D 已用橙色虚线高亮待定项；设置外廓/车高/门框红线后将自动反推允许上限。
        </div>
      )}
    </div>
  );
}
