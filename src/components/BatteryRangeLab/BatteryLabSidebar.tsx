import React, { useState } from 'react';
import { Button, Collapse, InputNumber, Segmented, Slider, Switch, Tooltip } from 'antd';
import { MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons';
import SearchInput from '../common/SearchInput';
import {
  DEFAULT_BRAKING_ENV,
  DEFAULT_VEHICLE_PHYSICS,
  createDefaultBatteryRangeState,
} from '../DynamicsSelection/engine/constants';
import type { BatteryRangeState, VehiclePhysicsParams } from '../DynamicsSelection/types';

export interface BatteryLabSidebarProps {
  physics: VehiclePhysicsParams;
  maxRegenPowerKw: number;
  batteryRange: BatteryRangeState;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onUpdatePhysics: <K extends keyof VehiclePhysicsParams>(
    key: K,
    value: VehiclePhysicsParams[K],
  ) => void;
  onUpdateMaxRegenPowerKw: (val: number) => void;
  onUpdateBattery: <K extends keyof BatteryRangeState>(
    key: K,
    value: BatteryRangeState[K],
  ) => void;
}

interface FieldRowProps {
  label: string;
  unit?: string;
  tip?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  precision?: number;
  onChange: (val: number) => void;
}

const FieldRow: React.FC<FieldRowProps> = ({
  label,
  unit,
  tip,
  value,
  min,
  max,
  step,
  precision,
  onChange,
}) => (
  <div className="flex items-center justify-between gap-2 py-1">
    <Tooltip title={tip} mouseEnterDelay={0.4}>
      <span className="text-caption text-2 truncate">{label}</span>
    </Tooltip>
    <div className="flex items-center gap-1 shrink-0">
      <InputNumber
        size="small"
        style={{ width: 80 }}
        value={value}
        min={min}
        max={max}
        step={step}
        precision={precision}
        onChange={(v) => {
          if (typeof v === 'number' && Number.isFinite(v)) onChange(v);
        }}
      />
      <span className="text-caption text-3 w-10 text-left truncate">{unit ?? ''}</span>
    </div>
  </div>
);

interface CompactSliderProps {
  label: string;
  unit?: string;
  tip?: string;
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
  tip,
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
      <Tooltip title={tip} mouseEnterDelay={0.4}>
        <span className="text-2 truncate">
          {label}
          {badge && (
            <span className="ml-1.5 px-1 py-0.5 rounded surface-inset text-3 text-caption">
              {badge}
            </span>
          )}
        </span>
      </Tooltip>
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

const DEFAULT_BR = createDefaultBatteryRangeState();

const BatteryLabSidebar: React.FC<BatteryLabSidebarProps> = ({
  physics,
  maxRegenPowerKw,
  batteryRange: br,
  collapsed,
  onToggleCollapse,
  onUpdatePhysics,
  onUpdateMaxRegenPowerKw,
  onUpdateBattery,
}) => {
  const [query, setQuery] = useState('');
  const [openKeys, setOpenKeys] = useState<string[]>(['core']);

  const trimmedQuery = query.trim().toLowerCase();
  const matches = (keywords: string) =>
    !trimmedQuery || keywords.toLowerCase().includes(trimmedQuery);

  // 搜索穿透：命中折叠区参数时自动展开对应分组
  const advHasMatch =
    trimmedQuery.length > 0 &&
    (matches('滚动阻力系数 f rolling resistance') ||
      matches('风阻系数 cd drag') ||
      matches('迎风面积 a frontal area') ||
      matches('机械传动效率 ηt drivetrain efficiency') ||
      matches('最大回馈功率 regen power kw') ||
      matches('电池自重耦合 mass coupling') ||
      matches('成组能量密度 density wh/kg') ||
      matches('电机电控效率 motor inverter efficiency') ||
      matches('电池内阻效率 discharge efficiency') ||
      matches('dcdc 转换效率') ||
      matches('再生回收率 regen recovery'));

  const effectiveOpenKeys = advHasMatch
    ? Array.from(new Set([...openKeys, 'core', 'advanced']))
    : openKeys;

  // 统计进阶区偏离默认假设的项数，避免“改完忘掉”
  const advModifiedCount = [
    Math.abs(physics.rollingResistance - DEFAULT_VEHICLE_PHYSICS.rollingResistance) > 1e-5,
    Math.abs(physics.dragCoeff - DEFAULT_VEHICLE_PHYSICS.dragCoeff) > 1e-4,
    Math.abs(physics.frontalAreaM2 - DEFAULT_VEHICLE_PHYSICS.frontalAreaM2) > 1e-4,
    Math.abs(physics.drivetrainEfficiency - DEFAULT_VEHICLE_PHYSICS.drivetrainEfficiency) > 1e-4,
    Math.abs(maxRegenPowerKw - DEFAULT_BRAKING_ENV.maxRegenPowerKw) > 1e-4,
    br.enableMassCoupling !== DEFAULT_BR.enableMassCoupling,
    Math.abs(br.packEnergyDensityWhKg - DEFAULT_BR.packEnergyDensityWhKg) > 1e-4,
    Math.abs(br.motorInverterEfficiency - DEFAULT_BR.motorInverterEfficiency) > 1e-4,
    Math.abs(br.batteryDischargeEfficiency - DEFAULT_BR.batteryDischargeEfficiency) > 1e-4,
    Math.abs(br.dcdcEfficiency - DEFAULT_BR.dcdcEfficiency) > 1e-4,
    Math.abs(br.regenRecoveryRatio - DEFAULT_BR.regenRecoveryRatio) > 1e-4,
  ].filter(Boolean).length;

  const effectiveUsableRatioPct = br.usableSocRatio * br.sohRatio * 100;
  const estDeltaMassKg = br.enableMassCoupling
    ? ((br.selectedPackKwh - br.referenceBatteryKwh) * 1000) / br.packEnergyDensityWhKg
    : 0;

  const sohMode =
    Math.abs(br.sohRatio - 1) < 1e-4
      ? 'bol'
      : Math.abs(br.sohRatio - 0.8) < 1e-4
        ? 'eol'
        : 'custom';

  if (collapsed) {
    return (
      <div className="shrink-0 w-10 rounded-lg border border-default surface-container flex flex-col items-center py-2">
        <Tooltip placement="right" title="展开续航参数侧栏">
          <Button
            size="small"
            type="text"
            icon={<MenuUnfoldOutlined />}
            onClick={onToggleCollapse}
          />
        </Tooltip>
      </div>
    );
  }

  return (
    <aside className="shrink-0 w-[308px] min-h-0 rounded-lg border border-default surface-container flex flex-col overflow-hidden">
      <div className="shrink-0 px-3 py-2 border-b border-default flex items-center justify-between">
        <span className="text-body font-medium text-1">续航与电池参数</span>
        <Tooltip title="收起侧栏">
          <Button
            size="small"
            type="text"
            icon={<MenuFoldOutlined />}
            onClick={onToggleCollapse}
          />
        </Tooltip>
      </div>

      {/* 顶部实时折算微摘要 + 快捷过滤 */}
      <div className="shrink-0 px-3 pt-2 pb-2 border-b border-default flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-md surface-inset px-2 py-1.5 flex flex-col">
            <span className="text-caption text-3">综合可用率</span>
            <span className="text-body font-semibold text-1 tabular-nums">
              {effectiveUsableRatioPct.toFixed(1)}%
            </span>
          </div>
          <div className="rounded-md surface-inset px-2 py-1.5 flex flex-col">
            <span className="text-caption text-3">
              {br.enableMassCoupling ? '电池耦合 Δm' : '质量耦合'}
            </span>
            <span className="text-body font-semibold text-1 tabular-nums">
              {br.enableMassCoupling
                ? `${estDeltaMassKg >= 0 ? '+' : ''}${Math.round(estDeltaMassKg)} kg`
                : '已关闭'}
            </span>
          </div>
        </div>

        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="筛选参数（如 SOC、风阻、效率）"
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1.5">
        <Collapse
          size="small"
          ghost
          activeKey={effectiveOpenKeys}
          onChange={(keys) => setOpenKeys(Array.isArray(keys) ? keys.map(String) : [String(keys)])}
          items={[
            {
              key: 'core',
              label: <span className="font-medium text-1">核心起步参数（6 项）</span>,
              children: (
                <div className="flex flex-col gap-0.5">
                  {matches('整备质量 m0 curb weight') && (
                    <FieldRow
                      label="整备质量 m₀"
                      unit="kg"
                      tip="含基准电池包在内的整车整备质量"
                      value={physics.curbWeightKg}
                      min={100}
                      max={35000}
                      step={50}
                      onChange={(v) => onUpdatePhysics('curbWeightKg', v)}
                    />
                  )}
                  {matches('额定载重 mp payload') && (
                    <FieldRow
                      label="额定载重 mₚ"
                      unit="kg"
                      tip="满载工况叠加的有效载荷"
                      value={physics.payloadKg}
                      min={0}
                      max={45000}
                      step={50}
                      onChange={(v) => onUpdatePhysics('payloadKg', v)}
                    />
                  )}
                  {matches('当前检视电量 selected pack kwh') && (
                    <CompactSlider
                      label="当前检视电量"
                      unit="kWh"
                      tip="右侧 KPI 与能耗拆解当前展示的电池包电量"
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
                      tip="整备质量 m₀ 对应的原车电池电量，用于计算换包自重差 Δm"
                      value={br.referenceBatteryKwh}
                      min={5}
                      sliderMax={150}
                      inputMax={1000}
                      step={1}
                      onChange={(v) => onUpdateBattery('referenceBatteryKwh', v)}
                    />
                  )}
                  {matches('可用 soc 窗口 usable') && (
                    <CompactSlider
                      label="可用 SOC 窗口"
                      unit="%"
                      tip="扣除高低电量保护余量后的实际可放电比例"
                      value={Number((br.usableSocRatio * 100).toFixed(1))}
                      min={50}
                      sliderMax={100}
                      inputMax={100}
                      step={1}
                      onChange={(v) =>
                        onUpdateBattery('usableSocRatio', Number((v / 100).toFixed(4)))
                      }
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
                </div>
              ),
            },
            {
              key: 'advanced',
              label: (
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-1">进阶阻力与链路效率</span>
                    {advModifiedCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-brand-weak text-brand text-caption leading-none shrink-0 tabular-nums">
                        已改 {advModifiedCount} 项
                      </span>
                    )}
                  </div>
                  {!effectiveOpenKeys.includes('advanced') && (
                    <span className="text-caption text-3 font-normal truncate tabular-nums">
                      f={physics.rollingResistance.toFixed(3)} · Cd={physics.dragCoeff.toFixed(2)} ·
                      η_m={br.motorInverterEfficiency.toFixed(2)} · {br.packEnergyDensityWhKg}Wh/kg
                    </span>
                  )}
                </div>
              ),
              children: (
                <div className="flex flex-col gap-0.5">
                  {matches('电池自重耦合 mass coupling') && (
                    <div className="flex items-center justify-between py-1.5 text-caption border-b border-default/60 mb-0.5">
                      <Tooltip
                        title="开启后，换更大电池会同步增加车重与滚阻/坡阻，体现真实边际递减"
                        mouseEnterDelay={0.4}
                      >
                        <span className="text-2">电池自重耦合</span>
                      </Tooltip>
                      <Switch
                        size="small"
                        checked={br.enableMassCoupling}
                        onChange={(checked) => onUpdateBattery('enableMassCoupling', checked)}
                      />
                    </div>
                  )}
                  {matches('成组能量密度 density wh/kg') && (
                    <CompactSlider
                      label="成组能量密度 ρ_E"
                      unit="Wh/kg"
                      tip="系统成组级能量密度（非电芯级），LFP 通常 130~160 Wh/kg"
                      value={br.packEnergyDensityWhKg}
                      min={90}
                      sliderMax={220}
                      inputMax={250}
                      step={5}
                      badge="LFP≈145"
                      onChange={(v) => onUpdateBattery('packEnergyDensityWhKg', v)}
                    />
                  )}
                  {matches('滚动阻力系数 f rolling resistance') && (
                    <FieldRow
                      label="滚动阻力系数 f"
                      tip="沥青良好路面约 0.012~0.015，园区/低速胎约 0.015~0.020"
                      value={physics.rollingResistance}
                      min={0.004}
                      max={0.08}
                      step={0.001}
                      precision={4}
                      onChange={(v) => onUpdatePhysics('rollingResistance', v)}
                    />
                  )}
                  {matches('风阻系数 cd drag') && (
                    <FieldRow
                      label="风阻系数 Cd"
                      tip="厢式物流/无人车典型值 0.45~0.65"
                      value={physics.dragCoeff}
                      min={0.15}
                      max={1.2}
                      step={0.02}
                      precision={2}
                      onChange={(v) => onUpdatePhysics('dragCoeff', v)}
                    />
                  )}
                  {matches('迎风面积 a frontal area') && (
                    <FieldRow
                      label="迎风面积 A"
                      unit="m²"
                      tip="车辆正面投影面积"
                      value={physics.frontalAreaM2}
                      min={0.4}
                      max={12}
                      step={0.1}
                      precision={2}
                      onChange={(v) => onUpdatePhysics('frontalAreaM2', v)}
                    />
                  )}
                  {matches('机械传动效率 ηt drivetrain efficiency') && (
                    <FieldRow
                      label="机械传动效率 ηt"
                      tip="减速器与半轴机械传动效率"
                      value={physics.drivetrainEfficiency}
                      min={0.5}
                      max={0.99}
                      step={0.01}
                      precision={2}
                      onChange={(v) => onUpdatePhysics('drivetrainEfficiency', v)}
                    />
                  )}
                  {matches('最大回馈功率 regen power kw') && (
                    <FieldRow
                      label="最大回馈功率"
                      unit="kW"
                      tip="下坡电制动回馈直流母线充电功率上限"
                      value={maxRegenPowerKw}
                      min={0}
                      max={200}
                      step={2}
                      precision={1}
                      onChange={onUpdateMaxRegenPowerKw}
                    />
                  )}
                  {matches('电机电控效率 motor inverter efficiency') && (
                    <CompactSlider
                      label="电机+电控效率 η_m"
                      tip="低速轻载实测常为 0.75~0.85，中高速城配约 0.85~0.92"
                      value={br.motorInverterEfficiency}
                      min={0.7}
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
                      tip="城市加减速工况下制动能量回收折算比例"
                      value={Number((br.regenRecoveryRatio * 100).toFixed(0))}
                      min={0}
                      sliderMax={60}
                      inputMax={60}
                      step={1}
                      onChange={(v) =>
                        onUpdateBattery('regenRecoveryRatio', Number((v / 100).toFixed(4)))
                      }
                    />
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>
    </aside>
  );
};

export default BatteryLabSidebar;
