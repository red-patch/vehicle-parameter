// 纯 TypeScript 通用多传感器三维盲区与自遮挡计算引擎（无 DOM / Three.js 依赖）。
// 严格遵循 ISO 8855 坐标系（+X 前、+Y 左、+Z 上，Z=0 地面，原点为车长中点地面投影）。

import type { VehicleParams } from '../types';
import {
  RECTILINEAR_MAX_HFOV_DEG,
  RECTILINEAR_MAX_VFOV_HALF_DEG,
  resolveDetectsLowStatic,
  resolveEffectiveFovModel,
} from './schema';
import {
  MODALITY_BIT_CAMERA,
  MODALITY_BIT_LIDAR,
  MODALITY_BIT_RADAR,
  type BlindSpotGrid,
  type BlindSpotSummary,
  type Mat3,
  type ResolvedMountGroupPose,
  type ResolvedSensorPose,
  type SensorFovModel,
  type SensorKitConfig,
  type SensorModality,
  type SensorNode,
  type SensorOcclusionDiagnostic,
  type SideSliceGrid,
  type Vec3,
} from './types';
import {
  computeVehicleGeometryBoxes,
  resolveAnchorPositionIso,
  type IsoAabb,
  type VehicleGeometryLayout,
} from './vehicleGeometry';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const SLAB_EPS_M = 0.06;
const DOMAIN_MARGIN_M = 6.0; // 单侧留白 6m → (L+12m) × (W+12m)
const MAX_SCAN_M = 5.0;
const NEAR_BLIND_RADIUS_M = 3.0;
const REDUNDANCY_RADIUS_M = 5.0;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function finiteOr(val: number | undefined | null, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

// ============================================================================
// 1. 刚体旋转与坐标系变换（ISO 8855 Z-Y'-X'' 内旋 & Three.js SO(3) 基变换）
// ============================================================================

/**
 * ISO 8855 内旋 Z-Y'-X''：R_iso = R_z(yaw) * R_y(-pitch) * R_x(roll)
 * pitch < 0 向下俯视，pitch > 0 向上仰视。
 */
export function eulerDegToMat3([yawDeg, pitchDeg, rollDeg]: Vec3): Mat3 {
  const yaw = yawDeg * DEG2RAD;
  const pitch = pitchDeg * DEG2RAD;
  const roll = rollDeg * DEG2RAD;

  const cz = Math.cos(yaw);
  const sz = Math.sin(yaw);
  const cy = Math.cos(-pitch); // cos(pitch)
  const sy = Math.sin(-pitch); // -sin(pitch)
  const cx = Math.cos(roll);
  const sx = Math.sin(roll);

  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

/**
 * 将旋转矩阵反解为 ISO 8855 内旋 Z-Y'-X'' 欧拉角 [yaw, pitch, roll] (°)。
 * R[2][0] = +sin(pitch)；含 |R[2][0]| >= 1 - 1e-6 双极点万向节锁分支。
 */
export function mat3ToEulerDeg(R: Mat3): Vec3 {
  const sinPitch = clamp(R[2][0], -1, 1);
  const pitchRad = Math.asin(sinPitch);

  let yawRad: number;
  let rollRad: number;
  if (Math.abs(sinPitch) < 1 - 1e-6) {
    yawRad = Math.atan2(R[1][0], R[0][0]);
    rollRad = Math.atan2(R[2][1], R[2][2]);
  } else {
    rollRad = 0;
    yawRad = Math.atan2(-R[0][1], R[1][1]);
  }

  return [yawRad * RAD2DEG, pitchRad * RAD2DEG, rollRad * RAD2DEG];
}

export function mat3Mul(A: Mat3, B: Mat3): Mat3 {
  const out: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r][c] = A[r][0] * B[0][c] + A[r][1] * B[1][c] + A[r][2] * B[2][c];
    }
  }
  return out;
}

export function mat3MulVec(R: Mat3, v: Vec3): Vec3 {
  return [
    R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
    R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
    R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2],
  ];
}

export function mat3TransposeMulVec(R: Mat3, v: Vec3): Vec3 {
  return [
    R[0][0] * v[0] + R[1][0] * v[1] + R[2][0] * v[2],
    R[0][1] * v[0] + R[1][1] * v[1] + R[2][1] * v[2],
    R[0][2] * v[0] + R[1][2] * v[1] + R[2][2] * v[2],
  ];
}

/** ISO 8855 [x, y, z] → Three.js [x, z, -y] */
export function isoToThreePosition([x, y, z]: Vec3): Vec3 {
  return [x, z, -y];
}

/** ISO 8855 旋转矩阵 → Three.js 旋转矩阵 R_three = M * R_iso * M^T */
export function isoMat3ToThreeMat3(R: Mat3): Mat3 {
  return [
    [R[0][0], R[0][2], -R[0][1]],
    [R[2][0], R[2][2], -R[2][1]],
    [-R[1][0], -R[1][2], R[1][1]],
  ];
}

// ============================================================================
// 2. 老存档兼容映射与统一激活套件入口
// ============================================================================

/**
 * 老存档缺省 sensorKit 时，确定性映射旧 3 字段为等效单/双激光 SensorKitConfig。
 * 经有限值回退与区间钳位，确保首次编辑物化后必过 Zod v4 校验。
 */
export function deriveLegacySensorKit(params: VehicleParams): SensorKitConfig {
  const overallLength = Math.max(500, finiteOr(params.overallLength, 3600));
  const overallHeight = Math.max(500, finiteOr(params.overallHeight, 2100));
  const setbackMm = clamp(finiteOr(params.lidarSetbackMm, 200), 0, overallLength);
  const topHeightMm = clamp(finiteOr(params.sensorTopHeight, overallHeight), 200, 6000);
  const vfovDownDeg = clamp(finiteOr(params.lidarVfovDownDeg, 25), 1, 89);

  const sensors: SensorNode[] = [
    {
      id: 'legacy_main_lidar',
      code: 'L1',
      name: '车顶主激光雷达（兼容映射）',
      modality: 'lidar',
      fovModel: 'spherical',
      enabled: true,
      mount: {
        kind: 'anchor',
        anchor: 'vehicle_origin',
        offsetMm: [Math.round(overallLength / 2 - setbackMm), 0, Math.round(topHeightMm)],
      },
      orientationDeg: [0, 0, 0],
      hFovDeg: 360,
      vFovUpDeg: 15,
      vFovDownDeg: vfovDownDeg,
      minRangeM: 0.5,
      maxRangeM: 200,
      specNote: '由旧版单激光参数实时派生',
    },
  ];

  if (params.hasFrontBlindLidar === true) {
    sensors.push({
      id: 'legacy_front_blind',
      code: 'L2',
      name: '前向近场补盲激光（兼容映射）',
      modality: 'lidar',
      fovModel: 'spherical',
      enabled: true,
      mount: {
        kind: 'anchor',
        anchor: 'front_bumper',
        offsetMm: [15, 0, 80],
      },
      orientationDeg: [0, -25, 0],
      hFovDeg: 120,
      vFovUpDeg: 35,
      vFovDownDeg: 45,
      minRangeM: 0.1,
      maxRangeM: 30,
      specNote: '由旧版前向补盲开关实时派生',
    });
  }

  return {
    schemaVersion: 1,
    id: 'legacy-derived',
    name: '兼容单/双激光布置',
    summary: '老存档无 sensorKit 时的实时等效映射，首次编辑后自动物化为完整套件',
    mountGroups: [],
    sensors,
  };
}

/** 统一产出当前生效的 SensorKitConfig（SSOT 入口） */
export function resolveActiveSensorKit(params: VehicleParams): SensorKitConfig {
  return params.sensorKit ?? deriveLegacySensorKit(params);
}

// ============================================================================
// 3. 世界位姿解算与载体解绑
// ============================================================================

export interface ResolvedKitPoses {
  geom: VehicleGeometryLayout;
  groups: ResolvedMountGroupPose[];
  groupMap: Map<string, ResolvedMountGroupPose>;
  sensors: ResolvedSensorPose[];
}

export function resolveSensorKitWorldPoses(
  params: VehicleParams,
  kit: SensorKitConfig,
): ResolvedKitPoses {
  const geom = computeVehicleGeometryBoxes(params);
  const groups: ResolvedMountGroupPose[] = [];
  const groupMap = new Map<string, ResolvedMountGroupPose>();

  for (const group of kit.mountGroups) {
    const anchorPos = resolveAnchorPositionIso(group.anchor, geom);
    const positionIsoM: Vec3 = [
      anchorPos[0] + group.offsetMm[0] / 1000,
      anchorPos[1] + group.offsetMm[1] / 1000,
      anchorPos[2] + group.offsetMm[2] / 1000,
    ];
    const orientationDeg: Vec3 = group.orientationDeg ? [...group.orientationDeg] : [0, 0, 0];
    const rotationIso = eulerDegToMat3(orientationDeg);
    const resolved: ResolvedMountGroupPose = {
      group,
      positionIsoM,
      rotationIso,
      orientationDeg,
    };
    groups.push(resolved);
    groupMap.set(group.id, resolved);
  }

  const sensors: ResolvedSensorPose[] = [];
  for (const sensor of kit.sensors) {
    let positionIsoM: Vec3;
    let rotationIso: Mat3;
    let orientationDeg: Vec3;
    let mountGroupId: string | null = null;

    if (sensor.mount.kind === 'group') {
      const parent = groupMap.get(sensor.mount.groupId);
      const localOffsetM: Vec3 = [
        sensor.mount.localOffsetMm[0] / 1000,
        sensor.mount.localOffsetMm[1] / 1000,
        sensor.mount.localOffsetMm[2] / 1000,
      ];
      const sensorLocalRot = eulerDegToMat3(sensor.orientationDeg);
      if (parent) {
        mountGroupId = parent.group.id;
        const rotatedOffset = mat3MulVec(parent.rotationIso, localOffsetM);
        positionIsoM = [
          parent.positionIsoM[0] + rotatedOffset[0],
          parent.positionIsoM[1] + rotatedOffset[1],
          parent.positionIsoM[2] + rotatedOffset[2],
        ];
        rotationIso = mat3Mul(parent.rotationIso, sensorLocalRot);
        orientationDeg = mat3ToEulerDeg(rotationIso);
      } else {
        positionIsoM = localOffsetM;
        rotationIso = sensorLocalRot;
        orientationDeg = [...sensor.orientationDeg];
      }
    } else {
      const anchorPos = resolveAnchorPositionIso(sensor.mount.anchor, geom);
      positionIsoM = [
        anchorPos[0] + sensor.mount.offsetMm[0] / 1000,
        anchorPos[1] + sensor.mount.offsetMm[1] / 1000,
        anchorPos[2] + sensor.mount.offsetMm[2] / 1000,
      ];
      orientationDeg = [...sensor.orientationDeg];
      rotationIso = eulerDegToMat3(orientationDeg);
    }

    sensors.push({
      sensor,
      positionIsoM,
      rotationIso,
      orientationDeg,
      fovModel: resolveEffectiveFovModel(sensor),
      detectsLowStatic: resolveDetectsLowStatic(sensor),
      mountGroupId,
    });
  }

  return { geom, groups, groupMap, sensors };
}

/**
 * 删除载体时选择「解绑保留传感器」：
 * 将挂载在该载体下的传感器转换为 anchor: 'vehicle_origin' 的绝对坐标，并反解复合旋转矩阵为欧拉角。
 */
export function unbindMountGroupSensors(
  params: VehicleParams,
  kit: SensorKitConfig,
  groupId: string,
): SensorKitConfig {
  const poses = resolveSensorKitWorldPoses(params, kit);
  const poseById = new Map(poses.sensors.map(s => [s.sensor.id, s]));

  return {
    ...kit,
    mountGroups: kit.mountGroups.filter(g => g.id !== groupId),
    sensors: kit.sensors.map(sensor => {
      if (sensor.mount.kind !== 'group' || sensor.mount.groupId !== groupId) {
        return sensor;
      }
      const resolved = poseById.get(sensor.id);
      if (!resolved) return sensor;
      return {
        ...sensor,
        mount: {
          kind: 'anchor',
          anchor: 'vehicle_origin',
          offsetMm: [
            Math.round(resolved.positionIsoM[0] * 1000),
            Math.round(resolved.positionIsoM[1] * 1000),
            Math.round(resolved.positionIsoM[2] * 1000),
          ],
        },
        orientationDeg: [
          round1(resolved.orientationDeg[0]),
          round1(resolved.orientationDeg[1]),
          round1(resolved.orientationDeg[2]),
        ],
      };
    }),
  };
}

// ============================================================================
// 4. Slab Ray-AABB / OBB 遮挡求交与三类 FOV 投影判据
// ============================================================================

interface GroupObbOccluder {
  groupId: string;
  originIso: Vec3;
  rotationIso: Mat3;
  localBox: IsoAabb;
}

function slabIntersectsAabb(
  ox: number,
  oy: number,
  oz: number,
  ux: number,
  uy: number,
  uz: number,
  dist: number,
  box: IsoAabb,
): boolean {
  let tEnter = -Infinity;
  let tExit = Infinity;

  // X slab
  if (Math.abs(ux) < 1e-12) {
    if (ox < box.minX || ox > box.maxX) return false;
  } else {
    const inv = 1 / ux;
    let t1 = (box.minX - ox) * inv;
    let t2 = (box.maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return false;
  }

  // Y slab
  if (Math.abs(uy) < 1e-12) {
    if (oy < box.minY || oy > box.maxY) return false;
  } else {
    const inv = 1 / uy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return false;
  }

  // Z slab
  if (Math.abs(uz) < 1e-12) {
    if (oz < box.minZ || oz > box.maxZ) return false;
  } else {
    const inv = 1 / uz;
    let t1 = (box.minZ - oz) * inv;
    let t2 = (box.maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tEnter) tEnter = t1;
    if (t2 < tExit) tExit = t2;
    if (tEnter > tExit) return false;
  }

  return tExit > SLAB_EPS_M && tEnter < dist && tEnter <= tExit;
}

function slabIntersectsObb(
  ox: number,
  oy: number,
  oz: number,
  ux: number,
  uy: number,
  uz: number,
  dist: number,
  obb: GroupObbOccluder,
): boolean {
  const dx = ox - obb.originIso[0];
  const dy = oy - obb.originIso[1];
  const dz = oz - obb.originIso[2];
  const R = obb.rotationIso;
  const lox = R[0][0] * dx + R[1][0] * dy + R[2][0] * dz;
  const loy = R[0][1] * dx + R[1][1] * dy + R[2][1] * dz;
  const loz = R[0][2] * dx + R[1][2] * dy + R[2][2] * dz;
  const lux = R[0][0] * ux + R[1][0] * uy + R[2][0] * uz;
  const luy = R[0][1] * ux + R[1][1] * uy + R[2][1] * uz;
  const luz = R[0][2] * ux + R[1][2] * uy + R[2][2] * uz;
  return slabIntersectsAabb(lox, loy, loz, lux, luy, luz, dist, obb.localBox);
}

interface PreparedSensor {
  pose: ResolvedSensorPose;
  ox: number;
  oy: number;
  oz: number;
  R: Mat3;
  minRangeSq: number;
  maxRangeSq: number;
  minRangeM: number;
  fovModel: SensorFovModel;
  hHalfRad: number;
  vUpRad: number;
  vDownRad: number;
  tanHHalf: number;
  tanVUp: number;
  tanVDown: number;
  modalityBit: number;
  mountGroupId: string | null;
}

function prepareSensor(pose: ResolvedSensorPose): PreparedSensor {
  const s = pose.sensor;
  const fovModel = pose.fovModel;
  const hDeg =
    fovModel === 'rectilinear' ? Math.min(s.hFovDeg, RECTILINEAR_MAX_HFOV_DEG) : s.hFovDeg;
  const vUpDeg =
    fovModel === 'rectilinear' ? Math.min(s.vFovUpDeg, RECTILINEAR_MAX_VFOV_HALF_DEG) : s.vFovUpDeg;
  const vDownDeg =
    fovModel === 'rectilinear'
      ? Math.min(s.vFovDownDeg, RECTILINEAR_MAX_VFOV_HALF_DEG)
      : s.vFovDownDeg;

  const hHalfRad = (hDeg * 0.5) * DEG2RAD;
  const vUpRad = vUpDeg * DEG2RAD;
  const vDownRad = vDownDeg * DEG2RAD;

  const modalityBit =
    s.modality === 'lidar'
      ? MODALITY_BIT_LIDAR
      : s.modality === 'camera'
        ? MODALITY_BIT_CAMERA
        : MODALITY_BIT_RADAR;

  return {
    pose,
    ox: pose.positionIsoM[0],
    oy: pose.positionIsoM[1],
    oz: pose.positionIsoM[2],
    R: pose.rotationIso,
    minRangeSq: s.minRangeM * s.minRangeM,
    maxRangeSq: s.maxRangeM * s.maxRangeM,
    minRangeM: s.minRangeM,
    fovModel,
    hHalfRad,
    vUpRad,
    vDownRad,
    tanHHalf: fovModel === 'rectilinear' ? Math.tan(hHalfRad) : 0,
    tanVUp: fovModel === 'rectilinear' ? Math.tan(vUpRad) : 0,
    tanVDown: fovModel === 'rectilinear' ? Math.tan(vDownRad) : 0,
    modalityBit,
    mountGroupId: pose.mountGroupId,
  };
}

/**
 * 判断目标点 (px, py, pz) 是否落入传感器 FOV（未计遮挡），返回距传感器距离 r 或 -1。
 */
export function testPointInSensorFov(
  ps: PreparedSensor,
  px: number,
  py: number,
  pz: number,
): number {
  const dx = px - ps.ox;
  const dy = py - ps.oy;
  const dz = pz - ps.oz;
  const rSq = dx * dx + dy * dy + dz * dz;
  if (rSq < ps.minRangeSq || rSq > ps.maxRangeSq) return -1;

  const r = Math.sqrt(rSq);
  // R5-02 零距离退化守卫，防止 0 / 0 = NaN 污染鱼眼/球面投影
  if (r < 1e-9) return ps.minRangeM === 0 ? 0 : -1;

  const R = ps.R;
  const lx = R[0][0] * dx + R[1][0] * dy + R[2][0] * dz;
  const ly = R[0][1] * dx + R[1][1] * dy + R[2][1] * dz;
  const lz = R[0][2] * dx + R[1][2] * dy + R[2][2] * dz;

  if (ps.fovModel === 'spherical') {
    if (ps.hHalfRad < Math.PI - 1e-6) {
      const az = Math.atan2(ly, lx);
      if (Math.abs(az) > ps.hHalfRad) return -1;
    }
    const horiz = Math.hypot(lx, ly);
    const el = Math.atan2(lz, horiz);
    if (el < -ps.vDownRad || el > ps.vUpRad) return -1;
    return r;
  }

  if (ps.fovModel === 'rectilinear') {
    if (lx <= 1e-9) return -1;
    if (Math.abs(ly / lx) > ps.tanHHalf) return -1;
    const zSlope = lz / lx;
    if (zSlope < -ps.tanVDown || zSlope > ps.tanVUp) return -1;
    return r;
  }

  // fisheye：等距投影离轴角 + 无条件垂向 phi_v 校验
  const theta = Math.acos(clamp(lx / r, -1, 1));
  if (theta > ps.hHalfRad) return -1;
  const radialSq = ly * ly + lz * lz;
  if (radialSq > 1e-9) {
    const phiV = theta * (lz / Math.sqrt(radialSq));
    if (phiV < -ps.vDownRad || phiV > ps.vUpRad) return -1;
  }
  return r;
}

function buildGroupObbOccluders(groups: ResolvedMountGroupPose[]): GroupObbOccluder[] {
  const list: GroupObbOccluder[] = [];
  for (const g of groups) {
    if (g.group.shape === 'none' || !g.group.sizeMm) continue;
    const sx = g.group.sizeMm[0] / 1000;
    const sy = g.group.sizeMm[1] / 1000;
    const sz = g.group.sizeMm[2] / 1000;
    if (sx <= 0 || sy <= 0 || sz <= 0) continue;
    list.push({
      groupId: g.group.id,
      originIso: g.positionIsoM,
      rotationIso: g.rotationIso,
      localBox: {
        id: `group_${g.group.id}`,
        minX: -sx / 2,
        maxX: sx / 2,
        minY: -sy / 2,
        maxY: sy / 2,
        minZ: 0,
        maxZ: sz,
      },
    });
  }
  return list;
}

function isRayOccluded(
  ps: PreparedSensor,
  px: number,
  py: number,
  pz: number,
  dist: number,
  vehicleBoxes: IsoAabb[],
  groupObbs: GroupObbOccluder[],
): boolean {
  if (dist <= SLAB_EPS_M) return false;
  const invD = 1 / dist;
  const ux = (px - ps.ox) * invD;
  const uy = (py - ps.oy) * invD;
  const uz = (pz - ps.oz) * invD;

  for (let i = 0; i < vehicleBoxes.length; i++) {
    if (slabIntersectsAabb(ps.ox, ps.oy, ps.oz, ux, uy, uz, dist, vehicleBoxes[i])) {
      return true;
    }
  }
  for (let i = 0; i < groupObbs.length; i++) {
    const obb = groupObbs[i];
    if (ps.mountGroupId && obb.groupId === ps.mountGroupId) continue;
    if (slabIntersectsObb(ps.ox, ps.oy, ps.oz, ux, uy, uz, dist, obb)) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// 5. 水平盲区切片、纵剖面切片与量化 KPI 汇总
// ============================================================================

export interface EvaluateBlindSpotOptions {
  evalHeightM?: number;
  modalityFilter?: 'all' | SensorModality;
  includeRadarLowStatic?: boolean;
  stepM?: number;
  computeSummary?: boolean;
  computeDiagnostics?: boolean;
}

export interface EvaluateBlindSpotResult {
  grid: BlindSpotGrid;
  summary: BlindSpotSummary;
  poses: ResolvedKitPoses;
}

function filterSensorsForSlice(
  sensors: ResolvedSensorPose[],
  evalHeightM: number,
  modalityFilter: 'all' | SensorModality,
  includeRadarLowStatic: boolean,
): PreparedSensor[] {
  const list: PreparedSensor[] = [];
  for (const pose of sensors) {
    if (!pose.sensor.enabled) continue;
    if (modalityFilter !== 'all') {
      if (pose.sensor.modality !== modalityFilter) continue;
    } else if (evalHeightM <= 0.55 && !includeRadarLowStatic && !pose.detectsLowStatic) {
      continue;
    }
    list.push(prepareSensor(pose));
  }
  return list;
}

/**
 * 扫描单条外法向/径向射线：
 * - 首格 (d = stepM) 已被覆盖 → 直接返回 0；
 * - 盲区段内最多容忍连续 1 格覆盖且其后紧邻盲区格；
 * - 返回最后一个盲区格的外缘距离（不计尾部覆盖格）。
 */
function scanBlindDistanceAlongRay(
  grid: BlindSpotGrid,
  startX: number,
  startY: number,
  dirX: number,
  dirY: number,
): number {
  const step = grid.stepM;
  const maxSteps = Math.floor(MAX_SCAN_M / step);
  let lastBlindDist = 0;
  let pendingCovered = 0;
  let seenFirstOutside = false;

  for (let k = 1; k <= maxSteps; k++) {
    const d = k * step;
    const x = startX + dirX * d;
    const y = startY + dirY * d;
    const col = Math.floor((x - grid.originX) / step);
    const row = Math.floor((y - grid.originY) / step);
    if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) break;
    const val = grid.counts[row * grid.cols + col];
    if (val === -1) continue;

    if (!seenFirstOutside) {
      seenFirstOutside = true;
      if (val >= 1) return 0;
    }

    if (val === 0) {
      lastBlindDist = d;
      pendingCovered = 0;
    } else {
      pendingCovered += 1;
      if (pendingCovered > 1) break;
    }
  }

  return round2(lastBlindDist);
}

function popcount3(mask: number): number {
  return (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1);
}

function computeOcclusionDiagnostics(
  grid: BlindSpotGrid,
  geom: VehicleGeometryLayout,
  allEnabledSensors: PreparedSensor[],
  groupObbs: GroupObbOccluder[],
): SensorOcclusionDiagnostic[] {
  const halfL = geom.L / 2;
  const halfW = geom.W / 2;
  const z = 0; // 规范基准态固定 evalHeightM = 0
  const results: SensorOcclusionDiagnostic[] = [];

  for (const ps of allEnabledSensors) {
    let theoreticalCells = 0;
    let occludedCells = 0;

    for (let r = 0; r < grid.rows; r++) {
      const py = grid.originY + (r + 0.5) * grid.stepM;
      const dyEdge = Math.max(0, Math.abs(py) - halfW);
      if (dyEdge > REDUNDANCY_RADIUS_M) continue;

      for (let c = 0; c < grid.cols; c++) {
        const px = grid.originX + (c + 0.5) * grid.stepM;
        if (Math.abs(px) <= halfL && Math.abs(py) <= halfW) continue;
        const dxEdge = Math.max(0, Math.abs(px) - halfL);
        if (dxEdge * dxEdge + dyEdge * dyEdge > REDUNDANCY_RADIUS_M * REDUNDANCY_RADIUS_M) continue;

        const dist = testPointInSensorFov(ps, px, py, z);
        if (dist < 0) continue;

        theoreticalCells += 1;
        if (isRayOccluded(ps, px, py, z, dist, geom.allOccluderBoxes, groupObbs)) {
          occludedCells += 1;
        }
      }
    }

    const skippedLowSample = theoreticalCells < 20;
    const occludedRatio = theoreticalCells > 0 ? occludedCells / theoreticalCells : 0;
    results.push({
      sensorId: ps.pose.sensor.id,
      code: ps.pose.sensor.code,
      name: ps.pose.sensor.name,
      theoreticalCells,
      occludedCells,
      occludedRatio: round2(occludedRatio),
      skippedLowSample,
    });
  }

  return results;
}

export function evaluateBlindSpot(
  params: VehicleParams,
  kit: SensorKitConfig,
  options: EvaluateBlindSpotOptions = {},
): EvaluateBlindSpotResult {
  const evalHeightM = options.evalHeightM ?? 0;
  const modalityFilter = options.modalityFilter ?? 'all';
  const includeRadarLowStatic = options.includeRadarLowStatic ?? false;
  const stepM = options.stepM ?? 0.15;

  const poses = resolveSensorKitWorldPoses(params, kit);
  const { geom } = poses;
  const halfL = geom.L / 2;
  const halfW = geom.W / 2;

  const spanX = geom.L + DOMAIN_MARGIN_M * 2;
  const spanY = geom.W + DOMAIN_MARGIN_M * 2;
  const cols = Math.ceil(spanX / stepM);
  const rows = Math.ceil(spanY / stepM);
  const originX = -(cols * stepM) / 2;
  const originY = -(rows * stepM) / 2;

  const counts = new Int8Array(cols * rows);
  const modalityMasks = new Uint8Array(cols * rows);

  const activeSensors = filterSensorsForSlice(
    poses.sensors,
    evalHeightM,
    modalityFilter,
    includeRadarLowStatic,
  );
  const groupObbs = buildGroupObbOccluders(poses.groups);
  const vehicleBoxes = geom.allOccluderBoxes;

  let nearTotalCells = 0;
  let nearBlindCells = 0;
  let redTotalCells = 0;
  let redMultiCells = 0;
  let redHeteroCells = 0;

  for (let r = 0; r < rows; r++) {
    const py = originY + (r + 0.5) * stepM;
    const absY = Math.abs(py);
    const dyEdge = Math.max(0, absY - halfW);

    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const px = originX + (c + 0.5) * stepM;
      const absX = Math.abs(px);

      if (absX <= halfL && absY <= halfW) {
        counts[idx] = -1;
        continue;
      }

      let hitCount = 0;
      let mask = 0;
      for (let i = 0; i < activeSensors.length; i++) {
        const ps = activeSensors[i];
        const dist = testPointInSensorFov(ps, px, py, evalHeightM);
        if (dist < 0) continue;
        if (isRayOccluded(ps, px, py, evalHeightM, dist, vehicleBoxes, groupObbs)) continue;
        hitCount += 1;
        mask |= ps.modalityBit;
      }

      counts[idx] = hitCount > 127 ? 127 : hitCount;
      modalityMasks[idx] = mask;

      const dxEdge = Math.max(0, absX - halfL);
      const dEdgeSq = dxEdge * dxEdge + dyEdge * dyEdge;
      if (dEdgeSq <= NEAR_BLIND_RADIUS_M * NEAR_BLIND_RADIUS_M) {
        nearTotalCells += 1;
        if (hitCount === 0) nearBlindCells += 1;
      }
      if (dEdgeSq <= REDUNDANCY_RADIUS_M * REDUNDANCY_RADIUS_M) {
        redTotalCells += 1;
        if (hitCount >= 2) redMultiCells += 1;
        if (popcount3(mask) >= 2) redHeteroCells += 1;
      }
    }
  }

  const grid: BlindSpotGrid = {
    evalHeightM,
    originX,
    originY,
    stepM,
    cols,
    rows,
    counts,
    modalityMasks,
  };

  // 四向直边法向最大贴身盲区（严格在车体投影宽度内）
  let frontMaxBlindM = 0;
  let rearMaxBlindM = 0;
  const ySteps = Math.max(1, Math.floor(geom.W / stepM));
  for (let i = 0; i <= ySteps; i++) {
    const y = -halfW + (i / ySteps) * geom.W;
    const f = scanBlindDistanceAlongRay(grid, halfL, y, 1, 0);
    if (f > frontMaxBlindM) frontMaxBlindM = f;
    const b = scanBlindDistanceAlongRay(grid, -halfL, y, -1, 0);
    if (b > rearMaxBlindM) rearMaxBlindM = b;
  }

  let leftMaxBlindM = 0;
  let rightMaxBlindM = 0;
  const xSteps = Math.max(1, Math.floor(geom.L / stepM));
  for (let i = 0; i <= xSteps; i++) {
    const x = -halfL + (i / xSteps) * geom.L;
    const l = scanBlindDistanceAlongRay(grid, x, halfW, 0, 1);
    if (l > leftMaxBlindM) leftMaxBlindM = l;
    const rDist = scanBlindDistanceAlongRay(grid, x, -halfW, 0, -1);
    if (rDist > rightMaxBlindM) rightMaxBlindM = rDist;
  }

  // 四角径向最大贴身盲区（4 角点各自 ±45° 扇区，步长 5°）
  let cornerMaxBlindM = 0;
  const corners: Array<[number, number, number]> = [
    [halfL, halfW, 45],
    [halfL, -halfW, -45],
    [-halfL, halfW, 135],
    [-halfL, -halfW, -135],
  ];
  for (const [cx, cy, centerDeg] of corners) {
    for (let offset = -45; offset <= 45; offset += 5) {
      const rad = (centerDeg + offset) * DEG2RAD;
      const dist = scanBlindDistanceAlongRay(grid, cx, cy, Math.cos(rad), Math.sin(rad));
      if (dist > cornerMaxBlindM) cornerMaxBlindM = dist;
    }
  }

  const cellArea = stepM * stepM;
  const nearBlindAreaM2 = round2(nearBlindCells * cellArea);
  const nearCoveragePct =
    nearTotalCells > 0 ? round1(((nearTotalCells - nearBlindCells) / nearTotalCells) * 100) : 100;
  const redundancy5mPct = redTotalCells > 0 ? round1((redMultiCells / redTotalCells) * 100) : 0;
  const heteroRedundancy5mPct =
    redTotalCells > 0 ? round1((redHeteroCells / redTotalCells) * 100) : 0;

  let occlusionDiagnostics: SensorOcclusionDiagnostic[] = [];
  if (options.computeDiagnostics !== false) {
    // 独立评估全部 enabled === true 传感器（不受 includeRadarLowStatic 开关过滤）
    const allEnabled = poses.sensors.filter(p => p.sensor.enabled).map(prepareSensor);
    occlusionDiagnostics = computeOcclusionDiagnostics(grid, geom, allEnabled, groupObbs);
  }

  const summary: BlindSpotSummary = {
    evalHeightM,
    modalityFilter,
    frontMaxBlindM,
    rearMaxBlindM,
    leftMaxBlindM,
    rightMaxBlindM,
    cornerMaxBlindM,
    nearBlindAreaM2,
    nearCoveragePct,
    redundancy5mPct,
    heteroRedundancy5mPct,
    occlusionDiagnostics,
  };

  return { grid, summary, poses };
}

/**
 * 纵剖面切片（y = 0，供 2D SideView.tsx 同源叠加）。
 */
export function evaluateSideSlice(
  params: VehicleParams,
  kit: SensorKitConfig,
  options: Pick<EvaluateBlindSpotOptions, 'modalityFilter' | 'includeRadarLowStatic' | 'stepM'> = {},
): SideSliceGrid {
  const modalityFilter = options.modalityFilter ?? 'all';
  const includeRadarLowStatic = options.includeRadarLowStatic ?? false;
  const stepM = options.stepM ?? 0.15;
  const yPlaneM = 0;

  const poses = resolveSensorKitWorldPoses(params, kit);
  const { geom } = poses;
  const minX = -geom.L / 2 - DOMAIN_MARGIN_M;
  const maxX = geom.L / 2 + DOMAIN_MARGIN_M;
  const maxZ = geom.H + 1.5;

  const cols = Math.ceil((maxX - minX) / stepM);
  const rows = Math.ceil(maxZ / stepM);
  const counts = new Int8Array(cols * rows);

  // 纵剖面按各点自身高度决定是否包含非低矮静态传感器（雷达）
  const enabledSensors = poses.sensors
    .filter(p => p.sensor.enabled && (modalityFilter === 'all' || p.sensor.modality === modalityFilter))
    .map(prepareSensor);
  const groupObbs = buildGroupObbOccluders(poses.groups);
  const vehicleBoxes = geom.allOccluderBoxes;

  for (let r = 0; r < rows; r++) {
    const pz = (r + 0.5) * stepM;
    const isLowHeight = pz <= 0.55;
    for (let c = 0; c < cols; c++) {
      const px = minX + (c + 0.5) * stepM;
      const idx = r * cols + c;

      // 判定点是否位于车体中心面遮挡盒内部
      let inside = false;
      for (let b = 0; b < vehicleBoxes.length; b++) {
        const box = vehicleBoxes[b];
        if (
          px >= box.minX &&
          px <= box.maxX &&
          yPlaneM >= box.minY &&
          yPlaneM <= box.maxY &&
          pz >= box.minZ &&
          pz <= box.maxZ
        ) {
          inside = true;
          break;
        }
      }
      if (inside) {
        counts[idx] = -1;
        continue;
      }

      let hitCount = 0;
      for (let i = 0; i < enabledSensors.length; i++) {
        const ps = enabledSensors[i];
        if (
          modalityFilter === 'all' &&
          isLowHeight &&
          !includeRadarLowStatic &&
          !ps.pose.detectsLowStatic
        ) {
          continue;
        }
        const dist = testPointInSensorFov(ps, px, yPlaneM, pz);
        if (dist < 0) continue;
        if (isRayOccluded(ps, px, yPlaneM, pz, dist, vehicleBoxes, groupObbs)) continue;
        hitCount += 1;
      }
      counts[idx] = hitCount > 127 ? 127 : hitCount;
    }
  }

  return {
    yPlaneM,
    originX: minX,
    originZ: 0,
    stepM,
    cols,
    rows,
    counts,
  };
}

/**
 * 规范基准态前向最大贴身盲区（纯 TS 共享入口，供 VehicleDesigner.tsx、MCP 与单测同源复用）。
 * 固定 evalHeightM = 0, modalityFilter = 'all', includeRadarLowStatic = false, stepM = 0.15。
 */
export function evaluateCanonicalFrontBlindSpotM(params: VehicleParams): number {
  const kit = resolveActiveSensorKit(params);
  const { summary } = evaluateBlindSpot(params, kit, {
    evalHeightM: 0,
    modalityFilter: 'all',
    includeRadarLowStatic: false,
    stepM: 0.15,
    computeDiagnostics: false,
  });
  return summary.frontMaxBlindM;
}
