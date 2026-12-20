import React, { useMemo, useState } from 'react';
import { Button, Empty, Segmented, Tag, Tooltip } from 'antd';
import {
  AimOutlined,
  DownloadOutlined,
  PushpinOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { SizingTargets, VehiclePhysicsParams } from '../types';
import {
  DEMAND_STATUS_LABEL,
  computeDemandMatrix,
  exportDemandMatrixCsv,
  type DemandCellStatus,
  type DemandMatrixCell,
  type DemandMatrixDensity,
  type DemandMatrixMode,
} from '../engine/demandMatrix';

type MetricDisplayMode = 'power' | 'torque' | 'both';

export interface DemandMatrixViewProps {
  physics: VehiclePhysicsParams;
  roadFrictionMu: number;
  loadAlpha: number;
  sizingTargets: SizingTargets;
  isDarkMode: boolean;
  onApplyPeakTarget: (gradePct: number, speedKmh: number) => void;
  onApplySustainedTarget: (gradePct: number, speedKmh: number) => void;
}

interface CellCoord {
  gradePct: number;
  speedKmh: number;
}

const STATUS_TAG_COLOR: Record<DemandCellStatus, string> = {
  ok: 'success',
  torque: 'warning',
  power: 'error',
  adhesion: 'purple',
  rpm: 'default',
};

const LEGEND_ITEMS: Array<{
  status: DemandCellStatus;
  label: string;
  dotStyle: React.CSSProperties;
}> = [
  { status: 'ok', label: '达标（色深 = 负载率）', dotStyle: { backgroundColor: '#10b981' } },
  { status: 'torque', label: '扭矩不足', dotStyle: { backgroundColor: '#f59e0b' } },
  { status: 'power', label: '功率不足', dotStyle: { backgroundColor: '#ef4444' } },
  { status: 'adhesion', label: '附着打滑', dotStyle: { backgroundColor: '#a855f7' } },
  { status: 'rpm', label: '超最高转速', dotStyle: { backgroundColor: '#94a3b8' } },
];

function getCellStyle(
  cell: DemandMatrixCell,
  isDarkMode: boolean,
): React.CSSProperties {
  if (cell.status === 'ok') {
    const u = cell.loadUtilization;
    const alpha = isDarkMode ? 0.10 + u * 0.22 : 0.06 + u * 0.16;
    return {
      backgroundColor: `rgba(12, 154, 104, ${alpha.toFixed(3)})`,
    };
  }
  if (cell.status === 'torque') {
    return {
      backgroundColor: isDarkMode
        ? 'rgba(240, 168, 60, 0.20)'
        : 'rgba(232, 147, 12, 0.13)',
    };
  }
  if (cell.status === 'power') {
    return {
      backgroundColor: isDarkMode
        ? 'rgba(240, 106, 110, 0.20)'
        : 'rgba(229, 72, 77, 0.11)',
    };
  }
  if (cell.status === 'adhesion') {
    return {
      backgroundColor: isDarkMode
        ? 'rgba(183, 156, 237, 0.22)'
        : 'rgba(112, 72, 200, 0.11)',
    };
  }
  return {
    backgroundColor: isDarkMode
      ? 'rgba(148, 163, 184, 0.08)'
      : 'rgba(148, 163, 184, 0.10)',
  };
}

function getCellTextColor(status: DemandCellStatus, isDarkMode: boolean): string {
  switch (status) {
    case 'ok':
      return isDarkMode ? '#6ee7b7' : '#065f46';
    case 'torque':
      return isDarkMode ? '#fcd34d' : '#92400e';
    case 'power':
      return isDarkMode ? '#fda4af' : '#9f1239';
    case 'adhesion':
      return isDarkMode ? '#d8b4fe' : '#5b21b6';
    case 'rpm':
      return isDarkMode ? '#64748b' : '#94a3b8';
  }
}

function formatSignedPct(val: number): string {
  if (!Number.isFinite(val)) return '—';
  const sign = val >= 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

function isSameCoord(a: CellCoord | null, gradePct: number, speedKmh: number): boolean {
  return a !== null && a.gradePct === gradePct && a.speedKmh === speedKmh;
}

const DemandMatrixView: React.FC<DemandMatrixViewProps> = ({
  physics,
  roadFrictionMu,
  loadAlpha,
  sizingTargets,
  isDarkMode,
  onApplyPeakTarget,
  onApplySustainedTarget,
}) => {
  const [mode, setMode] = useState<DemandMatrixMode>('peak');
  const [displayMode, setDisplayMode] = useState<MetricDisplayMode>('power');
  const [density, setDensity] = useState<DemandMatrixDensity>('standard');
  const [hoveredCoord, setHoveredCoord] = useState<CellCoord | null>(null);
  const [pinnedCoord, setPinnedCoord] = useState<CellCoord | null>(null);

  const matrix = useMemo(
    () => computeDemandMatrix(physics, roadFrictionMu, loadAlpha, mode, density),
    [physics, roadFrictionMu, loadAlpha, mode, density],
  );

  const cellLookup = useMemo(() => {
    const map = new Map<string, DemandMatrixCell>();
    for (const row of matrix.rows) {
      for (const cell of row.cells) {
        map.set(`${cell.gradePct}_${cell.speedKmh}`, cell);
      }
    }
    return map;
  }, [matrix.rows]);

  const defaultCell = useMemo<DemandMatrixCell | null>(() => {
    if (matrix.rows.length === 0 || matrix.speedColumns.length === 0) return null;
    let bestRow = matrix.rows[0];
    let bestRowDist = Math.abs(bestRow.gradePct - sizingTargets.targetPeakGradePct);
    for (const row of matrix.rows) {
      const d = Math.abs(row.gradePct - sizingTargets.targetPeakGradePct);
      if (d < bestRowDist) {
        bestRow = row;
        bestRowDist = d;
      }
    }
    let bestCell = bestRow.cells[0];
    let bestSpeedDist = Math.abs(
      bestCell.speedKmh - sizingTargets.targetPeakClimbSpeedKmh,
    );
    for (const cell of bestRow.cells) {
      const d = Math.abs(cell.speedKmh - sizingTargets.targetPeakClimbSpeedKmh);
      if (d < bestSpeedDist) {
        bestCell = cell;
        bestSpeedDist = d;
      }
    }
    return bestCell;
  }, [
    matrix.rows,
    matrix.speedColumns.length,
    sizingTargets.targetPeakGradePct,
    sizingTargets.targetPeakClimbSpeedKmh,
  ]);

  const activeCell = useMemo<DemandMatrixCell | null>(() => {
    if (hoveredCoord) {
      const c = cellLookup.get(`${hoveredCoord.gradePct}_${hoveredCoord.speedKmh}`);
      if (c) return c;
    }
    if (pinnedCoord) {
      const c = cellLookup.get(`${pinnedCoord.gradePct}_${pinnedCoord.speedKmh}`);
      if (c) return c;
    }
    return defaultCell;
  }, [hoveredCoord, pinnedCoord, cellLookup, defaultCell]);

  const activeRowGrade = hoveredCoord?.gradePct ?? pinnedCoord?.gradePct ?? null;
  const activeColSpeed = hoveredCoord?.speedKmh ?? pinnedCoord?.speedKmh ?? null;

  if (!matrix.valid) {
    return (
      <div className="rounded-lg border border-default surface-container p-10">
        <Empty
          description={
            matrix.errors.map((e) => e.message).join('；') || '当前整车参数不合法，无法生成需求矩阵'
          }
        />
      </div>
    );
  }

  const feasiblePct = (matrix.feasibleRatio * 100).toFixed(0);
  const modeTitle = mode === 'peak' ? '峰值' : '额定';
  const stickyHeaderBg = isDarkMode ? '#1c2330' : '#f7f8fa';
  const stickyColBg = isDarkMode ? '#161b23' : '#ffffff';
  const crosshairTint = isDarkMode
    ? 'rgba(141, 161, 247, 0.14)'
    : 'rgba(47, 68, 216, 0.06)';

  return (
    <div className="rounded-lg border border-default surface-container overflow-hidden flex flex-col">
      {/* 1. 一体化工具栏 */}
      <div className="px-4 py-2.5 border-b border-default flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-caption text-3">基准</span>
            <Segmented
              size="small"
              value={mode}
              options={[
                { label: '峰值外特性', value: 'peak' },
                { label: '额定外特性', value: 'rated' },
              ]}
              onChange={(v) => setMode(v as DemandMatrixMode)}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-caption text-3">显示</span>
            <Segmented
              size="small"
              value={displayMode}
              options={[
                { label: '功率 kW', value: 'power' },
                { label: '扭矩 N·m', value: 'torque' },
                { label: '双显', value: 'both' },
              ]}
              onChange={(v) => setDisplayMode(v as MetricDisplayMode)}
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-caption text-3">网格</span>
            <Segmented
              size="small"
              value={density}
              options={[
                { label: '标准', value: 'standard' },
                { label: '精细', value: 'fine' },
              ]}
              onChange={(v) => setDensity(v as DemandMatrixDensity)}
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-caption text-2 tabular-nums">
            {modeTitle}限值{' '}
            <strong className="text-1">{matrix.motorTorqueLimitNm.toFixed(0)} N·m</strong>
            {' · '}
            <strong className="text-1">{matrix.motorPowerLimitKw.toFixed(0)} kW</strong>
            {' · '}
            达标率 <strong className="text-success-text">{feasiblePct}%</strong>
          </span>

          <Button
            size="small"
            icon={<DownloadOutlined />}
            onClick={() => exportDemandMatrixCsv(matrix, physics, roadFrictionMu)}
          >
            导出 CSV
          </Button>
        </div>
      </div>

      {/* 2. 内嵌工况详情条（Inspector Strip） */}
      {activeCell && (
        <div className="px-4 py-2.5 border-b border-default surface-layout flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <Tag color={STATUS_TAG_COLOR[activeCell.status]} className="!m-0 font-medium">
                {DEMAND_STATUS_LABEL[activeCell.status]}
              </Tag>
              <span className="text-[13px] font-semibold text-1 tabular-nums">
                坡度 {activeCell.gradePct}% · {activeCell.speedKmh} km/h
              </span>
              <span className="text-caption text-3 tabular-nums">
                {Math.round(activeCell.motorRpm).toLocaleString()} rpm
              </span>
              {pinnedCoord && !hoveredCoord && (
                <Tag
                  color="processing"
                  icon={<PushpinOutlined />}
                  closable
                  onClose={() => setPinnedCoord(null)}
                  className="!m-0"
                >
                  已锁定
                </Tag>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption tabular-nums">
              <span className="text-2">
                所需扭矩{' '}
                <strong className="text-1">
                  {activeCell.requiredMotorTorqueNm.toFixed(1)} N·m
                </strong>{' '}
                <span
                  className={
                    activeCell.torqueMarginPct >= 0
                      ? 'text-success-text'
                      : 'text-warning-text'
                  }
                >
                  ({formatSignedPct(activeCell.torqueMarginPct)})
                </span>
              </span>

              <span className="text-2">
                所需功率{' '}
                <strong className="text-1">
                  {activeCell.requiredMotorPowerKw.toFixed(1)} kW
                </strong>{' '}
                <span
                  className={
                    activeCell.powerMarginPct >= 0
                      ? 'text-success-text'
                      : 'text-danger-text'
                  }
                >
                  ({formatSignedPct(activeCell.powerMarginPct)})
                </span>
              </span>

              <span className="text-2">
                轮端驱动力{' '}
                <strong className="text-1">
                  {(activeCell.requiredForceN / 1000).toFixed(2)} kN
                </strong>
                {' / 附着 '}
                <strong className="text-1">
                  {(activeCell.adhesionLimitN / 1000).toFixed(2)} kN
                </strong>{' '}
                <span
                  className={
                    activeCell.adhesionMarginPct >= 0
                      ? 'text-success-text'
                      : 'text-danger-text'
                  }
                >
                  ({formatSignedPct(activeCell.adhesionMarginPct)})
                </span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Tooltip title="将该工况点写入「反向选型」的峰值爬坡目标">
              <Button
                size="small"
                type="primary"
                ghost
                icon={<ThunderboltOutlined />}
                onClick={() =>
                  onApplyPeakTarget(activeCell.gradePct, activeCell.speedKmh)
                }
              >
                设为峰值目标
              </Button>
            </Tooltip>
            <Tooltip title="将该工况点写入「反向选型」的持续爬坡目标">
              <Button
                size="small"
                icon={<AimOutlined />}
                onClick={() =>
                  onApplySustainedTarget(activeCell.gradePct, activeCell.speedKmh)
                }
              >
                设为持续目标
              </Button>
            </Tooltip>
          </div>
        </div>
      )}

      {/* 3. 核心坡度 × 车速速查矩阵 */}
      <div
        className="overflow-auto max-h-[520px]"
        onMouseLeave={() => setHoveredCoord(null)}
      >
        <table className="w-full border-collapse text-caption tabular-nums select-none">
          <thead>
            <tr>
              <th
                style={{ backgroundColor: stickyHeaderBg }}
                className="sticky top-0 left-0 z-30 border-b border-r border-default px-3 py-2 text-left font-semibold text-2 whitespace-nowrap min-w-[76px]"
              >
                坡度 \ 车速
              </th>
              <th
                style={{ backgroundColor: stickyHeaderBg }}
                className="sticky top-0 left-[76px] z-30 border-b border-r border-default px-3 py-2 text-right font-semibold text-2 whitespace-nowrap min-w-[96px]"
              >
                <Tooltip title="v=0 静止起步爬坡所需电机转矩（含滚阻与实际传动效率）">
                  <span className="cursor-help border-b border-dashed border-strong">
                    爬坡基准转矩
                  </span>
                </Tooltip>
                <div className="text-[11px] font-normal text-3">N·m</div>
              </th>
              {matrix.speedColumns.map((col) => {
                const isColActive = activeColSpeed === col.speedKmh;
                return (
                  <th
                    key={col.speedKmh}
                    style={{
                      backgroundColor: stickyHeaderBg,
                      boxShadow: isColActive
                        ? 'inset 0 -2px 0 0 var(--brand)'
                        : undefined,
                    }}
                    className={`sticky top-0 z-20 border-b border-r border-default px-2 py-2 text-center whitespace-nowrap min-w-[68px] transition-colors ${
                      col.exceedsMaxRpm ? 'opacity-55' : ''
                    }`}
                  >
                    <div className={`font-semibold ${isColActive ? 'text-brand' : 'text-1'}`}>
                      {col.speedKmh}{' '}
                      <span className="text-[11px] font-normal text-3">km/h</span>
                    </div>
                    <div className="text-[11px] font-normal text-3">
                      {Math.round(col.motorRpm).toLocaleString()} rpm
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => {
              const isRowActive = activeRowGrade === row.gradePct;
              const staticExceedsTorque =
                row.staticMotorTorqueNm > matrix.motorTorqueLimitNm + 1e-6;
              return (
                <tr key={row.gradePct}>
                  <td
                    style={{
                      backgroundColor: stickyColBg,
                      boxShadow: isRowActive
                        ? 'inset 3px 0 0 0 var(--brand)'
                        : undefined,
                    }}
                    className={`sticky left-0 z-10 border-b border-r border-default px-3 py-2 font-semibold whitespace-nowrap ${
                      isRowActive ? 'text-brand' : 'text-1'
                    }`}
                  >
                    {row.gradePct}%
                  </td>
                  <td
                    style={{ backgroundColor: stickyColBg }}
                    className={`sticky left-[76px] z-10 border-b border-r border-default px-3 py-2 text-right whitespace-nowrap ${
                      staticExceedsTorque ? 'text-warning-text font-medium' : 'text-2'
                    }`}
                  >
                    {row.staticMotorTorqueNm.toFixed(0)}
                  </td>
                  {row.cells.map((cell) => {
                    const isPinned = isSameCoord(
                      pinnedCoord,
                      cell.gradePct,
                      cell.speedKmh,
                    );
                    const isHovered = isSameCoord(
                      hoveredCoord,
                      cell.gradePct,
                      cell.speedKmh,
                    );
                    const isCrosshair =
                      !isHovered &&
                      (isRowActive || activeColSpeed === cell.speedKmh);

                    const isPeakTarget =
                      Math.abs(cell.gradePct - sizingTargets.targetPeakGradePct) <
                        0.01 &&
                      Math.abs(
                        cell.speedKmh - sizingTargets.targetPeakClimbSpeedKmh,
                      ) < 0.01;
                    const isSustainedTarget =
                      Math.abs(
                        cell.gradePct - sizingTargets.targetSustainedGradePct,
                      ) < 0.01 &&
                      Math.abs(
                        cell.speedKmh - sizingTargets.targetSustainedClimbSpeedKmh,
                      ) < 0.01;

                    const baseStyle = getCellStyle(cell, isDarkMode);
                    const cellStyle: React.CSSProperties = {
                      ...baseStyle,
                      color: getCellTextColor(cell.status, isDarkMode),
                      boxShadow: isPinned
                        ? 'inset 0 0 0 2px var(--brand)'
                        : isHovered
                          ? 'inset 0 0 0 1.5px var(--brand)'
                          : isCrosshair
                            ? `inset 0 0 0 999px ${crosshairTint}`
                            : undefined,
                    };

                    return (
                      <td
                        key={cell.speedKmh}
                        style={cellStyle}
                        onMouseEnter={() =>
                          setHoveredCoord({
                            gradePct: cell.gradePct,
                            speedKmh: cell.speedKmh,
                          })
                        }
                        onClick={() => {
                          if (isPinned) {
                            setPinnedCoord(null);
                          } else {
                            setPinnedCoord({
                              gradePct: cell.gradePct,
                              speedKmh: cell.speedKmh,
                            });
                          }
                        }}
                        className="relative border-b border-r border-default px-2 py-2 text-center cursor-pointer"
                      >
                        {(isPeakTarget || isSustainedTarget) && (
                          <span
                            className="absolute top-0.5 right-0.5 px-1 rounded text-[11px] leading-tight font-semibold text-white"
                            style={{
                              backgroundColor: isPeakTarget ? 'var(--brand-fill)' : '#0c9a68',
                            }}
                          >
                            {isPeakTarget && isSustainedTarget
                              ? '峰/持'
                              : isPeakTarget
                                ? '峰'
                                : '持'}
                          </span>
                        )}

                        {displayMode === 'power' && (
                          <div className="font-medium leading-tight">
                            {cell.requiredMotorPowerKw.toFixed(1)}
                          </div>
                        )}

                        {displayMode === 'torque' && (
                          <div className="font-medium leading-tight">
                            {cell.requiredMotorTorqueNm.toFixed(0)}
                          </div>
                        )}

                        {displayMode === 'both' && (
                          <div className="leading-tight">
                            <div className="font-medium">
                              {cell.requiredMotorPowerKw.toFixed(1)}
                            </div>
                            <div className="text-[11px] opacity-80">
                              {cell.requiredMotorTorqueNm.toFixed(0)} N·m
                            </div>
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 4. 底部图例栏 */}
      <div className="border-t border-default surface-layout px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-caption text-3">
        <div className="flex flex-wrap items-center gap-4">
          {LEGEND_ITEMS.map((item) => (
            <span key={item.status} className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm" style={item.dotStyle} />
              <span>{item.label}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span
              className="px-1 rounded text-[11px] font-semibold text-white"
              style={{ backgroundColor: 'var(--brand-fill)' }}
            >
              峰
            </span>
            <span>/</span>
            <span
              className="px-1 rounded text-[11px] font-semibold text-white"
              style={{ backgroundColor: '#0c9a68' }}
            >
              持
            </span>
            <span>当前反向选型目标</span>
          </span>
        </div>

        <span>悬停预览 · 单击锁定 · 严格 SI 物理（g=9.81 m/s²，含动态轴荷与附着校核）</span>
      </div>
    </div>
  );
};

export default DemandMatrixView;
