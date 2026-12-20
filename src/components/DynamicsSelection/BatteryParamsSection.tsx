import React from 'react';
import { InputNumber, Segmented, Slider, Switch } from 'antd';
import type { BatteryRangeState } from './types';

export interface BatteryParamsSectionProps {
  batteryRange: BatteryRangeState;
  drivetrainEfficiency: number;
  maxRegenPowerKw: number;
  matches: (keywords: string) => boolean;
  /** 是否在底部展示复用提示（仅嵌入多模块大侧栏时开启；独立电池研究侧栏默认关闭） */
  showSharedFootnotes?: boolean;
  onUpdateBattery: <K extends keyof BatteryRangeState>(
    field: K,
    value: BatteryRangeState[K],
  ) => void;
}

interface CompactSliderProps {
  label: string;
  unit?: string;
  value: number;
  min: number;
  sliderMax: number;
  inputMax: number;
  step: number;
  badge?: string;
  onChange: (v: number) => void;
}

const CompactSlider: React.FC<CompactSliderProps> = ({
  label,
  unit,
  value,
  min,
  sliderMax,
  inputMax,
  step,
  badge,
  onChange,
}) => (
  <div className="flex flex-col gap-0.5 py-1">
    <div className="flex items-center justify-between gap-2 text-caption">
      <span className="text-2 truncate" title={label}>
        {label}
        {badge && (
          <span className="ml-1.5 px-1 py-0.5 rounded surface-inset text-3 text-caption">
            {badge}
          </span>
        )}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <InputNumber
          size="small"
          min={min}
          max={inputMax}
          step={step}
          value={value}
          style={{ width: 80 }}
          onChange={(v) => {
            if (typeof v === 'number' && Number.isFinite(v)) {
              onChange(v);
            }
          }}
        />
        <span className="text-3 w-10 text-left truncate">{unit ?? ''}</span>
      </div>
    </div>
    <Slider
      min={min}
      max={sliderMax}
      step={step}
      value={Math.min(value, sliderMax)}
      tooltip={{ open: false }}
      style={{ margin: '2px 2px 3px' }}
      onChange={onChange}
    />
  </div>
);

const BatteryParamsSection: React.FC<BatteryParamsSectionProps> = ({
  batteryRange: br,
  drivetrainEfficiency,
  maxRegenPowerKw,
  matches,
  showSharedFootnotes = false,
  onUpdateBattery,
}) => {
  const sohMode =
    Math.abs(br.sohRatio - 1) < 1e-4
      ? 'bol'
      : Math.abs(br.sohRatio - 0.8) < 1e-4
        ? 'eol'
        : 'custom';

  return (
    <div className="flex flex-col gap-0.5">
      {matches('电池自重耦合 mass coupling') && (
        <div className="flex items-center justify-between py-1.5 text-caption border-b border-default/60 mb-0.5">
          <span className="text-2">电池自重耦合</span>
          <Switch
            size="small"
            checked={br.enableMassCoupling}
            onChange={(checked) => onUpdateBattery('enableMassCoupling', checked)}
          />
        </div>
      )}

      {matches('当前检视电量 selected pack kwh') && (
        <CompactSlider
          label="当前检视电量"
          unit="kWh"
          value={br.selectedPackKwh}
          min={5}
          sliderMax={150}
          inputMax={1000}
          step={1}
          onChange={(v) => onUpdateBattery('selectedPackKwh', v)}
        />
      )}

      {matches('基准电量 reference battery kwh') && (
        <CompactSlider
          label="基准电量 E_ref"
          unit="kWh"
          value={br.referenceBatteryKwh}
          min={5}
          sliderMax={150}
          inputMax={1000}
          step={1}
          onChange={(v) => onUpdateBattery('referenceBatteryKwh', v)}
        />
      )}

      {matches('成组能量密度 density wh/kg') && (
        <CompactSlider
          label="成组能量密度 ρ_E"
          unit="Wh/kg"
          value={br.packEnergyDensityWhKg}
          min={90}
          sliderMax={220}
          inputMax={250}
          step={5}
          badge="LFP≈145"
          onChange={(v) => onUpdateBattery('packEnergyDensityWhKg', v)}
        />
      )}

      {matches('可用 soc 窗口 usable') && (
        <CompactSlider
          label="可用 SOC 窗口"
          unit="%"
          value={Number((br.usableSocRatio * 100).toFixed(1))}
          min={50}
          sliderMax={100}
          inputMax={100}
          step={1}
          onChange={(v) => onUpdateBattery('usableSocRatio', Number((v / 100).toFixed(4)))}
        />
      )}

      {matches('寿命状态 soh bol eol') && (
        <div className="flex flex-col gap-1 py-1">
          <div className="flex items-center justify-between gap-2 text-caption">
            <span className="text-2">寿命状态 SOH</span>
            <Segmented
              size="small"
              value={sohMode}
              options={[
                { label: 'BOL 100%', value: 'bol' },
                { label: 'EOL 80%', value: 'eol' },
              ]}
              onChange={(val) => {
                if (val === 'bol') onUpdateBattery('sohRatio', 1.0);
                if (val === 'eol') onUpdateBattery('sohRatio', 0.8);
              }}
            />
          </div>
          <CompactSlider
            label="SOH 精确系数"
            unit="%"
            value={Number((br.sohRatio * 100).toFixed(1))}
            min={60}
            sliderMax={100}
            inputMax={100}
            step={1}
            onChange={(v) => onUpdateBattery('sohRatio', Number((v / 100).toFixed(4)))}
          />
        </div>
      )}

      {matches('电机电控效率 motor inverter efficiency') && (
        <CompactSlider
          label="电机+电控效率 η_m"
          value={br.motorInverterEfficiency}
          min={0.70}
          sliderMax={0.96}
          inputMax={0.96}
          step={0.01}
          onChange={(v) => onUpdateBattery('motorInverterEfficiency', v)}
        />
      )}

      {matches('电池内阻效率 discharge efficiency') && (
        <CompactSlider
          label="电池内阻效率 η_bat"
          value={br.batteryDischargeEfficiency}
          min={0.85}
          sliderMax={1.0}
          inputMax={1.0}
          step={0.01}
          onChange={(v) => onUpdateBattery('batteryDischargeEfficiency', v)}
        />
      )}

      {matches('dcdc 转换效率') && (
        <CompactSlider
          label="DC/DC 转换效率"
          value={br.dcdcEfficiency}
          min={0.75}
          sliderMax={0.96}
          inputMax={0.96}
          step={0.01}
          onChange={(v) => onUpdateBattery('dcdcEfficiency', v)}
        />
      )}

      {matches('再生回收率 regen recovery') && (
        <CompactSlider
          label="启停往返回收率 r_regen"
          unit="%"
          value={Number((br.regenRecoveryRatio * 100).toFixed(0))}
          min={0}
          sliderMax={60}
          inputMax={60}
          step={1}
          onChange={(v) => onUpdateBattery('regenRecoveryRatio', Number((v / 100).toFixed(4)))}
        />
      )}

      {showSharedFootnotes && (
        <div className="mt-1 p-2 rounded surface-inset text-caption text-3 flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span>复用传动效率 η_t（电驱分组）</span>
            <span className="text-2 tabular-nums">{drivetrainEfficiency.toFixed(2)}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>复用最大回馈功率（制动分组）</span>
            <span className="text-2 tabular-nums">{maxRegenPowerKw.toFixed(0)} kW</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default BatteryParamsSection;
