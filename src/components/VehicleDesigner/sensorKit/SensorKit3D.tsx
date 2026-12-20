// 统一 3D 多传感器立体呈现层（载体壳体 + 传感器微实体 + 视锥体 + 可升降盲区热力切片）。
// 零硬编码色值，所有材质色彩通过 tokenColors.ts 按主题解析。

import { useMemo, useState } from 'react';
import * as THREE from 'three';
import { Billboard, Edges, Text } from '@react-three/drei';
import type { VehicleParams } from '../types';
import {
  isoMat3ToThreeMat3,
  isoToThreePosition,
  resolveActiveSensorKit,
  resolveSensorKitWorldPoses,
} from './blindSpotEngine';
import BlindSpotSlicePlane3D from './BlindSpotSlicePlane3D';
import SensorFrustum3D from './SensorFrustum3D';
import { getModalityThreeColor, getSensorPalette } from './tokenColors';
import type {
  BlindSpotGrid,
  FrustumDisplayMode,
  Mat3,
  SensorModality,
} from './types';

interface SensorKit3DProps {
  params: VehicleParams;
  isDark: boolean;
  showSlicePlane: boolean;
  blindSpotGrid?: BlindSpotGrid | null;
  frustumMode: FrustumDisplayMode;
  modalityFilter: 'all' | SensorModality;
  selectedSensorId: string | null;
  onSelectSensor?: (sensorId: string | null) => void;
  clipHalfWidthM?: number;
  vehicleIndex?: number;
  interactive?: boolean;
}

function mat3ToQuaternion(R: Mat3): THREE.Quaternion {
  const R3 = isoMat3ToThreeMat3(R);
  const m4 = new THREE.Matrix4();
  m4.set(
    R3[0][0], R3[0][1], R3[0][2], 0,
    R3[1][0], R3[1][1], R3[1][2], 0,
    R3[2][0], R3[2][1], R3[2][2], 0,
    0, 0, 0, 1,
  );
  return new THREE.Quaternion().setFromRotationMatrix(m4);
}

const SensorKit3D = ({
  params,
  isDark,
  showSlicePlane,
  blindSpotGrid,
  frustumMode,
  modalityFilter,
  selectedSensorId,
  onSelectSensor,
  clipHalfWidthM,
  vehicleIndex = 0,
  interactive = true,
}: SensorKit3DProps) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const palette = useMemo(() => getSensorPalette(isDark), [isDark]);
  const activeKit = useMemo(() => resolveActiveSensorKit(params), [params]);
  const poses = useMemo(() => resolveSensorKitWorldPoses(params, activeKit), [params, activeKit]);

  return (
    <group>
      {/* 1. 载体壳体层（shape === 'none' 跳过实体） */}
      {poses.groups.map(({ group, positionIsoM, rotationIso }) => {
        if (group.shape === 'none' || !group.sizeMm) return null;
        const sx = group.sizeMm[0] / 1000;
        const sy = group.sizeMm[1] / 1000;
        const sz = group.sizeMm[2] / 1000;
        const pos = isoToThreePosition(positionIsoM);
        const quat = mat3ToQuaternion(rotationIso);

        return (
          <group key={group.id} position={pos} quaternion={quat}>
            {group.shape === 'roof_dome' ? (
              <mesh position={[0, sz / 2, 0]} castShadow>
                <cylinderGeometry args={[Math.min(sx, sy) * 0.45, Math.min(sx, sy) * 0.5, sz, 24]} />
                <meshPhysicalMaterial
                  color={palette.podShell}
                  roughness={0.32}
                  metalness={0.45}
                />
                <Edges color={palette.podEdge} threshold={20} lineWidth={1} />
              </mesh>
            ) : (
              <mesh position={[0, sz / 2, 0]} castShadow>
                <boxGeometry args={[sx, sz, sy]} />
                <meshPhysicalMaterial
                  color={palette.podShell}
                  roughness={0.35}
                  metalness={0.42}
                />
                <Edges color={palette.podEdge} threshold={15} lineWidth={1} />
              </mesh>
            )}
          </group>
        );
      })}

      {/* 2. 传感器微实体层 + 3. 克制的 3D 视锥体 */}
      {poses.sensors.map(pose => {
        const s = pose.sensor;
        if (!s.enabled) return null;

        const isSelected = interactive && selectedSensorId === s.id;
        const isHovered = interactive && hoveredId === s.id;
        const baseColor = getModalityThreeColor(s.modality, palette);
        const color = isSelected || isHovered ? palette.selected : baseColor;
        const pos = isoToThreePosition(pose.positionIsoM);
        const quat = mat3ToQuaternion(pose.rotationIso);

        const showFrustum =
          frustumMode === 'selected'
            ? isSelected || isHovered
            : frustumMode === 'modality'
              ? modalityFilter === 'all' || s.modality === modalityFilter
              : false;

        return (
          <group key={s.id}>
            <group
              position={pos}
              quaternion={quat}
              onClick={
                interactive && onSelectSensor
                  ? e => {
                      e.stopPropagation();
                      onSelectSensor(selectedSensorId === s.id ? null : s.id);
                    }
                  : undefined
              }
              onPointerOver={
                interactive
                  ? e => {
                      e.stopPropagation();
                      setHoveredId(s.id);
                    }
                  : undefined
              }
              onPointerOut={
                interactive
                  ? e => {
                      e.stopPropagation();
                      setHoveredId(curr => (curr === s.id ? null : curr));
                    }
                  : undefined
              }
            >
              {s.modality === 'lidar' ? (
                <mesh castShadow>
                  <cylinderGeometry args={[0.045, 0.052, 0.075, 18]} />
                  <meshPhysicalMaterial
                    color={color}
                    roughness={0.25}
                    metalness={0.65}
                  />
                </mesh>
              ) : s.modality === 'camera' ? (
                <mesh castShadow>
                  <sphereGeometry args={[0.036, 14, 14]} />
                  <meshPhysicalMaterial
                    color={color}
                    roughness={0.25}
                    metalness={0.5}
                  />
                </mesh>
              ) : (
                <mesh castShadow>
                  <boxGeometry args={[0.04, 0.055, 0.09]} />
                  <meshPhysicalMaterial
                    color={color}
                    roughness={0.3}
                    metalness={0.55}
                  />
                </mesh>
              )}
            </group>

            {(isSelected || isHovered) && (
              <Billboard position={[pos[0], pos[1] + 0.18, pos[2]]} follow>
                <Text
                  fontSize={0.14}
                  color={color}
                  outlineWidth={0.018}
                  outlineColor={palette.labelOutline}
                >
                  {`${s.code} ${s.name}`}
                </Text>
              </Billboard>
            )}

            {showFrustum && (
              <SensorFrustum3D pose={pose} color={color} isSelected={isSelected || isHovered} />
            )}
          </group>
        );
      })}

      {/* 4. 可升降 3D 盲区热力切片面 */}
      {showSlicePlane && blindSpotGrid && (
        <BlindSpotSlicePlane3D
          grid={blindSpotGrid}
          isDark={isDark}
          clipHalfWidthM={clipHalfWidthM}
          vehicleIndex={vehicleIndex}
        />
      )}
    </group>
  );
};

export default SensorKit3D;
