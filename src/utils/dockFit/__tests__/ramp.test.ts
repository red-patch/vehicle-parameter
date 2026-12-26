import { expect, it } from 'vitest';
import { createSlotPreset, createScenarioAPreset } from '../presets';
import { buildMotionTimeline, evaluatePoseAt, collectMissingCriticalFields } from '../kinematics';
import { sampleSpace, reach, finalHits } from '../limits';
import { evaluateDockFit } from '../evaluator';
import { parseSheet, formatSheet } from '../parameterSheet';
import { site } from '../ramp';

it('短台只抬后轮，长台前后轮都上台', () => {
  const a = evaluatePoseAt(createSlotPreset()),
    b = evaluatePoseAt(createSlotPreset(true));
  expect(a.wheels[0][2] - a.wheels[2][2]).toBeCloseTo(200);
  expect(a.vehiclePitchDeg).toBeCloseTo(-3.58, 2);
  expect(a.vehicleRearCenter[2]).toBeCloseTo(1227, -1);
  expect(b.vehiclePitchDeg).toBe(0);
  expect(b.vehicleRearCenter[2]).toBe(1280);
});
it('钢台退距、偏停分别限制纵向和横向支承', () => {
  const s = createSlotPreset();
  s.bay.rampOffsetMm = 1300;
  const p = evaluatePoseAt(s, { lateralOffsetMm: 300 });
  expect(reach(s, p).margin).toBeLessThan(0);
  expect(p.limitViolations.join()).toMatch(/横向/);
  expect(p.limitViolations.join()).toMatch(/越过/);
});
it('操作空间排除槽顶上方空腔', () => {
  const s = createSlotPreset(),
    b = site(s),
    p = evaluateDockFit(s).finalDocking.pose;
  const g = sampleSpace(s, p);
  expect(g.count).toBeGreaterThan(0);
  g.rows.forEach((row, i) =>
    row.forEach((ok, j) => {
      if (ok) {
        const z = evaluatePoseAt(s, { tailgateLiftOffsetMm: g.lifts[j], tailgatePitchDeg: g.angles[i] })
          .tailgateTip[2];
        expect(z).toBeLessThanOrEqual(b.slotBottomMm + b.slotHeightMm);
      }
    }),
  );
});
it('槽宽未知应中止判定，短槽能定位到尾板碰撞', () => {
  const s = createSlotPreset();
  s.fieldMeta['bay.slotWidthMm'] = { quality: 'unknown' };
  expect(collectMissingCriticalFields(s)).toContain('尾板槽净宽');
  s.bay.slotDepthMm = 900;
  expect(finalHits(s, evaluatePoseAt(s)).some((h) => h.reason.includes('尾板'))).toBe(true);
});
it('长台参数可从其他工况回填', () => {
  const s = createSlotPreset(true);
  const r = parseSheet(createScenarioAPreset(), formatSheet(s));
  expect(r.errors).toEqual([]);
  expect(r.next.scenarioType).toBe('C_slot');
  expect(r.next.bay.rampFlatMm).toBe(4500);
  expect(r.next.tailgate.lowerStartMm).toBe(4050);
});
it('低货台时举升缸会碰钢台', () => {
  const s = createSlotPreset();
  s.vehicle.cargoFloorHeightMm = 750;
  s.tailgate.liftOffsetMm = -900;
  expect(
    finalHits(s, evaluatePoseAt(s)).some((h) => h.reason.includes('钢台') && h.reason.includes('举升缸')),
  ).toBe(true);
});
it('降板与倒车同步，出槽后抬升，动作衔接连续', () => {
  const s = createSlotPreset();
  const { segments } = buildMotionTimeline(s);
  const lower = segments.find((t) => t.label === '倒车降板')!;
  expect(lower.sample(0).parkingDistanceMm).toBe(3050);
  expect(lower.sample(1).parkingDistanceMm).toBe(2000);
  expect(lower.sample(0.5).tailgateLiftOffsetMm).toBeLessThan(0);
  expect(lower.sample(1).tailgateLiftOffsetMm).toBeCloseTo(-650);
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1].sample(1),
      b = segments[i].sample(0);
    for (const k of Object.keys(a) as (keyof typeof a)[]) expect(a[k]).toBeCloseTo(b[k]!);
  }
});
it('入槽模式板舌角待测时，终态和时间轴按同一示意角展示', () => {
  const s = createSlotPreset();
  s.lip.flipAngleDeg = null;
  const e = evaluateDockFit(s);
  expect(e.finalDocking.pose.lipFlipAngleDeg).toBe(
    e.fullProcess.timeline.segments.find((seg) => seg.id === 'loading')!.sample(0).lipFlipAngleDeg,
  );
});
it('当进场时尾板还在槽外，不能把无碰撞姿态算成入槽', () => {
  const s = createSlotPreset();
  const p = evaluatePoseAt(s, { parkingDistanceMm: 4000 });
  const g = sampleSpace(s, p);
  expect(g.rows.flat()).toContain('outside');
  expect(g.maxDepth).toBe(0);
  expect(g.rows.flat()).not.toContain(true);
});
