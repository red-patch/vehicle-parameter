// 克制的 3D 立体视锥体（支持 spherical / rectilinear / fisheye 三类 FOV 模型，显式 dispose）。

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { isoMat3ToThreeMat3, isoToThreePosition } from './blindSpotEngine';
import { RECTILINEAR_MAX_HFOV_DEG, RECTILINEAR_MAX_VFOV_HALF_DEG } from './schema';
import type { ResolvedSensorPose } from './types';

const DEG2RAD = Math.PI / 180;
const VISUAL_MAX_RANGE_M = 8.5;

interface SensorFrustum3DProps {
  pose: ResolvedSensorPose;
  color: THREE.Color;
  isSelected: boolean;
}

function isoMat3ToQuaternion(pose: ResolvedSensorPose): THREE.Quaternion {
  const R3 = isoMat3ToThreeMat3(pose.rotationIso);
  const m4 = new THREE.Matrix4();
  m4.set(
    R3[0][0], R3[0][1], R3[0][2], 0,
    R3[1][0], R3[1][1], R3[1][2], 0,
    R3[2][0], R3[2][1], R3[2][2], 0,
    0, 0, 0, 1,
  );
  return new THREE.Quaternion().setFromRotationMatrix(m4);
}

/** 将传感器局部 ISO 方向向量 [lx, ly, lz] 映射到 Three.js 局部坐标 [lx, lz, -ly] */
function pushIsoLocalPoint(out: number[], lx: number, ly: number, lz: number): void {
  out.push(lx, lz, -ly);
}

function buildFrustumGeometry(pose: ResolvedSensorPose): THREE.BufferGeometry {
  const s = pose.sensor;
  const dist = Math.max(0.4, Math.min(s.maxRangeM, VISUAL_MAX_RANGE_M));
  const positions: number[] = [];
  const indices: number[] = [];

  if (pose.fovModel === 'rectilinear') {
    const hHalf = (Math.min(s.hFovDeg, RECTILINEAR_MAX_HFOV_DEG) * 0.5) * DEG2RAD;
    const vUp = Math.min(s.vFovUpDeg, RECTILINEAR_MAX_VFOV_HALF_DEG) * DEG2RAD;
    const vDown = Math.min(s.vFovDownDeg, RECTILINEAR_MAX_VFOV_HALF_DEG) * DEG2RAD;

    const halfY = dist * Math.tan(hHalf);
    const topZ = dist * Math.tan(vUp);
    const botZ = -dist * Math.tan(vDown);

    // 0: apex, 1: top-left, 2: top-right, 3: bot-right, 4: bot-left
    pushIsoLocalPoint(positions, 0, 0, 0);
    pushIsoLocalPoint(positions, dist, halfY, topZ);
    pushIsoLocalPoint(positions, dist, -halfY, topZ);
    pushIsoLocalPoint(positions, dist, -halfY, botZ);
    pushIsoLocalPoint(positions, dist, halfY, botZ);

    indices.push(
      0, 1, 2,
      0, 2, 3,
      0, 3, 4,
      0, 4, 1,
      1, 2, 3,
      1, 3, 4,
    );
  } else if (pose.fovModel === 'fisheye') {
    const hHalf = Math.min(Math.PI, (s.hFovDeg * 0.5) * DEG2RAD);
    const vUp = s.vFovUpDeg * DEG2RAD;
    const vDown = s.vFovDownDeg * DEG2RAD;
    const ringSteps = 10;
    const phiSteps = 28;

    pushIsoLocalPoint(positions, 0, 0, 0); // vertex 0 = origin
    const gridStart = 1;

    for (let ir = 0; ir <= ringSteps; ir++) {
      const t = ir / ringSteps;
      const thetaBase = Math.max(1e-4, t * hHalf);
      for (let ip = 0; ip <= phiSteps; ip++) {
        const phi = (ip / phiSteps) * Math.PI * 2;
        const sinPhi = Math.sin(phi);
        const cosPhi = Math.cos(phi);
        // 按垂向约束钳位最大离轴角，避免极点自交
        let maxTheta = hHalf;
        if (sinPhi > 1e-4) maxTheta = Math.min(maxTheta, vUp / sinPhi);
        else if (sinPhi < -1e-4) maxTheta = Math.min(maxTheta, vDown / -sinPhi);
        const theta = Math.min(thetaBase, maxTheta);

        const lx = dist * Math.cos(theta);
        const rad = dist * Math.sin(theta);
        const ly = rad * cosPhi;
        const lz = rad * sinPhi;
        pushIsoLocalPoint(positions, lx, ly, lz);
      }
    }

    const stride = phiSteps + 1;
    for (let ir = 0; ir < ringSteps; ir++) {
      for (let ip = 0; ip < phiSteps; ip++) {
        const a = gridStart + ir * stride + ip;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    // 边缘连接回原点
    const outerStart = gridStart + ringSteps * stride;
    for (let ip = 0; ip < phiSteps; ip++) {
      indices.push(0, outerStart + ip, outerStart + ip + 1);
    }
  } else {
    // spherical（360° 闭合无左右端盖）
    const isFull360 = s.hFovDeg >= 359.5;
    const hHalf = (s.hFovDeg * 0.5) * DEG2RAD;
    const vUp = s.vFovUpDeg * DEG2RAD;
    const vDown = s.vFovDownDeg * DEG2RAD;
    const azSteps = isFull360 ? 36 : Math.max(8, Math.round(s.hFovDeg / 10));
    const elSteps = 8;

    pushIsoLocalPoint(positions, 0, 0, 0); // 0 = apex
    const gridStart = 1;

    for (let ie = 0; ie <= elSteps; ie++) {
      const el = -vDown + (ie / elSteps) * (vUp + vDown);
      const cosEl = Math.cos(el);
      const sinEl = Math.sin(el);
      for (let ia = 0; ia <= azSteps; ia++) {
        const az = isFull360
          ? -Math.PI + (ia / azSteps) * Math.PI * 2
          : -hHalf + (ia / azSteps) * (2 * hHalf);
        const lx = dist * cosEl * Math.cos(az);
        const ly = dist * cosEl * Math.sin(az);
        const lz = dist * sinEl;
        pushIsoLocalPoint(positions, lx, ly, lz);
      }
    }

    const stride = azSteps + 1;
    for (let ie = 0; ie < elSteps; ie++) {
      for (let ia = 0; ia < azSteps; ia++) {
        const a = gridStart + ie * stride + ia;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    // 顶面与底面扇形封边
    for (let ia = 0; ia < azSteps; ia++) {
      const botA = gridStart + ia;
      const topA = gridStart + elSteps * stride + ia;
      indices.push(0, botA, botA + 1);
      indices.push(0, topA + 1, topA);
    }

    // 非 360° 时补左右侧封边
    if (!isFull360) {
      for (let ie = 0; ie < elSteps; ie++) {
        const leftA = gridStart + ie * stride;
        const leftB = leftA + stride;
        const rightA = gridStart + ie * stride + azSteps;
        const rightB = rightA + stride;
        indices.push(0, leftA, leftB);
        indices.push(0, rightB, rightA);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const SensorFrustum3D = ({ pose, color, isSelected }: SensorFrustum3DProps) => {
  const position = useMemo(() => isoToThreePosition(pose.positionIsoM), [pose.positionIsoM]);
  const quaternion = useMemo(() => isoMat3ToQuaternion(pose), [pose]);

  const { geometry, material } = useMemo(() => {
    const geo = buildFrustumGeometry(pose);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: isSelected ? 0.22 : 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    return { geometry: geo, material: mat };
  }, [pose, color, isSelected]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  return (
    <mesh
      position={position}
      quaternion={quaternion}
      geometry={geometry}
      material={material}
      renderOrder={isSelected ? 4 : 2}
    />
  );
};

export default SensorFrustum3D;
