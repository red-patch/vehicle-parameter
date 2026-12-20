import React from 'react';
import { Button, Dropdown, Tooltip } from 'antd';
import {
  DatabaseOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { TURNING_PRESETS, type TurningPresetId } from '../../utils/turningGeometry';
import { countEstimatedFields } from '../../utils/assetGeometryBridge';
import type { TurningSlotConfig } from './types';

interface VehicleSlotBarProps {
  slots: TurningSlotConfig[];
  editingSlotId: string;
  onSelectSlot: (id: string) => void;
  onToggleVisible: (id: string) => void;
  onRemoveCompetitor: (id: string) => void;
  onAddPresetCompetitor: (presetId: TurningPresetId) => void;
  onOpenAssetImport: () => void;
}

const VehicleSlotBar: React.FC<VehicleSlotBarProps> = ({
  slots,
  editingSlotId,
  onSelectSlot,
  onToggleVisible,
  onRemoveCompetitor,
  onAddPresetCompetitor,
  onOpenAssetImport,
}) => {
  const competitorCount = slots.filter((s) => s.role === 'competitor').length;
  const canAddMore = competitorCount < 3;

  return (
    <div className="shrink-0 px-2.5 py-2 border-b border-default space-y-1.5">
      <div className="flex items-center justify-between gap-1">
        <span className="text-caption font-medium text-2">
          对比车型（主车 + {competitorCount}/3）
        </span>
        <div className="flex items-center gap-1">
          <Tooltip title="从资产库 / 工作区只读导入">
            <Button
              size="small"
              type="text"
              icon={<DatabaseOutlined />}
              onClick={onOpenAssetImport}
              className="text-caption px-1.5"
            >
              导入
            </Button>
          </Tooltip>
          <Dropdown
            disabled={!canAddMore}
            trigger={['click']}
            menu={{
              items: Object.values(TURNING_PRESETS).map((p) => ({
                key: p.id,
                label: p.label,
                onClick: () => onAddPresetCompetitor(p.id),
              })),
            }}
          >
            <Tooltip title={canAddMore ? '添加预设族群竞品' : '最多支持 3 台竞品'}>
              <Button
                size="small"
                type="text"
                icon={<PlusOutlined />}
                disabled={!canAddMore}
                className="w-6 h-6 p-0"
              />
            </Tooltip>
          </Dropdown>
        </div>
      </div>

      <div className="space-y-1">
        {slots.map((slot) => {
          const isEditing = slot.id === editingSlotId;
          const estCount = countEstimatedFields(slot.fieldSources);
          return (
            <div
              key={slot.id}
              onClick={() => onSelectSlot(slot.id)}
              className={`group flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border cursor-pointer transition-colors ${
                isEditing
                  ? 'border-brand bg-brand-weak/50 text-1'
                  : 'border-transparent hover:bg-surface-hover text-2'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: slot.color, opacity: slot.visible ? 1 : 0.25 }}
                />
                <span
                  className={`text-caption truncate ${isEditing ? 'font-medium text-1' : ''}`}
                  title={slot.input.name}
                >
                  {slot.role === 'primary' ? '主 · ' : ''}
                  {slot.input.name}
                </span>
                {estCount > 0 && (
                  <Tooltip title={`含 ${estCount} 项估算参数，手动修改后自动清除`}>
                    <span className="px-1 rounded surface-inset text-3 text-caption leading-4 shrink-0 tabular-nums">
                      估 {estCount}
                    </span>
                  </Tooltip>
                )}
                {slot.missingRequired.length > 0 && (
                  <span className="px-1 rounded bg-red-500/15 text-red-500 text-caption leading-4 shrink-0">
                    缺必填
                  </span>
                )}
              </div>

              {slot.role === 'competitor' && (
                <div
                  className="flex items-center gap-0.5 shrink-0 opacity-70 group-hover:opacity-100"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Tooltip title={slot.visible ? '在画板中隐藏' : '在画板中显示'}>
                    <Button
                      size="small"
                      type="text"
                      className="w-6 h-6 p-0"
                      icon={slot.visible ? <EyeOutlined /> : <EyeInvisibleOutlined className="text-3" />}
                      onClick={() => onToggleVisible(slot.id)}
                    />
                  </Tooltip>
                  <Tooltip title="移除该竞品">
                    <Button
                      size="small"
                      type="text"
                      danger
                      className="w-6 h-6 p-0"
                      icon={<DeleteOutlined />}
                      onClick={() => onRemoveCompetitor(slot.id)}
                    />
                  </Tooltip>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default VehicleSlotBar;
