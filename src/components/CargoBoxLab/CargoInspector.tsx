import { useState } from 'react';
import { Button, Divider, Input, InputNumber, Segmented, Select, Slider, Space, Switch, message } from 'antd';
import StatusDot from '../common/StatusDot';
import {
  adaptDoorForType,
  adaptDoorsPreservingLocked,
  applyCertaintyAwareAxisEdit,
  clampDoorToFace,
  convertDoorAnchor,
  cycleParamCertainty,
  getEntityCertaintySummary,
  getFaceDimensions,
  getParamCertainty,
  getQuickThicknessAndFrameKeys,
  isParamLocked,
  isParamUncertain,
  listLockedParams,
  listUncertainParams,
  previewDriveModeSwitch,
  resolveBoxGeometry,
  resolveOpeningUvBounds,
  setParamCertaintyBatch,
  type AxisKey,
  type CargoParamCertainty,
  type CargoScheme,
  type ChassisPreviewResult,
  type DoorOpening,
  type DoorType,
  type DriveMode,
  type HorizontalAnchor,
  type InternalMember,
  type MemberEndBinding,
  type MemberKind,
  type MemberSide,
  type ModelingBasis,
  type OpeningMetrics,
  type ResolvedBoxGeometry,
  type ValidationIssue,
  type VerticalAnchor,
  type WallFace,
} from '../../utils/cargoBox';
import { ParamCertaintyToggle } from './ParamCertaintyToggle';
import { ParamInferenceBanner } from './ParamInferenceBanner';
import type { SelectedEntity } from './useCargoBoxState';

interface CargoInspectorProps {
  scheme: CargoScheme;
  boxGeo: ResolvedBoxGeometry;
  openings: OpeningMetrics[];
  chassisResult: ChassisPreviewResult | null;
  issues: ValidationIssue[];
  selected: SelectedEntity;
  onUpdate: (fn: (prev: CargoScheme) => CargoScheme) => void;
  onSelect: (entity: SelectedEntity) => void;
  onMirrorDoor: (doorId: string) => void;
  onDuplicateDoor: (doorId: string) => void;
  onDistributeFace: (face: WallFace) => void;
}

const DOOR_TYPE_OPTIONS: Array<{ label: string; value: DoorType }> = [
  { label: '单开门', value: 'swing_single' },
  { label: '对开门', value: 'swing_double' },
  { label: '侧滑门', value: 'sliding' },
  { label: '卷帘门', value: 'roller' },
  { label: '上掀门', value: 'flip_up' },
  { label: '下翻门', value: 'drop_down' },
  { label: '飞翼门', value: 'gullwing' },
];

const MEMBER_KIND_OPTIONS: Array<{ label: string; value: MemberKind }> = [
  { label: '管货槽', value: 'cargo_rail' },
  { label: '防撞条', value: 'bumper_strip' },
  { label: '加强筋', value: 'rib' },
  { label: '立柱', value: 'pillar' },
  { label: '轮包', value: 'wheel_arch' },
  { label: '前壁凸起', value: 'front_bump' },
  { label: '顶梁', value: 'roof_beam' },
  { label: '蒸发器', value: 'evaporator' },
  { label: '门框内凸', value: 'frame_protrusion' },
  { label: '地板抬高', value: 'raised_floor' },
  { label: '隔断', value: 'partition' },
  { label: '自定义长方体', value: 'custom_box' },
  { label: '异形斜面（估算）', value: 'sloped_prism' },
];

function NumRow({
  label,
  value,
  onChange,
  min,
  max,
  step = 10,
  unit = 'mm',
  certainty = 'confirmed',
  onToggleCertainty,
}: {
  label: string;
  value: number | null;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  certainty?: CargoParamCertainty;
  onToggleCertainty?: () => void;
}) {
  const isLocked = certainty === 'locked';
  const isUnc = certainty === 'uncertain';
  return (
    <div
      className={`flex items-center justify-between gap-1.5 text-caption${isLocked ? ' cargo-param-locked-row' : isUnc ? ' cargo-param-uncertain-row' : ''}`}
    >
      <div className="flex items-center gap-1 min-w-0">
        {onToggleCertainty && (
          <ParamCertaintyToggle status={certainty} label={label} onToggle={onToggleCertainty} />
        )}
        <span
          className={`truncate ${
            isLocked ? 'text-brand font-medium' : isUnc ? 'text-warning-text font-medium' : 'text-2'
          }`}
        >
          {label}
        </span>
      </div>
      <InputNumber
        size="small"
        className="w-[122px] shrink-0"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={isLocked}
        addonAfter={unit}
        onChange={(v) => {
          if (typeof v === 'number' && Number.isFinite(v)) onChange(v);
        }}
      />
    </div>
  );
}

const EXTRA_H_ANCHOR_LABELS: Partial<Record<HorizontalAnchor, string>> = {
  outer_front: '距外前壁',
  outer_rear: '距外后壁',
  outer_left: '距左外壁',
  outer_right: '距右外壁',
};

const EXTRA_V_ANCHOR_LABELS: Partial<Record<VerticalAnchor, string>> = {
  outer_bottom: '距外底面',
  outer_top: '距外顶面',
};

function getFaceAxisMeta(face: WallFace, boxGeo: ResolvedBoxGeometry) {
  const innerL = Math.round(boxGeo.inner.length);
  const innerW = Math.round(boxGeo.inner.width);
  const innerH = Math.round(boxGeo.inner.height);
  if (face === 'left' || face === 'right') {
    return {
      hAxisLabel: 'X 向位置（前↔后）',
      hStartName: '前余',
      hEndName: '后余',
      hWidthLabel: '结构开口宽 (X)',
      hAnchorOptions: [
        { label: '距内前壁', value: 'front' as HorizontalAnchor },
        { label: '距内后壁', value: 'rear' as HorizontalAnchor },
        { label: '居中', value: 'center' as HorizontalAnchor },
      ],
      vAxisLabel: 'Z 向位置（底↔顶）',
      vStartName: '底余',
      vEndName: '顶余',
      vHeightLabel: '结构开口高 (Z)',
      vAnchorOptions: [
        { label: '距内地板', value: 'floor' as VerticalAnchor },
        { label: '距内顶板', value: 'roof' as VerticalAnchor },
        { label: '居中', value: 'center' as VerticalAnchor },
      ],
      normalText: face === 'left' ? 'Y 向：贴左侧壁 (0 mm)' : `Y 向：贴右侧壁 (${innerW} mm)`,
      showFloorHeight: true,
    };
  }
  if (face === 'rear' || face === 'front') {
    return {
      hAxisLabel: 'Y 向位置（左↔右）',
      hStartName: '左余',
      hEndName: '右余',
      hWidthLabel: '结构开口宽 (Y)',
      hAnchorOptions: [
        { label: '距左内壁', value: 'left' as HorizontalAnchor },
        { label: '距右内壁', value: 'right' as HorizontalAnchor },
        { label: '居中', value: 'center' as HorizontalAnchor },
      ],
      vAxisLabel: 'Z 向位置（底↔顶）',
      vStartName: '底余',
      vEndName: '顶余',
      vHeightLabel: '结构开口高 (Z)',
      vAnchorOptions: [
        { label: '距内地板', value: 'floor' as VerticalAnchor },
        { label: '距内顶板', value: 'roof' as VerticalAnchor },
        { label: '居中', value: 'center' as VerticalAnchor },
      ],
      normalText: face === 'front' ? 'X 向：贴前壁 (0 mm)' : `X 向：贴尾壁 (${innerL} mm)`,
      showFloorHeight: true,
    };
  }
  return {
    hAxisLabel: 'X 向位置（前↔后）',
    hStartName: '前余',
    hEndName: '后余',
    hWidthLabel: '结构开口长 (X)',
    hAnchorOptions: [
      { label: '距内前壁', value: 'front' as HorizontalAnchor },
      { label: '距内后壁', value: 'rear' as HorizontalAnchor },
      { label: '居中', value: 'center' as HorizontalAnchor },
    ],
    vAxisLabel: 'Y 向位置（左↔右）',
    vStartName: '左余',
    vEndName: '右余',
    vHeightLabel: '结构开口宽 (Y)',
    vAnchorOptions: [
      { label: '距左内壁', value: 'floor' as VerticalAnchor },
      { label: '距右内壁', value: 'roof' as VerticalAnchor },
      { label: '居中', value: 'center' as VerticalAnchor },
    ],
    normalText: `Z 向：贴顶壁 (${innerH} mm)`,
    showFloorHeight: false,
  };
}

export function CargoInspector({
  scheme,
  boxGeo,
  openings,
  chassisResult,
  issues,
  selected,
  onUpdate,
  onMirrorDoor,
  onDuplicateDoor,
  onDistributeFace,
}: CargoInspectorProps) {
  const [detailMode, setDetailMode] = useState<'basic' | 'detail'>('basic');
  const [linkDoorsOnBoxResize, setLinkDoorsOnBoxResize] = useState(true);
  const [pendingMode, setPendingMode] = useState<DriveMode | null>(null);
  const [lastLinkedMode, setLastLinkedMode] = useState<'inner' | 'outer'>(() =>
    scheme.box.driveMode === 'outer' ? 'outer' : 'inner',
  );
  const [autoAdjustHint, setAutoAdjustHint] = useState<{ text: string; isWarn: boolean } | null>(null);

  const selDoor =
    selected?.kind === 'door' ? scheme.doors.find((d) => d.id === selected.id) : undefined;
  const selDoorMetrics = selDoor ? openings.find((o) => o.doorId === selDoor.id) : undefined;
  const selMember =
    selected?.kind === 'member' ? scheme.members.find((m) => m.id === selected.id) : undefined;
  const selEnv =
    selected?.kind === 'env' ? scheme.envObjects.find((e) => e.id === selected.id) : undefined;

  const updateBox = (fn: (box: CargoScheme['box']) => CargoScheme['box']) => {
    onUpdate((prev) => {
      const nextBox = fn(prev.box);
      if (!linkDoorsOnBoxResize) return { ...prev, box: nextBox };
      const oldGeo = resolveBoxGeometry(prev.box);
      const newGeo = resolveBoxGeometry(nextBox);
      if (newGeo.physicalErrors.length > 0) return { ...prev, box: nextBox };
      return {
        ...prev,
        box: nextBox,
        doors: adaptDoorsPreservingLocked(prev, oldGeo, newGeo),
      };
    });
  };

  const updateDoor = (id: string, fn: (d: DoorOpening) => DoorOpening) => {
    onUpdate((prev) => ({ ...prev, doors: prev.doors.map((d) => (d.id === id ? fn(d) : d)) }));
  };

  const updateMember = (id: string, fn: (m: InternalMember) => InternalMember) => {
    onUpdate((prev) => ({ ...prev, members: prev.members.map((m) => (m.id === id ? fn(m) : m)) }));
  };

  const modePreviewDeltas = pendingMode ? previewDriveModeSwitch(scheme.box, pendingMode) : [];

  const isMeasuredMode = scheme.box.driveMode === 'measured';
  const thicknessSums = {
    length: scheme.box.thickness.front + scheme.box.thickness.rear,
    width: scheme.box.thickness.left + scheme.box.thickness.right,
    height: scheme.box.thickness.floor + scheme.box.thickness.roof,
  };

  const handleLinkedInnerChange = (axis: 'length' | 'width' | 'height', value: number) => {
    setPendingMode(null);
    const res = applyCertaintyAwareAxisEdit(scheme, {
      kind: 'inner',
      axis,
      value,
      linkDoors: linkDoorsOnBoxResize,
    });
    setLastLinkedMode(res.scheme.box.driveMode === 'outer' ? 'outer' : 'inner');
    if (res.autoAdjustedNote) setAutoAdjustHint({ text: res.autoAdjustedNote, isWarn: false });
    else if (res.warning) setAutoAdjustHint({ text: res.warning, isWarn: true });
    else setAutoAdjustHint(null);
    onUpdate(() => res.scheme);
  };

  const handleLinkedOuterChange = (axis: 'length' | 'width' | 'height', value: number) => {
    setPendingMode(null);
    const res = applyCertaintyAwareAxisEdit(scheme, {
      kind: 'outer',
      axis,
      value,
      linkDoors: linkDoorsOnBoxResize,
    });
    if (res.scheme === scheme) return;
    setLastLinkedMode(res.scheme.box.driveMode === 'outer' ? 'outer' : 'inner');
    if (res.autoAdjustedNote) setAutoAdjustHint({ text: res.autoAdjustedNote, isWarn: false });
    else if (res.warning) setAutoAdjustHint({ text: res.warning, isWarn: true });
    else setAutoAdjustHint(null);
    onUpdate(() => res.scheme);
  };

  const handleThicknessChange = (
    side: keyof CargoScheme['box']['thickness'],
    value: number,
  ) => {
    const res = applyCertaintyAwareAxisEdit(scheme, {
      kind: 'thickness',
      side,
      value,
      fallbackAnchor: scheme.box.driveMode === 'outer' ? 'outer' : 'inner',
      linkDoors: linkDoorsOnBoxResize,
    });
    if (res.autoAdjustedNote) setAutoAdjustHint({ text: res.autoAdjustedNote, isWarn: false });
    else if (res.warning) setAutoAdjustHint({ text: res.warning, isWarn: true });
    else setAutoAdjustHint(null);
    onUpdate(() => res.scheme);
  };

  const applyDriveModeSwitch = (target: DriveMode) => {
    updateBox((b) => {
      const geo = resolveBoxGeometry(b);
      return {
        ...b,
        driveMode: target,
        innerInput: target === 'measured' ? b.innerInput : { ...geo.inner },
        outerInput: target === 'measured' ? b.outerInput : { ...geo.outer },
      };
    });
    setPendingMode(null);
  };

  const handleTopModeSwitch = (mode: 'linked' | 'measured') => {
    const target: DriveMode = mode === 'measured' ? 'measured' : lastLinkedMode;
    if (target === scheme.box.driveMode) {
      setPendingMode(null);
      return;
    }
    const deltas = previewDriveModeSwitch(scheme.box, target);
    // 建模数值无变化时直接无感切换，不弹多余确认条
    if (deltas.length === 0) {
      applyDriveModeSwitch(target);
      return;
    }
    setPendingMode(target);
  };

  const LINKED_AXES: Array<{
    key: 'length' | 'width' | 'height';
    shortLabel: string;
    innerAria: string;
    outerAria: string;
  }> = [
    { key: 'length', shortLabel: '长 X', innerAria: '主体内长 (X)', outerAria: '外长 (X)' },
    { key: 'width', shortLabel: '宽 Y', innerAria: '主体内宽 (Y)', outerAria: '外宽 (Y)' },
    { key: 'height', shortLabel: '高 Z', innerAria: '主体内高 (Z)', outerAria: '外高 (Z)' },
  ];

  return (
    <div className="cargo-box-panel">
      <div className="cargo-box-panel-head">
        <span>
          {selDoor
            ? `门洞 · ${selDoor.code}`
            : selMember
              ? `构件 · ${selMember.label}`
              : selEnv
                ? `参照/障碍 · ${selEnv.label}`
                : selected?.kind === 'chassis'
                  ? 'L 型底盘与标准框'
                  : '货箱参数'}
        </span>
        <Segmented
          size="small"
          value={detailMode}
          onChange={(v) => setDetailMode(v as 'basic' | 'detail')}
          options={[
            { label: '基础', value: 'basic' },
            { label: '详细', value: 'detail' },
          ]}
        />
      </div>

      <div className="cargo-box-panel-body space-y-3">
        {issues.length > 0 && (
          <div className="space-y-1 pb-2 border-b border-line">
            {issues.slice(0, 4).map((it) => (
              <div key={it.id} className="text-caption">
                <StatusDot tone={it.severity === 'error' ? 'danger' : 'warning'}>
                  {it.message}
                </StatusDot>
              </div>
            ))}
          </div>
        )}

        {/* 货箱本体参数 */}
        {(!selected || selected.kind === 'box') && (
          <div className="space-y-2">
            <ParamInferenceBanner scheme={scheme} boxGeo={boxGeo} onUpdateScheme={onUpdate} compact />
            <div className="flex items-center justify-between gap-1 text-caption">
              <span className="text-3">
                参数状态（点 ○ 锁死 / 再点待定）
                {listLockedParams(scheme, boxGeo).length > 0 || listUncertainParams(scheme, boxGeo).length > 0
                  ? ` · 锁${listLockedParams(scheme, boxGeo).length}/待${listUncertainParams(scheme, boxGeo).length}`
                  : ''}
              </span>
              <Button
                size="small"
                onClick={() => {
                  const keys = getQuickThicknessAndFrameKeys(scheme);
                  onUpdate((p) => setParamCertaintyBatch(p, keys, 'uncertain'));
                  message.success(`已将板厚与门框（${keys.length} 项）标为待定`);
                }}
              >
                标板厚/门框待定
              </Button>
            </div>
            <Segmented
              size="small"
              block
              value={isMeasuredMode ? 'measured' : 'linked'}
              onChange={(v) => handleTopModeSwitch(v as 'linked' | 'measured')}
              options={[
                { label: '设计联动', value: 'linked' },
                { label: '实测录入', value: 'measured' },
              ]}
            />

            {pendingMode && (
              <div className="p-2 rounded border border-line bg-surface-3 space-y-1.5 text-caption">
                <div className="font-medium text-1">
                  切换为「{pendingMode === 'measured' ? '实测录入' : '设计联动'}」预览
                </div>
                {modePreviewDeltas.map((d) => (
                  <div key={d.field} className="flex justify-between tabular-nums">
                    <span>{d.field}</span>
                    <span>{d.prev} → {d.next} mm</span>
                  </div>
                ))}
                <Space size={6}>
                  <Button
                    size="small"
                    type="primary"
                    onClick={() => applyDriveModeSwitch(pendingMode)}
                  >
                    确认切换
                  </Button>
                  <Button size="small" onClick={() => setPendingMode(null)}>取消</Button>
                </Space>
              </div>
            )}

            {!isMeasuredMode && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5 text-caption text-3">
                  <span>轴向</span>
                  <span>内尺寸 (mm)</span>
                  <span>外尺寸 (mm)</span>
                </div>
                {LINKED_AXES.map((ax) => {
                  const axisThick = thicknessSums[ax.key];
                  const sidePair =
                    ax.key === 'length'
                      ? (['front', 'rear'] as const)
                      : ax.key === 'width'
                        ? (['left', 'right'] as const)
                        : (['floor', 'roof'] as const);
                  const sideAUnc = isParamUncertain(scheme, `box.thickness.${sidePair[0]}`);
                  const sideBUnc = isParamUncertain(scheme, `box.thickness.${sidePair[1]}`);
                  const sideALock = isParamLocked(scheme, `box.thickness.${sidePair[0]}`);
                  const sideBLock = isParamLocked(scheme, `box.thickness.${sidePair[1]}`);
                  const innerKey = `box.inner.${ax.key}`;
                  const outerKey = `box.outer.${ax.key}`;
                  const innerStatus = getParamCertainty(scheme, innerKey);
                  const outerStatus = getParamCertainty(scheme, outerKey);
                  const hasFlexThick = sideAUnc || sideBUnc || (innerStatus === 'locked' && (!sideALock || !sideBLock));
                  const fixedThick =
                    (sideAUnc || (innerStatus === 'locked' && !sideALock) ? 0 : scheme.box.thickness[sidePair[0]]) +
                    (sideBUnc || (innerStatus === 'locked' && !sideBLock) ? 0 : scheme.box.thickness[sidePair[1]]);
                  const minOuter = hasFlexThick
                    ? Math.max(200, fixedThick + 200)
                    : Math.max(300, axisThick + 200);
                  const rowCls =
                    innerStatus === 'locked' || outerStatus === 'locked'
                      ? ' cargo-param-locked-row py-0.5'
                      : innerStatus === 'uncertain' || outerStatus === 'uncertain'
                        ? ' cargo-param-uncertain-row py-0.5'
                        : '';
                  return (
                    <div
                      key={ax.key}
                      className={`grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5 text-caption${rowCls}`}
                    >
                      <span className="text-2 font-medium">{ax.shortLabel}</span>
                      <div className="flex items-center gap-0.5 min-w-0">
                        <ParamCertaintyToggle
                          status={innerStatus}
                          label={ax.innerAria}
                          onToggle={() => onUpdate((p) => cycleParamCertainty(p, innerKey))}
                        />
                        <InputNumber
                          size="small"
                          className="w-full"
                          aria-label={ax.innerAria}
                          value={Math.round(boxGeo.inner[ax.key])}
                          min={200}
                          step={10}
                          disabled={innerStatus === 'locked'}
                          onChange={(v) => {
                            if (typeof v === 'number' && Number.isFinite(v)) {
                              handleLinkedInnerChange(ax.key, v);
                            }
                          }}
                        />
                      </div>
                      <div className="flex items-center gap-0.5 min-w-0">
                        <ParamCertaintyToggle
                          status={outerStatus}
                          label={ax.outerAria}
                          onToggle={() => onUpdate((p) => cycleParamCertainty(p, outerKey))}
                        />
                        <InputNumber
                          size="small"
                          className="w-full"
                          aria-label={ax.outerAria}
                          value={Math.round(boxGeo.outer[ax.key])}
                          min={minOuter}
                          step={10}
                          disabled={outerStatus === 'locked'}
                          onChange={(v) => {
                            if (typeof v === 'number' && Number.isFinite(v)) {
                              handleLinkedOuterChange(ax.key, v);
                            }
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
                {autoAdjustHint && (
                  <div
                    role="status"
                    className={`text-caption px-2 py-1 rounded border ${
                      autoAdjustHint.isWarn
                        ? 'border-danger text-danger bg-surface-3'
                        : 'border-warning text-warning-text bg-warning-weak'
                    }`}
                  >
                    {autoAdjustHint.text}
                  </div>
                )}
                <div className="text-caption text-3 tabular-nums">
                  差值 = 两侧板厚（X {thicknessSums.length} / Y {thicknessSums.width} / Z {thicknessSums.height} mm）；锁死端防误改，改对端自动调板厚
                </div>
              </div>
            )}

            {isMeasuredMode && (
              <div className="space-y-2">
                <div className="text-caption text-3">实测内尺寸（mm）</div>
                <NumRow label="实测内长" value={scheme.box.measuredInner.length} min={200} onChange={(v) => updateBox((b) => ({ ...b, measuredInner: { ...b.measuredInner, length: v } }))} />
                <NumRow label="实测内宽" value={scheme.box.measuredInner.width} min={200} onChange={(v) => updateBox((b) => ({ ...b, measuredInner: { ...b.measuredInner, width: v } }))} />
                <NumRow label="实测内高" value={scheme.box.measuredInner.height} min={200} onChange={(v) => updateBox((b) => ({ ...b, measuredInner: { ...b.measuredInner, height: v } }))} />
                <div className="text-caption text-3">实测外尺寸（mm）</div>
                <NumRow label="实测外长" value={scheme.box.measuredOuter.length} min={200} onChange={(v) => updateBox((b) => ({ ...b, measuredOuter: { ...b.measuredOuter, length: v } }))} />
                <NumRow label="实测外宽" value={scheme.box.measuredOuter.width} min={200} onChange={(v) => updateBox((b) => ({ ...b, measuredOuter: { ...b.measuredOuter, width: v } }))} />
                <NumRow label="实测外高" value={scheme.box.measuredOuter.height} min={200} onChange={(v) => updateBox((b) => ({ ...b, measuredOuter: { ...b.measuredOuter, height: v } }))} />
                <div className="flex items-center justify-between text-caption">
                  <span className="text-3">整箱建模基准</span>
                  <Space size={4}>
                    <Button size="small" onClick={() => updateBox((b) => ({ ...b, modelingBasis: { x: 'inner', y: 'inner', z: 'inner' } }))}>全以内</Button>
                    <Button size="small" onClick={() => updateBox((b) => ({ ...b, modelingBasis: { x: 'outer', y: 'outer', z: 'outer' } }))}>全以外</Button>
                  </Space>
                </div>
                {(['x', 'y', 'z'] as AxisKey[]).map((ax) => (
                  <div key={ax} className="flex items-center justify-between text-caption">
                    <span className="text-2">{ax.toUpperCase()} 轴残差 {boxGeo.residuals[ax]}</span>
                    <Segmented
                      size="small"
                      value={scheme.box.modelingBasis[ax]}
                      onChange={(v) =>
                        updateBox((b) => ({
                          ...b,
                          modelingBasis: { ...b.modelingBasis, [ax]: v as ModelingBasis },
                        }))
                      }
                      options={[
                        { label: '内', value: 'inner' },
                        { label: '外', value: 'outer' },
                      ]}
                    />
                  </div>
                ))}
              </div>
            )}

            <NumRow
              label="地板离地高"
              value={scheme.box.floorHeightMm}
              min={0}
              certainty={getParamCertainty(scheme, 'box.floorHeightMm')}
              onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.floorHeightMm'))}
              onChange={(v) => onUpdate((p) => ({ ...p, box: { ...p.box, floorHeightMm: v } }))}
            />
            <div className="flex items-center justify-between text-caption">
              <span className="text-2">改箱体联动门洞</span>
              <Switch
                size="small"
                checked={linkDoorsOnBoxResize}
                onChange={setLinkDoorsOnBoxResize}
              />
            </div>

            {detailMode === 'detail' && (
              <>
                <Divider className="my-2" />
                <div className="flex items-center justify-between gap-2 text-caption">
                  <span className="text-3">六面独立板厚</span>
                  {!isMeasuredMode && (
                    <Segmented
                      size="small"
                      aria-label="改板厚保持基准"
                      value={scheme.box.driveMode === 'outer' ? 'outer' : 'inner'}
                      onChange={(v) => {
                        const mode = v as 'inner' | 'outer';
                        setLastLinkedMode(mode);
                        applyDriveModeSwitch(mode);
                      }}
                      options={[
                        { label: '保内尺寸', value: 'inner' },
                        { label: '保外尺寸', value: 'outer' },
                      ]}
                    />
                  )}
                </div>
                <NumRow label="前板厚" value={scheme.box.thickness.front} min={0} step={5} certainty={getParamCertainty(scheme, 'box.thickness.front')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.thickness.front'))} onChange={(v) => handleThicknessChange('front', v)} />
                <NumRow label="后板厚" value={scheme.box.thickness.rear} min={0} step={5} certainty={getParamCertainty(scheme, 'box.thickness.rear')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.thickness.rear'))} onChange={(v) => handleThicknessChange('rear', v)} />
                <NumRow label="左板厚" value={scheme.box.thickness.left} min={0} step={5} certainty={getParamCertainty(scheme, 'box.thickness.left')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.thickness.left'))} onChange={(v) => handleThicknessChange('left', v)} />
                <NumRow label="右板厚" value={scheme.box.thickness.right} min={0} step={5} certainty={getParamCertainty(scheme, 'box.thickness.right')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.thickness.right'))} onChange={(v) => handleThicknessChange('right', v)} />
                <NumRow label="底板厚" value={scheme.box.thickness.floor} min={0} step={5} certainty={getParamCertainty(scheme, 'box.thickness.floor')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.thickness.floor'))} onChange={(v) => handleThicknessChange('floor', v)} />
                <NumRow label="顶板厚" value={scheme.box.thickness.roof} min={0} step={5} certainty={getParamCertainty(scheme, 'box.thickness.roof')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'box.thickness.roof'))} onChange={(v) => handleThicknessChange('roof', v)} />
              </>
            )}
          </div>
        )}

        {/* L 型底盘与标准外廓参数 */}
        {selected?.kind === 'chassis' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-caption">
              <span>启用整车预览底盘</span>
              <Switch
                size="small"
                checked={scheme.chassisPreview.enabled}
                onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, enabled: v } }))}
              />
            </div>
            <div className="flex items-center justify-between text-caption">
              <span>显示底盘</span>
              <Switch
                size="small"
                checked={scheme.chassisPreview.visible}
                onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, visible: v } }))}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-caption">
              <span className="text-2">底盘不透明度</span>
              <Slider
                className="w-[120px] m-0"
                min={5}
                max={60}
                value={Math.round(scheme.chassisPreview.opacity * 100)}
                onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, opacity: v / 100 } }))}
              />
            </div>
            <div className="flex items-center justify-between text-caption">
              <span>标准外廓虚线框</span>
              <Switch
                size="small"
                checked={scheme.chassisPreview.showStandardEnvelope}
                onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, showStandardEnvelope: v } }))}
              />
            </div>
            <Divider className="my-2" />
            {(() => {
              const s = getEntityCertaintySummary(scheme, { kind: 'chassis' });
              return (s.locked > 0 || s.uncertain > 0) ? (
                <div className="text-caption text-3">本对象：锁 {s.locked} / 待 {s.uncertain}</div>
              ) : null;
            })()}
            <NumRow label="前模块长" value={scheme.chassisPreview.chassis.frontModuleLengthMm} min={0} certainty={getParamCertainty(scheme, 'chassis.frontModuleLengthMm')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'chassis.frontModuleLengthMm'))} onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, chassis: { ...p.chassisPreview.chassis, frontModuleLengthMm: v } } }))} />
            <NumRow label="厢前间隙" value={scheme.chassisPreview.chassis.cargoGapMm} min={0} certainty={getParamCertainty(scheme, 'chassis.cargoGapMm')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'chassis.cargoGapMm'))} onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, chassis: { ...p.chassisPreview.chassis, cargoGapMm: v } } }))} />
            <NumRow label="承载平台高" value={scheme.chassisPreview.chassis.platformHeightMm} min={100} certainty={getParamCertainty(scheme, 'chassis.platformHeightMm')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'chassis.platformHeightMm'))} onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, chassis: { ...p.chassisPreview.chassis, platformHeightMm: v } } }))} />
            <NumRow label="承载平台长" value={scheme.chassisPreview.chassis.platformLengthMm} min={500} certainty={getParamCertainty(scheme, 'chassis.platformLengthMm')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'chassis.platformLengthMm'))} onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, chassis: { ...p.chassisPreview.chassis, platformLengthMm: v } } }))} />
            <NumRow label="轴距" value={scheme.chassisPreview.chassis.wheelbaseMm} min={500} certainty={getParamCertainty(scheme, 'chassis.wheelbaseMm')} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, 'chassis.wheelbaseMm'))} onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, chassis: { ...p.chassisPreview.chassis, wheelbaseMm: v } } }))} />
            <Divider className="my-2" />
            <div className="text-caption text-3">标准外廓对照（可留空）</div>
            {([
              ['lengthMm', '标准长', 'chassis.standardEnvelope.lengthMm'],
              ['widthMm', '标准宽', 'chassis.standardEnvelope.widthMm'],
              ['heightMm', '标准高', 'chassis.standardEnvelope.heightMm'],
            ] as const).map(([field, label, key]) => {
              const st = getParamCertainty(scheme, key);
              const locked = st === 'locked';
              const unc = st === 'uncertain';
              return (
                <div
                  key={field}
                  className={`flex items-center justify-between gap-1.5 text-caption${locked ? ' cargo-param-locked-row' : unc ? ' cargo-param-uncertain-row' : ''}`}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <ParamCertaintyToggle status={st} label={label} onToggle={() => onUpdate((p) => cycleParamCertainty(p, key))} />
                    <span className={locked ? 'text-brand font-medium' : unc ? 'text-warning-text font-medium' : 'text-2'}>{label}</span>
                  </div>
                  <InputNumber
                    size="small"
                    className="w-[122px] shrink-0"
                    addonAfter="mm"
                    disabled={locked}
                    value={scheme.chassisPreview.standardEnvelope[field]}
                    onChange={(v) => onUpdate((p) => ({ ...p, chassisPreview: { ...p.chassisPreview, standardEnvelope: { ...p.chassisPreview.standardEnvelope, [field]: v ?? null } } }))}
                  />
                </div>
              );
            })}
            {chassisResult && (
              <div className="p-2 rounded bg-surface-3 text-caption space-y-0.5 tabular-nums">
                <div>外前面距车头：{Math.round(chassisResult.boxOuterFrontXMm)} mm</div>
                <div>厢尾距车头：{Math.round(chassisResult.boxOuterRearXMm)} mm</div>
                <div>内地板离地：{Math.round(chassisResult.innerFloorHeightMm)} mm</div>
                <div>厢顶离地：{Math.round(chassisResult.boxTopHeightMm)} mm</div>
                <div>联合外廓：{Math.round(chassisResult.combinedLengthMm)}×{Math.round(chassisResult.combinedWidthMm)}×{Math.round(chassisResult.combinedHeightMm)} mm</div>
                {chassisResult.exceedHeightMm > 0 && (
                  <div className="text-danger">顶部超出 +{Math.round(chassisResult.exceedHeightMm)} mm</div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 门洞与门扇参数 */}
        {selDoor && (() => {
          const axisMeta = getFaceAxisMeta(selDoor.face, boxGeo);
          const faceDims = getFaceDimensions(selDoor.face, boxGeo);
          const doorUv = resolveOpeningUvBounds(selDoor, boxGeo);
          const hStartGap = Math.round(doorUv.uMin);
          const hEndGap = Math.round(faceDims.innerSpanMm - doorUv.uMax);
          const vStartGap = Math.round(doorUv.vMin);
          const vEndGap = Math.round(faceDims.innerHeightMm - doorUv.vMax);
          const isOutOfBounds = hStartGap < 0 || hEndGap < 0 || vStartGap < 0 || vEndGap < 0;
          const hAnchorOptions = axisMeta.hAnchorOptions.some((o) => o.value === selDoor.hAnchor)
            ? axisMeta.hAnchorOptions
            : [
                ...axisMeta.hAnchorOptions,
                { label: EXTRA_H_ANCHOR_LABELS[selDoor.hAnchor] ?? selDoor.hAnchor, value: selDoor.hAnchor },
              ];
          const vAnchorOptions = axisMeta.vAnchorOptions.some((o) => o.value === selDoor.vAnchor)
            ? axisMeta.vAnchorOptions
            : [
                ...axisMeta.vAnchorOptions,
                { label: EXTRA_V_ANCHOR_LABELS[selDoor.vAnchor] ?? selDoor.vAnchor, value: selDoor.vAnchor },
              ];

          const doorSum = getEntityCertaintySummary(scheme, { kind: 'door', id: selDoor.id });
          const hOffKey = `door:${selDoor.id}.hOffsetMm`;
          const vOffKey = `door:${selDoor.id}.vOffsetMm`;
          const hOffStatus = getParamCertainty(scheme, hOffKey);
          const vOffStatus = getParamCertainty(scheme, vOffKey);

          return (
            <div className="space-y-2">
              <Input
                size="small"
                value={selDoor.label}
                onChange={(e) => updateDoor(selDoor.id, (d) => ({ ...d, label: e.target.value }))}
              />
              {(doorSum.locked > 0 || doorSum.uncertain > 0) && (
                <div className="text-caption text-3">本门洞：锁 {doorSum.locked} / 待 {doorSum.uncertain}</div>
              )}
              <div className="flex items-center justify-between text-caption">
                <span className="text-2">所在面</span>
                <Select
                  size="small"
                  className="w-[126px]"
                  value={selDoor.face}
                  onChange={(v) =>
                    updateDoor(selDoor.id, (d) =>
                      clampDoorToFace(adaptDoorForType(d, d.doorType, v as WallFace), boxGeo),
                    )
                  }
                  options={[
                    { label: '右侧', value: 'right' },
                    { label: '左侧', value: 'left' },
                    { label: '尾部', value: 'rear' },
                    { label: '前面', value: 'front' },
                    { label: '顶面', value: 'roof' },
                  ]}
                />
              </div>
              <div className="flex items-center justify-between text-caption">
                <span className="text-2">门型</span>
                <Select
                  size="small"
                  className="w-[126px]"
                  value={selDoor.doorType}
                  onChange={(v) => updateDoor(selDoor.id, (d) => adaptDoorForType(d, v as DoorType))}
                  options={DOOR_TYPE_OPTIONS}
                />
              </div>

              <div className="text-caption text-3">{axisMeta.normalText}</div>

              <div className={`space-y-1 pt-1 border-t border-line/60${hOffStatus === 'locked' ? ' cargo-param-locked-row pr-1 pb-1' : hOffStatus === 'uncertain' ? ' cargo-param-uncertain-row pr-1 pb-1' : ''}`}>
                <div className="flex items-center gap-1 text-caption text-2 font-medium">
                  <ParamCertaintyToggle
                    status={hOffStatus}
                    label={axisMeta.hAxisLabel}
                    onToggle={() => onUpdate((p) => cycleParamCertainty(p, hOffKey))}
                  />
                  <span className={hOffStatus === 'locked' ? 'text-brand' : hOffStatus === 'uncertain' ? 'text-warning-text' : ''}>{axisMeta.hAxisLabel}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-caption">
                  <Select
                    size="small"
                    className="w-[110px]"
                    disabled={hOffStatus === 'locked'}
                    value={selDoor.hAnchor}
                    onChange={(v) =>
                      updateDoor(selDoor.id, (d) =>
                        convertDoorAnchor(d, boxGeo, v as HorizontalAnchor, undefined),
                      )
                    }
                    options={hAnchorOptions}
                  />
                  <InputNumber
                    size="small"
                    className="w-[126px]"
                    addonAfter="mm"
                    disabled={hOffStatus === 'locked'}
                    value={selDoor.hOffsetMm}
                    step={10}
                    onChange={(v) => {
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        updateDoor(selDoor.id, (d) => ({ ...d, hOffsetMm: v }));
                      }
                    }}
                  />
                </div>
                <div className="text-caption tabular-nums text-3">
                  <span className={hStartGap < 0 ? 'text-danger' : ''}>{axisMeta.hStartName} {hStartGap}</span>
                  <span> · </span>
                  <span className={hEndGap < 0 ? 'text-danger' : ''}>{axisMeta.hEndName} {hEndGap}</span>
                  <span> mm</span>
                </div>
              </div>

              <div className={`space-y-1 pt-1 border-t border-line/60${vOffStatus === 'locked' ? ' cargo-param-locked-row pr-1 pb-1' : vOffStatus === 'uncertain' ? ' cargo-param-uncertain-row pr-1 pb-1' : ''}`}>
                <div className="flex items-center gap-1 text-caption text-2 font-medium">
                  <ParamCertaintyToggle
                    status={vOffStatus}
                    label={axisMeta.vAxisLabel}
                    onToggle={() => onUpdate((p) => cycleParamCertainty(p, vOffKey))}
                  />
                  <span className={vOffStatus === 'locked' ? 'text-brand' : vOffStatus === 'uncertain' ? 'text-warning-text' : ''}>{axisMeta.vAxisLabel}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-caption">
                  <Select
                    size="small"
                    className="w-[110px]"
                    disabled={vOffStatus === 'locked'}
                    value={selDoor.vAnchor}
                    onChange={(v) =>
                      updateDoor(selDoor.id, (d) =>
                        convertDoorAnchor(d, boxGeo, undefined, v as VerticalAnchor),
                      )
                    }
                    options={vAnchorOptions}
                  />
                  <InputNumber
                    size="small"
                    className="w-[126px]"
                    addonAfter="mm"
                    disabled={vOffStatus === 'locked'}
                    value={selDoor.vOffsetMm}
                    step={10}
                    onChange={(v) => {
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        updateDoor(selDoor.id, (d) => ({ ...d, vOffsetMm: v }));
                      }
                    }}
                  />
                </div>
                <div className="text-caption tabular-nums text-3">
                  <span className={vStartGap < 0 ? 'text-danger' : ''}>{axisMeta.vStartName} {vStartGap}</span>
                  <span> · </span>
                  <span className={vEndGap < 0 ? 'text-danger' : ''}>{axisMeta.vEndName} {vEndGap}</span>
                  <span> mm</span>
                  {axisMeta.showFloorHeight && (
                    <span> · 底离地 {Math.round(boxGeo.floorHeightMm + doorUv.vMin)} mm</span>
                  )}
                </div>
              </div>

              {isOutOfBounds && (
                <div className="flex items-center justify-between gap-2 text-caption">
                  <span className="text-danger">门洞超出所在面范围</span>
                  <Button
                    size="small"
                    onClick={() => updateDoor(selDoor.id, (d) => clampDoorToFace(d, boxGeo))}
                  >
                    收进箱内
                  </Button>
                </div>
              )}

              <NumRow label={axisMeta.hWidthLabel} value={selDoor.structWidthMm} min={100} certainty={getParamCertainty(scheme, `door:${selDoor.id}.structWidthMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.structWidthMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, structWidthMm: v }))} />
              <NumRow label={axisMeta.vHeightLabel} value={selDoor.structHeightMm} min={100} certainty={getParamCertainty(scheme, `door:${selDoor.id}.structHeightMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.structHeightMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, structHeightMm: v }))} />

              {selDoorMetrics && (
                <div className="p-2 rounded bg-surface-3 text-caption space-y-0.5 tabular-nums">
                  <div>静态净口：{Math.round(selDoorMetrics.staticClearWidthMm)} × {Math.round(selDoorMetrics.staticClearHeightMm)} mm</div>
                  <div>有效通行：{Math.round(selDoorMetrics.effectiveClearWidthMm)} × {Math.round(selDoorMetrics.effectiveClearHeightMm)} mm</div>
                  <div>净面积：{selDoorMetrics.staticClearAreaM2.toFixed(2)} m²（占面 {(selDoorMetrics.faceAreaRatio * 100).toFixed(1)}%）</div>
                </div>
              )}

              <Space size={4} wrap>
                <Button size="small" onClick={() => onDuplicateDoor(selDoor.id)}>复制门洞</Button>
                <Button size="small" onClick={() => onDistributeFace(selDoor.face)}>同面等距</Button>
                <Button size="small" onClick={() => onMirrorDoor(selDoor.id)}>镜像</Button>
              </Space>

              {detailMode === 'detail' && (
                <>
                  <Divider className="my-2" />
                  <div className="text-caption text-3">门框与门槛（重叠只扣一次）</div>
                  <NumRow label="左框宽" value={selDoor.frame.leftMm} min={0} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.frame.leftMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.frame.leftMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, frame: { ...d.frame, leftMm: v } }))} />
                  <NumRow label="右框宽" value={selDoor.frame.rightMm} min={0} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.frame.rightMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.frame.rightMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, frame: { ...d.frame, rightMm: v } }))} />
                  <NumRow label="上框高" value={selDoor.frame.topMm} min={0} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.frame.topMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.frame.topMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, frame: { ...d.frame, topMm: v } }))} />
                  <NumRow label="下框高" value={selDoor.frame.bottomMm} min={0} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.frame.bottomMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.frame.bottomMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, frame: { ...d.frame, bottomMm: v } }))} />
                  <NumRow label="门沿/门槛高" value={selDoor.frame.sillHeightMm} min={-200} max={200} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.frame.sillHeightMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.frame.sillHeightMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, frame: { ...d.frame, sillHeightMm: v } }))} />
                  <div className="text-caption text-3">
                    {selDoor.frame.sillHeightMm < 0
                      ? `门沿下沉 ${Math.abs(selDoor.frame.sillHeightMm)} mm（低于货台，不扣净高）`
                      : selDoor.frame.sillHeightMm > 0
                        ? `门槛上凸 +${selDoor.frame.sillHeightMm} mm（高出货台，扣减净高）`
                        : '与货台面齐平'}
                  </div>
                  <NumRow label="门框内凸" value={selDoor.frame.innerProtrusionMm} min={0} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.frame.innerProtrusionMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.frame.innerProtrusionMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, frame: { ...d.frame, innerProtrusionMm: v } }))} />
                  {selDoor.leaves.map((l, idx) => (
                    <div key={l.id} className="space-y-1.5 pt-2 border-t border-line/60">
                      <div className="text-caption font-medium text-1">{l.label}</div>
                      <NumRow label="扇厚" value={l.thicknessMm} min={10} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.leaf:${l.id}.thicknessMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.leaf:${l.id}.thicknessMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, leaves: d.leaves.map((x, i) => (i === idx ? { ...x, thicknessMm: v } : x)) }))} />
                      <NumRow label="最大开角" value={l.maxOpenAngleDeg} min={10} max={270} step={5} unit="°" certainty={getParamCertainty(scheme, `door:${selDoor.id}.leaf:${l.id}.maxOpenAngleDeg`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.leaf:${l.id}.maxOpenAngleDeg`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, leaves: d.leaves.map((x, i) => (i === idx ? { ...x, maxOpenAngleDeg: v } : x)) }))} />
                      {selDoor.doorType !== 'sliding' && selDoor.doorType !== 'roller' && (
                        <NumRow label="铰链外偏" value={l.hingeOffsetMm} min={-50} max={100} step={5} certainty={getParamCertainty(scheme, `door:${selDoor.id}.leaf:${l.id}.hingeOffsetMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.leaf:${l.id}.hingeOffsetMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, leaves: d.leaves.map((x, i) => (i === idx ? { ...x, hingeOffsetMm: v } : x)) }))} />
                      )}
                      {selDoor.doorType === 'gullwing' && (
                        <NumRow label="顶板参与宽" value={l.roofParticipationMm ?? 450} min={0} max={1000} certainty={getParamCertainty(scheme, `door:${selDoor.id}.leaf:${l.id}.roofParticipationMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `door:${selDoor.id}.leaf:${l.id}.roofParticipationMm`))} onChange={(v) => updateDoor(selDoor.id, (d) => ({ ...d, leaves: d.leaves.map((x, i) => (i === idx ? { ...x, roofParticipationMm: v } : x)) }))} />
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          );
        })()}

        {/* 内部构件参数 */}
        {selMember && (() => {
          const mSum = getEntityCertaintySummary(scheme, { kind: 'member', id: selMember.id });
          return (
          <div className="space-y-2">
            <Input
              size="small"
              value={selMember.label}
              onChange={(e) => updateMember(selMember.id, (m) => ({ ...m, label: e.target.value }))}
            />
            {(mSum.locked > 0 || mSum.uncertain > 0) && (
              <div className="text-caption text-3">本构件：锁 {mSum.locked} / 待 {mSum.uncertain}</div>
            )}
            <div className="flex items-center justify-between text-caption">
              <span className="text-2">类型</span>
              <Select
                size="small"
                className="w-[140px]"
                value={selMember.kind}
                onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, kind: v as MemberKind, isIrregular: v === 'sloped_prism' }))}
                options={MEMBER_KIND_OPTIONS}
              />
            </div>
            <div className="flex items-center justify-between text-caption">
              <span className="text-2">侧别</span>
              <Select
                size="small"
                className="w-[140px]"
                value={selMember.side}
                onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, side: v as MemberSide }))}
                options={[
                  { label: '双侧对称', value: 'both' },
                  { label: '左侧', value: 'left' },
                  { label: '右侧', value: 'right' },
                  { label: '居中', value: 'center' },
                  { label: '自由范围', value: 'free' },
                ]}
              />
            </div>
            <div className="flex items-center justify-between text-caption">
              <span className="text-2">纵向绑定</span>
              <Select
                size="small"
                className="w-[140px]"
                value={selMember.xBinding}
                onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, xBinding: v as MemberEndBinding }))}
                options={[
                  { label: '通长随动', value: 'full_length' },
                  { label: '固定坐标', value: 'fixed' },
                  { label: '贴齐前端', value: 'flush_front' },
                  { label: '贴齐后端', value: 'flush_rear' },
                ]}
              />
            </div>
            {selMember.xBinding !== 'full_length' && (
              <>
                <NumRow label="起始 X" value={selMember.xStartMm} min={0} certainty={getParamCertainty(scheme, `member:${selMember.id}.xStartMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.xStartMm`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, xStartMm: v }))} />
                <NumRow label="结束 X" value={selMember.xEndMm} min={0} certainty={getParamCertainty(scheme, `member:${selMember.id}.xEndMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.xEndMm`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, xEndMm: v }))} />
              </>
            )}
            <NumRow label="离地板高度" value={selMember.zBottomMm} min={0} certainty={getParamCertainty(scheme, `member:${selMember.id}.zBottomMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.zBottomMm`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, zBottomMm: v }))} />
            <NumRow label="凸出深度" value={selMember.depthMm} min={1} certainty={getParamCertainty(scheme, `member:${selMember.id}.depthMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.depthMm`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, depthMm: v }))} />
            <NumRow label="自身高度" value={selMember.heightMm} min={1} certainty={getParamCertainty(scheme, `member:${selMember.id}.heightMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.heightMm`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, heightMm: v }))} />
            <NumRow label="重复数量" value={selMember.count ?? 1} min={1} max={12} step={1} unit="根" certainty={getParamCertainty(scheme, `member:${selMember.id}.count`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.count`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, count: v }))} />
            {(selMember.count ?? 1) > 1 && (
              <NumRow label="排间净距" value={selMember.verticalGapMm ?? 100} min={0} certainty={getParamCertainty(scheme, `member:${selMember.id}.verticalGapMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `member:${selMember.id}.verticalGapMm`))} onChange={(v) => updateMember(selMember.id, (m) => ({ ...m, verticalGapMm: v }))} />
            )}
          </div>
          );
        })()}

        {/* 作业环境参照物与障碍 */}
        {selEnv && (() => {
          const eSum = getEntityCertaintySummary(scheme, { kind: 'env', id: selEnv.id });
          return (
          <div className="space-y-2">
            <Input
              size="small"
              value={selEnv.label}
              onChange={(e) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, label: e.target.value } : x)) }))}
            />
            {(eSum.locked > 0 || eSum.uncertain > 0) && (
              <div className="text-caption text-3">本参照物：锁 {eSum.locked} / 待 {eSum.uncertain}</div>
            )}
            <div className="flex items-center justify-between text-caption">
              <span>作为碰撞障碍</span>
              <Switch
                size="small"
                checked={selEnv.isObstacle}
                onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, isObstacle: v } : x)) }))}
              />
            </div>
            <NumRow label="中心 X" value={selEnv.xMm} certainty={getParamCertainty(scheme, `env:${selEnv.id}.xMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `env:${selEnv.id}.xMm`))} onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, xMm: v } : x)) }))} />
            <NumRow label="中心 Y" value={selEnv.yMm} certainty={getParamCertainty(scheme, `env:${selEnv.id}.yMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `env:${selEnv.id}.yMm`))} onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, yMm: v } : x)) }))} />
            <NumRow label="底面 Z" value={selEnv.zMm} certainty={getParamCertainty(scheme, `env:${selEnv.id}.zMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `env:${selEnv.id}.zMm`))} onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, zMm: v } : x)) }))} />
            <NumRow label="长" value={selEnv.lengthMm} min={50} certainty={getParamCertainty(scheme, `env:${selEnv.id}.lengthMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `env:${selEnv.id}.lengthMm`))} onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, lengthMm: v } : x)) }))} />
            <NumRow label="宽" value={selEnv.widthMm} min={50} certainty={getParamCertainty(scheme, `env:${selEnv.id}.widthMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `env:${selEnv.id}.widthMm`))} onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, widthMm: v } : x)) }))} />
            <NumRow label="高" value={selEnv.heightMm} min={50} certainty={getParamCertainty(scheme, `env:${selEnv.id}.heightMm`)} onToggleCertainty={() => onUpdate((p) => cycleParamCertainty(p, `env:${selEnv.id}.heightMm`))} onChange={(v) => onUpdate((p) => ({ ...p, envObjects: p.envObjects.map((x) => (x.id === selEnv.id ? { ...x, heightMm: v } : x)) }))} />
          </div>
          );
        })()}
      </div>
    </div>
  );
}
