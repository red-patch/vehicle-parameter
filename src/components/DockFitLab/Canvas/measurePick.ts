// 3D 手动测距表面法向与平面朝向识别纯函数（供 MeasureTool3D 与 DockScene3D 复用）

import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { fromThreeVec3 } from '../../../utils/dockFit/math3d';
import type { Vec3Tuple } from '../../../utils/dockFit/types';

export interface MeasurePick {
  /** 世界坐标 mm（右手系 +X 向车 / +Y 向左 / +Z 向上） */
  point: Vec3Tuple;
  /** Three.js 场景空间单位法向（用于平面环/法向指针朝向） */
  normalThree: Vec3Tuple;
  /** 命中的部件中文名（如 月台主板 / 液压尾板 / 车厢货台 / 地坪） */
  partLabel: string;
  /** 平面朝向中文名（顶面 / 底面 / 外端面 (+X) / 内端面 (-X) / 左侧面 (+Y) / 右侧面 (-Y) / 斜面） */
  faceLabel: string;
}

/** 按工程右手系（+X 向车 / +Y 向左 / +Z 向上）单位法向归类平面朝向 */
export function classifyFaceLabel(worldNormalEng: Vec3Tuple): string {
  const len = Math.hypot(worldNormalEng[0], worldNormalEng[1], worldNormalEng[2]);
  if (len < 1e-6) return '斜面';
  const nx = worldNormalEng[0] / len;
  const ny = worldNormalEng[1] / len;
  const nz = worldNormalEng[2] / len;

  if (nz > 0.72) return '顶面';
  if (nz < -0.72) return '底面';
  if (nx > 0.72) return '外端面 (+X)';
  if (nx < -0.72) return '内端面 (-X)';
  if (ny > 0.72) return '左侧面 (+Y)';
  if (ny < -0.72) return '右侧面 (-Y)';
  return '斜面';
}

const _tmpNormal = new THREE.Vector3();
const _tmpNormalMat = new THREE.Matrix3();

/** 从 R3F 射线事件构建精确的平面采样点（自动处理 DoubleSide 背面法向翻转） */
export function buildMeasurePick(
  e: ThreeEvent<PointerEvent | MouseEvent>,
  partLabel: string,
  overrideFaceLabel?: string,
): MeasurePick {
  const point = fromThreeVec3(e.point);
  if (e.face?.normal) {
    _tmpNormalMat.getNormalMatrix(e.object.matrixWorld);
    _tmpNormal.copy(e.face.normal).applyMatrix3(_tmpNormalMat).normalize();
  } else {
    _tmpNormal.set(0, 1, 0);
  }
  if (_tmpNormal.dot(e.ray.direction) > 0) {
    _tmpNormal.negate();
  }

  const normalThree: Vec3Tuple = [_tmpNormal.x, _tmpNormal.y, _tmpNormal.z];
  const worldNormalEng: Vec3Tuple = [
    _tmpNormal.x,
    _tmpNormal.z === 0 ? 0 : -_tmpNormal.z,
    _tmpNormal.y,
  ];
  const faceLabel = overrideFaceLabel ?? classifyFaceLabel(worldNormalEng);

  return {
    point,
    normalThree,
    partLabel,
    faceLabel,
  };
}
