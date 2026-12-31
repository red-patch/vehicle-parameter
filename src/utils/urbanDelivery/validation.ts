import { V5_LEVELS, v5Valid } from './catalog';
import { isValidTimeStr } from './time';
import type {
  ExtraMetricDef,
  FleetGroupV5,
  FleetValidationResult,
  RobovanStatus,
  UrbanDeliveryDataset,
  UrbanDeliveryScenario,
} from './types';

export interface FieldDef {
  key: string;
  label: string;
  unit: string;
  g: number;
}

export const SCENARIO_FIELD_GROUPS: readonly string[] = [
  '定义与边界',
  '路由与落差',
  '时间窗与出勤',
  '里程与半径',
  '串点与停靠',
  '货态与温区',
  '容积与载重',
  '装卸接力',
  '工程约束',
  '车型与运力',
  '货箱与温控',
  '三电与底盘',
  '无人车切入',
  '证据与缺口',
  '自定义指标',
];

export const BASE_FIELDS: readonly FieldDef[] = [
  'name 场景名称|task 典型任务|tier 研究边界|level 证据等级',
  'path 全链路|stopType 路由|back 回程|dock 场地落差',
  'window 作业窗口|drive 行驶时段|wait 装卸时段|days 出勤 天/周|trips 趟次|shift 班次|charge 补能空档',
  'daily 日均里程 km|trip 单趟里程 km|radius 配送半径 km',
  'stops 单趟串点|minutes 单点停留|dwell 停靠占比 %',
  'pack 包装|spec 单件规格|temp 温区',
  'vol 容积利用率 %|payload 载重利用率 %|tons 典型载货|kind 货物特征',
  'tools 工具接力|role 装卸分工|cliff 机械化断层',
  'c1 路径与场地|c2 节律与补能|c3 货态与承载|c4 装卸与交接',
  'mix 车型描述|size 规格|fleet 现用车型|blueprint 侧视构型|rule 切换条件|owner 运力归属',
  'module 货箱模数|doors 开门方式|thermal 温控与地板',
  'battery 电池|rhythm 补能策略|tuning 底盘调校',
  'requirements 场景候选要求|note 模式变化',
  'source 证据来源|date 调研日期|scope 测量口径|gap 待核实项',
].flatMap((str, g) =>
  str.split('|').map((x) => {
    const [key, label, unit = ''] = x.split(' ');
    return { key, label, unit, g };
  }),
);

export function allFields(extra: readonly ExtraMetricDef[] = []): FieldDef[] {
  return BASE_FIELDS.concat(
    extra.map((x) => ({
      key: x.key,
      label: x.label,
      unit: x.unit,
      g: x.g,
    })),
  );
}

export function validateFleetGroupsV5(groups: readonly FleetGroupV5[] | undefined): FleetValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const totalsByBasis: Record<string, { sum: number; known: number; total: number }> = {};

  for (const g of groups || []) {
    const basisKey = g.basis || '未注明口径';
    if (!totalsByBasis[basisKey]) {
      totalsByBasis[basisKey] = { sum: 0, known: 0, total: 0 };
    }
    totalsByBasis[basisKey].total += 1;

    if (g.pct !== null && g.pct !== undefined && String(g.pct) !== '') {
      const n = Number(g.pct);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        errors.push('单项占比需在 0–100 之间');
        continue;
      }
      totalsByBasis[basisKey].sum += n;
      totalsByBasis[basisKey].known += 1;
    }
  }

  for (const [basisKey, stat] of Object.entries(totalsByBasis)) {
    const sum = Number(stat.sum.toFixed(2));
    if (sum > 100.001) {
      errors.push(`${basisKey}占比合计为 ${sum}%，已超过 100%`);
    } else if (stat.known > 1 && stat.known === stat.total && sum < 99.999) {
      warnings.push(`${basisKey}占比合计为 ${sum}%，未满 100%`);
    }
  }

  return { ok: errors.length === 0, errors, warnings, totalsByBasis };
}

export function effectiveRouteStatus(
  scenario: Pick<UrbanDeliveryScenario, 'id' | 'gap'>,
  route: { status?: RobovanStatus | string },
): RobovanStatus {
  const status = (route.status || '待评估') as RobovanStatus;
  if (
    scenario.id === 'darkstore' &&
    scenario.gap?.includes('卸货责任待核实') &&
    status === '直接可切'
  ) {
    return '需核实卸货责任';
  }
  return status;
}

export function computeScenarioGaps(
  scenario: UrbanDeliveryScenario,
  extra: readonly ExtraMetricDef[] = [],
): string[] {
  const gaps: string[] = [];
  if (scenario.gap) gaps.push(scenario.gap);
  if (!scenario.date) gaps.push('缺调研日期');
  if (!scenario.scope) gaps.push('缺测量口径');
  if (!scenario.cases?.length) gaps.push('缺项目案例');
  if (scenario.routes?.some((r) => r.status === '待评估')) gaps.push('有路段待评估');
  if (!scenario.routes?.length) gaps.push('缺路段');

  for (const f of allFields(extra)) {
    if (['gap', 'date', 'scope', 'blueprint'].includes(f.key)) continue;
    if (f.key === 'fleet' && (scenario.mix || scenario.fleetGroupsV5?.length)) continue;
    if (f.key === 'mix' && scenario.fleetGroupsV5?.length) continue;
    if (!v5Valid(scenario[f.key])) {
      gaps.push(`缺${f.label}`);
    }
  }
  return gaps;
}

export function checkV5(d: UrbanDeliveryDataset): UrbanDeliveryDataset {
  const must = (v: unknown, msg: string) => {
    if (!v) throw new Error(msg);
  };
  must(d && d.format === 5 && Array.isArray(d.rows) && d.rows.length > 0 && Array.isArray(d.extra), '需要非空城配场景库');
  must(
    d.catalog &&
      Array.isArray(d.catalog.nodes) &&
      Array.isArray(d.catalog.vehicles) &&
      Array.isArray(d.catalog.parts) &&
      Array.isArray(d.catalog.packages),
    '标准库结构缺失',
  );
  const idOk = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]+$/.test(x);
  const unique = (a: ReadonlyArray<{ id: string }>) =>
    new Set(a.map((x) => x.id)).size === a.length && a.every((x) => idOk(x.id));
  must(unique(d.rows), '场景编号无效或重复');
  must(new Set(d.rows.map((s) => s.name)).size === d.rows.length, '场景名称必须唯一');

  for (const s of d.rows) {
    const ok = (v: unknown, msg: string) => must(v, `${s.name || '未命名场景'} · ${msg}`);
    ok(typeof s.name === 'string' && s.name.trim().length > 0 && V5_LEVELS.includes(s.level), '名称或证据等级无效');

    for (const k of ['daily', 'trip', 'radius', 'dwellMinutes'] as const) {
      const val = s[k];
      if (v5Valid(val)) {
        ok(Number.isFinite(Number(val)) && Number(val) >= 0, `${k} 须为非负数值`);
      }
    }
    for (const k of ['dwell', 'vol', 'payload'] as const) {
      const val = s[k];
      if (v5Valid(val)) {
        ok(Number.isFinite(Number(val)) && Number(val) >= 0 && Number(val) <= 100, `${k} 须在 0–100 之间`);
      }
    }
    if (v5Valid(s.days)) {
      ok(Number.isInteger(Number(s.days)) && Number(s.days) >= 0 && Number(s.days) <= 7, '出勤天数须为 0–7 整数');
    }
    for (const x of d.extra) {
      const val = s[x.key];
      if (v5Valid(val)) {
        ok(Number.isFinite(Number(val)) && Number(val) >= 0, `${x.label} 须为非负数值`);
      }
    }
    if (Array.isArray(s.segments)) {
      ok(unique(s.segments), '路段编号无效或重复');
    }
    if (Array.isArray(s.fleetGroupsV5)) {
      const segIds = new Set((s.segments || []).map((x) => x.id));
      for (const g of s.fleetGroupsV5) {
        if (g.segmentId) ok(segIds.has(g.segmentId), '用车组引用了不存在的路段');
      }
      const vRes = validateFleetGroupsV5(s.fleetGroupsV5);
      ok(vRes.ok, vRes.errors.join('；'));
    }
    if (s.schedule && Array.isArray(s.schedule.blocks)) {
      for (const b of s.schedule.blocks) {
        ok(isValidTimeStr(b.start) && isValidTimeStr(b.end), '时间块格式须为 HH:MM');
      }
    }
  }
  return d;
}
