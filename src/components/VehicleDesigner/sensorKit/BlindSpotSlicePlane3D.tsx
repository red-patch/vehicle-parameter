// 可升降 3D 盲区热力切片面（CanvasTexture 驱动，显式 dispose，支持多车横向裁剪防重叠）。

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { getSensorPalette, threeColorToCanvasRgba } from './tokenColors';
import type { BlindSpotGrid } from './types';

interface BlindSpotSlicePlane3DProps {
  grid: BlindSpotGrid;
  isDark: boolean;
  /** 多车并排对比时的单侧横向裁剪宽度（m）；undefined 表示不裁剪 */
  clipHalfWidthM?: number;
  /** 多车并排对比时的车辆索引，用于微偏与 polygonOffset 防 Z-fighting */
  vehicleIndex?: number;
}

const BlindSpotSlicePlane3D = ({
  grid,
  isDark,
  clipHalfWidthM,
  vehicleIndex = 0,
}: BlindSpotSlicePlane3DProps) => {
  const widthX = grid.cols * grid.stepM;
  const fullSpanY = grid.rows * grid.stepM;
  const effectiveSpanY =
    typeof clipHalfWidthM === 'number' && clipHalfWidthM > 0
      ? Math.min(fullSpanY, clipHalfWidthM * 2)
      : fullSpanY;

  const { texture, material, geometry } = useMemo(() => {
    const palette = getSensorPalette(isDark);
    const blindFill = threeColorToCanvasRgba(palette.blind, isDark ? 0.44 : 0.34);
    const blindStripe = threeColorToCanvasRgba(palette.blind, isDark ? 0.62 : 0.5);
    const singleFill = threeColorToCanvasRgba(palette.singleCover, isDark ? 0.14 : 0.1);
    const multiFill = threeColorToCanvasRgba(palette.multiCover, isDark ? 0.22 : 0.16);

    const canvas = document.createElement('canvas');
    // 每格 2px，清晰且生成耗时 < 1.5ms
    const scalePx = 2;
    canvas.width = grid.cols * scalePx;
    canvas.height = grid.rows * scalePx;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (let r = 0; r < grid.rows; r++) {
        // ISO +Y (左) 对应 Three.js -Z；PlaneGeometry rotation={[-PI/2,0,0]} 贴图 top(v=0) 在 -Z，bottom(v=H) 在 +Z
        // 因此 row = grid.rows - 1 (+Y 最大 / Three.js -Z 最小) 映射到 canvas y = 0
        const pyIso = grid.originY + (r + 0.5) * grid.stepM;
        if (typeof clipHalfWidthM === 'number' && Math.abs(pyIso) > clipHalfWidthM) {
          continue;
        }
        const canvasY = (grid.rows - 1 - r) * scalePx;

        for (let c = 0; c < grid.cols; c++) {
          const val = grid.counts[r * grid.cols + c];
          if (val < 0) continue;

          if (val === 0) {
            ctx.fillStyle = (r + c) % 3 === 0 ? blindStripe : blindFill;
          } else if (val === 1) {
            ctx.fillStyle = singleFill;
          } else {
            ctx.fillStyle = multiFill;
          }
          ctx.fillRect(c * scalePx, canvasY, scalePx, scalePx);
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;

    const geo = new THREE.PlaneGeometry(widthX, fullSpanY);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1 - vehicleIndex,
      polygonOffsetUnits: -1 - vehicleIndex,
    });

    return { texture: tex, material: mat, geometry: geo };
  }, [grid, isDark, clipHalfWidthM, vehicleIndex, widthX, fullSpanY]);

  useEffect(() => {
    return () => {
      texture.dispose();
      material.dispose();
      geometry.dispose();
    };
  }, [texture, material, geometry]);

  // 当裁剪后仍完整映射 UV，已通过 canvas 透明裁剪边界，避免 UV 缩放变形
  const yPos = grid.evalHeightM + 0.015 + vehicleIndex * 0.002;
  const centerX = grid.originX + widthX / 2;
  const centerZ = -(grid.originY + fullSpanY / 2);

  if (effectiveSpanY <= 0) return null;

  return (
    <mesh
      position={[centerX, yPos, centerZ]}
      rotation={[-Math.PI / 2, 0, 0]}
      geometry={geometry}
      material={material}
      renderOrder={1 + vehicleIndex}
    />
  );
};

export default BlindSpotSlicePlane3D;
