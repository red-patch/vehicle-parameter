// ============================================================================
// 电池选型与工况续航研究 — 独立离线报告生成器（HTML / Markdown / CSV）
// 特点：零 DOM 依赖、强制亮色静态 hex SVG（零 var(--*)）、UTF-8 BOM CSV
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
} from '../../utils/reportExport';
import {
  renderBatteryRangeCurveSvgString,
  renderEnergyBreakdownSvgString,
} from '../DynamicsSelection/charts/batteryChartSvg';
import { STATIC_LIGHT_CHART_PALETTE } from '../DynamicsSelection/charts/chartTheme';
import { DEFAULT_BRAKING_ENV } from '../DynamicsSelection/engine/constants';
import { resolveLoadAlpha } from '../DynamicsSelection/engine/longitudinalModel';
import {
  computeBatteryRangeCurve,
  computeBatteryRangeMatrix,
  computeForwardRange,
  computeHvAccessoryPowerKw,
  computeLvAccessoryPowerWatts,
  sanitizeCandidatePacks,
  solveReverseBatterySizing,
} from '../DynamicsSelection/engine/rangeModel';
import type { ReverseSizingResult } from '../DynamicsSelection/types';
import type { BatteryLabWorkspace } from './useBatteryLabParams';

export interface BatteryReportInput {
  workspace: BatteryLabWorkspace;
  now?: Date;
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

function computeReportContext(workspace: BatteryLabWorkspace) {
  const brakingEnv = {
    ...DEFAULT_BRAKING_ENV,
    maxRegenPowerKw: workspace.maxRegenPowerKw,
  };
  const { batteryRange } = workspace;
  const activeScenario =
    batteryRange.scenarios.find((sc) => sc.id === batteryRange.activeScenarioId) ??
    batteryRange.scenarios[0];
  const forward = computeForwardRange(
    workspace.vehiclePhysics,
    brakingEnv,
    workspace.loadView,
    batteryRange,
    activeScenario,
    batteryRange.selectedPackKwh,
  );
  const reverse = solveReverseBatterySizing(
    workspace.vehiclePhysics,
    brakingEnv,
    workspace.loadView,
    batteryRange,
    activeScenario,
  );
  const matrixCells = computeBatteryRangeMatrix(
    workspace.vehiclePhysics,
    brakingEnv,
    workspace.loadView,
    batteryRange,
  );
  const curve = computeBatteryRangeCurve(
    workspace.vehiclePhysics,
    brakingEnv,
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

export function buildBatteryHtmlReport(input: BatteryReportInput): string {
  const { workspace } = input;
  const now = input.now ?? new Date();
  const alpha = resolveLoadAlpha(workspace.loadView);
  const p = workspace.vehiclePhysics;
  const ctx = computeReportContext(workspace);

  const svgBreakdown = renderEnergyBreakdownSvgString(
    ctx.forward,
    ctx.activeScenario.name,
    ctx.batteryRange.selectedPackKwh,
    STATIC_LIGHT_CHART_PALETTE,
  );
  const svgRangeCurve = renderBatteryRangeCurveSvgString({
    curve: ctx.curve,
    candidatePacksKwh: ctx.candidatePacks,
    selectedPackKwh: ctx.batteryRange.selectedPackKwh,
    reverse: ctx.reverse,
    targetRangeKm: ctx.batteryRange.targetRangeKm,
    targetHours: ctx.batteryRange.targetHours,
    useRangeTarget: ctx.batteryRange.useRangeTarget,
    useHoursTarget: ctx.batteryRange.useHoursTarget,
    scenarioName: ctx.activeScenario.name,
    yMode: 'range',
    palette: STATIC_LIGHT_CHART_PALETTE,
  });

  const chartsSection = buildReportSection(
    '核心能耗与电量-续航图谱（静态亮色矢量）',
    2,
    `<div style="display:flex;flex-direction:column;gap:12px;margin-top:12px;">${svgBreakdown}${svgRangeCurve}</div>`,
    'brand',
  );

  const includedScenarios = ctx.batteryRange.scenarios.filter((sc) => sc.includeInMatrix);
  const matrixRowsHtml = includedScenarios
    .map((sc) => {
      const cells = ctx.candidatePacks
        .map((pack) => {
          const cell = ctx.matrixCells.find(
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

  const matrixSection = buildReportSection(
    '多电池 × 多工况续航对照矩阵',
    includedScenarios.length,
    buildReportTable({
      headers: ['对比工况', ...ctx.candidatePacks.map((k) => `${k} kWh`)],
      widths: [
        '22%',
        ...ctx.candidatePacks.map(
          () => `${(78 / Math.max(1, ctx.candidatePacks.length)).toFixed(1)}%`,
        ),
      ],
      bodyRows: matrixRowsHtml ? [matrixRowsHtml] : [],
      emptyText: '未勾选纳入对比矩阵的工况',
    }),
    'asset',
  );

  const segRowsHtml = ctx.activeScenario.segments
    .map((seg, idx) => {
      const distShare = ctx.forward.segmentDistanceSharesPct[idx] ?? 0;
      return `<tr>
        <td class="rp-td-name">${escapeHtml(seg.label)}</td>
        <td>${seg.speedKmh.toFixed(1)} km/h</td>
        <td>${seg.gradePct.toFixed(1)}%</td>
        <td>${seg.timeSharePct.toFixed(1)}%</td>
        <td>${distShare.toFixed(1)}%</td>
      </tr>`;
    })
    .join('');

  const scenarioSection = buildReportSection(
    `主工况分段与附件功耗明细（${ctx.activeScenario.name}）`,
    ctx.activeScenario.segments.length,
    `<div style="font-size:12px;color:#334155;margin-bottom:10px;line-height:1.7;">
      <strong>低压连续功耗：</strong>${ctx.lvTotalWatts.toFixed(1)} W（${ctx.batteryRange.accessoryMode === 'detail' ? `明细 ${ctx.batteryRange.lvDevices.filter((d) => d.enabled).length} 项` : '快速汇总'}，含工况附加 ${ctx.activeScenario.lvExtraWatts} W） ·
      <strong>高压附件：</strong>${ctx.hvKw.toFixed(2)} kW（空调 ${ctx.activeScenario.hvHvacKw} + 热管理 ${ctx.activeScenario.hvTmsKw} + 作业上装 ${ctx.activeScenario.hvWorkKw} kW） ·
      <strong>动态修正系数：</strong>${ctx.activeScenario.dynamicFactor.toFixed(2)} ·
      <strong>低温容量保持率：</strong>${(ctx.activeScenario.tempCapacityRatio * 100).toFixed(0)}%
    </div>${buildReportTable({
      headers: ['分段名称', '车速', '坡度', '时间占比', '折算里程占比'],
      widths: ['32%', '17%', '17%', '17%', '17%'],
      bodyRows: [segRowsHtml],
    })}`,
    'info',
  );

  const paramRows = [
    ['整备质量 / 额定载重', `${p.curbWeightKg} kg / ${p.payloadKg} kg`],
    ['滚阻 f / 风阻 Cd / 迎风面积 A', `${p.rollingResistance} / ${p.dragCoeff} / ${p.frontalAreaM2} m²`],
    ['链路效率（ηt / ηm / ηbat / ηdcdc）', `${p.drivetrainEfficiency} / ${ctx.batteryRange.motorInverterEfficiency} / ${ctx.batteryRange.batteryDischargeEfficiency} / ${ctx.batteryRange.dcdcEfficiency}`],
    ['电池可用口径（SOC × SOH × 温度）', `${(ctx.batteryRange.usableSocRatio * 100).toFixed(0)}% × ${(ctx.batteryRange.sohRatio * 100).toFixed(0)}% × ${(ctx.activeScenario.tempCapacityRatio * 100).toFixed(0)}%`],
    ['质量耦合设置', ctx.batteryRange.enableMassCoupling ? `开启（基准 ${ctx.batteryRange.referenceBatteryKwh} kWh，成组密度 ${ctx.batteryRange.packEnergyDensityWhKg} Wh/kg）` : '关闭（固定车重）'],
    ['反向选型结论（' + ctx.reverse.loadBasisLabel + '）', `最小标称 ${formatReverseStatusLabel(ctx.reverse)} → 推荐标准包 ${ctx.reverse.recommendedPackKwh !== null ? `${ctx.reverse.recommendedPackKwh} kWh` : '无匹配档位'}${ctx.reverse.gvwExceeded ? `（⚠ 超基准满载 +${Math.round(ctx.reverse.overweightKg)} kg）` : ''}`],
  ]
    .map(([k, v]) => `<tr><td class="rp-td-name">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join('');

  const paramsSection = buildReportSection(
    '核心建模参数与反向选型结论',
    undefined,
    buildReportTable({
      headers: ['参数 / 指标', '设定与求解值'],
      widths: ['38%', '62%'],
      bodyRows: [paramRows],
    }),
    ctx.reverse.status === 'ok' && ctx.reverse.recommendedPackKwh !== null ? 'success' : 'warning',
  );

  return buildReportHtmlDocument({
    title: '电池选型与工况续航研究报告',
    subtitle: '基于工况速度占比分段法、附件高低压母线净汇与电池自重耦合模型',
    metaItems: [
      { label: '主工况', value: ctx.activeScenario.name },
      { label: '载重工况 α', value: `${(alpha * 100).toFixed(0)}%（有效质量 ${Math.round(ctx.forward.effectiveMassKg)} kg）` },
      { label: '当前电池包', value: `${ctx.batteryRange.selectedPackKwh} kWh（可用 ${ctx.forward.usableKwh.toFixed(1)} kWh）` },
      { label: '选型目标', value: `${ctx.batteryRange.useRangeTarget ? `${ctx.batteryRange.targetRangeKm} km` : '—'} / ${ctx.batteryRange.useHoursTarget ? `${ctx.batteryRange.targetHours} h` : '—'}` },
    ],
    stats: [
      {
        label: '主工况续航 (km)',
        value: ctx.forward.rangeKm !== null ? ctx.forward.rangeKm.toFixed(1) : '—',
        tone: 'brand',
      },
      {
        label: '连续作业时长 (h)',
        value: ctx.forward.hours !== null ? ctx.forward.hours.toFixed(1) : '—',
        tone: 'success',
      },
      {
        label: '综合百公里电耗',
        value: ctx.forward.kwhPer100Km !== null ? `${ctx.forward.kwhPer100Km.toFixed(1)} kWh` : '—',
        tone: 'asset',
      },
      {
        label: '反向最小电量',
        value: formatReverseStatusLabel(ctx.reverse),
        tone: ctx.reverse.status === 'ok' ? 'brand' : 'danger',
      },
      {
        label: '推荐标准包',
        value: ctx.reverse.recommendedPackKwh !== null ? `${ctx.reverse.recommendedPackKwh} kWh` : '需扩容',
        tone: ctx.reverse.recommendedPackKwh !== null ? 'success' : 'danger',
      },
    ],
    content: `${chartsSection}${matrixSection}${scenarioSection}${paramsSection}`,
    generatedAt: formatReportTimestamp(now),
  });
}

export function exportBatteryHtmlReport(input: BatteryReportInput): void {
  const now = input.now ?? new Date();
  const html = buildBatteryHtmlReport({ ...input, now });
  const fileName = `${buildReportFileBase('电池选型与工况续航报告', `${input.workspace.batteryRange.selectedPackKwh}kWh`, now)}.html`;
  saveTextReport(fileName, html, 'text/html');
}

export function buildBatteryMarkdownReport(input: BatteryReportInput): string {
  const { workspace } = input;
  const now = input.now ?? new Date();
  const alpha = resolveLoadAlpha(workspace.loadView);
  const ctx = computeReportContext(workspace);
  const includedScenarios = ctx.batteryRange.scenarios.filter((sc) => sc.includeInMatrix);

  const lines: string[] = [
    '# 电池选型与工况续航研究结论',
    '',
    `- 生成时间：${formatReportTimestamp(now)}`,
    `- 主工况：**${escapeMarkdownCell(ctx.activeScenario.name)}**（等效均速 **${ctx.forward.avgSpeedKmh.toFixed(1)} km/h**，载荷系数 **α=${alpha.toFixed(2)}**，有效质量 **${Math.round(ctx.forward.effectiveMassKg)} kg**）`,
    `- 当前电池包：**${ctx.batteryRange.selectedPackKwh} kWh**（可用 **${ctx.forward.usableKwh.toFixed(1)} kWh**，电池质量耦合：**${ctx.batteryRange.enableMassCoupling ? '开启' : '关闭'}**，质量变化 **${ctx.forward.deltaMassKg >= 0 ? '+' : ''}${Math.round(ctx.forward.deltaMassKg)} kg**）`,
    `- 附件连续功耗：低压 **${ctx.lvTotalWatts.toFixed(1)} W**（${ctx.batteryRange.accessoryMode === 'detail' ? `明细 ${ctx.batteryRange.lvDevices.filter((d) => d.enabled).length} 项` : '快速汇总'}，含工况附加 **${ctx.activeScenario.lvExtraWatts} W**）· 高压环境/作业 **${ctx.hvKw.toFixed(2)} kW**（附件占比 **${ctx.forward.accessorySharePct.toFixed(1)}%**）`,
    `- 正向结果：续航里程 **${ctx.forward.rangeKm !== null ? `${ctx.forward.rangeKm.toFixed(1)} km` : '—'}** · 连续作业时长 **${ctx.forward.hours !== null ? `${ctx.forward.hours.toFixed(1)} h` : '—'}** · 百公里电耗 **${ctx.forward.kwhPer100Km !== null ? `${ctx.forward.kwhPer100Km.toFixed(1)} kWh/100km` : '—'}**`,
    `- 反向选型结论（${ctx.reverse.loadBasisLabel}）：目标 **${ctx.batteryRange.useRangeTarget ? `${ctx.batteryRange.targetRangeKm} km` : '—'} / ${ctx.batteryRange.useHoursTarget ? `${ctx.batteryRange.targetHours} h` : '—'}** → 最小标称电量 **${formatReverseStatusLabel(ctx.reverse)}** · 推荐标准包 **${ctx.reverse.recommendedPackKwh !== null ? `${ctx.reverse.recommendedPackKwh} kWh` : '无匹配档位'}**${ctx.reverse.gvwExceeded ? `（⚠ 超基准满载 +${Math.round(ctx.reverse.overweightKg)} kg）` : ''}`,
    '',
    '## 主工况速度分段表',
    '',
    buildMarkdownTable(
      ['分段', '车速 (km/h)', '坡度 (%)', '时间占比 (%)', '折算里程占比 (%)'],
      ctx.activeScenario.segments.map((seg, idx) => [
        escapeMarkdownCell(seg.label),
        seg.speedKmh.toFixed(1),
        seg.gradePct.toFixed(1),
        seg.timeSharePct.toFixed(1),
        (ctx.forward.segmentDistanceSharesPct[idx] ?? 0).toFixed(1),
      ]),
    ),
    '',
  ];

  if (includedScenarios.length > 0) {
    lines.push(
      '## 多电池 × 多工况续航矩阵',
      '',
      buildMarkdownTable(
        ['工况', ...ctx.candidatePacks.map((k) => `${k} kWh`)],
        includedScenarios.map((sc) => [
          escapeMarkdownCell(sc.name),
          ...ctx.candidatePacks.map((pack) => {
            const cell = ctx.matrixCells.find(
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

export function exportBatteryMarkdownReport(input: BatteryReportInput): void {
  const now = input.now ?? new Date();
  const md = buildBatteryMarkdownReport({ ...input, now });
  const fileName = `${buildReportFileBase('电池选型与工况续航结论', `${input.workspace.batteryRange.selectedPackKwh}kWh`, now)}.md`;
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

export function buildBatteryCsvContent(input: BatteryReportInput): string {
  const ctx = computeReportContext(input.workspace);
  const headers = [
    '工况名称',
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

  const rows = ctx.matrixCells.map((cell) => {
    const scName =
      ctx.batteryRange.scenarios.find((sc) => sc.id === cell.scenarioId)?.name ?? cell.scenarioId;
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
  ];
  return `\uFEFF${csvLines.join('\r\n')}`;
}

export function exportBatteryCsvReport(input: BatteryReportInput): void {
  const now = input.now ?? new Date();
  const csv = buildBatteryCsvContent({ ...input, now });
  const fileName = `${buildReportFileBase('电池与工况续航矩阵', `${input.workspace.batteryRange.selectedPackKwh}kWh`, now)}.csv`;
  saveTextReport(fileName, csv, 'text/csv');
}
