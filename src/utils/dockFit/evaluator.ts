import { finalHits, reach, tipInsideSlot } from './limits';
import { noTailgate, facility, facilityErrors, plainDockMode, slotMode, tailgateOnTopMode } from './ramp';
import { invalidCut, cutSides, ribConflicts, shoulderGap } from './notch';
// 月台适配四态评估汇总器（最终搭接态 + 全过程动态干涉双路评估，零 Three.js 依赖）
// 四态优先级：fail > indeterminate > pending_confirm > pass

import {
  buildMotionTimeline,
  collectMissingCriticalFields,
  countQualityFields,
  evaluatePoseAt,
} from './kinematics';
import { computeOverlapMetrics, computePassabilityMetrics } from './overlapAndPass';
import {
  getDoorOpenTiming,
  isSwingDoor,
  resolveDoorPrepPitchDeg,
  solveDoorTailgateClearance,
} from './rearDoor';
import { scanDynamicInterference, solveContactLanding, type DynamicScanOptions } from './satCollision';
import type {
  DockFitEvaluation,
  DockFitScenario,
  FreeDebugOverrides,
  VerdictReason,
  VerdictStatus,
} from './types';

const STATUS_PRIORITY: Record<VerdictStatus, number> = {
  fail: 3,
  indeterminate: 2,
  pending_confirm: 1,
  pass: 0,
};

function worstStatus(statuses: VerdictStatus[]): VerdictStatus {
  let current: VerdictStatus = 'pass';
  for (const s of statuses) {
    if (STATUS_PRIORITY[s] > STATUS_PRIORITY[current]) current = s;
  }
  return current;
}

export interface EvaluateDockFitOptions extends DynamicScanOptions {
  /** 是否启用落板接触截停求解（默认开启） */
  enableContactLanding?: boolean;
  /** 自由调试姿态覆盖（传入时最终搭接态按该覆盖计算） */
  freeDebugOverrides?: FreeDebugOverrides;
  /** V1.5 实际停车点误差复核时跳过再次扣除 parkingToleranceMm，避免双扣 2δ */
  ignoreParkingTolerance?: boolean;
  /** 可选固定进场起点 X，用于多组搜索时保持各段等价复用 */
  approachParkingMm?: number;
}

/** 统一运行最终搭接与全过程动态干涉评估 */
export function evaluateDockFit(
  scenario: DockFitScenario,
  options: EvaluateDockFitOptions = {},
): DockFitEvaluation {
  const enableContactLanding =
    options.enableContactLanding ??
    !(tailgateOnTopMode(scenario) && scenario.tailgate.manualLanding);
  const missingCriticalFields = collectMissingCriticalFields(scenario);
  const { estimatedCount, unknownCount } = countQualityFields(scenario);

  // 1) 落板接触截停求解
  let landingOverrides: FreeDebugOverrides | undefined;
  let contactStopInfo = undefined;
  if (enableContactLanding && !options.freeDebugOverrides) {
    const solved = solveContactLanding(scenario);
    landingOverrides = solved.overrides;
    contactStopInfo = solved.contactStopInfo;
  }

  // 2) 构建统一时间轴
  const timeline = buildMotionTimeline(scenario, landingOverrides, {
    approachParkingMm: options.approachParkingMm,
  });
  if (contactStopInfo) {
    timeline.contactStopInfo = contactStopInfo;
  }

  // 3) 最终搭接态姿态与指标
  const finalOverrides: FreeDebugOverrides = options.freeDebugOverrides ?? {
    parkingDistanceMm: scenario.vehicle.parkingDistanceMm ?? 450,
    deckPitchDeg: landingOverrides?.deckPitchDeg ?? scenario.deck.pitchDeg ?? 0,
    lipFlipAngleDeg: scenario.lip.flipAngleDeg ?? (!tailgateOnTopMode(scenario) ? 0 : -90),
    tailgateLiftOffsetMm: scenario.tailgate.liftOffsetMm ?? 0,
    tailgatePitchDeg: landingOverrides?.tailgatePitchDeg ?? scenario.tailgate.pitchDeg ?? 0,
  };
  const finalPose = evaluatePoseAt(
    scenario,
    finalOverrides,
    'loading',
    timeline.segments.find((s) => s.id === 'loading')?.startSec ?? 0,
    Boolean(options.freeDebugOverrides),
  );
  const overlap = computeOverlapMetrics(scenario, finalPose);
  const passability = computePassabilityMetrics(scenario, finalPose, overlap);

  // 4) 收集最终搭接结论原因
  const finalReasons: VerdictReason[] = [];

  const problem = !noTailgate(scenario) && invalidCut(scenario.tailgate);
  if (problem)
    finalReasons.push({
      status: 'fail',
      category: 'reachability',
      title: '缺口尺寸无效，显示原板',
      detail: problem,
    });
  const ribs = noTailgate(scenario) ? [] : ribConflicts(scenario.tailgate);
  if (ribs.length)
    finalReasons.push({
      status: 'fail',
      category: 'reachability',
      title: '缺口侵入加强筋',
      detail: '冲突筋中心 Y（mm） ' + ribs.map((r) => r.yCenterMm).join('、'),
    });
  if (!noTailgate(scenario) && cutSides(scenario.tailgate).some((side) => side.w))
    finalReasons.push({
      status: 'pending_confirm',
      category: 'data_quality',
      title: '缺口承载能力待复核',
      detail: '通行宽度按板尖保留带估算，缺口处强度和支承需另行核实',
    });
  if (!plainDockMode(scenario) && shoulderGap(scenario) < (scenario.deck.widthMm ?? 0))
    finalReasons.push({
      status: 'fail',
      category: 'reachability',
      title: '肩台净宽小于主板宽度',
      detail: '请复测固定肩台内缘与活动主板宽度',
    });
  if (finalPose.limitViolations.length > 0) {
    for (const msg of finalPose.limitViolations) {
      finalReasons.push({
        status: 'fail',
        category: 'reachability',
        title: '机构限位超限',
        detail: msg,
      });
    }
  }

  if (!plainDockMode(scenario) && finalPose.deckHingeConflictNote) {
    finalReasons.push({
      status: 'pending_confirm',
      category: 'data_quality',
      title: '退距与实测轴位冲突',
      detail: finalPose.deckHingeConflictNote,
    });
  }

  // 场景支承与承载核实
  if (!plainDockMode(scenario) && !scenario.deck.supportVerified) {
    finalReasons.push({
      status: 'pending_confirm',
      category: 'reachability',
      title: '主板承载姿态未核实',
      detail: '尚未确认主板在目标坡角下可独立承载，保留几何结果但整体不得通过',
      source: scenario.deck.supportNote,
    });
  }
  if (scenario.scenarioType === 'A_lip_on_tailgate' && !scenario.tailgate.loadVerified) {
    finalReasons.push({
      status: 'pending_confirm',
      category: 'reachability',
      title: '尾板承载板舌未核实',
      detail: '尚未确认液压尾板可承受主板板舌及作业载荷',
    });
  }

  // 搭接与接触判定
  if (!overlap.isProjectedOverlapping) {
    finalReasons.push({
      status: 'fail',
      category: 'overlap',
      title: '未形成有效搭接',
      detail: overlap.supportStatusNote,
    });
  } else if (overlap.verticalGapMm > 3) {
    finalReasons.push({
      status: 'fail',
      category: 'overlap',
      title: '板面悬空未支撑',
      detail: overlap.supportStatusNote,
    });
  } else if (overlap.penetrationMm > 1) {
    finalReasons.push({
      status: 'fail',
      category: 'overlap',
      title: '接触穿模超差',
      detail: overlap.supportStatusNote,
    });
  } else {
    if (overlap.longitudinalOverlapMm < scenario.equipment.minOverlapMm) {
      finalReasons.push({
        status: 'fail',
        category: 'overlap',
        title: '纵向搭接不足',
        detail: `当前 ${overlap.longitudinalOverlapMm.toFixed(0)} mm < 设备要求 ${scenario.equipment.minOverlapMm} mm`,
        source: scenario.equipment.thresholdSource,
      });
    }
    if (overlap.ribFirstContact) {
      finalReasons.push({
        status: 'pending_confirm',
        category: 'overlap',
        title: '底部加强筋先触地',
        detail: overlap.supportStatusNote,
      });
    } else if (overlap.edgeOnlyContact) {
      finalReasons.push({
        status: 'pending_confirm',
        category: 'overlap',
        title: '仅边缘搭接',
        detail: overlap.supportStatusNote,
      });
    }
  }

  // 通行坡度、台阶与凸折角
  if (passability.maxAbsSlopePct > scenario.equipment.maxSlopePct) {
    finalReasons.push({
      status: 'fail',
      category: 'passability',
      title: '坡度超限',
      detail: `最大坡度 ${passability.maxAbsSlopePct}% > ${scenario.equipment.label} 允许 ${scenario.equipment.maxSlopePct}%`,
      source: scenario.equipment.thresholdSource,
    });
  }
  const effectiveCrestLimit = Math.min(
    scenario.equipment.maxBreakoverDeg,
    passability.allowableConvexCrestDeg,
  );
  if (passability.maxConvexCrestDeg > effectiveCrestLimit) {
    finalReasons.push({
      status: 'fail',
      category: 'passability',
      title: '凸折角存在托底风险',
      detail: `最大凸折角 ${passability.maxConvexCrestDeg.toFixed(1)}° > 解析/配置上限 ${effectiveCrestLimit.toFixed(1)}°`,
    });
  }
  if (passability.maxStepMm > scenario.equipment.maxStepMm) {
    finalReasons.push({
      status: 'fail',
      category: 'passability',
      title: '接缝台阶超限',
      detail: `最大台阶 ${passability.maxStepMm.toFixed(1)} mm > 设备要求 ${scenario.equipment.maxStepMm} mm`,
    });
  } else if (passability.maxStepMm > passability.allowableStepByWheelMm) {
    finalReasons.push({
      status: 'pending_confirm',
      category: 'passability',
      title: '台阶接近轮径越障上限',
      detail: `最大台阶 ${passability.maxStepMm.toFixed(1)} mm > 轮径解析建议值 ${passability.allowableStepByWheelMm.toFixed(1)} mm`,
    });
  }

  // 关键几何量缺失
  if (missingCriticalFields.length > 0) {
    finalReasons.push({
      status: 'indeterminate',
      category: 'data_quality',
      title: '关键几何量缺失',
      detail: `缺失：${missingCriticalFields.join('、')}`,
    });
  }

  // 估算数据提醒（不得签发通过）
  if (estimatedCount > 0 || unknownCount > 0) {
    finalReasons.push({
      status: 'pending_confirm',
      category: 'data_quality',
      title: '含估算或未知参数',
      detail: `当前含 ${estimatedCount} 项估算、${unknownCount} 项未知，结果仅供方案比较，不能签发实车通行结论`,
    });
  }

  if (finalReasons.length === 0) {
    finalReasons.push({
      status: 'pass',
      category: 'overlap',
      title: '最终搭接与解析通行满足条件',
      detail: `搭接 ${overlap.longitudinalOverlapMm.toFixed(0)} mm，净距 ${overlap.verticalGapMm.toFixed(1)} mm，最大坡度 ${passability.maxAbsSlopePct}%`,
    });
  }

  if (facility(scenario) || noTailgate(scenario)) {
    const r = reach(scenario, finalPose);
    const failed = (title: string, detail: string) =>
      finalReasons.push({ status: 'fail', category: 'reachability', title, detail });
    for (const problem of facilityErrors(scenario)) failed('场地或动作参数冲突', problem);
    if (scenario.bay.rampHeightMm && !options.ignoreParkingTolerance && r.margin < 0)
      failed('后轮停车余量不足', '计入停车误差后短缺 ' + Math.ceil(-r.margin) + ' mm');
    else if (scenario.bay.rampHeightMm && options.ignoreParkingTolerance && finalPose.vehicleRearCenter[0] < r.limit)
      failed('后轮越过钢台近端', '实际停车 X=' + Math.round(finalPose.vehicleRearCenter[0]) + ' mm < 约束 ' + r.limit + ' mm');
    if (slotMode(scenario) && !tipInsideSlot(scenario, finalPose))
      failed('尾板未进入槽口', '板尖中点未落入槽内净空范围');
    const hits = finalHits(scenario, finalPose);
    if (hits.length) failed('终态干涉', hits[0].reason);
  }
  const finalStatus = worstStatus(finalReasons.map((r) => r.status));

  // 5) 全过程动态干涉扫描
  const errors = new Set<string>();
  const scan = scanDynamicInterference(scenario, timeline, {
    onLimit: (msg) => {
      if (msg.includes('轮')) errors.add(msg);
    },
    maxStepsPerSegment: options.maxStepsPerSegment,
    maxSafeStepDispMm: options.maxSafeStepDispMm,
  });

  const processReasons: VerdictReason[] = [];
  const t = scenario.tailgate;
  const isStowUnderbody = t.stowMode === 'underbody_fold';
  const cantilever = t.kinematicsMode === 'cantilever_four_bar' && !isStowUnderbody;
  const deployLift = cantilever ? (t.deployLiftMm ?? -160) : (t.liftOffsetMm ?? 0);
  const doorTiming = getDoorOpenTiming(scenario);
  const doorClearance =
    isSwingDoor(scenario) && doorTiming === 'after_dock'
      ? solveDoorTailgateClearance(
          scenario,
          finalPose.tailgateLiftOffsetMm,
          finalPose.tailgatePitchDeg - finalPose.vehiclePitchDeg,
        )
      : solveDoorTailgateClearance(
          scenario,
          deployLift,
          resolveDoorPrepPitchDeg(scenario, deployLift),
        );
  if (doorClearance.applicable && doorClearance.status === 'tight') {
    processReasons.push({
      status: 'pending_confirm',
      category: 'interference',
      title: '对开门门底余量偏小',
      detail: `开门时门底与尾板竖向净距 ${doorClearance.verticalClearanceMm} mm < 安全余量 ${doorClearance.safetyMarginMm} mm`,
    });
  }
  for (const seg of timeline.segments) {
    for (const u of [0, 1]) {
      const pose = evaluatePoseAt(scenario, seg.sample(u), seg.id, seg.startSec, false);
      for (const msg of pose.limitViolations) errors.add(msg);
    }
  }
  if (
    tailgateOnTopMode(scenario) &&
    (t.approachPitchDeg ?? -22) > finalPose.tailgatePitchDeg - finalPose.vehiclePitchDeg &&
    !options.freeDebugOverrides
  )
    errors.add('预抬姿态的板尖低于目标位置');
  if (t.minPitchDeg > t.maxPitchDeg || t.minLiftOffsetMm > t.maxLiftOffsetMm) errors.add('下限不能大于上限');
  if (tailgateOnTopMode(scenario) && (t.approachPitchDeg ?? -22) > t.maxPitchDeg)
    errors.add('预抬角超过落板搜索范围');
  for (const detail of errors)
    processReasons.push({ status: 'fail', category: 'reachability', title: '运动超限', detail });
  if (scan.firstInterference) {
    processReasons.push({
      status: 'fail',
      category: 'interference',
      title: `首次干涉（${scan.firstInterference.phaseLabel}）`,
      detail: `t=${scan.firstInterference.tSec.toFixed(2)}s，${scan.firstInterference.reason}，建议查看 Y=${scan.firstInterference.ySliceMm} mm 截面`,
    });
  }
  if (scan.budgetExceededSegments.length > 0) {
    processReasons.push({
      status: 'pending_confirm',
      category: 'interference',
      title: '动态干涉步数受限，无法排除漏检',
      detail: `以下阶段安全步数超预算：${scan.budgetExceededSegments.map((s) => `${s.label}(需 ${s.requiredSafeSteps} 步)`).join('、')}`,
    });
  }
  if (missingCriticalFields.length > 0) {
    processReasons.push({
      status: 'indeterminate',
      category: 'data_quality',
      title: '缺失关键几何量',
      detail: '轨迹干涉结果基于示意占位几何计算，不具备判定依据',
    });
  }
  // 简化运动学轨迹声明
  processReasons.push({
    status: 'pending_confirm',
    category: 'data_quality',
    title: '示意轨迹未实测校准',
    detail:
      noTailgate(scenario) ? '倒车、开门与板舌翻转轨迹待现场实测校准' :
      scenario.tailgate.kinematicsMode === 'cantilever_four_bar'
        ? '摆臂和油缸按示意外包尺寸检查场地干涉，轨迹待实测校准'
        : '当前采用垂直直轨简化模板，需现场视频与支点轨迹校准',
  });

  const processStatus = worstStatus(processReasons.map((r) => r.status));
  const overallVerdict = worstStatus([finalStatus, processStatus]);

  const headlineMap: Record<VerdictStatus, string> = {
    fail: scan.firstInterference
      ? `不通过：${scan.firstInterference.phaseLabel}发生干涉（t=${scan.firstInterference.tSec.toFixed(2)}s）`
      : `不通过：${[...finalReasons, ...processReasons].find((r) => r.status === 'fail')?.title ?? '存在必要条件不满足'}`,
    indeterminate: `无法判断：缺少 ${missingCriticalFields.length} 项关键几何量`,
    pending_confirm:
      scan.budgetExceededSegments.length > 0
        ? '待确认：动态干涉步数受限，且含估算/示意轨迹'
        : (finalReasons.find((r) => r.status === 'pending_confirm')?.title ?? '待确认：依赖估算或未核实条件'),
    pass: '通过：全部必要条件已核实且满足',
  };

  return {
    overallVerdict,
    overallHeadline: headlineMap[overallVerdict],
    finalDocking: {
      status: finalStatus,
      pose: finalPose,
      overlap,
      passability,
      reasons: finalReasons,
    },
    fullProcess: {
      status: processStatus,
      timeline,
      segmentResults: scan.segmentResults,
      firstInterference: scan.firstInterference,
      allInterferences: scan.allInterferences,
      budgetExceededSegments: scan.budgetExceededSegments,
      reasons: processReasons,
    },
    missingCriticalFields,
    estimatedFieldsCount: estimatedCount,
    unknownFieldsCount: unknownCount,
    doorClearance,
    uncoveredChecks: [
      ...(noTailgate(scenario) ? [] : ['机构内部自碰撞与油缸真实行程']),
      '悬架变形、轮胎变形及左右侧倾',
      '实测时间采样轨迹校准（V2 纳入）',
      '通行设备离散轮组双向滚动扫掠与货叉底盘最低点检查（V2 纳入）',
      '液压动力学、结构强度分析及安全认证（范围外）',
    ],
  };
}
