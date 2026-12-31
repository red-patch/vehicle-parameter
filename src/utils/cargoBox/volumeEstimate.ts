// 货箱「容积测算」纯函数引擎（零 Three.js / React 依赖）
// 核心目标：把货箱内部高度与门框净高按真实结构层拆明白，卡住法规/工程红线，
// 精准推导三向可行区间与容积范围，支持一键卡线反算及多方案研发对齐表导出。

import { resolveBoxGeometry } from './boxModel';
import { adaptDoorsToBoxResize, getStaticClearUv } from './doorKinematics';
import { computeMeasurementReport, solveMaxInscribedCuboid } from './measurements';
import type {
  BreakdownItemKey,
  BreakdownPriority,
  CargoScheme,
  DoorFrameOverlapMode,
  DoorOpening,
  MaxCuboidResult,
  MeasurementReport,
  ResolvedBoxGeometry,
  VolumeBreakdownConfig,
  VolumeBreakdownItemNote,
  VolumeConstraints,
} from './types';

export interface ComplianceCheckItem {
  key: BreakdownItemKey;
  label: string;
  priority: BreakdownPriority;
  actual: number;
  limit: number | null;
  unit: 'mm' | 'm³';
  direction: 'max' | 'min';
  /** 正数表示余量充足，负数表示超出红线 */
  margin: number | null;
  status: 'pass' | 'fail' | 'unset';
  note: string;
}

export interface AxisFeasibleRange {
  minMm: number | null;
  maxMm: number | null;
  /** 下限 > 上限时表示约束互相冲突，差值为正数（mm） */
  conflictMm: number;
  regMaxMm: number | null;
  volMinMm: number | null;
  volMaxMm: number | null;
}

export interface VolumeEstimateResult {
  breakdown: VolumeBreakdownConfig;
  overlapMode: DoorFrameOverlapMode;

  // 垂向精确标高（相对地面 0，mm）—— 口径 A：货台高度 = 地面 → 花纹地板上表面（内地板标高）
  platformHeightMm: number;
  floorSheetMm: number;
  /** 底盘/副车架承载面标高（底板底面 = max(0, platformHeightMm - floorSheetMm)） */
  subframeElevationMm: number;
  innerFloorElevationMm: number;
  innerHeightMm: number;
  innerCeilingElevationMm: number;
  roofBeamMm: number;
  roofBeamTopElevationMm: number;
  roofCorrugationMm: number;
  unloadedVehicleHeightMm: number;

  // 门框 / 门洞截面标高（相对地面 0，mm）
  doorFrameHeaderMm: number;
  /** 门沿/门槛相对货台偏移（mm）：< 0 下沉，0 齐平，> 0 上凸 */
  doorSillMm: number;
  /** 有效门槛扣减量（mm）：仅上凸门槛扣减净高，下沉门沿不扣减 */
  effectiveSillDeductMm: number;
  /** 门沿/门槛顶面离地标高（max(0, platformHeightMm + doorSillMm)） */
  sillElevationMm: number;
  /** 门沿相对货台差值（= doorSillMm；负=下沉，正=上凸，0=齐平） */
  sillDeltaFromPlatformMm: number;
  /** 门框上梁相对箱内顶面下探量（cover 模式为 header - roofBeam，below 模式为 header） */
  doorHeaderDropIntoCavityMm: number;
  doorClearHeightMm: number;
  doorClearTopElevationMm: number;
  /** 门框上梁顶面离地标高 */
  doorFrameTopElevationMm: number;
  /** 箱内高 - 门框净高（结构造成的高度落差） */
  doorVsInnerHeightDeltaMm: number;
  /** 门框覆盖顶横梁恒等式校验：innerHeight + roofBeam === doorClearHeight + doorFrameHeader + effectiveSillDeduct */
  doorIdentityLeftMm: number;
  doorIdentityRightMm: number;
  linkedDoorId: string | null;
  linkedDoorCode: string | null;
  linkedDoorLabel: string | null;
  linkedDoorClearWidthMm: number | null;

  // 长宽外廓（mm）
  innerLengthMm: number;
  outerLengthMm: number;
  innerWidthMm: number;
  outerWidthMm: number;
  wallThicknessSumXMm: number;
  wallThicknessSumYMm: number;

  // 多口径容积（m³）
  nominalVolumeM3: number;
  nominalFormulaText: string;
  geometricVolumeM3: number | null;
  maxCuboidVolumeM3: number | null;
  memberLossM3: number | null;

  // 红线校验
  checks: ComplianceCheckItem[];
  overallStatus: 'pass' | 'fail' | 'unset';
  bottlenecks: string[];

  // 精确可行区间
  ranges: {
    innerHeight: AxisFeasibleRange;
    doorClearHeight: { minMm: number | null; maxMm: number | null; conflictMm: number };
    innerWidth: AxisFeasibleRange;
    innerLength: AxisFeasibleRange;
    volumeByHeightM3: { minM3: number | null; maxM3: number | null };
    volumeEnvelopeMaxM3: number | null;
  };

  // 目标容积反算建议
  suggestions: {
    targetVolumeM3: number | null;
    widthForTargetMm: number | null;
    lengthForTargetMm: number | null;
    heightForTargetMm: number | null;
  };
}

export interface VolumeEstimatePreset {
  id: string;
  label: string;
  description: string;
  build: (scheme: CargoScheme) => {
    breakdown: VolumeBreakdownConfig;
    innerLengthMm?: number;
    innerWidthMm?: number;
    innerHeightMm?: number;
  };
}

export interface AlignmentTableCell {
  schemeId: string;
  valueText: string;
  numericValue: number | null;
  deltaFromRef: number | null;
  formulaNote?: string;
  status?: 'pass' | 'fail' | 'unset';
  isLocked?: boolean;
  isUncertain?: boolean;
  isAffectedByUncertain?: boolean;
}

export type AlignmentOrderMode = 'physical_stack' | 'by_object';
export type AlignmentObjectGroup = 'vehicle' | 'box' | 'door' | 'member_volume' | 'summary';

export type AlignmentRowKey =
  | BreakdownItemKey
  | 'doorSill'
  | 'railDepth'
  | 'minChannelVolume'
  | 'overallStatus';

export interface AlignmentTableRow {
  key: AlignmentRowKey;
  orderIndex: number | null;
  objectGroup: AlignmentObjectGroup;
  objectGroupLabel: string;
  priority: BreakdownPriority;
  priorityNote: string;
  label: string;
  unit: string;
  remark: string;
  cells: AlignmentTableCell[];
}

export interface AlignmentTableData {
  referenceSchemeId: string;
  orderMode: AlignmentOrderMode;
  columns: Array<{
    schemeId: string;
    name: string;
    subtitle: string;
    isReference: boolean;
    overallStatus: 'pass' | 'fail' | 'unset';
  }>;
  rows: AlignmentTableRow[];
}

export const EMPTY_CONSTRAINTS: VolumeConstraints = {
  maxVehicleHeightMm: null,
  maxOuterWidthMm: null,
  maxOuterLengthMm: null,
  minPlatformHeightMm: null,
  minDoorClearHeightMm: null,
  minInnerHeightMm: null,
  minVolumeM3: null,
  maxVolumeM3: null,
};

function roundMm(val: number): number {
  return Math.round(val);
}

function roundVol(val: number): number {
  return Math.round(val * 100) / 100;
}

function fmtMeters(mm: number): string {
  const m = mm / 1000;
  if (Math.abs(m * 10 - Math.round(m * 10)) < 1e-6) return m.toFixed(1);
  if (Math.abs(m * 100 - Math.round(m * 100)) < 1e-6) return m.toFixed(2);
  return m.toFixed(3);
}

function pickDefaultLinkedDoor(scheme: CargoScheme): DoorOpening | undefined {
  return scheme.doors.find((d) => d.face === 'rear') ?? scheme.doors[0];
}

function getItemNote(
  breakdown: VolumeBreakdownConfig,
  key: BreakdownItemKey,
): VolumeBreakdownItemNote {
  return breakdown.itemNotes?.[key] ?? {};
}

export function computeDoorHeaderDropMm(breakdown: VolumeBreakdownConfig): number {
  if (breakdown.doorFrameOverlapMode === 'cover_roof_beam') {
    return breakdown.doorFrameHeaderMm - breakdown.roofBeamMm;
  }
  return breakdown.doorFrameHeaderMm;
}

function normalizeConstraints(
  input?: Partial<VolumeConstraints> | null,
  fallback?: VolumeConstraints,
): VolumeConstraints {
  const base = fallback ?? EMPTY_CONSTRAINTS;
  const pick = (k: keyof VolumeConstraints): number | null => {
    const v = input?.[k];
    if (v === null) return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    return base[k];
  };
  return {
    maxVehicleHeightMm: pick('maxVehicleHeightMm'),
    maxOuterWidthMm: pick('maxOuterWidthMm'),
    maxOuterLengthMm: pick('maxOuterLengthMm'),
    minPlatformHeightMm: pick('minPlatformHeightMm'),
    minDoorClearHeightMm: pick('minDoorClearHeightMm'),
    minInnerHeightMm: pick('minInnerHeightMm'),
    minVolumeM3: pick('minVolumeM3'),
    maxVolumeM3: pick('maxVolumeM3'),
  };
}

/** 从现有方案读取或智能推导结构拆解配置（纯函数，不修改原对象） */
export function resolveVolumeBreakdown(
  scheme: CargoScheme,
  boxGeo?: ResolvedBoxGeometry,
): VolumeBreakdownConfig {
  const geo = boxGeo ?? resolveBoxGeometry(scheme.box);
  const existing = scheme.volumeBreakdown;
  const linkedDoorDefault = pickDefaultLinkedDoor(scheme);

  const floorSheetMm = Math.max(0, roundMm(geo.thickness.floor));
  const platformHeightMm = Math.max(0, roundMm(geo.floorHeightMm));
  const roofBeamMm = Math.min(20, Math.max(0, roundMm(geo.thickness.roof)));
  const roofCorrugationMm = Math.max(0, roundMm(geo.thickness.roof - roofBeamMm));
  const defaultHeaderMm = linkedDoorDefault ? Math.max(0, roundMm(linkedDoorDefault.frame.topMm + roofBeamMm)) : 70;
  const defaultSillMm = linkedDoorDefault
    ? linkedDoorDefault.frame.sillHeightMm < 0 && linkedDoorDefault.frame.bottomMm <= 0
      ? Math.max(-200, roundMm(linkedDoorDefault.frame.sillHeightMm))
      : Math.max(0, Math.min(200, roundMm(Math.max(linkedDoorDefault.frame.sillHeightMm, linkedDoorDefault.frame.bottomMm))))
    : 0;

  const fallbackConstraints: VolumeConstraints = {
    ...EMPTY_CONSTRAINTS,
    maxVehicleHeightMm: scheme.chassisPreview.standardEnvelope.heightMm,
    maxOuterWidthMm: scheme.chassisPreview.standardEnvelope.widthMm,
    maxVolumeM3: scheme.measurement.targetVolumeM3,
  };

  if (!existing) {
    return {
      platformHeightMm,
      floorSheetMm,
      roofBeamMm,
      roofCorrugationMm,
      roofCorrugationNote: '',
      linkedDoorId: linkedDoorDefault?.id ?? null,
      doorFrameHeaderMm: defaultHeaderMm,
      doorSillMm: defaultSillMm,
      doorFrameOverlapMode: 'cover_roof_beam',
      constraints: fallbackConstraints,
      itemNotes: {},
    };
  }

  const resolvedDoorId =
    existing.linkedDoorId === null
      ? null
      : existing.linkedDoorId && scheme.doors.some((d) => d.id === existing.linkedDoorId)
        ? existing.linkedDoorId
        : linkedDoorDefault?.id ?? null;

  return {
    platformHeightMm: Number.isFinite(existing.platformHeightMm) ? Math.max(0, roundMm(existing.platformHeightMm)) : platformHeightMm,
    floorSheetMm: Number.isFinite(existing.floorSheetMm) ? Math.max(0, roundMm(existing.floorSheetMm)) : floorSheetMm,
    roofBeamMm: Number.isFinite(existing.roofBeamMm) ? Math.max(0, roundMm(existing.roofBeamMm)) : roofBeamMm,
    roofCorrugationMm: Number.isFinite(existing.roofCorrugationMm) ? Math.max(0, roundMm(existing.roofCorrugationMm)) : roofCorrugationMm,
    roofCorrugationNote: existing.roofCorrugationNote ?? '',
    linkedDoorId: resolvedDoorId,
    doorFrameHeaderMm: Number.isFinite(existing.doorFrameHeaderMm) ? Math.max(0, roundMm(existing.doorFrameHeaderMm)) : defaultHeaderMm,
    doorSillMm: Number.isFinite(existing.doorSillMm)
      ? Math.max(-200, Math.min(200, roundMm(existing.doorSillMm)))
      : defaultSillMm,
    doorFrameOverlapMode: existing.doorFrameOverlapMode === 'below_roof_beam' ? 'below_roof_beam' : 'cover_roof_beam',
    constraints: normalizeConstraints(existing.constraints, fallbackConstraints),
    itemNotes: existing.itemNotes ? structuredClone(existing.itemNotes) : {},
  };
}

/** 计算结构拆解、门框落差、红线校核、可行范围与反算建议 */
export function evaluateVolumeEstimate(
  scheme: CargoScheme,
  boxGeo?: ResolvedBoxGeometry,
  report?: MeasurementReport | null,
  cuboid?: MaxCuboidResult | null,
): VolumeEstimateResult {
  const geo = boxGeo ?? resolveBoxGeometry(scheme.box);
  const breakdown = resolveVolumeBreakdown(scheme, geo);
  const c = breakdown.constraints;

  const platformHeightMm = breakdown.platformHeightMm;
  const floorSheetMm = breakdown.floorSheetMm;
  const roofBeamMm = breakdown.roofBeamMm;
  const roofCorrugationMm = breakdown.roofCorrugationMm;
  const innerHeightMm = roundMm(geo.inner.height);
  const innerLengthMm = roundMm(geo.inner.length);
  const innerWidthMm = roundMm(geo.inner.width);
  const outerLengthMm = roundMm(geo.outer.length);
  const outerWidthMm = roundMm(geo.outer.width);
  const wallThicknessSumXMm = roundMm(geo.thickness.front + geo.thickness.rear);
  const wallThicknessSumYMm = roundMm(geo.thickness.left + geo.thickness.right);

  const subframeElevationMm = Math.max(0, platformHeightMm - floorSheetMm);
  const innerFloorElevationMm = platformHeightMm;
  const innerCeilingElevationMm = innerFloorElevationMm + innerHeightMm;
  const roofBeamTopElevationMm = innerCeilingElevationMm + roofBeamMm;
  const unloadedVehicleHeightMm = roofBeamTopElevationMm + roofCorrugationMm;

  const doorHeaderDropIntoCavityMm = computeDoorHeaderDropMm(breakdown);
  const doorSillMm = breakdown.doorSillMm;
  const effectiveSillDeductMm = Math.max(0, doorSillMm);
  const sillElevationMm = Math.max(0, platformHeightMm + doorSillMm);
  const sillDeltaFromPlatformMm = doorSillMm;
  const doorClearHeightMm = Math.max(0, roundMm(innerHeightMm - doorHeaderDropIntoCavityMm - effectiveSillDeductMm));
  const doorClearTopElevationMm = innerFloorElevationMm + effectiveSillDeductMm + doorClearHeightMm;
  const doorFrameTopElevationMm = doorClearTopElevationMm + breakdown.doorFrameHeaderMm;
  const doorVsInnerHeightDeltaMm = innerHeightMm - doorClearHeightMm;

  const doorIdentityLeftMm =
    breakdown.doorFrameOverlapMode === 'cover_roof_beam'
      ? innerHeightMm + roofBeamMm
      : innerHeightMm;
  const doorIdentityRightMm = doorClearHeightMm + breakdown.doorFrameHeaderMm + effectiveSillDeductMm;

  const linkedDoor = breakdown.linkedDoorId
    ? scheme.doors.find((d) => d.id === breakdown.linkedDoorId)
    : undefined;
  const linkedDoorClearWidthMm = linkedDoor
    ? roundMm(getStaticClearUv(linkedDoor, geo).widthMm)
    : null;

  const nominalVolumeM3 = (innerLengthMm * innerWidthMm * innerHeightMm) / 1e9;
  const nominalFormulaText = `${fmtMeters(innerLengthMm)}×${fmtMeters(innerWidthMm)}×${fmtMeters(innerHeightMm)}`;

  const resolvedReport = report === undefined ? computeMeasurementReport(scheme, geo) : report;
  const geometricVolumeM3 = resolvedReport?.rows.find((r) => r.key === 'geometric')?.volumeM3 ?? null;
  const resolvedCuboid = cuboid === undefined ? solveMaxInscribedCuboid(scheme, geo) : cuboid;
  const maxCuboidVolumeM3 = resolvedCuboid && resolvedCuboid.found ? resolvedCuboid.volumeM3 : null;
  const memberLossM3 = geometricVolumeM3 !== null ? Math.max(0, nominalVolumeM3 - geometricVolumeM3) : null;

  const makeCheck = (
    key: BreakdownItemKey,
    label: string,
    actual: number,
    limit: number | null,
    unit: 'mm' | 'm³',
    direction: 'max' | 'min',
    defaultPriority: BreakdownPriority = 'none',
    defaultNote = '',
  ): ComplianceCheckItem => {
    const meta = getItemNote(breakdown, key);
    const margin =
      limit === null ? null : direction === 'max' ? limit - actual : actual - limit;
    const status: ComplianceCheckItem['status'] =
      margin === null ? 'unset' : margin >= -1e-6 ? 'pass' : 'fail';
    return {
      key,
      label,
      priority: meta.priority ?? defaultPriority,
      actual,
      limit,
      unit,
      direction,
      margin,
      status,
      note: meta.note ?? defaultNote,
    };
  };

  const checks: ComplianceCheckItem[] = [
    makeCheck('vehicleHeight', '空载整车高度', unloadedVehicleHeightMm, c.maxVehicleHeightMm, 'mm', 'max', 'P0'),
    makeCheck('doorClearHeight', '门框净高', doorClearHeightMm, c.minDoorClearHeightMm, 'mm', 'min', 'P0-1'),
    makeCheck('platformHeight', '货台高度（空载）', platformHeightMm, c.minPlatformHeightMm, 'mm', 'min', 'P0-1'),
    makeCheck('innerHeight', '货厢内高', innerHeightMm, c.minInnerHeightMm, 'mm', 'min', 'P1'),
    makeCheck('innerWidth', '整车外宽', outerWidthMm, c.maxOuterWidthMm, 'mm', 'max', 'P0'),
    makeCheck('innerLength', '货箱外长', outerLengthMm, c.maxOuterLengthMm, 'mm', 'max', 'P0'),
    makeCheck('volume', '货厢容积（上限）', roundVol(nominalVolumeM3), c.maxVolumeM3, 'm³', 'max', 'P2'),
  ];

  if (c.minVolumeM3 !== null) {
    checks.push(
      makeCheck('volume', '货厢容积（下限）', roundVol(nominalVolumeM3), c.minVolumeM3, 'm³', 'min', 'P2'),
    );
  }

  const activeChecks = checks.filter((ck) => ck.status !== 'unset');
  const overallStatus: VolumeEstimateResult['overallStatus'] =
    activeChecks.length === 0
      ? 'unset'
      : activeChecks.some((ck) => ck.status === 'fail')
        ? 'fail'
        : 'pass';

  const bottlenecks: string[] = [];
  for (const ck of activeChecks) {
    if (ck.status === 'fail' && ck.margin !== null) {
      const val = ck.unit === 'mm' ? `${Math.round(Math.abs(ck.margin))} mm` : `${Math.abs(ck.margin).toFixed(2)} m³`;
      bottlenecks.push(`${ck.label}${ck.direction === 'max' ? '超出' : '低于'}红线 ${val}`);
    } else if (ck.margin !== null && ((ck.unit === 'mm' && ck.margin <= 10) || (ck.unit === 'm³' && ck.margin <= 0.1))) {
      const val = ck.unit === 'mm' ? `${Math.round(ck.margin)} mm` : `${ck.margin.toFixed(2)} m³`;
      bottlenecks.push(`${ck.label}贴近红线（余量 ${val}）`);
    }
  }

  // ---- 三向可行区间 ----
  const fixedStackHeightMm = platformHeightMm + roofBeamMm + roofCorrugationMm;
  const heightFromDoorMin =
    c.minDoorClearHeightMm !== null ? c.minDoorClearHeightMm + doorHeaderDropIntoCavityMm + effectiveSillDeductMm : null;
  const innerHMinCandidates = [c.minInnerHeightMm, heightFromDoorMin].filter((v): v is number => v !== null);
  const innerHMin = innerHMinCandidates.length > 0 ? Math.max(...innerHMinCandidates) : null;
  const innerHMax = c.maxVehicleHeightMm !== null ? c.maxVehicleHeightMm - fixedStackHeightMm : null;
  const innerHConflict = innerHMin !== null && innerHMax !== null && innerHMin > innerHMax ? innerHMin - innerHMax : 0;

  const doorHMin = innerHMin !== null ? Math.max(0, innerHMin - doorHeaderDropIntoCavityMm - effectiveSillDeductMm) : null;
  const doorHMax = innerHMax !== null ? Math.max(0, innerHMax - doorHeaderDropIntoCavityMm - effectiveSillDeductMm) : null;

  const widthRegMax = c.maxOuterWidthMm !== null ? c.maxOuterWidthMm - wallThicknessSumYMm : null;
  const lwDenom = innerLengthMm * innerHeightMm;
  const widthVolMin = c.minVolumeM3 !== null && lwDenom > 0 ? Math.ceil((c.minVolumeM3 * 1e9) / lwDenom) : null;
  const widthVolMax = c.maxVolumeM3 !== null && lwDenom > 0 ? Math.floor((c.maxVolumeM3 * 1e9) / lwDenom) : null;
  const widthMaxCandidates = [widthRegMax, widthVolMax].filter((v): v is number => v !== null);
  const widthMax = widthMaxCandidates.length > 0 ? Math.min(...widthMaxCandidates) : null;
  const widthConflict = widthVolMin !== null && widthMax !== null && widthVolMin > widthMax ? widthVolMin - widthMax : 0;

  const lengthRegMax = c.maxOuterLengthMm !== null ? c.maxOuterLengthMm - wallThicknessSumXMm : null;
  const whDenom = innerWidthMm * innerHeightMm;
  const lengthVolMin = c.minVolumeM3 !== null && whDenom > 0 ? Math.ceil((c.minVolumeM3 * 1e9) / whDenom) : null;
  const lengthVolMax = c.maxVolumeM3 !== null && whDenom > 0 ? Math.floor((c.maxVolumeM3 * 1e9) / whDenom) : null;
  const lengthMaxCandidates = [lengthRegMax, lengthVolMax].filter((v): v is number => v !== null);
  const lengthMax = lengthMaxCandidates.length > 0 ? Math.min(...lengthMaxCandidates) : null;
  const lengthConflict = lengthVolMin !== null && lengthMax !== null && lengthVolMin > lengthMax ? lengthVolMin - lengthMax : 0;

  const volByHeightMin = innerHMin !== null ? (innerLengthMm * innerWidthMm * innerHMin) / 1e9 : null;
  const volByHeightMax = innerHMax !== null ? (innerLengthMm * innerWidthMm * Math.max(0, innerHMax)) / 1e9 : null;
  const volumeEnvelopeMaxM3 =
    lengthRegMax !== null && widthRegMax !== null && innerHMax !== null
      ? Math.max(0, (lengthRegMax * widthRegMax * innerHMax) / 1e9)
      : null;

  // ---- 目标容积反算建议（优先取 maxVolumeM3，其次 measurement.targetVolumeM3，再 minVolumeM3） ----
  const targetVol = c.maxVolumeM3 ?? scheme.measurement.targetVolumeM3 ?? c.minVolumeM3 ?? null;
  const widthForTargetMm =
    targetVol !== null && innerLengthMm > 0 && innerHeightMm > 0
      ? Math.floor((targetVol * 1e9) / (innerLengthMm * innerHeightMm))
      : null;
  const lengthForTargetMm =
    targetVol !== null && innerWidthMm > 0 && innerHeightMm > 0
      ? Math.floor((targetVol * 1e9) / (innerWidthMm * innerHeightMm))
      : null;
  const heightForTargetMm =
    targetVol !== null && innerLengthMm > 0 && innerWidthMm > 0
      ? Math.floor((targetVol * 1e9) / (innerLengthMm * innerWidthMm))
      : null;

  return {
    breakdown,
    overlapMode: breakdown.doorFrameOverlapMode,
    platformHeightMm,
    floorSheetMm,
    subframeElevationMm,
    innerFloorElevationMm,
    innerHeightMm,
    innerCeilingElevationMm,
    roofBeamMm,
    roofBeamTopElevationMm,
    roofCorrugationMm,
    unloadedVehicleHeightMm,
    doorFrameHeaderMm: breakdown.doorFrameHeaderMm,
    doorSillMm,
    effectiveSillDeductMm,
    sillElevationMm,
    sillDeltaFromPlatformMm,
    doorHeaderDropIntoCavityMm,
    doorClearHeightMm,
    doorClearTopElevationMm,
    doorFrameTopElevationMm,
    doorVsInnerHeightDeltaMm,
    doorIdentityLeftMm,
    doorIdentityRightMm,
    linkedDoorId: linkedDoor?.id ?? null,
    linkedDoorCode: linkedDoor?.code ?? null,
    linkedDoorLabel: linkedDoor?.label ?? null,
    linkedDoorClearWidthMm,
    innerLengthMm,
    outerLengthMm,
    innerWidthMm,
    outerWidthMm,
    wallThicknessSumXMm,
    wallThicknessSumYMm,
    nominalVolumeM3,
    nominalFormulaText,
    geometricVolumeM3,
    maxCuboidVolumeM3,
    memberLossM3,
    checks,
    overallStatus,
    bottlenecks,
    ranges: {
      innerHeight: {
        minMm: innerHMin,
        maxMm: innerHMax,
        conflictMm: innerHConflict,
        regMaxMm: innerHMax,
        volMinMm: null,
        volMaxMm: null,
      },
      doorClearHeight: {
        minMm: doorHMin,
        maxMm: doorHMax,
        conflictMm: innerHConflict,
      },
      innerWidth: {
        minMm: widthVolMin,
        maxMm: widthMax,
        conflictMm: widthConflict,
        regMaxMm: widthRegMax,
        volMinMm: widthVolMin,
        volMaxMm: widthVolMax,
      },
      innerLength: {
        minMm: lengthVolMin,
        maxMm: lengthMax,
        conflictMm: lengthConflict,
        regMaxMm: lengthRegMax,
        volMinMm: lengthVolMin,
        volMaxMm: lengthVolMax,
      },
      volumeByHeightM3: {
        minM3: volByHeightMin,
        maxM3: volByHeightMax,
      },
      volumeEnvelopeMaxM3,
    },
    suggestions: {
      targetVolumeM3: targetVol,
      widthForTargetMm,
      lengthForTargetMm,
      heightForTargetMm,
    },
  };
}

export interface ApplyVolumeOverrides {
  innerLengthMm?: number;
  innerWidthMm?: number;
  innerHeightMm?: number;
  /** 若直接指定门框净高，则自动反推内高 = doorClearHeightMm + drop + sill */
  doorClearHeightMm?: number;
}

/** 双向联动：把精算拆解与尺寸变更同步回写到货箱方案（保持门洞不漂移） */
export function applyVolumeBreakdownToScheme(
  scheme: CargoScheme,
  nextBreakdown: VolumeBreakdownConfig,
  overrides?: ApplyVolumeOverrides,
): CargoScheme {
  const oldGeo = resolveBoxGeometry(scheme.box);
  const cleanBreakdown: VolumeBreakdownConfig = {
    ...nextBreakdown,
    platformHeightMm: Math.max(0, roundMm(nextBreakdown.platformHeightMm)),
    floorSheetMm: Math.max(0, roundMm(nextBreakdown.floorSheetMm)),
    roofBeamMm: Math.max(0, roundMm(nextBreakdown.roofBeamMm)),
    roofCorrugationMm: Math.max(0, roundMm(nextBreakdown.roofCorrugationMm)),
    doorFrameHeaderMm: Math.max(0, roundMm(nextBreakdown.doorFrameHeaderMm)),
    doorSillMm: Math.max(-200, Math.min(200, roundMm(nextBreakdown.doorSillMm))),
    constraints: normalizeConstraints(nextBreakdown.constraints),
  };

  const dropMm = computeDoorHeaderDropMm(cleanBreakdown);
  const effectiveSillDeductMm = Math.max(0, cleanBreakdown.doorSillMm);

  const nextInnerLength = Math.max(
    200,
    roundMm(overrides?.innerLengthMm ?? oldGeo.inner.length),
  );
  const nextInnerWidth = Math.max(
    200,
    roundMm(overrides?.innerWidthMm ?? oldGeo.inner.width),
  );
  let nextInnerHeight = roundMm(oldGeo.inner.height);
  if (overrides?.doorClearHeightMm !== undefined) {
    nextInnerHeight = Math.max(
      200,
      roundMm(overrides.doorClearHeightMm + dropMm + effectiveSillDeductMm),
    );
  } else if (overrides?.innerHeightMm !== undefined) {
    nextInnerHeight = Math.max(200, roundMm(overrides.innerHeightMm));
  }

  const nextThickness = {
    ...scheme.box.thickness,
    floor: cleanBreakdown.floorSheetMm,
    roof: cleanBreakdown.roofBeamMm + cleanBreakdown.roofCorrugationMm,
  };
  const nextOuter = {
    length: nextInnerLength + nextThickness.front + nextThickness.rear,
    width: nextInnerWidth + nextThickness.left + nextThickness.right,
    height: nextInnerHeight + nextThickness.floor + nextThickness.roof,
  };

  const innerChanged =
    Math.abs(nextInnerLength - oldGeo.inner.length) > 0.5 ||
    Math.abs(nextInnerWidth - oldGeo.inner.width) > 0.5 ||
    Math.abs(nextInnerHeight - oldGeo.inner.height) > 0.5;

  const nextBox = {
    ...scheme.box,
    thickness: nextThickness,
    floorHeightMm: cleanBreakdown.platformHeightMm,
    innerInput: innerChanged ? { length: nextInnerLength, width: nextInnerWidth, height: nextInnerHeight } : scheme.box.innerInput,
    outerInput: innerChanged ? nextOuter : scheme.box.outerInput,
    measuredInner:
      scheme.box.driveMode === 'measured' && innerChanged
        ? { length: nextInnerLength, width: nextInnerWidth, height: nextInnerHeight }
        : scheme.box.measuredInner,
    measuredOuter:
      scheme.box.driveMode === 'measured' && innerChanged
        ? nextOuter
        : scheme.box.measuredOuter,
  };

  const newGeo = resolveBoxGeometry(nextBox);
  let nextDoors = innerChanged ? adaptDoorsToBoxResize(scheme.doors, oldGeo, newGeo) : scheme.doors;

  // 同步关联主门洞的上框/门沿（支持负值下沉）与净高
  if (cleanBreakdown.linkedDoorId) {
    nextDoors = nextDoors.map((d) => {
      if (d.id !== cleanBreakdown.linkedDoorId) return d;
      const topMm = Math.max(0, roundMm(dropMm));
      const sillMm = Math.max(-200, Math.min(200, roundMm(cleanBreakdown.doorSillMm)));
      return {
        ...d,
        vAnchor: 'floor',
        vOffsetMm: 0,
        structHeightMm: Math.max(100, roundMm(newGeo.inner.height)),
        frame: {
          ...d.frame,
          topMm,
          sillHeightMm: sillMm,
          bottomMm: sillMm > 0 ? Math.min(d.frame.bottomMm, sillMm) : 0,
        },
      };
    });
  }

  return {
    ...scheme,
    box: nextBox,
    doors: nextDoors,
    chassisPreview: {
      ...scheme.chassisPreview,
      chassis: {
        ...scheme.chassisPreview.chassis,
        platformHeightMm: Math.max(0, cleanBreakdown.platformHeightMm - cleanBreakdown.floorSheetMm),
      },
      standardEnvelope: {
        ...scheme.chassisPreview.standardEnvelope,
        heightMm:
          cleanBreakdown.constraints.maxVehicleHeightMm ??
          scheme.chassisPreview.standardEnvelope.heightMm,
        widthMm:
          cleanBreakdown.constraints.maxOuterWidthMm ??
          scheme.chassisPreview.standardEnvelope.widthMm,
      },
    },
    measurement: {
      ...scheme.measurement,
      targetVolumeM3:
        cleanBreakdown.constraints.maxVolumeM3 ?? scheme.measurement.targetVolumeM3,
    },
    volumeBreakdown: cleanBreakdown,
  };
}

export interface SolveOutcome {
  ok: boolean;
  message: string;
  scheme: CargoScheme;
}

/** 一键卡线 ①：卡空载整车高度上限 → 反算最大内高与门框净高 */
export function solveMaxHeightFromVehicleCap(scheme: CargoScheme): SolveOutcome {
  const est = evaluateVolumeEstimate(scheme);
  const cap = est.breakdown.constraints.maxVehicleHeightMm;
  if (cap === null) {
    return { ok: false, message: '请先填写「空载整车高度上限」', scheme };
  }
  const maxInner = est.ranges.innerHeight.maxMm;
  if (maxInner === null || maxInner < 200) {
    return { ok: false, message: `当前红线 (${cap} mm) 不足以容纳底盘与顶底结构层`, scheme };
  }
  const next = applyVolumeBreakdownToScheme(scheme, est.breakdown, { innerHeightMm: maxInner });
  const nextEst = evaluateVolumeEstimate(next);
  const deltaDoor = nextEst.doorClearHeightMm - est.doorClearHeightMm;
  const sign = deltaDoor >= 0 ? `+${deltaDoor}` : `${deltaDoor}`;
  return {
    ok: true,
    message: `已卡车高上限 ${cap} mm：内高 ${nextEst.innerHeightMm} mm，门框净高 ${nextEst.doorClearHeightMm} mm (${sign})`,
    scheme: next,
  };
}

/** 一键卡线 ②：卡门框净高下限 → 反算最小内高与最低空载车高 */
export function solveMinHeightFromDoorCap(scheme: CargoScheme): SolveOutcome {
  const est = evaluateVolumeEstimate(scheme);
  const minDoor = est.breakdown.constraints.minDoorClearHeightMm;
  if (minDoor === null) {
    return { ok: false, message: '请先填写「门框净高下限」', scheme };
  }
  const next = applyVolumeBreakdownToScheme(scheme, est.breakdown, { doorClearHeightMm: minDoor });
  const nextEst = evaluateVolumeEstimate(next);
  const overText =
    est.breakdown.constraints.maxVehicleHeightMm !== null &&
    nextEst.unloadedVehicleHeightMm > est.breakdown.constraints.maxVehicleHeightMm
      ? `（超出车高上限 ${nextEst.unloadedVehicleHeightMm - est.breakdown.constraints.maxVehicleHeightMm} mm）`
      : '';
  return {
    ok: true,
    message: `已卡门框净高 ${minDoor} mm：内高 ${nextEst.innerHeightMm} mm，空载车高 ${nextEst.unloadedVehicleHeightMm} mm${overText}`,
    scheme: next,
  };
}

/** 一键卡线 ③：卡目标容积 → 反算建议内宽 */
export function solveWidthForTargetVolume(scheme: CargoScheme): SolveOutcome {
  const est = evaluateVolumeEstimate(scheme);
  const target = est.suggestions.targetVolumeM3;
  const rawWidth = est.suggestions.widthForTargetMm;
  if (target === null || rawWidth === null) {
    return { ok: false, message: '请先填写目标容积（上限或下限）', scheme };
  }
  if (rawWidth < 200) {
    return { ok: false, message: `反算内宽过小 (${rawWidth} mm)，请检查目标容积`, scheme };
  }
  const regMax = est.ranges.innerWidth.regMaxMm;
  const finalWidth = regMax !== null && rawWidth > regMax ? regMax : rawWidth;
  const next = applyVolumeBreakdownToScheme(scheme, est.breakdown, { innerWidthMm: finalWidth });
  const clampNote =
    regMax !== null && rawWidth > regMax ? `（已按外宽上限夹紧，理论需 ${rawWidth} mm）` : '';
  return {
    ok: true,
    message: `按目标容积 ${target.toFixed(2)} m³ 反算：内宽 ${finalWidth} mm${clampNote}`,
    scheme: next,
  };
}

/** 一键卡线 ④：卡目标容积 → 反算建议内长 */
export function solveLengthForTargetVolume(scheme: CargoScheme): SolveOutcome {
  const est = evaluateVolumeEstimate(scheme);
  const target = est.suggestions.targetVolumeM3;
  const rawLen = est.suggestions.lengthForTargetMm;
  if (target === null || rawLen === null) {
    return { ok: false, message: '请先填写目标容积（上限或下限）', scheme };
  }
  if (rawLen < 200) {
    return { ok: false, message: `反算内长过小 (${rawLen} mm)，请检查目标容积`, scheme };
  }
  const regMax = est.ranges.innerLength.regMaxMm;
  const finalLen = regMax !== null && rawLen > regMax ? regMax : rawLen;
  const next = applyVolumeBreakdownToScheme(scheme, est.breakdown, { innerLengthMm: finalLen });
  const clampNote =
    regMax !== null && rawLen > regMax ? `（已按外长上限夹紧，理论需 ${rawLen} mm）` : '';
  return {
    ok: true,
    message: `按目标容积 ${target.toFixed(2)} m³ 反算：内长 ${finalLen} mm${clampNote}`,
    scheme: next,
  };
}

export const VOLUME_ESTIMATE_PRESETS: VolumeEstimatePreset[] = [
  {
    id: 'urban-2750',
    label: '2.75m 限高城配（结构精算示例）',
    description: '空载车高 ≤ 2750，货台 ≥ 870，门框 ≥ 1720，容积 ≤ 12.9 m³，浅瓦楞兼容 30mm 天线',
    build: (scheme) => {
      const linkedDoorId = pickDefaultLinkedDoor(scheme)?.id ?? null;
      return {
        innerLengthMm: 4200,
        innerWidthMm: 1730,
        innerHeightMm: 1830,
        breakdown: {
          platformHeightMm: 870,
          floorSheetMm: 2,
          roofBeamMm: 20,
          roofCorrugationMm: 30,
          roofCorrugationNote: '浅瓦楞部分兼顾安装 30mm 高度的天线',
          linkedDoorId,
          doorFrameHeaderMm: 70,
          doorSillMm: 0,
          doorFrameOverlapMode: 'cover_roof_beam',
          constraints: {
            maxVehicleHeightMm: 2750,
            maxOuterWidthMm: null,
            maxOuterLengthMm: null,
            minPlatformHeightMm: 870,
            minDoorClearHeightMm: 1720,
            minInnerHeightMm: null,
            minVolumeM3: null,
            maxVolumeM3: 12.9,
          },
          itemNotes: {
            doorClearHeight: { priority: 'P0-1', note: '限制托盘货物进入高度' },
            platformHeight: { priority: 'P0-1', note: '870 可满足 1100mm 尾板搭接，降为 850 影响月台搭接' },
            doorFrameHeader: { priority: 'P0-1', note: '关联门框高度尺寸' },
            innerHeight: { priority: 'P1', note: '人员操作便利性' },
            roofCorrugation: { priority: 'P2', note: '浅瓦楞部分兼顾安装 30mm 高度的天线' },
            roofBeam: { priority: 'P2', note: '' },
            floorSheet: { priority: 'P2', note: '' },
            volume: { priority: 'P2', note: '内宽可做进一步限制到目标容积' },
          },
        },
      };
    },
  },
  {
    id: 'blue-plate-4200',
    label: '蓝牌 4.2m 厢货参考红线',
    description: '外宽 ≤ 2100，外长 ≤ 4200，空载车高 ≤ 3200，门框 ≥ 1750',
    build: (scheme) => {
      const base = resolveVolumeBreakdown(scheme);
      return {
        breakdown: {
          ...base,
          constraints: {
            ...base.constraints,
            maxVehicleHeightMm: 3200,
            maxOuterWidthMm: 2100,
            maxOuterLengthMm: 4200,
            minDoorClearHeightMm: 1750,
          },
        },
      };
    },
  },
  {
    id: 'clear-constraints',
    label: '清空红线约束（仅保留结构拆解）',
    description: '把全部上限/下限红线清空，用于自由推演',
    build: (scheme) => {
      const base = resolveVolumeBreakdown(scheme);
      return {
        breakdown: {
          ...base,
          constraints: { ...EMPTY_CONSTRAINTS },
        },
      };
    },
  },
];

// ============================================================
// 多方案研发对齐表 & Markdown / Excel (TSV) 导出
// ============================================================

function fmtSigned(delta: number, digits = 0): string {
  if (Math.abs(delta) < (digits === 0 ? 0.5 : 0.005)) return '';
  const sign = delta > 0 ? '+' : '−';
  return ` (${sign}${Math.abs(delta).toFixed(digits)})`;
}

const OBJECT_GROUP_LABELS: Record<AlignmentObjectGroup, string> = {
  vehicle: '整车与高度红线',
  box: '货箱箱体与壁板',
  door: '门框与门沿',
  member_volume: '内部构件与容积',
  summary: '校验结论',
};

const PHYSICAL_STACK_ORDER: AlignmentRowKey[] = [
  'platformHeight',
  'floorSheet',
  'doorSill',
  'doorClearHeight',
  'doorFrameHeader',
  'innerHeight',
  'roofBeam',
  'roofCorrugation',
  'vehicleHeight',
  'innerLength',
  'innerWidth',
  'railDepth',
  'minChannelVolume',
  'volume',
  'overallStatus',
];

const BY_OBJECT_ORDER: AlignmentRowKey[] = [
  // 整车与高度红线
  'vehicleHeight',
  'platformHeight',
  // 货箱箱体与壁板
  'innerLength',
  'innerWidth',
  'innerHeight',
  'floorSheet',
  'roofBeam',
  'roofCorrugation',
  // 门框与门沿
  'doorClearHeight',
  'doorFrameHeader',
  'doorSill',
  // 内部构件与容积
  'railDepth',
  'minChannelVolume',
  'volume',
  // 结论
  'overallStatus',
];

const ROW_OBJECT_GROUP: Record<AlignmentRowKey, AlignmentObjectGroup> = {
  vehicleHeight: 'vehicle',
  platformHeight: 'vehicle',
  innerLength: 'box',
  innerWidth: 'box',
  innerHeight: 'box',
  floorSheet: 'box',
  roofBeam: 'box',
  roofCorrugation: 'box',
  doorClearHeight: 'door',
  doorFrameHeader: 'door',
  doorSill: 'door',
  railDepth: 'member_volume',
  minChannelVolume: 'member_volume',
  volume: 'member_volume',
  overallStatus: 'summary',
};

function getMaxRailDepthMm(scheme: CargoScheme): number {
  const railMembers = scheme.members.filter((m) => m.kind === 'cargo_rail');
  const pool = railMembers.length > 0 ? railMembers : scheme.members;
  if (pool.length === 0) return 0;
  return Math.max(...pool.map((m) => Math.round(m.depthMm)));
}

export function buildAlignmentTable(
  schemes: CargoScheme[],
  referenceSchemeId?: string,
  orderMode: AlignmentOrderMode = 'physical_stack',
): AlignmentTableData {
  const estimates = schemes.map((s) => {
    const geo = resolveBoxGeometry(s.box);
    const report = computeMeasurementReport(s, geo);
    const est = evaluateVolumeEstimate(s, geo, report);
    const minRow = report.rows.find((r) => r.key === 'min');
    return {
      scheme: s,
      est,
      minChannelVolM3: minRow?.volumeM3 ?? est.nominalVolumeM3,
      minChannelFormula: minRow?.formulaText ?? est.nominalFormulaText,
      maxRailDepthMm: getMaxRailDepthMm(s),
    };
  });
  const refEntry =
    estimates.find((e) => e.scheme.id === referenceSchemeId) ?? estimates[0];

  const columns = estimates.map(({ scheme, est }) => ({
    schemeId: scheme.id,
    name: scheme.name,
    subtitle: `车高 ${est.unloadedVehicleHeightMm} · 货台 ${est.platformHeightMm} · 门框 ${est.doorClearHeightMm}`,
    isReference: scheme.id === refEntry?.scheme.id,
    overallStatus: est.overallStatus,
  }));

  if (!refEntry) {
    return { referenceSchemeId: '', orderMode, columns: [], rows: [] };
  }

  const refEst = refEntry.est;
  const pickMeta = (key: BreakdownItemKey, fallbackPriority: BreakdownPriority, fallbackNote: string) => {
    const m = getItemNote(refEst.breakdown, key);
    return {
      priority: m.priority ?? fallbackPriority,
      priorityNote: m.note ?? fallbackNote,
    };
  };

  const rowCertaintyMap: Partial<Record<AlignmentRowKey, { direct?: string[]; derived?: string[] }>> = {
    doorClearHeight: { derived: ['box.inner.height', 'volume.roofBeamMm', 'volume.doorFrameHeaderMm', 'volume.doorSillMm'] },
    platformHeight: { direct: ['box.floorHeightMm'] },
    doorFrameHeader: { direct: ['volume.doorFrameHeaderMm'] },
    doorSill: { direct: ['volume.doorSillMm'] },
    innerHeight: { direct: ['box.inner.height'] },
    roofCorrugation: { direct: ['volume.roofCorrugationMm', 'box.thickness.roof'] },
    roofBeam: { direct: ['volume.roofBeamMm', 'box.thickness.roof'] },
    floorSheet: { direct: ['box.thickness.floor'] },
    innerLength: { direct: ['box.inner.length'] },
    innerWidth: { direct: ['box.inner.width'] },
    minChannelVolume: { derived: ['box.inner.length', 'box.inner.width', 'box.inner.height'] },
    volume: { derived: ['box.inner.length', 'box.inner.width', 'box.inner.height'] },
    vehicleHeight: { derived: ['box.floorHeightMm', 'box.inner.height', 'volume.roofBeamMm', 'volume.roofCorrugationMm', 'box.thickness.roof'] },
  };
  const isUnc = (s: CargoScheme, k: string) => s.paramCertainty?.[k]?.status === 'uncertain';
  const isLocked = (s: CargoScheme, k: string) => s.paramCertainty?.[k]?.status === 'locked';

  type Entry = (typeof estimates)[number];

  const makeRow = (
    key: Exclude<AlignmentRowKey, 'overallStatus'>,
    label: string,
    unit: string,
    getter: (e: Entry) => number,
    options?: {
      digits?: number;
      remark?: string;
      formula?: (e: Entry) => string | undefined;
      checkKey?: BreakdownItemKey;
      fallbackPriority?: BreakdownPriority;
      fallbackNote?: string;
    },
  ): AlignmentTableRow => {
    const meta =
      key === 'doorSill' || key === 'railDepth' || key === 'minChannelVolume'
        ? { priority: 'none' as BreakdownPriority, priorityNote: '' }
        : pickMeta(key, options?.fallbackPriority ?? 'none', options?.fallbackNote ?? '');
    const refVal = getter(refEntry);
    const digits = options?.digits ?? 0;
    const cm = rowCertaintyMap[key];
    const objectGroup = ROW_OBJECT_GROUP[key];
    return {
      key,
      orderIndex: null,
      objectGroup,
      objectGroupLabel: OBJECT_GROUP_LABELS[objectGroup],
      priority: meta.priority,
      priorityNote: meta.priorityNote,
      label,
      unit,
      remark: options?.remark ?? '',
      cells: estimates.map((entry) => {
        const { scheme, est } = entry;
        const val = getter(entry);
        const delta = scheme.id === refEntry.scheme.id ? null : val - refVal;
        const ck = options?.checkKey
          ? est.checks.find((c) => c.key === options.checkKey && c.status !== 'unset')
          : undefined;
        const isUncertain =
          key === 'railDepth'
            ? scheme.members.some((m) => isUnc(scheme, `member:${m.id}.depthMm`))
            : (cm?.direct?.some((k) => isUnc(scheme, k)) ?? false);
        const cellLocked =
          !isUncertain &&
          (key === 'railDepth'
            ? scheme.members.length > 0 && scheme.members.every((m) => isLocked(scheme, `member:${m.id}.depthMm`))
            : (cm?.direct?.some((k) => isLocked(scheme, k)) ?? false));
        const isAffectedByUncertain = cm?.derived?.some((k) => isUnc(scheme, k)) ?? false;
        return {
          schemeId: scheme.id,
          numericValue: val,
          deltaFromRef: delta,
          valueText: `${val.toFixed(digits)}${delta !== null ? fmtSigned(delta, digits) : ''}`,
          formulaNote: options?.formula?.(entry),
          status: ck?.status,
          ...(cellLocked ? { isLocked: true } : {}),
          ...(isUncertain ? { isUncertain: true } : {}),
          ...(isAffectedByUncertain ? { isAffectedByUncertain: true } : {}),
        };
      }),
    };
  };

  const rowMap = new Map<AlignmentRowKey, AlignmentTableRow>([
    [
      'doorClearHeight',
      makeRow('doorClearHeight', '货厢门框高度（门洞净高）', 'mm', (e) => e.est.doorClearHeightMm, {
        checkKey: 'doorClearHeight',
      }),
    ],
    [
      'platformHeight',
      makeRow('platformHeight', '货台高度（空载）', 'mm', (e) => e.est.platformHeightMm, {
        remark: '地面 → 花纹地板面（内地板标高）',
        checkKey: 'platformHeight',
      }),
    ],
    [
      'doorFrameHeader',
      makeRow('doorFrameHeader', '门框上梁厚度', 'mm', (e) => e.est.doorFrameHeaderMm, {
        remark: refEst.overlapMode === 'cover_roof_beam' ? '覆盖顶横梁' : '位于顶横梁下',
      }),
    ],
    [
      'doorSill',
      makeRow('doorSill', '门沿 / 门槛（相对货台）', 'mm', (e) => e.est.doorSillMm, {
        remark: '负值=下沉不扣净高，正值=上凸扣减净高',
      }),
    ],
    [
      'innerHeight',
      makeRow('innerHeight', '货厢内高', 'mm', (e) => e.est.innerHeightMm, {
        remark: `较门框高 ${refEst.doorVsInnerHeightDeltaMm} mm`,
        checkKey: 'innerHeight',
      }),
    ],
    [
      'roofCorrugation',
      makeRow('roofCorrugation', '瓦楞高', 'mm', (e) => e.est.roofCorrugationMm, {
        remark: refEst.breakdown.roofCorrugationNote ?? '',
      }),
    ],
    [
      'roofBeam',
      makeRow('roofBeam', '顶部横梁高', 'mm', (e) => e.est.roofBeamMm),
    ],
    [
      'floorSheet',
      makeRow('floorSheet', '货箱地板料厚', 'mm', (e) => e.est.floorSheetMm, {
        remark: `位于货台面下方，底盘承载面 ${refEst.subframeElevationMm} mm`,
      }),
    ],
    [
      'innerLength',
      makeRow('innerLength', '货厢内长', 'mm', (e) => e.est.innerLengthMm),
    ],
    [
      'innerWidth',
      makeRow('innerWidth', '货厢内宽', 'mm', (e) => e.est.innerWidthMm),
    ],
    [
      'railDepth',
      makeRow('railDepth', '管货槽厚度（最大）', 'mm', (e) => e.maxRailDepthMm, {
        remark: '影响主通道最小净宽与最小容积',
      }),
    ],
    [
      'minChannelVolume',
      makeRow('minChannelVolume', '主通道最小容积', 'm³', (e) => e.minChannelVolM3, {
        digits: 2,
        remark: '扣除管货槽等瓶颈最小净距乘积',
        formula: (e) => e.minChannelFormula,
      }),
    ],
    [
      'volume',
      makeRow('volume', '货厢容积（理论）', 'm³', (e) => e.est.nominalVolumeM3, {
        digits: 2,
        formula: (e) => e.est.nominalFormulaText,
        checkKey: 'volume',
      }),
    ],
    [
      'vehicleHeight',
      makeRow('vehicleHeight', '空载整车高度', 'mm', (e) => e.est.unloadedVehicleHeightMm, {
        checkKey: 'vehicleHeight',
      }),
    ],
    [
      'overallStatus',
      {
        key: 'overallStatus',
        orderIndex: null,
        objectGroup: 'summary',
        objectGroupLabel: OBJECT_GROUP_LABELS.summary,
        priority: 'none',
        priorityNote: '',
        label: '红线校验结论',
        unit: '',
        remark: '',
        cells: estimates.map(({ scheme, est }) => ({
          schemeId: scheme.id,
          numericValue: null,
          deltaFromRef: null,
          valueText:
            est.overallStatus === 'pass'
              ? '符合红线'
              : est.overallStatus === 'fail'
                ? `超限（${est.bottlenecks.slice(0, 1).join('；')}）`
                : '未设红线',
          status: est.overallStatus,
        })),
      },
    ],
  ]);

  const sequence = orderMode === 'by_object' ? BY_OBJECT_ORDER : PHYSICAL_STACK_ORDER;
  let seqNum = 1;
  const rows: AlignmentTableRow[] = sequence
    .map((k) => rowMap.get(k))
    .filter((r): r is AlignmentTableRow => Boolean(r))
    .map((r) => ({
      ...r,
      orderIndex: r.key === 'overallStatus' ? null : seqNum++,
    }));

  return {
    referenceSchemeId: refEntry.scheme.id,
    orderMode,
    columns,
    rows,
  };
}

function escapeMd(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function formatAlignmentMarkdown(table: AlignmentTableData): string {
  if (table.columns.length === 0) return '';
  const showGroup = table.orderMode === 'by_object';
  const headers = [
    '序号',
    ...(showGroup ? ['对象分类'] : []),
    '尺寸项',
    ...table.columns.map((c) => `${c.name}${c.isReference ? '（基准）' : ''}`),
    '说明',
  ];
  const sep = headers.map(() => '---');
  const lines = [
    `| ${headers.map(escapeMd).join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
  ];
  for (const row of table.rows) {
    const label = row.unit ? `${row.label} (${row.unit})` : row.label;
    const seq = row.orderIndex !== null ? String(row.orderIndex) : '—';
    const cells = row.cells.map((cell) => {
      const prefix = !cell.isUncertain && cell.isAffectedByUncertain ? '~' : '';
      const suffix = cell.isUncertain ? ' [待定]' : cell.isLocked ? ' [锁死]' : '';
      const base = cell.formulaNote ? `${cell.valueText} (${cell.formulaNote})` : cell.valueText;
      return `${prefix}${base}${suffix}`;
    });
    lines.push(
      `| ${[seq, ...(showGroup ? [row.objectGroupLabel] : []), label, ...cells, row.remark || ''].map(escapeMd).join(' | ')} |`,
    );
  }
  return lines.join('\n');
}

export function formatAlignmentTsv(table: AlignmentTableData): string {
  if (table.columns.length === 0) return '';
  const showGroup = table.orderMode === 'by_object';
  const headers = [
    '序号',
    ...(showGroup ? ['对象分类'] : []),
    '尺寸项',
    ...table.columns.map((c) => `${c.name}${c.isReference ? '（基准）' : ''}`),
    '说明',
  ];
  const lines = [headers.join('\t')];
  for (const row of table.rows) {
    const label = row.unit ? `${row.label} (${row.unit})` : row.label;
    const seq = row.orderIndex !== null ? String(row.orderIndex) : '—';
    const cells = row.cells.map((cell) => {
      const prefix = !cell.isUncertain && cell.isAffectedByUncertain ? '~' : '';
      const suffix = cell.isUncertain ? ' [待定]' : cell.isLocked ? ' [锁死]' : '';
      const base = cell.formulaNote ? `${cell.valueText} (${cell.formulaNote})` : cell.valueText;
      return `${prefix}${base}${suffix}`;
    });
    lines.push([seq, ...(showGroup ? [row.objectGroupLabel] : []), label, ...cells, row.remark || ''].join('\t'));
  }
  return lines.join('\n');
}
