// ============================================================================
// VPW Phase 1「整车 BOM」报表导出与跨端文件 I/O
// - UTF-8 BOM CSV（Excel 打开无中文乱码）
// - 独立亮色静态 SVG HTML 汇报单（复用 VPW 统一报告模板与 STATIC_LIGHT_CHART_PALETTE，零硬编码色值）
// - Tauri 2 双态 I/O（isTauri() 门控动态导入 plugin-dialog / plugin-fs + 浏览器 Blob 兜底）
// ============================================================================

import { isTauri } from '@tauri-apps/api/core';
import {
  buildReportHtmlDocument,
  buildReportSection,
  buildReportTable,
  escapeHtml,
  formatReportTimestamp,
} from '../../../utils/reportExport';
import { STATIC_LIGHT_CHART_PALETTE } from '../../DynamicsSelection/charts/chartTheme';
import type {
  BomCostBridgeResult,
  BomProject,
  BomQuoteRound,
  BomTaxDisplayMode,
  RoundComparisonResult,
} from '../types';
import { round2, toDisplayAmount } from './bomEngine';

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const PART_TYPE_LABELS: Record<string, string> = {
  purchased: '外购件',
  custom_molded: '开模/定制件',
  standard: '标准件',
  consumable: '辅材耗材',
  other: '其他',
};

const STATUS_LABELS: Record<string, string> = {
  active: '生效',
  pending_verify: '待核价',
  cancelled: '已取消',
};

/** 生成 BOM 成本台账 CSV（带 UTF-8 BOM） */
export function buildBomLedgerCsv(
  project: BomProject,
  round: BomQuoteRound,
  bridge: BomCostBridgeResult,
  taxDisplayMode: BomTaxDisplayMode,
): string {
  const taxLabel = taxDisplayMode === 'taxed' ? `含税(${Math.round(bridge.taxRate * 100)}%)` : '不含税';
  const headers = [
    '子系统',
    '零件名称',
    '型号规格',
    '供应商',
    '零件属性',
    '计价模式',
    '状态',
    '用量',
    '单位',
    `报价小计(${taxLabel},元)`,
    `目标价小计(${taxLabel},元)`,
    `超目标差额(${taxLabel},元)`,
    '重量小计(kg)',
    '功耗小计(W)',
    '备注',
  ];

  const rows = bridge.lines.map((c) => {
    const l = c.line;
    const quoteDisplay = toDisplayAmount(c.quoteSubtotalUntaxed, taxDisplayMode, bridge.taxRate);
    const targetDisplay =
      c.targetSubtotalUntaxed !== null
        ? toDisplayAmount(c.targetSubtotalUntaxed, taxDisplayMode, bridge.taxRate)
        : '';
    const diffDisplay =
      c.varianceUntaxed !== null
        ? toDisplayAmount(c.varianceUntaxed, taxDisplayMode, bridge.taxRate)
        : '';
    const modeLabel =
      l.pricingMode === 'package_master'
        ? `打包主行(${l.packageGroupId ?? ''})`
        : l.pricingMode === 'package_member'
          ? `打包子行(${l.packageGroupId ?? ''})`
          : '独立单价';
    return [
      l.subsystem,
      l.name,
      l.spec ?? '',
      l.supplier ?? '',
      PART_TYPE_LABELS[l.partType] ?? l.partType,
      modeLabel,
      STATUS_LABELS[c.effectiveStatus] ?? c.effectiveStatus,
      l.quantity,
      l.unit,
      quoteDisplay,
      targetDisplay,
      diffDisplay,
      c.weightSubtotalKg,
      c.powerSubtotalW,
      l.remark ?? '',
    ].map(csvEscape);
  });

  const summaryRows = [
    [],
    [`项目：${project.name}`, `轮次：${round.name}`, `日期：${round.date}`, `口径：${taxLabel}`],
    ['BOM 物料小计（不含税）', bridge.bomSubtotalUntaxed],
    ['制费与辅材（不含税）', bridge.manufacturingAndConsumables],
    ['其他管理/摊销费用（不含税）', bridge.otherOverhead],
    ['利润额（不含税）', bridge.profitAmount],
    ['整车不含税总价', bridge.untaxedTotal],
    [`增值税额（${Math.round(bridge.taxRate * 100)}%）`, bridge.taxAmount],
    ['整车含税总价', bridge.taxedTotal],
  ].map((r) => r.map(csvEscape));

  const content = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.join(',')),
    ...summaryRows.map((r) => r.join(',')),
  ].join('\r\n');
  return `\uFEFF${content}`;
}

/** 生成轮次对比 CSV（带 UTF-8 BOM） */
export function buildRoundComparisonCsv(comparison: RoundComparisonResult): string {
  const headers = [
    '子系统',
    '零件名称',
    '规格',
    '变化分类',
    `${comparison.baseRoundName}用量`,
    `${comparison.targetRoundName}用量`,
    `${comparison.baseRoundName}小计(不含税)`,
    `${comparison.targetRoundName}小计(不含税)`,
    '价差(不含税)',
    '量差(不含税)',
    '新增额(不含税)',
    '取消额(不含税)',
    '总变化(不含税)',
  ];

  const rows = comparison.lineDiffs.map((d) =>
    [
      d.subsystem,
      d.name,
      d.spec ?? '',
      d.category,
      d.baseQty,
      d.targetQty,
      d.baseSubtotalUntaxed,
      d.targetSubtotalUntaxed,
      d.priceVarianceUntaxed,
      d.qtyVarianceUntaxed,
      d.addedAmountUntaxed,
      d.cancelledAmountUntaxed,
      d.totalDeltaUntaxed,
    ].map(csvEscape),
  );

  const footer = [
    [],
    ['总含税变化 ΔtaxedTotal', comparison.deltaTaxedTotal],
    ['价差汇总', comparison.priceVariance],
    ['量差汇总', comparison.qtyVariance],
    ['新增汇总', comparison.addedAmount],
    ['取消汇总（扣减）', -comparison.cancelledAmount],
    ['制费/利润/调整变化', comparison.bridgeAndProfitDelta],
    ['税额变化', comparison.taxDelta],
  ].map((r) => r.map(csvEscape));

  return `\uFEFF${[
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.join(',')),
    ...footer.map((r) => r.join(',')),
  ].join('\r\n')}`;
}

/** 生成独立亮色静态 SVG HTML 整车成本汇报单 */
export function buildStandaloneBomHtmlReport(
  project: BomProject,
  round: BomQuoteRound,
  bridge: BomCostBridgeResult,
  now = new Date(),
): string {
  const palette = STATIC_LIGHT_CHART_PALETTE;
  const maxSub = Math.max(1, ...bridge.subsystemBreakdown.map((s) => s.quoteTaxed));
  const barSvgRows = bridge.subsystemBreakdown
    .slice(0, 10)
    .map((s, idx) => {
      const y = 16 + idx * 32;
      const barW = Math.max(6, Math.round((s.quoteTaxed / maxSub) * 340));
      return `
        <text x="0" y="${y + 14}" fill="${palette.textMuted}" font-size="12" font-family="system-ui, -apple-system, sans-serif">${escapeHtml(s.subsystem)}</text>
        <rect x="120" y="${y}" width="${barW}" height="20" rx="4" fill="${palette.peakLine}" />
        <text x="${128 + barW}" y="${y + 14}" fill="${palette.textPrimary}" font-size="12" font-family="ui-monospace, monospace">¥${formatMoney(s.quoteTaxed)} (${s.sharePercent}%)</text>
      `;
    })
    .join('');

  const svgHeight = Math.max(80, bridge.subsystemBreakdown.slice(0, 10).length * 32 + 24);
  const chartSvg = `<svg width="100%" height="${svgHeight}" viewBox="0 0 680 ${svgHeight}" xmlns="http://www.w3.org/2000/svg">${barSvgRows}</svg>`;

  const chartSection = buildReportSection(
    '一、子系统含税成本分布',
    bridge.subsystemBreakdown.length,
    chartSvg,
    'brand',
  );

  const bridgeRows = [
    ['BOM 物料小计（不含税）', `¥${formatMoney(bridge.bomSubtotalUntaxed)}`],
    ['制费与辅材（不含税）', `¥${formatMoney(bridge.manufacturingAndConsumables)}`],
    ['其他管理/摊销费用（不含税）', `¥${formatMoney(bridge.otherOverhead)}`],
    ['利润额（不含税）', `¥${formatMoney(bridge.profitAmount)}`],
    ['整车不含税总价', `¥${formatMoney(bridge.untaxedTotal)}`],
    [`增值税额（${Math.round(bridge.taxRate * 100)}%）`, `¥${formatMoney(bridge.taxAmount)}`],
    ['整车含税总价', `¥${formatMoney(bridge.taxedTotal)}`],
  ].map(([k, v]) => `<tr><td class="rp-td-name">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`);

  const bridgeSection = buildReportSection(
    '二、单车成本桥明细（不含税 → 含税）',
    undefined,
    buildReportTable({
      headers: ['成本项', '金额（元）'],
      widths: ['55%', '45%'],
      bodyRows: bridgeRows,
    }),
    'info',
  );

  const ledgerRows = bridge.lines
    .filter((l) => l.effectiveStatus !== 'cancelled')
    .map((c) => {
      const taxedSub = round2(c.quoteSubtotalUntaxed * (1 + bridge.taxRate));
      return `<tr>
        <td>${escapeHtml(c.line.subsystem)}</td>
        <td class="rp-td-name">${escapeHtml(c.line.name)}</td>
        <td>${escapeHtml(c.line.spec ?? '-')}</td>
        <td>${c.line.quantity} ${escapeHtml(c.line.unit)}</td>
        <td>¥${formatMoney(c.quoteSubtotalUntaxed)}</td>
        <td>¥${formatMoney(taxedSub)}</td>
        <td>${escapeHtml(STATUS_LABELS[c.effectiveStatus] ?? c.effectiveStatus)}</td>
      </tr>`;
    });

  const ledgerSection = buildReportSection(
    '三、有效 BOM 明细清单',
    ledgerRows.length,
    buildReportTable({
      headers: ['子系统', '零件名称', '型号规格', '用量', '不含税小计', '含税小计', '状态'],
      widths: ['13%', '22%', '20%', '9%', '13%', '13%', '10%'],
      bodyRows: ledgerRows,
      emptyText: '当前轮次无有效明细行',
    }),
    'asset',
  );

  return buildReportHtmlDocument({
    title: `${project.name} · 整车 BOM 成本汇报单`,
    subtitle: `当前轮次：${round.name}（${round.date}） · 增值税率 ${Math.round(bridge.taxRate * 100)}%`,
    metaItems: [
      { label: '项目名称', value: project.name },
      { label: '报价轮次', value: round.name },
      { label: '物理汇总', value: `${bridge.totalWeightKg} kg / ${bridge.totalPowerW} W` },
    ],
    stats: [
      { label: '整车含税总价', value: `¥${formatMoney(bridge.taxedTotal)}`, tone: 'brand' },
      { label: '整车不含税总价', value: `¥${formatMoney(bridge.untaxedTotal)}`, tone: 'asset' },
      { label: 'BOM 物料小计(未税)', value: `¥${formatMoney(bridge.bomSubtotalUntaxed)}`, tone: 'success' },
      { label: '有效 / 待核价', value: `${bridge.activeLineCount} / ${bridge.pendingLineCount}`, tone: bridge.pendingLineCount > 0 ? 'danger' : 'success' },
    ],
    content: `${chartSection}${bridgeSection}${ledgerSection}`,
    generatedAt: formatReportTimestamp(now),
  });
}

/** 统一跨端文本文件保存（Tauri 走原生对话框 + writeTextFile，浏览器/Vitest 走 Blob 下载） */
export async function saveTextFileCrossPlatform(
  content: string,
  defaultFileName: string,
  mimeType: string,
  filterName: string,
  extensions: string[],
): Promise<boolean> {
  if (isTauri()) {
    try {
      const [{ save }, { writeTextFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);
      const targetPath = await save({
        defaultPath: defaultFileName,
        filters: [{ name: filterName, extensions }],
      });
      if (!targetPath) return false;
      await writeTextFile(targetPath, content);
      return true;
    } catch {
      // 回落到浏览器下载
    }
  }

  if (typeof document === 'undefined') return false;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}
