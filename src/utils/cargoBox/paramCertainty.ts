// 货箱工程参数「已定 / 待定」确定度管理与白盒自动推算引擎（零 Three.js / React 依赖）
// 默认全为 confirmed（零噪音）；仅在用户标记待定或约束冲突时触发高亮与推算提示。

import { resolveBoxGeometry } from './boxModel';
import { adaptDoorsToBoxResize } from './doorKinematics';
import {
  applyVolumeBreakdownToScheme,
  evaluateVolumeEstimate,
  resolveVolumeBreakdown,
} from './volumeEstimate';
import type {
  CargoParamCertainty,
  CargoScheme,
  ParamCertaintyEntry,
  ResolvedBoxGeometry,
  WallFace,
} from './types';

export interface UncertainParamSummary {
  key: string;
  label: string;
  category: 'box' | 'thickness' | 'height' | 'door';
  valueText: string;
  note?: string;
}

export interface ParamInferenceItem {
  id: string;
  chain: 'length' | 'width' | 'height' | 'door_vertical' | 'door_frame' | 'volume';
  kind: 'exact' | 'budget' | 'bound' | 'conflict';
  severity: 'info' | 'warning' | 'danger';
  targetKeys: string[];
  title: string;
  formula: string;
  detail: string;
  suggestedValues?: Record<string, number>;
  canApply: boolean;
}

export interface ParamInferenceReport {
  uncertainCount: number;
  items: ParamInferenceItem[];
}

export type DerivedMetricKind =
  | 'vehicleHeight'
  | 'doorClearHeight'
  | 'volume'
  | 'outerLength'
  | 'outerWidth'
  | 'outerHeight'
  | 'floorSheet'
  | 'innerHeight';

function rawStatus(scheme: CargoScheme, key: string): CargoParamCertainty {
  return scheme.paramCertainty?.[key]?.status === 'uncertain' ? 'uncertain' : 'confirmed';
}

function linkedDoorId(scheme: CargoScheme): string | null {
  if (scheme.volumeBreakdown?.linkedDoorId !== undefined) {
    return scheme.volumeBreakdown.linkedDoorId ?? null;
  }
  return scheme.doors.find((d) => d.face === 'rear')?.id ?? scheme.doors[0]?.id ?? null;
}

function roundMm(val: number): number {
  return Math.round(val);
}

/** 读取参数确定度，自动处理顶板（顶横梁/瓦楞）与关联门洞（上梁/门沿）互通 */
export function getParamCertainty(scheme: CargoScheme, key: string): CargoParamCertainty {
  if (rawStatus(scheme, key) === 'uncertain') return 'uncertain';
  if (key === 'box.thickness.roof') {
    if (rawStatus(scheme, 'volume.roofBeamMm') === 'uncertain') return 'uncertain';
    if (rawStatus(scheme, 'volume.roofCorrugationMm') === 'uncertain') return 'uncertain';
  }
  if (key === 'volume.roofBeamMm' || key === 'volume.roofCorrugationMm') {
    if (rawStatus(scheme, 'box.thickness.roof') === 'uncertain') return 'uncertain';
  }
  const lid = linkedDoorId(scheme);
  if (lid) {
    if (key === 'volume.doorFrameHeaderMm' && rawStatus(scheme, `door:${lid}.frame.topMm`) === 'uncertain') {
      return 'uncertain';
    }
    if (key === `door:${lid}.frame.topMm` && rawStatus(scheme, 'volume.doorFrameHeaderMm') === 'uncertain') {
      return 'uncertain';
    }
    if (key === 'volume.doorSillMm' && rawStatus(scheme, `door:${lid}.frame.sillHeightMm`) === 'uncertain') {
      return 'uncertain';
    }
    if (key === `door:${lid}.frame.sillHeightMm` && rawStatus(scheme, 'volume.doorSillMm') === 'uncertain') {
      return 'uncertain';
    }
  }
  return 'confirmed';
}

export function isParamUncertain(scheme: CargoScheme | undefined, key: string): boolean {
  return scheme ? getParamCertainty(scheme, key) === 'uncertain' : false;
}

function applySingleEntry(
  map: Record<string, ParamCertaintyEntry>,
  key: string,
  status: CargoParamCertainty,
  note?: string,
) {
  const prevNote = map[key]?.note;
  const finalNote = note !== undefined ? note.trim() : prevNote;
  if (status === 'confirmed' && !finalNote) {
    delete map[key];
  } else {
    map[key] = finalNote ? { status, note: finalNote } : { status };
  }
}

/** 更新单个参数确定度（自动同步关联门洞与容积拆解对应键） */
export function setParamCertainty(
  scheme: CargoScheme,
  key: string,
  status: CargoParamCertainty,
  note?: string,
): CargoScheme {
  const nextMap: Record<string, ParamCertaintyEntry> = { ...(scheme.paramCertainty ?? {}) };
  applySingleEntry(nextMap, key, status, note);

  if (key === 'box.thickness.roof' && status === 'confirmed') {
    applySingleEntry(nextMap, 'volume.roofBeamMm', 'confirmed');
    applySingleEntry(nextMap, 'volume.roofCorrugationMm', 'confirmed');
  }
  const lid = linkedDoorId(scheme);
  if (lid) {
    if (key === 'volume.doorFrameHeaderMm') applySingleEntry(nextMap, `door:${lid}.frame.topMm`, status);
    if (key === `door:${lid}.frame.topMm`) applySingleEntry(nextMap, 'volume.doorFrameHeaderMm', status);
    if (key === 'volume.doorSillMm') applySingleEntry(nextMap, `door:${lid}.frame.sillHeightMm`, status);
    if (key === `door:${lid}.frame.sillHeightMm`) applySingleEntry(nextMap, 'volume.doorSillMm', status);
  }

  return {
    ...scheme,
    paramCertainty: Object.keys(nextMap).length > 0 ? nextMap : undefined,
  };
}

export function toggleParamCertainty(scheme: CargoScheme, key: string): CargoScheme {
  const next: CargoParamCertainty = getParamCertainty(scheme, key) === 'uncertain' ? 'confirmed' : 'uncertain';
  return setParamCertainty(scheme, key, next);
}

export function setParamCertaintyBatch(
  scheme: CargoScheme,
  keys: string[],
  status: CargoParamCertainty,
): CargoScheme {
  let next = scheme;
  for (const key of keys) {
    next = setParamCertainty(next, key, status);
  }
  return next;
}

export function clearAllUncertainParams(scheme: CargoScheme): CargoScheme {
  return { ...scheme, paramCertainty: undefined };
}

/** 一键标板厚/门框为待定所包含的全部工程尺寸键 */
export function getQuickThicknessAndFrameKeys(scheme: CargoScheme): string[] {
  const keys: string[] = [
    'box.thickness.front',
    'box.thickness.rear',
    'box.thickness.left',
    'box.thickness.right',
    'box.thickness.floor',
    'volume.roofBeamMm',
    'volume.roofCorrugationMm',
    'volume.doorFrameHeaderMm',
    'volume.doorSillMm',
  ];
  for (const d of scheme.doors) {
    keys.push(
      `door:${d.id}.frame.leftMm`,
      `door:${d.id}.frame.rightMm`,
      `door:${d.id}.frame.topMm`,
      `door:${d.id}.frame.bottomMm`,
      `door:${d.id}.frame.sillHeightMm`,
    );
  }
  return keys;
}

export function hasAnyUncertainParam(scheme: CargoScheme | undefined): boolean {
  if (!scheme?.paramCertainty) return false;
  return Object.values(scheme.paramCertainty).some((e) => e?.status === 'uncertain');
}

export function getParamValueText(scheme: CargoScheme, key: string, boxGeo?: ResolvedBoxGeometry): string {
  const geo = boxGeo ?? resolveBoxGeometry(scheme.box);
  const bd = resolveVolumeBreakdown(scheme, geo);
  const map: Record<string, number> = {
    'box.inner.length': geo.inner.length,
    'box.inner.width': geo.inner.width,
    'box.inner.height': geo.inner.height,
    'box.outer.length': geo.outer.length,
    'box.outer.width': geo.outer.width,
    'box.outer.height': geo.outer.height,
    'box.thickness.front': geo.thickness.front,
    'box.thickness.rear': geo.thickness.rear,
    'box.thickness.left': geo.thickness.left,
    'box.thickness.right': geo.thickness.right,
    'box.thickness.floor': geo.thickness.floor,
    'box.thickness.roof': geo.thickness.roof,
    'box.floorHeightMm': geo.floorHeightMm,
    'volume.roofBeamMm': bd.roofBeamMm,
    'volume.roofCorrugationMm': bd.roofCorrugationMm,
    'volume.doorFrameHeaderMm': bd.doorFrameHeaderMm,
    'volume.doorSillMm': bd.doorSillMm,
  };
  if (key in map) return `${roundMm(map[key])} mm`;
  const doorMatch = key.match(/^door:([^.]+)\.(frame\.(leftMm|rightMm|topMm|bottomMm|sillHeightMm)|structWidthMm|structHeightMm)$/);
  if (doorMatch) {
    const d = scheme.doors.find((x) => x.id === doorMatch[1]);
    if (!d) return '-';
    if (doorMatch[2] === 'structWidthMm') return `${roundMm(d.structWidthMm)} mm`;
    if (doorMatch[2] === 'structHeightMm') return `${roundMm(d.structHeightMm)} mm`;
    const prop = doorMatch[3] as keyof typeof d.frame;
    return `${roundMm(d.frame[prop])} mm`;
  }
  return '-';
}

const BOX_KEY_META: Record<string, { label: string; category: UncertainParamSummary['category'] }> = {
  'box.inner.length': { label: '内长 (X)', category: 'box' },
  'box.inner.width': { label: '内宽 (Y)', category: 'box' },
  'box.inner.height': { label: '内高 (Z)', category: 'box' },
  'box.outer.length': { label: '外长 (X)', category: 'box' },
  'box.outer.width': { label: '外宽 (Y)', category: 'box' },
  'box.outer.height': { label: '外高 (Z)', category: 'box' },
  'box.thickness.front': { label: '前板厚', category: 'thickness' },
  'box.thickness.rear': { label: '后板厚', category: 'thickness' },
  'box.thickness.left': { label: '左板厚', category: 'thickness' },
  'box.thickness.right': { label: '右板厚', category: 'thickness' },
  'box.thickness.floor': { label: '地板料厚', category: 'thickness' },
  'box.thickness.roof': { label: '顶板总厚', category: 'thickness' },
  'box.floorHeightMm': { label: '货台高度', category: 'height' },
  'volume.roofBeamMm': { label: '顶部横梁高', category: 'height' },
  'volume.roofCorrugationMm': { label: '顶板瓦楞高', category: 'height' },
  'volume.doorFrameHeaderMm': { label: '门框上梁厚', category: 'door' },
  'volume.doorSillMm': { label: '门沿 / 门槛', category: 'door' },
};

const DOOR_PROP_LABELS: Record<string, string> = {
  'frame.leftMm': '左框宽',
  'frame.rightMm': '右框宽',
  'frame.topMm': '上框高',
  'frame.bottomMm': '下框高',
  'frame.sillHeightMm': '门沿/门槛',
  structWidthMm: '结构洞宽',
  structHeightMm: '结构洞高',
};

export function getParamLabel(scheme: CargoScheme, key: string): string {
  if (key in BOX_KEY_META) return BOX_KEY_META[key].label;
  const doorMatch = key.match(/^door:([^.]+)\.(.+)$/);
  if (doorMatch) {
    const d = scheme.doors.find((x) => x.id === doorMatch[1]);
    const part = DOOR_PROP_LABELS[doorMatch[2]] ?? doorMatch[2];
    return `${d ? d.code : '门洞'} ${part}`;
  }
  return key;
}

/** 列出当前方案所有已标为「待定」的参数（按去重后的工程语义汇总） */
export function listUncertainParams(
  scheme: CargoScheme,
  boxGeo?: ResolvedBoxGeometry,
): UncertainParamSummary[] {
  const entries = scheme.paramCertainty ?? {};
  const geo = boxGeo ?? resolveBoxGeometry(scheme.box);
  const lid = linkedDoorId(scheme);
  const result: UncertainParamSummary[] = [];
  const seen = new Set<string>();

  for (const [key, entry] of Object.entries(entries)) {
    if (entry?.status !== 'uncertain') continue;
    // 关联门洞的 top/sill 与 volume.* 合并计数避免重复展示
    if (lid && key === `door:${lid}.frame.topMm` && entries['volume.doorFrameHeaderMm']?.status === 'uncertain') {
      continue;
    }
    if (lid && key === `door:${lid}.frame.sillHeightMm` && entries['volume.doorSillMm']?.status === 'uncertain') {
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = BOX_KEY_META[key];
    result.push({
      key,
      label: getParamLabel(scheme, key),
      category: meta?.category ?? 'door',
      valueText: getParamValueText(scheme, key, geo),
      note: entry.note,
    });
  }
  return result;
}

export function isFaceUncertain(scheme: CargoScheme | undefined, face: WallFace | 'floor'): boolean {
  if (!scheme) return false;
  if (face === 'floor') return isParamUncertain(scheme, 'box.thickness.floor');
  if (face === 'roof') return isParamUncertain(scheme, 'box.thickness.roof');
  return isParamUncertain(scheme, `box.thickness.${face}`);
}

export function isDoorFrameUncertain(
  scheme: CargoScheme | undefined,
  doorId: string,
  part?: 'left' | 'right' | 'top' | 'bottom' | 'sill',
): boolean {
  if (!scheme) return false;
  if (part === 'left') return isParamUncertain(scheme, `door:${doorId}.frame.leftMm`);
  if (part === 'right') return isParamUncertain(scheme, `door:${doorId}.frame.rightMm`);
  if (part === 'top') return isParamUncertain(scheme, `door:${doorId}.frame.topMm`);
  if (part === 'bottom') return isParamUncertain(scheme, `door:${doorId}.frame.bottomMm`);
  if (part === 'sill') return isParamUncertain(scheme, `door:${doorId}.frame.sillHeightMm`);
  return (
    isParamUncertain(scheme, `door:${doorId}.frame.leftMm`) ||
    isParamUncertain(scheme, `door:${doorId}.frame.rightMm`) ||
    isParamUncertain(scheme, `door:${doorId}.frame.topMm`) ||
    isParamUncertain(scheme, `door:${doorId}.frame.bottomMm`) ||
    isParamUncertain(scheme, `door:${doorId}.frame.sillHeightMm`)
  );
}

/** 某个衍生指标是否依赖了待定参数（用于标 ~ 约值提示） */
export function getDependentUncertainKeys(
  scheme: CargoScheme | undefined,
  metric: DerivedMetricKind,
): string[] {
  if (!scheme) return [];
  const deps: Record<DerivedMetricKind, string[]> = {
    vehicleHeight: [
      'box.floorHeightMm',
      'box.inner.height',
      'volume.roofBeamMm',
      'volume.roofCorrugationMm',
      'box.thickness.roof',
    ],
    doorClearHeight: [
      'box.inner.height',
      'volume.roofBeamMm',
      'volume.doorFrameHeaderMm',
      'volume.doorSillMm',
    ],
    volume: ['box.inner.length', 'box.inner.width', 'box.inner.height'],
    outerLength: ['box.inner.length', 'box.thickness.front', 'box.thickness.rear'],
    outerWidth: ['box.inner.width', 'box.thickness.left', 'box.thickness.right'],
    outerHeight: ['box.inner.height', 'box.thickness.floor', 'box.thickness.roof', 'volume.roofBeamMm', 'volume.roofCorrugationMm'],
    floorSheet: ['box.thickness.floor'],
    innerHeight: ['box.inner.height'],
  };
  const unique = new Set<string>();
  for (const key of deps[metric]) {
    if (isParamUncertain(scheme, key)) unique.add(key);
  }
  return [...unique];
}

// ============================================================
// 六条工程恒等式自动推算与冲突预警
// ============================================================

function analyzeLengthOrWidthChain(
  scheme: CargoScheme,
  geo: ResolvedBoxGeometry,
  axis: 'x' | 'y',
  maxOuterConstraint: number | null,
): ParamInferenceItem[] {
  const isX = axis === 'x';
  const axisLabel = isX ? '长度' : '宽度';
  const innerKey = isX ? 'box.inner.length' : 'box.inner.width';
  const outerKey = isX ? 'box.outer.length' : 'box.outer.width';
  const s1Key = isX ? 'box.thickness.front' : 'box.thickness.left';
  const s2Key = isX ? 'box.thickness.rear' : 'box.thickness.right';
  const s1Label = isX ? '前板厚' : '左板厚';
  const s2Label = isX ? '后板厚' : '右板厚';
  const innerVal = roundMm(isX ? geo.inner.length : geo.inner.width);
  const outerVal = roundMm(isX ? geo.outer.length : geo.outer.width);
  const s1Val = roundMm(isX ? geo.thickness.front : geo.thickness.left);
  const s2Val = roundMm(isX ? geo.thickness.rear : geo.thickness.right);
  const measuredOuterVal = roundMm(isX ? scheme.box.measuredOuter.length : scheme.box.measuredOuter.width);
  const measuredInnerVal = roundMm(isX ? scheme.box.measuredInner.length : scheme.box.measuredInner.width);
  const useMeasured = scheme.box.driveMode === 'measured';

  const items: ParamInferenceItem[] = [];
  const innerUnc = isParamUncertain(scheme, innerKey);
  const s1Unc = isParamUncertain(scheme, s1Key);
  const s2Unc = isParamUncertain(scheme, s2Key);
  const thickUncKeys = [s1Unc ? s1Key : null, s2Unc ? s2Key : null].filter((k): k is string => k !== null);

  // 目标外廓上限来源：优先红线，其次实测模式下的已定实测外廓
  const targetOuter =
    maxOuterConstraint !== null
      ? roundMm(maxOuterConstraint)
      : useMeasured && !isParamUncertain(scheme, outerKey)
        ? measuredOuterVal
        : null;
  const targetInner = useMeasured && !innerUnc ? measuredInnerVal : innerVal;
  const sourceLabel = maxOuterConstraint !== null ? '红线外廓上限' : '实测外廓';

  // 实测模式：全定但残差非零 → 冲突
  if (useMeasured && !innerUnc && thickUncKeys.length === 0 && !isParamUncertain(scheme, outerKey)) {
    const residual = isX ? geo.residuals.x : geo.residuals.y;
    if (Math.abs(residual) >= 1) {
      items.push({
        id: `${axis}-measured-conflict`,
        chain: isX ? 'length' : 'width',
        kind: 'conflict',
        severity: 'danger',
        targetKeys: [outerKey, innerKey, s1Key, s2Key],
        title: `${axisLabel}链全部已定但闭合残差 ${residual > 0 ? '+' : ''}${roundMm(residual)} mm`,
        formula: `实测外 ${measuredOuterVal} − 实测内 ${measuredInnerVal} − (${s1Val} + ${s2Val}) = ${roundMm(residual)}`,
        detail: '请将其中待核实的板厚或实测值标为「待定」，以便系统自动推算。',
        canApply: false,
      });
    }
  }

  if (targetOuter === null) return items;

  const isExactEquality = maxOuterConstraint === null; // 实测闭合等式

  // 情况 A：单侧板厚待定（精确反推 / 上限反推）
  if (!innerUnc && thickUncKeys.length === 1) {
    const uKey = thickUncKeys[0];
    const uLabel = uKey === s1Key ? s1Label : s2Label;
    const uCur = uKey === s1Key ? s1Val : s2Val;
    const knownLabel = uKey === s1Key ? s2Label : s1Label;
    const knownVal = uKey === s1Key ? s2Val : s1Val;
    const inferred = targetOuter - targetInner - knownVal;
    const diff = inferred - uCur;

    if (inferred < 0) {
      items.push({
        id: `${axis}-single-neg`,
        chain: isX ? 'length' : 'width',
        kind: 'conflict',
        severity: 'danger',
        targetKeys: [uKey],
        title: `${uLabel}推算为负值（${inferred} mm），当前约束不可解`,
        formula: `${targetOuter}（${sourceLabel}） − ${targetInner}（内） − ${knownVal}（${knownLabel}） = ${inferred}`,
        detail: `已定内${axisLabel}与${knownLabel}之和已超出${sourceLabel} ${Math.abs(inferred)} mm。`,
        canApply: false,
      });
    } else if (diff !== 0 || !isExactEquality) {
      const over = inferred < uCur;
      items.push({
        id: `${axis}-single-${uKey}`,
        chain: isX ? 'length' : 'width',
        kind: isExactEquality ? 'exact' : 'bound',
        severity: over ? 'warning' : 'info',
        targetKeys: [uKey],
        title: isExactEquality
          ? `由${axisLabel}链反推，${uLabel}应为 ${inferred} mm（当前暂估 ${uCur}）`
          : over
            ? `${uLabel}超出允许上限：最多 ${inferred} mm（当前暂估 ${uCur}，超 ${uCur - inferred}）`
            : `${uLabel}最大允许 ≤ ${inferred} mm（当前暂估 ${uCur}，余 ${inferred - uCur}）`,
        formula: `${targetOuter}（${sourceLabel}） − ${targetInner}（内） − ${knownVal}（${knownLabel}） = ${inferred} mm`,
        detail: over
          ? `按当前暂估值总外${axisLabel}将达 ${targetInner + s1Val + s2Val} mm，超过${sourceLabel} ${targetOuter} mm。`
          : `可将${uLabel}采纳为 ${inferred} mm。`,
        suggestedValues: { [uKey]: inferred },
        canApply: inferred !== uCur,
      });
    }
    return items;
  }

  // 情况 B：两侧板厚均待定（推算合计余量与均分建议）
  if (!innerUnc && thickUncKeys.length === 2) {
    const budget = targetOuter - targetInner;
    const curSum = s1Val + s2Val;
    const half1 = Math.floor(Math.max(0, budget) / 2);
    const half2 = Math.max(0, budget) - half1;
    if (budget < 0) {
      items.push({
        id: `${axis}-dual-neg`,
        chain: isX ? 'length' : 'width',
        kind: 'conflict',
        severity: 'danger',
        targetKeys: [s1Key, s2Key],
        title: `内${axisLabel}（${targetInner}）已大于${sourceLabel}（${targetOuter}），无板厚余量`,
        formula: `${targetOuter} − ${targetInner} = ${budget} mm`,
        detail: '需放宽外廓上限或下调内尺寸。',
        canApply: false,
      });
    } else {
      const over = curSum > budget;
      items.push({
        id: `${axis}-dual-budget`,
        chain: isX ? 'length' : 'width',
        kind: 'budget',
        severity: over ? 'warning' : 'info',
        targetKeys: [s1Key, s2Key],
        title: over
          ? `${s1Label}+${s2Label}合计超限：上限 ${budget} mm（当前暂估合计 ${curSum}，超 ${curSum - budget}）`
          : `${s1Label}+${s2Label}合计${isExactEquality ? '应为' : '上限'} ${budget} mm（均分建议 ${half1} / ${half2}）`,
        formula: `${targetOuter}（${sourceLabel}） − ${targetInner}（内） = ${budget} mm`,
        detail: `当前暂估 ${s1Val} + ${s2Val} = ${curSum} mm${over ? '，建议一键按均分收紧' : ''}。`,
        suggestedValues: { [s1Key]: half1, [s2Key]: half2 },
        canApply: half1 !== s1Val || half2 !== s2Val,
      });
    }
    return items;
  }

  // 情况 C：板厚定，内尺寸待定
  if (innerUnc && thickUncKeys.length === 0) {
    const inferredInner = targetOuter - s1Val - s2Val;
    if (inferredInner >= 200) {
      const over = inferredInner < innerVal;
      items.push({
        id: `${axis}-inner-bound`,
        chain: isX ? 'length' : 'width',
        kind: isExactEquality ? 'exact' : 'bound',
        severity: over ? 'warning' : 'info',
        targetKeys: [innerKey],
        title: isExactEquality
          ? `由${axisLabel}链反推，内${axisLabel}应为 ${inferredInner} mm（当前 ${innerVal}）`
          : `内${axisLabel}最大允许 ≤ ${inferredInner} mm（当前 ${innerVal}）`,
        formula: `${targetOuter} − (${s1Val} + ${s2Val}) = ${inferredInner} mm`,
        detail: over ? `当前内${axisLabel}超出${sourceLabel}允许值 ${innerVal - inferredInner} mm。` : `可一键推至上限 ${inferredInner} mm。`,
        suggestedValues: { [innerKey]: inferredInner },
        canApply: inferredInner !== innerVal,
      });
    }
    return items;
  }

  // 情况 D：全部已定但超过红线
  if (maxOuterConstraint !== null && !innerUnc && thickUncKeys.length === 0 && outerVal > targetOuter) {
    items.push({
      id: `${axis}-reg-conflict`,
      chain: isX ? 'length' : 'width',
      kind: 'conflict',
      severity: 'danger',
      targetKeys: [innerKey, s1Key, s2Key],
      title: `外${axisLabel} ${outerVal} mm 超过红线 ${targetOuter} mm（差 ${outerVal - targetOuter} mm）`,
      formula: `${innerVal} + ${s1Val} + ${s2Val} = ${outerVal} > ${targetOuter}`,
      detail: '所有相关尺寸均已标定为「已确定」，请调整其一或标为「待定」以自动分配。',
      canApply: false,
    });
  }

  return items;
}

/** 自动推算所有已标待定参数及约束冲突 */
export function inferUncertainParams(
  scheme: CargoScheme,
  boxGeo?: ResolvedBoxGeometry,
): ParamInferenceReport {
  const geo = boxGeo ?? resolveBoxGeometry(scheme.box);
  const est = evaluateVolumeEstimate(scheme, geo);
  const bd = est.breakdown;
  const c = bd.constraints;
  const uncertainList = listUncertainParams(scheme, geo);
  const items: ParamInferenceItem[] = [];

  // 1 & 2：X/Y 长度与宽度链
  items.push(...analyzeLengthOrWidthChain(scheme, geo, 'x', c.maxOuterLengthMm));
  items.push(...analyzeLengthOrWidthChain(scheme, geo, 'y', c.maxOuterWidthMm));

  // 3：Z 轴垂向高度链（口径 A：空载整车高 = 货台 + 内高 + 顶横梁 + 瓦楞）
  if (c.maxVehicleHeightMm !== null) {
    const cap = roundMm(c.maxVehicleHeightMm);
    const zEntries = [
      { key: 'box.floorHeightMm', label: '货台高', value: est.platformHeightMm, min: 0 },
      { key: 'box.inner.height', label: '内高', value: est.innerHeightMm, min: 200 },
      { key: 'volume.roofBeamMm', label: '顶横梁', value: est.roofBeamMm, min: 0 },
      { key: 'volume.roofCorrugationMm', label: '瓦楞高', value: est.roofCorrugationMm, min: 0 },
    ];
    const uncZ = zEntries.filter((e) => isParamUncertain(scheme, e.key));
    const fixedSum = zEntries.filter((e) => !isParamUncertain(scheme, e.key)).reduce((s, e) => s + e.value, 0);
    const total = est.unloadedVehicleHeightMm;

    if (uncZ.length === 1) {
      const target = uncZ[0];
      const maxAllowed = cap - fixedSum;
      const over = target.value > maxAllowed;
      if (maxAllowed < target.min) {
        items.push({
          id: 'z-single-conflict',
          chain: 'height',
          kind: 'conflict',
          severity: 'danger',
          targetKeys: [target.key],
          title: `${target.label}已无允许空间（上限仅 ${maxAllowed} mm）`,
          formula: `车高上限 ${cap} − 其余已定项 ${fixedSum} = ${maxAllowed} mm`,
          detail: '其他已定高度项之和已超出整车限高。',
          canApply: false,
        });
      } else {
        items.push({
          id: `z-single-${target.key}`,
          chain: 'height',
          kind: 'bound',
          severity: over ? 'warning' : 'info',
          targetKeys: [target.key],
          title: over
            ? `${target.label}超出整车限高：最多 ${maxAllowed} mm（当前 ${target.value}，超 ${target.value - maxAllowed}）`
            : `${target.label}最大允许 ≤ ${maxAllowed} mm（当前 ${target.value}，余 ${maxAllowed - target.value}）`,
          formula: `车高上限 ${cap} − (${zEntries.filter((e) => e.key !== target.key).map((e) => `${e.label} ${e.value}`).join(' + ')}) = ${maxAllowed} mm`,
          detail: over ? `当前空载车高将达 ${total} mm。` : `可一键将${target.label}调至 ${maxAllowed} mm。`,
          suggestedValues: { [target.key]: maxAllowed },
          canApply: maxAllowed !== target.value,
        });
      }
    } else if (uncZ.length >= 2) {
      const remaining = cap - fixedSum;
      const uncSum = uncZ.reduce((s, e) => s + e.value, 0);
      const over = uncSum > remaining;
      items.push({
        id: 'z-multi-budget',
        chain: 'height',
        kind: remaining < 0 ? 'conflict' : 'budget',
        severity: remaining < 0 ? 'danger' : over ? 'warning' : 'info',
        targetKeys: uncZ.map((e) => e.key),
        title:
          remaining < 0
            ? `已定高度项（${fixedSum}）已超出车高上限（${cap}）`
            : over
              ? `垂向待定项合计超限：上限 ${remaining} mm（当前合计 ${uncSum}，超 ${uncSum - remaining}）`
              : `垂向待定项（${uncZ.map((e) => e.label).join(' + ')}）合计上限 ${remaining} mm`,
        formula: `车高上限 ${cap} − 已定合计 ${fixedSum} = ${remaining} mm`,
        detail: `当前待定项：${uncZ.map((e) => `${e.label} ${e.value}`).join('，')}（合计 ${uncSum} mm）。`,
        canApply: false,
      });
    } else if (total > cap) {
      items.push({
        id: 'z-reg-conflict',
        chain: 'height',
        kind: 'conflict',
        severity: 'danger',
        targetKeys: zEntries.map((e) => e.key),
        title: `空载整车高 ${total} mm 超过限高 ${cap} mm（超 ${total - cap} mm）`,
        formula: `货台 ${est.platformHeightMm} + 内高 ${est.innerHeightMm} + 顶横梁 ${est.roofBeamMm} + 瓦楞 ${est.roofCorrugationMm} = ${total}`,
        detail: '全部高度项均为已定，可将待确认项（如顶横梁/瓦楞）标为「待定」后自动反推上限。',
        canApply: false,
      });
    }
  }

  // 4：门框垂向链（门框上梁 / 门槛 vs 门框净高下限）
  if (c.minDoorClearHeightMm !== null) {
    const minDoor = roundMm(c.minDoorClearHeightMm);
    const headerUnc = isParamUncertain(scheme, 'volume.doorFrameHeaderMm');
    const sillUnc = isParamUncertain(scheme, 'volume.doorSillMm');
    const baseAvail =
      est.overlapMode === 'cover_roof_beam'
        ? est.innerHeightMm + est.roofBeamMm
        : est.innerHeightMm;

    if (headerUnc) {
      const maxHeader = baseAvail - minDoor - est.effectiveSillDeductMm;
      const over = est.doorFrameHeaderMm > maxHeader;
      if (maxHeader < 0) {
        items.push({
          id: 'door-header-conflict',
          chain: 'door_vertical',
          kind: 'conflict',
          severity: 'danger',
          targetKeys: ['volume.doorFrameHeaderMm'],
          title: `门框上梁已无空间（计算上限 ${maxHeader} mm）`,
          formula: `${est.overlapMode === 'cover_roof_beam' ? `内高 ${est.innerHeightMm} + 顶横梁 ${est.roofBeamMm}` : `内高 ${est.innerHeightMm}`} − 门框下限 ${minDoor} − 门槛扣减 ${est.effectiveSillDeductMm} = ${maxHeader}`,
          detail: '当前内高不足以满足门框净高下限。',
          canApply: false,
        });
      } else {
        items.push({
          id: 'door-header-bound',
          chain: 'door_vertical',
          kind: 'bound',
          severity: over ? 'warning' : 'info',
          targetKeys: ['volume.doorFrameHeaderMm'],
          title: over
            ? `门框上梁超限：最多 ${maxHeader} mm（当前 ${est.doorFrameHeaderMm}，超 ${est.doorFrameHeaderMm - maxHeader}）`
            : `门框上梁最大允许 ≤ ${maxHeader} mm（当前 ${est.doorFrameHeaderMm}，余 ${maxHeader - est.doorFrameHeaderMm}）`,
          formula: `${est.overlapMode === 'cover_roof_beam' ? `内高 ${est.innerHeightMm} + 顶横梁 ${est.roofBeamMm}` : `内高 ${est.innerHeightMm}`} − 净高下限 ${minDoor}${est.effectiveSillDeductMm > 0 ? ` − 门槛 ${est.effectiveSillDeductMm}` : ''} = ${maxHeader} mm`,
          detail: over ? `当前门框净高仅 ${est.doorClearHeightMm} mm，低于下限 ${minDoor} mm。` : `保证门框净高 ≥ ${minDoor} mm。`,
          suggestedValues: { 'volume.doorFrameHeaderMm': maxHeader },
          canApply: maxHeader !== est.doorFrameHeaderMm,
        });
      }
    }

    if (sillUnc && est.doorSillMm > 0 && est.doorClearHeightMm < minDoor) {
      const maxSill = Math.max(0, baseAvail - minDoor - est.doorFrameHeaderMm);
      items.push({
        id: 'door-sill-bound',
        chain: 'door_vertical',
        kind: 'bound',
        severity: 'warning',
        targetKeys: ['volume.doorSillMm'],
        title: `上凸门槛导致门框净高不足：最多 +${maxSill} mm（当前 +${est.doorSillMm}）`,
        formula: `${baseAvail} − 净高下限 ${minDoor} − 上梁 ${est.doorFrameHeaderMm} = ${maxSill} mm`,
        detail: '也可改为 0（齐平）或负值（门沿下沉，不扣净高）。',
        suggestedValues: { 'volume.doorSillMm': maxSill },
        canApply: maxSill !== est.doorSillMm,
      });
    }
  }

  // 5：门洞水平框宽链（对称建议 & 净宽 ≤ 0 冲突）
  for (const d of scheme.doors) {
    const lKey = `door:${d.id}.frame.leftMm`;
    const rKey = `door:${d.id}.frame.rightMm`;
    const lUnc = isParamUncertain(scheme, lKey);
    const rUnc = isParamUncertain(scheme, rKey);
    const clearW = roundMm(d.structWidthMm - d.frame.leftMm - d.frame.rightMm);

    if (clearW <= 0) {
      items.push({
        id: `door-${d.id}-width-conflict`,
        chain: 'door_frame',
        kind: 'conflict',
        severity: 'danger',
        targetKeys: [lKey, rKey],
        title: `${d.code} 左右门框之和已超过结构洞宽（净宽 ${clearW} mm）`,
        formula: `${roundMm(d.structWidthMm)} − ${roundMm(d.frame.leftMm)} − ${roundMm(d.frame.rightMm)} = ${clearW}`,
        detail: '请减小门框宽度或增大结构洞宽。',
        canApply: false,
      });
      continue;
    }

    if (lUnc !== rUnc) {
      const targetKey = lUnc ? lKey : rKey;
      const targetVal = roundMm(lUnc ? d.frame.leftMm : d.frame.rightMm);
      const refVal = roundMm(lUnc ? d.frame.rightMm : d.frame.leftMm);
      if (targetVal !== refVal) {
        items.push({
          id: `door-${d.id}-frame-sym`,
          chain: 'door_frame',
          kind: 'budget',
          severity: 'info',
          targetKeys: [targetKey],
          title: `${d.code} ${lUnc ? '左' : '右'}框宽可参考对侧对称取值 ${refVal} mm（当前 ${targetVal}）`,
          formula: `对侧已定框宽 = ${refVal} mm`,
          detail: '常规门框左右对称，如非偏心结构可一键对齐。',
          suggestedValues: { [targetKey]: refVal },
          canApply: true,
        });
      }
    }
  }

  // 6：目标容积反推链（恰好 1 个内尺寸待定）
  const targetVol = c.maxVolumeM3 ?? scheme.measurement.targetVolumeM3 ?? c.minVolumeM3 ?? null;
  if (targetVol !== null && targetVol > 0) {
    const innerAxes = [
      { key: 'box.inner.length', label: '内长', val: est.innerLengthMm, suggested: est.suggestions.lengthForTargetMm, maxReg: est.ranges.innerLength.regMaxMm },
      { key: 'box.inner.width', label: '内宽', val: est.innerWidthMm, suggested: est.suggestions.widthForTargetMm, maxReg: est.ranges.innerWidth.regMaxMm },
      { key: 'box.inner.height', label: '内高', val: est.innerHeightMm, suggested: est.suggestions.heightForTargetMm, maxReg: est.ranges.innerHeight.regMaxMm },
    ];
    const uncInner = innerAxes.filter((a) => isParamUncertain(scheme, a.key));
    if (uncInner.length === 1 && uncInner[0].suggested !== null && uncInner[0].suggested >= 200) {
      const target = uncInner[0];
      const clamped = target.maxReg !== null ? Math.min(target.suggested!, target.maxReg) : target.suggested!;
      if (clamped !== target.val) {
        items.push({
          id: `vol-infer-${target.key}`,
          chain: 'volume',
          kind: 'exact',
          severity: 'info',
          targetKeys: [target.key],
          title: `由目标容积 ${targetVol.toFixed(2)} m³ 反推，${target.label}建议 ${clamped} mm（当前 ${target.val}）`,
          formula: `${targetVol.toFixed(2)} × 10⁹ ÷ 其余两向内尺寸 ≈ ${target.suggested} mm${target.maxReg !== null && target.suggested! > target.maxReg ? `（按外廓上限夹紧为 ${clamped}）` : ''}`,
          detail: `当前理论容积 ${est.nominalVolumeM3.toFixed(2)} m³。`,
          suggestedValues: { [target.key]: clamped },
          canApply: true,
        });
      }
    }
  }

  return {
    uncertainCount: uncertainList.length,
    items,
  };
}

/** 一键采纳自动推算结果，安全回写箱体/容积拆解/门洞 */
export function applyInferredValues(
  scheme: CargoScheme,
  suggestedValues: Record<string, number>,
  options?: { markConfirmed?: boolean },
): CargoScheme {
  let next = scheme;
  const oldGeo = resolveBoxGeometry(next.box);
  const bd = resolveVolumeBreakdown(next, oldGeo);

  let touchBreakdown = false;
  const nextBd = { ...bd };
  const overrides: { innerLengthMm?: number; innerWidthMm?: number; innerHeightMm?: number } = {};
  const nextThickness = { ...next.box.thickness };
  let thicknessChanged = false;
  const doorPatches: Array<{ doorId: string; field: string; value: number }> = [];

  for (const [key, raw] of Object.entries(suggestedValues)) {
    if (!Number.isFinite(raw)) continue;
    const val = key.includes('sill') ? Math.max(-200, Math.min(200, roundMm(raw))) : Math.max(0, roundMm(raw));
    if (key === 'box.inner.length') {
      overrides.innerLengthMm = Math.max(200, val);
      touchBreakdown = true;
    } else if (key === 'box.inner.width') {
      overrides.innerWidthMm = Math.max(200, val);
      touchBreakdown = true;
    } else if (key === 'box.inner.height') {
      overrides.innerHeightMm = Math.max(200, val);
      touchBreakdown = true;
    } else if (key === 'box.floorHeightMm') {
      nextBd.platformHeightMm = val;
      touchBreakdown = true;
    } else if (key === 'box.thickness.floor') {
      nextBd.floorSheetMm = val;
      touchBreakdown = true;
    } else if (key === 'volume.roofBeamMm') {
      nextBd.roofBeamMm = val;
      touchBreakdown = true;
    } else if (key === 'volume.roofCorrugationMm') {
      nextBd.roofCorrugationMm = val;
      touchBreakdown = true;
    } else if (key === 'volume.doorFrameHeaderMm') {
      nextBd.doorFrameHeaderMm = val;
      touchBreakdown = true;
    } else if (key === 'volume.doorSillMm') {
      nextBd.doorSillMm = val;
      touchBreakdown = true;
    } else if (key === 'box.thickness.front' || key === 'box.thickness.rear' || key === 'box.thickness.left' || key === 'box.thickness.right') {
      const side = key.split('.')[2] as 'front' | 'rear' | 'left' | 'right';
      nextThickness[side] = val;
      thicknessChanged = true;
    } else {
      const m = key.match(/^door:([^.]+)\.frame\.(leftMm|rightMm|topMm|bottomMm|sillHeightMm)$/);
      if (m) {
        doorPatches.push({ doorId: m[1], field: m[2], value: val });
      }
    }
  }

  if (thicknessChanged) {
    const geoBefore = resolveBoxGeometry(next.box);
    const nextInner = { ...geoBefore.inner };
    const nextOuter = {
      length: nextInner.length + nextThickness.front + nextThickness.rear,
      width: nextInner.width + nextThickness.left + nextThickness.right,
      height: nextInner.height + nextThickness.floor + nextThickness.roof,
    };
    const nextBox = {
      ...next.box,
      thickness: nextThickness,
      innerInput: nextInner,
      outerInput: nextOuter,
    };
    const geoAfter = resolveBoxGeometry(nextBox);
    next = {
      ...next,
      box: nextBox,
      doors: adaptDoorsToBoxResize(next.doors, geoBefore, geoAfter),
    };
  }

  if (touchBreakdown) {
    next = applyVolumeBreakdownToScheme(next, nextBd, overrides);
  }

  if (doorPatches.length > 0) {
    next = {
      ...next,
      doors: next.doors.map((d) => {
        const patches = doorPatches.filter((p) => p.doorId === d.id);
        if (patches.length === 0) return d;
        const nextFrame = { ...d.frame };
        for (const p of patches) {
          nextFrame[p.field as keyof typeof nextFrame] = p.value;
        }
        return { ...d, frame: nextFrame };
      }),
    };
  }

  if (options?.markConfirmed) {
    next = setParamCertaintyBatch(next, Object.keys(suggestedValues), 'confirmed');
  }

  return next;
}
