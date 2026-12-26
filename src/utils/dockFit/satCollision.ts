// 3D 分离轴定理（SAT）精确碰撞检测、落板接触截停二分求解与帧率无关动态干涉扫描（零 Three.js 依赖）

import {
  aabbIntersects,
  buildSceneProxies,
  mergeAabb,
  type Aabb3,
  type ConvexPolyhedron,
} from './geometryProxy';
import { evaluatePoseAt } from './kinematics';
import { lerp, makePairKey, vecCross, vecDot, vecNorm, vecScale } from './math3d';
import { plainDockMode, tailgateOnTopMode } from './ramp';
import {
  DOCK_TOLERANCES,
  type DockFitScenario,
  type FreeDebugOverrides,
  type InterferenceEvent,
  type MotionTimeline,
  type SegmentScanResult,
  type Vec3Tuple,
} from './types';

export interface SatResult {
  intersects: boolean;
  /** 相交时为穿透深度（mm > 0）；分离时为 0 */
  penetrationMm: number;
  /** 分离时的下界间距（mm >= 0） */
  separationMm: number;
  /** 近似碰撞中心点（世界坐标 mm） */
  contactPoint: Vec3Tuple;
  /** 建议侧视剖面定位的 Y 坐标（mm） */
  ySliceMm: number;
}

function projectVerts(verts: Vec3Tuple[], axis: Vec3Tuple): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of verts) {
    const p = vecDot(v, axis);
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

function buildAxes(a: ConvexPolyhedron, b: ConvexPolyhedron): Vec3Tuple[] {
  const axes: Vec3Tuple[] = [];
  for (const n of a.uniqueNormals) {
    if (vecNorm(n) > 1e-6) axes.push(n);
  }
  for (const n of b.uniqueNormals) {
    if (vecNorm(n) > 1e-6) axes.push(n);
  }
  for (const ea of a.uniqueEdges) {
    for (const eb of b.uniqueEdges) {
      const c = vecCross(ea, eb);
      const cn = vecNorm(c);
      if (cn > 1e-4) {
        axes.push(vecScale(c, 1 / cn));
      }
    }
  }
  return axes;
}

/** 3D 凸多面体 SAT 测试 */
export function testConvexSat(a: ConvexPolyhedron, b: ConvexPolyhedron): SatResult {
  if (!aabbIntersects(a.aabb, b.aabb, 0.5)) {
    const dx = Math.max(0, Math.max(a.aabb.minX - b.aabb.maxX, b.aabb.minX - a.aabb.maxX));
    const dy = Math.max(0, Math.max(a.aabb.minY - b.aabb.maxY, b.aabb.minY - a.aabb.maxY));
    const dz = Math.max(0, Math.max(a.aabb.minZ - b.aabb.maxZ, b.aabb.minZ - a.aabb.maxZ));
    return {
      intersects: false,
      penetrationMm: 0,
      separationMm: Math.hypot(dx, dy, dz),
      contactPoint: [
        (Math.max(a.aabb.minX, b.aabb.minX) + Math.min(a.aabb.maxX, b.aabb.maxX)) / 2,
        (Math.max(a.aabb.minY, b.aabb.minY) + Math.min(a.aabb.maxY, b.aabb.maxY)) / 2,
        (Math.max(a.aabb.minZ, b.aabb.minZ) + Math.min(a.aabb.maxZ, b.aabb.maxZ)) / 2,
      ],
      ySliceMm: 0,
    };
  }

  const axes = buildAxes(a, b);
  let minOverlap = Infinity;
  let maxGap = 0;

  for (const axis of axes) {
    const [minA, maxA] = projectVerts(a.vertices, axis);
    const [minB, maxB] = projectVerts(b.vertices, axis);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) {
      const gap = -overlap;
      if (gap > maxGap) maxGap = gap;
      return {
        intersects: false,
        penetrationMm: 0,
        separationMm: maxGap,
        contactPoint: [0, 0, 0],
        ySliceMm: 0,
      };
    }
    if (overlap < minOverlap) minOverlap = overlap;
  }

  // 计算 AABB 重叠区中心作为碰撞定位与推荐 Y 剖切面
  const cx = (Math.max(a.aabb.minX, b.aabb.minX) + Math.min(a.aabb.maxX, b.aabb.maxX)) / 2;
  const cy = (Math.max(a.aabb.minY, b.aabb.minY) + Math.min(a.aabb.maxY, b.aabb.maxY)) / 2;
  const cz = (Math.max(a.aabb.minZ, b.aabb.minZ) + Math.min(a.aabb.maxZ, b.aabb.maxZ)) / 2;

  return {
    intersects: true,
    penetrationMm: minOverlap,
    separationMm: 0,
    contactPoint: [cx, cy, cz],
    ySliceMm: cy,
  };
}

/** 是否为无需互相检查碰撞的静态/同属刚体对 */
function shouldSkipPair(a: ConvexPolyhedron, b: ConvexPolyhedron): boolean {
  if (a.category === 'mechanism' || b.category === 'mechanism') {
    const other = a.category === 'mechanism' ? b : a;
    return !['dock_structure', 'bumper', 'deck', 'lip', 'lip_bump'].includes(other.category);
  }
  if (a.id === b.id || (a.category === 'tailgate' && b.category === 'tailgate')) return true;
  if (a.category === 'dock_structure' && b.category === 'dock_structure') return true;
  if (a.category === 'dock_structure' && b.category === 'bumper') return true;
  if (b.category === 'dock_structure' && a.category === 'bumper') return true;
  if (a.category === 'bumper' && b.category === 'bumper') return true;
  // 同一车体内部结构
  const vehCats = new Set(['vehicle_floor', 'vehicle_body', 'rear_door']);
  if (vehCats.has(a.category) && vehCats.has(b.category)) return true;
  // 尾板自身与其加强筋
  if (
    (a.category === 'tailgate' && b.category === 'tailgate_rib') ||
    (b.category === 'tailgate' && a.category === 'tailgate_rib') ||
    (a.category === 'tailgate_rib' && b.category === 'tailgate_rib')
  ) {
    return true;
  }
  // 主板与自身板舌/铰链凸起
  const deckLipCats = new Set(['deck', 'lip', 'lip_bump']);
  if (deckLipCats.has(a.category) && deckLipCats.has(b.category)) return true;
  if ((a.category === 'deck' && b.id === 'slot_top') || (b.category === 'deck' && a.id === 'slot_top'))
    return false;
  // 主板铰轴在后缘与仓内楼板边界相接
  if (
    (a.category === 'deck' && b.category === 'dock_structure') ||
    (b.category === 'deck' && a.category === 'dock_structure')
  ) {
    return true;
  }
  // 尾板根部与车厢地板铰接
  if (
    (a.category === 'tailgate' && b.category === 'vehicle_floor') ||
    (b.category === 'tailgate' && a.category === 'vehicle_floor')
  ) {
    return true;
  }
  if (
    (a.category === 'tailgate_rib' && b.category === 'vehicle_floor') ||
    (b.category === 'tailgate_rib' && a.category === 'vehicle_floor')
  ) {
    return true;
  }
  // 尾板在收纳/工作时贴近自身车厢后框属设计铰接，非月台干涉
  if (
    (a.category === 'tailgate' && b.category === 'vehicle_body') ||
    (b.category === 'tailgate' && a.category === 'vehicle_body')
  ) {
    return true;
  }
  if (
    (a.category === 'tailgate_rib' && b.category === 'vehicle_body') ||
    (b.category === 'tailgate_rib' && a.category === 'vehicle_body')
  ) {
    return true;
  }
  // 常规接触允许不查地坑底板之外的无意义同侧刚体
  if (
    (a.category === 'rear_door' && b.category === 'rear_door') ||
    (a.category === 'lip_bump' && b.category === 'dock_structure') ||
    (b.category === 'lip_bump' && a.category === 'dock_structure')
  ) {
    return true;
  }
  return false;
}

/** 单帧检测：返回当前时刻所有有效干涉事件（放行接触对仅在穿透 > 1 mm 时报警） */
export function checkFrameInterferences(
  scenario: DockFitScenario,
  proxies: ConvexPolyhedron[],
  allowedContactPairs: Set<string>,
  tSec: number,
  phase: InterferenceEvent['phase'],
  phaseLabel: string,
): InterferenceEvent[] {
  const events: InterferenceEvent[] = [];
  for (let i = 0; i < proxies.length; i++) {
    const a = proxies[i];
    for (let j = i + 1; j < proxies.length; j++) {
      const b = proxies[j];
      if (!aabbIntersects(a.aabb, b.aabb) || shouldSkipPair(a, b)) continue;

      const pairKey = makePairKey(a.category, b.category);
      const isAllowed = allowedContactPairs.has(pairKey);

      const res = testConvexSat(a, b);
      if (!res.intersects) continue;

      // 放行接触对允许 ≤ 1 mm 数值贴合穿透
      if (isAllowed && res.penetrationMm <= DOCK_TOLERANCES.contactPenetrationMm) {
        continue;
      }
      // 非放行对亦忽略极微弱浮点切边（< 0.5 mm）
      if (!isAllowed && res.penetrationMm < 0.5) {
        continue;
      }

      events.push({
        id: `${phase}:${a.id}:${b.id}`,
        tSec,
        phase,
        phaseLabel,
        partA: a.id,
        partALabel: a.label,
        partB: b.id,
        partBLabel: b.label,
        penetrationMm: Number(res.penetrationMm.toFixed(1)),
        contactPoint: res.contactPoint,
        ySliceMm: Math.round(res.ySliceMm),
        isAllowedPairExcess: isAllowed,
        reason: isAllowed
          ? `${a.label} 与 ${b.label} 贴合穿透 ${res.penetrationMm.toFixed(1)} mm（超过容差 ${DOCK_TOLERANCES.contactPenetrationMm} mm）`
          : `${a.label} 与 ${b.label} 发生干涉，穿透约 ${res.penetrationMm.toFixed(1)} mm`,
      });
    }
  }
  void scenario;
  return events;
}

/**
 * 落板阶段接触截停二分求解：
 * - 场景 A：保持板舌展开角与尾板姿态，二分主板坡角 α，使板舌底面精准落稳在尾板上表面；
 * - 场景 B：保持主板坡角，二分尾板倾角 β，使尾板底面（含加强筋）精准落稳在主板上表面。
 */
export function solveContactLanding(scenario: DockFitScenario): {
  overrides: FreeDebugOverrides;
  contactStopInfo: NonNullable<MotionTimeline['contactStopInfo']>;
} {
  if (!tailgateOnTopMode(scenario)) {
    const direct = scenario.scenarioType === 'C_slot';
    const target = direct ? '车厢地板' : '尾板上表面';
    const highAngle = Math.min(scenario.deck.maxPitchDeg, Math.max((scenario.deck.pitchDeg ?? 0) + 8, 6));
    const lowAngle = scenario.deck.minPitchDeg;

    const testOverlapAtDeckPitch = (deckPitch: number): boolean => {
      const pose = evaluatePoseAt(scenario, { deckPitchDeg: deckPitch }, 'dock_contact', 0, false);
      const proxies = buildSceneProxies(scenario, pose);
      const lip = proxies.find((p) => p.category === 'lip');
      return (
        !!lip &&
        proxies.some(
          (p) => p.category === (direct ? 'vehicle_floor' : 'tailgate') && testConvexSat(lip, p).intersects,
        )
      );
    };

    if (testOverlapAtDeckPitch(highAngle)) {
      return {
        overrides: { deckPitchDeg: highAngle },
        contactStopInfo: {
          targetLabel: target,
          stoppedAngleDeg: Number(highAngle.toFixed(2)),
          contacted: true,
          note: '主板位于上限位已发生接触，建议检查停车距离与尾板高度',
        },
      };
    }

    // 细扫寻找自上而下首次接触区间，避免薄板在下限位处直接穿透到目标板下方而漏检
    const sweepSteps = Math.max(24, Math.ceil((highAngle - lowAngle) * 4));
    let hi = highAngle;
    let lo: number | null = null;
    for (let s = 1; s <= sweepSteps; s++) {
      const ang = lerp(highAngle, lowAngle, s / sweepSteps);
      if (testOverlapAtDeckPitch(ang)) {
        lo = ang;
        break;
      }
      hi = ang;
    }

    if (lo === null) {
      const fallback = scenario.deck.pitchDeg ?? 0;
      return {
        overrides: { deckPitchDeg: fallback },
        contactStopInfo: {
          targetLabel: target,
          stoppedAngleDeg: Number(fallback.toFixed(2)),
          contacted: false,
          note: `主板降至下限位 ${lowAngle}° 仍未接触${target}`,
        },
      };
    }

    let loVal: number = lo;
    for (let i = 0; i < 24; i++) {
      const mid: number = (hi + loVal) / 2;
      if (testOverlapAtDeckPitch(mid)) {
        loVal = mid;
      } else {
        hi = mid;
      }
    }
    const stopped = Number(hi.toFixed(2));
    return {
      overrides: { deckPitchDeg: stopped },
      contactStopInfo: {
        targetLabel: target,
        stoppedAngleDeg: stopped,
        contacted: true,
        note: `主板回落至 ${stopped.toFixed(1)}° 时板舌底面贴合${target}`,
      },
    };
  }

  // 场景 B / D（普货水泥台）：尾板从抬起角（更负）向正方向落下，直至尾板或加强筋首次接触目标台面
  const isPlainDock = plainDockMode(scenario);
  const supportLabel = isPlainDock ? '水泥月台顶面' : '主板上表面';
  const raisedAngle = scenario.tailgate.approachPitchDeg ?? -22;
  const lowAngle = scenario.tailgate.maxPitchDeg;

  const testTailgateHitDeck = (tgPitch: number): { hits: boolean; hitLabel?: string } => {
    const pose = evaluatePoseAt(scenario, { tailgatePitchDeg: tgPitch }, 'dock_contact', 0, false);
    const proxies = buildSceneProxies(scenario, pose);
    const support = proxies.find((p) => (isPlainDock ? p.id === 'dock_plain_slab' : p.category === 'deck'));
    if (!support) return { hits: false };
    const tgParts = proxies.filter((p) => p.category === 'tailgate' || p.category === 'tailgate_rib');
    for (const part of tgParts) {
      if (testConvexSat(part, support).intersects) {
        return { hits: true, hitLabel: part.label };
      }
    }
    return { hits: false };
  };

  if (testTailgateHitDeck(raisedAngle).hits) {
    return {
      overrides: { tailgatePitchDeg: raisedAngle },
      contactStopInfo: {
        targetLabel: supportLabel,
        stoppedAngleDeg: Number(raisedAngle.toFixed(2)),
        contacted: true,
        note: `尾板抬起初始位已触及${isPlainDock ? '水泥月台' : '主板'}，请调大停车距离或降低尾板高度`,
      },
    };
  }

  // 细扫寻找首次接触区间，避免薄板直接穿至目标台面下方漏检
  const sweepSteps = Math.max(24, Math.ceil((lowAngle - raisedAngle) * 4));
  let lo = raisedAngle;
  let hi: number | null = null;
  let firstHitLabel = supportLabel;
  for (let s = 1; s <= sweepSteps; s++) {
    const ang = lerp(raisedAngle, lowAngle, s / sweepSteps);
    const hit = testTailgateHitDeck(ang);
    if (hit.hits) {
      hi = ang;
      if (hit.hitLabel) firstHitLabel = hit.hitLabel;
      break;
    }
    lo = ang;
  }

  if (hi === null) {
    const fallback = scenario.tailgate.pitchDeg ?? 0;
    return {
      overrides: { tailgatePitchDeg: fallback },
      contactStopInfo: {
        targetLabel: supportLabel,
        stoppedAngleDeg: Number(fallback.toFixed(2)),
        contacted: false,
        note: `尾板降至限位 ${lowAngle}° 仍未接触${supportLabel}`,
      },
    };
  }

  let hiVal: number = hi;
  for (let i = 0; i < 24; i++) {
    const mid: number = (lo + hiVal) / 2;
    const hit = testTailgateHitDeck(mid);
    if (hit.hits) {
      hiVal = mid;
      if (hit.hitLabel) firstHitLabel = hit.hitLabel;
    } else {
      lo = mid;
    }
  }
  const stopped = Number(lo.toFixed(2));
  return {
    overrides: { tailgatePitchDeg: stopped },
    contactStopInfo: {
      targetLabel: `${supportLabel}（首触：${firstHitLabel}）`,
      stoppedAngleDeg: stopped,
      contacted: true,
      note: `尾板落至 ${stopped.toFixed(1)}° 时 ${firstHitLabel} 接触${supportLabel}并停稳`,
    },
  };
}

/** 计算相邻两帧间所有运动部件的最大顶点位移（mm）与最薄特征厚度（mm） */
function estimateMaxDisplacement(
  proxiesA: ConvexPolyhedron[],
  proxiesB: ConvexPolyhedron[],
): { maxDispMm: number; minThicknessMm: number } {
  const mapA = new Map<string, ConvexPolyhedron>();
  for (const p of proxiesA) mapA.set(p.id, p);

  let maxDispMm = 0;
  let minThicknessMm = Infinity;
  for (const pb of proxiesB) {
    if (pb.category === 'dock_structure' || pb.category === 'bumper') continue;
    if (pb.minThicknessMm < minThicknessMm) minThicknessMm = pb.minThicknessMm;
    const pa = mapA.get(pb.id);
    if (!pa || pa.vertices.length !== pb.vertices.length) continue;
    for (let k = 0; k < pb.vertices.length; k++) {
      const va = pa.vertices[k];
      const vb = pb.vertices[k];
      const d = Math.hypot(vb[0] - va[0], vb[1] - va[1], vb[2] - va[2]);
      if (d > maxDispMm) maxDispMm = d;
    }
  }
  return {
    maxDispMm,
    minThicknessMm: Number.isFinite(minThicknessMm) ? minThicknessMm : 20,
  };
}

/** 计算段内扫掠 AABB，粗筛是否有任何潜在碰撞对 */
function estimateSweptOverlap(samples: ConvexPolyhedron[][], allowedSet: Set<string>): boolean {
  if (samples.length === 0) return false;
  const sweptMap = new Map<string, { poly: ConvexPolyhedron; aabb: Aabb3 }>();
  for (const frame of samples) {
    for (const p of frame) {
      const existing = sweptMap.get(p.id);
      if (existing) {
        existing.aabb = mergeAabb(existing.aabb, p.aabb);
      } else {
        sweptMap.set(p.id, { poly: p, aabb: p.aabb });
      }
    }
  }
  const entries = Array.from(sweptMap.values());
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      if (shouldSkipPair(a.poly, b.poly)) continue;
      if (aabbIntersects(a.aabb, b.aabb, 2)) {
        void allowedSet;
        return true;
      }
    }
  }
  return false;
}

export interface DynamicScanOptions {
  /** 单段采样步数预算上限（默认 4000，测试可下调以验证待确认分支） */
  onLimit?: (msg: string) => void;
  maxStepsPerSegment?: number;
  /** 可选强行覆盖的每步安全位移上限（mm） */
  maxSafeStepDispMm?: number;
}

/** 单段帧率无关动态干涉扫描（供全过程扫描与 V1.5 分段缓存搜索共用） */
export function scanSingleSegment(
  scenario: DockFitScenario,
  seg: MotionTimeline['segments'][number],
  options: DynamicScanOptions = {},
): SegmentScanResult {
  const maxSteps = options.maxStepsPerSegment ?? DOCK_TOLERANCES.defaultMaxStepsPerSegment;
  const maxDispLimit = options.maxSafeStepDispMm ?? DOCK_TOLERANCES.safeStepMaxDispMm;
  const allowedSet = new Set(seg.allowedContactPairs);
  const coarseCount = 8;
  const coarseFrames: ConvexPolyhedron[][] = [];
  let totalEstimatedArcDisp = 0;
  let minThick = Infinity;

  for (let i = 0; i <= coarseCount; i++) {
    const u = i / coarseCount;
    const tSec = lerp(seg.startSec, seg.endSec, u);
    const pose = evaluatePoseAt(scenario, seg.sample(u), seg.id, tSec, false);
    const proxies = buildSceneProxies(scenario, pose);
    pose.limitViolations.forEach((msg) => options.onLimit?.(msg));
    coarseFrames.push(proxies);
    if (i > 0) {
      const est = estimateMaxDisplacement(coarseFrames[i - 1], proxies);
      totalEstimatedArcDisp += est.maxDispMm;
      if (est.minThicknessMm < minThick) minThick = est.minThicknessMm;
    }
  }

  const safeDisp = Math.max(
    1,
    Math.min(
      maxDispLimit,
      (Number.isFinite(minThick) ? minThick : 18) * DOCK_TOLERANCES.safeStepThicknessRatio,
    ),
  );
  const requiredSafeSteps = Math.max(1, Math.ceil(totalEstimatedArcDisp / safeDisp));
  const hasSweptCandidate = estimateSweptOverlap(coarseFrames, allowedSet);

  if (!hasSweptCandidate) {
    return {
      phase: seg.id,
      label: seg.label,
      startSec: seg.startSec,
      endSec: seg.endSec,
      stepCount: coarseCount,
      requiredSafeSteps,
      budgetExceeded: false,
      interferences: [],
    };
  }

  const budgetExceeded = requiredSafeSteps > maxSteps;
  const actualSteps = Math.min(requiredSafeSteps, maxSteps);
  const segInterferences: InterferenceEvent[] = [];
  const seenIds = new Set<string>();

  // 检测当前段：若遇到新碰撞对，在相邻步间二分精化至 ≤ 1 ms
  let prevT = seg.startSec;
  for (let step = 0; step <= actualSteps; step++) {
    const u = step / actualSteps;
    const tSec = lerp(seg.startSec, seg.endSec, u);
    const pose = evaluatePoseAt(scenario, seg.sample(u), seg.id, tSec, false);
    const proxies = buildSceneProxies(scenario, pose);
    pose.limitViolations.forEach((msg) => options.onLimit?.(msg));
    const hits = checkFrameInterferences(scenario, proxies, allowedSet, tSec, seg.id, seg.label);

    for (const hit of hits) {
      hit.id = seg.startSec + '-' + hit.id;
      if (seenIds.has(hit.id)) continue;
      let refinedHit = hit;
      if (step > 0) {
        let loT = prevT;
        let hiT = tSec;
        const span = Math.max(1e-6, seg.endSec - seg.startSec);
        while (hiT - loT > DOCK_TOLERANCES.refineTimeEpsilonSec) {
          const midT = (loT + hiT) / 2;
          const midU = (midT - seg.startSec) / span;
          const midPose = evaluatePoseAt(scenario, seg.sample(midU), seg.id, midT, false);
          const midProxies = buildSceneProxies(scenario, midPose);
          const midHits = checkFrameInterferences(
            scenario,
            midProxies,
            allowedSet,
            midT,
            seg.id,
            seg.label,
          );
          const match = midHits.find((h) => seg.startSec + '-' + h.id === hit.id);
          if (match) {
            hiT = midT;
            refinedHit = { ...match, id: hit.id };
          } else {
            loT = midT;
          }
        }
      }
      seenIds.add(refinedHit.id);
      segInterferences.push(refinedHit);
    }
    prevT = tSec;
  }

  return {
    phase: seg.id,
    label: seg.label,
    startSec: seg.startSec,
    endSec: seg.endSec,
    stepCount: actualSteps,
    requiredSafeSteps,
    budgetExceeded,
    interferences: segInterferences,
  };
}

/**
 * 帧率无关动态干涉全过程扫描：
 * 1) 粗采样估算扫掠 AABB 与最大位移；
 * 2) 按安全步长（≤ minThickness/3 且 ≤ 5 mm）决定采样步数；
 * 3) 超预算标为 budgetExceeded（待确认）；
 * 4) 命中后二分精化首次碰撞时间至 ≤ 1 ms。
 */
export function scanDynamicInterference(
  scenario: DockFitScenario,
  timeline: MotionTimeline,
  options: DynamicScanOptions = {},
): {
  segmentResults: SegmentScanResult[];
  firstInterference: InterferenceEvent | null;
  allInterferences: InterferenceEvent[];
  budgetExceededSegments: SegmentScanResult[];
} {
  const segmentResults: SegmentScanResult[] = [];
  const allInterferences: InterferenceEvent[] = [];
  const budgetExceededSegments: SegmentScanResult[] = [];
  let firstInterference: InterferenceEvent | null = null;

  for (const seg of timeline.segments) {
    const segResult = scanSingleSegment(scenario, seg, options);
    segmentResults.push(segResult);
    for (const ev of segResult.interferences) {
      allInterferences.push(ev);
      if (!firstInterference || ev.tSec < firstInterference.tSec) {
        firstInterference = ev;
      }
    }
    if (segResult.budgetExceeded) budgetExceededSegments.push(segResult);
  }

  return {
    segmentResults,
    firstInterference,
    allInterferences,
    budgetExceededSegments,
  };
}
