import { buildSceneProxies } from './geometryProxy';
import { checkFrameInterferences } from './satCollision';
import { collectMissingCriticalFields, evaluatePoseAt } from './kinematics';
import { makePairKey } from './math3d';
import { facilityErrors, lipOnFloor, plainDockMode, site, slotMode, wheelLimit } from './ramp';
import type { DockFitScenario, DockPoseSnapshot } from './types';

export function finalHits(s: DockFitScenario, p: DockPoseSnapshot) {
  const allowed = new Set(
    plainDockMode(s)
      ? [makePairKey('dock_structure', 'tailgate'), makePairKey('dock_structure', 'tailgate_rib')]
      : s.scenarioType === 'B_tailgate_on_deck'
        ? [makePairKey('deck', 'tailgate'), makePairKey('deck', 'tailgate_rib')]
        : [makePairKey('lip', lipOnFloor(s) ? 'vehicle_floor' : 'tailgate')],
  );
  return checkFrameInterferences(s, buildSceneProxies(s, p), allowed, 0, 'loading', '最终姿态');
}
export function reach(s: DockFitScenario, p: DockPoseSnapshot) {
  const [x] = p.vehicleRearCenter;
  const limit = wheelLimit(s, p.vehicleYawDeg);
  const target = lipOnFloor(s)
    ? p.lipTip[0] - x
    : plainDockMode(s)
      ? 0 - p.tailgateTip[0]
      : (s.scenarioType === 'A_lip_on_tailgate' ? p.lipTip[0] : p.deckFront[0]) - p.tailgateTip[0];
  return {
    limit,
    margin: x - limit - s.vehicle.parkingToleranceMm,
    reachMargin: target - s.equipment.minOverlapMm,
    depth: -p.tailgateTip[0],
    remaining: site(s).slotDepthMm + p.tailgateTip[0],
  };
}

export function tipInsideSlot(s: DockFitScenario, p: DockPoseSnapshot) {
  const b = site(s),
    [x, y, z] = p.tailgateTip;
  return (
    x < 0 &&
    x >= -b.slotDepthMm &&
    Math.abs(y) <= b.slotWidthMm / 2 &&
    z >= b.slotBottomMm &&
    z <= b.slotBottomMm + b.slotHeightMm
  );
}

// 保持当前车厢位置、主板和板舌角度，逐点重算耦合姿态。各行独立，不能跨越中间的障碍拼成区间。
export function sampleSpace(s: DockFitScenario, p: DockPoseSnapshot) {
  const t = s.tailgate;
  const ticks = (min: number, max: number, step: number, extra: number) => {
    const values = [min, max];
    if (extra >= min && extra <= max) values.push(extra);
    for (let n = min; n < max; n += step) values.push(n);
    return [...new Set(values)].sort((a, b) => a - b);
  };
  const lifts = ticks(t.minLiftOffsetMm, t.maxLiftOffsetMm, 25, p.tailgateLiftOffsetMm);
  const angles = ticks(t.minPitchDeg, t.maxPitchDeg, 1, p.tailgatePitchDeg - p.vehiclePitchDeg);
  const blocked =
    collectMissingCriticalFields(s).length ||
    facilityErrors(s).length ||
    t.minPitchDeg > t.maxPitchDeg ||
    t.minLiftOffsetMm > t.maxLiftOffsetMm;
  const slot = slotMode(s);
  const trial = (x: number, lift: number, angle: number) => {
    if (blocked) return null;
    const pose = evaluatePoseAt(s, {
      parkingDistanceMm: x,
      lateralOffsetMm: p.vehicleRearCenter[1],
      yawDeg: p.vehicleYawDeg,
      tailgateLiftOffsetMm: lift,
      tailgatePitchDeg: angle,
      deckPitchDeg: p.deckPitchDeg,
      lipFlipAngleDeg: p.lipFlipAngleDeg,
    });
    if (
      pose.limitViolations.length ||
      (slot && pose.tailgateTip[0] < 0 && !tipInsideSlot(s, pose)) ||
      finalHits(s, pose).length
    )
      return null;
    return pose;
  };
  let maxDepth = 0,
    count = 0;
  const rows = angles.map((angle) =>
    lifts.map((lift) => {
      const pose = trial(p.vehicleRearCenter[0], lift, angle);
      if (!pose) return false;
      count++;
      maxDepth = Math.max(maxDepth, -pose.tailgateTip[0]);
      return slot && pose.tailgateTip[0] >= 0 ? 'outside' : true;
    }),
  );
  let nearest: number | null = null,
    deepest = 0;
  if (slot && !blocked) {
    const start = wheelLimit(s, p.vehicleYawDeg);
    const end = Math.max(
      start,
      p.vehicleRearCenter[0] - p.tailgateTip[0] + Math.abs(s.vehicle.rearOverhangMm) + 1000,
    );
    for (const x of ticks(start, end, 25, p.vehicleRearCenter[0])) {
      const pose = trial(x, p.tailgateLiftOffsetMm, p.tailgatePitchDeg - p.vehiclePitchDeg);
      if (pose && tipInsideSlot(s, pose)) {
        nearest ??= x;
        deepest = Math.max(deepest, -pose.tailgateTip[0]);
      }
    }
  }
  return { lifts, angles, rows, count, maxDepth, nearest, deepest };
}
