// 厂商无关的通用多传感器布置与 3D 盲区仿真核心类型（ISO 8855 坐标系）。
// 严格遵守 erasableSyntaxOnly（不使用 TS enum）与 verbatimModuleSyntax。

export type Vec3 = [number, number, number];

/** 3×3 行优先旋转矩阵 [row][col] */
export type Mat3 = [Vec3, Vec3, Vec3];

export type SensorModality = 'lidar' | 'camera' | 'radar';

export type SensorFovModel = 'spherical' | 'rectilinear' | 'fisheye';

export type SensorMountAnchor =
  | 'roof_front'
  | 'roof_center'
  | 'roof_rear'
  | 'front_bumper'
  | 'rear_bumper'
  | 'side_left_top'
  | 'side_right_top'
  | 'vehicle_origin';

export type SensorMountGroupShape = 'roof_pod_bar' | 'roof_dome' | 'bracket' | 'none';

export interface SensorMountGroup {
  id: string;
  name: string;
  shape: SensorMountGroupShape;
  anchor: SensorMountAnchor;
  offsetMm: Vec3;
  /** 实体外壳 [长L, 宽W, 高H] mm；shape !== 'none' 时必填且各维 > 0；shape === 'none' 时可选且跳过实体渲染与遮挡 */
  sizeMm?: Vec3;
  /** 载体整体姿态 [yaw, pitch, roll] (°)，默认 [0, 0, 0] */
  orientationDeg?: Vec3;
}

export type SensorMountBinding =
  | { kind: 'group'; groupId: string; localOffsetMm: Vec3 }
  | { kind: 'anchor'; anchor: SensorMountAnchor; offsetMm: Vec3 };

export interface SensorNode {
  id: string;
  code: string;
  name: string;
  modality: SensorModality;
  /** 缺省推导规则：lidar/radar -> 'spherical'；camera 且 (hFovDeg > 165 || vFovUpDeg > 80 || vFovDownDeg > 80) -> 'fisheye'；其余 camera -> 'rectilinear' */
  fovModel?: SensorFovModel;
  /** 缺省推导规则：lidar/camera -> true，radar -> false */
  detectsLowStatic?: boolean;
  enabled: boolean;
  mount: SensorMountBinding;
  /** 内旋 Z-Y'-X'' [yaw, pitch, roll] (°)，pitch < 0 向下俯视 */
  orientationDeg: Vec3;
  hFovDeg: number;
  vFovUpDeg: number;
  vFovDownDeg: number;
  minRangeM: number;
  maxRangeM: number;
  specNote?: string;
}

export interface SensorKitConfig {
  schemaVersion: 1;
  id: string;
  name: string;
  vendorTag?: string;
  summary?: string;
  mountGroups: SensorMountGroup[];
  sensors: SensorNode[];
}

export interface BlindSpotGrid {
  evalHeightM: number;
  originX: number;
  originY: number;
  stepM: number;
  cols: number;
  rows: number;
  /** 长度 cols*rows：-1 = insideVehicle，0 = 盲区，>=1 = 覆盖传感器数 */
  counts: Int8Array;
  /** 长度 cols*rows：异构模态位掩码（bit0=lidar, bit1=camera, bit2=radar） */
  modalityMasks: Uint8Array;
}

export interface SideSliceGrid {
  yPlaneM: number;
  originX: number;
  originZ: number;
  stepM: number;
  cols: number;
  rows: number;
  /** 长度 cols*rows：-1 = insideVehicle，0 = 盲区，>=1 = 覆盖数 */
  counts: Int8Array;
}

export interface SensorOcclusionDiagnostic {
  sensorId: string;
  code: string;
  name: string;
  theoreticalCells: number;
  occludedCells: number;
  occludedRatio: number;
  skippedLowSample: boolean;
}

export interface BlindSpotSummary {
  evalHeightM: number;
  modalityFilter: 'all' | SensorModality;
  frontMaxBlindM: number;
  rearMaxBlindM: number;
  leftMaxBlindM: number;
  rightMaxBlindM: number;
  cornerMaxBlindM: number;
  nearBlindAreaM2: number;
  nearCoveragePct: number;
  redundancy5mPct: number;
  heteroRedundancy5mPct: number;
  occlusionDiagnostics: SensorOcclusionDiagnostic[];
}

export type FrustumDisplayMode = 'selected' | 'modality' | 'off';
export type CompareSliceMode = 'active_only' | 'clipped_side_by_side';

export interface SensorHudState {
  evalHeightM: 0 | 0.5 | 1.2;
  modalityFilter: 'all' | SensorModality;
  includeRadarLowStatic: boolean;
  frustumMode: FrustumDisplayMode;
  selectedSensorId: string | null;
  compareSliceMode: CompareSliceMode;
}

export interface ResolvedMountGroupPose {
  group: SensorMountGroup;
  positionIsoM: Vec3;
  rotationIso: Mat3;
  orientationDeg: Vec3;
}

export interface ResolvedSensorPose {
  sensor: SensorNode;
  positionIsoM: Vec3;
  rotationIso: Mat3;
  orientationDeg: Vec3;
  fovModel: SensorFovModel;
  detectsLowStatic: boolean;
  mountGroupId: string | null;
}

export const MODALITY_BIT_LIDAR = 1;
export const MODALITY_BIT_CAMERA = 2;
export const MODALITY_BIT_RADAR = 4;

export const SENSOR_MOUNT_ANCHOR_LABELS: Record<SensorMountAnchor, string> = {
  roof_front: '前舱顶前额',
  roof_center: '货厢顶中央',
  roof_rear: '货厢顶后沿',
  front_bumper: '前保险杠',
  rear_bumper: '后保险杠',
  side_left_top: '车顶左侧上沿',
  side_right_top: '车顶右侧上沿',
  vehicle_origin: '整车原点绝对',
};

export const SENSOR_MODALITY_LABELS: Record<SensorModality, string> = {
  lidar: '激光雷达',
  camera: '视觉相机',
  radar: '毫米波雷达',
};

export const SENSOR_FOV_MODEL_LABELS: Record<SensorFovModel, string> = {
  spherical: '球面极角',
  rectilinear: '针孔矩形',
  fisheye: '鱼眼等距',
};

export const SENSOR_MOUNT_GROUP_SHAPE_LABELS: Record<SensorMountGroupShape, string> = {
  roof_pod_bar: '车顶横贯一体舱',
  roof_dome: '车顶圆形吊舱',
  bracket: '外挂支架盒',
  none: '无实体分组',
};
