import { ASSET_SCALE, LEGACY_PROFILES, NODE_GLYPHS, OPS_ICONS } from './assets';
import { DEFAULT_CATALOG, nodeDisplayName, v5Catalog, v5Esc, v5FindById } from './catalog';
import type {
  ResolvedVehicleSpec,
  UrbanDeliveryCatalog,
  UrbanDeliveryScenario,
  VehicleConfigV5,
} from './types';

function expandCoords(tpl: string | undefined, x: number, y: number): string {
  return String(tpl || '').replace(/\{(x|y)([+-][\d.]+)?\}/g, (_, axis: string, delta?: string) => {
    const baseVal = axis === 'x' ? x : y;
    return String(baseVal + (delta ? Number(delta) : 0));
  });
}

export function renderGlyphByKey(glyphKey: string, x: number, y: number): string {
  const glyph = NODE_GLYPHS[glyphKey] || NODE_GLYPHS.custom;
  return (glyph?.primitives || [])
    .map((p) => {
      const fill = p.fill || 'none';
      const stroke = p.stroke || 'none';
      const sw = p.sw || 1.4;
      if (p.tag === 'rect') {
        const rx = p.rx ? ` rx="${p.rx}"` : '';
        return `<rect x="${x + (p.dx ?? 0)}" y="${y + (p.dy ?? 0)}" width="${p.w ?? 10}" height="${p.h ?? 10}"${rx} fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      if (p.tag === 'circle') {
        return `<circle cx="${x + (p.dx ?? 0)}" cy="${y + (p.dy ?? 0)}" r="${p.r ?? 5}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      if (p.tag === 'polygon') {
        return `<polygon points="${expandCoords(p.points, x, y)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      return `<path d="${expandCoords(p.d, x, y)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
    })
    .join('');
}

export function renderNodeGlyph(
  nodeId: string,
  x: number,
  y: number,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): string {
  const iconType = v5FindById(catalog.nodes, nodeId)?.icon || 'custom';
  return renderGlyphByKey(iconType, x, y);
}

export function renderOpsIconSvg(icon?: string): string {
  const path = OPS_ICONS[icon || 'custom'] || OPS_ICONS.custom;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

export function resolveVehicleSpec(
  v: VehicleConfigV5,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): ResolvedVehicleSpec {
  const cat = v5Catalog(catalog);
  const tpl = v5FindById(cat.vehicles, v.templateId);
  const body = v.bodyOverride || tpl?.body || '';
  const hasOwnLength = v.lengthM !== null && v.lengthM !== undefined && String(v.lengthM) !== '';
  const lengthM = hasOwnLength
    ? Number(v.lengthM)
    : tpl && typeof tpl.lengthM === 'number'
      ? tpl.lengthM
      : null;
  const lengthType = v.lengthType || tpl?.lengthType || (lengthM ? '标称规格' : '');
  const partIds = Array.isArray(v.parts) ? v.parts : [];
  const partKeywords: string[] = [];
  const partNames: string[] = [];

  for (const pid of partIds) {
    const p = v5FindById(cat.parts, pid);
    if (p) {
      partKeywords.push(p.keyword || p.name);
      partNames.push(p.name);
    } else {
      partKeywords.push(pid);
      partNames.push(pid);
    }
  }

  const customParts = Array.isArray(v.customParts) ? v.customParts.filter(Boolean) : [];
  const label =
    (v.customName && String(v.customName).trim()) ||
    tpl?.name ||
    (lengthM ? `${lengthM} m ${body || '车型'}` : '未命名车型');

  return {
    id: v.id,
    templateId: v.templateId || '',
    label,
    body,
    lengthM: lengthM !== null && Number.isFinite(lengthM) ? lengthM : null,
    lengthType,
    displayWidth: tpl?.displayWidth ?? null,
    parts: partKeywords,
    partIds,
    partNames,
    customParts,
  };
}

export function drawCarBySpecSvg(spec: ResolvedVehicleSpec): string {
  if (!spec.body) return '';
  const has = (k: string) => spec.parts.includes(k);
  const van = spec.body === '厢式车';
  const robot = spec.body === '无人车';
  const cold = has('冷机') || has('双温') || has('冷藏') || has('冷冻');
  const x = 22;
  const w = spec.lengthM
    ? Math.min(ASSET_SCALE.maxWidth, Math.max(ASSET_SCALE.minWidth, spec.lengthM * ASSET_SCALE.pxPerMeter))
    : spec.displayWidth
      ? spec.displayWidth
      : robot
        ? 68
        : /微面/.test(spec.label)
          ? 72
          : /中面|小卡/.test(spec.label)
            ? 88
            : 110;
  const end = x + w;
  const front = end + (robot ? 0 : 39);
  const y = has('高容') ? 7 : has('低顶') ? 25 : van && !has('高顶') ? 20 : 15;
  const bodyFill = cold ? 'var(--info-weak)' : 'var(--surface-2)';
  const wheel = (a: number) =>
    `<circle cx="${a}" cy="60" r="9" fill="var(--surface-2)"/><circle cx="${a}" cy="60" r="3.6" fill="var(--surface-2)"/>`;
  const accent = 'var(--brand)';
  const labelText = v5Esc(spec.label);

  const chassisBody = robot
    ? `<rect x="22" y="18" width="${w}" height="37" rx="6" fill="${bodyFill}"/><path d="M32 24h${Math.max(20, w - 20)}v23H32zM${22 + w / 2} 24v23M${22 + w / 2 - 8} 14h16" stroke="${accent}"/>`
    : van
      ? `<path d="M22 55V${y + 6}Q22 ${y} 28 ${y}H${end - 6}Q${end} ${y} ${end + 3} ${y + 6}L${front - 9} 40L${front} 44V55Z" fill="${bodyFill}"/><path d="M${end} 39V${y + 5}l24 ${34 - y}Z" fill="var(--surface-3)"/><path d="M${end - 5} ${y + 3}V54"/>`
      : `<rect x="22" y="${spec.body === '平板' ? 51 : spec.body === '栏板' ? 36 : y}" width="${w}" height="${spec.body === '平板' ? 4 : spec.body === '栏板' ? 19 : 55 - y}" fill="${bodyFill}"/><g transform="translate(${end + 4} 0)"><path d="M0 55V23H23L35 40V55Z" fill="var(--surface-2)"/><path d="M5 28H21L29 39H5Z" fill="var(--surface-3)"/><path d="M5 45h7"/></g>`;

  const partsOverlay = `<g stroke="${accent}" stroke-width="1.65">
    ${has('尾板') ? '<path d="M18 32h-5v26h14" stroke-width="3"/>' : ''}
    ${cold ? `<rect x="${end - 25}" y="${y - 7}" width="20" height="7" fill="var(--surface-2)"/><path d="M${end - 21} ${y - 3.5}h12"/>` : ''}
    ${has('双温') || has('隔板') ? `<path d="M${x + w / 2} ${y}V55" stroke-dasharray="4 3"/>` : ''}
    ${has('侧门') || van ? `<rect x="${end - 36}" y="${y + 5}" width="26" height="${45 - y}"/>` : ''}
    ${has('高容') ? `<path d="M22 3H${end}"/>` : ''}
  </g>`;

  return `<svg viewBox="${ASSET_SCALE.viewBox}" role="img" aria-label="${labelText}侧视示意" fill="none" stroke="var(--text-1)" stroke-linejoin="round" stroke-width="1.9"><path d="M10 70H226" stroke="var(--border-strong)" stroke-width="1.2"/>${chassisBody}<path d="M22 55H${front}" stroke-width="${has('重载') ? 4 : 2}"/>${partsOverlay}${wheel(x + Math.min(w * 0.25, 34))}${wheel(front - 17)}</svg>`;
}

export function drawCarV5Svg(
  v: VehicleConfigV5 | ResolvedVehicleSpec,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
): string {
  const spec = 'partIds' in v ? v : resolveVehicleSpec(v, catalog);
  return drawCarBySpecSvg(spec);
}

export function drawLegacyCarSvg(key: string): string {
  if (!Object.hasOwn(LEGACY_PROFILES, key)) return '';
  const p = LEGACY_PROFILES[key];
  const left = p.short ? 32 : p.lift ? 25 : 17;
  const right = p.short ? 131 : 144;
  const axle = p.short ? 58 : 51;
  const front = p.van ? 150 : right + 22;
  const top = p.top ?? 15;
  const wheel = (wx: number, wr: number) =>
    `<circle cx="${wx}" cy="${68 - wr}" r="${wr}" fill="var(--surface-2)"/><circle cx="${wx}" cy="${68 - wr}" r="${wr * 0.42}" stroke-width="1.15"/>`;
  const feature = 'var(--brand)';
  const cold = 'var(--info)';
  const shell = p.van
    ? `<path d="M25 58V26Q25 22 30 22H126Q130 22 134 25L154 39L172 44L174 58Z" fill="var(--surface-2)"/><path d="M127 27H130L147 39H127Z" fill="var(--surface-3)" stroke-width="1.2"/><path d="M119 25V54M72 28H113V53H72Z" stroke-width="1" stroke="${feature}"/><path d="M103 40h6M123 43h5" stroke-width="1.6"/><path d="M22 16H177" stroke="${feature}" stroke-dasharray="4 3" stroke-width="1"/>`
    : `<rect x="${left}" y="${top}" width="${right - left}" height="${55 - top}" fill="${p.reefer ? 'var(--info-weak)' : 'var(--surface-2)'}"/><g transform="translate(${right + 4} 0)"><path d="M0 55V24H24L36 40V55Z" fill="var(--surface-2)"/><path d="M5 28H22L30 39H5Z" fill="var(--surface-3)" stroke-width="1.2"/><path d="M5 44H10" stroke-width="1.25"/></g><path d="M${left} 55H${right + 40}" stroke-width="${p.reinforced ? 3 : 1.6}"/>${p.ribs ? '<path d="M49 11V53M81 11V53M113 11V53" stroke="var(--border-default)" stroke-width="1"/><path d="M17 5H144M17 3v4M144 3v4" stroke="var(--brand)" stroke-width="1"/>' : ''}${p.lift ? `<path d="M21 33H15V58H28" stroke="${feature}" stroke-width="2"/><path d="M31 51V31H62V51ZM69 51V31H100V51ZM107 51V31H138V51Z" stroke-dasharray="3 2" stroke="var(--border-strong)" stroke-width="1"/>` : ''}${p.reefer ? `<rect x="${right - 23}" y="${top - 8}" width="22" height="8" fill="var(--surface-2)" stroke="${cold}" stroke-width="1.4"/><path d="M${right - 19} ${top - 4}h13" stroke="${cold}" stroke-width="1"/>` : ''}${p.divider ? `<path d="M81 18V54" stroke="${cold}" stroke-dasharray="4 2"/>` : ''}${p.reinforced ? `<path d="M18 50H142M30 58Q51 66 72 58M34 62Q51 68 68 62" stroke="${feature}" stroke-width="1.5"/>` : ''}`;
  const r = p.reinforced ? 10 : p.van || p.short ? 8 : 9;
  return `<svg role="img" aria-label="${v5Esc(p.label)}侧视示意" viewBox="0 0 200 74" fill="none" stroke="var(--text-1)" stroke-linejoin="round" stroke-width="1.65"><path d="M10 69H190" stroke="var(--border-strong)" stroke-width="1"/>${shell}${wheel(axle, r)}${wheel(front, r)}</svg>`;
}

export function renderRouteSvg(
  scenario: Pick<UrbanDeliveryScenario, 'segments'>,
  catalog: UrbanDeliveryCatalog = DEFAULT_CATALOG,
  compact = false,
): string {
  const cat = v5Catalog(catalog);
  const segs = Array.isArray(scenario.segments) ? scenario.segments : [];
  if (!segs.length) return '';

  const nodeChain: Array<{ id: string; name: string }> = [];
  segs.forEach((seg, i) => {
    const fn = nodeDisplayName(seg.fromNodeId, seg.fromCustomName, cat) || '未命名起点';
    const tn = nodeDisplayName(seg.toNodeId, seg.toCustomName, cat) || '未命名终点';
    if (i === 0) nodeChain.push({ id: seg.fromNodeId, name: fn });
    nodeChain.push({ id: seg.toNodeId, name: tn });
  });

  const w = 280;
  const pad = compact ? 18 : 36;
  const step = nodeChain.length > 1 ? (w - pad * 2) / (nodeChain.length - 1) : 0;
  const y = 20;

  const edgesSvg = segs
    .map((seg, i) => {
      const x1 = pad + i * step;
      const x2 = pad + (i + 1) * step;
      const mid = (x1 + x2) / 2;
      const hasLoop =
        seg.mode === 'loop' ||
        seg.returnMode === 'loaded' ||
        seg.returnMode === 'cage' ||
        seg.returnMode === 'loop';
      let main = `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="var(--brand)" stroke-width="2"/>`;
      if (seg.mode === 'multi_drop') {
        const dots = Math.min(Number(seg.count) || 3, 5);
        main += Array.from(
          { length: dots },
          (_, k) =>
            `<circle cx="${x1 + ((x2 - x1) * (k + 1)) / (dots + 1)}" cy="${y}" r="2.2" fill="var(--surface-2)" stroke="var(--brand)" stroke-width="1.4"/>`,
        ).join('');
      } else if (seg.mode === 'multi_pickup') {
        main = `<path d="M${x1} ${y - 7}Q${mid} ${y} ${x2} ${y}M${x1} ${y + 7}Q${mid} ${y} ${x2} ${y}" stroke="var(--brand)" stroke-width="1.4" fill="none"/>`;
      }
      const arc = hasLoop
        ? `<path d="M${x2 - 4} ${y + 5}C${x2 - 4} ${y + 20} ${x1 + 4} ${y + 20} ${x1 + 4} ${y + 6}" fill="none" stroke="var(--info)" stroke-width="1.2" stroke-dasharray="3 2"/>`
        : '';
      return main + arc;
    })
    .join('');

  const nodesSvg = nodeChain
    .map((n, i) => {
      const nx = pad + i * step;
      const label = n.name.length > 7 ? `${n.name.slice(0, 7)}…` : n.name;
      return (
        renderNodeGlyph(n.id, nx, y, cat) +
        (compact
          ? ''
          : `<text x="${nx}" y="46" text-anchor="middle" font-size="11" fill="var(--text-2)">${v5Esc(label)}</text>`)
      );
    })
    .join('');

  return `<svg class="ud-route-svg" viewBox="0 0 ${w} ${compact ? 38 : 54}" role="img" aria-label="运输链路示意">${edgesSvg}${nodesSvg}</svg>`;
}
