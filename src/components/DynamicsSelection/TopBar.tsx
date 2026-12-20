import React from 'react';
import { Badge, Button, Dropdown, InputNumber, Segmented, Switch, Tooltip } from 'antd';
import {
  DatabaseOutlined,
  FolderOpenOutlined,
  RedoOutlined,
  ReloadOutlined,
  SwapOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import ExportActionButton, { type ExportActionItem } from '../common/ExportActionButton';
import PresetTemplateTrigger, {
  type PresetTemplateItem,
} from '../common/PresetTemplateTrigger';
import {
  EngineeringGuideTrigger,
  type EngineeringCheckItem,
} from '../common/EngineeringGuideDrawer';
import { ROAD_PRESETS, VEHICLE_PRESETS } from './engine/constants';
import type { LoadMode, LoadViewState, RoadPresetId, VehiclePresetId } from './types';

export interface TopBarProps {
  activeVehiclePresetId: VehiclePresetId | null;
  activeRoadPresetId: RoadPresetId | null;
  loadView: LoadViewState;
  benchmarkCount: number;
  canUndo: boolean;
  canRedo: boolean;
  checks: EngineeringCheckItem[];
  onOpenGuide: () => void;
  onSelectVehiclePreset: (presetId: VehiclePresetId) => void;
  onSelectRoadPreset: (presetId: RoadPresetId) => void;
  onChangeLoadView: (patch: Partial<LoadViewState>) => void;
  onUndo: () => void;
  onRedo: () => void;
  onResetAll: () => void;
  onOpenImportBenchmarks: () => void;
  onOpenSnapshots: () => void;
  onImportFromDesigner: () => void;
  onSendToDesigner: () => void;
  exportItems: ExportActionItem[];
}

const VEHICLE_TEMPLATE_ITEMS: PresetTemplateItem[] = Object.values(VEHICLE_PRESETS).map((p) => {
  const gvwT = ((p.physics.curbWeightKg + p.physics.payloadKg) / 1000).toFixed(1);
  return {
    id: p.id,
    name: p.name,
    specs: [
      `${gvwT}t 满载`,
      `${p.physics.motorPeakPowerKw} kW`,
      `${p.physics.motorPeakTorqueNm} N·m`,
      p.physics.driveType,
    ],
    description: p.description,
  };
});

const ROAD_DESCRIPTIONS: Record<RoadPresetId, string> = {
  dry_asphalt: '干燥沥青/水泥铺装路面，常规公告与标定工况',
  wet_asphalt: '雨天湿滑城市道路，用于校核中附着制动与爬坡',
  wet_epoxy: '地下车库湿环氧坡道，典型低附打滑边界场景',
  snow_ice: '冰雪或极低附着路面，极限防滑与安全巡航校核',
};

const ROAD_TEMPLATE_ITEMS: PresetTemplateItem[] = Object.values(ROAD_PRESETS).map((r) => ({
  id: r.id,
  name: r.name,
  specs: [`μ = ${r.roadFrictionMu.toFixed(2)}`, `滚阻 f = ${r.rollingResistance.toFixed(3)}`],
  description: ROAD_DESCRIPTIONS[r.id],
}));

const Divider = () => (
  <span className="h-4 w-px shrink-0 bg-[var(--border-default)]" aria-hidden="true" />
);

const TopBar: React.FC<TopBarProps> = ({
  activeVehiclePresetId,
  activeRoadPresetId,
  loadView,
  benchmarkCount,
  canUndo,
  canRedo,
  checks,
  onOpenGuide,
  onSelectVehiclePreset,
  onSelectRoadPreset,
  onChangeLoadView,
  onUndo,
  onRedo,
  onResetAll,
  onOpenImportBenchmarks,
  onOpenSnapshots,
  onImportFromDesigner,
  onSendToDesigner,
  exportItems,
}) => {
  const activeVehicleLabel = activeVehiclePresetId
    ? VEHICLE_PRESETS[activeVehiclePresetId].name
    : '自定义车型参数';

  const activeRoadLabel = activeRoadPresetId
    ? `${ROAD_PRESETS[activeRoadPresetId].name} (μ=${ROAD_PRESETS[activeRoadPresetId].roadFrictionMu.toFixed(2)})`
    : '自定义路面';

  return (
    <header className="shrink-0 min-h-[44px] border-b border-default surface-container px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      {/* 左区：车型示例模板库 + 载重工况 + 路面模板 */}
      <div className="flex flex-wrap items-center gap-2.5">
        <PresetTemplateTrigger
          prefixLabel={activeVehiclePresetId ? '示例' : '自定义'}
          activeLabel={activeVehicleLabel}
          panelTitle="选择车型示例模板"
          items={VEHICLE_TEMPLATE_ITEMS}
          activeId={activeVehiclePresetId}
          overwriteNotice="套用车型示例将覆盖左侧整车与电驱参数及目标极速，保留已导入对标车与存档（支持 ⌘Z 撤销）。"
          onSelect={(id) => onSelectVehiclePreset(id as VehiclePresetId)}
        />

        <Divider />

        <Segmented
          size="small"
          value={loadView.loadMode}
          options={[
            { label: '满载', value: 'full', title: '' },
            { label: '空载', value: 'empty', title: '' },
            { label: '自定义', value: 'custom', title: '' },
          ]}
          onChange={(val) => onChangeLoadView({ loadMode: val as LoadMode })}
        />

        {loadView.loadMode === 'custom' && (
          <Tooltip title="自定义载重系数 α（0=空载，1=满载，支持超载至 2.0）">
            <InputNumber
              size="small"
              min={0}
              max={2.0}
              step={0.1}
              value={loadView.customLoadRatio}
              addonBefore="α"
              style={{ width: 88 }}
              onChange={(val) => {
                if (typeof val === 'number' && Number.isFinite(val)) {
                  onChangeLoadView({ customLoadRatio: val });
                }
              }}
            />
          </Tooltip>
        )}

        <Tooltip title="叠加空载 vs 满载双包络曲线与最严苛边界校验">
          <label className="inline-flex items-center gap-1.5 text-caption text-2 cursor-pointer select-none">
            <Switch
              size="small"
              checked={loadView.compareDualEnvelope}
              onChange={(checked) => onChangeLoadView({ compareDualEnvelope: checked })}
            />
            <span>双包络</span>
          </label>
        </Tooltip>

        <Divider />

        <PresetTemplateTrigger
          prefixLabel="路面"
          activeLabel={activeRoadLabel}
          panelTitle="选择路面附着预设"
          items={ROAD_TEMPLATE_ITEMS}
          activeId={activeRoadPresetId}
          overwriteNotice="切换路面预设将联动更新路面附着系数 μ 与滚动阻力系数 f。"
          onSelect={(id) => onSelectRoadPreset(id as RoadPresetId)}
        />
      </div>

      {/* 右区：计算逻辑与核验 + 历史操作 + 协作与导出 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <EngineeringGuideTrigger checks={checks} onClick={onOpenGuide} />

        <Divider />

        <div className="inline-flex items-center gap-0.5">
          <Tooltip title="撤销 (⌘Z)">
            <Button
              size="small"
              type="text"
              icon={<UndoOutlined />}
              disabled={!canUndo}
              onClick={onUndo}
            />
          </Tooltip>
          <Tooltip title="重做 (⇧⌘Z)">
            <Button
              size="small"
              type="text"
              icon={<RedoOutlined />}
              disabled={!canRedo}
              onClick={onRedo}
            />
          </Tooltip>
          <Tooltip title="重置为 2.5t Robovan 基线">
            <Button size="small" type="text" icon={<ReloadOutlined />} onClick={onResetAll} />
          </Tooltip>
        </div>

        <Divider />

        <Badge count={benchmarkCount} size="small" offset={[-2, 2]}>
          <Button
            size="small"
            type="text"
            icon={<DatabaseOutlined />}
            onClick={onOpenImportBenchmarks}
          >
            对标
          </Button>
        </Badge>

        <Button
          size="small"
          type="text"
          icon={<FolderOpenOutlined />}
          onClick={onOpenSnapshots}
        >
          存档
        </Button>

        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              {
                key: 'from_designer',
                label: '从「整车设计」导入当前参数',
                onClick: onImportFromDesigner,
              },
              {
                key: 'to_designer',
                label: '将当前参数同步至「整车设计」',
                onClick: onSendToDesigner,
              },
            ],
          }}
        >
          <Button size="small" type="text" icon={<SwapOutlined />}>
            联动
          </Button>
        </Dropdown>

        <Divider />

        <ExportActionButton items={exportItems} label="导出" size="small" />
      </div>
    </header>
  );
};

export default TopBar;
