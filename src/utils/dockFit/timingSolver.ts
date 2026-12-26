// V1.5 单泊位 C 模式反算停车位置与降板时机（纯 TypeScript，零 React / DOM / Three.js 依赖）
// 4 层子段解耦缓存（固定段 / 按 S / 按 S|E / 按 E|P + 按 P）实现 O(|S||E| + |P|) 等价加速。

import { evaluateDockFit } from './evaluator';
import {
  buildMotionTimeline,
  collectMissingCriticalFields,
  countQualityFields,
  evaluatePoseAt,
} from './kinematics';
import { finalHits, reach, tipInsideSlot } from './limits';
import { computeOverlapMetrics, computePassabilityMetrics } from './overlapAndPass';
import { cloneScenario } from './presets';
import { facilityErrors, motion, rampEnd, slotMode, wheelLimit } from './ramp';
import { scanSingleSegment, solveContactLanding } from './satCollision';
import type {
  DockFitScenario,
  FreeDebugOverrides,
  InterferenceEvent,
  MotionTimeline,
  SegmentScanResult,
} from './types';

export interface RangeSpec {
  locked: boolean;
  min: number;
  max: number;
  step: number;
}

export interface TimingSearchConfig {
  parking: RangeSpec;
  lowerStart: RangeSpec;
  lowerEnd: RangeSpec;
  /** 纵向停车误差 δ（mm，复用 vehicle.parkingToleranceMm） */
  parkingToleranceMm: number;
  /** 单段动态干涉采样步数预算上限 */
  maxStepsPerSegment?: number;
  /** 最大候选组合数保护（防止用户输入过小步长导致内存溢出） */
  maxTotalEvaluations?: number;
}

export interface TimingSearchProgress {
  phase: 'final_cache' | 'segments' | 'error_verify';
  done: number;
  total: number;
  message: string;
}

export interface TimingFailureSummary {
  reason: string;
  count: number;
}

export interface TimingCandidateInterval {
  id: string;
  lowerStartMm: number;
  lowerEndMm: number;
  /** 同一 (S, E) 下相邻且已复核通过的采样停车区间 */
  parkingMinMm: number;
  parkingMaxMm: number;
  samplePoints: number[];
  /** 是否覆盖纵向停车误差 [P-δ, P+δ] */
  errorVerified: boolean;
  /** δ > 0 但未通过误差复核时记录失败的实际停车 X 与原因 */
  errorFailure?: {
    actualParkingMm: number;
    reason: string;
  };
  /** 三项独立状态 */
  motionSlotPass: boolean;
  overlapPass: boolean;
  passabilityPass: boolean;
  fullPass: boolean;
  /** 定点停稳原地降板 (S === E) 或短行程边走边降提示 */
  isInPlaceLowering: boolean;
  shortStrokeWarning?: string;
  minOverlapMarginMm: number;
  minSlotRemainingMm: number;
  minWheelMarginMm: number;
  restrictingPart?: string;
  /** 仅当整段存在未决超预算时置为 true */
  budgetLimited: boolean;
  /** 供预览与跳转的推荐代表点 */
  representativeParkingMm: number;
}

export type TimingSearchStatus = 'completed' | 'cancelled' | 'blocked' | 'budget_limited';

export interface TimingSearchValidation {
  valid: boolean;
  errors: string[];
  missingFields: string[];
  pTicks: number[];
  sTicks: number[];
  eTicks: number[];
  candidateTripleCount: number;
}

export interface TimingSearchResult {
  status: TimingSearchStatus;
  config: TimingSearchConfig;
  searchApproachParkingMm: number;
  pTicks: number[];
  sTicks: number[];
  eTicks: number[];
  candidateTripleCount: number;
  evaluatedTripleCount: number;
  budgetExceededCount: number;
  errorVerifiedCandidates: TimingCandidateInterval[];
  nominalOnlyCandidates: TimingCandidateInterval[];
  rejectedReasons: TimingFailureSummary[];
  /** 命中冲突诊断（如后轮支承与板舌够达范围不相交） */
  diagnostics: string[];
  /** 保留首条典型的中途干涉样本供快速定位 */
  sampleInterference: InterferenceEvent | null;
  estimatedFieldsCount: number;
  unknownFieldsCount: number;
  elapsedMs: number;
  /** 单点锁定模式下直接透传 V1.4 评估结果，保证 100% 一致 */
  singlePointEval?: {
    firstInterference: InterferenceEvent | null;
    slotFits: boolean;
    overlapPass: boolean;
    passabilityPass: boolean;
  };
}

export interface TimingSearchHooks {
  shouldCancel?: () => boolean;
  onProgress?: (progress: TimingSearchProgress) => void;
}

/** 根据场景生成默认搜索配置：默认锁定当前 S/E，仅扫描 P（步长 25 mm） */
export function createDefaultTimingSearchConfig(scenario: DockFitScenario): TimingSearchConfig {
  const m = motion(scenario);
  const curP = Math.round(scenario.vehicle.parkingDistanceMm ?? 180);
  const minWheel = wheelLimit(scenario, scenario.vehicle.yawDeg);
  const pMin = Math.max(0, Math.min(curP, Math.max(0, Math.floor((minWheel - 50) / 25) * 25)));
  const pMax = Math.max(curP, Math.min(m.lowerEndMm, curP + 400));

  return {
    parking: { locked: false, min: pMin, max: pMax, step: 25 },
    lowerStart: { locked: true, min: m.lowerStartMm, max: m.lowerStartMm, step: 100 },
    lowerEnd: { locked: true, min: m.lowerEndMm, max: m.lowerEndMm, step: 100 },
    parkingToleranceMm: Math.max(0, scenario.vehicle.parkingToleranceMm ?? 0),
    maxTotalEvaluations: 12000,
  };
}

/** 均匀采样 + 必含端点与落在范围内的当前值（不做模糊局部加密，确保结果 100% 可复现） */
export function buildRangeTicks(spec: RangeSpec, currentValue: number): number[] {
  if (spec.locked) return [Math.round(currentValue)];
  const lo = Math.min(spec.min, spec.max);
  const hi = Math.max(spec.min, spec.max);
  const step = Math.max(1, spec.step);
  const vals: number[] = [lo, hi];
  if (currentValue >= lo && currentValue <= hi) vals.push(currentValue);
  for (let v = lo; v < hi; v += step) vals.push(v);
  return [...new Set(vals.map((n) => Math.round(n)))].sort((a, b) => a - b);
}

/** 校验搜索配置与关键缺项 */
export function validateTimingSearch(
  scenario: DockFitScenario,
  config: TimingSearchConfig,
): TimingSearchValidation {
  const errors: string[] = [];
  if (!slotMode(scenario)) {
    errors.push('反算停车与降板时机仅适用于 C 模式（尾板入槽）');
  }

  const missingFields = collectMissingCriticalFields(scenario);
  if (missingFields.length > 0) {
    errors.push(`缺少关键尺寸：${missingFields.join('、')}`);
  }

  // 校验场地/槽/限位冲突（排除当前场景旧 P/S/E 顺序错误，允许通过搜索找到新组合）
  const baseErrors = facilityErrors(scenario).filter(
    (msg) => !msg.includes('降板起点') && !msg.includes('终点不能小于停车距离'),
  );
  errors.push(...baseErrors);

  const m = motion(scenario);
  const curP = scenario.vehicle.parkingDistanceMm ?? 0;

  for (const [label, spec] of [
    ['停车位置 P', config.parking],
    ['降板起点 S', config.lowerStart],
    ['降板终点 E', config.lowerEnd],
  ] as const) {
    if (!spec.locked) {
      if (spec.min > spec.max) errors.push(`${label} 最小值不能大于最大值`);
      if (!Number.isFinite(spec.step) || spec.step <= 0) errors.push(`${label} 步长须大于 0`);
    }
  }
  if (config.parking.min < 0 && !config.parking.locked) {
    errors.push('停车位置 P 不能小于 0');
  }
  if (config.parkingToleranceMm < 0) {
    errors.push('纵向停车误差不能为负数');
  }

  const pTicks = errors.length === 0 ? buildRangeTicks(config.parking, curP) : [];
  const sTicks = errors.length === 0 ? buildRangeTicks(config.lowerStart, m.lowerStartMm) : [];
  const eTicks = errors.length === 0 ? buildRangeTicks(config.lowerEnd, m.lowerEndMm) : [];

  let candidateTripleCount = 0;
  for (const s of sTicks) {
    for (const e of eTicks) {
      if (s < e) continue;
      for (const p of pTicks) {
        if (p < 0 || e < p) continue;
        candidateTripleCount++;
      }
    }
  }

  if (errors.length === 0 && candidateTripleCount === 0) {
    errors.push('当前范围内不存在满足 S ≥ E ≥ P ≥ 0 的候选组合');
  }

  const cap = config.maxTotalEvaluations ?? 12000;
  if (candidateTripleCount > cap) {
    errors.push(`候选总数 ${candidateTripleCount} 超过保护上限 ${cap}，请放大步长或缩小范围`);
  }

  return {
    valid: errors.length === 0,
    errors,
    missingFields,
    pTicks,
    sTicks,
    eTicks,
    candidateTripleCount,
  };
}

interface FinalCacheEntry {
  parkingMm: number;
  slotGeomPass: boolean;
  wheelPass: boolean;
  overlapPass: boolean;
  passabilityPass: boolean;
  slotRemainingMm: number;
  overlapMarginMm: number;
  wheelMarginMm: number;
  restrictingPart?: string;
  failReason?: string;
  landingOverrides: FreeDebugOverrides;
  limitViolations: string[];
  firstFinalHit: InterferenceEvent | null;
}

function makeScenarioAt(base: DockFitScenario, p: number, s: number, e: number): DockFitScenario {
  const next = cloneScenario(base);
  next.vehicle.parkingDistanceMm = p;
  next.tailgate.lowerStartMm = s;
  next.tailgate.lowerEndMm = e;
  return next;
}

function evaluateFinalAtParking(
  base: DockFitScenario,
  p: number,
  minWheelX: number,
): FinalCacheEntry {
  const s = makeScenarioAt(base, p, Math.max(p, base.tailgate.lowerStartMm ?? p), Math.max(p, base.tailgate.lowerEndMm ?? p));
  const solved = solveContactLanding(s);
  const landingOverrides = solved.overrides;

  const finalOverrides: FreeDebugOverrides = {
    parkingDistanceMm: p,
    deckPitchDeg: landingOverrides.deckPitchDeg ?? s.deck.pitchDeg ?? 0,
    lipFlipAngleDeg: s.lip.flipAngleDeg ?? 0,
    tailgateLiftOffsetMm: s.tailgate.liftOffsetMm ?? 0,
    tailgatePitchDeg: landingOverrides.tailgatePitchDeg ?? s.tailgate.pitchDeg ?? 0,
  };
  const pose = evaluatePoseAt(s, finalOverrides, 'loading', 0, false);
  const r = reach(s, pose);
  const wheelPass = !s.bay.rampHeightMm || p >= minWheelX;
  const inside = tipInsideSlot(s, pose);
  const hits = finalHits(s, pose);
  const firstFinalHit = hits[0] ?? null;

  const overlap = computeOverlapMetrics(s, pose);
  const passability = computePassabilityMetrics(s, pose, overlap);

  const overlapPass =
    overlap.isSupportedContact &&
    overlap.longitudinalOverlapMm >= s.equipment.minOverlapMm;

  const crestLimit = Math.min(s.equipment.maxBreakoverDeg, passability.allowableConvexCrestDeg);
  const passabilityPass =
    passability.maxAbsSlopePct <= s.equipment.maxSlopePct &&
    passability.maxConvexCrestDeg <= crestLimit &&
    passability.maxStepMm <= s.equipment.maxStepMm;

  const limitPass = pose.limitViolations.length === 0;
  const slotGeomPass = wheelPass && inside && !firstFinalHit && limitPass;

  let failReason: string | undefined;
  let restrictingPart: string | undefined;
  if (!wheelPass) {
    failReason = `后轮越过钢台近端（实际 X=${p} < 约束 ${minWheelX} mm）`;
    restrictingPart = '后轮/钢台近端';
  } else if (!limitPass) {
    failReason = pose.limitViolations[0];
    restrictingPart = '机构限位';
  } else if (!inside) {
    failReason =
      r.remaining < 0
        ? `尾板板尖超出槽后壁（短缺 ${Math.ceil(-r.remaining)} mm）`
        : '尾板板尖未进入槽内净空范围';
    restrictingPart = '尾板槽';
  } else if (firstFinalHit) {
    failReason = firstFinalHit.reason;
    restrictingPart = `${firstFinalHit.partALabel}×${firstFinalHit.partBLabel}`;
  }

  return {
    parkingMm: p,
    slotGeomPass,
    wheelPass,
    overlapPass,
    passabilityPass,
    slotRemainingMm: Math.round(r.remaining),
    overlapMarginMm: Math.floor(overlap.longitudinalOverlapMm - s.equipment.minOverlapMm),
    wheelMarginMm: Math.floor(p - minWheelX),
    restrictingPart,
    failReason,
    landingOverrides,
    limitViolations: pose.limitViolations,
    firstFinalHit,
  };
}

/** 按段标签取段，保证与 C 模式时间轴完全同源 */
function scanSegByIndex(
  scenario: DockFitScenario,
  timeline: MotionTimeline,
  index: number,
  maxStepsPerSegment?: number,
): SegmentScanResult {
  const seg = timeline.segments[index];
  return scanSingleSegment(scenario, seg, { maxStepsPerSegment });
}

function firstHitOf(segments: SegmentScanResult[]): InterferenceEvent | null {
  let best: InterferenceEvent | null = null;
  for (const s of segments) {
    for (const ev of s.interferences) {
      if (!best || ev.tSec < best.tSec) best = ev;
    }
  }
  return best;
}

function makeShortStrokeWarning(s: number, e: number): string | undefined {
  if (s > e && s - e < 300) {
    return `边走边降行程仅 ${s - e} mm，现场需确认车速与液压降速匹配`;
  }
  return undefined;
}

/** 执行 V1.5 分段缓存搜索（纯函数，支持 Web Worker / Node / Vitest 直测） */
export function runTimingSearch(
  scenario: DockFitScenario,
  config: TimingSearchConfig,
  hooks: TimingSearchHooks = {},
): TimingSearchResult {
  const t0 = Date.now();
  const { estimatedCount, unknownCount } = countQualityFields(scenario);
  const validation = validateTimingSearch(scenario, config);

  const emptyBase = {
    config,
    searchApproachParkingMm: 0,
    pTicks: validation.pTicks,
    sTicks: validation.sTicks,
    eTicks: validation.eTicks,
    candidateTripleCount: validation.candidateTripleCount,
    evaluatedTripleCount: 0,
    budgetExceededCount: 0,
    errorVerifiedCandidates: [] as TimingCandidateInterval[],
    nominalOnlyCandidates: [] as TimingCandidateInterval[],
    rejectedReasons: [] as TimingFailureSummary[],
    diagnostics: validation.errors,
    sampleInterference: null,
    estimatedFieldsCount: estimatedCount,
    unknownFieldsCount: unknownCount,
  };

  if (!validation.valid) {
    return {
      ...emptyBase,
      status: 'blocked',
      elapsedMs: Date.now() - t0,
    };
  }

  const { pTicks, sTicks, eTicks } = validation;
  const delta = Math.max(0, Math.round(config.parkingToleranceMm));
  const minWheelX = wheelLimit(scenario, scenario.vehicle.yawDeg);
  const maxSteps = config.maxStepsPerSegment;

  // 单点锁定快速等价路径：直接复用 V1.4 evaluateDockFit，保证 100% 数值与首次干涉一致
  if (pTicks.length === 1 && sTicks.length === 1 && eTicks.length === 1 && delta === 0) {
    const p = pTicks[0];
    const s = sTicks[0];
    const e = eTicks[0];
    const singleSc = makeScenarioAt(scenario, p, s, e);
    const ev = evaluateDockFit(singleSc, {
      maxStepsPerSegment: maxSteps,
      ignoreParkingTolerance: true,
    });
    const finalEntry = evaluateFinalAtParking(singleSc, p, minWheelX);
    const motionPass =
      finalEntry.slotGeomPass &&
      !ev.fullProcess.firstInterference &&
      ev.fullProcess.budgetExceededSegments.length === 0;
    const budgetLimited = ev.fullProcess.budgetExceededSegments.length > 0;
    const interval: TimingCandidateInterval = {
      id: `SE-${s}-${e}-P-${p}`,
      lowerStartMm: s,
      lowerEndMm: e,
      parkingMinMm: p,
      parkingMaxMm: p,
      samplePoints: [p],
      errorVerified: true,
      motionSlotPass: motionPass,
      overlapPass: finalEntry.overlapPass,
      passabilityPass: finalEntry.passabilityPass,
      fullPass: motionPass && finalEntry.overlapPass && finalEntry.passabilityPass,
      isInPlaceLowering: s === e,
      shortStrokeWarning: makeShortStrokeWarning(s, e),
      minOverlapMarginMm: finalEntry.overlapMarginMm,
      minSlotRemainingMm: finalEntry.slotRemainingMm,
      minWheelMarginMm: finalEntry.wheelMarginMm,
      restrictingPart:
        ev.fullProcess.firstInterference
          ? `${ev.fullProcess.firstInterference.partALabel}×${ev.fullProcess.firstInterference.partBLabel}`
          : finalEntry.restrictingPart,
      budgetLimited,
      representativeParkingMm: p,
    };

    const rejected: TimingFailureSummary[] = [];
    if (!motionPass) {
      rejected.push({
        reason:
          ev.fullProcess.firstInterference?.reason ??
          finalEntry.failReason ??
          (budgetLimited ? '动态干涉步数受限' : '单点未通过'),
        count: 1,
      });
    }

    return {
      ...emptyBase,
      status: budgetLimited ? 'budget_limited' : 'completed',
      searchApproachParkingMm: Math.max(p + 2200, rampEnd(scenario) + 600, s + 500),
      evaluatedTripleCount: 1,
      budgetExceededCount: budgetLimited ? 1 : 0,
      errorVerifiedCandidates: motionPass ? [interval] : [],
      nominalOnlyCandidates: [],
      rejectedReasons: rejected,
      diagnostics: [],
      sampleInterference: ev.fullProcess.firstInterference ?? finalEntry.firstFinalHit,
      elapsedMs: Date.now() - t0,
      singlePointEval: {
        firstInterference: ev.fullProcess.firstInterference,
        slotFits: finalEntry.slotGeomPass,
        overlapPass: finalEntry.overlapPass,
        passabilityPass: finalEntry.passabilityPass,
      },
    };
  }

  // 多组搜索：固定统一进场起点 X，确保所有分段缓存 100% 数学等价
  const maxP = pTicks[pTicks.length - 1];
  const maxS = sTicks[sTicks.length - 1];
  const searchApproachParkingMm = Math.max(maxP + 2200, rampEnd(scenario) + 600, maxS + 500);

  const rejectMap = new Map<string, number>();
  const addReject = (reason: string) => {
    rejectMap.set(reason, (rejectMap.get(reason) ?? 0) + 1);
  };
  let sampleInterference: InterferenceEvent | null = null;
  const recordHit = (ev: InterferenceEvent | null) => {
    if (ev && !sampleInterference) sampleInterference = ev;
  };

  // === Cache 1：按实际 P 缓存终态 ===
  const finalCache = new Map<number, FinalCacheEntry>();
  const getFinal = (p: number): FinalCacheEntry => {
    const cached = finalCache.get(p);
    if (cached) return cached;
    const entry = evaluateFinalAtParking(scenario, p, minWheelX);
    finalCache.set(p, entry);
    return entry;
  };

  for (let i = 0; i < pTicks.length; i++) {
    if (hooks.shouldCancel?.()) {
      return {
        ...emptyBase,
        status: 'cancelled',
        searchApproachParkingMm,
        elapsedMs: Date.now() - t0,
      };
    }
    getFinal(pTicks[i]);
    if (i % 5 === 0 || i === pTicks.length - 1) {
      hooks.onProgress?.({
        phase: 'final_cache',
        done: i + 1,
        total: pTicks.length,
        message: `筛查停车终态 ${i + 1}/${pTicks.length}`,
      });
    }
  }

  // 用例 02 显式诊断：检查后轮支承与板舌够达区间是否存在交集
  const diagnostics: string[] = [];
  const wheelOkPs = pTicks.filter((p) => getFinal(p).wheelPass);
  const reachOkPs = pTicks.filter((p) => getFinal(p).overlapMarginMm >= 0);
  const bothWheelAndReach = pTicks.filter((p) => getFinal(p).wheelPass && getFinal(p).overlapMarginMm >= 0);
  if (bothWheelAndReach.length === 0 && (wheelOkPs.length > 0 || reachOkPs.length > 0 || pTicks.length > 0)) {
    diagnostics.push(
      `后轮支承要求 X ≥ ${minWheelX} mm 与板舌够达范围不相交，仅调整降板起止节点无法解决`,
    );
  }

  // === 辅助：构建某 (p, s, e) 时间轴 ===
  const buildTL = (p: number, s: number, e: number) => {
    const sc = makeScenarioAt(scenario, p, s, e);
    const tl = buildMotionTimeline(sc, getFinal(p).landingOverrides, {
      approachParkingMm: searchApproachParkingMm,
    });
    return { sc, tl };
  };

  // === Cache 2：固定段（与 P/S/E 无关，全搜索仅算 1 次） ===
  // C 模式时间轴固定段索引（核对 kinematics.ts buildMotionTimeline）：
  // 0 deck_prepare, 1 release_gate?, 2 deploy_gate, 3 raise_gate(pre),
  // 4 approach(爬坡, S), 5 return_gate(降板, S|E), 6 approach(入槽, E|P),
  // 7..13 (P), 14 depart(抽板, E|P), 15 raise_gate(抬板, S|E), 16 depart(下坡, S),
  // 17..end (固定收纳段)
  // 为了不硬编码下标受 cantilever 开关影响，按段标签精确索引！
  const refProbe = buildTL(pTicks[0], sTicks[0], Math.min(eTicks[0], sTicks[0]));
  const idxOf = (tl: MotionTimeline, label: string) => tl.segments.findIndex((seg) => seg.label === label);

  const FIXED_LABELS = [
    '摆臂离框',
    '尾板翻出',
    '开启对开门',
    '预抬尾板',
    '摆臂回落',
    '关闭对开门',
    '翻板收起',
    '举升贴合',
  ];
  const S_LABELS = ['带板爬坡', '驶下钢台'];
  const SE_LABELS = ['倒车降板', '前行抬板'];
  const EP_LABELS = ['水平入槽', '抽出尾板'];
  const P_LABELS = [
    '主板调坡',
    '仓内开对开门',
    '主板抬升',
    '板舌翻出',
    '板舌搭货台',
    '搭接作业态',
    '主板抬起脱离',
    '板舌垂挂复位',
    '主板复位',
    '仓内关对开门',
  ];

  const scanLabels = (sc: DockFitScenario, tl: MotionTimeline, labels: string[]): SegmentScanResult[] => {
    const out: SegmentScanResult[] = [];
    for (const lbl of labels) {
      const idx = idxOf(tl, lbl);
      if (idx >= 0) out.push(scanSegByIndex(sc, tl, idx, maxSteps));
    }
    return out;
  };

  const fixedResults = scanLabels(refProbe.sc, refProbe.tl, FIXED_LABELS);
  const fixedHit = firstHitOf(fixedResults);
  recordHit(fixedHit);
  const fixedBudget = fixedResults.some((r) => r.budgetExceeded);

  const sCache = new Map<number, SegmentScanResult[]>();
  const getSResults = (s: number): SegmentScanResult[] => {
    const c = sCache.get(s);
    if (c) return c;
    const probe = buildTL(Math.min(pTicks[0], s), s, s);
    const res = scanLabels(probe.sc, probe.tl, S_LABELS);
    sCache.set(s, res);
    return res;
  };

  const seCache = new Map<string, SegmentScanResult[]>();
  const getSEResults = (s: number, e: number): SegmentScanResult[] => {
    const key = `${s}|${e}`;
    const c = seCache.get(key);
    if (c) return c;
    const probe = buildTL(Math.min(pTicks[0], e), s, e);
    const res = scanLabels(probe.sc, probe.tl, SE_LABELS);
    seCache.set(key, res);
    return res;
  };

  const epCache = new Map<string, SegmentScanResult[]>();
  const getEPResults = (e: number, p: number): SegmentScanResult[] => {
    const key = `${e}|${p}`;
    const c = epCache.get(key);
    if (c) return c;
    const probe = buildTL(p, Math.max(e, maxS), e);
    const res = scanLabels(probe.sc, probe.tl, EP_LABELS);
    epCache.set(key, res);
    return res;
  };

  const pPostCache = new Map<number, SegmentScanResult[]>();
  const getPPostResults = (p: number): SegmentScanResult[] => {
    const c = pPostCache.get(p);
    if (c) return c;
    const probe = buildTL(p, Math.max(p, maxS), p);
    const res = scanLabels(probe.sc, probe.tl, P_LABELS);
    pPostCache.set(p, res);
    return res;
  };

  interface PointOutcome {
    p: number;
    ok: boolean;
    budgetLimited: boolean;
    entry: FinalCacheEntry;
    hit: InterferenceEvent | null;
    reason?: string;
  }

  const evalActualPoint = (s: number, e: number, p: number): PointOutcome => {
    const entry = getFinal(p);
    if (!entry.slotGeomPass) {
      recordHit(entry.firstFinalHit);
      return { p, ok: false, budgetLimited: false, entry, hit: entry.firstFinalHit, reason: entry.failReason };
    }
    if (fixedHit) {
      return { p, ok: false, budgetLimited: fixedBudget, entry, hit: fixedHit, reason: `固定段干涉：${fixedHit.reason}` };
    }
    const sRes = getSResults(s);
    const sHit = firstHitOf(sRes);
    const sBudget = sRes.some((r) => r.budgetExceeded);
    if (sHit) {
      recordHit(sHit);
      return { p, ok: false, budgetLimited: fixedBudget || sBudget, entry, hit: sHit, reason: `${sHit.phaseLabel}：${sHit.reason}` };
    }
    const seRes = getSEResults(s, e);
    const seHit = firstHitOf(seRes);
    const seBudget = seRes.some((r) => r.budgetExceeded);
    if (seHit) {
      recordHit(seHit);
      return { p, ok: false, budgetLimited: fixedBudget || sBudget || seBudget, entry, hit: seHit, reason: `${seHit.phaseLabel}：${seHit.reason}` };
    }
    const epRes = getEPResults(e, p);
    const epHit = firstHitOf(epRes);
    const epBudget = epRes.some((r) => r.budgetExceeded);
    if (epHit) {
      recordHit(epHit);
      return { p, ok: false, budgetLimited: fixedBudget || sBudget || seBudget || epBudget, entry, hit: epHit, reason: `${epHit.phaseLabel}：${epHit.reason}` };
    }
    const pRes = getPPostResults(p);
    const pHit = firstHitOf(pRes);
    const pBudget = pRes.some((r) => r.budgetExceeded);
    if (pHit) {
      recordHit(pHit);
      return { p, ok: false, budgetLimited: fixedBudget || sBudget || seBudget || epBudget || pBudget, entry, hit: pHit, reason: `${pHit.phaseLabel}：${pHit.reason}` };
    }
    const anyBudget = fixedBudget || sBudget || seBudget || epBudget || pBudget;
    return { p, ok: !anyBudget, budgetLimited: anyBudget, entry, hit: null, reason: anyBudget ? '动态干涉步数受限，无法排除漏检' : undefined };
  };

  // === 主循环：按 (S, E) 独立扫描并分段 ===
  const errorVerifiedCandidates: TimingCandidateInterval[] = [];
  const nominalOnlyCandidates: TimingCandidateInterval[] = [];
  let evaluatedTripleCount = 0;
  let budgetExceededCount = 0;

  const sePairs: Array<[number, number]> = [];
  for (const s of sTicks) {
    for (const e of eTicks) {
      if (s >= e) sePairs.push([s, e]);
    }
  }

  for (let pairIdx = 0; pairIdx < sePairs.length; pairIdx++) {
    if (hooks.shouldCancel?.()) {
      return {
        ...emptyBase,
        status: 'cancelled',
        searchApproachParkingMm,
        evaluatedTripleCount,
        budgetExceededCount,
        errorVerifiedCandidates,
        nominalOnlyCandidates,
        rejectedReasons: Array.from(rejectMap.entries())
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8),
        diagnostics,
        sampleInterference,
        elapsedMs: Date.now() - t0,
      };
    }

    const [s, e] = sePairs[pairIdx];
    hooks.onProgress?.({
      phase: 'segments',
      done: pairIdx + 1,
      total: sePairs.length,
      message: `复核动作组合 S=${s} / E=${e} (${pairIdx + 1}/${sePairs.length})`,
    });

    interface VerifiedP {
      nominal: PointOutcome;
      errorVerified: boolean;
      errorFailure?: { actualParkingMm: number; reason: string };
      minOverlapMargin: number;
      minSlotRemaining: number;
      minWheelMargin: number;
      overlapPass: boolean;
      passabilityPass: boolean;
    }

    const verifiedRow: Array<VerifiedP | null> = [];
    for (const p of pTicks) {
      if (p < 0 || e < p) {
        verifiedRow.push(null);
        continue;
      }
      evaluatedTripleCount++;
      const nominal = evalActualPoint(s, e, p);
      if (nominal.budgetLimited) budgetExceededCount++;
      if (!nominal.ok) {
        if (nominal.reason) addReject(nominal.reason);
        verifiedRow.push(null);
        continue;
      }

      // 误差区间复核 [P-δ, P+δ]：内部网格复用缓存，两端点按实际停车点重算（不重复扣 δ）
      if (delta === 0) {
        verifiedRow.push({
          nominal,
          errorVerified: true,
          minOverlapMargin: nominal.entry.overlapMarginMm,
          minSlotRemaining: nominal.entry.slotRemainingMm,
          minWheelMargin: nominal.entry.wheelMarginMm,
          overlapPass: nominal.entry.overlapPass,
          passabilityPass: nominal.entry.passabilityPass,
        });
        continue;
      }

      const lo = p - delta;
      const hi = p + delta;
      if (lo < 0) {
        verifiedRow.push({
          nominal,
          errorVerified: false,
          errorFailure: { actualParkingMm: lo, reason: `误差下界 P-δ=${lo} mm < 0` },
          minOverlapMargin: nominal.entry.overlapMarginMm,
          minSlotRemaining: nominal.entry.slotRemainingMm,
          minWheelMargin: nominal.entry.wheelMarginMm,
          overlapPass: nominal.entry.overlapPass,
          passabilityPass: nominal.entry.passabilityPass,
        });
        continue;
      }
      if (hi > e) {
        verifiedRow.push({
          nominal,
          errorVerified: false,
          errorFailure: { actualParkingMm: hi, reason: `误差上界 P+δ=${hi} mm > 降板终点 E=${e} mm` },
          minOverlapMargin: nominal.entry.overlapMarginMm,
          minSlotRemaining: nominal.entry.slotRemainingMm,
          minWheelMargin: nominal.entry.wheelMarginMm,
          overlapPass: nominal.entry.overlapPass,
          passabilityPass: nominal.entry.passabilityPass,
        });
        continue;
      }

      const actualPts = [...new Set([lo, hi, ...pTicks.filter((x) => x > lo && x < hi)])].sort(
        (a, b) => a - b,
      );
      let okAll = true;
      let errFail: VerifiedP['errorFailure'];
      let minOm = nominal.entry.overlapMarginMm;
      let minSr = nominal.entry.slotRemainingMm;
      let minWm = nominal.entry.wheelMarginMm;
      let ovPass = nominal.entry.overlapPass;
      let paPass = nominal.entry.passabilityPass;

      for (const ap of actualPts) {
        const res = evalActualPoint(s, e, ap);
        if (res.budgetLimited) budgetExceededCount++;
        if (!res.ok) {
          okAll = false;
          errFail = { actualParkingMm: ap, reason: res.reason ?? '误差点复核未通过' };
          break;
        }
        minOm = Math.min(minOm, res.entry.overlapMarginMm);
        minSr = Math.min(minSr, res.entry.slotRemainingMm);
        minWm = Math.min(minWm, res.entry.wheelMarginMm);
        ovPass = ovPass && res.entry.overlapPass;
        paPass = paPass && res.entry.passabilityPass;
      }

      verifiedRow.push({
        nominal,
        errorVerified: okAll,
        errorFailure: errFail,
        minOverlapMargin: minOm,
        minSlotRemaining: minSr,
        minWheelMargin: minWm,
        overlapPass: ovPass,
        passabilityPass: paPass,
      });
    }

    // 严格分段合并：仅在同一 (S, E) 下合并相邻且状态一致的采样点，遇失败/空洞立即断段
    const flushRun = (run: VerifiedP[], targetList: TimingCandidateInterval[], errVerified: boolean) => {
      if (run.length === 0) return;
      const pMin = run[0].nominal.p;
      const pMax = run[run.length - 1].nominal.p;
      const rep = run[Math.floor(run.length / 2)];
      const overlapPass = run.every((r) => r.overlapPass);
      const passabilityPass = run.every((r) => r.passabilityPass);
      targetList.push({
        id: `SE-${s}-${e}-P-${pMin}-${pMax}-${errVerified ? 'ev' : 'nom'}`,
        lowerStartMm: s,
        lowerEndMm: e,
        parkingMinMm: pMin,
        parkingMaxMm: pMax,
        samplePoints: run.map((r) => r.nominal.p),
        errorVerified: errVerified,
        errorFailure: errVerified ? undefined : run[0].errorFailure,
        motionSlotPass: true,
        overlapPass,
        passabilityPass,
        fullPass: overlapPass && passabilityPass,
        isInPlaceLowering: s === e,
        shortStrokeWarning: makeShortStrokeWarning(s, e),
        minOverlapMarginMm: Math.min(...run.map((r) => r.minOverlapMargin)),
        minSlotRemainingMm: Math.min(...run.map((r) => r.minSlotRemaining)),
        minWheelMarginMm: Math.min(...run.map((r) => r.minWheelMargin)),
        budgetLimited: false,
        representativeParkingMm: rep.nominal.p,
      });
    };

    let errRun: VerifiedP[] = [];
    let nomRun: VerifiedP[] = [];
    for (const item of verifiedRow) {
      if (!item) {
        flushRun(errRun, errorVerifiedCandidates, true);
        flushRun(nomRun, nominalOnlyCandidates, false);
        errRun = [];
        nomRun = [];
        continue;
      }
      if (item.errorVerified) {
        flushRun(nomRun, nominalOnlyCandidates, false);
        nomRun = [];
        errRun.push(item);
      } else {
        flushRun(errRun, errorVerifiedCandidates, true);
        errRun = [];
        nomRun.push(item);
      }
    }
    flushRun(errRun, errorVerifiedCandidates, true);
    flushRun(nomRun, nominalOnlyCandidates, false);
  }

  const sortCandidates = (list: TimingCandidateInterval[]) =>
    list.sort((a, b) => {
      if (a.fullPass !== b.fullPass) return a.fullPass ? -1 : 1;
      const spanA = a.parkingMaxMm - a.parkingMinMm;
      const spanB = b.parkingMaxMm - b.parkingMinMm;
      if (spanB !== spanA) return spanB - spanA;
      return b.minOverlapMarginMm - a.minOverlapMarginMm;
    });

  sortCandidates(errorVerifiedCandidates);
  sortCandidates(nominalOnlyCandidates);

  const rejectedReasons = Array.from(rejectMap.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const hasBudgetLimit = budgetExceededCount > 0;
  const status: TimingSearchStatus =
    hasBudgetLimit && errorVerifiedCandidates.length === 0 ? 'budget_limited' : 'completed';

  return {
    status,
    config,
    searchApproachParkingMm,
    pTicks,
    sTicks,
    eTicks,
    candidateTripleCount: validation.candidateTripleCount,
    evaluatedTripleCount,
    budgetExceededCount,
    errorVerifiedCandidates,
    nominalOnlyCandidates,
    rejectedReasons,
    diagnostics,
    sampleInterference,
    estimatedFieldsCount: estimatedCount,
    unknownFieldsCount: unknownCount,
    elapsedMs: Date.now() - t0,
  };
}
