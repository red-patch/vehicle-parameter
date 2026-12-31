import { DEFAULT_CATALOG, nodeDisplayName, v5Catalog } from './catalog';
import { normalizeFleet } from './legacyFleet';
import { resolveVehicleSpec } from './svgRender';
import type { UrbanDeliveryCatalog, UrbanDeliveryFilter, UrbanDeliveryScenario } from './types';
import { effectiveRouteStatus } from './validation';

export function scenarioMatchesFilterV5(
  s: UrbanDeliveryScenario,
  f: UrbanDeliveryFilter = {},
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): boolean {
  const cat = v5Catalog(catalog);
  if (f.query && f.query.trim()) {
    const q = normalizeFleet(f.query.trim()).replace(/(\d)\s+m/g, '$1m').toLowerCase();
    const vehTexts = (s.fleetGroupsV5 || []).flatMap((g) =>
      (g.vehicles || []).map((v) => resolveVehicleSpec(v, cat).label),
    );
    const hay = [
      s.name,
      s.task,
      s.path,
      s.tier,
      s.mix || '',
      s.fleet || '',
      ...vehTexts,
      ...(s.segments || []).flatMap((seg) => [
        nodeDisplayName(seg.fromNodeId, seg.fromCustomName, cat),
        nodeDisplayName(seg.toNodeId, seg.toCustomName, cat),
      ]),
    ].join(' ');
    const normalizedHay = normalizeFleet(hay).replace(/(\d)\s+m/g, '$1m').toLowerCase();
    if (!normalizedHay.includes(q)) return false;
  }

  if (f.quality) {
    if (f.quality === '有缺项') {
      if (!f.hasGap) return false;
    } else if (f.quality !== s.level) {
      return false;
    }
  }

  if (f.status) {
    const list = s.routes && s.routes.length ? s.routes : [{ status: '待评估' as const }];
    if (!list.some((r) => effectiveRouteStatus(s, r) === f.status)) return false;
  }

  if (f.vehicleTemplateId) {
    const hit = (s.fleetGroupsV5 || []).some((g) =>
      (g.vehicles || []).some((v) => v.templateId === f.vehicleTemplateId),
    );
    if (!hit) return false;
  }

  if (f.partId) {
    const hit = (s.fleetGroupsV5 || []).some((g) =>
      (g.vehicles || []).some((v) => (v.parts || []).includes(f.partId!)),
    );
    if (!hit) return false;
  }

  return true;
}

export function sortScenariosV5(
  list: readonly UrbanDeliveryScenario[],
  sortKey: string,
): UrbanDeliveryScenario[] {
  if (!sortKey) return [...list];
  return [...list].sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    const an = typeof av === 'number' && Number.isFinite(av) ? av : av === '' || av === null || av === undefined ? -1 : Number(av);
    const bn = typeof bv === 'number' && Number.isFinite(bv) ? bv : bv === '' || bv === null || bv === undefined ? -1 : Number(bv);
    return (Number.isFinite(bn) ? bn : -1) - (Number.isFinite(an) ? an : -1);
  });
}
