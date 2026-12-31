// 货箱设计跨模块只读桥接：
// 1. 整车设计 → 货箱设计（支持全量与「仅取底盘与标准外廓」模式，显式换算 floorHeightMm = platformHeight + cargoWallThickness）
// 2. 车型资产 → 货箱设计（只读解析，标出缺失项与来源）
// 3. 货箱设计 → 月台适配（显式传递尾门净宽/形式/扇厚/开角，禁止拿门扇高替代洞口净高）

import { parseCargoInnerDimensions } from '../cargoInnerDimensions';
import type { SheetData } from '../../types';
import type {
  CargoBoxTransferPayload,
  DockFitTransferPayload,
} from '../../types/moduleBridge';
import type { VehicleParams } from '../../components/VehicleDesigner/types';
import { resolveBoxGeometry } from './boxModel';
import { evaluateOpeningMetrics } from './doorKinematics';
import type { CargoScheme, ChassisDimensions, StandardEnvelope } from './types';

export interface MappedFieldPreview {
  field: string;
  value: string;
  source: string;
  formula?: string;
}

export function buildCargoTransferFromDesigner(
  params: VehicleParams,
  sourceLabel: string,
  chassisOnly = false,
): CargoBoxTransferPayload {
  const wallT = Math.max(0, Math.round(params.cargoWallThickness));
  const floorHeightMm = Math.round(params.platformHeight + wallT);
  return {
    sourceLabel,
    chassisOnly,
    cargoInnerLengthMm: chassisOnly ? undefined : Math.round(params.innerCargoLength),
    cargoInnerWidthMm: chassisOnly ? undefined : Math.round(params.innerCargoWidth),
    cargoInnerHeightMm: chassisOnly ? undefined : Math.round(params.innerCargoHeight),
    cargoWallThicknessMm: chassisOnly ? undefined : wallT,
    floorHeightMm: chassisOnly ? undefined : floorHeightMm,
    chassis: {
      frontModuleLengthMm: Math.round(params.frontModuleLength),
      frontModuleHeightMm: Math.round(params.frontModuleHeight),
      frontModuleWidthMm: Math.round(params.frontModuleWidth ?? params.overallWidth),
      cargoGapMm: Math.round(params.cargoGap),
      platformHeightMm: Math.round(params.platformHeight),
      platformLengthMm: Math.round(Math.max(500, params.chassisLength - params.frontModuleLength)),
      platformWidthMm: Math.round(params.chassisWidth),
      wheelbaseMm: Math.round(params.wheelbase),
      frontOverhangMm: Math.round(params.chassisOverhangFront),
      wheelRadiusMm: Math.round(params.wheelRadius),
      wheelWidthMm: Math.round(params.tireWidth || 195),
      trackWidthMm: Math.round(params.trackWidth),
      sourceLabel,
    },
    standardEnvelope: {
      lengthMm: Math.round(params.overallLength),
      widthMm: Math.round(params.overallWidth),
      heightMm: Math.round(params.overallHeight),
      sourceLabel,
    },
  };
}

export function applyCargoTransfer(
  scheme: CargoScheme,
  payload: CargoBoxTransferPayload,
  mode: 'full' | 'chassis_only',
): { scheme: CargoScheme; mapped: MappedFieldPreview[]; unmapped: string[] } {
  const mapped: MappedFieldPreview[] = [];
  const unmapped: string[] = [];
  const next = structuredClone(scheme);

  if (payload.chassis) {
    const c = payload.chassis;
    const merged: ChassisDimensions = {
      ...next.chassisPreview.chassis,
      ...c,
      sourceLabel: payload.sourceLabel,
    };
    next.chassisPreview.chassis = merged;
    next.chassisPreview.enabled = true;
    next.chassisPreview.visible = true;
    mapped.push(
      { field: '前模块长度', value: `${merged.frontModuleLengthMm} mm`, source: payload.sourceLabel },
      { field: '厢前间隙', value: `${merged.cargoGapMm} mm`, source: payload.sourceLabel },
      { field: '承载平台高', value: `${merged.platformHeightMm} mm`, source: payload.sourceLabel },
      { field: '轴距', value: `${merged.wheelbaseMm} mm`, source: payload.sourceLabel },
    );
  }
  if (payload.standardEnvelope) {
    const std: StandardEnvelope = {
      ...next.chassisPreview.standardEnvelope,
      ...payload.standardEnvelope,
      sourceLabel: payload.sourceLabel,
    };
    next.chassisPreview.standardEnvelope = std;
    next.chassisPreview.showStandardEnvelope = true;
    mapped.push({
      field: '标准外廓 L×W×H',
      value: `${std.lengthMm ?? '-'}×${std.widthMm ?? '-'}×${std.heightMm ?? '-'} mm`,
      source: payload.sourceLabel,
    });
  }

  if (mode === 'full') {
    const wt = payload.cargoWallThicknessMm ?? next.box.thickness.floor;
    if (payload.cargoWallThicknessMm !== undefined) {
      next.box.thickness = {
        front: wt,
        rear: wt,
        left: wt,
        right: wt,
        floor: wt,
        roof: wt,
      };
      mapped.push({ field: '六面初值板厚', value: `${wt} mm`, source: payload.sourceLabel });
    }
    if (payload.cargoInnerLengthMm && payload.cargoInnerWidthMm && payload.cargoInnerHeightMm) {
      next.box.driveMode = 'inner';
      next.box.innerInput = {
        length: payload.cargoInnerLengthMm,
        width: payload.cargoInnerWidthMm,
        height: payload.cargoInnerHeightMm,
      };
      mapped.push({
        field: '主体内尺寸',
        value: `${payload.cargoInnerLengthMm}×${payload.cargoInnerWidthMm}×${payload.cargoInnerHeightMm} mm`,
        source: payload.sourceLabel,
      });
    } else {
      unmapped.push('主体内尺寸缺失，保留当前值');
    }
    if (payload.floorHeightMm !== undefined) {
      next.box.floorHeightMm = payload.floorHeightMm;
      const plat = payload.chassis?.platformHeightMm;
      mapped.push({
        field: '内地板离地高',
        value: `${payload.floorHeightMm} mm`,
        source: payload.sourceLabel,
        formula: plat !== undefined ? `platformHeight(${plat}) + cargoWallThickness(${wt})` : undefined,
      });
    } else {
      unmapped.push('地板离地高缺失，保留当前值');
    }
  } else {
    mapped.push({ field: '货箱本体', value: '保持不变（仅导入底盘与标准外廓）', source: '用户选择' });
  }

  next.sourceNote = `参考来源：${payload.sourceLabel}（不回写原车）`;
  return { scheme: next, mapped, unmapped };
}

function parseFirstNum(raw: unknown): number | null {
  const m = String(raw ?? '').match(/(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number.parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function extractCargoTransferFromAsset(
  sheet: SheetData,
  productName?: string,
): { payload: CargoBoxTransferPayload; mapped: MappedFieldPreview[]; missing: string[] } {
  const rows = productName
    ? sheet.data.filter((r) => (r.productName || sheet.fileName) === productName)
    : sheet.data;
  const active = rows.length > 0 ? rows : sheet.data;
  const name = productName || active[0]?.productName || sheet.fileName.replace(/\.json$/i, '');
  const sourceLabel = `车型资产 · ${name}`;

  let combined: ReturnType<typeof parseCargoInnerDimensions>;
  let innerL: number | undefined;
  let innerW: number | undefined;
  let innerH: number | undefined;
  let floorH: number | undefined;
  let stdL: number | undefined;
  let stdW: number | undefined;
  let stdH: number | undefined;
  const mapped: MappedFieldPreview[] = [];

  for (const r of active) {
    const k = (r.name || '').trim();
    const v = r.value;
    if (v === null || v === undefined || String(v).trim() === '') continue;
    const text = String(v).trim();
    combined ??= parseCargoInnerDimensions(k, text);
    if (/货[厢箱]内长|厢体内长/.test(k) && !innerL) {
      const n = parseFirstNum(text);
      if (n && n > 500) { innerL = Math.round(n); mapped.push({ field: '主体内长', value: `${innerL} mm`, source: sourceLabel }); }
    } else if (/货[厢箱]内宽|厢体内宽/.test(k) && !innerW) {
      const n = parseFirstNum(text);
      if (n && n > 500) { innerW = Math.round(n); mapped.push({ field: '主体内宽', value: `${innerW} mm`, source: sourceLabel }); }
    } else if (/货[厢箱]内高|厢体内高/.test(k) && !innerH) {
      const n = parseFirstNum(text);
      if (n && n > 500) { innerH = Math.round(n); mapped.push({ field: '主体内高', value: `${innerH} mm`, source: sourceLabel }); }
    } else if (/尾门货台高度|货台离地高度|地板离地高度/.test(k) && !floorH) {
      const n = parseFirstNum(text);
      if (n && n > 200) { floorH = Math.round(n); mapped.push({ field: '内地板离地高', value: `${floorH} mm`, source: sourceLabel }); }
    } else if (/外廓尺寸|整车尺寸/.test(k) && !stdL) {
      const m = text.match(/(\d{3,5})\s*[*×xX]\s*(\d{3,5})\s*[*×xX]\s*(\d{3,5})/);
      if (m) {
        stdL = Number(m[1]); stdW = Number(m[2]); stdH = Number(m[3]);
        mapped.push({ field: '标准外廓 L×W×H', value: `${stdL}×${stdW}×${stdH} mm`, source: sourceLabel });
      }
    }
  }

  if (combined) {
    if (!innerL) mapped.push({ field: '主体内长', value: `${combined.length} mm`, source: sourceLabel });
    if (!innerW) mapped.push({ field: '主体内宽', value: `${combined.width} mm`, source: sourceLabel });
    if (!innerH) mapped.push({ field: '主体内高', value: `${combined.height} mm`, source: sourceLabel });
    innerL ??= combined.length;
    innerW ??= combined.width;
    innerH ??= combined.height;
  }
  const missing: string[] = [];
  if (!innerL) missing.push('货厢内长');
  if (!innerW) missing.push('货厢内宽');
  if (!innerH) missing.push('货厢内高');
  if (!floorH) missing.push('地板离地高');

  return {
    payload: {
      sourceLabel,
      cargoInnerLengthMm: innerL,
      cargoInnerWidthMm: innerW,
      cargoInnerHeightMm: innerH,
      floorHeightMm: floorH,
      standardEnvelope: stdL || stdW || stdH ? { lengthMm: stdL ?? null, widthMm: stdW ?? null, heightMm: stdH ?? null, sourceLabel } : undefined,
    },
    mapped,
    missing,
  };
}

/** 货箱设计 → 月台适配传输载荷（显式传 rearDoorClearWidthMm，禁止拿门扇高替代洞口净高） */
export function buildDockFitTransferFromCargoBox(
  scheme: CargoScheme,
): { payload: DockFitTransferPayload; unmappedNotes: string[] } {
  const boxGeo = resolveBoxGeometry(scheme.box);
  const rearDoor = scheme.doors.find((d) => d.face === 'rear');
  const unmappedNotes: string[] = [];

  const payload: DockFitTransferPayload = {
    sourceLabel: `货箱设计 · ${scheme.name}`,
    platformHeightMm: Math.round(boxGeo.floorHeightMm),
    overallWidthMm: Math.round(boxGeo.outer.width),
    cargoLengthMm: Math.round(boxGeo.inner.length),
    cargoHeightMm: Math.round(boxGeo.inner.height),
    cargoWidthMm: Math.round(boxGeo.inner.width),
  };

  if (rearDoor) {
    const metrics = evaluateOpeningMetrics(rearDoor, boxGeo);
    payload.rearDoorClearWidthMm = Math.round(metrics.staticClearWidthMm);
    const maxAngle = Math.max(...rearDoor.leaves.map((l) => l.maxOpenAngleDeg), 0);
    if (rearDoor.doorType === 'roller') {
      payload.rearDoorType = 'roller';
    } else if (rearDoor.doorType === 'swing_double' || rearDoor.doorType === 'swing_single') {
      payload.rearDoorType = maxAngle >= 220 ? 'swing_270' : 'swing_180';
      payload.doorOpenAngleDeg = Math.round(maxAngle);
    } else {
      unmappedNotes.push(`尾门形式「${rearDoor.doorType}」月台适配暂不原生支持，未映射门型`);
    }
    const maxT = Math.max(...rearDoor.leaves.map((l) => l.thicknessMm), 0);
    if (maxT > 0) payload.doorThicknessMm = Math.round(maxT);
    // 禁止用门扇高度替代洞口净高；此处显式注明洞口静态净高未映射给月台适配的 doorHeightMm
    unmappedNotes.push(`尾门洞口净高 ${Math.round(metrics.staticClearHeightMm)} mm 仅作参考，未用门扇高度覆盖`);
  } else {
    unmappedNotes.push('当前方案未配置尾部洞口，尾门参数未映射');
  }

  return { payload, unmappedNotes };
}
