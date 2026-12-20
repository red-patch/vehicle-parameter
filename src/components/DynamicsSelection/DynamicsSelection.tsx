import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Tooltip, message } from 'antd';
import { useShallow } from 'zustand/react/shallow';
import { useThemeStore } from '../../store/themeStore';
import { useVehicleStore } from '../../store/vehicleStore';
import type { SheetData } from '../../types';
import { useDynamicsParams } from './useDynamicsParams';
import { useDynamicsSnapshots } from './useDynamicsSnapshots';
import {
  applyOverridesToBenchmark,
  mergeImportedBenchmarks,
} from './engine/assetMapper';
import { buildDesignerTransferFromDynamics } from './engine/designerBridge';
import {
  exportDynamicsCsvReport,
  exportDynamicsHtmlReport,
  exportDynamicsMarkdownReport,
} from './engine/reportBuilder';
import {
  computeLongitudinalEnvelope,
  resolveLoadAlpha,
} from './engine/longitudinalModel';
import { computeBrakingAnalysis } from './engine/brakingModel';
import { solveInverseSizing } from './engine/inverseSolver';
import {
  SENSITIVITY_PRESETS,
  buildDefaultAxisRange,
  computeSensitivityGrid,
  getAxisValue,
} from './engine/sensitivityGrid';
import { runDynamicsHealthCheck } from './engine/dynamicsHealthCheck';
import TopBar from './TopBar';
import ParameterSidebar from './ParameterSidebar';
import KpiSummaryBar from './KpiSummaryBar';
import DynamicsGuideDrawer from './DynamicsGuideDrawer';
import DriveEnvelopeChart from './charts/DriveEnvelopeChart';
import BrakingAnalysisChart from './charts/BrakingAnalysisChart';
import FeasibleRegionChart from './charts/FeasibleRegionChart';
import InverseBenchmarkView from './views/InverseBenchmarkView';
import DemandMatrixView from './views/DemandMatrixView';
import ImportAssetBenchmarkModal from './modals/ImportAssetBenchmarkModal';
import SnapshotManagerModal from './modals/SnapshotManagerModal';
import BenchmarkOverrideModal from './modals/BenchmarkOverrideModal';
import type {
  BenchmarkParamKey,
  BenchmarkVehicle,
  DynamicsWorkspaceState,
  SensitivityAxisKey,
  SensitivityPresetId,
  VehiclePhysicsParams,
} from './types';

type ActiveViewKey = 'drive' | 'braking' | 'feasible' | 'inverse' | 'matrix';

export interface DynamicsSelectionProps {
  active?: boolean;
}

const DynamicsSelection: React.FC<DynamicsSelectionProps> = ({ active = true }) => {
  const { isDarkMode } = useThemeStore();
  const {
    pendingDynamicsTransfer,
    setPendingDynamicsTransfer,
    setPendingDesignerTransfer,
    latestDesignerSnapshot,
  } = useVehicleStore(
    useShallow((s) => ({
      pendingDynamicsTransfer: s.pendingDynamicsTransfer,
      setPendingDynamicsTransfer: s.setPendingDynamicsTransfer,
      setPendingDesignerTransfer: s.setPendingDesignerTransfer,
      latestDesignerSnapshot: s.latestDesignerSnapshot,
    })),
  );

  const {
    workspace,
    benchmarks,
    benchmarkOverrides,
    activeVehiclePresetId,
    activeRoadPresetId,
    rollingResistanceSource,
    canUndo,
    canRedo,
    updatePhysicsField,
    updateBrakingField,
    updateLoadView,
    updateSizingField,
    applyVehiclePreset,
    applyRoadPreset,
    applyInversePatch,
    applyPhysicsPartial,
    setBenchmarks,
    updateBenchmarkOverride,
    clearBenchmarkOverride,
    restoreSnapshotAtomic,
    undo,
    redo,
    resetAll,
  } = useDynamicsParams();

  const {
    snapshots,
    maxSnapshots,
    saveSnapshot,
    renameSnapshot,
    deleteSnapshot,
    cloneSnapshotForRestore,
  } = useDynamicsSnapshots();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeView, setActiveView] = useState<ActiveViewKey>('drive');
  const [showImportModal, setShowImportModal] = useState(false);
  const [showSnapshotModal, setShowSnapshotModal] = useState(false);
  const [overrideVehicleId, setOverrideVehicleId] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  // 消费来自「整车设计」的跨页传输信号
  useEffect(() => {
    if (!pendingDynamicsTransfer) return;
    applyPhysicsPartial(
      pendingDynamicsTransfer.physics,
      pendingDynamicsTransfer.targetMaxSpeedKmh,
    );
    const count = pendingDynamicsTransfer.importedFieldLabels?.length ?? 0;
    message.success(
      `已从「${pendingDynamicsTransfer.sourceLabel ?? '整车设计'}」导入 ${count} 项参数（含派生整备质量与迎风面积）`,
    );
    setPendingDynamicsTransfer(null);
  }, [pendingDynamicsTransfer, applyPhysicsPartial, setPendingDynamicsTransfer]);

  // 动态合成覆写层 + 当前基准假设的对标车型列表（支持 Undo/Redo 即时响应）
  const effectiveBenchmarks = useMemo(
    () =>
      benchmarks.map((v) =>
        applyOverridesToBenchmark(v, workspace.vehiclePhysics, benchmarkOverrides[v.id]),
      ),
    [benchmarks, workspace.vehiclePhysics, benchmarkOverrides],
  );

  const overrideTargetVehicle = useMemo(
    () => effectiveBenchmarks.find((v) => v.id === overrideVehicleId) ?? null,
    [effectiveBenchmarks, overrideVehicleId],
  );

  // 视图 ③ 二维可行域切片与 150ms 防抖状态（拖拽期间仅移动标星，松手后 150ms 重算 50×50 网格）
  const [activeSensitivityPreset, setActiveSensitivityPreset] =
    useState<SensitivityPresetId | null>('mass_vs_torque');
  const [xAxisKey, setXAxisKey] = useState<SensitivityAxisKey>('totalMassKg');
  const [yAxisKey, setYAxisKey] = useState<SensitivityAxisKey>('motorPeakTorqueNm');
  const [debouncedGridWorkspace, setDebouncedGridWorkspace] =
    useState<DynamicsWorkspaceState>(workspace);
  const gridDebounceRef = useRef<number | null>(null);

  const scheduleGridRecompute = useCallback((nextWorkspace: DynamicsWorkspaceState) => {
    if (gridDebounceRef.current !== null) {
      window.clearTimeout(gridDebounceRef.current);
    }
    gridDebounceRef.current = window.setTimeout(() => {
      setDebouncedGridWorkspace(nextWorkspace);
    }, 150);
  }, []);

  useEffect(() => {
    scheduleGridRecompute(workspace);
    return () => {
      if (gridDebounceRef.current !== null) {
        window.clearTimeout(gridDebounceRef.current);
      }
    };
  }, [workspace, scheduleGridRecompute]);

  // 模块内 Undo/Redo 快捷键（仅本页可见时激活）
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const isCmd = e.metaKey || e.ctrlKey;
      if (!isCmd || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, undo, redo]);

  // 核心物理求解
  const activeAlpha = resolveLoadAlpha(workspace.loadView);
  const showDual = workspace.loadView.compareDualEnvelope;

  const longitudinal = useMemo(
    () =>
      computeLongitudinalEnvelope(
        workspace.vehiclePhysics,
        workspace.brakingEnv.roadFrictionMu,
        activeAlpha,
      ),
    [workspace.vehiclePhysics, workspace.brakingEnv.roadFrictionMu, activeAlpha],
  );

  const emptyEnvelope = useMemo(
    () =>
      showDual
        ? computeLongitudinalEnvelope(
            workspace.vehiclePhysics,
            workspace.brakingEnv.roadFrictionMu,
            0,
          )
        : null,
    [showDual, workspace.vehiclePhysics, workspace.brakingEnv.roadFrictionMu],
  );

  const fullEnvelope = useMemo(
    () =>
      showDual
        ? computeLongitudinalEnvelope(
            workspace.vehiclePhysics,
            workspace.brakingEnv.roadFrictionMu,
            1,
          )
        : null,
    [showDual, workspace.vehiclePhysics, workspace.brakingEnv.roadFrictionMu],
  );

  const worstDualPeakGradePct = useMemo(() => {
    if (!showDual) return null;
    const candidates = [
      longitudinal.maxPeakGrade?.gradePct,
      emptyEnvelope?.maxPeakGrade?.gradePct,
      fullEnvelope?.maxPeakGrade?.gradePct,
    ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return candidates.length > 0 ? Math.min(...candidates) : null;
  }, [showDual, longitudinal, emptyEnvelope, fullEnvelope]);

  const braking = useMemo(
    () =>
      computeBrakingAnalysis(
        workspace.vehiclePhysics,
        workspace.brakingEnv,
        activeAlpha,
        Math.max(100, workspace.sizingTargets.targetMaxSpeedKmh + 20),
      ),
    [
      workspace.vehiclePhysics,
      workspace.brakingEnv,
      activeAlpha,
      workspace.sizingTargets.targetMaxSpeedKmh,
    ],
  );

  const inverse = useMemo(() => solveInverseSizing(workspace), [workspace]);

  const healthChecks = useMemo(
    () =>
      runDynamicsHealthCheck({
        workspace,
        longitudinal,
        braking,
        inverse,
        worstDualPeakGradePct,
      }),
    [workspace, longitudinal, braking, inverse, worstDualPeakGradePct],
  );



  const sensitivityGrid = useMemo(() => {
    const xRange = buildDefaultAxisRange(debouncedGridWorkspace, xAxisKey);
    const yRange = buildDefaultAxisRange(debouncedGridWorkspace, yAxisKey);
    return computeSensitivityGrid(debouncedGridWorkspace, xRange, yRange, 50);
  }, [debouncedGridWorkspace, xAxisKey, yAxisKey]);

  const currentGridX = getAxisValue(workspace, xAxisKey);
  const currentGridY = getAxisValue(workspace, yAxisKey);

  const getBenchmarkAxisValue = useCallback(
    (vehicle: BenchmarkVehicle, key: SensitivityAxisKey): number => {
      switch (key) {
        case 'totalMassKg':
          return vehicle.physics.curbWeightKg + activeAlpha * vehicle.physics.payloadKg;
        case 'motorPeakTorqueNm':
          return vehicle.physics.motorPeakTorqueNm;
        case 'motorPeakPowerKw':
          return vehicle.physics.motorPeakPowerKw;
        case 'gearRatio':
          return vehicle.physics.gearRatio;
        case 'motorMaxRpm':
          return vehicle.physics.motorMaxRpm;
        case 'brakeAebDecelMs2':
          return workspace.brakingEnv.brakeAebDecelMs2;
      }
    },
    [activeAlpha, workspace.brakingEnv.brakeAebDecelMs2],
  );

  const handleSelectSensitivityPreset = useCallback((presetId: SensitivityPresetId) => {
    const preset = SENSITIVITY_PRESETS[presetId];
    setActiveSensitivityPreset(presetId);
    setXAxisKey(preset.xAxis);
    setYAxisKey(preset.yAxis);
  }, []);

  const handleChangeAxes = useCallback(
    (nextX: SensitivityAxisKey, nextY: SensitivityAxisKey) => {
      setActiveSensitivityPreset(null);
      setXAxisKey(nextX);
      setYAxisKey(nextY);
    },
    [],
  );

  const handleApplyInversePatch = useCallback(() => {
    if (!inverse.canApplyPatch || !inverse.applyPatch) return;
    applyInversePatch(inverse.applyPatch);
    message.success('已按反向选型推荐值原子回填 5 项电驱与速比参数（支持一键撤销）');
  }, [inverse, applyInversePatch]);

  const handleApplyMatrixPeakTarget = useCallback(
    (gradePct: number, speedKmh: number) => {
      updateSizingField('targetPeakGradePct', gradePct);
      updateSizingField('targetPeakClimbSpeedKmh', speedKmh);
      message.success(
        `已将「坡度 ${gradePct}% @ ${speedKmh} km/h」设为峰值爬坡目标`,
      );
    },
    [updateSizingField],
  );

  const handleApplyMatrixSustainedTarget = useCallback(
    (gradePct: number, speedKmh: number) => {
      updateSizingField('targetSustainedGradePct', gradePct);
      updateSizingField('targetSustainedClimbSpeedKmh', speedKmh);
      message.success(
        `已将「坡度 ${gradePct}% @ ${speedKmh} km/h」设为持续爬坡目标`,
      );
    },
    [updateSizingField],
  );

  const handleApplyFittedAeb = useCallback(
    (aSteadyMs2: number, t0Ms: number, label: string) => {
      const clampedDecel = Number(Math.min(12, Math.max(1, aSteadyMs2)).toFixed(2));
      const clampedT0 = Math.max(0, Math.round(t0Ms));
      updateBrakingField('brakeAebDecelMs2', clampedDecel);
      const remainAct = Math.round(
        clampedT0 - workspace.brakingEnv.senseDelayMs - workspace.brakingEnv.pressureRiseMs * 0.5,
      );
      if (remainAct >= 0) {
        updateBrakingField('actDelayMs', remainAct);
      } else {
        const halfT0 = Math.round(clampedT0 * 0.5);
        updateBrakingField('senseDelayMs', halfT0);
        updateBrakingField('actDelayMs', 0);
        updateBrakingField('pressureRiseMs', Math.max(0, clampedT0 - halfT0) * 2);
      }
      message.success(
        `已将${label}拟合值（AEB ${clampedDecel} m/s²，等效延迟 ${clampedT0} ms）回填至制动参数`,
      );
    },
    [
      updateBrakingField,
      workspace.brakingEnv.senseDelayMs,
      workspace.brakingEnv.pressureRiseMs,
    ],
  );

  const handleImportBenchmarksConfirm = useCallback(
    (selected: Array<{ sheet: SheetData; sourceType: 'asset' | 'excel' }>) => {
      setBenchmarks((prev) => {
        let next = prev;
        const assetSheets = selected
          .filter((s) => s.sourceType === 'asset')
          .map((s) => s.sheet);
        const excelSheets = selected
          .filter((s) => s.sourceType === 'excel')
          .map((s) => s.sheet);
        if (assetSheets.length > 0) {
          next = mergeImportedBenchmarks(
            next,
            assetSheets,
            workspace.vehiclePhysics,
            benchmarkOverrides,
            'asset',
          );
        }
        if (excelSheets.length > 0) {
          next = mergeImportedBenchmarks(
            next,
            excelSheets,
            workspace.vehiclePhysics,
            benchmarkOverrides,
            'excel',
          );
        }
        return next;
      });
      setShowImportModal(false);
      message.success(`已引入 ${selected.length} 款对标车型至工作台`);
    },
    [setBenchmarks, workspace.vehiclePhysics, benchmarkOverrides],
  );

  const handleRemoveBenchmark = useCallback(
    (vehicleId: string) => {
      setBenchmarks((prev) => prev.filter((v) => v.id !== vehicleId));
      clearBenchmarkOverride(vehicleId);
      message.success('已从对标组移除该车型（资产库原文件不受影响）');
    },
    [setBenchmarks, clearBenchmarkOverride],
  );

  const handleUpdateBenchmarkField = useCallback(
    <K extends BenchmarkParamKey>(
      vehicleId: string,
      key: K,
      value: VehiclePhysicsParams[K],
    ) => {
      updateBenchmarkOverride(vehicleId, key, value);
    },
    [updateBenchmarkOverride],
  );

  const handleSaveSnapshot = useCallback(
    (name: string) => {
      const res = saveSnapshot(name, {
        workspace,
        benchmarks: effectiveBenchmarks,
        benchmarkOverrides,
      });
      if (!res.ok) {
        message.error(res.error ?? '保存研究存档失败');
        return;
      }
      message.success(
        `已保存存档「${res.snapshot?.name ?? ''}」${res.evictedName ? `（已按 FIFO 淘汰最旧存档「${res.evictedName}」）` : ''}`,
      );
    },
    [saveSnapshot, workspace, effectiveBenchmarks, benchmarkOverrides],
  );

  const handleRestoreSnapshot = useCallback(
    (id: string) => {
      const snap = cloneSnapshotForRestore(id);
      if (!snap) {
        message.error('未找到目标研究存档');
        return;
      }
      restoreSnapshotAtomic(snap.workspace, snap.benchmarks, snap.benchmarkOverrides);
      setShowSnapshotModal(false);
      message.success(`已恢复研究存档「${snap.name}」（支持一键撤销）`);
    },
    [cloneSnapshotForRestore, restoreSnapshotAtomic],
  );

  const handleImportFromDesigner = useCallback(() => {
    if (!latestDesignerSnapshot) {
      message.info('整车设计工作台尚未初始化，请先打开一次「整车设计」或从那里点击发送');
      return;
    }
    applyPhysicsPartial(
      latestDesignerSnapshot.physics,
      latestDesignerSnapshot.targetMaxSpeedKmh,
    );
    const count = latestDesignerSnapshot.importedFieldLabels?.length ?? 0;
    message.success(
      `已从「${latestDesignerSnapshot.sourceLabel ?? '整车设计'}」实时导入 ${count} 项参数`,
    );
  }, [latestDesignerSnapshot, applyPhysicsPartial]);

  const handleSendToDesigner = useCallback(() => {
    setPendingDesignerTransfer(
      buildDesignerTransferFromDynamics(
        workspace.vehiclePhysics,
        workspace.sizingTargets.targetMaxSpeedKmh,
      ),
    );
  }, [workspace.vehiclePhysics, workspace.sizingTargets.targetMaxSpeedKmh, setPendingDesignerTransfer]);

  const reportInput = useMemo(
    () => ({
      workspace,
      longitudinal,
      braking,
      inverse,
      sensitivityGrid,
      benchmarks: effectiveBenchmarks,
      getBenchmarkAxisValue,
    }),
    [
      workspace,
      longitudinal,
      braking,
      inverse,
      sensitivityGrid,
      effectiveBenchmarks,
      getBenchmarkAxisValue,
    ],
  );

  const exportItems = useMemo(
    () => [
      {
        key: 'html',
        label: '导出 HTML 研究报告（含静态 SVG）',
        onClick: () => {
          exportDynamicsHtmlReport(reportInput);
          message.success('已生成并下载 HTML 研究报告');
        },
      },
      {
        key: 'md',
        label: '导出 Markdown 选型结论',
        onClick: () => {
          exportDynamicsMarkdownReport(reportInput);
          message.success('已生成并下载 Markdown 选型结论');
        },
      },
      {
        key: 'csv',
        label: '导出 CSV 对标参数表',
        onClick: () => {
          exportDynamicsCsvReport(reportInput);
          message.success('已生成并下载 UTF-8 CSV 对标参数表');
        },
      },
    ],
    [reportInput],
  );

  const warnings = longitudinal.warnings;
  const viewTabs: Array<{ key: ActiveViewKey; label: string; tip: string }> = [
    { key: 'drive', label: '驱动爬坡', tip: '查看驱动力、车速与最大爬坡度外特性曲线' },
    { key: 'braking', label: '制动距离', tip: '计算不同车速下的反应、建压与制动安全距离' },
    { key: 'feasible', label: '可行域', tip: '分析质量、扭矩等双参数组合的可行设计区间' },
    { key: 'inverse', label: '反向选型', tip: '按爬坡与极速反推电机速比并与对标车比较' },
    { key: 'matrix', label: '需求矩阵', tip: '按不同坡度与车速组合查表评估动力需求' },
  ];

  return (
    <div className="h-full min-h-0 flex flex-col surface-container text-1 rounded-lg border border-default overflow-hidden">
      <TopBar
        activeVehiclePresetId={activeVehiclePresetId}
        activeRoadPresetId={activeRoadPresetId}
        loadView={workspace.loadView}
        benchmarkCount={effectiveBenchmarks.length}
        canUndo={canUndo}
        canRedo={canRedo}
        checks={healthChecks}
        onOpenGuide={() => setGuideOpen(true)}
        onSelectVehiclePreset={(id) => applyVehiclePreset(id, true)}
        onSelectRoadPreset={applyRoadPreset}
        onChangeLoadView={updateLoadView}
        onUndo={undo}
        onRedo={redo}
        onResetAll={resetAll}
        onOpenImportBenchmarks={() => setShowImportModal(true)}
        onOpenSnapshots={() => setShowSnapshotModal(true)}
        onImportFromDesigner={handleImportFromDesigner}
        onSendToDesigner={handleSendToDesigner}
        exportItems={exportItems}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <ParameterSidebar
          workspace={workspace}
          activeVehiclePresetId={activeVehiclePresetId}
          rollingResistanceSource={rollingResistanceSource}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onUpdatePhysics={updatePhysicsField}
          onUpdateBraking={updateBrakingField}
          onUpdateSizing={updateSizingField}
        />

        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <KpiSummaryBar
            activeView={activeView}
            longitudinal={longitudinal}
            braking={braking}
            inverse={inverse}
            sizingTargets={workspace.sizingTargets}
            vehiclePhysics={workspace.vehiclePhysics}
            brakingEnv={workspace.brakingEnv}
            dualEnvelopeActive={showDual}
            worstDualPeakGradePct={worstDualPeakGradePct}
          />

          {warnings.length > 0 && (
            <Alert
              type="warning"
              showIcon
              banner
              message={warnings.map((w) => w.message).join('；')}
            />
          )}

          <nav
            aria-label="动力制动选型分析视图"
            className="shrink-0 h-10 border-b border-default surface-container px-4 flex items-center justify-between gap-4 overflow-x-auto top-nav-scroll"
          >
            <div className="flex items-center gap-6 h-full">
              {viewTabs.map((tab) => {
                const isActive = activeView === tab.key;
                return (
                  <Tooltip key={tab.key} placement="bottom" mouseEnterDelay={0.5} title={tab.tip}>
                    <button
                      type="button"
                      onClick={() => setActiveView(tab.key)}
                      className={`relative h-full inline-flex items-center whitespace-nowrap text-[13px] transition-colors cursor-pointer bg-transparent border-0 px-0.5 ${
                        isActive
                          ? 'font-semibold text-brand'
                          : 'font-medium text-2 hover:text-1'
                      }`}
                    >
                      {tab.label}
                      {isActive && (
                        <span
                          className="absolute left-0 right-0 bottom-0 h-[2px] rounded-t-full bg-[var(--brand)]"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
            <span className="hidden xl:inline text-caption text-3 truncate">
              {viewTabs.find((t) => t.key === activeView)?.tip}
            </span>
          </nav>

          <div className="flex-1 min-h-0 overflow-y-auto surface-layout p-4">
            {activeView === 'drive' && (
              <DriveEnvelopeChart
                primary={longitudinal}
                emptyEnvelope={emptyEnvelope}
                fullEnvelope={fullEnvelope}
                showDualEnvelope={showDual}
                isDarkMode={isDarkMode}
              />
            )}

            {activeView === 'braking' && (
              <BrakingAnalysisChart
                analysis={braking}
                brakingEnv={workspace.brakingEnv}
                physics={workspace.vehiclePhysics}
                isDarkMode={isDarkMode}
                onApplyFittedAeb={handleApplyFittedAeb}
              />
            )}

            {activeView === 'feasible' && (
              <FeasibleRegionChart
                grid={sensitivityGrid}
                currentX={currentGridX}
                currentY={currentGridY}
                activePreset={activeSensitivityPreset}
                xAxisKey={xAxisKey}
                yAxisKey={yAxisKey}
                onSelectPreset={handleSelectSensitivityPreset}
                onChangeAxes={handleChangeAxes}
                benchmarks={effectiveBenchmarks}
                getBenchmarkAxisValue={getBenchmarkAxisValue}
                onOpenImportBenchmarks={() => setShowImportModal(true)}
                isDarkMode={isDarkMode}
              />
            )}

            {activeView === 'inverse' && (
              <InverseBenchmarkView
                workspace={workspace}
                inverse={inverse}
                benchmarks={effectiveBenchmarks}
                onApplyInversePatch={handleApplyInversePatch}
                onOpenImportBenchmarks={() => setShowImportModal(true)}
                onUpdateBenchmarkField={handleUpdateBenchmarkField}
                onOpenOverrideModal={(id) => setOverrideVehicleId(id)}
                onRemoveBenchmark={handleRemoveBenchmark}
              />
            )}

            {activeView === 'matrix' && (
              <DemandMatrixView
                physics={workspace.vehiclePhysics}
                roadFrictionMu={workspace.brakingEnv.roadFrictionMu}
                loadAlpha={activeAlpha}
                sizingTargets={workspace.sizingTargets}
                isDarkMode={isDarkMode}
                onApplyPeakTarget={handleApplyMatrixPeakTarget}
                onApplySustainedTarget={handleApplyMatrixSustainedTarget}
              />
            )}


          </div>
        </div>
      </div>

      <ImportAssetBenchmarkModal
        open={showImportModal}
        existingIds={effectiveBenchmarks.map((b) => b.id)}
        onCancel={() => setShowImportModal(false)}
        onConfirm={handleImportBenchmarksConfirm}
      />

      <SnapshotManagerModal
        open={showSnapshotModal}
        snapshots={snapshots}
        maxSnapshots={maxSnapshots}
        onCancel={() => setShowSnapshotModal(false)}
        onSaveCurrent={handleSaveSnapshot}
        onRestore={handleRestoreSnapshot}
        onRename={renameSnapshot}
        onDelete={deleteSnapshot}
      />

      <BenchmarkOverrideModal
        open={overrideTargetVehicle !== null}
        vehicle={overrideTargetVehicle}
        baselinePhysics={workspace.vehiclePhysics}
        onCancel={() => setOverrideVehicleId(null)}
        onUpdateField={handleUpdateBenchmarkField}
        onClearField={(vehicleId, key) => clearBenchmarkOverride(vehicleId, key)}
        onClearAll={(vehicleId) => clearBenchmarkOverride(vehicleId)}
      />

      <DynamicsGuideDrawer
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        workspace={workspace}
        longitudinal={longitudinal}
        braking={braking}
        inverse={inverse}
        checks={healthChecks}
        isDarkMode={isDarkMode}
      />
    </div>
  );
};

export default DynamicsSelection;
