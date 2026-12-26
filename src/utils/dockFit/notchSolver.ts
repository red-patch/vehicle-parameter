import { evaluatePoseAt, getFieldQuality } from './kinematics';
import { transformPoint, worldToLocalPoint, lerp } from './math3d';
import { gateSections, invalidCut, shoulderGap, cutSides, ribConflicts, tipBounds } from './notch';
import type {
  DockFitEvaluation,
  DockFitScenario,
  DockPoseSnapshot,
  TailgateParams,
  Vec3Tuple,
} from './types';

// 逐平面裁剪凸体，补齐截面以保留肩台棱角落在板内时的极值。
type Faces = Vec3Tuple[][];
function clip(faces: Faces, axis: number, limit: number, sign: number): Faces {
  const cap: Vec3Tuple[] = [],
    result: Faces = [];
  for (const face of faces) {
    const row: Vec3Tuple[] = [];
    let prev = face[face.length - 1];
    for (const cur of face) {
      const a = (prev[axis] - limit) * sign,
        b = (cur[axis] - limit) * sign;
      if (a < 0 !== b < 0) {
        const p = prev.map((v, i) => lerp(v, cur[i], a / (a - b))) as Vec3Tuple;
        row.push(p);
        if (!cap.some((v) => v.every((x, i) => Math.abs(x - p[i]) < 1e-7))) cap.push(p);
      }
      if (b >= 0) row.push(cur);
      prev = cur;
    }
    if (row.length) result.push(row);
  }
  if (cap.length >= 3) {
    const x = (axis + 1) % 3,
      y = (axis + 2) % 3;
    const mean = (i: number) => cap.reduce((sum, v) => sum + v[i], 0) / cap.length;
    const cx = mean(x),
      cy = mean(y);
    const angle = (p: Vec3Tuple) => Math.atan2(p[y] - cy, p[x] - cx);
    result.push(cap.sort((a, b) => angle(a) - angle(b)));
  }
  return result;
}
const faces = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];
function inHeight(s: DockFitScenario, p: DockPoseSnapshot, local: Vec3Tuple[]) {
  const vs = local.map((v) => transformPoint(p.tailgateTransform, v));
  const top = s.bay.dockHeightMm ?? 1100;
  const floor = Math.max(
    50,
    top - Math.max((s.deck.thicknessMm ?? 140) + 350, s.bay.underClearanceHeightMm ?? 600),
  );
  if (vs.every((v) => v[2] > top) || vs.every((v) => v[2] < floor)) return [];
  return clip(
    clip(
      faces.map((face) => face.map((i) => vs[i])),
      2,
      top,
      -1,
    ),
    2,
    floor,
    1,
  );
}
function overPit(body: Faces, p: DockPoseSnapshot, tolerance: number) {
  return clip(clip(body, 0, tolerance, -1), 0, p.deckHinge[0] - 40 - tolerance, 1);
}

// 固定搭接姿态，仅沿仓内方向平移。最大插入量以板尖中点越过固定前沿为正。
export function shoulderMetrics(s: DockFitScenario, p: DockPoseSnapshot) {
  let clearance = Infinity,
    travel = Infinity;
  const half = shoulderGap(s) / 2,
    center = s.deck.lateralOffsetMm;
  const margin = s.tailgate.notchMarginMm ?? 0;
  if (invalidCut(s.tailgate)) return null;
  for (const local of gateSections(s.tailgate)) {
    const body = inHeight(s, p, local);
    for (const f of overPit(body, p, 0))
      for (const v of f) clearance = Math.min(clearance, half - Math.abs(v[1] - center));
    for (const sign of [-1, 1]) {
      // 刚好满足预留间隙的直边允许沿肩台平移，只用越界部分确定纵向止点。
      const edge = center + sign * (half - margin);
      if (!body.some((f) => f.some((v) => sign * (v[1] - edge) > 1e-7))) continue;
      const outside = clip(body, 1, edge, sign);
      for (const f of outside) for (const v of f) travel = Math.min(travel, v[0]);
    }
  }
  return { clearance, maxInsertion: Math.min(-p.deckHinge[0] + 40, travel - p.tailgateTip[0]) };
}

export function solveNotches(s: DockFitScenario, ev: DockFitEvaluation, shape: 'square' | 'diagonal') {
  const t = s.tailgate;
  const fail = (error: string) => ({ error, candidate: null });
  if (
    ev.missingCriticalFields.length ||
    !t.widthMm ||
    !t.lengthMm ||
    !t.thicknessMm ||
    !s.deck.widthMm ||
    ['tailgate.widthMm', 'tailgate.thicknessMm', 'deck.widthMm', 'bay.shoulderGapMm'].some(
      (k) =>
        getFieldQuality(s, k) === 'unknown' && (k !== 'bay.shoulderGapMm' || s.bay.shoulderGapMm != null),
    )
  )
    return fail('请先补齐月台、主板、车辆和尾板尺寸');
  const half = shoulderGap(s) / 2,
    margin = t.notchMarginMm ?? 0;
  if (2 * half < s.deck.widthMm || half <= margin) return fail('肩台净宽不足，请核对主板宽度和侧隙');
  if (ev.fullProcess.budgetExceededSegments.length) return fail('轨迹采样受限，无法反算');
  const width = t.widthMm,
    L = t.lengthMm;
  const original = gateSections({ ...t, notchShape: 'none' });
  const sides = [
    { sign: 1, w: 0, d: 0 },
    { sign: -1, w: 0, d: 0 },
  ];
  const visit = (p: DockPoseSnapshot) => {
    for (const section of original) {
      const body = overPit(inHeight(s, p, section), p, s.vehicle.parkingToleranceMm);
      for (const side of sides) {
        const boundary = s.deck.lateralOffsetMm + side.sign * (half - margin);
        const region = clip(body, 1, boundary, side.sign);
        for (const face of region)
          for (const point of face) {
            const [x, y] = worldToLocalPoint(p.tailgateTransform, point);
            side.w = Math.max(side.w, width / 2 - side.sign * y);
            side.d = Math.max(side.d, L + x);
          }
      }
    }
  };
  visit(ev.finalDocking.pose);
  ev.fullProcess.timeline.segments.forEach((seg, i) => {
    const n = Math.max(8, ev.fullProcess.segmentResults[i].stepCount);
    for (let j = 0; j <= n; j++) visit(evaluatePoseAt(s, seg.sample(j / n), seg.id));
  });
  // 直角包住相交区域的外接矩形。斜边通过其内角，优先等比例放大两截距。
  for (const a of sides) {
    if (a.w < 1e-6 || a.d < 1e-6) {
      a.w = a.d = 0;
      continue;
    }
    if (shape === 'diagonal') {
      const d = Math.min(2 * a.d, L - 1);
      if (d <= a.d) return fail('斜切深度已达根轴，请调整停车位置');
      a.w /= 1 - a.d / d;
      a.d = d;
    }
    a.w = Math.ceil(a.w - 1e-7);
    a.d = Math.ceil(a.d - 1e-7);
  }
  const [left, right] = sides;
  const candidate: TailgateParams = {
    ...t,
    notchShape: shape,
    leftCutMm: left.w,
    leftDepthMm: left.d,
    rightCutMm: right.w,
    rightDepthMm: right.d,
  };
  const error = invalidCut(candidate);
  if (error) return fail(error + '，请调整停车位置或缺口形式');
  const { lo, hi } = tipBounds(candidate);
  return {
    error: null,
    candidate,
    remaining: hi - lo,
    conflicts: ribConflicts(candidate).length,
    needed: cutSides(candidate).some((a) => a.w),
  };
}
