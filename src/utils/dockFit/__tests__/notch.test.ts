import { expect, it } from 'vitest';
import { createScenarioBPreset } from '../presets';
import { evaluatePoseAt } from '../kinematics';
import { buildSceneProxies } from '../geometryProxy';
import { testConvexSat } from '../satCollision';
import { computeOverlapMetrics } from '../overlapAndPass';
import { evaluateDockFit } from '../evaluator';
import { solveNotches, shoulderMetrics } from '../notchSolver';
import { ribConflicts, invalidCut } from '../notch';
import { formatSheet, parseSheet } from '../parameterSheet';

function fixture() {
  const s = createScenarioBPreset();
  s.bay.shoulderGapMm = 1920;
  s.deck.widthMm = 1900;
  s.tailgate.widthMm = 2060;
  s.vehicle.parkingDistanceMm = 1300;
  s.vehicle.rearDoorClearWidthMm = 2100;
  s.vehicle.parkingToleranceMm = 0;
  s.tailgate.ribs = [];
  s.tailgate.pitchDeg = 0;
  s.tailgate.manualLanding = true;
  s.tailgate.notchMarginMm = 10;
  return s;
}
function hit(s: ReturnType<typeof fixture>) {
  const p = buildSceneProxies(s, evaluatePoseAt(s, {}));
  return p
    .filter((a) => a.category === 'tailgate')
    .some((a) => p.some((b) => b.id.startsWith('dock_shoulder') && testConvexSat(a, b).intersects));
}
it('两侧直角缺口真实避让肩台，俯视通行保留板尖宽度', () => {
  const s = fixture();
  expect(hit(s)).toBe(true);
  Object.assign(s.tailgate, {
    notchShape: 'square',
    leftCutMm: 100,
    rightCutMm: 110,
    leftDepthMm: 600,
    rightDepthMm: 620,
  });
  expect(hit(s)).toBe(false);
  expect(computeOverlapMetrics(s, evaluatePoseAt(s, {})).narrowestPassWidthMm).toBe(1850);
});
it.each(['square', 'diagonal'] as const)('偏停、停车误差和两侧预留量进入反算 %s', (shape) => {
  const s = fixture();
  s.vehicle.lateralOffsetMm = 40;
  s.vehicle.parkingToleranceMm = 30;
  const ev = evaluateDockFit(s);
  const result = solveNotches(s, ev, shape);
  expect(result.error).toBeNull();
  s.tailgate = result.candidate!;
  expect(s.tailgate.leftCutMm).toBeGreaterThan(s.tailgate.rightCutMm!);
  expect(s.tailgate.leftDepthMm).toBeGreaterThan(500);
  expect(hit(s)).toBe(false);
  expect(shoulderMetrics(s, evaluatePoseAt(s, {}))!.clearance).toBeGreaterThanOrEqual(9.99);
  const check = evaluateDockFit(s);
  expect(
    check.fullProcess.allInterferences.filter(
      (e) =>
        [e.partA, e.partB].some((id) => id.startsWith('dock_shoulder')) &&
        [e.partA, e.partB].some((id) => id.startsWith('tailgate')),
    ),
  ).toHaveLength(0);
  const parsed = parseSheet(fixture(), formatSheet(s));
  expect(parsed.errors).toEqual([]);
  expect(parsed.next.tailgate.leftCutMm).toBe(s.tailgate.leftCutMm);
  expect(parsed.next.tailgate.notchShape).toBe(shape);
});
it('不裁去加强筋，标记冲突及错误输入', () => {
  const t = fixture().tailgate;
  Object.assign(t, { notchShape: 'square', leftCutMm: 160, leftDepthMm: 600 });
  t.ribs = [
    { id: 'test', heightMm: 40, widthMm: 60, yCenterMm: 900, xStartFromRootMm: 300, xEndFromRootMm: 1400 },
  ];
  expect(ribConflicts(t)).toHaveLength(1);
  t.leftDepthMm = 1800;
  expect(invalidCut(t)).toBeTruthy();
});
it('恰好满足预留侧隙时，插入深度由缺口后缘限制', () => {
  const s = fixture();
  Object.assign(s.tailgate, {
    notchShape: 'square',
    leftCutMm: 80,
    rightCutMm: 80,
    leftDepthMm: 600,
    rightDepthMm: 620,
  });
  const m = shoulderMetrics(s, evaluatePoseAt(s, {}));
  expect(m?.clearance).toBeCloseTo(10);
  expect(m?.maxInsertion).toBeCloseTo(600);
});
it('无肩台干涉时保留原板，净宽小于主板时不提供建议', () => {
  const s = fixture();
  s.bay.shoulderGapMm = 2400;
  const ev = evaluateDockFit(s);
  expect(solveNotches(s, ev, 'square')).toMatchObject({ error: null, needed: false });
  s.bay.shoulderGapMm = 1800;
  expect(solveNotches(s, ev, 'square').candidate).toBeNull();
});
it('单侧偏停并偏航时另一侧无需避让', () => {
  const s = fixture();
  s.bay.shoulderGapMm = 2140;
  s.vehicle.lateralOffsetMm = 120;
  s.vehicle.yawDeg = 1;
  const result = solveNotches(s, evaluateDockFit(s), 'square');
  expect(result.candidate?.rightCutMm).toBe(0);
  expect(result.candidate?.leftCutMm).toBeGreaterThan(0);
  s.tailgate = result.candidate!;
  expect(hit(s)).toBe(false);
});
