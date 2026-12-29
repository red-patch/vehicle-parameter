import { rampFields, slotFields } from './surveyFields';
import { chassis, lipOnFloor, noTailgate, motion, plainDockMode, rampEnd, slotMode, tailgateOnTopMode } from './ramp';
import { armAngle, liftFromAngle } from './linkage';
import {
  getDoorOpenTiming,
  getMaxDoorAngleDeg,
  getTargetDoorOpenAngleDeg,
  isSwingDoor,
  resolveDoorPrepPitchDeg,
} from './rearDoor';
// 月台适配运动学求解器（纯 TypeScript，零 Three.js 依赖）
// 所有板件统一以上表面（通行承载面）为局部 Z=0 基准，厚度与加强筋沿局部 -Z 延伸。
// 坡角统一沿 +X（仓内→车辆）定义：水平 0°，上倾正、下倾负。

import {
  clamp,
  degToRad,
  lerp,
  makePairKey,
  makePitchTransform,
  makeYawPitchTransform,
  smoothstep01,
  transformPoint,
} from './math3d';
import {
  CRITICAL_GEOMETRY_FIELDS,
  type DataQuality,
  type DockFitScenario,
  type DockParamGroup,
  type DockPoseSnapshot,
  type FreeDebugOverrides,
  type MotionPhaseId,
  type MotionTimeline,
  type TimelinePhaseSegment,
  type Vec3Tuple,
} from './types';

/** 获取某字段的生效数据质量（字段覆盖 > 分组覆盖 > 场景默认） */
export function getFieldQuality(scenario: DockFitScenario, fieldKey: string): DataQuality {
  const meta = scenario.fieldMeta[fieldKey];
  if (meta) return meta.quality;
  const group = fieldKey.split('.')[0] as DockParamGroup;
  const grp = scenario.groupQuality[group];
  if (grp) return grp;
  return scenario.defaultQuality;
}

/** 获取字段来源备注 */
export function getFieldSource(scenario: DockFitScenario, fieldKey: string): string | undefined {
  return scenario.fieldMeta[fieldKey]?.source;
}

/**
 * 未知不填零：若字段为 null 或质量为 'unknown'，标记为占位示意，并返回显式 fallback 用于可视化预览。
 */
export function resolveNumericValue(
  raw: number | null | undefined,
  fallback: number,
  fieldKey: string,
  schematicCollector?: string[],
): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (schematicCollector) schematicCollector.push(fieldKey);
  return fallback;
}

function facilityFields(s: DockFitScenario) {
  return [
    ...(s.bay.rampHeightMm
      ? [...rampFields, ['vehicle.rearOverhangMm', '后悬'], ['vehicle.wheelRadiusMm', '车轮半径']]
      : []),
    ...(slotMode(s) ? slotFields : []),
  ];
}
/** 检查缺失的关键几何量白名单 */
export function collectMissingCriticalFields(scenario: DockFitScenario): string[] {
  const readValue = (key: string): number | null => {
    switch (key) {
      case 'bay.dockHeightMm':
        return scenario.bay.dockHeightMm;
      case 'deck.lengthMm':
        return scenario.deck.lengthMm;
      case 'deck.setbackMm':
        return scenario.deck.setbackMm;
      case 'deck.measuredHingeXMm':
        return scenario.deck.measuredHingeXMm;
      case 'deck.pitchDeg':
        return scenario.deck.pitchDeg;
      case 'vehicle.cargoFloorHeightMm':
        return scenario.vehicle.cargoFloorHeightMm;
      case 'vehicle.parkingDistanceMm':
        return scenario.vehicle.parkingDistanceMm;
      case 'tailgate.lengthMm':
        return scenario.tailgate.lengthMm;
      case 'tailgate.liftOffsetMm':
        return scenario.tailgate.liftOffsetMm;
      case 'tailgate.pitchDeg':
        return scenario.tailgate.pitchDeg;
      case 'lip.lengthMm':
        return scenario.lip.lengthMm;
      case 'lip.flipAngleDeg':
        return scenario.lip.flipAngleDeg;
      default:
        return null;
    }
  };

  const isFieldMissing = (key: string): boolean => {
    const val = readValue(key);
    if (val === null || !Number.isFinite(val)) return true;
    return getFieldQuality(scenario, key) === 'unknown';
  };

  const missing: string[] = [];
  const isPlain = plainDockMode(scenario);
  for (const def of CRITICAL_GEOMETRY_FIELDS) {
    if (isPlain && (def.key.startsWith('deck.') || def.key.startsWith('lip.'))) continue;
    if (noTailgate(scenario) && def.key.startsWith('tailgate.')) continue;
    if (def.scenarioOnly && def.scenarioOnly !== scenario.scenarioType && !lipOnFloor(scenario)) continue;
    const primaryMissing = isFieldMissing(def.key);
    const altSatisfied = def.altKey ? !isFieldMissing(def.altKey) : false;
    if (primaryMissing && !altSatisfied) {
      missing.push(def.label);
    }
  }
  for (const [key, label] of facilityFields(scenario)) {
    const [group, field] = key.split('.');
    const value = Reflect.get(scenario[group as DockParamGroup], field);
    if ((value !== undefined && !Number.isFinite(value)) || getFieldQuality(scenario, key) === 'unknown')
      missing.push(label);
  }
  return missing;
}

/** 统计当前场景中估算与未知字段数（按核心几何量与可配置项） */
export function countQualityFields(scenario: DockFitScenario): {
  estimatedCount: number;
  unknownCount: number;
} {
  const isPlain = plainDockMode(scenario);
  const keys = [
    ...facilityFields(scenario).map(([key]) => key),
    'bay.dockHeightMm',
    'bay.openingWidthMm',
    ...(isPlain
      ? []
      : [
          'deck.lengthMm',
          'deck.widthMm',
          'deck.thicknessMm',
          'deck.setbackMm',
          'deck.pitchDeg',
          'lip.lengthMm',
          'lip.widthMm',
          'lip.thicknessMm',
          'lip.flipAngleDeg',
        ]),
    'bumper.innerGapMm',
    'bumper.protrusionMm',
    'vehicle.cargoFloorHeightMm',
    'vehicle.rearDoorClearWidthMm',
    'vehicle.parkingDistanceMm',
    'tailgate.lengthMm',
    'tailgate.widthMm',
    'tailgate.thicknessMm',
    'tailgate.liftOffsetMm',
    'tailgate.pitchDeg',
  ];
  let estimatedCount = 0;
  let unknownCount = 0;
  for (const key of keys) {
    if (noTailgate(scenario) && key.startsWith('tailgate.')) continue;
    const q = getFieldQuality(scenario, key);
    if (q === 'estimated') estimatedCount++;
    else if (q === 'unknown') unknownCount++;
  }
  return { estimatedCount, unknownCount };
}

/** 计算尾板根铰轴在车体局部坐标系中的位置（含悬臂四连杆圆弧耦合） */
export function computeTailgateRootLocalOffset(
  scenario: DockFitScenario,
  liftOffsetMm: number,
): { offsetX: number; offsetZ: number; reachable: boolean; note?: string } {
  const tg = scenario.tailgate;

  if (tg.kinematicsMode === 'vertical_rail') {
    return {
      offsetX:
        tg.lowerPivotOffsetXMm - Math.sqrt(Math.max(0, tg.armLengthMm ** 2 - tg.lowerPivotOffsetZMm ** 2)),
      offsetZ: liftOffsetMm,
      reachable: true,
    };
  }

  const dz = liftOffsetMm - tg.lowerPivotOffsetZMm;
  const reachable = Math.abs(dz) <= tg.armLengthMm;
  return {
    offsetX: tg.lowerPivotOffsetXMm - Math.sqrt(Math.max(0, tg.armLengthMm ** 2 - dz ** 2)),
    offsetZ: liftOffsetMm,
    reachable,
    note: reachable
      ? undefined
      : `尾板升降量 ${Math.round(liftOffsetMm)} mm 超出四连杆臂长 ${tg.armLengthMm} mm 可达范围`,
  };
}

/** 统一姿态求解：渲染、测量、搭接、干涉共用同一份 DockPoseSnapshot */
export function evaluatePoseAt(
  scenario: DockFitScenario,
  overrides: FreeDebugOverrides = {},
  phase: MotionPhaseId = 'loading',
  tSec = 0,
  isFreeDebug = false,
): DockPoseSnapshot {
  const schematicFallbackFields: string[] = [];
  const limitViolations: string[] = [];

  const dockH = resolveNumericValue(
    scenario.bay.dockHeightMm,
    1100,
    'bay.dockHeightMm',
    schematicFallbackFields,
  );
  const deckL = resolveNumericValue(scenario.deck.lengthMm, 2000, 'deck.lengthMm', schematicFallbackFields);
  const setback = resolveNumericValue(
    scenario.deck.setbackMm,
    250,
    'deck.setbackMm',
    schematicFallbackFields,
  );
  const rawDeckPitch = overrides.deckPitchDeg ?? scenario.deck.pitchDeg;
  const deckPitchDeg = resolveNumericValue(rawDeckPitch, 0, 'deck.pitchDeg', schematicFallbackFields);

  // 退距推算后铰轴（水平时最外缘排除板舌，后轴与上表面齐平）
  const derivedHingeX = -setback - deckL;
  const derivedHingeZ = dockH;

  let deckHingeX = derivedHingeX;
  let deckHingeZ = derivedHingeZ;
  let deckHingeConflictNote: string | undefined;

  if (scenario.deck.measuredHingeXMm !== null && Number.isFinite(scenario.deck.measuredHingeXMm)) {
    const diffX = Math.abs(scenario.deck.measuredHingeXMm - derivedHingeX);
    if (diffX > 10 && scenario.deck.setbackMm !== null) {
      deckHingeConflictNote = `水平退距推算后轴 X=${Math.round(derivedHingeX)} mm 与实测轴位 ${Math.round(scenario.deck.measuredHingeXMm)} mm 偏差 ${Math.round(diffX)} mm，建议复测`;
    }
    deckHingeX = scenario.deck.measuredHingeXMm;
  }
  if (scenario.deck.measuredHingeZMm !== null && Number.isFinite(scenario.deck.measuredHingeZMm)) {
    deckHingeZ = scenario.deck.measuredHingeZMm;
  }

  const deckHinge: Vec3Tuple = [deckHingeX, scenario.deck.lateralOffsetMm, deckHingeZ];
  const deckTransform = makePitchTransform(deckHinge, deckPitchDeg);
  const deckRad = degToRad(deckPitchDeg);
  const deckFront: Vec3Tuple = [
    deckHinge[0] + deckL * Math.cos(deckRad),
    deckHinge[1],
    deckHinge[2] + deckL * Math.sin(deckRad),
  ];

  // 板舌：在主板前铰轴局部系内考虑偏置
  const lipL = resolveNumericValue(scenario.lip.lengthMm, 400, 'lip.lengthMm', schematicFallbackFields);
  const rawLipFlip = overrides.lipFlipAngleDeg ?? scenario.lip.flipAngleDeg;
  const lipFlipAngleDeg = resolveNumericValue(
    rawLipFlip,
    scenario.scenarioType !== 'B_tailgate_on_deck' ? 0 : -90,
    'lip.flipAngleDeg',
    schematicFallbackFields,
  );
  const lipHinge = transformPoint(deckTransform, [
    deckL + scenario.lip.hingeOffsetXMm,
    scenario.lip.lateralOffsetMm,
    scenario.lip.hingeOffsetZMm,
  ]);
  const lipWorldPitchDeg = deckPitchDeg + lipFlipAngleDeg;
  const lipTransform = makePitchTransform(lipHinge, lipWorldPitchDeg);
  const lipRad = degToRad(lipWorldPitchDeg);
  const lipTip: Vec3Tuple = [
    lipHinge[0] + lipL * Math.cos(lipRad),
    lipHinge[1],
    lipHinge[2] + lipL * Math.sin(lipRad),
  ];

  // 车辆
  const cargoFloorH = resolveNumericValue(
    scenario.vehicle.cargoFloorHeightMm,
    1050,
    'vehicle.cargoFloorHeightMm',
    schematicFallbackFields,
  );
  const parkingDist = resolveNumericValue(
    overrides.parkingDistanceMm ?? scenario.vehicle.parkingDistanceMm,
    450,
    'vehicle.parkingDistanceMm',
    schematicFallbackFields,
  );
  const vehicleLat = overrides.lateralOffsetMm ?? scenario.vehicle.lateralOffsetMm;
  const vehicleYawDeg = overrides.yawDeg ?? scenario.vehicle.yawDeg;
  const body = chassis(scenario, parkingDist, vehicleLat, vehicleYawDeg, cargoFloorH);
  const vehicleTransform = body.tf,
    vehicleRearCenter = vehicleTransform.origin;
  limitViolations.push(...body.warnings);

  // 无尾板时快照中的占位点与货台后缘重合，不读取尾板尺寸或产生缺失提示。
  const direct = noTailgate(scenario);
  const tgL = direct ? 0 : resolveNumericValue(
    scenario.tailgate.lengthMm,
    1600,
    'tailgate.lengthMm',
    schematicFallbackFields,
  );
  const tgLift = direct ? 0 : resolveNumericValue(
    overrides.tailgateLiftOffsetMm ?? scenario.tailgate.liftOffsetMm,
    0,
    'tailgate.liftOffsetMm',
    schematicFallbackFields,
  );
  const tgPitchDeg = direct ? 0 : resolveNumericValue(
    overrides.tailgatePitchDeg ?? scenario.tailgate.pitchDeg,
    0,
    'tailgate.pitchDeg',
    schematicFallbackFields,
  );

  const rootLocal = direct ? { offsetX: 0, offsetZ: 0, reachable: true, note: undefined } : computeTailgateRootLocalOffset(scenario, tgLift);
  const tailgateRoot = transformPoint(vehicleTransform, [
    rootLocal.offsetX,
    direct ? 0 : scenario.tailgate.lateralOffsetMm,
    rootLocal.offsetZ,
  ]);
  // 尾板局部系 +X 沿板尖→根铰轴，上表面局部 Z=0，故板尖在局部 (-tgL, 0, 0)
  const tailgateTransform = makeYawPitchTransform(tailgateRoot, vehicleYawDeg, tgPitchDeg + body.pitch);
  const tailgateTip = transformPoint(tailgateTransform, [-tgL, 0, 0]);
  const doorOpenAngleDeg = isSwingDoor(scenario)
    ? clamp(
        overrides.doorOpenAngleDeg ?? getTargetDoorOpenAngleDeg(scenario),
        0,
        getMaxDoorAngleDeg(scenario.vehicle.rearDoorType),
      )
    : 0;

  // 机构限位检查
  if (deckPitchDeg < scenario.deck.minPitchDeg - 0.1 || deckPitchDeg > scenario.deck.maxPitchDeg + 0.1) {
    limitViolations.push(
      `主板坡角 ${deckPitchDeg.toFixed(1)}° 超出限位 [${scenario.deck.minPitchDeg}°, ${scenario.deck.maxPitchDeg}°]`,
    );
  }
  if (scenario.scenarioType !== 'B_tailgate_on_deck' || scenario.lip.hangingInScenarioB) {
    if (lipFlipAngleDeg < scenario.lip.minFlipDeg - 0.1 || lipFlipAngleDeg > scenario.lip.maxFlipDeg + 0.1) {
      limitViolations.push(
        `板舌翻转角 ${lipFlipAngleDeg.toFixed(1)}° 超出限位 [${scenario.lip.minFlipDeg}°, ${scenario.lip.maxFlipDeg}°]`,
      );
    }
  }
  if (!direct && (tgLift < scenario.tailgate.minLiftOffsetMm - 0.5 || tgLift > scenario.tailgate.maxLiftOffsetMm + 0.5)) {
    limitViolations.push(
      `尾板升降量 ${Math.round(tgLift)} mm 超出行程 [${scenario.tailgate.minLiftOffsetMm}, ${scenario.tailgate.maxLiftOffsetMm}] mm`,
    );
  }
  if (!rootLocal.reachable && rootLocal.note) {
    limitViolations.push(rootLocal.note);
  }
  // 自由调试时若尾板超出工作角且非收纳态 (-90°)
  if (!direct && (phase === 'loading' || isFreeDebug) && Math.abs(tgPitchDeg - getTailgateStowedAngle(scenario)) > 1) {
    if (
      tgPitchDeg < scenario.tailgate.minPitchDeg - 0.1 ||
      tgPitchDeg > scenario.tailgate.maxPitchDeg + 0.1
    ) {
      limitViolations.push(
        `尾板倾角 ${tgPitchDeg.toFixed(1)}° 超出工作限位 [${scenario.tailgate.minPitchDeg}°, ${scenario.tailgate.maxPitchDeg}°]`,
      );
    }
  }

  return {
    phase,
    tSec,
    deckHinge,
    deckFront,
    deckPitchDeg,
    deckTransform,
    lipHinge,
    lipTip,
    lipWorldPitchDeg,
    lipFlipAngleDeg,
    lipTransform,
    vehiclePitchDeg: body.pitch,
    wheels: body.wheels,
    vehicleRearCenter,
    vehicleYawDeg,
    vehicleTransform,
    tailgateOffsetX: rootLocal.offsetX,
    tailgateRoot,
    tailgateTip,
    tailgateLiftOffsetMm: tgLift,
    tailgatePitchDeg: tgPitchDeg + body.pitch,
    tailgateTransform,
    doorOpenAngleDeg,
    tailgateReachable: rootLocal.reachable,
    tailgateReachNote: rootLocal.note,
    deckHingeConflictNote,
    isFreeDebug,
    limitViolations,
    schematicFallbackFields,
  };
}

/** 获取收纳态尾板角度（竖直贴尾 -90°；底挂折叠简化为水平退缩态 0°） */
export function getTailgateStowedAngle(scenario: DockFitScenario): number {
  return scenario.tailgate.stowMode === 'vertical_cantilever' ? (scenario.tailgate.stowedPitchDeg ?? -90) : 0;
}

/**
 * 构建分阶段动作时间轴（两种停车策略 × 场景 A/B）。
 * 动作包含：进场 → 准备/展开 → 落板接触 → 作业搭接 → 脱离 → 收纳 → 离场。
 */
export function buildMotionTimeline(
  scenario: DockFitScenario,
  resolvedFinalOverrides?: FreeDebugOverrides,
  options?: { approachParkingMm?: number },
): MotionTimeline {
  const workParking = scenario.vehicle.parkingDistanceMm ?? 450;
  const slot = slotMode(scenario),
    keys = motion(scenario);
  const approachParking =
    options?.approachParkingMm ??
    Math.max(
      workParking + 2200,
      rampEnd(scenario) + 600,
      slot ? keys.lowerStartMm + 500 : 0,
    );
  const workDeckPitch = scenario.deck.pitchDeg ?? 0;
  const isPlain = plainDockMode(scenario);
  const isA = !tailgateOnTopMode(scenario);
  const workLipFlip = scenario.lip.flipAngleDeg ?? (isA ? 0 : -90);
  const workTgLift = scenario.tailgate.liftOffsetMm ?? 0;
  const workTgPitch = resolvedFinalOverrides?.tailgatePitchDeg ?? scenario.tailgate.pitchDeg ?? 0;
  const workDeckLandingPitch = resolvedFinalOverrides?.deckPitchDeg ?? workDeckPitch;

  const stowedTgPitch = getTailgateStowedAngle(scenario);
  const isStowUnderbody = scenario.tailgate.stowMode === 'underbody_fold';
  const stowedTgLift = isStowUnderbody ? Math.min(-180, scenario.tailgate.minLiftOffsetMm + 40) : 0;

  const liftPrepDeckPitch = isA
    ? clamp(Math.max(workDeckLandingPitch + 8, 6), scenario.deck.minPitchDeg, scenario.deck.maxPitchDeg)
    : workDeckLandingPitch;

  const lipTailgatePair = makePairKey('lip', lipOnFloor(scenario) ? 'vehicle_floor' : 'tailgate');
  const tailgateDeckPair = makePairKey('tailgate', 'deck');
  const tailgateRibDeckPair = makePairKey('tailgate_rib', 'deck');
  const contactPairs: string[] = isPlain
    ? [makePairKey('tailgate', 'dock_structure'), makePairKey('tailgate_rib', 'dock_structure')]
    : isA
      ? [lipTailgatePair, makePairKey('deck', 'lip')]
      : [tailgateDeckPair, tailgateRibDeckPair];

  const direct = noTailgate(scenario);
  const isParkFirst = !direct && !slot && scenario.strategy === 'park_then_deploy';
  const rawSegments: Array<{
    id: MotionPhaseId;
    label: string;
    duration: number;
    allowedContactPairs: string[];
    sample: (u: number) => FreeDebugOverrides;
  }> = [];

  const t = scenario.tailgate;
  const cantilever = !direct && t.kinematicsMode === 'cantilever_four_bar' && !isStowUnderbody;
  const deployLift = cantilever ? (t.deployLiftMm ?? -160) : workTgLift;
  const approachPitch = slot ? keys.raisedPitchDeg : isA ? workTgPitch : (t.approachPitchDeg ?? -22);
  const swingDoor = isSwingDoor(scenario);
  const doorTiming = getDoorOpenTiming(scenario);
  const targetDoorDeg = getTargetDoorOpenAngleDeg(scenario);
  const openBeforeDock = swingDoor && doorTiming === 'before_dock';
  const openAfterDock = swingDoor && doorTiming === 'after_dock';
  const doorPrepPitch = openBeforeDock && !direct ? resolveDoorPrepPitchDeg(scenario, deployLift) : approachPitch;
  const gateOpenPitch = openBeforeDock ? doorPrepPitch : approachPitch;

  type Frame = Required<
    Pick<
      FreeDebugOverrides,
      | 'parkingDistanceMm'
      | 'deckPitchDeg'
      | 'lipFlipAngleDeg'
      | 'tailgateLiftOffsetMm'
      | 'tailgatePitchDeg'
      | 'doorOpenAngleDeg'
    >
  >;
  let frame: Frame = {
    parkingDistanceMm: approachParking,
    deckPitchDeg: 0,
    lipFlipAngleDeg: -90,
    tailgateLiftOffsetMm: stowedTgLift,
    tailgatePitchDeg: stowedTgPitch,
    doorOpenAngleDeg: 0,
  };
  // 从上一动作的终点开始，避免切换策略时板舌、根轴或门扇瞬移。
  function move(id: MotionPhaseId, label: string, duration: number, patch: Partial<Frame>, allowed = false) {
    const from = frame;
    const to = { ...frame, ...patch };
    frame = to;
    rawSegments.push({
      id,
      label,
      duration,
      allowedContactPairs: allowed ? contactPairs : [],
      sample: (u) => {
        const f = smoothstep01(u);
        const start = from.tailgateLiftOffsetMm,
          end = to.tailgateLiftOffsetMm;
        const lift =
          cantilever &&
          start !== end &&
          computeTailgateRootLocalOffset(scenario, start).reachable &&
          computeTailgateRootLocalOffset(scenario, end).reachable
            ? liftFromAngle(t, lerp(armAngle(t, start), armAngle(t, end), f))
            : lerp(start, end, f);
        return {
          parkingDistanceMm: lerp(from.parkingDistanceMm, to.parkingDistanceMm, f),
          deckPitchDeg: lerp(from.deckPitchDeg, to.deckPitchDeg, f),
          lipFlipAngleDeg: lerp(from.lipFlipAngleDeg, to.lipFlipAngleDeg, f),
          tailgateLiftOffsetMm: lift,
          tailgatePitchDeg: lerp(from.tailgatePitchDeg, to.tailgatePitchDeg, f),
          doorOpenAngleDeg: lerp(from.doorOpenAngleDeg, to.doorOpenAngleDeg, f),
        };
      },
    });
  }
  if (isParkFirst) move('approach', '倒车进场', 2, { parkingDistanceMm: workParking });
  if (!isA && !isPlain)
    move('deck_prepare', '主板调坡', 1.4, {
      deckPitchDeg: workDeckLandingPitch,
      lipFlipAngleDeg: workLipFlip,
    });
  if (cantilever) move('release_gate', '摆臂离框', 0.95, { tailgateLiftOffsetMm: deployLift });
  if (!direct) move('deploy_gate', '尾板翻出', 2.3, { tailgatePitchDeg: gateOpenPitch, tailgateLiftOffsetMm: deployLift });
  if (openBeforeDock) {
    move('open_doors', '开启对开门', 1.8, { doorOpenAngleDeg: targetDoorDeg });
  }
  const startX = clamp(keys.lowerStartMm, workParking, approachParking),
    endX = clamp(keys.lowerEndMm, workParking, startX);
  if (slot) {
    move('raise_gate', '预抬尾板', 1.2, {
      tailgateLiftOffsetMm: keys.raisedLiftMm,
      tailgatePitchDeg: approachPitch,
    });
    move('approach', '带板爬坡', 3, { parkingDistanceMm: startX });
    move('return_gate', '倒车降板', 2, {
      parkingDistanceMm: endX,
      tailgateLiftOffsetMm: workTgLift,
      tailgatePitchDeg: workTgPitch,
    });
    move('approach', '水平入槽', 2.5, { parkingDistanceMm: workParking });
  } else if (cantilever) {
    move('raise_gate', '举升臂就位', 1.25, {
      tailgateLiftOffsetMm: workTgLift,
      tailgatePitchDeg: approachPitch,
    });
  } else if (!direct && openBeforeDock && Math.abs(gateOpenPitch - approachPitch) > 0.05) {
    move('raise_gate', '举升臂就位', 1.0, { tailgatePitchDeg: approachPitch });
  }
  if (!slot && !isParkFirst) move('approach', direct ? '倒车进场' : '带板倒车进场', 2.4, { parkingDistanceMm: workParking });
  if (isA) {
    if (openAfterDock) {
      move('open_doors', '仓内开对开门', 1.8, { doorOpenAngleDeg: targetDoorDeg });
    }
    move('deck_prepare', '主板抬升', 1.1, { deckPitchDeg: liftPrepDeckPitch });
    move('deploy_lip', '板舌翻出', 1.5, { lipFlipAngleDeg: workLipFlip });
  }
  move(
    'dock_contact',
    lipOnFloor(scenario) ? '板舌搭货台' : isPlain ? '尾板落向水泥台' : isA ? '板舌落向尾板' : '尾板落向主板',
    1.6,
    isPlain
      ? { tailgatePitchDeg: workTgPitch }
      : { deckPitchDeg: workDeckLandingPitch, tailgatePitchDeg: workTgPitch },
    true,
  );
  if (!isA && openAfterDock) {
    move('open_doors', '仓内开对开门', 1.8, { doorOpenAngleDeg: targetDoorDeg }, true);
  }
  move('loading', '搭接作业态', 1.6, {}, true);
  if (!isA && openAfterDock) {
    move('close_doors', '仓内关对开门', 1.8, { doorOpenAngleDeg: 0 }, true);
  }
  if (isA) {
    move('detach', '主板抬起脱离', 1.2, { deckPitchDeg: liftPrepDeckPitch }, true);
    move('stow_lip', '板舌垂挂复位', 1.3, { lipFlipAngleDeg: -90 });
  } else {
    move('detach', '尾板抬起脱离', 1.2, { tailgatePitchDeg: approachPitch }, true);
  }
  if (isA) {
    move('deck_prepare', '主板复位', 1.2, { deckPitchDeg: 0, lipFlipAngleDeg: -90 });
    if (openAfterDock) {
      move('close_doors', '仓内关对开门', 1.8, { doorOpenAngleDeg: 0 });
    }
  }
  if (slot) {
    move('depart', '抽出尾板', 2.5, { parkingDistanceMm: endX });
    move('raise_gate', '前行抬板', 2, {
      parkingDistanceMm: startX,
      tailgateLiftOffsetMm: keys.raisedLiftMm,
      tailgatePitchDeg: keys.raisedPitchDeg,
    });
    move('depart', '驶下钢台', 3, { parkingDistanceMm: approachParking });
  }
  // 外部先开 + 先展后倒时，先驶离月台留出关门空间，再回落/关门/收尾板
  const departBeforeClose = !slot && !isParkFirst && openBeforeDock;
  if (departBeforeClose) {
    move('depart', '驶离月台', 1.8, { parkingDistanceMm: approachParking });
  }
  if (cantilever) {
    move('return_gate', '摆臂回落', 1.15, {
      tailgateLiftOffsetMm: deployLift,
      tailgatePitchDeg: gateOpenPitch,
    });
  } else if (!direct && openBeforeDock && Math.abs(frame.tailgatePitchDeg - gateOpenPitch) > 0.05) {
    move('return_gate', '摆臂回落', 1.0, { tailgatePitchDeg: gateOpenPitch });
  }
  if (openBeforeDock) {
    move('close_doors', '关闭对开门', 1.8, { doorOpenAngleDeg: 0 });
  }
  if (!direct) move('stow_gate', '翻板收起', 2.1, {
    tailgatePitchDeg: stowedTgPitch,
    tailgateLiftOffsetMm: cantilever ? deployLift : stowedTgLift,
  });
  if (cantilever) move('lock_gate', '举升贴合', 1, { tailgateLiftOffsetMm: stowedTgLift });
  if (!isA && !isPlain) move('deck_prepare', '主板复位', 1.2, { deckPitchDeg: 0, lipFlipAngleDeg: -90 });
  if (!slot && !departBeforeClose) move('depart', '驶离月台', 1.8, { parkingDistanceMm: approachParking });

  let cursor = 0;
  const segments: TimelinePhaseSegment[] = rawSegments.map((seg) => {
    const startSec = cursor;
    const endSec = cursor + seg.duration;
    cursor = endSec;
    return {
      id: seg.id,
      label: seg.label,
      startSec,
      endSec,
      allowedContactPairs: seg.allowedContactPairs,
      sample: seg.sample,
    };
  });

  const totalDurationSec = cursor;

  return {
    totalDurationSec,
    segments,
    sampleAt: (tSec: number) => {
      const clamped = clamp(tSec, 0, totalDurationSec);
      const seg =
        segments.find((s) => clamped >= s.startSec && clamped <= s.endSec) ?? segments[segments.length - 1];
      const span = Math.max(1e-6, seg.endSec - seg.startSec);
      const localT = clamp((clamped - seg.startSec) / span, 0, 1);
      return { segment: seg, overrides: seg.sample(localT) };
    },
  };
}
