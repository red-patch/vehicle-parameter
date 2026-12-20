// ============================================================================
// VPW 资产库实车映射引擎（纯函数）
// 职责：只读解析 SheetData -> BenchmarkVehicle，复用 parseTireDetails 与 firstNumber，
//       遵循 override -> measured -> assumed 优先级与 instanceKey 去重契约。
// ============================================================================

import type { SheetData } from '../../../types';
import { buildVehicleInstanceKey } from '../../../utils/vehicleInstance';
import { firstNumber } from '../../VehicleDesigner/engine/assetBridge';
import { parseTireDetails } from '../../VehicleDesigner/parseParams';
import type {
  BenchmarkParamKey,
  BenchmarkVehicle,
  DriveType,
  ParamSource,
  VehiclePhysicsParams,
} from '../types';

export const BENCHMARK_PARAM_KEYS: readonly BenchmarkParamKey[] = [
  'curbWeightKg',
  'payloadKg',
  'wheelbaseMm',
  'cgEmptyFromFrontMm',
  'cgHeightEmptyMm',
  'payloadCgFromFrontMm',
  'payloadCgHeightMm',
  'driveType',
  'motorPeakPowerKw',
  'motorRatedPowerKw',
  'motorPeakTorqueNm',
  'motorRatedTorqueNm',
  'motorMaxRpm',
  'gearRatio',
  'drivetrainEfficiency',
  'wheelRadiusMm',
  'rotationalMassFactor',
  'rollingResistance',
  'dragCoeff',
  'frontalAreaM2',
] as const;

export function parseDriveType(raw: string | number): DriveType | null {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return null;
  if (/四驱|AWD|4WD|双电机四驱|全轮驱动/.test(s)) return 'AWD';
  if (/前驱|FWD|前置前驱|前轮驱动/.test(s)) return 'FWD';
  if (/后驱|RWD|后置后驱|中置后驱|后轮驱动|后桥驱动/.test(s)) return 'RWD';
  return null;
}

/** 提取资产展示名称（车型名优先，回退至 sheetName 或去除扩展名的 fileName） */
export function resolveAssetDisplayName(sheet: SheetData): string {
  for (const row of sheet.data) {
    const name = (row.name || '').trim();
    if (/^(?:车型名称|产品名称|车辆型号|车型)$/.test(name)) {
      const v = String(row.value ?? '').trim();
      if (v) return v;
    }
  }
  for (const row of sheet.data) {
    const prod = (row.productName || '').trim();
    if (prod) return prod;
  }
  return sheet.fileName.replace(/\.[^.]+$/, '');
}

/**
 * 从 VPW 资产表只读抽取实测物理参数（仅写入可信解析的实测字段，缺失项留空由基准假设补齐）。
 */
export function extractMeasuredPhysicsFromAsset(
  sheet: SheetData,
): Partial<Record<BenchmarkParamKey, number | string>> {
  const measured: Partial<Record<BenchmarkParamKey, number | string>> = {};

  const setNum = (key: BenchmarkParamKey, val: number | null, min: number, max: number) => {
    if (val === null || !Number.isFinite(val)) return;
    if (val < min || val > max) return;
    if (measured[key] === undefined) {
      measured[key] = val;
    }
  };

  for (const row of sheet.data) {
    const name = (row.name || '').trim();
    const rawVal = row.value;
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') continue;
    const rawStr = String(rawVal).trim();

    if (/整备质量|空车质量|自重/.test(name)) {
      setNum('curbWeightKg', firstNumber(rawStr), 100, 35000);
    } else if (/额定载质量|额定载重|最大载重/.test(name)) {
      setNum('payloadKg', firstNumber(rawStr), 0, 45000);
    } else if (/轴距/.test(name)) {
      setNum('wheelbaseMm', firstNumber(rawStr), 800, 8000);
    } else if (/空载质心.*前轴|前轴.*质心距离|质心.*前轴/.test(name)) {
      setNum('cgEmptyFromFrontMm', firstNumber(rawStr), 200, 6000);
    } else if (/空载质心高|质心高度/.test(name)) {
      setNum('cgHeightEmptyMm', firstNumber(rawStr), 150, 2200);
    } else if (/载荷.*前轴|货厢.*质心.*前轴/.test(name)) {
      setNum('payloadCgFromFrontMm', firstNumber(rawStr), 200, 6500);
    } else if (/载荷.*质心高|货厢.*质心高/.test(name)) {
      setNum('payloadCgHeightMm', firstNumber(rawStr), 150, 2800);
    } else if (/驱动形式|驱动方式|驱动型式/.test(name)) {
      const dt = parseDriveType(rawStr);
      if (dt && measured.driveType === undefined) {
        measured.driveType = dt;
      }
    } else if (/额定功率|持续功率|连续功率/.test(name)) {
      setNum('motorRatedPowerKw', firstNumber(rawStr), 1, 600);
    } else if (/峰值功率|最大功率|驱动电机功率|电机功率/.test(name)) {
      setNum('motorPeakPowerKw', firstNumber(rawStr), 1, 1000);
    } else if (/额定扭矩|持续扭矩|连续扭矩/.test(name)) {
      setNum('motorRatedTorqueNm', firstNumber(rawStr), 5, 2000);
    } else if (/峰值扭矩|最大扭矩|驱动电机扭矩|电机扭矩/.test(name)) {
      setNum('motorPeakTorqueNm', firstNumber(rawStr), 10, 3500);
    } else if (/最高转速|峰值转速|最大转速/.test(name)) {
      setNum('motorMaxRpm', firstNumber(rawStr), 1000, 25000);
    } else if (/主减速比|减速比|传动比|速比/.test(name)) {
      setNum('gearRatio', firstNumber(rawStr), 1.5, 45);
    } else if (/传动效率/.test(name)) {
      const rawEff = firstNumber(rawStr);
      if (rawEff !== null) {
        const normalized = rawEff > 1 && rawEff <= 100 ? rawEff / 100 : rawEff;
        setNum('drivetrainEfficiency', normalized, 0.5, 0.99);
      }
    } else if (/轮胎规格|轮胎型号/.test(name)) {
      const details = parseTireDetails(rawStr);
      if (details) {
        setNum('wheelRadiusMm', details.radius, 120, 700);
      }
    } else if (/车轮半径|滚动半径|轮胎半径/.test(name)) {
      setNum('wheelRadiusMm', firstNumber(rawStr), 120, 700);
    } else if (/旋转质量系数/.test(name)) {
      setNum('rotationalMassFactor', firstNumber(rawStr), 1.0, 1.3);
    } else if (/滚动阻力|滚阻/.test(name)) {
      setNum('rollingResistance', firstNumber(rawStr), 0.004, 0.08);
    } else if (/风阻系数|\bCd\b/i.test(name)) {
      setNum('dragCoeff', firstNumber(rawStr), 0.15, 1.2);
    } else if (/迎风面积/.test(name)) {
      setNum('frontalAreaM2', firstNumber(rawStr), 0.4, 12);
    }
  }

  return measured;
}

/**
 * 按 override -> measured -> assumed 优先级合成单车物理参数与字段来源映射。
 */
export function synthesizeBenchmarkPhysics(
  baselinePhysics: VehiclePhysicsParams,
  measuredValues: Partial<Record<BenchmarkParamKey, number | string>>,
  override?: Partial<VehiclePhysicsParams>,
): {
  physics: VehiclePhysicsParams;
  sources: Record<BenchmarkParamKey, ParamSource>;
} {
  const physics: VehiclePhysicsParams = { ...baselinePhysics };
  const sources = {} as Record<BenchmarkParamKey, ParamSource>;

  for (const key of BENCHMARK_PARAM_KEYS) {
    const ov = override?.[key];
    const ms = measuredValues[key];
    if (ov !== undefined) {
      (physics as unknown as Record<string, number | string>)[key] = ov;
      sources[key] = 'override';
    } else if (ms !== undefined) {
      (physics as unknown as Record<string, number | string>)[key] = ms;
      sources[key] = 'measured';
    } else {
      sources[key] = 'assumed';
    }
  }

  // 若实测了轴距但未实测/覆写质心纵向位置，按当前基准的轴距比例缩放，避免 a0 >= L 越界
  if (
    sources.wheelbaseMm !== 'assumed' &&
    baselinePhysics.wheelbaseMm > 0 &&
    physics.wheelbaseMm > 0
  ) {
    const ratio = physics.wheelbaseMm / baselinePhysics.wheelbaseMm;
    if (sources.cgEmptyFromFrontMm === 'assumed') {
      physics.cgEmptyFromFrontMm = Math.round(baselinePhysics.cgEmptyFromFrontMm * ratio);
    }
    if (sources.payloadCgFromFrontMm === 'assumed') {
      physics.payloadCgFromFrontMm = Math.round(baselinePhysics.payloadCgFromFrontMm * ratio);
    }
  }

  return { physics, sources };
}

/**
 * 从 VPW 资产表只读提取受控属性「电量」(kWh)，兼容 Wh -> kWh 换算，绝不反向写回资产库。
 */
export function extractBatteryCapacityKwhFromAsset(sheet: SheetData): number | undefined {
  for (const row of sheet.data) {
    const name = (row.name || '').trim();
    if (!/电量|电池容量|储能装置总储电量|动力电池.*容量|电池包.*容量/.test(name)) {
      continue;
    }
    const rawVal = row.value;
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') continue;
    const rawStr = String(rawVal).trim();
    const num = firstNumber(rawStr);
    if (num === null || !Number.isFinite(num) || num <= 0) continue;

    const unitText = `${name} ${rawStr}`.toLowerCase();
    const isWhOnly = /\bwh\b|瓦时/.test(unitText) && !/kwh|千瓦时|度/.test(unitText);
    const kwh = isWhOnly ? num / 1000 : num;
    if (kwh >= 0.5 && kwh <= 2000) {
      return Number(kwh.toFixed(2));
    }
  }
  return undefined;
}

/**
 * 将单个 VPW 资产表解析为 BenchmarkVehicle。
 */
export function mapAssetSheetToBenchmark(
  sheet: SheetData,
  baselinePhysics: VehiclePhysicsParams,
  existingOverride?: Partial<VehiclePhysicsParams>,
  sourceType: 'asset' | 'excel' = 'asset',
): BenchmarkVehicle {
  const displayName = resolveAssetDisplayName(sheet);
  const id = buildVehicleInstanceKey(sourceType, sheet.fileName, displayName);
  const measuredValues = extractMeasuredPhysicsFromAsset(sheet);
  const batteryCapacityKwh = extractBatteryCapacityKwhFromAsset(sheet);
  const { physics, sources } = synthesizeBenchmarkPhysics(
    baselinePhysics,
    measuredValues,
    existingOverride,
  );

  return {
    id,
    displayName,
    sourceFileName: sheet.fileName,
    physics,
    sources,
    measuredValues,
    ...(batteryCapacityKwh !== undefined ? { batteryCapacityKwh } : {}),
  };
}

/**
 * 覆写层或基准假设变化后，无副作用重新计算单个对标车的有效物理参数与来源。
 */
export function applyOverridesToBenchmark(
  vehicle: BenchmarkVehicle,
  baselinePhysics: VehiclePhysicsParams,
  override?: Partial<VehiclePhysicsParams>,
): BenchmarkVehicle {
  const { physics, sources } = synthesizeBenchmarkPhysics(
    baselinePhysics,
    vehicle.measuredValues,
    override,
  );
  return {
    ...vehicle,
    physics,
    sources,
  };
}

/**
 * 批量引入资产库车型：按 instanceKey 去重；重复导入时刷新 measuredValues 并保留已有覆写。
 */
export function mergeImportedBenchmarks(
  existing: BenchmarkVehicle[],
  incomingSheets: SheetData[],
  baselinePhysics: VehiclePhysicsParams,
  overrides: Record<string, Partial<VehiclePhysicsParams>>,
  sourceType: 'asset' | 'excel' = 'asset',
): BenchmarkVehicle[] {
  const byId = new Map<string, BenchmarkVehicle>();
  for (const item of existing) {
    byId.set(item.id, item);
  }

  for (const sheet of incomingSheets) {
    const displayName = resolveAssetDisplayName(sheet);
    const id = buildVehicleInstanceKey(sourceType, sheet.fileName, displayName);
    const mapped = mapAssetSheetToBenchmark(sheet, baselinePhysics, overrides[id], sourceType);
    byId.set(mapped.id, mapped);
  }

  return Array.from(byId.values());
}

/** 统计单车实测 / 假设 / 覆写字段数 */
export function countBenchmarkSources(vehicle: BenchmarkVehicle): {
  measured: number;
  assumed: number;
  override: number;
} {
  let measured = 0;
  let assumed = 0;
  let override = 0;
  for (const key of BENCHMARK_PARAM_KEYS) {
    const src = vehicle.sources[key];
    if (src === 'measured') measured += 1;
    else if (src === 'override') override += 1;
    else assumed += 1;
  }
  return { measured, assumed, override };
}
