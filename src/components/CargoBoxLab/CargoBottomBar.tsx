import { useState } from 'react';
import { Button, InputNumber, Segmented, Select, Slider, Space } from 'antd';
import { DownOutlined, UpOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import type {
  AxisKey,
  CargoScheme,
  DoorCollisionScanResult,
  MaxCuboidResult,
  MeasurementReport,
  MinClearanceMode,
  ResolvedBoxGeometry,
  SliceState,
} from '../../utils/cargoBox';

interface CargoBottomBarProps {
  scheme: CargoScheme;
  boxGeo: ResolvedBoxGeometry;
  report: MeasurementReport | null;
  cuboid: MaxCuboidResult | null;
  collision: DoorCollisionScanResult | null;
  workerBusy: boolean;
  slice: SliceState;
  highlightedMeasureKey: string | null;
  onHighlightMeasure: (key: string | null) => void;
  onSliceChange: (next: SliceState) => void;
  onOpenAllDoors: (ratio: number) => void;
  onLeafRatioChange: (doorId: string, leafId: string, ratio: number) => void;
  onTargetVolumeChange: (val: number | null) => void;
  onMinModeChange: (mode: MinClearanceMode) => void;
  onScopeChange: (scopeId: string) => void;
  onOpenVolumeEstimator?: () => void;
}

function fmtDelta(v: number | null, digits = 3): string {
  if (v === null) return '—';
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`;
}

export function CargoBottomBar({
  scheme,
  boxGeo,
  report,
  cuboid,
  collision,
  workerBusy,
  slice,
  highlightedMeasureKey,
  onHighlightMeasure,
  onSliceChange,
  onOpenAllDoors,
  onLeafRatioChange,
  onTargetVolumeChange,
  onMinModeChange,
  onScopeChange,
  onOpenVolumeEstimator,
}: CargoBottomBarProps) {
  const [collapsed, setCollapsed] = useState(true);
  const [tab, setTab] = useState<'doors' | 'measure' | 'slice' | 'collision'>('measure');

  const maxSliceCoord =
    slice.axis === 'x'
      ? boxGeo.inner.length
      : slice.axis === 'y'
        ? boxGeo.inner.width
        : boxGeo.inner.height;

  const obstacleCount = collision?.events.filter((e) => !e.isPhysicalStop).length ?? 0;
  const stopCount = collision?.events.filter((e) => e.isPhysicalStop).length ?? 0;

  return (
    <div className={`cargo-box-bottom ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Space size={8} wrap>
          <Segmented
            size="small"
            aria-label="测量与控制"
            value={collapsed ? '' : tab}
            onChange={(v) => {
              setTab(v as typeof tab);
              setCollapsed(false);
            }}
            options={[
              { label: '空间测量', value: 'measure' },
              { label: '开关门', value: 'doors' },
              { label: '动态剖切', value: 'slice' },
              { label: `碰撞检查 (${obstacleCount})`, value: 'collision' },
            ]}
          />
          {report?.outerBasisBanner && (
            <StatusDot tone="warning">{report.outerBasisBanner}</StatusDot>
          )}
          {workerBusy && <span className="text-caption text-3">后台重算中…</span>}
        </Space>
        <Space className="cargo-door-actions" size={6}>
          <Button size="small" disabled={!scheme.doors.length} onClick={() => onOpenAllDoors(0)}>全关</Button>
          <Button size="small" disabled={!scheme.doors.length} onClick={() => onOpenAllDoors(1)}>全开</Button>
          <Button
            size="small"
            type="text"
            aria-label={collapsed ? '展开测量与控制' : '收起测量与控制'}
            icon={collapsed ? <UpOutlined /> : <DownOutlined />}
            onClick={() => setCollapsed((c) => !c)}
          />
        </Space>
      </div>

      {!collapsed && tab === 'doors' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
          {scheme.doors.map((d) =>
            d.leaves.map((l) => (
              <div key={l.id} className="flex items-center gap-2 text-caption">
                <span className="w-[100px] truncate text-2">{d.code}·{l.label}</span>
                <Slider
                  className="flex-1 m-0"
                  min={0}
                  max={100}
                  value={Math.round(l.openRatio * 100)}
                  onChange={(val) => onLeafRatioChange(d.id, l.id, val / 100)}
                />
                <span className="w-[38px] text-right tabular-nums text-1">
                  {Math.round(l.openRatio * 100)}%
                </span>
              </div>
            )),
          )}
          {scheme.doors.length === 0 && <div className="text-caption text-3">尚未添加门洞</div>}
        </div>
      )}

      {!collapsed && tab === 'slice' && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Segmented
            size="small"
            value={slice.axis ?? 'off'}
            onChange={(v) => {
              const axis = v === 'off' ? null : (v as AxisKey);
              onSliceChange({
                axis,
                positionMm: axis === 'x' ? boxGeo.inner.length / 2 : axis === 'y' ? boxGeo.inner.width / 2 : boxGeo.inner.height / 2,
              });
            }}
            options={[
              { label: '关闭剖切', value: 'off' },
              { label: '横剖 X', value: 'x' },
              { label: '纵剖 Y', value: 'y' },
              { label: '水平剖 Z', value: 'z' },
            ]}
          />
          {slice.axis && (
            <>
              <Slider
                className="w-[240px] m-0"
                min={0}
                max={Math.max(10, Math.round(maxSliceCoord))}
                value={Math.round(slice.positionMm)}
                onChange={(v) => onSliceChange({ ...slice, positionMm: v })}
              />
              <InputNumber
                size="small"
                className="w-[100px]"
                min={0}
                max={Math.round(maxSliceCoord)}
                value={Math.round(slice.positionMm)}
                addonAfter="mm"
                onChange={(v) => onSliceChange({ ...slice, positionMm: v ?? 0 })}
              />
            </>
          )}
        </div>
      )}

      {!collapsed && tab === 'measure' && report && (
        <div className="space-y-2 pt-1">
          <div className="flex flex-wrap items-center gap-3 text-caption">
            <label className="flex items-center gap-1.5">
              <span className="text-3">测量范围</span>
              <Select
                size="small"
                className="w-[100px]"
                value={scheme.measurement.scopeId}
                onChange={onScopeChange}
                options={[
                  { label: '全厢', value: 'all' },
                  ...(scheme.box.compartments?.map((c) => ({ label: c.label, value: c.id })) ?? []),
                ]}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-3">最小口径</span>
              <Select
                size="small"
                className="w-[132px]"
                value={scheme.measurement.minClearanceMode}
                onChange={(v) => onMinModeChange(v as MinClearanceMode)}
                options={[
                  { label: '主通道核心段', value: 'primary_channel' },
                  { label: '按构件投影扣除', value: 'member_projection' },
                ]}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-3">目标容积</span>
              <InputNumber
                size="small"
                className="w-[108px]"
                step={0.1}
                placeholder="可留空"
                value={scheme.measurement.targetVolumeM3}
                addonAfter="m³"
                onChange={(v) => onTargetVolumeChange(v ?? null)}
              />
            </label>
            {cuboid && cuboid.found && (
              <span className="text-2 tabular-nums">
                最大可容纳长方体：{Math.round(cuboid.lengthMm)} × {Math.round(cuboid.widthMm)} × {Math.round(cuboid.heightMm)} mm = <strong className="text-1">{cuboid.volumeM3.toFixed(3)} m³</strong>
                {cuboid.deltaM3 !== null ? ` (${fmtDelta(cuboid.deltaM3)})` : ''}
                {cuboid.isEstimate ? ' · 估算' : ''}
              </span>
            )}
            {onOpenVolumeEstimator && (
              <Button size="small" type="link" className="px-1" onClick={onOpenVolumeEstimator}>
                去容积测算 →
              </Button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-caption">
              <thead>
                <tr className="border-b border-line text-3">
                  <th className="text-left py-1 pr-2 font-medium">口径</th>
                  <th className="text-left py-1 pr-2 font-medium">尺寸 / 计算式 (mm)</th>
                  <th className="text-right py-1 px-2 font-medium">结果 (m³)</th>
                  <th className="text-right py-1 pl-2 font-medium">差值 (m³)</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => {
                  const active = highlightedMeasureKey === r.key;
                  return (
                    <tr
                      key={r.key}
                      className={`border-b border-line/60 cursor-pointer hover:bg-surface-hover ${active ? 'bg-surface-selected' : ''}`}
                      onClick={() => onHighlightMeasure(active ? null : r.key)}
                    >
                      <td className="py-1 pr-2 text-1">{r.label}{r.isEstimate ? '（估）' : ''}</td>
                      <td className="py-1 pr-2 text-2 tabular-nums">{r.formulaText}</td>
                      <td className="py-1 px-2 text-right font-medium tabular-nums text-1">{r.volumeM3.toFixed(3)}</td>
                      <td className="py-1 pl-2 text-right tabular-nums text-2">{fmtDelta(r.deltaM3)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(report.bottlenecks.length > 0 || report.totalMemberOverlapNote) && (
            <div className="flex flex-wrap gap-2 text-caption text-3">
              {report.totalMemberOverlapNote && <span>{report.totalMemberOverlapNote}</span>}
              {report.bottlenecks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="px-1.5 py-0.5 rounded bg-surface-3 text-2 hover:text-1"
                  onClick={() => {
                    onSliceChange({ axis: b.axis === 'y' ? 'z' : 'x', positionMm: b.sliceCoordMm });
                    onHighlightMeasure('min');
                  }}
                >
                  {b.label} {Math.round(b.clearanceMm)} mm
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!collapsed && tab === 'collision' && collision && (
        <div className="space-y-1.5 pt-1 text-caption">
          <div className="flex flex-wrap items-center gap-3">
            {obstacleCount === 0 ? (
              <StatusDot tone="success">未检测到障碍或门扇碰撞</StatusDot>
            ) : (
              <StatusDot tone="danger">{`检测到 ${obstacleCount} 处碰撞风险`}</StatusDot>
            )}
            {stopCount > 0 && (
              <StatusDot tone="neutral">{`${stopCount} 处 270° 贴壁物理止位`}</StatusDot>
            )}
            <span className="text-3 tabular-nums">
              采样步长：角 {collision.angleStepDeg}° / 行程 {collision.travelStepMm} mm（共 {collision.stepCount} 步）
            </span>
          </div>
          {collision.events.map((ev, i) => (
            <div key={`${ev.leafId}-${i}`} className="flex items-center justify-between py-0.5 border-b border-line/50">
              <span>
                {ev.isPhysicalStop ? '【物理止位】' : '【干涉】'}
                {ev.leafLabel} → {ev.hitObjectLabel}
              </span>
              <span className="tabular-nums text-2">
                {ev.angleDeg > 0 ? `${ev.angleDeg.toFixed(1)}°` : `${Math.round(ev.travelMm)} mm`} · 穿透 {ev.penetrationMm.toFixed(1)} mm
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
