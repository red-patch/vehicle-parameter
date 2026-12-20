import React from 'react';
import { Badge, Button, Dropdown, Segmented, Tooltip } from 'antd';
import {
  DatabaseOutlined,
  FolderOpenOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import ExportActionButton, { type ExportActionItem } from '../common/ExportActionButton';
import PresetTemplateTrigger, {
  type PresetTemplateItem,
} from '../common/PresetTemplateTrigger';
import {
  EngineeringGuideTrigger,
  type EngineeringCheckItem,
} from '../common/EngineeringGuideDrawer';
import {
  TURNING_PRESETS,
  type EnvelopeMode,
  type TurningPresetId,
} from '../../utils/turningGeometry';

export interface TurningTopBarProps {
  activePresetId: TurningPresetId;
  envelopeMode: EnvelopeMode;
  competitorCount: number;
  schemeCount: number;
  hasDesignerSnapshot: boolean;
  designerSnapshotName?: string;
  checks: EngineeringCheckItem[];
  onOpenGuide: () => void;
  onSelectPreset: (presetId: TurningPresetId) => void;
  onChangeEnvelopeMode: (mode: EnvelopeMode) => void;
  onOpenAssetImport: () => void;
  onOpenSchemes: () => void;
  onImportFromDesigner: () => void;
  onWriteBackDesigner: () => void;
  exportItems: ExportActionItem[];
}

const PRESET_TEMPLATE_ITEMS: PresetTemplateItem[] = Object.values(TURNING_PRESETS).map((p) => ({
  id: p.id,
  name: p.label,
  specs: [
    `轴距 ${p.defaults.wheelbaseM.toFixed(2)}m`,
    `车宽 ${p.defaults.bodyWidthM.toFixed(2)}m`,
    p.defaults.steeringArch === '2ws' ? '2WS' : '4WS 反相',
    `红线 ≤ ${p.redlineBodyOuterM}m`,
  ],
  description: `前转角 ${p.defaults.frontSteerDeg}° · 轮距 ${p.defaults.frontTrackM.toFixed(2)}m · 外摆限值 ${p.tailSwingLimitM}m`,
}));

const TurningTopBar: React.FC<TurningTopBarProps> = ({
  activePresetId,
  envelopeMode,
  competitorCount,
  schemeCount,
  hasDesignerSnapshot,
  designerSnapshotName,
  checks,
  onOpenGuide,
  onSelectPreset,
  onChangeEnvelopeMode,
  onOpenAssetImport,
  onOpenSchemes,
  onImportFromDesigner,
  onWriteBackDesigner,
  exportItems,
}) => {
  const activePresetLabel = TURNING_PRESETS[activePresetId]?.label ?? '通用两轴车';

  return (
    <div className="shrink-0 rounded-lg border border-default surface-container px-3 py-2 flex flex-wrap items-center justify-between gap-2">
      {/* 左区：车型族群模板库 + 包络口径切换 */}
      <div className="flex flex-wrap items-center gap-2">
        <PresetTemplateTrigger
          prefixLabel="族群"
          activeLabel={activePresetLabel}
          panelTitle="选择车型族群模板"
          items={PRESET_TEMPLATE_ITEMS}
          activeId={activePresetId}
          overwriteNotice="套用族群模板将覆盖当前选中槽位的车身尺寸与转向角参数，不影响其余对比槽位与已存方案。"
          onSelect={(id) => onSelectPreset(id as TurningPresetId)}
        />

        <Tooltip title="安全包络叠加单侧突出物与安全余量；法规包络按 GB 1589 车体主体计算">
          <Segmented
            size="small"
            value={envelopeMode}
            options={[
              { label: '安全包络', value: 'safety', title: '' },
              { label: '法规包络', value: 'regulation', title: '' },
            ]}
            onChange={(v) => onChangeEnvelopeMode(v as EnvelopeMode)}
          />
        </Tooltip>
      </div>

      {/* 右区：计算逻辑与核验 + 资产对标 + 方案存档 + 整车联动 + 统一导出 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <EngineeringGuideTrigger checks={checks} onClick={onOpenGuide} />

        <Badge count={competitorCount} size="small" offset={[-2, 2]}>
          <Button size="small" icon={<DatabaseOutlined />} onClick={onOpenAssetImport}>
            资产对标
          </Button>
        </Badge>

        <Button size="small" icon={<FolderOpenOutlined />} onClick={onOpenSchemes}>
          方案存档{schemeCount > 0 ? ` (${schemeCount})` : ''}
        </Button>

        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              {
                key: 'from_designer',
                label: hasDesignerSnapshot
                  ? `从「${designerSnapshotName || '整车设计'}」导入实时参数`
                  : '从「整车设计」导入（请先打开整车设计页）',
                disabled: !hasDesignerSnapshot,
                onClick: onImportFromDesigner,
              },
              {
                key: 'to_designer',
                label: '局部回写轴距 / 转角 / 4WS 至「整车设计」',
                onClick: onWriteBackDesigner,
              },
            ],
          }}
        >
          <Button size="small" icon={<SwapOutlined />}>
            整车联动
          </Button>
        </Dropdown>

        <ExportActionButton items={exportItems} label="导出报告" size="small" />
      </div>
    </div>
  );
};

export default TurningTopBar;
