import type { ReactNode } from 'react';
import { Button, Popover, Space } from 'antd';
import { SettingOutlined } from '@ant-design/icons';

interface Props {
  compact: boolean;
  fromSheet: ReactNode;
  styleSwitch: ReactNode;
  useCamera: ReactNode;
  projection: ReactNode;
  copy: ReactNode;
  position: ReactNode;
  annotations: ReactNode;
  transparent: ReactNode;
  chassis: ReactNode;
}

export function CargoViewTools(tools: Props) {
  const { fromSheet, styleSwitch, useCamera, projection, copy, position, annotations, transparent, chassis } = tools;
  if (!tools.compact) {
    return (
      <Space size={6} wrap>
        {fromSheet}{styleSwitch}{useCamera}{projection}{copy}{position}{annotations}{transparent}{chassis}
      </Space>
    );
  }
  return (
    <div className="cargo-touch-tools">
      {position}
      {styleSwitch}
      {copy || annotations}
      {(projection || copy) && <Popover
        trigger="click"
        placement="bottomRight"
        content={
          <div className="cargo-display-settings">
            {copy && annotations}
            {useCamera}{projection}{transparent}{chassis}
          </div>
        }
      >
        <Button icon={<SettingOutlined />}>显示</Button>
      </Popover>}
    </div>
  );
}
