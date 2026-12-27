// 后门类型、开门时机（外部先开 / 仓内后开 90°）及三角函数避让临界角实时计算面板

import React from 'react';
import { Button, InputNumber, Segmented, Select } from 'antd';
import StatusDot, { type StatusTone } from '../common/StatusDot';
import {
  doorDefaults,
  getDoorOpenTiming,
  getMaxDoorAngleDeg,
  isSwingDoor,
} from '../../utils/dockFit/rearDoor';
import type {
  DockFitEvaluation,
  DockFitScenario,
  DoorOpenTiming,
  RearDoorType,
} from '../../utils/dockFit/types';

interface RearDoorFieldsProps {
  scenario: DockFitScenario;
  evaluation: DockFitEvaluation;
  onChange: (updater: (prev: DockFitScenario) => DockFitScenario) => void;
}

const CLEARANCE_TONE: Record<'safe' | 'tight' | 'interfere' | 'not_applicable', StatusTone> = {
  safe: 'success',
  tight: 'warning',
  interfere: 'danger',
  not_applicable: 'neutral',
};

const CLEARANCE_LABEL: Record<'safe' | 'tight' | 'interfere' | 'not_applicable', string> = {
  safe: '门底净距安全',
  tight: '余量偏小',
  interfere: '开门干涉',
  not_applicable: '不适用',
};

const RearDoorFields: React.FC<RearDoorFieldsProps> = ({ scenario, evaluation, onChange }) => {
  const v = scenario.vehicle;
  const swing = isSwingDoor(scenario);
  const timing = getDoorOpenTiming(scenario);
  const maxDoorDeg = getMaxDoorAngleDeg(v.rearDoorType);
  const dc = evaluation.doorClearance;

  const updateVehicle = (patch: Partial<DockFitScenario['vehicle']>) => {
    onChange((prev) => ({ ...prev, vehicle: { ...prev.vehicle, ...patch } }));
  };

  return (
    <div className="space-y-1.5 px-1.5 pt-1" style={{ fontSize: 'var(--fs-caption)' }}>
      <Select
        size="small"
        className="w-full"
        value={v.rearDoorType}
        onChange={(rearDoorType: RearDoorType) =>
          updateVehicle({
            rearDoorType,
            doorOpenAngleDeg: null,
          })
        }
        options={[
          { label: '卷帘门（跳过避让）', value: 'roller' },
          { label: '270° 对开门', value: 'swing_270' },
          { label: '180° 对开门', value: 'swing_180' },
        ]}
      />

      {swing && (
        <>
          <Segmented
            block
            size="small"
            value={timing}
            onChange={(val) =>
              updateVehicle({
                doorOpenTiming: val as DoorOpenTiming,
                doorOpenAngleDeg: null,
              })
            }
            options={[
              { label: '外部先开', value: 'before_dock' },
              { label: '仓内后开(90°)', value: 'after_dock' },
            ]}
          />

          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <div className="text-3">目标开门角 (°)</div>
              <InputNumber
                size="small"
                className="w-full"
                min={0}
                max={maxDoorDeg}
                step={5}
                value={v.doorOpenAngleDeg ?? null}
                placeholder={timing === 'after_dock' ? '默认 90' : `默认 ${maxDoorDeg}`}
                onChange={(val) => updateVehicle({ doorOpenAngleDeg: typeof val === 'number' ? val : null })}
              />
            </div>
            <div>
              <div className="text-3">门底高差 (mm)</div>
              <InputNumber
                size="small"
                className="w-full"
                min={-200}
                max={300}
                step={5}
                value={v.doorBottomClearanceMm ?? doorDefaults.doorBottomClearanceMm}
                onChange={(val) =>
                  updateVehicle({
                    doorBottomClearanceMm:
                      typeof val === 'number' ? val : doorDefaults.doorBottomClearanceMm,
                  })
                }
              />
            </div>
            <div>
              <div className="text-3">安全余量 (mm)</div>
              <InputNumber
                size="small"
                className="w-full"
                min={0}
                max={200}
                step={5}
                value={v.doorSafetyMarginMm ?? doorDefaults.doorSafetyMarginMm}
                onChange={(val) =>
                  updateVehicle({
                    doorSafetyMarginMm:
                      typeof val === 'number' ? val : doorDefaults.doorSafetyMarginMm,
                  })
                }
              />
            </div>
            {scenario.scenarioType !== 'E_direct_floor' && timing === 'before_dock' && (
              <div>
                <div className="text-3">开门尾板角 (°)</div>
                <InputNumber
                  size="small"
                  className="w-full"
                  min={-90}
                  max={45}
                  step={0.5}
                  value={v.doorPrepTailgatePitchDeg ?? null}
                  placeholder="自动临界角"
                  onChange={(val) =>
                    updateVehicle({
                      doorPrepTailgatePitchDeg: typeof val === 'number' ? val : null,
                    })
                  }
                />
              </div>
            )}
          </div>

          {scenario.scenarioType !== 'E_direct_floor' && timing === 'before_dock' && v.doorPrepTailgatePitchDeg != null && (
            <Button
              size="small"
              block
              onClick={() => updateVehicle({ doorPrepTailgatePitchDeg: null })}
            >
              恢复自动临界角
            </Button>
          )}

          {dc && dc.applicable && (
            <div
              className="p-2 rounded border border-default space-y-1 font-mono tabular-nums"
              style={{ background: 'var(--surface-1)' }}
            >
              <div className="flex items-center justify-between font-sans">
                <StatusDot tone={CLEARANCE_TONE[dc.status]}>
                  <span className="font-medium">{CLEARANCE_LABEL[dc.status]}</span>
                </StatusDot>
                <span className="text-3 font-mono">{dc.targetOpenAngleDeg.toFixed(0)}°</span>
              </div>
              <div className="text-2 leading-snug">
                <div>
                  推荐避让角：{dc.recommendedPitchDeg !== null ? `${dc.recommendedPitchDeg.toFixed(1)}°` : '需降低'}
                  {dc.geometricCriticalPitchDeg !== null &&
                    `（零碰撞 ${dc.geometricCriticalPitchDeg.toFixed(1)}°）`}
                </div>
                <div>
                  有效臂长 D={dc.effectiveSweepArmMm} · 高差 h={dc.heightBelowDoorMm} mm
                </div>
                <div>
                  当前评估角 {dc.evaluatedPitchDeg.toFixed(1)}° · 门底净距 {dc.verticalClearanceMm} mm
                </div>
                <div>
                  最高允许升降：
                  {dc.requiredMaxLiftMm !== null ? `${dc.requiredMaxLiftMm} mm` : '行程内无解'}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default RearDoorFields;
