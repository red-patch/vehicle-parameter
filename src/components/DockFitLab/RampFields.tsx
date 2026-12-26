import { InputNumber, Switch, Tooltip } from 'antd';
import { site, truck, motion, slotMode } from '../../utils/dockFit/ramp';
import { rampFields, slotFields } from '../../utils/dockFit/surveyFields';
import type { DockFitScenario } from '../../utils/dockFit/types';

// 严格去重：尾板升降量与入槽倾角统一归口到「车辆·液压尾板」分组，避免双处录入
export function RampFields({
  scenario: s,
  change,
}: {
  scenario: DockFitScenario;
  change: (s: DockFitScenario) => void;
}) {
  const isSlot = slotMode(s);
  const rampEnabled = isSlot || (s.bay.rampHeightMm ?? 0) > 0;
  const values = { bay: site(s), vehicle: truck(s), tailgate: motion(s) };

  const row = ([path, label, note, unit, min, max]: (typeof rampFields)[number]) => {
    const [group, key] = path.split('.') as [keyof typeof values, string];
    const v = Reflect.get(values[group], key);
    return (
      <label key={path} className="flex items-center justify-between gap-1 h-7 px-1">
        <Tooltip title={note} mouseEnterDelay={0.25}>
          <span className="truncate">
            {label}
            {unit === '°' ? ' °' : ''}
          </span>
        </Tooltip>
        <InputNumber
          aria-label={label}
          style={{ width: 84 }}
          size="small"
          min={min}
          max={max}
          step={unit === '°' ? 0.5 : 10}
          value={v}
          onChange={(n) => {
            if (n !== null) change({ ...s, [group]: { ...s[group], [key]: n } });
          }}
        />
      </label>
    );
  };

  return (
    <div className="space-y-1 text-2" style={{ fontSize: 'var(--fs-caption)' }}>
      {!isSlot && (
        <div className="flex items-center justify-between px-1 py-0.5">
          <span className="text-1 font-medium">启用双钢台</span>
          <Switch
            size="small"
            checked={rampEnabled}
            onChange={(checked) =>
              change({ ...s, bay: { ...s.bay, rampHeightMm: checked ? 200 : 0 } })
            }
          />
        </div>
      )}

      {rampEnabled && (
        <>
          <div className="text-3 px-1">长度单位 mm · 钢台高度填 0 关闭</div>
          {rampFields.map(row)}
          {row(['vehicle.rearOverhangMm', '后悬', '后轴中心到地板后缘的纵距', 'mm', 1, 5000])}
          {row(['vehicle.wheelRadiusMm', '车轮半径', '平地至轮心', 'mm', 50, 1000])}
        </>
      )}

      {isSlot && (
        <>
          <div className="pt-1.5 px-1 font-medium text-1">容纳槽与降板节点</div>
          {slotFields.map(row)}
          <div className="text-3 px-1">升降量与倾角请在「车辆 · 液压尾板」统一调整</div>
        </>
      )}
    </div>
  );
}
