import React, { useMemo, useState } from 'react';
import { Alert, Button, InputNumber, Radio, Segmented, Space, Tag } from 'antd';
import { ThunderboltOutlined } from '@ant-design/icons';
import {
  solveFrontAngleFromRadius,
  solveMaxWheelbaseForRadius,
  solveRequiredFrontSteerForTarget,
  solveRequiredRearSteerForTarget,
  type EnvelopeMode,
  type ReverseSolveResult,
  type TurningVehicleInput,
} from '../../utils/turningGeometry';

interface ReverseSolverPanelProps {
  input: TurningVehicleInput;
  envelopeMode: EnvelopeMode;
  onApplyUpdates: (updates: Partial<TurningVehicleInput>) => void;
}

const ReverseSolverPanel: React.FC<ReverseSolverPanelProps> = ({
  input,
  envelopeMode,
  onApplyUpdates,
}) => {
  const [subMode, setSubMode] = useState<'competitor_angle' | 'redline_solve'>('redline_solve');
  const [competitorRadius, setCompetitorRadius] = useState<number>(5.2);
  const [competitorCaliber, setCompetitorCaliber] = useState<'wheel_outer' | 'body_outer'>('wheel_outer');

  const [targetMetric, setTargetMetric] = useState<'outer_radius' | 'corridor_width'>('outer_radius');
  const [targetValue, setTargetValue] = useState<number>(4.8);
  const [solveVar, setSolveVar] = useState<'rear_steer' | 'front_steer' | 'max_wheelbase'>('rear_steer');

  const solveResult: ReverseSolveResult = useMemo(() => {
    if (subMode === 'competitor_angle') {
      return solveFrontAngleFromRadius(input, competitorRadius, competitorCaliber);
    }
    if (solveVar === 'max_wheelbase') {
      return solveMaxWheelbaseForRadius(input, targetValue, envelopeMode);
    }
    if (solveVar === 'front_steer') {
      return solveRequiredFrontSteerForTarget(input, targetValue, targetMetric, envelopeMode);
    }
    return solveRequiredRearSteerForTarget(input, targetValue, targetMetric, envelopeMode);
  }, [subMode, input, competitorRadius, competitorCaliber, solveVar, targetValue, targetMetric, envelopeMode]);

  const handleApply = () => {
    if (solveResult.status !== 'solved') return;
    if (subMode === 'competitor_angle') {
      onApplyUpdates({
        inputMode: 'pm_estimate',
        steeringArch: '2ws',
        frontSteerDeg: parseFloat(solveResult.value.toFixed(2)),
        rearSteerDeg: 0,
      });
      return;
    }
    if (solveVar === 'max_wheelbase') {
      onApplyUpdates({ wheelbaseM: parseFloat(solveResult.value.toFixed(3)) });
    } else if (solveVar === 'front_steer') {
      onApplyUpdates({
        inputMode: 'pm_estimate',
        steeringArch: '2ws',
        frontSteerDeg: parseFloat(solveResult.value.toFixed(2)),
        rearSteerDeg: 0,
      });
    } else {
      const deg = parseFloat(solveResult.value.toFixed(2));
      onApplyUpdates({
        inputMode: 'pm_estimate',
        steeringArch: deg === 0 ? '2ws' : '4ws_opposite',
        rearSteerDeg: deg === 0 ? 0 : -deg,
      });
    }
  };

  return (
    <div className="space-y-3">
      <Segmented
        block
        size="small"
        value={subMode}
        onChange={(v) => setSubMode(v as 'competitor_angle' | 'redline_solve')}
        options={[
          { label: '红线反推设计边界', value: 'redline_solve' },
          { label: '竞品半径反推转角', value: 'competitor_angle' },
        ]}
      />

      {subMode === 'competitor_angle' ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-aux text-2">竞品标称半径</span>
            <InputNumber
              size="small"
              min={1.5}
              max={20}
              step={0.1}
              value={competitorRadius}
              onChange={(v) => v !== null && setCompetitorRadius(v)}
              addonAfter="m"
              className="w-32"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-aux text-2">标称口径</span>
            <Radio.Group
              size="small"
              value={competitorCaliber}
              onChange={(e) => setCompetitorCaliber(e.target.value)}
              optionType="button"
              options={[
                { label: '轮心 R_fo', value: 'wheel_outer' },
                { label: '外廓 R_body', value: 'body_outer' },
              ]}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-aux text-2">反推目标变量</span>
            <Radio.Group
              size="small"
              value={solveVar}
              onChange={(e) => setSolveVar(e.target.value)}
              optionType="button"
              options={[
                { label: '4WS后角', value: 'rear_steer' },
                { label: '2WS前角', value: 'front_steer' },
                { label: '最大轴距', value: 'max_wheelbase' },
              ]}
            />
          </div>
          {solveVar !== 'max_wheelbase' && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-aux text-2">约束指标</span>
              <Radio.Group
                size="small"
                value={targetMetric}
                onChange={(e) => setTargetMetric(e.target.value)}
                optionType="button"
                options={[
                  { label: '外廓半径', value: 'outer_radius' },
                  { label: '通道宽度', value: 'corridor_width' },
                ]}
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-aux text-2">目标红线值</span>
            <InputNumber
              size="small"
              min={1.0}
              max={15.0}
              step={0.1}
              value={targetValue}
              onChange={(v) => v !== null && setTargetValue(v)}
              addonAfter="m"
              className="w-32"
            />
          </div>
        </div>
      )}

      {solveResult.status === 'solved' ? (
        <div className="p-2.5 rounded-lg border border-default surface-inset space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-caption text-3">反推求解结果</span>
            <Tag color="green" className="m-0">可行</Tag>
          </div>
          <div className="text-xl font-bold font-mono text-1">
            {solveResult.value.toFixed(solveResult.unit === 'deg' ? 2 : 3)} {solveResult.unit === 'deg' ? '°' : 'm'}
          </div>
          {solveResult.secondaryValue !== undefined && (
            <div className="text-caption text-3">
              已优先取最小可行转角（另一可行根：{solveResult.secondaryValue.toFixed(2)}°）
            </div>
          )}
          {solveResult.warning && (
            <Alert type="warning" showIcon message={solveResult.warning} className="text-caption py-1.5" />
          )}
          <Button type="primary" size="small" block icon={<ThunderboltOutlined />} onClick={handleApply}>
            一键应用到主车
          </Button>
        </div>
      ) : (
        <Alert
          type="error"
          showIcon
          message="当前目标物理不可达"
          description={
            <Space direction="vertical" size={2} className="text-caption">
              <span>{solveResult.reason}</span>
              <span>
                物理可达区间：{solveResult.minAchievable.toFixed(2)}m ～ {solveResult.maxAchievable.toFixed(2)}m
              </span>
            </Space>
          }
        />
      )}
    </div>
  );
};

export default ReverseSolverPanel;
