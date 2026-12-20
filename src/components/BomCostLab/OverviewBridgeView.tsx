// ============================================================================
// 整车 BOM · 成本桥与总览视图
// - 4 项核心 KPI 卡片（整车含税/不含税总价、BOM 物料小计、距目标价差距、重量/低压功耗）
// - 交互式成本桥阶梯编辑器（制费辅材 / 管理摊销 / 利润模式与比例 / 税率）
// - 子系统成本占比与超目标排行条形图
// - 一键跨模块同步低压功耗至「电池续航」
// ============================================================================

import React, { useMemo } from 'react';
import { Alert, Button, InputNumber, Progress, Radio, Tag, Tooltip, message } from 'antd';
import {
  ArrowRightOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type {
  BomCostBridgeConfig,
  BomCostBridgeResult,
  BomProject,
  BomQuoteRound,
  BomTaxDisplayMode,
} from './types';
import { round2, toDisplayAmount } from './engine/bomEngine';
import { useVehicleStore } from '../../store/vehicleStore';
import type { BatteryTransferDeviceItem } from '../../types/moduleBridge';

interface OverviewBridgeViewProps {
  project: BomProject;
  round: BomQuoteRound;
  bridge: BomCostBridgeResult;
  taxDisplayMode: BomTaxDisplayMode;
  onUpdateBridge: (patch: Partial<BomCostBridgeConfig>) => void;
  onUpdateProjectTarget: (targetTaxed: number | undefined) => void;
  onUpdateLumpSumTaxed: (lumpSumTaxed: number) => void;
  onJumpToLedger: (subsystem?: string) => void;
}

const fmtYuan = (n: number): string =>
  `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const OverviewBridgeView: React.FC<OverviewBridgeViewProps> = ({
  project,
  round,
  bridge,
  taxDisplayMode,
  onUpdateBridge,
  onUpdateProjectTarget,
  onUpdateLumpSumTaxed,
  onJumpToLedger,
}) => {
  const setPendingBatteryTransfer = useVehicleStore((s) => s.setPendingBatteryTransfer);

  const primaryTotal = taxDisplayMode === 'taxed' ? bridge.taxedTotal : bridge.untaxedTotal;
  const secondaryTotal = taxDisplayMode === 'taxed' ? bridge.untaxedTotal : bridge.taxedTotal;
  const primaryLabel = taxDisplayMode === 'taxed' ? '整车含税总价' : '整车不含税总价';
  const secondaryLabel = taxDisplayMode === 'taxed' ? '不含税总价' : '含税总价';

  const targetTaxed = project.targetVehiclePriceTaxed;
  const targetGapTaxed =
    typeof targetTaxed === 'number' && targetTaxed > 0
      ? round2(bridge.taxedTotal - targetTaxed)
      : null;
  const targetAchievePct =
    typeof targetTaxed === 'number' && targetTaxed > 0 && bridge.taxedTotal > 0
      ? Math.min(100, Math.round((targetTaxed / bridge.taxedTotal) * 100))
      : 0;

  // 提取有效且功耗 > 0 的低压设备用于同步到「电池续航」
  const powerDevices = useMemo<BatteryTransferDeviceItem[]>(() => {
    return bridge.lines
      .filter((c) => c.effectiveStatus !== 'cancelled' && c.powerSubtotalW > 0)
      .map((c) => ({
        sourceLineId: c.line.id,
        name: c.line.quantity > 1 ? `${c.line.name} ×${c.line.quantity}` : c.line.name,
        subCategory: c.line.subsystem,
        ratedWatts: c.powerSubtotalW,
        dutyCycle: 1,
        workType: 'continuous',
      }));
  }, [bridge.lines]);

  const handleSyncToBatteryLab = () => {
    if (powerDevices.length === 0) {
      message.info('当前轮次暂无填写额定功耗（W）的有效零件，可在「BOM 台账」补充功耗后同步。');
      return;
    }
    setPendingBatteryTransfer({
      sourceLabel: `${project.name} · ${round.name}`,
      curbWeightKg: bridge.totalWeightKg > 0 ? bridge.totalWeightKg : undefined,
      lvDevices: powerDevices,
    });
    message.success(`已向「电池续航」发送 ${powerDevices.length} 项用电设备（总计 ${bridge.totalPowerW} W）`);
  };

  const maxSubValue = Math.max(
    1,
    ...bridge.subsystemBreakdown.map((s) =>
      taxDisplayMode === 'taxed' ? s.quoteTaxed : s.quoteUntaxed,
    ),
  );

  return (
    <div className="h-full min-h-0 overflow-y-auto pr-1 space-y-3">
      {bridge.clampedToZero && (
        <Alert
          type="warning"
          showIcon
          title="税前总价已触发 0 元封底保护"
          description={`当前利润前/后整车调整项合计已超过基础成本（理论税前 ${fmtYuan(bridge.rawUntaxedTotal)}），已按 0 元计税封底。`}
        />
      )}

      {round.kind === 'lump_sum' && (
        <Alert
          type="info"
          showIcon
          title="当前轮次为「一口价打包谈判」模式"
          description="一口价轮次直接以含税谈判总价作为整车口径，按当前税率反推不含税基数；如需逐件核价请切换或新建明细轮次。"
        />
      )}

      {/* 顶部 4 张核心 KPI 卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-lg border border-default surface-container p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-aux text-3">
            <span>{primaryLabel}</span>
            <Tag color="blue" className="m-0">
              税率 {Math.round(bridge.taxRate * 100)}%
            </Tag>
          </div>
          <div className="mt-2 text-[22px] font-semibold font-mono tabular-nums text-1">
            {fmtYuan(primaryTotal)}
          </div>
          <div className="mt-1 text-caption text-3 font-mono tabular-nums">
            {secondaryLabel}：{fmtYuan(secondaryTotal)}
          </div>
        </div>

        <div className="rounded-lg border border-default surface-container p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-aux text-3">
            <span>BOM 物料小计</span>
            <span className="text-caption tabular-nums">
              生效 {bridge.activeLineCount} · 待核 {bridge.pendingLineCount}
            </span>
          </div>
          <div className="mt-2 text-[22px] font-semibold font-mono tabular-nums text-1">
            {fmtYuan(toDisplayAmount(bridge.bomSubtotalUntaxed, taxDisplayMode, bridge.taxRate))}
          </div>
          <div className="mt-1 text-caption text-3 flex items-center justify-between">
            <span>
              占整车{' '}
              {bridge.untaxedTotal > 0
                ? `${round2((bridge.bomSubtotalUntaxed / bridge.untaxedTotal) * 100)}%`
                : '0%'}
            </span>
            {bridge.pendingLineCount > 0 && (
              <span className="text-warning-text inline-flex items-center gap-1">
                <WarningOutlined /> {bridge.pendingLineCount} 项待核价
              </span>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-default surface-container p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-aux text-3">
            <span>整车含税目标价</span>
            <InputNumber
              size="small"
              min={0}
              step={1000}
              value={targetTaxed ?? null}
              placeholder="设目标价"
              prefix="¥"
              className="w-[120px]"
              onChange={(v) => onUpdateProjectTarget(typeof v === 'number' ? v : undefined)}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            {targetGapTaxed !== null ? (
              <>
                <span
                  className={`text-[20px] font-semibold font-mono tabular-nums ${
                    targetGapTaxed > 0 ? 'text-danger-text' : 'text-success-text'
                  }`}
                >
                  {targetGapTaxed > 0 ? `超 ${fmtYuan(targetGapTaxed)}` : `余 ${fmtYuan(Math.abs(targetGapTaxed))}`}
                </span>
              </>
            ) : (
              <span className="text-body text-3">未设置目标价</span>
            )}
          </div>
          {targetGapTaxed !== null && (
            <div className="mt-1.5">
              <Progress
                percent={targetAchievePct}
                size="small"
                showInfo={false}
                status={targetGapTaxed > 0 ? 'exception' : 'success'}
              />
            </div>
          )}
        </div>

        <div className="rounded-lg border border-default surface-container p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-aux text-3">
            <span>物理汇总（自重 / 低压功耗）</span>
            <Tooltip title="将当前轮次所有有效零件的额定功耗推送至「电池续航」模块">
              <Button
                type="link"
                size="small"
                className="!p-0 !h-auto text-caption"
                icon={<ThunderboltOutlined />}
                onClick={handleSyncToBatteryLab}
              >
                同步续航
              </Button>
            </Tooltip>
          </div>
          <div className="mt-2 flex items-baseline gap-4 font-mono tabular-nums">
            <div>
              <span className="text-[20px] font-semibold text-1">{bridge.totalWeightKg}</span>
              <span className="text-caption text-3 ml-1">kg</span>
            </div>
            <div>
              <span className="text-[20px] font-semibold text-1">{bridge.totalPowerW}</span>
              <span className="text-caption text-3 ml-1">W</span>
            </div>
          </div>
          <div className="mt-1 text-caption text-3">
            含功耗零件 {powerDevices.length} 项（已自动排除取消项）
          </div>
        </div>
      </div>

      {/* 下半双栏：左成本桥编辑器 + 右子系统成本分布 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* 左侧：成本桥编辑器 */}
        <div className="lg:col-span-5 rounded-lg border border-default surface-container p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-body font-semibold text-1">单车成本桥（不含税 → 含税）</span>
            <span className="text-caption text-3">轮次：{round.name}</span>
          </div>

          {round.kind === 'lump_sum' ? (
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-aux text-2">一口价含税总价（元）</span>
                <InputNumber
                  min={0}
                  step={500}
                  precision={2}
                  value={round.lumpSumTaxed ?? 0}
                  onChange={(v) => onUpdateLumpSumTaxed(typeof v === 'number' ? v : 0)}
                  className="w-[160px]"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-aux text-2">增值税率（%）</span>
                <InputNumber
                  min={0}
                  max={100}
                  step={1}
                  precision={1}
                  value={round2(bridge.taxRate * 100)}
                  onChange={(v) =>
                    onUpdateBridge({ taxRate: typeof v === 'number' ? v / 100 : 0.13 })
                  }
                  className="w-[160px]"
                />
              </div>
              <div className="pt-2 border-t border-default space-y-1.5 text-aux font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-3">反推不含税基数</span>
                  <span className="text-1">{fmtYuan(bridge.untaxedTotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-3">增值税额</span>
                  <span className="text-1">{fmtYuan(bridge.taxAmount)}</span>
                </div>
                <div className="flex justify-between font-semibold text-brand">
                  <span>整车含税总价</span>
                  <span>{fmtYuan(bridge.taxedTotal)}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 text-aux">
              <div className="flex items-center justify-between py-1 border-b border-default">
                <span className="text-2">1. BOM 物料小计（不含税）</span>
                <span className="font-mono tabular-nums font-medium text-1">
                  {fmtYuan(bridge.bomSubtotalUntaxed)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-2">2. 制费与辅材（不含税）</span>
                <InputNumber
                  size="small"
                  min={0}
                  step={100}
                  precision={2}
                  value={bridge.manufacturingAndConsumables}
                  onChange={(v) =>
                    onUpdateBridge({
                      manufacturingAndConsumables: typeof v === 'number' ? v : 0,
                    })
                  }
                  className="w-[140px]"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-2">3. 管理 / 摊销 / 物流（不含税）</span>
                <InputNumber
                  size="small"
                  min={0}
                  step={100}
                  precision={2}
                  value={bridge.otherOverhead}
                  onChange={(v) =>
                    onUpdateBridge({ otherOverhead: typeof v === 'number' ? v : 0 })
                  }
                  className="w-[140px]"
                />
              </div>

              {bridge.preProfitAdjustmentUntaxed !== 0 && (
                <div className="flex items-center justify-between py-1 text-caption">
                  <span className="text-3">利润前整车调整项（沙盘转正）</span>
                  <span className="font-mono tabular-nums text-brand">
                    {bridge.preProfitAdjustmentUntaxed > 0 ? '+' : ''}
                    {fmtYuan(bridge.preProfitAdjustmentUntaxed)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-default">
                <div className="flex items-center gap-2">
                  <span className="text-2">4. 利润</span>
                  <Radio.Group
                    size="small"
                    optionType="button"
                    value={bridge.profitMode}
                    onChange={(e) =>
                      onUpdateBridge({
                        profitMode: e.target.value,
                        profitValue: e.target.value === 'rate' ? 0.1 : bridge.profitAmount,
                      })
                    }
                    options={[
                      { label: '比例%', value: 'rate' },
                      { label: '固定额', value: 'fixed' },
                    ]}
                  />
                </div>
                {bridge.profitMode === 'rate' ? (
                  <InputNumber
                    size="small"
                    min={0}
                    max={200}
                    step={1}
                    precision={1}
                    value={round2(bridge.profitValue * 100)}
                    suffix="%"
                    onChange={(v) =>
                      onUpdateBridge({ profitValue: typeof v === 'number' ? v / 100 : 0 })
                    }
                    className="w-[110px]"
                  />
                ) : (
                  <InputNumber
                    size="small"
                    step={200}
                    precision={2}
                    value={bridge.profitValue}
                    onChange={(v) =>
                      onUpdateBridge({ profitValue: typeof v === 'number' ? v : 0 })
                    }
                    className="w-[140px]"
                  />
                )}
              </div>

              <div className="flex items-center justify-between text-caption text-3">
                <span>利润额（不含税）</span>
                <span className="font-mono tabular-nums text-2">{fmtYuan(bridge.profitAmount)}</span>
              </div>

              {bridge.postProfitAdjustmentUntaxed !== 0 && (
                <div className="flex items-center justify-between py-1 text-caption">
                  <span className="text-3">利润后整车调整项（沙盘转正）</span>
                  <span className="font-mono tabular-nums text-brand">
                    {bridge.postProfitAdjustmentUntaxed > 0 ? '+' : ''}
                    {fmtYuan(bridge.postProfitAdjustmentUntaxed)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between py-1.5 border-t border-default font-medium">
                <span className="text-1">5. 整车不含税总价</span>
                <span className="font-mono tabular-nums text-1">{fmtYuan(bridge.untaxedTotal)}</span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-2">6. 增值税率（%）</span>
                <InputNumber
                  size="small"
                  min={0}
                  max={100}
                  step={1}
                  precision={1}
                  value={round2(bridge.taxRate * 100)}
                  suffix="%"
                  onChange={(v) =>
                    onUpdateBridge({ taxRate: typeof v === 'number' ? v / 100 : 0.13 })
                  }
                  className="w-[110px]"
                />
              </div>

              <div className="flex items-center justify-between text-caption text-3">
                <span>增值税额</span>
                <span className="font-mono tabular-nums text-2">{fmtYuan(bridge.taxAmount)}</span>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-default">
                <span className="text-body font-semibold text-1">7. 整车含税总价</span>
                <span className="text-[16px] font-semibold font-mono tabular-nums text-brand">
                  {fmtYuan(bridge.taxedTotal)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* 右侧：子系统成本分布 */}
        <div className="lg:col-span-7 rounded-lg border border-default surface-container p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <span className="text-body font-semibold text-1">
              子系统成本分布（{taxDisplayMode === 'taxed' ? '含税' : '不含税'}）
            </span>
            <Button
              type="link"
              size="small"
              className="!p-0"
              onClick={() => onJumpToLedger()}
            >
              查看完整台账 <ArrowRightOutlined />
            </Button>
          </div>

          {bridge.subsystemBreakdown.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-aux text-3 py-10">
              当前轮次暂无明细数据，可点击右上角「导入 Excel」或在「BOM 台账」新增零件。
            </div>
          ) : (
            <div className="space-y-2.5">
              {bridge.subsystemBreakdown.map((sub) => {
                const displayVal = taxDisplayMode === 'taxed' ? sub.quoteTaxed : sub.quoteUntaxed;
                const widthPct = Math.max(2, Math.round((displayVal / maxSubValue) * 100));
                const varianceDisplay = toDisplayAmount(
                  sub.varianceUntaxed,
                  taxDisplayMode,
                  bridge.taxRate,
                );
                return (
                  <button
                    key={sub.subsystem}
                    type="button"
                    onClick={() => onJumpToLedger(sub.subsystem)}
                    className="w-full text-left rounded-md p-2 hover:bg-surface-hover transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-aux mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-medium text-1 truncate">{sub.subsystem}</span>
                        <span className="text-caption text-3 tabular-nums">
                          {sub.activeCount} 项
                          {sub.pendingCount > 0 ? ` · ${sub.pendingCount} 待核` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                        {sub.targetUntaxed > 0 && Math.abs(varianceDisplay) >= 1 && (
                          <span
                            className={`text-caption ${
                              varianceDisplay > 0 ? 'text-danger-text' : 'text-success-text'
                            }`}
                          >
                            {varianceDisplay > 0 ? '+' : ''}
                            {fmtYuan(varianceDisplay)}
                          </span>
                        )}
                        <span className="font-medium text-1">{fmtYuan(displayVal)}</span>
                        <span className="text-caption text-3 w-[44px] text-right">
                          {sub.sharePercent}%
                        </span>
                      </div>
                    </div>
                    <div className="h-2 rounded-full surface-inset overflow-hidden">
                      <div
                        className="h-full rounded-full bg-brand-fill transition-all"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default OverviewBridgeView;
