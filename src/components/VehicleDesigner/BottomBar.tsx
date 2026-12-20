import { useState } from 'react';
import { Button, Checkbox, Dropdown, Input, Modal, Tooltip } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DiffOutlined,
  EditOutlined,
  MoreOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import type { SavedConfig } from './types';

/** 与 Canvas/cadTheme.ts SLOT_COLORS 保持一致 */
const SLOT_DOT_COLORS = ['var(--brand)', 'var(--danger)', 'var(--success)', 'var(--warning)'];

interface BottomBarProps {
  savedConfigs: SavedConfig[];
  selectedSlots: SavedConfig[];
  onLoadConfig: (config: SavedConfig) => void;
  onToggleOverlay: (config: SavedConfig) => void;
  onRenameConfig: (id: number, newName: string) => void;
  onDuplicateConfig: (config: SavedConfig) => void;
  onDeleteConfig: (id: number) => void;
  onSaveCurrent: () => void;
  onOpenCompare: () => void;
  getSlotIndex: (configId: number) => number;
  maxSlots?: number;
}

const BottomBar = ({
  savedConfigs,
  selectedSlots,
  onLoadConfig,
  onToggleOverlay,
  onRenameConfig,
  onDuplicateConfig,
  onDeleteConfig,
  onSaveCurrent,
  onOpenCompare,
  getSlotIndex,
  maxSlots = 4,
}: BottomBarProps) => {
  const [editingConfig, setEditingConfig] = useState<SavedConfig | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const submitRename = () => {
    if (editingConfig && renameDraft.trim()) {
      onRenameConfig(editingConfig.id, renameDraft);
    }
    setEditingConfig(null);
  };

  return (
    <>
      <div
        className="flex items-center gap-2 px-3 py-1.5 border-t border-default shrink-0"
        style={{ background: 'var(--surface-2)', minHeight: 38 }}
      >
        <Button type="primary" size="small" icon={<PlusOutlined />} onClick={onSaveCurrent}>
          保存快照
        </Button>

        <div className="w-px h-5 bg-[var(--border-default)] shrink-0" />

        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto min-w-0">
          {savedConfigs.length === 0 ? (
            <span className="text-3 whitespace-nowrap px-1" style={{ fontSize: 'var(--fs-aux)' }}>
              暂无快照 — 点击「保存快照」留存多套方案，支持画布叠加与指标对比
            </span>
          ) : (
            savedConfigs.map(config => {
              const slotIdx = getSlotIndex(config.id);
              const isOverlay = slotIdx > 0;
              const isFull = !isOverlay && selectedSlots.length >= maxSlots;
              const dotColor = isOverlay
                ? SLOT_DOT_COLORS[(slotIdx - 1) % SLOT_DOT_COLORS.length]
                : undefined;

              return (
                <div
                  key={config.id}
                  className="flex items-center gap-1 px-2 py-0.5 rounded-md border shrink-0 transition-colors"
                  style={{
                    background: isOverlay ? 'var(--brand-weak)' : 'var(--surface-3)',
                    borderColor: isOverlay ? 'var(--brand-border)' : 'var(--border-default)',
                    maxWidth: 210,
                  }}
                >
                  {dotColor && (
                    <span
                      className="inline-block rounded-full shrink-0"
                      style={{ width: 7, height: 7, backgroundColor: dotColor }}
                    />
                  )}

                  <Tooltip title={`单击切换预览「${config.name}」（可随时 ⌘Z 撤销）`}>
                    <button
                      type="button"
                      onClick={() => onLoadConfig(config)}
                      className="text-1 hover:text-brand truncate text-left bg-transparent border-0 p-0 cursor-pointer"
                      style={{ fontSize: 'var(--fs-aux)', maxWidth: 112 }}
                    >
                      {config.name}
                    </button>
                  </Tooltip>

                  <Tooltip
                    title={
                      isOverlay
                        ? '取消画布叠加与对比'
                        : isFull
                          ? `最多同时叠加 ${maxSlots} 个方案`
                          : '勾选叠加对比'
                    }
                  >
                    <Checkbox
                      checked={isOverlay}
                      disabled={isFull}
                      onChange={() => onToggleOverlay(config)}
                      style={{ margin: 0 }}
                    />
                  </Tooltip>

                  <Dropdown
                    trigger={['click']}
                    placement="topRight"
                    menu={{
                      items: [
                        { key: 'rename', icon: <EditOutlined />, label: '重命名' },
                        { key: 'duplicate', icon: <CopyOutlined />, label: '复制一份' },
                        { type: 'divider' },
                        { key: 'delete', icon: <DeleteOutlined />, label: '删除快照', danger: true },
                      ],
                      onClick: ({ key }) => {
                        if (key === 'rename') {
                          setEditingConfig(config);
                          setRenameDraft(config.name);
                        } else if (key === 'duplicate') {
                          onDuplicateConfig(config);
                        } else if (key === 'delete') {
                          onDeleteConfig(config.id);
                        }
                      },
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      icon={<MoreOutlined />}
                      className="text-3"
                      style={{ padding: '0 2px', minWidth: 18, height: 20 }}
                    />
                  </Dropdown>
                </div>
              );
            })
          )}
        </div>

        <div className="w-px h-5 bg-[var(--border-default)] shrink-0" />

        <div className="flex items-center gap-2 shrink-0">
          {selectedSlots.length > 0 && (
            <span className="text-3 tabular-nums" style={{ fontSize: 'var(--fs-caption)' }}>
              已叠加 {selectedSlots.length}/{maxSlots}
            </span>
          )}
          <Button size="small" icon={<DiffOutlined />} onClick={onOpenCompare}>
            指标对比
          </Button>
        </div>
      </div>

      <Modal
        title="重命名设计快照"
        open={Boolean(editingConfig)}
        onOk={submitRename}
        onCancel={() => setEditingConfig(null)}
        okText="确定"
        cancelText="取消"
        destroyOnHidden
        width={380}
      >
        <Input
          value={renameDraft}
          onChange={e => setRenameDraft(e.target.value)}
          onPressEnter={submitRename}
          placeholder="输入新方案名称"
          autoFocus
        />
      </Modal>
    </>
  );
};

export default BottomBar;
