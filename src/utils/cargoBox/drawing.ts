import { compactLabels, memberSchedule } from './sectionLabels';
import { drawChains, sectionChains } from './sectionChains';
import { drawFace, finishes, type DrawingOptions } from './projection';
import {
  hasAnyLockedParam,
  hasAnyUncertainParam,
  listLockedParams,
  listUncertainParams,
} from './paramCertainty';
import { getCargoPalette } from '../../design-tokens';
import { draftingTools, mm, pair, shorten } from './dimensionLines';
import { drawSection } from './sectionDrawing';
import { buildPanels } from './panels';
import { resolveBoxGeometry } from './boxModel';
import { evaluateOpeningMetrics, getStaticClearUv } from './doorKinematics';
import {
  expandInternalSolids,
  computeMeasurementReport,
  computeSectionSlice,
  resolveSchemeScope,
} from './measurements';
import type { AxisKey, CargoScheme, ResolvedBoxGeometry, SliceState } from './types';

const axes = ['x', 'y', 'z'] as const;
const titles = { x: '横剖', y: '纵剖', z: '水平剖' };
const directions = { x: '宽 × 高', y: '长 × 高', z: '长 × 宽' };
const faces = { right: '右视', left: '左视', rear: '后视', front: '前视', roof: '俯视' };
export function sectionRange(scheme: CargoScheme, geo: ResolvedBoxGeometry, axis: AxisKey, slice?: SliceState) {
  const { bounds } = resolveSchemeScope(scheme, geo);
  const min = axis === 'x' ? bounds.minX : 0;
  const max = axis === 'x' ? bounds.maxX : axis === 'y' ? bounds.maxY : bounds.maxZ;
  const requested = slice?.axis === axis ? slice.positionMm : slice?.positions?.[axis];
  const position = Math.min(max, Math.max(min, requested ?? (min + max) / 2));
  return { min, max, position };
}

/** 屏幕、剪贴板、文件共用独立 SVG。单图以测量范围为原点绘制，坐标读数仍相对内厢。 */
export function buildDrawingSvg(
  scheme: CargoScheme,
  view: 'summary' | `section_${AxisKey}`,
  options: DrawingOptions = {},
) {
  const geo = resolveBoxGeometry(scheme.box);
  const pal = getCargoPalette(Boolean(options?.isDark));
  const summary = view === 'summary';
  const preset = options?.preset ?? scheme.annotationPreset;
  const detail = preset === 'detailed' || preset === 'custom';
  const dims = preset !== 'clean';
  const scope = resolveSchemeScope(scheme, geo);
  const report = detail ? computeMeasurementReport(scheme, geo) : null;
  const volume = (key: 'body' | 'geometric') => report?.rows.find((r) => r.key === key)?.volumeM3.toFixed(3);
  const inner = geo.inner;
  const sections = axes
    .filter((axis) => summary || view === 'section_' + axis)
    .map((axis) => computeSectionSlice(scheme, geo, axis, sectionRange(scheme, geo, axis, options?.slice).position));
  const paper = options?.isDark ? pal.studioBg : pal.white;
  const draft = draftingTools(pal, paper);
  const { parts, rect, path, text } = draft;
  const panels = buildPanels(scheme, geo);
  const width = summary ? 2520 : 1260;
  const doors = scheme.doors.map((d) => {
    const vb = scheme.volumeBreakdown;
    const useFallbackSill =
      vb &&
      vb.linkedDoorId === d.id &&
      d.frame.sillHeightMm === 0 &&
      d.frame.bottomMm === 0 &&
      vb.doorSillMm !== 0;
    const resolvedDoor = useFallbackSill
      ? { ...d, frame: { ...d.frame, sillHeightMm: vb.doorSillMm } }
      : d;
    return {
      ...resolvedDoor,
      ...getStaticClearUv(resolvedDoor, geo),
      metrics: evaluateOpeningMetrics(resolvedDoor, geo),
    };
  });
  const solids = expandInternalSolids(scheme, geo).filter(
    (s) => !scheme.members.some((m) => m.id === s.memberId && m.hidden),
  );

  const chains = detail
    ? sections.map((sec) => {
        const layer = draftingTools(pal, paper);
        const chainEnd = drawChains(layer, sectionChains(sec, doors, geo), 668, sec, geo, summary, scheme);
        const end = compactLabels(sec) ? memberSchedule(layer, sec, chainEnd + 24, summary) : chainEnd;
        return { end, svg: layer.parts.join('') };
      })
    : [];
  const tableHeight = detail ? 48 + Math.max(3, doors.length) * 32 : 0;
  const rowHeight = detail
    ? Math.max(724, ...chains.map((layer) => layer.end + 32), summary ? 572 + tableHeight : 550 + doors.length * 48)
    : 636;
  const height = summary ? rowHeight * 2 + 558 : rowHeight + 80;
  const ids = { x: 'A', y: 'B', z: 'C' };
  const real = options.style === 'realistic';
  const lines = pal.gridMajor;
  const ink = pal.dimLine;
  const accent = pal.doorSelected;
  const envelope = `全厢内空  ${pair(inner.length, inner.width)} × ${mm(inner.height)}`;
  const estimated = report?.rows.find((r) => r.key === 'geometric')?.isEstimate;
  const capacity = `${shorten(scope.label, 8)}毛 / 净容积  ${volume('body')} / ${estimated ? '≈' : ''}${volume('geometric')} m³`;
  const sectionTitle = (s: (typeof sections)[number]) =>
    `${ids[s.axis]}–${ids[s.axis]}  ${titles[s.axis]}` +
    (dims ? `    ${s.axis.toUpperCase()}=${mm(s.positionMm)} mm` : '');
  const doorTitle = (d: (typeof doors)[number]) =>
    `${faces[d.face]}  ${shorten(d.code, 7)}   ${pair(d.widthMm, d.heightMm)}`;
  parts.push('<defs>');
  finishes(draft);
  for (const [id, dx, dy] of [
    ['shadeX', 1, 0],
    ['shadeY', 0, 1],
  ]) {
    parts.push(
      `<linearGradient id="${id}" x2="${dx}" y2="${dy}"><stop stop-color="${pal.panelEdge}" stop-opacity=".32"/><stop offset=".06" stop-color="${pal.panelEdge}" stop-opacity="0"/><stop offset=".96" stop-color="${pal.panelEdge}" stop-opacity="0"/><stop offset="1" stop-color="${pal.panelEdge}" stop-opacity=".22"/></linearGradient>`,
    );
  }
  for (const [id, fill, stroke] of [
    ['steel', pal.panelCut, pal.dimMuted],
    ['member', pal.memberRailFill, pal.memberRail],
  ]) {
    parts.push(`<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`);
    rect(0, 0, 6, 6, fill);
    path('M0 0V6', stroke, '', 1.5);
    parts.push('</pattern>');
  }
  const hasUnc = hasAnyUncertainParam(scheme);
  const hasLocked = hasAnyLockedParam(scheme);
  const uncCount = hasUnc ? listUncertainParams(scheme, geo).length : 0;
  const lockedCount = hasLocked ? listLockedParams(scheme, geo).length : 0;
  if (hasUnc) {
    parts.push('<pattern id="uncertain" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">');
    rect(0, 0, 8, 8, pal.obstacleFill);
    path('M0 0V8', pal.warnStroke, '', 1.8);
    parts.push('</pattern>');
  }
  parts.push('</defs>');
  if (dims || summary) rect(16, 16, width - 32, height - 32, 'none', ink, 1.3);
  if (summary) {
    text(46, 66, '货箱汇总图纸', 34, ink, 'start', 650);
    text(370, 65, shorten(scheme.name, 32), 27, ink, 'start', 600, 900);
    if (dims) text(width - 46, 65, '尺寸 mm   /   原点  内厢前左下角   /   各图独立缩放', 23, ink, 'end');
    path(`M16 100H2504 M1260 100v${2 * rowHeight} M16 ${100 + rowHeight}H2504`, ink);
    rect(36, 135, 5, 30, accent);
    text(55, 158, '立体总览', 26, ink, 'start', 650);
    path('M16 185H1244', lines);
    const tableY = 100 + rowHeight - tableHeight - 16;
    if (options.overview)
      parts.push(
        options.overview.replace(
          /width="\d+" height="\d+"/,
          `x="38" y="190" width="1184" height="${tableY - (dims ? 245 : 192)}"`,
        ),
      );
    if (detail) text(1214, 158, 'A  横剖     B  纵剖     C  水平剖', 20, accent, 'end', 600);
    if (dims) text(48, tableY - 18, envelope + (detail ? '      /      ' + capacity : ''), 20, ink, 'start', 500, 1160);
    if (detail) {
      rect(36, tableY, 1190, 34, pal.panelInner);
      path(`M36 ${tableY}h1190 M36 ${tableY + 34}h1190 M641 ${tableY}v${tableHeight}`, lines);
      const columns = [48, 278, 478, 674, 868, 998, 1138];
      const cell = (index: number, row: number, value: string, highlight = false) =>
        text(
          columns[index],
          tableY + 23 + row * 32,
          value,
          18,
          highlight ? accent : ink,
          index === 0 || index === 3 ? 'start' : 'middle',
          row === 0 || highlight ? 650 : 500,
          index === 0 ? 132 : index <= 2 ? 188 : 126,
        );
      ['门洞', '静态净口', '有效净口', '截面 (m²)', '毛面积', '实占', '净面积'].forEach((name, i) => cell(i, 0, name));
      if (!doors.length) cell(0, 1, '无门洞');
      doors.forEach((door, i) => {
        const op = door.metrics;
        cell(0, i + 1, faces[door.face] + '  ' + shorten(door.code, 7));
        cell(1, i + 1, pair(door.widthMm, door.heightMm));
        cell(2, i + 1, pair(op.effectiveClearWidthMm, op.effectiveClearHeightMm), true);
      });
      sections.forEach((sec, i) => {
        cell(3, i + 1, ids[sec.axis] + '  ' + titles[sec.axis]);
        cell(4, i + 1, sec.grossAreaM2.toFixed(3));
        cell(5, i + 1, sec.occupiedAreaM2.toFixed(3));
        cell(6, i + 1, sec.netAreaM2.toFixed(3), true);
      });
    }
  }
  sections.forEach((sec, i) => {
    const ox = summary && i !== 1 ? 1260 : 0;
    const oy = summary ? 100 + (i > 0 ? rowHeight : 0) : 0;
    parts.push(`<g transform="translate(${ox} ${oy})">`);
    if (dims || summary) {
      rect(36, 35, 5, 30, accent);
      text(55, 58, sectionTitle(sec), summary ? 26 : 23, pal.textPrimary, 'start', 650);
      if (!summary) text(405, 58, shorten(scheme.name, 25), 18, pal.textSecondary, 'start', 500, 485);
      if (dims)
        text(
          summary ? 425 : 1222,
          56,
          directions[sec.axis] +
            '    /    ' +
            (sec.axis === 'x' ? '左 → 右' : sec.axis === 'y' ? '前 → 后' : '前 → 后 · 上右下左') +
            (summary ? '' : '    mm'),
          16,
          ink,
          summary ? 'start' : 'end',
        );
      path('M16 85H1244', lines);
    }
    drawSection(
      draft,
      sec,
      geo,
      panels,
      solids,
      doors,
      detail && !summary ? 483 : 630,
      dims ? 370 : 358,
      !dims ? 'clean' : detail ? 'detail' : 'basic',
      real,
      summary,
      scheme,
    );
    if (dims && (hasUnc || hasLocked)) {
      const legendParts: string[] = [];
      if (hasLocked) legendParts.push(`蓝实线 [锁] = 锁死（${lockedCount} 项）`);
      if (hasUnc) legendParts.push(`橙色虚线 = 待定尺寸（${uncCount} 项）`);
      text(
        summary ? 1220 : 1222,
        summary ? 80 : 108,
        legendParts.join('  ·  '),
        14,
        hasUnc ? pal.warnStroke : pal.doorSelected,
        'end',
        600,
      );
    }
    if (dims) {
      const base = rowHeight;
      const a = sec.axis === 'x' ? '净宽' : '净长',
        b = sec.axis === 'z' ? '净宽' : '净高';
      const spans = `主通道   ${a} ${mm(sec.minSpanU)}    /    ${b} ${mm(sec.minSpanV)}`;
      if (!summary) {
        path(`M16 ${base}H1244`, ink);
        text(40, base + 38, spans, 17, accent, 'start', 600);
        text(405, base + 38, envelope, 16, ink);
        if (detail) text(780, base + 38, capacity, 16, ink, 'start', 500, 433);
      } else text(1220, 59, spans, 19, accent, 'end', 600, 400);
    }
    if (detail) {
      parts.push(chains[i].svg);
      if (!summary) {
        path(`M952 85V${rowHeight}`, ink);
        const label = (y: number, str: string) => text(974, y, str, 17, ink, 'start', 600);
        label(118, '剖切位置');
        // 横剖、纵剖看俯视定位，水平剖看侧视定位。
        const planH = sec.axis === 'z' ? inner.height : inner.width;
        const k = Math.min(208 / inner.length, 110 / planH);
        const a = 1098 - (inner.length * k) / 2;
        const b = 217 - (planH * k) / 2;
        const bw = inner.length * k;
        const bh = planH * k;
        rect(a, b, bw, bh, pal.panelInner, ink, 1.4);
        rect(a + 4, b + 4, bw - 8, bh - 8, 'none', lines);
        text(a, 139, '前', 14, pal.textSecondary);
        text(a + bw, 139, '后', 14, pal.textSecondary, 'end');
        const vertical = sec.axis === 'x';
        const px = a + sec.positionMm * k;
        const py = b + bh - sec.positionMm * k;
        path(vertical ? `M${px} ${b - 9}v${bh + 18}` : `M${a - 9} ${py}h${bw + 18}`, accent, '16 3 3 3', 2.4);
        const id = ids[sec.axis];
        for (const [mx, my] of vertical
          ? [
              [px, b - 12],
              [px, b + bh + 12],
            ]
          : [
              [a - 12, py],
              [a + bw + 12, py],
            ]) {
          parts.push(`<circle cx="${mx}" cy="${my}" r="10" fill="${accent}"/>`);
          text(mx, my + 4, id, 13, paper, 'middle', 650);
        }
        text(1098, 306, sectionTitle(sec), 16, accent, 'middle', 600, 252);
        path('M952 317H1244 M952 458H1244', lines);
        label(349, '截面面积');
        ['毛面积', '构件实占', '净面积'].forEach((name, i) => {
          text(974, 380 + i * 30, name, 16, pal.textSecondary);
          text(
            1222,
            380 + i * 30,
            [sec.grossAreaM2, sec.occupiedAreaM2, sec.netAreaM2][i].toFixed(3) + ' m²',
            17,
            i === 2 ? accent : ink,
            'end',
            600,
          );
        });
        label(491, '全厢门洞 · 静态净口 / 有效净口');
        if (!doors.length) text(974, 524, '无门洞', 16, pal.dimMuted);
        doors.forEach((d, i) => {
          const current = d.metrics;
          text(974, 523 + i * 48, doorTitle(d), 16, ink, 'start', 500, 250);
          text(
            974,
            543 + i * 48,
            '当前有效   ' + pair(current.effectiveClearWidthMm, current.effectiveClearHeightMm),
            15,
            accent,
            'start',
            500,
            250,
          );
        });
      }
      path('M42 114h33', pal.sliceLine, '10 3 2 3', 1.3);
      text(83, 119, '中心净空', 15, pal.sliceLine, 'start', 600);
      path('M42 141h33', accent, '', 1.3);
      text(83, 146, '主通道净距', 15, accent, 'start', 600);
      text(
        summary ? 1218 : 924,
        119,
        compactLabels(sec) ? '构件编号 / 见下表' : '构件尺寸 / 左下角坐标',
        15,
        pal.dimMuted,
        'end',
      );
    }
    parts.push('</g>');
  });
  if (summary) {
    const top = 100 + rowHeight * 2;
    path(`M16 ${top}H2504`, ink);
    (['right', 'left', 'rear', 'front'] as const).forEach((face, i) => {
      const cx = 330 + 620 * i;
      const w = i < 2 ? geo.outer.length : geo.outer.width,
        h = geo.outer.height;
      const k = Math.min(488 / w, 290 / h);
      text(cx, top + 43, faces[face], 23, ink, 'middle', 600);
      drawFace(draft, scheme, geo, face, cx - (w * k) / 2, top + 239 - (h * k) / 2, k, options);
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${options?.width ?? width}" height="${options?.height ?? height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,sans-serif" style="font-variant-numeric:tabular-nums"><rect width="100%" height="100%" fill="${paper}"/>${parts.join('')}</svg>`;
}
