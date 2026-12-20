import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Switch,
  Tooltip,
  message,
} from 'antd';
import {
  DatabaseOutlined,
  ImportOutlined,
  RedoOutlined,
  ReloadOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { useThemeStore } from '../../store/themeStore';
import { useVehicleStore } from '../../store/vehicleStore';
import type { SheetData } from '../../types';
import { EngineeringGuideTrigger } from '../common/EngineeringGuideDrawer';
import ExportActionButton from '../common/ExportActionButton';
import PresetTemplateTrigger, {
  type PresetTemplateItem,
} from '../common/PresetTemplateTrigger';
import { mergeImportedBenchmarks } from '../DynamicsSelection/engine/assetMapper';
import {
  DEFAULT_BRAKING_ENV,
  VEHICLE_PRESETS,
  VEHICLE_PRESET_BATTERY_DEFAULTS,
} from '../DynamicsSelection/engine/constants';
import {
  computeBatteryRangeCurve,
  computeBatteryRangeMatrix,
  computeForwardRange,
  solveReverseBatterySizing,
} from '../DynamicsSelection/engine/rangeModel';
import ImportAssetBenchmarkModal from '../DynamicsSelection/modals/ImportAssetBenchmarkModal';
import BatteryRangeView from '../DynamicsSelection/views/BatteryRangeView';
import type { LoadMode, LvAccessoryDevice, VehiclePresetId } from '../DynamicsSelection/types';
import BatteryGuideDrawer from './BatteryGuideDrawer';
import { evaluateBatteryHealthChecks } from './batteryHealthCheck';
import BatteryKpiBar from './BatteryKpiBar';
import BatteryLabSidebar from './BatteryLabSidebar';
import BatterySnapshotModal from './BatterySnapshotModal';
import {
  exportBatteryCsvReport,
  exportBatteryHtmlReport,
  exportBatteryMarkdownReport,
} from './batteryReportBuilder';
import { useBatteryLabParams } from './useBatteryLabParams';
import { useBatterySnapshots } from './useBatterySnapshots';

export interface BatteryRangeLabProps {
  active?: boolean;
}

const VEHICLE_TEMPLATE_ITEMS: PresetTemplateItem[] = Object.values(VEHICLE_PRESETS).map(
  (preset) => {
    const bat = VEHICLE_PRESET_BATTERY_DEFAULTS[preset.id];
    const gvwTons = ((preset.physics.curbWeightKg + preset.physics.payloadKg) / 1000).toFixed(1);
    return {
      id: preset.id,
      name: preset.name,
      specs: [
        `总重 ${gvwTons}t`,
        `基准 ${bat.referenceBatteryKwh} kWh`,
        `Cd ${preset.physics.dragCoeff.toFixed(2)}`,
      ],
      description: preset.description,
    };
  },
);

const BatteryRangeLab: React.FC<BatteryRangeLabProps> = ({ active = true }) => {
  const { isDarkMode } = useThemeStore();
  const latestDesignerSnapshot = useVehicleStore((s) => s.latestDesignerSnapshot);
  const pendingBatteryTransfer = useVehicleStore((s) => s.pendingBatteryTransfer);
  const setPendingBatteryTransfer = useVehicleStore((s) => s.setPendingBatteryTransfer);

  const {
    workspace,
    batteryRange,
    benchmarks,
    activeVehiclePresetId,
    sourceLabel,
    canUndo,
    canRedo,
    updatePhysicsField,
    updateMaxRegenPowerKw,
    updateLoadView,
    updateBatteryRangeField,
    setActiveScenarioId,
    updateBatteryScenario,
    addBatteryScenario,
    deleteBatteryScenario,
    normalizeScenarioWeightsAtomic,
    replaceLvDevicesAtomic,
    addCandidatePackKwh,
    applyVehiclePreset,
    applyPhysicsPartial,
    setBenchmarks,
    restoreSnapshotAtomic,
    undo,
    redo,
    resetAll,
  } = useBatteryLabParams();

  const {
    snapshots,
    maxSnapshots,
    saveSnapshot,
    renameSnapshot,
    deleteSnapshot,
    cloneSnapshotForRestore,
  } = useBatterySnapshots();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showSnapshotModal, setShowSnapshotModal] = useState(false);
  const [showGuideDrawer, setShowGuideDrawer] = useState(false);

  const handleApplyBomTransfer = useCallback(
    (mode: 'merge' | 'replace') => {
      if (!pendingBatteryTransfer) return;
      const mapped: LvAccessoryDevice[] = pendingBatteryTransfer.lvDevices.map((d) => ({
        id: `bom-${d.sourceLineId}`,
        name: d.name,
        subCategory: d.subCategory,
        workType: d.workType ?? 'continuous',
        ratedWatts: d.ratedWatts,
        dutyCycle: d.dutyCycle ?? 1,
        enabled: true,
      }));
      const nextDevices =
        mode === 'merge'
          ? [...batteryRange.lvDevices.filter((d) => !d.id.startsWith('bom-')), ...mapped]
          : mapped;
      replaceLvDevicesAtomic(nextDevices);
      if (
        typeof pendingBatteryTransfer.curbWeightKg === 'number' &&
        pendingBatteryTransfer.curbWeightKg > 0
      ) {
        applyPhysicsPartial(
          { curbWeightKg: pendingBatteryTransfer.curbWeightKg },
          pendingBatteryTransfer.sourceLabel,
        );
      }
      setPendingBatteryTransfer(null);
      message.success(
        mode === 'merge'
          ? `已合并 ${mapped.length} 项 BOM 用电设备（保留原有手填设备）`
          : `已全量替换为 ${mapped.length} 项 BOM 用电设备`,
      );
    },
    [
      pendingBatteryTransfer,
      setPendingBatteryTransfer,
      batteryRange.lvDevices,
      replaceLvDevicesAtomic,
      applyPhysicsPartial,
    ],
  );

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

  const brakingEnv = useMemo(
    () => ({
      ...DEFAULT_BRAKING_ENV,
      maxRegenPowerKw: workspace.maxRegenPowerKw,
    }),
    [workspace.maxRegenPowerKw],
  );

  const showDual = workspace.loadView.compareDualEnvelope;

  const activeScenario = useMemo(
    () =>
      batteryRange.scenarios.find((sc) => sc.id === batteryRange.activeScenarioId) ??
      batteryRange.scenarios[0],
    [batteryRange.scenarios, batteryRange.activeScenarioId],
  );

  const forward = useMemo(
    () =>
      computeForwardRange(
        workspace.vehiclePhysics,
        brakingEnv,
        workspace.loadView,
        batteryRange,
        activeScenario,
        batteryRange.selectedPackKwh,
      ),
    [workspace.vehiclePhysics, brakingEnv, workspace.loadView, batteryRange, activeScenario],
  );

  const dualRangeKm = useMemo(() => {
    if (!showDual) return null;
    const emptyFwd = computeForwardRange(
      workspace.vehiclePhysics,
      brakingEnv,
      workspace.loadView,
      batteryRange,
      activeScenario,
      batteryRange.selectedPackKwh,
      0,
    );
    const fullFwd = computeForwardRange(
      workspace.vehiclePhysics,
      brakingEnv,
      workspace.loadView,
      batteryRange,
      activeScenario,
      batteryRange.selectedPackKwh,
      1,
    );
    return { empty: emptyFwd.rangeKm, full: fullFwd.rangeKm };
  }, [showDual, workspace.vehiclePhysics, brakingEnv, workspace.loadView, batteryRange, activeScenario]);

  const reverse = useMemo(
    () =>
      solveReverseBatterySizing(
        workspace.vehiclePhysics,
        brakingEnv,
        workspace.loadView,
        batteryRange,
        activeScenario,
      ),
    [workspace.vehiclePhysics, brakingEnv, workspace.loadView, batteryRange, activeScenario],
  );

  const matrixCells = useMemo(
    () =>
      computeBatteryRangeMatrix(
        workspace.vehiclePhysics,
        brakingEnv,
        workspace.loadView,
        batteryRange,
      ),
    [workspace.vehiclePhysics, brakingEnv, workspace.loadView, batteryRange],
  );

  const curve = useMemo(
    () =>
      computeBatteryRangeCurve(
        workspace.vehiclePhysics,
        brakingEnv,
        workspace.loadView,
        batteryRange,
        activeScenario,
        reverse.recommendedPackKwh,
      ),
    [
      workspace.vehiclePhysics,
      brakingEnv,
      workspace.loadView,
      batteryRange,
      activeScenario,
      reverse.recommendedPackKwh,
    ],
  );

  const emptyCurve = useMemo(
    () =>
      showDual
        ? computeBatteryRangeCurve(
            workspace.vehiclePhysics,
            brakingEnv,
            workspace.loadView,
            batteryRange,
            activeScenario,
            reverse.recommendedPackKwh,
            30,
            0,
          )
        : null,
    [
      showDual,
      workspace.vehiclePhysics,
      brakingEnv,
      workspace.loadView,
      batteryRange,
      activeScenario,
      reverse.recommendedPackKwh,
    ],
  );

  const fullCurve = useMemo(
    () =>
      showDual
        ? computeBatteryRangeCurve(
            workspace.vehiclePhysics,
            brakingEnv,
            workspace.loadView,
            batteryRange,
            activeScenario,
            reverse.recommendedPackKwh,
            30,
            1,
          )
        : null,
    [
      showDual,
      workspace.vehiclePhysics,
      brakingEnv,
      workspace.loadView,
      batteryRange,
      activeScenario,
      reverse.recommendedPackKwh,
    ],
  );

  const healthChecks = useMemo(
    () =>
      evaluateBatteryHealthChecks({
        batteryRange,
        scenario: activeScenario,
        forward,
        reverse,
      }),
    [batteryRange, activeScenario, forward, reverse],
  );

  const handleImportFromDesigner = useCallback(() => {
    if (!latestDesignerSnapshot) {
      message.info('整车设计工作台尚未初始化，请先打开一次「整车设计」');
      return;
    }
    const {
      curbWeightKg,
      payloadKg,
      rollingResistance,
      dragCoeff,
      frontalAreaM2,
      drivetrainEfficiency,
    } = latestDesignerSnapshot.physics;
    const label = latestDesignerSnapshot.sourceLabel ?? '整车设计';
    applyPhysicsPartial(
      {
        ...(curbWeightKg !== undefined ? { curbWeightKg } : {}),
        ...(payloadKg !== undefined ? { payloadKg } : {}),
        ...(rollingResistance !== undefined ? { rollingResistance } : {}),
        ...(dragCoeff !== undefined ? { dragCoeff } : {}),
        ...(frontalAreaM2 !== undefined ? { frontalAreaM2 } : {}),
        ...(drivetrainEfficiency !== undefined ? { drivetrainEfficiency } : {}),
      },
      label,
    );
    message.success(`已从「${label}」同步整车质量与阻力参数`);
  }, [latestDesignerSnapshot, applyPhysicsPartial]);

  const handleImportBenchmarksConfirm = useCallback(
    (selected: Array<{ sheet: SheetData; sourceType: 'asset' | 'excel' }>) => {
      setBenchmarks((prev) => {
        let next = prev;
        const assetSheets = selected.filter((s) => s.sourceType === 'asset').map((s) => s.sheet);
        const excelSheets = selected.filter((s) => s.sourceType === 'excel').map((s) => s.sheet);
        if (assetSheets.length > 0) {
          next = mergeImportedBenchmarks(next, assetSheets, workspace.vehiclePhysics, {}, 'asset');
        }
        if (excelSheets.length > 0) {
          next = mergeImportedBenchmarks(next, excelSheets, workspace.vehiclePhysics, {}, 'excel');
        }
        return next;
      });
      setShowImportModal(false);
      message.success(`已引入 ${selected.length} 款参考车型（可在续航页一键带入资产电量）`);
    },
    [setBenchmarks, workspace.vehiclePhysics],
  );

  const handleSaveSnapshot = useCallback(
    (name: string) => {
      const res = saveSnapshot(name, { workspace, benchmarks });
      if (!res.ok) {
        message.error(res.error ?? '保存续航研究存档失败');
        return;
      }
      message.success(
        `已保存存档「${res.snapshot?.name ?? ''}」${res.evictedName ? `（已淘汰最旧存档「${res.evictedName}」）` : ''}`,
      );
    },
    [saveSnapshot, workspace, benchmarks],
  );

  const handleRestoreSnapshot = useCallback(
    (id: string) => {
      const snap = cloneSnapshotForRestore(id);
      if (!snap) {
        message.error('未找到目标续航存档');
        return;
      }
      restoreSnapshotAtomic(snap.workspace, snap.benchmarks, snap.name);
      setShowSnapshotModal(false);
      message.success(`已恢复存档「${snap.name}」（支持一键撤销）`);
    },
    [cloneSnapshotForRestore, restoreSnapshotAtomic],
  );

  const exportItems = useMemo(
    () => [
      {
        key: 'html',
        label: '导出 HTML 续航研究报告（含静态 SVG）',
        onClick: () => {
          exportBatteryHtmlReport({ workspace });
          message.success('已生成并下载 HTML 电池选型与工况续航报告');
        },
      },
      {
        key: 'md',
        label: '导出 Markdown 选型结论',
        onClick: () => {
          exportBatteryMarkdownReport({ workspace });
          message.success('已生成并下载 Markdown 电池选型结论');
        },
      },
      {
        key: 'csv',
        label: '导出 CSV 多工况续航矩阵',
        onClick: () => {
          exportBatteryCsvReport({ workspace });
          message.success('已生成并下载 UTF-8 CSV 续航对照矩阵');
        },
      },
    ],
    [workspace],
  );

  const activeTemplateLabel = activeVehiclePresetId
    ? VEHICLE_PRESETS[activeVehiclePresetId].name
    : sourceLabel ?? '自定义车辆参数';
  const activeTemplatePrefix = activeVehiclePresetId
    ? '示例'
    : sourceLabel
      ? '已同步'
      : '自定义';

  return (
    <div className="h-full min-h-0 flex flex-col gap-2.5 overflow-hidden">
      {/* 顶部精简控制条：左侧研究基准与载重 | 右侧数据同步、逻辑核验与报告导出 */}
      <div className="shrink-0 rounded-lg border border-default surface-container px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <PresetTemplateTrigger
            prefixLabel={activeTemplatePrefix}
            activeLabel={activeTemplateLabel}
            panelTitle="典型车型示例模板库"
            items={VEHICLE_TEMPLATE_ITEMS}
            activeId={activeVehiclePresetId}
            overwriteNotice="套用示例将更新整车质量、行驶阻力与基准电量档位，不会清空你的自定义工况与存档。"
            onSelect={(id) => applyVehiclePreset(id as VehiclePresetId)}
          />

          <span className="h-4 w-px bg-[var(--border-default)] hidden sm:inline-block" />

          <Segmented
            size="small"
            value={workspace.loadView.loadMode}
            options={[
              { label: '空载', value: 'empty' },
              { label: '满载', value: 'full' },
              { label: '自定义', value: 'custom' },
            ]}
            onChange={(val) => updateLoadView({ loadMode: val as LoadMode })}
          />

          {workspace.loadView.loadMode === 'custom' && (
            <div className="flex items-center gap-1 text-caption text-2">
              <span>载重系数 α</span>
              <InputNumber
                size="small"
                className="w-[66px]"
                min={0}
                max={2}
                step={0.1}
                precision={2}
                value={workspace.loadView.customLoadRatio}
                onChange={(v) => {
                  if (typeof v === 'number' && Number.isFinite(v)) {
                    updateLoadView({ customLoadRatio: v });
                  }
                }}
              />
            </div>
          )}

          <Tooltip title="同时计算空载与满载双态续航区间；开启后反向选型自动按满载最严苛态求解">
            <div className="flex items-center gap-1.5 text-caption text-2 pl-1">
              <span>双包络</span>
              <Switch
                size="small"
                checked={workspace.loadView.compareDualEnvelope}
                onChange={(checked) => updateLoadView({ compareDualEnvelope: checked })}
              />
            </div>
          </Tooltip>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Tooltip title="从「整车设计」同步整备质量、载重、风阻与迎风面积">
            <Button size="small" icon={<ImportOutlined />} onClick={handleImportFromDesigner}>
              同步整车设计
            </Button>
          </Tooltip>

          <Button
            size="small"
            icon={<DatabaseOutlined />}
            onClick={() => setShowImportModal(true)}
          >
            资产车型{benchmarks.length > 0 ? ` (${benchmarks.length})` : ''}
          </Button>

          <Button size="small" icon={<SaveOutlined />} onClick={() => setShowSnapshotModal(true)}>
            存档{snapshots.length > 0 ? ` (${snapshots.length})` : ''}
          </Button>

          <span className="h-4 w-px bg-[var(--border-default)] mx-0.5 hidden sm:inline-block" />

          <div className="flex items-center gap-1">
            <Tooltip title="撤销 (⌘/Ctrl+Z)">
              <Button size="small" icon={<UndoOutlined />} disabled={!canUndo} onClick={undo} />
            </Tooltip>
            <Tooltip title="重做 (⌘/Ctrl+Shift+Z)">
              <Button size="small" icon={<RedoOutlined />} disabled={!canRedo} onClick={redo} />
            </Tooltip>
            <Popconfirm
              title="重置为默认 L4 城配 30kWh 方案？"
              onConfirm={resetAll}
              okText="重置"
              cancelText="取消"
            >
              <Tooltip title="重置默认方案">
                <Button size="small" icon={<ReloadOutlined />} />
              </Tooltip>
            </Popconfirm>
          </div>

          <span className="h-4 w-px bg-[var(--border-default)] mx-0.5 hidden sm:inline-block" />

          <EngineeringGuideTrigger
            checks={healthChecks}
            onClick={() => setShowGuideDrawer(true)}
          />

          <ExportActionButton
            size="small"
            label="导出报告"
            items={exportItems}
            buttonType="primary"
          />
        </div>
      </div>

      {/* 主体：渐进分层参数侧栏 | 右侧 KPI + 工况续航主视图 */}
      <div className="flex-1 min-h-0 flex gap-2.5 overflow-hidden">
        <BatteryLabSidebar
          physics={workspace.vehiclePhysics}
          maxRegenPowerKw={workspace.maxRegenPowerKw}
          batteryRange={batteryRange}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onUpdatePhysics={updatePhysicsField}
          onUpdateMaxRegenPowerKw={updateMaxRegenPowerKw}
          onUpdateBattery={updateBatteryRangeField}
        />

        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <BatteryKpiBar
            batteryRange={batteryRange}
            scenario={activeScenario}
            forward={forward}
            reverse={reverse}
            dualRangeKm={dualRangeKm}
          />

          {forward.warnings.length > 0 && (
            <Alert
              type="warning"
              showIcon
              banner
              message={forward.warnings.map((w) => w.message).join('；')}
            />
          )}

          <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
            <BatteryRangeView
              batteryRange={batteryRange}
              loadView={workspace.loadView}
              activeScenario={activeScenario}
              forward={forward}
              reverse={reverse}
              matrixCells={matrixCells}
              curve={curve}
              emptyCurve={emptyCurve}
              fullCurve={fullCurve}
              benchmarks={benchmarks}
              isDarkMode={isDarkMode}
              onUpdateBatteryField={updateBatteryRangeField}
              onSelectScenario={setActiveScenarioId}
              onUpdateScenario={updateBatteryScenario}
              onAddScenario={addBatteryScenario}
              onDeleteScenario={deleteBatteryScenario}
              onNormalizeWeights={normalizeScenarioWeightsAtomic}
              onReplaceLvDevices={replaceLvDevicesAtomic}
              onAddCandidatePack={addCandidatePackKwh}
            />
          </div>
        </div>
      </div>

      <BatteryGuideDrawer
        open={showGuideDrawer}
        onClose={() => setShowGuideDrawer(false)}
        batteryRange={batteryRange}
        scenario={activeScenario}
        forward={forward}
        reverse={reverse}
        curve={curve}
        checks={healthChecks}
        isDarkMode={isDarkMode}
      />

      <ImportAssetBenchmarkModal
        open={showImportModal}
        existingIds={benchmarks.map((b) => b.id)}
        onCancel={() => setShowImportModal(false)}
        onConfirm={handleImportBenchmarksConfirm}
      />

      <BatterySnapshotModal
        open={showSnapshotModal}
        snapshots={snapshots}
        maxSnapshots={maxSnapshots}
        onCancel={() => setShowSnapshotModal(false)}
        onSaveCurrent={handleSaveSnapshot}
        onRestore={handleRestoreSnapshot}
        onRename={renameSnapshot}
        onDelete={deleteSnapshot}
      />

      <Modal
        title="接收来自「整车 BOM」的低压用电清单"
        open={Boolean(pendingBatteryTransfer)}
        onCancel={() => setPendingBatteryTransfer(null)}
        footer={null}
        destroyOnHidden
      >
        {pendingBatteryTransfer && (
          <div className="space-y-3 pt-1">
            <div className="text-body text-2">
              来源：<span className="font-medium text-1">{pendingBatteryTransfer.sourceLabel}</span>，共{' '}
              <span className="font-mono font-medium text-1">{pendingBatteryTransfer.lvDevices.length}</span>{' '}
              项用电设备（合计{' '}
              <span className="font-mono font-medium text-1">
                {Math.round(pendingBatteryTransfer.lvDevices.reduce((s, d) => s + d.ratedWatts, 0))} W
              </span>
              ）
              {pendingBatteryTransfer.curbWeightKg ? `，同步整备质量 ${pendingBatteryTransfer.curbWeightKg} kg` : ''}。
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <Button type="primary" onClick={() => handleApplyBomTransfer('merge')}>
                合并导入（保留手填设备，仅更新 BOM 来源设备）
              </Button>
              <Button onClick={() => handleApplyBomTransfer('replace')}>
                全量替换当前低压用电设备清单
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default BatteryRangeLab;
