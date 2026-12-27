import { expect, it } from 'vitest';
import { evaluateDockFit } from '../evaluator';
import { buildSceneProxies } from '../geometryProxy';
import { withBridge } from '../linkage';
import { createPassingDemoEPreset } from '../presets';
import { formatSheet, parseSheet } from '../parameterSheet';

it('无尾板车辆只让板舌落向货台，不生成尾板、液压机构或入槽动作', () => {
  const s = createPassingDemoEPreset();
  const ev = evaluateDockFit(s);
  const parts = buildSceneProxies(s, ev.finalDocking.pose);
  expect(parts.map(p => p.category)).not.toContain('tailgate');
  expect(parts.some(p => ['tailgate_rib', 'mechanism'].includes(p.category))).toBe(false);
  expect(ev.finalDocking.overlap.lowerPartId).toBe('vehicle_floor');
  expect(ev.finalDocking.passability.segments.map(part => part.id)).toEqual(['deck', 'lip', 'floor']);
  expect(parseSheet(s, formatSheet(s))).toEqual({ errors: [], changes: [], next: s });
  const labels = ev.fullProcess.timeline.segments.map(p => p.label);
  expect(labels).toContain('板舌搭货台');
  expect(labels.join()).not.toMatch(/尾板|入槽|摆臂|翻板收起/);
  expect(ev.finalDocking.status, JSON.stringify(ev.finalDocking.reasons)).toBe('pass');
  expect(ev.fullProcess.allInterferences).toHaveLength(0);
  expect(formatSheet(s)).not.toContain('尾板长度 =');
});

it('尾板数据不参与判定，距离过远时仍判定无法搭接', () => {
  const s = createPassingDemoEPreset();
  s.tailgate.lengthMm = null;
  s.tailgate.pitchDeg = 90;
  s.fieldMeta['tailgate.lengthMm'] = { quality: 'unknown' };
  expect(evaluateDockFit(s).finalDocking.status).toBe('pass');
  s.vehicle.parkingDistanceMm = 1200;
  expect(evaluateDockFit(s).finalDocking.status).toBe('fail');
  expect(withBridge(s, 'A_lip_on_tailgate').tailgate.lengthMm).toBeNull();
});

it('货台较高时区分终态搭接与板舌翻转途中干涉', () => {
  const s = createPassingDemoEPreset();
  s.vehicle.cargoFloorHeightMm = 1100;
  const ev = evaluateDockFit(s);
  expect(ev.finalDocking.status).toBe('pass');
  expect(ev.fullProcess.firstInterference?.phaseLabel).toBe('板舌翻出');
  expect(ev.fullProcess.status).toBe('fail');
});

it('板舌宽于后门时，门框接触不能被货台的允许接触掩盖', () => {
  const s = createPassingDemoEPreset();
  s.vehicle.rearDoorClearWidthMm = 1400;
  const ev = evaluateDockFit(s);
  expect(ev.fullProcess.allInterferences.some(hit => hit.reason.includes('后框'))).toBe(true);
  expect(ev.overallVerdict).toBe('fail');
});

it.each(['before_dock', 'after_dock'] as const)('按 %s 安排对开门和倒车顺序', timing => {
  const s = createPassingDemoEPreset();
  s.vehicle.rearDoorType = 'swing_270';
  s.vehicle.doorOpenTiming = timing;
  const ev = evaluateDockFit(s);
  const phases = ev.fullProcess.timeline.segments.map(seg => seg.id);
  expect(phases).toContain('open_doors');
  expect(phases.indexOf('open_doors') < phases.indexOf('approach')).toBe(timing === 'before_dock');
  expect(phases.indexOf('close_doors') > phases.indexOf('depart')).toBe(timing === 'before_dock');
  expect(ev.doorClearance?.applicable).toBe(false);
});
