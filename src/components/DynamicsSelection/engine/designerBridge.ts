// ============================================================================
// 整车设计（VehicleDesigner）与动力制动选型（DynamicsSelection）双向参数桥接（纯函数）
// ============================================================================

import { parseTireDetails } from '../../VehicleDesigner/parseParams';
import type { DerivedMetrics, VehicleParams } from '../../VehicleDesigner/types';
import type { VehiclePhysicsParams } from '../types';
import type { DesignerTransferPayload, DynamicsTransferPayload } from '../../../types/moduleBridge';

export type { DesignerTransferPayload, DynamicsTransferPayload };

export interface ResolvedDesignerTransfer {
  finalPatch: Partial<VehicleParams>;
  appliedFieldLabels: string[];
  tireSpecCleared: boolean;
  curbWeightApplied: boolean;
  curbWeightWarning: string | null;
}

/**
 * 正向映射：VehicleDesigner（VehicleParams + DerivedMetrics）-> DynamicsSelection
 * - 无损双向字段：wheelbase / wheelRadius / payloadKg / motorPeakPowerKw / motorPeakTorqueNm /
 *   gearRatio / dragCoeff / rollingResistance / drivetrainEfficiency / targetMaxSpeedKmh
 * - 单向派生导入：curbWeightKg / frontalAreaM2 / 空载参考质心 (cgXFromFrontAxleMm, cgHeightMm)
 */
export function mapDesignerToDynamics(
  params: VehicleParams,
  derived: DerivedMetrics,
  sourceLabel = '整车设计工作台',
): DynamicsTransferPayload {
  const physics: Partial<VehiclePhysicsParams> = {
    curbWeightKg: Math.round(derived.curbWeightKg),
    payloadKg: Math.round(params.payloadKg),
    wheelbaseMm: Math.round(params.wheelbase),
    wheelRadiusMm: Math.round(params.wheelRadius),
    motorPeakPowerKw: params.motorPeakPowerKw,
    motorPeakTorqueNm: params.motorPeakTorqueNm,
    gearRatio: params.gearRatio,
    dragCoeff: params.dragCoeff,
    rollingResistance: params.rollingResistance,
    drivetrainEfficiency: params.drivetrainEfficiency,
    frontalAreaM2: Number(derived.frontalAreaM2.toFixed(2)),
  };

  const importedFieldLabels = [
    '整备质量(派生)',
    '额定载重',
    '轴距',
    '车轮半径',
    '电机峰值功率',
    '电机峰值扭矩',
    '主减速比',
    '最高设计车速',
    '风阻系数',
    '滚动阻力系数',
    '传动效率',
    '迎风面积(派生)',
  ];

  // 空载质心作为参考导入，需确保严格位于轴距内部 (0, L)
  if (
    Number.isFinite(derived.cgXFromFrontAxleMm) &&
    derived.cgXFromFrontAxleMm > 0 &&
    derived.cgXFromFrontAxleMm < params.wheelbase
  ) {
    physics.cgEmptyFromFrontMm = Math.round(derived.cgXFromFrontAxleMm);
    importedFieldLabels.push('空载质心距前轴(参考)');
  }
  if (Number.isFinite(derived.cgHeightMm) && derived.cgHeightMm > 0) {
    physics.cgHeightEmptyMm = Math.round(derived.cgHeightMm);
    importedFieldLabels.push('空载质心高度(参考)');
  }

  return {
    physics,
    targetMaxSpeedKmh: params.targetMaxSpeedKmh,
    sourceLabel,
    importedFieldLabels,
  };
}

/**
 * 反向构造：DynamicsSelection -> VehicleDesigner 跨页传输载荷
 * 仅携带无损双向字段 + targetCurbWeightKg（由 VehicleDesigner 端按实时子系统质量条件折算）。
 */
export function buildDesignerTransferFromDynamics(
  physics: VehiclePhysicsParams,
  targetMaxSpeedKmh: number,
  sourceLabel = '动力制动选型工作台',
): DesignerTransferPayload {
  const patch: Partial<VehicleParams> = {
    wheelbase: Math.round(physics.wheelbaseMm),
    wheelRadius: Math.round(physics.wheelRadiusMm),
    payloadKg: Math.round(physics.payloadKg),
    motorPeakPowerKw: physics.motorPeakPowerKw,
    motorPeakTorqueNm: physics.motorPeakTorqueNm,
    gearRatio: physics.gearRatio,
    targetMaxSpeedKmh,
    dragCoeff: physics.dragCoeff,
    rollingResistance: physics.rollingResistance,
    drivetrainEfficiency: physics.drivetrainEfficiency,
  };

  return {
    patch,
    targetCurbWeightKg: Math.round(physics.curbWeightKg),
    sourceLabel,
  };
}

/**
 * 在 VehicleDesigner 端消费 pendingDesignerTransfer：
 * 1. 若 wheelRadius 变化且与现有 tireSpec 解析半径不一致，同步清空 tireSpec 避免规格文本冲突；
 * 2. 若携带 targetCurbWeightKg，计算 chassisMass = targetCurbWeightKg - (battery + body + sensorKit)；
 *    仅当 chassisMass > 0 时写入 chassisMassOverrideKg，否则保留原值并输出非阻断差异告警。
 */
export function resolveDesignerTransferPatch(
  currentParams: VehicleParams,
  currentDerived: DerivedMetrics,
  transfer: DesignerTransferPayload,
): ResolvedDesignerTransfer {
  const finalPatch: Partial<VehicleParams> = { ...transfer.patch };
  const appliedFieldLabels: string[] = [];

  const labelMap: Partial<Record<keyof VehicleParams, string>> = {
    wheelbase: '轴距',
    trackWidth: '轮距',
    chassisOverhangFront: '前悬',
    maxSteerAngleDeg: '最大前轮转角',
    isFourWheelSteer: '四轮转向 (4WS)',
    wheelRadius: '车轮半径',
    payloadKg: '额定载重',
    motorPeakPowerKw: '电机峰值功率',
    motorPeakTorqueNm: '电机峰值扭矩',
    gearRatio: '主减速比',
    targetMaxSpeedKmh: '最高设计车速',
    dragCoeff: '风阻系数',
    rollingResistance: '滚动阻力系数',
    drivetrainEfficiency: '传动效率',
  };

  for (const key of Object.keys(transfer.patch) as Array<keyof VehicleParams>) {
    if (transfer.patch[key] !== undefined && labelMap[key]) {
      appliedFieldLabels.push(labelMap[key]!);
    }
  }

  let tireSpecCleared = false;
  if (
    transfer.patch.wheelRadius !== undefined &&
    currentParams.tireSpec &&
    currentParams.tireSpec.trim() !== ''
  ) {
    const parsed = parseTireDetails(currentParams.tireSpec);
    if (!parsed || Math.abs(parsed.radius - transfer.patch.wheelRadius) > 0.5) {
      finalPatch.tireSpec = '';
      tireSpecCleared = true;
    }
  }

  let curbWeightApplied = false;
  let curbWeightWarning: string | null = null;
  if (
    transfer.targetCurbWeightKg !== undefined &&
    Number.isFinite(transfer.targetCurbWeightKg)
  ) {
    const nonChassisMass =
      currentDerived.batteryMassKg +
      currentDerived.bodyMassKg +
      currentDerived.sensorKitMassKg;
    const chassisMass = Math.round(transfer.targetCurbWeightKg - nonChassisMass);
    if (chassisMass > 0) {
      finalPatch.chassisMassOverrideKg = chassisMass;
      curbWeightApplied = true;
      appliedFieldLabels.push('底盘覆写质量(整备质量折算)');
    } else {
      curbWeightWarning = `目标整备质量 ${Math.round(transfer.targetCurbWeightKg)} kg 小于等于现有电池/上装/传感器质量之和（${Math.round(nonChassisMass)} kg），已保留原底盘质量覆写值未修改。`;
    }
  }

  return {
    finalPatch,
    appliedFieldLabels,
    tireSpecCleared,
    curbWeightApplied,
    curbWeightWarning,
  };
}
