import { SEMANTIC_LIGHT } from '../../../design-tokens';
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
import { BODY_TYPE_META, CARGO_UNIT_SPECS, REGULATION_PROFILES } from './presets';
import type { DerivedMetrics, HealthIssue, VehicleParams } from '../types';

function buildSpecGroups(p: VehicleParams, d: DerivedMetrics) {
  const bodyMeta = BODY_TYPE_META[p.bodyType] ?? BODY_TYPE_META.logistics;
  const unitSpec = CARGO_UNIT_SPECS[p.cargoUnitType] ?? CARGO_UNIT_SPECS.cage;
  const regName = REGULATION_PROFILES[p.regulationProfile].name;

  return [
    {
      group: '整车外廓与底盘',
      rows: [
        ['上装形态', bodyMeta.label, ''],
        ['法规参考红线', regName, ''],
        ['整车外廓尺寸（长×宽×高）', `${Math.round(p.actualOverallLength)} × ${Math.round(p.overallWidth)} × ${Math.round(p.overallHeight)}`, 'mm'],
        ['底盘尺寸（长×宽）', `${Math.round(p.chassisLength)} × ${Math.round(p.chassisWidth)}`, 'mm'],
        ['轴距 / 轮距', `${Math.round(p.wheelbase)} / ${Math.round(p.trackWidth)}`, 'mm'],
        ['前悬 / 后悬', `${Math.round(p.chassisOverhangFront)} / ${Math.round(p.chassisOverhangRear)}`, 'mm'],
        ['货台高 / 最小离地间隙', `${Math.round(p.platformHeight)} / ${Math.round(p.chassisGroundClearance)}`, 'mm'],
        ['接近角 / 离去角 / 通过角', `${p.approachAngle}° / ${p.departureAngle}° / ${d.breakoverAngle}°`, '°'],
        ['轮胎规格（轮径 / 胎宽）', `${p.tireSpec} (R=${Math.round(p.wheelRadius)} / W=${d.tireWidth})`, 'mm'],
      ],
    },
    {
      group: '货厢与装载效率',
      rows: [
        ['货厢外廓（长×宽×高）', `${Math.round(p.cargoLength)} × ${Math.round(p.cargoWidth)} × ${Math.round(p.cargoHeight)}`, 'mm'],
        ['货厢内空（长×宽×高）', `${Math.round(p.innerCargoLength)} × ${Math.round(p.innerCargoWidth)} × ${Math.round(p.innerCargoHeight)}`, 'mm'],
        ['有效内空容积', p.innerCargoVolume, 'm³'],
        ['标准载具选型', unitSpec.name, ''],
        ['最优装入方案', `${d.packingCols} 列 × ${d.packingRows} 行 × ${d.packingLayers} 层 = ${d.packingTotal} 件（利用率 ${d.packingUtilizationPct}%）`, '件'],
      ],
    },
    {
      group: '三电、质量与续航',
      rows: [
        ['电池电量 / Pack 密度', `${p.batteryKwh} kWh / ${p.batteryEnergyDensity} Wh/kg`, '-'],
        ['电池包质量 / 估算厚度', `${d.batteryMassKg} kg / ${d.batteryPackThicknessMm} mm`, '-'],
        ['整备质量 / 额定载重 / 满载总重', `${d.curbWeightKg} / ${p.payloadKg} / ${d.gvwKg}`, 'kg'],
        ['前 / 后轴荷占比', `${Math.round(d.frontAxleLoadRatio * 100)}% / ${Math.round(d.rearAxleLoadRatio * 100)}%`, '%'],
        ['L4 智驾功耗 / 上装功耗', `${p.autonomousPowerW} W / ${p.auxPowerW} W`, 'W'],
        ['预估满载续航 / 作业时长', `${d.estimatedRangeKm} km / ${d.operatingHours} h（@ ${p.cruiseSpeedKmh} km/h）`, '-'],
        ['百公里综合电耗 / 智驾占比', `${d.energyPer100Km} kWh/100km / ${d.autonomousEnergySharePct}%`, '-'],
      ],
    },
    {
      group: '机动、动力与 L4 感知',
      rows: [
        ['转向形式 / 前轮最大转角', `${p.isFourWheelSteer ? '四轮转向 (4WS)' : '前轮转向 (2WS)'} / ${p.maxSteerAngleDeg}°`, '-'],
        ['最小外廓转弯半径 / 通道宽 (轮心 R_fo)', `${d.turningRadiusBodyOuterM} m / ${d.uTurnCorridorM} m (${d.turningRadiusWheelOuterM} m)`, 'm'],
        ['电机峰值功率 / 扭矩', `${p.motorPeakPowerKw} kW / ${p.motorPeakTorqueNm} N·m`, '-'],
        ['最大爬坡度 / 抗侧翻 SSF', `${d.maxGradePct}% / ${d.staticStabilityFactor}`, '-'],
        ['主雷达安装高度 / 前向补盲', `${Math.round(d.lidarHeightMm)} mm / ${p.hasFrontBlindLidar ? '已配置' : '未配置'}`, '-'],
        ['车头近场地面盲区', `${d.frontBlindSpotM} m${d.rearLidarBlocked ? `（后向遮挡 ${d.rearBlockedAngleDeg}°）` : '（后向无遮挡）'}`, 'm'],
      ],
    },
  ];
}

export function exportDesignHtmlReport(
  params: VehicleParams,
  derived: DerivedMetrics,
  healthIssues: HealthIssue[],
  configName = 'L4 无人车概念方案',
  svgMarkup?: string,
): void {
  const now = new Date();
  const groups = buildSpecGroups(params, derived);
  const errorCount = healthIssues.filter(i => i.severity === 'error').length;
  const warningCount = healthIssues.filter(i => i.severity === 'warning').length;

  const specSections = groups
    .map(g => {
      const bodyRows = g.rows
        .map(
          ([k, v, u]) =>
            `<tr><td class="rp-td-name">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td><td class="rp-td-group">${escapeHtml(u || '-')}</td></tr>`,
        )
        .join('');
      return buildReportSection(
        g.group,
        g.rows.length,
        buildReportTable({
          headers: ['参数项', '当前值', '单位'],
          widths: ['38%', '46%', '16%'],
          bodyRows: [bodyRows],
        }),
        'brand',
      );
    })
    .join('');

  const healthRows = healthIssues
    .map(
      issue =>
        `<tr><td class="rp-td-name">${issue.severity === 'error' ? '阻塞' : '提示'}</td><td>${escapeHtml(issue.title)}</td><td>${escapeHtml(issue.detail)}</td></tr>`,
    )
    .join('');

  const healthSection = buildReportSection(
    '工程与法规红线体检',
    healthIssues.length,
    buildReportTable({
      headers: ['级别', '检查项', '详情与建议'],
      widths: ['14%', '30%', '56%'],
      bodyRows: healthRows ? [healthRows] : [],
      emptyText: '全部工程与法规检查通过，无冲突项。',
    }),
    errorCount > 0 ? 'danger' : warningCount > 0 ? 'warning' : 'success',
  );

  const svgSection = svgMarkup
    ? buildReportSection(
        '工程视图快照',
        1,
        `<div style="margin-top:12px;border:1px solid ${SEMANTIC_LIGHT['--border-default']};border-radius:8px;overflow:hidden;background:${SEMANTIC_LIGHT['--surface-1']};">${svgMarkup}</div>`,
        'info',
      )
    : '';

  const html = buildReportHtmlDocument({
    title: `${configName} · 整车概念定义简报`,
    subtitle: 'L4 无人车正向概念设计与跨系统参数耦合推演报告',
    metaItems: [
      { label: '上装形态', value: BODY_TYPE_META[params.bodyType].label },
      { label: '外廓包络', value: `${Math.round(params.actualOverallLength)}×${Math.round(params.overallWidth)}×${Math.round(params.overallHeight)} mm` },
      { label: '法规场景', value: REGULATION_PROFILES[params.regulationProfile].name },
    ],
    stats: [
      { label: '有效内空容积 (m³)', value: params.innerCargoVolume, tone: 'brand' },
      { label: '预估满载续航 (km)', value: derived.estimatedRangeKm, tone: 'success' },
      { label: '额定载重 (kg)', value: params.payloadKg, tone: 'asset' },
      { label: '最小外廓转弯半径 (m)', value: derived.turningRadiusBodyOuterM, tone: 'neutral' },
      { label: '体检阻塞项', value: errorCount, tone: errorCount > 0 ? 'danger' : 'success' },
    ],
    content: `${svgSection}${healthSection}${specSections}`,
    generatedAt: formatReportTimestamp(now),
  });

  const fileName = `${buildReportFileBase('L4概念简报', configName, now)}.html`;
  saveTextReport(fileName, html, 'text/html');
}

export function exportDesignMarkdownReport(
  params: VehicleParams,
  derived: DerivedMetrics,
  healthIssues: HealthIssue[],
  configName = 'L4 无人车概念方案',
): void {
  const now = new Date();
  const groups = buildSpecGroups(params, derived);
  const lines: string[] = [
    `# ${configName} · L4 整车概念参数规格书`,
    '',
    `- 生成时间：${formatReportTimestamp(now)}`,
    `- 核心指标：容积 **${params.innerCargoVolume} m³** · 满载续航 **${derived.estimatedRangeKm} km** · 载重 **${params.payloadKg} kg** · 转弯半径 **${derived.turningRadiusOuterM} m** · 近场盲区 **${dOr(derived.frontBlindSpotM)} m**`,
    '',
  ];

  for (const g of groups) {
    lines.push(`## ${g.group}`, '');
    lines.push(
      buildMarkdownTable(
        ['参数项', '当前值', '单位'],
        g.rows.map(([k, v, u]) => [
          escapeMarkdownCell(k),
          escapeMarkdownCell(v),
          escapeMarkdownCell(u || '-'),
        ]),
      ),
      '',
    );
  }

  lines.push('## 工程与法规体检结论', '');
  if (healthIssues.length === 0) {
    lines.push('- 全部工程物理与法规红线校验通过。', '');
  } else {
    lines.push(
      buildMarkdownTable(
        ['级别', '检查项', '详情'],
        healthIssues.map(i => [
          i.severity === 'error' ? '阻塞' : '提示',
          escapeMarkdownCell(i.title),
          escapeMarkdownCell(i.detail),
        ]),
      ),
      '',
    );
  }

  const fileName = `${buildReportFileBase('L4概念规格书', configName, now)}.md`;
  saveTextReport(fileName, lines.join('\n'), 'text/markdown');
}

const dOr = (n: number) => (Number.isFinite(n) ? n : 0);
