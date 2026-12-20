import type { EngineeringCheckItem } from '../common/EngineeringGuideDrawer';
import { WEIGHT_SUM_TOLERANCE_PCT } from '../DynamicsSelection/engine/constants';
import type {
  BatteryRangeState,
  DutyScenario,
  ForwardRangeResult,
  ReverseSizingResult,
} from '../DynamicsSelection/types';

export interface BatteryHealthCheckInput {
  batteryRange: BatteryRangeState;
  scenario: DutyScenario;
  forward: ForwardRangeResult;
  reverse: ReverseSizingResult;
}

/**
 * 电池与续航研究 · 7 条工程合理性体检（纯函数，无 UI 依赖，供右侧核验抽屉与单测复用）
 */
export function evaluateBatteryHealthChecks(
  input: BatteryHealthCheckInput,
): EngineeringCheckItem[] {
  const { batteryRange: br, scenario, forward, reverse } = input;
  const checks: EngineeringCheckItem[] = [];

  // 1. 工况时间占比合计 = 100%
  const weightSum = scenario.segments.reduce(
    (acc, s) => acc + (Number.isFinite(s.timeSharePct) ? s.timeSharePct : 0),
    0,
  );
  const weightOk = Math.abs(weightSum - 100) <= WEIGHT_SUM_TOLERANCE_PCT;
  checks.push({
    id: 'weight_sum',
    status: weightOk ? 'pass' : 'fail',
    title: '工况时间占比守恒',
    currentValue: `${weightSum.toFixed(1)}%`,
    referenceRange: '100.0%（±0.1%）',
    explanation: weightOk
      ? '各速度分段的时间占比合计满足 100%，等效平均车速与功率权重有效。'
      : '各分段占比合计不等于 100%，请在工况表下方点击「一键归一化到 100%」。',
  });

  // 2. 低速轻载电机效率合理性
  const isLowSpeed = forward.valid && forward.avgSpeedKmh > 0 && forward.avgSpeedKmh < 16;
  const motorEffOptimistic = isLowSpeed && br.motorInverterEfficiency > 0.88;
  checks.push({
    id: 'low_speed_motor_eff',
    status: motorEffOptimistic ? 'warn' : 'pass',
    title: '低速工况电驱效率核验',
    currentValue: `η_m = ${br.motorInverterEfficiency.toFixed(2)}`,
    referenceRange: isLowSpeed ? '低速轻载建议 0.75 ~ 0.85' : '常规城配 0.85 ~ 0.92',
    explanation: motorEffOptimistic
      ? `当前等效均速仅 ${forward.avgSpeedKmh.toFixed(1)} km/h，电机多运行在低效区，η_m=${br.motorInverterEfficiency.toFixed(2)} 偏乐观，续航可能高估。`
      : '电机+电控综合效率处于当前车速区间的合理工程范围。',
  });

  // 3. 成组能量密度常规区间
  const rho = br.packEnergyDensityWhKg;
  const rhoUnusual = rho < 100 || rho > 210;
  checks.push({
    id: 'energy_density',
    status: rhoUnusual ? 'warn' : 'pass',
    title: '电池包成组能量密度 ρ_E',
    currentValue: `${rho.toFixed(0)} Wh/kg`,
    referenceRange: 'LFP 130~160 · NCM 160~200 Wh/kg',
    explanation: rhoUnusual
      ? '成组能量密度偏离当前主流商用/无人车电池包水平，请确认输入的是系统成组级（而非电芯级）密度。'
      : '处于主流商用电池系统成组能量密度区间，质量耦合估算可信。',
  });

  // 4. 换包后 GVW 超重校验
  checks.push({
    id: 'gvw_limit',
    status: !forward.valid ? 'fail' : forward.gvwExceeded ? 'fail' : 'pass',
    title: '电池增重与基准满载校验',
    currentValue: forward.valid
      ? `${forward.deltaMassKg >= 0 ? '+' : ''}${Math.round(forward.deltaMassKg)} kg`
      : '—',
    referenceRange: '有效总重 ≤ 基准满载质量',
    explanation: !forward.valid
      ? '输入参数存在异常，无法完成总重校核。'
      : forward.gvwExceeded
        ? `换装 ${br.selectedPackKwh} kWh 电池包后超出基准满载 +${Math.round(forward.overweightKg)} kg，需校核悬架/制动或扣减有效载重。`
        : `当前有效总重 ${Math.round(forward.effectiveMassKg)} kg，未超出基准满载边界。`,
  });

  // 5. 附件功耗占比提醒
  const accShare = forward.valid ? forward.accessorySharePct : 0;
  const accDominant = forward.valid && accShare >= 40;
  checks.push({
    id: 'accessory_dominance',
    status: accDominant ? 'warn' : 'pass',
    title: '高/低压附件功耗占比',
    currentValue: `${accShare.toFixed(1)}%`,
    referenceRange: '常规城配 10% ~ 35%',
    explanation: accDominant
      ? '附件功耗已接近或超过行驶阻力，成为续航主要瓶颈；建议核对智驾域控常载、空调/PTC 或作业上装功率。'
      : '附件功耗占比处于常规区间，行驶阻力与附件负荷配比均衡。',
  });

  // 6. 低温工况再生折减一致性
  const coldRegenMismatch =
    br.enableRegen && scenario.tempCapacityRatio < 0.9 && scenario.regenPowerScale >= 0.98;
  checks.push({
    id: 'cold_regen_consistency',
    status: coldRegenMismatch ? 'warn' : 'pass',
    title: '低温容量与再生折减一致性',
    currentValue: `容量 ${(scenario.tempCapacityRatio * 100).toFixed(0)}% · 再生 ${(scenario.regenPowerScale * 100).toFixed(0)}%`,
    referenceRange: '低温工况再生折减通常 0.20 ~ 0.60',
    explanation: coldRegenMismatch
      ? '已设置低温容量衰减，但低温再生折减仍为 100%；低温下电池充电倍率受限，建议下调低温再生折减系数。'
      : '温度容量保持率与再生回馈折减设定逻辑一致。',
  });

  // 7. 反向选型可行性与候选包覆盖
  const revFail =
    reverse.status === 'mass_spiral_infeasible' ||
    reverse.status === 'exceeds_max_pack_limit' ||
    reverse.status === 'infeasible_zero_speed' ||
    reverse.status === 'invalid';
  const revWarn = reverse.status === 'ok' && reverse.recommendedPackKwh === null;
  checks.push({
    id: 'reverse_feasibility',
    status: revFail ? 'fail' : revWarn ? 'warn' : 'pass',
    title: '反向选型收敛与候选包覆盖',
    currentValue:
      reverse.status === 'ok' && reverse.minNominalKwh !== null
        ? reverse.recommendedPackKwh !== null
          ? `最小 ${reverse.minNominalKwh.toFixed(1)} → 选 ${reverse.recommendedPackKwh} kWh`
          : `最小 ${reverse.minNominalKwh.toFixed(1)} kWh（未覆盖）`
        : reverse.status === 'no_target'
          ? '未设目标'
          : '无可行解',
    explanation: revFail
      ? '当前目标电量无法收敛（如质量螺旋发散或零均速求里程），请降低目标、提升能量密度或改用时长目标。'
      : revWarn
        ? '已算出最小标称电量，但当前候选电池包均偏小，建议在候选条中添加更大电量档位。'
        : '反向选型物理收敛正常，且已有经济达标的标准电池包覆盖目标。',
  });

  return checks;
}
