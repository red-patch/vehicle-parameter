import React from 'react';
import StatusDot, { type StatusTone } from '../common/StatusDot';
import FormulaPopover from '../common/FormulaPopover';
import type {
  BrakingAnalysisResult,
  BrakingEnvParams,
  InverseSizingResult,
  LongitudinalEnvelopeResult,
  SizingTargets,
  VehiclePhysicsParams,
} from './types';

export interface KpiSummaryBarProps {
  activeView?: 'drive' | 'braking' | 'feasible' | 'inverse' | 'matrix';
  longitudinal: LongitudinalEnvelopeResult;
  braking: BrakingAnalysisResult;
  inverse: InverseSizingResult;
  sizingTargets: SizingTargets;
  vehiclePhysics: VehiclePhysicsParams;
  brakingEnv: BrakingEnvParams;
  dualEnvelopeActive: boolean;
  worstDualPeakGradePct?: number | null;
}

const BOTTLENECK_LABEL: Record<string, string> = {
  rpm: '转速受限',
  adhesion: '附着受限',
  torque: '扭矩受限',
  power: '功率受限',
};

const INFEASIBLE_LABEL: Record<string, string> = {
  invalid_input: '参数越界',
  adhesion_insufficient: '路面附着不足',
  infeasible_torque_or_adhesion: '扭矩或附着不足',
  stoppie_infeasible: '制动翘尾受限',
};

const KpiSummaryBar: React.FC<KpiSummaryBarProps> = ({
  longitudinal,
  braking,
  inverse,
  sizingTargets,
  vehiclePhysics: vp,
  brakingEnv: be,
  dualEnvelopeActive,
  worstDualPeakGradePct,
}) => {
  const peakGrade = longitudinal.maxPeakGrade;
  const ratedGrade = longitudinal.maxRatedGrade;
  const massKg = longitudinal.massState?.totalMassKg ?? vp.curbWeightKg + vp.payloadKg;

  const targetAccel =
    sizingTargets.targetAccSpeedKmh === 30
      ? longitudinal.accel30
      : sizingTargets.targetAccSpeedKmh === 50
        ? longitudinal.accel50
        : longitudinal.accel80;

  const accelPass =
    targetAccel.reachable &&
    targetAccel.timeSec !== null &&
    targetAccel.timeSec <= sizingTargets.targetAccTimeSec + 1e-6;

  const aeb = braking.modes?.aeb;
  const aebTone: StatusTone =
    !aeb || aeb.status === 'runaway' || (aeb.safetyMarginM ?? -1) < 0
      ? 'danger'
      : aeb.stoppieWarning || aeb.rearLockupFirst || (aeb.safetyMarginM ?? 0) < 5
        ? 'warning'
        : 'success';

  const overallOk =
    longitudinal.valid &&
    braking.valid &&
    inverse.valid &&
    inverse.driveFeasible &&
    inverse.brakingFeasible &&
    aebTone !== 'danger';

  const overallTone: StatusTone = !longitudinal.valid || !braking.valid
    ? 'danger'
    : overallOk
      ? 'success'
      : inverse.driveFeasible
        ? 'warning'
        : 'danger';

  const infeasibleSummary =
    inverse.infeasibleReasons.length > 0
      ? inverse.infeasibleReasons.map((r) => INFEASIBLE_LABEL[r] ?? r).join(' · ')
      : `最低附着需求 μ ≥ ${inverse.muMin !== null ? inverse.muMin.toFixed(2) : '--'}`;

  return (
    <section className="shrink-0 surface-container border-b border-default grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-default)]">
      {/* KPI 1：爬坡能力 */}
      <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 min-w-0">
        <div className="flex items-center justify-between gap-1.5 text-caption text-3">
          <span className="truncate">最大爬坡（峰值 / 额定）</span>
          <div className="flex items-center gap-1 shrink-0">
            {dualEnvelopeActive && worstDualPeakGradePct != null && (
              <span className="px-1.5 py-0.5 rounded surface-inset text-[11px] text-2 tabular-nums">
                最劣 {worstDualPeakGradePct.toFixed(1)}%
              </span>
            )}
            <FormulaPopover
              title="最大爬坡度"
              formula="坡度 tanθ 满足 min(F_电驱, F_附着) = mg(sinθ + f·cosθ) + F_风阻"
              substitution={
                peakGrade
                  ? `F_驱=${Math.round(peakGrade.driveForceN)} N · F_附=${Math.round(peakGrade.adhesionLimitN)} N · m=${Math.round(massKg)} kg ⇒ 峰值 ${peakGrade.gradePct.toFixed(1)}% / 额定 ${ratedGrade ? `${ratedGrade.gradePct.toFixed(1)}%` : '--'}`
                  : '当前参数越界，无法求解爬坡平衡方程'
              }
              note="采用二分法在车速包络上求解最大平衡坡度，同时计入坡道重心转移对驱动轴附着力的影响。"
            />
          </div>
        </div>
        <div className="flex items-baseline gap-1.5 tabular-nums">
          <span className="text-[20px] leading-tight font-semibold tracking-tight text-1">
            {peakGrade ? `${peakGrade.gradePct.toFixed(1)}%` : '--'}
          </span>
          <span className="text-caption text-3">
            / {ratedGrade ? `${ratedGrade.gradePct.toFixed(1)}%` : '--'}
          </span>
        </div>
        <div className="text-caption text-3 truncate">
          {peakGrade ? `瓶颈：${BOTTLENECK_LABEL[peakGrade.bottleneck] ?? peakGrade.bottleneck}` : '参数越界'}
        </div>
      </div>

      {/* KPI 2：加速性能 */}
      <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 min-w-0">
        <div className="flex items-center justify-between gap-1.5 text-caption text-3">
          <span className="truncate">0–{sizingTargets.targetAccSpeedKmh} km/h 加速</span>
          <div className="flex items-center gap-1 shrink-0">
            {targetAccel.reachable && (
              <StatusDot tone={accelPass ? 'success' : 'warning'}>
                {accelPass ? '达标' : '偏慢'}
              </StatusDot>
            )}
            <FormulaPopover
              title={`0–${sizingTargets.targetAccSpeedKmh} km/h 加速`}
              formula="t = ∫ dv / [ (min(F_电驱, F_附着) − F_阻) / (δ · m) ]"
              substitution={
                targetAccel.reachable && targetAccel.timeSec !== null
                  ? `m=${Math.round(massKg)} kg · δ=${vp.rotationalMassFactor.toFixed(2)} · 峰扭 ${vp.motorPeakTorqueNm} N·m ⇒ ${targetAccel.timeSec.toFixed(2)} s (${targetAccel.distanceM?.toFixed(1) ?? '--'} m)`
                  : `最高可达车速 ${targetAccel.vMaxAchievedKmh.toFixed(1)} km/h，未达目标末速`
              }
              note="按 0.2 m/s 速度步长数值积分，同时约束地面附着极限与防抬头极限。"
            />
          </div>
        </div>
        <div className="text-[20px] leading-tight font-semibold tracking-tight text-1 tabular-nums">
          {targetAccel.reachable && targetAccel.timeSec !== null
            ? `${targetAccel.timeSec.toFixed(2)} s`
            : '不可达'}
        </div>
        <div className="text-caption text-3 tabular-nums">
          目标 ≤ {sizingTargets.targetAccTimeSec.toFixed(1)} s
        </div>
      </div>

      {/* KPI 3：AEB 制动安全 */}
      <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 min-w-0">
        <div className="flex items-center justify-between gap-1.5 text-caption text-3">
          <span className="truncate">AEB 停车距离</span>
          <div className="flex items-center gap-1 shrink-0">
            <StatusDot tone={aebTone}>
              {aeb?.status === 'runaway'
                ? '失控'
                : aeb?.safetyMarginM != null
                  ? `裕度 ${aeb.safetyMarginM >= 0 ? '+' : ''}${aeb.safetyMarginM.toFixed(1)}m`
                  : '--'}
            </StatusDot>
            <FormulaPopover
              title="AEB 停车距离"
              formula="S_总 = S_系统延迟 + S_建压爬坡 + S_满制动；裕度 = S_感知 − S_总"
              substitution={
                aeb && aeb.stopDistanceM !== null
                  ? `${aeb.sSysM.toFixed(1)} + ${aeb.sRiseM.toFixed(1)} + ${aeb.sFullM.toFixed(1)} = ${aeb.stopDistanceM.toFixed(1)} m（感知 ${be.senseRangeM} m，净减速度 ${aeb.actualNetDecelMs2.toFixed(2)} m/s²）`
                  : `下坡 ${be.downhillGradePct}% 与 μ=${be.roadFrictionMu.toFixed(2)} 下无法刹停`
              }
              note="计入感知决策延迟、线控执行延迟与建压爬坡时间，并按路面附着 μ 截断实际减速度。"
            />
          </div>
        </div>
        <div className="text-[20px] leading-tight font-semibold tracking-tight text-1 tabular-nums">
          {aeb?.stopDistanceM != null ? `${aeb.stopDistanceM.toFixed(1)} m` : '下坡失控'}
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          安全巡航上限 {braking.vSafeByMode.aeb.toFixed(1)} km/h
        </div>
      </div>

      {/* KPI 4：反推最低电驱规格 */}
      <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 min-w-0">
        <div className="flex items-center justify-between gap-1.5 text-caption text-3">
          <span className="truncate">反推最低电驱（峰扭 / 额功 / 峰功）</span>
          <FormulaPopover
            title="反推最低电驱规格"
            formula="i_max = 0.377·r·n_max / V_max；T_峰 ≥ F_爬坡·r / (i_eff·η)"
            substitution={
              inverse.valid
                ? `i_max=${inverse.iGearMax.toFixed(2)} · 峰扭≥${inverse.tPeakMinNm.toFixed(0)} N·m · 额功≥${inverse.pRatedMinKw.toFixed(0)} kW · 峰功≥${inverse.pPeakMinKw !== null ? `${inverse.pPeakMinKw.toFixed(0)}` : '--'} kW`
                : '当前目标或约束存在冲突，无法给出可行电驱'
            }
            note="根据目标峰值爬坡、持续爬坡、极速与加速时间联立反推，可在「反向选型」页一键回填。"
          />
        </div>
        <div className="flex items-baseline gap-1 tabular-nums truncate">
          <span className="text-[18px] leading-tight font-semibold tracking-tight text-1">
            {inverse.valid ? `${inverse.tPeakMinNm.toFixed(0)}` : '--'}
          </span>
          <span className="text-caption text-3">N·m ·</span>
          <span className="text-[18px] leading-tight font-semibold tracking-tight text-1">
            {inverse.valid ? `${inverse.pRatedMinKw.toFixed(0)}` : '--'}
          </span>
          <span className="text-caption text-3">/</span>
          <span className="text-[18px] leading-tight font-semibold tracking-tight text-1">
            {inverse.valid && inverse.pPeakMinKw !== null
              ? `${inverse.pPeakMinKw.toFixed(0)}`
              : '--'}
          </span>
          <span className="text-caption text-3">kW</span>
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          允许最大速比 ≤ {inverse.valid ? inverse.iGearMax.toFixed(2) : '--'}
        </div>
      </div>

      {/* KPI 5：综合选型结论 */}
      <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 min-w-0 col-span-2 lg:col-span-1">
        <div className="flex items-center justify-between gap-1.5 text-caption text-3">
          <span className="truncate">综合可行性结论</span>
          <FormulaPopover
            title="综合可行性判定"
            formula="可行 = 参数合法 ∧ 驱动目标可达 ∧ 制动不失控 ∧ AEB 裕度 ≥ 0"
            substitution={`驱动=${inverse.driveFeasible ? '通过' : '冲突'} · 制动=${inverse.brakingFeasible ? '通过' : '不足'} · 最低附着需求 μ≥${inverse.muMin !== null ? inverse.muMin.toFixed(2) : '--'}`}
            note="点击顶栏「计算逻辑与核验」可逐项查看 6 项工程体检明细。"
          />
        </div>
        <div className="text-[15px] leading-tight font-semibold">
          <StatusDot tone={overallTone}>
            {overallOk
              ? '满足全部目标'
              : !longitudinal.valid
                ? '参数非法'
                : !inverse.driveFeasible
                  ? '驱动/附着冲突'
                  : '制动或余量不足'}
          </StatusDot>
        </div>
        <div className="text-caption text-3 truncate" title={infeasibleSummary}>
          {infeasibleSummary}
        </div>
      </div>
    </section>
  );
};

export default KpiSummaryBar;
