// 目标容积反求引擎（Goal Seek，纯 TS，零 React / Three.js 依赖）
// 支持「主通道最小容积（含管货槽扣减）/ 实际几何容积 / 理论毛容积」三种口径，
// 自由指定 1 个或多个未锁死参数（管货槽厚度 / 六面板厚 / 内尺寸），白盒反推精确调整值与灵敏度。

import { resolveBoxGeometry } from './boxModel';
import { computeMeasurementReport } from './measurements';
import {
  adaptDoorsPreservingLocked,
  applyCertaintyAwareAxisEdit,
  isParamLocked,
  listLockedParams,
} from './paramCertainty';
import {
  applyVolumeBreakdownToScheme,
  evaluateVolumeEstimate,
} from './volumeEstimate';
import type { CargoScheme } from './types';

export type GoalSeekMetric = 'min_channel' | 'geometric' | 'nominal';
export type GoalSeekVarKind = 'member_depth' | 'wall_thickness' | 'inner_axis';

export interface GoalSeekVariable {
  id: string;
  kind: GoalSeekVarKind;
  label: string;
  categoryLabel: string;
  currentMm: number;
  minMm: number;
  maxMm: number;
  locked: boolean;
  lockReason?: string;
  /** 增大 10 mm 对当前所选口径容积的影响（m³，可为负如管货槽加厚/板厚加厚） */
  deltaM3Per10Mm: number;
  memberId?: string;
  axis?: 'length' | 'width' | 'height';
}

export interface GoalSeekVarSolution {
  id: string;
  label: string;
  currentMm: number;
  suggestedMm: number;
  deltaMm: number;
  deltaM3Per10Mm: number;
}

export interface GoalSeekResult {
  status: 'already_met' | 'solved' | 'unreachable' | 'no_effect' | 'invalid';
  metric: GoalSeekMetric;
  targetVolumeM3: number;
  currentVolumeM3: number;
  achievedVolumeM3: number;
  gapM3: number;
  summary: string;
  detail: string;
  adjustments: GoalSeekVarSolution[];
  blockers: string[];
  solvedScheme: CargoScheme | null;
}

export const GOAL_SEEK_METRIC_LABELS: Record<GoalSeekMetric, string> = {
  min_channel: '主通道最小容积',
  geometric: '实际几何容积',
  nominal: '理论毛容积',
};

function roundMm(val: number): number {
  return Math.round(val);
}

export function evaluateGoalSeekMetric(
  scheme: CargoScheme,
  metric: GoalSeekMetric,
): { volumeM3: number; formulaText: string } {
  const geo = resolveBoxGeometry(scheme.box);
  if (metric === 'nominal') {
    const v = (geo.inner.length * geo.inner.width * geo.inner.height) / 1e9;
    return {
      volumeM3: v,
      formulaText: `${(geo.inner.length / 1000).toFixed(2)}×${(geo.inner.width / 1000).toFixed(2)}×${(geo.inner.height / 1000).toFixed(2)}`,
    };
  }
  const report = computeMeasurementReport(scheme, geo);
  const key = metric === 'min_channel' ? 'min' : 'geometric';
  const row = report.rows.find((r) => r.key === key);
  return {
    volumeM3: row?.volumeM3 ?? (geo.inner.length * geo.inner.width * geo.inner.height) / 1e9,
    formulaText: row?.formulaText ?? '',
  };
}

/** 将单个反求变量设置为指定 mm 值（保持外廓/锁死约束一致） */
export function applyGoalSeekVariable(
  scheme: CargoScheme,
  variable: Pick<GoalSeekVariable, 'kind' | 'memberId' | 'axis' | 'minMm' | 'maxMm'>,
  rawValueMm: number,
): CargoScheme {
  const v = roundMm(Math.max(variable.minMm, Math.min(variable.maxMm, rawValueMm)));

  if (variable.kind === 'member_depth' && variable.memberId) {
    return {
      ...scheme,
      members: scheme.members.map((m) => {
        if (m.id !== variable.memberId) return m;
        if (m.side === 'free') {
          return { ...m, depthMm: v, yEndMm: m.yStartMm + v };
        }
        return { ...m, depthMm: v };
      }),
    };
  }

  if (variable.kind === 'inner_axis' && variable.axis) {
    if (variable.axis === 'height') {
      const outerLocked = isParamLocked(scheme, 'box.outer.height');
      if (outerLocked) {
        return applyCertaintyAwareAxisEdit(scheme, {
          kind: 'inner',
          axis: 'height',
          value: v,
        }).scheme;
      }
      const est = evaluateVolumeEstimate(scheme);
      return applyVolumeBreakdownToScheme(scheme, est.breakdown, { innerHeightMm: v });
    }
    return applyCertaintyAwareAxisEdit(scheme, {
      kind: 'inner',
      axis: variable.axis,
      value: v,
    }).scheme;
  }

  if (variable.kind === 'wall_thickness' && variable.axis) {
    const oldGeo = resolveBoxGeometry(scheme.box);
    const nextT = { ...scheme.box.thickness };
    const nextInner = { ...oldGeo.inner };
    const nextOuter = { ...oldGeo.outer };
    let nextVb = scheme.volumeBreakdown ? structuredClone(scheme.volumeBreakdown) : undefined;

    if (variable.axis === 'width') {
      const lockL = isParamLocked(scheme, 'box.thickness.left');
      const lockR = isParamLocked(scheme, 'box.thickness.right');
      if (!lockL) nextT.left = v;
      if (!lockR) nextT.right = v;
      nextInner.width = Math.max(200, roundMm(oldGeo.outer.width - nextT.left - nextT.right));
    } else if (variable.axis === 'length') {
      const lockF = isParamLocked(scheme, 'box.thickness.front');
      const lockB = isParamLocked(scheme, 'box.thickness.rear');
      if (!lockF) nextT.front = v;
      if (!lockB) nextT.rear = v;
      nextInner.length = Math.max(200, roundMm(oldGeo.outer.length - nextT.front - nextT.rear));
    } else {
      if (!isParamLocked(scheme, 'box.thickness.roof')) {
        nextT.roof = v;
        if (nextVb) {
          const beam = Math.min(v, nextVb.roofBeamMm);
          nextVb = {
            ...nextVb,
            roofBeamMm: isParamLocked(scheme, 'volume.roofBeamMm') ? nextVb.roofBeamMm : beam,
            roofCorrugationMm: Math.max(0, v - (isParamLocked(scheme, 'volume.roofBeamMm') ? nextVb.roofBeamMm : beam)),
          };
        }
      }
      nextInner.height = Math.max(200, roundMm(oldGeo.outer.height - nextT.floor - nextT.roof));
    }

    const nextBox = {
      ...scheme.box,
      thickness: nextT,
      innerInput: nextInner,
      outerInput: nextOuter,
    };
    const temp: CargoScheme = {
      ...scheme,
      box: nextBox,
      ...(nextVb ? { volumeBreakdown: nextVb } : {}),
    };
    const newGeo = resolveBoxGeometry(temp.box);
    return {
      ...temp,
      doors: adaptDoorsPreservingLocked(temp, oldGeo, newGeo),
    };
  }

  return scheme;
}

function measureSensitivity(
  scheme: CargoScheme,
  variable: Pick<GoalSeekVariable, 'kind' | 'memberId' | 'axis' | 'minMm' | 'maxMm' | 'currentMm'>,
  metric: GoalSeekMetric,
  baseVolumeM3: number,
): number {
  const upTarget = Math.min(variable.maxMm, variable.currentMm + 10);
  if (upTarget > variable.currentMm) {
    const upScheme = applyGoalSeekVariable(scheme, variable, upTarget);
    const upVol = evaluateGoalSeekMetric(upScheme, metric).volumeM3;
    return ((upVol - baseVolumeM3) / (upTarget - variable.currentMm)) * 10;
  }
  const downTarget = Math.max(variable.minMm, variable.currentMm - 10);
  if (downTarget < variable.currentMm) {
    const downScheme = applyGoalSeekVariable(scheme, variable, downTarget);
    const downVol = evaluateGoalSeekMetric(downScheme, metric).volumeM3;
    return ((baseVolumeM3 - downVol) / (variable.currentMm - downTarget)) * 10;
  }
  return 0;
}

export function listGoalSeekVariables(
  scheme: CargoScheme,
  metric: GoalSeekMetric,
): GoalSeekVariable[] {
  const geo = resolveBoxGeometry(scheme.box);
  const est = evaluateVolumeEstimate(scheme, geo);
  const baseVol = evaluateGoalSeekMetric(scheme, metric).volumeM3;
  const vars: GoalSeekVariable[] = [];

  // 1. 内部构件 / 管货槽厚度
  for (const m of scheme.members) {
    const key = `member:${m.id}.depthMm`;
    const locked = isParamLocked(scheme, key);
    const divisor = m.side === 'both' ? 2 : 1;
    const maxMm = Math.max(
      roundMm(m.depthMm),
      Math.floor(geo.inner.width / divisor - 100),
    );
    const draft = {
      id: key,
      kind: 'member_depth' as const,
      label: `${m.label} 厚度`,
      categoryLabel: '内部构件',
      currentMm: roundMm(m.depthMm),
      minMm: 0,
      maxMm: Math.max(0, maxMm),
      locked,
      lockReason: locked ? '已在对象参数中锁死' : undefined,
      memberId: m.id,
    };
    vars.push({
      ...draft,
      deltaM3Per10Mm: measureSensitivity(scheme, draft, metric, baseVol),
    });
  }

  // 2. 成对壁板厚度（保持外廓不变，减薄扩大内空）
  const t = scheme.box.thickness;
  const wallSpecs: Array<{
    id: string;
    axis: 'width' | 'length' | 'height';
    label: string;
    currentMm: number;
    locked: boolean;
    lockReason?: string;
  }> = [
    {
      id: 'wall.y',
      axis: 'width',
      label: '左右侧板厚',
      currentMm: roundMm((t.left + t.right) / 2),
      locked:
        (isParamLocked(scheme, 'box.thickness.left') && isParamLocked(scheme, 'box.thickness.right')) ||
        isParamLocked(scheme, 'box.inner.width'),
      lockReason: isParamLocked(scheme, 'box.inner.width')
        ? '内宽已锁死，改板厚将破坏约束'
        : '左右板厚均已锁死',
    },
    {
      id: 'wall.x',
      axis: 'length',
      label: '前后壁板厚',
      currentMm: roundMm((t.front + t.rear) / 2),
      locked:
        (isParamLocked(scheme, 'box.thickness.front') && isParamLocked(scheme, 'box.thickness.rear')) ||
        isParamLocked(scheme, 'box.inner.length'),
      lockReason: isParamLocked(scheme, 'box.inner.length')
        ? '内长已锁死，改板厚将破坏约束'
        : '前后板厚均已锁死',
    },
    {
      id: 'wall.z',
      axis: 'height',
      label: '顶板厚',
      currentMm: roundMm(t.roof),
      locked:
        isParamLocked(scheme, 'box.thickness.roof') || isParamLocked(scheme, 'box.inner.height'),
      lockReason: isParamLocked(scheme, 'box.inner.height')
        ? '内高已锁死，改顶板厚将破坏约束'
        : '顶板厚已锁死',
    },
  ];
  for (const ws of wallSpecs) {
    const draft = {
      id: ws.id,
      kind: 'wall_thickness' as const,
      label: ws.label,
      categoryLabel: '箱体板厚',
      currentMm: ws.currentMm,
      minMm: 10,
      maxMm: 150,
      locked: ws.locked,
      lockReason: ws.locked ? ws.lockReason : undefined,
      axis: ws.axis,
    };
    vars.push({
      ...draft,
      deltaM3Per10Mm: measureSensitivity(scheme, draft, metric, baseVol),
    });
  }

  // 3. 货厢内尺寸（自动尊重外廓/车高红线与锁死状态）
  const lockOuterW = isParamLocked(scheme, 'box.outer.width');
  const lockWallsY =
    isParamLocked(scheme, 'box.thickness.left') && isParamLocked(scheme, 'box.thickness.right');
  const lockInnerW = isParamLocked(scheme, 'box.inner.width') || (lockOuterW && lockWallsY);
  const maxInnerW =
    est.ranges.innerWidth.regMaxMm !== null
      ? est.ranges.innerWidth.regMaxMm
      : lockOuterW
        ? roundMm(geo.outer.width - (isParamLocked(scheme, 'box.thickness.left') ? t.left : 10) - (isParamLocked(scheme, 'box.thickness.right') ? t.right : 10))
        : 2600;

  const lockOuterL = isParamLocked(scheme, 'box.outer.length');
  const lockWallsX =
    isParamLocked(scheme, 'box.thickness.front') && isParamLocked(scheme, 'box.thickness.rear');
  const lockInnerL = isParamLocked(scheme, 'box.inner.length') || (lockOuterL && lockWallsX);
  const maxInnerL =
    est.ranges.innerLength.regMaxMm !== null
      ? est.ranges.innerLength.regMaxMm
      : lockOuterL
        ? roundMm(geo.outer.length - (isParamLocked(scheme, 'box.thickness.front') ? t.front : 10) - (isParamLocked(scheme, 'box.thickness.rear') ? t.rear : 10))
        : 6500;

  const lockOuterH = isParamLocked(scheme, 'box.outer.height');
  const lockRoof = isParamLocked(scheme, 'box.thickness.roof');
  const lockInnerH = isParamLocked(scheme, 'box.inner.height') || (lockOuterH && lockRoof);
  const maxInnerH = est.ranges.innerHeight.maxMm ?? 3200;
  const minInnerH = est.ranges.innerHeight.minMm ?? 400;

  const axisSpecs: Array<{
    id: string;
    axis: 'width' | 'length' | 'height';
    label: string;
    currentMm: number;
    minMm: number;
    maxMm: number;
    locked: boolean;
    lockReason?: string;
  }> = [
    {
      id: 'box.inner.width',
      axis: 'width',
      label: '货厢内宽',
      currentMm: roundMm(geo.inner.width),
      minMm: 400,
      maxMm: Math.max(roundMm(geo.inner.width), roundMm(maxInnerW)),
      locked: lockInnerW,
      lockReason: lockOuterW && lockWallsY ? '外宽与左右板厚均已锁死' : '内宽已锁死',
    },
    {
      id: 'box.inner.length',
      axis: 'length',
      label: '货厢内长',
      currentMm: roundMm(geo.inner.length),
      minMm: 400,
      maxMm: Math.max(roundMm(geo.inner.length), roundMm(maxInnerL)),
      locked: lockInnerL,
      lockReason: lockOuterL && lockWallsX ? '外长与前后板厚均已锁死' : '内长已锁死',
    },
    {
      id: 'box.inner.height',
      axis: 'height',
      label: '货厢内高',
      currentMm: roundMm(geo.inner.height),
      minMm: Math.min(roundMm(geo.inner.height), roundMm(minInnerH)),
      maxMm: Math.max(roundMm(geo.inner.height), roundMm(maxInnerH)),
      locked: lockInnerH,
      lockReason: lockOuterH && lockRoof ? '外高与顶板厚均已锁死' : '内高已锁死',
    },
  ];

  for (const ax of axisSpecs) {
    const draft = {
      id: ax.id,
      kind: 'inner_axis' as const,
      label: ax.label,
      categoryLabel: '内空尺寸',
      currentMm: ax.currentMm,
      minMm: ax.minMm,
      maxMm: ax.maxMm,
      locked: ax.locked,
      lockReason: ax.locked ? ax.lockReason : undefined,
      axis: ax.axis,
    };
    vars.push({
      ...draft,
      deltaM3Per10Mm: measureSensitivity(scheme, draft, metric, baseVol),
    });
  }

  return vars;
}

export function pickDefaultGoalSeekVarIds(
  vars: GoalSeekVariable[],
  metric: GoalSeekMetric,
): string[] {
  const unlocked = vars.filter((v) => !v.locked);
  if (unlocked.length === 0) return [];
  if (metric !== 'nominal') {
    const railHits = unlocked.filter(
      (v) => v.kind === 'member_depth' && Math.abs(v.deltaM3Per10Mm) > 1e-5,
    );
    if (railHits.length > 0) return [railHits[0].id];
    const anyMember = unlocked.find((v) => v.kind === 'member_depth');
    if (anyMember) return [anyMember.id];
  }
  const effective = unlocked.find((v) => Math.abs(v.deltaM3Per10Mm) > 1e-5);
  return [effective ? effective.id : unlocked[0].id];
}

export function solveVolumeGoalSeek(
  scheme: CargoScheme,
  params: {
    targetVolumeM3: number;
    metric: GoalSeekMetric;
    selectedVarIds: string[];
  },
): GoalSeekResult {
  const { targetVolumeM3, metric, selectedVarIds } = params;
  const metricLabel = GOAL_SEEK_METRIC_LABELS[metric];
  const current = evaluateGoalSeekMetric(scheme, metric);
  const currentVolumeM3 = current.volumeM3;

  if (!Number.isFinite(targetVolumeM3) || targetVolumeM3 <= 0) {
    return {
      status: 'invalid',
      metric,
      targetVolumeM3,
      currentVolumeM3,
      achievedVolumeM3: currentVolumeM3,
      gapM3: 0,
      summary: '请输入大于 0 的目标容积',
      detail: '',
      adjustments: [],
      blockers: [],
      solvedScheme: null,
    };
  }

  if (Math.abs(targetVolumeM3 - currentVolumeM3) <= 0.002) {
    return {
      status: 'already_met',
      metric,
      targetVolumeM3,
      currentVolumeM3,
      achievedVolumeM3: currentVolumeM3,
      gapM3: 0,
      summary: `当前${metricLabel} ${currentVolumeM3.toFixed(3)} m³ 已满足目标 ${targetVolumeM3.toFixed(2)} m³`,
      detail: '无需调整所选参数。',
      adjustments: [],
      blockers: [],
      solvedScheme: null,
    };
  }

  const allVars = listGoalSeekVariables(scheme, metric);
  const selectedVars = allVars.filter((v) => selectedVarIds.includes(v.id) && !v.locked);
  const geo = resolveBoxGeometry(scheme.box);
  const lockedBlockers = listLockedParams(scheme, geo)
    .slice(0, 6)
    .map((p) => `${p.label}（${p.valueText}）`);

  if (selectedVars.length === 0) {
    return {
      status: 'invalid',
      metric,
      targetVolumeM3,
      currentVolumeM3,
      achievedVolumeM3: currentVolumeM3,
      gapM3: Math.abs(targetVolumeM3 - currentVolumeM3),
      summary: '请至少勾选 1 个未锁死的可调参数',
      detail: '所有锁死参数均受保护，不会被反求器改动。',
      adjustments: [],
      blockers: lockedBlockers,
      solvedScheme: null,
    };
  }

  const needIncrease = targetVolumeM3 > currentVolumeM3;

  // 对每个选中的变量实测 min / max 两端，确定最有利于逼近目标的极限值
  const targets = selectedVars.map((v) => {
    const vMin = evaluateGoalSeekMetric(applyGoalSeekVariable(scheme, v, v.minMm), metric).volumeM3;
    const vMax = evaluateGoalSeekMetric(applyGoalSeekVariable(scheme, v, v.maxMm), metric).volumeM3;
    const gainMin = needIncrease ? vMin - currentVolumeM3 : currentVolumeM3 - vMin;
    const gainMax = needIncrease ? vMax - currentVolumeM3 : currentVolumeM3 - vMax;
    if (gainMin <= 1e-6 && gainMax <= 1e-6) {
      return { variable: v, extremeMm: v.currentMm, hasEffect: false };
    }
    return {
      variable: v,
      extremeMm: gainMin >= gainMax ? v.minMm : v.maxMm,
      hasEffect: true,
    };
  });

  const applyAll = (t: number): CargoScheme => {
    let cur = scheme;
    for (const item of targets) {
      if (!item.hasEffect) continue;
      const val = item.variable.currentMm + (item.extremeMm - item.variable.currentMm) * t;
      cur = applyGoalSeekVariable(cur, item.variable, val);
    }
    return cur;
  };

  const extremeScheme = applyAll(1);
  const extremeVol = evaluateGoalSeekMetric(extremeScheme, metric).volumeM3;

  if (!targets.some((x) => x.hasEffect) || Math.abs(extremeVol - currentVolumeM3) < 1e-5) {
    return {
      status: 'no_effect',
      metric,
      targetVolumeM3,
      currentVolumeM3,
      achievedVolumeM3: currentVolumeM3,
      gapM3: Math.abs(targetVolumeM3 - currentVolumeM3),
      summary: `所选参数不影响当前${metricLabel}`,
      detail:
        metric === 'nominal'
          ? '理论毛容积不扣除管货槽等内部构件；请切换至「主通道最小容积」或勾选板厚/内尺寸。'
          : '当前所选构件不是最小净距瓶颈或已达可调边界，可尝试增选其他构件、板厚或内尺寸。',
      adjustments: [],
      blockers: lockedBlockers,
      solvedScheme: null,
    };
  }

  const makeAdjustments = (finalScheme: CargoScheme): GoalSeekVarSolution[] =>
    selectedVars.map((v) => {
      let suggestedMm = v.currentMm;
      if (v.kind === 'member_depth' && v.memberId) {
        suggestedMm = roundMm(finalScheme.members.find((m) => m.id === v.memberId)?.depthMm ?? v.currentMm);
      } else if (v.kind === 'inner_axis' && v.axis) {
        suggestedMm = roundMm(resolveBoxGeometry(finalScheme.box).inner[v.axis]);
      } else if (v.kind === 'wall_thickness' && v.axis) {
        const ft = finalScheme.box.thickness;
        suggestedMm =
          v.axis === 'width'
            ? roundMm((ft.left + ft.right) / 2)
            : v.axis === 'length'
              ? roundMm((ft.front + ft.rear) / 2)
              : roundMm(ft.roof);
      }
      return {
        id: v.id,
        label: v.label,
        currentMm: v.currentMm,
        suggestedMm,
        deltaMm: suggestedMm - v.currentMm,
        deltaM3Per10Mm: v.deltaM3Per10Mm,
      };
    });

  const reachedAtExtreme = needIncrease
    ? extremeVol >= targetVolumeM3 - 0.001
    : extremeVol <= targetVolumeM3 + 0.001;

  if (!reachedAtExtreme) {
    const gapM3 = Math.abs(targetVolumeM3 - extremeVol);
    const adjustments = makeAdjustments(extremeScheme);
    return {
      status: 'unreachable',
      metric,
      targetVolumeM3,
      currentVolumeM3,
      achievedVolumeM3: extremeVol,
      gapM3,
      summary: `仅调所选参数最多达到 ${extremeVol.toFixed(3)} m³（仍差 ${gapM3.toFixed(3)} m³）`,
      detail:
        lockedBlockers.length > 0
          ? `受锁死参数约束：${lockedBlockers.join('、')}。可勾选更多未锁参数或先解锁后再反求。`
          : '所选参数已达物理/红线极限，可增选其他参数联合反求。',
      adjustments,
      blockers: lockedBlockers,
      solvedScheme: extremeScheme,
    };
  }

  // 二分法精确求解最小调整比例 t ∈ [0, 1]
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const vMid = evaluateGoalSeekMetric(applyAll(mid), metric).volumeM3;
    const ok = needIncrease ? vMid >= targetVolumeM3 : vMid <= targetVolumeM3;
    if (ok) hi = mid;
    else lo = mid;
  }

  let bestScheme = applyAll(hi);
  // 单变量时在整数 mm 邻域精修，找最紧贴且满足目标的整数值
  const activeTargets = targets.filter((x) => x.hasEffect);
  if (activeTargets.length === 1) {
    const item = activeTargets[0];
    const baseVal = roundMm(item.variable.currentMm + (item.extremeMm - item.variable.currentMm) * hi);
    let bestErr = Infinity;
    for (let offset = -3; offset <= 3; offset++) {
      const candVal = Math.max(item.variable.minMm, Math.min(item.variable.maxMm, baseVal + offset));
      const candScheme = applyGoalSeekVariable(scheme, item.variable, candVal);
      const candVol = evaluateGoalSeekMetric(candScheme, metric).volumeM3;
      const meets = needIncrease ? candVol >= targetVolumeM3 - 0.0005 : candVol <= targetVolumeM3 + 0.0005;
      const err = Math.abs(candVol - targetVolumeM3);
      if (meets && err < bestErr) {
        bestErr = err;
        bestScheme = candScheme;
      }
    }
  }

  const achievedVolumeM3 = evaluateGoalSeekMetric(bestScheme, metric).volumeM3;
  const adjustments = makeAdjustments(bestScheme);
  const summaryParts = adjustments
    .filter((a) => a.deltaMm !== 0)
    .map((a) => `${a.label} ${a.currentMm} → ${a.suggestedMm} mm（${a.deltaMm > 0 ? '+' : '−'}${Math.abs(a.deltaMm)}）`);

  return {
    status: 'solved',
    metric,
    targetVolumeM3,
    currentVolumeM3,
    achievedVolumeM3,
    gapM3: Math.abs(achievedVolumeM3 - targetVolumeM3),
    summary:
      summaryParts.length > 0
        ? `目标 ${targetVolumeM3.toFixed(2)} m³ → 建议 ${summaryParts.join('，')}`
        : `已达到 ${achievedVolumeM3.toFixed(3)} m³`,
    detail: `反求后${metricLabel}为 ${achievedVolumeM3.toFixed(3)} m³（当前 ${currentVolumeM3.toFixed(3)} m³）`,
    adjustments,
    blockers: lockedBlockers,
    solvedScheme: bestScheme,
  };
}
