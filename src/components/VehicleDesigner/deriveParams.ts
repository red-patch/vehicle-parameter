import { parseTireDetails } from './parseParams';
import { calculateTurningGeometry } from '../../utils/turningGeometry';
import { cloneSensorKit, PRESET_ZYT_CLIXPILOT } from './sensorKit/presets';
import { validateSensorKitConfig } from './sensorKit/schema';
import type {
  BodyType,
  CargoUnitId,
  DerivedMetrics,
  RegulationProfileId,
  VehicleParams,
} from './types';

export const toRad = (deg: number): number => (deg * Math.PI) / 180;
export const toDeg = (rad: number): number => (rad * 180) / Math.PI;

export const clamp = (val: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, val));

export const BODY_TYPE_META: Record<
  BodyType,
  {
    label: string;
    cargoLabel: string;
    summary: string;
    defaultWallThickness: number;
    defaultAuxPowerW: number;
    wallDensityKgPerM2Mm: number;
  }
> = {
  logistics: {
    label: '干货物流厢',
    cargoLabel: '货厢',
    summary: '轻量化复合厢体，优先最大化容积与有效载重',
    defaultWallThickness: 30,
    defaultAuxPowerW: 120,
    wallDensityKgPerM2Mm: 0.42,
  },
  cold_chain: {
    label: '冷链保温厢',
    cargoLabel: '保温厢',
    summary: '加厚聚氨酯保温壁（70mm）+ 顶置冷机持续功耗',
    defaultWallThickness: 70,
    defaultAuxPowerW: 1400,
    wallDensityKgPerM2Mm: 0.56,
  },
  sweeper: {
    label: '无人清扫上装',
    cargoLabel: '水/垃圾箱',
    summary: '水箱与垃圾箱集成上装，风机/盘刷持续作业功耗高',
    defaultWallThickness: 12,
    defaultAuxPowerW: 2600,
    wallDensityKgPerM2Mm: 1.15,
  },
  retail: {
    label: '无人零售柜舱',
    cargoLabel: '展柜舱',
    summary: '多格口智能货柜 + 双侧取货屏与冷藏照明供电',
    defaultWallThickness: 45,
    defaultAuxPowerW: 850,
    wallDensityKgPerM2Mm: 0.58,
  },
  patrol: {
    label: '安防巡检设备舱',
    cargoLabel: '设备舱',
    summary: '轻量设备仓，侧重长续航巡航与低盲区高杆感知',
    defaultWallThickness: 20,
    defaultAuxPowerW: 450,
    wallDensityKgPerM2Mm: 0.48,
  },
};

export interface CargoUnitSpec {
  id: CargoUnitId;
  name: string;
  shortName: string;
  dimsMm: [number, number, number]; // [L, W, H]
  stackable: boolean;
}

export const CARGO_UNIT_SPECS: Record<CargoUnitId, CargoUnitSpec> = {
  cage: { id: 'cage', name: '国标快递笼车 (800×600×1700)', shortName: '快递笼车', dimsMm: [800, 600, 1700], stackable: false },
  tote: { id: 'tote', name: '电商周转箱 (600×400×350)', shortName: '周转箱', dimsMm: [600, 400, 350], stackable: true },
  eu_pallet: { id: 'eu_pallet', name: '欧标托盘 EPAL (1200×800×1200)', shortName: '欧标托盘', dimsMm: [1200, 800, 1200], stackable: false },
  cn_pallet: { id: 'cn_pallet', name: '国标托盘 (1200×1000×1200)', shortName: '国标托盘', dimsMm: [1200, 1000, 1200], stackable: false },
  cold_box: { id: 'cold_box', name: '冷链保温箱 (500×400×400)', shortName: '保温箱', dimsMm: [500, 400, 400], stackable: true },
};

export interface RegulationProfile {
  id: RegulationProfileId;
  name: string;
  description: string;
  maxLengthMm: number;
  maxWidthMm: number;
  maxHeightMm: number;
  maxSpeedKmh: number;
  maxTurnRadiusM: number;
  maxGvwKg: number;
}

export const REGULATION_PROFILES: Record<RegulationProfileId, RegulationProfile> = {
  non_motor: {
    id: 'non_motor',
    name: '非机动车道 / 园区',
    description: '参照多地功能型无人车非机动车道与封闭园区通行红线',
    maxLengthMm: 3800,
    maxWidthMm: 1500,
    maxHeightMm: 2200,
    maxSpeedKmh: 25,
    maxTurnRadiusM: 4.8,
    maxGvwKg: 2400,
  },
  urban_road: {
    id: 'urban_road',
    name: '城市公开道路城配',
    description: '城配微面/微卡级 L4 公开道路示范运营参考边界',
    maxLengthMm: 4800,
    maxWidthMm: 1850,
    maxHeightMm: 2550,
    maxSpeedKmh: 50,
    maxTurnRadiusM: 6.8,
    maxGvwKg: 3500,
  },
  gb1589: {
    id: 'gb1589',
    name: 'GB 1589 蓝牌轻卡',
    description: '国标轻型载货汽车外廓与总质量限值',
    maxLengthMm: 6000,
    maxWidthMm: 2550,
    maxHeightMm: 4000,
    maxSpeedKmh: 80,
    maxTurnRadiusM: 10.0,
    maxGvwKg: 4495,
  },
  custom: {
    id: 'custom',
    name: '自定义红线',
    description: '按项目自定义外廓、车速、转弯与总重约束',
    maxLengthMm: 4500,
    maxWidthMm: 1700,
    maxHeightMm: 2400,
    maxSpeedKmh: 40,
    maxTurnRadiusM: 6.0,
    maxGvwKg: 3000,
  },
};

export const deriveParams = (baseParams: VehicleParams): VehicleParams => {
  const tireDetails = parseTireDetails(baseParams.tireSpec || '');
  const tireWidth = tireDetails?.width ?? baseParams.tireWidth ?? 215;
  const overallWidth = Math.max(
    baseParams.cargoWidth,
    baseParams.chassisWidth || baseParams.overallWidth,
    (baseParams.trackWidth || 0) + tireWidth,
  );
  const cargoHeight = baseParams.overallHeight - baseParams.platformHeight;
  const frontModuleHeight = baseParams.sensorTopHeight - baseParams.platformHeight;
  const chassisOverhangRear = baseParams.chassisLength - baseParams.chassisOverhangFront - baseParams.wheelbase;
  const chassisEndPos = baseParams.chassisLength;
  const cargoEndPos = baseParams.frontModuleLength + baseParams.cargoGap + baseParams.cargoLength;
  const cargoRearOverhang = Math.max(0, cargoEndPos - chassisEndPos);
  const overallLength = Math.max(chassisEndPos, cargoEndPos);
  const innerCargoLength = Math.max(0, baseParams.cargoLength - 2 * baseParams.cargoWallThickness);
  const innerCargoWidth = Math.max(0, baseParams.cargoWidth - 2 * baseParams.cargoWallThickness);
  const innerCargoHeight = Math.max(0, cargoHeight - 2 * baseParams.cargoWallThickness);
  const innerCargoVolume = parseFloat(((innerCargoLength * innerCargoWidth * innerCargoHeight) / 1e9).toFixed(2));
  const breakoverAngle = parseFloat(
    toDeg(2 * Math.atan((2 * Math.max(50, baseParams.chassisGroundClearance)) / Math.max(500, baseParams.wheelbase))).toFixed(1),
  );

  return {
    ...baseParams,
    overallWidth,
    overallLength,
    actualOverallLength: overallLength,
    cargoHeight,
    frontModuleHeight,
    chassisOverhangRear,
    cargoRearOverhang,
    innerCargoLength,
    innerCargoWidth,
    innerCargoHeight,
    innerCargoVolume,
    tireWidth,
    breakoverAngle,
  };
};

export const DEFAULT_BASE_PARAMS: VehicleParams = {
  bodyType: 'logistics',
  regulationProfile: 'urban_road',
  cargoUnitType: 'cage',
  chassisLockMode: 'lockLength',
  lockEnvelope: false,
  volumeSolveAxis: 'length',
  customRegMaxLength: 4500,
  customRegMaxWidth: 1700,
  customRegMaxHeight: 2400,
  customRegMaxSpeed: 40,
  customRegMaxTurnRadius: 6.0,
  customRegMaxGvw: 3000,

  chassisLength: 3700,
  overallLength: 3700,
  overallWidth: 1600,
  overallHeight: 2250,
  sensorTopHeight: 2310,
  frontModuleLength: 320,
  wheelbase: 2200,
  trackWidth: 1320,
  wheelRadius: 327,
  chassisGroundClearance: 210,
  platformHeight: 750,
  chassisOverhangFront: 780,
  chassisWidth: 1400,
  tireSpec: '195/70R15LT',
  cargoLength: 3360,
  cargoWidth: 1580,
  cargoWallThickness: 30,
  frontMinGroundClearance: 415,
  rearMinGroundClearance: 310,
  cargoGap: 20,
  approachAngle: 28,
  departureAngle: 23.2,

  batteryKwh: 38,
  batteryEnergyDensity: 145,
  payloadKg: 1000,
  autonomousPowerW: 480,
  auxPowerW: 120,
  cruiseSpeedKmh: 30,
  dragCoeff: 0.46,
  rollingResistance: 0.012,
  drivetrainEfficiency: 0.88,
  usableSocRatio: 0.9,
  chassisMassOverrideKg: null,

  maxSteerAngleDeg: 36,
  isFourWheelSteer: false,
  motorPeakPowerKw: 45,
  motorPeakTorqueNm: 220,
  gearRatio: 9.8,
  targetMaxSpeedKmh: 45,

  lidarSetbackMm: 140,
  lidarVfovDownDeg: 22,
  hasFrontBlindLidar: false,

  chassisOverhangRear: 720,
  cargoRearOverhang: 0,
  cargoHeight: 0,
  frontModuleHeight: 0,
  innerCargoVolume: 0,
  innerCargoLength: 0,
  innerCargoWidth: 0,
  innerCargoHeight: 0,
  actualOverallLength: 0,
  tireWidth: 195,
  breakoverAngle: 0,
};

export const INITIAL_PARAMS: VehicleParams = deriveParams({
  ...DEFAULT_BASE_PARAMS,
  sensorKit: cloneSensorKit(PRESET_ZYT_CLIXPILOT),
});

/** 将历史存档 / 残缺对象安全补全并重新派生 */
export const normalizeParams = (partial?: Partial<VehicleParams> | null): VehicleParams => {
  const merged: VehicleParams = {
    ...DEFAULT_BASE_PARAMS,
    ...(partial ?? {}),
  };
  if (partial && 'sensorKit' in partial && partial.sensorKit !== undefined) {
    const check = validateSensorKitConfig(partial.sensorKit);
    if (check.ok) {
      merged.sensorKit = cloneSensorKit(check.data);
    } else {
      console.warn('[VehicleDesigner] sensorKit 校验失败，已降级为兼容模式:', check.error);
      merged.sensorKit = undefined;
    }
  } else {
    merged.sensorKit = undefined;
  }
  const tireDetails = parseTireDetails(merged.tireSpec || '');
  if (tireDetails && (!partial?.wheelRadius || partial.wheelRadius <= 0)) {
    merged.wheelRadius = tireDetails.radius;
  }
  return deriveParams(merged);
};

/** 计算五大耦合域全量工程派生指标（纯函数） */
export const deriveAllMetrics = (raw: VehicleParams): DerivedMetrics => {
  const p = deriveParams(raw);
  const meta = BODY_TYPE_META[p.bodyType] ?? BODY_TYPE_META.logistics;
  const tireWidth = p.tireWidth || parseTireDetails(p.tireSpec)?.width || 215;

  // 1. 几何衍生物
  const effectiveRearOverhang = Math.max(100, p.chassisOverhangRear + Math.max(0, p.cargoRearOverhang));
  const breakoverAngle = p.breakoverAngle;
  const minPlatformHeightByWheel = Math.round(p.wheelRadius * 2 + 80);

  // 2. 电池包、质量与轴荷分配
  const batteryMassKg = Math.round((p.batteryKwh * 1000) / Math.max(80, p.batteryEnergyDensity));
  const packFootprintM2 = Math.max(0.8, (p.wheelbase / 1000) * (p.chassisWidth / 1000) * 0.62);
  const batteryPackThicknessMm = clamp(Math.round(90 + (p.batteryKwh / packFootprintM2) * 5.8), 105, 340);
  const minPlatformHeightByBattery = Math.round(p.chassisGroundClearance + batteryPackThicknessMm + 80);

  const chassisMassKg = p.chassisMassOverrideKg != null && p.chassisMassOverrideKg > 0
    ? Math.round(p.chassisMassOverrideKg)
    : Math.round(280 + (p.chassisLength / 1000) * 85 + (p.chassisWidth / 1000) * 60);

  const cLm = p.cargoLength / 1000;
  const cWm = p.cargoWidth / 1000;
  const cHm = Math.max(0.4, p.cargoHeight / 1000);
  const surfaceAreaM2 = 2 * (cLm * cWm + cLm * cHm + cWm * cHm);
  const bodyMassKg = Math.round(
    65 + surfaceAreaM2 * Math.max(5, p.cargoWallThickness) * meta.wallDensityKgPerM2Mm,
  );
  const sensorKitMassKg = p.hasFrontBlindLidar ? 52 : 44;
  const curbWeightKg = chassisMassKg + bodyMassKg + batteryMassKg + sensorKitMassKg;
  const gvwKg = curbWeightKg + p.payloadKg;

  // 质心位置（以前轴中心为原点 x = 0，向车尾为正）
  const frontAxleToBumper = p.chassisOverhangFront;
  const chassisCgX = (p.chassisLength / 2) - frontAxleToBumper;
  const batteryCgX = p.wheelbase * 0.5;
  const sensorCgX = (p.frontModuleLength / 2) - frontAxleToBumper;
  const cargoCenterFromFront = p.frontModuleLength + p.cargoGap + p.cargoLength / 2;
  const cargoCgX = cargoCenterFromFront - frontAxleToBumper;
  const payloadCgX = cargoCgX;

  const momentX =
    chassisMassKg * chassisCgX +
    batteryMassKg * batteryCgX +
    sensorKitMassKg * sensorCgX +
    bodyMassKg * cargoCgX +
    p.payloadKg * payloadCgX;
  const cgXFromFrontAxleMm = Math.round(momentX / Math.max(1, gvwKg));
  const rearAxleLoadRatio = clamp(cgXFromFrontAxleMm / Math.max(500, p.wheelbase), 0.15, 0.85);
  const frontAxleLoadRatio = 1 - rearAxleLoadRatio;

  const cgHeightMm = Math.round(
    (chassisMassKg * (p.chassisGroundClearance + 140) +
      batteryMassKg * (p.chassisGroundClearance + batteryPackThicknessMm / 2) +
      sensorKitMassKg * (p.platformHeight + p.frontModuleHeight * 0.55) +
      (bodyMassKg + p.payloadKg) * (p.platformHeight + p.cargoHeight * 0.45)) /
      Math.max(1, gvwKg),
  );

  // 3. 三电能耗与续航
  const vMs = Math.max(1, p.cruiseSpeedKmh) / 3.6;
  const g = 9.81;
  const rhoAir = 1.225;
  const frontalAreaM2 = parseFloat(((p.overallWidth / 1000) * (p.overallHeight / 1000) * 0.88).toFixed(2));
  const rollForceN = gvwKg * g * p.rollingResistance;
  const aeroForceN = 0.5 * rhoAir * p.dragCoeff * frontalAreaM2 * vMs * vMs;
  const wheelPowerW = (rollForceN + aeroForceN) * vMs;
  const drivePowerKw = parseFloat((wheelPowerW / Math.max(0.5, p.drivetrainEfficiency) / 1000).toFixed(2));
  const nonDriveKw = (p.autonomousPowerW + p.auxPowerW) / 1000;
  const totalPowerKw = parseFloat((drivePowerKw + nonDriveKw).toFixed(2));
  const usableKwh = p.batteryKwh * clamp(p.usableSocRatio, 0.5, 1);
  const operatingHours = parseFloat((usableKwh / Math.max(0.1, totalPowerKw)).toFixed(1));
  const estimatedRangeKm = Math.round(operatingHours * p.cruiseSpeedKmh);
  const energyPer100Km = parseFloat(((totalPowerKw / Math.max(1, p.cruiseSpeedKmh)) * 100).toFixed(1));
  const autonomousEnergySharePct = Math.round(((p.autonomousPowerW / 1000) / Math.max(0.05, totalPowerKw)) * 100);

  // 4. 机动性与动力性（统一接入高精度运动学引擎 turningGeometry.ts，4WS 默认对称反相）
  const steerDeg = clamp(p.maxSteerAngleDeg, 10, 55);
  const wbM = Math.max(0.8, p.wheelbase / 1000);
  const trackM = Math.max(0.5, p.trackWidth / 1000);
  const wM = Math.max(0.8, p.overallWidth / 1000);
  const ohFM = Math.max(0, p.chassisOverhangFront / 1000);
  const ohRM = Math.max(0, effectiveRearOverhang / 1000);
  const turnGeo = calculateTurningGeometry({
    name: 'designer',
    presetId: 'unmanned_campus',
    wheelbaseM: wbM,
    frontTrackM: trackM,
    rearTrackM: trackM,
    frontOverhangM: ohFM,
    rearOverhangM: ohRM,
    bodyWidthM: wM,
    tireWidthM: tireWidth / 1000,
    sideProtrusionM: 0,
    safetyMarginM: 0.15,
    regVehicleClass: 'truck',
    inputMode: 'pm_estimate',
    steeringArch: p.isFourWheelSteer ? '4ws_opposite' : '2ws',
    frontSteerDeg: steerDeg,
    rearSteerDeg: p.isFourWheelSteer ? -steerDeg : 0,
    frontInnerDeg: 0,
    frontOuterDeg: 0,
    rearInnerDeg: 0,
    rearOuterDeg: 0,
  });
  const turningRadiusCenterM = parseFloat((turnGeo.centerRadiusM ?? 0).toFixed(2));
  const turningRadiusWheelOuterM = parseFloat((turnGeo.wheelOuterRadiusM ?? 0).toFixed(2));
  const turningRadiusBodyOuterM = parseFloat((turnGeo.regulationEnvelope?.outerRadiusM ?? 0).toFixed(2));
  const turningRadiusOuterM = turningRadiusBodyOuterM;
  const turningRadiusInnerM = parseFloat((turnGeo.regulationEnvelope?.innerRadiusM ?? 0).toFixed(2));
  const uTurnCorridorM = parseFloat((turnGeo.regulationEnvelope?.corridorWidthM ?? 0).toFixed(2));

  const wheelRadiusM = Math.max(0.15, p.wheelRadius / 1000);
  const wheelForceN = (p.motorPeakTorqueNm * p.gearRatio * p.drivetrainEfficiency) / wheelRadiusM;
  const sinTheta = clamp(wheelForceN / Math.max(1, gvwKg * g) - p.rollingResistance, 0, 0.55);
  const maxGradePct = Math.round(Math.tan(Math.asin(sinTheta)) * 100);
  // 按电机额定转速上限估算理论极速（假设电机最高转速 7500 rpm）
  const wheelRpmAt7500 = 7500 / Math.max(1, p.gearRatio);
  const rpmLimitedSpeed = (wheelRpmAt7500 * 2 * Math.PI * wheelRadiusM * 60) / 1000;
  const theoreticalMaxSpeedKmh = Math.round(Math.min(rpmLimitedSpeed, p.targetMaxSpeedKmh * 1.15));
  const staticStabilityFactor = parseFloat((p.trackWidth / Math.max(200, 2 * cgHeightMm)).toFixed(2));

  // 5. L4 感知盲区
  const lidarHeightMm = p.sensorTopHeight;
  const hoodEdgeH = p.platformHeight + Math.min(Math.max(180, p.frontModuleHeight * 0.45), 440);
  const hoodBlockAngleDeg =
    p.lidarSetbackMm > 0
      ? parseFloat(toDeg(Math.atan2(Math.max(40, lidarHeightMm - hoodEdgeH), p.lidarSetbackMm)).toFixed(1))
      : 85;
  const effectiveDownAngleDeg = parseFloat(Math.min(p.lidarVfovDownDeg, hoodBlockAngleDeg).toFixed(1));
  const rawBlindM = Math.max(0, (lidarHeightMm / Math.tan(toRad(Math.max(3, effectiveDownAngleDeg))) - p.lidarSetbackMm) / 1000);
  const frontBlindSpotM = p.hasFrontBlindLidar
    ? parseFloat(Math.min(rawBlindM, Math.max(0.25, (p.platformHeight / 1000) * 0.55)).toFixed(2))
    : parseFloat(rawBlindM.toFixed(2));

  const rearLidarBlocked = p.overallHeight > p.sensorTopHeight + 20;
  const rearDeltaH = Math.max(0, p.overallHeight - p.sensorTopHeight);
  const rearHorizDist = Math.max(80, p.frontModuleLength - p.lidarSetbackMm + p.cargoGap);
  const rearBlockedAngleDeg = rearLidarBlocked
    ? parseFloat(toDeg(Math.atan2(rearDeltaH, rearHorizDist)).toFixed(1))
    : 0;

  // 6. 标准载具最优装载排布
  const unit = CARGO_UNIT_SPECS[p.cargoUnitType] ?? CARGO_UNIT_SPECS.cage;
  const [uL, uW, uH] = unit.dimsMm;
  const layers = unit.stackable
    ? Math.max(0, Math.floor(p.innerCargoHeight / uH))
    : p.innerCargoHeight >= uH
      ? 1
      : 0;

  const colsA = Math.floor(p.innerCargoLength / uL);
  const rowsA = Math.floor(p.innerCargoWidth / uW);
  const totalA = colsA * rowsA * layers;

  const colsB = Math.floor(p.innerCargoLength / uW);
  const rowsB = Math.floor(p.innerCargoWidth / uL);
  const totalB = colsB * rowsB * layers;

  const packingRotated = totalB > totalA;
  const packingCols = packingRotated ? colsB : colsA;
  const packingRows = packingRotated ? rowsB : rowsA;
  const packingTotal = Math.max(totalA, totalB);
  const unitVolM3 = (uL * uW * uH) / 1e9;
  const packingUtilizationPct = p.innerCargoVolume > 0
    ? clamp(Math.round(((packingTotal * unitVolM3) / p.innerCargoVolume) * 100), 0, 100)
    : 0;

  return {
    tireWidth,
    effectiveRearOverhang,
    breakoverAngle,
    minPlatformHeightByWheel,
    minPlatformHeightByBattery,
    wheelbaseTrackRatio: parseFloat((p.wheelbase / Math.max(1, p.trackWidth)).toFixed(2)),
    widthOverhangMm: Math.max(0, p.cargoWidth - (p.chassisWidth || p.cargoWidth)),

    batteryMassKg,
    batteryPackThicknessMm,
    chassisMassKg,
    bodyMassKg,
    sensorKitMassKg,
    curbWeightKg,
    gvwKg,
    frontAxleLoadRatio: parseFloat(frontAxleLoadRatio.toFixed(2)),
    rearAxleLoadRatio: parseFloat(rearAxleLoadRatio.toFixed(2)),
    cgHeightMm,
    cgXFromFrontAxleMm,

    frontalAreaM2,
    drivePowerKw,
    totalPowerKw,
    energyPer100Km,
    estimatedRangeKm,
    operatingHours,
    autonomousEnergySharePct,

    turningRadiusCenterM,
    turningRadiusWheelOuterM,
    turningRadiusBodyOuterM,
    turningRadiusOuterM,
    turningRadiusInnerM,
    uTurnCorridorM,
    maxGradePct,
    theoreticalMaxSpeedKmh,
    staticStabilityFactor,

    lidarHeightMm,
    hoodBlockAngleDeg,
    effectiveDownAngleDeg,
    frontBlindSpotM,
    rearLidarBlocked,
    rearBlockedAngleDeg,

    packingCols,
    packingRows,
    packingLayers: layers,
    packingTotal,
    packingUtilizationPct,
    packingRotated,
    unitDimsMm: unit.dimsMm,
  };
};
