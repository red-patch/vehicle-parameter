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
  WallThicknesses,
} from './types';

export interface UncertainParamSummary {
  key: string;
  label: string;
  category: 'box' | 'thickness' | 'height' | 'door' | 'member' | 'chassis' | 'env';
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
  lockedCount: number;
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
  const s = scheme.paramCertainty?.[key]?.status;
  if (s === 'locked' || s === 'uncertain') return s;
  return 'confirmed';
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

/** 读取参数三态（confirmed 常规需求 / locked 锁死 / uncertain 待定），自动处理顶板与关联门洞互通 */
export function getParamCertainty(scheme: CargoScheme, key: string): CargoParamCertainty {
  const direct = rawStatus(scheme, key);
  if (direct !== 'confirmed') return direct;
  if (key === 'box.thickness.roof') {
    const beam = rawStatus(scheme, 'volume.roofBeamMm');
    const corr = rawStatus(scheme, 'volume.roofCorrugationMm');
    if (beam === 'uncertain' || corr === 'uncertain') return 'uncertain';
    if (beam === 'locked' && corr === 'locked') return 'locked';
  }
  if (key === 'volume.roofBeamMm' || key === 'volume.roofCorrugationMm') {
    const roof = rawStatus(scheme, 'box.thickness.roof');
    if (roof !== 'confirmed') return roof;
  }
  const lid = linkedDoorId(scheme);
  if (lid) {
    if (key === 'volume.doorFrameHeaderMm') {
      const ds = rawStatus(scheme, `door:${lid}.frame.topMm`);
      if (ds !== 'confirmed') return ds;
    }
    if (key === `door:${lid}.frame.topMm`) {
      const vs = rawStatus(scheme, 'volume.doorFrameHeaderMm');
      if (vs !== 'confirmed') return vs;
    }
    if (key === 'volume.doorSillMm') {
      const ds = rawStatus(scheme, `door:${lid}.frame.sillHeightMm`);
      if (ds !== 'confirmed') return ds;
    }
    if (key === `door:${lid}.frame.sillHeightMm`) {
      const vs = rawStatus(scheme, 'volume.doorSillMm');
      if (vs !== 'confirmed') return vs;
    }
  }
  return 'confirmed';
}

export function isParamUncertain(scheme: CargoScheme | undefined, key: string): boolean {
  return scheme ? getParamCertainty(scheme, key) === 'uncertain' : false;
}

export function isParamLocked(scheme: CargoScheme | undefined, key: string): boolean {
  return scheme ? getParamCertainty(scheme, key) === 'locked' : false;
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

  if (key === 'box.thickness.roof') {
    applySingleEntry(nextMap, 'volume.roofBeamMm', status);
    applySingleEntry(nextMap, 'volume.roofCorrugationMm', status);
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

/** 三态循环切换：常规需求 (confirmed) → 锁死 (locked) → 待定 (uncertain) → 常规需求 */
export function cycleParamCertainty(scheme: CargoScheme, key: string): CargoScheme {
  const cur = getParamCertainty(scheme, key);
  const next: CargoParamCertainty =
    cur === 'confirmed' ? 'locked' : cur === 'locked' ? 'uncertain' : 'confirmed';
  return setParamCertainty(scheme, key, next);
}

export function toggleParamCertainty(scheme: CargoScheme, key: string): CargoScheme {
  return cycleParamCertainty(scheme, key);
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

/** 清除全部待定项（保留已锁死项） */
export function clearAllUncertainParams(scheme: CargoScheme): CargoScheme {
  if (!scheme.paramCertainty) return scheme;
  const nextMap: Record<string, ParamCertaintyEntry> = {};
  for (const [k, v] of Object.entries(scheme.paramCertainty)) {
    if (v?.status === 'locked') nextMap[k] = v;
  }
  return { ...scheme, paramCertainty: Object.keys(nextMap).length > 0 ? nextMap : undefined };
}

/** 清除全部锁死与待定标注，全部恢复为常规需求 */
export function clearAllParamCertainty(scheme: CargoScheme): CargoScheme {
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

export function hasAnyLockedParam(scheme: CargoScheme | undefined): boolean {
  if (!scheme?.paramCertainty) return false;
  return Object.values(scheme.paramCertainty).some((e) => e?.status === 'locked');
}

export function hasAnyAnnotatedParam(scheme: CargoScheme | undefined): boolean {
  return hasAnyUncertainParam(scheme) || hasAnyLockedParam(scheme);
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
    'chassis.frontModuleLengthMm': scheme.chassisPreview.chassis.frontModuleLengthMm,
    'chassis.cargoGapMm': scheme.chassisPreview.chassis.cargoGapMm,
    'chassis.platformHeightMm': scheme.chassisPreview.chassis.platformHeightMm,
    'chassis.platformLengthMm': scheme.chassisPreview.chassis.platformLengthMm,
    'chassis.wheelbaseMm': scheme.chassisPreview.chassis.wheelbaseMm,
  };
  if (key in map) return `${roundMm(map[key])} mm`;
  if (key === 'chassis.standardEnvelope.lengthMm') {
    const v = scheme.chassisPreview.standardEnvelope.lengthMm;
    return v !== null ? `${roundMm(v)} mm` : '—';
  }
  if (key === 'chassis.standardEnvelope.widthMm') {
    const v = scheme.chassisPreview.standardEnvelope.widthMm;
    return v !== null ? `${roundMm(v)} mm` : '—';
  }
  if (key === 'chassis.standardEnvelope.heightMm') {
    const v = scheme.chassisPreview.standardEnvelope.heightMm;
    return v !== null ? `${roundMm(v)} mm` : '—';
  }
  const leafMatch = key.match(/^door:([^.]+)\.leaf:([^.]+)\.(thicknessMm|maxOpenAngleDeg|hingeOffsetMm|roofParticipationMm)$/);
  if (leafMatch) {
    const d = scheme.doors.find((x) => x.id === leafMatch[1]);
    const leaf = d?.leaves.find((l) => l.id === leafMatch[2]);
    if (!leaf) return '-';
    const f = leafMatch[3];
    if (f === 'maxOpenAngleDeg') return `${roundMm(leaf.maxOpenAngleDeg)}°`;
    if (f === 'roofParticipationMm') return `${roundMm(leaf.roofParticipationMm ?? 450)} mm`;
    return `${roundMm(leaf[f as 'thicknessMm' | 'hingeOffsetMm'])} mm`;
  }
  const doorMatch = key.match(/^door:([^.]+)\.(frame\.(leftMm|rightMm|topMm|bottomMm|sillHeightMm|innerProtrusionMm)|structWidthMm|structHeightMm|hOffsetMm|vOffsetMm)$/);
  if (doorMatch) {
    const d = scheme.doors.find((x) => x.id === doorMatch[1]);
    if (!d) return '-';
    if (doorMatch[2] === 'structWidthMm') return `${roundMm(d.structWidthMm)} mm`;
    if (doorMatch[2] === 'structHeightMm') return `${roundMm(d.structHeightMm)} mm`;
    if (doorMatch[2] === 'hOffsetMm') return `${roundMm(d.hOffsetMm)} mm`;
    if (doorMatch[2] === 'vOffsetMm') return `${roundMm(d.vOffsetMm)} mm`;
    const prop = doorMatch[3] as keyof typeof d.frame;
    return `${roundMm(d.frame[prop])} mm`;
  }
  const memMatch = key.match(/^member:([^.]+)\.(xStartMm|xEndMm|zBottomMm|depthMm|heightMm|count|verticalGapMm)$/);
  if (memMatch) {
    const m = scheme.members.find((x) => x.id === memMatch[1]);
    if (!m) return '-';
    const prop = memMatch[2];
    if (prop === 'count') return `${m.count ?? 1} 根`;
    if (prop === 'verticalGapMm') return `${roundMm(m.verticalGapMm ?? 100)} mm`;
    return `${roundMm(m[prop as 'xStartMm' | 'xEndMm' | 'zBottomMm' | 'depthMm' | 'heightMm'])} mm`;
  }
  const envMatch = key.match(/^env:([^.]+)\.(xMm|yMm|zMm|lengthMm|widthMm|heightMm)$/);
  if (envMatch) {
    const ev = scheme.envObjects.find((x) => x.id === envMatch[1]);
    if (!ev) return '-';
    return `${roundMm(ev[envMatch[2] as 'xMm' | 'yMm' | 'zMm' | 'lengthMm' | 'widthMm' | 'heightMm'])} mm`;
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
  'chassis.frontModuleLengthMm': { label: '底盘前模块长', category: 'chassis' },
  'chassis.cargoGapMm': { label: '底盘厢前间隙', category: 'chassis' },
  'chassis.platformHeightMm': { label: '承载平台高', category: 'chassis' },
  'chassis.platformLengthMm': { label: '承载平台长', category: 'chassis' },
  'chassis.wheelbaseMm': { label: '底盘轴距', category: 'chassis' },
  'chassis.standardEnvelope.lengthMm': { label: '标准外廓长', category: 'chassis' },
  'chassis.standardEnvelope.widthMm': { label: '标准外廓宽', category: 'chassis' },
  'chassis.standardEnvelope.heightMm': { label: '标准外廓高', category: 'chassis' },
};

const DOOR_PROP_LABELS: Record<string, string> = {
  hOffsetMm: '水平定位',
  vOffsetMm: '竖向定位',
  'frame.leftMm': '左框宽',
  'frame.rightMm': '右框宽',
  'frame.topMm': '上框高',
  'frame.bottomMm': '下框高',
  'frame.sillHeightMm': '门沿/门槛',
  'frame.innerProtrusionMm': '门框内凸',
  structWidthMm: '结构洞宽',
  structHeightMm: '结构洞高',
};

const LEAF_PROP_LABELS: Record<string, string> = {
  thicknessMm: '扇厚',
  maxOpenAngleDeg: '最大开角',
  hingeOffsetMm: '铰链外偏',
  roofParticipationMm: '顶板参与宽',
};

const MEMBER_PROP_LABELS: Record<string, string> = {
  xStartMm: '起始 X',
  xEndMm: '结束 X',
  zBottomMm: '离地板高度',
  depthMm: '凸出深度',
  heightMm: '自身高度',
  count: '重复数量',
  verticalGapMm: '排间净距',
};

const ENV_PROP_LABELS: Record<string, string> = {
  xMm: '中心 X',
  yMm: '中心 Y',
  zMm: '底面 Z',
  lengthMm: '长',
  widthMm: '宽',
  heightMm: '高',
};

export function getParamLabel(scheme: CargoScheme, key: string): string {
  if (key in BOX_KEY_META) return BOX_KEY_META[key].label;
  const leafMatch = key.match(/^door:([^.]+)\.leaf:([^.]+)\.(.+)$/);
  if (leafMatch) {
    const d = scheme.doors.find((x) => x.id === leafMatch[1]);
    const leaf = d?.leaves.find((l) => l.id === leafMatch[2]);
    return `${d ? d.code : '门洞'} ${leaf ? leaf.label : '门扇'} ${LEAF_PROP_LABELS[leafMatch[3]] ?? leafMatch[3]}`;
  }
  const doorMatch = key.match(/^door:([^.]+)\.(.+)$/);
  if (doorMatch) {
    const d = scheme.doors.find((x) => x.id === doorMatch[1]);
    const part = DOOR_PROP_LABELS[doorMatch[2]] ?? doorMatch[2];
    return `${d ? d.code : '门洞'} ${part}`;
  }
  const memMatch = key.match(/^member:([^.]+)\.(.+)$/);
  if (memMatch) {
    const m = scheme.members.find((x) => x.id === memMatch[1]);
    return `${m ? m.label : '构件'} ${MEMBER_PROP_LABELS[memMatch[2]] ?? memMatch[2]}`;
  }
  const envMatch = key.match(/^env:([^.]+)\.(.+)$/);
  if (envMatch) {
    const ev = scheme.envObjects.find((x) => x.id === envMatch[1]);
    return `${ev ? ev.label : '参照物'} ${ENV_PROP_LABELS[envMatch[2]] ?? envMatch[2]}`;
  }
  return key;
}

function listParamsByStatus(
  scheme: CargoScheme,
  status: 'locked' | 'uncertain',
  boxGeo?: ResolvedBoxGeometry,
): UncertainParamSummary[] {
  const entries = scheme.paramCertainty ?? {};
  const geo = boxGeo ?? resolveBoxGeometry(scheme.box);
  const lid = linkedDoorId(scheme);
  const result: UncertainParamSummary[] = [];
  const seen = new Set<string>();

  for (const [key, entry] of Object.entries(entries)) {
    if (entry?.status !== status) continue;
    // 关联门洞的 top/sill 与 volume.* 合并计数避免重复展示
    if (lid && key === `door:${lid}.frame.topMm` && entries['volume.doorFrameHeaderMm']?.status === status) {
      continue;
    }
    if (lid && key === `door:${lid}.frame.sillHeightMm` && entries['volume.doorSillMm']?.status === status) {
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = BOX_KEY_META[key];
    const fallbackCat: UncertainParamSummary['category'] = key.startsWith('member:')
      ? 'member'
      : key.startsWith('env:')
        ? 'env'
        : key.startsWith('chassis.')
          ? 'chassis'
          : 'door';
    result.push({
      key,
      label: getParamLabel(scheme, key),
      category: meta?.category ?? fallbackCat,
      valueText: getParamValueText(scheme, key, geo),
      note: entry.note,
    });
  }
  return result;
}

/** 列出当前方案所有已标为「待定」的参数（按去重后的工程语义汇总） */
export function listUncertainParams(
  scheme: CargoScheme,
  boxGeo?: ResolvedBoxGeometry,
): UncertainParamSummary[] {
  return listParamsByStatus(scheme, 'uncertain', boxGeo);
}

/** 列出当前方案所有已标为「锁死」的参数（按去重后的工程语义汇总） */
export function listLockedParams(
  scheme: CargoScheme,
  boxGeo?: ResolvedBoxGeometry,
): UncertainParamSummary[] {
  return listParamsByStatus(scheme, 'locked', boxGeo);
}

export function isFaceUncertain(scheme: CargoScheme | undefined, face: WallFace | 'floor'): boolean {
  if (!scheme) return false;
  if (face === 'floor') return isParamUncertain(scheme, 'box.thickness.floor');
  if (face === 'roof') return isParamUncertain(scheme, 'box.thickness.roof');
  return isParamUncertain(scheme, `box.thickness.${face}`);
}

export function isFaceLocked(scheme: CargoScheme | undefined, face: WallFace | 'floor'): boolean {
  if (!scheme) return false;
  if (face === 'floor') return isParamLocked(scheme, 'box.thickness.floor');
  if (face === 'roof') return isParamLocked(scheme, 'box.thickness.roof');
  return isParamLocked(scheme, `box.thickness.${face}`);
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

export function isDoorFrameLocked(
  scheme: CargoScheme | undefined,
  doorId: string,
  part?: 'left' | 'right' | 'top' | 'bottom' | 'sill',
): boolean {
  if (!scheme) return false;
  if (part === 'left') return isParamLocked(scheme, `door:${doorId}.frame.leftMm`);
  if (part === 'right') return isParamLocked(scheme, `door:${doorId}.frame.rightMm`);
  if (part === 'top') return isParamLocked(scheme, `door:${doorId}.frame.topMm`);
  if (part === 'bottom') return isParamLocked(scheme, `door:${doorId}.frame.bottomMm`);
  if (part === 'sill') return isParamLocked(scheme, `door:${doorId}.frame.sillHeightMm`);
  return (
    isParamLocked(scheme, `door:${doorId}.frame.leftMm`) ||
    isParamLocked(scheme, `door:${doorId}.frame.rightMm`) ||
    isParamLocked(scheme, `door:${doorId}.frame.topMm`) ||
    isParamLocked(scheme, `door:${doorId}.frame.bottomMm`) ||
    isParamLocked(scheme, `door:${doorId}.frame.sillHeightMm`)
  );
}

/** 汇总单个对象（货箱 / 底盘 / 门洞 / 内部构件 / 参照物）下的锁死与待定数量 */
export function getEntityCertaintySummary(
  scheme: CargoScheme | undefined,
  entity: { kind: 'box' | 'chassis' } | { kind: 'door' | 'member' | 'env'; id: string },
): { locked: number; uncertain: number } {
  if (!scheme?.paramCertainty) return { locked: 0, uncertain: 0 };
  const lid = linkedDoorId(scheme);
  let locked = 0;
  let uncertain = 0;
  for (const [key, entry] of Object.entries(scheme.paramCertainty)) {
    if (!entry || entry.status === 'confirmed') continue;
    let match = false;
    if (entity.kind === 'box') {
      match = key.startsWith('box.') || key.startsWith('volume.roof');
    } else if (entity.kind === 'chassis') {
      match = key.startsWith('chassis.');
    } else if (entity.kind === 'door') {
      match =
        key.startsWith(`door:${entity.id}.`) ||
        (lid === entity.id &&
          (key === 'volume.doorFrameHeaderMm' || key === 'volume.doorSillMm') &&
          !scheme.paramCertainty[
            key === 'volume.doorFrameHeaderMm'
              ? `door:${entity.id}.frame.topMm`
              : `door:${entity.id}.frame.sillHeightMm`
          ]);
    } else if (entity.kind === 'member') {
      match = key.startsWith(`member:${entity.id}.`);
    } else if (entity.kind === 'env') {
      match = key.startsWith(`env:${entity.id}.`);
    }
    if (!match) continue;
    if (entry.status === 'locked') locked++;
    else if (entry.status === 'uncertain') uncertain++;
  }
  return { locked, uncertain };
}

/** 门洞整体三态（任意参数待定 → uncertain；否则任意参数锁死 → locked；否则 confirmed） */
export function getDoorCertaintyStatus(scheme: CargoScheme | undefined, doorId: string): CargoParamCertainty {
  const s = getEntityCertaintySummary(scheme, { kind: 'door', id: doorId });
  if (s.uncertain > 0) return 'uncertain';
  if (s.locked > 0) return 'locked';
  return 'confirmed';
}

/** 内部构件（管货槽/防撞条/立柱/隔断等）整体三态 */
export function getMemberCertaintyStatus(scheme: CargoScheme | undefined, memberId: string): CargoParamCertainty {
  const s = getEntityCertaintySummary(scheme, { kind: 'member', id: memberId });
  if (s.uncertain > 0) return 'uncertain';
  if (s.locked > 0) return 'locked';
  return 'confirmed';
}

/** 参照物/障碍整体三态 */
export function getEnvCertaintyStatus(scheme: CargoScheme | undefined, envId: string): CargoParamCertainty {
  const s = getEntityCertaintySummary(scheme, { kind: 'env', id: envId });
  if (s.uncertain > 0) return 'uncertain';
  if (s.locked > 0) return 'locked';
  return 'confirmed';
}

/** 改箱体联动门洞时，保留已锁死的门洞宽高与定位不被覆盖 */
export function adaptDoorsPreservingLocked(
  scheme: CargoScheme,
  oldGeo: ResolvedBoxGeometry,
  newGeo: ResolvedBoxGeometry,
): CargoScheme['doors'] {
  const adapted = adaptDoorsToBoxResize(scheme.doors, oldGeo, newGeo);
  return adapted.map((nextDoor, idx) => {
    const orig = scheme.doors[idx];
    if (!orig || orig.id !== nextDoor.id) return nextDoor;
    const lockW = isParamLocked(scheme, `door:${orig.id}.structWidthMm`);
    const lockH = isParamLocked(scheme, `door:${orig.id}.structHeightMm`);
    const lockHOff = isParamLocked(scheme, `door:${orig.id}.hOffsetMm`);
    const lockVOff = isParamLocked(scheme, `door:${orig.id}.vOffsetMm`);
    if (!lockW && !lockH && !lockHOff && !lockVOff) return nextDoor;
    return {
      ...nextDoor,
      ...(lockW ? { structWidthMm: orig.structWidthMm } : {}),
      ...(lockH ? { structHeightMm: orig.structHeightMm } : {}),
      ...(lockHOff ? { hAnchor: orig.hAnchor, hOffsetMm: orig.hOffsetMm } : {}),
      ...(lockVOff ? { vAnchor: orig.vAnchor, vOffsetMm: orig.vOffsetMm } : {}),
    };
  });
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

  if (targetOuter === null) {
    // 设计联动模式无外廓红线时，若内/外均已定或锁死且存在待定板厚，主动展示板厚预算与自动吸收说明
    const outerIsLocked = isParamLocked(scheme, outerKey);
    const innerIsLocked = isParamLocked(scheme, innerKey);
    if (!useMeasured && !innerUnc && !isParamUncertain(scheme, outerKey) && thickUncKeys.length > 0) {
      const budget = Math.max(0, outerVal - innerVal);
      const uncLabels = thickUncKeys
        .map((k) => (k === s1Key ? s1Label : s2Label))
        .join(' + ');
      const outerTag = outerIsLocked ? '锁死' : '已定';
      const innerTag = innerIsLocked ? '锁死' : '已定';
      items.push({
        id: `${axis}-linked-budget`,
        chain: isX ? 'length' : 'width',
        kind: 'budget',
        severity: 'info',
        targetKeys: thickUncKeys,
        title: `${axisLabel}链：外 ${outerVal}（${outerTag}）− 内 ${innerVal}（${innerTag}）→ ${uncLabels}合计 ${budget} mm`,
        formula: `${s1Label} ${s1Val} + ${s2Label} ${s2Val} = ${s1Val + s2Val} mm`,
        detail: `修改内${axisLabel}或外${axisLabel}时，锁死/已定端将保持不动并自动调节待定板厚。`,
        canApply: false,
      });
    }
    return items;
  }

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

  const lockedList = listLockedParams(scheme, geo);
  return {
    uncertainCount: uncertainList.length,
    lockedCount: lockedList.length,
    items,
  };
}

/** 一键采纳自动推算结果，安全回写箱体/容积拆解/门洞（绝不修改已锁死参数） */
export function applyInferredValues(
  scheme: CargoScheme,
  suggestedValues: Record<string, number>,
  options?: { markConfirmed?: boolean },
): CargoScheme {
  const filteredSuggested: Record<string, number> = {};
  for (const [k, v] of Object.entries(suggestedValues)) {
    if (!isParamLocked(scheme, k)) filteredSuggested[k] = v;
  }
  if (Object.keys(filteredSuggested).length === 0) return scheme;
  let next = scheme;
  const oldGeo = resolveBoxGeometry(next.box);
  const bd = resolveVolumeBreakdown(next, oldGeo);

  let touchBreakdown = false;
  const nextBd = { ...bd };
  const overrides: { innerLengthMm?: number; innerWidthMm?: number; innerHeightMm?: number } = {};
  const nextThickness = { ...next.box.thickness };
  let thicknessChanged = false;
  const doorPatches: Array<{ doorId: string; field: string; value: number }> = [];

  for (const [key, raw] of Object.entries(filteredSuggested)) {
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
    next = setParamCertaintyBatch(next, Object.keys(filteredSuggested), 'confirmed');
  }

  return next;
}

// ============================================================
// 确定度驱动的双向联动编辑：已定端锁死，自动调节待定板厚吸收差值
// ============================================================

export type CertaintyAwareAxisEdit =
  | { kind: 'inner'; axis: 'length' | 'width' | 'height'; value: number; linkDoors?: boolean }
  | { kind: 'outer'; axis: 'length' | 'width' | 'height'; value: number; linkDoors?: boolean }
  | {
      kind: 'thickness';
      side: keyof WallThicknesses;
      value: number;
      fallbackAnchor: 'inner' | 'outer';
      linkDoors?: boolean;
    };

export interface CertaintyAwareEditResult {
  scheme: CargoScheme;
  autoAdjustedNote: string | null;
  warning: string | null;
}

const AXIS_META: Record<
  'length' | 'width' | 'height',
  {
    label: string;
    sideA: keyof WallThicknesses;
    sideB: keyof WallThicknesses;
    labelA: string;
    labelB: string;
  }
> = {
  length: { label: '长', sideA: 'front', sideB: 'rear', labelA: '前', labelB: '后' },
  width: { label: '宽', sideA: 'left', sideB: 'right', labelA: '左', labelB: '右' },
  height: { label: '高', sideA: 'floor', sideB: 'roof', labelA: '底', labelB: '顶' },
};

const SIDE_TO_AXIS: Record<keyof WallThicknesses, 'length' | 'width' | 'height'> = {
  front: 'length',
  rear: 'length',
  left: 'width',
  right: 'width',
  floor: 'height',
  roof: 'height',
};

function distributeThicknessBudget(
  budget: number,
  oldA: number,
  oldB: number,
  uncA: boolean,
  uncB: boolean,
): [number, number] | null {
  if (!Number.isFinite(budget) || budget < 0) return null;
  if (uncA && !uncB) {
    const nextA = budget - oldB;
    return nextA < 0 ? null : [nextA, oldB];
  }
  if (!uncA && uncB) {
    const nextB = budget - oldA;
    return nextB < 0 ? null : [oldA, nextB];
  }
  if (uncA && uncB) {
    const oldSum = oldA + oldB;
    if (oldSum <= 0 || oldA === oldB) {
      const nextA = Math.floor(budget / 2);
      return [nextA, budget - nextA];
    }
    const nextA = Math.round((budget * oldA) / oldSum);
    return [nextA, budget - nextA];
  }
  return null;
}

function syncVolumeBreakdownForThickness(
  scheme: CargoScheme,
  nextThickness: WallThicknesses,
): CargoScheme['volumeBreakdown'] {
  const prev = scheme.volumeBreakdown;
  if (!prev) return undefined;
  const next = { ...prev };
  next.floorSheetMm = Math.max(0, roundMm(nextThickness.floor));
  const roofSum = next.roofBeamMm + next.roofCorrugationMm;
  const targetRoof = Math.max(0, roundMm(nextThickness.roof));
  if (roofSum !== targetRoof) {
    const beamUnc = rawStatus(scheme, 'volume.roofBeamMm') === 'uncertain';
    const corrUnc = rawStatus(scheme, 'volume.roofCorrugationMm') === 'uncertain';
    if (beamUnc && !corrUnc) {
      const beam = targetRoof - next.roofCorrugationMm;
      if (beam >= 0) next.roofBeamMm = beam;
      else {
        next.roofBeamMm = 0;
        next.roofCorrugationMm = targetRoof;
      }
    } else if (!beamUnc && corrUnc) {
      const corr = targetRoof - next.roofBeamMm;
      if (corr >= 0) next.roofCorrugationMm = corr;
      else {
        next.roofCorrugationMm = 0;
        next.roofBeamMm = targetRoof;
      }
    } else {
      const delta = targetRoof - roofSum;
      const nextCorr = next.roofCorrugationMm + delta;
      if (nextCorr >= 0) next.roofCorrugationMm = nextCorr;
      else {
        next.roofCorrugationMm = 0;
        next.roofBeamMm = targetRoof;
      }
    }
  }
  return next;
}

function finalizeBoxEdit(
  prev: CargoScheme,
  nextBox: CargoScheme['box'],
  linkDoors: boolean,
  syncHeightBreakdown: boolean,
): CargoScheme {
  const oldGeo = resolveBoxGeometry(prev.box);
  const newGeo = resolveBoxGeometry(nextBox);
  const doors =
    linkDoors && newGeo.physicalErrors.length === 0
      ? adaptDoorsPreservingLocked(prev, oldGeo, newGeo)
      : prev.doors;
  return {
    ...prev,
    box: nextBox,
    doors,
    ...(syncHeightBreakdown && prev.volumeBreakdown
      ? { volumeBreakdown: syncVolumeBreakdownForThickness(prev, nextBox.thickness) }
      : {}),
  };
}

/** 确定度感知的轴向尺寸/板厚编辑：锁死端严禁破坏，优先自动调节待定板厚吸收差值 */
export function applyCertaintyAwareAxisEdit(
  scheme: CargoScheme,
  edit: CertaintyAwareAxisEdit,
): CertaintyAwareEditResult {
  const oldGeo = resolveBoxGeometry(scheme.box);
  const linkDoors = edit.linkDoors !== false;
  const isMeasured = scheme.box.driveMode === 'measured';

  if (edit.kind === 'inner') {
    const { axis } = edit;
    const meta = AXIS_META[axis];
    if (isParamLocked(scheme, `box.inner.${axis}`)) {
      return {
        scheme,
        autoAdjustedNote: null,
        warning: `内${meta.label}已锁死（强制要求），请先解锁后再修改`,
      };
    }
    const value = Math.max(200, roundMm(edit.value));
    const outerStatus = getParamCertainty(scheme, `box.outer.${axis}`);
    const outerHardLocked = !isMeasured && outerStatus === 'locked';
    const outerStable = !isMeasured && outerStatus !== 'uncertain';
    const uncA = isParamUncertain(scheme, `box.thickness.${meta.sideA}`);
    const uncB = isParamUncertain(scheme, `box.thickness.${meta.sideB}`);
    const lockA = isParamLocked(scheme, `box.thickness.${meta.sideA}`);
    const lockB = isParamLocked(scheme, `box.thickness.${meta.sideB}`);

    // 优先吸收：1）外尺寸锁死（任何未锁板厚均可吸收，优先待定板厚）；2）外尺寸常规已定且有待定板厚
    const canAbsorbUnc = outerStable && (uncA || uncB);
    const canAbsorbUnlocked = outerHardLocked && (!lockA || !lockB);

    if (canAbsorbUnc || canAbsorbUnlocked) {
      const lockedOuter = roundMm(oldGeo.outer[axis]);
      const budget = lockedOuter - value;
      const oldA = roundMm(oldGeo.thickness[meta.sideA]);
      const oldB = roundMm(oldGeo.thickness[meta.sideB]);
      const flexA = canAbsorbUnc ? uncA : !lockA;
      const flexB = canAbsorbUnc ? uncB : !lockB;
      const distributed = distributeThicknessBudget(budget, oldA, oldB, flexA, flexB);
      if (distributed) {
        const [nextA, nextB] = distributed;
        const nextThickness = {
          ...scheme.box.thickness,
          [meta.sideA]: nextA,
          [meta.sideB]: nextB,
        };
        const nextInner = { ...oldGeo.inner, [axis]: value };
        const nextOuter = { ...oldGeo.outer, [axis]: lockedOuter };
        const outerTag = outerHardLocked ? '已锁死' : '已定';
        const prefix = canAbsorbUnc ? '待定' : '';
        const note =
          flexA && flexB
            ? `外${meta.label} ${lockedOuter} ${outerTag} → 已自动将${prefix}${meta.labelA}/${meta.labelB}板厚调为 ${nextA} / ${nextB} mm`
            : flexA
              ? `外${meta.label} ${lockedOuter} ${outerTag} → 已自动将${prefix}${meta.labelA}板厚调为 ${nextA} mm`
              : `外${meta.label} ${lockedOuter} ${outerTag} → 已自动将${prefix}${meta.labelB}板厚调为 ${nextB} mm`;
        return {
          scheme: finalizeBoxEdit(
            scheme,
            {
              ...scheme.box,
              driveMode: 'outer',
              thickness: nextThickness,
              innerInput: nextInner,
              outerInput: nextOuter,
            },
            linkDoors,
            axis === 'height',
          ),
          autoAdjustedNote: note,
          warning: null,
        };
      }

      if (outerHardLocked) {
        return {
          scheme,
          autoAdjustedNote: null,
          warning: `外${meta.label} ${lockedOuter} 已锁死，内${meta.label} ${value} 超出可用板厚空间，请先解锁外${meta.label}或板厚`,
        };
      }

      // 外尺寸仅常规已定时允许顺延并提示
      const nextInner = { ...oldGeo.inner, [axis]: value };
      const nextOuter = {
        length: nextInner.length + oldGeo.thickness.front + oldGeo.thickness.rear,
        width: nextInner.width + oldGeo.thickness.left + oldGeo.thickness.right,
        height: nextInner.height + oldGeo.thickness.floor + oldGeo.thickness.roof,
      };
      return {
        scheme: finalizeBoxEdit(
          scheme,
          { ...scheme.box, driveMode: 'inner', innerInput: nextInner, outerInput: nextOuter },
          linkDoors,
          false,
        ),
        autoAdjustedNote: null,
        warning: `内${meta.label} ${value} 加上已定板厚超出原外${meta.label} ${lockedOuter} mm，外${meta.label}已顺延为 ${nextOuter[axis]} mm`,
      };
    }

    if (outerHardLocked) {
      return {
        scheme,
        autoAdjustedNote: null,
        warning: `外${meta.label}与两侧板厚均已锁死，无法调整内${meta.label}（请先解锁外${meta.label}或至少一侧板厚）`,
      };
    }

    // 普通内尺寸驱动
    const nextInner = { ...oldGeo.inner, [axis]: value };
    const nextOuter = {
      length: nextInner.length + oldGeo.thickness.front + oldGeo.thickness.rear,
      width: nextInner.width + oldGeo.thickness.left + oldGeo.thickness.right,
      height: nextInner.height + oldGeo.thickness.floor + oldGeo.thickness.roof,
    };
    return {
      scheme: finalizeBoxEdit(
        scheme,
        { ...scheme.box, driveMode: 'inner', innerInput: nextInner, outerInput: nextOuter },
        linkDoors,
        false,
      ),
      autoAdjustedNote: null,
      warning: null,
    };
  }

  if (edit.kind === 'outer') {
    const { axis } = edit;
    const meta = AXIS_META[axis];
    if (isParamLocked(scheme, `box.outer.${axis}`)) {
      return {
        scheme,
        autoAdjustedNote: null,
        warning: `外${meta.label}已锁死（强制要求），请先解锁后再修改`,
      };
    }
    const value = roundMm(edit.value);
    const innerStatus = getParamCertainty(scheme, `box.inner.${axis}`);
    const innerHardLocked = !isMeasured && innerStatus === 'locked';
    const innerStable = !isMeasured && innerStatus !== 'uncertain';
    const uncA = isParamUncertain(scheme, `box.thickness.${meta.sideA}`);
    const uncB = isParamUncertain(scheme, `box.thickness.${meta.sideB}`);
    const lockA = isParamLocked(scheme, `box.thickness.${meta.sideA}`);
    const lockB = isParamLocked(scheme, `box.thickness.${meta.sideB}`);

    const canAbsorbUnc = innerStable && (uncA || uncB);
    const canAbsorbUnlocked = innerHardLocked && (!lockA || !lockB);

    if (canAbsorbUnc || canAbsorbUnlocked) {
      const lockedInner = roundMm(oldGeo.inner[axis]);
      const budget = value - lockedInner;
      const oldA = roundMm(oldGeo.thickness[meta.sideA]);
      const oldB = roundMm(oldGeo.thickness[meta.sideB]);
      const flexA = canAbsorbUnc ? uncA : !lockA;
      const flexB = canAbsorbUnc ? uncB : !lockB;
      const distributed = distributeThicknessBudget(budget, oldA, oldB, flexA, flexB);
      if (distributed) {
        const [nextA, nextB] = distributed;
        const nextThickness = {
          ...scheme.box.thickness,
          [meta.sideA]: nextA,
          [meta.sideB]: nextB,
        };
        const nextInner = { ...oldGeo.inner, [axis]: lockedInner };
        const nextOuter = { ...oldGeo.outer, [axis]: value };
        const innerTag = innerHardLocked ? '已锁死' : '已定';
        const prefix = canAbsorbUnc ? '待定' : '';
        const note =
          flexA && flexB
            ? `内${meta.label} ${lockedInner} ${innerTag} → 已自动将${prefix}${meta.labelA}/${meta.labelB}板厚调为 ${nextA} / ${nextB} mm`
            : flexA
              ? `内${meta.label} ${lockedInner} ${innerTag} → 已自动将${prefix}${meta.labelA}板厚调为 ${nextA} mm`
              : `内${meta.label} ${lockedInner} ${innerTag} → 已自动将${prefix}${meta.labelB}板厚调为 ${nextB} mm`;
        return {
          scheme: finalizeBoxEdit(
            scheme,
            {
              ...scheme.box,
              driveMode: 'outer',
              thickness: nextThickness,
              innerInput: nextInner,
              outerInput: nextOuter,
            },
            linkDoors,
            axis === 'height',
          ),
          autoAdjustedNote: note,
          warning: null,
        };
      }

      if (innerHardLocked) {
        return {
          scheme,
          autoAdjustedNote: null,
          warning: `内${meta.label} ${lockedInner} 已锁死，外${meta.label} ${value} 无法满足最小板厚，请先解锁内${meta.label}或板厚`,
        };
      }

      const axisThick = oldA + oldB;
      if (value <= axisThick) {
        return { scheme, autoAdjustedNote: null, warning: null };
      }
      const nextOuter = { ...oldGeo.outer, [axis]: value };
      const nextInner = { ...oldGeo.inner, [axis]: value - axisThick };
      return {
        scheme: finalizeBoxEdit(
          scheme,
          { ...scheme.box, driveMode: 'outer', outerInput: nextOuter, innerInput: nextInner },
          linkDoors,
          false,
        ),
        autoAdjustedNote: null,
        warning: `外${meta.label} ${value} 小于已定内${meta.label}与板厚之和，内${meta.label}已调为 ${nextInner[axis]} mm`,
      };
    }

    if (innerHardLocked) {
      return {
        scheme,
        autoAdjustedNote: null,
        warning: `内${meta.label}与两侧板厚均已锁死，无法调整外${meta.label}（请先解锁内${meta.label}或至少一侧板厚）`,
      };
    }

    // 普通外尺寸驱动
    const axisThick = oldGeo.thickness[meta.sideA] + oldGeo.thickness[meta.sideB];
    if (value <= axisThick) return { scheme, autoAdjustedNote: null, warning: null };
    const nextOuter = { ...oldGeo.outer, [axis]: value };
    const nextInner = { ...oldGeo.inner, [axis]: value - axisThick };
    return {
      scheme: finalizeBoxEdit(
        scheme,
        { ...scheme.box, driveMode: 'outer', outerInput: nextOuter, innerInput: nextInner },
        linkDoors,
        false,
      ),
      autoAdjustedNote: null,
      warning: null,
    };
  }

  // kind === 'thickness'
  const side = edit.side;
  const value = Math.max(0, roundMm(edit.value));
  const axis = SIDE_TO_AXIS[side];
  const meta = AXIS_META[axis];
  const sideLabel = side === meta.sideA ? meta.labelA : meta.labelB;
  const otherSide = side === meta.sideA ? meta.sideB : meta.sideA;
  const otherLabel = side === meta.sideA ? meta.labelB : meta.labelA;

  if (isParamLocked(scheme, `box.thickness.${side}`)) {
    return {
      scheme,
      autoAdjustedNote: null,
      warning: `${sideLabel}板厚已锁死（强制要求），请先解锁后再修改`,
    };
  }

  if (isMeasured) {
    return {
      scheme: finalizeBoxEdit(
        scheme,
        { ...scheme.box, thickness: { ...scheme.box.thickness, [side]: value } },
        linkDoors,
        axis === 'height',
      ),
      autoAdjustedNote: null,
      warning: null,
    };
  }

  const innerStatus = getParamCertainty(scheme, `box.inner.${axis}`);
  const outerStatus = getParamCertainty(scheme, `box.outer.${axis}`);
  const innerHardLocked = innerStatus === 'locked';
  const outerHardLocked = outerStatus === 'locked';
  const innerStable = innerStatus !== 'uncertain';
  const outerStable = outerStatus !== 'uncertain';
  const otherUnc = isParamUncertain(scheme, `box.thickness.${otherSide}`);
  const otherLocked = isParamLocked(scheme, `box.thickness.${otherSide}`);

  // 内/外均锁死，或内/外均稳定且对侧板厚待定 → 优先由对侧板厚吸收
  if ((innerHardLocked && outerHardLocked && !otherLocked) || (innerStable && outerStable && otherUnc)) {
    const lockedInner = roundMm(oldGeo.inner[axis]);
    const lockedOuter = roundMm(oldGeo.outer[axis]);
    const nextOther = lockedOuter - lockedInner - value;
    if (nextOther >= 0) {
      const nextThickness = {
        ...scheme.box.thickness,
        [side]: value,
        [otherSide]: nextOther,
      };
      return {
        scheme: finalizeBoxEdit(
          scheme,
          {
            ...scheme.box,
            thickness: nextThickness,
            innerInput: { ...oldGeo.inner },
            outerInput: { ...oldGeo.outer },
          },
          linkDoors,
          axis === 'height',
        ),
        autoAdjustedNote: `内${meta.label}/外${meta.label}均${innerHardLocked || outerHardLocked ? '已锁死' : '已定'} → 已自动将${otherUnc ? '待定' : ''}${otherLabel}板厚调为 ${nextOther} mm`,
        warning: null,
      };
    }
    if (innerHardLocked && outerHardLocked) {
      return {
        scheme,
        autoAdjustedNote: null,
        warning: `内${meta.label}与外${meta.label}均已锁死，板厚预算仅 ${lockedOuter - lockedInner} mm，无法设为 ${value} mm`,
      };
    }
  }

  if (innerHardLocked && outerHardLocked) {
    return {
      scheme,
      autoAdjustedNote: null,
      warning: `内${meta.label}、外${meta.label}及${otherLabel}板厚均已锁死，无法修改${sideLabel}板厚`,
    };
  }

  const useOuterAnchor = outerHardLocked
    ? true
    : innerHardLocked
      ? false
      : outerStable && !innerStable
        ? true
        : innerStable && !outerStable
          ? false
          : edit.fallbackAnchor === 'outer';

  const nextThickness = { ...scheme.box.thickness, [side]: value };
  const tx = nextThickness.front + nextThickness.rear;
  const ty = nextThickness.left + nextThickness.right;
  const tz = nextThickness.floor + nextThickness.roof;

  if (useOuterAnchor) {
    const nextOuter = { ...oldGeo.outer };
    const nextInner = {
      length: nextOuter.length - tx,
      width: nextOuter.width - ty,
      height: nextOuter.height - tz,
    };
    if (nextInner.length <= 0 || nextInner.width <= 0 || nextInner.height <= 0) {
      return {
        scheme: finalizeBoxEdit(scheme, { ...scheme.box, thickness: nextThickness }, linkDoors, axis === 'height'),
        autoAdjustedNote: null,
        warning: null,
      };
    }
    return {
      scheme: finalizeBoxEdit(
        scheme,
        { ...scheme.box, driveMode: 'outer', thickness: nextThickness, outerInput: nextOuter, innerInput: nextInner },
        linkDoors,
        axis === 'height',
      ),
      autoAdjustedNote: null,
      warning: null,
    };
  }

  const nextInner = { ...oldGeo.inner };
  return {
    scheme: finalizeBoxEdit(
      scheme,
      {
        ...scheme.box,
        driveMode: 'inner',
        thickness: nextThickness,
        innerInput: nextInner,
        outerInput: {
          length: nextInner.length + tx,
          width: nextInner.width + ty,
          height: nextInner.height + tz,
        },
      },
      linkDoors,
      axis === 'height',
    ),
    autoAdjustedNote: null,
    warning: null,
  };
}
