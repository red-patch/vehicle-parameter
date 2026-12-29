// 轻量化右手系 3D 数学与 SE(3) 刚体变换工具（复用公共 geometry3d 核，保留 DockFit 专属坐标映射）
// 世界坐标约定：+X 向车辆（仓内→车辆）、+Y 向左、+Z 向上（mm）
// Three.js 映射：(x_three, y_three, z_three) = (X / 1000, Z / 1000, -Y / 1000)

import type { Vec3Tuple } from './types';

export {
  DEG2RAD,
  RAD2DEG,
  clamp,
  degToRad,
  lerp,
  makePairKey,
  makePitchTransform,
  makeYawPitchTransform,
  makeYawTransform,
  radToDeg,
  smoothstep01,
  transformPoint,
  transformVector,
  vecAdd,
  vecCross,
  vecDist,
  vecDot,
  vecNorm,
  vecNormalize,
  vecScale,
  vecSub,
  worldToLocalPoint,
} from '../geometry3d/math3d';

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
