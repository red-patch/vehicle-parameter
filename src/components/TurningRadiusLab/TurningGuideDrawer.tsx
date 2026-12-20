import React from 'react';
import EngineeringGuideDrawer, {
  type EngineeringCheckItem,
  type EngineeringInsightItem,
  type GuideQuickStep,
} from '../common/EngineeringGuideDrawer';
import { getDynamicsChartPalette } from '../DynamicsSelection/charts/chartTheme';
import type {
  EnvelopeMode,
  TurningGeometryResult,
  TurningVehicleInput,
} from '../../utils/turningGeometry';

export interface TurningGuideDrawerProps {
  open: boolean;
  onClose: () => void;
  input: TurningVehicleInput;
  result: TurningGeometryResult;
  envelopeMode: EnvelopeMode;
  checks: EngineeringCheckItem[];
  isDarkMode: boolean;
}

const QUICK_STEPS: GuideQuickStep[] = [
  {
    step: '1',
    title: '选择族群模板与包络口径',
    detail: '顶栏套用典型车型族群或从「整车设计」导入尺寸；日常窄路规划用「安全包络」，公告合规看「法规包络」。',
  },
  {
    step: '2',
    title: '调整轴距、悬长与转向角',
    detail: '左侧「几何参数」支持 PM 估算（2WS/4WS）与四轮实测工程精校，也可在「反向求解」按目标路宽反推转角。',
  },
  {
    step: '3',
    title: '在画板切换四大真实场景',
    detail: '切换「纯几何 ICR / 180° 掉头 / 90° 直角弯 / GB 1589 通道圆」直观校核通过性与最多 3 台竞品叠图。',
  },
];

const fmtM = (v: number | null | undefined, digits = 2) =>
  v !== null && v !== undefined && Number.isFinite(v) ? `${v.toFixed(digits)} m` : '—';

const TurningGuideDrawer: React.FC<TurningGuideDrawerProps> = ({
  open,
  onClose,
  input,
  result,
  envelopeMode,
  checks,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);
  const activeEnv =
    envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
  const regEnv = result.regulationEnvelope;
  const safeEnv = result.safetyEnvelope;

  const extraSafeRadius =
    safeEnv && regEnv ? safeEnv.outerRadiusM - regEnv.outerRadiusM : null;

  const insights: EngineeringInsightItem[] = [
    {
      id: 'three_calibers',
      question: '轮心 R_fo、法规外廓 R_body 与安全外扫掠 R_safe 有什么区别？',
      answer: `轮心 R_fo（当前 ${fmtM(result.wheelOuterRadiusM, 2)}）是外前轮接地中心的轨迹半径，车企宣传常标此值；法规外廓 R_body（${fmtM(regEnv?.outerRadiusM, 2)}）是车身最外角的墙到墙扫掠半径；安全外扫掠 R_safe（${fmtM(safeEnv?.outerRadiusM, 2)}）再叠加单侧突出物与安全余量${extraSafeRadius !== null ? `（多出 +${extraSafeRadius.toFixed(2)} m）` : ''}，直接决定窄路会不会蹭墙。`,
    },
    {
      id: 'tail_swing_cause',
      question: '为什么后悬越长，车尾外摆 Δ_tail 越大？',
      answer: `转弯时瞬心 ICR 位于后轴延长线附近，后悬越长（当前 L_r = ${input.rearOverhangM.toFixed(2)} m），车尾外角到瞬心的斜边就越长，起步打满方向时车尾会先向弯道外侧甩出 ${fmtM(activeEnv?.tailSwingM, 3)}，靠墙起步极易发生尾角刮蹭。`,
    },
    {
      id: 'four_ws_effect',
      question: '什么时候值得引入 4WS（后轮反相转向）？',
      answer: `当 2WS 内前轮转角已逼近 42°–45° 轮包上限，但外廓半径仍无法满足园区或狭窄通道红线时，引入 5°–12° 后轮反相转向可显著拉近瞬心 ICR、缩小转弯半径与内轮差（当前内轮差 ${fmtM(result.innerWheelDiffM, 2)}）。`,
    },
  ];

  // 4 级实时数值几何链路 SVG
  const flowDiagram = (
    <svg
      viewBox="0 0 392 222"
      className="w-full h-auto block"
      style={{ background: palette.bg, borderRadius: 6 }}
    >
      {/* Box 1: 车身尺寸与转向角 */}
      <rect x={12} y={10} width={174} height={56} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={22} y={28} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        1. 几何尺寸与转角
      </text>
      <text x={22} y={44} fontSize={11} fill={palette.textMuted}>
        L={input.wheelbaseM.toFixed(2)}m · W={input.bodyWidthM.toFixed(2)}m · 总长 {result.overallLengthM.toFixed(2)}m
      </text>
      <text x={22} y={58} fontSize={11} fill={palette.textMuted}>
        δ_f={result.effectiveFrontDeg.toFixed(1)}° · δ_r={result.effectiveRearDeg.toFixed(1)}°
      </text>

      {/* Arrow 1 -> 2 */}
      <line x1={186} y1={38} x2={206} y2={38} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="206,34 213,38 206,42" fill={palette.axis} />

      {/* Box 2: 瞬心 ICR 与阿克曼 */}
      <rect x={213} y={10} width={167} height={56} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={223} y={28} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        2. 瞬心 ICR 坐标
      </text>
      <text x={223} y={44} fontSize={11} fill={palette.textMuted}>
        {result.icrX !== null && result.icrY !== null
          ? `X=${result.icrX.toFixed(2)}m · Y=${result.icrY.toFixed(2)}m`
          : result.motionMode === 'crab'
            ? `纯蟹行 β=${result.crabAngleDeg.toFixed(1)}°`
            : '直行（ICR 在无穷远）'}
      </text>
      <text x={223} y={58} fontSize={11} fill={palette.textMuted}>
        理想内轮 {result.idealAngles.frontInnerDeg !== null ? `${Math.abs(result.idealAngles.frontInnerDeg).toFixed(1)}°` : '—'}
      </text>

      {/* Arrow 2 -> 3 */}
      <line x1={296} y1={66} x2={296} y2={84} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="292,84 296,91 300,84" fill={palette.axis} />

      {/* Box 3: 三层半径口径 */}
      <rect x={12} y={91} width={368} height={48} rx={6} fill={palette.plotBg} stroke={palette.grid} />
      <text x={22} y={110} fontSize={11} fontWeight={600} fill={palette.textPrimary}>
        3. 三层扫掠半径（轮心 → 法规外廓 → 安全包络）
      </text>
      <text x={22} y={128} fontSize={11} fill={palette.textMuted}>
        轮心 R_fo {fmtM(result.wheelOuterRadiusM, 2)} → 法规 R_body {fmtM(regEnv?.outerRadiusM, 2)} → 安全 R_safe{' '}
        {fmtM(safeEnv?.outerRadiusM, 2)}
      </text>

      {/* Arrow 3 -> 4 */}
      <line x1={196} y1={139} x2={196} y2={155} stroke={palette.axis} strokeWidth={1.5} />
      <polygon points="192,155 196,162 200,155" fill={palette.axis} />

      {/* Box 4: 道路通过性与法规结论 */}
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
        4. 场景路宽与 GB 1589 通道圆校核（{envelopeMode === 'safety' ? '安全包络' : '法规包络'}）
      </text>
      <text x={22} y={199} fontSize={11} fill={palette.textPrimary}>
        180° 掉头 ≥ {fmtM(activeEnv?.uTurnMinWidthM, 2)} · 90° 直角弯 ≥ {fmtM(activeEnv?.lTurnMinWidthM, 2)} · 外摆{' '}
        {fmtM(activeEnv?.tailSwingM, 3)}
      </text>
    </svg>
  );

  return (
    <EngineeringGuideDrawer
      open={open}
      onClose={onClose}
      title="转弯半径研究 · 计算逻辑与核验"
      subtitle={`${input.name} · ${envelopeMode === 'safety' ? '安全包络口径' : '法规包络口径'}`}
      storageKey="vpw:guide:turning-steps-collapsed"
      quickSteps={QUICK_STEPS}
      flowDiagram={flowDiagram}
      checks={checks}
      insights={insights}
    />
  );
};

export default TurningGuideDrawer;
