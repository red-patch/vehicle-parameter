import { useState } from 'react';
import { Button, Modal } from 'antd';
import { reach, sampleSpace, finalHits, tipInsideSlot } from '../../utils/dockFit/limits';
import { lipOnFloor, noTailgate, slotMode, facilityErrors } from '../../utils/dockFit/ramp';
import type { DockFitScenario, DockFitEvaluation, DockPoseSnapshot } from '../../utils/dockFit/types';

export function LimitsPanel({
  scenario: s,
  evaluation: e,
  pose: active,
  pause,
  onOpenTimingSearch,
}: {
  scenario: DockFitScenario;
  evaluation: DockFitEvaluation;
  pose: DockPoseSnapshot;
  pause: () => void;
  onOpenTimingSearch?: () => void;
}) {
  const p = e.finalDocking.pose,
    slot = slotMode(s);
  const { limit, margin, depth, reachMargin, remaining } = reach(s, p);
  const [grid, setGrid] = useState<ReturnType<typeof sampleSpace> | null>(null);
  const [hover, setHover] = useState('');
  const missing = e.missingCriticalFields.length > 0 || !!facilityErrors(s).length;
  const row = (title: string, value: string, bad = false) => (
    <div className="flex justify-between gap-2">
      <span className="text-2">{title}</span>
      <span className={bad ? 'text-danger-text' : 'text-1 tabular-nums'}>{value}</span>
    </div>
  );
  const gateHit =
    slot &&
    finalHits(s, p).find((h) =>
      [h.partA, h.partB].some((id) => id.startsWith('tailgate') || id.startsWith('link_')),
    );
  const fits = tipInsideSlot(s, p) && !gateHit && !p.limitViolations.length;
  return (
    <section
      className="p-2 space-y-1 rounded-md border border-default"
      style={{ fontSize: 'var(--fs-caption)', background: 'var(--surface-1)' }}
    >
      <div className="font-semibold mb-1">{slot ? '入槽与够达' : '停车与够达'} · mm</div>
      {missing ? (
        <div>参数缺失或冲突，请检查下方判定</div>
      ) : (
        <>
          {row('后轮约束下最小停车 X', String(limit))}
          {!!s.bay.rampHeightMm && row('扣除停车误差后余量', String(Math.floor(margin)), margin < 0)}
          {row(
            (lipOnFloor(s) ? '板舌至货台' : '尾板搭接') + '纵向估算',
            reachMargin < 0 ? '还差 ' + Math.ceil(-reachMargin) : '余 ' + Math.floor(reachMargin),
            reachMargin < 0,
          )}
          {slot && (
            <>
              {row('终态尾板入槽', fits ? '几何可容纳' : '受限', !fits)}
              {row(
                '板尖深度 / 槽后余量',
                Math.round(depth) + ' / ' + Math.round(remaining),
                depth <= 0 || remaining < 0,
              )}
              {gateHit && <div className="text-danger-text">{gateHit.reason}</div>}
            </>
          )}
          {!noTailgate(s) && <Button
            block
            size="small"
            onClick={() => {
              pause();
              setHover('');
              setGrid(sampleSpace(s, active));
            }}
          >
            反算当前帧操作空间
          </Button>}
          {slot && onOpenTimingSearch && (
            <Button
              block
              size="small"
              type="primary"
              ghost
              onClick={() => {
                pause();
                onOpenTimingSearch();
              }}
            >
              反算停车与降板时机
            </Button>
          )}
        </>
      )}
      {grid && (
        <Modal title="尾板操作空间" open onCancel={() => setGrid(null)} width={660} footer={null}>
          <div className="text-2">
            停车 X {Math.round(active.vehicleRearCenter[0])} mm 车身俯仰 {active.vehiclePitchDeg.toFixed(1)}°
            地板后缘 {Math.round(active.vehicleRearCenter[2])} mm
          </div>
          <div className="my-3 font-medium">
            {grid.count
              ? '可用采样点 ' +
                grid.count +
                (slot
                  ? grid.maxDepth
                    ? ' 该位置最大采样入槽深度 ' + Math.floor(grid.maxDepth) + ' mm'
                    : ' 该位置未采到入槽姿态'
                  : '')
              : '当前采样未找到可用姿态'}
          </div>
          {slot && (
            <div className="text-2">
              固定当前升降和相对倾角，沿 X 每 25 mm 试算。
              {grid.nearest === null
                ? '未采到入槽位置。'
                : '最近入槽停车 X ' +
                  Math.ceil(grid.nearest) +
                  ' mm，最大入槽深度 ' +
                  Math.floor(grid.deepest) +
                  ' mm。'}
            </div>
          )}
          <svg viewBox="0 0 576 292" className="w-full" role="img" aria-label="横轴升降量，纵轴尾板相对倾角">
            <rect x={52} y={16} width={500} height={226} fill="var(--danger-weak)" />
            {grid.rows.map((row, i) =>
              row.map((ok, j) => {
                const w = 500 / grid.lifts.length,
                  h = 226 / grid.angles.length;
                const note =
                  '升降 ' +
                  grid.lifts[j].toFixed(1) +
                  ' mm 倾角 ' +
                  grid.angles[i].toFixed(1) +
                  '° ' +
                  (ok === 'outside' ? '槽外无干涉' : ok ? '可用' : '受限');
                return (
                  <rect
                    key={i + '-' + j}
                    x={52 + j * w}
                    y={242 - (i + 1) * h}
                    width={w}
                    height={h}
                    stroke="var(--surface-1)"
                    strokeWidth={0.45}
                    fill={ok === 'outside' ? 'var(--text-3)' : ok ? 'var(--brand-fill)' : 'transparent'}
                    onPointerEnter={() => setHover(note)}
                    onClick={() => setHover(note)}
                  >
                    <title>{note}</title>
                  </rect>
                );
              }),
            )}
            <g fontSize={12} fill="currentColor">
              <text x="4" y="26">
                {grid.angles.at(-1)?.toFixed(1)}°
              </text>
              <text x="4" y="241">
                {grid.angles[0].toFixed(1)}°
              </text>
              <text x="52" y="260">
                {grid.lifts[0]}
              </text>
              <text x="552" y="260" textAnchor="end">
                {grid.lifts.at(-1)}
              </text>
              <text x="302" y="279" textAnchor="middle">
                根轴升降量（mm）
              </text>
            </g>
          </svg>
          <div className="font-medium mb-2">
            {hover ||
              (slot ? '蓝色入槽 · 灰色槽外无干涉 · 浅红受限' : '蓝色可用 · 浅红受限') + ' · 指向格子查看姿态'}
          </div>
          <div className="text-2">
            纵轴为相对车厢倾角。固定本帧车辆、主板和板舌，按 25 mm、1° 加端点及当前值采样。
            仅表示单帧几何可行，不保证连续通过。
          </div>
        </Modal>
      )}
    </section>
  );
}
