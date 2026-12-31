import { Button, Dropdown, Segmented } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import type { CargoViewMode } from '../../utils/cargoBox';

const mainViews = [
  { label: '3D', value: '3d' },
  { label: '横剖', value: 'section_x' },
  { label: '纵剖', value: 'section_y' },
  { label: '水平剖', value: 'section_z' },
  { label: '汇总图纸', value: 'summary' },
];
const otherViews = [
  { label: '右视', key: 'right' },
  { label: '左视', key: 'left' },
  { label: '后视', key: 'rear' },
  { label: '前视', key: 'front' },
  { label: '俯视', key: 'top' },
  { label: '展开', key: 'unfold' },
];

export function CargoViewSwitch({ view, onChange }: { view: CargoViewMode; onChange: (v: CargoViewMode) => void }) {
  const other = otherViews.find((v) => v.key === view);
  return (
    <div className="cargo-view-switch flex items-center gap-1.5">
      <Segmented
        size="small"
        aria-label="货箱视图"
        value={view}
        options={mainViews}
        onChange={(key) => onChange(key as CargoViewMode)}
      />
      <Dropdown
        trigger={['click']}
        menu={{ items: otherViews, selectedKeys: [view], onClick: ({ key }) => onChange(key as CargoViewMode) }}
      >
        <Button size="small" aria-label="其他视图" color={other ? 'primary' : 'default'} variant="outlined">
          {other?.label ?? <>其他<span className="cargo-other-label">视图</span></>} <DownOutlined />
        </Button>
      </Dropdown>
    </div>
  );
}
