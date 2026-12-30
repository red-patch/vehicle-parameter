import { projectCargo, type DrawingOptions } from './projection';
// 货箱设计多格式导出：矢量 SVG、高清 PNG、打印级 HTML/PDF 报告、多工作表 Excel、独立离线交互 HTML
// 所有颜色统一取自 src/design-tokens/domains.js，零硬编码裸色值；PDF 沿用 reportExport.ts @media print 约定。

import { buildDrawingSvg } from './drawing';
import * as XLSX from 'xlsx';
import { getCargoPalette } from '../../design-tokens';
import { buildReportHtmlDocument, escapeHtml, formatReportTimestamp } from '../reportExport';
import { resolveBoxGeometry } from './boxModel';
import { buildComparisonColumns, COMPARISON_ROWS } from './comparison';
import { evaluateOpeningMetrics } from './doorKinematics';
import { computeMeasurementReport, solveMaxInscribedCuboid } from './measurements';
import { sanitizeSchemeForExport } from './storage';
import type {
  CargoScheme,
  CargoViewMode,
} from './types';

function fmtDelta(v: number | null, digits = 3): string {
  if (v === null) return '—';
  const sign = v >= 0 ? '+' : '−';
  return `${sign}${Math.abs(v).toFixed(digits)}`;
}

/** 构造指定正投影/剖面/展开的矢量 SVG 字符串（导出报告与打印 PDF 共用） */
export function buildCargoOrthoSvg(
  scheme: CargoScheme,
  view: Exclude<CargoViewMode, '3d'>,
  options?: DrawingOptions,
): string {
  if (view === 'summary' || view === 'section_x' || view === 'section_y' || view === 'section_z') {
    return buildDrawingSvg(scheme, view, options);
  }
  return projectCargo(scheme, view, options).svg;
}

/** 导出 SVG 字符串为高清 PNG Blob */
export async function rasterizeSvgToPng(
  svgString: string,
  scale = 2,
): Promise<Blob> {
  const m = svgString.match(/viewBox="0 0 (\d+) (\d+)"/);
  const w = m ? Number(m[1]) : 760;
  const h = m ? Number(m[2]) : 440;
  const img = new Image();
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e) => reject(e);
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 Canvas 2D 上下文');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function triggerDownloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 单方案打印级尺寸 HTML 报告（沿用 reportExport.ts @media print，经系统打印/另存 PDF） */
export function buildSingleSchemeReportHtml(scheme: CargoScheme): string {
  const boxGeo = resolveBoxGeometry(scheme.box);
  const report = computeMeasurementReport(scheme, boxGeo);
  const cuboid = solveMaxInscribedCuboid(scheme, boxGeo);
  const openings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo));

  const rightSvg = buildCargoOrthoSvg(scheme, 'right', { isDark: false, preset: 'detailed', showChassis: scheme.chassisPreview.enabled });
  const rearSvg = buildCargoOrthoSvg(scheme, 'rear', { isDark: false, preset: 'detailed' });
  const topSvg = buildCargoOrthoSvg(scheme, 'top', { isDark: false, preset: 'detailed' });

  const volRows = report.rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.label)}</td><td>${escapeHtml(r.formulaText)}</td><td style="text-align:right">${r.volumeM3.toFixed(3)}</td><td style="text-align:right">${fmtDelta(r.deltaM3)}</td></tr>`,
    )
    .join('');

  const doorRows = openings
    .map(
      (o) =>
        `<tr><td>${escapeHtml(o.code)}</td><td>${escapeHtml(o.label)}</td><td>${escapeHtml(o.face)}</td><td>${escapeHtml(o.doorType)}</td><td style="text-align:right">${Math.round(o.structWidthMm)}×${Math.round(o.structHeightMm)}</td><td style="text-align:right">${Math.round(o.staticClearWidthMm)}×${Math.round(o.staticClearHeightMm)}</td><td style="text-align:right">${(o.faceAreaRatio * 100).toFixed(1)}%</td></tr>`,
    )
    .join('');

  const bodyHtml = `
    <section class="section">
      <h2>尺寸基准与概述</h2>
      <p>主体内尺寸：${Math.round(boxGeo.inner.length)} × ${Math.round(boxGeo.inner.width)} × ${Math.round(boxGeo.inner.height)} mm ｜ 外尺寸：${Math.round(boxGeo.outer.length)} × ${Math.round(boxGeo.outer.width)} × ${Math.round(boxGeo.outer.height)} mm ｜ 内地板离地高：${Math.round(boxGeo.floorHeightMm)} mm</p>
      <p>测量范围：${escapeHtml(report.scopeLabel)} ｜ 最大可容纳长方体：${Math.round(cuboid.lengthMm)} × ${Math.round(cuboid.widthMm)} × ${Math.round(cuboid.heightMm)} mm（${cuboid.volumeM3.toFixed(3)} m³）</p>
    </section>
    <section class="section">
      <h2>正投影视图（同模型输出）</h2>
      <div style="display:grid;grid-template-columns:1fr;gap:12px">
        ${rightSvg}
        ${rearSvg}
        ${topSvg}
      </div>
    </section>
    <section class="section">
      <h2>门洞与净口明细</h2>
      <div class="table-wrap"><table><thead><tr><th>编号</th><th>名称</th><th>面</th><th>形式</th><th>结构开口(mm)</th><th>静态净口(mm)</th><th>占面比</th></tr></thead><tbody>${doorRows}</tbody></table></div>
    </section>
    <section class="section">
      <h2>内部空间与容积核算</h2>
      <div class="table-wrap"><table><thead><tr><th>口径</th><th>计算式/尺寸(mm)</th><th>结果(m³)</th><th>目标差值(m³)</th></tr></thead><tbody>${volRows}</tbody></table></div>
    </section>`;

  return buildReportHtmlDocument({
    title: `货箱设计尺寸报告 · ${scheme.name}`,
    subtitle: `版本 v${scheme.schemaVersion} · 坐标原点：内前左下角（+X向尾/+Y向右/+Z向上）`,
    metaItems: [
      { label: '方案来源', value: scheme.sourceNote || '—' },
      { label: '驱动模式', value: scheme.box.driveMode },
      { label: '目标容积', value: scheme.measurement.targetVolumeM3 !== null ? `${scheme.measurement.targetVolumeM3} m³` : '未设定' },
    ],
    content: bodyHtml,
    generatedAt: formatReportTimestamp(new Date()),
  });
}

/** 多方案同尺度对比打印 HTML 报告 */
export function buildCompareReportHtml(schemes: CargoScheme[], syncOpenRatio = 0): string {
  const cols = buildComparisonColumns(schemes, schemes[0]?.id, syncOpenRatio);
  const head = cols.map((c) => `<th>${escapeHtml(c.label)}${c.isReference ? '（基准）' : ''}</th>`).join('');
  const bodyRows = COMPARISON_ROWS.map((spec) => {
    const cells = cols
      .map((c) => {
        const val = c[spec.key];
        const text = typeof val === 'number' ? val.toFixed(spec.digits ?? 2) : '—';
        return `<td style="text-align:right">${text}</td>`;
      })
      .join('');
    return `<tr><td>${escapeHtml(spec.label)}（${escapeHtml(spec.unit)}）</td><td>${escapeHtml(spec.note)}</td>${cells}</tr>`;
  }).join('');
  const svgs = schemes
    .map((s) => `<div>${buildCargoOrthoSvg(s, 'right', { isDark: false, preset: 'basic', width: 700, height: 320 })}</div>`)
    .join('');

  return buildReportHtmlDocument({
    title: '货箱设计多方案对比报告',
    subtitle: `对比方案数：${schemes.length} · 同步开度：${Math.round(syncOpenRatio * 100)}%`,
    metaItems: [{ label: '参考基准', value: cols[0]?.label ?? '—' }],
    content: `<section class="section"><h2>侧视对照图</h2>${svgs}</section><section class="section"><h2>量化差异表</h2><div class="table-wrap"><table><thead><tr><th>指标</th><th>口径说明</th>${head}</tr></thead><tbody>${bodyRows}</tbody></table></div></section>`,
    generatedAt: formatReportTimestamp(new Date()),
  });
}

/** 导出多工作表 Excel */
export function exportCargoExcelWorkbook(schemes: CargoScheme[], fileName: string): void {
  const wb = XLSX.utils.book_new();
  const primary = schemes[0];
  if (primary) {
    const geo = resolveBoxGeometry(primary.box);
    const boxRows = [
      { 项: '方案名', 值: primary.name, 单位: '' },
      { 项: '驱动模式', 值: primary.box.driveMode, 单位: '' },
      { 项: '主体内长', 值: geo.inner.length, 单位: 'mm' },
      { 项: '主体内宽', 值: geo.inner.width, 单位: 'mm' },
      { 项: '主体内高', 值: geo.inner.height, 单位: 'mm' },
      { 项: '外长', 值: geo.outer.length, 单位: 'mm' },
      { 项: '外宽', 值: geo.outer.width, 单位: 'mm' },
      { 项: '外高', 值: geo.outer.height, 单位: 'mm' },
      { 项: '地板离地高', 值: geo.floorHeightMm, 单位: 'mm' },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(boxRows), '箱体');

    const doorRows = primary.doors.map((d) => {
      const m = evaluateOpeningMetrics(d, geo);
      return {
        编号: d.code,
        名称: d.label,
        面: d.face,
        形式: d.doorType,
        结构宽: d.structWidthMm,
        结构高: d.structHeightMm,
        静态净宽: m.staticClearWidthMm,
        静态净高: m.staticClearHeightMm,
        有效净宽: m.effectiveClearWidthMm,
        有效净高: m.effectiveClearHeightMm,
        净面积m2: Number(m.staticClearAreaM2.toFixed(3)),
        占面比pct: Number((m.faceAreaRatio * 100).toFixed(1)),
      };
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(doorRows), '门洞与门扇');

    const memberRows = primary.members.map((m) => ({
      名称: m.label,
      类型: m.kind,
      侧别: m.side,
      起X: m.xStartMm,
      止X: m.xEndMm,
      凸深: m.depthMm,
      离地板高: m.zBottomMm,
      自身高: m.heightMm,
      绑定: m.xBinding,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(memberRows), '内部构件');

    const report = computeMeasurementReport(primary, geo);
    const measureRows = report.rows.map((r) => ({
      口径: r.label,
      计算式: r.formulaText,
      结果m3: Number(r.volumeM3.toFixed(3)),
      目标差值m3: r.deltaM3 !== null ? Number(r.deltaM3.toFixed(3)) : '',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(measureRows), '空间测量');
  }

  const cols = buildComparisonColumns(schemes, schemes[0]?.id);
  const cmpRows = COMPARISON_ROWS.map((spec) => {
    const row: Record<string, string | number> = { 指标: `${spec.label} (${spec.unit})`, 口径说明: spec.note };
    cols.forEach((c) => {
      const v = c[spec.key];
      row[c.label] = typeof v === 'number' ? Number(v.toFixed(spec.digits ?? 2)) : '';
    });
    return row;
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cmpRows), '方案对比');
  XLSX.writeFile(wb, fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`);
}

/**
 * 构建零外网 CDN、脱敏、离线可旋转/切视角/切方案/开关门/查看尺寸的独立交互 HTML。
 * 不携带资产库路径、令牌或无关历史版本。
 */
export function buildStandaloneInteractiveHtml(schemes: CargoScheme[]): string {
  const pal = getCargoPalette(false);
  const sanitized = schemes.map((s) => {
    const clean = sanitizeSchemeForExport(s, { stripVersions: true });
    const geo = resolveBoxGeometry(clean.box);
    const report = computeMeasurementReport(clean, geo);
    const cuboid = solveMaxInscribedCuboid(clean, geo);
    return {
      id: clean.id,
      name: clean.name,
      box: { inner: geo.inner, outer: geo.outer, floorHeightMm: geo.floorHeightMm },
      doors: clean.doors.map((d) => {
        const m = evaluateOpeningMetrics(d, geo);
        return {
          code: d.code,
          label: d.label,
          face: d.face,
          doorType: d.doorType,
          xMin: m.xMin,
          xMax: m.xMax,
          yMin: m.yMin,
          yMax: m.yMax,
          zMin: m.zMin,
          zMax: m.zMax,
          staticClearWidthMm: m.staticClearWidthMm,
          staticClearHeightMm: m.staticClearHeightMm,
        };
      }),
      rows: report.rows.map((r) => ({
        label: r.label,
        formula: r.formulaText,
        vol: r.volumeM3.toFixed(3),
        delta: r.deltaM3 !== null ? fmtDelta(r.deltaM3) : '—',
      })),
      cuboid: { l: Math.round(cuboid.lengthMm), w: Math.round(cuboid.widthMm), h: Math.round(cuboid.heightMm), v: cuboid.volumeM3.toFixed(3) },
    };
  });

  const payloadJson = JSON.stringify(sanitized).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>货箱设计离线交互演示</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:${pal.studioBg};color:${pal.textPrimary};display:flex;flex-direction:column;height:100vh}
  header{padding:10px 16px;background:${pal.white};border-bottom:1px solid ${pal.gridMajor};display:flex;gap:12px;align-items:center;flex-wrap:wrap}
  main{flex:1;display:flex;min-height:0}
  canvas{flex:1;min-width:0;cursor:grab;background:${pal.canvasBg}}
  aside{width:310px;border-left:1px solid ${pal.gridMajor};background:${pal.white};padding:12px;overflow:auto;font-size:12px}
  table{width:100%;border-collapse:collapse;margin-top:6px}
  th,td{padding:4px 6px;border-bottom:1px solid ${pal.gridMinor};text-align:left}
  button,select{padding:4px 8px;border:1px solid ${pal.gridMajor};border-radius:6px;background:${pal.white};color:${pal.textPrimary};cursor:pointer}
</style>
</head>
<body>
<header>
  <strong>货箱设计离线交互演示</strong>
  <select id="schemeSel"></select>
  <button id="vIso">3D</button>
  <button id="vRight">右视</button>
  <button id="vRear">后视</button>
  <button id="vTop">俯视</button>
  <label>开度 <input id="openRange" type="range" min="0" max="100" value="0" /> <span id="openVal">0%</span></label>
</header>
<main>
  <canvas id="cv"></canvas>
  <aside id="info"></aside>
</main>
<script>
const DATA = ${payloadJson};
let idx = 0, yaw = -0.7, pitch = 0.42, zoom = 0.14, openRatio = 0, dragging = false, lx = 0, ly = 0;
const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
const sel = document.getElementById('schemeSel'), info = document.getElementById('info');
DATA.forEach((s, i) => { const o = document.createElement('option'); o.value = i; o.textContent = s.name; sel.appendChild(o); });
sel.onchange = () => { idx = Number(sel.value); renderInfo(); draw(); };
document.getElementById('vIso').onclick = () => { yaw = -0.7; pitch = 0.42; draw(); };
document.getElementById('vRight').onclick = () => { yaw = 0; pitch = 0; draw(); };
document.getElementById('vRear').onclick = () => { yaw = -Math.PI/2; pitch = 0; draw(); };
document.getElementById('vTop').onclick = () => { yaw = 0; pitch = Math.PI/2 - 0.02; draw(); };
document.getElementById('openRange').oninput = e => { openRatio = e.target.value / 100; document.getElementById('openVal').textContent = e.target.value + '%'; draw(); };
cv.onpointerdown = e => { dragging = true; lx = e.clientX; ly = e.clientY; };
window.onpointerup = () => dragging = false;
window.onpointermove = e => { if (!dragging) return; yaw += (e.clientX - lx) * 0.008; pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - ly) * 0.008)); lx = e.clientX; ly = e.clientY; draw(); };
window.onresize = () => { resize(); draw(); };
function resize(){ const r = cv.getBoundingClientRect(); cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio; ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0); }
function proj(x, y, z, cx, cy, s){
  const rx = x * Math.cos(yaw) - y * Math.sin(yaw);
  const ry = x * Math.sin(yaw) + y * Math.cos(yaw);
  const pz = z * Math.cos(pitch) - ry * Math.sin(pitch);
  return [cx + rx * s, cy - pz * s];
}
function drawBox(b, cx, cy, s, stroke, fill){
  const pts = [[b[0],b[2],b[4]],[b[1],b[2],b[4]],[b[1],b[3],b[4]],[b[0],b[3],b[4]],[b[0],b[2],b[5]],[b[1],b[2],b[5]],[b[1],b[3],b[5]],[b[0],b[3],b[5]]].map(p=>proj(p[0],p[1],p[2],cx,cy,s));
  const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  ctx.strokeStyle = stroke; ctx.lineWidth = 1.4;
  ctx.beginPath(); edges.forEach(([a,b])=>{ ctx.moveTo(pts[a][0],pts[a][1]); ctx.lineTo(pts[b][0],pts[b][1]); }); ctx.stroke();
  if(fill){ ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(pts[0][0],pts[0][1]); [1,2,3].forEach(i=>ctx.lineTo(pts[i][0],pts[i][1])); ctx.closePath(); ctx.fill(); }
}
function draw(){
  const s = DATA[idx]; const r = cv.getBoundingClientRect();
  ctx.clearRect(0,0,r.width,r.height);
  const L = s.box.inner.length, W = s.box.inner.width, H = s.box.inner.height;
  const cx = r.width / 2, cy = r.height / 2 + 40;
  drawBox([-L/2, L/2, -W/2, W/2, -H/2, H/2], cx, cy, zoom, '${pal.panelEdge}', '${pal.panelOuter}');
  s.doors.forEach(d => {
    const swing = openRatio * 600;
    const x0 = d.xMin - L/2, x1 = d.xMax - L/2, y0 = d.yMin - W/2, y1 = d.yMax - W/2, z0 = d.zMin - H/2, z1 = d.zMax - H/2;
    const dy = d.face === 'right' ? swing : d.face === 'left' ? -swing : 0;
    const dx = d.face === 'rear' ? swing : d.face === 'front' ? -swing : 0;
    drawBox([x0+dx, x1+dx, y0+dy, y1+dy, z0, z1], cx, cy, zoom, '${pal.doorLeafStroke}', '${pal.doorSelectedFill}');
  });
}
function renderInfo(){
  const s = DATA[idx];
  info.innerHTML = '<h3>'+s.name+'</h3>'
    + '<p>内尺寸：'+s.box.inner.length+'×'+s.box.inner.width+'×'+s.box.inner.height+' mm<br/>地板高：'+s.box.floorHeightMm+' mm</p>'
    + '<h4>门洞清单</h4><table><tr><th>编号</th><th>面</th><th>净口(mm)</th></tr>'
    + s.doors.map(d=>'<tr><td>'+d.code+'</td><td>'+d.face+'</td><td>'+Math.round(d.staticClearWidthMm)+'×'+Math.round(d.staticClearHeightMm)+'</td></tr>').join('')
    + '</table><h4>空间与容积</h4><table><tr><th>口径</th><th>m³</th><th>差值</th></tr>'
    + s.rows.map(r=>'<tr><td>'+r.label+'</td><td>'+r.vol+'</td><td>'+r.delta+'</td></tr>').join('')
    + '</table><p>最大可容纳长方体：'+s.cuboid.l+'×'+s.cuboid.w+'×'+s.cuboid.h+' mm ('+s.cuboid.v+' m³)</p>';
}
resize(); renderInfo(); draw();
</script>
</body>
</html>`;
}
