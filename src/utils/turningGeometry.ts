/**
 * 车辆转弯半径统一运动学几何引擎（纯函数，无 UI/Store 依赖）
 *
 * 严格遵循 `docs/plans/2026-12-12-转弯半径研究与定义-design.md` §1.2–§1.5：
 * - 坐标系：以后轴中心为原点 (0, 0)，前进方向 +x，左侧（左转）+y。
 * - 三层口径：轮心/路缘（Curb-to-Curb）、车身外廓与实车安全包络（Wall-to-Wall）、法规与风险校核（GB 1589 二步法、外摆、内轮差、蟹行角）。
 * - 双输入模式：PM 估算模式（2WS / 4WS 反相 / 4WS 同相蟹行）与工程精校模式（四轮独立实测角、外前轮基准 ICR、阿克曼率）。
 * - 道路场景解析解：180° 墙到墙掉头、90° 等宽直角弯（含 r_f <= R_in 与 r_f > R_in 分段精确解）。
 * - 反向求解器：单调二分（前置端点检验）+ 非单调 0.5° 粗扫描与最小可行转角择优。
 */

export type SteeringArchitecture = '2ws' | '4ws_opposite' | '4ws_same';
export type InputMode = 'pm_estimate' | 'engineering';
export type RegulationVehicleClass = 'truck' | 'bus';
export type EnvelopeMode = 'regulation' | 'safety';
export type FieldSource = 'asset' | 'derived' | 'estimated' | 'manual';

export type TurningPresetId =
  | 'unmanned_campus'
  | 'unmanned_urban'
  | 'mid_van'
  | 'large_van'
  | 'mini_truck'
  | 'light_truck'
  | 'generic';

export interface TurningVehicleInput {
  /** 显示名称 */
  name: string;
  /** 车型族群预设 ID */
  presetId: TurningPresetId;
  /** 轴距 L (m) */
  wheelbaseM: number;
  /** 前轮距 B_f (m) */
  frontTrackM: number;
  /** 后轮距 B_r (m) */
  rearTrackM: number;
  /** 前悬 L_f (m) */
  frontOverhangM: number;
  /** 后悬 L_r (m) */
  rearOverhangM: number;
  /** 车身主体宽 W (m，不含后视镜) */
  bodyWidthM: number;
  /** 轮胎名义宽度 W_tire (m) */
  tireWidthM: number;
  /** 单侧突出物宽度 w_ext (m，如侧向雷达/后视镜) */
  sideProtrusionM: number;
  /** 单侧安全余量 m_safe (m，默认 0.15m) */
  safetyMarginM: number;
  /** GB 1589 法规外摆车辆类别：载货 0.8m / 客车轻客 0.6m */
  regVehicleClass: RegulationVehicleClass;
  /** 输入模式 */
  inputMode: InputMode;
  /** 转向架构（PM 估算模式使用） */
  steeringArch: SteeringArchitecture;
  /** PM 估算模式：前轴等效中心转角 δ_f (deg，左转为正) */
  frontSteerDeg: number;
  /** PM 估算模式：后轴等效中心转角 δ_r (deg，反相为负、同相为正、2WS 强制为 0) */
  rearSteerDeg: number;
  /** 工程精校模式：实测四轮角 (deg) */
  frontInnerDeg: number;
  frontOuterDeg: number;
  rearInnerDeg: number;
  rearOuterDeg: number;
  /** 可选：来自资产库的标称最小转弯半径（m，口径未区分，仅作参考/反推输入） */
  nominalTurningRadiusM?: number | null;
  /** 字段来源状态映射（用于持久化 [估] / [推] 标记） */
  fieldSources?: Partial<Record<string, FieldSource>>;
}

export interface TurningPresetSpec {
  id: TurningPresetId;
  label: string;
  vpwFamily: string;
  regVehicleClass: RegulationVehicleClass;
  redlineWheelOuterM: number;
  redlineBodyOuterM: number;
  redlineCorridorM: number;
  tailSwingLimitM: number;
  defaultOverhangRatio: [number, number];
  defaultTireWidthM: number;
  defaultSideProtrusionM: number;
  defaults: Omit<TurningVehicleInput, 'name' | 'presetId'>;
}

export const TURNING_PRESETS: Record<TurningPresetId, TurningPresetSpec> = {
  unmanned_campus: {
    id: 'unmanned_campus',
    label: '无人车（非机动车道/园区）',
    vpwFamily: '无人车',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 4.2,
    redlineBodyOuterM: 4.8,
    redlineCorridorM: 2.4,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.5, 0.5],
    defaultTireWidthM: 0.195,
    defaultSideProtrusionM: 0.08,
    defaults: {
      wheelbaseM: 2.3,
      frontTrackM: 1.2,
      rearTrackM: 1.2,
      frontOverhangM: 0.65,
      rearOverhangM: 0.65,
      bodyWidthM: 1.45,
      tireWidthM: 0.195,
      sideProtrusionM: 0.08,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: 36,
      rearSteerDeg: 0,
      frontInnerDeg: 40.455,
      frontOuterDeg: 33.102,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    },
  },
  unmanned_urban: {
    id: 'unmanned_urban',
    label: '无人车（公开道路城配）',
    vpwFamily: '无人车',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 5.8,
    redlineBodyOuterM: 6.5,
    redlineCorridorM: 3.0,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.5, 0.5],
    defaultTireWidthM: 0.195,
    defaultSideProtrusionM: 0.08,
    defaults: {
      wheelbaseM: 2.6,
      frontTrackM: 1.4,
      rearTrackM: 1.4,
      frontOverhangM: 0.75,
      rearOverhangM: 0.75,
      bodyWidthM: 1.68,
      tireWidthM: 0.195,
      sideProtrusionM: 0.08,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '4ws_opposite',
      frontSteerDeg: 36,
      rearSteerDeg: -10,
      frontInnerDeg: 40,
      frontOuterDeg: 32,
      rearInnerDeg: -11,
      rearOuterDeg: -9,
    },
  },
  mid_van: {
    id: 'mid_van',
    label: '中面 / 微面',
    vpwFamily: '中面',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 5.8,
    redlineBodyOuterM: 6.5,
    redlineCorridorM: 3.1,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.42, 0.58],
    defaultTireWidthM: 0.195,
    defaultSideProtrusionM: 0,
    defaults: {
      wheelbaseM: 3.05,
      frontTrackM: 1.46,
      rearTrackM: 1.46,
      frontOverhangM: 0.78,
      rearOverhangM: 1.07,
      bodyWidthM: 1.72,
      tireWidthM: 0.195,
      sideProtrusionM: 0,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: 35,
      rearSteerDeg: 0,
      frontInnerDeg: 39.5,
      frontOuterDeg: 31.2,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    },
  },
  large_van: {
    id: 'large_van',
    label: '大面（物流厢/轻客）',
    vpwFamily: '大面',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 6.8,
    redlineBodyOuterM: 7.6,
    redlineCorridorM: 3.6,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.42, 0.58],
    defaultTireWidthM: 0.215,
    defaultSideProtrusionM: 0,
    defaults: {
      wheelbaseM: 3.45,
      frontTrackM: 1.66,
      rearTrackM: 1.66,
      frontOverhangM: 0.92,
      rearOverhangM: 1.28,
      bodyWidthM: 1.98,
      tireWidthM: 0.215,
      sideProtrusionM: 0,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: 34,
      rearSteerDeg: 0,
      frontInnerDeg: 38.5,
      frontOuterDeg: 30.2,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    },
  },
  mini_truck: {
    id: 'mini_truck',
    label: '微卡 / 小卡',
    vpwFamily: '微卡',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 6.0,
    redlineBodyOuterM: 6.8,
    redlineCorridorM: 3.3,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.38, 0.62],
    defaultTireWidthM: 0.195,
    defaultSideProtrusionM: 0,
    defaults: {
      wheelbaseM: 3.0,
      frontTrackM: 1.48,
      rearTrackM: 1.48,
      frontOverhangM: 0.85,
      rearOverhangM: 1.38,
      bodyWidthM: 1.76,
      tireWidthM: 0.195,
      sideProtrusionM: 0,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: 36,
      rearSteerDeg: 0,
      frontInnerDeg: 40.8,
      frontOuterDeg: 32.0,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    },
  },
  light_truck: {
    id: 'light_truck',
    label: '轻卡（蓝牌/GB 1589）',
    vpwFamily: '轻卡',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 7.5,
    redlineBodyOuterM: 8.5,
    redlineCorridorM: 4.2,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.38, 0.62],
    defaultTireWidthM: 0.215,
    defaultSideProtrusionM: 0,
    defaults: {
      wheelbaseM: 3.36,
      frontTrackM: 1.72,
      rearTrackM: 1.72,
      frontOverhangM: 1.08,
      rearOverhangM: 1.55,
      bodyWidthM: 2.15,
      tireWidthM: 0.215,
      sideProtrusionM: 0,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: 36,
      rearSteerDeg: 0,
      frontInnerDeg: 41.2,
      frontOuterDeg: 31.8,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    },
  },
  generic: {
    id: 'generic',
    label: '通用两轴车',
    vpwFamily: '通用',
    regVehicleClass: 'truck',
    redlineWheelOuterM: 6.5,
    redlineBodyOuterM: 7.5,
    redlineCorridorM: 3.5,
    tailSwingLimitM: 0.8,
    defaultOverhangRatio: [0.45, 0.55],
    defaultTireWidthM: 0.195,
    defaultSideProtrusionM: 0,
    defaults: {
      wheelbaseM: 2.8,
      frontTrackM: 1.5,
      rearTrackM: 1.5,
      frontOverhangM: 0.8,
      rearOverhangM: 0.98,
      bodyWidthM: 1.8,
      tireWidthM: 0.195,
      sideProtrusionM: 0,
      safetyMarginM: 0.15,
      regVehicleClass: 'truck',
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: 35,
      rearSteerDeg: 0,
      frontInnerDeg: 39.8,
      frontOuterDeg: 31.0,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    },
  },
};

export const createPresetVehicle = (presetId: TurningPresetId, customName?: string): TurningVehicleInput => {
  const spec = TURNING_PRESETS[presetId] ?? TURNING_PRESETS.generic;
  return {
    name: customName ?? spec.label,
    presetId: spec.id,
    ...spec.defaults,
  };
};

export interface ValidationIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
}

export interface EnvelopeSweepResult {
  frontOuterRadiusM: number;
  rearOuterRadiusM: number;
  outerRadiusM: number;
  innerRadiusM: number;
  corridorWidthM: number;
  tailSwingM: number;
  icrInsideBody: boolean;
  /** 180° 墙到墙掉头极限最小路宽 (m) */
  uTurnMinWidthM: number;
  /** 90° 无倒角等宽直角弯极限最小路宽 (m) */
  lTurnMinWidthM: number;
}

export interface Gb1589CheckResult {
  applicable: boolean;
  outerPass: boolean;
  innerPass: boolean;
  tailSwingPass: boolean;
  overallPass: boolean;
  /** 在 12.5m 外圆测试工况下的无量纲转角缩放因子 λ ∈ (0, 1] */
  lambda12_5: number | null;
  innerRadiusAt12_5M: number | null;
  tailSwingAt12_5M: number | null;
  tailSwingLimitM: number;
}

export interface IdealWheelAngles {
  frontInnerDeg: number | null;
  frontOuterDeg: number | null;
  rearInnerDeg: number | null;
  rearOuterDeg: number | null;
  icrOnFrontWheel: boolean;
  icrOnRearWheel: boolean;
}

export interface TurningGeometryResult {
  valid: boolean;
  issues: ValidationIssue[];
  /** 运动形态：常规转弯 / 直行 / 纯蟹行 */
  motionMode: 'turning' | 'straight' | 'crab';
  /** 总车长 L_all (m) */
  overallLengthM: number;
  /** 等效前后轴转角 (deg) */
  effectiveFrontDeg: number;
  effectiveRearDeg: number;
  /** 转向方向符号：+1 左转（ICR 在左侧），-1 右转（ICR 在右侧），0 退化 */
  turnSign: -1 | 0 | 1;
  /** 瞬心坐标 (m)，直行/纯蟹行时为 null */
  icrX: number | null;
  icrY: number | null;
  /** ICR 是否落入轮距内（机械转向不可实现告警） */
  icrInsideTrack: boolean;
  /** 四轮理想阿克曼推荐角 (deg) */
  idealAngles: IdealWheelAngles;
  /** 工程精校模式：阿克曼率 (%)，100% 为完全理想；不适用时为 null */
  ackermannPct: number | null;
  /** 工程精校模式：是否触发反阿克曼告警 (|δ_fi| < |δ_fo|) */
  reverseAckermannWarning: boolean;
  /** 工程精校模式：阿克曼率是否偏离 100% 超过 ±20% */
  ackermannDeviationWarning: boolean;
  /** 工程精校模式：以外前轮为基准推荐的内前轮角 (deg) */
  recommendedFrontInnerDeg: number | null;
  /** 工程精校模式：以内前轮为基准推荐的外前轮角 (deg) */
  recommendedFrontOuterDeg: number | null;
  /** 第一层：轮心 / 路缘口径 (m)，直行/蟹行时为 null */
  wheelOuterRadiusM: number | null; // R_fo
  wheelInnerRadiusM: number | null; // R_fi
  centerRadiusM: number | null;     // R_c
  rearInnerRadiusM: number | null;  // R_ri
  curbRadiusM: number | null;       // R_curb = R_fo + W_tire / 2
  /** 第二层：法规包络与实车安全包络扫掠结果 */
  regulationEnvelope: EnvelopeSweepResult | null;
  safetyEnvelope: EnvelopeSweepResult | null;
  /** 第三层：法规与风险指标 */
  gb1589: Gb1589CheckResult;
  /** 唯一内轮差口径：Δ_wheel = R_fi - R_ri (m) */
  innerWheelDiffM: number | null;
  /** 蟹行角 / 中心偏航角 (deg) */
  crabAngleDeg: number;
  /** 纯蟹行斜行扫掠宽度 W_crab (m)，非蟹行时为 null */
  crabSweptWidthM: number | null;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EPS_TAN = 1e-6;
const EPS_ZERO = 1e-9;

export const toRad = (deg: number): number => deg * DEG2RAD;
export const toDeg = (rad: number): number => rad * RAD2DEG;

/** 计算 90° 等宽直角弯极限最小路宽（含 r_f <= R_in 与 r_f > R_in 分段精确解析解） */
export const computeLTurnMinWidth = (
  outerRadiusM: number,
  innerRadiusM: number,
  envelopeWidthM: number,
  filletRadiusM = 0,
): number => {
  const rf = Math.max(0, filletRadiusM);
  if (rf <= innerRadiusM) {
    return Math.max(
      envelopeWidthM,
      outerRadiusM - (innerRadiusM + rf * (Math.SQRT2 - 1)) / Math.SQRT2,
    );
  }
  const disc = Math.max(0, 2 * rf * rf - innerRadiusM * innerRadiusM);
  const t = (innerRadiusM + 2 * rf - Math.sqrt(disc)) / 2;
  return Math.max(envelopeWidthM, outerRadiusM - t);
};

/** 给定包络尺寸与 ICR，计算双包络扫掠指标 */
const computeEnvelopeSweep = (
  icrX: number,
  icrY: number,
  xMin: number,
  xMax: number,
  halfWidth: number,
): EnvelopeSweepResult => {
  const absY = Math.abs(icrY);
  const frontOuterRadiusM = Math.hypot(xMax - icrX, absY + halfWidth);
  const rearOuterRadiusM = Math.hypot(xMin - icrX, absY + halfWidth);
  const outerRadiusM = Math.max(frontOuterRadiusM, rearOuterRadiusM);

  const dx = Math.max(xMin - icrX, 0, icrX - xMax);
  const dy = Math.max(0, absY - halfWidth);
  const innerRadiusM = Math.hypot(dx, dy);
  const icrInsideBody = dx === 0 && dy === 0;
  const corridorWidthM = outerRadiusM - innerRadiusM;

  const tailSwingM = icrX <= xMin ? 0 : rearOuterRadiusM - (absY + halfWidth);

  const rNear = icrX > xMin ? rearOuterRadiusM : absY + halfWidth;
  const rFar = icrX < xMax ? frontOuterRadiusM : absY + halfWidth;
  const uTurnMinWidthM = rFar + rNear;
  const lTurnMinWidthM = computeLTurnMinWidth(outerRadiusM, innerRadiusM, halfWidth * 2, 0);

  return {
    frontOuterRadiusM,
    rearOuterRadiusM,
    outerRadiusM,
    innerRadiusM,
    corridorWidthM,
    tailSwingM,
    icrInsideBody,
    uTurnMinWidthM,
    lTurnMinWidthM,
  };
};

/** 内部核心前向运动学计算（给定已知等效前/后转角） */
const evalKinematics = (
  L: number,
  Bf: number,
  Br: number,
  Lf: number,
  Lr: number,
  W: number,
  tireW: number,
  sideExt: number,
  safetyMargin: number,
  frontDeg: number,
  rearDeg: number,
) => {
  const fRad = toRad(frontDeg);
  const rRad = toRad(rearDeg);
  const tanF = Math.tan(fRad);
  const tanR = Math.tan(rRad);
  const diff = tanF - tanR;
  const overallLengthM = Lf + L + Lr;

  if (Math.abs(diff) < EPS_TAN) {
    if (Math.abs(fRad) < 1e-4) {
      return {
        motionMode: 'straight' as const,
        turnSign: 0 as const,
        icrX: null,
        icrY: null,
        icrInsideTrack: false,
        idealAngles: {
          frontInnerDeg: 0,
          frontOuterDeg: 0,
          rearInnerDeg: 0,
          rearOuterDeg: 0,
          icrOnFrontWheel: false,
          icrOnRearWheel: false,
        },
        wheelOuterRadiusM: null,
        wheelInnerRadiusM: null,
        centerRadiusM: null,
        rearInnerRadiusM: null,
        curbRadiusM: null,
        regulationEnvelope: null,
        safetyEnvelope: null,
        innerWheelDiffM: 0,
        crabAngleDeg: 0,
        crabSweptWidthM: null,
      };
    }
    const crabSweptWidthM = W * Math.cos(fRad) + overallLengthM * Math.abs(Math.sin(fRad));
    return {
      motionMode: 'crab' as const,
      turnSign: 0 as const,
      icrX: null,
      icrY: null,
      icrInsideTrack: false,
      idealAngles: {
        frontInnerDeg: frontDeg,
        frontOuterDeg: frontDeg,
        rearInnerDeg: frontDeg,
        rearOuterDeg: frontDeg,
        icrOnFrontWheel: false,
        icrOnRearWheel: false,
      },
      wheelOuterRadiusM: null,
      wheelInnerRadiusM: null,
      centerRadiusM: null,
      rearInnerRadiusM: null,
      curbRadiusM: null,
      regulationEnvelope: null,
      safetyEnvelope: null,
      innerWheelDiffM: null,
      crabAngleDeg: frontDeg,
      crabSweptWidthM,
    };
  }

  const icrY = L / diff;
  const icrX = -icrY * tanR;
  const absY = Math.abs(icrY);
  const turnSign: -1 | 1 = icrY >= 0 ? 1 : -1;
  const icrInsideTrack = absY <= Math.max(Bf, Br) / 2;

  const denomFi = absY - Bf / 2;
  const denomRi = absY - Br / 2;
  const icrOnFrontWheel = Math.abs(denomFi) < EPS_ZERO;
  const icrOnRearWheel = Math.abs(denomRi) < EPS_ZERO;

  const idealAngles: IdealWheelAngles = {
    frontInnerDeg: icrOnFrontWheel ? null : toDeg(Math.atan((turnSign * (L - icrX)) / denomFi)),
    frontOuterDeg: toDeg(Math.atan((turnSign * (L - icrX)) / (absY + Bf / 2))),
    rearInnerDeg: icrOnRearWheel ? null : toDeg(Math.atan((-turnSign * icrX) / denomRi)),
    rearOuterDeg: toDeg(Math.atan((-turnSign * icrX) / (absY + Br / 2))),
    icrOnFrontWheel,
    icrOnRearWheel,
  };

  const wheelOuterRadiusM = Math.hypot(L - icrX, absY + Bf / 2);
  const wheelInnerRadiusM = Math.hypot(L - icrX, absY - Bf / 2);
  const centerRadiusM = Math.hypot(L / 2 - icrX, icrY);
  const rearInnerRadiusM = Math.hypot(icrX, absY - Br / 2);
  const curbRadiusM = wheelOuterRadiusM + tireW / 2;
  const innerWheelDiffM = wheelInnerRadiusM - rearInnerRadiusM;
  const crabAngleDeg = toDeg(Math.atan((tanF + tanR) / 2));

  const regulationEnvelope = computeEnvelopeSweep(icrX, icrY, -Lr, L + Lf, W / 2);
  const safetyEnvelope = computeEnvelopeSweep(
    icrX,
    icrY,
    -(Lr + safetyMargin),
    L + Lf + safetyMargin,
    W / 2 + sideExt + safetyMargin,
  );

  return {
    motionMode: 'turning' as const,
    turnSign,
    icrX,
    icrY,
    icrInsideTrack,
    idealAngles,
    wheelOuterRadiusM,
    wheelInnerRadiusM,
    centerRadiusM,
    rearInnerRadiusM,
    curbRadiusM,
    regulationEnvelope,
    safetyEnvelope,
    innerWheelDiffM,
    crabAngleDeg,
    crabSweptWidthM: null,
  };
};

/** 校验输入合法性 */
export const validateTurningInput = (input: TurningVehicleInput): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  if (!(input.wheelbaseM > 0)) {
    issues.push({ level: 'error', code: 'MISSING_WHEELBASE', message: '轴距必须大于 0' });
  }
  if (!(input.bodyWidthM > 0)) {
    issues.push({ level: 'error', code: 'MISSING_WIDTH', message: '车宽必须大于 0' });
  }
  if (input.frontOverhangM < 0 || input.rearOverhangM < 0) {
    issues.push({ level: 'error', code: 'NEGATIVE_OVERHANG', message: '前悬与后悬不能为负数' });
  }
  if (input.frontTrackM <= 0 || input.rearTrackM <= 0) {
    issues.push({ level: 'error', code: 'INVALID_TRACK', message: '前/后轮距必须大于 0' });
  }
  if (input.tireWidthM < 0 || input.sideProtrusionM < 0 || input.safetyMarginM < 0) {
    issues.push({ level: 'error', code: 'NEGATIVE_ENVELOPE', message: '胎宽、突出物与安全余量不能为负' });
  }
  if (
    input.bodyWidthM > 0 &&
    (input.frontTrackM + input.tireWidthM > input.bodyWidthM + 1e-6 ||
      input.rearTrackM + input.tireWidthM > input.bodyWidthM + 1e-6)
  ) {
    issues.push({
      level: 'warning',
      code: 'TRACK_EXCEEDS_BODY',
      message: '轮距加胎宽超出车身主体宽，请核对轮眉或车宽口径',
    });
  }

  if (input.inputMode === 'pm_estimate') {
    if (Math.abs(input.frontSteerDeg) > 65) {
      issues.push({ level: 'error', code: 'FRONT_STEER_RANGE', message: '前轴转角需在 [-65°, 65°] 范围内' });
    }
    if (Math.abs(input.rearSteerDeg) > 45) {
      issues.push({ level: 'error', code: 'REAR_STEER_RANGE', message: '后轴转角需在 [-45°, 45°] 范围内' });
    }
  } else {
    const checkAxle = (inner: number, outer: number, label: string, maxAbs: number) => {
      if (Math.abs(inner) > maxAbs || Math.abs(outer) > maxAbs) {
        issues.push({ level: 'error', code: 'AXLE_ANGLE_RANGE', message: `${label}转角超出 [-${maxAbs}°, ${maxAbs}°]` });
      }
      if (inner * outer < 0) {
        issues.push({ level: 'error', code: 'AXLE_OPPOSITE_SIGN', message: `${label}内外轮转角不能异号` });
      }
      if ((inner === 0) !== (outer === 0)) {
        issues.push({ level: 'error', code: 'AXLE_SINGLE_ZERO', message: `${label}不能仅单侧车轮为 0°` });
      }
    };
    checkAxle(input.frontInnerDeg, input.frontOuterDeg, '前轴', 65);
    checkAxle(input.rearInnerDeg, input.rearOuterDeg, '后轴', 45);
  }
  return issues;
};

/** 工程模式无 cot 调和平均等效转角 */
const computeEquivalentAxleDeg = (innerDeg: number, outerDeg: number): number => {
  if (innerDeg === 0 && outerDeg === 0) return 0;
  const tanI = Math.tan(toRad(innerDeg));
  const tanO = Math.tan(toRad(outerDeg));
  const sum = tanI + tanO;
  if (Math.abs(sum) < EPS_ZERO) return 0;
  return toDeg(Math.atan((2 * tanI * tanO) / sum));
};

/** GB 1589-2016 二步法规校核（采用无量纲比例 λ ∈ (0, 1] 参数化） */
const evaluateGb1589 = (
  input: TurningVehicleInput,
  effectiveFrontDeg: number,
  effectiveRearDeg: number,
  regEnvAtMax: EnvelopeSweepResult | null,
): Gb1589CheckResult => {
  const tailSwingLimitM = input.regVehicleClass === 'bus' ? 0.6 : 0.8;
  if (!regEnvAtMax) {
    return {
      applicable: false,
      outerPass: false,
      innerPass: false,
      tailSwingPass: false,
      overallPass: false,
      lambda12_5: null,
      innerRadiusAt12_5M: null,
      tailSwingAt12_5M: null,
      tailSwingLimitM,
    };
  }

  const outerPass = regEnvAtMax.outerRadiusM <= 12.5 + 1e-6;
  if (!outerPass) {
    return {
      applicable: true,
      outerPass: false,
      innerPass: false,
      tailSwingPass: false,
      overallPass: false,
      lambda12_5: null,
      innerRadiusAt12_5M: null,
      tailSwingAt12_5M: null,
      tailSwingLimitM,
    };
  }

  // 在 λ ∈ (1e-4, 1] 内二分寻找 R_body,out(λ) = 12.5m
  let lo = 1e-4;
  let hi = 1.0;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    const res = evalKinematics(
      input.wheelbaseM,
      input.frontTrackM,
      input.rearTrackM,
      input.frontOverhangM,
      input.rearOverhangM,
      input.bodyWidthM,
      input.tireWidthM,
      input.sideProtrusionM,
      input.safetyMarginM,
      effectiveFrontDeg * mid,
      effectiveRearDeg * mid,
    );
    const rOut = res.regulationEnvelope?.outerRadiusM ?? Infinity;
    if (rOut > 12.5) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const lambda12_5 = (lo + hi) / 2;
  const at12_5 = evalKinematics(
    input.wheelbaseM,
    input.frontTrackM,
    input.rearTrackM,
    input.frontOverhangM,
    input.rearOverhangM,
    input.bodyWidthM,
    input.tireWidthM,
    input.sideProtrusionM,
    input.safetyMarginM,
    effectiveFrontDeg * lambda12_5,
    effectiveRearDeg * lambda12_5,
  );
  const innerRadiusAt12_5M = at12_5.regulationEnvelope?.innerRadiusM ?? null;
  const tailSwingAt12_5M = at12_5.regulationEnvelope?.tailSwingM ?? null;
  const innerPass = innerRadiusAt12_5M !== null && innerRadiusAt12_5M >= 5.3 - 1e-6;
  const tailSwingPass = tailSwingAt12_5M !== null && tailSwingAt12_5M <= tailSwingLimitM + 1e-6;

  return {
    applicable: true,
    outerPass,
    innerPass,
    tailSwingPass,
    overallPass: outerPass && innerPass && tailSwingPass,
    lambda12_5,
    innerRadiusAt12_5M,
    tailSwingAt12_5M,
    tailSwingLimitM,
  };
};

/** 主入口：计算全量三层口径转弯几何指标 */
export const calculateTurningGeometry = (input: TurningVehicleInput): TurningGeometryResult => {
  const issues = validateTurningInput(input);
  const hasError = issues.some((i) => i.level === 'error');
  const overallLengthM = input.frontOverhangM + input.wheelbaseM + input.rearOverhangM;

  if (hasError) {
    return {
      valid: false,
      issues,
      motionMode: 'straight',
      overallLengthM,
      effectiveFrontDeg: 0,
      effectiveRearDeg: 0,
      turnSign: 0,
      icrX: null,
      icrY: null,
      icrInsideTrack: false,
      idealAngles: {
        frontInnerDeg: null,
        frontOuterDeg: null,
        rearInnerDeg: null,
        rearOuterDeg: null,
        icrOnFrontWheel: false,
        icrOnRearWheel: false,
      },
      ackermannPct: null,
      reverseAckermannWarning: false,
      ackermannDeviationWarning: false,
      recommendedFrontInnerDeg: null,
      recommendedFrontOuterDeg: null,
      wheelOuterRadiusM: null,
      wheelInnerRadiusM: null,
      centerRadiusM: null,
      rearInnerRadiusM: null,
      curbRadiusM: null,
      regulationEnvelope: null,
      safetyEnvelope: null,
      gb1589: {
        applicable: false,
        outerPass: false,
        innerPass: false,
        tailSwingPass: false,
        overallPass: false,
        lambda12_5: null,
        innerRadiusAt12_5M: null,
        tailSwingAt12_5M: null,
        tailSwingLimitM: input.regVehicleClass === 'bus' ? 0.6 : 0.8,
      },
      innerWheelDiffM: null,
      crabAngleDeg: 0,
      crabSweptWidthM: null,
    };
  }

  let effectiveFrontDeg: number;
  let effectiveRearDeg: number;

  if (input.inputMode === 'pm_estimate') {
    effectiveFrontDeg = input.frontSteerDeg;
    if (input.steeringArch === '2ws') {
      effectiveRearDeg = 0;
    } else if (input.steeringArch === '4ws_opposite') {
      effectiveRearDeg = -Math.abs(input.rearSteerDeg) * (input.frontSteerDeg >= 0 ? 1 : -1);
    } else {
      effectiveRearDeg = Math.abs(input.rearSteerDeg) * (input.frontSteerDeg >= 0 ? 1 : -1);
    }
  } else {
    effectiveFrontDeg = computeEquivalentAxleDeg(input.frontInnerDeg, input.frontOuterDeg);
    effectiveRearDeg = computeEquivalentAxleDeg(input.rearInnerDeg, input.rearOuterDeg);
  }

  const kin = evalKinematics(
    input.wheelbaseM,
    input.frontTrackM,
    input.rearTrackM,
    input.frontOverhangM,
    input.rearOverhangM,
    input.bodyWidthM,
    input.tireWidthM,
    input.sideProtrusionM,
    input.safetyMarginM,
    effectiveFrontDeg,
    effectiveRearDeg,
  );

  // 工程精校模式：外前轮基准 ICR、推荐角与阿克曼率
  let ackermannPct: number | null = null;
  let reverseAckermannWarning = false;
  let ackermannDeviationWarning = false;
  let recommendedFrontInnerDeg: number | null = null;
  let recommendedFrontOuterDeg: number | null = null;

  if (input.inputMode === 'engineering' && kin.motionMode === 'turning') {
    const fo = input.frontOuterDeg;
    const fi = input.frontInnerDeg;
    if (Math.abs(fi) < Math.abs(fo) - 1e-6) {
      reverseAckermannWarning = true;
    }
    const tanFo = Math.tan(toRad(fo));
    const tanReq = Math.tan(toRad(effectiveRearDeg));
    const sf = fo >= 0 ? 1 : -1;
    const diffFo = tanFo - tanReq;
    if (Math.abs(diffFo) >= EPS_TAN) {
      const yIcrFo = (input.wheelbaseM - sf * (input.frontTrackM / 2) * tanFo) / diffFo;
      const xIcrFo = -yIcrFo * tanReq;
      const sFo = yIcrFo >= 0 ? 1 : -1;
      const denomFi = Math.abs(yIcrFo) - input.frontTrackM / 2;
      if (denomFi > EPS_ZERO) {
        const fiStar = toDeg(Math.atan((sFo * (input.wheelbaseM - xIcrFo)) / denomFi));
        recommendedFrontInnerDeg = fiStar;
        if (Math.abs(fiStar - fo) >= 0.1) {
          ackermannPct = ((fi - fo) / (fiStar - fo)) * 100;
          if (Math.abs(ackermannPct - 100) > 20) {
            ackermannDeviationWarning = true;
          }
        }
      }
    }

    // 同时提供以内前轮为基准推荐的外前轮角
    const tanFi = Math.tan(toRad(fi));
    const diffFi = tanFi - tanReq;
    if (Math.abs(diffFi) >= EPS_TAN) {
      const yIcrFi = (input.wheelbaseM + sf * (input.frontTrackM / 2) * tanFi) / diffFi;
      const xIcrFi = -yIcrFi * tanReq;
      const sFi = yIcrFi >= 0 ? 1 : -1;
      recommendedFrontOuterDeg = toDeg(
        Math.atan((sFi * (input.wheelbaseM - xIcrFi)) / (Math.abs(yIcrFi) + input.frontTrackM / 2)),
      );
    }
  }

  const gb1589 = evaluateGb1589(input, effectiveFrontDeg, effectiveRearDeg, kin.regulationEnvelope);

  return {
    valid: true,
    issues,
    ...kin,
    overallLengthM,
    effectiveFrontDeg,
    effectiveRearDeg,
    ackermannPct,
    reverseAckermannWarning,
    ackermannDeviationWarning,
    recommendedFrontInnerDeg,
    recommendedFrontOuterDeg,
    gb1589,
  };
};

// ===================== 反向求解器 =====================

export type ReverseSolveResult =
  | {
      status: 'solved';
      value: number;
      unit: 'deg' | 'm';
      warning?: string;
      secondaryValue?: number;
    }
  | {
      status: 'infeasible';
      minAchievable: number;
      maxAchievable: number;
      unit: 'm';
      reason: string;
    };

/** 子模式 A：已知 2WS 竞品标称半径（轮心 R_fo 或外廓 R_body,out）→ 反推等效前轮转角 δ_f ∈ [5°, 60°] */
export const solveFrontAngleFromRadius = (
  baseInput: TurningVehicleInput,
  targetRadiusM: number,
  caliber: 'wheel_outer' | 'body_outer',
): ReverseSolveResult => {
  const evalR = (deg: number): number => {
    const res = calculateTurningGeometry({
      ...baseInput,
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: deg,
      rearSteerDeg: 0,
    });
    return caliber === 'wheel_outer'
      ? (res.wheelOuterRadiusM ?? Infinity)
      : (res.regulationEnvelope?.outerRadiusM ?? Infinity);
  };

  const rAt5 = evalR(5);
  const rAt60 = evalR(60);
  if (targetRadiusM < rAt60 - 1e-6 || targetRadiusM > rAt5 + 1e-6) {
    return {
      status: 'infeasible',
      minAchievable: rAt60,
      maxAchievable: rAt5,
      unit: 'm',
      reason: `目标半径超出 2WS 物理可达范围 [${rAt60.toFixed(2)}m, ${rAt5.toFixed(2)}m]，请检查口径或是否含 4WS`,
    };
  }

  let lo = 5;
  let hi = 60;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (evalR(mid) > targetRadiusM) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const solvedDeg = (lo + hi) / 2;
  return {
    status: 'solved',
    value: solvedDeg,
    unit: 'deg',
    warning: solvedDeg > 50 ? '反推前轮转角超过 50°，该竞品可能采用了 4WS 或口径选错' : undefined,
  };
};

/** 子模式 B1：锁定当前转向配置与目标外廓半径 R_target → 反推最大允许轴距 L_max ∈ [0.5m, 15.0m] */
export const solveMaxWheelbaseForRadius = (
  baseInput: TurningVehicleInput,
  targetOuterRadiusM: number,
  envelope: EnvelopeMode = 'regulation',
): ReverseSolveResult => {
  const evalR = (wb: number): number => {
    const res = calculateTurningGeometry({ ...baseInput, wheelbaseM: wb });
    const env = envelope === 'safety' ? res.safetyEnvelope : res.regulationEnvelope;
    return env?.outerRadiusM ?? Infinity;
  };

  const rMin = evalR(0.5);
  const rMax = evalR(15.0);
  if (targetOuterRadiusM < rMin - 1e-6 || targetOuterRadiusM > rMax + 1e-6) {
    return {
      status: 'infeasible',
      minAchievable: rMin,
      maxAchievable: rMax,
      unit: 'm',
      reason: `目标半径超出轴距 [0.5m, 15.0m] 可达范围 [${rMin.toFixed(2)}m, ${rMax.toFixed(2)}m]`,
    };
  }

  let lo = 0.5;
  let hi = 15.0;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (evalR(mid) <= targetOuterRadiusM) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return { status: 'solved', value: (lo + hi) / 2, unit: 'm' };
};

/** 通用非单调一维求根：0.5° 粗网格扫描 + 极值精化 + 变号子区间二分，返回最小可行幅值根 */
const solveNonMonotonicAngle = (
  minDeg: number,
  maxDeg: number,
  stepDeg: number,
  targetVal: number,
  evalFn: (deg: number) => number,
  warningThresholdDeg?: number,
  warningMsg?: string,
): ReverseSolveResult => {
  const samples: Array<{ deg: number; val: number }> = [];
  for (let d = minDeg; d <= maxDeg + 1e-9; d += stepDeg) {
    const clamped = Math.min(d, maxDeg);
    samples.push({ deg: clamped, val: evalFn(clamped) });
  }

  let minVal = Infinity;
  let maxVal = -Infinity;
  let minIdx = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i].val;
    if (v < minVal) {
      minVal = v;
      minIdx = i;
    }
    if (v > maxVal) maxVal = v;
  }

  // 在极小值邻域做黄金分割精化真实的 minAchievable
  let gLo = samples[Math.max(0, minIdx - 1)].deg;
  let gHi = samples[Math.min(samples.length - 1, minIdx + 1)].deg;
  const phi = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 30; i++) {
    const c = gHi - phi * (gHi - gLo);
    const d = gLo + phi * (gHi - gLo);
    const fc = evalFn(c);
    const fd = evalFn(d);
    if (fc < minVal) minVal = fc;
    if (fd < minVal) minVal = fd;
    if (fc < fd) gHi = d;
    else gLo = c;
  }

  // 收集所有满足 val <= targetVal 的变号区间（或起点即满足）
  if (samples[0].val <= targetVal + 1e-6) {
    return { status: 'solved', value: samples[0].deg, unit: 'deg' };
  }

  const roots: number[] = [];
  for (let i = 0; i < samples.length - 1; i++) {
    const f0 = samples[i].val - targetVal;
    const f1 = samples[i + 1].val - targetVal;
    if (f0 * f1 <= 0) {
      let lo = samples[i].deg;
      let hi = samples[i + 1].deg;
      for (let iter = 0; iter < 50; iter++) {
        const mid = (lo + hi) / 2;
        const fm = evalFn(mid) - targetVal;
        if (f0 * fm <= 0) hi = mid;
        else lo = mid;
      }
      roots.push((lo + hi) / 2);
    }
  }

  if (roots.length === 0) {
    return {
      status: 'infeasible',
      minAchievable: minVal,
      maxAchievable: maxVal,
      unit: 'm',
      reason: `目标值 ${targetVal.toFixed(2)}m 不可达，当前可达范围 [${minVal.toFixed(2)}m, ${maxVal.toFixed(2)}m]`,
    };
  }

  // 默认取最小可行转角幅值的根
  roots.sort((a, b) => a - b);
  const best = roots[0];
  return {
    status: 'solved',
    value: best,
    unit: 'deg',
    secondaryValue: roots.length > 1 ? roots[1] : undefined,
    warning:
      warningThresholdDeg !== undefined && best > warningThresholdDeg ? warningMsg : undefined,
  };
};

/** 子模式 B2：锁定轴距与前轮极限转角 → 反推达标所需最小 4WS 后轮反相角 |δ_r,req| ∈ [0°, 45°] */
export const solveRequiredRearSteerForTarget = (
  baseInput: TurningVehicleInput,
  targetValueM: number,
  metric: 'outer_radius' | 'corridor_width' = 'outer_radius',
  envelope: EnvelopeMode = 'regulation',
): ReverseSolveResult => {
  const evalFn = (rearAbsDeg: number): number => {
    const res = calculateTurningGeometry({
      ...baseInput,
      inputMode: 'pm_estimate',
      steeringArch: rearAbsDeg === 0 ? '2ws' : '4ws_opposite',
      rearSteerDeg: -rearAbsDeg,
    });
    const env = envelope === 'safety' ? res.safetyEnvelope : res.regulationEnvelope;
    if (!env) return Infinity;
    return metric === 'outer_radius' ? env.outerRadiusM : env.corridorWidthM;
  };
  return solveNonMonotonicAngle(
    0,
    45,
    0.5,
    targetValueM,
    evalFn,
    15,
    '所需后轮反相角超过 15°，请注意底盘布置成本与车尾外摆风险',
  );
};

/** 子模式 B3：锁定轴距与 2WS → 反推达标所需前轮转角 δ_f,req ∈ [5°, 60°]（支持外廓半径或通道宽） */
export const solveRequiredFrontSteerForTarget = (
  baseInput: TurningVehicleInput,
  targetValueM: number,
  metric: 'outer_radius' | 'corridor_width' = 'outer_radius',
  envelope: EnvelopeMode = 'regulation',
): ReverseSolveResult => {
  const evalFn = (frontDeg: number): number => {
    const res = calculateTurningGeometry({
      ...baseInput,
      inputMode: 'pm_estimate',
      steeringArch: '2ws',
      frontSteerDeg: frontDeg,
      rearSteerDeg: 0,
    });
    const env = envelope === 'safety' ? res.safetyEnvelope : res.regulationEnvelope;
    if (!env) return Infinity;
    return metric === 'outer_radius' ? env.outerRadiusM : env.corridorWidthM;
  };
  return solveNonMonotonicAngle(
    5,
    60,
    0.5,
    targetValueM,
    evalFn,
    42,
    '所需前轮转角超过 42°，传统 2WS 前桥轮包布置困难，建议评估 4WS',
  );
};
