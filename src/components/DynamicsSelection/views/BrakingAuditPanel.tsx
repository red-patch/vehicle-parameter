import React, { useMemo, useState } from 'react';
import { Button, InputNumber, Segmented, Switch, Tag, Tooltip } from 'antd';
import {
  CheckCircleOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { getDynamicsChartPalette } from '../charts/chartTheme';
import {
  DEFAULT_SPEC_GROUP_A,
  DEFAULT_SPEC_GROUP_B,
  ECE_R13H_MIN_G,
  buildModelCheckpointRows,
  generateModelDiagnostics,
  generateSpecAuditDiagnostics,
  type BrakingDiagnosticItem,
  type BrakingFitResult,
  type BrakingSpecPoint,
} from '../engine/brakingAudit';
import type {
  BrakingEnvParams,
  MassAndCgState,
  SizingBrakeMode,
  VehiclePhysicsParams,
} from '../types';

type AuditTabKey = 'checkpoints' | 'spec_fit';

export interface BrakingAuditPanelProps {
  physics: VehiclePhysicsParams;
  brakingEnv: BrakingEnvParams;
  massState: MassAndCgState;
  isDarkMode: boolean;
  specGroupA: BrakingSpecPoint[];
  specGroupB: BrakingSpecPoint[];
  enableGroupB: boolean;
  overlaySpecOnMainChart: boolean;
  fitA: BrakingFitResult;
  fitB: BrakingFitResult | null;
  onChangeSpecGroupA: (points: BrakingSpecPoint[]) => void;
  onChangeSpecGroupB: (points: BrakingSpecPoint[]) => void;
  onToggleGroupB: (enabled: boolean) => void;
  onToggleOverlaySpec: (enabled: boolean) => void;
  onApplyFittedAeb?: (aSteadyMs2: number, t0Ms: number, label: string) => void;
}

function DiagnosticBannerList({ items }: { items: BrakingDiagnosticItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item, idx) => {
        const styleClass =
          item.tone === 'danger'
            ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
            : item.tone === 'warning'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
              : item.tone === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                : 'bg-blue-500/10 border-blue-500/30 text-blue-800 dark:text-blue-300';
        const Icon =
          item.tone === 'success'
            ? CheckCircleOutlined
            : item.tone === 'info'
              ? InfoCircleOutlined
              : ExclamationCircleOutlined;
        return (
          <div
            key={idx}
            className={`rounded-lg border px-3 py-1.5 text-caption flex items-start gap-2 ${styleClass}`}
          >
            <Icon className="mt-0.5 shrink-0" />
            <span>{item.text}</span>
          </div>
        );
      })}
    </div>
  );
}

interface BarCompareItem {
  speedKmh: number;
  valueA: number | null;
  valueB?: number | null;
  subA?: string;
  subB?: string;
}

const DualMiniBarChart: React.FC<{
  title: string;
  unitLabel: string;
  items: BarCompareItem[];
  refLineValue?: number;
  refLineLabel?: string;
  colorA: string;
  colorB: string;
  labelA: string;
  labelB?: string;
  isDarkMode: boolean;
}> = ({
  title,
  unitLabel,
  items,
  refLineValue,
  refLineLabel,
  colorA,
  colorB,
  labelA,
  labelB,
  isDarkMode,
}) => {
  const palette = getDynamicsChartPalette(isDarkMode);
  const W = 420;
  const H = 190;
  const pad = { top: 24, right: 16, bottom: 28, left: 40 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const vals = items
    .flatMap((it) => [it.valueA, it.valueB])
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const rawMax = Math.max(...vals, refLineValue ?? 0, 0.5);
  const yMax = Math.ceil(rawMax * 1.2 * 10) / 10;

  const sy = (v: number) => pad.top + plotH - (Math.min(Math.max(v, 0), yMax) / yMax) * plotH;
  const yTicks = [0, 0.5, 1].map((r) => r * yMax);
  const hasB = Boolean(labelB);
  const slotW = items.length > 0 ? plotW / items.length : plotW;
  const barW = Math.min(hasB ? 20 : 28, slotW * (hasB ? 0.34 : 0.48));

  return (
    <div className="rounded-lg border border-default surface-layout p-2.5 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption font-semibold text-1">{title}</span>
        <div className="flex items-center gap-2.5 text-[11px] text-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: colorA }} />
            {labelA}
          </span>
          {labelB && (
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: colorB }} />
              {labelB}
            </span>
          )}
        </div>
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block select-none">
        <rect x={0} y={0} width={W} height={H} rx={6} fill={palette.bg} />
        <rect x={pad.left} y={pad.top} width={plotW} height={plotH} fill={palette.plotBg} />

        {yTicks.map((t) => (
          <g key={t}>
            <line
              x1={pad.left}
              y1={sy(t)}
              x2={W - pad.right}
              y2={sy(t)}
              stroke={palette.grid}
              strokeWidth={1}
            />
            <text
              x={pad.left - 6}
              y={sy(t) + 3.5}
              textAnchor="end"
              fontSize={11}
              fill={palette.textMuted}
            >
              {t.toFixed(1)}
            </text>
          </g>
        ))}

        {refLineValue !== undefined && refLineValue <= yMax && (
          <g>
            <line
              x1={pad.left}
              y1={sy(refLineValue)}
              x2={W - pad.right}
              y2={sy(refLineValue)}
              stroke={palette.warnLine}
              strokeWidth={1.3}
              strokeDasharray="4 3"
            />
            {refLineLabel && (
              <text
                x={W - pad.right - 4}
                y={sy(refLineValue) - 4}
                textAnchor="end"
                fontSize={11}
                fill={palette.warnLine}
              >
                {refLineLabel}
              </text>
            )}
          </g>
        )}

        {items.map((it, i) => {
          const cx = pad.left + (i + 0.5) * slotW;
          const xA = hasB ? cx - barW - 1.5 : cx - barW / 2;
          const xB = cx + 1.5;

          return (
            <g key={it.speedKmh}>
              {it.valueA !== null && (
                <>
                  <rect
                    x={xA}
                    y={sy(it.valueA)}
                    width={barW}
                    height={Math.max(0, pad.top + plotH - sy(it.valueA))}
                    rx={2.5}
                    fill={colorA}
                    opacity={0.88}
                  />
                  <text
                    x={xA + barW / 2}
                    y={Math.max(pad.top + 10, sy(it.valueA) - 4)}
                    textAnchor="middle"
                    fontSize={11}
                    fill={palette.textPrimary}
                  >
                    {it.valueA.toFixed(2)}
                  </text>
                </>
              )}
              {hasB && it.valueB !== undefined && it.valueB !== null && (
                <>
                  <rect
                    x={xB}
                    y={sy(it.valueB)}
                    width={barW}
                    height={Math.max(0, pad.top + plotH - sy(it.valueB))}
                    rx={2.5}
                    fill={colorB}
                    opacity={0.88}
                  />
                  <text
                    x={xB + barW / 2}
                    y={Math.max(pad.top + 10, sy(it.valueB) - 4)}
                    textAnchor="middle"
                    fontSize={11}
                    fill={palette.textPrimary}
                  >
                    {it.valueB.toFixed(2)}
                  </text>
                </>
              )}
              <text
                x={cx}
                y={H - 8}
                textAnchor="middle"
                fontSize={11}
                fill={palette.textMuted}
              >
                {it.speedKmh}
              </text>
            </g>
          );
        })}

        <text
          x={pad.left + 2}
          y={14}
          fontSize={11}
          fill={palette.textMuted}
        >
          {unitLabel}
        </text>
      </svg>
    </div>
  );
};

const BrakingAuditPanel: React.FC<BrakingAuditPanelProps> = ({
  physics,
  brakingEnv,
  massState,
  isDarkMode,
  specGroupA,
  specGroupB,
  enableGroupB,
  overlaySpecOnMainChart,
  fitA,
  fitB,
  onChangeSpecGroupA,
  onChangeSpecGroupB,
  onToggleGroupB,
  onToggleOverlaySpec,
  onApplyFittedAeb,
}) => {
  const [activeTab, setActiveTab] = useState<AuditTabKey>('checkpoints');
  const [checkpointMode, setCheckpointMode] = useState<SizingBrakeMode>('aeb');

  const checkpointRows = useMemo(
    () => buildModelCheckpointRows(checkpointMode, physics, brakingEnv, massState),
    [checkpointMode, physics, brakingEnv, massState],
  );

  const modelDiagnostics = useMemo(
    () => generateModelDiagnostics(checkpointRows, brakingEnv),
    [checkpointRows, brakingEnv],
  );

  const specDiagnostics = useMemo(
    () =>
      generateSpecAuditDiagnostics(
        fitA,
        enableGroupB ? fitB : null,
        brakingEnv.roadFrictionMu,
        'A 组（原稿/方案A）',
        'B 组（修订/方案B）',
      ),
    [fitA, fitB, enableGroupB, brakingEnv.roadFrictionMu],
  );

  // 合并 A/B 组所有出现过的初速，用于对齐柱状图与汇总表
  const mergedSpecSpeeds = useMemo(() => {
    const set = new Set<number>();
    for (const p of fitA.points) set.add(p.speedKmh);
    if (enableGroupB && fitB) {
      for (const p of fitB.points) set.add(p.speedKmh);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [fitA.points, fitB, enableGroupB]);

  const mapA = useMemo(
    () => new Map(fitA.points.map((p) => [p.speedKmh, p])),
    [fitA.points],
  );
  const mapB = useMemo(
    () => new Map((enableGroupB && fitB ? fitB.points : []).map((p) => [p.speedKmh, p])),
    [fitB, enableGroupB],
  );

  const updatePoint = (
    group: 'A' | 'B',
    id: string,
    field: 'speedKmh' | 'distanceM',
    val: number | null,
  ) => {
    if (val === null || !Number.isFinite(val)) return;
    const list = group === 'A' ? specGroupA : specGroupB;
    const next = list.map((p) => (p.id === id ? { ...p, [field]: val } : p));
    if (group === 'A') onChangeSpecGroupA(next);
    else onChangeSpecGroupB(next);
  };

  const removePoint = (group: 'A' | 'B', id: string) => {
    const list = group === 'A' ? specGroupA : specGroupB;
    const next = list.filter((p) => p.id !== id);
    if (group === 'A') onChangeSpecGroupA(next);
    else onChangeSpecGroupB(next);
  };

  const addPoint = (group: 'A' | 'B') => {
    const list = group === 'A' ? specGroupA : specGroupB;
    const lastSpeed = list.length > 0 ? Math.max(...list.map((p) => p.speedKmh)) : 20;
    const nextSpeed = Math.min(100, lastSpeed + 10);
    const nextDist = Number(((nextSpeed / 3.6) ** 2 / (2 * 6.5)).toFixed(1));
    const next = [
      ...list,
      { id: `${group.toLowerCase()}-${Date.now()}`, speedKmh: nextSpeed, distanceM: nextDist },
    ];
    if (group === 'A') onChangeSpecGroupA(next);
    else onChangeSpecGroupB(next);
  };

  const palette = getDynamicsChartPalette(isDarkMode);
  const groupAColor = isDarkMode ? '#94A3B8' : '#1E293B';
  const groupBColor = isDarkMode ? '#F43F5E' : '#DC2626';

  return (
    <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-3">
      {/* 顶部切换栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-body font-medium text-1">制动指标验收与规格反推审计</span>
          <Segmented
            size="small"
            value={activeTab}
            options={[
              { label: '典型初速验收速查表', value: 'checkpoints' },
              { label: '规格/实测点反推与 A/B 对照', value: 'spec_fit' },
            ]}
            onChange={(v) => setActiveTab(v as AuditTabKey)}
          />
        </div>

        {activeTab === 'checkpoints' ? (
          <div className="flex items-center gap-2">
            <span className="text-caption text-3">工况模式</span>
            <Segmented
              size="small"
              value={checkpointMode}
              options={[
                { label: 'AEB 紧急', value: 'aeb' },
                { label: 'MRM 最小风险', value: 'mrm' },
                { label: '常规制动', value: 'normal' },
              ]}
              onChange={(v) => setCheckpointMode(v as SizingBrakeMode)}
            />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-caption text-2">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <Switch
                size="small"
                checked={overlaySpecOnMainChart}
                onChange={onToggleOverlaySpec}
              />
              <span>叠加到上方主图</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <Switch size="small" checked={enableGroupB} onChange={onToggleGroupB} />
              <span>启用 B 组对照</span>
            </label>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => {
                onChangeSpecGroupA(DEFAULT_SPEC_GROUP_A);
                onChangeSpecGroupB(DEFAULT_SPEC_GROUP_B);
              }}
            >
              重置示例
            </Button>
          </div>
        )}
      </div>

      {/* Tab 1: 典型初速验收速查表 */}
      {activeTab === 'checkpoints' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <DualMiniBarChart
              title="按 s = v²/(2a) 反算平均减速度 (g)"
              unitLabel="平均减速度 (g)"
              items={checkpointRows.map((r) => ({
                speedKmh: r.speedKmh,
                valueA: r.avgDecelG,
              }))}
              refLineValue={ECE_R13H_MIN_G}
              refLineLabel="ECE R13-H 0.65g"
              colorA={palette.aebBrake}
              colorB={palette.mrmBrake}
              labelA={
                checkpointMode === 'aeb'
                  ? 'AEB 平均减速度'
                  : checkpointMode === 'mrm'
                    ? 'MRM 平均减速度'
                    : '常规平均减速度'
              }
              isDarkMode={isDarkMode}
            />

            <DualMiniBarChart
              title="等价制动时间 t = 2s/v (低速段反映响应延迟)"
              unitLabel="等价时间 (s)"
              items={checkpointRows.map((r) => ({
                speedKmh: r.speedKmh,
                valueA: r.equivTimeSec,
              }))}
              colorA={palette.peakLine}
              colorB={palette.ratedLine}
              labelA="等价制动时间 (s)"
              isDarkMode={isDarkMode}
            />
          </div>

          <div className="overflow-x-auto rounded-lg border border-default">
            <table className="w-full border-collapse text-caption tabular-nums">
              <thead>
                <tr className="surface-layout text-2 border-b border-default">
                  <th className="px-3 py-2 text-left font-medium">制动初速</th>
                  <th className="px-3 py-2 text-right font-medium">总停车距离</th>
                  <th className="px-3 py-2 text-right font-medium">延迟+建压段占比</th>
                  <th className="px-3 py-2 text-right font-medium">反算平均减速度</th>
                  <th className="px-3 py-2 text-right font-medium">等价制动时间 (2s/v)</th>
                  <th className="px-3 py-2 text-center font-medium">ECE R13-H (0.65g)</th>
                </tr>
              </thead>
              <tbody>
                {checkpointRows.map((row) => (
                  <tr
                    key={row.speedKmh}
                    className="border-b border-default last:border-b-0 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                  >
                    <td className="px-3 py-1.5 font-semibold text-1">{row.speedKmh} km/h</td>
                    <td className="px-3 py-1.5 text-right text-1 font-medium">
                      {row.stopDistanceM !== null ? `${row.stopDistanceM.toFixed(2)} m` : '下坡失控'}
                    </td>
                    <td className="px-3 py-1.5 text-right text-2">
                      {row.stopDistanceM !== null ? `${row.delaySharePct.toFixed(0)}%` : '—'}
                    </td>
                    <td className="px-3 py-1.5 text-right text-1">
                      {row.avgDecelMs2 !== null && row.avgDecelG !== null
                        ? `${row.avgDecelMs2.toFixed(2)} m/s² (${row.avgDecelG.toFixed(2)}g)`
                        : '—'}
                    </td>
                    <td className="px-3 py-1.5 text-right text-2">
                      {row.equivTimeSec !== null ? `${row.equivTimeSec.toFixed(2)} s` : '—'}
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      {row.stopDistanceM === null ? (
                        <Tag color="error" className="!m-0">
                          失控
                        </Tag>
                      ) : row.meetsEceR13H ? (
                        <Tag color="success" className="!m-0">
                          达标
                        </Tag>
                      ) : (
                        <Tag color="warning" className="!m-0">
                          低于 0.65g
                        </Tag>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <DiagnosticBannerList items={modelDiagnostics} />
        </>
      )}

      {/* Tab 2: 规格/实测点反推拟合与 A/B 对照 */}
      {activeTab === 'spec_fit' && (
        <>
          <div className={`grid grid-cols-1 ${enableGroupB ? 'lg:grid-cols-2' : ''} gap-3`}>
            {/* A 组编辑器与拟合结果 */}
            <div className="rounded-lg border border-default surface-layout p-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full inline-block"
                    style={{ backgroundColor: groupAColor }}
                  />
                  <span className="text-caption font-semibold text-1">A 组（原稿 / 方案 A）</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {fitA.valid && onApplyFittedAeb && (
                    <Tooltip title="将 A 组拟合出的稳态减速度与等效延迟一键写入当前工作台 AEB 参数（支持撤销）">
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<ThunderboltOutlined />}
                        onClick={() =>
                          onApplyFittedAeb(fitA.aSteadyMs2, fitA.t0Ms, 'A 组')
                        }
                      >
                        回填 AEB
                      </Button>
                    </Tooltip>
                  )}
                  <Button size="small" icon={<PlusOutlined />} onClick={() => addPoint('A')}>
                    加点
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                {specGroupA.map((pt) => (
                  <div key={pt.id} className="flex items-center gap-2 text-caption">
                    <InputNumber
                      size="small"
                      min={1}
                      max={160}
                      step={5}
                      value={pt.speedKmh}
                      addonAfter="km/h"
                      className="w-32"
                      onChange={(v) => updatePoint('A', pt.id, 'speedKmh', v)}
                    />
                    <InputNumber
                      size="small"
                      min={0.1}
                      max={200}
                      step={0.1}
                      value={pt.distanceM}
                      addonAfter="m"
                      className="w-28"
                      onChange={(v) => updatePoint('A', pt.id, 'distanceM', v)}
                    />
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={specGroupA.length <= 2}
                      onClick={() => removePoint('A', pt.id)}
                    />
                  </div>
                ))}
              </div>

              {fitA.valid ? (
                <div className="rounded border border-default surface-container px-2.5 py-1.5 text-caption tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-2">
                    拟合公式：<strong className="text-1">s = {fitA.t0Sec.toFixed(3)}·v + v²/(2×{fitA.aSteadyMs2.toFixed(2)})</strong>
                  </span>
                  <span className="text-2">
                    隐含延迟 <strong className="text-1">{fitA.t0Ms.toFixed(0)} ms</strong>
                  </span>
                  <span className="text-2">
                    稳态减速度{' '}
                    <strong
                      className={
                        fitA.aSteadyG > brakingEnv.roadFrictionMu + 0.05
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {fitA.aSteadyG.toFixed(2)}g
                    </strong>
                  </span>
                  <span className="text-3">RMSE {fitA.rmseM.toFixed(2)}m</span>
                </div>
              ) : (
                <div className="text-caption text-amber-600 dark:text-amber-400">
                  {fitA.reason}
                </div>
              )}
            </div>

            {/* B 组编辑器与拟合结果 */}
            {enableGroupB && (
              <div className="rounded-lg border border-default surface-layout p-2.5 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full inline-block"
                      style={{ backgroundColor: groupBColor }}
                    />
                    <span className="text-caption font-semibold text-1">B 组（修订 / 方案 B）</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {fitB?.valid && onApplyFittedAeb && (
                      <Tooltip title="将 B 组拟合出的稳态减速度与等效延迟一键写入当前工作台 AEB 参数（支持撤销）">
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<ThunderboltOutlined />}
                          onClick={() =>
                            onApplyFittedAeb(fitB.aSteadyMs2, fitB.t0Ms, 'B 组')
                          }
                        >
                          回填 AEB
                        </Button>
                      </Tooltip>
                    )}
                    <Button size="small" icon={<PlusOutlined />} onClick={() => addPoint('B')}>
                      加点
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  {specGroupB.map((pt) => (
                    <div key={pt.id} className="flex items-center gap-2 text-caption">
                      <InputNumber
                        size="small"
                        min={1}
                        max={160}
                        step={5}
                        value={pt.speedKmh}
                        addonAfter="km/h"
                        className="w-32"
                        onChange={(v) => updatePoint('B', pt.id, 'speedKmh', v)}
                      />
                      <InputNumber
                        size="small"
                        min={0.1}
                        max={200}
                        step={0.1}
                        value={pt.distanceM}
                        addonAfter="m"
                        className="w-28"
                        onChange={(v) => updatePoint('B', pt.id, 'distanceM', v)}
                      />
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        disabled={specGroupB.length <= 2}
                        onClick={() => removePoint('B', pt.id)}
                      />
                    </div>
                  ))}
                </div>

                {fitB?.valid ? (
                  <div className="rounded border border-default surface-container px-2.5 py-1.5 text-caption tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-2">
                      拟合公式：<strong className="text-1">s = {fitB.t0Sec.toFixed(3)}·v + v²/(2×{fitB.aSteadyMs2.toFixed(2)})</strong>
                    </span>
                    <span className="text-2">
                      隐含延迟 <strong className="text-1">{fitB.t0Ms.toFixed(0)} ms</strong>
                    </span>
                    <span className="text-2">
                      稳态减速度{' '}
                      <strong
                        className={
                          fitB.aSteadyG > brakingEnv.roadFrictionMu + 0.05
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }
                      >
                        {fitB.aSteadyG.toFixed(2)}g
                      </strong>
                    </span>
                    <span className="text-3">RMSE {fitB.rmseM.toFixed(2)}m</span>
                  </div>
                ) : (
                  <div className="text-caption text-amber-600 dark:text-amber-400">
                    {fitB?.reason ?? '至少需要 2 个有效点'}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 双辅助柱状图：反算平均减速度 vs 0.65g & 等价制动时间 */}
          {mergedSpecSpeeds.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <DualMiniBarChart
                title="反算平均减速度 a = v²/(2s) 与 0.65g 法规线"
                unitLabel="平均减速度 (g)"
                items={mergedSpecSpeeds.map((v) => ({
                  speedKmh: v,
                  valueA: mapA.get(v)?.avgDecelG ?? null,
                  valueB: enableGroupB ? (mapB.get(v)?.avgDecelG ?? null) : undefined,
                }))}
                refLineValue={ECE_R13H_MIN_G}
                refLineLabel="0.65g 法规下限"
                colorA={groupAColor}
                colorB={groupBColor}
                labelA="A 组"
                labelB={enableGroupB ? 'B 组' : undefined}
                isDarkMode={isDarkMode}
              />

              <DualMiniBarChart
                title="等价制动时间 t = 2s/v（低速段检验时间约束）"
                unitLabel="等价时间 (s)"
                items={mergedSpecSpeeds.map((v) => ({
                  speedKmh: v,
                  valueA: mapA.get(v)?.equivTimeSec ?? null,
                  valueB: enableGroupB ? (mapB.get(v)?.equivTimeSec ?? null) : undefined,
                }))}
                colorA={groupAColor}
                colorB={groupBColor}
                labelA="A 组"
                labelB={enableGroupB ? 'B 组' : undefined}
                isDarkMode={isDarkMode}
              />
            </div>
          )}

          {/* 数据汇总对照表 */}
          {mergedSpecSpeeds.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-default">
              <table className="w-full border-collapse text-caption tabular-nums">
                <thead>
                  <tr className="surface-layout text-2 border-b border-default">
                    <th className="px-2.5 py-2 text-left font-medium">初速</th>
                    <th className="px-2.5 py-2 text-right font-medium">A 距离 (m)</th>
                    <th className="px-2.5 py-2 text-right font-medium">A 反算减速度</th>
                    <th className="px-2.5 py-2 text-right font-medium">A 等价时间</th>
                    {enableGroupB && (
                      <>
                        <th className="px-2.5 py-2 text-right font-medium">B 距离 (m)</th>
                        <th className="px-2.5 py-2 text-right font-medium">B 反算减速度</th>
                        <th className="px-2.5 py-2 text-right font-medium">B 等价时间</th>
                        <th className="px-2.5 py-2 text-right font-medium">B/A 距离比</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {mergedSpecSpeeds.map((v) => {
                    const pA = mapA.get(v);
                    const pB = mapB.get(v);
                    const ratio =
                      pA && pB && pA.distanceM > 0 ? pB.distanceM / pA.distanceM : null;
                    return (
                      <tr
                        key={v}
                        className="border-b border-default last:border-b-0 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      >
                        <td className="px-2.5 py-1.5 font-semibold text-1">{v} km/h</td>
                        <td className="px-2.5 py-1.5 text-right text-1">
                          {pA ? pA.distanceM.toFixed(1) : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-2">
                          {pA ? `${pA.avgDecelMs2.toFixed(2)} (${pA.avgDecelG.toFixed(2)}g)` : '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right text-2">
                          {pA ? `${pA.equivTimeSec.toFixed(2)} s` : '—'}
                        </td>
                        {enableGroupB && (
                          <>
                            <td className="px-2.5 py-1.5 text-right text-1">
                              {pB ? pB.distanceM.toFixed(1) : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-right text-2">
                              {pB
                                ? `${pB.avgDecelMs2.toFixed(2)} (${pB.avgDecelG.toFixed(2)}g)`
                                : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-right text-2">
                              {pB ? `${pB.equivTimeSec.toFixed(2)} s` : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-right font-medium text-1">
                              {ratio !== null ? `${ratio.toFixed(3)}×` : '—'}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                  {fitA.valid && (
                    <tr className="surface-layout font-medium border-t border-default">
                      <td className="px-2.5 py-1.5 text-1">拟合稳态</td>
                      <td className="px-2.5 py-1.5 text-right text-2">
                        t₀={fitA.t0Ms.toFixed(0)}ms
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-1">
                        {fitA.aSteadyMs2.toFixed(2)} ({fitA.aSteadyG.toFixed(2)}g)
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-3">—</td>
                      {enableGroupB && (
                        <>
                          <td className="px-2.5 py-1.5 text-right text-2">
                            {fitB?.valid ? `t₀=${fitB.t0Ms.toFixed(0)}ms` : '—'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-1">
                            {fitB?.valid
                              ? `${fitB.aSteadyMs2.toFixed(2)} (${fitB.aSteadyG.toFixed(2)}g)`
                              : '—'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right text-3">—</td>
                          <td className="px-2.5 py-1.5 text-right text-3">—</td>
                        </>
                      )}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          <DiagnosticBannerList items={specDiagnostics} />
        </>
      )}
    </div>
  );
};

export default BrakingAuditPanel;
