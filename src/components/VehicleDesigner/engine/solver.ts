import {
  BODY_TYPE_META,
  clamp,
  deriveAllMetrics,
  deriveParams,
  toDeg,
  toRad,
} from '../deriveParams';
import { parseTireDetails } from '../parseParams';
import type { DerivedMetrics, LinkageDelta, VehicleParams } from '../types';

export interface ParamLabelMeta {
  label: string;
  unit?: string;
}

export const PARAM_LABELS: Record<string, ParamLabelMeta> = {
  bodyType: { label: '上装形态' },
  regulationProfile: { label: '法规场景' },
  cargoUnitType: { label: '标准载具' },
  chassisLockMode: { label: '底盘锁定策略' },
  lockEnvelope: { label: '锁定外廓红线' },
  chassisLength: { label: '底盘长度', unit: 'mm' },
  overallLength: { label: '整车总长', unit: 'mm' },
  actualOverallLength: { label: '实际总长', unit: 'mm' },
  overallWidth: { label: '整车宽度', unit: 'mm' },
  overallHeight: { label: '整车高度', unit: 'mm' },
  sensorTopHeight: { label: '主雷达/智驾顶高', unit: 'mm' },
  frontModuleLength: { label: '智驾前舱长度', unit: 'mm' },
  wheelbase: { label: '轴距', unit: 'mm' },
  trackWidth: { label: '轮距', unit: 'mm' },
  wheelRadius: { label: '车轮滚动半径', unit: 'mm' },
  chassisGroundClearance: { label: '底盘最小离地间隙', unit: 'mm' },
  platformHeight: { label: '货台离地高度', unit: 'mm' },
  chassisOverhangFront: { label: '前悬长度', unit: 'mm' },
  chassisOverhangRear: { label: '后悬长度', unit: 'mm' },
  chassisWidth: { label: '底盘车架宽', unit: 'mm' },
  tireSpec: { label: '轮胎规格' },
  cargoLength: { label: '货厢外长', unit: 'mm' },
  cargoWidth: { label: '货厢外宽', unit: 'mm' },
  cargoHeight: { label: '货厢外高', unit: 'mm' },
  cargoWallThickness: { label: '货厢壁厚', unit: 'mm' },
  cargoGap: { label: '智驾-货厢间隙', unit: 'mm' },
  cargoRearOverhang: { label: '货厢尾部超出', unit: 'mm' },
  innerCargoVolume: { label: '货厢内空容积', unit: 'm³' },
  approachAngle: { label: '接近角 α', unit: '°' },
  departureAngle: { label: '离去角 β', unit: '°' },
  breakoverAngle: { label: '纵向通过角', unit: '°' },
  frontMinGroundClearance: { label: '前最低点离地', unit: 'mm' },
  rearMinGroundClearance: { label: '后最低点离地', unit: 'mm' },
  batteryKwh: { label: '电池电量', unit: 'kWh' },
  batteryEnergyDensity: { label: 'Pack 能量密度', unit: 'Wh/kg' },
  payloadKg: { label: '额定载重', unit: 'kg' },
  autonomousPowerW: { label: 'L4 智驾功耗', unit: 'W' },
  auxPowerW: { label: '上装附属功耗', unit: 'W' },
  cruiseSpeedKmh: { label: '典型运营车速', unit: 'km/h' },
  dragCoeff: { label: '风阻系数 Cd' },
  rollingResistance: { label: '滚阻系数 f' },
  drivetrainEfficiency: { label: '传动效率' },
  usableSocRatio: { label: '可用 SOC 比例' },
  maxSteerAngleDeg: { label: '前轮最大转角', unit: '°' },
  isFourWheelSteer: { label: '四轮转向 (4WS)' },
  motorPeakPowerKw: { label: '电机峰值功率', unit: 'kW' },
  motorPeakTorqueNm: { label: '电机峰值扭矩', unit: 'N·m' },
  gearRatio: { label: '主减速比' },
  targetMaxSpeedKmh: { label: '最高设计车速', unit: 'km/h' },
  lidarSetbackMm: { label: '主雷达前缘退缩', unit: 'mm' },
  lidarVfovDownDeg: { label: '主雷达下视 VFOV', unit: '°' },
  hasFrontBlindLidar: { label: '前向近场补盲' },
  // 派生指标展示名
  batteryMassKg: { label: '电池包重量', unit: 'kg' },
  batteryPackThicknessMm: { label: '电池包估算厚度', unit: 'mm' },
  curbWeightKg: { label: '整备质量', unit: 'kg' },
  gvwKg: { label: '满载总重', unit: 'kg' },
  estimatedRangeKm: { label: '预估满载续航', unit: 'km' },
  turningRadiusOuterM: { label: '最小外轮转弯半径', unit: 'm' },
  maxGradePct: { label: '最大爬坡度', unit: '%' },
  frontBlindSpotM: { label: '车头近场盲区', unit: 'm' },
  packingTotal: { label: '标准载具装入数', unit: '件' },
};

const TRACKED_PARAM_KEYS: Array<keyof VehicleParams> = [
  'chassisLength',
  'wheelbase',
  'chassisOverhangFront',
  'chassisOverhangRear',
  'cargoLength',
  'cargoWidth',
  'cargoHeight',
  'cargoWallThickness',
  'cargoRearOverhang',
  'overallLength',
  'overallWidth',
  'overallHeight',
  'innerCargoVolume',
  'wheelRadius',
  'approachAngle',
  'departureAngle',
  'frontMinGroundClearance',
  'rearMinGroundClearance',
  'breakoverAngle',
  'auxPowerW',
];

const TRACKED_METRIC_KEYS: Array<keyof DerivedMetrics> = [
  'batteryMassKg',
  'batteryPackThicknessMm',
  'curbWeightKg',
  'gvwKg',
  'estimatedRangeKm',
  'turningRadiusOuterM',
  'maxGradePct',
  'frontBlindSpotM',
  'packingTotal',
];

const formatNum = (val: unknown): string | number => {
  if (typeof val === 'number') {
    return Number.isInteger(val) ? val : parseFloat(val.toFixed(2));
  }
  return String(val ?? '');
};

export interface MasterAngleModes {
  front?: 'angle' | 'clearance';
  rear?: 'angle' | 'clearance';
}

export interface SolveResult {
  next: VehicleParams;
  derived: DerivedMetrics;
  deltas: LinkageDelta[];
}

function buildDeltas(
  prev: VehicleParams,
  prevDerived: DerivedMetrics,
  next: VehicleParams,
  nextDerived: DerivedMetrics,
  editedKey: string,
  reason: string,
): LinkageDelta[] {
  const deltas: LinkageDelta[] = [];

  for (const k of TRACKED_PARAM_KEYS) {
    if (k === editedKey) continue;
    const oldVal = prev[k];
    const newVal = next[k];
    if (typeof oldVal === 'number' && typeof newVal === 'number') {
      if (Math.abs(oldVal - newVal) >= 0.01) {
        const meta = PARAM_LABELS[k] ?? { label: k };
        deltas.push({
          key: k,
          label: meta.label,
          prev: formatNum(oldVal),
          next: formatNum(newVal),
          unit: meta.unit,
          reason,
        });
      }
    }
  }

  for (const k of TRACKED_METRIC_KEYS) {
    if (k === editedKey) continue;
    const oldVal = prevDerived[k];
    const newVal = nextDerived[k];
    if (typeof oldVal === 'number' && typeof newVal === 'number') {
      if (Math.abs(oldVal - newVal) >= 0.01) {
        const meta = PARAM_LABELS[k] ?? { label: k };
        deltas.push({
          key: k,
          label: meta.label,
          prev: formatNum(oldVal),
          next: formatNum(newVal),
          unit: meta.unit,
          reason,
          isDerived: true,
        });
      }
    }
  }

  return deltas;
}

/**
 * 统一的参数求解器：
 * 1. 处理纵向底盘锁（lockLength / lockOverhangs）与外廓红线锁（lockEnvelope）
 * 2. 彻底闭合接近角/前低点/前悬 & 离去角/后低点/有效后悬的双向三角关系
 * 3. 支持轮胎规格→轮径/胎宽、上装形态→壁厚与附属功耗联动
 * 4. 返回完整的因果变动清单 deltas
 */
export function applyParamEdit(
  prev: VehicleParams,
  key: keyof VehicleParams,
  value: number | string | boolean | null,
  masterAngles: MasterAngleModes = {},
): SolveResult {
  const prevDerived = deriveAllMetrics(prev);
  const working: VehicleParams = { ...prev, [key]: value } as VehicleParams;
  const editedMeta = PARAM_LABELS[key] ?? { label: String(key) };
  let reason = `由「${editedMeta.label}」联动更新`;

  // 1. 轮胎规格变更 → 同步轮径与胎宽
  if (key === 'tireSpec' && typeof value === 'string') {
    const details = parseTireDetails(value);
    if (details) {
      working.wheelRadius = details.radius;
      working.tireWidth = details.width;
      reason = `由轮胎规格「${value}」自动解析轮径与胎宽`;
    }
  }

  // 2. 切换上装形态 → 自动联动典型壁厚与上装功耗
  if (key === 'bodyType' && typeof value === 'string' && value in BODY_TYPE_META) {
    const meta = BODY_TYPE_META[value as VehicleParams['bodyType']];
    working.cargoWallThickness = meta.defaultWallThickness;
    working.auxPowerW = meta.defaultAuxPowerW;
    reason = `切换为「${meta.label}」联动壁厚与功耗`;
  }

  // 3. 纵向底盘约束求解
  if (key === 'chassisLength' && typeof value === 'number') {
    if (working.chassisLockMode === 'lockOverhangs') {
      working.wheelbase = clamp(value - working.chassisOverhangFront - prev.chassisOverhangRear, 1400, 4500);
    }
  } else if (key === 'wheelbase' && typeof value === 'number') {
    if (working.chassisLockMode === 'lockOverhangs') {
      working.chassisLength = Math.max(2400, working.chassisOverhangFront + value + prev.chassisOverhangRear);
    }
  } else if (key === 'chassisOverhangFront' && typeof value === 'number') {
    if (working.chassisLockMode === 'lockOverhangs') {
      working.chassisLength = Math.max(2400, value + working.wheelbase + prev.chassisOverhangRear);
    }
  } else if (key === 'chassisOverhangRear' && typeof value === 'number') {
    if (working.chassisLockMode === 'lockLength') {
      working.wheelbase = clamp(working.chassisLength - working.chassisOverhangFront - value, 1400, 4500);
    } else {
      working.chassisLength = Math.max(2400, working.chassisOverhangFront + working.wheelbase + value);
    }
  }

  // 4. 货厢尾部超出显式调整 → 反算货厢长度
  if (key === 'cargoRearOverhang' && typeof value === 'number') {
    working.cargoLength = Math.max(1200, working.chassisLength - working.frontModuleLength - working.cargoGap + value);
  }

  // 5. 锁定外廓红线（lockEnvelope）：前舱或间隙增加时自动压缩货厢长度保持总长不突破
  if (working.lockEnvelope && (key === 'frontModuleLength' || key === 'cargoGap')) {
    const prevTotal = Math.max(prev.actualOverallLength, prev.chassisLength);
    working.cargoLength = Math.max(1200, prevTotal - working.frontModuleLength - working.cargoGap);
    reason = '外廓红线已锁定，自动回退货厢长';
  }

  // 先派生一次拿到最新后悬与货厢尾部超出
  let next = deriveParams(working);

  // 6. 闭合姿态角双向关系（修复旧版后悬/轴距变动不联动离去角的缺陷）
  const frontMaster = masterAngles.front ?? 'clearance';
  const rearMaster = masterAngles.rear ?? 'clearance';
  const effectiveRearOverhang = Math.max(100, next.chassisOverhangRear + next.cargoRearOverhang);

  if (key === 'approachAngle' && typeof value === 'number' && value > 0) {
    next.frontMinGroundClearance = Math.round(next.chassisOverhangFront * Math.tan(toRad(value)));
  } else if (key === 'frontMinGroundClearance' && typeof value === 'number') {
    next.approachAngle = parseFloat(toDeg(Math.atan2(value, Math.max(100, next.chassisOverhangFront))).toFixed(1));
  } else if (key === 'departureAngle' && typeof value === 'number' && value > 0) {
    next.rearMinGroundClearance = Math.round(effectiveRearOverhang * Math.tan(toRad(value)));
  } else if (key === 'rearMinGroundClearance' && typeof value === 'number') {
    next.departureAngle = parseFloat(toDeg(Math.atan2(value, effectiveRearOverhang)).toFixed(1));
  } else {
    // 非直接改角度/离地高度时，检查前悬或有效后悬是否改变并自动闭合更新
    if (Math.abs(next.chassisOverhangFront - prev.chassisOverhangFront) >= 1) {
      if (frontMaster === 'angle') {
        next.frontMinGroundClearance = Math.round(next.chassisOverhangFront * Math.tan(toRad(next.approachAngle)));
      } else {
        next.approachAngle = parseFloat(
          toDeg(Math.atan2(next.frontMinGroundClearance, Math.max(100, next.chassisOverhangFront))).toFixed(1),
        );
      }
    }
    const prevEffRear = Math.max(100, prev.chassisOverhangRear + prev.cargoRearOverhang);
    if (Math.abs(effectiveRearOverhang - prevEffRear) >= 1) {
      if (rearMaster === 'angle') {
        next.rearMinGroundClearance = Math.round(effectiveRearOverhang * Math.tan(toRad(next.departureAngle)));
      } else {
        next.departureAngle = parseFloat(
          toDeg(Math.atan2(next.rearMinGroundClearance, effectiveRearOverhang)).toFixed(1),
        );
      }
    }
  }

  next = deriveParams(next);
  const nextDerived = deriveAllMetrics(next);
  const deltas = buildDeltas(prev, prevDerived, next, nextDerived, String(key), reason);

  return { next, derived: nextDerived, deltas };
}

/** 根据目标内空容积（m³）按选定轴向反推货厢尺寸 */
export function applyTargetVolume(prev: VehicleParams, targetVolumeM3: number): SolveResult {
  const safeTargetM3 = clamp(targetVolumeM3, 0.5, 25);
  const wall2 = 2 * prev.cargoWallThickness;
  const targetMm3 = safeTargetM3 * 1e9;
  const innerL = Math.max(500, prev.innerCargoLength);
  const innerW = Math.max(500, prev.innerCargoWidth);
  const innerH = Math.max(500, prev.innerCargoHeight);

  if (prev.volumeSolveAxis === 'height') {
    const neededInnerH = targetMm3 / (innerL * innerW);
    const neededOverallH = clamp(Math.round(prev.platformHeight + neededInnerH + wall2), 1800, 3400);
    return applyParamEdit(prev, 'overallHeight', neededOverallH);
  }
  if (prev.volumeSolveAxis === 'width') {
    const neededInnerW = targetMm3 / (innerL * innerH);
    const neededCargoW = clamp(Math.round(neededInnerW + wall2), 1100, 2550);
    return applyParamEdit(prev, 'cargoWidth', neededCargoW);
  }
  const neededInnerL = targetMm3 / (innerW * innerH);
  const neededCargoL = clamp(Math.round(neededInnerL + wall2), 1500, 5200);
  return applyParamEdit(prev, 'cargoLength', neededCargoL);
}
