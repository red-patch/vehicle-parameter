// 轻量化右手系 3D 数学与 SE(3) 刚体变换工具（零 Three.js 依赖）
// 世界坐标约定：+X 向车辆（仓内→车辆）、+Y 向左、+Z 向上（mm）
// Three.js 映射：(x_three, y_three, z_three) = (X / 1000, Z / 1000, -Y / 1000)

import type { Transform3D, Vec3Tuple } from './types';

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

/** 世界坐标（mm，右手 +X前/+Y左/+Z上）→ Three.js 场景坐标（m，+X右/+Y上/+Z外），保持行列式 +1 无镜像 */
export function toThreeVec3(v: Vec3Tuple): Vec3Tuple {
  return [v[0] / 1000, v[2] / 1000, v[1] === 0 ? 0 : -v[1] / 1000];
}

/** Three.js 场景坐标（m）→ 世界坐标（mm），toThreeVec3 精确逆变换 */
export function fromThreeVec3(v: { x: number; y: number; z: number }): Vec3Tuple {
  return [v.x * 1000, v.z === 0 ? 0 : -v.z * 1000, v.y * 1000];
}

/** 将世界方向单位向量转换为 Three.js 方向（不缩放） */
export function toThreeDir(v: Vec3Tuple): Vec3Tuple {
  return [v[0], v[2], v[1] === 0 ? 0 : -v[1]];
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

/** 平滑缓入缓出（用于动作插值，单调且端点导数为 0） */
export function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

export function makePairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}
