import React from 'react';
import { Button } from 'antd';
import { DatabaseOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  TURNING_PRESETS,
  computeLTurnMinWidth,
  type EnvelopeMode,
} from '../../utils/turningGeometry';
import { countEstimatedFields } from '../../utils/assetGeometryBridge';
import type { EvaluatedTurningSlot, TurningScenario } from './types';

interface ComparisonPanelProps {
  evaluatedSlots: EvaluatedTurningSlot[];
  editingSlot: EvaluatedTurningSlot;
  envelopeMode: EnvelopeMode;
  scenario: TurningScenario;
  roadWidthM: number;
  filletRadiusM: number;
  onOpenAssetImport: () => void;
}

const fmtVal = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)} m`;

const fmtDelta = (val: number | null | undefined, base: number | null | undefined): string => {
  if (
    val === null ||
    val === undefined ||
    base === null ||
    base === undefined ||
    !Number.isFinite(val) ||
    !Number.isFinite(base)
  ) {
    return '';
  }
  const d = val - base;
  if (Math.abs(d) < 0.005) return '±0.00';
  return `${d > 0 ? '+' : ''}${d.toFixed(2)}`;
};

const ComparisonPanel: React.FC<ComparisonPanelProps> = ({
  evaluatedSlots,
  editingSlot,
  envelopeMode,
  scenario,
  roadWidthM,
  filletRadiusM,
  onOpenAssetImport,
}) => {
  const primary = evaluatedSlots[0];
  const primaryEnv =
    envelopeMode === 'safety' ? primary.result.safetyEnvelope : primary.result.regulationEnvelope;
  const { slot: currentSlot, result: currentResult } = editingSlot;
  const currentSpec = TURNING_PRESETS[currentSlot.input.presetId] ?? TURNING_PRESETS.generic;

  const getLTurnWidth = (item: EvaluatedTurningSlot): number | null => {
    const env =
      envelopeMode === 'safety' ? item.result.safetyEnvelope : item.result.regulationEnvelope;
    if (!env) return null;
    const envW =
      envelopeMode === 'safety'
        ? item.slot.input.bodyWidthM +
          2 * (item.slot.input.sideProtrusionM + item.slot.input.safetyMarginM)
        : item.slot.input.bodyWidthM;
    return computeLTurnMinWidth(env.outerRadiusM, env.innerRadiusM, envW, filletRadiusM);
  };

  const primaryLTurn = getLTurnWidth(primary);

  return (
    <div className="space-y-3 pb-2">
      {/* 卡片 1：1+3 三层口径横向对比与 4 场景矩阵 */}
      <div className="rounded-lg border border-default surface-container overflow-hidden">
        <div className="px-4 py-2.5 border-b border-default flex items-center justify-between gap-2">
          <div>
            <div className="text-body font-medium text-1">
              三层口径横向对比与场景通过矩阵（1 + {evaluatedSlots.length - 1}）
            </div>
            <div className="text-caption text-3">
              当前口径：{envelopeMode === 'safety' ? '实车安全包络（含突出物与安全余量）' : 'GB 1589 法规车体包络'}
            </div>
          </div>
          {evaluatedSlots.length <= 3 && (
            <Button size="small" icon={<DatabaseOutlined />} onClick={onOpenAssetImport}>
              导入对标车型
            </Button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-caption border-collapse">
            <thead>
              <tr className="border-b border-default surface-inset text-3">
                <th className="text-left py-2 px-4 font-medium w-[190px]">评价指标</th>
                {evaluatedSlots.map(({ slot }) => {
                  const est = countEstimatedFields(slot.fieldSources);
                  return (
                    <th key={slot.id} className="text-right py-2 px-4 font-medium min-w-[130px]">
                      <div className="inline-flex items-center justify-end gap-1.5 text-1">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: slot.color }}
                        />
                        <span className="truncate max-w-[140px]" title={slot.input.name}>
                          {slot.role === 'primary' ? `主 · ${slot.input.name}` : slot.input.name}
                        </span>
                      </div>
                      {est > 0 && (
                        <div className="text-[11px] text-3 font-normal mt-0.5">含 {est} 项估算 [估]</div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)] tabular-nums">
              <tr>
                <td className="py-2 px-4 text-2">外前轮心半径 R_fo</td>
                {evaluatedSlots.map(({ slot, result }) => (
                  <td key={slot.id} className="py-2 px-4 text-right text-1">
                    <span className="font-medium">{fmtVal(result.wheelOuterRadiusM, 3)}</span>
                    {slot.role === 'competitor' && (
                      <span className="ml-1.5 text-3 text-[11px]">
                        ({fmtDelta(result.wheelOuterRadiusM, primary.result.wheelOuterRadiusM)})
                      </span>
                    )}
                  </td>
                ))}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">路缘最小半径 R_curb</td>
                {evaluatedSlots.map(({ slot, result }) => (
                  <td key={slot.id} className="py-2 px-4 text-right text-1">
                    {fmtVal(result.curbRadiusM, 3)}
                  </td>
                ))}
              </tr>

              <tr className="bg-brand-weak/20">
                <td className="py-2 px-4 font-medium text-1">
                  {envelopeMode === 'safety' ? '安全外扫掠半径 R_safe' : '法规外廓半径 R_body'}
                </td>
                {evaluatedSlots.map(({ slot, result }) => {
                  const env = envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
                  return (
                    <td key={slot.id} className="py-2 px-4 text-right font-semibold text-1">
                      <span>{fmtVal(env?.outerRadiusM, 3)}</span>
                      {slot.role === 'competitor' && (
                        <span className="ml-1.5 text-3 font-normal text-[11px]">
                          ({fmtDelta(env?.outerRadiusM, primaryEnv?.outerRadiusM)})
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">稳态转弯通道宽 W</td>
                {evaluatedSlots.map(({ slot, result }) => {
                  const env = envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
                  return (
                    <td key={slot.id} className="py-2 px-4 text-right text-1">
                      <span>{fmtVal(env?.corridorWidthM, 2)}</span>
                      {slot.role === 'competitor' && (
                        <span className="ml-1.5 text-3 text-[11px]">
                          ({fmtDelta(env?.corridorWidthM, primaryEnv?.corridorWidthM)})
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">最大转角实车外摆 Δ_tail</td>
                {evaluatedSlots.map(({ slot, result }) => {
                  const env = envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
                  return (
                    <td key={slot.id} className="py-2 px-4 text-right text-1">
                      {fmtVal(env?.tailSwingM, 3)}
                    </td>
                  );
                })}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">内轮差 (R_fi - R_ri)</td>
                {evaluatedSlots.map(({ slot, result }) => (
                  <td key={slot.id} className="py-2 px-4 text-right text-1">
                    {fmtVal(result.innerWheelDiffM, 3)}
                  </td>
                ))}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">
                  180° 双向掉头最小路宽
                  {scenario === 'u_turn_180' && (
                    <span className="ml-1 text-3">(当前 {roadWidthM.toFixed(1)}m)</span>
                  )}
                </td>
                {evaluatedSlots.map(({ slot, result }) => {
                  const env = envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;
                  const val = env?.uTurnMinWidthM ?? null;
                  const pass = val !== null && val <= roadWidthM + 1e-6;
                  return (
                    <td key={slot.id} className="py-2 px-4 text-right">
                      {scenario === 'u_turn_180' ? (
                        <StatusDot tone={pass ? 'success' : 'danger'}>{fmtVal(val, 2)}</StatusDot>
                      ) : (
                        <span className="text-1">{fmtVal(val, 2)}</span>
                      )}
                    </td>
                  );
                })}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">
                  90° 直角弯最小路宽
                  {filletRadiusM > 0 && <span className="ml-1 text-3">(r_f={filletRadiusM.toFixed(1)}m)</span>}
                </td>
                {evaluatedSlots.map((item) => {
                  const val = getLTurnWidth(item);
                  const pass = val !== null && val <= roadWidthM + 1e-6;
                  return (
                    <td key={item.slot.id} className="py-2 px-4 text-right">
                      {scenario === 'l_turn_90' ? (
                        <StatusDot tone={pass ? 'success' : 'danger'}>{fmtVal(val, 2)}</StatusDot>
                      ) : (
                        <span className="text-1">
                          {fmtVal(val, 2)}
                          {item.slot.role === 'competitor' && (
                            <span className="ml-1.5 text-3 text-[11px]">
                              ({fmtDelta(val, primaryLTurn)})
                            </span>
                          )}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">GB 1589-2016 通道圆</td>
                {evaluatedSlots.map(({ slot, result }) => (
                  <td key={slot.id} className="py-2 px-4 text-right">
                    {result.gb1589.applicable ? (
                      <StatusDot tone={result.gb1589.overallPass ? 'success' : 'danger'}>
                        {result.gb1589.overallPass ? 'PASS' : 'FAIL'}
                      </StatusDot>
                    ) : (
                      <StatusDot tone="neutral">N/A</StatusDot>
                    )}
                  </td>
                ))}
              </tr>

              <tr>
                <td className="py-2 px-4 text-2">族群推荐红线</td>
                {evaluatedSlots.map(({ slot, result }) => {
                  const spec = TURNING_PRESETS[slot.input.presetId] ?? TURNING_PRESETS.generic;
                  const rOut = result.regulationEnvelope?.outerRadiusM;
                  const pass = rOut !== undefined && rOut <= spec.redlineBodyOuterM + 1e-6;
                  return (
                    <td key={slot.id} className="py-2 px-4 text-right">
                      <StatusDot tone={pass ? 'success' : 'warning'}>
                        {pass ? '达标' : `超 ${spec.redlineBodyOuterM}m`}
                      </StatusDot>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 卡片 2：当前选中车型的 GB 1589 二步校核与族群红线详情 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg border border-default surface-container p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-body font-medium text-1">
              GB 1589-2016 通道圆二步校核 · {currentSlot.input.name}
            </span>
            {currentResult.gb1589.applicable ? (
              <StatusDot tone={currentResult.gb1589.overallPass ? 'success' : 'danger'}>
                {currentResult.gb1589.overallPass ? '法规合格' : '法规超限'}
              </StatusDot>
            ) : (
              <StatusDot tone="neutral">非稳态转弯</StatusDot>
            )}
          </div>

          {currentResult.gb1589.applicable && (
            <div className="divide-y divide-[var(--border-default)] text-caption tabular-nums">
              <div className="py-2 flex items-center justify-between">
                <span className="text-2">前置项：最大转角法规外圆 ≤ 12.50 m</span>
                <StatusDot tone={currentResult.gb1589.outerPass ? 'success' : 'danger'}>
                  {fmtVal(currentResult.regulationEnvelope?.outerRadiusM, 2)}
                </StatusDot>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-2">12.5m 工况：通道圆内圆半径 ≥ 5.30 m</span>
                <StatusDot tone={currentResult.gb1589.innerPass ? 'success' : 'danger'}>
                  {fmtVal(currentResult.gb1589.innerRadiusAt12_5M, 2)}
                </StatusDot>
              </div>
              <div className="py-2 flex items-center justify-between">
                <span className="text-2">
                  12.5m 工况：车尾外摆值 ≤ {currentResult.gb1589.tailSwingLimitM.toFixed(1)} m
                </span>
                <StatusDot tone={currentResult.gb1589.tailSwingPass ? 'success' : 'danger'}>
                  {fmtVal(currentResult.gb1589.tailSwingAt12_5M, 3)}
                </StatusDot>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-default surface-container p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-body font-medium text-1">族群产品红线对标（{currentSpec.label}）</span>
            <span className="text-caption text-3">法规包络基准</span>
          </div>

          <div className="divide-y divide-[var(--border-default)] text-caption tabular-nums">
            <div className="py-2 flex items-center justify-between">
              <span className="text-2">车身外廓半径红线 ≤ {currentSpec.redlineBodyOuterM.toFixed(1)} m</span>
              <StatusDot
                tone={
                  (currentResult.regulationEnvelope?.outerRadiusM ?? Infinity) <=
                  currentSpec.redlineBodyOuterM + 1e-6
                    ? 'success'
                    : 'warning'
                }
              >
                {fmtVal(currentResult.regulationEnvelope?.outerRadiusM, 2)}
              </StatusDot>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-2">稳态通道宽红线 ≤ {currentSpec.redlineCorridorM.toFixed(1)} m</span>
              <StatusDot
                tone={
                  (currentResult.regulationEnvelope?.corridorWidthM ?? Infinity) <=
                  currentSpec.redlineCorridorM + 1e-6
                    ? 'success'
                    : 'warning'
                }
              >
                {fmtVal(currentResult.regulationEnvelope?.corridorWidthM, 2)}
              </StatusDot>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-2">外前轮心半径参考（Curb-to-Curb）</span>
              <span className="text-1 font-medium">{fmtVal(currentResult.wheelOuterRadiusM, 3)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ComparisonPanel;
