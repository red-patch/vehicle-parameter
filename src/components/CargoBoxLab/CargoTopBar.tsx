import { Button, Dropdown, Segmented, Select, Space, Tooltip } from 'antd';
import {
  BorderBottomOutlined,
  CameraOutlined,
  CopyOutlined,
  HistoryOutlined,
  ImportOutlined,
  PlayCircleOutlined,
  PauseCircleOutlined,
  PlusOutlined,
  RedoOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import ExportActionButton, { type ExportActionItem } from '../common/ExportActionButton';
import type { CargoProject, CargoScheme } from '../../utils/cargoBox';
import type { CargoWorkspaceMode } from './useCargoBoxState';

interface CargoTopBarProps {
  projects: CargoProject[];
  projectSchemes: CargoScheme[];
  activeProjectId: string;
  activeScheme: CargoScheme | null;
  workspaceMode: CargoWorkspaceMode;
  previewMode: 'box' | 'vehicle';
  canUndo: boolean;
  canRedo: boolean;
  playingViews: boolean;
  onSelectProject: (id: string) => void;
  onSelectScheme: (id: string) => void;
  onModeChange: (mode: CargoWorkspaceMode) => void;
  onPreviewModeChange: (mode: 'box' | 'vehicle') => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenImport: () => void;
  onDuplicate: () => void;
  onSaveVersion: () => void;
  onRestoreVersion: (verId: string) => void;
  onSaveView: () => void;
  onTogglePlayViews: () => void;
  onSendToDockFit: () => void;
  exportItems: ExportActionItem[];
}

export function CargoTopBar({
  projects,
  projectSchemes,
  activeProjectId,
  activeScheme,
  workspaceMode,
  previewMode,
  canUndo,
  canRedo,
  playingViews,
  onSelectProject,
  onSelectScheme,
  onModeChange,
  onPreviewModeChange,
  onUndo,
  onRedo,
  onOpenImport,
  onDuplicate,
  onSaveVersion,
  onRestoreVersion,
  onSaveView,
  onTogglePlayViews,
  onSendToDockFit,
  exportItems,
}: CargoTopBarProps) {
  const versionMenu = {
    items: [
      { key: '__save__', icon: <PlusOutlined />, label: '保存当前为快照' },
      ...(activeScheme?.versions.length
        ? [{ type: 'divider' as const }]
        : []),
      ...(activeScheme?.versions.map((v) => ({
        key: v.id,
        label: `${v.name} · ${v.note}`,
      })) ?? []),
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === '__save__') onSaveVersion();
      else onRestoreVersion(key);
    },
  };

  return (
    <div className="cargo-box-topbar">
      <Space size={6} wrap>
        <Select
          size="small"
          className="w-[128px]"
          value={activeProjectId}
          onChange={onSelectProject}
          options={projects.map((p) => ({ label: p.name, value: p.id }))}
          aria-label="选择项目"
        />
        <Select
          size="small"
          className="w-[210px]"
          value={activeScheme?.id}
          onChange={onSelectScheme}
          options={projectSchemes.map((s) => ({ label: s.name, value: s.id }))}
          aria-label="选择方案"
        />
        <Segmented
          size="small"
          value={workspaceMode}
          onChange={(v) => onModeChange(v as CargoWorkspaceMode)}
          options={[
            { label: '设计', value: 'design' },
            { label: '演示', value: 'demo' },
            { label: '对比', value: 'compare' },
          ]}
        />
        {workspaceMode !== 'compare' && (
          <Segmented
            size="small"
            value={previewMode}
            onChange={(v) => onPreviewModeChange(v as 'box' | 'vehicle')}
            options={[
              { label: '货箱', value: 'box' },
              { label: '整车预览', value: 'vehicle' },
            ]}
          />
        )}
      </Space>

      <Space size={4} wrap>
        {workspaceMode === 'design' && (
          <>
            <Tooltip title="撤销">
              <Button size="small" icon={<UndoOutlined />} disabled={!canUndo} onClick={onUndo} />
            </Tooltip>
            <Tooltip title="重做">
              <Button size="small" icon={<RedoOutlined />} disabled={!canRedo} onClick={onRedo} />
            </Tooltip>
            <Button size="small" icon={<ImportOutlined />} onClick={onOpenImport}>
              新建/导入
            </Button>
            <Tooltip title="复制当前方案（含测量设置）">
              <Button size="small" icon={<CopyOutlined />} onClick={onDuplicate} />
            </Tooltip>
            <Dropdown menu={versionMenu} trigger={['click']}>
              <Button size="small" icon={<HistoryOutlined />}>
                版本{activeScheme?.versions.length ? ` (${activeScheme.versions.length})` : ''}
              </Button>
            </Dropdown>
          </>
        )}
        <Tooltip title="保存当前视角（含相机、剖面与门开度）">
          <Button size="small" icon={<CameraOutlined />} onClick={onSaveView}>
            存视角
          </Button>
        </Tooltip>
        {Boolean(activeScheme?.savedViews.length) && (
          <Button
            size="small"
            icon={playingViews ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
            onClick={onTogglePlayViews}
          >
            {playingViews ? '停止' : '播视角'}
          </Button>
        )}
        {workspaceMode === 'design' && (
          <Tooltip title="将尾门净宽、形式、扇厚单向传给月台适配">
            <Button size="small" icon={<BorderBottomOutlined />} onClick={onSendToDockFit}>
              至月台
            </Button>
          </Tooltip>
        )}
        <ExportActionButton
          size="small"
          items={exportItems}
        />
      </Space>
    </div>
  );
}
