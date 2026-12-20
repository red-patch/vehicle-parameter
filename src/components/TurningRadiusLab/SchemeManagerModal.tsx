import React, { useState } from 'react';
import { Button, Empty, Input, Modal, Popconfirm, Tag, message } from 'antd';
import { DeleteOutlined, FolderOpenOutlined, SaveOutlined } from '@ant-design/icons';
import {
  MAX_TURNING_SCHEMES,
  type TurningSchemeSnapshot,
} from './schemeStorage';
import { SCENARIO_META } from './types';

interface SchemeManagerModalProps {
  open: boolean;
  onClose: () => void;
  schemes: TurningSchemeSnapshot[];
  defaultName: string;
  onSave: (name: string, overwrite: boolean) => boolean;
  onLoad: (scheme: TurningSchemeSnapshot) => void;
  onDelete: (id: string) => void;
}

const SchemeManagerModal: React.FC<SchemeManagerModalProps> = ({
  open,
  onClose,
  schemes,
  defaultName,
  onSave,
  onLoad,
  onDelete,
}) => {
  const [schemeName, setSchemeName] = useState(defaultName);

  const handleSaveClick = () => {
    const trimmed = schemeName.trim();
    if (!trimmed) {
      message.warning('请输入方案名称');
      return;
    }
    const exists = schemes.some((s) => s.name === trimmed);
    if (exists) {
      Modal.confirm({
        title: `已存在同名方案「${trimmed}」`,
        content: '是否覆盖原方案？若需保留原方案，请点击取消并修改名称后另存。',
        okText: '覆盖保存',
        cancelText: '取消',
        onOk: () => {
          onSave(trimmed, true);
        },
      });
      return;
    }
    onSave(trimmed, false);
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={600}
      title={
        <div className="flex items-center gap-2">
          <SaveOutlined className="text-brand" />
          <span>转弯半径方案存档</span>
          <Tag className="m-0 font-mono text-caption">
            {schemes.length} / {MAX_TURNING_SCHEMES}
          </Tag>
        </div>
      }
    >
      <div className="space-y-4 pt-1">
        <div className="flex items-center gap-2">
          <Input
            placeholder="输入方案名称（如：园区2.3m轴距4WS对比）"
            value={schemeName}
            onChange={(e) => setSchemeName(e.target.value)}
            onPressEnter={handleSaveClick}
          />
          <Button type="primary" icon={<SaveOutlined />} onClick={handleSaveClick}>
            保存当前方案
          </Button>
        </div>

        <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
          {schemes.length === 0 ? (
            <Empty description="暂无已保存方案" />
          ) : (
            schemes.map((item) => (
              <div
                key={item.id}
                className="p-2.5 rounded-lg border border-default surface-inset flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-body font-semibold text-1 truncate">{item.name}</span>
                    <Tag className="m-0 text-[11px]">{SCENARIO_META[item.scenario].shortLabel}</Tag>
                    <Tag className="m-0 text-[11px]">
                      1+{item.competitors.length} 车
                    </Tag>
                  </div>
                  <div className="text-caption text-3 font-mono">
                    主车：{item.primaryVehicle.input.name} · 更新于{' '}
                    {new Date(item.updatedAt).toLocaleString('zh-CN')}
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-1">
                  <Button
                    size="small"
                    icon={<FolderOpenOutlined />}
                    onClick={() => {
                      onLoad(item);
                      onClose();
                    }}
                  >
                    载入
                  </Button>
                  <Popconfirm
                    title={`确定删除「${item.name}」？`}
                    onConfirm={() => onDelete(item.id)}
                    okText="删除"
                    cancelText="取消"
                  >
                    <Button size="small" danger type="text" icon={<DeleteOutlined />} />
                  </Popconfirm>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
};

export default SchemeManagerModal;
