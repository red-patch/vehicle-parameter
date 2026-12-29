// 左侧参数栏：默认「高频调参」（8–10 个核心旋钮 + 滑块），可切「完整建场」（SearchInput 搜索 + 32px 单行色点 + 分组去重）

import React, { useMemo, useState } from 'react';
import { Button, Collapse, Input, InputNumber, Segmented, Select, Space, Switch } from 'antd';
import SearchInput from '../common/SearchInput';
import type {
  DataQuality,
  DockFitEvaluation,
  DockFitScenario,
  DockParamGroup,
  EquipmentType,
  TailgateKinematicsMode,
  TailgateStowMode,
} from '../../utils/dockFit/types';
import CompactParamRow from './CompactParamRow';
import { MechanismFields } from './MechanismFields';
import NotchFields from './NotchFields';
import QuickParamsView from './QuickParamsView';
import { RampFields } from './RampFields';
import RearDoorFields from './RearDoorFields';

interface ParameterSidebarProps {
  scenario: DockFitScenario;
  evaluation: DockFitEvaluation;
  focusedFieldKey: string | null;
  activeGroupSignal?: { group: string; seq: number } | null;
  onFocusField: (key: string | null) => void;
  onChange: (updater: (prev: DockFitScenario) => DockFitScenario) => void;
}

const QUALITY_OPTIONS: Array<{ label: string; value: DataQuality }> = [
  { label: '实测', value: 'measured' },
  { label: '估算', value: 'estimated' },
  { label: '未知', value: 'unknown' },
];

const ParameterSidebar: React.FC<ParameterSidebarProps> = ({
  scenario,
  evaluation,
  focusedFieldKey,
  activeGroupSignal,
  onFocusField,
  onChange,
}) => {
  const [sidebarMode, setSidebarMode] = useState<'quick' | 'full'>('quick');
  const [searchText, setSearchText] = useState('');
  const [activeKeys, setActiveKeys] = useState<string[]>(
    scenario.scenarioType === 'C_slot' ? ['ramp', 'vehicle_gate'] : ['bay_deck', 'vehicle_gate'],
  );
  const [lastHandledSeq, setLastHandledSeq] = useState(0);

  // 响应 3D 点击部件反向定位（避免在 effect 里同步 setState）
  if (activeGroupSignal && activeGroupSignal.seq !== lastHandledSeq) {
    setLastHandledSeq(activeGroupSignal.seq);
    setSidebarMode('full');
    setActiveKeys((prev) =>
      prev.includes(activeGroupSignal.group) ? prev : [...prev, activeGroupSignal.group],
    );
  }

  const setFieldQuality = (key: string, quality: DataQuality) => {
    onChange((prev) => ({
      ...prev,
      fieldMeta: { ...prev.fieldMeta, [key]: { ...prev.fieldMeta[key], quality } },
    }));
  };

  const setGroupQuality = (group: DockParamGroup, quality: DataQuality) => {
    onChange((prev) => ({
      ...prev,
      groupQuality: { ...prev.groupQuality, [group]: quality },
    }));
  };

  const applySceneQuality = (quality: DataQuality) => {
    onChange((prev) => ({ ...prev, defaultQuality: quality, groupQuality: {}, fieldMeta: {} }));
  };

  const jumpToFullGroup = (groupKey: string) => {
    setSidebarMode('full');
    setActiveKeys((prev) => (prev.includes(groupKey) ? prev : [...prev, groupKey]));
  };

  const renderGroupHeader = (title: string, group: DockParamGroup) => (
    <div className="flex items-center justify-between w-full pr-1">
      <span className="font-medium text-1" style={{ fontSize: 'var(--fs-caption)' }}>
        {title}
      </span>
      <Select
        size="small"
        variant="borderless"
        value={scenario.groupQuality[group] ?? scenario.defaultQuality}
        options={QUALITY_OPTIONS}
        onChange={(q) => setGroupQuality(group, q)}
        onClick={(e) => e.stopPropagation()}
        style={{ width: 60 }}
      />
    </div>
  );

  const kw = searchText.trim().toLowerCase();
  const match = (text: string) => !kw || text.toLowerCase().includes(kw);

  const numRow = (
    fieldKey: string,
    label: string,
    value: number | null,
    opts: {
      unit?: string;
      step?: number;
      min?: number;
      max?: number;
      onChange: (v: number | null) => void;
    },
  ) =>
    match(label) || match(fieldKey) ? (
      <CompactParamRow
        key={fieldKey}
        fieldKey={fieldKey}
        label={label}
        value={value}
        unit={opts.unit}
        step={opts.step}
        min={opts.min}
        max={opts.max}
        scenario={scenario}
        focused={focusedFieldKey === fieldKey}
        onFocus={onFocusField}
        onValueChange={opts.onChange}
        onQualityChange={(q) => setFieldQuality(fieldKey, q)}
      />
    ) : null;

  const collapseItems = useMemo(() => {
    const direct = scenario.scenarioType === 'E_direct_floor';
    const items: Array<{ key: string; label: React.ReactNode; children: React.ReactNode; keywords: string }> = [
      {
        key: 'bay_deck',
        keywords: scenario.scenarioType === 'D_plain_dock' ? '月台 水泥台 高度' : '月台 主板 板舌 宽度 退距 坡角 承载 翻转',
        label: renderGroupHeader(
          scenario.scenarioType === 'D_plain_dock' ? '固定水泥月台' : '月台 · 主板 · 板舌',
          scenario.scenarioType === 'D_plain_dock' ? 'bay' : 'deck',
        ),
        children: (
          <div className="space-y-0.5">
            {numRow('bay.dockHeightMm', '月台高度', scenario.bay.dockHeightMm, {
              min: 400, max: 2000, onChange: (v) => onChange((p) => ({ ...p, bay: { ...p.bay, dockHeightMm: v } })),
            })}
            {scenario.scenarioType !== 'D_plain_dock' && (
              <>
                {numRow('deck.lengthMm', '主板长度', scenario.deck.lengthMm, {
                  min: 800, max: 4000, onChange: (v) => onChange((p) => ({ ...p, deck: { ...p.deck, lengthMm: v } })),
                })}
                {numRow('deck.setbackMm', '水平退距', scenario.deck.setbackMm, {
                  min: 0, max: 1200, onChange: (v) => onChange((p) => ({ ...p, deck: { ...p.deck, setbackMm: v } })),
                })}
                {numRow('deck.pitchDeg', '主板坡角', scenario.deck.pitchDeg, {
                  unit: '°', step: 0.5, min: -20, max: 20, onChange: (v) => onChange((p) => ({ ...p, deck: { ...p.deck, pitchDeg: v } })),
                })}
                {match('承载') && (
                  <div className="flex items-center justify-between px-1.5 h-7" style={{ fontSize: 'var(--fs-caption)' }}>
                    <span className="text-2">主板承载姿态已确认</span>
                    <Switch
                      size="small"
                      checked={scenario.deck.supportVerified}
                      onChange={(checked) => onChange((p) => ({ ...p, deck: { ...p.deck, supportVerified: checked } }))}
                    />
                  </div>
                )}
                {numRow('lip.lengthMm', '板舌长度', scenario.lip.lengthMm, {
                  min: 100, max: 1000, onChange: (v) => onChange((p) => ({ ...p, lip: { ...p.lip, lengthMm: v } })),
                })}
                {direct && numRow('lip.widthMm', '板舌宽度', scenario.lip.widthMm, {
                  min: 100, max: 5000, onChange: (v) => onChange((p) => ({ ...p, lip: { ...p.lip, widthMm: v } })),
                })}
                {numRow('lip.flipAngleDeg', '板舌翻转角', scenario.lip.flipAngleDeg, {
                  unit: '°', step: 5, min: -95, max: 10, onChange: (v) => onChange((p) => ({ ...p, lip: { ...p.lip, flipAngleDeg: v } })),
                })}
              </>
            )}
          </div>
        ),
      },
      {
        key: 'vehicle_gate',
        keywords: direct ? '车辆 货台 停车 后门 净宽' : '车辆 货台 停车 尾板 升降 倾角 四连杆 收纳',
        label: direct ? renderGroupHeader('车辆 · 货台', 'vehicle') : renderGroupHeader('车辆 · 液压尾板', 'tailgate'),
        children: (
          <div className="space-y-0.5">
            {numRow('vehicle.cargoFloorHeightMm', '货台高度', scenario.vehicle.cargoFloorHeightMm, {
              min: 400, max: 2000, onChange: (v) => onChange((p) => ({ ...p, vehicle: { ...p.vehicle, cargoFloorHeightMm: v } })),
            })}
            {numRow('vehicle.parkingDistanceMm', '停车距离 X', scenario.vehicle.parkingDistanceMm, {
              min: 0, max: 4000, onChange: (v) => onChange((p) => ({ ...p, vehicle: { ...p.vehicle, parkingDistanceMm: v } })),
            })}
            {direct && numRow('vehicle.rearDoorClearWidthMm', '后门净宽', scenario.vehicle.rearDoorClearWidthMm, {
              min: 100, max: 5000, onChange: (v) => onChange((p) => ({ ...p, vehicle: { ...p.vehicle, rearDoorClearWidthMm: v } })),
            })}
            {!direct && <>
            {numRow('tailgate.lengthMm', '尾板长度', scenario.tailgate.lengthMm, {
              min: 600, max: 2800, onChange: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, lengthMm: v } })),
            })}
            {numRow('tailgate.widthMm', '尾板宽度', scenario.tailgate.widthMm, {
              min: 1000, max: 2800, onChange: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, widthMm: v } })),
            })}
            {numRow('tailgate.liftOffsetMm', '尾板升降量', scenario.tailgate.liftOffsetMm, {
              min: -1200, max: 300, onChange: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, liftOffsetMm: v } })),
            })}
            {numRow('tailgate.pitchDeg', scenario.scenarioType !== 'B_tailgate_on_deck' || scenario.tailgate.manualLanding ? '工作倾角' : '备用倾角', scenario.tailgate.pitchDeg, {
              unit: '°', step: 0.5, min: -25, max: 25, onChange: (v) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, pitchDeg: v } })),
            })}
            {match('运动学模板') && (
              <div className="space-y-1 px-1.5 pt-1" style={{ fontSize: 'var(--fs-caption)' }}>
                <Select
                  size="small"
                  className="w-full"
                  value={scenario.tailgate.kinematicsMode}
                  onChange={(v: TailgateKinematicsMode) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, kinematicsMode: v } }))}
                  options={[
                    { label: '悬臂四连杆（圆弧）', value: 'cantilever_four_bar' },
                    { label: '垂直直轨（纯竖直）', value: 'vertical_rail' },
                  ]}
                />
                <Select
                  size="small"
                  className="w-full"
                  value={scenario.tailgate.stowMode}
                  onChange={(v: TailgateStowMode) => onChange((p) => ({ ...p, tailgate: { ...p.tailgate, stowMode: v } }))}
                  options={[
                    { label: '竖直贴尾-悬臂式', value: 'vertical_cantilever' },
                    { label: '底挂折叠-内藏式', value: 'underbody_fold' },
                  ]}
                />
              </div>
            )}
            </>}
          </div>
        ),
      },
      {
        key: 'ramp',
        keywords: '登高台 双钢台 尾板槽 槽深 槽宽 槽高 降板 轮距 后悬',
        label: renderGroupHeader(direct ? '登高台与轮组' : '双钢台与尾板槽', 'bay'),
        children: <RampFields scenario={scenario} change={(next) => onChange(() => next)} />,
      },
      {
        key: 'mechanism',
        keywords: '机构 摆角 臂长 铰点 收纳 限位',
        label: renderGroupHeader('尾板机构与角度', 'tailgate'),
        children: <MechanismFields scenario={scenario} onChange={onChange} />,
      },
      ...(scenario.scenarioType !== 'D_plain_dock'
        ? [
            {
              key: 'notch',
              keywords: '缺口 肩台 斜切 直角 侧隙 加强筋',
              label: renderGroupHeader('尾板缺口反算', 'tailgate'),
              children: <NotchFields scenario={scenario} evaluation={evaluation} change={(next) => onChange(() => next)} />,
            },
          ]
        : []),
      {
        key: 'bumper_door',
        keywords: '防撞块 净距 突出 后门 对开门 卷帘门 90 270 仓内 临界角 温控 照片 备注',
        label: renderGroupHeader('防撞块 · 后门 · 备注', 'bumper'),
        children: (
          <div className="space-y-0.5">
            {numRow('bumper.innerGapMm', '防撞块净距', scenario.bumper.innerGapMm, {
              min: 1000, max: 3000, onChange: (v) => onChange((p) => ({ ...p, bumper: { ...p.bumper, innerGapMm: v } })),
            })}
            {numRow('bumper.protrusionMm', '防撞块突出', scenario.bumper.protrusionMm, {
              min: 0, max: 600, onChange: (v) => onChange((p) => ({ ...p, bumper: { ...p.bumper, protrusionMm: v } })),
            })}
            <RearDoorFields scenario={scenario} evaluation={evaluation} onChange={onChange} />
            <div className="px-1.5 pt-1" style={{ fontSize: 'var(--fs-caption)' }}>
              <Input.TextArea
                rows={2}
                value={scenario.bay.photoNote}
                onChange={(e) => onChange((p) => ({ ...p, bay: { ...p.bay, photoNote: e.target.value } }))}
                placeholder="照片引用纯文本备注（不入库）"
              />
            </div>
          </div>
        ),
      },
      {
        key: 'equipment',
        keywords: '地牛 手推车 通行 轮径 轴距 间隙',
        label: renderGroupHeader('通行设备与限值', 'equipment'),
        children: (
          <div className="space-y-1 px-1" style={{ fontSize: 'var(--fs-caption)' }}>
            <Select
              size="small"
              className="w-full"
              value={scenario.equipment.type}
              onChange={(v: EquipmentType) => {
                const presets: Record<EquipmentType, { label: string; d: number; wb: number; gc: number }> = {
                  manual_pallet_jack: { label: '手动地牛（常规）', d: 80, wb: 1150, gc: 32 },
                  electric_pallet_jack: { label: '电动地牛（常规）', d: 82, wb: 1180, gc: 35 },
                  hand_cart: { label: '手推车', d: 125, wb: 800, gc: 60 },
                };
                const p0 = presets[v];
                onChange((p) => ({
                  ...p,
                  equipment: { ...p.equipment, type: v, label: p0.label, wheelDiameterMm: p0.d, wheelbaseMm: p0.wb, groundClearanceMm: p0.gc },
                }));
              }}
              options={[
                { label: '手动地牛', value: 'manual_pallet_jack' },
                { label: '电动地牛', value: 'electric_pallet_jack' },
                { label: '手推车', value: 'hand_cart' },
              ]}
            />
            <div className="grid grid-cols-3 gap-1.5">
              <div><div className="text-3">轮径</div><InputNumber size="small" className="w-full" value={scenario.equipment.wheelDiameterMm} onChange={(v) => typeof v === 'number' && onChange((p) => ({ ...p, equipment: { ...p.equipment, wheelDiameterMm: v } }))} /></div>
              <div><div className="text-3">轴距</div><InputNumber size="small" className="w-full" value={scenario.equipment.wheelbaseMm} onChange={(v) => typeof v === 'number' && onChange((p) => ({ ...p, equipment: { ...p.equipment, wheelbaseMm: v } }))} /></div>
              <div><div className="text-3">间隙</div><InputNumber size="small" className="w-full" value={scenario.equipment.groundClearanceMm} onChange={(v) => typeof v === 'number' && onChange((p) => ({ ...p, equipment: { ...p.equipment, groundClearanceMm: v } }))} /></div>
            </div>
          </div>
        ),
      },
    ];

    return items.filter((it) => !(direct && ['mechanism', 'notch'].includes(it.key)) && it.keywords.toLowerCase().includes(kw));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario, evaluation, focusedFieldKey, kw]);

  return (
    <div
      className="w-[276px] shrink-0 border-r border-default flex flex-col min-h-0"
      style={{ background: 'var(--surface-sidebar)' }}
      onMouseLeave={(e) => {
        if (!e.currentTarget.contains(document.activeElement)) {
          onFocusField(null);
        }
      }}
    >
      <div className="p-2 border-b border-default space-y-1.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <Input
            size="small"
            value={scenario.name}
            onChange={(e) => onChange((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="场景名称"
            className="flex-1"
          />
          <Space size={2} className="shrink-0">
            <Button
              size="small"
              type={scenario.defaultQuality === 'estimated' ? 'primary' : 'default'}
              onClick={() => applySceneQuality('estimated')}
            >
              估
            </Button>
            <Button
              size="small"
              type={scenario.defaultQuality === 'measured' ? 'primary' : 'default'}
              onClick={() => applySceneQuality('measured')}
            >
              实
            </Button>
          </Space>
        </div>

        <Segmented
          block
          size="small"
          value={sidebarMode}
          onChange={(v) => setSidebarMode(v as 'quick' | 'full')}
          options={[
            { label: '高频调参', value: 'quick' },
            { label: '完整建场', value: 'full' },
          ]}
        />

        {sidebarMode === 'full' && (
          <SearchInput
            width="fluid"
            placeholder="筛选参数分组或名称…"
            value={searchText}
            onChange={setSearchText}
          />
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-1.5">
        {sidebarMode === 'quick' ? (
          <QuickParamsView
            scenario={scenario}
            evaluation={evaluation}
            focusedFieldKey={focusedFieldKey}
            onFocusField={onFocusField}
            onSetQuality={setFieldQuality}
            onChange={onChange}
            onJumpFullGroup={jumpToFullGroup}
          />
        ) : (
          <Collapse
            size="small"
            activeKey={kw ? collapseItems.map((i) => i.key) : activeKeys}
            onChange={(keys) => setActiveKeys(Array.isArray(keys) ? keys : [keys])}
            items={collapseItems}
          />
        )}
      </div>
    </div>
  );
};

export default ParameterSidebar;
