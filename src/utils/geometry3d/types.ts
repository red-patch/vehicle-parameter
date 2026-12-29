// 公共纯 3D 几何基础类型（零 Three.js / React 依赖）

export type Vec3Tuple = [number, number, number];

export interface Transform3D {
  origin: Vec3Tuple;
  ux: Vec3Tuple;
  uy: Vec3Tuple;
  uz: Vec3Tuple;
}

export interface Aabb3 {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface ConvexPolyhedronBase {
  id: string;
  label: string;
  vertices: Vec3Tuple[];
  /** 用于 3D SAT 的唯一面法向（单位向量） */
  uniqueNormals: Vec3Tuple[];
  /** 用于 3D SAT 边叉积测试的唯一边方向（单位向量） */
  uniqueEdges: Vec3Tuple[];
  aabb: Aabb3;
}
