import {
  DEFAULT_CATALOG,
  nodeDisplayName,
  V5_LEVELS,
  V5_STATUSES,
  v5Catalog,
  v5Clone,
  v5FindById,
  v5NormKey,
  v5Uid,
} from './catalog';
import { parseFleet } from './legacyFleet';
import { parseDwellMinutes, parseLegacyPeriodsToBlocks, parseStopCount } from './time';
import type {
  CatalogOpsItem,
  DatasetDiffEntry,
  EvidenceLevel,
  FleetGroupV5,
  LegacyScenarioLibrary,
  LegacyScenarioRaw,
  RobovanStatus,
  RouteSegment,
  UrbanDeliveryCatalog,
  UrbanDeliveryDataset,
  UrbanDeliveryScenario,
} from './types';
import { allFields } from './validation';

export function matchNodeId(text: string, catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG): string {
  const raw = String(text || '').trim();
  if (!raw) return '';
  const clean = raw.replace(/^L[0-9/L]+\s+/i, '').trim();
  const nk = v5NormKey(clean);
  const nkRaw = v5NormKey(raw);
  for (const n of catalog.nodes) {
    if (v5NormKey(n.name) === nk || v5NormKey(n.name) === nkRaw) return n.id;
    if ((n.aliases || []).some((a) => v5NormKey(a) === nk || v5NormKey(a) === nkRaw)) return n.id;
  }
  for (const n of catalog.nodes) {
    if ((n.aliases || []).some((a) => nk.includes(v5NormKey(a))) || nk.includes(v5NormKey(n.name))) return n.id;
  }
  return '';
}

export function matchVehicleTemplateId(
  car: { label?: string; body?: string; lengthM?: number | null },
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): string {
  const label = String(car?.label || '');
  const nk = v5NormKey(label);
  if (!nk) return '';
  for (const t of catalog.vehicles) {
    if (v5NormKey(t.name) === nk || (t.aliases || []).some((a) => v5NormKey(a) === nk)) return t.id;
  }
  if (car.body === '无人车' || /无人车/.test(label)) return 'veh_robovan';
  if (car.body === '栏板' || /栏板/.test(label)) return 'veh_light_flatbed';
  if (/低顶/.test(label) && /van|依维柯|厢式/i.test(label)) return 'veh_van_low';
  if (/微面/.test(label)) return 'veh_van_micro';
  if (/中面/.test(label)) return 'veh_van_mid';
  if (/大面/.test(label)) return 'veh_van_large';
  if (/轻型冷藏|紧凑冷藏/.test(label)) return 'veh_reefer_compact';
  if (car.lengthM === 9.6) return 'veh_heavy_96';
  if (car.lengthM === 7.6) return 'veh_mid_76';
  if (car.lengthM === 6.8) return 'veh_mid_68';
  if (car.lengthM === 4.2) {
    if (/双温|冷藏|冷冻|冷机/.test(label)) return 'veh_light_42_reefer';
    if (/高容/.test(label)) return 'veh_light_42_cube';
    if (/重载/.test(label)) return 'veh_light_42_heavy';
    return 'veh_light_42';
  }
  if (car.lengthM === 3.8) return 'veh_mini_truck_38';
  if (/小卡/.test(label)) return 'veh_mini_truck_38';
  return '';
}

export function mapLegacyPartsToIds(
  partsArr: readonly string[] | undefined,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): { partIds: string[]; customParts: string[] } {
  const ids = new Set<string>();
  const custom: string[] = [];
  for (const p of partsArr || []) {
    const hit = catalog.parts.find(
      (item) => item.name === p || item.keyword === p || (item.aliases || []).includes(p),
    );
    if (hit) ids.add(hit.id);
    else if (p && !custom.includes(p)) custom.push(p);
  }
  return { partIds: [...ids], customParts: custom };
}

export function parseMixToFleetGroupsV5(
  text: string,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): FleetGroupV5[] {
  const rawText = String(text || '').trim();
  if (!rawText) return [];
  const parsed = parseFleet(rawText);
  return parsed.map((g) => {
    const vehicles = (g.cars || []).map((car) => {
      const templateId = matchVehicleTemplateId(car, catalog);
      const tpl = v5FindById(catalog.vehicles, templateId);
      const { partIds, customParts } = mapLegacyPartsToIds(car.parts || [], catalog);
      return {
        id: v5Uid('veh'),
        templateId,
        customName: templateId ? '' : car.label || g.raw || '',
        bodyOverride: templateId && tpl?.body === car.body ? '' : car.body || '',
        lengthM:
          typeof car.lengthM === 'number'
            ? car.lengthM
            : tpl && typeof tpl.lengthM === 'number'
              ? tpl.lengthM
              : null,
        lengthType: car.lengthType || tpl?.lengthType || '',
        parts: [...new Set(partIds)],
        customParts,
      };
    });
    if (!vehicles.length) {
      vehicles.push({
        id: v5Uid('veh'),
        templateId: '',
        customName: g.raw,
        bodyOverride: '',
        lengthM: null,
        lengthType: '',
        parts: [],
        customParts: [],
      });
    }
    return {
      id: v5Uid('fg'),
      segmentId: '',
      purpose: g.condition || '',
      role: g.role || '',
      basis: g.basis || '',
      pct: g.pct === undefined ? null : g.pct,
      vehicles,
      rawNote: g.raw || '',
    };
  });
}

export function inferRouteMode(stopText: string, backText: string): string {
  const s = String(stopText || '');
  const b = String(backText || '');
  if (/集货|揽收/.test(s)) return 'multi_pickup';
  if (/循环|巡回/.test(s) || /循环/.test(b)) return 'loop';
  const n = parseStopCount(s);
  if (n !== null && n > 1) return 'multi_drop';
  return 'direct';
}

export function inferReturnMode(backText: string): string {
  const b = String(backText || '');
  if (!b) return 'unknown';
  if (/双向满载/.test(b)) return 'loaded';
  if (/空筐|空托盘|笼车|返仓/.test(b)) return 'cage';
  if (/空返/.test(b)) return 'empty';
  if (/循环/.test(b)) return 'loop';
  return 'unknown';
}

export function matchCatalogMulti(
  rawText: string,
  items: readonly CatalogOpsItem[],
): { ids: string[]; custom: string[] } {
  const text = String(rawText || '').trim();
  if (!text) return { ids: [], custom: [] };
  const tokens = text
    .split(/[/／、,，→+]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const ids = new Set<string>();
  const custom: string[] = [];
  for (const tok of tokens) {
    const nk = v5NormKey(tok);
    const matched = items.filter((item) => {
      if (v5NormKey(item.name) === nk) return true;
      if ((item.aliases || []).some((a) => nk.includes(v5NormKey(a)) || v5NormKey(a) === nk)) return true;
      return false;
    });
    if (matched.length) matched.forEach((m) => ids.add(m.id));
    else if (!custom.includes(tok)) custom.push(tok);
  }
  return { ids: [...ids], custom };
}

export function createEmptyScenarioV5(
  id?: string,
  name?: string,
  meta: { task?: string; tier?: string } = {},
): UrbanDeliveryScenario {
  return {
    id: id || v5Uid('scene'),
    name: name || '',
    task: meta.task || '',
    tier: meta.tier || '',
    level: V5_LEVELS[0],
    path: '',
    stopType: '',
    back: '',
    dock: '',
    window: '',
    drive: '',
    wait: '',
    days: null,
    trips: '',
    shift: '',
    charge: '',
    daily: null,
    trip: null,
    radius: null,
    stops: '',
    minutes: '',
    dwellMinutes: null,
    dwell: null,
    pack: '',
    spec: '',
    temp: '',
    vol: null,
    payload: null,
    tons: '',
    kind: '',
    tools: '',
    role: '',
    cliff: '',
    c1: '',
    c2: '',
    c3: '',
    c4: '',
    fleet: '',
    blueprint: '',
    size: '',
    mix: '',
    rule: '',
    owner: '',
    module: '',
    doors: '',
    thermal: '',
    battery: '',
    rhythm: '',
    tuning: '',
    requirements: '',
    note: '',
    source: '',
    date: '',
    scope: '',
    gap: '',
    routes: [],
    cases: [],
    segments: [],
    fleetGroupsV5: [],
    fleetSource: 'structured',
    operations: {
      cargoTypeIds: [],
      customCargoTypes: [],
      packageIds: [],
      customPackages: [],
      handlingToolIds: [],
      customHandlingTools: [],
    },
    schedule: { blocks: [] },
    legacy: null,
  };
}

export function syncLegacyProjections(
  s: UrbanDeliveryScenario,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): UrbanDeliveryScenario {
  const cat = v5Catalog(catalog);
  if (Array.isArray(s.segments)) {
    s.routes = s.segments.map((seg) => ({
      id: seg.id,
      from: nodeDisplayName(seg.fromNodeId, seg.fromCustomName, cat) || '未指定起点',
      to: nodeDisplayName(seg.toNodeId, seg.toCustomName, cat) || '未指定终点',
      vehicle: seg.humanVehicleText || '',
      status: V5_STATUSES.includes(seg.robovanStatus) ? seg.robovanStatus : '待评估',
      title: seg.robovanTitle || '',
      detail: seg.robovanDetail || '',
    }));
    if (s.segments.length) {
      const chain: string[] = [];
      s.segments.forEach((seg, idx) => {
        const fn = nodeDisplayName(seg.fromNodeId, seg.fromCustomName, cat);
        const tn = nodeDisplayName(seg.toNodeId, seg.toCustomName, cat);
        if (idx === 0 && fn) chain.push(fn);
        if (tn && chain.at(-1) !== tn) chain.push(tn);
      });
      if (chain.length) s.path = chain.join(' → ');
    }
  }
  if (s.operations) {
    const pkgNames = [
      ...(s.operations.packageIds || []).map((id) => v5FindById(cat.packages, id)?.name || id),
      ...(s.operations.customPackages || []),
    ].filter(Boolean);
    if (pkgNames.length) s.pack = pkgNames.join(' / ');
    const toolNames = [
      ...(s.operations.handlingToolIds || []).map((id) => v5FindById(cat.handlingTools, id)?.name || id),
      ...(s.operations.customHandlingTools || []),
    ].filter(Boolean);
    if (toolNames.length) s.tools = toolNames.join(' → ');
  }
  // Never overwrite s.mix or s.fleetGroupsV5 automatically
  return s;
}

export function cloneScenarioVariant(
  source: UrbanDeliveryScenario,
  existingNames: readonly string[],
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): UrbanDeliveryScenario {
  const copy = v5Clone(source);
  copy.id = v5Uid('scene');

  const nameSet = new Set(existingNames);
  const baseName = `${source.name || '场景'} 变体`;
  let nextName = baseName;
  let counter = 2;
  while (nameSet.has(nextName)) {
    nextName = `${baseName} ${counter}`;
    counter += 1;
  }
  copy.name = nextName;

  const segIdMap = new Map<string, string>();
  copy.segments = (copy.segments || []).map((seg) => {
    const newSegId = v5Uid('seg');
    segIdMap.set(seg.id, newSegId);
    return { ...seg, id: newSegId };
  });

  copy.fleetGroupsV5 = (copy.fleetGroupsV5 || []).map((g) => ({
    ...g,
    id: v5Uid('fg'),
    segmentId: g.segmentId ? segIdMap.get(g.segmentId) ?? '' : '',
    vehicles: (g.vehicles || []).map((v) => ({
      ...v,
      id: v5Uid('veh'),
    })),
  }));

  copy.schedule = {
    blocks: (copy.schedule?.blocks || []).map((b) => ({
      ...b,
      id: v5Uid('tb'),
    })),
  };

  copy.cases = (copy.cases || []).map((c) => ({
    ...c,
    id: v5Uid('case'),
  }));

  syncLegacyProjections(copy, catalog);
  return copy;
}

export function canDeleteSegment(
  scenario: Pick<UrbanDeliveryScenario, 'fleetGroupsV5'>,
  segmentId: string,
): { canDelete: boolean; refs: FleetGroupV5[] } {
  const refs = (scenario?.fleetGroupsV5 || []).filter((g) => g.segmentId === segmentId);
  return { canDelete: refs.length === 0, refs };
}

export function deleteSegmentWithPolicy(
  scenario: UrbanDeliveryScenario,
  segmentId: string,
  policy?: 'unlink' | 'cascade',
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): { ok: boolean; refs: FleetGroupV5[]; message?: string } {
  const checkRes = canDeleteSegment(scenario, segmentId);
  if (!checkRes.canDelete && !policy) {
    return {
      ok: false,
      refs: checkRes.refs,
      message: `该路段已被 ${checkRes.refs.length} 个用车组引用，请先处理关联`,
    };
  }
  if (policy === 'unlink') {
    scenario.fleetGroupsV5 = (scenario.fleetGroupsV5 || []).map((g) =>
      g.segmentId === segmentId ? { ...g, segmentId: '' } : g,
    );
  } else if (policy === 'cascade') {
    scenario.fleetGroupsV5 = (scenario.fleetGroupsV5 || []).filter((g) => g.segmentId !== segmentId);
  }
  scenario.segments = (scenario.segments || []).filter((seg) => seg.id !== segmentId);
  syncLegacyProjections(scenario, catalog);
  return { ok: true, refs: checkRes.refs };
}

function toNullableNumber(val: unknown): number | null {
  if (val === '' || val === undefined || val === null) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function migrateV4RowToV5(
  row: Record<string, unknown>,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): UrbanDeliveryScenario {
  const src = v5Clone(row || {}) as Record<string, unknown>;
  const cat = v5Catalog(catalog);
  const srcId = String(src.id || v5Uid('scene'));
  const dockParts = String(src.dock || '')
    .split('→')
    .map((x) => x.trim());

  const existingSegs = Array.isArray(src.segments) ? (src.segments as Array<Partial<RouteSegment>>) : [];
  const existingRoutes = Array.isArray(src.routes)
    ? (src.routes as Array<{ id?: string; from?: string; to?: string; vehicle?: string; status?: string; title?: string; detail?: string }>)
    : [];

  const segments: RouteSegment[] = existingSegs.length
    ? existingSegs.map((seg, i) => ({
        id: seg.id || `${srcId}-r${i}`,
        fromNodeId: seg.fromNodeId || '',
        fromCustomName: seg.fromCustomName || '',
        toNodeId: seg.toNodeId || '',
        toCustomName: seg.toCustomName || '',
        mode: seg.mode || 'direct',
        count: toNullableNumber(seg.count),
        countText: seg.countText || '',
        returnMode: seg.returnMode || 'unknown',
        dockFrom: seg.dockFrom || '',
        dockTo: seg.dockTo || '',
        humanVehicleText: seg.humanVehicleText || '',
        robovanStatus: V5_STATUSES.includes(seg.robovanStatus as RobovanStatus)
          ? (seg.robovanStatus as RobovanStatus)
          : '待评估',
        robovanTitle: seg.robovanTitle || '',
        robovanDetail: seg.robovanDetail || '',
      }))
    : existingRoutes.map((r, i) => ({
        id: r.id || `${srcId}-r${i}`,
        fromNodeId: matchNodeId(r.from || '', cat),
        fromCustomName: r.from || '',
        toNodeId: matchNodeId(r.to || '', cat),
        toCustomName: r.to || '',
        mode: inferRouteMode(String(src.stopType || ''), String(src.back || '')),
        count: parseStopCount(String(src.stopType || '')),
        countText: String(src.stopType || ''),
        returnMode: inferReturnMode(String(src.back || '')),
        dockFrom: dockParts[0] || '',
        dockTo: dockParts[1] || '',
        humanVehicleText: r.vehicle || '',
        robovanStatus: V5_STATUSES.includes(r.status as RobovanStatus)
          ? (r.status as RobovanStatus)
          : '待评估',
        robovanTitle: r.title || '',
        robovanDetail: r.detail || '',
      }));

  const hasExistingGroups = Array.isArray(src.fleetGroupsV5);
  const fleetGroupsV5: FleetGroupV5[] = hasExistingGroups
    ? (src.fleetGroupsV5 as FleetGroupV5[])
    : src.mix
      ? parseMixToFleetGroupsV5(String(src.mix), cat)
      : [];

  const rawOps = src.operations && typeof src.operations === 'object' ? (src.operations as Record<string, unknown>) : null;
  const ops = rawOps
    ? {
        cargoTypeIds: Array.isArray(rawOps.cargoTypeIds) ? (rawOps.cargoTypeIds as string[]) : [],
        customCargoTypes: Array.isArray(rawOps.customCargoTypes) ? (rawOps.customCargoTypes as string[]) : [],
        packageIds: Array.isArray(rawOps.packageIds) ? (rawOps.packageIds as string[]) : [],
        customPackages: Array.isArray(rawOps.customPackages) ? (rawOps.customPackages as string[]) : [],
        handlingToolIds: Array.isArray(rawOps.handlingToolIds) ? (rawOps.handlingToolIds as string[]) : [],
        customHandlingTools: Array.isArray(rawOps.customHandlingTools) ? (rawOps.customHandlingTools as string[]) : [],
      }
    : (() => {
        const cargoM = matchCatalogMulti([src.kind, src.temp].filter(Boolean).join(' / '), cat.cargoTypes);
        const pkgM = matchCatalogMulti(String(src.pack || ''), cat.packages);
        const toolM = matchCatalogMulti(String(src.tools || ''), cat.handlingTools);
        return {
          cargoTypeIds: cargoM.ids,
          customCargoTypes: [],
          packageIds: pkgM.ids,
          customPackages: pkgM.custom,
          handlingToolIds: toolM.ids,
          customHandlingTools: toolM.custom,
        };
      })();

  const rawSchedule = src.schedule && typeof src.schedule === 'object' ? (src.schedule as { blocks?: unknown }) : null;
  const blocks =
    rawSchedule && Array.isArray(rawSchedule.blocks)
      ? (rawSchedule.blocks as UrbanDeliveryScenario['schedule']['blocks'])
      : [
          ...parseLegacyPeriodsToBlocks(String(src.drive || ''), 'drive'),
          ...parseLegacyPeriodsToBlocks(String(src.wait || ''), 'load'),
        ];

  const dwellMinutes =
    src.dwellMinutes === null || src.dwellMinutes === undefined
      ? parseDwellMinutes(String(src.minutes || ''))
      : toNullableNumber(src.dwellMinutes);

  const base = createEmptyScenarioV5(srcId, String(src.name || ''));
  const out: UrbanDeliveryScenario = {
    ...base,
    ...(src as Partial<UrbanDeliveryScenario>),
    id: srcId,
    level: V5_LEVELS.includes(src.level as EvidenceLevel) ? (src.level as EvidenceLevel) : V5_LEVELS[0],
    daily: toNullableNumber(src.daily),
    trip: toNullableNumber(src.trip),
    radius: toNullableNumber(src.radius),
    days: toNullableNumber(src.days),
    dwell: toNullableNumber(src.dwell),
    vol: toNullableNumber(src.vol),
    payload: toNullableNumber(src.payload),
    dwellMinutes,
    segments,
    fleetGroupsV5,
    fleetSource: 'structured',
    operations: ops,
    schedule: { blocks },
    routes: Array.isArray(src.routes) ? (src.routes as UrbanDeliveryScenario['routes']) : [],
    cases: Array.isArray(src.cases) ? (src.cases as UrbanDeliveryScenario['cases']) : [],
    legacy:
      src.legacy && typeof src.legacy === 'object'
        ? (src.legacy as UrbanDeliveryScenario['legacy'])
        : {
            mix: String(src.mix || ''),
            fleet: String(src.fleet || ''),
            blueprint: String(src.blueprint || ''),
            sourceFormat: 4,
          },
  };
  delete out.fleetGroups;
  syncLegacyProjections(out, cat);
  return out;
}

export function legacyScenarioToV4Like(s: LegacyScenarioRaw): Record<string, unknown> {
  const { flow: f, topology: t, timeline: l, split: p, cargo: c, utilization: u, fleet: v } = s;
  const humans = f.humanLanes.flat();
  const same = (a: { fromIdx: number; toIdx: number }, b: { fromIdx: number; toIdx: number }) =>
    a.fromIdx === b.fromIdx && a.toIdx === b.toIdx;
  const missing = humans.filter((h) => h.isFocus && !f.robovanLanes.some((r) => same(h, r)));
  const routes = [...missing, ...f.robovanLanes].map((r, i) => ({
    id: `${s.id}-r${i}`,
    from: f.nodes[r.fromIdx].name,
    to: f.nodes[r.toIdx].name,
    vehicle: humans.find((h) => same(h, r))?.label.replace('（本列主研究段）', '') || '',
    status: 'breakthrough' in r && r.breakthrough ? r.breakthrough : '待评估',
    title: 'title' in r ? r.title || '' : '',
    detail: 'detail' in r ? r.detail || '' : '',
  }));
  const ranges = (arr: Array<[number, number]>) => arr.map((a) => a.join('-')).join(', ');
  const levelIdx = Math.max(0, Math.min(V5_LEVELS.length - 1, Number(s.confidence.level[1]) - 1));
  return {
    id: s.id,
    name: s.name,
    task: s.essence,
    tier: s.tier.label,
    level: V5_LEVELS[levelIdx],
    path: f.nodes.map((x) => x.name).join(' → '),
    stopType: t.stopsLabel,
    back: t.returnText,
    dock: `${t.originDock} → ${t.destDock}`,
    window: l.windowLabel,
    drive: ranges(l.drive),
    wait: ranges(l.dwell),
    days: l.days.filter(Boolean).length,
    trips: l.trips,
    shift: l.pattern,
    charge: l.chargeNote,
    ...s.mileage,
    stops: p.stops,
    minutes: p.dwellAvg,
    dwell: p.dwellPct,
    pack: c.pack,
    spec: c.unitSpec,
    temp: c.tempLabel,
    vol: u.vol,
    payload: u.payload,
    tons: u.tons,
    kind: u.diag,
    tools: s.relay.stages.map((x) => x.tool).join(' → '),
    role: s.relay.role,
    cliff: s.relay.cliffNote,
    ...Object.fromEntries(s.constraints.map((x) => [x.chain, x.text])),
    fleet: v.title,
    blueprint: v.blueprint,
    size: v.spec,
    mix: v.mix.map((x) => `${x.label} ${x.pct}%`).join('；'),
    rule: v.switchRule,
    owner: `${v.ownership.type} · ${v.ownership.note}`,
    ...s.box,
    ...s.powertrain,
    requirements: s.robovan.hardConstraints.join('\n'),
    note: f.reverseShift,
    source: s.confidence.basis,
    date: '',
    scope: '',
    gap: s.id === 'darkstore' ? '卸货责任待核实。运营记录写司机卸货，方案假设两端均有仓员。' : '',
    routes,
    cases: s.cases.map((x, i) => ({
      ...x,
      id: `${s.id}-c${i}`,
      confidence: V5_LEVELS[Math.max(0, Math.min(V5_LEVELS.length - 1, Number(x.confidence[1]) - 1))],
      date: '',
      ref: '',
    })),
  };
}

export function fromLegacyV5(rawLibrary: LegacyScenarioLibrary): UrbanDeliveryDataset {
  const cat = v5Clone(DEFAULT_CATALOG);
  const rows = (rawLibrary.scenarios || []).map((s) => {
    const v4 = legacyScenarioToV4Like(s);
    const v5 = migrateV4RowToV5(v4, cat);
    v5.legacy = {
      mix: v5.legacy?.mix || '',
      fleet: v5.legacy?.fleet || '',
      blueprint: v5.legacy?.blueprint || '',
      sourceFormat: 'legacy-2.0',
      sourceUpdatedAt: rawLibrary.updatedAt || '',
    };
    return v5;
  });
  return { format: 5, date: rawLibrary.updatedAt || '', catalog: cat, extra: [], rows };
}

export function migrateDatasetToV5(obj: unknown): UrbanDeliveryDataset {
  if (!obj || typeof obj !== 'object') {
    throw new Error('无效的数据文件');
  }
  const rec = obj as Record<string, unknown>;
  if (rec.format === 5) {
    const cat = v5Catalog(rec.catalog as Partial<UrbanDeliveryCatalog> | undefined);
    const rows = Array.isArray(rec.rows) ? (rec.rows as Array<Record<string, unknown>>) : [];
    return {
      format: 5,
      date: String(rec.date || ''),
      catalog: cat,
      extra: Array.isArray(rec.extra) ? v5Clone(rec.extra as UrbanDeliveryDataset['extra']) : [],
      rows: rows.map((r) => migrateV4RowToV5(r, cat)),
    };
  }
  if (rec.format === 4) {
    const cat = v5Clone(DEFAULT_CATALOG);
    const rows = Array.isArray(rec.rows) ? (rec.rows as Array<Record<string, unknown>>) : [];
    return {
      format: 5,
      date: String(rec.date || ''),
      catalog: cat,
      extra: Array.isArray(rec.extra) ? v5Clone(rec.extra as UrbanDeliveryDataset['extra']) : [],
      rows: rows.map((r) => migrateV4RowToV5(r, cat)),
    };
  }
  if (Array.isArray(rec.scenarios)) {
    return fromLegacyV5(rec as unknown as LegacyScenarioLibrary);
  }
  throw new Error('需要城配场景 V5、V4 或原版调研 JSON 文件');
}

export function usedCatalogSnapshot(dataset?: Partial<UrbanDeliveryDataset> | null): UrbanDeliveryCatalog {
  return v5Clone(v5Catalog(dataset?.catalog));
}

export function computeDatasetDiff(
  beforeDs: UrbanDeliveryDataset,
  afterDs: UrbanDeliveryDataset,
): DatasetDiffEntry[] {
  const diffs: DatasetDiffEntry[] = [];

  for (const x of afterDs.extra || []) {
    if (!(beforeDs.extra || []).some((y) => y.key === x.key)) {
      diffs.push({ kind: 'added', scope: '自定义指标', label: x.label });
    }
  }
  for (const x of beforeDs.extra || []) {
    if (!(afterDs.extra || []).some((y) => y.key === x.key)) {
      diffs.push({ kind: 'removed', scope: '自定义指标', label: x.label });
    }
  }

  if (JSON.stringify(beforeDs.catalog?.packages || []) !== JSON.stringify(afterDs.catalog?.packages || [])) {
    diffs.push({ kind: 'changed', scope: '标准库', label: '标准包装项有更新' });
  }

  for (const oldRow of beforeDs.rows) {
    if (!afterDs.rows.some((r) => r.id === oldRow.id)) {
      diffs.push({ kind: 'removed', scope: '场景', label: oldRow.name });
    }
  }

  const fieldDefs = allFields(afterDs.extra);
  for (const newRow of afterDs.rows) {
    const oldRow = beforeDs.rows.find((r) => r.id === newRow.id);
    if (!oldRow) {
      diffs.push({ kind: 'added', scope: '场景', label: newRow.name });
      continue;
    }

    for (const f of fieldDefs) {
      const a = oldRow[f.key] ?? '';
      const b = newRow[f.key] ?? '';
      if (String(a) !== String(b)) {
        diffs.push({
          kind: 'changed',
          scope: newRow.name,
          label: f.label,
          before: a === '' ? '待采集' : String(a),
          after: b === '' ? '待采集' : String(b),
        });
      }
    }

    if ((oldRow.dwellMinutes ?? '') !== (newRow.dwellMinutes ?? '')) {
      diffs.push({
        kind: 'changed',
        scope: newRow.name,
        label: '单点停靠(min)',
        before: oldRow.dwellMinutes === null ? '待采集' : String(oldRow.dwellMinutes),
        after: newRow.dwellMinutes === null ? '待采集' : String(newRow.dwellMinutes),
      });
    }

    if (JSON.stringify(oldRow.segments || []) !== JSON.stringify(newRow.segments || [])) {
      diffs.push({
        kind: 'changed',
        scope: newRow.name,
        label: '运输链路路段',
        before: `${(oldRow.segments || []).length} 段`,
        after: `${(newRow.segments || []).length} 段`,
      });
    }

    if (JSON.stringify(oldRow.fleetGroupsV5 || []) !== JSON.stringify(newRow.fleetGroupsV5 || [])) {
      diffs.push({
        kind: 'changed',
        scope: newRow.name,
        label: '结构化用车组',
        before: `${(oldRow.fleetGroupsV5 || []).length} 组`,
        after: `${(newRow.fleetGroupsV5 || []).length} 组`,
      });
    }

    if (JSON.stringify(oldRow.operations || {}) !== JSON.stringify(newRow.operations || {})) {
      diffs.push({ kind: 'changed', scope: newRow.name, label: '货物与作业配置' });
    }

    if (JSON.stringify(oldRow.schedule || {}) !== JSON.stringify(newRow.schedule || {})) {
      diffs.push({ kind: 'changed', scope: newRow.name, label: '作业时间轴时段' });
    }
  }

  return diffs;
}
