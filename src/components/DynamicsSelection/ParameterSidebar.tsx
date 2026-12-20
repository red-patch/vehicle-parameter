import React, { useState } from 'react';
import { Collapse, InputNumber, Segmented, Select, Slider, Switch, Tooltip } from 'antd';
import { MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons';
import SearchInput from '../common/SearchInput';
import { DEFAULT_BRAKING_ENV, DEFAULT_VEHICLE_PHYSICS, VEHICLE_PRESETS } from './engine/constants';
import type { RollingResistanceSource } from './useDynamicsParams';
import type {
  BrakeAllocationMode,
  BrakeEnergyMode,
  BrakingEnvParams,
  DriveType,
  DynamicsWorkspaceState,
  SizingBrakeMode,
  SizingTargets,
  TargetAccSpeedKmh,
  VehiclePhysicsParams,
  VehiclePresetId,
} from './types';

export interface ParameterSidebarProps {
  workspace: DynamicsWorkspaceState;
  activeVehiclePresetId: VehiclePresetId | null;
  rollingResistanceSource: RollingResistanceSource;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onUpdatePhysics: <K extends keyof VehiclePhysicsParams>(
    field: K,
    value: VehiclePhysicsParams[K],
  ) => void;
  onUpdateBraking: <K extends keyof BrakingEnvParams>(
    field: K,
    value: BrakingEnvParams[K],
  ) => void;
  onUpdateSizing: <K extends keyof SizingTargets>(field: K, value: SizingTargets[K]) => void;
  onCommitSlider?: () => void;
}

interface SliderRowProps {
  label: string;
  tip?: string;
  unit?: string;
  value: number;
  min: number;
  sliderMax: number;
  inputMax: number;
  step: number;
  badge?: string;
  onChange: (val: number) => void;
  onChangeComplete?: () => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  tip,
  unit,
  value,
  min,
  sliderMax,
  inputMax,
  step,
  badge,
  onChange,
  onChangeComplete,
}) => {
  const labelNode = (
    <span className="text-2 truncate" title={tip ? undefined : label}>
      {label}
      {badge && (
        <span className="ml-1.5 px-1.5 py-0.5 rounded surface-inset text-3 text-[11px]">
          {badge}
        </span>
      )}
    </span>
  );
  return (
    <div className="flex flex-col gap-0.5 py-1">
      <div className="flex items-center justify-between gap-1.5 text-caption">
        {tip ? (
          <Tooltip mouseEnterDelay={0.5} title={tip}>
            {labelNode}
          </Tooltip>
        ) : (
          labelNode
        )}
        <div className="flex items-center gap-1 shrink-0">
          <InputNumber
            size="small"
            variant="filled"
            min={min}
            max={inputMax}
            step={step}
            value={value}
            style={{ width: 74 }}
            onChange={(v) => {
              if (typeof v === 'number' && Number.isFinite(v)) {
                onChange(v);
                onChangeComplete?.();
              }
            }}
          />
          {unit && <span className="text-3 w-7 text-left text-[11px]">{unit}</span>}
        </div>
      </div>
      <Slider
        min={min}
        max={sliderMax}
        step={step}
        value={Math.min(value, sliderMax)}
        tooltip={{ open: false }}
        style={{ margin: '2px 2px 3px' }}
        onChange={(v) => onChange(v)}
        onChangeComplete={() => onChangeComplete?.()}
      />
    </div>
  );
};

const ROLLING_SOURCE_LABEL: Record<RollingResistanceSource, string> = {
  vehicle_preset: '车型',
  road_preset: '路面',
  custom: '手动',
};

const numChanged = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) > eps;

const ParameterSidebar: React.FC<ParameterSidebarProps> = ({
  workspace,
  activeVehiclePresetId,
  rollingResistanceSource,
  collapsed,
  onToggleCollapse,
  onUpdatePhysics,
  onUpdateBraking,
  onUpdateSizing,
  onCommitSlider,
}) => {
  const [sectionTab, setSectionTab] = useState<'physics' | 'targets'>('physics');
  const [search, setSearch] = useState('');
  const [physicsActiveKeys, setPhysicsActiveKeys] = useState<string[]>([
    'mass_core',
    'powertrain',
  ]);
  const [targetsActiveKeys, setTargetsActiveKeys] = useState<string[]>([
    'sizing_targets',
    'l4_braking_core',
  ]);

  const q = search.trim().toLowerCase();
  const matches = (keywords: string) => !q || keywords.toLowerCase().includes(q);

  const { vehiclePhysics: vp, brakingEnv: be, sizingTargets: st } = workspace;
  const baseVp = activeVehiclePresetId
    ? VEHICLE_PRESETS[activeVehiclePresetId].physics
    : DEFAULT_VEHICLE_PHYSICS;

  // 计算默认折叠的高级分组内「已改 N 项」数量
  const cgModifiedCount = [
    numChanged(vp.cgEmptyFromFrontMm, baseVp.cgEmptyFromFrontMm),
    numChanged(vp.cgHeightEmptyMm, baseVp.cgHeightEmptyMm),
    numChanged(vp.payloadCgFromFrontMm, baseVp.payloadCgFromFrontMm),
    numChanged(vp.payloadCgHeightMm, baseVp.payloadCgHeightMm),
  ].filter(Boolean).length;

  const resistanceModifiedCount = [
    numChanged(vp.rollingResistance, baseVp.rollingResistance),
    numChanged(vp.dragCoeff, baseVp.dragCoeff),
    numChanged(vp.frontalAreaM2, baseVp.frontalAreaM2),
    numChanged(vp.rotationalMassFactor, baseVp.rotationalMassFactor),
  ].filter(Boolean).length;

  const brakingAdvModifiedCount = [
    numChanged(be.senseDelayMs, DEFAULT_BRAKING_ENV.senseDelayMs),
    numChanged(be.actDelayMs, DEFAULT_BRAKING_ENV.actDelayMs),
    numChanged(be.pressureRiseMs, DEFAULT_BRAKING_ENV.pressureRiseMs),
    be.brakeAllocationMode !== DEFAULT_BRAKING_ENV.brakeAllocationMode,
    be.brakeAllocationMode === 'fixed_ratio' &&
      numChanged(be.frontBrakeRatio, DEFAULT_BRAKING_ENV.frontBrakeRatio),
    be.brakeEnergyMode !== DEFAULT_BRAKING_ENV.brakeEnergyMode,
    be.includeBrakeRollingResistance !== DEFAULT_BRAKING_ENV.includeBrakeRollingResistance,
  ].filter(Boolean).length;

  // 搜索命中时自动展开对应分组
  const effectivePhysicsKeys = q
    ? ['mass_core', 'powertrain', 'cg_detail', 'resistance']
    : physicsActiveKeys;
  const effectiveTargetsKeys = q
    ? ['sizing_targets', 'l4_braking_core', 'l4_braking_adv']
    : targetsActiveKeys;

  if (collapsed) {
    return (
      <div className="shrink-0 w-10 border-r border-default surface-container flex flex-col items-center py-2.5">
        <Tooltip placement="right" title="展开参数栏">
          <button
            type="button"
            aria-label="展开参数控制栏"
            onClick={onToggleCollapse}
            className="w-7 h-7 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-[var(--surface-hover)] transition-colors"
          >
            <MenuUnfoldOutlined />
          </button>
        </Tooltip>
      </div>
    );
  }

  return (
    <aside className="shrink-0 w-[296px] min-h-0 border-r border-default surface-container flex flex-col overflow-hidden">
      <div className="shrink-0 px-3 py-2.5 border-b border-default flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Segmented
            size="small"
            block
            className="flex-1 min-w-0"
            value={sectionTab}
            options={[
              {
                value: 'physics',
                title: '',
                label: (
                  <Tooltip mouseEnterDelay={0.5} title="配置质量、质心、电驱与行驶阻力等车辆基础参数">
                    <span>整车参数</span>
                  </Tooltip>
                ),
              },
              {
                value: 'targets',
                title: '',
                label: (
                  <Tooltip mouseEnterDelay={0.5} title="设定爬坡、加速、极速选型目标及 L4 制动与路面约束">
                    <span>目标约束</span>
                  </Tooltip>
                ),
              },
            ]}
            onChange={(v) => setSectionTab(v as 'physics' | 'targets')}
          />
          <Tooltip title="折叠参数栏">
            <button
              type="button"
              aria-label="折叠参数控制栏"
              onClick={onToggleCollapse}
              className="w-7 h-7 shrink-0 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-[var(--surface-hover)] transition-colors"
            >
              <MenuFoldOutlined />
            </button>
          </Tooltip>
        </div>

        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="搜索参数（如扭矩、质心、AEB）"
          width="fluid"
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1.5">
        {sectionTab === 'physics' ? (
          <Collapse
            size="small"
            ghost
            activeKey={effectivePhysicsKeys}
            onChange={(keys) => {
              if (!q) {
                setPhysicsActiveKeys(Array.isArray(keys) ? keys.map(String) : [String(keys)]);
              }
            }}
            items={[
              {
                key: 'mass_core',
                label: <span className="text-caption font-semibold text-1">质量与轴距</span>,
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('整备质量 curb weight m0') && (
                      <SliderRow
                        label="整备质量"
                        unit="kg"
                        value={vp.curbWeightKg}
                        min={300}
                        sliderMax={4500}
                        inputMax={35000}
                        step={50}
                        onChange={(v) => onUpdatePhysics('curbWeightKg', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('额定载重 payload mp') && (
                      <SliderRow
                        label="额定载重"
                        unit="kg"
                        value={vp.payloadKg}
                        min={0}
                        sliderMax={3500}
                        inputMax={45000}
                        step={50}
                        onChange={(v) => onUpdatePhysics('payloadKg', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('轴距 wheelbase L') && (
                      <SliderRow
                        label="轴距"
                        unit="mm"
                        value={vp.wheelbaseMm}
                        min={1200}
                        sliderMax={4500}
                        inputMax={8000}
                        step={10}
                        onChange={(v) => onUpdatePhysics('wheelbaseMm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                  </div>
                ),
              },
              {
                key: 'powertrain',
                label: <span className="text-caption font-semibold text-1">电驱与传动</span>,
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('驱动形式 fwd rwd awd drive') && (
                      <div className="flex items-center justify-between py-1 text-caption">
                        <span className="text-2">驱动形式</span>
                        <Segmented
                          size="small"
                          value={vp.driveType}
                          options={[
                            {
                              value: 'FWD',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="前轮驱动，结构紧凑成本低，适合轻载平路">
                                  <span>FWD</span>
                                </Tooltip>
                              ),
                            },
                            {
                              value: 'RWD',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="后轮驱动，载重与爬坡附着更优">
                                  <span>RWD</span>
                                </Tooltip>
                              ),
                            },
                            {
                              value: 'AWD',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="全轮驱动，前后轴协同驱动">
                                  <span>AWD</span>
                                </Tooltip>
                              ),
                            },
                          ]}
                          onChange={(v) => {
                            onUpdatePhysics('driveType', v as DriveType);
                            onCommitSlider?.();
                          }}
                        />
                      </div>
                    )}
                    {matches('峰值功率 peak power kw') && (
                      <SliderRow
                        label="峰值功率"
                        unit="kW"
                        value={vp.motorPeakPowerKw}
                        min={5}
                        sliderMax={250}
                        inputMax={1000}
                        step={1}
                        onChange={(v) => onUpdatePhysics('motorPeakPowerKw', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('额定功率 rated power kw') && (
                      <SliderRow
                        label="额定功率"
                        unit="kW"
                        value={vp.motorRatedPowerKw}
                        min={3}
                        sliderMax={150}
                        inputMax={600}
                        step={1}
                        onChange={(v) => onUpdatePhysics('motorRatedPowerKw', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('峰值扭矩 peak torque nm') && (
                      <SliderRow
                        label="峰值扭矩"
                        unit="N·m"
                        value={vp.motorPeakTorqueNm}
                        min={20}
                        sliderMax={600}
                        inputMax={3500}
                        step={5}
                        onChange={(v) => onUpdatePhysics('motorPeakTorqueNm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('额定扭矩 rated torque nm') && (
                      <SliderRow
                        label="额定扭矩"
                        unit="N·m"
                        value={vp.motorRatedTorqueNm}
                        min={10}
                        sliderMax={350}
                        inputMax={2000}
                        step={5}
                        onChange={(v) => onUpdatePhysics('motorRatedTorqueNm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('最高转速 max rpm') && (
                      <SliderRow
                        label="最高转速"
                        unit="rpm"
                        value={vp.motorMaxRpm}
                        min={3000}
                        sliderMax={18000}
                        inputMax={25000}
                        step={100}
                        onChange={(v) => onUpdatePhysics('motorMaxRpm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('主减速比 gear ratio ig') && (
                      <SliderRow
                        label="主减速比"
                        value={vp.gearRatio}
                        min={3.0}
                        sliderMax={25.0}
                        inputMax={45.0}
                        step={0.1}
                        onChange={(v) => onUpdatePhysics('gearRatio', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('传动效率 efficiency eta') && (
                      <SliderRow
                        label="传动总效率"
                        value={vp.drivetrainEfficiency}
                        min={0.75}
                        sliderMax={0.98}
                        inputMax={0.99}
                        step={0.01}
                        onChange={(v) => onUpdatePhysics('drivetrainEfficiency', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('轮胎半径 wheel radius rw') && (
                      <SliderRow
                        label="车轮滚动半径"
                        unit="mm"
                        value={vp.wheelRadiusMm}
                        min={180}
                        sliderMax={550}
                        inputMax={700}
                        step={1}
                        onChange={(v) => onUpdatePhysics('wheelRadiusMm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                  </div>
                ),
              },
              {
                key: 'cg_detail',
                label: (
                  <div className="flex flex-col gap-0.5 pr-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-caption font-semibold text-1">质心与载荷坐标</span>
                      {cgModifiedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-brand-weak text-brand text-[11px] leading-none tabular-nums">
                          已改 {cgModifiedCount} 项
                        </span>
                      )}
                    </div>
                    {!effectivePhysicsKeys.includes('cg_detail') && (
                      <span className="text-[11px] text-3 tabular-nums truncate">
                        空载 a₀ {vp.cgEmptyFromFrontMm} · h {vp.cgHeightEmptyMm} mm
                      </span>
                    )}
                  </div>
                ),
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('空载质心距前轴 a0 cg') && (
                      <SliderRow
                        label="空载质心距前轴"
                        unit="mm"
                        value={vp.cgEmptyFromFrontMm}
                        min={400}
                        sliderMax={3500}
                        inputMax={6000}
                        step={10}
                        onChange={(v) => onUpdatePhysics('cgEmptyFromFrontMm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('空载质心高 hg0 cg') && (
                      <SliderRow
                        label="空载质心高"
                        unit="mm"
                        value={vp.cgHeightEmptyMm}
                        min={300}
                        sliderMax={1400}
                        inputMax={2200}
                        step={10}
                        onChange={(v) => onUpdatePhysics('cgHeightEmptyMm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('载荷质心距前轴 ap payload cg') && (
                      <SliderRow
                        label="载荷中心距前轴"
                        unit="mm"
                        value={vp.payloadCgFromFrontMm}
                        min={400}
                        sliderMax={4000}
                        inputMax={6500}
                        step={10}
                        onChange={(v) => onUpdatePhysics('payloadCgFromFrontMm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('载荷质心高 hgp payload cg') && (
                      <SliderRow
                        label="载荷质心高"
                        unit="mm"
                        value={vp.payloadCgHeightMm}
                        min={400}
                        sliderMax={1800}
                        inputMax={2800}
                        step={10}
                        onChange={(v) => onUpdatePhysics('payloadCgHeightMm', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                  </div>
                ),
              },
              {
                key: 'resistance',
                label: (
                  <div className="flex flex-col gap-0.5 pr-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-caption font-semibold text-1">行驶阻力与惯量</span>
                      {resistanceModifiedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-brand-weak text-brand text-[11px] leading-none tabular-nums">
                          已改 {resistanceModifiedCount} 项
                        </span>
                      )}
                    </div>
                    {!effectivePhysicsKeys.includes('resistance') && (
                      <span className="text-[11px] text-3 tabular-nums truncate">
                        f={vp.rollingResistance.toFixed(3)} · Cd {vp.dragCoeff.toFixed(2)} · A{' '}
                        {vp.frontalAreaM2.toFixed(2)} m²
                      </span>
                    )}
                  </div>
                ),
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('滚阻 rolling resistance f') && (
                      <SliderRow
                        label="滚阻系数"
                        tip="轮胎与路面滚动阻力系数 f，沥青路面通常为 0.010–0.015"
                        value={vp.rollingResistance}
                        min={0.006}
                        sliderMax={0.03}
                        inputMax={0.08}
                        step={0.001}
                        badge={ROLLING_SOURCE_LABEL[rollingResistanceSource]}
                        onChange={(v) => onUpdatePhysics('rollingResistance', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('风阻系数 drag cd') && (
                      <SliderRow
                        label="风阻系数 Cd"
                        tip="空气动力学阻力系数，数值越小高速风阻越低"
                        value={vp.dragCoeff}
                        min={0.25}
                        sliderMax={0.85}
                        inputMax={1.2}
                        step={0.01}
                        onChange={(v) => onUpdatePhysics('dragCoeff', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('迎风面积 frontal area A') && (
                      <SliderRow
                        label="迎风面积"
                        unit="m²"
                        value={vp.frontalAreaM2}
                        min={0.8}
                        sliderMax={6.5}
                        inputMax={12.0}
                        step={0.05}
                        onChange={(v) => onUpdatePhysics('frontalAreaM2', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('旋转质量系数 rotational delta') && (
                      <SliderRow
                        label="旋转质量系数"
                        tip="计入电机与车轮旋转惯量的等效质量放大系数 δ"
                        value={vp.rotationalMassFactor}
                        min={1.02}
                        sliderMax={1.15}
                        inputMax={1.3}
                        step={0.01}
                        onChange={(v) => onUpdatePhysics('rotationalMassFactor', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                  </div>
                ),
              },
            ]}
          />
        ) : (
          <Collapse
            size="small"
            ghost
            activeKey={effectiveTargetsKeys}
            onChange={(keys) => {
              if (!q) {
                setTargetsActiveKeys(Array.isArray(keys) ? keys.map(String) : [String(keys)]);
              }
            }}
            items={[
              {
                key: 'sizing_targets',
                label: <span className="text-caption font-semibold text-1">动力选型目标</span>,
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('峰值爬坡 peak grade') && (
                      <SliderRow
                        label="峰值爬坡度"
                        unit="%"
                        value={st.targetPeakGradePct}
                        min={5}
                        sliderMax={45}
                        inputMax={60}
                        step={1}
                        onChange={(v) => onUpdateSizing('targetPeakGradePct', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('峰值爬坡车速 peak climb speed') && (
                      <SliderRow
                        label="峰值爬坡车速"
                        unit="km/h"
                        value={st.targetPeakClimbSpeedKmh}
                        min={3}
                        sliderMax={30}
                        inputMax={50}
                        step={1}
                        onChange={(v) => onUpdateSizing('targetPeakClimbSpeedKmh', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('持续爬坡 sustained grade') && (
                      <SliderRow
                        label="持续爬坡度"
                        unit="%"
                        value={st.targetSustainedGradePct}
                        min={2}
                        sliderMax={25}
                        inputMax={40}
                        step={1}
                        onChange={(v) => onUpdateSizing('targetSustainedGradePct', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('持续爬坡车速 sustained climb speed') && (
                      <SliderRow
                        label="持续爬坡车速"
                        unit="km/h"
                        value={st.targetSustainedClimbSpeedKmh}
                        min={10}
                        sliderMax={60}
                        inputMax={80}
                        step={1}
                        onChange={(v) => onUpdateSizing('targetSustainedClimbSpeedKmh', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('最高车速 vmax target speed') && (
                      <SliderRow
                        label="目标最高车速"
                        unit="km/h"
                        value={st.targetMaxSpeedKmh}
                        min={15}
                        sliderMax={120}
                        inputMax={160}
                        step={5}
                        onChange={(v) => onUpdateSizing('targetMaxSpeedKmh', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('极速坡度 vmax grade') && (
                      <SliderRow
                        label="极速考核坡度"
                        unit="%"
                        value={st.targetVmaxGradePct}
                        min={0}
                        sliderMax={10}
                        inputMax={20}
                        step={1}
                        onChange={(v) => onUpdateSizing('targetVmaxGradePct', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('加速目标 speed accel') && (
                      <div className="flex items-center justify-between py-1 text-caption">
                        <Tooltip mouseEnterDelay={0.5} title="起步加速考核的终止车速（km/h）">
                          <span className="text-2">加速末速</span>
                        </Tooltip>
                        <Segmented
                          size="small"
                          value={st.targetAccSpeedKmh}
                          options={[
                            { label: '0–30', value: 30, title: '' },
                            { label: '0–50', value: 50, title: '' },
                            { label: '0–80', value: 80, title: '' },
                          ]}
                          onChange={(v) => {
                            onUpdateSizing('targetAccSpeedKmh', v as TargetAccSpeedKmh);
                            onCommitSlider?.();
                          }}
                        />
                      </div>
                    )}
                    {matches('加速时间 accel time') && (
                      <SliderRow
                        label="目标加速时间"
                        unit="s"
                        value={st.targetAccTimeSec}
                        min={2.0}
                        sliderMax={20.0}
                        inputMax={60.0}
                        step={0.5}
                        onChange={(v) => onUpdateSizing('targetAccTimeSec', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('制动选型基准 mode aeb mrm normal') && (
                      <div className="flex items-center justify-between py-1 text-caption">
                        <Tooltip mouseEnterDelay={0.5} title="反向选型校验制动距离时采用的默认制动工况">
                          <span className="text-2">制动基准</span>
                        </Tooltip>
                        <Select
                          size="small"
                          variant="filled"
                          value={st.sizingBrakeMode}
                          style={{ width: 112 }}
                          options={[
                            { label: 'AEB 急刹', value: 'aeb', title: '', tip: '自动紧急制动极限刹停工况（AEB）' },
                            { label: 'MRM 降级', value: 'mrm', title: '', tip: '最小风险策略安全靠边降级工况（MRM）' },
                            { label: '常规制动', value: 'normal', title: '', tip: '日常舒适减速度制动工况' },
                          ]}
                          optionRender={(option) => (
                            <Tooltip mouseEnterDelay={0.5} placement="right" title={(option.data as { tip?: string }).tip}>
                              <div className="w-full">{option.label}</div>
                            </Tooltip>
                          )}
                          onChange={(v) => {
                            onUpdateSizing('sizingBrakeMode', v as SizingBrakeMode);
                            onCommitSlider?.();
                          }}
                        />
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: 'l4_braking_core',
                label: <span className="text-caption font-semibold text-1">L4 制动与路面核心</span>,
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('附着系数 mu friction') && (
                      <SliderRow
                        label="路面附着系数 μ"
                        tip="轮胎与路面最大附着系数（干沥青约 0.8，湿滑约 0.4）"
                        value={be.roadFrictionMu}
                        min={0.15}
                        sliderMax={1.0}
                        inputMax={1.1}
                        step={0.05}
                        onChange={(v) => onUpdateBraking('roadFrictionMu', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('aeb 减速度 decel') && (
                      <SliderRow
                        label="AEB 减速度"
                        tip="自动紧急制动（AEB）触发时的目标制动减速度"
                        unit="m/s²"
                        value={be.brakeAebDecelMs2}
                        min={3.0}
                        sliderMax={9.0}
                        inputMax={10.0}
                        step={0.1}
                        onChange={(v) => onUpdateBraking('brakeAebDecelMs2', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('mrm 减速度 decel') && (
                      <SliderRow
                        label="MRM 减速度"
                        tip="最小风险策略（MRM）自动驾驶安全降级靠边减速度"
                        unit="m/s²"
                        value={be.brakeMrmDecelMs2}
                        min={1.5}
                        sliderMax={6.0}
                        inputMax={8.0}
                        step={0.1}
                        onChange={(v) => onUpdateBraking('brakeMrmDecelMs2', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('常规制动 normal decel') && (
                      <SliderRow
                        label="常规减速度"
                        unit="m/s²"
                        value={be.brakeNormalDecelMs2}
                        min={0.5}
                        sliderMax={4.0}
                        inputMax={6.0}
                        step={0.1}
                        onChange={(v) => onUpdateBraking('brakeNormalDecelMs2', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('制动初速 initial speed') && (
                      <SliderRow
                        label="制动考核初速"
                        unit="km/h"
                        value={be.brakeInitialSpeedKmh}
                        min={10}
                        sliderMax={120}
                        inputMax={160}
                        step={5}
                        onChange={(v) => onUpdateBraking('brakeInitialSpeedKmh', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('感知有效距离 sense range') && (
                      <SliderRow
                        label="感知有效距离"
                        unit="m"
                        value={be.senseRangeM}
                        min={10}
                        sliderMax={200}
                        inputMax={300}
                        step={5}
                        onChange={(v) => onUpdateBraking('senseRangeM', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('下坡坡度 downhill grade') && (
                      <SliderRow
                        label="下坡坡度"
                        unit="%"
                        value={be.downhillGradePct}
                        min={0}
                        sliderMax={25}
                        inputMax={40}
                        step={1}
                        onChange={(v) => onUpdateBraking('downhillGradePct', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                  </div>
                ),
              },
              {
                key: 'l4_braking_adv',
                label: (
                  <div className="flex flex-col gap-0.5 pr-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-caption font-semibold text-1">延迟链、分配与热能口径</span>
                      {brakingAdvModifiedCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-brand-weak text-brand text-[11px] leading-none tabular-nums">
                          已改 {brakingAdvModifiedCount} 项
                        </span>
                      )}
                    </div>
                    {!effectiveTargetsKeys.includes('l4_braking_adv') && (
                      <span className="text-[11px] text-3 tabular-nums truncate">
                        延迟 {be.senseDelayMs}+{be.actDelayMs}+{be.pressureRiseMs} ms ·{' '}
                        {be.brakeAllocationMode === 'ideal_ebd' ? '理想 EBD' : '固定比'}
                      </span>
                    )}
                  </div>
                ),
                children: (
                  <div className="flex flex-col gap-0.5">
                    {matches('感知延迟 sense delay') && (
                      <SliderRow
                        label="感知决策延迟"
                        tip="传感器感知障碍物到规划输出制动指令的耗时"
                        unit="ms"
                        value={be.senseDelayMs}
                        min={50}
                        sliderMax={500}
                        inputMax={1000}
                        step={10}
                        onChange={(v) => onUpdateBraking('senseDelayMs', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('执行延迟 act delay') && (
                      <SliderRow
                        label="线控执行延迟"
                        tip="制动指令到线控制动执行器开始响应的耗时"
                        unit="ms"
                        value={be.actDelayMs}
                        min={20}
                        sliderMax={300}
                        inputMax={500}
                        step={10}
                        onChange={(v) => onUpdateBraking('actDelayMs', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('建压时间 pressure rise') && (
                      <SliderRow
                        label="建压爬坡时间"
                        tip="制动力从零建立至目标减速度所需的建压时间"
                        unit="ms"
                        value={be.pressureRiseMs}
                        min={50}
                        sliderMax={500}
                        inputMax={1000}
                        step={10}
                        onChange={(v) => onUpdateBraking('pressureRiseMs', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('分配模式 ebd fixed ratio') && (
                      <div className="flex items-center justify-between py-1 text-caption">
                        <span className="text-2">制动力分配</span>
                        <Segmented
                          size="small"
                          value={be.brakeAllocationMode}
                          options={[
                            {
                              value: 'ideal_ebd',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="按轴荷理想比例分配前后轴制动力（EBD）">
                                  <span>理想 EBD</span>
                                </Tooltip>
                              ),
                            },
                            {
                              value: 'fixed_ratio',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="按设定的固定比例分配前后轴制动力">
                                  <span>固定比</span>
                                </Tooltip>
                              ),
                            },
                          ]}
                          onChange={(v) => {
                            onUpdateBraking('brakeAllocationMode', v as BrakeAllocationMode);
                            onCommitSlider?.();
                          }}
                        />
                      </div>
                    )}
                    {be.brakeAllocationMode === 'fixed_ratio' && matches('前轴分配比 front brake ratio') && (
                      <SliderRow
                        label="前轴分配比"
                        value={be.frontBrakeRatio}
                        min={0.4}
                        sliderMax={0.85}
                        inputMax={0.9}
                        step={0.01}
                        onChange={(v) => onUpdateBraking('frontBrakeRatio', v)}
                        onChangeComplete={onCommitSlider}
                      />
                    )}
                    {matches('电制动 energy mode regen') && (
                      <div className="flex items-center justify-between py-1 text-caption">
                        <span className="text-2">热能口径</span>
                        <Segmented
                          size="small"
                          value={be.brakeEnergyMode}
                          options={[
                            {
                              value: 'mechanical_only',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="制动能量全由机械制动吸收，偏保守校核热负荷">
                                  <span>纯机械</span>
                                </Tooltip>
                              ),
                            },
                            {
                              value: 'regen_blended',
                              title: '',
                              label: (
                                <Tooltip mouseEnterDelay={0.5} title="扣除再生回馈后，仅按剩余机械制动能量校核">
                                  <span>电制动混合</span>
                                </Tooltip>
                              ),
                            },
                          ]}
                          onChange={(v) => {
                            onUpdateBraking('brakeEnergyMode', v as BrakeEnergyMode);
                            onCommitSlider?.();
                          }}
                        />
                      </div>
                    )}
                    {matches('制动滚阻 include rolling') && (
                      <div className="flex items-center justify-between py-1 text-caption">
                        <span className="text-2">计入滚动阻力</span>
                        <Switch
                          size="small"
                          checked={be.includeBrakeRollingResistance}
                          onChange={(checked) => {
                            onUpdateBraking('includeBrakeRollingResistance', checked);
                            onCommitSlider?.();
                          }}
                        />
                      </div>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </div>
    </aside>
  );
};

export default ParameterSidebar;
