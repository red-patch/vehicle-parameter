import React from 'react';
import FormulaPopover from '../common/FormulaPopover';
import StatusDot from '../common/StatusDot';
import type {
  BatteryRangeState,
  DutyScenario,
  ForwardRangeResult,
  ReverseSizingResult,
} from '../DynamicsSelection/types';

export interface BatteryKpiBarProps {
  batteryRange: BatteryRangeState;
  scenario: DutyScenario;
  forward: ForwardRangeResult;
  reverse: ReverseSizingResult;
  dualRangeKm?: { empty: number | null; full: number | null } | null;
}

const BatteryKpiBar: React.FC<BatteryKpiBarProps> = ({
  batteryRange: br,
  scenario,
  forward,
  reverse,
  dualRangeKm,
}) => {
  const revSub = (() => {
    switch (reverse.status) {
      case 'ok':
        return reverse.recommendedPackKwh !== null
          ? `推荐标准包 ${reverse.recommendedPackKwh} kWh（${reverse.loadBasisLabel}）`
          : `候选档位不足（${reverse.loadBasisLabel}）`;
      case 'no_target':
        return '未勾选反向目标';
      case 'infeasible_zero_speed':
        return '零均速不可求里程目标';
      case 'net_regenerative':
        return '净回馈工况无需放电';
      case 'zero_power':
        return '零功耗工况';
      case 'mass_spiral_infeasible':
        return '质量螺旋发散（无可行解）';
      case 'exceeds_max_pack_limit':
        return '超出 2000 kWh 电量上限';
      default:
        return '请先修正工况校验错误';
    }
  })();

  const deltaMassVal = forward.valid
    ? `${forward.deltaMassKg >= 0 ? '+' : ''}${Math.round(forward.deltaMassKg)}`
    : '—';

  const hasRange = forward.status === 'ok' && forward.rangeKm !== null;
  const hasHours = forward.status === 'ok' && forward.hours !== null;
  const hasConsumption = forward.status === 'ok' && forward.kwhPer100Km !== null;
  const hasReverse = reverse.status === 'ok' && reverse.minNominalKwh !== null;

  const usableFactorPct = (
    br.usableSocRatio *
    br.sohRatio *
    scenario.tempCapacityRatio *
    100
  ).toFixed(1);

  return (
    <div className="shrink-0 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
      {/* 1. 主工况续航里程 */}
      <div className="rounded-lg border border-default border-l-[3px] border-l-[var(--brand)] surface-container px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <span className="text-caption text-3 truncate">主工况续航里程</span>
          <FormulaPopover
            title="主工况续航里程"
            formula="续航 = 可用电量 ÷ 净平均功率 × 等效均速"
            substitution={
              hasRange
                ? `${forward.usableKwh.toFixed(1)} kWh ÷ ${forward.avgTotalPowerKw.toFixed(2)} kW × ${forward.avgSpeedKmh.toFixed(1)} km/h = ${forward.rangeKm!.toFixed(1)} km`
                : '当前工况未产生正向放电续航'
            }
            note={`可用电量 = ${br.selectedPackKwh} kWh × ${usableFactorPct}%（SOC × SOH × 低温系数）。`}
          />
        </div>
        <div className="flex items-baseline gap-1 min-w-0 tabular-nums">
          <span className="text-[22px] leading-tight font-semibold text-1 truncate">
            {hasRange ? forward.rangeKm!.toFixed(1) : '—'}
          </span>
          {hasRange && <span className="text-caption text-3 shrink-0">km</span>}
        </div>
        <span className="text-caption text-3 truncate tabular-nums">
          {dualRangeKm && dualRangeKm.empty !== null && dualRangeKm.full !== null
            ? `空 ${dualRangeKm.empty.toFixed(0)} / 满 ${dualRangeKm.full.toFixed(0)} km`
            : `等效均速 ${forward.avgSpeedKmh.toFixed(1)} km/h`}
        </span>
      </div>

      {/* 2. 连续作业时长 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <span className="text-caption text-3 truncate">连续作业时长</span>
          <FormulaPopover
            title="连续作业时长"
            formula="作业时长 = 可用电量 ÷ 电池母线净平均功率"
            substitution={
              hasHours
                ? `${forward.usableKwh.toFixed(1)} kWh ÷ ${forward.avgTotalPowerKw.toFixed(2)} kW = ${forward.hours!.toFixed(1)} h`
                : '当前工况未产生正向放电时长'
            }
            note="包含怠速/原地作业段的高低压附件功耗，适用于低速无人车与环卫作业排班评估。"
          />
        </div>
        <div className="flex items-baseline gap-1 min-w-0 tabular-nums">
          <span className="text-[20px] leading-tight font-semibold text-1 truncate">
            {hasHours ? forward.hours!.toFixed(1) : '—'}
          </span>
          {hasHours && <span className="text-caption text-3 shrink-0">h</span>}
        </div>
        <span className="text-caption text-3 truncate tabular-nums">
          可用电量 {forward.usableKwh.toFixed(1)} kWh
        </span>
      </div>

      {/* 3. 综合百公里电耗 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <span className="text-caption text-3 truncate">综合百公里电耗</span>
          <FormulaPopover
            title="综合百公里电耗"
            formula="百公里电耗 = 净平均功率 ÷ 等效均速 × 100"
            substitution={
              hasConsumption
                ? `${forward.avgTotalPowerKw.toFixed(2)} kW ÷ ${forward.avgSpeedKmh.toFixed(1)} km/h × 100 = ${forward.kwhPer100Km!.toFixed(1)} kWh/100km`
                : '均速为 0 或净回馈时无百公里电耗'
            }
            note={`其中高/低压附件占总电耗 ${forward.accessorySharePct.toFixed(1)}%。`}
          />
        </div>
        <div className="flex items-baseline gap-1 min-w-0 tabular-nums">
          <span className="text-[20px] leading-tight font-semibold text-1 truncate">
            {hasConsumption ? forward.kwhPer100Km!.toFixed(1) : '—'}
          </span>
          {hasConsumption && <span className="text-caption text-3 shrink-0">kWh/100km</span>}
        </div>
        <span className="text-caption text-3 truncate tabular-nums">
          附件功耗占比 {forward.accessorySharePct.toFixed(1)}%
        </span>
      </div>

      {/* 4. 反向推荐最小电量 */}
      <div
        className={`rounded-lg border border-default border-l-[3px] surface-container px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0 ${
          reverse.status === 'ok' && reverse.recommendedPackKwh !== null
            ? 'border-l-[var(--success)]'
            : reverse.status === 'no_target'
              ? 'border-l-[var(--border-strong)]'
              : 'border-l-[var(--warning)]'
        }`}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="text-caption text-3 truncate">推荐最小电量</span>
          <FormulaPopover
            title="反向推荐最小电量"
            formula="最小标称电量 = 可用需求 ÷ (SOC × SOH × 低温系数)"
            substitution={
              hasReverse && reverse.minUsableKwh !== null
                ? `${reverse.minUsableKwh.toFixed(1)} kWh ÷ ${usableFactorPct}% = ${reverse.minNominalKwh!.toFixed(1)} kWh`
                : revSub
            }
            note={`按「${reverse.loadBasisLabel}」求解；开启电池自重耦合时自动迭代至自重与电量自洽。`}
          />
        </div>
        <div className="flex items-baseline gap-1 min-w-0 tabular-nums">
          <span className="text-[22px] leading-tight font-semibold text-1 truncate">
            {hasReverse ? reverse.minNominalKwh!.toFixed(1) : '—'}
          </span>
          {hasReverse && <span className="text-caption text-3 shrink-0">kWh</span>}
          {reverse.status === 'ok' && reverse.recommendedPackKwh !== null && (
            <span className="ml-auto text-caption font-medium text-success-text shrink-0">
              选 {reverse.recommendedPackKwh}
            </span>
          )}
        </div>
        <span className="text-caption text-3 truncate" title={revSub}>
          {revSub}
        </span>
      </div>

      {/* 5. 自重变化与载重校验 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2.5 flex flex-col justify-between gap-1 min-w-0 col-span-2 md:col-span-1">
        <div className="flex items-center justify-between gap-1">
          <span className="text-caption text-3 truncate">自重变化 Δm</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {forward.valid && (
              <StatusDot tone={forward.gvwExceeded ? 'danger' : 'success'}>
                <span className="text-caption">{forward.gvwExceeded ? '超重' : '合规'}</span>
              </StatusDot>
            )}
            <FormulaPopover
              title="电池自重变化 Δm"
              formula="Δm = (检视电量 − 基准电量) × 1000 ÷ 成组能量密度"
              substitution={
                br.enableMassCoupling
                  ? `(${br.selectedPackKwh} − ${br.referenceBatteryKwh}) × 1000 ÷ ${br.packEnergyDensityWhKg} = ${deltaMassVal} kg`
                  : '已关闭电池自重耦合，Δm = 0 kg'
              }
              note="整备质量已含基准电量对应的电池包，换装更大电量包时按差额叠加自重。"
            />
          </div>
        </div>
        <div className="flex items-baseline gap-1 min-w-0 tabular-nums">
          <span
            className={`text-[20px] leading-tight font-semibold truncate ${
              forward.gvwExceeded ? 'text-danger-text' : 'text-1'
            }`}
          >
            {deltaMassVal}
          </span>
          {forward.valid && <span className="text-caption text-3 shrink-0">kg</span>}
        </div>
        <span className="text-caption text-3 truncate tabular-nums">
          {forward.gvwExceeded
            ? `超基准满载 +${Math.round(forward.overweightKg)} kg`
            : `有效总重 ${Math.round(forward.effectiveMassKg)} kg`}
        </span>
      </div>
    </div>
  );
};

export default BatteryKpiBar;
