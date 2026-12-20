import React from 'react';
import EngineeringGuideDrawer, {
  type EngineeringCheckItem,
  type EngineeringInsightItem,
  type GuideQuickStep,
} from '../common/EngineeringGuideDrawer';
import { getDynamicsChartPalette } from '../DynamicsSelection/charts/chartTheme';
import type {
  BatteryRangeCurvePoint,
  BatteryRangeState,
  DutyScenario,
  ForwardRangeResult,
  ReverseSizingResult,
} from '../DynamicsSelection/types';

export interface BatteryGuideDrawerProps {
  open: boolean;
  onClose: () => void;
  batteryRange: BatteryRangeState;
  scenario: DutyScenario;
  forward: ForwardRangeResult;
  reverse: ReverseSizingResult;
  curve: BatteryRangeCurvePoint[];
  checks: EngineeringCheckItem[];
  isDarkMode: boolean;
}

const QUICK_STEPS: GuideQuickStep[] = [
  {
    step: '1',
    title: '选定基准车与载重态',
    detail: '顶栏可切换典型示例或一键同步「整车设计」，左侧栏先调整备质量、载重与电池电量。',
  },
  {
    step: '2',
    title: '设定工况与选型目标',
    detail: '编辑当前工况的车速/时间占比，填入高/低压附件功率与目标续航或作业时长。',
  },
  {
    step: '3',
    title: '看多包矩阵与能耗拆解',
    detail: '通过多电池对照矩阵锁定达标标准包，再看六维能耗拆解与曲线识别主要电耗瓶颈。',
  },
];

const BatteryGuideDrawer: React.FC<BatteryGuideDrawerProps> = ({
  open,
  onClose,
  batteryRange: br,
  scenario,
  forward,
  reverse,
  curve,
  checks,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);

  // 实时计算当前检视电量下「耦合 vs 不耦合」的里程差，用于图解说明
  const nearestCurvePt = curve.reduce<BatteryRangeCurvePoint | null>((best, pt) => {
    if (!best) return pt;
    return Math.abs(pt.packKwh - br.selectedPackKwh) < Math.abs(best.packKwh - br.selectedPackKwh)
      ? pt
      : best;
  }, null);

  const couplingDeltaKm =
    nearestCurvePt &&
    nearestCurvePt.coupledRangeKm !== null &&
    nearestCurvePt.uncoupledRangeKm !== null
      ? nearestCurvePt.uncoupledRangeKm - nearestCurvePt.coupledRangeKm
      : null;

  const wheelDriveKw =
    forward.breakdown.rollingKw +
    forward.breakdown.aeroKw +
    forward.breakdown.gradeAndDynamicKw;
  const totalAccKw = forward.breakdown.lvAccessoryKw + forward.breakdown.hvAccessoryKw;

  const insights: EngineeringInsightItem[] = [
    {
      id: 'mass_coupling',
      question: '为什么电池电量翻倍，续航没有翻倍？',
      answer:
        couplingDeltaKm !== null && Math.abs(couplingDeltaKm) > 0.2
          ? `换装更大电池包会增加整车自重（当前 Δm = ${forward.deltaMassKg >= 0 ? '+' : ''}${Math.round(forward.deltaMassKg)} kg），导致滚动阻力与坡度/加减速电耗同步上升；在当前 ${br.selectedPackKwh} kWh 下，耦合自重与固定车重参考线相差约 ${Math.abs(couplingDeltaKm).toFixed(1)} km。`
          : `换装更大电池包会按成组能量密度（当前 ${br.packEnergyDensityWhKg} Wh/kg）增加车重，抬高滚阻与加减速电耗，因此电量曲线会轻微向下弯曲，呈现边际递减效应。`,
    },
    {
      id: 'lv_share',
      question: '为什么低速无人车的低压附件占比这么高？',
      answer: `低速行驶时轮端驱动功率本身较小（当前约 ${wheelDriveKw.toFixed(2)} kW），而智驾域控、激光雷达与热管理等附件按时间持续耗电（当前折算母线合计 ${totalAccKw.toFixed(2)} kW，占总功耗 ${forward.accessorySharePct.toFixed(1)}%），车速越慢，分摊到每百公里的附件电耗越高。`,
    },
    {
      id: 'worst_case_reverse',
      question: '反向选型是怎么确定「最小所需标称电量」的？',
      answer: `系统同时校核勾选的续航里程与连续作业时长目标（取两者更严苛的约束），按「${reverse.loadBasisLabel}」与 SOC×SOH×低温系数折算，并在开启质量耦合时迭代求解直到电池自重与所需电量自洽收敛。`,
    },
  ];

  // 4 级实时数值能量流 SVG（明暗自适应，无 var(--*) 风险）
  const flowDiagram = (
    <svg
      viewBox="0 0 392 214"
      className="w-full h-auto block"
      style={{ background: palette.bg, borderRadius: 6 }}
    >
      {/* Box 1: 整车与质量 */}
      <rect x={12} y={10} width={174} height={54} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={22} y={28} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        1. 有效车重与均速
      </text>
      <text x={22} y={45} fontSize={11} fill={palette.textMuted}>
        {forward.valid
          ? `${Math.round(forward.effectiveMassKg)} kg (Δm ${forward.deltaMassKg >= 0 ? '+' : ''}${Math.round(forward.deltaMassKg)})`
          : '参数待修正'}
      </text>
      <text x={22} y={58} fontSize={11} fill={palette.textMuted}>
        均速 {forward.avgSpeedKmh.toFixed(1)} km/h · {scenario.name.slice(0, 8)}
      </text>

      {/* Arrow 1 -> 2 */}
      <line x1={186} y1={37} x2={206} y2={37} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="206,33 213,37 206,41" fill={palette.axis} />

      {/* Box 2: 轮端阻力与电驱损耗 */}
      <rect x={213} y={10} width={167} height={54} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={223} y={28} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        2. 行驶 + 链路损耗
      </text>
      <text x={223} y={45} fontSize={11} fill={palette.textMuted}>
        轮端 {wheelDriveKw.toFixed(2)} kW
      </text>
      <text x={223} y={58} fontSize={11} fill={palette.textMuted}>
        损耗 {forward.breakdown.driveAndBatteryLossKw.toFixed(2)} kW
      </text>

      {/* Arrow 2 -> 3 */}
      <line x1={296} y1={64} x2={296} y2={82} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="292,82 296,89 300,82" fill={palette.axis} />

      {/* Box 3: 叠加附件得到母线净功率 */}
      <rect x={12} y={89} width={368} height={46} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={22} y={108} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        3. 电池母线净平均功率（严格六维守恒）
      </text>
      <text x={22} y={125} fontSize={11} fill={palette.textMuted}>
        行驶与损耗 {(wheelDriveKw + forward.breakdown.driveAndBatteryLossKw).toFixed(2)} kW + 附件{' '}
        {totalAccKw.toFixed(2)} kW = {forward.avgTotalPowerKw.toFixed(2)} kW
      </text>

      {/* Arrow 3 -> 4 */}
      <line x1={196} y1={135} x2={196} y2={151} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="192,151 196,158 200,151" fill={palette.axis} />

      {/* Box 4: 可用电量得出续航与时长 */}
      <rect
        x={12}
        y={158}
        width={368}
        height={46}
        rx={6}
        fill={palette.plotBg}
        stroke={palette.peakLine}
        strokeWidth={1.5}
      />
      <text x={22} y={177} fontSize={11} fontWeight={600} fill={palette.peakLine}>
        4. 可用电量 {forward.usableKwh.toFixed(1)} kWh → 最终续航与时长
      </text>
      <text x={22} y={194} fontSize={11} fill={palette.textPrimary}>
        {forward.status === 'ok' && forward.rangeKm !== null && forward.hours !== null
          ? `续航 ${forward.rangeKm.toFixed(1)} km · 作业 ${forward.hours.toFixed(1)} h · 电耗 ${forward.kwhPer100Km?.toFixed(1) ?? '—'} kWh/100km`
          : '当前工况未产生正向放电续航'}
      </text>
    </svg>
  );

  return (
    <EngineeringGuideDrawer
      open={open}
      onClose={onClose}
      title="电池与续航 · 计算逻辑与核验"
      subtitle={`当前检视：${br.selectedPackKwh} kWh · ${scenario.name}`}
      storageKey="vpw:guide:battery-steps-collapsed"
      quickSteps={QUICK_STEPS}
      flowDiagram={flowDiagram}
      checks={checks}
      insights={insights}
    />
  );
};

export default BatteryGuideDrawer;
