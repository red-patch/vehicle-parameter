// 公共轻量化右手系 3D 数学与 SE(3) 刚体变换工具（零 Three.js 依赖）

import type { Aabb3, ConvexPolyhedronBase, Transform3D, Vec3Tuple } from './types';

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function degToRad(deg: number): number {
  return deg * DEG2RAD;
}

export function radToDeg(rad: number): number {
  return rad * RAD2DEG;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function vecAdd(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vecSub(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vecScale(a: Vec3Tuple, s: number): Vec3Tuple {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function vecDot(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vecCross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function vecNorm(a: Vec3Tuple): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function vecNormalize(a: Vec3Tuple): Vec3Tuple {
  const n = vecNorm(a);
  if (n < 1e-12) return [0, 0, 0];
  return [a[0] / n, a[1] / n, a[2] / n];
}

export function vecDist(a: Vec3Tuple, b: Vec3Tuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Rodrigues 公式：将向量 v 绕过原点的单位轴 axis 旋转 angleDeg 度（右手定则） */
export function rotateVectorAroundAxis(
  v: Vec3Tuple,
  axis: Vec3Tuple,
  angleDeg: number,
): Vec3Tuple {
  const k = vecNormalize(axis);
  const rad = degToRad(angleDeg);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const kv = vecCross(k, v);
  const dot = vecDot(k, v);
  return [
    v[0] * c + kv[0] * s + k[0] * dot * (1 - c),
    v[1] * c + kv[1] * s + k[1] * dot * (1 - c),
    v[2] * c + kv[2] * s + k[2] * dot * (1 - c),
  ];
}

/** 将点 p 绕过 pivot 且方向为 axis 的直线旋转 angleDeg 度（右手定则） */
export function rotateAroundAxis(
  p: Vec3Tuple,
  pivot: Vec3Tuple,
  axis: Vec3Tuple,
  angleDeg: number,
): Vec3Tuple {
  const rel = vecSub(p, pivot);
  return vecAdd(pivot, rotateVectorAroundAxis(rel, axis, angleDeg));
}

export function makeIdentityTransform(origin: Vec3Tuple = [0, 0, 0]): Transform3D {
  return {
    origin,
    ux: [1, 0, 0],
    uy: [0, 1, 0],
    uz: [0, 0, 1],
  };
}

/** 构造仅含绕 Y 轴坡角 pitch（沿 +X 上倾为正、下倾为负）的右手正交基 */
export function makePitchTransform(origin: Vec3Tuple, pitchDeg: number): Transform3D {
  const r = degToRad(pitchDeg);
  const c = Math.cos(r);
  const s = Math.sin(r);
  return {
    origin,
    ux: [c, 0, s],
    uy: [0, 1, 0],
    uz: [-s, 0, c],
  };
}

/** 构造仅含绕 Z 轴偏航角 yaw（俯视逆时针为正）的右手正交基 */
export function makeYawTransform(origin: Vec3Tuple, yawDeg: number): Transform3D {
  const r = degToRad(yawDeg);
  const c = Math.cos(r);
  const s = Math.sin(r);
  return {
    origin,
    ux: [c, s, 0],
    uy: [-s, c, 0],
    uz: [0, 0, 1],
  };
}

/** 先在父系中绕 Z 偏航 yaw，再在车体局部系中绕局部 Y 仰俯 pitch（上倾为正） */
export function makeYawPitchTransform(
  origin: Vec3Tuple,
  yawDeg: number,
  pitchDeg: number,
): Transform3D {
  const ry = degToRad(yawDeg);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const rp = degToRad(pitchDeg);
  const cp = Math.cos(rp);
  const sp = Math.sin(rp);

  return {
    origin,
    ux: [cy * cp, sy * cp, sp],
    uy: [-sy, cy, 0],
    uz: [-cy * sp, -sy * sp, cp],
  };
}

export function transformPoint(tf: Transform3D, local: Vec3Tuple): Vec3Tuple {
  return [
    tf.origin[0] + tf.ux[0] * local[0] + tf.uy[0] * local[1] + tf.uz[0] * local[2],
    tf.origin[1] + tf.ux[1] * local[0] + tf.uy[1] * local[1] + tf.uz[1] * local[2],
    tf.origin[2] + tf.ux[2] * local[0] + tf.uy[2] * local[1] + tf.uz[2] * local[2],
  ];
}

export function transformVector(tf: Transform3D, local: Vec3Tuple): Vec3Tuple {
  return [
    tf.ux[0] * local[0] + tf.uy[0] * local[1] + tf.uz[0] * local[2],
    tf.ux[1] * local[0] + tf.uy[1] * local[1] + tf.uz[1] * local[2],
    tf.ux[2] * local[0] + tf.uy[2] * local[1] + tf.uz[2] * local[2],
  ];
}

/** 世界点变换到目标局部坐标系 */
export function worldToLocalPoint(tf: Transform3D, world: Vec3Tuple): Vec3Tuple {
  const d = vecSub(world, tf.origin);
  return [vecDot(d, tf.ux), vecDot(d, tf.uy), vecDot(d, tf.uz)];
}

export function computeAabb(vertices: Vec3Tuple[]): Aabb3 {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of vertices) {
    if (v[0] < minX) minX = v[0];
    if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1];
    if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2];
    if (v[2] > maxZ) maxZ = v[2];
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

export function aabbIntersects(a: Aabb3, b: Aabb3, margin = 0): boolean {
  return (
    a.minX - margin <= b.maxX &&
    a.maxX + margin >= b.minX &&
    a.minY - margin <= b.maxY &&
    a.maxY + margin >= b.minY &&
    a.minZ - margin <= b.maxZ &&
    a.maxZ + margin >= b.minZ
  );
}

export function mergeAabb(a: Aabb3, b: Aabb3): Aabb3 {
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minY: Math.min(a.minY, b.minY),
    maxY: Math.max(a.maxY, b.maxY),
    minZ: Math.min(a.minZ, b.minZ),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

/** 从世界坐标 AABB 构造凸多面体代理 */
export function buildBoxPolyhedron(
  id: string,
  label: string,
  aabb: Aabb3,
): ConvexPolyhedronBase {
  const { minX, maxX, minY, maxY, minZ, maxZ } = aabb;
  const vertices: Vec3Tuple[] = [
    [minX, minY, minZ],
    [maxX, minY, minZ],
    [maxX, maxY, minZ],
    [minX, maxY, minZ],
    [minX, minY, maxZ],
    [maxX, minY, maxZ],
    [maxX, maxY, maxZ],
    [minX, maxY, maxZ],
  ];
  return {
    id,
    label,
    vertices,
    uniqueNormals: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    uniqueEdges: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    aabb,
  };
}

/** 从局部 OBB + 刚体变换构造凸多面体代理 */
export function buildObbPolyhedron(
  id: string,
  label: string,
  tf: Transform3D,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
): ConvexPolyhedronBase {
  const locals: Vec3Tuple[] = [
    [minX, minY, minZ],
    [maxX, minY, minZ],
    [maxX, maxY, minZ],
    [minX, maxY, minZ],
    [minX, minY, maxZ],
    [maxX, minY, maxZ],
    [maxX, maxY, maxZ],
    [minX, maxY, maxZ],
  ];
  const vertices = locals.map((p) => transformPoint(tf, p));
  const ux = vecNormalize(tf.ux);
  const uy = vecNormalize(tf.uy);
  const uz = vecNormalize(tf.uz);
  return {
    id,
    label,
    vertices,
    uniqueNormals: [ux, uy, uz],
    uniqueEdges: [ux, uy, uz],
    aabb: computeAabb(vertices),
  };
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

export function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

export function makePairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
