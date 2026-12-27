// 后对开门几何包络、动态旋转变换与尾板避让临界角（三角函数）求解器
// 纯 TypeScript，零 Three.js / React 依赖。
// 车体局部系约定：原点在车厢地板后缘中点，+X 向车头，+Y 向左，+Z 向上。
// 尾板角度约定：相对车厢地板，水平为 0°，板尖抬起（上翘）为负，下倾为正，竖直贴尾收纳为 -90°。

import { clamp, degToRad, radToDeg, transformPoint, transformVector } from './math3d';
import type {
  DockFitScenario,
  DoorOpenTiming,
  RearDoorType,
  Transform3D,
  Vec3Tuple,
} from './types';

export const doorDefaults = {
  doorOpenTiming: 'before_dock' as DoorOpenTiming,
  doorOpenAngleDeg: null as number | null,
  doorBottomClearanceMm: 15,
  doorSafetyMarginMm: 20,
  doorPrepTailgatePitchDeg: null as number | null,
};

export interface RearDoorLeafSpec {
  id: 'rear_door_left' | 'rear_door_right';
  label: string;
  transform: Transform3D;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface DoorLeafGeometry {
  vehW: number;
  hingeY: number;
  leafWidth: number;
  thickness: number;
  height: number;
  bottomZ: number;
  safetyMargin: number;
}

export type DoorClearanceFormulaMode = 'atan' | 'asin' | 'below_all' | 'root_blocked';

export interface DoorClearanceAnalysis {
  applicable: boolean;
  timing: DoorOpenTiming;
  targetOpenAngleDeg: number;
  /** 门扇扫掠到尾板横向覆盖带内的最大 -X 后伸距离（mm） */
  sweepReachMm: number;
  /** 尾板根轴在车体局部系中的 X 坐标（mm，通常 ≤ 0） */
  rootLocalXMm: number;
  /** 尾板根轴在车体局部系中的 Z 坐标（mm，等于 liftOffsetMm） */
  rootLocalZMm: number;
  /** 有效水平扫掠臂长 D_eff = max(0, sweepReach + rootLocalX)（mm） */
  effectiveSweepArmMm: number;
  /** 门底边相对根轴的净高度差 h = bottomZ - rootLocalZ（mm） */
  heightBelowDoorMm: number;
  /** 零余量几何临界角（°；null 表示根轴高于门底，仅翻板无法避让） */
  geometricCriticalPitchDeg: number | null;
  /** 含工程安全余量的推荐避让角（°；null 表示根轴高于门底 - 余量） */
  recommendedPitchDeg: number | null;
  /** 计算命中的几何分支 */
  formulaMode: DoorClearanceFormulaMode;
  /** 被评估的尾板倾角（相对车厢地板，°） */
  evaluatedPitchDeg: number;
  /** 当前姿态下门底边与尾板上表面在扫掠区内的最小竖向净距（mm，负值表示干涉） */
  verticalClearanceMm: number;
  /** 反向求解：保持当前倾角，满足安全余量所需的最高合法升降量（mm；null 表示行程内无解） */
  requiredMaxLiftMm: number | null;
  safetyMarginMm: number;
  status: 'safe' | 'tight' | 'interfere' | 'not_applicable';
  summary: string;
}

export function isSwingDoor(s: DockFitScenario): boolean {
  return s.vehicle.rearDoorType !== 'roller';
}

export function getDoorOpenTiming(s: DockFitScenario): DoorOpenTiming {
  return s.vehicle.doorOpenTiming ?? doorDefaults.doorOpenTiming;
}

export function getMaxDoorAngleDeg(type: RearDoorType): number {
  if (type === 'swing_270') return 270;
  if (type === 'swing_180') return 180;
  return 0;
}

export function getTargetDoorOpenAngleDeg(s: DockFitScenario): number {
  if (!isSwingDoor(s)) return 0;
  const maxDeg = getMaxDoorAngleDeg(s.vehicle.rearDoorType);
  const raw = s.vehicle.doorOpenAngleDeg;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return clamp(raw, 0, maxDeg);
  }
  return getDoorOpenTiming(s) === 'after_dock' ? Math.min(90, maxDeg) : maxDeg;
}

export function getDoorLeafGeometry(s: DockFitScenario): DoorLeafGeometry {
  const vehW = s.vehicle.overallWidthMm ?? 1920;
  const hingeY = vehW / 2;
  const leafWidth = Math.max(200, vehW / 2 - 2);
  const thickness = Math.max(20, s.vehicle.doorThicknessMm);
  const height = Math.max(400, s.vehicle.doorHeightMm);
  const bottomZ = s.vehicle.doorBottomClearanceMm ?? doorDefaults.doorBottomClearanceMm;
  const safetyMargin = Math.max(0, s.vehicle.doorSafetyMarginMm ?? doorDefaults.doorSafetyMarginMm);
  return { vehW, hingeY, leafWidth, thickness, height, bottomZ, safetyMargin };
}

function makeDoorLocalTransform(
  vehicleTransform: Transform3D,
  hingeLocal: Vec3Tuple,
  uxLocal: Vec3Tuple,
  uyLocal: Vec3Tuple,
  uzLocal: Vec3Tuple = [0, 0, 1],
): Transform3D {
  return {
    origin: transformPoint(vehicleTransform, hingeLocal),
    ux: transformVector(vehicleTransform, uxLocal),
    uy: transformVector(vehicleTransform, uyLocal),
    uz: transformVector(vehicleTransform, uzLocal),
  };
}

/** 构造给定开合角 φ 下的左右对开门刚体规格（严格右手系，关门外表面齐平车厢 X=0） */
export function buildRearDoorSpecs(
  s: DockFitScenario,
  vehicleTransform: Transform3D,
  openAngleDeg: number,
): RearDoorLeafSpec[] {
  if (!isSwingDoor(s)) return [];
  const geo = getDoorLeafGeometry(s);
  const maxDeg = getMaxDoorAngleDeg(s.vehicle.rearDoorType);
  const phi = degToRad(clamp(openAngleDeg, 0, maxDeg));
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);

  const leftTf = makeDoorLocalTransform(
    vehicleTransform,
    [0, geo.hingeY, geo.bottomZ],
    [-sinP, -cosP, 0],
    [cosP, -sinP, 0],
  );
  const rightTf = makeDoorLocalTransform(
    vehicleTransform,
    [0, -geo.hingeY, geo.bottomZ],
    [cosP, sinP, 0],
    [-sinP, cosP, 0],
  );

  const labelSuffix = s.vehicle.rearDoorType === 'swing_270' ? '对开门' : '180° 对开门';
  return [
    {
      id: 'rear_door_left',
      label: `左${labelSuffix}`,
      transform: leftTf,
      minX: 0,
      maxX: geo.leafWidth,
      minY: 0,
      maxY: geo.thickness,
      minZ: 0,
      maxZ: geo.height,
    },
    {
      id: 'rear_door_right',
      label: `右${labelSuffix}`,
      transform: rightTf,
      minX: 0,
      maxX: geo.thickness,
      minY: 0,
      maxY: geo.leafWidth,
      minZ: 0,
      maxZ: geo.height,
    },
  ];
}

/** 计算门扇处于半开状态（如仓内 90° 开门）时的净通行宽度（mm） */
export function computeOpenDoorClearWidthMm(s: DockFitScenario, openAngleDeg: number): number {
  const geo = getDoorLeafGeometry(s);
  const maxDeg = getMaxDoorAngleDeg(s.vehicle.rearDoorType);
  const phi = degToRad(clamp(openAngleDeg, 0, maxDeg));
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);

  // 左门 4 个底面角点在车体局部系中的 Y 坐标
  const leftYs = [
    geo.hingeY,
    geo.hingeY - geo.leafWidth * cosP,
    geo.hingeY - geo.leafWidth * cosP - geo.thickness * sinP,
    geo.hingeY - geo.thickness * sinP,
  ];
  // 右门 4 个底面角点在车体局部系中的 Y 坐标
  const rightYs = [
    -geo.hingeY,
    -geo.hingeY + geo.thickness * sinP,
    -geo.hingeY + geo.thickness * sinP + geo.leafWidth * cosP,
    -geo.hingeY + geo.leafWidth * cosP,
  ];

  const minLeftY = Math.min(...leftYs);
  const maxRightY = Math.max(...rightYs);
  return Math.max(0, minLeftY - maxRightY);
}

type Pt2 = [number, number];

/** 沿水平半平面 y >= yBound（keepAbove=true）或 y <= yBound 裁剪凸多边形 */
function clipHorizontal(poly: Pt2[], yBound: number, keepAbove: boolean): Pt2[] {
  if (poly.length === 0) return [];
  const out: Pt2[] = [];
  const inside = (p: Pt2) => (keepAbove ? p[1] >= yBound - 1e-6 : p[1] <= yBound + 1e-6);

  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const curIn = inside(cur);
    const prevIn = inside(prev);

    if (curIn !== prevIn) {
      const dy = cur[1] - prev[1];
      if (Math.abs(dy) > 1e-9) {
        const t = (yBound - prev[1]) / dy;
        out.push([prev[0] + t * (cur[0] - prev[0]), yBound]);
      }
    }
    if (curIn) out.push(cur);
  }
  return out;
}

/** 精确求左右门扇从 0° 旋至 targetOpenAngleDeg 扫掠在尾板 Y 覆盖带内的最大 -X 后伸距离（mm） */
export function computeDoorSweepReachMm(s: DockFitScenario, targetOpenAngleDeg: number): number {
  if (!isSwingDoor(s) || targetOpenAngleDeg <= 0) return 0;
  const geo = getDoorLeafGeometry(s);
  const maxDeg = getMaxDoorAngleDeg(s.vehicle.rearDoorType);
  const endDeg = clamp(targetOpenAngleDeg, 0, maxDeg);

  const tgW = s.tailgate.widthMm ?? 1840;
  const tgLat = s.tailgate.lateralOffsetMm;
  const yMin = tgLat - tgW / 2;
  const yMax = tgLat + tgW / 2;

  // 采样角集合：0.5° 步长 + 端点与关键角
  const angles: number[] = [];
  for (let a = 0; a < endDeg; a += 0.5) angles.push(a);
  angles.push(endDeg);
  for (const key of [90, 180]) {
    if (key > 0 && key < endDeg) angles.push(key);
  }

  let maxBackReach = 0;
  const checkQuad = (quad: Pt2[]) => {
    const clipped = clipHorizontal(clipHorizontal(quad, yMin, true), yMax, false);
    for (const [px] of clipped) {
      if (-px > maxBackReach) maxBackReach = -px;
    }
  };

  for (const deg of angles) {
    const phi = degToRad(deg);
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    // 左门 local: u=(−sinφ, −cosφ), v=(cosφ, −sinφ)
    const l0: Pt2 = [0, geo.hingeY];
    const l1: Pt2 = [-geo.leafWidth * sinP, geo.hingeY - geo.leafWidth * cosP];
    const l2: Pt2 = [
      -geo.leafWidth * sinP + geo.thickness * cosP,
      geo.hingeY - geo.leafWidth * cosP - geo.thickness * sinP,
    ];
    const l3: Pt2 = [geo.thickness * cosP, geo.hingeY - geo.thickness * sinP];
    checkQuad([l0, l1, l2, l3]);

    // 右门 local: u=(cosφ, sinφ), v=(−sinφ, cosφ)
    const r0: Pt2 = [0, -geo.hingeY];
    const r1: Pt2 = [geo.thickness * cosP, -geo.hingeY + geo.thickness * sinP];
    const r2: Pt2 = [
      geo.thickness * cosP - geo.leafWidth * sinP,
      -geo.hingeY + geo.thickness * sinP + geo.leafWidth * cosP,
    ];
    const r3: Pt2 = [-geo.leafWidth * sinP, -geo.hingeY + geo.leafWidth * cosP];
    checkQuad([r0, r1, r2, r3]);
  }

  return maxBackReach;
}

/** 计算给定尾板根轴位置（与 kinematics 保持完全同源） */
function getRootLocalOffsetX(s: DockFitScenario, liftOffsetMm: number): number {
  const tg = s.tailgate;
  if (tg.kinematicsMode === 'vertical_rail') {
    return (
      tg.lowerPivotOffsetXMm -
      Math.sqrt(Math.max(0, tg.armLengthMm ** 2 - tg.lowerPivotOffsetZMm ** 2))
    );
  }
  const dz = liftOffsetMm - tg.lowerPivotOffsetZMm;
  return tg.lowerPivotOffsetXMm - Math.sqrt(Math.max(0, tg.armLengthMm ** 2 - dz ** 2));
}

function solveCriticalAngle(
  effArmMm: number,
  heightAllowMm: number,
  tgLenMm: number,
): { criticalPitchDeg: number | null; mode: DoorClearanceFormulaMode } {
  if (effArmMm <= 1e-3) {
    return { criticalPitchDeg: -90, mode: 'below_all' };
  }
  if (heightAllowMm < 0) {
    return { criticalPitchDeg: null, mode: 'root_blocked' };
  }
  if (Math.hypot(effArmMm, heightAllowMm) <= tgLenMm) {
    return {
      criticalPitchDeg: -radToDeg(Math.atan2(heightAllowMm, effArmMm)),
      mode: 'atan',
    };
  }
  if (heightAllowMm >= tgLenMm) {
    return { criticalPitchDeg: -90, mode: 'below_all' };
  }
  return {
    criticalPitchDeg: -radToDeg(Math.asin(heightAllowMm / tgLenMm)),
    mode: 'asin',
  };
}

/** 计算给定姿态下尾板上表面在门扇扫掠带内的最高 Z 坐标（车体局部系，mm） */
function computeTailgateMaxZInSweep(
  rootLocalZMm: number,
  effArmMm: number,
  tgLenMm: number,
  pitchDeg: number,
): number {
  if (pitchDeg > 0 || effArmMm <= 1e-3) {
    return rootLocalZMm;
  }
  const alphaRad = degToRad(clamp(-pitchDeg, 0, 90));
  if (alphaRad >= Math.PI / 2 - 1e-6) {
    return rootLocalZMm + tgLenMm;
  }
  const tipHeight = tgLenMm * Math.sin(alphaRad);
  const sweepEdgeHeight = effArmMm * Math.tan(alphaRad);
  return rootLocalZMm + Math.min(tipHeight, sweepEdgeHeight);
}

/**
 * 求解后对开门与尾板间的三角函数临界角、当前净距与反向最高升降量。
 */
export function solveDoorTailgateClearance(
  s: DockFitScenario,
  liftOffsetMm: number,
  evaluatedPitchDeg: number,
): DoorClearanceAnalysis {
  const timing = getDoorOpenTiming(s);
  const targetOpenAngleDeg = getTargetDoorOpenAngleDeg(s);
  const geo = getDoorLeafGeometry(s);
  const tgLen = s.tailgate.lengthMm ?? 1500;
  const rootLocalX = getRootLocalOffsetX(s, liftOffsetMm);
  const rootLocalZ = liftOffsetMm;

  if (s.scenarioType === 'E_direct_floor' || !isSwingDoor(s)) {
    return {
      applicable: false,
      timing,
      targetOpenAngleDeg: 0,
      sweepReachMm: 0,
      rootLocalXMm: rootLocalX,
      rootLocalZMm: rootLocalZ,
      effectiveSweepArmMm: 0,
      heightBelowDoorMm: geo.bottomZ - rootLocalZ,
      geometricCriticalPitchDeg: null,
      recommendedPitchDeg: null,
      formulaMode: 'below_all',
      evaluatedPitchDeg,
      verticalClearanceMm: 999,
      requiredMaxLiftMm: null,
      safetyMarginMm: geo.safetyMargin,
      status: 'not_applicable',
      summary: '卷帘门向上收起，不与尾板产生旋开干涉',
    };
  }

  const sweepReachMm = computeDoorSweepReachMm(s, targetOpenAngleDeg);
  const effectiveSweepArmMm = Math.max(0, sweepReachMm + rootLocalX);
  const heightBelowDoorMm = geo.bottomZ - rootLocalZ;

  const geom = solveCriticalAngle(effectiveSweepArmMm, heightBelowDoorMm, tgLen);
  const rec = solveCriticalAngle(effectiveSweepArmMm, heightBelowDoorMm - geo.safetyMargin, tgLen);

  const zMax = computeTailgateMaxZInSweep(rootLocalZ, effectiveSweepArmMm, tgLen, evaluatedPitchDeg);
  const verticalClearanceMm = geo.bottomZ - zMax;

  // 反向求解：保持当前倾角，满足安全余量所需的最高合法升降量
  const minLift = s.tailgate.minLiftOffsetMm;
  const maxLift = s.tailgate.maxLiftOffsetMm;
  const clearanceAtLift = (lift: number) => {
    const rx = getRootLocalOffsetX(s, lift);
    const dEff = Math.max(0, sweepReachMm + rx);
    const zm = computeTailgateMaxZInSweep(lift, dEff, tgLen, evaluatedPitchDeg);
    return geo.bottomZ - zm;
  };

  let requiredMaxLiftMm: number | null = null;
  if (clearanceAtLift(maxLift) >= geo.safetyMargin) {
    requiredMaxLiftMm = maxLift;
  } else if (clearanceAtLift(minLift) >= geo.safetyMargin) {
    let lo = minLift;
    let hi = maxLift;
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) / 2;
      if (clearanceAtLift(mid) >= geo.safetyMargin) lo = mid;
      else hi = mid;
    }
    requiredMaxLiftMm = Math.floor(lo);
  }

  const status: DoorClearanceAnalysis['status'] =
    verticalClearanceMm >= geo.safetyMargin
      ? 'safe'
      : verticalClearanceMm >= 0
        ? 'tight'
        : 'interfere';

  let summary: string;
  if (geom.criticalPitchDeg === null) {
    summary = `根轴高于门底 ${Math.round(-heightBelowDoorMm)} mm，仅靠翻板无法避让，需先降低尾板`;
  } else if (geom.mode === 'below_all') {
    summary = `当前高度下尾板整体低于门底，开门无须完全放平`;
  } else if (geom.mode === 'atan') {
    const recText = rec.criticalPitchDeg !== null ? `${rec.criticalPitchDeg.toFixed(1)}°` : '需更低升降';
    summary = `按 D_eff·tan(α)≤h：临界 ${geom.criticalPitchDeg.toFixed(1)}°（含余量推荐 ${recText}）`;
  } else {
    const recText = rec.criticalPitchDeg !== null ? `${rec.criticalPitchDeg.toFixed(1)}°` : '需更低升降';
    summary = `按 L·sin(α)≤h：临界 ${geom.criticalPitchDeg.toFixed(1)}°（含余量推荐 ${recText}）`;
  }

  return {
    applicable: true,
    timing,
    targetOpenAngleDeg,
    sweepReachMm: Number(sweepReachMm.toFixed(1)),
    rootLocalXMm: Number(rootLocalX.toFixed(1)),
    rootLocalZMm: Number(rootLocalZ.toFixed(1)),
    effectiveSweepArmMm: Number(effectiveSweepArmMm.toFixed(1)),
    heightBelowDoorMm: Number(heightBelowDoorMm.toFixed(1)),
    geometricCriticalPitchDeg:
      geom.criticalPitchDeg !== null ? Number(geom.criticalPitchDeg.toFixed(2)) : null,
    recommendedPitchDeg:
      rec.criticalPitchDeg !== null ? Number(rec.criticalPitchDeg.toFixed(2)) : null,
    formulaMode: geom.mode,
    evaluatedPitchDeg: Number(evaluatedPitchDeg.toFixed(2)),
    verticalClearanceMm: Number(verticalClearanceMm.toFixed(1)),
    requiredMaxLiftMm,
    safetyMarginMm: geo.safetyMargin,
    status,
    summary,
  };
}

/** 外部先开阶段用于开门避让的尾板倾角：手动覆盖优先，否则自动采用含余量的临界不干涉角 */
export function resolveDoorPrepPitchDeg(s: DockFitScenario, deployLiftMm: number): number {
  const manual = s.vehicle.doorPrepTailgatePitchDeg;
  if (typeof manual === 'number' && Number.isFinite(manual)) {
    return manual;
  }
  const analysis = solveDoorTailgateClearance(s, deployLiftMm, 0);
  if (analysis.recommendedPitchDeg !== null) {
    // 向更平方向（数值更大）多留 0.1° 浮点安全余量
    const safeAngle = analysis.recommendedPitchDeg + 0.1;
    const minAng = s.tailgate.stowedPitchDeg ?? -90;
    const maxAng = Math.min(0, s.tailgate.maxPitchDeg);
    return clamp(Number(safeAngle.toFixed(1)), minAng, maxAng);
  }
  return 0;
}
