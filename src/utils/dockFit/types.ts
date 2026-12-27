// 无人车液压尾板与月台适配仿真（DockFitLab）— 纯数值数据契约（零 Three.js / React 依赖）
// 坐标系：标准右手系，原点为固定月台前沿地面投影与泊位中心线交点
// +X 向车辆（仓内→车辆）、+Y 向左、+Z 向上；单位 mm / ° / s。

export const DOCK_FIT_SCHEMA_VERSION = 1 as const;

export type DataQuality = 'measured' | 'estimated' | 'unknown';

export interface FieldMeta {
  quality: DataQuality;
  source?: string;
}

export type DockScenarioType = 'A_lip_on_tailgate' | 'B_tailgate_on_deck' | 'C_slot' | 'D_plain_dock' | 'E_direct_floor';

export type ParkingStrategy = 'park_then_deploy' | 'deploy_then_reverse';

export type TailgateStowMode = 'vertical_cantilever' | 'underbody_fold';

export type TailgateKinematicsMode = 'cantilever_four_bar' | 'vertical_rail';

export type RearDoorType = 'roller' | 'swing_270' | 'swing_180';

export type DoorOpenTiming = 'before_dock' | 'after_dock';

export type EquipmentType = 'manual_pallet_jack' | 'electric_pallet_jack' | 'hand_cart';

export type MotionPhaseId =
  | 'approach'
  | 'deck_prepare'
  | 'release_gate'
  | 'raise_gate'
  | 'return_gate'
  | 'lock_gate'
  | 'deploy_gate'
  | 'open_doors'
  | 'close_doors'
  | 'deploy_lip'
  | 'dock_contact'
  | 'loading'
  | 'detach'
  | 'stow_lip'
  | 'stow_gate'
  | 'depart';

export type VerdictStatus = 'fail' | 'indeterminate' | 'pending_confirm' | 'pass';

export interface TailgateRib {
  id: string;
  /** 加强筋中心横向位置 Y（mm，相对尾板中心线，+Y 向左） */
  yCenterMm: number;
  /** 加强筋宽度（mm） */
  widthMm: number;
  /** 加强筋自尾板下表面向局部 -Z 凸出的高度（mm） */
  heightMm: number;
  /** 距尾板根铰轴（+X 端）沿尾板向尖端（-X）的起始距离（mm） */
  xStartFromRootMm: number;
  /** 距尾板根铰轴（+X 端）沿尾板向尖端（-X）的终止距离（mm） */
  xEndFromRootMm: number;
}

export interface BayParams extends Partial<typeof import('./ramp').siteDefaults> {
  shoulderGapMm?: number | null;
  stationName: string;
  bayCode: string;
  /** 月台台面离地高度（mm），关键几何量 */
  dockHeightMm: number | null;
  /** 泊位开口净宽（mm） */
  openingWidthMm: number | null;
  /** 下部地坑/避让空间深度（mm，自前沿向仓内） */
  underClearanceDepthMm: number | null;
  /** 下部避让净高（mm） */
  underClearanceHeightMm: number | null;
  /** 测量日期（YYYY-MM-DD） */
  measuredDate: string;
  /** 照片引用纯文本备注（不入库、不直读本地文件） */
  photoNote: string;
}

export interface DeckParams {
  /** 主板长度（mm，不含板舌），关键几何量 */
  lengthMm: number | null;
  /** 主板宽度（mm） */
  widthMm: number | null;
  /** 主板厚度（mm，自上表面沿局部 -Z 延伸） */
  thicknessMm: number | null;
  /** 主板水平时前端最外缘距固定月台前沿的退距（mm，不含板舌），关键几何量（或以实测后轴替代） */
  setbackMm: number | null;
  /** 当前/目标坡角（°，沿 +X 仓内→车辆，水平 0°，上倾正、下倾负），关键几何量 */
  pitchDeg: number | null;
  /** 实测后铰轴相对推算基准的 X 偏置（mm，可选；提供时与退距校核冲突） */
  measuredHingeXMm: number | null;
  /** 实测后铰轴 Z 坐标（mm，可选，相对地面） */
  measuredHingeZMm: number | null;
  /** 横向偏移（mm，+Y 向左） */
  lateralOffsetMm: number;
  /** 最小允许坡角（°） */
  minPitchDeg: number;
  /** 最大允许坡角（°） */
  maxPitchDeg: number;
  /** 主板在目标角度是否已确认可独立承载（未确认不得签发通过） */
  supportVerified: boolean;
  /** 支承方式说明 */
  supportNote: string;
}

export interface LipParams {
  /** 板舌长度（mm），场景 A 关键几何量 */
  lengthMm: number | null;
  /** 板舌宽度（mm） */
  widthMm: number | null;
  /** 板舌厚度（mm，自上表面沿局部 -Z 延伸） */
  thicknessMm: number | null;
  /** 相对主板的翻转角（°，0° 与主板共面平展，-90° 向下垂挂），场景 A 关键几何量 */
  flipAngleDeg: number | null;
  /** 铰轴相对主板前端上表面的偏置 X/Z（mm） */
  hingeOffsetXMm: number;
  hingeOffsetZMm: number;
  /** 横向偏移（mm） */
  lateralOffsetMm: number;
  /** 铰链凸起高度（mm，沿局部 +Z，用于场景 B 检测） */
  hingeBumpHeightMm: number;
  /** 收纳限位（°） */
  minFlipDeg: number;
  /** 展开限位（°） */
  maxFlipDeg: number;
  /** 场景 B 中是否带垂挂板舌 */
  hangingInScenarioB: boolean;
}

export interface BumperParams {
  /** 左右防撞块内侧净距（mm） */
  innerGapMm: number | null;
  /** 突出量（mm，向 +X 车辆方向伸出） */
  protrusionMm: number | null;
  /** 单个防撞块宽度（mm） */
  widthMm: number;
  /** 单个防撞块高度（mm） */
  heightMm: number;
  /** 防撞块顶面 Z 坐标（mm，默认与月台齐平或略低） */
  topZMm: number | null;
}

export interface VehicleDockParams extends Partial<typeof import('./ramp').truckDefaults> {
  /** 车型名称/来源标注 */
  modelLabel: string;
  /** 数据来源标注（如 '整车设计' / '车型资产' / '手动估算'） */
  sourceNote: string;
  /** 车厢货台地板离地高度（mm），关键几何量 */
  cargoFloorHeightMm: number | null;
  /** 车厢后门净宽（mm） */
  rearDoorClearWidthMm: number | null;
  /** 车辆总宽（mm） */
  overallWidthMm: number | null;
  /** 停车距离：车厢地板后缘中点的 X 坐标（mm），关键几何量 */
  parkingDistanceMm: number | null;
  /** 车辆横向偏移（mm，+Y 向左） */
  lateralOffsetMm: number;
  /** 车辆偏航角（°，俯视绕 +Z 逆时针为正） */
  yawDeg: number;
  /** 停车误差余量（±mm） */
  parkingToleranceMm: number;
  /** 后悬（mm，用于渲染与底盘轮廓） */
  rearOverhangMm: number;
  /** 车厢内高（mm） */
  cargoHeightMm: number;
  /** 车厢长度（mm，仅示意轮廓） */
  cargoLengthMm: number;
  /** 车轮半径（mm） */
  wheelRadiusMm: number;
  /** 后部下缘离地间隙（mm） */
  rearGroundClearanceMm: number;
  /** 后门类型 */
  rearDoorType: RearDoorType;
  /** 开门时机：外部先开（270°/180°）或仓内后开（冷链/温控 90°） */
  doorOpenTiming?: DoorOpenTiming;
  /** 目标开门角度（°）；null 时按时机与门型自动推导（after_dock→90°，before_dock→270°/180°） */
  doorOpenAngleDeg?: number | null;
  /** 门底边相对车厢地板上表面（Z=0）的高差（mm，默认 15 mm，包边门可为负） */
  doorBottomClearanceMm?: number;
  /** 计算推荐安全避让角时的工程余量（mm，默认 20 mm） */
  doorSafetyMarginMm?: number;
  /** 外部先开阶段开门时的尾板倾角手动覆盖（°）；null 时自动使用含余量的临界不干涉角 */
  doorPrepTailgatePitchDeg?: number | null;
  /** 对开门门板厚度（mm） */
  doorThicknessMm: number;
  /** 后门净高（mm） */
  doorHeightMm: number;
  /** 后部突出物（如胶条/门锁）沿 +X/-X 外凸量（mm） */
  rearProtrusionMm: number;
}

export interface TailgateParams extends Partial<typeof import('./ramp').motionDefaults> {
  notchShape?: 'none' | 'square' | 'diagonal';
  leftCutMm?: number;
  rightCutMm?: number;
  leftDepthMm?: number;
  rightDepthMm?: number;
  notchMarginMm?: number;
  /** 尾板长度（mm，沿纵向），关键几何量 */
  lengthMm: number | null;
  /** 尾板宽度（mm，沿横向） */
  widthMm: number | null;
  /** 尾板主体厚度（mm，自上表面沿局部 -Z 延伸） */
  thicknessMm: number | null;
  /** 收纳形态 */
  stowMode: TailgateStowMode;
  /** 运动学模板（简化模式） */
  kinematicsMode: TailgateKinematicsMode;
  /** 目标工作状态下根铰轴相对货台地板的竖向升降量（mm，向下为负），关键几何量 */
  liftOffsetMm: number | null;
  /** 目标工作倾角（°，沿 +X 板尖→根铰轴，水平 0°，上倾正、下倾负，竖直贴尾 -90°），关键几何量 */
  pitchDeg: number | null;
  /** 根铰轴相对车厢地板后缘中点的基准水平偏移（mm，默认 0 或略负） */
  rootBaseOffsetXMm: number;
  /** 横向偏移（mm） */
  lateralOffsetMm: number;
  /** 悬臂四连杆：下铰点相对车尾后缘的 X/Z（Z 相对车厢地板，通常为负） */
  lowerPivotOffsetXMm: number;
  lowerPivotOffsetZMm: number;
  /** 悬臂四连杆：平行升降臂长度（mm） */
  armLengthMm: number;
  stowedPitchDeg?: number;
  deployLiftMm?: number;
  approachPitchDeg?: number;
  manualLanding?: boolean;
  /** 端部斜面楔形长度（mm，位于板尖） */
  bevelLengthMm: number;
  /** 端部斜面尖端剩余厚度（mm） */
  bevelTipThicknessMm: number;
  /** 底部加强筋列表 */
  ribs: TailgateRib[];
  /** 竖向升降行程限位（相对货台地板，mm） */
  minLiftOffsetMm: number;
  maxLiftOffsetMm: number;
  /** 尾板倾角工作限位（°，收纳角除外） */
  minPitchDeg: number;
  maxPitchDeg: number;
  /** 尾板是否确认可承受板舌载荷（场景 A 关键条件） */
  loadVerified: boolean;
  /** 尾板额定载荷标注（kg，来自车型资产导入） */
  ratedLoadKg?: number | null;
  /** 尾板类型/品牌备注 */
  typeNote?: string;
}

export interface EquipmentParams {
  type: EquipmentType;
  label: string;
  wheelDiameterMm: number;
  wheelbaseMm: number;
  groundClearanceMm: number;
  /** 限值阈值（配置依据） */
  maxSlopePct: number;
  maxBreakoverDeg: number;
  maxStepMm: number;
  minOverlapMm: number;
  minSideClearanceMm: number;
  thresholdSource: string;
}

export type DockParamGroup = 'bay' | 'deck' | 'lip' | 'bumper' | 'vehicle' | 'tailgate' | 'equipment';

export interface DockFitScenario {
  schemaVersion: typeof DOCK_FIT_SCHEMA_VERSION;
  id: string;
  name: string;
  scenarioType: DockScenarioType;
  bridgeAngles?: Partial<Record<DockScenarioType, number | null>>;
  strategy: ParkingStrategy;
  updatedAt: string;
  /** 场景级默认数据质量状态 */
  defaultQuality: DataQuality;
  /** 分组级批量质量状态覆盖 */
  groupQuality: Partial<Record<DockParamGroup, DataQuality>>;
  /** 字段级元数据覆盖（key 形如 'bay.dockHeightMm'） */
  fieldMeta: Record<string, FieldMeta>;
  bay: BayParams;
  deck: DeckParams;
  lip: LipParams;
  bumper: BumperParams;
  vehicle: VehicleDockParams;
  tailgate: TailgateParams;
  equipment: EquipmentParams;
}

export interface FreeDebugOverrides {
  parkingDistanceMm?: number;
  lateralOffsetMm?: number;
  yawDeg?: number;
  deckPitchDeg?: number;
  lipFlipAngleDeg?: number;
  tailgateLiftOffsetMm?: number;
  tailgatePitchDeg?: number;
  doorOpenAngleDeg?: number;
}

export type Vec3Tuple = [number, number, number];

export interface Transform3D {
  origin: Vec3Tuple;
  ux: Vec3Tuple;
  uy: Vec3Tuple;
  uz: Vec3Tuple;
}

export interface DockPoseSnapshot {
  phase: MotionPhaseId;
  tSec: number;
  deckHinge: Vec3Tuple;
  deckFront: Vec3Tuple;
  deckPitchDeg: number;
  deckTransform: Transform3D;
  lipHinge: Vec3Tuple;
  lipTip: Vec3Tuple;
  lipWorldPitchDeg: number;
  lipFlipAngleDeg: number;
  lipTransform: Transform3D;
  vehiclePitchDeg: number;
  wheels: Vec3Tuple[];
  vehicleRearCenter: Vec3Tuple;
  vehicleYawDeg: number;
  vehicleTransform: Transform3D;
  tailgateOffsetX: number;
  tailgateRoot: Vec3Tuple;
  tailgateTip: Vec3Tuple;
  tailgateLiftOffsetMm: number;
  tailgatePitchDeg: number;
  tailgateTransform: Transform3D;
  doorOpenAngleDeg: number;
  tailgateReachable: boolean;
  tailgateReachNote?: string;
  deckHingeConflictNote?: string;
  isFreeDebug: boolean;
  limitViolations: string[];
  schematicFallbackFields: string[];
}

export interface TimelinePhaseSegment {
  id: MotionPhaseId;
  label: string;
  startSec: number;
  endSec: number;
  /** 该阶段允许接触且穿透 ≤ 1 mm 的碰撞对（key 形如 'a|b'，已字典序排序） */
  allowedContactPairs: string[];
  sample: (localT: number) => FreeDebugOverrides;
}

export interface MotionTimeline {
  totalDurationSec: number;
  segments: TimelinePhaseSegment[];
  sampleAt: (tSec: number) => { segment: TimelinePhaseSegment; overrides: FreeDebugOverrides };
  /** 落板接触截停信息 */
  contactStopInfo?: {
    targetLabel: string;
    stoppedAngleDeg: number;
    contacted: boolean;
    note: string;
  };
}

export interface InterferenceEvent {
  id: string;
  tSec: number;
  phase: MotionPhaseId;
  phaseLabel: string;
  partA: string;
  partALabel: string;
  partB: string;
  partBLabel: string;
  penetrationMm: number;
  contactPoint: Vec3Tuple;
  /** 建议侧视剖面定位的 Y 坐标（mm） */
  ySliceMm: number;
  isAllowedPairExcess: boolean;
  reason: string;
}

export interface SegmentScanResult {
  phase: MotionPhaseId;
  label: string;
  startSec: number;
  endSec: number;
  stepCount: number;
  requiredSafeSteps: number;
  budgetExceeded: boolean;
  interferences: InterferenceEvent[];
}

export interface OverlapMetrics {
  upperPartId: string;
  lowerPartId: string;
  upperPartLabel: string;
  lowerPartLabel: string;
  longitudinalOverlapMm: number;
  effectiveWidthMm: number;
  narrowestPassWidthMm: number;
  verticalGapMm: number;
  penetrationMm: number;
  stepHeightMm: number;
  seamGapMm: number;
  ribFirstContact: boolean;
  clearanceSample?: { upper: Vec3Tuple; lower: Vec3Tuple };
  firstContactLabel?: string;
  edgeOnlyContact: boolean;
  isProjectedOverlapping: boolean;
  isSupportedContact: boolean;
  overlapPolygon2D: Array<[number, number]>;
  supportStatusNote: string;
}

export interface PassabilitySegmentMetric {
  id: string;
  label: string;
  slopeDeg: number;
  slopePct: number;
  lengthMm: number;
}

export interface JointMetric {
  id: string;
  label: string;
  deltaDeg: number;
  isConvexCrest: boolean;
  stepHeightMm: number;
  seamGapMm: number;
}

export interface PassabilityMetrics {
  segments: PassabilitySegmentMetric[];
  joints: JointMetric[];
  maxAbsSlopePct: number;
  maxConvexCrestDeg: number;
  maxAbsDeltaDeg: number;
  maxStepMm: number;
  /** 通行设备 V1 解析近似：凸折角托底上限 θ_max = 2*arctan(2h/L) */
  allowableConvexCrestDeg: number;
  /** 通行设备 V1 解析近似：轮径越障台阶建议限值（mm） */
  allowableStepByWheelMm: number;
}

export interface VerdictReason {
  status: VerdictStatus;
  category: 'reachability' | 'overlap' | 'passability' | 'interference' | 'data_quality';
  title: string;
  detail: string;
  source?: string;
}

export interface DockFitEvaluation {
  overallVerdict: VerdictStatus;
  overallHeadline: string;
  finalDocking: {
    status: VerdictStatus;
    pose: DockPoseSnapshot;
    overlap: OverlapMetrics;
    passability: PassabilityMetrics;
    reasons: VerdictReason[];
  };
  fullProcess: {
    status: VerdictStatus;
    timeline: MotionTimeline;
    segmentResults: SegmentScanResult[];
    firstInterference: InterferenceEvent | null;
    allInterferences: InterferenceEvent[];
    budgetExceededSegments: SegmentScanResult[];
    reasons: VerdictReason[];
  };
  missingCriticalFields: string[];
  estimatedFieldsCount: number;
  unknownFieldsCount: number;
  uncoveredChecks: string[];
  doorClearance?: import('./rearDoor').DoorClearanceAnalysis;
}

/** 关键几何量白名单：任一项缺失（null 或 unknown 无替代）即整体判「无法判断」 */
export interface CriticalFieldDef {
  key: string;
  label: string;
  scenarioOnly?: DockScenarioType;
  /** 存在替代键时，任一满足即可 */
  altKey?: string;
}

export const CRITICAL_GEOMETRY_FIELDS: readonly CriticalFieldDef[] = [
  { key: 'bay.dockHeightMm', label: '泊位月台高度' },
  { key: 'deck.lengthMm', label: '主板长度' },
  { key: 'deck.setbackMm', label: '主板水平退距（或实测后铰轴）', altKey: 'deck.measuredHingeXMm' },
  { key: 'deck.pitchDeg', label: '主板坡角' },
  { key: 'vehicle.cargoFloorHeightMm', label: '车辆货台离地高度' },
  { key: 'vehicle.parkingDistanceMm', label: '停车距离' },
  { key: 'tailgate.lengthMm', label: '尾板长度' },
  { key: 'tailgate.liftOffsetMm', label: '尾板升降量' },
  { key: 'tailgate.pitchDeg', label: '尾板倾角' },
  { key: 'lip.lengthMm', label: '板舌长度', scenarioOnly: 'A_lip_on_tailgate' },
  { key: 'lip.flipAngleDeg', label: '板舌翻转角', scenarioOnly: 'A_lip_on_tailgate' },
];

/** 接触与干涉默认工程容差（mm / ms） */
export const DOCK_TOLERANCES = {
  /** 指定接触面竖向净距 ≤ 3 mm 视为有效贴合支撑 */
  contactGapMm: 3,
  /** 允许的数值贴合穿透上限 ≤ 1 mm */
  contactPenetrationMm: 1,
  /** 最小有效纵向搭接告警参考（可被设备阈值覆盖） */
  edgeContactMm: 35,
  /** 单步最大位移不超过最薄碰撞特征厚度的 1/3 */
  safeStepThicknessRatio: 1 / 3,
  /** 单步最大特征位移硬上限（mm） */
  safeStepMaxDispMm: 5,
  /** 干涉二分精化目标时间精度（s） */
  refineTimeEpsilonSec: 0.001,
  /** 单段动态干涉采样步数预算上限 */
  defaultMaxStepsPerSegment: 4000,
} as const;
