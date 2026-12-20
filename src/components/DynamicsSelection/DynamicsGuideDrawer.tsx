import React from 'react';
import EngineeringGuideDrawer, {
  type EngineeringCheckItem,
  type EngineeringInsightItem,
  type GuideQuickStep,
} from '../common/EngineeringGuideDrawer';
import { getDynamicsChartPalette } from './charts/chartTheme';
import type {
  BrakingAnalysisResult,
  DynamicsWorkspaceState,
  InverseSizingResult,
  LongitudinalEnvelopeResult,
} from './types';

export interface DynamicsGuideDrawerProps {
  open: boolean;
  onClose: () => void;
  workspace: DynamicsWorkspaceState;
  longitudinal: LongitudinalEnvelopeResult;
  braking: BrakingAnalysisResult;
  inverse: InverseSizingResult;
  checks: EngineeringCheckItem[];
  isDarkMode: boolean;
}

const QUICK_STEPS: GuideQuickStep[] = [
  {
    step: '1',
    title: '选定车型模板、载重与路面',
    detail: '顶栏切换典型示例或同步「整车设计」，选择空/满载或开启「双包络」同时校验最严苛边界。',
  },
  {
    step: '2',
    title: '微调核心参数与选型目标',
    detail: '左侧「整车参数」调质量与电驱，「目标约束」设爬坡/极速/加速与 L4 制动条件。',
  },
  {
    step: '3',
    title: '正向看瓶颈，反向推电驱',
    detail: '在「驱动爬坡」「制动距离」识别瓶颈，切到「反向选型」可一键按目标回填推荐电驱与速比。',
  },
];

const DynamicsGuideDrawer: React.FC<DynamicsGuideDrawerProps> = ({
  open,
  onClose,
  workspace,
  longitudinal,
  braking,
  inverse,
  checks,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);
  const { vehiclePhysics: vp, brakingEnv: be, sizingTargets: st } = workspace;
  const massState = longitudinal.massState;
  const peakGrade = longitudinal.maxPeakGrade;
  const aeb = braking.modes?.aeb;

  const totalDelayMs = be.senseDelayMs + be.actDelayMs + be.pressureRiseMs;
  const delayDistM = aeb ? aeb.sSysM + aeb.sRiseM : null;
  const delaySharePct =
    aeb && aeb.stopDistanceM && aeb.stopDistanceM > 0 && delayDistM !== null
      ? (delayDistM / aeb.stopDistanceM) * 100
      : null;

  const insights: EngineeringInsightItem[] = [
    {
      id: 'adhesion_vs_torque',
      question: '为什么加大电机扭矩后，最大爬坡度不再上升？',
      answer: `轮端实际可用驱动力取「电机传动输出」与「轮胎-路面附着极限」的较小值。当前 ${vp.driveType} 在 μ=${be.roadFrictionMu.toFixed(2)} 下的低速附着爬坡封顶为 ${longitudinal.lowSpeedAdhesionGradePct.toFixed(1)}%，一旦触及附着极限就会打滑，需改善轴荷分配或换用 AWD。`,
    },
    {
      id: 'aeb_delay_chain',
      question: 'AEB 停车距离里，感知与建压延迟占了多大比重？',
      answer:
        aeb && aeb.stopDistanceM !== null && delayDistM !== null && delaySharePct !== null
          ? `在 ${be.brakeInitialSpeedKmh} km/h 初速下，感知(${be.senseDelayMs}ms) + 执行(${be.actDelayMs}ms) + 建压(${be.pressureRiseMs}ms) 合计 ${totalDelayMs} ms，期间车辆已前冲 ${delayDistM.toFixed(1)} m，占总停车距离 ${aeb.stopDistanceM.toFixed(1)} m 的 ${delaySharePct.toFixed(0)}%。`
          : `L4 制动总距离由「感知与执行纯延迟段 + 建压爬坡段 + 满制动减速段」三段相加而成，车速越高，延迟段滑行距离占比越大。`,
    },
    {
      id: 'dual_envelope',
      question: '什么时候需要开启「双包络（空载 vs 满载）」？',
      answer: `满载时总质量最大、最考验电机扭矩与功率；但空载时后轴/前轴载荷变轻，部分前驱或高质心车型反而更容易在空载急刹时翘尾或低附打滑。开启双包络后，反向选型与 KPI 会同时取空/满载中最严苛的一侧。`,
    },
  ];

  // 4 级实时数值动力与制动链路 SVG
  const flowDiagram = (
    <svg
      viewBox="0 0 392 222"
      className="w-full h-auto block"
      style={{ background: palette.bg, borderRadius: 6 }}
    >
      {/* Box 1: 整车质量与合成质心 */}
      <rect x={12} y={10} width={174} height={56} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={22} y={28} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        1. 有效质量与轴荷
      </text>
      <text x={22} y={44} fontSize={11} fill={palette.textMuted}>
        {massState ? `总重 ${Math.round(massState.totalMassKg)} kg (α=${massState.alpha.toFixed(1)})` : '参数待修正'}
      </text>
      <text x={22} y={58} fontSize={11} fill={palette.textMuted}>
        {massState
          ? `前 ${(massState.frontAxleShare * 100).toFixed(0)}% / 后 ${(massState.rearAxleShare * 100).toFixed(0)}% · ${vp.driveType}`
          : '--'}
      </text>

      {/* Arrow 1 -> 2 */}
      <line x1={186} y1={38} x2={206} y2={38} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="206,34 213,38 206,42" fill={palette.axis} />

      {/* Box 2: 电驱与附着双包络 */}
      <rect x={213} y={10} width={167} height={56} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={223} y={28} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        2. 驱动力 min(电驱, 附着)
      </text>
      <text x={223} y={44} fontSize={11} fill={palette.textMuted}>
        {vp.motorPeakTorqueNm} N·m × {vp.gearRatio.toFixed(1)} · η {(vp.drivetrainEfficiency * 100).toFixed(0)}%
      </text>
      <text x={223} y={58} fontSize={11} fill={palette.textMuted}>
        μ={be.roadFrictionMu.toFixed(2)} · 附着封顶 {longitudinal.lowSpeedAdhesionGradePct.toFixed(1)}%
      </text>

      {/* Arrow 2 -> 3 */}
      <line x1={296} y1={66} x2={296} y2={84} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="292,84 296,91 300,84" fill={palette.axis} />

      {/* Box 3: 纵向爬坡与加速 */}
      <rect x={12} y={91} width={368} height={48} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={22} y={110} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        3. 纵向性能（坡度平衡 + 数值积分加速）
      </text>
      <text x={22} y={128} fontSize={11} fill={palette.textMuted}>
        峰值爬坡 {peakGrade ? `${peakGrade.gradePct.toFixed(1)}%` : '--'} · 额定{' '}
        {longitudinal.maxRatedGrade ? `${longitudinal.maxRatedGrade.gradePct.toFixed(1)}%` : '--'} · 转速极速{' '}
        {longitudinal.vMaxRpmKmh.toFixed(0)} km/h
      </text>

      {/* Arrow 3 -> 4 */}
      <line x1={196} y1={139} x2={196} y2={155} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="192,155 196,162 200,155" fill={palette.axis} />

      {/* Box 4: L4 三段制动与反推电驱 */}
      <rect
        x={12}
        y={162}
        width={368}
        height={50}
        rx={6}
        fill={palette.plotBg}
        stroke={palette.peakLine}
        strokeWidth={1.5}
      />
      <text x={22} y={181} fontSize={11} fontWeight={600} fill={palette.peakLine}>
        4. L4 制动安全与反推最低电驱规格
      </text>
      <text x={22} y={199} fontSize={11} fill={palette.textPrimary}>
        AEB {aeb?.stopDistanceM != null ? `${aeb.stopDistanceM.toFixed(1)} m` : '失控'} (安全上限{' '}
        {braking.vSafeByMode.aeb.toFixed(0)} km/h) · 反推 ≥{' '}
        {inverse.valid ? `${inverse.tPeakMinNm.toFixed(0)} N·m / ${inverse.pPeakMinKw?.toFixed(0) ?? '--'} kW` : '--'}
      </text>
    </svg>
  );

  return (
    <EngineeringGuideDrawer
      open={open}
      onClose={onClose}
      title="动力制动选型 · 计算逻辑与核验"
      subtitle={`目标：爬坡 ${st.targetPeakGradePct}% · 极速 ${st.targetMaxSpeedKmh} km/h · AEB ${be.brakeAebDecelMs2} m/s²`}
      storageKey="vpw:guide:dynamics-steps-collapsed"
      quickSteps={QUICK_STEPS}
      flowDiagram={flowDiagram}
      checks={checks}
      insights={insights}
    />
  );
};

export default DynamicsGuideDrawer;
