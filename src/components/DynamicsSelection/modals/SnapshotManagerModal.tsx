import React, { useState } from 'react';
import { Button, Empty, Input, Modal, Popconfirm, Space, Tag, message } from 'antd';
import {
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  FolderOpenOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import DataTable from '../../common/DataTable';
import { MODAL_TABLE_SCROLL_Y, compactPagination } from '../../common/tablePresets';
import type { DynamicsSnapshot } from '../useDynamicsSnapshots';

export interface SnapshotManagerModalProps {
  open: boolean;
  snapshots: DynamicsSnapshot[];
  maxSnapshots: number;
  onCancel: () => void;
  onSaveCurrent: (name: string) => void;
  onRestore: (id: string) => void;
  onRename: (id: string, nextName: string) => boolean;
  onDelete: (id: string) => boolean;
}

const SnapshotManagerModal: React.FC<SnapshotManagerModalProps> = ({
  open,
  snapshots,
  maxSnapshots,
  onCancel,
  onSaveCurrent,
  onRestore,
  onRename,
  onDelete,
}) => {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const handleSave = () => {
    onSaveCurrent(newName);
    setNewName('');
  };

  const handleCommitRename = (id: string) => {
    if (!editingName.trim()) {
      message.warning('存档名称不能为空');
      return;
    }
    const ok = onRename(id, editingName);
    if (ok) {
      setEditingId(null);
      setEditingName('');
      message.success('已更新存档名称');
    } else {
      message.error('重命名失败，请检查浏览器本地存储');
    }
  };

  const columns: ColumnsType<DynamicsSnapshot> = [
    {
      title: '存档名称',
      dataIndex: 'name',
      key: 'name',
      render: (name: string, row) => {
        if (editingId === row.id) {
          return (
            <div className="flex items-center gap-1">
              <Input
                size="small"
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                onPressEnter={() => handleCommitRename(row.id)}
                autoFocus
              />
              <Button
                size="small"
                type="primary"
                icon={<CheckOutlined />}
                onClick={() => handleCommitRename(row.id)}
              />
            </div>
          );
        }
        return (
          <div className="min-w-0">
            <div className="font-medium text-1 truncate">{name}</div>
            <div className="text-caption text-3 tabular-nums">
              {new Date(row.savedAt).toLocaleString('zh-CN', { hour12: false })}
            </div>
          </div>
        );
      },
    },
    {
      title: '主方案概要',
      key: 'summary',
      width: 240,
      render: (_, row) => {
        const p = row.workspace.vehiclePhysics;
        const gvw = p.curbWeightKg + p.payloadKg;
        const packKwh = row.workspace.batteryRange?.selectedPackKwh;
        return (
          <div className="text-caption text-2 tabular-nums">
            {p.driveType} · {(gvw / 1000).toFixed(2)}t · {p.motorPeakPowerKw}kW
            {packKwh ? ` · ${packKwh}kWh` : ''}
          </div>
        );
      },
    },
    {
      title: '对标实车',
      key: 'benchmarks',
      width: 96,
      render: (_, row) => (
        <Tag className="m-0 tabular-nums">{row.benchmarks.length} 款</Tag>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 170,
      render: (_, row) => (
        <Space size={4}>
          <Button
            size="small"
            type="link"
            icon={<FolderOpenOutlined />}
            onClick={() => onRestore(row.id)}
          >
            恢复
          </Button>
          <Button
            size="small"
            type="text"
            icon={<EditOutlined />}
            onClick={() => {
              setEditingId(row.id);
              setEditingName(row.name);
            }}
          />
          <Popconfirm
            title="确认删除该研究存档？"
            onConfirm={() => {
              if (onDelete(row.id)) {
                message.success('已删除存档');
              }
            }}
            okText="删除"
            cancelText="取消"
          >
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Modal
      title={`本地研究存档管理（${snapshots.length} / ${maxSnapshots}）`}
      open={open}
      width={780}
      onCancel={onCancel}
      footer={null}
      destroyOnHidden
    >
      <div className="flex flex-col gap-3">
        <div className="text-caption text-3">
          存档按值保存当前工作台全部参数（含动力制动与电池续航工况）、已引入对标实车与独立覆写层（绝不修改资产库文件）。最多保留 {maxSnapshots} 条，超出后自动按 FIFO 淘汰最旧存档；恢复存档记为 1 次原子撤销步。
        </div>

        <div className="flex items-center gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onPressEnter={handleSave}
            placeholder="输入研究方案名称（留空则按当前时间命名）"
            maxLength={60}
          />
          <Button type="primary" icon={<SaveOutlined />} onClick={handleSave}>
            保存当前状态
          </Button>
        </div>

        {snapshots.length === 0 ? (
          <Empty description="暂无本地研究存档，可在上方输入名称保存当前方案" />
        ) : (
          <DataTable<DynamicsSnapshot>
            rowKey="id"
            size="small"
            columns={columns}
            dataSource={snapshots}
            pagination={compactPagination()}
            scrollY={MODAL_TABLE_SCROLL_Y}
          />
        )}
      </div>
    </Modal>
  );
};

export default SnapshotManagerModal;
