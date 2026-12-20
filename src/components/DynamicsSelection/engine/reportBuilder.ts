// ============================================================================
// L4 动力制动选型研究工作台 — 离线报告生成器（HTML / Markdown / CSV）
// 特点：零 DOM 依赖、强制亮色静态 hex SVG（绝不输出 var(--*)）、UTF-8 BOM CSV
// ============================================================================

import {
  buildMarkdownTable,
  buildReportFileBase,
  buildReportHtmlDocument,
  buildReportSection,
  buildReportTable,
  escapeHtml,
  escapeMarkdownCell,
  formatReportTimestamp,
  saveTextReport,
} from '../../../utils/reportExport';
import {
  renderBatteryRangeCurveSvgString,
  renderEnergyBreakdownSvgString,
} from '../charts/batteryChartSvg';
import { STATIC_LIGHT_CHART_PALETTE } from '../charts/chartTheme';
import { BENCHMARK_PARAM_KEYS } from './assetMapper';
import { computeBrakingAnalysis } from './brakingModel';
import { createDefaultBatteryRangeState } from './constants';
import { computeLongitudinalEnvelope, resolveLoadAlpha } from './longitudinalModel';
import {
  computeBatteryRangeCurve,
  computeBatteryRangeMatrix,
  computeForwardRange,
  computeHvAccessoryPowerKw,
  computeLvAccessoryPowerWatts,
  sanitizeCandidatePacks,
  solveReverseBatterySizing,
} from './rangeModel';
import type {
  BatteryRangeState,
  BenchmarkParamKey,
  BenchmarkVehicle,
  BrakingAnalysisResult,
  DynamicsWorkspaceState,
  InverseSizingResult,
  LongitudinalEnvelopeResult,
  ParamSource,
  ReverseSizingResult,
  SensitivityAxisKey,
  SensitivityCellStatus,
  SensitivityGridResult,
} from '../types';

export interface DynamicsReportInput {
  workspace: DynamicsWorkspaceState;
  longitudinal: LongitudinalEnvelopeResult;
  braking: BrakingAnalysisResult;
  inverse: InverseSizingResult;
  sensitivityGrid: SensitivityGridResult;
  benchmarks: BenchmarkVehicle[];
  getBenchmarkAxisValue: (vehicle: BenchmarkVehicle, key: SensitivityAxisKey) => number;
  now?: Date;
}

const SOURCE_LABEL_ZH: Record<ParamSource, string> = {
  measured: '实测',
  assumed: '假设',
  override: '覆写',
};

const PARAM_KEY_LABEL: Record<BenchmarkParamKey, string> = {
  curbWeightKg: '整备质量 (kg)',
  payloadKg: '额定载重 (kg)',
  wheelbaseMm: '轴距 (mm)',
  cgEmptyFromFrontMm: '空载质心距前轴 (mm)',
  cgHeightEmptyMm: '空载质心高度 (mm)',
  payloadCgFromFrontMm: '载荷质心距前轴 (mm)',
  payloadCgHeightMm: '载荷质心高度 (mm)',
  driveType: '驱动形式',
  motorPeakPowerKw: '峰值功率 (kW)',
  motorRatedPowerKw: '额定功率 (kW)',
  motorPeakTorqueNm: '峰值扭矩 (N·m)',
  motorRatedTorqueNm: '额定扭矩 (N·m)',
  motorMaxRpm: '最高转速 (rpm)',
  gearRatio: '主减速比',
  drivetrainEfficiency: '传动效率',
  wheelRadiusMm: '车轮滚动半径 (mm)',
  rotationalMassFactor: '旋转质量系数',
  rollingResistance: '滚动阻力系数',
  dragCoeff: '风阻系数',
  frontalAreaM2: '迎风面积 (m²)',
};

function buildNiceTicks(maxVal: number, count = 5): number[] {
  if (!Number.isFinite(maxVal) || maxVal <= 0) return [0, 1];
  const rawStep = maxVal / count;
  const pow = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / pow;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = nice * pow;
  const ticks: number[] = [];
  for (let v = 0; v <= maxVal + step * 0.5; v += step) {
    ticks.push(Number(v.toFixed(4)));
  }
  return ticks;
}

/** 视图 ①：驱动力-阻力平衡与爬坡外特性静态亮色 SVG */
export function buildDriveEnvelopeStaticSvg(longitudinal: LongitudinalEnvelopeResult): string {
  const pal = STATIC_LIGHT_CHART_PALETTE;
  const width = 760;
  const height = 270;
  const pad = { top: 24, right: 24, bottom: 36, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const peak = longitudinal.peakCurve;
  const rated = longitudinal.ratedCurve;
  const maxSpeed = Math.max(20, ...peak.map((p) => p.speedKmh));
  const maxForce = Math.max(
    1000,
    ...peak.map((p) => Math.max(p.driveForceN, p.resistForceN, p.adhesionLimitN)),
  );
  const yTicks = buildNiceTicks(maxForce, 4);
  const yMax = yTicks[yTicks.length - 1] || maxForce;
  const xTicks = buildNiceTicks(maxSpeed, 5);

  const sx = (v: number) => pad.left + (v / maxSpeed) * plotW;
  const sy = (f: number) => pad.top + plotH - (Math.min(yMax, Math.max(0, f)) / yMax) * plotH;

  const toPath = (pts: Array<{ x: number; y: number }>) =>
    pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ');

  const peakPath = toPath(peak.map((p) => ({ x: sx(p.speedKmh), y: sy(p.driveForceN) })));
  const ratedPath = toPath(rated.map((p) => ({ x: sx(p.speedKmh), y: sy(p.driveForceN) })));
  const resistPath = toPath(peak.map((p) => ({ x: sx(p.speedKmh), y: sy(p.resistForceN) })));
  const adhesionPath = toPath(peak.map((p) => ({ x: sx(p.speedKmh), y: sy(p.adhesionLimitN) })));

  const gridLines = yTicks
    .map((t) => {
      const y = sy(t);
      return `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="${pal.grid}" stroke-dasharray="3 3" /><text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${pal.textMuted}">${(t / 1000).toFixed(1)}kN</text>`;
    })
    .join('');

  const xLabels = xTicks
    .filter((t) => t <= maxSpeed + 0.01)
    .map((t) => {
      const x = sx(t);
      return `<line x1="${x.toFixed(1)}" y1="${pad.top}" x2="${x.toFixed(1)}" y2="${pad.top + plotH}" stroke="${pal.grid}" stroke-dasharray="3 3" /><text x="${x.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="10" fill="${pal.textMuted}">${t}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:${pal.bg};border:1px solid ${pal.grid};border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">
  <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${pal.plotBg}" />
  ${gridLines}
  ${xLabels}
  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${width - pad.right}" y2="${pad.top + plotH}" stroke="${pal.axis}" />
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="${pal.axis}" />
  <path d="${adhesionPath}" fill="none" stroke="${pal.adhesionLine}" stroke-width="1.5" stroke-dasharray="5 3" />
  <path d="${resistPath}" fill="none" stroke="${pal.resistLine}" stroke-width="1.8" />
  <path d="${ratedPath}" fill="none" stroke="${pal.ratedLine}" stroke-width="2" />
  <path d="${peakPath}" fill="none" stroke="${pal.peakLine}" stroke-width="2.4" />
  <text x="${pad.left}" y="15" font-size="11" font-weight="600" fill="${pal.textPrimary}">驱动力-平路阻力平衡图（蓝色：峰值驱动力 · 绿色：额定驱动力 · 橙色：平路阻力 · 红虚线：附着极限）</text>
  <text x="${width / 2}" y="${height - 2}" text-anchor="middle" font-size="10" fill="${pal.textMuted}">车速 (km/h)</text>
</svg>`;
}

/** 视图 ②：L4 全链路制动距离与感知有效距离静态亮色 SVG */
export function buildBrakingAnalysisStaticSvg(
  braking: BrakingAnalysisResult,
  senseRangeM: number,
): string {
  const pal = STATIC_LIGHT_CHART_PALETTE;
  const width = 760;
  const height = 270;
  const pad = { top: 24, right: 24, bottom: 36, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const curve = braking.curve;
  const maxSpeed = Math.max(20, ...curve.map((c) => c.speedKmh));
  const distCandidates = curve.flatMap((c) =>
    [c.normalStopM, c.aebStopM, c.mrmStopM, senseRangeM].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v),
    ),
  );
  const maxDist = Math.max(30, ...distCandidates);
  const yTicks = buildNiceTicks(maxDist, 4);
  const yMax = yTicks[yTicks.length - 1] || maxDist;
  const xTicks = buildNiceTicks(maxSpeed, 5);

  const sx = (v: number) => pad.left + (v / maxSpeed) * plotW;
  const sy = (d: number) => pad.top + plotH - (Math.min(yMax, Math.max(0, d)) / yMax) * plotH;

  const buildSegPath = (getter: (c: (typeof curve)[number]) => number | null) => {
    const parts: string[] = [];
    let open = false;
    for (const c of curve) {
      const val = getter(c);
      if (val === null || !Number.isFinite(val)) {
        open = false;
        continue;
      }
      parts.push(`${open ? 'L' : 'M'}${sx(c.speedKmh).toFixed(1)},${sy(val).toFixed(1)}`);
      open = true;
    }
    return parts.join(' ');
  };

  const normalPath = buildSegPath((c) => c.normalStopM);
  const aebPath = buildSegPath((c) => c.aebStopM);
  const mrmPath = buildSegPath((c) => c.mrmStopM);
  const senseY = sy(senseRangeM);

  const gridLines = yTicks
    .map((t) => {
      const y = sy(t);
      return `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="${pal.grid}" stroke-dasharray="3 3" /><text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="${pal.textMuted}">${t}m</text>`;
    })
    .join('');

  const xLabels = xTicks
    .filter((t) => t <= maxSpeed + 0.01)
    .map((t) => {
      const x = sx(t);
      return `<line x1="${x.toFixed(1)}" y1="${pad.top}" x2="${x.toFixed(1)}" y2="${pad.top + plotH}" stroke="${pal.grid}" stroke-dasharray="3 3" /><text x="${x.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="10" fill="${pal.textMuted}">${t}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:${pal.bg};border:1px solid ${pal.grid};border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">
  <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="${pal.plotBg}" />
  ${gridLines}
  ${xLabels}
  <line x1="${pad.left}" y1="${senseY.toFixed(1)}" x2="${width - pad.right}" y2="${senseY.toFixed(1)}" stroke="${pal.senseRangeLine}" stroke-width="1.5" stroke-dasharray="6 4" />
  <text x="${width - pad.right - 4}" y="${Math.max(pad.top + 12, senseY - 5).toFixed(1)}" text-anchor="end" font-size="10" font-weight="600" fill="${pal.senseRangeLine}">感知有效距离 ${senseRangeM}m</text>
  <path d="${normalPath}" fill="none" stroke="${pal.normalBrake}" stroke-width="2" />
  <path d="${mrmPath}" fill="none" stroke="${pal.mrmBrake}" stroke-width="2" />
  <path d="${aebPath}" fill="none" stroke="${pal.aebBrake}" stroke-width="2.4" />
  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${width - pad.right}" y2="${pad.top + plotH}" stroke="${pal.axis}" />
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="${pal.axis}" />
  <text x="${pad.left}" y="15" font-size="11" font-weight="600" fill="${pal.textPrimary}">L4 全链路制动总距离对比（红：AEB · 绿：常规 · 橙：MRM · 黑虚线：感知有效距离）</text>
  <text x="${width / 2}" y="${height - 2}" text-anchor="middle" font-size="10" fill="${pal.textMuted}">初始车速 (km/h)</text>
</svg>`;
}

/** 视图 ③：二维可行域热力切片静态亮色 SVG */
export function buildFeasibleRegionStaticSvg(
  grid: SensitivityGridResult,
  benchmarks: BenchmarkVehicle[],
  getBenchmarkAxisValue: (vehicle: BenchmarkVehicle, key: SensitivityAxisKey) => number,
): string {
  const pal = STATIC_LIGHT_CHART_PALETTE;
  const width = 760;
  const height = 270;
  const pad = { top: 24, right: 24, bottom: 36, left: 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const n = grid.resolution;
  const cellW = plotW / n;
  const cellH = plotH / n;

  const statusColor: Record<SensitivityCellStatus, string> = {
    ok: pal.okFill,
    grade: pal.gradeFailFill,
    vmax: pal.vmaxFailFill,
    brake: pal.brakeFailFill,
    adhesion: pal.adhesionFailFill,
    invalid: pal.invalidFill,
  };

  const rects = grid.cells
    .map((c) => {
      const x = pad.left + c.xi * cellW;
      const y = pad.top + (n - 1 - c.yi) * cellH;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(cellW + 0.4).toFixed(1)}" height="${(cellH + 0.4).toFixed(1)}" fill="${statusColor[c.status]}" />`;
    })
    .join('');

  const xSpan = grid.xAxis.max - grid.xAxis.min || 1;
  const ySpan = grid.yAxis.max - grid.yAxis.min || 1;
  const sx = (v: number) =>
    pad.left + Math.min(1, Math.max(0, (v - grid.xAxis.min) / xSpan)) * plotW;
  const sy = (v: number) =>
    pad.top + plotH - Math.min(1, Math.max(0, (v - grid.yAxis.min) / ySpan)) * plotH;

  const starX = sx(grid.currentX);
  const starY = sy(grid.currentY);

  const dots = benchmarks
    .map((b) => {
      const bx = sx(getBenchmarkAxisValue(b, grid.xAxis.key));
      const by = sy(getBenchmarkAxisValue(b, grid.yAxis.key));
      return `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4" fill="${pal.benchmarkDot}" stroke="#FFFFFF" stroke-width="1.2" />`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="background:${pal.bg};border:1px solid ${pal.grid};border-radius:8px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">
  ${rects}
  <rect x="${pad.left}" y="${pad.top}" width="${plotW}" height="${plotH}" fill="none" stroke="${pal.axis}" />
  ${dots}
  <circle cx="${starX.toFixed(1)}" cy="${starY.toFixed(1)}" r="6" fill="${pal.starFill}" stroke="${pal.starStroke}" stroke-width="2" />
  <text x="${pad.left}" y="15" font-size="11" font-weight="600" fill="${pal.textPrimary}">二维可行域切片：${escapeHtml(grid.xAxis.label)} vs ${escapeHtml(grid.yAxis.label)}（可行占比 ${(grid.feasibleRatio * 100).toFixed(1)}%，蓝点为当前工作点）</text>
  <text x="${width / 2}" y="${height - 2}" text-anchor="middle" font-size="10" fill="${pal.textMuted}">${escapeHtml(grid.xAxis.label)} (${escapeHtml(grid.xAxis.unit || '-')})</text>
</svg>`;
}

function formatReverseStatusLabel(rev: ReverseSizingResult): string {
  switch (rev.status) {
    case 'ok':
      return rev.minNominalKwh !== null ? `${rev.minNominalKwh.toFixed(1)} kWh` : '--';
    case 'no_target':
      return '未启用反向目标';
    case 'infeasible_zero_speed':
      return '零均速不可求里程目标';
    case 'net_regenerative':
      return '净回馈工况（无需放电续航）';
    case 'zero_power':
      return '零功耗工况';
    case 'mass_spiral_infeasible':
      return '质量螺旋发散（物理无解）';
    case 'exceeds_max_pack_limit':
      return '超出 2000 kWh 电量上限';
    default:
      return '工况参数异常';
  }
}

function computeBatteryReportContext(workspace: DynamicsWorkspaceState) {
  const batteryRange: BatteryRangeState = workspace.batteryRange ?? createDefaultBatteryRangeState();
  const activeScenario =
    batteryRange.scenarios.find((sc) => sc.id === batteryRange.activeScenarioId) ??
    batteryRange.scenarios[0];
  const forward = computeForwardRange(
    workspace.vehiclePhysics,
    workspace.brakingEnv,
    workspace.loadView,
    batteryRange,
    activeScenario,
    batteryRange.selectedPackKwh,
  );
  const reverse = solveReverseBatterySizing(
    workspace.vehiclePhysics,
    workspace.brakingEnv,
    workspace.loadView,
    batteryRange,
    activeScenario,
  );
  const matrixCells = computeBatteryRangeMatrix(
    workspace.vehiclePhysics,
    workspace.brakingEnv,
    workspace.loadView,
    batteryRange,
  );
  const curve = computeBatteryRangeCurve(
    workspace.vehiclePhysics,
    workspace.brakingEnv,
    workspace.loadView,
    batteryRange,
    activeScenario,
    reverse.recommendedPackKwh,
  );
  const candidatePacks = sanitizeCandidatePacks(
    batteryRange.candidatePacksKwh,
    batteryRange.referenceBatteryKwh,
  );
  const lvTotalWatts = computeLvAccessoryPowerWatts(batteryRange, activeScenario);
  const hvKw = computeHvAccessoryPowerKw(activeScenario);
  return {
    batteryRange,
    activeScenario,
    forward,
    reverse,
    matrixCells,
    curve,
    candidatePacks,
    lvTotalWatts,
    hvKw,
  };
}

export function buildDynamicsHtmlReport(input: DynamicsReportInput): string {
  const { workspace, longitudinal, braking, inverse, sensitivityGrid, benchmarks, getBenchmarkAxisValue } =
    input;
  const now = input.now ?? new Date();
  const alpha = resolveLoadAlpha(workspace.loadView);
  const p = workspace.vehiclePhysics;
  const b = workspace.brakingEnv;
  const s = workspace.sizingTargets;
  const aeb = braking.modes?.aeb ?? null;

  const svg1 = buildDriveEnvelopeStaticSvg(longitudinal);
  const svg2 = buildBrakingAnalysisStaticSvg(braking, b.senseRangeM);
  const svg3 = buildFeasibleRegionStaticSvg(sensitivityGrid, benchmarks, getBenchmarkAxisValue);

  const chartsSection = buildReportSection(
    '核心工程图谱快照（静态亮色矢量）',
    3,
    `<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px;">${svg1}${svg2}${svg3}</div>`,
    'brand',
  );

  const inverseRows = [
    ['最低峰值扭矩 T_pk,min', `${inverse.tPeakMinNm.toFixed(1)} N·m`],
    ['最低持续扭矩 T_rt,min', `${inverse.tRatedMinNm.toFixed(1)} N·m`],
    ['最低额定功率 P_rt,min', `${inverse.pRatedMinKw.toFixed(1)} kW`],
    ['最低峰值功率 P_pk,min', inverse.pPeakMinKw !== null ? `${inverse.pPeakMinKw.toFixed(1)} kW` : '物理不可行'],
    ['当前电机速比可行窗口', inverse.gearWindowEmpty ? '无可行窗口' : `[${inverse.iGearMinCurrentMotor.toFixed(2)}, ${inverse.iGearMax.toFixed(2)}]`],
    ['最低路面附着系数 μ_min', inverse.muMin !== null ? inverse.muMin.toFixed(3) : '翘尾不可行'],
    ['前 / 后轴最低制动力矩', inverse.frontBrakeTorqueMinNm !== null && inverse.rearBrakeTorqueMinNm !== null ? `${inverse.frontBrakeTorqueMinNm.toFixed(0)} / ${inverse.rearBrakeTorqueMinNm.toFixed(0)} N·m` : '--'],
    ['最高安全巡航车速 v_safe', `${inverse.vSafeKmh.toFixed(1)} km/h`],
  ]
    .map(([k, v]) => `<tr><td class="rp-td-name">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join('');

  const inverseSection = buildReportSection(
    `反向指标选型硬件边界（跨包络 α ∈ {${inverse.envelopeAlphas.join(', ')}}）`,
    undefined,
    buildReportTable({
      headers: ['选型边界指标', '求解结果'],
      widths: ['45%', '55%'],
      bodyRows: [inverseRows],
    }),
    inverse.driveFeasible && inverse.brakingFeasible ? 'success' : 'warning',
  );

  const physicsRows = BENCHMARK_PARAM_KEYS.map((key) => {
    const val = p[key];
    return `<tr><td class="rp-td-name">${escapeHtml(PARAM_KEY_LABEL[key])}</td><td>${escapeHtml(val)}</td></tr>`;
  }).join('');

  const physicsSection = buildReportSection(
    '当前主方案 20 项整车与电驱物理参数',
    20,
    buildReportTable({
      headers: ['物理参数', '当前设定值'],
      widths: ['50%', '50%'],
      bodyRows: [physicsRows],
    }),
    'info',
  );

  const benchmarkRows = benchmarks
    .map((v) => {
      const longiV = computeLongitudinalEnvelope(v.physics, b.roadFrictionMu, alpha);
      const brkV = computeBrakingAnalysis(v.physics, b, alpha, Math.max(100, s.targetMaxSpeedKmh + 20));
      const aebV = brkV.modes?.aeb ?? null;
      return `<tr>
        <td class="rp-td-name">${escapeHtml(v.displayName)}</td>
        <td>${escapeHtml(v.physics.driveType)}</td>
        <td>${Math.round(v.physics.curbWeightKg + alpha * v.physics.payloadKg)} kg</td>
        <td>${v.physics.motorPeakPowerKw} kW / ${v.physics.motorPeakTorqueNm} N·m</td>
        <td>${longiV.maxPeakGrade ? `${longiV.maxPeakGrade.gradePct.toFixed(1)}%` : '--'}</td>
        <td>${longiV.maxSpeedFlatPeakKmh.toFixed(1)} km/h</td>
        <td>${aebV?.stopDistanceM !== null && aebV?.stopDistanceM !== undefined ? `${aebV.stopDistanceM.toFixed(1)} m` : '失控'}</td>
      </tr>`;
    })
    .join('');

  const benchmarkSection = buildReportSection(
    '资产库对标实车横向对比',
    benchmarks.length,
    buildReportTable({
      headers: ['车型名称', '驱动', '当前总重', '峰值功率/扭矩', '最大爬坡', '平路极速', 'AEB 制动距离'],
      widths: ['20%', '8%', '12%', '20%', '12%', '12%', '16%'],
      bodyRows: benchmarkRows ? [benchmarkRows] : [],
      emptyText: '尚未引入资产库对标实车',
    }),
    'asset',
  );

  const bat = computeBatteryReportContext(workspace);
  const svgBreakdown = renderEnergyBreakdownSvgString(
    bat.forward,
    bat.activeScenario.name,
    bat.batteryRange.selectedPackKwh,
    STATIC_LIGHT_CHART_PALETTE,
  );
  const svgRangeCurve = renderBatteryRangeCurveSvgString({
    curve: bat.curve,
    candidatePacksKwh: bat.candidatePacks,
    selectedPackKwh: bat.batteryRange.selectedPackKwh,
    reverse: bat.reverse,
    targetRangeKm: bat.batteryRange.targetRangeKm,
    targetHours: bat.batteryRange.targetHours,
    useRangeTarget: bat.batteryRange.useRangeTarget,
    useHoursTarget: bat.batteryRange.useHoursTarget,
    scenarioName: bat.activeScenario.name,
    yMode: 'range',
    palette: STATIC_LIGHT_CHART_PALETTE,
  });

  const includedScenarios = bat.batteryRange.scenarios.filter((sc) => sc.includeInMatrix);
  const matrixRowsHtml = includedScenarios
    .map((sc) => {
      const cells = bat.candidatePacks
        .map((pack) => {
          const cell = bat.matrixCells.find(
            (c) => c.scenarioId === sc.id && Math.abs(c.packKwh - pack) < 1e-6,
          );
          if (!cell || !cell.forward.valid) return '<td>工况异常</td>';
          if (cell.forward.status !== 'ok') {
            return `<td>${cell.forward.status === 'net_regenerative' ? '净回馈' : '零功耗'}</td>`;
          }
          const r = cell.forward.rangeKm !== null ? `${cell.forward.rangeKm.toFixed(1)} km` : '—';
          const h = cell.forward.hours !== null ? `${cell.forward.hours.toFixed(1)} h` : '—';
          const tag = cell.meetsTarget === true ? ' ✓' : cell.meetsTarget === false ? ' ✗' : '';
          return `<td>${escapeHtml(`${r} / ${h}${tag}`)}</td>`;
        })
        .join('');
      return `<tr><td class="rp-td-name">${escapeHtml(sc.name)}</td>${cells}</tr>`;
    })
    .join('');

  const batterySummaryHtml = `<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px;">
    <div style="font-size:12px;color:#334155;line-height:1.7;">
      <strong>主工况：</strong>${escapeHtml(bat.activeScenario.name)}（等效均速 ${bat.forward.avgSpeedKmh.toFixed(1)} km/h） ·
      <strong>当前电量：</strong>${bat.batteryRange.selectedPackKwh} kWh（可用 ${bat.forward.usableKwh.toFixed(1)} kWh，SOC ${(bat.batteryRange.usableSocRatio * 100).toFixed(0)}% × SOH ${(bat.batteryRange.sohRatio * 100).toFixed(0)}% × 温度 ${(bat.activeScenario.tempCapacityRatio * 100).toFixed(0)}%） ·
      <strong>低压连续功耗：</strong>${bat.lvTotalWatts.toFixed(1)} W（${bat.batteryRange.accessoryMode === 'detail' ? '明细表' : '快速汇总'}，含工况附加 ${bat.activeScenario.lvExtraWatts} W）·
      <strong>高压附件：</strong>${bat.hvKw.toFixed(2)} kW<br/>
      <strong>反向选型结论（${escapeHtml(bat.reverse.loadBasisLabel)}）：</strong>最小标称电量 ${escapeHtml(formatReverseStatusLabel(bat.reverse))}，推荐标准包 ${bat.reverse.recommendedPackKwh !== null ? `${bat.reverse.recommendedPackKwh} kWh` : '无匹配档位（需扩容）'}${bat.reverse.gvwExceeded ? ` · ⚠ 超出基准满载总质量 +${Math.round(bat.reverse.overweightKg)} kg` : ''}
    </div>
    ${svgBreakdown}
    ${svgRangeCurve}
    ${buildReportTable({
      headers: ['对比工况', ...bat.candidatePacks.map((k) => `${k} kWh`)],
      widths: ['22%', ...bat.candidatePacks.map(() => `${(78 / Math.max(1, bat.candidatePacks.length)).toFixed(1)}%`)],
      bodyRows: matrixRowsHtml ? [matrixRowsHtml] : [],
      emptyText: '未勾选纳入对比矩阵的工况',
    })}
  </div>`;

  const batterySection = buildReportSection(
    '电池选型与工况续航分析',
    includedScenarios.length,
    batterySummaryHtml,
    bat.reverse.status === 'ok' && bat.reverse.recommendedPackKwh !== null ? 'success' : 'warning',
  );

  return buildReportHtmlDocument({
    title: 'L4 动力制动选型研究报告',
    subtitle: '基于整车纵向动力学与 L4 全链路制动模型的正反向耦合分析',
    metaItems: [
      { label: '驱动形式', value: p.driveType },
      { label: '载重工况 α', value: `${(alpha * 100).toFixed(0)}%（${Math.round(p.curbWeightKg + alpha * p.payloadKg)} kg）` },
      { label: '路面附着 μ', value: b.roadFrictionMu.toFixed(2) },
      { label: '选型目标', value: `峰值坡 ${s.targetPeakGradePct}% · 极速 ${s.targetMaxSpeedKmh} km/h` },
    ],
    stats: [
      {
        label: '最大峰值爬坡 (%)',
        value: longitudinal.maxPeakGrade ? longitudinal.maxPeakGrade.gradePct.toFixed(1) : '--',
        tone: 'brand',
      },
      {
        label: '平路最高车速 (km/h)',
        value: longitudinal.maxSpeedFlatPeakKmh.toFixed(1),
        tone: 'success',
      },
      {
        label: 'AEB 总制动距离 (m)',
        value: aeb?.stopDistanceM !== null && aeb?.stopDistanceM !== undefined ? aeb.stopDistanceM.toFixed(1) : '失控',
        tone: aeb?.safetyMarginM !== null && aeb?.safetyMarginM !== undefined && aeb.safetyMarginM >= 0 ? 'success' : 'danger',
      },
      {
        label: '安全裕度 (m)',
        value: aeb?.safetyMarginM !== null && aeb?.safetyMarginM !== undefined ? `${aeb.safetyMarginM >= 0 ? '+' : ''}${aeb.safetyMarginM.toFixed(1)}` : '--',
        tone: aeb?.safetyMarginM !== null && aeb?.safetyMarginM !== undefined && aeb.safetyMarginM >= 0 ? 'brand' : 'danger',
      },
      {
        label: '可行域占比 (%)',
        value: (sensitivityGrid.feasibleRatio * 100).toFixed(1),
        tone: 'asset',
      },
    ],
    content: `${chartsSection}${batterySection}${inverseSection}${physicsSection}${benchmarkSection}`,
    generatedAt: formatReportTimestamp(now),
  });
}

export function exportDynamicsHtmlReport(input: DynamicsReportInput): void {
  const now = input.now ?? new Date();
  const html = buildDynamicsHtmlReport({ ...input, now });
  const fileName = `${buildReportFileBase('L4动力制动选型报告', input.workspace.vehiclePhysics.driveType, now)}.html`;
  saveTextReport(fileName, html, 'text/html');
}

export function buildDynamicsMarkdownReport(input: DynamicsReportInput): string {
  const { workspace, longitudinal, braking, inverse, sensitivityGrid, benchmarks } = input;
  const now = input.now ?? new Date();
  const alpha = resolveLoadAlpha(workspace.loadView);
  const p = workspace.vehiclePhysics;
  const b = workspace.brakingEnv;
  const aeb = braking.modes?.aeb ?? null;

  const lines: string[] = [
    '# L4 动力制动选型研究结论',
    '',
    `- 生成时间：${formatReportTimestamp(now)}`,
    `- 工况条件：驱动 **${p.driveType}** · 载荷系数 **α=${alpha.toFixed(2)}**（总重 **${Math.round(p.curbWeightKg + alpha * p.payloadKg)} kg**） · 路面附着 **μ=${b.roadFrictionMu.toFixed(2)}**`,
    `- 核心指标：峰值爬坡 **${longitudinal.maxPeakGrade ? longitudinal.maxPeakGrade.gradePct.toFixed(1) : '--'}%** · 平路极速 **${longitudinal.maxSpeedFlatPeakKmh.toFixed(1)} km/h** · AEB 制动距离 **${aeb?.stopDistanceM !== null && aeb?.stopDistanceM !== undefined ? `${aeb.stopDistanceM.toFixed(1)} m` : '失控'}** · 可行域占比 **${(sensitivityGrid.feasibleRatio * 100).toFixed(1)}%**`,
    '',
    '## 反向选型硬件边界',
    '',
    buildMarkdownTable(
      ['指标', '求解结果'],
      [
        ['最低峰值扭矩 T_pk,min', `${inverse.tPeakMinNm.toFixed(1)} N·m`],
        ['最低持续扭矩 T_rt,min', `${inverse.tRatedMinNm.toFixed(1)} N·m`],
        ['最低额定功率 P_rt,min', `${inverse.pRatedMinKw.toFixed(1)} kW`],
        ['最低峰值功率 P_pk,min', inverse.pPeakMinKw !== null ? `${inverse.pPeakMinKw.toFixed(1)} kW` : '物理不可行'],
        ['最低路面附着 μ_min', inverse.muMin !== null ? inverse.muMin.toFixed(3) : '翘尾不可行'],
        ['最高安全巡航车速 v_safe', `${inverse.vSafeKmh.toFixed(1)} km/h`],
      ],
    ),
    '',
  ];

  if (benchmarks.length > 0) {
    lines.push('## 对标实车汇总', '');
    lines.push(
      buildMarkdownTable(
        ['车型名称', '驱动', '峰值功率(kW)', '峰值扭矩(N·m)', '主减速比', '实测/假设/覆写'],
        benchmarks.map((v) => {
          const sources = Object.values(v.sources);
          const m = sources.filter((x) => x === 'measured').length;
          const a = sources.filter((x) => x === 'assumed').length;
          const o = sources.filter((x) => x === 'override').length;
          return [
            escapeMarkdownCell(v.displayName),
            v.physics.driveType,
            String(v.physics.motorPeakPowerKw),
            String(v.physics.motorPeakTorqueNm),
            String(v.physics.gearRatio),
            `${m}/${a}/${o}`,
          ];
        }),
      ),
      '',
    );
  }

  const bat = computeBatteryReportContext(workspace);
  const includedScenarios = bat.batteryRange.scenarios.filter((sc) => sc.includeInMatrix);
  lines.push(
    '## 电池选型与工况续航分析',
    '',
    `- 主工况：**${escapeMarkdownCell(bat.activeScenario.name)}**（等效均速 **${bat.forward.avgSpeedKmh.toFixed(1)} km/h**，动态修正 k_dyn=${bat.activeScenario.dynamicFactor.toFixed(2)}）`,
    `- 当前电池包：**${bat.batteryRange.selectedPackKwh} kWh**（可用 **${bat.forward.usableKwh.toFixed(1)} kWh**，电池质量耦合：**${bat.batteryRange.enableMassCoupling ? '开启' : '关闭'}**，质量变化 **${bat.forward.deltaMassKg >= 0 ? '+' : ''}${Math.round(bat.forward.deltaMassKg)} kg**）`,
    `- 附件连续功耗：低压 **${bat.lvTotalWatts.toFixed(1)} W**（${bat.batteryRange.accessoryMode === 'detail' ? `明细 ${bat.batteryRange.lvDevices.filter((d) => d.enabled).length} 项` : '快速汇总'}，含工况附加 **${bat.activeScenario.lvExtraWatts} W**）· 高压环境/作业 **${bat.hvKw.toFixed(2)} kW**（附件占比 **${bat.forward.accessorySharePct.toFixed(1)}%**）`,
    `- 正向结果：续航里程 **${bat.forward.rangeKm !== null ? `${bat.forward.rangeKm.toFixed(1)} km` : '—'}** · 连续作业时长 **${bat.forward.hours !== null ? `${bat.forward.hours.toFixed(1)} h` : '—'}** · 百公里电耗 **${bat.forward.kwhPer100Km !== null ? `${bat.forward.kwhPer100Km.toFixed(1)} kWh/100km` : '—'}**`,
    `- 反向选型结论（${bat.reverse.loadBasisLabel}）：目标 **${bat.batteryRange.useRangeTarget ? `${bat.batteryRange.targetRangeKm} km` : '—'} / ${bat.batteryRange.useHoursTarget ? `${bat.batteryRange.targetHours} h` : '—'}** → 最小标称电量 **${formatReverseStatusLabel(bat.reverse)}** · 推荐标准包 **${bat.reverse.recommendedPackKwh !== null ? `${bat.reverse.recommendedPackKwh} kWh` : '无匹配档位'}**${bat.reverse.gvwExceeded ? `（⚠ 超基准满载 +${Math.round(bat.reverse.overweightKg)} kg）` : ''}`,
    '',
    '### 主工况速度分段表',
    '',
    buildMarkdownTable(
      ['分段', '车速 (km/h)', '坡度 (%)', '时间占比 (%)', '折算里程占比 (%)'],
      bat.activeScenario.segments.map((seg, idx) => [
        escapeMarkdownCell(seg.label),
        seg.speedKmh.toFixed(1),
        seg.gradePct.toFixed(1),
        seg.timeSharePct.toFixed(1),
        (bat.forward.segmentDistanceSharesPct[idx] ?? 0).toFixed(1),
      ]),
    ),
    '',
  );

  if (includedScenarios.length > 0) {
    lines.push(
      '### 多电池 × 多工况续航矩阵',
      '',
      buildMarkdownTable(
        ['工况', ...bat.candidatePacks.map((k) => `${k} kWh`)],
        includedScenarios.map((sc) => [
          escapeMarkdownCell(sc.name),
          ...bat.candidatePacks.map((pack) => {
            const cell = bat.matrixCells.find(
              (c) => c.scenarioId === sc.id && Math.abs(c.packKwh - pack) < 1e-6,
            );
            if (!cell || !cell.forward.valid) return '工况异常';
            if (cell.forward.status !== 'ok') {
              return cell.forward.status === 'net_regenerative' ? '净回馈' : '零功耗';
            }
            const r = cell.forward.rangeKm !== null ? `${cell.forward.rangeKm.toFixed(1)} km` : '—';
            const h = cell.forward.hours !== null ? `${cell.forward.hours.toFixed(1)} h` : '—';
            return `${r} / ${h}`;
          }),
        ]),
      ),
      '',
    );
  }

  return lines.join('\n');
}

export function exportDynamicsMarkdownReport(input: DynamicsReportInput): void {
  const now = input.now ?? new Date();
  const md = buildDynamicsMarkdownReport({ ...input, now });
  const fileName = `${buildReportFileBase('L4动力制动选型结论', input.workspace.vehiclePhysics.driveType, now)}.md`;
  saveTextReport(fileName, md, 'text/markdown');
}

function escapeCsvCell(raw: unknown): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** 导出含 UTF-8 BOM 与字段来源标签（measured / assumed / override）的对标 CSV */
export function buildDynamicsCsvContent(input: DynamicsReportInput): string {
  const { workspace, benchmarks } = input;
  const alpha = resolveLoadAlpha(workspace.loadView);
  const b = workspace.brakingEnv;

  const headers = [
    '方案名称',
    '来源类型',
    '溯源文件',
    '峰值爬坡(%)',
    '平路极速(km/h)',
    'AEB制动距离(m)',
    'AEB安全裕度(m)',
    ...BENCHMARK_PARAM_KEYS.flatMap((k) => [PARAM_KEY_LABEL[k], `${PARAM_KEY_LABEL[k]}_来源`]),
  ];

  const rows: string[][] = [];

  const pushRow = (
    name: string,
    kind: string,
    fileName: string,
    physics: DynamicsWorkspaceState['vehiclePhysics'],
    sources?: Record<BenchmarkParamKey, ParamSource>,
  ) => {
    const longi = computeLongitudinalEnvelope(physics, b.roadFrictionMu, alpha);
    const brk = computeBrakingAnalysis(
      physics,
      b,
      alpha,
      Math.max(100, workspace.sizingTargets.targetMaxSpeedKmh + 20),
    );
    const aeb = brk.modes?.aeb ?? null;

    rows.push([
      name,
      kind,
      fileName,
      longi.maxPeakGrade ? longi.maxPeakGrade.gradePct.toFixed(2) : '',
      longi.maxSpeedFlatPeakKmh.toFixed(2),
      aeb?.stopDistanceM !== null && aeb?.stopDistanceM !== undefined
        ? aeb.stopDistanceM.toFixed(2)
        : '失控',
      aeb?.safetyMarginM !== null && aeb?.safetyMarginM !== undefined
        ? aeb.safetyMarginM.toFixed(2)
        : '',
      ...BENCHMARK_PARAM_KEYS.flatMap((k) => [
        String(physics[k]),
        sources ? `${sources[k]}(${SOURCE_LABEL_ZH[sources[k]]})` : 'current(主方案)',
      ]),
    ]);
  };

  pushRow('当前研究方案', 'workspace', '工作台实时参数', workspace.vehiclePhysics);
  for (const v of benchmarks) {
    pushRow(v.displayName, 'benchmark', v.sourceFileName, v.physics, v.sources);
  }

  const bat = computeBatteryReportContext(workspace);
  const batHeaders = [
    '电池与工况续航矩阵-工况',
    '载荷系数α',
    '标称电量(kWh)',
    '电池质量变化(kg)',
    '可用电量(kWh)',
    '等效均速(km/h)',
    '续航里程(km)',
    '连续作业时长(h)',
    '百公里电耗(kWh/100km)',
    '附件功耗占比(%)',
    '目标达标',
    '状态',
  ];
  const batRows = bat.matrixCells.map((cell) => {
    const scName =
      bat.batteryRange.scenarios.find((sc) => sc.id === cell.scenarioId)?.name ?? cell.scenarioId;
    const fwd = cell.forward;
    return [
      scName,
      cell.loadAlpha.toFixed(2),
      String(cell.packKwh),
      fwd.valid ? Math.round(fwd.deltaMassKg).toString() : '',
      fwd.valid ? fwd.usableKwh.toFixed(2) : '',
      fwd.valid ? fwd.avgSpeedKmh.toFixed(2) : '',
      fwd.rangeKm !== null ? fwd.rangeKm.toFixed(2) : '',
      fwd.hours !== null ? fwd.hours.toFixed(2) : '',
      fwd.kwhPer100Km !== null ? fwd.kwhPer100Km.toFixed(2) : '',
      fwd.valid ? fwd.accessorySharePct.toFixed(1) : '',
      cell.meetsTarget === null ? '' : cell.meetsTarget ? '达标' : '未达标',
      fwd.status,
    ];
  });

  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
    '',
    batHeaders.map(escapeCsvCell).join(','),
    ...batRows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  return `\uFEFF${csvLines.join('\r\n')}`;
}

export function exportDynamicsCsvReport(input: DynamicsReportInput): void {
  const now = input.now ?? new Date();
  const csv = buildDynamicsCsvContent({ ...input, now });
  const fileName = `${buildReportFileBase('L4动力制动对标参数', input.workspace.vehiclePhysics.driveType, now)}.csv`;
  saveTextReport(fileName, csv, 'text/csv');
}
