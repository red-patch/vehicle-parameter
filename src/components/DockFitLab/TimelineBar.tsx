// 底部动作时间轴与自由调试滑块栏（承接 动画/自由调试 与 A/B 停车顺序 切换）

import React from 'react';
import { Button, Dropdown, Popover, Segmented, Slider, Space, Tag, Tooltip } from 'antd';
import {
  BorderOutlined,
  PauseOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  StepBackwardOutlined,
  StepForwardOutlined,
  DownOutlined,
} from '@ant-design/icons';
import { LIGHT_DOCK_PALETTE } from '../../design-tokens';
import { armAngle, liftFromAngle } from '../../utils/dockFit/linkage';
import { getMaxDoorAngleDeg } from '../../utils/dockFit/rearDoor';
import type {
  DockScenarioType,
  FreeDebugOverrides,
  InterferenceEvent,
  MotionTimeline,
  ParkingStrategy,
  RearDoorType,
  TailgateParams,
} from '../../utils/dockFit/types';
import type { DockWorkMode } from './DockTopBar';

const P = LIGHT_DOCK_PALETTE;

interface TimelineBarProps {
  compact?: boolean;
  scenarioType: DockScenarioType;
  strategy: ParkingStrategy;
  gate: TailgateParams;
  rearDoorType: RearDoorType;
  workMode: DockWorkMode;
  timeline: MotionTimeline;
  currentTimeSec: number;
  isPlaying: boolean;
  playbackSpeed: number;
  allInterferences: InterferenceEvent[];
  freeDebug: Required<
    Pick<
      FreeDebugOverrides,
      | 'parkingDistanceMm'
      | 'lateralOffsetMm'
      | 'yawDeg'
      | 'deckPitchDeg'
      | 'lipFlipAngleDeg'
      | 'tailgateLiftOffsetMm'
      | 'tailgatePitchDeg'
      | 'doorOpenAngleDeg'
    >
  >;
  limitViolations: string[];
  onChangeWorkMode: (mode: DockWorkMode) => void;
  onChangeStrategy: (strategy: ParkingStrategy) => void;
  onJump: (ev: InterferenceEvent) => void;
  onTogglePlay: () => void;
  onReplay: () => void;
  onSeek: (tSec: number) => void;
  onChangeSpeed: (speed: number) => void;
  onChangeFreeDebug: (patch: Partial<FreeDebugOverrides>) => void;
  isRecording?: boolean;
  onToggleRecord?: () => void;
}

const TimelineBar: React.FC<TimelineBarProps> = ({
  scenarioType,
  compact,
  strategy,
  gate,
  rearDoorType,
  workMode,
  timeline,
  currentTimeSec,
  isPlaying,
  playbackSpeed,
  allInterferences,
  freeDebug,
  limitViolations,
  onChangeWorkMode,
  onChangeStrategy,
  onJump,
  onTogglePlay,
  onReplay,
  onSeek,
  onChangeSpeed,
  onChangeFreeDebug,
  isRecording = false,
  onToggleRecord,
}) => {
  if (workMode === 'free_debug') {
    return (
      <div
        className="dock-debug border-t border-default px-3 py-2 shrink-0 space-y-1.5"
        style={{ background: 'var(--surface-2)', fontSize: 'var(--fs-caption)' }}
      >
        <div className="dock-play-controls flex items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2 items-center">
            <Segmented
              size="small"
              value={workMode}
              onChange={(v) => onChangeWorkMode(v as DockWorkMode)}
              options={[
                { label: '动画仿真', value: 'playback' },
                { label: '自由调试', value: 'free_debug' },
              ]}
            />
            {scenarioType !== 'E_direct_floor' && <>
            <Button size="small" onClick={() => onChangeFreeDebug({ tailgatePitchDeg: 0 })}>
              板面调平
            </Button>
            <Button
              size="small"
              onClick={() => onChangeFreeDebug({ tailgateLiftOffsetMm: 0, tailgatePitchDeg: 0 })}
            >
              回到货台高度
            </Button>
            </>}
          </div>
          {limitViolations.length > 0 ? (
            <Tag color="error" className="m-0">{limitViolations[0]}</Tag>
          ) : (
            <Tag color="success" className="m-0">当前姿态在机构限位内</Tag>
          )}
        </div>
        <div className="grid grid-cols-4 xl:grid-cols-8 gap-3">
          {scenarioType !== 'E_direct_floor' && gate.kinematicsMode === 'cantilever_four_bar' && (
            <div>
              <span>摆角 {armAngle(gate, freeDebug.tailgateLiftOffsetMm).toFixed(1)}°</span>
              <Slider
                aria-label="举升臂摆角"
                min={armAngle(gate, gate.minLiftOffsetMm)}
                max={armAngle(gate, gate.maxLiftOffsetMm)}
                step={0.1}
                value={armAngle(gate, freeDebug.tailgateLiftOffsetMm)}
                onChange={(v) => onChangeFreeDebug({ tailgateLiftOffsetMm: liftFromAngle(gate, v) })}
                className="my-0.5"
              />
            </div>
          )}
          {[
            { key: 'parkingDistanceMm', label: '停车 X', min: 0, max: Math.max(3200, timeline.segments[0].sample(0).parkingDistanceMm ?? 0), step: 10, unit: 'mm' },
            { key: 'lateralOffsetMm', label: '横向 Y', min: -400, max: 400, step: 10, unit: 'mm' },
            { key: 'yawDeg', label: '偏航角', min: -12, max: 12, step: 0.5, unit: '°' },
            ...(scenarioType !== 'D_plain_dock'
              ? [
                  { key: 'deckPitchDeg', label: '主板坡角', min: -15, max: 15, step: 0.5, unit: '°' },
                  { key: 'lipFlipAngleDeg', label: '板舌翻角', min: -95, max: 5, step: 2, unit: '°' },
                ]
              : []),
            ...(scenarioType === 'E_direct_floor' ? [] : [
            { key: 'tailgateLiftOffsetMm', label: '尾板升降', min: gate.minLiftOffsetMm, max: gate.maxLiftOffsetMm, step: 10, unit: 'mm' },
            { key: 'tailgatePitchDeg', label: '尾板倾角', min: -90, max: gate.maxPitchDeg, step: 0.5, unit: '°' },
            ]),
            ...(rearDoorType !== 'roller'
              ? [{ key: 'doorOpenAngleDeg', label: '对开门角', min: 0, max: getMaxDoorAngleDeg(rearDoorType), step: 1, unit: '°' }]
              : []),
          ].map((item) => {
            const val = freeDebug[item.key as keyof typeof freeDebug];
            return (
              <div key={item.key} className="min-w-0">
                <div className="flex justify-between text-2 font-mono tabular-nums">
                  <span className="font-sans truncate">{item.label}</span>
                  <span>
                    {Number(val).toFixed(item.step < 1 ? 1 : 0)}
                    {item.unit}
                  </span>
                </div>
                <Slider
                  aria-label={item.label}
                  min={item.min}
                  max={item.max}
                  step={item.step}
                  value={val}
                  onChange={(v) => onChangeFreeDebug({ [item.key]: v })}
                  className="my-0.5"
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const groups: InterferenceEvent[][] = [];
  for (const ev of [...allInterferences].sort((a, b) => a.tSec - b.tSec)) {
    const last = groups[groups.length - 1];
    if (last && ev.tSec - last[0].tSec < timeline.totalDurationSec * 0.04) last.push(ev);
    else groups.push([ev]);
  }
  const curSeg = timeline.sampleAt(currentTimeSec).segment;
  const total = Math.max(0.1, timeline.totalDurationSec);

  const speedMenu = (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [0.25, 0.5, 1, 2].map((speed) => ({ key: String(speed), label: speed + '×' })),
        selectedKeys: [String(playbackSpeed)],
        onClick: ({ key }) => onChangeSpeed(Number(key)),
      }}
    >
      <Button size="small" aria-label={`播放速度 ${playbackSpeed} 倍`}>{playbackSpeed}× <DownOutlined /></Button>
    </Dropdown>
  );
  const strategyControl = scenarioType !== 'C_slot' && scenarioType !== 'E_direct_floor' && (
    <Segmented
      size="small"
      value={strategy}
      onChange={(v) => onChangeStrategy(v as ParkingStrategy)}
      options={[
        { label: '先停后展', value: 'park_then_deploy' },
        { label: '先展后倒', value: 'deploy_then_reverse' },
      ]}
    />
  );
  const stage = <Tag color="processing" className="m-0">{curSeg.label}</Tag>;
  const play = (
    <Button
      size="small"
      type="primary"
      icon={isPlaying ? <PauseOutlined /> : <PlayCircleOutlined />}
      onClick={onTogglePlay}
    >
      {isPlaying ? '暂停' : '播放'}
    </Button>
  );
  const replay = (
    <Tooltip title="重播">
      <Button size="small" aria-label="重播" icon={<ReloadOutlined />} onClick={onReplay} />
    </Tooltip>
  );
  const stop = isRecording && onToggleRecord && (
    <Button size="small" danger type="primary" icon={<BorderOutlined />} onClick={onToggleRecord}>
      停止保存 ({Math.min(100, Math.round((currentTimeSec / total) * 100))}%)
    </Button>
  );
  const step = (forward: boolean) => (
    <Tooltip title={forward ? '前进 0.1s' : '后退 0.1s'}>
      <Button size="small" aria-label={forward ? '前进 0.1 秒' : '后退 0.1 秒'}
        icon={forward ? <StepForwardOutlined /> : <StepBackwardOutlined />}
        onClick={() => onSeek(Math.min(total, Math.max(0, currentTimeSec + (forward ? 0.1 : -0.1))))} />
    </Tooltip>
  );
  const modeSwitch = (
    <Segmented
      size="small"
      value={workMode}
      onChange={(v) => onChangeWorkMode(v as DockWorkMode)}
      options={[
        { label: '动画仿真', value: 'playback' },
        { label: '自由调试', value: 'free_debug' },
      ]}
    />
  );

  return (
    <div
      className="dock-playback border-t border-default px-3 py-1.5 shrink-0 flex flex-col gap-1"
      style={{ background: 'var(--surface-2)' }}
    >
      {compact ? (
        <div className="dock-touch-play">
          {stop || play}
          {replay}
          <div className="dock-stage">
            <strong>{curSeg.label}</strong>
            <span>{currentTimeSec.toFixed(1)} / {total.toFixed(1)} s</span>
          </div>
          {speedMenu}
          <Popover trigger="click" placement="topRight" content={
            <div className="dock-play-settings">
              {modeSwitch}
              {strategyControl}
              <Space>{step(false)}步进 0.1 秒{step(true)}</Space>
            </div>
          }>
            <Button size="small">调试</Button>
          </Popover>
        </div>
      ) : (
        <div className="dock-play-controls flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {modeSwitch}
            <Space size={4}>{step(false)}{play}{step(true)}{replay}{stop}</Space>
            {stage}
            <span className="dock-clock font-mono tabular-nums text-2" style={{ fontSize: 'var(--fs-caption)' }}>
              {currentTimeSec.toFixed(2)}s / {total.toFixed(2)}s
            </span>
          </div>
          <div className="flex items-center gap-2">{strategyControl}{speedMenu}</div>
        </div>
      )}

      {/* 时间轴轨道 + 干涉红点 */}
      <div className="relative px-1">
        <div className="flex w-full h-1.5 rounded overflow-hidden mb-1">
          {timeline.segments.map((seg, idx) => {
            const pct = ((seg.endSec - seg.startSec) / total) * 100;
            const active = curSeg.id === seg.id && currentTimeSec >= seg.startSec && currentTimeSec <= seg.endSec;
            return (
              <div
                key={`${seg.id}-${idx}`}
                title={`${seg.label} (${seg.startSec.toFixed(1)}s–${seg.endSec.toFixed(1)}s)`}
                style={{
                  width: `${pct}%`,
                  background: active ? P.guide : idx % 2 === 0 ? P.gridMajor : P.gridMinor,
                  borderRight: `1px solid ${P.white}`,
                }}
              />
            );
          })}
        </div>

        {groups.map((group) => {
          const first = group[0];
          const label =
            group.length > 1
              ? `${group.length} 条干涉 · ${first.tSec.toFixed(2)} 秒起`
              : `跳至干涉 ${first.tSec.toFixed(2)} 秒`;
          const marker = (
            <button
              type="button"
              aria-label={label}
              className="absolute top-0 rounded-full -translate-x-1/2 -translate-y-1/3 cursor-pointer font-semibold"
              style={{
                left: `${Math.min(99, Math.max(1, (100 * first.tSec) / total))}%`,
                background: P.interference,
                color: P.white,
                fontSize: 'var(--fs-caption)',
                width: group.length > 1 ? 18 : 10,
                height: group.length > 1 ? 18 : 10,
                zIndex: 'var(--z-sticky)',
              }}
              onClick={() => {
                if (group.length === 1) onJump(first);
              }}
            >
              {group.length > 1 ? group.length : null}
            </button>
          );
          return group.length === 1 ? (
            <Tooltip key={first.id} title={label}>{marker}</Tooltip>
          ) : (
            <Dropdown
              key={first.id}
              trigger={['click']}
              placement="top"
              menu={{
                items: group.map((ev, i) => ({
                  key: String(i),
                  label: `${ev.tSec.toFixed(2)} s · ${ev.partALabel} × ${ev.partBLabel} · ${ev.penetrationMm} mm`,
                  onClick: () => onJump(ev),
                })),
              }}
            >
              {marker}
            </Dropdown>
          );
        })}

        <Slider
          min={0}
          max={total}
          step={0.02}
          value={currentTimeSec}
          onChange={onSeek}
          tooltip={{ formatter: (v) => `${Number(v ?? 0).toFixed(2)}s` }}
          className="my-0"
        />
      </div>
    </div>
  );
};

export default TimelineBar;
