import { useState } from 'react';
import { Button, Dropdown, Input, Modal, Segmented, Select, Space, Tooltip } from 'antd';
import {
  BorderBottomOutlined,
  BranchesOutlined,
  CameraOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  HistoryOutlined,
  DownOutlined,
  ImportOutlined,
  PlayCircleOutlined,
  PauseCircleOutlined,
  PlusOutlined,
  RedoOutlined,
  SyncOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import ExportActionButton, { type ExportActionItem } from '../common/ExportActionButton';
import type { CargoProject, CargoScheme } from '../../utils/cargoBox';
import type { CargoSaveStatus, CargoWorkspaceMode } from './useCargoBoxState';

interface CargoTopBarProps {
  projects: CargoProject[];
  projectSchemes: CargoScheme[];
  activeProjectId: string;
  activeScheme: CargoScheme | null;
  workspaceMode: CargoWorkspaceMode;
  previewMode: 'box' | 'vehicle';
  saveStatus?: CargoSaveStatus;
  canUndo: boolean;
  canRedo: boolean;
  playingViews: boolean;
  onSelectProject: (id: string) => void;
  onSelectScheme: (id: string) => void;
  onCreateProject?: (name: string) => void;
  onRenameProject?: (projectId: string, name: string) => void;
  onRenameScheme?: (schemeId: string, name: string) => void;
  onDeleteScheme?: (schemeId: string) => void;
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
  baseSchemeIds?: Set<string>;
  onOpenDeriveVariant?: () => void;
  onOpenBatchSync?: () => void;
  exportItems: ExportActionItem[];
}

type NameModalState = {
  mode: 'create-project' | 'rename-project' | 'rename-scheme';
  value: string;
} | null;

export function CargoTopBar({
  projects,
  projectSchemes,
  activeProjectId,
  activeScheme,
  workspaceMode,
  previewMode,
  saveStatus = 'saved',
  canUndo,
  canRedo,
  playingViews,
  onSelectProject,
  onSelectScheme,
  onCreateProject,
  onRenameProject,
  onRenameScheme,
  onDeleteScheme,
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
  baseSchemeIds,
  onOpenDeriveVariant,
  onOpenBatchSync,
  exportItems,
}: CargoTopBarProps) {
  const [showSetup, setShowSetup] = useState(false);
  const [nameModal, setNameModal] = useState<NameModalState>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  const projectMenu = {
    items: [
      { key: 'rename', icon: <EditOutlined />, label: '重命名当前项目', disabled: !activeProject },
      { key: 'create', icon: <PlusOutlined />, label: '新建项目' },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'rename' && activeProject) {
        setNameModal({ mode: 'rename-project', value: activeProject.name });
      } else if (key === 'create') {
        setNameModal({ mode: 'create-project', value: '' });
      }
    },
  };

  const schemeMenu = {
    items: [
      ...(onOpenDeriveVariant
        ? [{ key: 'derive', icon: <BranchesOutlined />, label: '派生对比变体…', disabled: !activeScheme }]
        : []),
      ...(onOpenBatchSync
        ? [{ key: 'batch-sync', icon: <SyncOutlined />, label: '批量同步参数…', disabled: !activeScheme }]
        : []),
      { key: 'rename', icon: <EditOutlined />, label: '重命名当前方案', disabled: !activeScheme },
      {
        key: 'delete',
        icon: <DeleteOutlined />,
        label: '删除当前方案',
        danger: true,
        disabled: !activeScheme || projectSchemes.length <= 1,
      },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'derive') {
        onOpenDeriveVariant?.();
      } else if (key === 'batch-sync') {
        onOpenBatchSync?.();
      } else if (key === 'rename' && activeScheme) {
        setNameModal({ mode: 'rename-scheme', value: activeScheme.name });
      } else if (key === 'delete' && activeScheme) {
        setDeleteConfirmOpen(true);
      }
    },
  };

  const design = workspaceMode === 'design';
  const versions = activeScheme?.versions ?? [];
  const moreItems = [
    ...(onOpenDeriveVariant
      ? [{ key: 'derive', icon: <BranchesOutlined />, label: '派生对比变体…', onClick: onOpenDeriveVariant }]
      : []),
    ...(onOpenBatchSync
      ? [{ key: 'batch-sync', icon: <SyncOutlined />, label: '批量同步参数…', onClick: onOpenBatchSync }]
      : []),
    ...(design ? [
      { key: 'duplicate', icon: <CopyOutlined />, label: '复制当前方案', onClick: onDuplicate },
      { key: 'save', icon: <HistoryOutlined />, label: '保存版本快照', onClick: onSaveVersion },
      ...(versions.length ? [{
        key: 'restore', label: '恢复历史版本',
        children: versions.map((v) => ({
          key: v.id, label: [v.name, v.note].filter(Boolean).join(' · '), onClick: () => onRestoreVersion(v.id),
        })),
      }] : []),
      { key: 'dock', icon: <BorderBottomOutlined />, label: '发送至月台适配', onClick: onSendToDockFit },
    ] : []),
    { key: 'view', icon: <CameraOutlined />, label: '保存当前视角', onClick: onSaveView },
    ...(activeScheme?.savedViews.length && !playingViews ? [
      { key: 'play', icon: <PlayCircleOutlined />, label: '播放已存视角', onClick: onTogglePlayViews },
    ] : []),
  ];

  const handleSubmitNameModal = () => {
    if (!nameModal) return;
    const trimmed = nameModal.value.trim();
    if (!trimmed) return;
    if (nameModal.mode === 'create-project') {
      onCreateProject?.(trimmed);
    } else if (nameModal.mode === 'rename-project' && activeProject) {
      onRenameProject?.(activeProject.id, trimmed);
    } else if (nameModal.mode === 'rename-scheme' && activeScheme) {
      onRenameScheme?.(activeScheme.id, trimmed);
    }
    setNameModal(null);
  };

  const saveLabel =
    saveStatus === 'saving'
      ? '保存中…'
      : saveStatus === 'error'
        ? '保存失败'
        : saveStatus === 'saved'
          ? '已自动保存'
          : null;

  return (
    <div className="cargo-box-topbar" data-setup={showSetup}>
      <Button
        className="cargo-setup-toggle"
        aria-label={showSetup ? '收起方案设置' : '方案与新建导入'}
        aria-expanded={showSetup}
        onClick={() => setShowSetup(value => !value)}
      >
        <span className="truncate">
          {showSetup ? '收起设置' : <>方案<span className="cargo-setup-name"> · {activeScheme?.name || '选择方案'}</span></>}
        </span>
        <DownOutlined rotate={showSetup ? 180 : 0} />
      </Button>
      <Space className="cargo-setup-options" size={6} wrap>
        <Space.Compact size="small">
          <Select
            size="small"
            className="w-[112px]"
            value={activeProjectId}
            onChange={onSelectProject}
            options={projects.map((p) => ({ label: p.name, value: p.id }))}
            aria-label="选择项目"
          />
          <Dropdown menu={projectMenu} trigger={['click']}>
            <Tooltip title="重命名或新建项目">
              <Button size="small" icon={<EditOutlined />} aria-label="项目管理" />
            </Tooltip>
          </Dropdown>
        </Space.Compact>
        <Space.Compact size="small">
          <Select
            size="small"
            className="w-[182px]"
            value={activeScheme?.id}
            onChange={onSelectScheme}
            options={projectSchemes.map((s) => {
              const prefix = s.inheritance ? '↳ ' : baseSchemeIds?.has(s.id) ? '📌 ' : '';
              return { label: `${prefix}${s.name}`, value: s.id };
            })}
            aria-label="选择方案"
          />
          <Dropdown menu={schemeMenu} trigger={['click']}>
            <Tooltip title="重命名或删除方案">
              <Button size="small" icon={<EditOutlined />} aria-label="方案管理" />
            </Tooltip>
          </Dropdown>
        </Space.Compact>
        <Segmented
          size="small"
          value={workspaceMode}
          onChange={(v) => onModeChange(v as CargoWorkspaceMode)}
          options={[
            { label: '设计', value: 'design' },
            { label: '容积测算', value: 'estimate' },
            { label: '演示', value: 'demo' },
            { label: '对比', value: 'compare' },
          ]}
        />
        {workspaceMode !== 'compare' && workspaceMode !== 'estimate' && (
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

      <Space className="cargo-setup-actions" size={4} wrap>
        {saveLabel && (
          <span
            className={`text-caption mr-1 ${saveStatus === 'error' ? 'text-danger' : 'text-3'}`}
          >
            {saveLabel}
          </span>
        )}
        {workspaceMode === 'design' && (
          <>
            <Tooltip title="撤销">
              <Button size="small" aria-label="撤销" icon={<UndoOutlined />} disabled={!canUndo} onClick={onUndo} />
            </Tooltip>
            <Tooltip title="重做">
              <Button size="small" aria-label="重做" icon={<RedoOutlined />} disabled={!canRedo} onClick={onRedo} />
            </Tooltip>
            <Button className="cargo-new" size="small" icon={<ImportOutlined />} onClick={onOpenImport}>
              新建/导入
            </Button>
          </>
        )}
        {playingViews && (
          <Button size="small" icon={<PauseCircleOutlined />} onClick={onTogglePlayViews}>
            停止播放
          </Button>
        )}
        <Dropdown menu={{ items: moreItems }} trigger={['click']}>
          <Button size="small" aria-label="更多操作">更多 <DownOutlined /></Button>
        </Dropdown>
        <ExportActionButton
          size="small"
          items={exportItems}
        />
      </Space>

      <Modal
        open={nameModal !== null}
        title={
          nameModal?.mode === 'create-project'
            ? '新建项目'
            : nameModal?.mode === 'rename-project'
              ? '重命名项目'
              : '重命名方案'
        }
        okText="确定"
        cancelText="取消"
        okButtonProps={{ disabled: !nameModal?.value.trim() }}
        onOk={handleSubmitNameModal}
        onCancel={() => setNameModal(null)}
        destroyOnHidden
      >
        <Input
          autoFocus
          value={nameModal?.value ?? ''}
          placeholder={
            nameModal?.mode === 'create-project'
              ? '如：T5 试制货箱'
              : '请输入名称'
          }
          onChange={(e) =>
            setNameModal((prev) => (prev ? { ...prev, value: e.target.value } : null))
          }
          onPressEnter={handleSubmitNameModal}
        />
      </Modal>

      <Modal
        open={deleteConfirmOpen}
        title="删除当前方案"
        okText="删除"
        okButtonProps={{ danger: true }}
        cancelText="取消"
        onOk={() => {
          if (activeScheme) onDeleteScheme?.(activeScheme.id);
          setDeleteConfirmOpen(false);
        }}
        onCancel={() => setDeleteConfirmOpen(false)}
      >
        <span className="text-body text-2">
          确认删除方案「{activeScheme?.name}」？删除后无法撤销。
        </span>
      </Modal>
    </div>
  );
}
