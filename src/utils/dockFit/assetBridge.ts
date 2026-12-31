// 双源只读导入桥接（车型资产库 + 整车设计器快照 → 月台适配车端初值，永不回写源数据）

import { parseCargoInnerDimensions } from '../cargoInnerDimensions';
import type { SheetData } from '../../types';
import type { DockFitTransferPayload } from '../../types/moduleBridge';
import type { DerivedMetrics, VehicleParams } from '../../components/VehicleDesigner/types';
import type { DockFitScenario, FieldMeta, VehicleDockParams, TailgateParams } from './types';

export interface ExtractedDockAsset {
  vehiclePatch: Partial<VehicleDockParams>;
  tailgatePatch: Partial<TailgateParams>;
  fieldMeta: Record<string, FieldMeta>;
  matchedLabels: string[];
  missingLabels: string[];
  hasTailgateSpec: boolean;
  sourceLabel: string;
}

function parseFirstNum(raw: string | number): number | null {
  const m = String(raw ?? '').match(/(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

function parseTwoDims(raw: string | number): [number, number] | null {
  const m = String(raw ?? '').match(/(\d{3,4})\s*[*×xX]\s*(\d{3,4})/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2])];
}

function parseThreeDims(raw: string | number): [number, number, number] | null {
  const m = String(raw ?? '').match(/(\d{3,5})\s*[*×xX]\s*(\d{3,5})\s*[*×xX]\s*(\d{3,5})/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])];
}

/**
 * 从 VPW 车型资产只读解析尾门货台与尾板参数（严禁修改源 SheetData）。
 * 优先匹配资产库实有字段名：`尾门货台高度（mm）`、`尾板规格`、`尾板类型`、`尾板额定载荷`、`外廓尺寸`、`后门最大开启宽度`。
 */
export function extractDockVehicleFromAsset(
  sheet: SheetData,
  productName?: string,
): ExtractedDockAsset {
  const rows = productName
    ? sheet.data.filter((r) => (r.productName || sheet.fileName) === productName)
    : sheet.data;
  const activeRows = rows.length > 0 ? rows : sheet.data;
  const displayName =
    productName || activeRows[0]?.productName || sheet.fileName.replace(/\.json$/i, '');

  const vehiclePatch: Partial<VehicleDockParams> = {
    modelLabel: displayName,
    sourceNote: `车型资产：${sheet.fileName}`,
  };
  const tailgatePatch: Partial<TailgateParams> = {};
  const fieldMeta: Record<string, FieldMeta> = {};
  const matchedLabels: string[] = [];
  let hasTailgateSpec = false;

  const markAsset = (key: string, label: string) => {
    fieldMeta[key] = { quality: 'measured', source: `车型资产 · ${displayName}` };
    matchedLabels.push(label);
  };

  let combined: ReturnType<typeof parseCargoInnerDimensions>;
  for (const row of activeRows) {
    const name = (row.name || '').trim();
    const raw = row.value;
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const text = String(raw).trim();
    combined ??= parseCargoInnerDimensions(name, text);

    if (/尾门货台高度|后门货台高度|货台离地高度|货台高度/.test(name) && vehiclePatch.cargoFloorHeightMm === undefined) {
      const n = parseFirstNum(text);
      if (n && n > 200 && n < 2500) {
        vehiclePatch.cargoFloorHeightMm = n;
        markAsset('vehicle.cargoFloorHeightMm', `货台高度 ${n} mm`);
      }
      continue;
    }

    if (/尾板规格/.test(name) && tailgatePatch.lengthMm === undefined) {
      const pair = parseTwoDims(text);
      if (pair) {
        // 行业常见写法：宽*长（如 2100*1800），大值通常为宽度
        const widthMm = Math.max(pair[0], pair[1]);
        const lengthMm = Math.min(pair[0], pair[1]);
        tailgatePatch.widthMm = widthMm;
        tailgatePatch.lengthMm = lengthMm;
        hasTailgateSpec = true;
        markAsset('tailgate.widthMm', `尾板宽 ${widthMm} mm`);
        markAsset('tailgate.lengthMm', `尾板长 ${lengthMm} mm`);
      }
      continue;
    }

    if (/尾板额定载荷/.test(name)) {
      const n = parseFirstNum(text);
      if (n && n > 0) {
        tailgatePatch.ratedLoadKg = n;
        hasTailgateSpec = true;
        matchedLabels.push(`额定载荷 ${n} kg`);
      }
      continue;
    }

    if (/尾板类型/.test(name) && text !== '无') {
      tailgatePatch.typeNote = text;
      hasTailgateSpec = true;
      matchedLabels.push(`尾板类型 ${text}`);
      continue;
    }

    if (/外廓尺寸|整车尺寸/.test(name) && vehiclePatch.overallWidthMm === undefined) {
      const dims = parseThreeDims(text);
      if (dims) {
        vehiclePatch.overallWidthMm = dims[1];
        markAsset('vehicle.overallWidthMm', `整车宽 ${dims[1]} mm`);
      }
      continue;
    }

    if (/车宽|整车宽度/.test(name) && vehiclePatch.overallWidthMm === undefined) {
      const n = parseFirstNum(text);
      if (n && n > 800 && n < 3000) {
        vehiclePatch.overallWidthMm = n;
        markAsset('vehicle.overallWidthMm', `整车宽 ${n} mm`);
      }
      continue;
    }

    if (/后门.*宽|尾门.*宽/.test(name) && vehiclePatch.rearDoorClearWidthMm === undefined) {
      const n = parseFirstNum(text);
      if (n && n > 500 && n < 2600) {
        vehiclePatch.rearDoorClearWidthMm = n;
        markAsset('vehicle.rearDoorClearWidthMm', `后门净宽 ${n} mm`);
      }
      continue;
    }

    if (/货厢内宽|厢体内宽/.test(name) && vehiclePatch.rearDoorClearWidthMm === undefined) {
      const n = parseFirstNum(text);
      if (n && n > 500 && n < 2600) {
        vehiclePatch.rearDoorClearWidthMm = n;
        markAsset('vehicle.rearDoorClearWidthMm', `后门净宽 ${n} mm（取自厢宽）`);
      }
      continue;
    }

    if (/货厢内长|厢长/.test(name)) {
      const n = parseFirstNum(text);
      if (n && n > 1000 && n < 12000) {
        vehiclePatch.cargoLengthMm = n;
      }
      continue;
    }

    if (/货厢内高|厢高/.test(name)) {
      const n = parseFirstNum(text);
      if (n && n > 800 && n < 4000) {
        vehiclePatch.cargoHeightMm = n;
      }
    }
  }

  // 厢宽不是门洞实测净宽，组合尺寸仅补充月台所需的厢长、厢高。
  if (combined && combined.length > 1000 && combined.length < 12000 && vehiclePatch.cargoLengthMm === undefined) {
    vehiclePatch.cargoLengthMm = combined.length;
    markAsset('vehicle.cargoLengthMm', `厢长 ${combined.length} mm`);
  }
  if (combined && combined.height > 800 && combined.height < 4000 && vehiclePatch.cargoHeightMm === undefined) {
    vehiclePatch.cargoHeightMm = combined.height;
    markAsset('vehicle.cargoHeightMm', `厢高 ${combined.height} mm`);
  }
  const missingLabels: string[] = [];
  if (vehiclePatch.cargoFloorHeightMm === undefined) missingLabels.push('尾门货台高度');
  if (tailgatePatch.lengthMm === undefined) missingLabels.push('尾板规格（长×宽）');
  if (vehiclePatch.rearDoorClearWidthMm === undefined) missingLabels.push('后门净宽');

  return {
    vehiclePatch,
    tailgatePatch,
    fieldMeta,
    matchedLabels,
    missingLabels,
    hasTailgateSpec,
    sourceLabel: `车型资产 · ${displayName}`,
  };
}

/** 从「整车设计」参数快照构建月台适配单向传输载荷（永不回写整车设计） */
export function buildDockFitTransferFromDesigner(
  params: VehicleParams,
  derived: DerivedMetrics,
  sourceLabel: string,
): DockFitTransferPayload {
  return {
    sourceLabel,
    platformHeightMm: Math.round(params.platformHeight),
    cargoWidthMm: Math.round(params.cargoWidth),
    overallWidthMm: Math.round(params.overallWidth),
    cargoLengthMm: Math.round(params.cargoLength),
    cargoHeightMm: Math.round(params.cargoHeight),
    rearOverhangMm: Math.round(derived.effectiveRearOverhang),
    rearMinGroundClearanceMm: Math.round(params.rearMinGroundClearance),
    wheelRadiusMm: Math.round(params.wheelRadius),
  };
}

/** 将整车设计 / 车型资产 / 现场调研传输载荷只读合并到月台适配场景 */
export function applyDockFitTransfer(
  scenario: DockFitScenario,
  payload: DockFitTransferPayload,
): DockFitScenario {
  const nextFieldMeta = { ...scenario.fieldMeta };
  const isSurveyOrAsset = payload.sourceLabel.startsWith('现场调研') || payload.sourceLabel.startsWith('车型资产');
  const mark = (key: string, quality: 'measured' | 'estimated' = isSurveyOrAsset ? 'measured' : 'estimated') => {
    nextFieldMeta[key] = { quality, source: payload.sourceLabel };
  };
  if (payload.platformHeightMm !== undefined) mark('vehicle.cargoFloorHeightMm');
  if (payload.overallWidthMm !== undefined) mark('vehicle.overallWidthMm');
  if (payload.cargoWidthMm !== undefined) mark('vehicle.rearDoorClearWidthMm');
  if (payload.tailgateLengthMm !== undefined) mark('tailgate.lengthMm');
  if (payload.tailgateWidthMm !== undefined) mark('tailgate.widthMm');
  if (payload.bayDockHeightMm !== undefined) mark('bay.dockHeightMm', 'measured');
  if (payload.bayOpeningWidthMm !== undefined) mark('bay.openingWidthMm', 'measured');
  if (payload.bayUnderClearanceDepthMm !== undefined) mark('bay.underClearanceDepthMm', 'measured');
  if (payload.bayUnderClearanceHeightMm !== undefined) mark('bay.underClearanceHeightMm', 'measured');

  const isBayOnly =
    payload.stationName !== undefined ||
    payload.bayDockHeightMm !== undefined ||
    payload.bayOpeningWidthMm !== undefined;

  return {
    ...scenario,
    fieldMeta: nextFieldMeta,
    bay: {
      ...scenario.bay,
      ...(payload.stationName !== undefined ? { stationName: payload.stationName } : {}),
      ...(payload.bayCode !== undefined ? { bayCode: payload.bayCode } : {}),
      ...(payload.bayDockHeightMm !== undefined ? { dockHeightMm: payload.bayDockHeightMm } : {}),
      ...(payload.bayOpeningWidthMm !== undefined ? { openingWidthMm: payload.bayOpeningWidthMm } : {}),
      ...(payload.bayUnderClearanceDepthMm !== undefined
        ? { underClearanceDepthMm: payload.bayUnderClearanceDepthMm }
        : {}),
      ...(payload.bayUnderClearanceHeightMm !== undefined
        ? { underClearanceHeightMm: payload.bayUnderClearanceHeightMm }
        : {}),
    },
    vehicle: {
      ...scenario.vehicle,
      ...(!isBayOnly || payload.platformHeightMm !== undefined
        ? {
            modelLabel: payload.sourceLabel,
            sourceNote: `单向导入自「${payload.sourceLabel}」（不回写原数据）`,
          }
        : {}),
      cargoFloorHeightMm: payload.platformHeightMm ?? scenario.vehicle.cargoFloorHeightMm,
      overallWidthMm: payload.overallWidthMm ?? scenario.vehicle.overallWidthMm,
      rearDoorClearWidthMm:
        payload.rearDoorClearWidthMm ??
        (payload.cargoWidthMm
          ? Math.max(800, payload.cargoWidthMm - 140)
          : scenario.vehicle.rearDoorClearWidthMm),
      rearDoorType: payload.rearDoorType ?? scenario.vehicle.rearDoorType,
      doorThicknessMm: payload.doorThicknessMm ?? scenario.vehicle.doorThicknessMm,
      doorOpenAngleDeg: payload.doorOpenAngleDeg ?? scenario.vehicle.doorOpenAngleDeg,
      cargoLengthMm: payload.cargoLengthMm ?? scenario.vehicle.cargoLengthMm,
      cargoHeightMm: payload.cargoHeightMm ?? scenario.vehicle.cargoHeightMm,
      rearOverhangMm: payload.rearOverhangMm ?? scenario.vehicle.rearOverhangMm,
      rearGroundClearanceMm:
        payload.rearMinGroundClearanceMm ?? scenario.vehicle.rearGroundClearanceMm,
      wheelRadiusMm: payload.wheelRadiusMm ?? scenario.vehicle.wheelRadiusMm,
    },
    tailgate: {
      ...scenario.tailgate,
      ...(payload.tailgateLengthMm !== undefined ? { lengthMm: payload.tailgateLengthMm } : {}),
      ...(payload.tailgateWidthMm !== undefined ? { widthMm: payload.tailgateWidthMm } : {}),
      ...(payload.tailgateRatedLoadKg !== undefined
        ? { ratedLoadKg: payload.tailgateRatedLoadKg }
        : {}),
    },
  };
}

/** 将资产库解析结果只读合并到月台适配场景 */
export function applyExtractedDockAsset(
  scenario: DockFitScenario,
  extracted: ExtractedDockAsset,
): DockFitScenario {
  return {
    ...scenario,
    fieldMeta: {
      ...scenario.fieldMeta,
      ...extracted.fieldMeta,
    },
    vehicle: {
      ...scenario.vehicle,
      ...extracted.vehiclePatch,
    },
    tailgate: {
      ...scenario.tailgate,
      ...extracted.tailgatePatch,
    },
  };
}
