// 货箱设计多格式导出：矢量 SVG、高清 PNG、打印级 HTML/PDF 报告、多工作表 Excel、独立离线交互 HTML
// 所有颜色统一取自 src/design-tokens/domains.js，零硬编码裸色值；PDF 沿用 reportExport.ts @media print 约定。

import { buildDrawingSvg } from './drawing';
import * as XLSX from 'xlsx';
import { getCargoPalette } from '../../design-tokens';
import { buildReportHtmlDocument, escapeHtml, formatReportTimestamp } from '../reportExport';
import { computeChassisPreview, resolveBoxGeometry } from './boxModel';
import { buildComparisonColumns, COMPARISON_ROWS } from './comparison';
import { evaluateOpeningMetrics, getFaceDimensions, getStaticClearUv } from './doorKinematics';
import { computeMeasurementReport, solveMaxInscribedCuboid } from './measurements';
import { sanitizeSchemeForExport } from './storage';
import type {
  AnnotationPreset,
  CargoScheme,
  CargoViewMode,
  SliceState,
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
  options?: {
    isDark?: boolean;
    preset?: AnnotationPreset;
    slice?: SliceState;
    width?: number;
    height?: number;
    showChassis?: boolean;
  },
): string {
  if (view === 'summary' || view === 'section_x' || view === 'section_y' || view === 'section_z') {
    return buildDrawingSvg(scheme, view, options);
  }
  const pal = getCargoPalette(Boolean(options?.isDark));
  const boxGeo = resolveBoxGeometry(scheme.box);
  const preset = options?.preset ?? scheme.annotationPreset;
  const W = options?.width ?? 760;
  const H = options?.height ?? 440;
  const pad = 64;
  const showDims = preset !== 'clean';
  const showDetail = preset === 'detailed' || preset === 'custom';
  const openings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo));

  const els: string[] = [];
  els.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${pal.canvasBg}" rx="6"/>`);

  const titleMap: Record<typeof view, string> = {
    left: '左视图（车尾←→车头）',
    right: '右视图（车头←→车尾）',
    rear: '后视图（左←→右）',
    front: '前视图（右←→左）',
    top: '俯视图（车头←→车尾）',
    unfold: '展开图（同尺度）',
  };
  if (showDims) {
    els.push(`<text x="16" y="24" fill="${pal.textPrimary}" font-size="13" font-weight="600">${escapeHtml(scheme.name)} · ${escapeHtml(titleMap[view])}</text>`);
    els.push(`<text x="${W - 16}" y="24" text-anchor="end" fill="${pal.textSecondary}" font-size="11">单位：mm / 视角不改坐标</text>`);
  }

  const drawRect = (x: number, y: number, w: number, h: number, fill: string, stroke: string, dash?: string, sw = 1.2) => {
    const dAttr = dash ? ` stroke-dasharray="${dash}"` : '';
    els.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dAttr}/>`);
  };

  const drawDimLine = (x1: number, y1: number, x2: number, y2: number, label: string, color = pal.dimLine) => {
    if (!showDims) return;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    els.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="1"/>`);
    const tw = Math.max(36, label.length * 6.8 + 10);
    els.push(`<rect x="${(mx - tw / 2).toFixed(1)}" y="${(my - 9).toFixed(1)}" width="${tw.toFixed(1)}" height="18" rx="3" fill="${pal.dimLabelBg}"/>`);
    els.push(`<text x="${mx.toFixed(1)}" y="${(my + 4).toFixed(1)}" text-anchor="middle" fill="${pal.textPrimary}" font-size="11">${escapeHtml(label)}</text>`);
  };

  if (view === 'unfold') {
    const L = boxGeo.outer.length;
    const BW = boxGeo.outer.width;
    const BH = boxGeo.outer.height;
    const totalW = L + BW * 2 + 200;
    const totalH = BH * 2 + BW + 200;
    const scale = Math.min((W - pad * 2) / totalW, (H - pad * 2) / totalH);
    const ox = (W - (BW + L + BW) * scale) / 2;
    const oy = (H - (BH + BW + BH) * scale) / 2;
    const s = (n: number) => n * scale;
    // 顶面中置
    drawRect(ox + s(BW), oy + s(BH), s(L), s(BW), pal.panelInner, pal.panelEdge);
    // 左/右侧
    drawRect(ox + s(BW), oy, s(L), s(BH), pal.panelOuter, pal.panelEdge);
    drawRect(ox + s(BW), oy + s(BH + BW), s(L), s(BH), pal.panelOuter, pal.panelEdge);
    // 前/后面
    drawRect(ox, oy + s(BH), s(BW), s(BH), pal.panelOuter, pal.panelEdge);
    drawRect(ox + s(BW + L), oy + s(BH), s(BW), s(BH), pal.panelOuter, pal.panelEdge);
    if (showDims) {
      els.push(`<text x="${(ox + s(BW + L / 2)).toFixed(1)}" y="${(oy + s(BH + BW / 2)).toFixed(1)}" text-anchor="middle" fill="${pal.textSecondary}" font-size="11">顶面 ${Math.round(L)}×${Math.round(BW)}</text>`);
      els.push(`<text x="${(ox + s(BW + L / 2)).toFixed(1)}" y="${(oy + s(BH / 2)).toFixed(1)}" text-anchor="middle" fill="${pal.textSecondary}" font-size="11">左侧面</text>`);
      els.push(`<text x="${(ox + s(BW + L / 2)).toFixed(1)}" y="${(oy + s(BH + BW + BH / 2)).toFixed(1)}" text-anchor="middle" fill="${pal.textSecondary}" font-size="11">右侧面</text>`);
      els.push(`<text x="${(ox + s(BW / 2)).toFixed(1)}" y="${(oy + s(BH + BH / 2)).toFixed(1)}" text-anchor="middle" fill="${pal.textSecondary}" font-size="11">前面</text>`);
      els.push(`<text x="${(ox + s(BW + L + BW / 2)).toFixed(1)}" y="${(oy + s(BH + BH / 2)).toFixed(1)}" text-anchor="middle" fill="${pal.textSecondary}" font-size="11">后面</text>`);
    }
  } else {
    const face = view === 'top' ? 'roof' : view;
    const f = getFaceDimensions(face, boxGeo);
    const scale = Math.min((W - pad * 2) / Math.max(1, f.outerSpanMm), (H - pad * 2) / Math.max(1, f.outerHeightMm));
    const ox = (W - f.outerSpanMm * scale) / 2;
    const oy = (H + f.outerHeightMm * scale) / 2;
    drawRect(ox, oy - f.outerHeightMm * scale, f.outerSpanMm * scale, f.outerHeightMm * scale, pal.panelOuter, pal.panelEdge, undefined, 2);
    drawRect(
      ox + f.innerOffsetStartMm * scale,
      oy - (f.innerFloorOffsetMm + f.innerHeightMm) * scale,
      f.innerSpanMm * scale,
      f.innerHeightMm * scale,
      pal.panelInner,
      pal.frame,
      '4 3',
      1,
    );

    if (options?.showChassis && scheme.chassisPreview.enabled) {
      const res = computeChassisPreview(boxGeo, scheme.chassisPreview);
      drawDimLine(ox, oy - f.outerHeightMm * scale - 22, ox + f.outerSpanMm * scale, oy - f.outerHeightMm * scale - 22, `整车高 ${Math.round(res.combinedHeightMm)} mm${res.exceedHeightMm > 0 ? `（超 ${Math.round(res.exceedHeightMm)}）` : ''}`, res.exceedHeightMm > 0 ? pal.exceedStroke : pal.standardEnvelope);
    }

    const faceDoors = scheme.doors.filter((d) => d.face === face);
    for (const d of faceDoors) {
      const uv = getStaticClearUv(d, boxGeo);
      const sx = ox + (f.innerOffsetStartMm + uv.struct.uMin) * scale;
      const sy = oy - (f.innerFloorOffsetMm + uv.struct.vMax) * scale;
      const sw = d.structWidthMm * scale;
      const sh = d.structHeightMm * scale;
      drawRect(sx, sy, sw, sh, pal.doorSelectedFill, pal.doorLeafStroke, undefined, 1.6);
      if (showDims) {
        els.push(`<text x="${(sx + sw / 2).toFixed(1)}" y="${(sy + sh / 2).toFixed(1)}" text-anchor="middle" fill="${pal.textPrimary}" font-size="11" font-weight="600">${escapeHtml(d.code)}</text>`);
        if (showDetail) {
          els.push(`<text x="${(sx + sw / 2).toFixed(1)}" y="${(sy + sh / 2 + 14).toFixed(1)}" text-anchor="middle" fill="${pal.textSecondary}" font-size="11">净 ${Math.round(uv.widthMm)}×${Math.round(uv.heightMm)}</text>`);
        }
      }
    }

    drawDimLine(ox, oy + 24, ox + f.outerSpanMm * scale, oy + 24, `外 ${Math.round(f.outerSpanMm)} / 内 ${Math.round(f.innerSpanMm)}`);
    drawDimLine(ox - 28, oy, ox - 28, oy - f.outerHeightMm * scale, `外 ${Math.round(f.outerHeightMm)}`);
    void openings;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${els.join('')}</svg>`;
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
