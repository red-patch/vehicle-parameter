import { useState } from 'react';
import { Button, InputNumber, Segmented, Select, Switch, Tooltip } from 'antd';
import { LockOutlined, UnlockOutlined } from '@ant-design/icons';
import { BODY_TYPE_META } from '../engine/presets';
import type { BodyType, ChassisLockMode, VehicleParams, VolumeSolveAxis } from '../types';

interface ConstraintControlsProps {
  params: VehicleParams;
  onCommitChange: (key: keyof VehicleParams, value: number | string | boolean | null) => void;
  onSolveTargetVolume: (targetVolumeM3: number) => void;
}

const BODY_TYPE_OPTIONS = (Object.keys(BODY_TYPE_META) as BodyType[]).map(k => ({
  value: k,
  label: BODY_TYPE_META[k].label,
}));

/**
 * 几何域顶部策略盒：
 * - 上装形态（切换联动壁厚与功耗）
 * - 纵向底盘锁定（锁底盘长 / 锁前后悬）+ 外廓红线锁
 * - 目标内空容积反推（指定调节轴向）
 */
const ConstraintControls = ({
  params,
  onCommitChange,
  onSolveTargetVolume,
}: ConstraintControlsProps) => {
  const [editingVol, setEditingVol] = useState<number | null>(null);
  const displayedVol = editingVol ?? params.innerCargoVolume;

  const handleApplyVolume = () => {
    const val = editingVol ?? params.innerCargoVolume;
    setEditingVol(null);
    if (val != null && !Number.isNaN(val) && val > 0) {
      onSolveTargetVolume(val);
    }
  };

  return (
    <div
      className="rounded-lg border border-default p-2.5 flex flex-col gap-2"
      style={{ background: 'var(--surface-3)' }}
    >
      {/* 上装形态 */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-2 font-medium shrink-0" style={{ fontSize: 'var(--fs-aux)' }}>
          上装形态
        </span>
        <Select
          size="small"
          value={params.bodyType}
          options={BODY_TYPE_OPTIONS}
          onChange={v => onCommitChange('bodyType', v)}
          style={{ width: 158 }}
        />
      </div>

      {/* 底盘锁定策略 + 外廓锁 */}
      <div className="flex items-center justify-between gap-2">
        <Tooltip title="锁底盘长：改轴距自动重算后悬；锁前后悬：改轴距同步伸长底盘">
          <span className="text-2 font-medium shrink-0" style={{ fontSize: 'var(--fs-aux)' }}>
            底盘约束
          </span>
        </Tooltip>
        <Segmented
          size="small"
          value={params.chassisLockMode}
          onChange={v => onCommitChange('chassisLockMode', v as ChassisLockMode)}
          options={[
            { label: '锁底盘长', value: 'lockLength' },
            { label: '锁前后悬', value: 'lockOverhangs' },
          ]}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <Tooltip title="开启后增加智驾前舱长或间隙时，自动回退货厢长以保住整车总长红线">
          <span className="text-2 flex items-center gap-1" style={{ fontSize: 'var(--fs-aux)' }}>
            {params.lockEnvelope ? (
              <LockOutlined style={{ color: 'var(--brand)' }} />
            ) : (
              <UnlockOutlined className="text-3" />
            )}
            锁定外廓总长红线
          </span>
        </Tooltip>
        <Switch
          size="small"
          checked={params.lockEnvelope}
          onChange={checked => onCommitChange('lockEnvelope', checked)}
        />
      </div>

      {/* 目标容积反推 */}
      <div className="pt-1.5 border-t border-default flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
            目标容积反推
          </span>
          <Select
            size="small"
            value={params.volumeSolveAxis}
            onChange={v => onCommitChange('volumeSolveAxis', v as VolumeSolveAxis)}
            options={[
              { label: '调厢长', value: 'length' },
              { label: '调车高', value: 'height' },
              { label: '调厢宽', value: 'width' },
            ]}
            style={{ width: 82 }}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <InputNumber
            size="small"
            min={0.8}
            max={20}
            step={0.5}
            value={displayedVol}
            onChange={v => setEditingVol(v)}
            onPressEnter={handleApplyVolume}
            style={{ flex: 1 }}
            suffix="m³"
          />
          <Button size="small" type="primary" onClick={handleApplyVolume}>
            反推尺寸
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ConstraintControls;
