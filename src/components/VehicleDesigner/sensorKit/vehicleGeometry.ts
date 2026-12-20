// 共享车身几何盒与 8 个基准锚点精确公式（ISO 8855 坐标系，单位 m）。
// 同时供 Vehicle3D.tsx 与 blindSpotEngine.ts 消费，确保 3D 渲染与自遮挡计算 0 毫米偏差。

import type { VehicleParams } from '../types';
import type { SensorMountAnchor, Vec3 } from './types';

export interface IsoAabb {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface VehicleGeometryLayout {
  L: number;
  CL: number;
  W: number;
  CW: number;
  H: number;
  pH: number;
  gc: number;
  cL: number;
  cW: number;
  cH: number;
  fmL: number;
  fmH: number;
  gap: number;
  wb: number;
  tw: number;
  wr: number;
  tireW: number;
  ohF: number;
  chassisThickness: number;
  chassisCenterX: number;
  chassisCenterZ: number;
  frontModuleX: number;
  frontModuleZ: number;
  cargoX: number;
  cargoZ: number;
  rearMostX: number;
  frontWheelX: number;
  rearWheelX: number;
  chassisBox: IsoAabb;
  frontModuleBox: IsoAabb | null;
  cargoBox: IsoAabb | null;
  refrigerationUnitBox: IsoAabb | null;
  wheelBoxes: IsoAabb[];
  allOccluderBoxes: IsoAabb[];
}

function makeAabbFromCenter(id: string, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): IsoAabb {
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  return {
    id,
    minX: cx - hx,
    maxX: cx + hx,
    minY: cy - hy,
    maxY: cy + hy,
    minZ: cz - hz,
    maxZ: cz + hz,
  };
}

function mm2m(v: number | undefined | null, fallbackMm = 0): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallbackMm;
  return n / 1000;
}

/**
 * 计算与 Vehicle3D.tsx 完全同源的 ISO 8855 车身几何尺寸与遮挡 AABB 集合。
 * 原点为车长 L 中点地面投影（+X 前、+Y 左、+Z 上）。
 */
export function computeVehicleGeometryBoxes(params: VehicleParams): VehicleGeometryLayout {
  const L = Math.max(0.5, mm2m(params.overallLength, 3600));
  const CL = Math.max(0.5, mm2m(params.chassisLength || params.overallLength, params.overallLength || 3600));
  const W = Math.max(0.5, mm2m(params.overallWidth, 1400));
  const CW = Math.max(0.5, mm2m(params.chassisWidth || params.overallWidth, params.overallWidth || 1400));
  const H = Math.max(0.5, mm2m(params.overallHeight, 2100));
  const pH = Math.max(0.2, mm2m(params.platformHeight, 620));
  const gc = Math.max(0.05, mm2m(params.chassisGroundClearance || 200, 200));
  const cL = Math.max(0, mm2m(params.cargoLength, 2400));
  const cW = Math.max(0, mm2m(params.cargoWidth, 1400));
  const derivedCargoH =
    typeof params.cargoHeight === 'number' && Number.isFinite(params.cargoHeight) && params.cargoHeight > 0
      ? params.cargoHeight
      : Math.max(0, (params.overallHeight || 2100) - (params.platformHeight || 620));
  const cH = Math.max(0, mm2m(derivedCargoH, 1480));
  const fmL = Math.max(0, mm2m(params.frontModuleLength, 600));
  const fmH = Math.max(0.2, mm2m((params.sensorTopHeight || params.overallHeight || 2100) - (params.platformHeight || 620), 1480));
  const gap = Math.max(0, mm2m(params.cargoGap || 0, 0));
  const wb = Math.max(0.4, mm2m(params.wheelbase, 2200));
  const tw = Math.max(0.4, mm2m(params.trackWidth, 1200));
  const wr = Math.max(0.1, mm2m(params.wheelRadius, 280));
  const tireW = Math.max(0.08, mm2m(params.tireWidth || 195, 195));
  const ohF = Math.max(0.1, mm2m(params.chassisOverhangFront, 680));

  const chassisThickness = Math.max(0.08, pH - gc);
  const chassisCenterX = L / 2 - CL / 2;
  const chassisCenterZ = gc + chassisThickness / 2;
  const frontModuleX = L / 2 - fmL / 2;
  const frontModuleZ = pH + fmH / 2;
  const cargoX = L / 2 - fmL - gap - cL / 2;
  const cargoZ = pH + cH / 2;
  const rearMostX = Math.min(chassisCenterX - CL / 2, cargoX - cL / 2);
  const frontWheelX = L / 2 - ohF;
  const rearWheelX = frontWheelX - wb;

  const chassisBox = makeAabbFromCenter('chassis', chassisCenterX, 0, chassisCenterZ, CL, CW, chassisThickness);
  const frontModuleBox =
    fmL > 0.01 ? makeAabbFromCenter('front_module', frontModuleX, 0, frontModuleZ, fmL, CW, fmH) : null;
  const cargoBox =
    cL > 0.01 && cW > 0.01 && cH > 0.01
      ? makeAabbFromCenter('cargo', cargoX, 0, cargoZ, cL, cW, cH)
      : null;

  const refrigerationUnitBox =
    params.bodyType === 'cold_chain' && cargoBox
      ? makeAabbFromCenter(
          'refrigeration_unit',
          cargoX + cL / 2 + 0.08,
          0,
          pH + cH - 0.22,
          0.16,
          Math.min(cW * 0.65, 0.9),
          0.34,
        )
      : null;

  const wheelBoxes: IsoAabb[] = [
    makeAabbFromCenter('wheel_fl', frontWheelX, tw / 2, wr, wr * 2, tireW, wr * 2),
    makeAabbFromCenter('wheel_fr', frontWheelX, -tw / 2, wr, wr * 2, tireW, wr * 2),
    makeAabbFromCenter('wheel_rl', rearWheelX, tw / 2, wr, wr * 2, tireW, wr * 2),
    makeAabbFromCenter('wheel_rr', rearWheelX, -tw / 2, wr, wr * 2, tireW, wr * 2),
  ];

  const allOccluderBoxes: IsoAabb[] = [chassisBox];
  if (frontModuleBox) allOccluderBoxes.push(frontModuleBox);
  if (cargoBox) allOccluderBoxes.push(cargoBox);
  if (refrigerationUnitBox) allOccluderBoxes.push(refrigerationUnitBox);
  allOccluderBoxes.push(...wheelBoxes);

  return {
    L,
    CL,
    W,
    CW,
    H,
    pH,
    gc,
    cL,
    cW,
    cH,
    fmL,
    fmH,
    gap,
    wb,
    tw,
    wr,
    tireW,
    ohF,
    chassisThickness,
    chassisCenterX,
    chassisCenterZ,
    frontModuleX,
    frontModuleZ,
    cargoX,
    cargoZ,
    rearMostX,
    frontWheelX,
    rearWheelX,
    chassisBox,
    frontModuleBox,
    cargoBox,
    refrigerationUnitBox,
    wheelBoxes,
    allOccluderBoxes,
  };
}

/** 8 个 SensorMountAnchor 精确坐标公式（ISO 8855，单位 m） */
export function resolveAnchorPositionIso(
  anchor: SensorMountAnchor,
  geom: VehicleGeometryLayout,
): Vec3 {
  switch (anchor) {
    case 'roof_front':
      return [
        geom.fmL > 0 ? geom.L / 2 - geom.fmL * 0.15 : geom.L / 2 - 0.15,
        0,
        geom.fmL > 0 ? geom.pH + geom.fmH : geom.H,
      ];
    case 'roof_center':
      return [geom.cargoX, 0, geom.pH + geom.cH];
    case 'roof_rear':
      return [geom.cargoX - geom.cL / 2, 0, geom.pH + geom.cH];
    case 'front_bumper':
      return [geom.L / 2, 0, geom.pH * 0.75];
    case 'rear_bumper':
      return [geom.rearMostX, 0, geom.pH * 0.85];
    case 'side_left_top':
      return [geom.cargoX, geom.cW / 2, geom.pH + geom.cH];
    case 'side_right_top':
      return [geom.cargoX, -geom.cW / 2, geom.pH + geom.cH];
    case 'vehicle_origin':
      return [0, 0, 0];
  }
}
