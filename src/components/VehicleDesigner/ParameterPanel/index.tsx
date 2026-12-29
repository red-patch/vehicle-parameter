import { useEffect, useMemo, useRef, useState } from 'react';
import { Input, Segmented, Select, Switch } from 'antd';
import SearchInput from '../../common/SearchInput';
import { CARGO_UNIT_SPECS, REGULATION_PROFILES } from '../engine/presets';
import ConstraintControls from './ConstraintControls';
import ParamRow from './ParamRow';
import { SLIDER_PARAM_LIST, type SliderParamMeta } from './paramDefs';
import SensorKitPanel from './SensorKitPanel';
import type { SensorKitConfig } from '../sensorKit/types';
import type {
  CargoUnitId,
  DerivedMetrics,
  DesignerDomain,
  HealthIssue,
  LinkageDelta,
  RegulationProfileId,
  VehicleParams,
} from '../types';

interface ParameterPanelProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  activeDomain: DesignerDomain;
  onDomainChange: (d: DesignerDomain) => void;
  focusedParamKey: keyof VehicleParams | null;
  recentDeltas: LinkageDelta[];
  highlightedKeys: Set<string>;
  healthIssues: HealthIssue[];
  onPreview: (key: keyof VehicleParams, value: number | string | boolean | null) => void;
  onCommitSlider: () => void;
  onCommitChange: (key: keyof VehicleParams, value: number | string | boolean | null) => void;
  onTireChange: (val: string) => void;
  onSolveTargetVolume: (targetVolumeM3: number) => void;
  selectedSensorId: string | null;
  onSelectSensor: (sensorId: string | null) => void;
  onPreviewSensorKit: (next: SensorKitConfig) => void;
  onCommitSensorKit: (next: SensorKitConfig, reason?: string) => void;
}

const DOMAIN_OPTIONS: Array<{ label: string; value: DesignerDomain }> = [
  { label: '几何', value: 'geometry' },
  { label: '三电', value: 'powertrain' },
  { label: '机动', value: 'dynamics' },
  { label: '感知', value: 'perception' },
  { label: '法规', value: 'cargo' },
];

const LEGACY_PERCEPTION_KEYS = new Set<keyof VehicleParams>([
  'lidarSetbackMm',
  'lidarVfovDownDeg',
]);

const ParameterPanel = ({
  params,
  derived,
  activeDomain,
  onDomainChange,
  focusedParamKey,
  recentDeltas,
  highlightedKeys,
  healthIssues,
  onPreview,
  onCommitSlider,
  onCommitChange,
  onTireChange,
  onSolveTargetVolume,
  selectedSensorId,
  onSelectSensor,
  onPreviewSensorKit,
  onCommitSensorKit,
}: ParameterPanelProps) => {
  const [searchQuery, setSearchQuery] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const deltaByKey = useMemo(
    () => new Map(recentDeltas.map(d => [d.key, d])),
    [recentDeltas],
  );
  const alertKeys = useMemo(
    () => new Set(healthIssues.filter(i => i.severity === 'error').map(i => i.targetKey)),
    [healthIssues],
  );

  // 点击体检条目定位时自动滚动至目标参数行
  useEffect(() => {
    if (!focusedParamKey || !scrollContainerRef.current) return;
    const el = scrollContainerRef.current.querySelector(
      `[data-param-key="${String(focusedParamKey)}"]`,
    );
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusedParamKey, activeDomain]);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const hasMultiSensorKit = params.sensorKit !== undefined;

  const visibleSliders = useMemo(() => {
    const baseList = hasMultiSensorKit
      ? SLIDER_PARAM_LIST.filter(item => !LEGACY_PERCEPTION_KEYS.has(item.key))
      : SLIDER_PARAM_LIST;

    if (trimmedQuery) {
      return baseList.filter(
        item =>
          item.label.toLowerCase().includes(trimmedQuery) ||
          String(item.key).toLowerCase().includes(trimmedQuery),
      );
    }
    if (activeDomain === 'perception') {
      return [];
    }
    return baseList.filter(item => item.domain === activeDomain);
  }, [activeDomain, trimmedQuery, hasMultiSensorKit]);

  const legacyPerceptionSliders = useMemo(
    () => SLIDER_PARAM_LIST.filter(item => LEGACY_PERCEPTION_KEYS.has(item.key)),
    [],
  );

  const renderSlider = (meta: SliderParamMeta) => (
    <ParamRow
      key={String(meta.key)}
      paramKey={String(meta.key)}
      label={meta.label}
      value={Number(params[meta.key] ?? 0)}
      unit={meta.unit}
      min={meta.min}
      max={meta.max}
      step={meta.step}
      formulaHint={meta.formulaHint}
      alert={alertKeys.has(meta.key)}
      focused={focusedParamKey === meta.key}
      highlightedDelta={
        highlightedKeys.has(String(meta.key)) ? deltaByKey.get(String(meta.key)) : undefined
      }
      onPreview={v => onPreview(meta.key, v)}
      onCommitSlider={onCommitSlider}
      onCommitInput={v => onCommitChange(meta.key, v)}
    />
  );

  const causalPreview = recentDeltas.slice(0, 3);

  return (
    <div data-lab-sidebar="params" className="w-[308px] xl:w-[356px] shrink-0 surface-container border-r border-default flex flex-col min-h-0">
      {/* 顶部域切换 + 全局参数检索 */}
      <div className="p-3 border-b border-default flex flex-col gap-2 shrink-0">
        <Segmented
          block
          size="small"
          value={activeDomain}
          onChange={v => onDomainChange(v as DesignerDomain)}
          options={DOMAIN_OPTIONS}
        />
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="搜索全部 30+ 整车参数…"
          width="fluid"
        />
      </div>

      {/* 中部参数列表 */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
        {!trimmedQuery && activeDomain === 'geometry' && (
          <ConstraintControls
            params={params}
            onCommitChange={onCommitChange}
            onSolveTargetVolume={onSolveTargetVolume}
          />
        )}

        {!trimmedQuery && activeDomain === 'dynamics' && (
          <div
            className="rounded-lg border border-default p-2.5 flex flex-col gap-2"
            style={{ background: 'var(--surface-3)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
                四轮反向转向 (4WS)
              </span>
              <Switch
                size="small"
                checked={params.isFourWheelSteer}
                onChange={checked => onCommitChange('isFourWheelSteer', checked)}
              />
            </div>
          </div>
        )}

        {!trimmedQuery && activeDomain === 'perception' && (
          <>
            <SensorKitPanel
              params={params}
              selectedSensorId={selectedSensorId}
              onSelectSensor={onSelectSensor}
              onPreviewSensorKit={onPreviewSensorKit}
              onCommitSensorKit={onCommitSensorKit}
            />
            {!hasMultiSensorKit && (
              <div
                className="rounded-lg border border-default p-2.5 flex flex-col gap-2"
                style={{ background: 'var(--surface-3)' }}
              >
                <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
                  旧版单雷达兼容参数
                </span>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2" style={{ fontSize: 'var(--fs-aux)' }}>
                    前向近场补盲雷达
                  </span>
                  <Switch
                    size="small"
                    checked={params.hasFrontBlindLidar}
                    onChange={checked => onCommitChange('hasFrontBlindLidar', checked)}
                  />
                </div>
                {legacyPerceptionSliders.map(renderSlider)}
              </div>
            )}
          </>
        )}

        {!trimmedQuery && activeDomain === 'cargo' && (
          <div
            className="rounded-lg border border-default p-2.5 flex flex-col gap-2.5"
            style={{ background: 'var(--surface-3)' }}
          >
            <div className="flex flex-col gap-1">
              <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
                标准载具（俯视/侧视实时排布）
              </span>
              <Select
                size="small"
                value={params.cargoUnitType}
                onChange={v => onCommitChange('cargoUnitType', v as CargoUnitId)}
                options={(Object.keys(CARGO_UNIT_SPECS) as CargoUnitId[]).map(k => ({
                  value: k,
                  label: CARGO_UNIT_SPECS[k].name,
                }))}
              />
              <span className="text-3 tabular-nums" style={{ fontSize: 'var(--fs-caption)' }}>
                最优方案：{derived.packingCols} 列 × {derived.packingRows} 行 ×{' '}
                {derived.packingLayers} 层 = {derived.packingTotal} 件（利用率{' '}
                {derived.packingUtilizationPct}%）
              </span>
            </div>

            <div className="pt-2 border-t border-default flex flex-col gap-1">
              <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
                法规场景红线预设
              </span>
              <Select
                size="small"
                value={params.regulationProfile}
                onChange={v => onCommitChange('regulationProfile', v as RegulationProfileId)}
                options={(Object.keys(REGULATION_PROFILES) as RegulationProfileId[]).map(k => ({
                  value: k,
                  label: REGULATION_PROFILES[k].name,
                }))}
              />
              <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                {REGULATION_PROFILES[params.regulationProfile].description}
              </span>
              {params.regulationProfile === 'custom' && (
                <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                  <ParamRow
                    paramKey="customRegMaxLength"
                    label="限长"
                    value={params.customRegMaxLength}
                    unit="mm"
                    min={2500}
                    max={7000}
                    step={50}
                    onPreview={v => onPreview('customRegMaxLength', v)}
                    onCommitSlider={onCommitSlider}
                    onCommitInput={v => onCommitChange('customRegMaxLength', v)}
                  />
                  <ParamRow
                    paramKey="customRegMaxWidth"
                    label="限宽"
                    value={params.customRegMaxWidth}
                    unit="mm"
                    min={1100}
                    max={2600}
                    step={50}
                    onPreview={v => onPreview('customRegMaxWidth', v)}
                    onCommitSlider={onCommitSlider}
                    onCommitInput={v => onCommitChange('customRegMaxWidth', v)}
                  />
                  <ParamRow
                    paramKey="customRegMaxHeight"
                    label="限高"
                    value={params.customRegMaxHeight}
                    unit="mm"
                    min={1600}
                    max={4000}
                    step={50}
                    onPreview={v => onPreview('customRegMaxHeight', v)}
                    onCommitSlider={onCommitSlider}
                    onCommitInput={v => onCommitChange('customRegMaxHeight', v)}
                  />
                  <ParamRow
                    paramKey="customRegMaxGvw"
                    label="限重"
                    value={params.customRegMaxGvw}
                    unit="kg"
                    min={1000}
                    max={6000}
                    step={100}
                    onPreview={v => onPreview('customRegMaxGvw', v)}
                    onCommitSlider={onCommitSlider}
                    onCommitInput={v => onCommitChange('customRegMaxGvw', v)}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {visibleSliders.map(renderSlider)}

        {/* 轮胎规格文本输入（位于几何域或搜索命中时显示） */}
        {(activeDomain === 'geometry' ||
          (trimmedQuery && '轮胎规格 tirespec'.includes(trimmedQuery))) && (
          <div
            data-param-key="tireSpec"
            className="rounded-lg border border-default px-2.5 py-2"
            style={{ background: 'var(--surface-2)' }}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-1 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
                轮胎规格（联动轮径/胎宽/爬坡）
              </span>
              <span
                className="text-brand font-mono tabular-nums"
                style={{ fontSize: 'var(--fs-caption)' }}
              >
                R={Math.round(params.wheelRadius)} / W={derived.tireWidth}mm
              </span>
            </div>
            <Input
              size="small"
              value={params.tireSpec}
              onChange={e => onTireChange(e.target.value)}
              placeholder="如 195/70R15LT 或 215/75R16LT"
              style={{ fontFamily: 'var(--font-mono)' }}
            />
          </div>
        )}
      </div>

      {/* 底部极简联动因果条 */}
      <div
        className="px-3 py-2 border-t border-default shrink-0"
        style={{ background: 'var(--surface-3)', minHeight: 40 }}
      >
        {causalPreview.length === 0 ? (
          <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
            调整任意参数，将实时显示跨系统联动因果变化
          </span>
        ) : (
          <div className="flex flex-col gap-0.5">
            <span className="text-brand font-medium" style={{ fontSize: 'var(--fs-caption)' }}>
              {causalPreview[0].reason}
            </span>
            <span className="text-2 truncate tabular-nums" style={{ fontSize: 'var(--fs-caption)' }}>
              {causalPreview
                .map(d => `${d.label}: ${d.prev}→${d.next}${d.unit ?? ''}`)
                .join(' · ')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default ParameterPanel;
