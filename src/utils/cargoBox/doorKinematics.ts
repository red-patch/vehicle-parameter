// 门洞定位、静态净口/有效通行尺寸、7 类门型 3D 运动学与排版工具（纯 TS，零 Three.js）

import {
  clamp,
  computeAabb,
  rotateAroundAxis,
  vecNormalize,
  vecSub,
} from '../geometry3d/math3d';
import type { ConvexPolyhedronBase, Transform3D, Vec3Tuple } from '../geometry3d/types';
import type {
  DoorLeafPose,
  DoorLeafSpec,
  DoorOpening,
  OpeningMetrics,
  ResolvedBoxGeometry,
  WallFace,
} from './types';

export function getFaceDimensions(
  face: WallFace,
  boxGeo: ResolvedBoxGeometry,
): {
  innerSpanMm: number;
  innerHeightMm: number;
  outerSpanMm: number;
  outerHeightMm: number;
  wallThicknessMm: number;
  innerOffsetStartMm: number;
  innerFloorOffsetMm: number;
} {
  if (face === 'left' || face === 'right') {
    const wt = face === 'left' ? boxGeo.thickness.left : boxGeo.thickness.right;
    return {
      innerSpanMm: boxGeo.inner.length,
      innerHeightMm: boxGeo.inner.height,
      outerSpanMm: boxGeo.outer.length,
      outerHeightMm: boxGeo.outer.height,
      wallThicknessMm: wt,
      innerOffsetStartMm: boxGeo.thickness.front,
      innerFloorOffsetMm: boxGeo.thickness.floor,
    };
  }
  if (face === 'rear' || face === 'front') {
    const wt = face === 'rear' ? boxGeo.thickness.rear : boxGeo.thickness.front;
    return {
      innerSpanMm: boxGeo.inner.width,
      innerHeightMm: boxGeo.inner.height,
      outerSpanMm: boxGeo.outer.width,
      outerHeightMm: boxGeo.outer.height,
      wallThicknessMm: wt,
      innerOffsetStartMm: boxGeo.thickness.left,
      innerFloorOffsetMm: boxGeo.thickness.floor,
    };
  }
  // roof
  return {
    innerSpanMm: boxGeo.inner.length,
    innerHeightMm: boxGeo.inner.width,
    outerSpanMm: boxGeo.outer.length,
    outerHeightMm: boxGeo.outer.width,
    wallThicknessMm: boxGeo.thickness.roof,
    innerOffsetStartMm: boxGeo.thickness.front,
    innerFloorOffsetMm: boxGeo.thickness.left,
  };
}

/** 根据锚点与偏距计算门洞沿所在面 2D 坐标系的 [uMin, uMax, vMin, vMax]（均相对内表面原点） */
export function resolveOpeningUvBounds(
  door: DoorOpening,
  boxGeo: ResolvedBoxGeometry,
): { uMin: number; uMax: number; vMin: number; vMax: number } {
  const f = getFaceDimensions(door.face, boxGeo);
  const w = door.structWidthMm;
  const h = door.structHeightMm;

  let uMin: number;
  switch (door.hAnchor) {
    case 'front':
    case 'left':
      uMin = door.hOffsetMm;
      break;
    case 'rear':
    case 'right':
      uMin = f.innerSpanMm - door.hOffsetMm - w;
      break;
    case 'center':
      uMin = (f.innerSpanMm - w) / 2 + door.hOffsetMm;
      break;
    case 'outer_front':
    case 'outer_left':
      uMin = -f.innerOffsetStartMm + door.hOffsetMm;
      break;
    case 'outer_rear':
    case 'outer_right':
      uMin = f.innerSpanMm + (f.outerSpanMm - f.innerSpanMm - f.innerOffsetStartMm) - door.hOffsetMm - w;
      break;
    default:
      uMin = door.hOffsetMm;
  }

  let vMin: number;
  switch (door.vAnchor) {
    case 'floor':
      vMin = door.vOffsetMm;
      break;
    case 'roof':
      vMin = f.innerHeightMm - door.vOffsetMm - h;
      break;
    case 'center':
      vMin = (f.innerHeightMm - h) / 2 + door.vOffsetMm;
      break;
    case 'outer_bottom':
      vMin = -f.innerFloorOffsetMm + door.vOffsetMm;
      break;
    case 'outer_top':
      vMin = f.innerHeightMm + (f.outerHeightMm - f.innerHeightMm - f.innerFloorOffsetMm) - door.vOffsetMm - h;
      break;
    default:
      vMin = door.vOffsetMm;
  }

  return { uMin, uMax: uMin + w, vMin, vMax: vMin + h };
}

/** 构造将洞口所在面的局部 2D (u, v, n) 映射到货箱 3D 世界坐标的基向量（n 指向箱外） */
export function getFaceFrameTransform(
  face: WallFace,
  boxGeo: ResolvedBoxGeometry,
): Transform3D {
  switch (face) {
    case 'right':
      return {
        origin: [0, boxGeo.inner.width, 0],
        ux: [1, 0, 0],
        uy: [0, 0, 1],
        uz: [0, 1, 0],
      };
    case 'left':
      return {
        origin: [0, 0, 0],
        ux: [1, 0, 0],
        uy: [0, 0, 1],
        uz: [0, -1, 0],
      };
    case 'rear':
      return {
        origin: [boxGeo.inner.length, 0, 0],
        ux: [0, 1, 0],
        uy: [0, 0, 1],
        uz: [1, 0, 0],
      };
    case 'front':
      return {
        origin: [0, 0, 0],
        ux: [0, 1, 0],
        uy: [0, 0, 1],
        uz: [-1, 0, 0],
      };
    case 'roof':
      return {
        origin: [0, 0, boxGeo.inner.height],
        ux: [1, 0, 0],
        uy: [0, 1, 0],
        uz: [0, 0, 1],
      };
  }
}

/** 从门洞 UV 与面坐标推导静态净口 UV（门槛与下框共用部分只扣一次） */
export function getStaticClearUv(
  door: DoorOpening,
  boxGeo: ResolvedBoxGeometry,
): {
  struct: { uMin: number; uMax: number; vMin: number; vMax: number };
  clear: { uMin: number; uMax: number; vMin: number; vMax: number };
  bottomDeductionMm: number;
  widthMm: number;
  heightMm: number;
} {
  const struct = resolveOpeningUvBounds(door, boxGeo);
  const f = door.frame;
  // 门槛与下框重叠只扣一次
  const bottomDeductionMm = Math.max(0, f.bottomMm, f.sillHeightMm);
  const clear = {
    uMin: struct.uMin + Math.max(0, f.leftMm),
    uMax: struct.uMax - Math.max(0, f.rightMm),
    vMin: struct.vMin + bottomDeductionMm,
    vMax: struct.vMax - Math.max(0, f.topMm),
  };
  return {
    struct,
    clear,
    bottomDeductionMm,
    widthMm: Math.max(0, clear.uMax - clear.uMin),
    heightMm: Math.max(0, clear.vMax - clear.vMin),
  };
}

/** 计算分扇实际宽度（mm） */
export function resolveLeafWidths(door: DoorOpening, clearWidthMm: number): number[] {
  const n = door.leaves.length;
  if (n === 0) return [];
  const fixedSum = door.leaves.reduce((s, l) => s + (l.widthMm ?? 0), 0);
  const unspecified = door.leaves.filter((l) => l.widthMm === undefined);
  const remaining = Math.max(0, clearWidthMm - fixedSum);
  const ratioSum = unspecified.reduce((s, l) => s + (l.widthRatio ?? 1), 0) || 1;
  return door.leaves.map((l) => {
    if (l.widthMm !== undefined) return Math.max(0, l.widthMm);
    return (remaining * (l.widthRatio ?? 1)) / ratioSum;
  });
}

function uvToWorld(tf: Transform3D, u: number, v: number, n: number): Vec3Tuple {
  return [
    tf.origin[0] + tf.ux[0] * u + tf.uy[0] * v + tf.uz[0] * n,
    tf.origin[1] + tf.ux[1] * u + tf.uy[1] * v + tf.uz[1] * n,
    tf.origin[2] + tf.ux[2] * u + tf.uy[2] * v + tf.uz[2] * n,
  ];
}

function rotateVerticesAround(
  verts: Vec3Tuple[],
  pivot: Vec3Tuple,
  axis: Vec3Tuple,
  angleDeg: number,
): Vec3Tuple[] {
  return verts.map((p) => rotateAroundAxis(p, pivot, axis, angleDeg));
}

function buildPolyFromVertices(
  id: string,
  label: string,
  partKind: 'leaf' | 'wing_roof' | 'roller_drum',
  verts: Vec3Tuple[],
  basisAxes: [Vec3Tuple, Vec3Tuple, Vec3Tuple],
): ConvexPolyhedronBase & { partKind: 'leaf' | 'wing_roof' | 'roller_drum' } {
  const normals = basisAxes.map(vecNormalize);
  return {
    id,
    label,
    partKind,
    vertices: verts,
    uniqueNormals: normals,
    uniqueEdges: normals,
    aabb: computeAabb(verts),
  };
}

function computeOutreachMm(
  verts: Vec3Tuple[],
  boxGeo: ResolvedBoxGeometry,
): number {
  let maxOut = 0;
  for (const [x, y, z] of verts) {
    maxOut = Math.max(
      maxOut,
      boxGeo.outerAabb.minX - x,
      x - boxGeo.outerAabb.maxX,
      boxGeo.outerAabb.minY - y,
      y - boxGeo.outerAabb.maxY,
      boxGeo.outerAabb.minZ - z,
      z - boxGeo.outerAabb.maxZ,
    );
  }
  return Math.max(0, maxOut);
}

/** 构造单个门扇在指定 openRatio (0~1) 下的 3D 姿态与凸多面体集合 */
export function evaluateDoorLeafPose(
  door: DoorOpening,
  leaf: DoorLeafSpec,
  leafIndex: number,
  leafWidthMm: number,
  uStart: number,
  clearVMin: number,
  clearVMax: number,
  boxGeo: ResolvedBoxGeometry,
  overrideRatio?: number,
): DoorLeafPose {
  const ratio = clamp(overrideRatio ?? leaf.openRatio, 0, 1);
  const tf = getFaceFrameTransform(door.face, boxGeo);
  const faceInfo = getFaceDimensions(door.face, boxGeo);
  const wt = faceInfo.wallThicknessMm;
  const leafT = Math.max(1, leaf.thicknessMm);
  const clearH = Math.max(0, clearVMax - clearVMin);

  // 外表面法向坐标 nOuter = wt；门扇关门态位于外表面向内 leafT 范围 [wt - leafT, wt]
  const nOuter = wt;
  const nInner = wt - leafT;

  let currentAngleDeg = 0;
  let currentTravelMm = 0;
  let hingePoint: Vec3Tuple = uvToWorld(tf, uStart, clearVMin, nOuter);
  const polyhedra: DoorLeafPose['polyhedra'] = [];

  const signOut = leaf.openDirection === 'inward' ? -1 : 1;
  // 右手系修正：绕局部 uy 向箱外打开时的旋转符号取决于左右/前后侧
  const makeLeafBox = (
    u0: number,
    u1: number,
    v0: number,
    v1: number,
    n0: number,
    n1: number,
  ): Vec3Tuple[] => [
    uvToWorld(tf, u0, v0, n0),
    uvToWorld(tf, u1, v0, n0),
    uvToWorld(tf, u1, v1, n0),
    uvToWorld(tf, u0, v1, n0),
    uvToWorld(tf, u0, v0, n1),
    uvToWorld(tf, u1, v0, n1),
    uvToWorld(tf, u1, v1, n1),
    uvToWorld(tf, u0, v1, n1),
  ];

  // 计算面基向量在世界系中的正交轴
  const rotateAxes = (
    axes: [Vec3Tuple, Vec3Tuple, Vec3Tuple],
    axis: Vec3Tuple,
    angleDeg: number,
  ): [Vec3Tuple, Vec3Tuple, Vec3Tuple] => [
    rotateAroundAxis(axes[0], [0, 0, 0], axis, angleDeg),
    rotateAroundAxis(axes[1], [0, 0, 0], axis, angleDeg),
    rotateAroundAxis(axes[2], [0, 0, 0], axis, angleDeg),
  ];

  const baseAxes: [Vec3Tuple, Vec3Tuple, Vec3Tuple] = [tf.ux, tf.uy, tf.uz];

  if (door.doorType === 'swing_single' || door.doorType === 'swing_double') {
    currentAngleDeg = ratio * leaf.maxOpenAngleDeg;
    const isStartHinge =
      leaf.hingeSide === 'front' || leaf.hingeSide === 'left' || (leafIndex === 0 && door.doorType === 'swing_double' && leaf.hingeSide !== 'right' && leaf.hingeSide !== 'rear');
    const hingeU = isStartHinge ? uStart : uStart + leafWidthMm;
    const hingeN = nOuter + leaf.hingeOffsetMm;
    hingePoint = uvToWorld(tf, hingeU, (clearVMin + clearVMax) / 2, hingeN);
    const axis = tf.uy; // 竖直轴 (+Z)

    // 计算向外旋转的右手符号：检查门扇中点在微小正角下的 uz 分量是否 > 0（向外）
    const baseVerts = makeLeafBox(uStart, uStart + leafWidthMm, clearVMin, clearVMax, nInner, nOuter);
    const midPt = uvToWorld(tf, isStartHinge ? uStart + leafWidthMm / 2 : uStart + leafWidthMm / 2, clearVMin, (nInner + nOuter) / 2);
    const testPos = rotateAroundAxis(midPt, hingePoint, axis, 5);
    const delta = vecSub(testPos, midPt);
    const dotOut = delta[0] * tf.uz[0] + delta[1] * tf.uz[1] + delta[2] * tf.uz[2];
    const signedAngle = (dotOut >= 0 ? 1 : -1) * signOut * currentAngleDeg;

    const verts = rotateVerticesAround(baseVerts, hingePoint, axis, signedAngle);
    const rAxes = rotateAxes(baseAxes, axis, signedAngle);
    polyhedra.push(buildPolyFromVertices(`${door.id}:${leaf.id}`, leaf.label, 'leaf', verts, rAxes));
  } else if (door.doorType === 'sliding') {
    const dir = leaf.slideDirection ?? 1;
    const maxTravel = leaf.maxTravelMm > 0 ? leaf.maxTravelMm : leafWidthMm;
    currentTravelMm = ratio * maxTravel;
    const shiftU = dir * currentTravelMm;
    // 侧滑门挂在外轨，向外微偏移 20mm
    const railOffset = 20;
    const verts = makeLeafBox(
      uStart + shiftU,
      uStart + shiftU + leafWidthMm,
      clearVMin,
      clearVMax,
      nOuter + railOffset,
      nOuter + railOffset + leafT,
    );
    hingePoint = uvToWorld(tf, uStart + shiftU, clearVMin, nOuter + railOffset);
    polyhedra.push(buildPolyFromVertices(`${door.id}:${leaf.id}`, leaf.label, 'leaf', verts, baseAxes));
  } else if (door.doorType === 'roller') {
    const maxTravel = leaf.maxTravelMm > 0 ? leaf.maxTravelMm : clearH;
    currentTravelMm = ratio * maxTravel;
    const bottomV = Math.min(clearVMax, clearVMin + currentTravelMm);
    if (clearVMax - bottomV > 1) {
      const verts = makeLeafBox(uStart, uStart + leafWidthMm, bottomV, clearVMax, nInner, nOuter);
      polyhedra.push(buildPolyFromVertices(`${door.id}:${leaf.id}`, leaf.label, 'leaf', verts, baseAxes));
    }
    if (leaf.rollerHousing) {
      const rh = leaf.rollerHousing;
      const n0 = rh.type === 'internal_top' ? -rh.depthMm : nOuter;
      const n1 = rh.type === 'internal_top' ? 0 : nOuter + rh.depthMm;
      const drumVerts = makeLeafBox(uStart, uStart + leafWidthMm, clearVMax - rh.heightMm, clearVMax, n0, n1);
      polyhedra.push(
        buildPolyFromVertices(`${door.id}:${leaf.id}:drum`, `${leaf.label}卷筒箱`, 'roller_drum', drumVerts, baseAxes),
      );
    }
    hingePoint = uvToWorld(tf, uStart + leafWidthMm / 2, bottomV, nOuter);
  } else if (door.doorType === 'flip_up' || door.doorType === 'drop_down') {
    currentAngleDeg = ratio * leaf.maxOpenAngleDeg;
    const isUp = door.doorType === 'flip_up';
    const hingeV = isUp ? clearVMax : clearVMin;
    const hingeN = nOuter + leaf.hingeOffsetMm;
    hingePoint = uvToWorld(tf, uStart + leafWidthMm / 2, hingeV, hingeN);
    const axis = tf.ux;
    const baseVerts = makeLeafBox(uStart, uStart + leafWidthMm, clearVMin, clearVMax, nInner, nOuter);
    const testV = isUp ? clearVMin : clearVMax;
    const testPt = uvToWorld(tf, uStart + leafWidthMm / 2, testV, nOuter);
    const rotPos = rotateAroundAxis(testPt, hingePoint, axis, 5);
    const delta = vecSub(rotPos, testPt);
    const dotOut = delta[0] * tf.uz[0] + delta[1] * tf.uz[1] + delta[2] * tf.uz[2];
    const signedAngle = (dotOut >= 0 ? 1 : -1) * signOut * currentAngleDeg;
    const verts = rotateVerticesAround(baseVerts, hingePoint, axis, signedAngle);
    const rAxes = rotateAxes(baseAxes, axis, signedAngle);
    polyhedra.push(buildPolyFromVertices(`${door.id}:${leaf.id}`, leaf.label, 'leaf', verts, rAxes));
  } else if (door.doorType === 'gullwing') {
    currentAngleDeg = ratio * leaf.maxOpenAngleDeg;
    const roofW = Math.max(0, leaf.roofParticipationMm ?? 450);
    const atOuterRoof = leaf.gullwingHingeAtOuterRoof !== false;
    // 默认铰链轴位于外顶面边缘（防 0°→90° 与顶中梁自碰）
    const hingeV = boxGeo.inner.height + boxGeo.thickness.roof;
    const hingeN = atOuterRoof ? nOuter - roofW : -roofW;
    hingePoint = uvToWorld(tf, uStart + leafWidthMm / 2, hingeV, hingeN);
    const axis = tf.ux;

    // 侧板刚体
    const sideBase = makeLeafBox(uStart, uStart + leafWidthMm, clearVMin, boxGeo.inner.height + boxGeo.thickness.roof, nInner, nOuter);
    const testPt = uvToWorld(tf, uStart + leafWidthMm / 2, clearVMin, nOuter);
    const rotPos = rotateAroundAxis(testPt, hingePoint, axis, 5);
    const delta = vecSub(rotPos, testPt);
    const dotOut = delta[0] * tf.uz[0] + delta[1] * tf.uz[1] + delta[2] * tf.uz[2];
    const signedAngle = (dotOut >= 0 ? 1 : -1) * currentAngleDeg;

    const sideVerts = rotateVerticesAround(sideBase, hingePoint, axis, signedAngle);
    const rAxes = rotateAxes(baseAxes, axis, signedAngle);
    polyhedra.push(buildPolyFromVertices(`${door.id}:${leaf.id}`, leaf.label, 'leaf', sideVerts, rAxes));

    // 参与翻转的顶板刚体
    if (roofW > 0) {
      const roofBase = makeLeafBox(
        uStart,
        uStart + leafWidthMm,
        boxGeo.inner.height,
        boxGeo.inner.height + boxGeo.thickness.roof,
        nOuter - roofW,
        nOuter,
      );
      const roofVerts = rotateVerticesAround(roofBase, hingePoint, axis, signedAngle);
      polyhedra.push(
        buildPolyFromVertices(`${door.id}:${leaf.id}:roof`, `${leaf.label}顶板`, 'wing_roof', roofVerts, rAxes),
      );
    }
  }

  let maxZ = -Infinity;
  let minZ = Infinity;
  let maxOutreachMm = 0;
  for (const poly of polyhedra) {
    maxZ = Math.max(maxZ, poly.aabb.maxZ);
    minZ = Math.min(minZ, poly.aabb.minZ);
    if (poly.partKind !== 'roller_drum') {
      maxOutreachMm = Math.max(maxOutreachMm, computeOutreachMm(poly.vertices, boxGeo));
    }
  }
  if (!Number.isFinite(maxZ)) {
    maxZ = clearVMax;
    minZ = clearVMin;
  }

  return {
    leafId: leaf.id,
    doorId: door.id,
    label: leaf.label,
    doorType: door.doorType,
    openRatio: ratio,
    currentAngleDeg,
    currentTravelMm,
    hingePoint,
    polyhedra,
    maxGroundHeightMm: maxZ + boxGeo.floorHeightMm,
    minGroundHeightMm: minZ + boxGeo.floorHeightMm,
    maxOutreachMm,
  };
}

/** 计算某个门洞的完整几何、静态净口、当前有效通行尺寸及门扇姿态 */
export function evaluateOpeningMetrics(
  door: DoorOpening,
  boxGeo: ResolvedBoxGeometry,
  ratioOverrides?: Record<string, number>,
): OpeningMetrics {
  const f = getFaceDimensions(door.face, boxGeo);
  const { struct, clear, widthMm: staticW, heightMm: staticH } =
    getStaticClearUv(door, boxGeo);
  const leafWidths = resolveLeafWidths(door, staticW);

  const leafPoses: DoorLeafPose[] = [];
  let cursorU = clear.uMin;
  door.leaves.forEach((leaf, idx) => {
    const lw = leafWidths[idx] ?? 0;
    const pose = evaluateDoorLeafPose(
      door,
      leaf,
      idx,
      lw,
      cursorU,
      clear.vMin,
      clear.vMax,
      boxGeo,
      ratioOverrides?.[leaf.id],
    );
    leafPoses.push(pose);
    cursorU += lw;
  });

  // 当前有效通行尺寸：扣除开启后侵入的门扇/卷帘底沿/内置卷筒
  let effectiveW = staticW;
  let effectiveH = staticH;
  if (door.doorType === 'swing_single' || door.doorType === 'swing_double') {
    let intrude = 0;
    door.leaves.forEach((leaf, idx) => {
      const pose = leafPoses[idx];
      if (!pose) return;
      const rad = (pose.currentAngleDeg * Math.PI) / 180;
      const sinA = Math.sin(rad);
      const cosA = Math.cos(rad);
      const lw = leafWidths[idx] ?? 0;
      if (pose.currentAngleDeg < 89) {
        // 半开时按门扇水平投影计算未让出的宽度
        intrude += lw * cosA + leaf.thicknessMm * sinA;
      } else if (pose.currentAngleDeg <= 120) {
        // 90° 开态按铰链轴内外偏置核算门扇厚度侵入净宽
        const inwardPart = Math.max(0, leaf.thicknessMm - Math.max(0, leaf.hingeOffsetMm));
        intrude += inwardPart;
      }
    });
    effectiveW = Math.max(0, staticW - intrude);
  } else if (door.doorType === 'sliding') {
    const totalRemaining = door.leaves.reduce((sum, _leaf, idx) => {
      const pose = leafPoses[idx];
      const lw = leafWidths[idx] ?? 0;
      return sum + Math.max(0, lw - (pose?.currentTravelMm ?? 0));
    }, 0);
    effectiveW = Math.max(0, staticW - totalRemaining);
  } else if (door.doorType === 'roller') {
    const pose = leafPoses[0];
    const travel = pose?.currentTravelMm ?? 0;
    const drumH = door.leaves[0]?.rollerHousing?.type === 'internal_top'
      ? (door.leaves[0].rollerHousing.heightMm ?? 0)
      : 0;
    effectiveH = Math.max(0, Math.min(staticH - drumH, travel));
  } else if (door.doorType === 'flip_up' || door.doorType === 'drop_down') {
    const maxRatio = Math.max(...leafPoses.map((p) => p.openRatio), 0);
    effectiveH = staticH * Math.min(1, maxRatio);
  }

  // 转换到 3D 内腔边界
  const tf = getFaceFrameTransform(door.face, boxGeo);
  const p0 = uvToWorld(tf, struct.uMin, struct.vMin, 0);
  const p1 = uvToWorld(tf, struct.uMax, struct.vMax, 0);

  const faceInnerAreaM2 = (f.innerSpanMm * f.innerHeightMm) / 1e6;
  const staticClearAreaM2 = (staticW * staticH) / 1e6;
  const effectiveClearAreaM2 = (effectiveW * effectiveH) / 1e6;

  let maxOutreachMm = 0;
  let maxGroundHeightMm = clear.vMax + boxGeo.floorHeightMm;
  let minGroundHeightMm = clear.vMin + boxGeo.floorHeightMm;
  let sweepRadiusMm = 0;
  for (const lp of leafPoses) {
    maxOutreachMm = Math.max(maxOutreachMm, lp.maxOutreachMm);
    maxGroundHeightMm = Math.max(maxGroundHeightMm, lp.maxGroundHeightMm);
    minGroundHeightMm = Math.min(minGroundHeightMm, lp.minGroundHeightMm);
  }
  if (door.doorType === 'swing_single' || door.doorType === 'swing_double') {
    sweepRadiusMm = Math.max(...leafWidths, 0);
  } else if (door.doorType === 'flip_up' || door.doorType === 'drop_down') {
    sweepRadiusMm = staticH;
  } else if (door.doorType === 'gullwing') {
    const rp = Math.max(...door.leaves.map((l) => l.roofParticipationMm ?? 450), 0);
    sweepRadiusMm = Math.hypot(boxGeo.inner.height - clear.vMin, rp);
  }

  const outOfBounds =
    struct.uMin < -f.innerOffsetStartMm - 1e-3 ||
    struct.uMax > f.outerSpanMm - f.innerOffsetStartMm + 1e-3 ||
    struct.vMin < -f.innerFloorOffsetMm - 1e-3 ||
    struct.vMax > f.outerHeightMm - f.innerFloorOffsetMm + 1e-3;

  return {
    doorId: door.id,
    code: door.code,
    label: door.label,
    face: door.face,
    doorType: door.doorType,
    xMin: Math.min(p0[0], p1[0]),
    xMax: Math.max(p0[0], p1[0]),
    yMin: Math.min(p0[1], p1[1]),
    yMax: Math.max(p0[1], p1[1]),
    zMin: Math.min(p0[2], p1[2]),
    zMax: Math.max(p0[2], p1[2]),
    structWidthMm: door.structWidthMm,
    structHeightMm: door.structHeightMm,
    staticClearWidthMm: staticW,
    staticClearHeightMm: staticH,
    effectiveClearWidthMm: effectiveW,
    effectiveClearHeightMm: effectiveH,
    staticClearAreaM2,
    effectiveClearAreaM2,
    faceAreaRatio: faceInnerAreaM2 > 0 ? staticClearAreaM2 / faceInnerAreaM2 : 0,
    sillAboveFloorMm: clear.vMin,
    sillAboveGroundMm: clear.vMin + boxGeo.floorHeightMm,
    leafWidthsMm: leafWidths,
    maxOutreachMm,
    sweepRadiusMm,
    maxGroundHeightMm,
    minGroundHeightMm,
    margins: {
      startMm: struct.uMin,
      endMm: f.innerSpanMm - struct.uMax,
      bottomMm: struct.vMin,
      topMm: f.innerHeightMm - struct.vMax,
    },
    leafPoses,
    outOfBounds,
  };
}

/** 计算某个面的最大连续净开口宽度（固定中柱两侧不合并） */
export function computeMaxContinuousOpeningWidth(
  openings: OpeningMetrics[],
  face: WallFace,
): number {
  const onFace = openings.filter((o) => o.face === face);
  if (onFace.length === 0) return 0;
  return Math.max(...onFace.map((o) => o.effectiveClearWidthMm));
}

// ============================================================
// 排布与镜像工具
// ============================================================

/** 左右镜像门洞（自动转换面、铰链侧及开启方向） */
export function mirrorDoorOpening(door: DoorOpening): DoorOpening {
  const nextFace: WallFace =
    door.face === 'left' ? 'right' : door.face === 'right' ? 'left' : door.face;
  const flipHinge = (side: DoorLeafSpec['hingeSide']): DoorLeafSpec['hingeSide'] => {
    if (side === 'left') return 'right';
    if (side === 'right') return 'left';
    return side;
  };
  return {
    ...door,
    id: `${door.id}-m`,
    code: `${door.code}M`,
    face: nextFace,
    hAnchor:
      door.face === 'rear' || door.face === 'front'
        ? door.hAnchor === 'left'
          ? 'right'
          : door.hAnchor === 'right'
            ? 'left'
            : door.hAnchor
        : door.hAnchor,
    leaves: door.leaves.map((l, idx) => ({
      ...l,
      id: `${l.id}-m-${idx}`,
      hingeSide:
        door.face === 'rear' || door.face === 'front' ? flipHinge(l.hingeSide) : l.hingeSide,
    })),
  };
}

/** 对同面一组门洞按水平等距排列 */
export function distributeDoorsEvenly(
  doors: DoorOpening[],
  faceSpanMm: number,
  edgeMarginMm = 100,
): DoorOpening[] {
  if (doors.length === 0) return doors;
  const totalW = doors.reduce((s, d) => s + d.structWidthMm, 0);
  const gap = Math.max(0, (faceSpanMm - 2 * edgeMarginMm - totalW) / (doors.length + 1));
  let cursor = edgeMarginMm + gap;
  return doors.map((d) => {
    const updated: DoorOpening = {
      ...d,
      hAnchor: d.face === 'rear' || d.face === 'front' ? 'left' : 'front',
      hOffsetMm: Math.round(cursor),
    };
    cursor += d.structWidthMm + gap;
    return updated;
  });
}

/** 区域等分：在指定面上生成 N 扇等宽门洞 */
export function splitFaceIntoEqualDoors(
  doorTemplate: DoorOpening,
  count: number,
  faceSpanMm: number,
  gapMm = 80,
): DoorOpening[] {
  const n = Math.max(1, Math.floor(count));
  const w = Math.max(200, Math.floor((faceSpanMm - gapMm * (n + 1)) / n));
  return Array.from({ length: n }, (_, i) => ({
    ...doorTemplate,
    id: `${doorTemplate.id}-${i + 1}`,
    code: `${doorTemplate.code}${i + 1}`,
    label: `${doorTemplate.label} ${i + 1}`,
    structWidthMm: w,
    hAnchor: doorTemplate.face === 'rear' || doorTemplate.face === 'front' ? 'left' : 'front',
    hOffsetMm: Math.round(gapMm + i * (w + gapMm)),
    leaves: doorTemplate.leaves.map((l, li) => ({
      ...l,
      id: `${doorTemplate.id}-${i + 1}-L${li + 1}`,
    })),
  }));
}
