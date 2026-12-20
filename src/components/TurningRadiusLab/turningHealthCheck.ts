import type { EngineeringCheckItem } from '../common/EngineeringGuideDrawer';
import {
  TURNING_PRESETS,
  type EnvelopeMode,
  type TurningGeometryResult,
  type TurningVehicleInput,
} from '../../utils/turningGeometry';

export interface TurningHealthCheckInput {
  input: TurningVehicleInput;
  result: TurningGeometryResult;
  envelopeMode: EnvelopeMode;
}

/**
 * 转弯半径研究工程体检（6 项纯函数规则）：
 * 1. 内前轮机械转角极限校核
 * 2. GB 1589 通道圆与外摆法规校核
 * 3. 车型族群推荐外廓红线余量
 * 4. 车尾外摆刮蹭风险评估
 * 5. 实车安全包络与突出物余量
 * 6. 转向架构与阿克曼几何一致性
 */
export function runTurningHealthCheck({
  input,
  result,
  envelopeMode,
}: TurningHealthCheckInput): EngineeringCheckItem[] {
  const checks: EngineeringCheckItem[] = [];
  const presetSpec = TURNING_PRESETS[input.presetId] ?? TURNING_PRESETS.generic;
  const activeEnv =
    envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
  const regEnv = result.regulationEnvelope;

  // 1. 内前轮机械转角极限
  const innerDeg =
    input.inputMode === 'engineering'
      ? Math.abs(input.frontInnerDeg)
      : Math.abs(result.idealAngles.frontInnerDeg ?? input.frontSteerDeg);

  if (!result.valid || result.icrInsideTrack) {
    checks.push({
      id: 'inner_steer_limit',
      status: 'fail',
      title: '转向瞬心落入轮距内（机械不可实现）',
      currentValue: `${innerDeg.toFixed(1)}°`,
      referenceRange: '常规机械前桥内轮极限 ≤ 45°–50°',
      explanation: `当前转角配置使瞬心 ICR 落入左右轮距内部，常规阿克曼机械转向拉杆无法实现，请减小等效转角或评估独立轮边转向。`,
    });
  } else if (innerDeg > 50) {
    checks.push({
      id: 'inner_steer_limit',
      status: 'fail',
      title: '内前轮理想转角超过机械极限',
      currentValue: `${innerDeg.toFixed(1)}°`,
      referenceRange: '常规前桥推荐 ≤ 45°（极限 ≤ 50°）',
      explanation: `内前轮需转至 ${innerDeg.toFixed(1)}° 才能满足阿克曼几何，超出常规转向节/轮包与等速万向节允许范围；建议减小前轮转角或引入 4WS。`,
    });
  } else if (innerDeg > 45) {
    checks.push({
      id: 'inner_steer_limit',
      status: 'warn',
      title: '内前轮转角接近轮包布置上限',
      currentValue: `${innerDeg.toFixed(1)}°`,
      referenceRange: '常规舒适区间 ≤ 45°',
      explanation: `当前内前轮角处于 45°–50° 高转角区间，需校核轮胎内侧与纵梁/减振器的包络间隙。`,
    });
  } else {
    checks.push({
      id: 'inner_steer_limit',
      status: 'pass',
      title: '内前轮转角在机械可行区间',
      currentValue: `${innerDeg.toFixed(1)}°`,
      referenceRange: '≤ 45°',
      explanation: `前轴等效转角 ${Math.abs(result.effectiveFrontDeg).toFixed(1)}° 对应的内轮转角合理，轮包与转向拉杆布置可行。`,
    });
  }

  // 2. GB 1589 通道圆与外摆法规校核
  if (result.motionMode === 'crab' || result.motionMode === 'straight') {
    checks.push({
      id: 'gb1589_compliance',
      status: 'pass',
      title: 'GB 1589 通道圆校核（当前非圆周转弯）',
      currentValue: result.motionMode === 'crab' ? `蟹行 β=${result.crabAngleDeg.toFixed(1)}°` : '直行',
      referenceRange: '外圆 ≤ 12.5 m · 内圆 ≥ 5.3 m',
      explanation: `当前处于${result.motionMode === 'crab' ? '纯蟹行斜移' : '直行'}模式，不适用圆周通道圆法规校核。`,
    });
  } else if (result.gb1589.applicable && !result.gb1589.overallPass) {
    const failedParts: string[] = [];
    if (!result.gb1589.outerPass) failedParts.push(`外廓半径 ${regEnv?.outerRadiusM.toFixed(2)}m > 12.5m`);
    if (!result.gb1589.innerPass) {
      failedParts.push(`12.5m 工况内圆 ${result.gb1589.innerRadiusAt12_5M?.toFixed(2) ?? '--'}m < 5.3m`);
    }
    if (!result.gb1589.tailSwingPass) {
      failedParts.push(
        `12.5m 工况外摆 ${result.gb1589.tailSwingAt12_5M?.toFixed(2) ?? '--'}m > ${result.gb1589.tailSwingLimitM}m`,
      );
    }
    checks.push({
      id: 'gb1589_compliance',
      status: 'fail',
      title: 'GB 1589 通道圆法规未通过',
      currentValue: 'FAIL',
      referenceRange: `外圆 ≤ 12.5 m · 内圆 ≥ 5.3 m · 外摆 ≤ ${result.gb1589.tailSwingLimitM} m`,
      explanation: `未达标项：${failedParts.join('；')}。请缩短轴距/后悬或增大有效转角。`,
    });
  } else {
    checks.push({
      id: 'gb1589_compliance',
      status: 'pass',
      title: 'GB 1589-2016 通道圆法规通过',
      currentValue: 'PASS',
      referenceRange: `12.5m 工况内圆 ${result.gb1589.innerRadiusAt12_5M?.toFixed(2) ?? '--'} m ≥ 5.3 m`,
      explanation: `法规外廓半径 ${regEnv?.outerRadiusM.toFixed(2) ?? '--'} m、12.5m 工况内圆与车尾外摆均满足国标限值。`,
    });
  }

  // 3. 车型族群推荐外廓红线
  const regOuter = regEnv?.outerRadiusM ?? null;
  if (regOuter === null) {
    checks.push({
      id: 'family_redline',
      status: 'pass',
      title: '族群外廓红线校核',
      currentValue: '—',
      referenceRange: `${presetSpec.vpwFamily}红线 ≤ ${presetSpec.redlineBodyOuterM} m`,
      explanation: '当前未产生圆周外廓半径，切换至常规转向后自动校核族群红线。',
    });
  } else if (regOuter > presetSpec.redlineBodyOuterM + 1e-6) {
    checks.push({
      id: 'family_redline',
      status: 'warn',
      title: '超出同族群推荐转弯红线',
      currentValue: `${regOuter.toFixed(2)} m`,
      referenceRange: `${presetSpec.vpwFamily}建议 ≤ ${presetSpec.redlineBodyOuterM} m`,
      explanation: `法规外廓半径超出「${presetSpec.label}」推荐红线 ${(regOuter - presetSpec.redlineBodyOuterM).toFixed(2)} m，在窄路掉头或园区直角弯通过性偏弱；可用左侧「反向求解」反推所需转角或轴距。`,
    });
  } else {
    checks.push({
      id: 'family_redline',
      status: 'pass',
      title: '满足同族群外廓转弯红线',
      currentValue: `${regOuter.toFixed(2)} m`,
      referenceRange: `红线 ≤ ${presetSpec.redlineBodyOuterM} m（裕度 ${(presetSpec.redlineBodyOuterM - regOuter).toFixed(2)} m）`,
      explanation: `法规外廓半径优于「${presetSpec.label}」推荐红线，具备良好狭窄道路通过性。`,
    });
  }

  // 4. 车尾外摆刮蹭风险
  const tailSwing = activeEnv?.tailSwingM ?? 0;
  const tailLimit = result.gb1589.tailSwingLimitM;
  if (activeEnv && tailSwing > tailLimit + 1e-6) {
    checks.push({
      id: 'tail_swing_risk',
      status: 'fail',
      title: '满舵车尾外摆超出限值',
      currentValue: `${tailSwing.toFixed(3)} m`,
      referenceRange: `建议 ≤ ${tailLimit.toFixed(1)} m（${input.regVehicleClass === 'bus' ? '轻客' : '货车'}限值）`,
      explanation: `当前后悬（${input.rearOverhangM.toFixed(2)} m）叠加满舵转角导致车尾扫出过多，紧贴墙面或路沿起步转向极易发生尾角刮蹭。`,
    });
  } else if (activeEnv && tailSwing > tailLimit * 0.75) {
    checks.push({
      id: 'tail_swing_risk',
      status: 'warn',
      title: '车尾外摆偏大，需注意靠墙起步刮蹭',
      currentValue: `${tailSwing.toFixed(3)} m`,
      referenceRange: `限值 ${tailLimit.toFixed(1)} m`,
      explanation: `满舵转向时车尾向外甩出 ${(tailSwing * 1000).toFixed(0)} mm，建议在靠边泊车/窄巷出库策略中预留侧向安全间距。`,
    });
  } else {
    checks.push({
      id: 'tail_swing_risk',
      status: 'pass',
      title: '车尾外摆控制良好',
      currentValue: `${tailSwing.toFixed(3)} m`,
      referenceRange: `≤ ${tailLimit.toFixed(1)} m`,
      explanation: `满舵车尾外摆量较小，紧邻护栏或墙体转向时尾部刮蹭风险低。`,
    });
  }

  // 5. 实车安全包络与突出物余量
  const deltaSafe =
    result.safetyEnvelope && result.regulationEnvelope
      ? result.safetyEnvelope.outerRadiusM - result.regulationEnvelope.outerRadiusM
      : null;
  if (input.safetyMarginM < 0.1) {
    checks.push({
      id: 'safety_envelope_margin',
      status: 'warn',
      title: '单侧安全余量偏小',
      currentValue: `${Math.round(input.safetyMarginM * 1000)} mm`,
      referenceRange: '自动驾驶窄道规划推荐 150–250 mm',
      explanation: `单侧安全余量低于 100 mm 时，定位与控制横向跟踪误差可能吃光余量，建议至少预留 150 mm。`,
    });
  } else {
    checks.push({
      id: 'safety_envelope_margin',
      status: 'pass',
      title: '实车安全包络余量合理',
      currentValue: `突出 ${Math.round(input.sideProtrusionM * 1000)} + 余量 ${Math.round(input.safetyMarginM * 1000)} mm`,
      referenceRange: deltaSafe !== null ? `较法规外廓多占 +${deltaSafe.toFixed(2)} m` : undefined,
      explanation: `已将单侧外探传感器/后视镜与安全余量叠加到安全包络口径中，用于掉头与直角弯通过性校核。`,
    });
  }

  // 6. 转向架构与阿克曼几何一致性
  if (input.inputMode === 'engineering') {
    if (result.reverseAckermannWarning) {
      checks.push({
        id: 'ackermann_or_arch',
        status: 'fail',
        title: '触发反阿克曼告警（内轮角 < 外轮角）',
        currentValue: `内 ${input.frontInnerDeg.toFixed(1)}° / 外 ${input.frontOuterDeg.toFixed(1)}°`,
        referenceRange: result.recommendedFrontInnerDeg !== null ? `推荐内轮 ${result.recommendedFrontInnerDeg.toFixed(1)}°` : undefined,
        explanation: `低速大转角下内前轮角小于外前轮角会导致严重轮胎拖滑、转向沉重与胎面异常磨损。`,
      });
    } else if (result.ackermannDeviationWarning && result.ackermannPct !== null) {
      checks.push({
        id: 'ackermann_or_arch',
        status: 'warn',
        title: '阿克曼率偏离理想值超 ±20%',
        currentValue: `${result.ackermannPct.toFixed(0)}%`,
        referenceRange: '推荐 80%–120%（100% 为纯阿克曼）',
        explanation: `当前实测四轮转角与理想阿克曼几何偏差较大，低速满舵时轮胎侧偏摩耗将明显增加。`,
      });
    } else {
      checks.push({
        id: 'ackermann_or_arch',
        status: 'pass',
        title: '工程精校阿克曼几何匹配良好',
        currentValue: result.ackermannPct !== null ? `${result.ackermannPct.toFixed(0)}%` : '—',
        referenceRange: '80%–120%',
        explanation: `实测内外前轮转角关系接近理想阿克曼几何，低速转向无明显轮胎拖滑。`,
      });
    }
  } else if (input.steeringArch === '4ws_opposite' && Math.abs(input.rearSteerDeg) > 15) {
    checks.push({
      id: 'ackermann_or_arch',
      status: 'warn',
      title: '4WS 后轮反相角偏大',
      currentValue: `后轴 ${Math.abs(input.rearSteerDeg).toFixed(1)}°`,
      referenceRange: '常见后轮转向行程 5°–12°（大角度 ≤ 15°）',
      explanation: `后轮反相角超过 15° 虽可进一步缩小半径，但对后悬架布置空间、线束与车尾外摆控制提出更高要求。`,
    });
  } else {
    const archName =
      input.steeringArch === '2ws'
        ? '2WS 前轮转向'
        : input.steeringArch === '4ws_opposite'
          ? `4WS 反相（后轴 ${Math.abs(input.rearSteerDeg).toFixed(1)}°）`
          : `4WS 蟹行（β=${result.crabAngleDeg.toFixed(1)}°）`;
    checks.push({
      id: 'ackermann_or_arch',
      status: 'pass',
      title: '转向架构配置合理',
      currentValue: archName,
      referenceRange: 'PM 等效阿克曼模式',
      explanation: `系统按理想阿克曼关系自动推算四轮转角与瞬心 ICR；如需按实测四轮角精校，可切至左侧「工程精校」。`,
    });
  }

  return checks;
}
