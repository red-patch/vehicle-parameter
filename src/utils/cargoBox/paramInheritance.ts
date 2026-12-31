// 货箱设计两层多方案参数共享与同步引擎（纯 TS，零 React / Three.js 依赖）
// 1）同项目母本 / 变体按模块继承（自动传播 + 锁死保护 + 门洞自适应 + 脱离）
// 2）跨项目 / 已有方案按模块或关键字段一键批量同步（含 diff 预览）

import { resolveBoxGeometry } from './boxModel';
import {
  adaptDoorsPreservingLocked,
  applyCertaintyAwareAxisEdit,
  isParamLocked,
} from './paramCertainty';
import { evaluateVolumeEstimate } from './volumeEstimate';
import type {
  AxisKey,
  CargoParamGroup,
  CargoScheme,
  DoorOpening,
  ParamCertaintyEntry,
  WallThicknesses,
} from './types';

export const CARGO_PARAM_GROUPS: Array<{
  key: CargoParamGroup;
  label: string;
  description: string;
}> = [
  { key: 'box', label: '箱体与板厚', description: '内外尺寸、六面板厚、货台高、分仓隔断' },
  { key: 'chassis', label: '底盘与红线', description: 'L 型底盘、标准外廓、车高/门框红线、结构高拆解' },
  { key: 'members', label: '内部构件', description: '管货槽、防撞条、加强筋等内部实体' },
  { key: 'doors', label: '门洞与门型', description: '门洞位置、尺寸、门框门槛、门型与分扇' },
  { key: 'env', label: '作业参照物', description: '托盘、叉车与作业空间障碍物' },
];

export const DEFAULT_VARIANT_INHERITED_GROUPS: CargoParamGroup[] = [
  'box',
  'chassis',
  'members',
  'env',
];

export type BatchSyncFieldKey =
  | 'box.floorHeightMm'
  | 'box.inner.length'
  | 'box.inner.width'
  | 'box.inner.height'
  | 'box.outer.length'
  | 'box.outer.width'
  | 'box.outer.height'
  | 'box.thickness.all'
  | 'volume.constraints'
  | 'volume.structure'
  | 'chassis.platform';

export interface BatchSyncFieldOption {
  key: BatchSyncFieldKey;
  label: string;
  group: CargoParamGroup;
  note: string;
}

export const BATCH_SYNC_FIELD_OPTIONS: BatchSyncFieldOption[] = [
  { key: 'box.floorHeightMm', label: '货台高', group: 'box', note: '地面至花纹地板上表面标高（mm）' },
  { key: 'box.inner.length', label: '内长', group: 'box', note: '沿用目标方案板厚与锁死规则' },
  { key: 'box.inner.width', label: '内宽', group: 'box', note: '沿用目标方案板厚与锁死规则' },
  { key: 'box.inner.height', label: '内高', group: 'box', note: '沿用目标方案板厚与锁死规则' },
  { key: 'box.outer.length', label: '外长', group: 'box', note: '沿用目标方案板厚与锁死规则' },
  { key: 'box.outer.width', label: '外宽', group: 'box', note: '沿用目标方案板厚与锁死规则' },
  { key: 'box.outer.height', label: '外高', group: 'box', note: '沿用目标方案板厚与锁死规则' },
  { key: 'box.thickness.all', label: '六面板厚', group: 'box', note: '前/后/左/右/底/顶六面板厚' },
  { key: 'volume.constraints', label: '法规与工程红线', group: 'chassis', note: '车高/外廓/门框/容积上下限' },
  { key: 'volume.structure', label: '结构高拆解参数', group: 'chassis', note: '地板料厚/顶横梁/瓦楞/门框上梁/门沿' },
  { key: 'chassis.platform', label: 'L 型底盘与标准外廓', group: 'chassis', note: '底盘几何、轴距与外廓包络' },
];

export interface SyncDiffItem {
  key: string;
  label: string;
  oldValue: string;
  newValue: string;
}

export interface SyncSkippedLockedItem {
  key: string;
  label: string;
  lockedValue: string;
  incomingValue: string;
}

export interface GroupSyncResult {
  scheme: CargoScheme;
  changedFields: SyncDiffItem[];
  skippedLockedFields: SyncSkippedLockedItem[];
}

export interface BatchSyncSelection {
  mode: 'groups' | 'fields';
  groups: CargoParamGroup[];
  fields: BatchSyncFieldKey[];
}

export interface BatchSyncPreviewRow {
  targetSchemeId: string;
  targetName: string;
  projectId: string;
  projectName: string;
  result: GroupSyncResult;
}

const THICKNESS_SIDES: Array<{ side: keyof WallThicknesses; label: string }> = [
  { side: 'front', label: '前板厚' },
  { side: 'rear', label: '后板厚' },
  { side: 'left', label: '左板厚' },
  { side: 'right', label: '右板厚' },
  { side: 'floor', label: '底板厚' },
  { side: 'roof', label: '顶板厚' },
];

const AXIS_SIDE_PAIRS: Array<{
  axis: AxisKey;
  dim: 'length' | 'width' | 'height';
  label: string;
  sideA: keyof WallThicknesses;
  sideB: keyof WallThicknesses;
}> = [
  { axis: 'x', dim: 'length', label: '长', sideA: 'front', sideB: 'rear' },
  { axis: 'y', dim: 'width', label: '宽', sideA: 'left', sideB: 'right' },
  { axis: 'z', dim: 'height', label: '高', sideA: 'floor', sideB: 'roof' },
];

export function isCertaintyKeyInGroup(key: string, group: CargoParamGroup): boolean {
  switch (group) {
    case 'box':
      return key.startsWith('box.');
    case 'chassis':
      return key.startsWith('chassis.') || key.startsWith('volume.');
    case 'members':
      return key.startsWith('member:');
    case 'doors':
      return key.startsWith('door:');
    case 'env':
      return key.startsWith('env:');
  }
}

export function getParamGroupLabel(group: CargoParamGroup): string {
  return CARGO_PARAM_GROUPS.find((g) => g.key === group)?.label ?? group;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys
    .filter((k) => rec[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableJson(rec[k])}`)
    .join(',')}}`;
}

function certaintySubset(
  map: Record<string, ParamCertaintyEntry> | undefined,
  group: CargoParamGroup,
): Record<string, ParamCertaintyEntry> {
  const out: Record<string, ParamCertaintyEntry> = {};
  if (!map) return out;
  for (const [k, v] of Object.entries(map)) {
    if (isCertaintyKeyInGroup(k, group)) out[k] = v;
  }
  return out;
}

/** 比较两版方案时忽略门扇预览开度 openRatio，避免演示开关门误触发继承编辑弹窗 */
function stripDoorOpenRatios(doors: DoorOpening[]): unknown {
  return doors.map((d) => ({
    ...d,
    leaves: d.leaves.map(({ openRatio: _ignored, ...rest }) => rest),
  }));
}

function groupSlice(scheme: CargoScheme, group: CargoParamGroup): unknown {
  const cert = certaintySubset(scheme.paramCertainty, group);
  switch (group) {
    case 'box':
      return { box: scheme.box, cert };
    case 'chassis':
      return {
        chassisPreview: scheme.chassisPreview,
        volumeBreakdown: scheme.volumeBreakdown ?? null,
        cert,
      };
    case 'members':
      return { members: scheme.members, cert };
    case 'doors':
      return { doors: stripDoorOpenRatios(scheme.doors), cert };
    case 'env':
      return { envObjects: scheme.envObjects, cert };
  }
}

export function detectChangedGroups(prev: CargoScheme, next: CargoScheme): CargoParamGroup[] {
  const groups: CargoParamGroup[] = ['box', 'chassis', 'members', 'doors', 'env'];
  const changed: CargoParamGroup[] = [];
  for (const g of groups) {
    if (stableJson(groupSlice(prev, g)) !== stableJson(groupSlice(next, g))) {
      changed.push(g);
    }
  }
  return changed;
}

function mergeGroupCertainty(
  source: CargoScheme,
  target: CargoScheme,
  group: CargoParamGroup,
  respectLocked: boolean,
): Record<string, ParamCertaintyEntry> | undefined {
  const nextMap: Record<string, ParamCertaintyEntry> = structuredClone(target.paramCertainty ?? {});
  // 清除目标组中非锁死的旧条目
  for (const key of Object.keys(nextMap)) {
    if (!isCertaintyKeyInGroup(key, group)) continue;
    if (respectLocked && nextMap[key]?.status === 'locked') continue;
    delete nextMap[key];
  }
  // 写入来源组条目（不覆盖目标锁死状态）
  for (const [key, entry] of Object.entries(source.paramCertainty ?? {})) {
    if (!isCertaintyKeyInGroup(key, group)) continue;
    if (respectLocked && nextMap[key]?.status === 'locked') continue;
    nextMap[key] = structuredClone(entry);
  }
  return Object.keys(nextMap).length > 0 ? nextMap : undefined;
}

function listLockedKeysInGroup(scheme: CargoScheme, group: CargoParamGroup): string[] {
  const map = scheme.paramCertainty;
  if (!map) return [];
  return Object.entries(map)
    .filter(([k, v]) => v?.status === 'locked' && isCertaintyKeyInGroup(k, group))
    .map(([k]) => k);
}

function fmtConstraintsSummary(c: NonNullable<CargoScheme['volumeBreakdown']>['constraints']): string {
  const parts: string[] = [];
  if (c.maxVehicleHeightMm !== null) parts.push(`车高≤${c.maxVehicleHeightMm}`);
  if (c.maxOuterWidthMm !== null) parts.push(`宽≤${c.maxOuterWidthMm}`);
  if (c.maxOuterLengthMm !== null) parts.push(`长≤${c.maxOuterLengthMm}`);
  if (c.minDoorClearHeightMm !== null) parts.push(`门≥${c.minDoorClearHeightMm}`);
  if (c.minPlatformHeightMm !== null) parts.push(`货台≥${c.minPlatformHeightMm}`);
  if (c.minInnerHeightMm !== null) parts.push(`内高≥${c.minInnerHeightMm}`);
  if (c.minVolumeM3 !== null) parts.push(`容积≥${c.minVolumeM3}`);
  if (c.maxVolumeM3 !== null) parts.push(`容积≤${c.maxVolumeM3}`);
  return parts.length > 0 ? parts.join(' · ') : '无红线';
}

function fmtStructureSummary(vb: NonNullable<CargoScheme['volumeBreakdown']>): string {
  return `料厚${vb.floorSheetMm}/顶梁${vb.roofBeamMm}/瓦楞${vb.roofCorrugationMm}/上梁${vb.doorFrameHeaderMm}/门沿${vb.doorSillMm}`;
}

function applyBoxGroupSync(
  source: CargoScheme,
  next: CargoScheme,
  origTarget: CargoScheme,
  respectLocked: boolean,
  adaptDoorsOnBoxChange: boolean,
  syncCertainty: boolean,
  changedFields: SyncDiffItem[],
  skippedLockedFields: SyncSkippedLockedItem[],
  doorsAlsoSynced: boolean,
): void {
  const oldGeo = resolveBoxGeometry(origTarget.box);
  const srcBox = source.box;
  const tgtBox = structuredClone(origTarget.box);

  // 逐面板厚
  const nextThick = { ...tgtBox.thickness };
  for (const { side, label } of THICKNESS_SIDES) {
    const key = `box.thickness.${side}`;
    const srcVal = srcBox.thickness[side];
    const tgtVal = tgtBox.thickness[side];
    if (respectLocked && isParamLocked(origTarget, key)) {
      if (Math.round(srcVal) !== Math.round(tgtVal)) {
        skippedLockedFields.push({
          key,
          label,
          lockedValue: `${Math.round(tgtVal)} mm`,
          incomingValue: `${Math.round(srcVal)} mm`,
        });
      }
      continue;
    }
    nextThick[side] = srcVal;
    if (Math.round(srcVal) !== Math.round(tgtVal)) {
      changedFields.push({
        key,
        label,
        oldValue: `${Math.round(tgtVal)} mm`,
        newValue: `${Math.round(srcVal)} mm`,
      });
    }
  }
  tgtBox.thickness = nextThick;

  // 货台高
  if (respectLocked && isParamLocked(origTarget, 'box.floorHeightMm')) {
    if (Math.round(srcBox.floorHeightMm) !== Math.round(tgtBox.floorHeightMm)) {
      skippedLockedFields.push({
        key: 'box.floorHeightMm',
        label: '货台高',
        lockedValue: `${Math.round(tgtBox.floorHeightMm)} mm`,
        incomingValue: `${Math.round(srcBox.floorHeightMm)} mm`,
      });
    }
  } else {
    if (Math.round(srcBox.floorHeightMm) !== Math.round(tgtBox.floorHeightMm)) {
      changedFields.push({
        key: 'box.floorHeightMm',
        label: '货台高',
        oldValue: `${Math.round(tgtBox.floorHeightMm)} mm`,
        newValue: `${Math.round(srcBox.floorHeightMm)} mm`,
      });
    }
    tgtBox.floorHeightMm = srcBox.floorHeightMm;
  }

  // 驱动模式与实测/基准字段
  const hasLockedDim = AXIS_SIDE_PAIRS.some(
    (p) =>
      respectLocked &&
      (isParamLocked(origTarget, `box.inner.${p.dim}`) ||
        isParamLocked(origTarget, `box.outer.${p.dim}`)),
  );
  if (!hasLockedDim) {
    tgtBox.driveMode = srcBox.driveMode;
    tgtBox.modelingBasis = structuredClone(srcBox.modelingBasis);
    tgtBox.measuredInner = structuredClone(srcBox.measuredInner);
    tgtBox.measuredOuter = structuredClone(srcBox.measuredOuter);
  }

  // 内外三轴尺寸（若目标存在锁死端则保留锁死值，并按板厚保持另一端自洽）
  const nextInner = { ...tgtBox.innerInput };
  const nextOuter = { ...tgtBox.outerInput };
  for (const pair of AXIS_SIDE_PAIRS) {
    const innerKey = `box.inner.${pair.dim}`;
    const outerKey = `box.outer.${pair.dim}`;
    const thickSum = nextThick[pair.sideA] + nextThick[pair.sideB];
    const lockInner = respectLocked && isParamLocked(origTarget, innerKey);
    const lockOuter = respectLocked && isParamLocked(origTarget, outerKey);
    const srcInner = srcBox.innerInput[pair.dim];
    const srcOuter = srcBox.outerInput[pair.dim];
    const tgtInner = tgtBox.innerInput[pair.dim];
    const tgtOuter = tgtBox.outerInput[pair.dim];

    if (lockInner) {
      if (Math.round(srcInner) !== Math.round(tgtInner)) {
        skippedLockedFields.push({
          key: innerKey,
          label: `内${pair.label}`,
          lockedValue: `${Math.round(tgtInner)} mm`,
          incomingValue: `${Math.round(srcInner)} mm`,
        });
      }
      nextInner[pair.dim] = tgtInner;
      nextOuter[pair.dim] = lockOuter ? tgtOuter : tgtInner + thickSum;
    } else if (lockOuter) {
      if (Math.round(srcOuter) !== Math.round(tgtOuter)) {
        skippedLockedFields.push({
          key: outerKey,
          label: `外${pair.label}`,
          lockedValue: `${Math.round(tgtOuter)} mm`,
          incomingValue: `${Math.round(srcOuter)} mm`,
        });
      }
      nextOuter[pair.dim] = tgtOuter;
      nextInner[pair.dim] = Math.max(200, tgtOuter - thickSum);
    } else {
      nextInner[pair.dim] = srcInner;
      nextOuter[pair.dim] = srcOuter;
      if (srcBox.driveMode === 'inner') {
        nextOuter[pair.dim] = srcInner + thickSum;
      } else if (srcBox.driveMode === 'outer') {
        nextInner[pair.dim] = Math.max(200, srcOuter - thickSum);
      }
      if (Math.round(nextInner[pair.dim]) !== Math.round(tgtInner)) {
        changedFields.push({
          key: innerKey,
          label: `内${pair.label}`,
          oldValue: `${Math.round(tgtInner)} mm`,
          newValue: `${Math.round(nextInner[pair.dim])} mm`,
        });
      }
      if (Math.round(nextOuter[pair.dim]) !== Math.round(tgtOuter)) {
        changedFields.push({
          key: outerKey,
          label: `外${pair.label}`,
          oldValue: `${Math.round(tgtOuter)} mm`,
          newValue: `${Math.round(nextOuter[pair.dim])} mm`,
        });
      }
    }
  }
  tgtBox.innerInput = nextInner;
  tgtBox.outerInput = nextOuter;

  // 分仓隔断
  if (stableJson(srcBox.compartments ?? []) !== stableJson(tgtBox.compartments ?? [])) {
    tgtBox.compartments = srcBox.compartments ? structuredClone(srcBox.compartments) : undefined;
    changedFields.push({
      key: 'box.compartments',
      label: '分仓隔断',
      oldValue: `${origTarget.box.compartments?.length ?? 0} 段`,
      newValue: `${srcBox.compartments?.length ?? 0} 段`,
    });
  }

  next.box = tgtBox;

  // 若目标存在 volumeBreakdown 且货台高变化，保持口径一致
  if (
    next.volumeBreakdown &&
    Math.round(next.volumeBreakdown.platformHeightMm) !== Math.round(next.box.floorHeightMm)
  ) {
    next.volumeBreakdown = {
      ...next.volumeBreakdown,
      platformHeightMm: Math.round(next.box.floorHeightMm),
    };
  }

  if (syncCertainty) {
    next.paramCertainty = mergeGroupCertainty(source, next, 'box', respectLocked);
  }

  // 箱体几何发生变化且不同步门洞时，自动按锁死保护适配门洞
  const newGeo = resolveBoxGeometry(next.box);
  const geoChanged =
    Math.round(oldGeo.inner.length) !== Math.round(newGeo.inner.length) ||
    Math.round(oldGeo.inner.width) !== Math.round(newGeo.inner.width) ||
    Math.round(oldGeo.inner.height) !== Math.round(newGeo.inner.height) ||
    Math.round(oldGeo.outer.length) !== Math.round(newGeo.outer.length) ||
    Math.round(oldGeo.outer.width) !== Math.round(newGeo.outer.width) ||
    Math.round(oldGeo.outer.height) !== Math.round(newGeo.outer.height);

  if (geoChanged && !doorsAlsoSynced && adaptDoorsOnBoxChange) {
    next.doors = adaptDoorsPreservingLocked(next, oldGeo, newGeo);
  }
}

function applyChassisGroupSync(
  source: CargoScheme,
  next: CargoScheme,
  origTarget: CargoScheme,
  respectLocked: boolean,
  syncCertainty: boolean,
  boxAlsoSynced: boolean,
  changedFields: SyncDiffItem[],
  skippedLockedFields: SyncSkippedLockedItem[],
): void {
  const lockedKeys = respectLocked ? listLockedKeysInGroup(origTarget, 'chassis') : [];
  const nextChassis = structuredClone(source.chassisPreview);
  const origChassis = origTarget.chassisPreview;

  const chassisNumKeys: Array<{
    key: keyof typeof nextChassis.chassis;
    certKey: string;
    label: string;
  }> = [
    { key: 'frontModuleLengthMm', certKey: 'chassis.frontModuleLengthMm', label: '车头长度' },
    { key: 'cargoGapMm', certKey: 'chassis.cargoGapMm', label: '前悬间隙' },
    { key: 'platformHeightMm', certKey: 'chassis.platformHeightMm', label: '承载平台高' },
    { key: 'platformLengthMm', certKey: 'chassis.platformLengthMm', label: '底盘平台长' },
    { key: 'wheelbaseMm', certKey: 'chassis.wheelbaseMm', label: '轴距' },
  ];

  for (const item of chassisNumKeys) {
    if (lockedKeys.includes(item.certKey)) {
      const lv = origChassis.chassis[item.key];
      const iv = source.chassisPreview.chassis[item.key];
      if (lv !== iv) {
        skippedLockedFields.push({
          key: item.certKey,
          label: item.label,
          lockedValue: `${lv} mm`,
          incomingValue: `${iv} mm`,
        });
      }
      (nextChassis.chassis[item.key] as unknown) = lv;
    }
  }

  const envKeys: Array<{
    key: 'lengthMm' | 'widthMm' | 'heightMm';
    certKey: string;
    label: string;
  }> = [
    { key: 'lengthMm', certKey: 'chassis.standardEnvelope.lengthMm', label: '标准外廓长' },
    { key: 'widthMm', certKey: 'chassis.standardEnvelope.widthMm', label: '标准外廓宽' },
    { key: 'heightMm', certKey: 'chassis.standardEnvelope.heightMm', label: '标准外廓高' },
  ];
  for (const item of envKeys) {
    if (lockedKeys.includes(item.certKey)) {
      const lv = origChassis.standardEnvelope[item.key];
      const iv = source.chassisPreview.standardEnvelope[item.key];
      if (lv !== iv) {
        skippedLockedFields.push({
          key: item.certKey,
          label: item.label,
          lockedValue: lv === null ? '无' : `${lv} mm`,
          incomingValue: iv === null ? '无' : `${iv} mm`,
        });
      }
      nextChassis.standardEnvelope[item.key] = lv;
    }
  }

  if (stableJson(origChassis) !== stableJson(nextChassis)) {
    changedFields.push({
      key: 'chassis.platform',
      label: 'L 型底盘与标准外廓',
      oldValue: `轴距 ${origChassis.chassis.wheelbaseMm} / 平台 ${origChassis.chassis.platformLengthMm}`,
      newValue: `轴距 ${nextChassis.chassis.wheelbaseMm} / 平台 ${nextChassis.chassis.platformLengthMm}`,
    });
    next.chassisPreview = nextChassis;
  }

  // 容积结构拆解与红线
  const srcVb = source.volumeBreakdown
    ? structuredClone(source.volumeBreakdown)
    : undefined;
  if (srcVb) {
    const origVb = origTarget.volumeBreakdown;
    const nextVb = structuredClone(srcVb);
    if (!boxAlsoSynced) {
      // 未同步箱体时保留目标自身货台高
      nextVb.platformHeightMm = origVb?.platformHeightMm ?? Math.round(next.box.floorHeightMm);
    }
    if (origVb) {
      const vbLockChecks: Array<{
        key: keyof Pick<
          typeof nextVb,
          'floorSheetMm' | 'roofBeamMm' | 'roofCorrugationMm' | 'doorFrameHeaderMm' | 'doorSillMm'
        >;
        certKey: string;
        label: string;
      }> = [
        { key: 'floorSheetMm', certKey: 'box.thickness.floor', label: '地板料厚' },
        { key: 'roofBeamMm', certKey: 'volume.roofBeamMm', label: '顶横梁高' },
        { key: 'roofCorrugationMm', certKey: 'volume.roofCorrugationMm', label: '瓦楞高' },
        { key: 'doorFrameHeaderMm', certKey: 'volume.doorFrameHeaderMm', label: '门框上梁' },
        { key: 'doorSillMm', certKey: 'volume.doorSillMm', label: '门沿高度' },
      ];
      for (const item of vbLockChecks) {
        if (lockedKeys.includes(item.certKey) || (respectLocked && item.certKey === 'box.thickness.floor' && isParamLocked(origTarget, item.certKey))) {
          const lv = origVb[item.key];
          const iv = srcVb[item.key];
          if (lv !== iv) {
            skippedLockedFields.push({
              key: item.certKey,
              label: item.label,
              lockedValue: `${lv} mm`,
              incomingValue: `${iv} mm`,
            });
          }
          nextVb[item.key] = lv;
        }
      }
    }
    if (stableJson(origVb ?? null) !== stableJson(nextVb)) {
      changedFields.push({
        key: 'volume.breakdown',
        label: '红线与结构高拆解',
        oldValue: origVb ? fmtStructureSummary(origVb) : '默认推导',
        newValue: fmtStructureSummary(nextVb),
      });
    }
    next.volumeBreakdown = nextVb;
  }

  if (syncCertainty) {
    next.paramCertainty = mergeGroupCertainty(source, next, 'chassis', respectLocked);
  }
}

export function applyGroupSync(
  source: CargoScheme,
  target: CargoScheme,
  groups: CargoParamGroup[],
  options?: {
    respectLocked?: boolean;
    adaptDoorsOnBoxChange?: boolean;
    syncCertainty?: boolean;
  },
): GroupSyncResult {
  const respectLocked = options?.respectLocked ?? true;
  const adaptDoorsOnBoxChange = options?.adaptDoorsOnBoxChange ?? true;
  const syncCertainty = options?.syncCertainty ?? true;
  const groupSet = new Set(groups);

  const next: CargoScheme = structuredClone(target);
  const changedFields: SyncDiffItem[] = [];
  const skippedLockedFields: SyncSkippedLockedItem[] = [];

  const doorsAlsoSynced = groupSet.has('doors');
  const boxAlsoSynced = groupSet.has('box');

  if (groupSet.has('box')) {
    applyBoxGroupSync(
      source,
      next,
      target,
      respectLocked,
      adaptDoorsOnBoxChange,
      syncCertainty,
      changedFields,
      skippedLockedFields,
      doorsAlsoSynced,
    );
  }

  if (groupSet.has('chassis')) {
    applyChassisGroupSync(
      source,
      next,
      target,
      respectLocked,
      syncCertainty,
      boxAlsoSynced,
      changedFields,
      skippedLockedFields,
    );
  }

  if (groupSet.has('members')) {
    const lockedKeys = respectLocked ? listLockedKeysInGroup(target, 'members') : [];
    const dataChanged = stableJson(source.members) !== stableJson(target.members);
    if (lockedKeys.length > 0 && dataChanged) {
      skippedLockedFields.push({
        key: 'members',
        label: '内部构件',
        lockedValue: `含 ${lockedKeys.length} 项锁死`,
        incomingValue: `${source.members.length} 个构件`,
      });
    } else {
      if (dataChanged) {
        changedFields.push({
          key: 'members',
          label: '内部构件',
          oldValue: `${target.members.length} 个`,
          newValue: `${source.members.length} 个`,
        });
      }
      next.members = structuredClone(source.members);
      if (syncCertainty) {
        next.paramCertainty = mergeGroupCertainty(source, next, 'members', respectLocked);
      }
    }
  }

  if (groupSet.has('doors')) {
    const lockedKeys = respectLocked ? listLockedKeysInGroup(target, 'doors') : [];
    const dataChanged =
      stableJson(stripDoorOpenRatios(source.doors)) !==
      stableJson(stripDoorOpenRatios(target.doors));
    if (lockedKeys.length > 0 && dataChanged) {
      skippedLockedFields.push({
        key: 'doors',
        label: '门洞与门型',
        lockedValue: `含 ${lockedKeys.length} 项锁死`,
        incomingValue: `${source.doors.length} 个门洞`,
      });
    } else {
      if (dataChanged) {
        changedFields.push({
          key: 'doors',
          label: '门洞与门型',
          oldValue: `${target.doors.length} 个`,
          newValue: `${source.doors.length} 个`,
        });
      }
      next.doors = structuredClone(source.doors);
      if (syncCertainty) {
        next.paramCertainty = mergeGroupCertainty(source, next, 'doors', respectLocked);
      }
    }
  }

  if (groupSet.has('env')) {
    const lockedKeys = respectLocked ? listLockedKeysInGroup(target, 'env') : [];
    const dataChanged = stableJson(source.envObjects) !== stableJson(target.envObjects);
    if (lockedKeys.length > 0 && dataChanged) {
      skippedLockedFields.push({
        key: 'env',
        label: '作业参照物',
        lockedValue: `含 ${lockedKeys.length} 项锁死`,
        incomingValue: `${source.envObjects.length} 个参照物`,
      });
    } else {
      if (dataChanged) {
        changedFields.push({
          key: 'env',
          label: '作业参照物',
          oldValue: `${target.envObjects.length} 个`,
          newValue: `${source.envObjects.length} 个`,
        });
      }
      next.envObjects = structuredClone(source.envObjects);
      if (syncCertainty) {
        next.paramCertainty = mergeGroupCertainty(source, next, 'env', respectLocked);
      }
    }
  }

  return { scheme: next, changedFields, skippedLockedFields };
}

export function applyFieldSync(
  source: CargoScheme,
  target: CargoScheme,
  fields: BatchSyncFieldKey[],
  options?: {
    respectLocked?: boolean;
    adaptDoorsOnBoxChange?: boolean;
  },
): GroupSyncResult {
  const respectLocked = options?.respectLocked ?? true;
  const adaptDoorsOnBoxChange = options?.adaptDoorsOnBoxChange ?? true;
  let next: CargoScheme = structuredClone(target);
  const changedFields: SyncDiffItem[] = [];
  const skippedLockedFields: SyncSkippedLockedItem[] = [];
  const srcGeo = resolveBoxGeometry(source.box);
  const origGeo = resolveBoxGeometry(target.box);

  for (const field of fields) {
    if (field === 'box.floorHeightMm') {
      const oldVal = Math.round(next.box.floorHeightMm);
      const newVal = Math.round(source.box.floorHeightMm);
      if (respectLocked && isParamLocked(target, 'box.floorHeightMm')) {
        if (oldVal !== newVal) {
          skippedLockedFields.push({
            key: field,
            label: '货台高',
            lockedValue: `${oldVal} mm`,
            incomingValue: `${newVal} mm`,
          });
        }
        continue;
      }
      if (oldVal !== newVal) {
        next.box = { ...next.box, floorHeightMm: newVal };
        if (next.volumeBreakdown) {
          next.volumeBreakdown = { ...next.volumeBreakdown, platformHeightMm: newVal };
        }
        next.chassisPreview = {
          ...next.chassisPreview,
          chassis: {
            ...next.chassisPreview.chassis,
            platformHeightMm: Math.max(0, newVal - next.box.thickness.floor),
          },
        };
        changedFields.push({
          key: field,
          label: '货台高',
          oldValue: `${oldVal} mm`,
          newValue: `${newVal} mm`,
        });
      }
      continue;
    }

    if (field.startsWith('box.inner.') || field.startsWith('box.outer.')) {
      const isInner = field.startsWith('box.inner.');
      const dim = field.split('.')[2] as 'length' | 'width' | 'height';
      const dimLabel = dim === 'length' ? '长' : dim === 'width' ? '宽' : '高';
      const fieldLabel = `${isInner ? '内' : '外'}${dimLabel}`;
      const curGeo = resolveBoxGeometry(next.box);
      const oldVal = Math.round(isInner ? curGeo.inner[dim] : curGeo.outer[dim]);
      const newVal = Math.round(isInner ? srcGeo.inner[dim] : srcGeo.outer[dim]);
      if (oldVal === newVal) continue;

      if (respectLocked && isParamLocked(target, field)) {
        skippedLockedFields.push({
          key: field,
          label: fieldLabel,
          lockedValue: `${oldVal} mm`,
          incomingValue: `${newVal} mm`,
        });
        continue;
      }

      const editRes = applyCertaintyAwareAxisEdit(next, {
        kind: isInner ? 'inner' : 'outer',
        axis: dim,
        value: newVal,
        linkDoors: adaptDoorsOnBoxChange,
      });
      if (editRes.warning && stableJson(editRes.scheme.box) === stableJson(next.box)) {
        skippedLockedFields.push({
          key: field,
          label: fieldLabel,
          lockedValue: `${oldVal} mm`,
          incomingValue: `${newVal} mm`,
        });
        continue;
      }
      next = editRes.scheme;
      const afterGeo = resolveBoxGeometry(next.box);
      const actualNew = Math.round(isInner ? afterGeo.inner[dim] : afterGeo.outer[dim]);
      if (actualNew !== oldVal) {
        changedFields.push({
          key: field,
          label: fieldLabel,
          oldValue: `${oldVal} mm`,
          newValue: `${actualNew} mm`,
        });
      }
      continue;
    }

    if (field === 'box.thickness.all') {
      const oldThick = { ...next.box.thickness };
      const nextThick = { ...next.box.thickness };
      let anySideChanged = false;
      for (const { side, label } of THICKNESS_SIDES) {
        const key = `box.thickness.${side}`;
        const ov = Math.round(oldThick[side]);
        const nv = Math.round(source.box.thickness[side]);
        if (ov === nv) continue;
        if (respectLocked && isParamLocked(target, key)) {
          skippedLockedFields.push({
            key,
            label,
            lockedValue: `${ov} mm`,
            incomingValue: `${nv} mm`,
          });
          continue;
        }
        nextThick[side] = nv;
        anySideChanged = true;
      }
      if (anySideChanged) {
        const nextBox = { ...next.box, thickness: nextThick };
        for (const pair of AXIS_SIDE_PAIRS) {
          const sum = nextThick[pair.sideA] + nextThick[pair.sideB];
          if (nextBox.driveMode === 'inner') {
            nextBox.outerInput = { ...nextBox.outerInput, [pair.dim]: nextBox.innerInput[pair.dim] + sum };
          } else if (nextBox.driveMode === 'outer') {
            nextBox.innerInput = {
              ...nextBox.innerInput,
              [pair.dim]: Math.max(200, nextBox.outerInput[pair.dim] - sum),
            };
          }
        }
        next.box = nextBox;
        if (adaptDoorsOnBoxChange) {
          const newGeo = resolveBoxGeometry(next.box);
          next.doors = adaptDoorsPreservingLocked(next, origGeo, newGeo);
        }
        const fmtT = (t: WallThicknesses) => `${t.front}/${t.rear}/${t.left}/${t.right}/${t.floor}/${t.roof}`;
        changedFields.push({
          key: field,
          label: '六面板厚',
          oldValue: fmtT(oldThick),
          newValue: fmtT(nextThick),
        });
      }
      continue;
    }

    if (field === 'volume.constraints') {
      const srcEst = evaluateVolumeEstimate(source);
      const tgtEst = evaluateVolumeEstimate(next);
      const oldText = fmtConstraintsSummary(tgtEst.breakdown.constraints);
      const newText = fmtConstraintsSummary(srcEst.breakdown.constraints);
      if (oldText !== newText) {
        next.volumeBreakdown = {
          ...structuredClone(tgtEst.breakdown),
          constraints: structuredClone(srcEst.breakdown.constraints),
        };
        changedFields.push({
          key: field,
          label: '法规与工程红线',
          oldValue: oldText,
          newValue: newText,
        });
      }
      continue;
    }

    if (field === 'volume.structure') {
      const srcEst = evaluateVolumeEstimate(source);
      const tgtEst = evaluateVolumeEstimate(next);
      const nextVb = structuredClone(tgtEst.breakdown);
      const structKeys: Array<{
        key: keyof Pick<
          typeof nextVb,
          'floorSheetMm' | 'roofBeamMm' | 'roofCorrugationMm' | 'doorFrameHeaderMm' | 'doorSillMm'
        >;
        certKey: string;
        label: string;
      }> = [
        { key: 'floorSheetMm', certKey: 'box.thickness.floor', label: '地板料厚' },
        { key: 'roofBeamMm', certKey: 'volume.roofBeamMm', label: '顶横梁高' },
        { key: 'roofCorrugationMm', certKey: 'volume.roofCorrugationMm', label: '瓦楞高' },
        { key: 'doorFrameHeaderMm', certKey: 'volume.doorFrameHeaderMm', label: '门框上梁' },
        { key: 'doorSillMm', certKey: 'volume.doorSillMm', label: '门沿高度' },
      ];
      let changed = false;
      for (const item of structKeys) {
        const ov = nextVb[item.key];
        const nv = srcEst.breakdown[item.key];
        if (ov === nv) continue;
        if (respectLocked && isParamLocked(target, item.certKey)) {
          skippedLockedFields.push({
            key: item.certKey,
            label: item.label,
            lockedValue: `${ov} mm`,
            incomingValue: `${nv} mm`,
          });
          continue;
        }
        nextVb[item.key] = nv;
        changed = true;
      }
      if (nextVb.doorFrameOverlapMode !== srcEst.breakdown.doorFrameOverlapMode) {
        nextVb.doorFrameOverlapMode = srcEst.breakdown.doorFrameOverlapMode;
        changed = true;
      }
      if (changed) {
        next.volumeBreakdown = nextVb;
        changedFields.push({
          key: field,
          label: '结构高拆解参数',
          oldValue: fmtStructureSummary(tgtEst.breakdown),
          newValue: fmtStructureSummary(nextVb),
        });
      }
      continue;
    }

    if (field === 'chassis.platform') {
      const dummy: CargoScheme = structuredClone(next);
      const dummyChanged: SyncDiffItem[] = [];
      const dummySkipped: SyncSkippedLockedItem[] = [];
      applyChassisGroupSync(
        source,
        dummy,
        next,
        respectLocked,
        false,
        false,
        dummyChanged,
        dummySkipped,
      );
      const cChanged = dummyChanged.filter((c) => c.key === 'chassis.platform');
      if (cChanged.length > 0) {
        next.chassisPreview = dummy.chassisPreview;
        changedFields.push(...cChanged);
      }
      skippedLockedFields.push(...dummySkipped.filter((s) => s.key.startsWith('chassis.')));
    }
  }

  return { scheme: next, changedFields, skippedLockedFields };
}

export function deriveVariantScheme(
  baseScheme: CargoScheme,
  options: {
    name: string;
    inheritedGroups?: CargoParamGroup[];
    id?: string;
    rootBaseId?: string;
  },
): CargoScheme {
  const now = new Date().toISOString();
  const newId = options.id ?? `scheme-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const rawBaseId = options.rootBaseId ?? baseScheme.inheritance?.baseSchemeId ?? baseScheme.id;
  const resolvedBaseId = rawBaseId === newId ? baseScheme.id : rawBaseId;
  const inheritedGroups = [
    ...new Set(options.inheritedGroups ?? DEFAULT_VARIANT_INHERITED_GROUPS),
  ];

  return {
    ...structuredClone(baseScheme),
    id: newId,
    name: options.name.trim() || `${baseScheme.name} 变体`,
    sourceNote: `派生变体（母本：${baseScheme.name}）`,
    createdAt: now,
    updatedAt: now,
    versions: [],
    inheritance:
      inheritedGroups.length > 0 && resolvedBaseId !== newId
        ? {
            baseSchemeId: resolvedBaseId,
            inheritedGroups,
          }
        : undefined,
  };
}

export function propagateFromBase(
  allSchemes: CargoScheme[],
  updatedBase: CargoScheme,
  changedGroups: CargoParamGroup[],
): {
  nextSchemes: CargoScheme[];
  updatedSchemes: CargoScheme[];
  syncedSchemeNames: string[];
  skippedLockCount: number;
} {
  if (changedGroups.length === 0) {
    return {
      nextSchemes: allSchemes,
      updatedSchemes: [],
      syncedSchemeNames: [],
      skippedLockCount: 0,
    };
  }
  const now = new Date().toISOString();
  const updatedSchemes: CargoScheme[] = [];
  const syncedSchemeNames: string[] = [];
  let skippedLockCount = 0;

  const nextSchemes = allSchemes.map((s) => {
    if (s.id === updatedBase.id) return s;
    const link = s.inheritance;
    if (!link || link.baseSchemeId !== updatedBase.id) return s;
    const overlap = changedGroups.filter((g) => link.inheritedGroups.includes(g));
    if (overlap.length === 0) return s;

    const res = applyGroupSync(updatedBase, s, overlap, {
      respectLocked: true,
      adaptDoorsOnBoxChange: true,
      syncCertainty: true,
    });
    skippedLockCount += res.skippedLockedFields.length;
    if (res.changedFields.length === 0) return s;

    const synced: CargoScheme = {
      ...res.scheme,
      updatedAt: now,
    };
    updatedSchemes.push(synced);
    syncedSchemeNames.push(synced.name);
    return synced;
  });

  return { nextSchemes, updatedSchemes, syncedSchemeNames, skippedLockCount };
}

export function detachInheritance(
  scheme: CargoScheme,
  groupsToDetach?: CargoParamGroup[],
): CargoScheme {
  if (!scheme.inheritance) return scheme;
  if (!groupsToDetach || groupsToDetach.length === 0) {
    const next = { ...scheme };
    delete next.inheritance;
    return next;
  }
  const detachSet = new Set(groupsToDetach);
  const remaining = scheme.inheritance.inheritedGroups.filter((g) => !detachSet.has(g));
  if (remaining.length === 0) {
    const next = { ...scheme };
    delete next.inheritance;
    return next;
  }
  return {
    ...scheme,
    inheritance: {
      ...scheme.inheritance,
      inheritedGroups: remaining,
    },
  };
}

export function cleanupChildrenOnBaseDelete(
  allSchemes: CargoScheme[],
  deletedBaseId: string,
): {
  nextSchemes: CargoScheme[];
  detachedSchemes: CargoScheme[];
} {
  const now = new Date().toISOString();
  const detachedSchemes: CargoScheme[] = [];
  const nextSchemes = allSchemes.map((s) => {
    if (s.inheritance?.baseSchemeId !== deletedBaseId) return s;
    const detached: CargoScheme = {
      ...detachInheritance(s),
      updatedAt: now,
    };
    detachedSchemes.push(detached);
    return detached;
  });
  return { nextSchemes, detachedSchemes };
}

export function previewBatchSync(
  source: CargoScheme,
  targets: CargoScheme[],
  projectsById: Record<string, string>,
  selection: BatchSyncSelection,
  options?: { respectLocked?: boolean },
): BatchSyncPreviewRow[] {
  const respectLocked = options?.respectLocked ?? true;
  return targets
    .filter((t) => t.id !== source.id)
    .map((target) => {
      const result =
        selection.mode === 'groups'
          ? applyGroupSync(source, target, selection.groups, {
              respectLocked,
              adaptDoorsOnBoxChange: true,
              syncCertainty: true,
            })
          : applyFieldSync(source, target, selection.fields, {
              respectLocked,
              adaptDoorsOnBoxChange: true,
            });
      return {
        targetSchemeId: target.id,
        targetName: target.name,
        projectId: target.projectId,
        projectName: projectsById[target.projectId] ?? '未分组项目',
        result,
      };
    });
}
