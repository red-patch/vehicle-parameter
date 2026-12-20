import type { EngineeringCheckItem } from '../../common/EngineeringGuideDrawer';
import type {
  BrakingAnalysisResult,
  DynamicsWorkspaceState,
  InverseSizingResult,
  LongitudinalEnvelopeResult,
} from '../types';

export interface DynamicsHealthCheckInput {
  workspace: DynamicsWorkspaceState;
  longitudinal: LongitudinalEnvelopeResult;
  braking: BrakingAnalysisResult;
  inverse: InverseSizingResult;
  worstDualPeakGradePct: number | null;
}

/**
 * 动力制动选型工程体检（6 项纯函数规则）：
 * 1. 路面附着极限与打滑风险
 * 2. AEB 刹停与感知安全裕度
 * 3. 制动防翘尾与后轮先抱死校核
 * 4. 电机峰/额功率比合理性
 * 5. 目标极速与电机最高转速匹配
 * 6. 爬坡与加速核心指标达标状态
 */
export function runDynamicsHealthCheck({
  workspace,
  longitudinal,
  braking,
  inverse,
  worstDualPeakGradePct,
}: DynamicsHealthCheckInput): EngineeringCheckItem[] {
  const { vehiclePhysics: vp, brakingEnv: be, sizingTargets: st, loadView } = workspace;
  const checks: EngineeringCheckItem[] = [];

  // 1. 路面附着极限与打滑风险
  const peakGrade = longitudinal.maxPeakGrade;
  const muNeed = inverse.muMin;
  if (
    !inverse.valid ||
    (muNeed !== null && be.roadFrictionMu < muNeed - 1e-4) ||
    longitudinal.lowSpeedAdhesionGradePct < st.targetPeakGradePct - 1e-4
  ) {
    checks.push({
      id: 'adhesion_limit',
      status: 'fail',
      title: '路面附着极限不足',
      currentValue: `μ = ${be.roadFrictionMu.toFixed(2)}`,
      referenceRange:
        muNeed !== null
          ? `需 μ ≥ ${muNeed.toFixed(2)}（当前附着上限 ${longitudinal.lowSpeedAdhesionGradePct.toFixed(1)}%）`
          : undefined,
      explanation: `当前路面附着系数下，${vp.driveType} 驱动轴最大附着爬坡仅 ${longitudinal.lowSpeedAdhesionGradePct.toFixed(1)}%，低于目标峰值爬坡 ${st.targetPeakGradePct}%，单纯加大电机扭矩仍会打滑。`,
    });
  } else if (peakGrade?.bottleneck === 'adhesion') {
    checks.push({
      id: 'adhesion_limit',
      status: 'warn',
      title: '最大爬坡受附着瓶颈限制',
      currentValue: `${peakGrade.gradePct.toFixed(1)}% (附着受限)`,
      referenceRange: `当前 μ = ${be.roadFrictionMu.toFixed(2)}`,
      explanation: `虽然满足目标，但当前最大爬坡由轮胎附着而非电机扭矩封顶；若需进一步提升坡度，建议优化轴荷分配或评估 AWD。`,
    });
  } else {
    checks.push({
      id: 'adhesion_limit',
      status: 'pass',
      title: '路面附着裕度充足',
      currentValue: `μ = ${be.roadFrictionMu.toFixed(2)}`,
      referenceRange: muNeed !== null ? `最低需求 μ ≥ ${muNeed.toFixed(2)}` : undefined,
      explanation: `当前驱动形式（${vp.driveType}）与路面附着条件可有效发挥电驱扭矩，无低速打滑瓶颈。`,
    });
  }

  // 2. AEB 刹停与感知安全裕度
  const aeb = braking.modes?.aeb;
  if (!aeb || aeb.status === 'runaway' || (aeb.safetyMarginM ?? -1) < 0) {
    checks.push({
      id: 'aeb_safety_margin',
      status: 'fail',
      title: 'AEB 停车距离超出感知范围',
      currentValue:
        aeb?.stopDistanceM != null ? `${aeb.stopDistanceM.toFixed(1)} m` : '下坡失控',
      referenceRange: `感知有效距离 ${be.senseRangeM.toFixed(0)} m`,
      explanation:
        aeb?.status === 'runaway'
          ? `在 ${be.downhillGradePct}% 下坡与 μ=${be.roadFrictionMu.toFixed(2)} 条件下，制动减速度不足以抵消重力分力，车辆无法刹停。`
          : `初速 ${be.brakeInitialSpeedKmh} km/h 下 AEB 停车距离超出感知距离 ${Math.abs(aeb?.safetyMarginM ?? 0).toFixed(1)} m，安全巡航上限为 ${braking.vSafeByMode.aeb.toFixed(1)} km/h。`,
    });
  } else if ((aeb.safetyMarginM ?? 0) < 5) {
    checks.push({
      id: 'aeb_safety_margin',
      status: 'warn',
      title: 'AEB 感知安全裕度偏紧',
      currentValue: `裕度 +${(aeb.safetyMarginM ?? 0).toFixed(1)} m`,
      referenceRange: '建议安全裕度 ≥ 5.0 m',
      explanation: `当前 AEB 停车距离 ${aeb.stopDistanceM?.toFixed(1)} m，接近 ${be.senseRangeM} m 感知边界；建议压缩感知/建压延迟或适当下调巡航上限。`,
    });
  } else {
    checks.push({
      id: 'aeb_safety_margin',
      status: 'pass',
      title: 'AEB 刹停安全裕度达标',
      currentValue: `裕度 +${(aeb.safetyMarginM ?? 0).toFixed(1)} m`,
      referenceRange: `停车 ${aeb.stopDistanceM?.toFixed(1)} m ≤ 感知 ${be.senseRangeM} m`,
      explanation: `在 ${be.brakeInitialSpeedKmh} km/h 初速与 ${be.senseDelayMs + be.actDelayMs + be.pressureRiseMs} ms 全链路响应下可安全刹停。`,
    });
  }

  // 3. 制动防翘尾与后轮先抱死校核
  if (inverse.stoppieInfeasible || aeb?.stoppieWarning) {
    checks.push({
      id: 'braking_stability',
      status: 'fail',
      title: '急刹存在翘尾/后轴失稳风险',
      currentValue: aeb ? `z = ${aeb.zBrk.toFixed(2)} / z_tip = ${aeb.zTip.toFixed(2)}` : '翘尾受限',
      referenceRange: '制动强度应留足 ≥ 5% 后轴接地载荷',
      explanation: `高质心叠加高 AEB 减速度导致急刹时重心大幅前移，后轴法向载荷接近归零；建议降低质心高、加长轴距或限制 AEB 减速度。`,
    });
  } else if (aeb?.rearLockupFirst) {
    checks.push({
      id: 'braking_stability',
      status: 'warn',
      title: '固定分配比下后轮易先抱死',
      currentValue: `前轴分配 ${(be.frontBrakeRatio * 100).toFixed(0)}%`,
      referenceRange: `当前理想前轴比 ${(aeb.idealFrontRatio * 100).toFixed(0)}%`,
      explanation: `当前固定前轴制动力比例低于理想分配曲线，急刹时后轮可能先于前轮抱死导致甩尾；建议切换至理想 EBD 或提高前轴分配比。`,
    });
  } else {
    checks.push({
      id: 'braking_stability',
      status: 'pass',
      title: '制动轴荷转移与稳定性正常',
      currentValue: be.brakeAllocationMode === 'ideal_ebd' ? '理想 EBD' : `前轴 ${(be.frontBrakeRatio * 100).toFixed(0)}%`,
      referenceRange: aeb ? `理想前轴比 ${(aeb.idealFrontRatio * 100).toFixed(0)}%` : undefined,
      explanation: `AEB 急刹时未触发后轴翘尾红线，前后轴制动力分配处于稳定区间。`,
    });
  }

  // 4. 电机峰/额功率比合理性
  const powerRatio = vp.motorRatedPowerKw > 0 ? vp.motorPeakPowerKw / vp.motorRatedPowerKw : 0;
  if (powerRatio < 1.0 || vp.motorPeakTorqueNm < vp.motorRatedTorqueNm) {
    checks.push({
      id: 'peak_rated_ratio',
      status: 'fail',
      title: '电机峰值规格低于额定值',
      currentValue: `峰/额比 ${powerRatio.toFixed(2)}`,
      referenceRange: '峰值功率/扭矩必须 ≥ 额定值',
      explanation: `当前电机峰值功率（${vp.motorPeakPowerKw} kW）或峰值扭矩（${vp.motorPeakTorqueNm} N·m）小于对应额定值，请修正电驱参数。`,
    });
  } else if (powerRatio < 1.4 || powerRatio > 3.2) {
    checks.push({
      id: 'peak_rated_ratio',
      status: 'warn',
      title: '电机峰/额功率比偏离常规区间',
      currentValue: `${powerRatio.toFixed(2)}× (${vp.motorPeakPowerKw}/${vp.motorRatedPowerKw} kW)`,
      referenceRange: '车用永磁同步电机典型区间 1.5–2.8×',
      explanation:
        powerRatio < 1.4
          ? `峰额比偏低，短时超载能力不足，爬坡与加速可能需选更大机座号。`
          : `峰额比偏高，持续爬坡或高速巡航时电机/电控热负荷风险较大，需校核散热能力。`,
    });
  } else {
    checks.push({
      id: 'peak_rated_ratio',
      status: 'pass',
      title: '电机峰/额功率比合理',
      currentValue: `${powerRatio.toFixed(2)}×`,
      referenceRange: '1.5–2.8×',
      explanation: `峰值 ${vp.motorPeakPowerKw} kW / 额定 ${vp.motorRatedPowerKw} kW，处于车用永磁同步电驱常规过载比例范围。`,
    });
  }

  // 5. 目标极速与电机最高转速匹配
  const rpmMarginPct =
    st.targetMaxSpeedKmh > 0
      ? ((longitudinal.vMaxRpmKmh - st.targetMaxSpeedKmh) / st.targetMaxSpeedKmh) * 100
      : 0;
  if (longitudinal.vMaxRpmKmh < st.targetMaxSpeedKmh - 1e-3) {
    checks.push({
      id: 'vmax_rpm_match',
      status: 'fail',
      title: '电机最高转速无法达到目标极速',
      currentValue: `转速极速 ${longitudinal.vMaxRpmKmh.toFixed(1)} km/h`,
      referenceRange: `目标极速 ${st.targetMaxSpeedKmh} km/h（最大速比 ≤ ${inverse.iGearMax.toFixed(2)}）`,
      explanation: `当前主减速比 ${vp.gearRatio.toFixed(2)} 与最高转速 ${vp.motorMaxRpm} rpm 组合下，车轮几何最高速低于目标极速；请降低主减速比或提高电机最高转速。`,
    });
  } else if (rpmMarginPct < 5) {
    checks.push({
      id: 'vmax_rpm_match',
      status: 'warn',
      title: '极速转速裕度偏小',
      currentValue: `${longitudinal.vMaxRpmKmh.toFixed(1)} km/h (+${rpmMarginPct.toFixed(1)}%)`,
      referenceRange: '建议预留 ≥ 5% 转速裕度',
      explanation: `目标极速已非常接近电机最高转速红线，高速段弱磁效率下降且超速保护容易触发。`,
    });
  } else {
    checks.push({
      id: 'vmax_rpm_match',
      status: 'pass',
      title: '极速与主减速比匹配良好',
      currentValue: `转速上限 ${longitudinal.vMaxRpmKmh.toFixed(1)} km/h`,
      referenceRange: `目标 ${st.targetMaxSpeedKmh} km/h · 裕度 +${rpmMarginPct.toFixed(0)}%`,
      explanation: `当前速比（${vp.gearRatio.toFixed(2)}）与轮胎滚动半径（${vp.wheelRadiusMm} mm）为目标极速留有充足转速裕度。`,
    });
  }

  // 6. 爬坡与加速综合达标（兼顾双包络最劣边界）
  const effectivePeakGrade =
    loadView.compareDualEnvelope && worstDualPeakGradePct !== null
      ? worstDualPeakGradePct
      : (peakGrade?.gradePct ?? 0);
  const targetAccel =
    st.targetAccSpeedKmh === 30
      ? longitudinal.accel30
      : st.targetAccSpeedKmh === 50
        ? longitudinal.accel50
        : longitudinal.accel80;
  const accelOk =
    targetAccel.reachable &&
    targetAccel.timeSec !== null &&
    targetAccel.timeSec <= st.targetAccTimeSec + 1e-6;
  const gradeOk = effectivePeakGrade >= st.targetPeakGradePct - 1e-3;

  if (!gradeOk || !accelOk) {
    const gapParts: string[] = [];
    if (!gradeOk) {
      gapParts.push(
        `${loadView.compareDualEnvelope ? '双包络最劣' : '当前'}峰值爬坡 ${effectivePeakGrade.toFixed(1)}% < 目标 ${st.targetPeakGradePct}%`,
      );
    }
    if (!accelOk) {
      gapParts.push(
        `0–${st.targetAccSpeedKmh} km/h 加速 ${targetAccel.reachable && targetAccel.timeSec !== null ? `${targetAccel.timeSec.toFixed(2)}s` : '不可达'} > 目标 ${st.targetAccTimeSec.toFixed(1)}s`,
      );
    }
    checks.push({
      id: 'target_compliance',
      status: !gradeOk ? 'fail' : 'warn',
      title: '动力目标存在缺口',
      currentValue: `${effectivePeakGrade.toFixed(1)}% · ${targetAccel.timeSec != null ? `${targetAccel.timeSec.toFixed(1)}s` : '不可达'}`,
      referenceRange: `爬坡 ≥ ${st.targetPeakGradePct}% · 加速 ≤ ${st.targetAccTimeSec.toFixed(1)}s`,
      explanation: `${gapParts.join('；')}。可前往「反向选型」视图查看推荐电驱规格并一键回填。`,
    });
  } else {
    checks.push({
      id: 'target_compliance',
      status: 'pass',
      title: loadView.compareDualEnvelope ? '空/满载双包络均满足动力目标' : '爬坡与加速目标全部达标',
      currentValue: `${effectivePeakGrade.toFixed(1)}% · ${targetAccel.timeSec?.toFixed(2)}s`,
      referenceRange: `目标 ≥ ${st.targetPeakGradePct}% · ≤ ${st.targetAccTimeSec.toFixed(1)}s`,
      explanation: `当前电驱规格同时覆盖峰值爬坡与 0–${st.targetAccSpeedKmh} km/h 起步加速指标。`,
    });
  }

  return checks;
}
