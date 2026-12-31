// 货箱设计（CargoBoxLab）纯数据契约（零 Three.js / React 依赖）
// 坐标系：标准右手系，原点在货厢内前壁、左内壁、地板上表面交点
// +X 向车尾，+Y 向车辆右侧，+Z 竖直向上；单位 mm / ° / m² / m³。

import type { Aabb3, ConvexPolyhedronBase, Vec3Tuple } from '../geometry3d/types';

export const CARGO_BOX_SCHEMA_VERSION = 1 as const;

export type AxisKey = 'x' | 'y' | 'z';
export type WallFace = 'left' | 'right' | 'rear' | 'front' | 'roof';
export type DriveMode = 'inner' | 'outer' | 'measured';
export type ModelingBasis = 'inner' | 'outer';

export interface WallThicknesses {
  front: number;
  rear: number;
  left: number;
  right: number;
  floor: number;
  roof: number;
}

export interface AxisTriple {
  length: number;
  width: number;
  height: number;
}

export interface BoxDimensions {
  driveMode: DriveMode;
  innerInput: AxisTriple;
  outerInput: AxisTriple;
  measuredInner: AxisTriple;
  measuredOuter: AxisTriple;
  /** 按 X/Y/Z 三轴独立保存实测冲突时的建模基准 */
  modelingBasis: Record<AxisKey, ModelingBasis>;
  thickness: WallThicknesses;
  /** 地面至内地板上表面的高度（mm） */
  floorHeightMm: number;
  /** 分仓隔断的 X 位置列表（相对内前壁，mm）；为空表示单仓 */
  compartments?: CompartmentSpec[];
}

export interface CompartmentSpec {
  id: string;
  label: string;
  /** 起止 X 坐标（mm，相对内前壁） */
  xStartMm: number;
  xEndMm: number;
}

export interface ResolvedBoxGeometry {
  inner: AxisTriple;
  outer: AxisTriple;
  thickness: WallThicknesses;
  floorHeightMm: number;
  /** 实测外 - 实测内 - 两侧板厚 */
  residuals: { x: number; y: number; z: number };
  /** 是否存在非零残差 */
  hasResidual: boolean;
  /** 物理矛盾（外 < 内 或 外 < 内 + 单侧板厚）阻止建模 */
  physicalErrors: string[];
  /** 哪几轴选用了 outer 建模且与实测内值不一致 */
  outerBasisNotices: Array<{
    axis: AxisKey;
    label: string;
    measuredInnerMm: number;
    modeledInnerMm: number;
  }>;
  /** 建模空间 AABB（以原点在内前左下角） */
  innerAabb: Aabb3;
  outerAabb: Aabb3;
}

// ============================================================
// 门洞与门扇（分离编辑）
// ============================================================

export type DoorType =
  | 'swing_single'
  | 'swing_double'
  | 'sliding'
  | 'roller'
  | 'flip_up'
  | 'drop_down'
  | 'gullwing';

export type HorizontalAnchor = 'front' | 'rear' | 'left' | 'right' | 'center' | 'outer_front' | 'outer_rear' | 'outer_left' | 'outer_right';
export type VerticalAnchor = 'floor' | 'roof' | 'center' | 'outer_bottom' | 'outer_top';
export type HingeSide = 'front' | 'rear' | 'left' | 'right' | 'top' | 'bottom';
export type OpenDirection = 'outward' | 'inward';
export type RollerHousingType = 'internal_top' | 'external_top';
export type UnfoldRef = 'inner' | 'outer';

export interface DoorFrameSpec {
  leftMm: number;
  rightMm: number;
  topMm: number;
  bottomMm: number;
  /** 门沿/门槛相对货台（内地板上表面）的高度（mm）；负值=门沿下沉（不扣门洞净高），0=齐平，正值=上凸门槛（扣减净高，与下框重叠只扣一次） */
  sillHeightMm: number;
  /** 门框向内腔凸出深度（mm） */
  innerProtrusionMm: number;
}

export interface DoorLeafSpec {
  id: string;
  label: string;
  /** 占开口净宽（或净高）的比例 0~1，与 widthMm 二选一（优先 widthMm） */
  widthRatio?: number;
  widthMm?: number;
  /** 门扇厚度（mm） */
  thicknessMm: number;
  /** 铰链侧 */
  hingeSide: HingeSide;
  /** 铰链轴相对外表面的偏移（mm，正值向外偏，负值向内偏） */
  hingeOffsetMm: number;
  openDirection: OpenDirection;
  /** 允许最大开启角度（°）或最大平移/提升行程（mm） */
  maxOpenAngleDeg: number;
  maxTravelMm: number;
  /** 飞翼顶板参与翻转宽度（mm，仅 gullwing） */
  roofParticipationMm?: number;
  /** 飞翼铰链默认位于外顶面边缘 */
  gullwingHingeAtOuterRoof?: boolean;
  /** 侧滑方向：+1 向面坐标正方向（尾/右），-1 向负方向 */
  slideDirection?: 1 | -1;
  /** 卷帘卷筒箱尺寸与位置 */
  rollerHousing?: {
    type: RollerHousingType;
    depthMm: number;
    heightMm: number;
  };
  /** 当前开度（0~1 百分比） */
  openRatio: number;
}

export interface DoorOpening {
  id: string;
  code: string;
  label: string;
  face: WallFace;
  doorType: DoorType;
  /** 沿所在面水平方向定位基准 */
  hAnchor: HorizontalAnchor;
  hOffsetMm: number;
  /** 竖直方向定位基准 */
  vAnchor: VerticalAnchor;
  vOffsetMm: number;
  /** 结构开口宽、高（mm） */
  structWidthMm: number;
  structHeightMm: number;
  frame: DoorFrameSpec;
  /** 分扇（对开为 2 扇，单开/飞翼/卷帘/侧滑/掀翻通常 1 扇，上掀+下翻也可共用一洞 2 扇） */
  leaves: DoorLeafSpec[];
  /** 分组 ID（如「右侧双小飞翼」联动） */
  groupId?: string;
  /** 展开图折线参考基准 */
  unfoldRef?: UnfoldRef;
  /** 经验边距（mm） */
  minEdgeMarginMm?: number;
  hidden?: boolean;
}

// ============================================================
// 内部构件（全类型）
// ============================================================

export type MemberKind =
  | 'cargo_rail'
  | 'bumper_strip'
  | 'rib'
  | 'pillar'
  | 'wheel_arch'
  | 'front_bump'
  | 'roof_beam'
  | 'evaporator'
  | 'frame_protrusion'
  | 'raised_floor'
  | 'partition'
  | 'custom_box'
  | 'sloped_prism';

export type MemberEndBinding = 'fixed' | 'full_length' | 'flush_front' | 'flush_rear';
export type MemberSide = 'left' | 'right' | 'both' | 'center' | 'free';

export interface InternalMember {
  id: string;
  label: string;
  kind: MemberKind;
  side: MemberSide;
  /** 起止 X 坐标绑定模式（支持通长随动） */
  xBinding: MemberEndBinding;
  xStartMm: number;
  xEndMm: number;
  /** 当 side='free' | 'center' 时直接使用的 Y 范围 */
  yStartMm: number;
  yEndMm: number;
  /** 从侧壁向内凸出深度（mm，side 为 left/right/both 时使用） */
  depthMm: number;
  /** 下沿距内地板高度（mm） */
  zBottomMm: number;
  /** 自身高度（mm） */
  heightMm: number;
  /** 重复数量（如多排管货槽） */
  count?: number;
  /** 相邻排上下净间距（mm） */
  verticalGapMm?: number;
  /** 是否为异形（斜面/圆角保守近似） */
  isIrregular?: boolean;
  /** 异形保守近似斜角切口描述 */
  slopeCutMm?: number;
  /** 图层隐藏不改变测量结果 */
  hidden?: boolean;
  /** 关联来源 ID（如内置卷帘卷筒自动派生时标记） */
  derivedFromDoorId?: string;
}

// ============================================================
// 作业环境参照物与边界障碍
// ============================================================

export type EnvItemKind = 'person' | 'pallet' | 'cage' | 'carton' | 'shelf' | 'box' | 'wall' | 'neighbor_vehicle' | 'dock_edge' | 'ceiling_limit';

export interface EnvObject {
  id: string;
  label: string;
  kind: EnvItemKind;
  /** 中心或起始点（货箱坐标系 mm，Z=0 为内地板，地面为 -floorHeightMm） */
  xMm: number;
  yMm: number;
  zMm: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  /** 是否为外部边界障碍（参与中途碰撞） */
  isObstacle: boolean;
  hidden?: boolean;
}

// ============================================================
// 整车预览（L 型底盘）
// ============================================================

export interface StandardEnvelope {
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  sourceLabel?: string;
}

export interface ChassisDimensions {
  /** 前模块长度（车头前端 → 厢前间隙起点，mm） */
  frontModuleLengthMm: number;
  /** 前模块高度（相对地面，mm） */
  frontModuleHeightMm: number;
  /** 前模块宽度（mm） */
  frontModuleWidthMm: number;
  /** 货箱外前面与前模块后缘的间隙（mm） */
  cargoGapMm: number;
  /** 水平承载平台离地高度（mm） */
  platformHeightMm: number;
  /** 承载平台纵向长度（从前模块后缘向车尾，mm） */
  platformLengthMm: number;
  /** 承载平台宽度（mm） */
  platformWidthMm: number;
  /** 轴距（mm） */
  wheelbaseMm: number;
  /** 前悬（车头前端 → 前轴中心，mm） */
  frontOverhangMm: number;
  /** 车轮半径（mm） */
  wheelRadiusMm: number;
  /** 车轮宽度（mm） */
  wheelWidthMm: number;
  /** 轮距（左右轮中心距，mm） */
  trackWidthMm: number;
  sourceLabel?: string;
}

export interface ChassisPreviewConfig {
  enabled: boolean;
  visible: boolean;
  /** 默认 15% 不透明度 */
  opacity: number;
  showStandardEnvelope: boolean;
  chassis: ChassisDimensions;
  standardEnvelope: StandardEnvelope;
}

// ============================================================
// 测量配置、标注、视角与方案
// ============================================================

export type MeasureMethod = 'body' | 'max' | 'min' | 'specified';
export type MinClearanceMode = 'primary_channel' | 'member_projection';
export type AnnotationPreset = 'clean' | 'basic' | 'detailed' | 'custom';

export interface SpecifiedLine {
  xLineY: number;
  xLineZ: number;
  yLineX: number;
  yLineZ: number;
  zLineX: number;
  zLineY: number;
  /** 若穿越隔断，选择的具体净空段索引 */
  segmentIndex?: { x?: number; y?: number; z?: number };
}

export interface MeasurementConfig {
  /** 'all' 为全厢，否则为分仓 ID */
  scopeId: string;
  minClearanceMode: MinClearanceMode;
  specifiedLine: SpecifiedLine;
  customAxes: {
    x: MeasureMethod;
    y: MeasureMethod;
    z: MeasureMethod;
  };
  /** 目标容积（m³，可留空） */
  targetVolumeM3: number | null;
  /** 异形构件保守近似网格步长（mm） */
  irregularGridStepMm: number;
  /** 小数位，默认 3 */
  precisionDigits: number;
}

export interface DimensionAnnotationOffset {
  id: string;
  anchorObjectId?: string;
  dx: number;
  dy: number;
  /** 被锚定对象删除后标记失效 */
  invalidated?: boolean;
}

export interface SavedView {
  id: string;
  name: string;
  viewMode: CargoViewMode;
  projection: 'perspective' | 'ortho';
  cameraPos?: Vec3Tuple;
  cameraTarget?: Vec3Tuple;
  zoom?: number;
  slice: SliceState;
  layerVisibility: LayerVisibility;
  annotationPreset: AnnotationPreset;
  doorRatios: Record<string, number>;
  chassisPreviewEnabled?: boolean;
}

export type CargoViewMode =
  | '3d'
  | 'left'
  | 'right'
  | 'rear'
  | 'front'
  | 'top'
  | 'unfold'
  | 'summary'
  | 'section_x'
  | 'section_y'
  | 'section_z';

export interface SliceState {
  positions?: Partial<Record<AxisKey, number>>;
  axis: AxisKey | null;
  positionMm: number;
}

export interface LayerVisibility {
  hideRoof: boolean;
  hideFaces: WallFace[];
  frameOnly: boolean;
  hideLeaves: boolean;
  semiTransparent: boolean;
  showSweepOverlay: boolean;
  showCuboid: boolean;
  showObstacles: boolean;
  showMeasurements: boolean;
  showBoxDims: boolean;
  showDoorDims: boolean;
  showClearanceDims: boolean;
  showChassisDims: boolean;
  /** 是否在 3D 视口高亮待确认尺寸（缺省 true） */
  highlightUncertain?: boolean;
}

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  objectId?: string;
  objectType?: 'box' | 'door' | 'leaf' | 'member' | 'env' | 'chassis';
  affectedMetrics?: string[];
}

export interface DoorLeafPose {
  leafId: string;
  doorId: string;
  label: string;
  doorType: DoorType;
  openRatio: number;
  currentAngleDeg: number;
  currentTravelMm: number;
  hingePoint: Vec3Tuple;
  /** 渲染与碰撞共用的凸多面体（货箱坐标系 mm） */
  polyhedra: Array<ConvexPolyhedronBase & { partKind: 'leaf' | 'wing_roof' | 'roller_drum' }>;
  /** 当前开度最高/最低点（相对地面 Z，mm） */
  maxGroundHeightMm: number;
  minGroundHeightMm: number;
  /** 相对箱体外表面最大外伸（mm） */
  maxOutreachMm: number;
}

export interface OpeningMetrics {
  doorId: string;
  code: string;
  label: string;
  face: WallFace;
  doorType: DoorType;
  /** 洞口在世界/内腔定位边界 */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
  structWidthMm: number;
  structHeightMm: number;
  /** 静态净口（扣除框与门槛重叠一次） */
  staticClearWidthMm: number;
  staticClearHeightMm: number;
  /** 当前有效通行尺寸（含 90° 门扇侵入 / 卷帘底沿提升 / 侧滑遮挡） */
  effectiveClearWidthMm: number;
  effectiveClearHeightMm: number;
  /** 净开口面积（m²） */
  staticClearAreaM2: number;
  effectiveClearAreaM2: number;
  /** 占所在面内表面面积比例（0~1） */
  faceAreaRatio: number;
  /** 门槛距内地板与地面高度（mm） */
  sillAboveFloorMm: number;
  sillAboveGroundMm: number;
  leafWidthsMm: number[];
  /** 扫掠包络最大外伸与半径（mm） */
  maxOutreachMm: number;
  sweepRadiusMm: number;
  maxGroundHeightMm: number;
  minGroundHeightMm: number;
  /** 相对前/后/左/右/顶/底的距离（mm） */
  margins: {
    startMm: number;
    endMm: number;
    bottomMm: number;
    topMm: number;
  };
  leafPoses: DoorLeafPose[];
  outOfBounds: boolean;
}

export interface SchemeVersion {
  id: string;
  name: string;
  note: string;
  createdAt: string;
  /** 深拷贝的方案快照（不含 versions 数组自身） */
  snapshot: Omit<CargoScheme, 'versions'>;
}

export type CargoParamGroup = 'box' | 'chassis' | 'members' | 'doors' | 'env';

export interface SchemeInheritanceLink {
  baseSchemeId: string;
  inheritedGroups: CargoParamGroup[];
}

export interface CargoScheme {
  schemaVersion: typeof CARGO_BOX_SCHEMA_VERSION;
  id: string;
  projectId: string;
  name: string;
  sourceNote: string;
  createdAt: string;
  updatedAt: string;
  box: BoxDimensions;
  doors: DoorOpening[];
  members: InternalMember[];
  envObjects: EnvObject[];
  chassisPreview: ChassisPreviewConfig;
  measurement: MeasurementConfig;
  layerVisibility: LayerVisibility;
  annotationPreset: AnnotationPreset;
  annotationOffsets: DimensionAnnotationOffset[];
  savedViews: SavedView[];
  versions: SchemeVersion[];
  /** 经验边距（mm） */
  defaultEdgeMarginMm: number;
  /** 容积测算结构拆解与法规红线配置（可选，老方案自动推导） */
  volumeBreakdown?: VolumeBreakdownConfig;
  /** 参数确定度标注（缺省全为常规需求 confirmed；支持 locked 锁死与 uncertain 待定） */
  paramCertainty?: Record<string, ParamCertaintyEntry>;
  /** 方案继承链接（同项目母本基线 + 模块级覆写；缺省为独立方案） */
  inheritance?: SchemeInheritanceLink;
}

export type CargoParamCertainty = 'confirmed' | 'locked' | 'uncertain';

export interface ParamCertaintyEntry {
  status: CargoParamCertainty;
  note?: string;
}

export type CargoBoxParamKey =
  | 'box.inner.length'
  | 'box.inner.width'
  | 'box.inner.height'
  | 'box.outer.length'
  | 'box.outer.width'
  | 'box.outer.height'
  | 'box.thickness.front'
  | 'box.thickness.rear'
  | 'box.thickness.left'
  | 'box.thickness.right'
  | 'box.thickness.floor'
  | 'box.thickness.roof'
  | 'box.floorHeightMm'
  | 'volume.roofBeamMm'
  | 'volume.roofCorrugationMm'
  | 'volume.doorFrameHeaderMm'
  | 'volume.doorSillMm';

export type CargoDoorParamKey =
  | `door:${string}.hOffsetMm`
  | `door:${string}.vOffsetMm`
  | `door:${string}.structWidthMm`
  | `door:${string}.structHeightMm`
  | `door:${string}.frame.leftMm`
  | `door:${string}.frame.rightMm`
  | `door:${string}.frame.topMm`
  | `door:${string}.frame.bottomMm`
  | `door:${string}.frame.sillHeightMm`
  | `door:${string}.frame.innerProtrusionMm`
  | `door:${string}.leaf:${string}.thicknessMm`
  | `door:${string}.leaf:${string}.maxOpenAngleDeg`
  | `door:${string}.leaf:${string}.hingeOffsetMm`
  | `door:${string}.leaf:${string}.roofParticipationMm`;

export type CargoMemberParamKey =
  | `member:${string}.xStartMm`
  | `member:${string}.xEndMm`
  | `member:${string}.zBottomMm`
  | `member:${string}.depthMm`
  | `member:${string}.heightMm`
  | `member:${string}.count`
  | `member:${string}.verticalGapMm`;

export type CargoChassisParamKey =
  | 'chassis.frontModuleLengthMm'
  | 'chassis.cargoGapMm'
  | 'chassis.platformHeightMm'
  | 'chassis.platformLengthMm'
  | 'chassis.wheelbaseMm'
  | 'chassis.standardEnvelope.lengthMm'
  | 'chassis.standardEnvelope.widthMm'
  | 'chassis.standardEnvelope.heightMm';

export type CargoEnvParamKey =
  | `env:${string}.xMm`
  | `env:${string}.yMm`
  | `env:${string}.zMm`
  | `env:${string}.lengthMm`
  | `env:${string}.widthMm`
  | `env:${string}.heightMm`;

export type CargoParamKey =
  | CargoBoxParamKey
  | CargoDoorParamKey
  | CargoMemberParamKey
  | CargoChassisParamKey
  | CargoEnvParamKey;

export type DoorFrameOverlapMode = 'cover_roof_beam' | 'below_roof_beam';
export type BreakdownPriority = 'P0-1' | 'P0' | 'P1' | 'P2' | 'none';
export type BreakdownItemKey =
  | 'doorClearHeight'
  | 'platformHeight'
  | 'doorFrameHeader'
  | 'innerHeight'
  | 'roofCorrugation'
  | 'roofBeam'
  | 'floorSheet'
  | 'innerLength'
  | 'innerWidth'
  | 'volume'
  | 'vehicleHeight';

export interface VolumeConstraints {
  maxVehicleHeightMm: number | null;
  maxOuterWidthMm: number | null;
  maxOuterLengthMm: number | null;
  minPlatformHeightMm: number | null;
  minDoorClearHeightMm: number | null;
  minInnerHeightMm: number | null;
  minVolumeM3: number | null;
  maxVolumeM3: number | null;
}

export interface VolumeBreakdownItemNote {
  priority?: BreakdownPriority;
  note?: string;
}

export interface VolumeBreakdownConfig {
  /** 货台高度（空载，地面 → 花纹地板上表面 / 内地板标高，mm） */
  platformHeightMm: number;
  /** 货箱地板料厚（位于货台面下方，底盘承载面 = platformHeightMm - floorSheetMm，mm） */
  floorSheetMm: number;
  /** 顶部横梁高（mm） */
  roofBeamMm: number;
  /** 瓦楞高（顶板波纹/浅瓦楞，mm） */
  roofCorrugationMm: number;
  /** 瓦楞备注（如：浅瓦楞部分兼顾安装 30mm 高度的天线） */
  roofCorrugationNote?: string;
  /** 绑定的主门洞 ID（通常为尾门），为 null 时仅按数值推导 */
  linkedDoorId?: string | null;
  /** 门框上梁总厚度（mm） */
  doorFrameHeaderMm: number;
  /** 门沿/门槛相对货台高度（mm）；负值=下沉门沿（不扣净高），0=齐平，正值=上凸门槛（扣减净高） */
  doorSillMm: number;
  /** 门框与顶横梁搭接方式：覆盖顶横梁 / 位于顶横梁下方 */
  doorFrameOverlapMode: DoorFrameOverlapMode;
  /** 法规与工程约束红线（null 为不限） */
  constraints: VolumeConstraints;
  /** 各尺寸项优先级与工程说明 */
  itemNotes?: Partial<Record<BreakdownItemKey, VolumeBreakdownItemNote>>;
}

export interface CargoProject {
  schemaVersion: typeof CARGO_BOX_SCHEMA_VERSION;
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  schemeIds: string[];
}

export interface CargoTemplate {
  id: string;
  name: string;
  description: string;
  isBuiltin: boolean;
  box: BoxDimensions;
  doors: DoorOpening[];
  members: InternalMember[];
  measurement?: Partial<MeasurementConfig>;
}

// ============================================================
// 计算结果类型
// ============================================================

export interface MeasurementLineResult {
  axis: AxisKey;
  label: string;
  lengthMm: number;
  start: Vec3Tuple;
  end: Vec3Tuple;
  /** 参与截断的构件 ID */
  hitMemberIds: string[];
  /** 若射线被切为多段 */
  segmentCount: number;
  selectedSegmentIndex: number;
  multiSegmentWarning?: string;
}

export interface NarrowestBottleneck {
  id: string;
  axis: AxisKey;
  label: string;
  clearanceMm: number;
  memberId: string;
  memberLabel: string;
  start: Vec3Tuple;
  end: Vec3Tuple;
  sliceCoordMm: number;
}

export interface VolumeDeductionItem {
  memberId: string;
  memberLabel: string;
  kind: MemberKind;
  rawVolumeM3: number;
  effectiveUniqueNote?: string;
}

export interface VolumeRowResult {
  key: 'body' | 'max' | 'min' | 'specified' | 'geometric' | 'custom';
  label: string;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  formulaText: string;
  volumeM3: number;
  deltaM3: number | null;
  lines?: {
    x?: MeasurementLineResult;
    y?: MeasurementLineResult;
    z?: MeasurementLineResult;
  };
  warning?: string;
  isEstimate?: boolean;
  estimateNote?: string;
}

export interface MaxCuboidResult {
  found: boolean;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  volumeM3: number;
  deltaM3: number | null;
  isEstimate: boolean;
  estimateNote?: string;
  cancelled?: boolean;
  budgetExceeded?: boolean;
  computeMs: number;
}

export interface MeasurementReport {
  scopeId: string;
  scopeLabel: string;
  scopeBounds: Aabb3;
  rows: VolumeRowResult[];
  bottlenecks: NarrowestBottleneck[];
  deductions: VolumeDeductionItem[];
  totalMemberOverlapNote?: string;
  outerBasisBanner?: string;
  activeMemberCount: number;
  hasIrregularMember: boolean;
}

export interface SectionResult {
  uOrigin: number;
  vOrigin: number;
  /** 主通道最窄测线在截面局部坐标中的端点与正交坐标 */
  channelU: { start: number; end: number; at: number };
  channelV: { start: number; end: number; at: number };
  centerClearance: { left: number; right: number; bottom: number; top: number };
  axis: AxisKey;
  positionMm: number;
  widthMm: number;
  heightMm: number;
  grossAreaM2: number;
  occupiedAreaM2: number;
  netAreaM2: number;
  /** 2D 实体占用矩形 [uMin, uMax, vMin, vMax] */
  occupiedRects: Array<{ memberId: string; label: string; kind: MemberKind; uMin: number; uMax: number; vMin: number; vMax: number }>;
  /** 截面中心处或最窄连续净距 */
  minSpanU: number;
  minSpanV: number;
}

export interface ChassisPreviewResult {
  boxOuterFrontXMm: number;
  boxOuterRearXMm: number;
  platformRearXMm: number;
  /** 厢尾相对平台后缘：正值伸出，负值内缩 */
  rearOverhangVsPlatformMm: number;
  innerFloorHeightMm: number;
  boxTopHeightMm: number;
  /** 关门联合整车外廓 */
  combinedLengthMm: number;
  combinedWidthMm: number;
  combinedHeightMm: number;
  /** 标准外廓余量（标准 - 实际；负值表示超出） */
  marginLengthMm: number | null;
  marginWidthMm: number | null;
  marginHeightMm: number | null;
  exceedLengthMm: number;
  exceedWidthMm: number;
  exceedHeightMm: number;
  /** 轮轴位置（车头前端为零点） */
  frontAxleXMm: number;
  rearAxleXMm: number;
}

export interface DoorCollisionEvent {
  doorId: string;
  leafId: string;
  leafLabel: string;
  hitObjectId: string;
  hitObjectLabel: string;
  hitKind: 'door' | 'member' | 'obstacle' | 'ground' | 'box_stop';
  isPhysicalStop: boolean;
  angleDeg: number;
  travelMm: number;
  ratio: number;
  contactPoint: Vec3Tuple;
  penetrationMm: number;
}

export interface DoorCollisionScanResult {
  events: DoorCollisionEvent[];
  /** 每个门扇可连续开启的最大角度（°）或行程（mm） */
  maxSafeAngleByLeaf: Record<string, number>;
  maxSafeTravelByLeaf: Record<string, number>;
  maxSafeRatioByLeaf: Record<string, number>;
  stepCount: number;
  angleStepDeg: number;
  travelStepMm: number;
  hasObstacleCollision: boolean;
}

export type CargoStyle = 'realistic' | 'drawing';
