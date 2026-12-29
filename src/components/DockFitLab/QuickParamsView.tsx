// 场景感知「高频调参」视图：默认仅展示当前桥接方式最常调的 8–10 个核心旋钮，附带滑块即时联动 3D

import React from 'react';
import { Button, Segmented } from 'antd';
import { motion, site } from '../../utils/dockFit/ramp';
import { getDoorOpenTiming, isSwingDoor } from '../../utils/dockFit/rearDoor';
import type { DataQuality, DockFitEvaluation, DockFitScenario } from '../../utils/dockFit/types';
import CompactParamRow from './CompactParamRow';

interface QuickParamsViewProps {
  scenario: DockFitScenario;
  evaluation: DockFitEvaluation;
  focusedFieldKey: string | null;
  onFocusField: (key: string | null) => void;
  onSetQuality: (key: string, q: DataQuality) => void;
  onChange: (updater: (prev: DockFitScenario) => DockFitScenario) => void;
  onJumpFullGroup: (groupKey: string) => void;
}

const QuickParamsView: React.FC<QuickParamsViewProps> = ({
  scenario,
  evaluation,
  focusedFieldKey,
  onFocusField,
  onSetQuality,
  onChange,
  onJumpFullGroup,
}) => {
  const sType = scenario.scenarioType;
  const b = site(scenario);
  const m = motion(scenario);

  const row = (
    fieldKey: string,
    label: string,
    value: number | null,
    opts: {
      unit?: string;
      min: number;
      max: number;
      step?: number;
      slider?: boolean;
      apply: (v: number | null) => void;
    },
  ) => (
    <CompactParamRow
      key={fieldKey}
      fieldKey={fieldKey}
      label={label}
      value={value}
      unit={opts.unit ?? 'mm'}
      min={opts.min}
      max={opts.max}
      step={opts.step ?? 10}
      slider={opts.slider}
      scenario={scenario}
      focused={focusedFieldKey === fieldKey}
      onFocus={onFocusField}
      onValueChange={opts.apply}
      onQualityChange={(q) => onSetQuality(fieldKey, q)}
    />
  );

  const quickDoorMode = !isSwingDoor(scenario)
    ? 'roller'
    : getDoorOpenTiming(scenario) === 'after_dock'
      ? 'after_90'
      : 'before_270';
  const dc = evaluation.doorClearance;

  return (
    <div className="space-y-2">
      <div className="text-3 px-1.5" style={{ fontSize: 'var(--fs-caption)' }}>
        仅显示当前工况高频旋钮；点击行首色点切换 实测 / 估算 / 未知
      </div>

      <div
        className="space-y-1 rounded-md border border-default p-1.5"
        style={{ background: 'var(--surface-2)', fontSize: 'var(--fs-caption)' }}
      >
        <div className="flex items-center justify-between text-2">
          <span>货厢后门</span>
          <button
            type="button"
            className="text-brand hover:underline"
            onClick={() => onJumpFullGroup('bumper_door')}
          >
            细调
          </button>
        </div>
        <Segmented
          block
          size="small"
          value={quickDoorMode}
          onChange={(val) =>
            onChange((p) => {
              if (val === 'roller') {
                return {
                  ...p,
                  vehicle: { ...p.vehicle, rearDoorType: 'roller', doorOpenAngleDeg: null },
                };
              }
              return {
                ...p,
                vehicle: {
                  ...p.vehicle,
                  rearDoorType: p.vehicle.rearDoorType === 'roller' ? 'swing_270' : p.vehicle.rearDoorType,
                  doorOpenTiming: val === 'after_90' ? 'after_dock' : 'before_dock',
                  doorOpenAngleDeg: null,
                },
              };
            })
          }
          options={[
            { label: '外部 270°', value: 'before_270' },
            { label: '仓内 90°', value: 'after_90' },
            { label: '卷帘门', value: 'roller' },
          ]}
        />
        {dc?.applicable && (
          <div className="text-3 font-mono tabular-nums leading-snug">
            推荐避让角：{dc.recommendedPitchDeg !== null ? `${dc.recommendedPitchDeg.toFixed(1)}°` : '需降低'}
            {` · 门底净距 ${dc.verticalClearanceMm} mm`}
          </div>
        )}
      </div>

      <div className="space-y-0.5 rounded-md border border-default p-1" style={{ background: 'var(--surface-2)' }}>
        {row('vehicle.parkingDistanceMm', '停车距离 X', scenario.vehicle.parkingDistanceMm, {
          min: 0,
          max: sType === 'C_slot' ? 2400 : 3200,
          step: 10,
          slider: true,
          apply: (v) => onChange((p) => ({ ...p, vehicle: { ...p.vehicle, parkingDistanceMm: v } })),
        })}

        {sType === 'C_slot' && (
          <>
            {row('tailgate.lowerStartMm', '降板起点 S', m.lowerStartMm, {
              min: 500,
              max: 5500,
              step: 50,
              slider: true,
              apply: (v) =>
                v !== null && onChange((p) => ({ ...p, tailgate: { ...p.tailgate, lowerStartMm: v } })),
            })}
            {row('tailgate.lowerEndMm', '降板终点 E', m.lowerEndMm, {
              min: 200,
              max: 4500,
              step: 50,
              slider: true,
              apply: (v) =>
                v !== null && onChange((p) => ({ ...p, tailgate: { ...p.tailgate, lowerEndMm: v } })),
            })}
          </>
        )}

        {row('vehicle.cargoFloorHeightMm', '货台离地高度', scenario.vehicle.cargoFloorHeightMm, {
          min: 500,
          max: 1600,
          step: 10,
          apply: (v) => onChange((p) => ({ ...p, vehicle: { ...p.vehicle, cargoFloorHeightMm: v } })),
        })}

        {sType === 'C_slot' ? (
          <>
            {row('bay.rampHeightMm', '双钢台高度', b.rampHeightMm, {
              min: 0,
              max: 600,
              step: 10,
              apply: (v) => onChange((p) => ({ ...p, bay: { ...p.bay, rampHeightMm: v ?? 0 } })),
            })}
            {row('tailgate.liftOffsetMm', '入槽升降量', scenario.tailgate.liftOffsetMm, {
              min: -1200,
              max: 200,
              step: 10,
              slider: true,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, liftOffsetMm: v } })),
            })}
            {row('tailgate.pitchDeg', '入槽倾角', scenario.tailgate.pitchDeg, {
              unit: '°',
              min: -20,
              max: 20,
              step: 0.5,
              slider: true,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, pitchDeg: v } })),
            })}
            {row('tailgate.lengthMm', '尾板长度', scenario.tailgate.lengthMm, {
              min: 800,
              max: 2600,
              step: 20,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, lengthMm: v } })),
            })}
            {row('bay.slotDepthMm', '尾板槽深度', b.slotDepthMm, {
              min: 300,
              max: 4000,
              step: 50,
              apply: (v) =>
                v !== null && onChange((p) => ({ ...p, bay: { ...p.bay, slotDepthMm: v } })),
            })}
            {row('bay.slotHeightMm', '尾板槽净高', b.slotHeightMm, {
              min: 100,
              max: 1500,
              step: 20,
              apply: (v) =>
                v !== null && onChange((p) => ({ ...p, bay: { ...p.bay, slotHeightMm: v } })),
            })}
          </>
        ) : sType === 'D_plain_dock' ? (
          <>
            {row('bay.dockHeightMm', '月台高度', scenario.bay.dockHeightMm, {
              min: 600,
              max: 1800,
              step: 10,
              apply: (v) => onChange((p) => ({ ...p, bay: { ...p.bay, dockHeightMm: v } })),
            })}
            {row('tailgate.lengthMm', '尾板长度', scenario.tailgate.lengthMm, {
              min: 800,
              max: 2600,
              step: 20,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, lengthMm: v } })),
            })}
            {row('tailgate.liftOffsetMm', '尾板升降量', scenario.tailgate.liftOffsetMm, {
              min: -1000,
              max: 200,
              step: 10,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, liftOffsetMm: v } })),
            })}
            {row('bumper.protrusionMm', '防撞块突出', scenario.bumper.protrusionMm, {
              min: 0,
              max: 600,
              step: 10,
              apply: (v) => onChange((p) => ({ ...p, bumper: { ...p.bumper, protrusionMm: v } })),
            })}
          </>
        ) : (
          <>
            {row('bay.dockHeightMm', '月台高度', scenario.bay.dockHeightMm, {
              min: 600,
              max: 1800,
              step: 10,
              apply: (v) => onChange((p) => ({ ...p, bay: { ...p.bay, dockHeightMm: v } })),
            })}
            {row('deck.pitchDeg', '主板坡角', scenario.deck.pitchDeg, {
              unit: '°',
              min: -12,
              max: 12,
              step: 0.5,
              slider: true,
              apply: (v) => onChange((p) => ({ ...p, deck: { ...p.deck, pitchDeg: v } })),
            })}
            {(sType === 'A_lip_on_tailgate' || sType === 'E_direct_floor') &&
              row('lip.lengthMm', '板舌长度', scenario.lip.lengthMm, {
                min: 150,
                max: 800,
                step: 10,
                apply: (v) => onChange((p) => ({ ...p, lip: { ...p.lip, lengthMm: v } })),
              })}
            {sType === 'E_direct_floor' && <>
              {row('lip.widthMm', '板舌宽度', scenario.lip.widthMm, {
                min: 100, max: 5000, step: 10,
                apply: (v) => onChange((p) => ({ ...p, lip: { ...p.lip, widthMm: v } })),
              })}
              {row('vehicle.rearDoorClearWidthMm', '后门净宽', scenario.vehicle.rearDoorClearWidthMm, {
                min: 100, max: 5000, step: 10,
                apply: (v) => onChange((p) => ({ ...p, vehicle: { ...p.vehicle, rearDoorClearWidthMm: v } })),
              })}
            </>}
            {sType !== 'E_direct_floor' && row('tailgate.lengthMm', '尾板长度', scenario.tailgate.lengthMm, {
              min: 800,
              max: 2600,
              step: 20,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, lengthMm: v } })),
            })}
            {sType !== 'E_direct_floor' && row('tailgate.liftOffsetMm', '尾板升降量', scenario.tailgate.liftOffsetMm, {
              min: -1000,
              max: 200,
              step: 10,
              apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, liftOffsetMm: v } })),
            })}
            {sType === 'B_tailgate_on_deck' ? (
              <>
                {row('tailgate.widthMm', '尾板宽度', scenario.tailgate.widthMm, {
                  min: 1000,
                  max: 2600,
                  step: 20,
                  apply: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, widthMm: v } })),
                })}
                {row('bay.shoulderGapMm', '肩台净宽', scenario.bay.shoulderGapMm ?? null, {
                  min: 1200,
                  max: 3000,
                  step: 10,
                  apply: (v) => onChange((p) => ({ ...p, bay: { ...p.bay, shoulderGapMm: v } })),
                })}
              </>
            ) : (
              row('deck.setbackMm', '水平退距', scenario.deck.setbackMm, {
                min: 0,
                max: 800,
                step: 10,
                apply: (v) => onChange((p) => ({ ...p, deck: { ...p.deck, setbackMm: v } })),
              })
            )}
          </>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5 px-1">
        {sType === 'B_tailgate_on_deck' && (
          <Button size="small" onClick={() => onJumpFullGroup('notch')}>
            去反算尾板缺口
          </Button>
        )}
        {sType !== 'E_direct_floor' && <Button size="small" onClick={() => onJumpFullGroup('mechanism')}>
          调连杆机构
        </Button>}
        <Button size="small" onClick={() => onJumpFullGroup('bumper_door')}>
          调防撞块/后门
        </Button>
      </div>
    </div>
  );
};

export default QuickParamsView;
