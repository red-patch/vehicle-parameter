// ============================================================================
// 整车 BOM · 多轮次报价对比视图
// - itemized vs itemized 六项精确守恒分解：价差 + 量差 + 新增 - 取消 + 桥与利润 + 税额 = ΔtaxedTotal
// - lump_sum 轮次自动降级为整车总额对比并显式提示
// - 支持筛选仅看有差异零件 + 导出对比 CSV
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Alert, Select, Tag, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import ListToolbar from '../common/ListToolbar';
import SearchInput from '../common/SearchInput';
import FacetChips, { type FacetOption } from '../common/FacetChips';
import DataTable from '../common/DataTable';
import ExportActionButton from '../common/ExportActionButton';
import { NUMERIC_COLUMN, pagePagination } from '../common/tablePresets';
import type {
  BomPendingPricingPolicy,
  BomQuoteRound,
  RoundDiffCategory,
  RoundLineDiff,
} from './types';
import { compareRounds } from './engine/bomEngine';
import { buildRoundComparisonCsv, saveTextFileCrossPlatform } from './engine/bomReportBuilder';

interface RoundComparisonViewProps {
  rounds: BomQuoteRound[];
  pendingPricingPolicy: BomPendingPricingPolicy;
}

const CATEGORY_LABEL: Record<RoundDiffCategory, { label: string; color?: string }> = {
  unchanged: { label: '无变化' },
  price_changed: { label: '单价变化', color: 'blue' },
  qty_changed: { label: '用量变化', color: 'purple' },
  price_and_qty_changed: { label: '价量同变', color: 'geekblue' },
  added: { label: '新增零件', color: 'orange' },
  cancelled: { label: '取消/移除', color: 'green' },
  status_changed: { label: '状态变化', color: 'gold' },
};

const fmtSigned = (n: number): string => {
  const abs = Math.abs(n).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n > 0.005) return `+¥${abs}`;
  if (n < -0.005) return `-¥${abs}`;
  return '¥0.00';
};

const fmtPlain = (n: number): string =>
  `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const RoundComparisonView: React.FC<RoundComparisonViewProps> = ({
  rounds,
  pendingPricingPolicy,
}) => {
  const [baseId, setBaseId] = useState<string>(() => rounds[0]?.id ?? '');
  const [targetId, setTargetId] = useState<string>(() =>
    rounds.length >= 2 ? rounds[rounds.length - 1].id : rounds[0]?.id ?? '',
  );
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');

  // 当轮次增删导致原选择失效时自动修正
  const resolvedBase = rounds.find((r) => r.id === baseId) ?? rounds[0];
  const resolvedTarget =
    rounds.find((r) => r.id === targetId) ?? rounds[rounds.length - 1] ?? rounds[0];

  const comparison = useMemo(() => {
    if (!resolvedBase || !resolvedTarget) return null;
    return compareRounds(resolvedBase, resolvedTarget, pendingPricingPolicy);
  }, [resolvedBase, resolvedTarget, pendingPricingPolicy]);

  const categoryChips = useMemo<FacetOption[]>(() => {
    if (!comparison) return [];
    const diffs = comparison.lineDiffs;
    return [
      {
        value: 'changed_only',
        label: '仅看变动项',
        count: diffs.filter((d) => d.category !== 'unchanged').length,
      },
      {
        value: 'price_changed',
        label: '单价变化',
        count: diffs.filter((d) => d.category === 'price_changed' || d.category === 'price_and_qty_changed').length,
      },
      {
        value: 'added',
        label: '新增',
        count: diffs.filter((d) => d.category === 'added').length,
        tone: 'warning',
      },
      {
        value: 'cancelled',
        label: '取消',
        count: diffs.filter((d) => d.category === 'cancelled').length,
      },
    ];
  }, [comparison]);

  const filteredDiffs = useMemo(() => {
    if (!comparison) return [];
    const q = search.trim().toLowerCase();
    return comparison.lineDiffs.filter((d) => {
      if (categoryFilter === 'changed_only' && d.category === 'unchanged') return false;
      if (
        categoryFilter === 'price_changed' &&
        d.category !== 'price_changed' &&
        d.category !== 'price_and_qty_changed'
      ) {
        return false;
      }
      if (categoryFilter === 'added' && d.category !== 'added') return false;
      if (categoryFilter === 'cancelled' && d.category !== 'cancelled') return false;
      if (!q) return true;
      return `${d.subsystem} ${d.name} ${d.spec ?? ''}`.toLowerCase().includes(q);
    });
  }, [comparison, search, categoryFilter]);

  const handleExportCsv = async () => {
    if (!comparison) return;
    const csv = buildRoundComparisonCsv(comparison);
    const ok = await saveTextFileCrossPlatform(
      csv,
      `BOM轮次对比_${comparison.baseRoundName}_vs_${comparison.targetRoundName}.csv`,
      'text/csv;charset=utf-8',
      'CSV 表格',
      ['csv'],
    );
    if (ok) message.success('对比 CSV 已导出');
  };

  if (rounds.length < 2 || !comparison) {
    return (
      <div className="h-full flex items-center justify-center">
        <Alert
          type="info"
          showIcon
          title="需要至少 2 个报价轮次才能进行跨轮次对比"
          description="请通过右上角「导入 Excel」导入新一轮报价，或在「降本沙盘」将模拟方案另存为新轮次。"
        />
      </div>
    );
  }

  const columns: ColumnsType<RoundLineDiff> = [
    {
      title: '子系统',
      dataIndex: 'subsystem',
      width: 110,
      ellipsis: true,
    },
    {
      title: '零件名称',
      key: 'name',
      width: 210,
      render: (_, r) => (
        <div className="min-w-0">
          <div className="font-medium text-1 truncate">{r.name}</div>
          {r.spec && <div className="text-caption text-3 truncate">{r.spec}</div>}
        </div>
      ),
    },
    {
      title: '变动分类',
      dataIndex: 'category',
      width: 100,
      render: (cat: RoundDiffCategory) => {
        const meta = CATEGORY_LABEL[cat];
        return (
          <Tag color={meta.color} className="m-0">
            {meta.label}
          </Tag>
        );
      },
    },
    {
      title: '用量变化',
      key: 'qty',
      width: 96,
      ...NUMERIC_COLUMN,
      render: (_, r) => (
        <span className="font-mono tabular-nums text-aux">
          {r.baseQty} → {r.targetQty}
        </span>
      ),
    },
    {
      title: '基准小计(不含税)',
      dataIndex: 'baseSubtotalUntaxed',
      width: 130,
      ...NUMERIC_COLUMN,
      render: (v: number) => <span className="font-mono tabular-nums text-2">{fmtPlain(v)}</span>,
    },
    {
      title: '目标小计(不含税)',
      dataIndex: 'targetSubtotalUntaxed',
      width: 130,
      ...NUMERIC_COLUMN,
      render: (v: number) => <span className="font-mono tabular-nums text-1">{fmtPlain(v)}</span>,
    },
    {
      title: '价差',
      dataIndex: 'priceVarianceUntaxed',
      width: 110,
      ...NUMERIC_COLUMN,
      render: (v: number) => (
        <span
          className={`font-mono tabular-nums ${
            v > 0.005 ? 'text-danger-text' : v < -0.005 ? 'text-success-text' : 'text-3'
          }`}
        >
          {fmtSigned(v)}
        </span>
      ),
    },
    {
      title: '量差',
      dataIndex: 'qtyVarianceUntaxed',
      width: 100,
      ...NUMERIC_COLUMN,
      render: (v: number) => (
        <span
          className={`font-mono tabular-nums ${
            v > 0.005 ? 'text-danger-text' : v < -0.005 ? 'text-success-text' : 'text-3'
          }`}
        >
          {fmtSigned(v)}
        </span>
      ),
    },
    {
      title: '净变动(不含税)',
      dataIndex: 'totalDeltaUntaxed',
      width: 124,
      ...NUMERIC_COLUMN,
      render: (v: number) => (
        <span
          className={`font-mono tabular-nums font-medium ${
            v > 0.005 ? 'text-danger-text' : v < -0.005 ? 'text-success-text' : 'text-3'
          }`}
        >
          {fmtSigned(v)}
        </span>
      ),
    },
  ];

  const roundOptions = rounds.map((r) => ({
    label: `${r.name}（${r.date}${r.kind === 'lump_sum' ? ' · 一口价' : ''}）`,
    value: r.id,
  }));

  return (
    <div className="h-full min-h-0 flex flex-col gap-3">
      {/* 轮次选择器 + 六项精确守恒分解条 */}
      <div className="rounded-lg border border-default surface-container p-3 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-aux">
            <span className="text-3">基准轮次</span>
            <Select
              size="small"
              value={resolvedBase.id}
              onChange={setBaseId}
              options={roundOptions}
              className="w-[230px]"
            />
            <span className="text-3">对比目标</span>
            <Select
              size="small"
              value={resolvedTarget.id}
              onChange={setTargetId}
              options={roundOptions}
              className="w-[230px]"
            />
          </div>
          <ExportActionButton
            size="small"
            items={[
              {
                key: 'csv',
                label: '导出 CSV',
                onClick: () => void handleExportCsv(),
              },
            ]}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
          {[
            {
              label: '含税总变动 Δ',
              val: comparison.deltaTaxedTotal,
              highlight: true,
            },
            { label: '单价价差', val: comparison.priceVariance },
            { label: '用量量差', val: comparison.qtyVariance },
            { label: '新增零件', val: comparison.addedAmount },
            { label: '取消扣减', val: -comparison.cancelledAmount },
            { label: '制费/利润/调整', val: comparison.bridgeAndProfitDelta },
            { label: '增值税变动', val: comparison.taxDelta },
          ].map((card) => (
            <div
              key={card.label}
              className={`rounded-md border px-2.5 py-2 ${
                card.highlight ? 'border-[var(--brand-border)] bg-brand-weak' : 'border-default surface-inset'
              }`}
            >
              <div className="text-caption text-3 truncate">{card.label}</div>
              <div
                className={`mt-0.5 text-body font-semibold font-mono tabular-nums ${
                  card.val > 0.005
                    ? 'text-danger-text'
                    : card.val < -0.005
                      ? 'text-success-text'
                      : 'text-1'
                }`}
              >
                {fmtSigned(card.val)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {comparison.mode === 'lump_sum_fallback' ? (
        <Alert
          type="info"
          showIcon
          title="包含「一口价」轮次，已降级为整车总额对比"
          description={`基准轮次含税总价 ${fmtPlain(comparison.baseBridge.taxedTotal)}，目标轮次含税总价 ${fmtPlain(comparison.targetBridge.taxedTotal)}，含税净变动 ${fmtSigned(comparison.deltaTaxedTotal)}。`}
        />
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <ListToolbar
            title="零件级价量变动明细"
            count={{ shown: filteredDiffs.length, total: comparison.lineDiffs.length }}
            fill
            filters={
              <div className="flex flex-wrap items-center gap-2">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="搜索零件名、子系统、规格…"
                  width="md"
                />
                <FacetChips
                  options={categoryChips}
                  value={categoryFilter}
                  onChange={setCategoryFilter}
                  clearable
                />
              </div>
            }
          >
            <DataTable<RoundLineDiff>
              dataSource={filteredDiffs}
              columns={columns}
              rowKey="canonicalKey"
              scrollX={1100}
              fill
              pagination={pagePagination()}
              resetPageKey={`${resolvedBase.id}|${resolvedTarget.id}|${search}|${categoryFilter}`}
            />
          </ListToolbar>
        </div>
      )}
    </div>
  );
};

export default RoundComparisonView;
