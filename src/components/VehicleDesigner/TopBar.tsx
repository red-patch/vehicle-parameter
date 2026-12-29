import { Badge, Button, Dropdown, Popconfirm, Segmented, Tooltip } from 'antd';
import {
  AppstoreOutlined,
  BorderBottomOutlined,
  CompassOutlined,
  CopyOutlined,
  DatabaseOutlined,
  DiffOutlined,
  DownOutlined,
  FileMarkdownOutlined,
  FileTextOutlined,
  Html5Outlined,
  ImportOutlined,
  LineChartOutlined,
  RedoOutlined,
  ReloadOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import ExportActionButton, { type ExportActionItem } from '../common/ExportActionButton';
import { formatShortcut } from '../../constants/shortcuts';
import { VEHICLE_PRESETS } from './engine/presets';
import type { DesignerView } from './types';

interface TopBarProps {
  activeView: DesignerView;
  onViewChange: (v: DesignerView) => void;
  onSelectPreset: (presetId: string) => void;
  onOpenAssetImport: () => void;
  onOpenTextImport: () => void;
  onOpenCompare: () => void;
  compareCount: number;
  onReset: () => void;
  onCopy: () => void;
  onExportCSV: () => void;
  onExportHtmlReport: () => void;
  onExportMarkdownReport: () => void;
  onSaveAsAsset: () => void;
  onSendToDynamics: () => void;
  onSendToTurning: () => void;
  onSendToDockFit: () => void;
  onSendToCargoBox: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

const VIEW_OPTIONS: Array<{ label: string; value: DesignerView; keyHint: string }> = [
  { label: '侧视', value: 'side', keyHint: '1' },
  { label: '俯视', value: 'top', keyHint: '2' },
  { label: '前视', value: 'front', keyHint: '3' },
  { label: '3D', value: '3d', keyHint: '4' },
];

const TopBar = ({
  activeView,
  onViewChange,
  onSelectPreset,
  onOpenAssetImport,
  onOpenTextImport,
  onOpenCompare,
  compareCount,
  onReset,
  onCopy,
  onExportCSV,
  onExportHtmlReport,
  onExportMarkdownReport,
  onSaveAsAsset,
  onSendToDynamics,
  onSendToTurning,
  onSendToDockFit,
  onSendToCargoBox,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}: TopBarProps) => {
  const exportItems: ExportActionItem[] = [
    {
      key: 'html',
      icon: <Html5Outlined />,
      label: '导出 HTML 方案简报',
      onClick: onExportHtmlReport,
    },
    {
      key: 'md',
      icon: <FileMarkdownOutlined />,
      label: '导出 Markdown 规格书',
      onClick: onExportMarkdownReport,
    },
    {
      key: 'csv',
      icon: <FileTextOutlined />,
      label: '导出 CSV',
      onClick: onExportCSV,
    },
    {
      key: 'copy',
      icon: <CopyOutlined />,
      label: '复制格式化参数',
      onClick: onCopy,
    },
    {
      key: 'asset',
      icon: <SaveOutlined />,
      label: '另存为资产草稿',
      onClick: onSaveAsAsset,
    },
  ];

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-default shrink-0"
      style={{ background: 'var(--surface-2)' }}
    >
      {/* 左侧：预设模板 + 导入基准 */}
      <div className="flex items-center gap-2">
        <span className="text-1 font-semibold" style={{ fontSize: 'var(--fs-title)' }}>
          整车设计
        </span>

        <Dropdown
          trigger={['click']}
          menu={{
            items: VEHICLE_PRESETS.map(p => ({
              key: p.id,
              label: (
                <div className="py-0.5">
                  <div className="text-1 font-medium" style={{ fontSize: 'var(--fs-body)' }}>
                    {p.name}
                  </div>
                  <div className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                    {p.subtitle}
                  </div>
                </div>
              ),
            })),
            onClick: ({ key }) => onSelectPreset(key),
          }}
        >
          <Button size="small" icon={<AppstoreOutlined />}>
            预设模板 <DownOutlined style={{ fontSize: "var(--fs-caption)" }} />
          </Button>
        </Dropdown>

        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              {
                key: 'asset',
                icon: <DatabaseOutlined />,
                label: '从车型资产导入基准…',
              },
              {
                key: 'text',
                icon: <FileTextOutlined />,
                label: '粘贴文本批量导入…',
              },
            ],
            onClick: ({ key }) => {
              if (key === 'asset') onOpenAssetImport();
              else if (key === 'text') onOpenTextImport();
            },
          }}
        >
          <Button size="small" icon={<ImportOutlined />}>
            导入 <DownOutlined style={{ fontSize: "var(--fs-caption)" }} />
          </Button>
        </Dropdown>
      </div>

      {/* 中央：四视图切换 */}
      <Segmented
        value={activeView}
        onChange={v => onViewChange(v as DesignerView)}
        options={VIEW_OPTIONS.map(o => ({
          value: o.value,
          label: <Tooltip title={`快捷键 ${o.keyHint}`}>{o.label}</Tooltip>,
        }))}
      />

      {/* 右侧：历史操作 + 方案对比 + 统一导出 */}
      <div className="flex items-center gap-1.5">
        <Tooltip title={`撤销（${formatShortcut('mod+z')}）`}>
          <Button size="small" icon={<UndoOutlined />} onClick={onUndo} disabled={!canUndo} />
        </Tooltip>
        <Tooltip title={`重做（${formatShortcut('mod+shift+z')}）`}>
          <Button size="small" icon={<RedoOutlined />} onClick={onRedo} disabled={!canRedo} />
        </Tooltip>

        <Popconfirm
          title="确认重置全部参数？"
          description="将恢复为城配 5 方主力车默认配置（可通过撤销恢复）。"
          onConfirm={onReset}
          okText="确认重置"
          cancelText="取消"
        >
          <Tooltip title="重置为默认配置">
            <Button size="small" icon={<ReloadOutlined />} />
          </Tooltip>
        </Popconfirm>

        <Tooltip title="将当前整车布置、质量与电驱参数发送至动力制动选型工作台">
          <Button size="small" icon={<LineChartOutlined />} onClick={onSendToDynamics}>
            动力制动选型
          </Button>
        </Tooltip>

        <Tooltip title="将当前轴距、轮距、前后悬与转角参数发送至转弯半径研究工作台">
          <Button size="small" icon={<CompassOutlined />} onClick={onSendToTurning}>
            转弯半径研究
          </Button>
        </Tooltip>

        <Tooltip title="将当前底盘尺寸、厢前间隙与标准外廓发送至货箱设计（不回写原设计）">
          <Button size="small" icon={<AppstoreOutlined />} onClick={onSendToCargoBox}>
            货箱设计
          </Button>
        </Tooltip>

        <Tooltip title="将当前货台离地高度、车宽、后悬与离地间隙发送至月台适配仿真工作台（不回写原设计）">
          <Button size="small" icon={<BorderBottomOutlined />} onClick={onSendToDockFit}>
            月台适配
          </Button>
        </Tooltip>

        <Badge count={compareCount} size="small" offset={[-2, 2]}>
          <Button size="small" icon={<DiffOutlined />} onClick={onOpenCompare}>
            方案对比
          </Button>
        </Badge>

        <ExportActionButton items={exportItems} label="导出" buttonType="primary" size="small" />
      </div>
    </div>
  );
};

export default TopBar;
