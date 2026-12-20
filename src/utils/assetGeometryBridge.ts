import type { SheetData } from '../types';
import { parseTireDetails } from './tireParser';
import {
  TURNING_PRESETS,
  createPresetVehicle,
  solveFrontAngleFromRadius,
  type FieldSource,
  type TurningPresetId,
  type TurningVehicleInput,
} from './turningGeometry';

export type { FieldSource };
export type FieldSourceMap = Partial<Record<keyof TurningVehicleInput, FieldSource>>;
export type NominalRadiusType = 'wheel_outer' | 'body_outer';

export interface ExtractedTurningAsset {
  input: TurningVehicleInput;
  fieldSources: FieldSourceMap;
  missingRequired: string[];
  nominalTurningRadiusM: number | null;
  nominalRadiusType: NominalRadiusType;
  nominalSteerWarning: string | null;
  sourceAssetKey: string;
  matchedCount: number;
}

/** 从字符串或数字中提取首个合法正数 */
export const firstNumber = (raw: string | number): number | null => {
  const m = String(raw ?? '').match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
};

/** 解析长×宽×高三元尺寸（mm） */
export const threeDims = (raw: string | number): [number, number, number] | null => {
  const m = String(raw ?? '').match(/(\d{3,5})\s*[*×xX]\s*(\d{3,5})\s*[*×xX]\s*(\d{3,5})/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])];
};

/** 解析斜杠分隔双数值，如 "1120/1580" 或 "1580/1600" */
export const slashPairNumbers = (raw: string | number): [number, number] | null => {
  const m = String(raw ?? '').match(/(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const a = parseFloat(m[1]);
  const b = parseFloat(m[2]);
  return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
};

/** 自动将 mm 或 m 转为 m（>= 50 按 mm 换算，否则按 m） */
const toMeters = (val: number): number => (val >= 50 ? val / 1000 : val);

/** 将 VPW 车型族群文本映射到转弯半径研究预设子族群 */
export function mapVehicleFamilyToPreset(familyRaw?: string, overallLengthM?: number): TurningPresetId {
  const f = (familyRaw || '').trim();
  if (/无人|L4|robovan|无人配送/i.test(f)) {
    return overallLengthM && overallLengthM >= 4.2 ? 'unmanned_urban' : 'unmanned_campus';
  }
  if (/轻卡|蓝牌/.test(f)) return 'light_truck';
  if (/大面|轻客/.test(f)) return 'large_van';
  if (/微卡|小卡/.test(f)) return 'mini_truck';
  if (/中面|微面/.test(f)) return 'mid_van';
  return 'generic';
}

/**
 * 从 VPW 资产表只读抽取转弯半径几何配置（严禁修改源 SheetData 或写盘）。
 * 缺失估算严格遵循设计方案 §1.5 状态机：asset / derived / estimated / manual。
 */
export function extractTurningConfigFromAsset(
  sheet: SheetData,
  options: {
    productName?: string;
    nominalRadiusType?: NominalRadiusType;
  } = {},
): ExtractedTurningAsset {
  const nominalRadiusType: NominalRadiusType = options.nominalRadiusType ?? 'wheel_outer';
  const rows = options.productName
    ? sheet.data.filter((r) => (r.productName || sheet.fileName) === options.productName)
    : sheet.data;
  const activeRows = rows.length > 0 ? rows : sheet.data;
  const displayName =
    options.productName || activeRows[0]?.productName || sheet.fileName.replace(/\.json$/i, '');

  let familyText = '';
  let overallLengthM: number | null = null;
  let bodyWidthM: number | null = null;
  let wheelbaseM: number | null = null;
  let frontOverhangM: number | null = null;
  let rearOverhangM: number | null = null;
  let frontTrackM: number | null = null;
  let rearTrackM: number | null = null;
  let tireWidthM: number | null = null;
  let nominalTurningRadiusM: number | null = null;
  let isFourWheelSteer = false;
  let isBusClass = false;
  let matchedCount = 0;

  for (const row of activeRows) {
    const name = (row.name || '').trim();
    const val = row.value;
    if (val === undefined || val === null || String(val).trim() === '') continue;
    const rawStr = String(val).trim();

    if (/车型族群|车辆类型|产品类别/.test(name)) {
      familyText = `${familyText} ${rawStr}`.trim();
      if (/客车|轻客|乘用/.test(rawStr)) isBusClass = true;
      matchedCount++;
      continue;
    }

    if (/外廓尺寸|整车尺寸/.test(name)) {
      const dims = threeDims(rawStr);
      if (dims) {
        if (overallLengthM === null) overallLengthM = dims[0] / 1000;
        if (bodyWidthM === null) bodyWidthM = dims[1] / 1000;
        matchedCount++;
        continue;
      }
    }

    if (/^(?:整车|外形尺寸|外廓)?长(?:度)?(?:\(|（|$)|^外形尺寸长/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0) {
        const m = toMeters(n);
        if (m >= 1.2 && m <= 20) {
          overallLengthM = m;
          matchedCount++;
        }
      }
      continue;
    }

    if (/^(?:整车|外形尺寸|外廓)?宽(?:度)?(?:\(|（|$)|^外形尺寸宽/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0) {
        const m = toMeters(n);
        if (m >= 0.5 && m <= 4.0) {
          bodyWidthM = m;
          matchedCount++;
        }
      }
      continue;
    }

    if (/轴距/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0) {
        const m = toMeters(n);
        if (m >= 0.5 && m <= 12) {
          wheelbaseM = m;
          matchedCount++;
        }
      }
      continue;
    }

    if (/前悬.*后悬|前\/后悬/.test(name)) {
      const pair = slashPairNumbers(rawStr);
      if (pair) {
        frontOverhangM = toMeters(pair[0]);
        rearOverhangM = toMeters(pair[1]);
        matchedCount++;
        continue;
      }
    }

    if (/前悬/.test(name)) {
      const n = firstNumber(rawStr);
      if (n !== null && n >= 0) {
        frontOverhangM = toMeters(n);
        matchedCount++;
      }
      continue;
    }

    if (/后悬/.test(name)) {
      const n = firstNumber(rawStr);
      if (n !== null && n >= 0) {
        rearOverhangM = toMeters(n);
        matchedCount++;
      }
      continue;
    }

    if (/前.*后.*轮距|轮距\(前\/后\)|前\/后轮距/.test(name)) {
      const pair = slashPairNumbers(rawStr);
      if (pair) {
        frontTrackM = toMeters(pair[0]);
        rearTrackM = toMeters(pair[1]);
        matchedCount++;
        continue;
      }
    }

    if (/前轮距/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0) {
        frontTrackM = toMeters(n);
        matchedCount++;
      }
      continue;
    }

    if (/后轮距/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0) {
        rearTrackM = toMeters(n);
        matchedCount++;
      }
      continue;
    }

    if (/轮距/.test(name)) {
      const pair = slashPairNumbers(rawStr);
      if (pair) {
        frontTrackM = toMeters(pair[0]);
        rearTrackM = toMeters(pair[1]);
        matchedCount++;
      } else {
        const n = firstNumber(rawStr);
        if (n && n > 0) {
          const m = toMeters(n);
          if (frontTrackM === null) frontTrackM = m;
          if (rearTrackM === null) rearTrackM = m;
          matchedCount++;
        }
      }
      continue;
    }

    if (/轮胎规格|轮胎型号/.test(name)) {
      const parsed = parseTireDetails(rawStr);
      if (parsed) {
        tireWidthM = parseFloat((parsed.width / 1000).toFixed(3));
        matchedCount++;
      }
      continue;
    }

    if (/最小转弯直径/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 1 && n < 50) {
        nominalTurningRadiusM = parseFloat((n / 2).toFixed(3));
        matchedCount++;
      }
      continue;
    }

    if (/最小转弯半径/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0.5 && n < 30) {
        nominalTurningRadiusM = parseFloat(n.toFixed(3));
        matchedCount++;
      }
      continue;
    }

    if (/转向形式|转向系统/.test(name)) {
      if (/四轮转向|4WS/i.test(rawStr)) {
        isFourWheelSteer = true;
        matchedCount++;
      }
    }
  }

  const presetId = mapVehicleFamilyToPreset(
    familyText || displayName,
    overallLengthM ?? undefined,
  );
  const presetBase = createPresetVehicle(presetId);
  const presetMeta = TURNING_PRESETS[presetId];
  const fieldSources: FieldSourceMap = {};
  const missingRequired: string[] = [];

  if (overallLengthM === null || overallLengthM <= 0) missingRequired.push('整车长度');
  if (bodyWidthM === null || bodyWidthM <= 0) missingRequired.push('车身宽度');
  if (wheelbaseM === null || wheelbaseM <= 0) missingRequired.push('轴距');

  const finalWheelbaseM = wheelbaseM ?? presetBase.wheelbaseM;
  const finalBodyWidthM = bodyWidthM ?? presetBase.bodyWidthM;
  fieldSources.wheelbaseM = wheelbaseM !== null ? 'asset' : 'estimated';
  fieldSources.bodyWidthM = bodyWidthM !== null ? 'asset' : 'estimated';

  // 前后悬处理：双值资产 -> 单悬精确反算(derived) -> 双悬按族群比例分配(estimated)
  let finalFrontOverhangM: number;
  let finalRearOverhangM: number;
  const remainingLen = overallLengthM !== null ? Math.max(0, overallLengthM - finalWheelbaseM) : null;

  if (frontOverhangM !== null && rearOverhangM !== null) {
    finalFrontOverhangM = frontOverhangM;
    finalRearOverhangM = rearOverhangM;
    fieldSources.frontOverhangM = 'asset';
    fieldSources.rearOverhangM = 'asset';
  } else if (frontOverhangM !== null && remainingLen !== null) {
    finalFrontOverhangM = frontOverhangM;
    finalRearOverhangM = parseFloat(Math.max(0, remainingLen - frontOverhangM).toFixed(3));
    fieldSources.frontOverhangM = 'asset';
    fieldSources.rearOverhangM = 'derived';
  } else if (rearOverhangM !== null && remainingLen !== null) {
    finalRearOverhangM = rearOverhangM;
    finalFrontOverhangM = parseFloat(Math.max(0, remainingLen - rearOverhangM).toFixed(3));
    fieldSources.rearOverhangM = 'asset';
    fieldSources.frontOverhangM = 'derived';
  } else if (remainingLen !== null) {
    const [fRatio, rRatio] = presetMeta.defaultOverhangRatio;
    finalFrontOverhangM = parseFloat((remainingLen * fRatio).toFixed(3));
    finalRearOverhangM = parseFloat((remainingLen * rRatio).toFixed(3));
    fieldSources.frontOverhangM = 'estimated';
    fieldSources.rearOverhangM = 'estimated';
  } else {
    finalFrontOverhangM = presetBase.frontOverhangM;
    finalRearOverhangM = presetBase.rearOverhangM;
    fieldSources.frontOverhangM = 'estimated';
    fieldSources.rearOverhangM = 'estimated';
  }

  // 轮距处理：缺失默认 车宽 × 0.84
  const defaultTrackM = parseFloat((finalBodyWidthM * 0.84).toFixed(3));
  const finalFrontTrackM = frontTrackM ?? rearTrackM ?? defaultTrackM;
  const finalRearTrackM = rearTrackM ?? frontTrackM ?? defaultTrackM;
  fieldSources.frontTrackM = frontTrackM !== null ? 'asset' : 'estimated';
  fieldSources.rearTrackM = rearTrackM !== null ? 'asset' : 'estimated';

  // 胎宽处理
  const finalTireWidthM = tireWidthM ?? presetMeta.defaultTireWidthM;
  fieldSources.tireWidthM = tireWidthM !== null ? 'asset' : 'estimated';

  const input: TurningVehicleInput = {
    ...presetBase,
    name: displayName,
    presetId,
    wheelbaseM: parseFloat(finalWheelbaseM.toFixed(3)),
    frontTrackM: parseFloat(finalFrontTrackM.toFixed(3)),
    rearTrackM: parseFloat(finalRearTrackM.toFixed(3)),
    frontOverhangM: parseFloat(finalFrontOverhangM.toFixed(3)),
    rearOverhangM: parseFloat(finalRearOverhangM.toFixed(3)),
    bodyWidthM: parseFloat(finalBodyWidthM.toFixed(3)),
    tireWidthM: finalTireWidthM,
    inputMode: 'pm_estimate',
    steeringArch: isFourWheelSteer ? '4ws_opposite' : '2ws',
    frontSteerDeg: 36,
    rearSteerDeg: isFourWheelSteer ? -10 : 0,
    regVehicleClass: isBusClass ? 'bus' : presetMeta.regVehicleClass,
    nominalTurningRadiusM,
    fieldSources,
  };

  let nominalSteerWarning: string | null = null;
  if (nominalTurningRadiusM !== null && missingRequired.length === 0) {
    const solved = solveFrontAngleFromRadius(input, nominalTurningRadiusM, nominalRadiusType);
    if (solved.status === 'solved') {
      input.frontSteerDeg = parseFloat(solved.value.toFixed(2));
      fieldSources.frontSteerDeg = 'derived';
      if (solved.warning) nominalSteerWarning = solved.warning;
    } else {
      fieldSources.frontSteerDeg = 'estimated';
      nominalSteerWarning = `标称半径 ${nominalTurningRadiusM.toFixed(2)}m 在 2WS [5°, 60°] 范围内无解，已回退默认 36°`;
    }
  } else {
    fieldSources.frontSteerDeg = 'estimated';
  }

  return {
    input,
    fieldSources,
    missingRequired,
    nominalTurningRadiusM,
    nominalRadiusType,
    nominalSteerWarning,
    sourceAssetKey: `${sheet.fileName}::${displayName}`,
    matchedCount,
  };
}

/** 统计当前字段来源中仍处于 estimated 状态的数量 */
export function countEstimatedFields(sources: FieldSourceMap): number {
  return Object.values(sources).filter((s) => s === 'estimated').length;
}
