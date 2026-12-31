import { inlineSvgTokensInString } from '../adasScenario/exportUtils';
import { resolveCssColor, type CssStyleReader } from '../adasScenario/svgTheme';
import { nodeDisplayName, v5Esc, v5FindById, v5Valid, V5_RETURN_MODES, V5_TIME_TYPES } from './catalog';
import { usedCatalogSnapshot } from './migration';
import { drawCarV5Svg, renderOpsIconSvg, renderRouteSvg, resolveVehicleSpec } from './svgRender';
import { formatTimeBlockRange, hhmmToMin, splitTimeBlock } from './time';
import type { UrbanDeliveryCatalog, UrbanDeliveryDataset, UrbanDeliveryScenario } from './types';
import { effectiveRouteStatus } from './validation';

function buildInlineReportCss(styleReader?: CssStyleReader): string {
  const c = (varExpr: string) => resolveCssColor(varExpr, styleReader, 'currentColor');
  return `
    :root {
      color-scheme: light;
      --surface-1: ${c('var(--surface-1)')};
      --surface-2: ${c('var(--surface-2)')};
      --surface-3: ${c('var(--surface-3)')};
      --text-1: ${c('var(--text-1)')};
      --text-2: ${c('var(--text-2)')};
      --text-3: ${c('var(--text-3)')};
      --brand: ${c('var(--brand)')};
      --brand-weak: ${c('var(--brand-weak)')};
      --brand-border: ${c('var(--brand-border)')};
      --info: ${c('var(--info)')};
      --info-weak: ${c('var(--info-weak)')};
      --info-text: ${c('var(--info-text)')};
      --success: ${c('var(--success)')};
      --success-weak: ${c('var(--success-weak)')};
      --success-text: ${c('var(--success-text)')};
      --warning: ${c('var(--warning)')};
      --warning-weak: ${c('var(--warning-weak)')};
      --warning-text: ${c('var(--warning-text)')};
      --danger: ${c('var(--danger)')};
      --danger-weak: ${c('var(--danger-weak)')};
      --danger-text: ${c('var(--danger-text)')};
      --border-default: ${c('var(--border-default)')};
      --border-strong: ${c('var(--border-strong)')};
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; background: var(--surface-1); color: var(--text-1); font-size: 13px; line-height: 1.5; }
    header { background: var(--surface-2); border-bottom: 1px solid var(--border-default); padding: 14px 24px; position: sticky; top: 0; z-index: 10; }
    header h1 { margin: 0; font-size: 18px; display: flex; align-items: center; gap: 8px; }
    header p { margin: 4px 0 0; font-size: 12px; color: var(--text-3); }
    main { padding: 20px 24px; max-width: 1480px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
    .card { background: var(--surface-2); border: 1px solid var(--border-default); border-radius: 8px; padding: 16px; }
    .sheet { overflow-x: auto; background: var(--surface-2); border: 1px solid var(--border-default); border-radius: 8px; }
    table { border-collapse: collapse; width: 100%; min-width: 1120px; table-layout: fixed; }
    th, td { border-bottom: 1px solid var(--border-default); padding: 10px 12px; vertical-align: top; text-align: left; }
    thead th { background: var(--surface-3); font-weight: 600; font-size: 12px; }
    .row-title { font-weight: 600; font-size: 12px; color: var(--text-1); }
    .sub { color: var(--text-3); font-size: 11px; margin-top: 2px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--border-default); background: var(--surface-3); color: var(--text-2); font-size: 11px; white-space: nowrap; }
    .chip.ok { background: var(--success-weak); color: var(--success-text); border-color: var(--success); }
    .chip.warn { background: var(--warning-weak); color: var(--warning-text); border-color: var(--warning); }
    .chip.info { background: var(--info-weak); color: var(--info-text); border-color: var(--info); }
    .chip.brand { background: var(--brand-weak); color: var(--brand); border-color: var(--brand-border); }
    .ud-route-svg { width: 100%; max-width: 280px; height: auto; display: block; }
    .veh-row { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
    .veh-row svg { width: 92px; height: auto; flex: none; }
    .tl-bar { position: relative; height: 12px; border-radius: 2px; background: var(--surface-3); overflow: hidden; border: 1px solid var(--border-default); margin: 4px 0; }
    .tl-seg { position: absolute; top: 0; bottom: 0; }
    .tl-seg.drive { background: var(--brand); }
    .tl-seg.load { background: var(--text-2); opacity: 0.72; }
    .tl-seg.wait { background: var(--info); opacity: 0.55; }
    .tl-seg.charge { background: var(--success); }
    .axis { display: flex; justify-content: space-between; font-size: 10px; color: var(--text-3); font-family: monospace; }
    .barline { position: relative; height: 8px; background: var(--surface-3); margin: 6px 0 3px; border-radius: 2px; overflow: hidden; }
    .barline i { display: block; height: 4px; background: var(--text-2); }
    .barline i + i { height: 3px; background: var(--brand); margin-top: 1px; }
    .ops-item { display: inline-flex; align-items: center; gap: 3px; padding: 1px 6px; border: 1px solid var(--border-default); border-radius: 4px; font-size: 11px; margin: 2px 4px 2px 0; }
    .ops-item svg { width: 12px; height: 12px; color: var(--brand); }
    .detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; margin-top: 10px; }
    .detail-box { border: 1px solid var(--border-default); border-radius: 6px; padding: 10px 12px; background: var(--surface-1); }
    .detail-box h4 { margin: 0 0 6px; font-size: 12px; color: var(--brand); }
  `;
}

function renderTimelineHtml(s: UrbanDeliveryScenario): string {
  const blocks = s.schedule?.blocks || [];
  if (!blocks.length) {
    return s.window ? `<div>${v5Esc(s.window)}</div>` : '<span class="sub">待采集</span>';
  }
  const segs: Array<{ fromMin: number; toMin: number; type: string }> = [];
  let hasOvernight = false;
  const labels: string[] = [];
  for (const b of blocks) {
    const startMin = hhmmToMin(b.start);
    const endMin = hhmmToMin(b.end);
    if (b.overnight || endMin < startMin) hasOvernight = true;
    for (const seg of splitTimeBlock(b)) {
      segs.push({ ...seg, type: b.type });
    }
    const r = formatTimeBlockRange(b);
    if (r) {
      const name = V5_TIME_TYPES.find((t) => t.id === b.type)?.name || b.type;
      labels.push(`${name} ${r}`);
    }
  }
  const bars = segs
    .map((seg) => {
      const left = (seg.fromMin / 1440) * 100;
      const width = Math.max(0.8, ((seg.toMin - seg.fromMin) / 1440) * 100);
      return `<i class="tl-seg ${v5Esc(seg.type)}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></i>`;
    })
    .join('');
  return `<div>${v5Esc(s.window || labels[0] || '')}${hasOvernight ? ' <span class="chip warn">跨午夜</span>' : ''}</div><div class="tl-bar">${bars}</div><div class="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>`;
}

function renderFleetHtml(
  s: UrbanDeliveryScenario,
  catalog: UrbanDeliveryCatalog,
  compact: boolean,
  styleReader?: CssStyleReader,
): string {
  let drawn = 0;
  return (s.fleetGroupsV5 || [])
    .map((g) => {
      const cars = (g.vehicles || []).map((v) => resolveVehicleSpec(v, catalog));
      const pctText =
        g.pct !== null && g.pct !== undefined ? `${cars.length > 1 ? '合计 ' : ''}${g.pct}%${g.basis ? ` · ${g.basis}` : ''}` : '占比待填';
      const rows = cars
        .map((spec) => {
          let svg = '';
          if (!compact || drawn < 2) {
            svg = inlineSvgTokensInString(drawCarV5Svg(spec, catalog), styleReader);
            if (svg) drawn += 1;
          }
          return `<div class="veh-row">${svg}<div><b>${v5Esc(spec.label)}</b>${spec.partNames.length && !compact ? `<div class="sub">${spec.partNames.map((p) => v5Esc(p)).join(' · ')}</div>` : ''}</div></div>`;
        })
        .join('');
      return `<div><div class="sub">${v5Esc(pctText)}</div>${rows}</div>`;
    })
    .join('');
}

function renderOpsHtml(
  s: UrbanDeliveryScenario,
  catalog: UrbanDeliveryCatalog,
  styleReader?: CssStyleReader,
): string {
  const ops = s.operations;
  const pkgs = [
    ...(ops.packageIds || []).map((id) => {
      const item = v5FindById(catalog.packages, id);
      return `<span class="ops-item">${inlineSvgTokensInString(renderOpsIconSvg(item?.icon), styleReader)}${v5Esc(item?.name || id)}</span>`;
    }),
    ...(ops.customPackages || []).map((n) => `<span class="ops-item">${v5Esc(n)}</span>`),
  ].join('');
  const tools = [
    ...(ops.handlingToolIds || []).map((id) => {
      const item = v5FindById(catalog.handlingTools, id);
      return `<span class="ops-item">${inlineSvgTokensInString(renderOpsIconSvg(item?.icon), styleReader)}${v5Esc(item?.name || id)}</span>`;
    }),
    ...(ops.customHandlingTools || []).map((n) => `<span class="ops-item">${v5Esc(n)}</span>`),
  ].join('');
  return `<div>${pkgs}</div><div>${tools}</div>`;
}

export function buildOfflineShowcaseHtml(
  dataset: UrbanDeliveryDataset,
  version: number,
  styleReader?: CssStyleReader,
): string {
  const catalog = usedCatalogSnapshot(dataset);
  const rows = dataset.rows || [];
  const css = buildInlineReportCss(styleReader);
  const modeMap = new Map<string, string>(catalog.routeModes.map((m) => [m.id, m.name]));
  const retMap = new Map<string, string>(V5_RETURN_MODES.map((m) => [m.id, m.name]));

  const headerCells = rows
    .map(
      (s, i) =>
        `<th><div><span class="chip brand">${String(i + 1).padStart(2, '0')}</span> <span class="chip">${v5Esc(s.level)}</span></div><div style="margin-top:4px;font-size:13px">${v5Esc(s.name)}</div><div class="sub">${v5Esc(s.task)}</div></th>`,
    )
    .join('');

  const matrixRows: Array<[string, (s: UrbanDeliveryScenario) => string]> = [
    [
      '运输路径',
      (s) =>
        `<div class="sub">${v5Esc(s.tier)}</div>${inlineSvgTokensInString(renderRouteSvg(s, catalog, true), styleReader)}<div><b>${v5Esc(s.stopType || '待采集')}</b></div><div class="sub">${v5Esc(s.back)}</div>`,
    ],
    ['作业时间', (s) => renderTimelineHtml(s)],
    [
      '日均里程',
      (s) => {
        const d = v5Valid(s.daily) ? `${v5Esc(s.daily)} km` : '待采集';
        const t = v5Valid(s.trip) ? `${v5Esc(s.trip)} km` : '待采集';
        const r = v5Valid(s.radius) ? `${v5Esc(s.radius)} km` : '待采集';
        const pct = (v: number | null) => (v === null ? 0 : Math.max(0, Math.min(100, v / 3)));
        return `<div><b>${d}</b> · 半径 ${r}</div><div class="barline">${s.daily !== null ? `<i style="width:${pct(s.daily)}%"></i>` : ''}${s.trip !== null ? `<i style="width:${pct(s.trip)}%"></i>` : ''}</div><div class="sub">单趟 ${t}</div>`;
      },
    ],
    [
      '行驶 / 停靠',
      (s) =>
        v5Valid(s.dwell)
          ? `<div><b>${v5Esc(s.stops)}</b> · ${v5Esc(s.dwellMinutes ?? s.minutes)}</div><div class="sub">行驶 ${Number((100 - Number(s.dwell)).toFixed(2))}% · 停靠 ${v5Esc(s.dwell)}%</div>`
          : '<span class="sub">待采集</span>',
    ],
    ['现用车型', (s) => renderFleetHtml(s, catalog, true, styleReader)],
    ['货物与作业', (s) => renderOpsHtml(s, catalog, styleReader)],
    [
      '无人车切入',
      (s) =>
        (s.routes || [])
          .map((r) => {
            const st = effectiveRouteStatus(s, r);
            const cls = st === '直接可切' ? 'ok' : st === '需核实卸货责任' ? 'warn' : 'info';
            return `<div style="margin-bottom:4px"><div><b>${v5Esc(r.from)} → ${v5Esc(r.to)}</b></div><span class="chip ${cls}">${v5Esc(st)}</span></div>`;
          })
          .join('') || '<span class="chip">待评估</span>',
    ],
  ];

  const bodyHtml = matrixRows
    .map(
      ([label, renderCell]) =>
        `<tr><td class="row-title">${v5Esc(label)}</td>${rows.map((s) => `<td>${renderCell(s)}</td>`).join('')}</tr>`,
    )
    .join('');

  const detailSections = rows
    .map((s, idx) => {
      const segList = (s.segments || [])
        .map((seg) => {
          const fn = nodeDisplayName(seg.fromNodeId, seg.fromCustomName, catalog);
          const tn = nodeDisplayName(seg.toNodeId, seg.toCustomName, catalog);
          return `<div><b>${v5Esc(fn)} → ${v5Esc(tn)}</b> <span class="chip info">${v5Esc(modeMap.get(seg.mode) || seg.mode)}</span> ${seg.returnMode && seg.returnMode !== 'unknown' ? `<span class="chip">${v5Esc(retMap.get(seg.returnMode) || seg.returnMode)}</span>` : ''}</div>`;
        })
        .join('');
      const caseList = (s.cases || [])
        .map((c) => `<div class="sub"><b>${v5Esc(c.caseId)}</b>（${v5Esc(c.region)}）— ${v5Esc(c.insight)}</div>`)
        .join('');
      return `<section class="card">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span class="chip brand">${String(idx + 1).padStart(2, '0')}</span><h2 style="margin:0;font-size:16px">${v5Esc(s.name)}</h2><span class="chip">${v5Esc(s.level)}</span></div>
        <div class="sub" style="margin-top:4px">${v5Esc(s.tier)} · ${v5Esc(s.task)}</div>
        <div class="detail-grid">
          <div class="detail-box"><h4>01 运输链路</h4>${inlineSvgTokensInString(renderRouteSvg(s, catalog, false), styleReader)}${segList}</div>
          <div class="detail-box"><h4>02 现用运力</h4>${renderFleetHtml(s, catalog, false, styleReader)}</div>
          <div class="detail-box"><h4>03 货物与作业</h4>${renderOpsHtml(s, catalog, styleReader)}<div class="sub">${v5Esc(s.role)}</div></div>
          <div class="detail-box"><h4>04 证据与缺口</h4><div class="sub">${v5Esc(s.source)}</div>${caseList}${s.gap ? `<div class="chip warn" style="margin-top:6px;white-space:normal">${v5Esc(s.gap)}</div>` : ''}</div>
        </div>
      </section>`;
    })
    .join('');

  const payload = {
    format: 5,
    version,
    date: dataset.date,
    catalog,
    extra: dataset.extra || [],
    rows,
  };
  const serializedPayload = JSON.stringify(payload).replaceAll('<', '\\u003c');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>城配场景库 · 离线展示 v${v5Esc(version)}</title>
  <style>${css}</style>
</head>
<body>
  <header>
    <h1>城配场景库 <span class="chip brand">离线展示 v${v5Esc(version)}</span></h1>
    <p>发布日期：${v5Esc(dataset.date || '未记录')} · 共 ${rows.length} 个城配场景 · 已内嵌所用标准库快照（标准库 v${v5Esc(catalog.version)}）</p>
  </header>
  <main>
    <div class="sheet">
      <table>
        <colgroup><col style="width:128px">${rows.map(() => '<col>').join('')}</colgroup>
        <thead><tr><th>对比维度</th>${headerCells}</tr></thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    </div>
    ${detailSections}
  </main>
  <script>window.VPW_URBAN_DELIVERY_REPORT = ${serializedPayload};</script>
</body>
</html>`;
}
