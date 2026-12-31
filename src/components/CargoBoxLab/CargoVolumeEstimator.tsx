// 货箱「容积测算」工作台：把货箱内部与门框结构拆明白、卡住法规红线、精准推导可行区间与容积范围

import { useMemo, useState } from 'react';
import { Button, Input, InputNumber, Segmented, Select, Space, Tooltip, message } from 'antd';
import {
  BorderBottomOutlined,
  CopyOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  applyCertaintyAwareAxisEdit,
  applyVolumeBreakdownToScheme,
  computeMeasurementReport,
  cycleParamCertainty,
  evaluateVolumeEstimate,
  getParamCertainty,
  getQuickThicknessAndFrameKeys,
  listGoalSeekVariables,
  listLockedParams,
  listUncertainParams,
  pickDefaultGoalSeekVarIds,
  setParamCertaintyBatch,
  solveLengthForTargetVolume,
  solveMaxHeightFromVehicleCap,
  solveMinHeightFromDoorCap,
  solveVolumeGoalSeek,
  solveWidthForTargetVolume,
  VOLUME_ESTIMATE_PRESETS,
  type BreakdownItemKey,
  type CargoParamCertainty,
  type CargoScheme,
  type DoorFrameOverlapMode,
  type GoalSeekMetric,
  type MaxCuboidResult,
  type MeasurementReport,
  type ResolvedBoxGeometry,
  type VolumeBreakdownConfig,
  type VolumeConstraints,
} from '../../utils/cargoBox';
import { ParamCertaintyToggle } from './ParamCertaintyToggle';
import { ParamInferenceBanner } from './ParamInferenceBanner';
import { VolumeSectionDiagram } from './VolumeSectionDiagram';
import { CargoAlignmentTable } from './CargoAlignmentTable';

interface CargoVolumeEstimatorProps {
  scheme: CargoScheme;
  allSchemes: CargoScheme[];
  compareSchemeIds: string[];
  boxGeo: ResolvedBoxGeometry;
  report: MeasurementReport | null;
  cuboid: MaxCuboidResult | null;
  onUpdateScheme: (fn: (prev: CargoScheme) => CargoScheme) => void;
  onSaveAsCompareScheme: (nextName: string) => void;
  onCompareSchemeIdsChange: (ids: string[]) => void;
  onSendToDockFit: () => void;
}

const NOTE_KEYS: Array<{ key: BreakdownItemKey; label: string }> = [
  { key: 'doorClearHeight', label: '门框净高' },
  { key: 'platformHeight', label: '货台高度' },
  { key: 'doorFrameHeader', label: '门框上梁' },
  { key: 'innerHeight', label: '货厢内高' },
  { key: 'volume', label: '货厢容积' },
];

const SIDE_LABELS: Record<string, string> = {
  both: '双侧',
  left: '左侧',
  right: '右侧',
  center: '居中',
  free: '自由位置',
};

function FieldRow({
  label,
  hint,
  value,
  onChange,
  min = 0,
  step = 1,
  unit = 'mm',
  placeholder,
  allowClear = false,
  certainty = 'confirmed',
  onToggleCertainty,
}: {
  label: string;
  hint?: string;
  value: number | null;
  onChange: (val: number | null) => void;
  min?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
  allowClear?: boolean;
  certainty?: CargoParamCertainty;
  onToggleCertainty?: () => void;
}) {
  const isLocked = certainty === 'locked';
  const isUnc = certainty === 'uncertain';
  return (
    <div
      className={`flex items-center justify-between gap-2 text-caption${isLocked ? ' cargo-param-locked-row py-0.5' : isUnc ? ' cargo-param-uncertain-row py-0.5' : ''}`}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {onToggleCertainty && (
          <ParamCertaintyToggle status={certainty} label={label} onToggle={onToggleCertainty} />
        )}
        <div className="min-w-0">
          <div
            className={`truncate ${
              isLocked ? 'text-brand font-medium' : isUnc ? 'text-warning-text font-medium' : 'text-1'
            }`}
          >
            {label}
          </div>
          {hint && <div className="text-3 truncate">{hint}</div>}
        </div>
      </div>
      <InputNumber
        size="small"
        className="w-[128px] shrink-0"
        value={value}
        min={min}
        step={step}
        disabled={isLocked}
        addonAfter={unit}
        placeholder={placeholder}
        aria-label={label}
        onChange={(v) => {
          if (v === null || v === undefined) {
            if (allowClear) onChange(null);
            return;
          }
          if (typeof v === 'number' && Number.isFinite(v)) onChange(v);
        }}
      />
    </div>
  );
}

function fmtRange(minVal: number | null, maxVal: number | null, unit: 'mm' | 'm³'): string {
  const fmt = (n: number) => (unit === 'mm' ? `${Math.round(n)}` : n.toFixed(2));
  if (minVal === null && maxVal === null) return '未设限';
  if (minVal !== null && maxVal !== null) return `${fmt(minVal)} ~ ${fmt(maxVal)} ${unit}`;
  if (minVal !== null) return `≥ ${fmt(minVal)} ${unit}`;
  return `≤ ${fmt(maxVal!)} ${unit}`;
}

export function CargoVolumeEstimator({
  scheme,
  allSchemes,
  compareSchemeIds,
  boxGeo,
  report,
  cuboid,
  onUpdateScheme,
  onSaveAsCompareScheme,
  onCompareSchemeIdsChange,
  onSendToDockFit,
}: CargoVolumeEstimatorProps) {
  const resolvedReport = useMemo(
    () => report ?? computeMeasurementReport(scheme, boxGeo),
    [report, scheme, boxGeo],
  );
  const minChannelRow = useMemo(
    () => resolvedReport.rows.find((r) => r.key === 'min') ?? null,
    [resolvedReport],
  );
  const estimate = useMemo(
    () => evaluateVolumeEstimate(scheme, boxGeo, resolvedReport, cuboid),
    [scheme, boxGeo, resolvedReport, cuboid],
  );
  const b = estimate.breakdown;
  const c = b.constraints;

  // 目标容积反求（Goal Seek）本地状态
  const [goalMetric, setGoalMetric] = useState<GoalSeekMetric>('min_channel');
  const [goalTargetInput, setGoalTargetInput] = useState<number>(() => {
    const raw = c.minVolumeM3 ?? c.maxVolumeM3 ?? scheme.measurement.targetVolumeM3;
    return raw !== null && raw !== undefined && raw > 0 ? raw : 12.99;
  });
  const goalVars = useMemo(
    () => listGoalSeekVariables(scheme, goalMetric),
    [scheme, goalMetric],
  );
  const [selectedGoalVarIds, setSelectedGoalVarIds] = useState<string[]>(() =>
    pickDefaultGoalSeekVarIds(listGoalSeekVariables(scheme, 'min_channel'), 'min_channel'),
  );
  const effectiveGoalVarIds = useMemo(() => {
    const valid = selectedGoalVarIds.filter((id) =>
      goalVars.some((v) => v.id === id && !v.locked),
    );
    return valid.length > 0 ? valid : pickDefaultGoalSeekVarIds(goalVars, goalMetric);
  }, [selectedGoalVarIds, goalVars, goalMetric]);

  const goalResult = useMemo(
    () =>
      solveVolumeGoalSeek(scheme, {
        targetVolumeM3: goalTargetInput,
        metric: goalMetric,
        selectedVarIds: effectiveGoalVarIds,
      }),
    [scheme, goalTargetInput, goalMetric, effectiveGoalVarIds],
  );

  const commitBreakdown = (
    nextB: VolumeBreakdownConfig,
    overrides?: {
      innerLengthMm?: number;
      innerWidthMm?: number;
      innerHeightMm?: number;
      doorClearHeightMm?: number;
    },
  ) => {
    onUpdateScheme((prev) => applyVolumeBreakdownToScheme(prev, nextB, overrides));
  };

  const updateConstraint = (key: keyof VolumeConstraints, val: number | null) => {
    commitBreakdown({ ...b, constraints: { ...c, [key]: val } });
  };

  const updateItemNote = (
    key: BreakdownItemKey,
    patch: { note?: string },
  ) => {
    commitBreakdown({
      ...b,
      itemNotes: {
        ...b.itemNotes,
        [key]: { ...b.itemNotes?.[key], ...patch },
      },
    });
  };

  const runSolver = (
    fn: (s: CargoScheme) => { ok: boolean; message: string; scheme: CargoScheme },
  ) => {
    const out = fn(scheme);
    if (!out.ok) {
      message.warning(out.message);
      return;
    }
    onUpdateScheme(() => out.scheme);
    message.success(out.message);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = VOLUME_ESTIMATE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const built = preset.build(scheme);
    commitBreakdown(built.breakdown, {
      innerLengthMm: built.innerLengthMm,
      innerWidthMm: built.innerWidthMm,
      innerHeightMm: built.innerHeightMm,
    });
    message.success(`已套用预设「${preset.label}」`);
  };

  const handleSaveAsCompare = () => {
    const autoName = `车高${estimate.unloadedVehicleHeightMm} · 货台${estimate.platformHeightMm} · 门框${estimate.doorClearHeightMm}`;
    onSaveAsCompareScheme(autoName);
  };

  const rangeRows = [
    {
      key: 'innerH',
      label: '货厢内高',
      current: `${estimate.innerHeightMm} mm`,
      range: fmtRange(estimate.ranges.innerHeight.minMm, estimate.ranges.innerHeight.maxMm, 'mm'),
      conflict: estimate.ranges.innerHeight.conflictMm,
      detail: '下限取门框/内高要求，上限由整车限高反扣结构层',
    },
    {
      key: 'doorH',
      label: '门框净高',
      current: `${estimate.doorClearHeightMm} mm`,
      range: fmtRange(
        estimate.ranges.doorClearHeight.minMm,
        estimate.ranges.doorClearHeight.maxMm,
        'mm',
      ),
      conflict: estimate.ranges.doorClearHeight.conflictMm,
      detail: `恒比内高低 ${estimate.doorVsInnerHeightDeltaMm} mm（上梁下探 + 门槛）`,
    },
    {
      key: 'innerW',
      label: '货厢内宽',
      current: `${estimate.innerWidthMm} mm`,
      range: fmtRange(estimate.ranges.innerWidth.minMm, estimate.ranges.innerWidth.maxMm, 'mm'),
      conflict: estimate.ranges.innerWidth.conflictMm,
      detail:
        estimate.ranges.innerWidth.regMaxMm !== null
          ? `法规允许内宽上限 ${estimate.ranges.innerWidth.regMaxMm} mm`
          : '未设外宽上限',
    },
    {
      key: 'innerL',
      label: '货厢内长',
      current: `${estimate.innerLengthMm} mm`,
      range: fmtRange(estimate.ranges.innerLength.minMm, estimate.ranges.innerLength.maxMm, 'mm'),
      conflict: estimate.ranges.innerLength.conflictMm,
      detail:
        estimate.ranges.innerLength.regMaxMm !== null
          ? `法规允许内长上限 ${estimate.ranges.innerLength.regMaxMm} mm`
          : '未设外长上限',
    },
    {
      key: 'vol',
      label: '理论容积区间',
      current: `${estimate.nominalVolumeM3.toFixed(2)} m³`,
      range: fmtRange(
        estimate.ranges.volumeByHeightM3.minM3,
        estimate.ranges.volumeByHeightM3.maxM3,
        'm³',
      ),
      conflict: 0,
      detail:
        estimate.ranges.volumeEnvelopeMaxM3 !== null
          ? `三向法规包络极限天花板 ${estimate.ranges.volumeEnvelopeMaxM3.toFixed(2)} m³`
          : '设齐外长/外宽/车高上限后可算包络极限',
    },
  ];

  return (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0 overflow-y-auto pb-2">
      {/* 顶部快捷操作条 */}
      <div className="cargo-box-topbar">
        <Space size={8} wrap>
          <span className="text-caption font-medium text-2">参考预设：</span>
          <Select
            size="small"
            className="w-[230px]"
            placeholder="选择结构与红线预设"
            value={null}
            onChange={handleApplyPreset}
            options={VOLUME_ESTIMATE_PRESETS.map((p) => ({
              label: p.label,
              value: p.id,
              title: p.description,
            }))}
            aria-label="套用容积测算预设"
          />
          <StatusDot
            tone={
              estimate.overallStatus === 'pass'
                ? 'success'
                : estimate.overallStatus === 'fail'
                  ? 'danger'
                  : 'neutral'
            }
          >
            {estimate.overallStatus === 'pass'
              ? '全部红线合规'
              : estimate.overallStatus === 'fail'
                ? `超限：${estimate.bottlenecks[0] ?? '存在冲突项'}`
                : '尚未设置红线'}
          </StatusDot>
          {listLockedParams(scheme, boxGeo).length > 0 && (
            <StatusDot tone="info">锁死 {listLockedParams(scheme, boxGeo).length} 项</StatusDot>
          )}
          {listUncertainParams(scheme, boxGeo).length > 0 && (
            <StatusDot tone="warning">待定 {listUncertainParams(scheme, boxGeo).length} 项</StatusDot>
          )}
        </Space>

        <Space size={6} wrap>
          <Tooltip title="一键将前后左右底顶板厚与门框厚度标为待确认尺寸">
            <Button
              size="small"
              onClick={() => {
                const keys = getQuickThicknessAndFrameKeys(scheme);
                onUpdateScheme((prev) => setParamCertaintyBatch(prev, keys, 'uncertain'));
                message.success(`已将板厚与门框（${keys.length} 项）标为待定`);
              }}
            >
              标板厚/门框待定
            </Button>
          </Tooltip>
          <Tooltip title="锁住整车高度上限，自动算出最大货厢内高与门框净高">
            <Button
              size="small"
              icon={<ThunderboltOutlined />}
              onClick={() => runSolver(solveMaxHeightFromVehicleCap)}
            >
              卡车高上限
            </Button>
          </Tooltip>
          <Tooltip title="锁住门框净高下限，自动反推所需内高与空载车高">
            <Button
              size="small"
              icon={<ThunderboltOutlined />}
              onClick={() => runSolver(solveMinHeightFromDoorCap)}
            >
              卡门框下限
            </Button>
          </Tooltip>
          <Tooltip title="固定内长与内高，按目标容积反算建议内宽">
            <Button
              size="small"
              onClick={() => runSolver(solveWidthForTargetVolume)}
            >
              反算内宽
            </Button>
          </Tooltip>
          <Tooltip title="固定内宽与内高，按目标容积反算建议内长">
            <Button
              size="small"
              onClick={() => runSolver(solveLengthForTargetVolume)}
            >
              反算内长
            </Button>
          </Tooltip>
          <Button
            size="small"
            type="primary"
            icon={<CopyOutlined />}
            onClick={handleSaveAsCompare}
          >
            另存为对比方案
          </Button>
          <Tooltip title="将当前货台高度与尾门参数带去月台适配验证">
            <Button size="small" icon={<BorderBottomOutlined />} onClick={onSendToDockFit}>
              验月台搭接
            </Button>
          </Tooltip>
        </Space>
      </div>

      {/* 主体两栏：左参数拆解与红线，右剖面图与可行范围 */}
      <div className="cargo-estimate-grid">
        {/* 左列：结构拆解与法规红线 */}
        <div className="flex flex-col gap-2.5 min-w-0">
          {/* 卡片 1：高度与门框结构拆解 */}
          <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-semibold text-1">高度与门框结构拆解</span>
              <span className="text-caption text-3 tabular-nums">
                空载车高 {estimate.unloadedVehicleHeightMm} mm
              </span>
            </div>

            <Segmented
              size="small"
              block
              value={b.doorFrameOverlapMode}
              onChange={(v) =>
                commitBreakdown({ ...b, doorFrameOverlapMode: v as DoorFrameOverlapMode })
              }
              options={[
                { label: '门框覆盖顶横梁', value: 'cover_roof_beam' },
                { label: '门框在顶横梁下', value: 'below_roof_beam' },
              ]}
            />

            <FieldRow
              label="门框净高（门洞）"
              hint="改动后联动反推货厢内高"
              value={estimate.doorClearHeightMm}
              min={100}
              onChange={(v) => v !== null && commitBreakdown(b, { doorClearHeightMm: v })}
            />
            <FieldRow
              label="货厢内高"
              hint={`比门框净高高 ${estimate.doorVsInnerHeightDeltaMm} mm`}
              value={estimate.innerHeightMm}
              min={200}
              certainty={getParamCertainty(scheme, 'box.inner.height')}
              onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'box.inner.height'))}
              onChange={(v) => v !== null && commitBreakdown(b, { innerHeightMm: v })}
            />
            <FieldRow
              label="门框上梁厚度"
              hint={`向箱内下探 ${estimate.doorHeaderDropIntoCavityMm} mm`}
              value={b.doorFrameHeaderMm}
              certainty={getParamCertainty(scheme, 'volume.doorFrameHeaderMm')}
              onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'volume.doorFrameHeaderMm'))}
              onChange={(v) => v !== null && commitBreakdown({ ...b, doorFrameHeaderMm: v })}
            />
            <FieldRow
              label="门沿 / 门槛（相对货台）"
              hint={
                b.doorSillMm < 0
                  ? `门沿下沉 ${Math.abs(b.doorSillMm)} mm（低于货台，不扣净高，标高 ${estimate.sillElevationMm} mm）`
                  : b.doorSillMm > 0
                    ? `门槛上凸 +${b.doorSillMm} mm（扣减净高，标高 ${estimate.sillElevationMm} mm）`
                    : `与货台面齐平（标高 ${estimate.platformHeightMm} mm）`
              }
              value={b.doorSillMm}
              min={-200}
              certainty={getParamCertainty(scheme, 'volume.doorSillMm')}
              onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'volume.doorSillMm'))}
              onChange={(v) => v !== null && commitBreakdown({ ...b, doorSillMm: v })}
            />
            <div className="border-t border-line/60 pt-2 space-y-2">
              <FieldRow
                label="货台高度（空载）"
                hint="地面 → 花纹地板上表面（内地板标高）"
                value={b.platformHeightMm}
                certainty={getParamCertainty(scheme, 'box.floorHeightMm')}
                onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'box.floorHeightMm'))}
                onChange={(v) => v !== null && commitBreakdown({ ...b, platformHeightMm: v })}
              />
              <FieldRow
                label="货箱地板料厚"
                hint={`位于货台下方 · 底盘/副车架 ${estimate.subframeElevationMm} mm`}
                value={b.floorSheetMm}
                certainty={getParamCertainty(scheme, 'box.thickness.floor')}
                onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'box.thickness.floor'))}
                onChange={(v) => v !== null && commitBreakdown({ ...b, floorSheetMm: v })}
              />
              <FieldRow
                label="顶部横梁高"
                value={b.roofBeamMm}
                certainty={getParamCertainty(scheme, 'volume.roofBeamMm')}
                onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'volume.roofBeamMm'))}
                onChange={(v) => v !== null && commitBreakdown({ ...b, roofBeamMm: v })}
              />
              <FieldRow
                label="瓦楞高"
                hint={`顶板总厚 ${b.roofBeamMm + b.roofCorrugationMm} mm`}
                value={b.roofCorrugationMm}
                certainty={getParamCertainty(scheme, 'volume.roofCorrugationMm')}
                onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'volume.roofCorrugationMm'))}
                onChange={(v) => v !== null && commitBreakdown({ ...b, roofCorrugationMm: v })}
              />
              <Input
                size="small"
                placeholder="瓦楞备注（如：浅瓦楞兼顾 30mm 天线）"
                value={b.roofCorrugationNote ?? ''}
                onChange={(e) => commitBreakdown({ ...b, roofCorrugationNote: e.target.value })}
              />
              {scheme.doors.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-caption">
                  <span className="text-2 shrink-0">同步门洞</span>
                  <Select
                    size="small"
                    className="w-[156px]"
                    value={b.linkedDoorId ?? 'none'}
                    onChange={(v) =>
                      commitBreakdown({ ...b, linkedDoorId: v === 'none' ? null : String(v) })
                    }
                    options={[
                      { label: '不同步具体门洞', value: 'none' },
                      ...scheme.doors.map((d) => ({
                        label: `${d.code} · ${d.label}`,
                        value: d.id,
                      })),
                    ]}
                    aria-label="同步关联门洞"
                  />
                </div>
              )}
            </div>
          </div>

          {/* 卡片 2：长宽与壁板结构 */}
          <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-semibold text-1">长宽与壁板结构</span>
              <span className="text-caption text-3 tabular-nums">
                外廓 {estimate.outerLengthMm} × {estimate.outerWidthMm} mm
              </span>
            </div>
            <FieldRow
              label="货厢内长 (X)"
              hint={`前后板厚合计 ${estimate.wallThicknessSumXMm} mm`}
              value={estimate.innerLengthMm}
              min={200}
              certainty={getParamCertainty(scheme, 'box.inner.length')}
              onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'box.inner.length'))}
              onChange={(v) => {
                if (v === null) return;
                const res = applyCertaintyAwareAxisEdit(scheme, { kind: 'inner', axis: 'length', value: v });
                if (res.warning) {
                  message.warning(res.warning);
                  if (res.scheme !== scheme) onUpdateScheme(() => res.scheme);
                } else if (res.autoAdjustedNote) {
                  onUpdateScheme(() => res.scheme);
                  message.info(res.autoAdjustedNote);
                } else {
                  commitBreakdown(b, { innerLengthMm: v });
                }
              }}
            />
            <FieldRow
              label="货厢内宽 (Y)"
              hint={`左右板厚合计 ${estimate.wallThicknessSumYMm} mm`}
              value={estimate.innerWidthMm}
              min={200}
              certainty={getParamCertainty(scheme, 'box.inner.width')}
              onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, 'box.inner.width'))}
              onChange={(v) => {
                if (v === null) return;
                const res = applyCertaintyAwareAxisEdit(scheme, { kind: 'inner', axis: 'width', value: v });
                if (res.warning) {
                  message.warning(res.warning);
                  if (res.scheme !== scheme) onUpdateScheme(() => res.scheme);
                } else if (res.autoAdjustedNote) {
                  onUpdateScheme(() => res.scheme);
                  message.info(res.autoAdjustedNote);
                } else {
                  commitBreakdown(b, { innerWidthMm: v });
                }
              }}
            />
            <div className="grid grid-cols-2 gap-2 pt-1">
              {(['front', 'rear', 'left', 'right'] as const).map((side) => {
                const labelMap = { front: '前板厚', rear: '后板厚', left: '左板厚', right: '右板厚' };
                const tKey = `box.thickness.${side}`;
                const st = getParamCertainty(scheme, tKey);
                const isLocked = st === 'locked';
                const isUnc = st === 'uncertain';
                return (
                  <div
                    key={side}
                    className={`flex items-center justify-between gap-1 text-caption${isLocked ? ' cargo-param-locked-row py-0.5 pr-1' : isUnc ? ' cargo-param-uncertain-row py-0.5 pr-1' : ''}`}
                  >
                    <div className="flex items-center gap-0.5 min-w-0">
                      <ParamCertaintyToggle
                        status={st}
                        label={labelMap[side]}
                        onToggle={() => onUpdateScheme((p) => cycleParamCertainty(p, tKey))}
                      />
                      <span
                        className={`truncate ${
                          isLocked ? 'text-brand font-medium' : isUnc ? 'text-warning-text font-medium' : 'text-3'
                        }`}
                      >
                        {labelMap[side]}
                      </span>
                    </div>
                    <InputNumber
                      size="small"
                      className="w-[62px] shrink-0"
                      min={0}
                      disabled={isLocked}
                      aria-label={labelMap[side]}
                      value={scheme.box.thickness[side]}
                      onChange={(val) => {
                        if (typeof val !== 'number' || !Number.isFinite(val)) return;
                        const res = applyCertaintyAwareAxisEdit(scheme, {
                          kind: 'thickness',
                          side,
                          value: val,
                          fallbackAnchor: scheme.box.driveMode === 'outer' ? 'outer' : 'inner',
                        });
                        if (res.warning) message.warning(res.warning);
                        else if (res.autoAdjustedNote) message.info(res.autoAdjustedNote);
                        if (res.scheme !== scheme) onUpdateScheme(() => res.scheme);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* 卡片 2.5：内部构件 / 管货槽厚度（直接影响主通道最小容积） */}
          {scheme.members.length > 0 && (
            <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption font-semibold text-1">内部构件 / 管货槽厚度</span>
                <span className="text-caption text-3 tabular-nums">
                  {minChannelRow ? `最小容积 ${minChannelRow.volumeM3.toFixed(2)} m³` : ''}
                </span>
              </div>
              {scheme.members.map((m) => {
                const key = `member:${m.id}.depthMm`;
                return (
                  <FieldRow
                    key={m.id}
                    label={`${m.label}（${SIDE_LABELS[m.side] ?? m.side}）`}
                    hint={`高 ${Math.round(m.heightMm)} mm · 底标高 ${Math.round(m.zBottomMm)} mm`}
                    value={Math.round(m.depthMm)}
                    min={0}
                    step={5}
                    certainty={getParamCertainty(scheme, key)}
                    onToggleCertainty={() => onUpdateScheme((p) => cycleParamCertainty(p, key))}
                    onChange={(v) => {
                      if (v === null) return;
                      onUpdateScheme((p) => ({
                        ...p,
                        members: p.members.map((item) =>
                          item.id === m.id
                            ? item.side === 'free'
                              ? { ...item, depthMm: v, yEndMm: item.yStartMm + v }
                              : { ...item, depthMm: v }
                            : item,
                        ),
                      }));
                    }}
                  />
                );
              })}
            </div>
          )}

          {/* 卡片 3：法规与工程约束红线 */}
          <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2">
            <div className="text-caption font-semibold text-1">法规与工程约束红线（留空不限）</div>
            <FieldRow
              label="空载整车高上限"
              value={c.maxVehicleHeightMm}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('maxVehicleHeightMm', v)}
            />
            <FieldRow
              label="整车外宽上限"
              value={c.maxOuterWidthMm}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('maxOuterWidthMm', v)}
            />
            <FieldRow
              label="货箱外长上限"
              value={c.maxOuterLengthMm}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('maxOuterLengthMm', v)}
            />
            <FieldRow
              label="货台高度下限"
              value={c.minPlatformHeightMm}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('minPlatformHeightMm', v)}
            />
            <FieldRow
              label="门框净高下限"
              value={c.minDoorClearHeightMm}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('minDoorClearHeightMm', v)}
            />
            <FieldRow
              label="货厢内高下限"
              value={c.minInnerHeightMm}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('minInnerHeightMm', v)}
            />
            <FieldRow
              label="目标容积上限"
              unit="m³"
              step={0.1}
              value={c.maxVolumeM3}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('maxVolumeM3', v)}
            />
            <FieldRow
              label="目标容积下限"
              unit="m³"
              step={0.1}
              value={c.minVolumeM3}
              allowClear
              placeholder="不限"
              onChange={(v) => updateConstraint('minVolumeM3', v)}
            />

            <details className="pt-1 border-t border-line/60">
              <summary className="cursor-pointer text-caption text-2 select-none">
                编辑研发对齐备注
              </summary>
              <div className="flex flex-col gap-1.5 pt-2">
                {NOTE_KEYS.map(({ key, label }) => {
                  const meta = b.itemNotes?.[key];
                  return (
                    <div key={key} className="flex items-center gap-1.5">
                      <span className="text-caption text-2 w-[56px] shrink-0">{label}</span>
                      <Input
                        size="small"
                        placeholder="对齐说明"
                        value={meta?.note ?? ''}
                        onChange={(e) => updateItemNote(key, { note: e.target.value })}
                      />
                    </div>
                  );
                })}
              </div>
            </details>
          </div>
        </div>

        {/* 右列：自动推算提示 + 结构剖面图 + 多口径容积 + 可行区间表 */}
        <div className="flex flex-col gap-2.5 min-w-0">
          <ParamInferenceBanner scheme={scheme} boxGeo={boxGeo} onUpdateScheme={onUpdateScheme} />
          <VolumeSectionDiagram estimate={estimate} schemeName={scheme.name} scheme={scheme} />

          {/* 多口径容积摘要（新增主通道最小容积，直接联动管货槽厚度） */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-2">
              <div className="text-caption text-3">理论容积（内长×内宽×内高）</div>
              <div className="text-section font-semibold text-1 tabular-nums">
                {estimate.nominalVolumeM3.toFixed(2)} m³
              </div>
              <div className="text-caption text-3 tabular-nums">{estimate.nominalFormulaText}</div>
            </div>
            <div className="rounded-lg border border-brand/40 bg-brand-weak/30 px-3 py-2">
              <div className="text-caption text-brand font-medium">主通道最小容积（扣管货槽）</div>
              <div className="text-section font-semibold text-1 tabular-nums">
                {minChannelRow ? `${minChannelRow.volumeM3.toFixed(3)} m³` : '—'}
              </div>
              <div className="text-caption text-3 tabular-nums">
                {minChannelRow?.formulaText ?? '按最小净距乘积'}
              </div>
            </div>
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-2">
              <div className="text-caption text-3">实际几何容积（扣内部构件）</div>
              <div className="text-section font-semibold text-1 tabular-nums">
                {estimate.geometricVolumeM3 !== null
                  ? `${estimate.geometricVolumeM3.toFixed(2)} m³`
                  : '—'}
              </div>
              <div className="text-caption text-3 tabular-nums">
                {estimate.memberLossM3 !== null
                  ? `构件占用约 ${estimate.memberLossM3.toFixed(3)} m³`
                  : '未含构件扣除'}
              </div>
            </div>
            <div className="rounded-lg border border-line bg-surface-2 px-3 py-2">
              <div className="text-caption text-3">最大可装长方体容积</div>
              <div className="text-section font-semibold text-1 tabular-nums">
                {estimate.maxCuboidVolumeM3 !== null
                  ? `${estimate.maxCuboidVolumeM3.toFixed(2)} m³`
                  : '—'}
              </div>
              <div className="text-caption text-3 tabular-nums">
                {estimate.suggestions.targetVolumeM3 !== null &&
                estimate.suggestions.widthForTargetMm !== null
                  ? `达 ${estimate.suggestions.targetVolumeM3.toFixed(2)} m³ 建议内宽 ${estimate.suggestions.widthForTargetMm} mm`
                  : '填目标容积后给出反算建议'}
              </div>
            </div>
          </div>

          {/* 目标容积反求（Goal Seek） */}
          <div
            className="rounded-lg border border-line bg-surface-2 p-3 space-y-2.5"
            aria-label="目标容积反求"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Space size={8} wrap>
                <span className="text-caption font-semibold text-1">目标容积反求（Goal Seek）</span>
                <InputNumber
                  size="small"
                  className="w-[122px]"
                  min={0.5}
                  max={100}
                  step={0.01}
                  precision={2}
                  addonAfter="m³"
                  aria-label="目标容积值"
                  value={goalTargetInput}
                  onChange={(v) => {
                    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
                      setGoalTargetInput(v);
                    }
                  }}
                />
                <Segmented
                  size="small"
                  aria-label="反求容积口径"
                  value={goalMetric}
                  onChange={(v) => setGoalMetric(v as GoalSeekMetric)}
                  options={[
                    { label: '主通道最小容积', value: 'min_channel' },
                    { label: '实际几何容积', value: 'geometric' },
                    { label: '理论毛容积', value: 'nominal' },
                  ]}
                />
              </Space>

              <Button
                size="small"
                type="primary"
                icon={<ThunderboltOutlined />}
                disabled={
                  !goalResult.solvedScheme ||
                  (goalResult.status !== 'solved' && goalResult.status !== 'unreachable')
                }
                onClick={() => {
                  if (!goalResult.solvedScheme) return;
                  onUpdateScheme(() => goalResult.solvedScheme!);
                  message.success(
                    goalResult.status === 'solved'
                      ? `已应用反求结果：${goalResult.detail}`
                      : `已调整至最接近极限：${goalResult.achievedVolumeM3.toFixed(3)} m³`,
                  );
                }}
              >
                一键应用反求结果
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-3 mr-1">允许调整的参数（自动跳过锁死项）：</span>
              {goalVars.map((v) => {
                const selected = effectiveGoalVarIds.includes(v.id);
                const sens =
                  Math.abs(v.deltaM3Per10Mm) > 1e-4
                    ? ` ${v.deltaM3Per10Mm > 0 ? '+' : '−'}${Math.abs(v.deltaM3Per10Mm).toFixed(3)}/10mm`
                    : '';
                return (
                  <Tooltip
                    key={v.id}
                    title={
                      v.locked
                        ? `已锁死：${v.lockReason ?? '不可修改'}`
                        : `当前 ${v.currentMm} mm（可调 ${v.minMm}~${v.maxMm} mm）${sens}`
                    }
                  >
                    <button
                      type="button"
                      disabled={v.locked}
                      aria-pressed={selected}
                      className={`cargo-compare-metric-chip${selected ? ' is-active' : ''}${v.locked ? ' opacity-50 cursor-not-allowed' : ''}`}
                      onClick={() => {
                        if (v.locked) return;
                        setSelectedGoalVarIds((prev) =>
                          prev.includes(v.id)
                            ? prev.filter((id) => id !== v.id)
                            : [...prev, v.id],
                        );
                      }}
                    >
                      {v.locked ? '锁 ' : ''}
                      {v.label} ({v.currentMm})
                    </button>
                  </Tooltip>
                );
              })}
            </div>

            <div className="rounded-md border border-line/70 bg-surface-1 px-2.5 py-2 text-caption space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusDot
                  tone={
                    goalResult.status === 'solved' || goalResult.status === 'already_met'
                      ? 'success'
                      : goalResult.status === 'unreachable'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  <span className="font-medium text-1">{goalResult.summary}</span>
                </StatusDot>
                <span className="text-3 tabular-nums">
                  当前 {goalResult.currentVolumeM3.toFixed(3)} m³ → 目标 {goalResult.targetVolumeM3.toFixed(2)} m³
                </span>
              </div>
              {goalResult.detail && <div className="text-3">{goalResult.detail}</div>}
              {goalResult.adjustments.length > 0 && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 tabular-nums text-2">
                  {goalResult.adjustments.map((adj) => (
                    <span key={adj.id}>
                      {adj.label}：{adj.currentMm} →{' '}
                      <strong className="text-brand">{adj.suggestedMm} mm</strong>
                      {adj.deltaMm !== 0 && (
                        <span className="text-3">
                          （{adj.deltaMm > 0 ? '+' : '−'}
                          {Math.abs(adj.deltaMm)} mm
                          {Math.abs(adj.deltaM3Per10Mm) > 1e-4
                            ? ` · 灵敏度 ${adj.deltaM3Per10Mm > 0 ? '+' : '−'}${Math.abs(adj.deltaM3Per10Mm).toFixed(3)} m³/10mm`
                            : ''}
                          ）
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 可行区间与红线校核 */}
          <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-caption font-semibold text-1">可行尺寸区间与容积范围</span>
              {estimate.bottlenecks.length > 0 && (
                <StatusDot tone="warning">{estimate.bottlenecks.join(' · ')}</StatusDot>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-caption border-collapse">
                <thead>
                  <tr className="border-b border-line text-3">
                    <th className="text-left py-1 pr-2 font-medium">维度</th>
                    <th className="text-right py-1 px-2 font-medium">当前值</th>
                    <th className="text-right py-1 px-2 font-medium">可行范围</th>
                    <th className="text-left py-1 pl-2 font-medium">约束说明</th>
                  </tr>
                </thead>
                <tbody>
                  {rangeRows.map((row) => (
                    <tr key={row.key} className="border-b border-line/60">
                      <td className="py-1.5 pr-2 text-1 font-medium whitespace-nowrap">{row.label}</td>
                      <td className="py-1.5 px-2 text-right tabular-nums text-1 whitespace-nowrap">
                        {row.current}
                      </td>
                      <td
                        className={`py-1.5 px-2 text-right tabular-nums whitespace-nowrap ${
                          row.conflict > 0 ? 'text-danger font-medium' : 'text-1'
                        }`}
                      >
                        {row.range}
                        {row.conflict > 0 ? `（冲突 ${Math.round(row.conflict)} mm）` : ''}
                      </td>
                      <td className="py-1.5 pl-2 text-3">{row.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 逐项红线余量 */}
          <div className="rounded-lg border border-line bg-surface-2 p-3">
            <div className="text-caption font-semibold text-1 mb-2">红线余量核查</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2 text-caption">
              {estimate.checks.map((ck, idx) => {
                const marginStr =
                  ck.margin === null
                    ? '未设限'
                    : ck.unit === 'mm'
                      ? `${ck.margin >= 0 ? '余' : '超'} ${Math.round(Math.abs(ck.margin))} mm`
                      : `${ck.margin >= 0 ? '余' : '超'} ${Math.abs(ck.margin).toFixed(2)} m³`;
                return (
                  <div
                    key={`${ck.key}-${ck.direction}-${idx}`}
                    className="flex items-center justify-between gap-2 py-1 border-b border-line/50"
                  >
                    <StatusDot
                      tone={
                        ck.status === 'pass'
                          ? 'success'
                          : ck.status === 'fail'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      <span className="text-1">{ck.label}</span>
                    </StatusDot>
                    <span className="tabular-nums text-2 whitespace-nowrap">
                      {ck.unit === 'mm' ? Math.round(ck.actual) : ck.actual.toFixed(2)} {ck.unit}
                      {ck.limit !== null
                        ? ` / ${ck.direction === 'max' ? '≤' : '≥'} ${ck.limit}（${marginStr}）`
                        : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 底部多方案研发对齐表 */}
      <CargoAlignmentTable
        schemes={allSchemes}
        selectedIds={compareSchemeIds}
        onSelectedIdsChange={onCompareSchemeIdsChange}
      />
    </div>
  );
}
