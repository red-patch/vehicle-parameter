import type { DynamicsChartPalette } from './chartTheme';
import type {
  BatteryRangeCurvePoint,
  ForwardRangeResult,
  ReverseSizingResult,
} from '../types';

// ============================================================================
// 电池选型与工况续航纯函数静态 SVG 渲染器（零 DOM、零 var(--*)，供页面与 HTML 报告共享）
// ============================================================================

export type CurveYAxisMode = 'range' | 'hours';

export interface BreakdownItem {
  key: string;
  label: string;
  kw: number;
  color: string;
}

export function buildEnergyBreakdownItems(
  forward: ForwardRangeResult,
  p: DynamicsChartPalette,
): BreakdownItem[] {
  const b = forward.breakdown;
  return [
    { key: 'roll', label: '滚动阻力（轮端）', kw: b.rollingKw, color: p.energyRoll },
    { key: 'aero', label: '空气阻力（轮端）', kw: b.aeroKw, color: p.energyAero },
    {
      key: 'gradeDyn',
      label: b.gradeAndDynamicKw < 0 ? '净再生回馈抵扣' : '坡度与动态启停',
      kw: b.gradeAndDynamicKw,
      color: b.gradeAndDynamicKw < 0 ? p.energyRegenNeg : p.energyGradeDyn,
    },
    { key: 'loss', label: '电驱与电池内阻损耗', kw: b.driveAndBatteryLossKw, color: p.energyLoss },
    { key: 'lv', label: '低压附件（含DC/DC）', kw: b.lvAccessoryKw, color: p.energyLv },
    { key: 'hv', label: '高压环境/作业上装', kw: b.hvAccessoryKw, color: p.energyHv },
  ];
}

export interface BreakdownRect extends BreakdownItem {
  x: number;
  w: number;
}

export function computeEnergyBreakdownLayout(
  items: BreakdownItem[],
  padL: number,
  plotW: number,
): {
  zeroX: number;
  negAbsSum: number;
  negRects: BreakdownRect[];
  posRects: BreakdownRect[];
} {
  const posItems = items.filter((it) => it.kw > 1e-6);
  const negItems = items.filter((it) => it.kw < -1e-6);
  const posSum = posItems.reduce((acc, it) => acc + it.kw, 0);
  const negAbsSum = negItems.reduce((acc, it) => acc + Math.abs(it.kw), 0);
  const span = Math.max(posSum + negAbsSum, 0.01);
  const zeroX = padL + (negAbsSum / span) * plotW;

  const negRects: BreakdownRect[] = [];
  let negCursor = zeroX;
  for (const it of negItems) {
    const w = (Math.abs(it.kw) / span) * plotW;
    negCursor -= w;
    negRects.push({ ...it, x: negCursor, w });
  }

  const posRects: BreakdownRect[] = [];
  let posCursor = zeroX;
  for (const it of posItems) {
    const w = (it.kw / span) * plotW;
    posRects.push({ ...it, x: posCursor, w });
    posCursor += w;
  }

  return { zeroX, negAbsSum, negRects, posRects };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderEnergyBreakdownSvgString(
  forward: ForwardRangeResult,
  scenarioName: string,
  packKwh: number,
  palette: DynamicsChartPalette,
): string {
  const width = 680;
  const height = 176;
  const padL = 24;
  const padR = 24;
  const barY = 58;
  const barH = 30;
  const plotW = width - padL - padR;

  const items = buildEnergyBreakdownItems(forward, palette);
  const { zeroX, negAbsSum, negRects, posRects } = computeEnergyBreakdownLayout(items, padL, plotW);

  const rects = [...negRects, ...posRects].map(
    (r) =>
      `<rect x="${r.x.toFixed(1)}" y="${barY}" width="${Math.max(1, r.w).toFixed(1)}" height="${barH}" rx="3" fill="${r.color}" />`,
  );

  const legendItems = items.map((it, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const lx = padL + col * 212;
    const ly = 118 + row * 24;
    const share =
      Math.abs(forward.avgTotalPowerKw) > 1e-6
        ? ((it.kw / forward.avgTotalPowerKw) * 100).toFixed(1)
        : '0.0';
    return `<g>
      <rect x="${lx}" y="${ly - 10}" width="10" height="10" rx="2" fill="${it.color}" />
      <text x="${lx + 15}" y="${ly - 1}" font-size="11" fill="${palette.textPrimary}">${escapeXml(it.label)}: ${it.kw.toFixed(2)} kW (${share}%)</text>
    </g>`;
  });

  const subtitle = `净平均功率 ${forward.avgTotalPowerKw.toFixed(2)} kW · 附件占比 ${forward.accessorySharePct.toFixed(1)}%${
    forward.breakdown.mechBrakeDissipationKw > 1e-4
      ? ` · 机械制动耗散参考 ${forward.breakdown.mechBrakeDissipationKw.toFixed(2)} kW`
      : ''
  }`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:${palette.bg};border-radius:8px;font-family:system-ui,-apple-system,sans-serif;">
  <text x="${padL}" y="24" font-size="13" font-weight="600" fill="${palette.textPrimary}">六维能耗构成拆解 — ${escapeXml(scenarioName)}（${packKwh} kWh）</text>
  <text x="${padL}" y="42" font-size="11" fill="${palette.textMuted}">${escapeXml(subtitle)}</text>
  <rect x="${padL}" y="${barY}" width="${plotW}" height="${barH}" rx="4" fill="${palette.plotBg}" stroke="${palette.grid}" />
  ${rects.join('\n  ')}
  ${
    negAbsSum > 1e-6
      ? `<line x1="${zeroX.toFixed(1)}" y1="${barY - 6}" x2="${zeroX.toFixed(1)}" y2="${barY + barH + 6}" stroke="${palette.axis}" stroke-width="1.5" stroke-dasharray="3,2" />`
      : ''
  }
  ${legendItems.join('\n  ')}
</svg>`;
}

function buildPolyline(
  points: Array<{ x: number; y: number | null }>,
  xScale: (x: number) => number,
  yScale: (y: number) => number,
): string {
  const segs: string[] = [];
  for (const pt of points) {
    if (pt.y === null || !Number.isFinite(pt.y)) continue;
    segs.push(`${xScale(pt.x).toFixed(1)},${yScale(pt.y).toFixed(1)}`);
  }
  return segs.join(' ');
}

export function renderBatteryRangeCurveSvgString(params: {
  curve: BatteryRangeCurvePoint[];
  emptyCurve?: BatteryRangeCurvePoint[] | null;
  fullCurve?: BatteryRangeCurvePoint[] | null;
  showDualEnvelope?: boolean;
  candidatePacksKwh: number[];
  selectedPackKwh: number;
  reverse: ReverseSizingResult;
  targetRangeKm: number;
  targetHours: number;
  useRangeTarget: boolean;
  useHoursTarget: boolean;
  scenarioName: string;
  yMode: CurveYAxisMode;
  palette: DynamicsChartPalette;
  hideTitle?: boolean;
}): string {
  const {
    curve,
    emptyCurve,
    fullCurve,
    showDualEnvelope,
    candidatePacksKwh,
    selectedPackKwh,
    reverse,
    targetRangeKm,
    targetHours,
    useRangeTarget,
    useHoursTarget,
    scenarioName,
    yMode,
    palette,
    hideTitle = false,
  } = params;

  const width = 680;
  const height = hideTitle ? 248 : 270;
  const padL = 56;
  const padR = 24;
  const padT = hideTitle ? 16 : 36;
  const padB = 40;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxX = Math.max(...curve.map((p) => p.packKwh), 20);
  const yGetter = (pt: BatteryRangeCurvePoint, coupled: boolean) =>
    yMode === 'range'
      ? coupled
        ? pt.coupledRangeKm
        : pt.uncoupledRangeKm
      : coupled
        ? pt.coupledHours
        : pt.uncoupledHours;

  const targetVal =
    yMode === 'range'
      ? useRangeTarget && targetRangeKm > 0
        ? targetRangeKm
        : null
      : useHoursTarget && targetHours > 0
        ? targetHours
        : null;

  const allY: number[] = [];
  for (const pt of curve) {
    const yc = yGetter(pt, true);
    const yu = yGetter(pt, false);
    if (yc !== null && Number.isFinite(yc)) allY.push(yc);
    if (yu !== null && Number.isFinite(yu)) allY.push(yu);
  }
  if (showDualEnvelope && emptyCurve) {
    for (const pt of emptyCurve) {
      const y = yGetter(pt, true);
      if (y !== null && Number.isFinite(y)) allY.push(y);
    }
  }
  if (targetVal !== null) allY.push(targetVal);

  const maxY = Math.max(...allY, 10) * 1.1;
  const xScale = (x: number) => padL + (x / maxX) * plotW;
  const yScale = (y: number) => padT + plotH - (y / maxY) * plotH;

  const coupledPts = buildPolyline(
    curve.map((pt) => ({ x: pt.packKwh, y: yGetter(pt, true) })),
    xScale,
    yScale,
  );
  const uncoupledPts = buildPolyline(
    curve.map((pt) => ({ x: pt.packKwh, y: yGetter(pt, false) })),
    xScale,
    yScale,
  );
  const emptyPts =
    showDualEnvelope && emptyCurve
      ? buildPolyline(
          emptyCurve.map((pt) => ({ x: pt.packKwh, y: yGetter(pt, true) })),
          xScale,
          yScale,
        )
      : '';
  const fullPts =
    showDualEnvelope && fullCurve
      ? buildPolyline(
          fullCurve.map((pt) => ({ x: pt.packKwh, y: yGetter(pt, true) })),
          xScale,
          yScale,
        )
      : '';

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
    const val = maxY * r;
    const y = yScale(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="${palette.grid}" stroke-dasharray="2,3" />
    <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${palette.textMuted}">${val.toFixed(yMode === 'range' ? 0 : 1)}</text>`;
  });

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
    const val = maxX * r;
    const x = xScale(val);
    return `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="${palette.grid}" stroke-dasharray="2,3" />
    <text x="${x.toFixed(1)}" y="${padT + plotH + 16}" text-anchor="middle" font-size="10" fill="${palette.textMuted}">${val.toFixed(0)}</text>`;
  });

  const interpY = (packKwh: number): number | null => {
    if (curve.length < 2) return null;
    for (let i = 1; i < curve.length; i++) {
      if (curve[i].packKwh >= packKwh - 1e-6) {
        const a = curve[i - 1];
        const b = curve[i];
        const ya = yGetter(a, true);
        const yb = yGetter(b, true);
        if (ya === null || yb === null) return null;
        const t = b.packKwh === a.packKwh ? 0 : (packKwh - a.packKwh) / (b.packKwh - a.packKwh);
        return ya + t * (yb - ya);
      }
    }
    return null;
  };

  const dots = candidatePacksKwh
    .map((pack) => {
      const yVal = interpY(pack);
      if (yVal === null) return '';
      const cx = xScale(pack);
      const cy = yScale(yVal);
      const isSelected = Math.abs(pack - selectedPackKwh) < 1e-6;
      const isRec =
        reverse.recommendedPackKwh !== null &&
        Math.abs(pack - reverse.recommendedPackKwh) < 1e-6;
      const fill = isRec ? palette.ratedLine : isSelected ? palette.peakLine : palette.benchmarkDot;
      return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isSelected || isRec ? 5 : 3.5}" fill="${fill}" stroke="${palette.labelBg}" stroke-width="1.5" />
      <text x="${cx.toFixed(1)}" y="${(cy - 8).toFixed(1)}" text-anchor="middle" font-size="10" fill="${palette.textPrimary}">${pack}kWh</text>`;
    })
    .join('\n  ');

  const revMarker =
    reverse.status === 'ok' && reverse.minNominalKwh !== null && targetVal !== null
      ? (() => {
          const rx = xScale(reverse.minNominalKwh);
          const ry = yScale(targetVal);
          return `<line x1="${rx.toFixed(1)}" y1="${ry.toFixed(1)}" x2="${rx.toFixed(1)}" y2="${padT + plotH}" stroke="${palette.dangerLine}" stroke-dasharray="3,2" />
          <circle cx="${rx.toFixed(1)}" cy="${ry.toFixed(1)}" r="4.5" fill="${palette.dangerLine}" />
          <text x="${Math.min(rx + 6, padL + plotW - 76).toFixed(1)}" y="${Math.max(ry - 6, padT + 12).toFixed(1)}" font-size="10" font-weight="600" fill="${palette.dangerLine}">最小 ${reverse.minNominalKwh.toFixed(1)} kWh</text>`;
        })()
      : '';

  const yUnit = yMode === 'range' ? '续航里程 (km)' : '连续作业时长 (h)';

  const titleNode = hideTitle
    ? ''
    : `<text x="${padL}" y="20" font-size="12" font-weight="600" fill="${palette.textPrimary}">电量–${yMode === 'range' ? '续航里程' : '作业时长'}关系曲线（${escapeXml(scenarioName)}）</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:${palette.bg};border-radius:8px;font-family:system-ui,-apple-system,sans-serif;">
  ${titleNode}
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="${palette.plotBg}" stroke="${palette.grid}" />
  ${yTicks.join('\n  ')}
  ${xTicks.join('\n  ')}
  ${
    targetVal !== null
      ? `<line x1="${padL}" y1="${yScale(targetVal).toFixed(1)}" x2="${padL + plotW}" y2="${yScale(targetVal).toFixed(1)}" stroke="${palette.warnLine}" stroke-width="1.5" stroke-dasharray="5,3" />
      <text x="${padL + plotW - 4}" y="${(yScale(targetVal) - 5).toFixed(1)}" text-anchor="end" font-size="10" fill="${palette.warnLine}">目标 ${targetVal} ${yMode === 'range' ? 'km' : 'h'}</text>`
      : ''
  }
  ${uncoupledPts ? `<polyline fill="none" stroke="${palette.axis}" stroke-width="1.5" stroke-dasharray="5,4" points="${uncoupledPts}" />` : ''}
  ${emptyPts ? `<polyline fill="none" stroke="${palette.dualEmptyLine}" stroke-width="1.4" stroke-dasharray="3,3" points="${emptyPts}" />` : ''}
  ${fullPts ? `<polyline fill="none" stroke="${palette.dualFullLine}" stroke-width="1.4" stroke-dasharray="3,3" points="${fullPts}" />` : ''}
  ${coupledPts ? `<polyline fill="none" stroke="${palette.peakLine}" stroke-width="2.2" points="${coupledPts}" />` : ''}
  ${revMarker}
  ${dots}
  <text x="${padL + plotW / 2}" y="${height - 8}" text-anchor="middle" font-size="11" fill="${palette.textMuted}">标称电池电量 (kWh)</text>
  <text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="11" fill="${palette.textMuted}" transform="rotate(-90 14 ${padT + plotH / 2})">${yUnit}</text>
</svg>`;
}
