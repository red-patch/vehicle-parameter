// ============================================================================
// VPW Phase 2「结构工艺」视图 ②：材质 × 工艺 × 开模 ROI 决策器
// - 不含税全生命周期单件成本测算 + 含税报价一键去税（默认 13%）
// - 交付周期 & 成熟度双约束预警 + 77GHz 毫米波透波硬过滤
// - 跨批量盈亏平衡曲线（纯 CSS 变量 SVG）
// - 写回「整车 BOM」What-if 降本沙盘（严格执行 unit vs package_master/member 守卫）
// ============================================================================

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  InputNumber,
  Modal,
  Radio,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  Tooltip,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CheckCircleOutlined,
  EditOutlined,
  SendOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import DataTable from '../common/DataTable';
import { NUMERIC_COLUMN, compactPagination } from '../common/tablePresets';
import type { ProcessGuideTransferPayload } from '../../types/moduleBridge';
import { useBomStore } from '../BomCostLab/useBomStore';
import {
  buildBomWhatIfWritebackAction,
  evaluateProcessRoi,
  PART_ROLE_LABELS,
  stripTaxToUntaxed,
} from './engine/processRoiEngine';
import type {
  DesignMaturity,
  PartRole,
  ProcessCostOverride,
  ProcessId,
  ProcessRoiEvaluationItem,
} from './types';

interface ProcessRoiViewProps {
  initialPartRole: PartRole;
  bomContext: ProcessGuideTransferPayload | null;
  onClearBomContext: () => void;
  onJumpToBomSandbox?: () => void;
}

const fmtYuan = (n: number): string =>
  `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CURVE_STROKE_VARS = [
  'var(--brand)',
  'var(--success)',
  'var(--warning)',
  'var(--danger)',
  'var(--text-2)',
];

const ProcessRoiView: React.FC<ProcessRoiViewProps> = ({
  initialPartRole,
  bomContext,
  onClearBomContext,
  onJumpToBomSandbox,
}) => {
  const [partRole, setPartRole] = useState<PartRole>(initialPartRole);
  const [vehicleCount, setVehicleCount] = useState<number>(100);
  const [qtyPerVehicle, setQtyPerVehicle] = useState<number>(
    bomContext?.qtyPerVehicle && bomContext.qtyPerVehicle >= 1 ? bomContext.qtyPerVehicle : 1,
  );
  const [batchSize, setBatchSize] = useState<number | null>(null);
  const [complexityFactor, setComplexityFactor] = useState<number>(1);
  const [deliveryWindowDays, setDeliveryWindowDays] = useState<number>(25);
  const [designMaturity, setDesignMaturity] = useState<DesignMaturity>('frozen_proto');
  const [radarTransparent, setRadarTransparent] = useState<boolean>(initialPartRole === 'radome');
  const [outdoorUv, setOutdoorUv] = useState<boolean>(true);
  const [ip67Required, setIp67Required] = useState<boolean>(initialPartRole === 'waterproof_box');
  const [overrides, setOverrides] = useState<Partial<Record<ProcessId, ProcessCostOverride>>>({});

  // 自定义工艺参数微调弹窗
  const [editingProcess, setEditingProcess] = useState<ProcessRoiEvaluationItem | null>(null);
  const [draftOverride, setDraftOverride] = useState<ProcessCostOverride>({});
  const [taxedHelperInput, setTaxedHelperInput] = useState<number | null>(null);

  // 回写 BOM What-if 弹窗状态
  const [writebackItem, setWritebackItem] = useState<ProcessRoiEvaluationItem | null>(null);
  const [standaloneTargetLineId, setStandaloneTargetLineId] = useState<string>('');
  const [manualBenchmarkUntaxed, setManualBenchmarkUntaxed] = useState<number | null>(null);
  const [benchmarkTaxedHelper, setBenchmarkTaxedHelper] = useState<number | null>(null);
  const [applyBeforeProfit, setApplyBeforeProfit] = useState<boolean>(true);

  const bomProjects = useBomStore((s) => s.projects);
  const activeBomProjectId = useBomStore((s) => s.activeProjectId);
  const createScenario = useBomStore((s) => s.createScenario);
  const addWhatIfAction = useBomStore((s) => s.addWhatIfAction);
  const setActiveProject = useBomStore((s) => s.setActiveProject);

  // 响应外部场景按钮切换 partRole（使用 state 跟踪前值，符合 React 19 规则）
  const [prevInitialRole, setPrevInitialRole] = useState<PartRole>(initialPartRole);
  if (prevInitialRole !== initialPartRole) {
    setPrevInitialRole(initialPartRole);
    setPartRole(initialPartRole);
    setRadarTransparent(initialPartRole === 'radome');
    setIp67Required(initialPartRole === 'waterproof_box');
  }

  // 响应外部 BOM 跳转上下文切换 qtyPerVehicle / partRole
  const [prevBomContext, setPrevBomContext] = useState<ProcessGuideTransferPayload | null>(bomContext);
  if (prevBomContext !== bomContext) {
    setPrevBomContext(bomContext);
    if (bomContext) {
      if (bomContext.qtyPerVehicle && bomContext.qtyPerVehicle >= 1) {
        setQtyPerVehicle(bomContext.qtyPerVehicle);
      }
      if (bomContext.partRole) {
        setPartRole(bomContext.partRole);
        setRadarTransparent(bomContext.partRole === 'radome');
        setIp67Required(bomContext.partRole === 'waterproof_box');
      }
    }
  }

  const roiResult = useMemo(
    () =>
      evaluateProcessRoi({
        partRole,
        vehicleCount,
        qtyPerVehicle,
        batchSize: batchSize ?? undefined,
        complexityFactor,
        deliveryWindowDays,
        designMaturity,
        radarTransparent,
        outdoorUv,
        ip67Required,
        overrides,
      }),
    [
      partRole,
      vehicleCount,
      qtyPerVehicle,
      batchSize,
      complexityFactor,
      deliveryWindowDays,
      designMaturity,
      radarTransparent,
      outdoorUv,
      ip67Required,
      overrides,
    ],
  );

  // 查找当前关联的 BOM 项目与行（校验 sourceProjectId / sourceItemId 存在性）
  const targetBomProject = useMemo(() => {
    if (bomContext?.sourceProjectId) {
      const found = bomProjects.find((p) => p.id === bomContext.sourceProjectId);
      if (found) return found;
    }
    return bomProjects.find((p) => p.id === activeBomProjectId) ?? bomProjects[0];
  }, [bomProjects, activeBomProjectId, bomContext]);

  const targetBomRound = useMemo(() => {
    if (!targetBomProject) return undefined;
    return (
      targetBomProject.rounds.find((r) => r.id === targetBomProject.activeRoundId) ??
      targetBomProject.rounds[0]
    );
  }, [targetBomProject]);

  const matchedSourceLine = useMemo(() => {
    if (!bomContext?.sourceItemId || !targetBomRound) return undefined;
    return targetBomRound.items.find((i) => i.id === bomContext.sourceItemId);
  }, [bomContext, targetBomRound]);

  const unitCandidateLines = useMemo(
    () =>
      (targetBomRound?.items ?? []).filter(
        (i) => i.pricingMode === 'unit' && i.status !== 'cancelled',
      ),
    [targetBomRound],
  );

  const openEditOverrideModal = (item: ProcessRoiEvaluationItem) => {
    const existing = overrides[item.preset.id] ?? {};
    setEditingProcess(item);
    setDraftOverride({
      partCost: existing.partCost ?? item.preset.defaultPartCost,
      postCost: existing.postCost ?? item.preset.defaultPostCost,
      setupCost: existing.setupCost ?? item.preset.defaultSetupCost,
      moldCost: existing.moldCost ?? item.preset.defaultMoldCost,
      moldLifeShots: existing.moldLifeShots ?? item.preset.defaultMoldLifeShots,
      fixtureCost: existing.fixtureCost ?? item.preset.defaultFixtureCost,
      modCost: existing.modCost ?? item.preset.defaultModCost,
    });
    setTaxedHelperInput(null);
  };

  const openWritebackModal = (item: ProcessRoiEvaluationItem) => {
    setWritebackItem(item);
    setStandaloneTargetLineId('');
    setBenchmarkTaxedHelper(null);
    setApplyBeforeProfit(true);
    if (bomContext) {
      // 若来源行有不含税报价，预填；若为 null（待核价），尝试预填目标价，否则留空要求手工输入
      if (
        bomContext.benchmarkQuotedPriceUntaxed !== null &&
        bomContext.benchmarkQuotedPriceUntaxed !== undefined
      ) {
        setManualBenchmarkUntaxed(bomContext.benchmarkQuotedPriceUntaxed);
      } else if (
        bomContext.benchmarkTargetPriceUntaxed !== null &&
        bomContext.benchmarkTargetPriceUntaxed !== undefined
      ) {
        setManualBenchmarkUntaxed(bomContext.benchmarkTargetPriceUntaxed);
      } else {
        setManualBenchmarkUntaxed(null);
      }
    } else {
      setManualBenchmarkUntaxed(null);
    }
  };

  const effectivePricingMode: 'unit' | 'package_master' | 'package_member' | 'standalone' =
    matchedSourceLine
      ? matchedSourceLine.pricingMode
      : standaloneTargetLineId
        ? 'unit'
        : 'standalone';

  const effectiveTargetLineId =
    matchedSourceLine?.pricingMode === 'unit'
      ? matchedSourceLine.id
      : standaloneTargetLineId || undefined;

  const needsBenchmarkInput = effectivePricingMode !== 'unit';
  const benchmarkValid =
    !needsBenchmarkInput ||
    (manualBenchmarkUntaxed !== null &&
      Number.isFinite(manualBenchmarkUntaxed) &&
      manualBenchmarkUntaxed >= 0);

  const handleConfirmWriteback = () => {
    if (!writebackItem || !targetBomProject || !targetBomRound) {
      message.error('当前未找到可用的整车 BOM 项目，无法回写。');
      return;
    }
    const partLabel =
      matchedSourceLine?.name ??
      bomContext?.partName ??
      PART_ROLE_LABELS[partRole];

    const res = buildBomWhatIfWritebackAction({
      pricingMode: effectivePricingMode,
      targetLineId: effectiveTargetLineId,
      partName: partLabel,
      subsystem: matchedSourceLine?.subsystem ?? bomContext?.subsystem,
      processName: writebackItem.preset.name,
      newUnitCostUntaxed: writebackItem.breakdown.unitTotalCostUntaxed,
      qtyPerVehicle,
      benchmarkUnitPriceUntaxed: manualBenchmarkUntaxed,
      applyBeforeProfit,
    });

    if (!res.ok || !res.action) {
      message.error(res.error ?? '回写校验失败');
      return;
    }

    if (targetBomProject.id !== activeBomProjectId) {
      setActiveProject(targetBomProject.id);
    }

    let scenarioId = targetBomProject.activeScenarioId;
    if (!scenarioId || !targetBomProject.scenarios.some((s) => s.id === scenarioId)) {
      scenarioId = createScenario('结构工艺开模降本方案', targetBomRound.id);
    }
    addWhatIfAction(scenarioId, res.action);
    setWritebackItem(null);
    message.success(
      res.modeUsed === 'override_item'
        ? `已将「${writebackItem.preset.name}」不含税单件成本写入 BOM 降本沙盘（单价覆盖）`
        : `已将「${writebackItem.preset.name}」整车差额写入 BOM 降本沙盘（delta_total）`,
    );
    onJumpToBomSandbox?.();
  };

  const columns: ColumnsType<ProcessRoiEvaluationItem> = [
    {
      title: '工艺方案',
      key: 'process',
      width: 220,
      render: (_, r) => {
        const isRec = r.preset.id === roiResult.recommendedProcessId && !r.demoted;
        return (
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-medium text-1">{r.preset.name}</span>
              {isRec && (
                <Tag color="blue" icon={<CheckCircleOutlined />} className="m-0">
                  综合推荐
                </Tag>
              )}
              {r.demoted && (
                <Tag color="error" icon={<WarningOutlined />} className="m-0">
                  约束预警
                </Tag>
              )}
            </div>
            <div className="text-caption text-3">{r.preset.sweetSpotDesc}</div>
          </div>
        );
      },
    },
    {
      title: '交付周期',
      key: 'lead',
      width: 96,
      render: (_, r) => (
        <span
          className={`font-mono tabular-nums text-aux ${
            r.exceedsDeliveryWindow ? 'text-danger-text font-semibold' : 'text-2'
          }`}
        >
          {r.preset.leadTimeDays[0]}–{r.preset.leadTimeDays[1]} 天
        </span>
      ),
    },
    {
      title: '不含税单件总成本',
      key: 'unitTotal',
      width: 145,
      ...NUMERIC_COLUMN,
      render: (_, r) => (
        <div className="font-mono tabular-nums">
          <div className="font-semibold text-1">{fmtYuan(r.breakdown.unitTotalCostUntaxed)}</div>
          <div className="text-caption text-3">
            模具摊销 {fmtYuan(r.breakdown.moldPerUnit)}
            {r.breakdown.moldSetsCount > 1 ? ` (${r.breakdown.moldSetsCount}套)` : ''}
          </div>
        </div>
      ),
    },
    {
      title: '全周期总投入(不含税)',
      key: 'totalCost',
      width: 145,
      ...NUMERIC_COLUMN,
      render: (_, r) => (
        <span className="font-mono tabular-nums text-2">
          {fmtYuan(r.breakdown.lifecycleTotalCostUntaxed)}
        </span>
      ),
    },
    {
      title: '适配材料',
      key: 'materials',
      width: 210,
      render: (_, r) => (
        <div className="flex flex-wrap gap-1">
          {r.recommendedMaterials.slice(0, 3).map((m) => (
            <Tag key={m.id} className="m-0">
              {m.name.split('（')[0]}
            </Tag>
          ))}
        </div>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 158,
      fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          <Tooltip title="微调单价、模具费或模寿">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              onClick={() => openEditOverrideModal(r)}
            >
              调参
            </Button>
          </Tooltip>
          <Button
            type="link"
            size="small"
            icon={<SendOutlined />}
            onClick={() => openWritebackModal(r)}
          >
            回写 BOM
          </Button>
        </Space>
      ),
    },
  ];

  // 渲染跨批量盈亏平衡曲线（取前 4 个工艺，纯 CSS 变量 SVG）
  const curveSeries = roiResult.items.slice(0, 4);
  const maxCurveCost = useMemo(() => {
    let maxVal = 100;
    for (const pt of roiResult.volumeCurve) {
      for (const s of curveSeries) {
        const v = pt.costs[s.preset.id];
        if (v !== undefined && Number.isFinite(v)) {
          maxVal = Math.max(maxVal, v);
        }
      }
    }
    return Math.min(maxVal, 4500);
  }, [roiResult.volumeCurve, curveSeries]);

  return (
    <div className="h-full min-h-0 flex flex-col gap-3 overflow-y-auto pr-0.5">
      {/* 来自 BOM 跳转的上下文横幅 */}
      {bomContext && (
        <Alert
          type="info"
          showIcon
          closable
          onClose={onClearBomContext}
          title={`当前评估来源：${bomContext.sourceLabel}`}
          description={
            matchedSourceLine
              ? `已关联 BOM 行「${matchedSourceLine.name}」（单车 ${qtyPerVehicle} 件，计价模式：${
                  matchedSourceLine.pricingMode === 'unit'
                    ? '独立单价 · 支持直接覆盖单价'
                    : '打包组行 · 回写将自动走整车差额 delta_total 保护包价'
                }）。`
              : '未在当前 BOM 轮次中找到原行，回写时可手动选择独立单价行或按整车差额写入。'
          }
        />
      )}

      {/* 顶部参数输入面板 */}
      <div className="rounded-lg border border-default surface-container p-3.5 space-y-3 shrink-0">
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-x-4 gap-y-3">
          <div className="min-w-0 space-y-1">
            <div className="text-caption font-medium text-2 truncate">零件角色模板</div>
            <Select
              className="w-full"
              size="small"
              value={partRole}
              onChange={(v) => {
                setPartRole(v);
                if (v === 'radome') setRadarTransparent(true);
                if (v === 'waterproof_box') setIp67Required(true);
              }}
              options={(Object.keys(PART_ROLE_LABELS) as PartRole[]).map((k) => ({
                value: k,
                label: PART_ROLE_LABELS[k],
              }))}
            />
          </div>

          <div className="min-w-0 space-y-1">
            <div className="text-caption font-medium text-2 truncate">
              规划整车台数 × 单车件数（总需求 N = {roiResult.totalPartVolume} 件）
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
              <InputNumber
                size="small"
                min={1}
                max={100000}
                value={vehicleCount}
                onChange={(v) => setVehicleCount(Math.max(1, Number(v ?? 1)))}
                suffix="台"
                className="!w-full"
              />
              <span className="text-3 text-caption select-none">×</span>
              <InputNumber
                size="small"
                min={1}
                max={100}
                value={qtyPerVehicle}
                onChange={(v) => setQtyPerVehicle(Math.max(1, Number(v ?? 1)))}
                suffix="件/车"
                className="!w-full"
              />
            </div>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="text-caption font-medium text-2 truncate">交付窗口（天） / 复杂系数</div>
            <div className="grid grid-cols-2 items-center gap-1.5">
              <InputNumber
                size="small"
                min={1}
                max={180}
                value={deliveryWindowDays}
                onChange={(v) => setDeliveryWindowDays(Math.max(1, Number(v ?? 15)))}
                suffix="天"
                className="!w-full"
              />
              <InputNumber
                size="small"
                min={1}
                max={3}
                step={0.1}
                value={complexityFactor}
                onChange={(v) => setComplexityFactor(Math.max(1, Number(v ?? 1)))}
                prefix="k="
                className="!w-full"
              />
            </div>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="text-caption font-medium text-2 truncate">设计成熟度（硬模门禁）</div>
            <Segmented
              size="small"
              block
              value={designMaturity}
              onChange={(v) => setDesignMaturity(v as DesignMaturity)}
              options={[
                { label: '概念样车', value: 'concept' },
                { label: '试制冻结', value: 'frozen_proto' },
                { label: '量产冻结', value: 'mp_frozen' },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-default">
          <Space wrap size={16}>
            <span className="inline-flex items-center gap-1.5 text-aux text-2">
              <Switch
                size="small"
                checked={radarTransparent || partRole === 'radome'}
                disabled={partRole === 'radome'}
                onChange={setRadarTransparent}
              />
              <span>77GHz 毫米波透波硬约束</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-aux text-2">
              <Switch size="small" checked={outdoorUv} onChange={setOutdoorUv} />
              <span>户外抗 UV 耐候</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-aux text-2">
              <Switch size="small" checked={ip67Required} onChange={setIp67Required} />
              <span>IP67 密封防水</span>
            </span>
          </Space>

          <div className="flex items-center gap-2 text-caption text-3">
            <span>单批投产量（留空=整批 {roiResult.totalPartVolume}）：</span>
            <InputNumber
              size="small"
              min={1}
              value={batchSize}
              onChange={(v) => setBatchSize(v && v >= 1 ? Number(v) : null)}
              placeholder={`${roiResult.totalPartVolume}`}
              className="w-[96px]"
            />
          </div>
        </div>
      </div>

      {/* 77GHz 透波设计硬约束提示卡 */}
      {roiResult.radarGuidance && (
        <Alert
          type="warning"
          showIcon
          title="已启用 77GHz 毫米波雷达罩透波硬过滤（自动剔除 PA66+GF30、碳纤维与全部金属）"
          description={
            <ul className="m-0 pl-4 space-y-0.5 text-caption">
              {roiResult.radarGuidance.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          }
        />
      )}

      {/* 工艺全生命周期 ROI 对比表 */}
      <div className="rounded-lg border border-default surface-container p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-aux font-semibold text-1">
            工艺全生命周期单件成本对比（默认不含税口径 · 总需求 {roiResult.totalPartVolume} 件）
          </span>
          <span className="text-caption text-3">
            公式：c_part + c_post + C_setup·⌈N/N_batch⌉/N + C_mold_amort(N)/N + (C_fixture+C_mod)/N
          </span>
        </div>

        <DataTable<ProcessRoiEvaluationItem>
          dataSource={roiResult.items}
          columns={columns}
          rowKey={(r) => r.preset.id}
          scrollX={980}
          pagination={compactPagination()}
          expandable={{
            expandedRowRender: (record) => (
              <div className="space-y-2 py-1 text-caption text-2">
                <div className="flex flex-wrap gap-4 font-mono tabular-nums">
                  <span>加工费：{fmtYuan(record.breakdown.partCost)}</span>
                  <span>后处理：{fmtYuan(record.breakdown.postCost)}</span>
                  <span>换线分摊：{fmtYuan(record.breakdown.setupPerUnit)}</span>
                  <span>
                    模具总投入：{fmtYuan(record.breakdown.moldTotalAmortized)}（{record.breakdown.moldSetsCount} 套，单件 {fmtYuan(record.breakdown.moldPerUnit)}）
                  </span>
                  <span>检具+改模分摊：{fmtYuan(record.breakdown.fixtureAndModPerUnit)}</span>
                </div>
                <div className="text-3">{record.preset.summary}</div>
                {record.excludedMaterialsNote && (
                  <div className="text-warning-text">{record.excludedMaterialsNote}</div>
                )}
                {record.warnings.map((w, idx) => (
                  <div key={idx} className="text-danger-text">
                    • {w}
                  </div>
                ))}
              </div>
            ),
          }}
        />
      </div>

      {/* 跨批量盈亏平衡曲线（对数横轴，纯 CSS 变量 SVG） */}
      {curveSeries.length > 0 && (
        <div className="rounded-lg border border-default surface-container p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-aux font-semibold text-1">
              跨批量单件成本盈亏平衡曲线（5 → 5,000 件 · 不含税）
            </span>
            <div className="flex flex-wrap items-center gap-3 text-caption text-2">
              {curveSeries.map((s, idx) => (
                <span key={s.preset.id} className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-3 h-0.5 rounded-full"
                    style={{ backgroundColor: CURVE_STROKE_VARS[idx % CURVE_STROKE_VARS.length] }}
                  />
                  <span>{s.preset.name.split('（')[0]}</span>
                </span>
              ))}
            </div>
          </div>

          <svg viewBox="0 0 680 190" className="w-full h-auto" role="img" aria-label="工艺跨批量单件成本曲线">
            {/* 网格线 */}
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = 18 + ratio * 136;
              const val = Math.round(maxCurveCost * (1 - ratio));
              return (
                <g key={ratio}>
                  <line x1="56" y1={y} x2="656" y2={y} stroke="var(--border-default)" strokeDasharray="3 3" />
                  <text x="50" y={y + 4} textAnchor="end" className="fill-[var(--text-3)] text-[11px] font-mono">
                    ¥{val}
                  </text>
                </g>
              );
            })}

            {/* 当前总需求 N 参考竖线 */}
            {(() => {
              const logMin = Math.log10(5);
              const logMax = Math.log10(5000);
              const clampedN = Math.max(5, Math.min(5000, roiResult.totalPartVolume));
              const x = 56 + ((Math.log10(clampedN) - logMin) / (logMax - logMin)) * 600;
              return (
                <g>
                  <line x1={x} y1="14" x2={x} y2="154" stroke="var(--brand)" strokeDasharray="4 3" strokeWidth="1.5" />
                  <text x={x} y="12" textAnchor="middle" className="fill-[var(--brand)] text-[11px] font-semibold">
                    当前 N={roiResult.totalPartVolume}
                  </text>
                </g>
              );
            })()}

            {/* 工艺折线 */}
            {curveSeries.map((series, idx) => {
              const logMin = Math.log10(5);
              const logMax = Math.log10(5000);
              const points = roiResult.volumeCurve
                .filter((pt) => pt.volume >= 5 && pt.volume <= 5000)
                .map((pt) => {
                  const x = 56 + ((Math.log10(pt.volume) - logMin) / (logMax - logMin)) * 600;
                  const cost = Math.min(maxCurveCost, pt.costs[series.preset.id] ?? maxCurveCost);
                  const y = 18 + (1 - cost / maxCurveCost) * 136;
                  return `${x.toFixed(1)},${y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <polyline
                  key={series.preset.id}
                  fill="none"
                  stroke={CURVE_STROKE_VARS[idx % CURVE_STROKE_VARS.length]}
                  strokeWidth="2.2"
                  points={points}
                />
              );
            })}

            {/* X 轴刻度 */}
            {[5, 20, 50, 100, 500, 1000, 5000].map((v) => {
              const x = 56 + ((Math.log10(v) - Math.log10(5)) / (Math.log10(5000) - Math.log10(5))) * 600;
              return (
                <text key={v} x={x} y="174" textAnchor="middle" className="fill-[var(--text-3)] text-[11px] font-mono">
                  {v}
                </text>
              );
            })}
          </svg>
        </div>
      )}

      {/* 调参弹窗（含含税一键去税辅助） */}
      <Modal
        title={editingProcess ? `参数微调 · ${editingProcess.preset.name}（不含税口径）` : '参数微调'}
        open={Boolean(editingProcess)}
        onCancel={() => setEditingProcess(null)}
        onOk={() => {
          if (!editingProcess) return;
          if ((draftOverride.moldCost ?? 0) > 0 && (!draftOverride.moldLifeShots || draftOverride.moldLifeShots < 1)) {
            message.error('模具费大于 0 时，模具寿命 L_mold 必须 ≥ 1。');
            return;
          }
          setOverrides((prev) => ({
            ...prev,
            [editingProcess.preset.id]: { ...draftOverride },
          }));
          setEditingProcess(null);
          message.success('已应用自定义不含税参数');
        }}
        destroyOnHidden
      >
        <div className="space-y-3 pt-2">
          <div className="rounded-md border border-default surface-inset p-2.5 flex items-center justify-between gap-2">
            <span className="text-caption text-2">含税报价一键去税（÷1.13）填入单件加工费：</span>
            <Space size={6}>
              <InputNumber
                size="small"
                min={0}
                value={taxedHelperInput}
                onChange={(v) => setTaxedHelperInput(v !== null ? Number(v) : null)}
                placeholder="含税单价"
                className="w-[100px]"
              />
              <Button
                size="small"
                disabled={taxedHelperInput === null}
                onClick={() => {
                  if (taxedHelperInput === null) return;
                  setDraftOverride((p) => ({
                    ...p,
                    partCost: stripTaxToUntaxed(taxedHelperInput, 0.13),
                  }));
                }}
              >
                去税填入
              </Button>
            </Space>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-caption text-2 mb-1">单件加工费 c_part (元)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.partCost}
                onChange={(v) => setDraftOverride((p) => ({ ...p, partCost: Number(v ?? 0) }))}
              />
            </div>
            <div>
              <div className="text-caption text-2 mb-1">后处理费 c_post (元)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.postCost}
                onChange={(v) => setDraftOverride((p) => ({ ...p, postCost: Number(v ?? 0) }))}
              />
            </div>
            <div>
              <div className="text-caption text-2 mb-1">基准模具费 C_mold (元)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.moldCost}
                onChange={(v) => setDraftOverride((p) => ({ ...p, moldCost: Number(v ?? 0) }))}
              />
            </div>
            <div>
              <div className="text-caption text-2 mb-1">模具额定寿命 L_mold (件)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.moldLifeShots}
                onChange={(v) => setDraftOverride((p) => ({ ...p, moldLifeShots: Number(v ?? 0) }))}
              />
            </div>
            <div>
              <div className="text-caption text-2 mb-1">单批换线/装夹 C_setup (元)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.setupCost}
                onChange={(v) => setDraftOverride((p) => ({ ...p, setupCost: Number(v ?? 0) }))}
              />
            </div>
            <div>
              <div className="text-caption text-2 mb-1">检具费 C_fixture (元)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.fixtureCost}
                onChange={(v) => setDraftOverride((p) => ({ ...p, fixtureCost: Number(v ?? 0) }))}
              />
            </div>
            <div>
              <div className="text-caption text-2 mb-1">改模预备费 C_mod (元)</div>
              <InputNumber
                min={0}
                className="w-full"
                value={draftOverride.modCost}
                onChange={(v) => setDraftOverride((p) => ({ ...p, modCost: Number(v ?? 0) }))}
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* 回写整车 BOM What-if 弹窗（强制执行 §3.5.3 打包组保护） */}
      <Modal
        title="写回「整车 BOM」降本沙盘"
        open={Boolean(writebackItem)}
        onCancel={() => setWritebackItem(null)}
        onOk={handleConfirmWriteback}
        okText="写入降本沙盘"
        okButtonProps={{ disabled: !benchmarkValid }}
        destroyOnHidden
      >
        {writebackItem && (
          <div className="space-y-3 pt-1">
            <div className="rounded-md border border-default surface-inset p-3 text-aux text-2 space-y-1">
              <div>
                目标 BOM 项目：<span className="font-medium text-1">{targetBomProject?.name ?? '未找到'}</span>
              </div>
              <div>
                所选工艺：<span className="font-medium text-1">{writebackItem.preset.name}</span>
              </div>
              <div className="font-mono tabular-nums">
                测算不含税单件总成本：<span className="font-semibold text-brand">{fmtYuan(writebackItem.breakdown.unitTotalCostUntaxed)}</span>（单车 {qtyPerVehicle} 件）
              </div>
            </div>

            {matchedSourceLine ? (
              matchedSourceLine.pricingMode === 'unit' ? (
                <Alert
                  type="success"
                  showIcon
                  title={`直接覆盖独立单价行「${matchedSourceLine.name}」`}
                  description="将在 BOM 降本沙盘中生成一条 override_item 动作，覆盖该行不含税单价，不篡改原始报价台账。"
                />
              ) : (
                <Alert
                  type="warning"
                  showIcon
                  title={`「${matchedSourceLine.name}」属于打包组行，禁止直接覆盖包价`}
                  description="系统已自动切换为整车差额模式（delta_total），按 (新单件成本 - 单件估算基准价) × 单车件数 写回；如需独立改价，请先在 BOM 台账一键拆包。"
                />
              )
            ) : (
              <div className="space-y-1.5">
                <div className="text-caption font-medium text-2">
                  选择要覆盖的 BOM 独立单价行（留空则按整车差额 delta_total 写回）：
                </div>
                <Select
                  allowClear
                  showSearch
                  className="w-full"
                  placeholder="留空 = 按整车差额 delta_total 写回"
                  value={standaloneTargetLineId || undefined}
                  onChange={(v) => setStandaloneTargetLineId(v ?? '')}
                  options={unitCandidateLines.map((l) => ({
                    value: l.id,
                    label: `[${l.subsystem}] ${l.name}`,
                  }))}
                />
              </div>
            )}

            {needsBenchmarkInput && (
              <div className="space-y-2 rounded-md border border-default p-3">
                <div className="text-caption font-medium text-1">
                  单件估算基准价（不含税，必填，绝不隐式当作 0）
                </div>
                <InputNumber
                  min={0}
                  step={50}
                  precision={2}
                  className="w-full"
                  value={manualBenchmarkUntaxed}
                  onChange={(v) => setManualBenchmarkUntaxed(v !== null ? Number(v) : null)}
                  placeholder="请输入当前该零件的不含税基准单价"
                />
                <div className="flex items-center justify-between gap-2 text-caption text-3">
                  <span>仅有含税基准价？一键去税(13%)：</span>
                  <Space size={4}>
                    <InputNumber
                      size="small"
                      min={0}
                      value={benchmarkTaxedHelper}
                      onChange={(v) => setBenchmarkTaxedHelper(v !== null ? Number(v) : null)}
                      placeholder="含税价"
                      className="w-[92px]"
                    />
                    <Button
                      size="small"
                      disabled={benchmarkTaxedHelper === null}
                      onClick={() => {
                        if (benchmarkTaxedHelper === null) return;
                        setManualBenchmarkUntaxed(stripTaxToUntaxed(benchmarkTaxedHelper, 0.13));
                      }}
                    >
                      去税
                    </Button>
                  </Space>
                </div>
                {manualBenchmarkUntaxed !== null && (
                  <div className="text-caption font-mono tabular-nums text-2">
                    预计单车不含税差额：
                    <span className="font-semibold text-1">
                      {fmtYuan(
                        (writebackItem.breakdown.unitTotalCostUntaxed - manualBenchmarkUntaxed) *
                          qtyPerVehicle,
                      )}
                    </span>
                  </div>
                )}
                <Radio.Group
                  size="small"
                  value={applyBeforeProfit}
                  onChange={(e) => setApplyBeforeProfit(Boolean(e.target.value))}
                  options={[
                    { label: '利润前生效（同步影响利润基数）', value: true },
                    { label: '利润后生效', value: false },
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default ProcessRoiView;
