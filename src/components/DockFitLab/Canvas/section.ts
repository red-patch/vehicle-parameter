import type { ConvexPolyhedron } from '../../../utils/dockFit/geometryProxy';
import { clipConvex2D } from '../../../utils/dockFit/overlapAndPass';
import type { InterferenceEvent } from '../../../utils/dockFit/types';

// 凸体所有顶点连线与切面的交点都在截面内，取凸包可同时处理偏航箱体和楔形尾板。
export function slicePolygonXZ(poly: ConvexPolyhedron, y: number) {
  if (y < poly.aabb.minY || y > poly.aabb.maxY) return null;
  const pts2d: Array<[number, number]> = [];
  for (const a of poly.vertices) {
    if (a[1] === y) pts2d.push([a[0], a[2]]);
    if (a[1] >= y) continue;
    for (const b of poly.vertices) {
      if (b[1] <= y) continue;
      const t = (y - a[1]) / (b[1] - a[1]);
      pts2d.push([a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])]);
    }
  }
  // 按极角去重构建凸包（Andrew monotone chain）
  const sorted = [...pts2d].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const unique: Array<[number, number]> = [];
  for (const pt of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-6) unique.push(pt);
  }
  if (unique.length < 3) return null;

  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const pt of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) {
      lower.pop();
    }
    lower.push(pt);
  }
  const upper: Array<[number, number]> = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const pt = unique[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) {
      upper.pop();
    }
    upper.push(pt);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function locateHit(parts: ConvexPolyhedron[], hit: InterferenceEvent): InterferenceEvent {
  const a = parts.find((p) => p.id === hit.partA);
  const b = parts.find((p) => p.id === hit.partB);
  if (!a || !b) return hit;
  const lo = Math.max(a.aabb.minY, b.aabb.minY);
  const hi = Math.min(a.aabb.maxY, b.aabb.maxY);
  for (const f of [0.5, 0, 1, 0.25, 0.75, 0.01, 0.99]) {
    const y = lo + f * (hi - lo);
    const pa = slicePolygonXZ(a, y);
    const pb = slicePolygonXZ(b, y);
    if (!pa || !pb) continue;
    const points = clipConvex2D(pa, pb);
    if (points.length) {
      const mean = (i: number) => points.reduce((sum, p) => sum + p[i], 0) / points.length;
      return { ...hit, ySliceMm: y, contactPoint: [mean(0), y, mean(1)] };
    }
  }
  return hit;
}
