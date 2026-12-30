import { Button, Checkbox, Popover, Segmented, Tooltip } from 'antd';
import { AimOutlined, DownOutlined } from '@ant-design/icons';
import type { DockViewMode } from './DockTopBar';

interface Props {
  view: DockViewMode;
  onView: (view: DockViewMode) => void;
  xray: boolean;
  trajectory: boolean;
  dimensions: boolean;
  measuring: boolean;
  onXray: (enabled: boolean) => void;
  onTrajectory: (enabled: boolean) => void;
  onDimensions: (enabled: boolean) => void;
  onMeasure: (enabled: boolean) => void;
}

export function DockViewTools(props: Props) {
  return (
    <div
      className="dock-view-tools absolute top-2.5 left-2.5 flex items-center gap-1 p-1 rounded-md border border-default"
      style={{ background: 'var(--surface-elevated)', zIndex: 'var(--z-sticky)' }}
    >
      <Segmented
        aria-label="月台视图"
        size="small"
        value={props.view}
        onChange={(v) => props.onView(v as DockViewMode)}
        options={[
          { label: '3D', value: '3d' },
          { label: '侧视', value: 'side' },
          { label: '俯视', value: 'top' },
        ]}
      />
      {props.view === '3d' && (
        <>
          <Popover
            trigger="click"
            placement="bottom"
            content={
              <div className="flex flex-col gap-2">
                <Checkbox checked={props.xray} onChange={(e) => props.onXray(e.target.checked)}>透视墙体和车厢</Checkbox>
                <Checkbox checked={props.trajectory} onChange={(e) => props.onTrajectory(e.target.checked)}>运动轨迹与止步线</Checkbox>
                <Checkbox checked={props.dimensions} onChange={(e) => props.onDimensions(e.target.checked)}>尺寸标尺</Checkbox>
              </div>
            }
          >
            <Button size="small" type="text">显示 <DownOutlined /></Button>
          </Popover>
          <Tooltip title="选择两点测量距离、高差和坡度">
            <Button
              size="small"
              aria-pressed={props.measuring}
              type={props.measuring ? 'primary' : 'text'}
              icon={<AimOutlined />}
              onClick={() => props.onMeasure(!props.measuring)}
            >
              {props.measuring ? '退出测距' : '测距'}
            </Button>
          </Tooltip>
        </>
      )}
    </div>
  );
}
