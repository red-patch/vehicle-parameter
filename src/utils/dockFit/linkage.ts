import { noTailgate } from './ramp';
import { clamp, degToRad, radToDeg, transformPoint } from './math3d';
import type { DockFitScenario, DockPoseSnapshot, DockScenarioType, TailgateParams, Vec3Tuple } from './types';

// 四连杆的上销与板根同轴。两根等长平行臂间的竖直销距在实测前按示意值处理。
export const pinSpacing = 120;
export function liftFromAngle(t: TailgateParams, angle: number) {
  return t.lowerPivotOffsetZMm + t.armLengthMm * Math.sin(degToRad(angle));
}
export function armAngle(t: TailgateParams, lift: number) {
  return radToDeg(Math.asin(clamp((lift - t.lowerPivotOffsetZMm) / t.armLengthMm, -1, 1)));
}
export function alignedPivot(arm: number, z: number, rootX: number) {
  return rootX + Math.sqrt(Math.max(0, arm ** 2 - z ** 2));
}

export function withBridge(s: DockFitScenario, mode: DockScenarioType): DockFitScenario {
  if (mode === s.scenarioType) return s;
  const angles = { ...s.bridgeAngles, [s.scenarioType]: s.lip.flipAngleDeg };
  const flipAngleDeg = Object.hasOwn(angles, mode)
    ? (angles[mode] ?? null)
    : mode !== 'B_tailgate_on_deck' && mode !== 'D_plain_dock'
      ? 0
      : -90;
  return {
    ...s,
    scenarioType: mode,
    strategy: mode === 'C_slot' ? 'deploy_then_reverse' : s.strategy,
    bridgeAngles: angles,
    lip: { ...s.lip, flipAngleDeg, hangingInScenarioB: true },
  };
}

// v1 的 X 参数未参与解算。仅在打开旧场景时迁移，保留原有齐平位置。
export function normalizeMechanism(s: DockFitScenario) {
  const t = s.tailgate;
  if (!t || t.stowedPitchDeg != null) return s;
  return {
    ...s,
    tailgate: {
      ...t,
      stowedPitchDeg: -90,
      lowerPivotOffsetXMm: alignedPivot(t.armLengthMm, t.lowerPivotOffsetZMm, t.rootBaseOffsetXMm),
    },
  };
}

export type Link = { a: Vec3Tuple; b: Vec3Tuple; kind: 'arm' | 'bracket' | 'lift' | 'tilt' | 'beam' };
export function mechanismLinks(s: DockFitScenario, pose: DockPoseSnapshot): Link[] {
  const t = s.tailgate;
  if (noTailgate(s) || t.kinematicsMode !== 'cantilever_four_bar' || !pose.tailgateReachable) return [];
  const width = Math.min(t.widthMm ?? 1800, s.vehicle.overallWidthMm ?? 1920);
  const spread = width * 0.31;
  const base = (y: number, h: number) =>
    transformPoint(pose.vehicleTransform, [
      t.lowerPivotOffsetXMm,
      t.lateralOffsetMm + y,
      t.lowerPivotOffsetZMm + h,
    ]);
  const root = (y: number, h: number) =>
    transformPoint(pose.vehicleTransform, [
      pose.tailgateOffsetX,
      t.lateralOffsetMm + y,
      pose.tailgateLiftOffsetMm + h,
    ]);
  const links: Link[] = [{ a: base(-spread - 50, 0), b: base(spread + 50, 0), kind: 'beam' }];
  for (const side of [-1, 1]) {
    const y = side * spread;
    const a = base(y, -pinSpacing),
      b = root(y, -pinSpacing);
    links.push(
      { a, b, kind: 'arm' },
      { a: base(y, 0), b: root(y, 0), kind: 'arm' },
      { a, b: base(y, 0), kind: 'bracket' },
      { a: b, b: root(y, 0), kind: 'bracket' },
    );
    // 举升缸连接底座与臂上销，翻转缸连接移动支座与尾板背面。两缸长度由端点决定。
    const liftY = y - side * 65;
    const fixed = base(liftY, -pinSpacing),
      moving = root(liftY, -pinSpacing);
    const rodPin = fixed.map((v, i) => v + (moving[i] - v) * 0.74) as Vec3Tuple;
    const tiltY = y + side * 65;
    links.push(
      { a: base(liftY, 0), b: base(liftY, -pinSpacing - 175), kind: 'bracket' },
      { a: base(liftY, -pinSpacing - 175), b: rodPin, kind: 'lift' },
      {
        a: root(tiltY, -pinSpacing),
        b: transformPoint(pose.tailgateTransform, [
          -Math.min(370, (t.lengthMm ?? 1500) * 0.36),
          tiltY,
          -(t.thicknessMm ?? 42),
        ]),
        kind: 'tilt',
      },
    );
  }
  return links;
}
