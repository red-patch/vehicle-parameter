import { clamp, degToRad, radToDeg, makeYawPitchTransform, transformPoint } from './math3d';
import type { DockFitScenario, Vec3Tuple } from './types';

export const siteDefaults = {
  rampHeightMm: 0,
  rampOffsetMm: 550,
  rampFlatMm: 1600,
  rampRunMm: 1200,
  railWidthMm: 650,
  railTrackMm: 1580,
  slotWidthMm: 2200,
  slotBottomMm: 80,
  slotHeightMm: 700,
  slotDepthMm: 1900,
};
export const truckDefaults = { wheelbaseMm: 3200, frontTrackMm: 1580, rearTrackMm: 1580, tireWidthMm: 220 };
export const motionDefaults = { raisedLiftMm: 0, raisedPitchDeg: -6, lowerStartMm: 3000, lowerEndMm: 1850 };
export function site(s: DockFitScenario) {
  return { ...siteDefaults, ...s.bay };
}
export function truck(s: DockFitScenario) {
  return { ...truckDefaults, ...s.vehicle };
}
export function motion(s: DockFitScenario) {
  return { ...motionDefaults, ...s.tailgate };
}
export const slotMode = (s: DockFitScenario) => s.scenarioType === 'C_slot';
export const noTailgate = (s: DockFitScenario) => s.scenarioType === 'E_direct_floor';
export const lipOnFloor = (s: DockFitScenario) => slotMode(s) || noTailgate(s);
export const plainDockMode = (s: DockFitScenario) => s.scenarioType === 'D_plain_dock';
export const tailgateOnTopMode = (s: DockFitScenario) =>
  s.scenarioType === 'B_tailgate_on_deck' || s.scenarioType === 'D_plain_dock';
export const facility = (s: DockFitScenario) => slotMode(s) || !!s.bay.rampHeightMm;
export function rampEnd(s: DockFitScenario) {
  const b = site(s);
  return b.rampHeightMm ? b.rampOffsetMm + b.rampFlatMm + b.rampRunMm : 0;
}
// 车轮圆与斜坡相切，坡顶过渡时以棱边为支点。后轮越过近端时保持台高并单独报越界。
function rise(x: number, r: number, b: ReturnType<typeof site>) {
  const u = x - b.rampOffsetMm - b.rampFlatMm;
  if (u <= 0) return b.rampHeightMm;
  const k = b.rampHeightMm / b.rampRunMm;
  const contact = clamp(u - (r * k) / Math.hypot(1, k), 0, b.rampRunMm);
  return Math.max(0, b.rampHeightMm - k * contact + Math.sqrt(Math.max(0, r * r - (u - contact) ** 2)) - r);
}
export function chassis(s: DockFitScenario, x: number, y: number, yaw: number, h: number) {
  const b = site(s),
    v = truck(s),
    r = v.wheelRadiusMm;
  const cy = Math.cos(degToRad(yaw)),
    sy = Math.sin(degToRad(yaw));
  let theta = 0,
    rear = 0,
    front = 0;
  const warnings: string[] = [];
  if (b.rampHeightMm) {
    for (let i = 0; i < 10; i++) {
      const rx = x + cy * (v.rearOverhangMm * Math.cos(theta) + (h - r) * Math.sin(theta));
      rear = rise(rx, r, b);
      front = rise(rx + cy * v.wheelbaseMm * Math.cos(theta), r, b);
      theta = Math.asin(clamp((front - rear) / v.wheelbaseMm, -1, 1));
    }
  }
  const z = r + rear - v.rearOverhangMm * Math.sin(theta) + (h - r) * Math.cos(theta);
  const origin: Vec3Tuple = [x, y, z];
  const tf = makeYawPitchTransform(origin, yaw, radToDeg(theta));
  const wheels: Vec3Tuple[] = [];
  let edge = Infinity;
  for (const axle of [0, 1])
    for (const side of [-1, 1]) {
      const pt = transformPoint(tf, [
        v.rearOverhangMm + axle * v.wheelbaseMm,
        (side * (axle ? v.frontTrackMm : v.rearTrackMm)) / 2,
        r - h,
      ]);
      wheels.push(pt);
      if (!b.rampHeightMm) continue;
      if (!axle) edge = Math.min(edge, pt[0] - b.rampOffsetMm - (Math.abs(sy) * v.tireWidthMm) / 2);
      if (
        pt[0] < rampEnd(s) + r &&
        Math.abs(pt[1] - (side * b.railTrackMm) / 2) + v.tireWidthMm / 2 > b.railWidthMm / 2
      )
        warnings.push('轮胎超出钢台横向支承范围');
      if (Math.abs(pt[2] - r - rise(pt[0], r, b)) > 3) warnings.push('左右轮高差超出纵向模型，需复核侧倾');
    }
  if (edge < -0.01) warnings.push('后轮越过钢台近月台端');
  return { tf, wheels, pitch: radToDeg(theta), rear, front, edge, warnings: [...new Set(warnings)] };
}
export function wheelLimit(s: DockFitScenario, yaw = s.vehicle.yawDeg) {
  if (!s.bay.rampHeightMm) return 0;
  let lo = 0,
    hi = s.bay.rampOffsetMm ?? siteDefaults.rampOffsetMm;
  hi += s.vehicle.rearOverhangMm + 3000;
  for (let i = 0; i < 24; i++) {
    const x = (lo + hi) / 2;
    if (chassis(s, x, 0, yaw, s.vehicle.cargoFloorHeightMm ?? 1000).edge < 0) lo = x;
    else hi = x;
  }
  return hi < 0.001 ? 0 : Math.ceil(hi);
}

export function facilityErrors(s: DockFitScenario) {
  const b = site(s),
    k = motion(s),
    errors: string[] = [];
  if (b.rampHeightMm && b.railWidthMm >= b.railTrackMm) errors.push('两条钢台重叠，请核对中心距');
  if (slotMode(s)) {
    if (k.lowerStartMm < k.lowerEndMm || k.lowerEndMm < (s.vehicle.parkingDistanceMm ?? 0))
      errors.push('降板起点不能小于终点，终点不能小于停车距离');
    if (b.slotBottomMm + b.slotHeightMm + 35 > (b.dockHeightMm ?? 1100) - (s.deck.thicknessMm ?? 140))
      errors.push('槽顶及示意顶板超出水平主板底面');
    if (k.raisedLiftMm < s.tailgate.minLiftOffsetMm || k.raisedLiftMm > s.tailgate.maxLiftOffsetMm)
      errors.push('进场抬升量超出升降限位');
    if (k.raisedPitchDeg < s.tailgate.minPitchDeg || k.raisedPitchDeg > s.tailgate.maxPitchDeg)
      errors.push('预抬角超出工作限位');
  }
  return errors;
}
