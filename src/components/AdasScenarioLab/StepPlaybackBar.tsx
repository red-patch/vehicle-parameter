import React, { useEffect, useState } from 'react';
import { Button, Slider, Tag, Tooltip } from 'antd';
import {
  CaretRightOutlined,
  PauseOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
} from '@ant-design/icons';
import type { StepFrame } from '../../types/adasScenario';

export interface StepPlaybackBarProps {
  steps: readonly StepFrame[];
  activeStepIndex: number;
  onChangeStep: (index: number) => void;
  active: boolean;
}

const PLAYBACK_INTERVAL_MS = 1600;

const StepPlaybackBar: React.FC<StepPlaybackBarProps> = ({
  steps,
  activeStepIndex,
  onChangeStep,
  active,
}) => {
  const [playing, setPlaying] = useState(false);
  const [prevActive, setPrevActive] = useState(active);

  // Pause automatically when the keep-alive tab becomes hidden (`active === false`).
  if (prevActive !== active) {
    setPrevActive(active);
    if (!active && playing) {
      setPlaying(false);
    }
  }

  useEffect(() => {
    if (!playing || !active || steps.length <= 1) return;
    const timer = window.setInterval(() => {
      onChangeStep((activeStepIndex + 1) % steps.length);
    }, PLAYBACK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [playing, active, steps.length, activeStepIndex, onChangeStep]);

  if (steps.length === 0) return null;

  const clampedIdx = Math.max(0, Math.min(activeStepIndex, steps.length - 1));
  const currentStep = steps[clampedIdx];

  return (
    <div
      data-testid="step-playback-bar"
      className="shrink-0 px-3.5 py-2 rounded-lg border border-default surface-card flex flex-col gap-1.5"
    >
      <div className="flex items-center gap-2.5">
        <div className="flex items-center gap-1 shrink-0">
          <Tooltip title="上一步">
            <Button
              size="small"
              icon={<StepBackwardOutlined />}
              disabled={clampedIdx <= 0}
              onClick={() => {
                setPlaying(false);
                onChangeStep(Math.max(0, clampedIdx - 1));
              }}
            />
          </Tooltip>
          <Tooltip title={playing ? '暂停播放' : '自动播放'}>
            <Button
              size="small"
              type={playing ? 'primary' : 'default'}
              icon={playing ? <PauseOutlined /> : <CaretRightOutlined />}
              disabled={steps.length <= 1}
              onClick={() => setPlaying((p) => !p)}
            />
          </Tooltip>
          <Tooltip title="下一步">
            <Button
              size="small"
              icon={<StepForwardOutlined />}
              disabled={clampedIdx >= steps.length - 1}
              onClick={() => {
                setPlaying(false);
                onChangeStep(Math.min(steps.length - 1, clampedIdx + 1));
              }}
            />
          </Tooltip>
        </div>

        <div className="flex-1 min-w-0 px-1">
          <Slider
            min={0}
            max={Math.max(0, steps.length - 1)}
            step={1}
            value={clampedIdx}
            tooltip={{ formatter: (v) => (v !== undefined ? steps[v]?.title ?? '' : '') }}
            onChange={(val) => {
              setPlaying(false);
              onChangeStep(val);
            }}
          />
        </div>

        <div className="shrink-0 flex items-center gap-1.5">
          {currentStep.conditionTag && (
            <Tag color="processing" className="m-0">
              {currentStep.conditionTag}
            </Tag>
          )}
          <span className="text-caption text-3 font-mono tabular-nums">
            {clampedIdx + 1} / {steps.length}
          </span>
        </div>
      </div>

      <div className="flex items-baseline gap-2 min-w-0">
        <span className="text-aux font-semibold text-1 shrink-0">{currentStep.title}</span>
        <span className="text-caption text-2 truncate">{currentStep.narration}</span>
      </div>
    </div>
  );
};

export default StepPlaybackBar;
