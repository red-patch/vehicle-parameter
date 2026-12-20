// ============================================================================
// VPW Phase 1「整车 BOM」成本与降本驾驶舱主入口
// - 顶部统一操控栏：项目切换 / 轮次切换 / 含税口径 / 待核价策略 / Excel 导入 / 导出与备份
// - 4 大子视图：总览与成本桥 / BOM 台账 / 轮次对比 / 降本沙盘
// - 监听 storageQuotaWarning 提醒导出 JSON 备份，绝不丢内存数据
// ============================================================================

import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Input,
  Modal,
  Radio,
  Segmented,
  Select,
  Space,
  Tooltip,
  message,
} from 'antd';
import {
  FileExcelOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import ExportActionButton from '../common/ExportActionButton';
import { useVehicleStore } from '../../store/vehicleStore';
import { useBomStore } from './useBomStore';
import { computeRoundCostBridge, DEFAULT_BRIDGE_CONFIG } from './engine/bomEngine';
import {
  buildBomLedgerCsv,
  buildStandaloneBomHtmlReport,
  saveTextFileCrossPlatform,
} from './engine/bomReportBuilder';
import OverviewBridgeView from './OverviewBridgeView';
import BomLedgerView from './BomLedgerView';
import RoundComparisonView from './RoundComparisonView';
import WhatIfSandboxView from './WhatIfSandboxView';
import BomImportModal from './BomImportModal';
import type { BomQuoteRound } from './types';

type SubViewKey = 'overview' | 'ledger' | 'compare' | 'sandbox';

interface BomCostLabProps {
  active?: boolean;
}

const BomCostLab: React.FC<BomCostLabProps> = () => {
  const {
    projects,
    activeProjectId,
    taxDisplayMode,
    pendingPricingPolicy,
    storageQuotaWarning,
    clearStorageQuotaWarning,
    setTaxDisplayMode,
    setPendingPricingPolicy,
    setActiveProject,
    createProject,
    updateActiveProjectMeta,
    setActiveRound,
    addRoundToActiveProject,
    updateActiveRoundBridge,
    updateActiveRoundMeta,
    upsertLineItem,
    deleteLineItem,
    cancelOrDeletePackageMaster,
    unpackGroup,
    setActiveScenario,
    createScenario,
    deleteScenario,
    addWhatIfAction,
    removeWhatIfAction,
    toggleWhatIfAction,
    exportWorkspaceSnapshot,
    importWorkspaceJson,
  } = useBomStore();

  const setPendingProcessGuideTransfer = useVehicleStore((s) => s.setPendingProcessGuideTransfer);
  const [subView, setSubView] = useState<SubViewKey>('overview');
  const [ledgerSubsystemFilter, setLedgerSubsystemFilter] = useState<string | undefined>(undefined);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newRoundModalOpen, setNewRoundModalOpen] = useState(false);
  const [newRoundName, setNewRoundName] = useState('');
  const [newRoundKind, setNewRoundKind] = useState<'itemized' | 'lump_sum'>('itemized');
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const activeRound =
    activeProject.rounds.find((r) => r.id === activeProject.activeRoundId) ??
    activeProject.rounds[0];

  const bridge = useMemo(
    () => computeRoundCostBridge(activeRound, pendingPricingPolicy),
    [activeRound, pendingPricingPolicy],
  );

  const handleExportCsv = async () => {
    const csv = buildBomLedgerCsv(activeProject, activeRound, bridge, taxDisplayMode);
    const ok = await saveTextFileCrossPlatform(
      csv,
      `${activeProject.name}_${activeRound.name}_BOM台账.csv`,
      'text/csv;charset=utf-8',
      'CSV 表格',
      ['csv'],
    );
    if (ok) message.success('已导出 BOM 台账 CSV');
  };

  const handleExportHtml = async () => {
    const html = buildStandaloneBomHtmlReport(activeProject, activeRound, bridge);
    const ok = await saveTextFileCrossPlatform(
      html,
      `${activeProject.name}_${activeRound.name}_成本汇报单.html`,
      'text/html;charset=utf-8',
      'HTML 汇报单',
      ['html'],
    );
    if (ok) message.success('已导出独立 HTML 汇报单');
  };

  const handleExportJsonBackup = async () => {
    const snapshot = exportWorkspaceSnapshot();
    const ok = await saveTextFileCrossPlatform(
      JSON.stringify(snapshot, null, 2),
      `VPW_BOM工作区备份_${new Date().toISOString().slice(0, 10)}.json`,
      'application/json;charset=utf-8',
      'JSON 备份',
      ['json'],
    );
    if (ok) {
      clearStorageQuotaWarning();
      message.success('已导出工作区 JSON 备份');
    }
  };

  const handleImportJsonBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = importWorkspaceJson(parsed);
      if (res.ok) {
        message.success('工作区 JSON 备份已恢复');
      } else {
        message.error(res.error ?? '备份校验失败');
      }
    } catch {
      message.error('无法解析 JSON 备份文件，请检查文件内容');
    }
    e.target.value = '';
  };

  const handleCreateProject = () => {
    const name = newProjectName.trim() || `整车 BOM 项目 ${projects.length + 1}`;
    createProject({ name });
    setNewProjectName('');
    setNewProjectModalOpen(false);
    message.success(`已新建项目「${name}」`);
  };

  const handleCreateRound = () => {
    const now = new Date();
    const name = newRoundName.trim() || `R${activeProject.rounds.length + 1} 报价轮`;
    const newRound: BomQuoteRound =
      newRoundKind === 'lump_sum'
        ? {
            id: `round-${Date.now()}`,
            name,
            date: now.toISOString().slice(0, 10),
            kind: 'lump_sum',
            lumpSumTaxed: bridge.taxedTotal,
            items: [],
            bridgeSnapshot: { ...activeRound.bridgeSnapshot },
            createdAt: now.toISOString(),
          }
        : {
            id: `round-${Date.now()}`,
            name,
            date: now.toISOString().slice(0, 10),
            kind: 'itemized',
            items: activeRound.items.map((item) => ({
              ...item,
              id: `${item.id}-c${Date.now().toString().slice(-4)}`,
            })),
            bridgeSnapshot: { ...DEFAULT_BRIDGE_CONFIG, ...activeRound.bridgeSnapshot },
            createdAt: now.toISOString(),
          };
    addRoundToActiveProject(newRound, true);
    setNewRoundName('');
    setNewRoundModalOpen(false);
    message.success(`已新建轮次「${name}」`);
  };

  return (
    <div className="h-full min-h-0 flex flex-col gap-3">
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => void handleImportJsonBackup(e)}
      />

      {storageQuotaWarning && (
        <Alert
          type="warning"
          showIcon
          closable
          onClose={clearStorageQuotaWarning}
          title="本地浏览器存储空间不足，最新修改仅保留在内存中"
          description="请立即点击右上角「导出 → 导出 JSON 备份」保存到本地磁盘，避免刷新页面后数据丢失。"
        />
      )}

      {/* 顶栏控制条 */}
      <div className="rounded-lg border border-default surface-container px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            size="small"
            value={activeProject.id}
            onChange={setActiveProject}
            className="w-[210px]"
            options={projects.map((p) => ({ value: p.id, label: p.name }))}
          />
          <Tooltip title="新建 BOM 项目">
            <Button
              size="small"
              icon={<PlusOutlined />}
              onClick={() => setNewProjectModalOpen(true)}
            />
          </Tooltip>

          <span className="h-3.5 w-px bg-[var(--border-default)]" />

          <Select
            size="small"
            value={activeRound.id}
            onChange={setActiveRound}
            className="w-[195px]"
            options={activeProject.rounds.map((r) => ({
              value: r.id,
              label: `${r.name}${r.kind === 'lump_sum' ? ' [一口价]' : ''}`,
            }))}
          />
          <Tooltip title="基于当前轮次复制新建报价轮次">
            <Button
              size="small"
              onClick={() => setNewRoundModalOpen(true)}
            >
              + 轮次
            </Button>
          </Tooltip>
        </div>

        <Space wrap size={8}>
          <Segmented
            size="small"
            value={taxDisplayMode}
            onChange={(v) => setTaxDisplayMode(v as 'taxed' | 'untaxed')}
            options={[
              { label: '含税口径', value: 'taxed' },
              { label: '不含税', value: 'untaxed' },
            ]}
          />

          <Tooltip title="待核价（无报价）零件在总价汇总中的计价策略">
            <Select
              size="small"
              value={pendingPricingPolicy}
              onChange={setPendingPricingPolicy}
              className="w-[138px]"
              options={[
                { value: 'zero', label: '待核价按 0 计' },
                { value: 'estimate_by_target', label: '待核价按目标价估' },
              ]}
            />
          </Tooltip>

          <Button
            size="small"
            icon={<FileExcelOutlined />}
            onClick={() => setImportModalOpen(true)}
          >
            导入 Excel
          </Button>

          <ExportActionButton
            size="small"
            items={[
              { key: 'csv', label: '导出 CSV', onClick: () => void handleExportCsv() },
              { key: 'html', label: '导出 HTML 汇报单', onClick: () => void handleExportHtml() },
              { key: 'json-export', label: '导出 JSON 备份', onClick: () => void handleExportJsonBackup() },
              {
                key: 'json-import',
                label: '导入 JSON 备份',
                onClick: () => jsonInputRef.current?.click(),
              },
            ]}
          />
        </Space>
      </div>

      {/* 子视图切换栏 */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <Segmented
          value={subView}
          onChange={(v) => setSubView(v as SubViewKey)}
          options={[
            { label: '总览与成本桥', value: 'overview' },
            { label: `BOM 台账 (${activeRound.items.length})`, value: 'ledger' },
            { label: `轮次对比 (${activeProject.rounds.length})`, value: 'compare' },
            { label: '降本沙盘', value: 'sandbox' },
          ]}
        />
        <span className="hidden md:inline text-caption text-3">
          {activeRound.note ? activeRound.note : `轮次日期 ${activeRound.date}`}
        </span>
      </div>

      {/* 主内容区 */}
      <div className="flex-1 min-h-0">
        {subView === 'overview' && (
          <OverviewBridgeView
            project={activeProject}
            round={activeRound}
            bridge={bridge}
            taxDisplayMode={taxDisplayMode}
            onUpdateBridge={updateActiveRoundBridge}
            onUpdateProjectTarget={(t) =>
              updateActiveProjectMeta({ targetVehiclePriceTaxed: t })
            }
            onUpdateLumpSumTaxed={(v) => updateActiveRoundMeta({ lumpSumTaxed: v })}
            onJumpToLedger={(sub) => {
              setLedgerSubsystemFilter(sub);
              setSubView('ledger');
            }}
          />
        )}

        {subView === 'ledger' && (
          <BomLedgerView
            items={activeRound.items}
            bridge={bridge}
            taxDisplayMode={taxDisplayMode}
            initialSubsystemFilter={ledgerSubsystemFilter}
            onClearInitialSubsystem={() => setLedgerSubsystemFilter(undefined)}
            onUpsertItem={upsertLineItem}
            onDeleteItem={deleteLineItem}
            onCancelOrDeletePackageMaster={cancelOrDeletePackageMaster}
            onUnpackGroup={unpackGroup}
            onEvaluateProcess={(item) => {
              setPendingProcessGuideTransfer({
                sourceProjectId: activeProject.id,
                sourceItemId: item.id,
                sourceLabel: `${activeProject.name} · ${item.name}`,
                partName: item.name,
                subsystem: item.subsystem,
                qtyPerVehicle: Math.max(1, Math.round(item.quantity || 1)),
                pricingMode: item.pricingMode,
                benchmarkQuotedPriceUntaxed:
                  item.pricingMode === 'unit' ? item.unitQuotePriceUntaxed : null,
                benchmarkTargetPriceUntaxed:
                  item.pricingMode === 'unit' ? item.unitTargetPriceUntaxed ?? null : null,
              });
            }}
          />
        )}

        {subView === 'compare' && (
          <RoundComparisonView
            rounds={activeProject.rounds}
            pendingPricingPolicy={pendingPricingPolicy}
          />
        )}

        {subView === 'sandbox' && (
          <WhatIfSandboxView
            project={activeProject}
            activeRound={activeRound}
            taxDisplayMode={taxDisplayMode}
            pendingPricingPolicy={pendingPricingPolicy}
            onSelectScenario={setActiveScenario}
            onCreateScenario={createScenario}
            onDeleteScenario={deleteScenario}
            onAddAction={addWhatIfAction}
            onRemoveAction={removeWhatIfAction}
            onToggleAction={toggleWhatIfAction}
            onSaveAsNewRound={(round) => {
              addRoundToActiveProject(round, true);
              setSubView('compare');
            }}
          />
        )}
      </div>

      {/* Excel 导入向导 */}
      <BomImportModal
        open={importModalOpen}
        activeProjectName={activeProject.name}
        onClose={() => setImportModalOpen(false)}
        onImportAsNewRound={(round) => {
          addRoundToActiveProject(round, true);
          message.success(`已导入新轮次「${round.name}」`);
          setSubView('overview');
        }}
        onImportAsNewProject={(name, round) => {
          createProject({ name, initialRound: round });
          message.success(`已新建项目「${name}」并导入 ${round.items.length} 条明细`);
          setSubView('overview');
        }}
      />

      {/* 新建项目弹窗 */}
      <Modal
        title="新建整车 BOM 项目"
        open={newProjectModalOpen}
        onCancel={() => setNewProjectModalOpen(false)}
        onOk={handleCreateProject}
        destroyOnHidden
      >
        <div className="pt-2">
          <Input
            value={newProjectName}
            onChange={(e) => setNewProjectName(e.target.value)}
            placeholder="例如：P02 无人清扫车 BOM"
            onPressEnter={handleCreateProject}
          />
        </div>
      </Modal>

      {/* 新建报价轮次弹窗 */}
      <Modal
        title="新建报价轮次"
        open={newRoundModalOpen}
        onCancel={() => setNewRoundModalOpen(false)}
        onOk={handleCreateRound}
        destroyOnHidden
      >
        <div className="space-y-3 pt-2">
          <Input
            value={newRoundName}
            onChange={(e) => setNewRoundName(e.target.value)}
            placeholder="例如：R3 供应商复核轮"
            onPressEnter={handleCreateRound}
          />
          <Radio.Group
            value={newRoundKind}
            onChange={(e) => setNewRoundKind(e.target.value)}
            options={[
              { label: '明细轮次（复制当前轮次零件清单）', value: 'itemized' },
              { label: '一口价打包轮次（仅记录谈判含税总额）', value: 'lump_sum' },
            ]}
          />
        </div>
      </Modal>
    </div>
  );
};

export default BomCostLab;
