// 公共 3D 凸多面体分离轴定理（SAT）精确碰撞检测核（零 Three.js 依赖）

import { aabbIntersects, vecCross, vecDot, vecNorm, vecScale } from './math3d';
import type { ConvexPolyhedronBase, Vec3Tuple } from './types';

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

function buildAxes(a: ConvexPolyhedronBase, b: ConvexPolyhedronBase): Vec3Tuple[] {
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
export function testConvexSat(a: ConvexPolyhedronBase, b: ConvexPolyhedronBase): SatResult {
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
