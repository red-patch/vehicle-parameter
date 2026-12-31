// 宽窗单行、窄窗桥接方式独立一行：释放 90px+ 垂直画布高度，导入与清单操作收拢至「数据」下拉

import React from 'react';
import { Button, Dropdown, Popconfirm, Segmented, Space, Tooltip } from 'antd';
import {
  CopyOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SaveOutlined,
  SnippetsOutlined,
  SwapOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import ExportActionButton, { type ExportActionItem } from '../common/ExportActionButton';
import type { DockFitScenario } from '../../utils/dockFit/types';
import {
  DOCK_FIT_DIAGNOSTIC_PRESETS,
  DOCK_FIT_PASSING_PRESETS,
  DOCK_FIT_PRESETS,
} from '../../utils/dockFit/presets';

export type DockViewMode = 'side' | 'top' | '3d';
export type DockWorkMode = 'playback' | 'free_debug';

interface DockTopBarProps {
  compact?: boolean;
  scenario: DockFitScenario;
  savedScenarios: DockFitScenario[];
  hasDesignerSnapshot: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onBridge: (mode: DockFitScenario['scenarioType']) => void;
  onSelectScenario: (s: DockFitScenario) => void;
  onDeleteSavedScenario: (id: string) => void;
  onImportFromDesigner: () => void;
  onOpenAssetImport: () => void;
  onCopySheet: () => void;
  onOpenPasteSheet: () => void;
  onSaveScenario: () => void;
  onExportJson: () => void;
  onCopySummary: () => void;
  isRecording?: boolean;
  onRecordVideo: () => void;
}

const bridges: { label: string; value: DockFitScenario['scenarioType'] }[] = [
  { label: '板舌搭尾板', value: 'A_lip_on_tailgate' },
  { label: '尾板搭主板', value: 'B_tailgate_on_deck' },
  { label: '尾板入槽', value: 'C_slot' },
  { label: '普货水泥台', value: 'D_plain_dock' },
  { label: '无尾板直搭', value: 'E_direct_floor' },
];

const DockTopBar: React.FC<DockTopBarProps> = ({
  scenario,
  compact,
  savedScenarios,
  hasDesignerSnapshot,
  leftCollapsed,
  rightCollapsed,
  onToggleLeft,
  onToggleRight,
  onBridge,
  onSelectScenario,
  onDeleteSavedScenario,
  onImportFromDesigner,
  onOpenAssetImport,
  onCopySheet,
  onOpenPasteSheet,
  onSaveScenario,
  onExportJson,
  onCopySummary,
  isRecording = false,
  onRecordVideo,
}) => {
  const isSavedCurrent = savedScenarios.some((s) => s.id === scenario.id);

  const scenarioMenuItems = [
    {
      type: 'group' as const,
      label: '标准演示场景（可通行·零干涉）',
      children: DOCK_FIT_PASSING_PRESETS.map((p) => ({
        key: `preset:${p.id}`,
        label: p.name,
      })),
    },
    {
      type: 'group' as const,
      label: '问题排查案例（估算/典型故障）',
      children: DOCK_FIT_DIAGNOSTIC_PRESETS.map((p) => ({
        key: `preset:${p.id}`,
        label: p.name,
      })),
    },
    ...(savedScenarios.length > 0
      ? [
          {
            type: 'group' as const,
            label: `已保存场景 (${savedScenarios.length})`,
            children: savedScenarios.map((s) => ({
              key: `saved:${s.id}`,
              label: <span className="truncate max-w-[190px]">{s.name}</span>,
            })),
          },
        ]
      : []),
  ];

  const dataMenuItems = [
    {
      key: 'designer',
      icon: <SwapOutlined />,
      label: hasDesignerSnapshot ? '从整车设计导入（只读）' : '从整车设计导入（请先打开整车设计）',
      disabled: !hasDesignerSnapshot,
    },
    {
      key: 'asset',
      icon: <DatabaseOutlined />,
      label: '从车型资产库导入（只读）…',
    },
    { type: 'divider' as const },
    {
      key: 'copy_sheet',
      icon: <CopyOutlined />,
      label: '复制现场测量清单',
    },
    {
      key: 'paste_sheet',
      icon: <SnippetsOutlined />,
      label: '粘贴现场测量清单…',
    },
  ];

  const exportItems: ExportActionItem[] = [
    {
      key: 'video',
      icon: <VideoCameraOutlined />,
      label: isRecording ? '停止并保存视频' : '导出动画视频 (MP4/WebM)',
      onClick: onRecordVideo,
    },
    { key: 'copy', icon: <CopyOutlined />, label: '复制评估摘要', onClick: onCopySummary },
    { key: 'json', icon: <FileTextOutlined />, label: '导出场景 JSON', onClick: onExportJson },
  ];

  return (
    <div
      className="dock-topbar flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-default shrink-0 overflow-x-auto"
      style={{ background: 'var(--surface-2)' }}
    >
      <div className="flex items-center gap-2 shrink-0">
        <Tooltip title={leftCollapsed ? '展开参数栏' : '收起参数栏'}>
          <Button
            size="small"
            type="text"
            className="dock-pane-toggle"
            aria-label={leftCollapsed ? '展开参数栏' : '收起参数栏'}
            icon={leftCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={onToggleLeft}
          />
        </Tooltip>

        <span className="dock-title font-semibold text-1 whitespace-nowrap" style={{ fontSize: 'var(--fs-title)' }}>
          月台适配
        </span>

        <Dropdown
          trigger={['click']}
          classNames={compact ? { root: 'dock-scenario-menu' } : undefined}
          menu={{
            items: compact ? [
              { type: 'group', label: '桥接方式', children: bridges.map(({ label, value }) => ({
                key: value, label, onClick: () => onBridge(value),
              })) },
              ...scenarioMenuItems,
            ] : scenarioMenuItems,
            selectedKeys: compact ? [scenario.scenarioType, `saved:${scenario.id}`] : [],
            onClick: ({ key }) => {
              if (key.startsWith('preset:')) {
                const hit = DOCK_FIT_PRESETS.find((p) => `preset:${p.id}` === key);
                if (hit) onSelectScenario(hit);
              } else if (key.startsWith('saved:')) {
                const hit = savedScenarios.find((s) => `saved:${s.id}` === key);
                if (hit) onSelectScenario(hit);
              }
            },
          }}
        >
          <Button size="small" aria-label={compact ? '场景与桥接方式' : undefined} icon={!compact && <FolderOpenOutlined />}>
            <span className="max-w-[165px] truncate">
              {compact ? bridges.find(item => item.value === scenario.scenarioType)?.label : scenario.name}
            </span>
            <DownOutlined />
          </Button>
        </Dropdown>

      </div>

      {!compact && <div className="dock-bridge shrink-0 overflow-x-auto">
        <Segmented
          size="small"
          aria-label="桥接方式"
          value={scenario.scenarioType}
          onChange={(v) => onBridge(v as DockFitScenario['scenarioType'])}
          options={bridges}
        />
      </div>}

      <div className="dock-actions flex items-center gap-1.5 shrink-0">
        <Dropdown
          trigger={['click']}
          menu={{
            items: dataMenuItems,
            onClick: ({ key }) => {
              if (key === 'designer') onImportFromDesigner();
              else if (key === 'asset') onOpenAssetImport();
              else if (key === 'copy_sheet') onCopySheet();
              else if (key === 'paste_sheet') onOpenPasteSheet();
            },
          }}
        >
          <Button size="small" icon={!compact && <ImportOutlined />}>
            数据 <DownOutlined />
          </Button>
        </Dropdown>

        <Space size={4}>
          {isSavedCurrent && (
            <Popconfirm
              title="删除当前已保存场景？"
              onConfirm={() => onDeleteSavedScenario(scenario.id)}
              okText="删除"
              cancelText="取消"
            >
              <Tooltip title="删除当前已保存场景">
                <Button size="small" icon={<DeleteOutlined />} />
              </Tooltip>
            </Popconfirm>
          )}
          <Button size="small" icon={!compact && <SaveOutlined />} onClick={onSaveScenario}>
            保存
          </Button>
          <ExportActionButton items={exportItems} label="导出" buttonType="default" size="small" />
        </Space>

        <Tooltip title={rightCollapsed ? '展开判定与反算栏' : '收起判定与反算栏'}>
          <Button
            size="small"
            type="text"
            className="dock-pane-toggle"
            aria-label={rightCollapsed ? '展开判定栏' : '收起判定栏'}
            icon={rightCollapsed ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
            onClick={onToggleRight}
          />
        </Tooltip>
      </div>
    </div>
  );
};

export default DockTopBar;
