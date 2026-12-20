import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dropdown,
  Input,
  InputNumber,
  Segmented,
  Switch,
  Tag,
  Tooltip,
  message,
  type MenuProps,
} from 'antd';
import {
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  PlusOutlined,
  RightOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import DataTable from '../../common/DataTable';
import StatusDot from '../../common/StatusDot';
import { sumLvDevicesContinuousWatts } from '../engine/accessoryParser';
import {
  WEIGHT_SUM_TOLERANCE_PCT,
  createDefaultBatteryRangeState,
} from '../engine/constants';
import { resolveEnvelopeAlphas } from '../engine/longitudinalModel';
import { sanitizeCandidatePacks } from '../engine/rangeModel';
import EnergyBreakdownChart from '../charts/EnergyBreakdownChart';
import BatteryRangeCurveChart from '../charts/BatteryRangeCurveChart';
import AccessoryDetailModal from '../modals/AccessoryDetailModal';
import type {
  AccessoryMode,
  BatteryRangeCurvePoint,
  BatteryRangeMatrixCell,
  BatteryRangeState,
  BenchmarkVehicle,
  DutyScenario,
  DutySegment,
  ForwardRangeResult,
  LoadViewState,
  LvAccessoryDevice,
  ReverseSizingResult,
} from '../types';

export interface BatteryRangeViewProps {
  batteryRange: BatteryRangeState;
  loadView: LoadViewState;
  activeScenario: DutyScenario;
  forward: ForwardRangeResult;
  reverse: ReverseSizingResult;
  matrixCells: BatteryRangeMatrixCell[];
  curve: BatteryRangeCurvePoint[];
  emptyCurve?: BatteryRangeCurvePoint[] | null;
  fullCurve?: BatteryRangeCurvePoint[] | null;
  benchmarks: BenchmarkVehicle[];
  isDarkMode: boolean;
  onUpdateBatteryField: <K extends keyof BatteryRangeState>(
    field: K,
    value: BatteryRangeState[K],
  ) => void;
  onSelectScenario: (scenarioId: string) => void;
  onUpdateScenario: (
    scenarioId: string,
    updater: (prev: DutyScenario) => DutyScenario,
    fieldKey?: string,
  ) => void;
  onAddScenario: (scenario: DutyScenario) => void;
  onDeleteScenario: (scenarioId: string) => void;
  onNormalizeWeights: (scenarioId: string) => void;
  onReplaceLvDevices: (devices: LvAccessoryDevice[], switchToDetail?: boolean) => void;
  onAddCandidatePack: (packKwh: number, selectPack?: boolean) => void;
}

interface MatrixRow {
  rowKey: string;
  scenarioId: string;
  scenarioName: string;
  loadAlpha: number;
  loadLabel: string;
  cellsByPack: Record<number, BatteryRangeMatrixCell>;
  recommendedPackForRow: number | null;
}

const REVERSE_STATUS_TEXT: Record<ReverseSizingResult['status'], string> = {
  ok: '已收敛至最小标称电量',
  invalid: '输入参数存在校验错误，请先修正红字提示',
  no_target: '未启用有效续航或作业时长目标',
  infeasible_zero_speed: '当前工况等效平均车速为 0 km/h，无法反推里程目标（可改用连续作业时长目标）',
  net_regenerative: '当前工况整体净回馈，续航受电池满电 SOC 上限约束',
  zero_power: '当前工况为零功耗，无需额外电量',
  mass_spiral_infeasible: '物理质量螺旋发散：电池增重导致的附加电耗增速超过可用电量增速，目标不可达',
  exceeds_max_pack_limit: '所需标称电量超出 2000 kWh 工具上限，请降低目标或提升能量密度',
};

const SCENARIO_TEMPLATES = createDefaultBatteryRangeState().scenarios;

const SCENARIO_TEMPLATE_NOTES: Record<string, string> = {
  urban_delivery: '常温城配 · 均速 26 km/h · k_dyn=1.20',
  campus_l4: '低速园区/末端 · 频繁启停 · k_dyn=1.25',
  winter_urban: '冬季低温 78% · 含 PTC 2.5 kW',
  sweeper_work: '低速环卫作业 · 上装 3.0 kW',
};

const BatteryRangeView: React.FC<BatteryRangeViewProps> = ({
  batteryRange: br,
  loadView,
  activeScenario,
  forward,
  reverse,
  matrixCells,
  curve,
  emptyCurve,
  fullCurve,
  benchmarks,
  isDarkMode,
  onUpdateBatteryField,
  onSelectScenario,
  onUpdateScenario,
  onAddScenario,
  onDeleteScenario,
  onNormalizeWeights,
  onReplaceLvDevices,
  onAddCandidatePack,
}) => {
  const [showAccessoryModal, setShowAccessoryModal] = useState(false);
  const [newPackInput, setNewPackInput] = useState<number | null>(null);
  const [showScenarioModifiers, setShowScenarioModifiers] = useState(false);
  const [showStep3Charts, setShowStep3Charts] = useState(true);

  const candidates = useMemo(
    () => sanitizeCandidatePacks(br.candidatePacksKwh, br.referenceBatteryKwh),
    [br.candidatePacksKwh, br.referenceBatteryKwh],
  );

  const weightSum = useMemo(
    () =>
      activeScenario.segments.reduce(
        (acc, s) => acc + (Number.isFinite(s.timeSharePct) ? s.timeSharePct : 0),
        0,
      ),
    [activeScenario.segments],
  );
  const weightSumValid = Math.abs(weightSum - 100) <= WEIGHT_SUM_TOLERANCE_PCT;

  const lvDetailTotalW = useMemo(() => sumLvDevicesContinuousWatts(br.lvDevices), [br.lvDevices]);
  const activeLvBaseW = br.accessoryMode === 'detail' ? lvDetailTotalW : br.lvSummaryWatts;

  const handleUpdateSegment = <K extends keyof DutySegment>(
    segId: string,
    field: K,
    value: DutySegment[K],
  ) => {
    onUpdateScenario(
      activeScenario.id,
      (prev) => ({
        ...prev,
        segments: prev.segments.map((s) => (s.id === segId ? { ...s, [field]: value } : s)),
      }),
      `seg:${segId}:${String(field)}`,
    );
  };

  const handleAddSegment = () => {
    onUpdateScenario(activeScenario.id, (prev) => ({
      ...prev,
      segments: [
        ...prev.segments,
        {
          id: `seg-${Date.now()}`,
          label: `分段 ${prev.segments.length + 1}`,
          speedKmh: 20,
          gradePct: 0,
          timeSharePct: 0,
        },
      ],
    }));
  };

  const handleDeleteSegment = (segId: string) => {
    if (activeScenario.segments.length <= 1) return;
    onUpdateScenario(activeScenario.id, (prev) => ({
      ...prev,
      segments: prev.segments.filter((s) => s.id !== segId),
    }));
  };

  const handleDuplicateScenario = () => {
    if (br.scenarios.length >= 8) {
      message.warning('最多保留 8 套运行工况');
      return;
    }
    const id = `sc-${Date.now()}`;
    onAddScenario({
      ...activeScenario,
      id,
      name: `${activeScenario.name} 副本`,
      segments: activeScenario.segments.map((s, idx) => ({ ...s, id: `${id}-s${idx + 1}` })),
    });
  };

  const handleAddTemplateScenario = (template: DutyScenario) => {
    const existing = br.scenarios.find((sc) => sc.id === template.id);
    if (existing) {
      onSelectScenario(existing.id);
      message.info(`已切换至已有工况「${existing.name}」`);
      return;
    }
    if (br.scenarios.length >= 8) {
      message.warning('最多保留 8 套运行工况');
      return;
    }
    onAddScenario({
      ...template,
      segments: template.segments.map((s) => ({ ...s })),
    });
    message.success(`已添加工况模板「${template.name}」`);
  };

  const addScenarioMenuItems: MenuProps['items'] = [
    {
      type: 'group',
      label: '从内置工况模板添加',
      children: SCENARIO_TEMPLATES.map((tpl) => {
        const added = br.scenarios.some((sc) => sc.id === tpl.id);
        return {
          key: `tpl-${tpl.id}`,
          label: (
            <div className="flex flex-col py-0.5">
              <span className="text-body text-1">
                {tpl.name}
                {added ? <span className="ml-1.5 text-caption text-3">（已添加）</span> : null}
              </span>
              <span className="text-caption text-3">
                {SCENARIO_TEMPLATE_NOTES[tpl.id] ?? `k_dyn=${tpl.dynamicFactor.toFixed(2)}`}
              </span>
            </div>
          ),
          onClick: () => handleAddTemplateScenario(tpl),
        };
      }),
    },
    { type: 'divider' },
    {
      key: 'duplicate-current',
      icon: <CopyOutlined />,
      label: '复制当前工况新建变体',
      disabled: br.scenarios.length >= 8,
      onClick: handleDuplicateScenario,
    },
  ];

  const handleAddCandidatePackClick = () => {
    if (newPackInput === null || !Number.isFinite(newPackInput) || newPackInput <= 0) return;
    if (candidates.length >= 6 && !candidates.some((c) => Math.abs(c - newPackInput) < 1e-6)) {
      message.warning('最多对比 6 档候选电池包，请先移除一档');
      return;
    }
    onAddCandidatePack(newPackInput, false);
    setNewPackInput(null);
  };

  const handleRemoveCandidatePack = (packKwh: number) => {
    if (candidates.length <= 1) return;
    const next = candidates.filter((p) => Math.abs(p - packKwh) >= 1e-6);
    onUpdateBatteryField('candidatePacksKwh', next);
  };

  // 构建多电池 × 多工况矩阵表格行
  const matrixRows = useMemo<MatrixRow[]>(() => {
    const alphas = resolveEnvelopeAlphas(loadView);
    const includedScenarios = br.scenarios.filter((sc) => sc.includeInMatrix);
    const cellMap = new Map<string, BatteryRangeMatrixCell>();
    for (const cell of matrixCells) {
      cellMap.set(`${cell.scenarioId}|${cell.loadAlpha.toFixed(4)}|${cell.packKwh}`, cell);
    }

    const rows: MatrixRow[] = [];
    for (const sc of includedScenarios) {
      for (const alpha of alphas) {
        const loadLabel =
          Math.abs(alpha) < 1e-6
            ? '空载'
            : Math.abs(alpha - 1) < 1e-6
              ? '满载'
              : `${(alpha * 100).toFixed(0)}% 载`;
        const cellsByPack: Record<number, BatteryRangeMatrixCell> = {};
        let recommendedPackForRow: number | null = null;
        for (const pack of candidates) {
          const cell = cellMap.get(`${sc.id}|${alpha.toFixed(4)}|${pack}`);
          if (cell) {
            cellsByPack[pack] = cell;
            if (recommendedPackForRow === null && cell.meetsTarget === true) {
              recommendedPackForRow = pack;
            }
          }
        }
        rows.push({
          rowKey: `${sc.id}-${alpha.toFixed(4)}`,
          scenarioId: sc.id,
          scenarioName: sc.name,
          loadAlpha: alpha,
          loadLabel,
          cellsByPack,
          recommendedPackForRow,
        });
      }
    }
    return rows;
  }, [br.scenarios, loadView, matrixCells, candidates]);

  const matrixColumns = useMemo<ColumnsType<MatrixRow>>(() => {
    const baseCols: ColumnsType<MatrixRow> = [
      {
        title: '运行工况 / 载重',
        key: 'scenario',
        width: 196,
        render: (_, row) => (
          <div className="flex items-center justify-between gap-2">
            <span className="text-body text-1 font-medium truncate">{row.scenarioName}</span>
            <span className="px-1.5 py-0.5 rounded surface-inset text-caption text-2 shrink-0">
              {row.loadLabel}
            </span>
          </div>
        ),
      },
    ];

    const packCols: ColumnsType<MatrixRow> = candidates.map((pack) => {
      const deltaKg = br.enableMassCoupling
        ? ((pack - br.referenceBatteryKwh) * 1000) / br.packEnergyDensityWhKg
        : 0;
      const isSelected = Math.abs(pack - br.selectedPackKwh) < 1e-6;
      return {
        title: (
          <div className="flex flex-col leading-tight">
            <span className={`tabular-nums font-semibold ${isSelected ? 'text-brand' : 'text-1'}`}>
              {pack} kWh{isSelected ? ' · 当前' : ''}
            </span>
            <span className="text-caption font-normal text-3 tabular-nums">
              Δm {deltaKg >= 0 ? '+' : ''}
              {deltaKg.toFixed(0)} kg
            </span>
          </div>
        ),
        key: `pack-${pack}`,
        width: 152,
        render: (_, row) => {
          const cell = row.cellsByPack[pack];
          if (!cell) return <span className="text-3">--</span>;
          if (!cell.forward.valid) {
            return <span className="text-caption text-danger-text">占比/参数异常</span>;
          }
          if (cell.forward.status === 'net_regenerative') {
            return <span className="text-caption text-success-text">净回馈工况</span>;
          }
          if (cell.forward.status === 'zero_power') {
            return <span className="text-caption text-3">零功耗</span>;
          }
          const isRec = row.recommendedPackForRow === pack;
          const failTarget = cell.meetsTarget === false;
          return (
            <div className="flex flex-col gap-0.5 tabular-nums py-0.5">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={
                    failTarget
                      ? 'text-danger-text font-semibold'
                      : isRec
                        ? 'text-success-text font-semibold'
                        : 'text-1 font-semibold'
                  }
                >
                  {cell.forward.rangeKm !== null ? `${cell.forward.rangeKm.toFixed(1)} km` : '—'}
                </span>
                <span className="text-caption text-3">
                  {cell.forward.hours !== null ? `${cell.forward.hours.toFixed(1)} h` : '—'}
                </span>
              </div>
              {isRec && (
                <StatusDot tone="success">
                  <span className="text-caption text-success-text">经济达标</span>
                </StatusDot>
              )}
              {failTarget && (
                <StatusDot tone="danger">
                  <span className="text-caption text-danger-text">未达标</span>
                </StatusDot>
              )}
            </div>
          );
        },
      };
    });

    return [...baseCols, ...packCols];
  }, [candidates, br.enableMassCoupling, br.referenceBatteryKwh, br.packEnergyDensityWhKg, br.selectedPackKwh]);

  const showLowSpeedHint = forward.valid && forward.avgSpeedKmh > 0 && forward.avgSpeedKmh < 16;
  const hasColdOrCustomModifier =
    activeScenario.tempCapacityRatio < 0.99 ||
    activeScenario.regenPowerScale < 0.99 ||
    !br.enableRegen;

  return (
    <div className="flex flex-col gap-3 pb-4">
      {/* Step 1 动线标题 */}
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-brand-weak text-brand text-caption font-semibold inline-flex items-center justify-center tabular-nums">
            1
          </span>
          <span className="text-body font-medium text-1">定义运行工况、附件功耗与选型目标</span>
        </div>
        <span className="text-caption text-3 hidden sm:inline">
          可从模板库按需叠加多套工况进行对照
        </span>
      </div>

      {/* 上区：左 7 列工况分段编辑器 + 右 5 列附件与反向目标 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
        {/* 左半：多工况分段编辑器 */}
        <div className="xl:col-span-7 rounded-lg border border-default surface-container p-3 flex flex-col gap-2.5">
          {/* 工况胶囊切换栏 + 添加工况模板库 */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-default/60">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {br.scenarios.map((sc) => {
                const isActive = sc.id === activeScenario.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onSelectScenario(sc.id)}
                    className={`vp-pressable px-2.5 py-1 rounded-md text-caption font-medium border transition-colors ${
                      isActive
                        ? 'bg-brand-weak text-brand border-brand'
                        : 'surface-inset text-2 border-transparent hover:text-1 hover:border-default'
                    }`}
                  >
                    {sc.name}
                  </button>
                );
              })}

              <Dropdown trigger={['click']} menu={{ items: addScenarioMenuItems }}>
                <Button size="small" type="dashed" icon={<PlusOutlined />}>
                  添加工况
                </Button>
              </Dropdown>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Checkbox
                checked={activeScenario.includeInMatrix}
                onChange={(e) =>
                  onUpdateScenario(activeScenario.id, (prev) => ({
                    ...prev,
                    includeInMatrix: e.target.checked,
                  }))
                }
              >
                <span className="text-caption text-2">纳入矩阵</span>
              </Checkbox>
              <Tooltip title="删除当前工况（至少保留 1 套）">
                <Button
                  size="small"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={br.scenarios.length <= 1}
                  onClick={() => onDeleteScenario(activeScenario.id)}
                />
              </Tooltip>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
            <div className="flex items-center gap-2">
              <span className="text-3">工况名称</span>
              <Input
                size="small"
                value={activeScenario.name}
                style={{ width: 200 }}
                onChange={(e) =>
                  onUpdateScenario(
                    activeScenario.id,
                    (prev) => ({ ...prev, name: e.target.value }),
                    'name',
                  )
                }
              />
            </div>
            <div className="flex items-center gap-2 tabular-nums">
              <span className="text-3">
                等效均速 <span className="text-1 font-semibold">{forward.avgSpeedKmh.toFixed(1)} km/h</span>
              </span>
              <span className="text-3">·</span>
              <span className="text-3">
                低温系数 <span className="text-1 font-medium">{(activeScenario.tempCapacityRatio * 100).toFixed(0)}%</span>
              </span>
            </div>
          </div>

          {/* 分段编辑表 */}
          <div className="overflow-x-auto rounded-md border border-default">
            <table className="w-full text-caption border-collapse">
              <thead>
                <tr className="surface-inset border-b border-default text-2 text-left">
                  <th className="py-1.5 px-2 font-medium min-w-[104px] whitespace-nowrap">段名</th>
                  <th className="py-1.5 px-1.5 font-medium w-[78px] whitespace-nowrap">车速 (km/h)</th>
                  <th className="py-1.5 px-1.5 font-medium w-[74px] whitespace-nowrap">坡度 (%)</th>
                  <th className="py-1.5 px-1.5 font-medium w-[86px] whitespace-nowrap">时间占比 (%)</th>
                  <th className="py-1.5 px-2 font-medium w-[64px] text-right whitespace-nowrap">里程占比</th>
                  <th className="py-1.5 px-1 w-7" />
                </tr>
              </thead>
              <tbody>
                {activeScenario.segments.map((seg, idx) => {
                  const distPct = forward.segmentDistanceSharesPct[idx];
                  const clampedShare = Math.max(0, Math.min(100, seg.timeSharePct || 0));
                  return (
                    <tr
                      key={seg.id}
                      className="border-b border-default/60 last:border-b-0 hover:bg-[var(--surface-hover)] transition-colors"
                    >
                      <td className="py-1 px-2 min-w-[104px]">
                        <Input
                          size="small"
                          className="w-full min-w-[88px]"
                          value={seg.label}
                          onChange={(e) => handleUpdateSegment(seg.id, 'label', e.target.value)}
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <InputNumber
                          size="small"
                          min={0}
                          max={160}
                          step={1}
                          value={seg.speedKmh}
                          style={{ width: 68 }}
                          onChange={(v) => {
                            if (typeof v === 'number' && Number.isFinite(v)) {
                              handleUpdateSegment(seg.id, 'speedKmh', v);
                            }
                          }}
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <InputNumber
                          size="small"
                          min={-40}
                          max={40}
                          step={0.5}
                          value={seg.gradePct}
                          style={{ width: 66 }}
                          onChange={(v) => {
                            if (typeof v === 'number' && Number.isFinite(v)) {
                              handleUpdateSegment(seg.id, 'gradePct', v);
                            }
                          }}
                        />
                      </td>
                      <td className="py-1 px-1.5">
                        <div className="flex flex-col gap-1">
                          <InputNumber
                            size="small"
                            min={0}
                            max={100}
                            step={5}
                            value={seg.timeSharePct}
                            style={{ width: 76 }}
                            onChange={(v) => {
                              if (typeof v === 'number' && Number.isFinite(v)) {
                                handleUpdateSegment(seg.id, 'timeSharePct', v);
                              }
                            }}
                          />
                          <div className="h-1 w-[76px] rounded-full surface-inset overflow-hidden">
                            <div
                              className="h-full rounded-full bg-brand-fill"
                              style={{ width: `${clampedShare}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-1 px-2 text-right tabular-nums text-2 whitespace-nowrap">
                        {forward.valid
                          ? forward.avgSpeedKmh === 0
                            ? '0%'
                            : `${(distPct ?? 0).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="py-1 px-1 text-right">
                        <Button
                          size="small"
                          type="text"
                          danger
                          aria-label="删除分段"
                          icon={<DeleteOutlined />}
                          disabled={activeScenario.segments.length <= 1}
                          onClick={() => handleDeleteSegment(seg.id)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
            <div className="flex items-center gap-2">
              <Button size="small" icon={<PlusOutlined />} onClick={handleAddSegment}>
                新增分段
              </Button>
              <StatusDot tone={weightSumValid ? 'success' : 'danger'}>
                <span
                  className={
                    weightSumValid
                      ? 'text-success-text tabular-nums'
                      : 'text-danger-text font-medium tabular-nums'
                  }
                >
                  占比合计 {weightSum.toFixed(1)}%
                </span>
              </StatusDot>
              {!weightSumValid && (
                <Button
                  size="small"
                  type="primary"
                  ghost
                  disabled={weightSum <= 0}
                  onClick={() => onNormalizeWeights(activeScenario.id)}
                >
                  一键归一化到 100%
                </Button>
              )}
            </div>
            {forward.valid && forward.avgSpeedKmh === 0 && (
              <span className="text-3">纯原地作业，无里程占比</span>
            )}
          </div>

          {/* 循序渐进：工况级动态与低温修正摘要栏（默认收起，非默认自动标亮） */}
          <div className="pt-2 border-t border-default/60 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setShowScenarioModifiers((v) => !v)}
              className="w-full rounded-md surface-inset px-2.5 py-1.5 flex items-center justify-between gap-2 text-caption hover:bg-[var(--surface-hover)] transition-colors"
            >
              <span className="flex flex-wrap items-center gap-2 text-2 tabular-nums">
                <span className="text-1 font-medium">环境与动态修正</span>
                <span className="text-3">
                  启停 k_dyn={activeScenario.dynamicFactor.toFixed(2)} · 低温{' '}
                  {(activeScenario.tempCapacityRatio * 100).toFixed(0)}% · 再生{' '}
                  {br.enableRegen ? `${(activeScenario.regenPowerScale * 100).toFixed(0)}%` : '关闭'}
                </span>
                {hasColdOrCustomModifier && (
                  <span className="px-1.5 py-0.5 rounded bg-brand-weak text-brand leading-none">
                    已启用折减
                  </span>
                )}
              </span>
              <span className="inline-flex items-center gap-1 text-3 shrink-0">
                <span>{showScenarioModifiers ? '收起' : '调整'}</span>
                {showScenarioModifiers ? (
                  <DownOutlined className="text-[11px]" />
                ) : (
                  <RightOutlined className="text-[11px]" />
                )}
              </span>
            </button>

            {showScenarioModifiers && (
              <div className="grid grid-cols-2 2xl:grid-cols-4 gap-2 text-caption">
                <div className="flex flex-col gap-1 min-w-0">
                  <Tooltip title="反映频繁起步加速的附加电耗，城市道路通常 1.15~1.30，调大续航降低">
                    <span className="text-3 truncate">动态启停系数 k_dyn</span>
                  </Tooltip>
                  <InputNumber
                    size="small"
                    style={{ width: '100%' }}
                    min={1.0}
                    max={2.0}
                    step={0.05}
                    value={activeScenario.dynamicFactor}
                    onChange={(v) => {
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        onUpdateScenario(
                          activeScenario.id,
                          (prev) => ({ ...prev, dynamicFactor: v }),
                          'dynamicFactor',
                        );
                      }
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <Tooltip title="冬季低温下电池可用电量保持比例（如 -10°C LFP 约 0.75~0.82）">
                    <span className="text-3 truncate">低温容量保持率</span>
                  </Tooltip>
                  <InputNumber
                    size="small"
                    style={{ width: '100%' }}
                    min={0.5}
                    max={1.0}
                    step={0.05}
                    value={activeScenario.tempCapacityRatio}
                    onChange={(v) => {
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        onUpdateScenario(
                          activeScenario.id,
                          (prev) => ({ ...prev, tempCapacityRatio: v }),
                          'tempCapacityRatio',
                        );
                      }
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <Tooltip title="低温下电芯充电倍率受限，制动回馈功率需相应折减">
                    <span className="text-3 truncate">低温再生折减</span>
                  </Tooltip>
                  <InputNumber
                    size="small"
                    style={{ width: '100%' }}
                    min={0}
                    max={1.0}
                    step={0.05}
                    value={activeScenario.regenPowerScale}
                    onChange={(v) => {
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        onUpdateScenario(
                          activeScenario.id,
                          (prev) => ({ ...prev, regenPowerScale: v }),
                          'regenPowerScale',
                        );
                      }
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="text-3 truncate">制动能量回收</span>
                  <div className="h-6 flex items-center gap-2">
                    <Switch
                      size="small"
                      checked={br.enableRegen}
                      onChange={(checked) => onUpdateBatteryField('enableRegen', checked)}
                    />
                    <span className="text-2 whitespace-nowrap">{br.enableRegen ? '已开启' : '已关闭'}</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {showLowSpeedHint && (
            <div className="text-caption text-3 surface-inset rounded-md px-2.5 py-1.5">
              工程提示：低速轻载工况下电机+电控综合效率实测常为 0.75~0.82，可在左侧「进阶阻力与链路效率」中微调。
            </div>
          )}
        </div>

        {/* 右半：附件能耗卡片 + 反向选型目标卡片 */}
        <div className="xl:col-span-5 flex flex-col gap-2.5">
          {/* 附件能耗配置卡片 */}
          <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-body font-medium text-1">附件能耗配置</span>
              <Segmented
                size="small"
                value={br.accessoryMode}
                options={[
                  { label: '快速汇总', value: 'summary' },
                  { label: '明细底表', value: 'detail' },
                ]}
                onChange={(v) => onUpdateBatteryField('accessoryMode', v as AccessoryMode)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
              {br.accessoryMode === 'summary' ? (
                <div className="flex items-center gap-2">
                  <span className="text-2">低压常载汇总</span>
                  <InputNumber
                    size="small"
                    min={0}
                    max={5000}
                    step={10}
                    value={br.lvSummaryWatts}
                    style={{ width: 88 }}
                    onChange={(v) => {
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        onUpdateBatteryField('lvSummaryWatts', v);
                      }
                    }}
                  />
                  <span className="text-3">W</span>
                </div>
              ) : (
                <div className="text-2 tabular-nums">
                  明细底表（{br.lvDevices.length} 项）
                  <span className="text-1 font-semibold ml-1.5">{lvDetailTotalW.toFixed(1)} W</span>
                </div>
              )}
              <Button
                size="small"
                icon={<SettingOutlined />}
                onClick={() => setShowAccessoryModal(true)}
              >
                低压明细 / Excel
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-x-2.5 gap-y-2 pt-2 border-t border-default/60 text-caption">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-3 truncate">空调/PTC (kW)</span>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={0}
                  max={20}
                  step={0.2}
                  value={activeScenario.hvHvacKw}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v)) {
                      onUpdateScenario(
                        activeScenario.id,
                        (prev) => ({ ...prev, hvHvacKw: v }),
                        'hvHvacKw',
                      );
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-3 truncate">热管理 (kW)</span>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={0}
                  max={10}
                  step={0.1}
                  value={activeScenario.hvTmsKw}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v)) {
                      onUpdateScenario(
                        activeScenario.id,
                        (prev) => ({ ...prev, hvTmsKw: v }),
                        'hvTmsKw',
                      );
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-3 truncate">作业上装 (kW)</span>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={0}
                  max={50}
                  step={0.5}
                  value={activeScenario.hvWorkKw}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v)) {
                      onUpdateScenario(
                        activeScenario.id,
                        (prev) => ({ ...prev, hvWorkKw: v }),
                        'hvWorkKw',
                      );
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-3 truncate">低压附加 (W)</span>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={0}
                  max={2000}
                  step={10}
                  value={activeScenario.lvExtraWatts}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v)) {
                      onUpdateScenario(
                        activeScenario.id,
                        (prev) => ({ ...prev, lvExtraWatts: v }),
                        'lvExtraWatts',
                      );
                    }
                  }}
                />
              </div>
            </div>

            <div className="rounded-md surface-inset px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-caption text-3 tabular-nums">
              <span>低压折算母线 {forward.breakdown.lvAccessoryKw.toFixed(2)} kW</span>
              <span>高压附件 {forward.breakdown.hvAccessoryKw.toFixed(2)} kW</span>
              <span>低压 {(activeLvBaseW + activeScenario.lvExtraWatts).toFixed(0)} W</span>
            </div>
          </div>

          {/* 反向电池选型目标卡片 */}
          <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2.5 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-body font-medium text-1">反向电池选型目标</span>
              <Tag className="m-0 text-caption">{reverse.loadBasisLabel}</Tag>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-caption">
              <div className="flex flex-col gap-1 min-w-0">
                <Checkbox
                  checked={br.useRangeTarget}
                  onChange={(e) => onUpdateBatteryField('useRangeTarget', e.target.checked)}
                >
                  <span className="text-2">目标续航 (km)</span>
                </Checkbox>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={0}
                  max={1500}
                  step={10}
                  disabled={!br.useRangeTarget}
                  value={br.targetRangeKm}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v)) {
                      onUpdateBatteryField('targetRangeKm', v);
                    }
                  }}
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                <Checkbox
                  checked={br.useHoursTarget}
                  onChange={(e) => onUpdateBatteryField('useHoursTarget', e.target.checked)}
                >
                  <span className="text-2">连续作业时长 (h)</span>
                </Checkbox>
                <InputNumber
                  size="small"
                  style={{ width: '100%' }}
                  min={0}
                  max={72}
                  step={0.5}
                  disabled={!br.useHoursTarget}
                  value={br.targetHours}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v)) {
                      onUpdateBatteryField('targetHours', v);
                    }
                  }}
                />
              </div>
            </div>

            {reverse.status === 'ok' && reverse.minNominalKwh !== null ? (
              <div className="rounded-md surface-inset p-2.5 flex flex-col gap-2 text-caption mt-auto">
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col">
                    <span className="text-3">最小所需标称电量</span>
                    <span className="text-[18px] leading-tight font-semibold text-1 tabular-nums mt-0.5">
                      {reverse.minNominalKwh.toFixed(1)}{' '}
                      <span className="text-caption font-normal text-3">kWh</span>
                    </span>
                  </div>
                  <div className="flex flex-col border-l border-default pl-2.5">
                    <span className="text-3">推荐候选标准包</span>
                    {reverse.recommendedPackKwh !== null ? (
                      <span className="text-[18px] leading-tight font-semibold text-success-text tabular-nums mt-0.5">
                        {reverse.recommendedPackKwh}{' '}
                        <span className="text-caption font-normal text-3">kWh</span>
                      </span>
                    ) : (
                      <span className="text-body font-medium text-danger-text mt-1">
                        候选档位不足
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1 pt-1.5 border-t border-default/60 text-3 tabular-nums">
                  <span>
                    可用需求 {reverse.minUsableKwh?.toFixed(1)} kWh（主导：
                    {reverse.bindingConstraint === 'range'
                      ? '续航里程'
                      : reverse.bindingConstraint === 'hours'
                        ? '作业时长'
                        : '双目标等价'}
                    ）
                  </span>
                  {reverse.recommendedPackKwh !== null && (
                    <span className="text-success-text">
                      余量{' '}
                      {reverse.rangeMarginKm !== null
                        ? `+${reverse.rangeMarginKm.toFixed(1)} km`
                        : ''}
                      {reverse.rangeMarginKm !== null && reverse.hoursMarginH !== null
                        ? ' / '
                        : ''}
                      {reverse.hoursMarginH !== null
                        ? `+${reverse.hoursMarginH.toFixed(1)} h`
                        : ''}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <Alert
                type={reverse.status === 'no_target' ? 'info' : 'warning'}
                showIcon
                message={REVERSE_STATUS_TEXT[reverse.status]}
              />
            )}
          </div>
        </div>
      </div>

      {/* Step 2 动线标题 */}
      <div className="flex items-center justify-between gap-2 px-0.5 pt-1">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-brand-weak text-brand text-caption font-semibold inline-flex items-center justify-center tabular-nums">
            2
          </span>
          <span className="text-body font-medium text-1">候选电池包对照与经济达标判定</span>
        </div>
        <span className="text-caption text-3 hidden sm:inline">
          点击任意候选电量切换上方 KPI 与下方拆解检视
        </span>
      </div>

      {/* 候选电池包管理 & 活体资产电量一键带入条 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-caption">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-2 font-medium mr-0.5">候选电池包</span>
          {candidates.map((pack) => {
            const isSelected = Math.abs(pack - br.selectedPackKwh) < 1e-6;
            const isRec =
              reverse.recommendedPackKwh !== null &&
              Math.abs(pack - reverse.recommendedPackKwh) < 1e-6;
            return (
              <div
                key={pack}
                role="button"
                tabIndex={0}
                onClick={() => onUpdateBatteryField('selectedPackKwh', pack)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onUpdateBatteryField('selectedPackKwh', pack);
                  }
                }}
                className={`vp-pressable inline-flex items-center gap-1 px-2 py-0.5 rounded-md border cursor-pointer tabular-nums select-none ${
                  isSelected
                    ? 'bg-brand-weak text-brand border-brand font-medium'
                    : 'surface-inset text-2 border-default hover:text-1'
                }`}
              >
                {isRec && (
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--success)]"
                    title="反向推荐经济标准包"
                  />
                )}
                <span>{pack} kWh</span>
                {candidates.length > 1 && (
                  <button
                    type="button"
                    aria-label={`移除 ${pack} kWh`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveCandidatePack(pack);
                    }}
                    className="ml-0.5 text-3 hover:text-1 inline-flex items-center"
                  >
                    <CloseOutlined className="text-[11px]" />
                  </button>
                )}
              </div>
            );
          })}

          <span className="h-3.5 w-px bg-[var(--border-default)] mx-0.5" />

          <InputNumber
            size="small"
            min={1}
            max={2000}
            step={5}
            placeholder="新增 kWh"
            value={newPackInput}
            style={{ width: 88 }}
            onChange={(v) => setNewPackInput(typeof v === 'number' ? v : null)}
            onPressEnter={handleAddCandidatePackClick}
          />
          <Button
            size="small"
            icon={<PlusOutlined />}
            disabled={newPackInput === null || candidates.length >= 6}
            onClick={handleAddCandidatePackClick}
          >
            添加
          </Button>
        </div>

        {benchmarks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-3">资产电量带入：</span>
            {benchmarks.map((v) => {
              const hasCap = typeof v.batteryCapacityKwh === 'number' && v.batteryCapacityKwh > 0;
              return (
                <Tooltip
                  key={v.id}
                  title={
                    hasCap
                      ? `将「${v.displayName}」实测电量 ${v.batteryCapacityKwh} kWh 加入候选对比（不覆写基准电量）`
                      : `资产「${v.displayName}」未包含受控属性「电量」`
                  }
                >
                  <Button
                    size="small"
                    icon={<ThunderboltOutlined />}
                    disabled={!hasCap}
                    onClick={() => {
                      if (hasCap && v.batteryCapacityKwh !== undefined) {
                        onAddCandidatePack(v.batteryCapacityKwh, true);
                        message.success(
                          `已将「${v.displayName}」电量 ${v.batteryCapacityKwh} kWh 加入候选对比档位`,
                        );
                      }
                    }}
                  >
                    {v.displayName}
                    {hasCap ? ` (${v.batteryCapacityKwh} kWh)` : ' (无电量)'}
                  </Button>
                </Tooltip>
              );
            })}
          </div>
        )}
      </div>

      {/* 下区可视化 ②：多电池 × 多工况续航对照矩阵 */}
      <div className="rounded-lg border border-default surface-container p-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-body font-medium text-1">多电池 × 多工况续航对照矩阵</span>
            <span className="text-caption text-3">主值：里程 km · 次值：作业时长 h</span>
          </div>
          <span className="text-caption text-3">
            {loadView.compareDualEnvelope ? '已展开空载/满载双包络子行' : '按当前载重态计算'}
          </span>
        </div>
        <DataTable<MatrixRow>
          rowKey="rowKey"
          size="small"
          columns={matrixColumns}
          dataSource={matrixRows}
          pagination={false}
        />
      </div>

      {/* Step 3 动线标题（支持收折，减少首屏压迫） */}
      <div className="flex items-center justify-between gap-2 px-0.5 pt-1">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-brand-weak text-brand text-caption font-semibold inline-flex items-center justify-center tabular-nums">
            3
          </span>
          <span className="text-body font-medium text-1">深度能耗拆解与电量–续航曲线</span>
        </div>
        <Button
          size="small"
          type="text"
          onClick={() => setShowStep3Charts((v) => !v)}
        >
          <span className="inline-flex items-center gap-1 text-caption text-3">
            <span>{showStep3Charts ? '收起深度图表' : '展开深度图表'}</span>
            {showStep3Charts ? (
              <DownOutlined className="text-[11px]" />
            ) : (
              <RightOutlined className="text-[11px]" />
            )}
          </span>
        </Button>
      </div>

      {showStep3Charts && (
        <div className="grid grid-cols-1 2xl:grid-cols-12 gap-2.5">
          <div className="2xl:col-span-5 flex flex-col">
            <EnergyBreakdownChart
              forward={forward}
              scenarioName={activeScenario.name}
              packKwh={br.selectedPackKwh}
              isDarkMode={isDarkMode}
            />
          </div>
          <div className="2xl:col-span-7 flex flex-col">
            <BatteryRangeCurveChart
              curve={curve}
              emptyCurve={emptyCurve}
              fullCurve={fullCurve}
              showDualEnvelope={loadView.compareDualEnvelope}
              candidatePacksKwh={candidates}
              selectedPackKwh={br.selectedPackKwh}
              reverse={reverse}
              targetRangeKm={br.targetRangeKm}
              targetHours={br.targetHours}
              useRangeTarget={br.useRangeTarget}
              useHoursTarget={br.useHoursTarget}
              scenarioName={activeScenario.name}
              isDarkMode={isDarkMode}
            />
          </div>
        </div>
      )}

      <AccessoryDetailModal
        open={showAccessoryModal}
        devices={br.lvDevices}
        onCancel={() => setShowAccessoryModal(false)}
        onConfirm={(nextDevices, switchToDetail) => {
          onReplaceLvDevices(nextDevices, switchToDetail);
          setShowAccessoryModal(false);
          message.success(`已更新低压明细底表（${nextDevices.length} 项）并切至明细模式`);
        }}
      />
    </div>
  );
};

export default BatteryRangeView;
