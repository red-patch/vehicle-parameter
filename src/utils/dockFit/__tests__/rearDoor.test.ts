import { describe, expect, it } from 'vitest';
import { evaluateDockFit } from '../evaluator';
import { buildSceneProxies } from '../geometryProxy';
import { buildMotionTimeline, evaluatePoseAt } from '../kinematics';
import { formatSheet, parseSheet } from '../parameterSheet';
import { cloneScenario, createScenarioAPreset, createScenarioBPreset } from '../presets';
import {
  computeDoorSweepReachMm,
  computeOpenDoorClearWidthMm,
  getTargetDoorOpenAngleDeg,
  solveDoorTailgateClearance,
} from '../rearDoor';
import { testConvexSat } from '../satCollision';

function hasDoorTailgateHit(
  scenario: ReturnType<typeof createScenarioBPreset>,
  liftMm: number,
  pitchDeg: number,
  targetOpenDeg: number,
): boolean {
  for (let deg = 0; deg <= targetOpenDeg; deg += 2) {
    const pose = evaluatePoseAt(scenario, {
      parkingDistanceMm: 3500,
      tailgateLiftOffsetMm: liftMm,
      tailgatePitchDeg: pitchDeg,
      doorOpenAngleDeg: deg,
    });
    const proxies = buildSceneProxies(scenario, pose);
    const doors = proxies.filter((p) => p.category === 'rear_door');
    const gate = proxies.find((p) => p.category === 'tailgate');
    if (gate && doors.some((d) => testConvexSat(d, gate).intersects)) return true;
  }
  return false;
}

describe('rearDoor trigonometry critical angle & dynamic swing simulation', () => {
  it('三角函数临界角无需打平到 0°，且与 3D SAT 扫掠检测边界一致', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.vehicle.rearDoorType = 'swing_270';
    s.vehicle.doorOpenTiming = 'before_dock';
    s.vehicle.doorBottomClearanceMm = 15;
    s.vehicle.doorSafetyMarginMm = 20;
    s.tailgate.deployLiftMm = -160;
    s.tailgate.ribs = [];

    const analysis = solveDoorTailgateClearance(s, -160, 0);
    expect(analysis.applicable).toBe(true);
    expect(analysis.geometricCriticalPitchDeg).not.toBeNull();
    // 尾板 root 低于门底 175 mm，不必打平到 0° 即可避让开门
    expect(analysis.geometricCriticalPitchDeg!).toBeLessThan(-5);
    expect(analysis.recommendedPitchDeg!).toBeGreaterThan(analysis.geometricCriticalPitchDeg!);

    const crit = analysis.geometricCriticalPitchDeg!;
    // 比零碰撞临界角更平 0.5°：全程 0°→270° 无 SAT 碰撞
    expect(hasDoorTailgateHit(s, -160, crit + 0.5, 270)).toBe(false);
    // 比零碰撞临界角更陡 1.5°：门扇底边必撞尾板上表面
    expect(hasDoorTailgateHit(s, -160, crit - 1.5, 270)).toBe(true);
  });

  it('根轴高于门底时仅翻板无法避让（root_blocked），反向升降量求解准确', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.vehicle.rearDoorType = 'swing_270';
    s.vehicle.doorBottomClearanceMm = 15;
    s.vehicle.doorSafetyMarginMm = 20;
    s.tailgate.ribs = [];

    const blocked = solveDoorTailgateClearance(s, 40, -10);
    expect(blocked.geometricCriticalPitchDeg).toBeNull();
    expect(blocked.formulaMode).toBe('root_blocked');
    expect(blocked.status).toBe('interfere');
    expect(blocked.requiredMaxLiftMm).not.toBeNull();

    const verified = solveDoorTailgateClearance(s, blocked.requiredMaxLiftMm!, -10);
    expect(verified.verticalClearanceMm).toBeGreaterThanOrEqual(s.vehicle.doorSafetyMarginMm! - 0.5);
    expect(verified.status).toBe('safe');
  });

  it('外部先开 270°：时间轴连续、自动避让无门板碰撞、手动填过陡角度触发 open_doors 干涉', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.vehicle.rearDoorType = 'swing_270';
    s.vehicle.doorOpenTiming = 'before_dock';
    s.vehicle.parkingDistanceMm = 2400; // 留足开门空间以聚焦门与尾板关系
    s.tailgate.deployLiftMm = -180;
    s.tailgate.ribs = [];

    const tl = buildMotionTimeline(s);
    const openSeg = tl.segments.find((seg) => seg.id === 'open_doors');
    const closeSeg = tl.segments.find((seg) => seg.id === 'close_doors');
    expect(openSeg).toBeDefined();
    expect(closeSeg).toBeDefined();
    expect(openSeg!.sample(0).doorOpenAngleDeg).toBeCloseTo(0, 4);
    expect(openSeg!.sample(1).doorOpenAngleDeg).toBeCloseTo(270, 4);
    expect(closeSeg!.sample(1).doorOpenAngleDeg).toBeCloseTo(0, 4);

    // 验证全时间轴相邻段门角连续
    for (let i = 1; i < tl.segments.length; i++) {
      expect(tl.segments[i].sample(0).doorOpenAngleDeg).toBeCloseTo(
        tl.segments[i - 1].sample(1).doorOpenAngleDeg!,
        5,
      );
    }

    // 自动避让角下，open_doors 阶段不应报门板与尾板干涉
    const autoEval = evaluateDockFit(s);
    const autoDoorGateHits = autoEval.fullProcess.allInterferences.filter(
      (e) =>
        e.phase === 'open_doors' &&
        [e.partA, e.partB].some((id) => id.startsWith('rear_door')) &&
        [e.partA, e.partB].some((id) => id.startsWith('tailgate')),
    );
    expect(autoDoorGateHits).toHaveLength(0);

    // 手动覆盖为过陡上翘角 -35°：应在 open_doors 阶段捕获 rear_door × tailgate 干涉
    s.vehicle.doorPrepTailgatePitchDeg = -35;
    const manualEval = evaluateDockFit(s);
    const manualDoorGateHits = manualEval.fullProcess.allInterferences.filter(
      (e) =>
        e.phase === 'open_doors' &&
        [e.partA, e.partB].some((id) => id.startsWith('rear_door')) &&
        [e.partA, e.partB].some((id) => id.startsWith('tailgate')),
    );
    expect(manualDoorGateHits.length).toBeGreaterThan(0);
  });

  it('仓内后开 90°（温控冷链）：靠泊前门关闭、搭接后仓内开门，支持门底撞尾板与窄开口门框撞门检测', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.vehicle.rearDoorType = 'swing_270';
    s.vehicle.doorOpenTiming = 'after_dock';
    s.vehicle.doorOpenAngleDeg = null;
    expect(getTargetDoorOpenAngleDeg(s)).toBe(90);

    const tl = buildMotionTimeline(s);
    const dockIdx = tl.segments.findIndex((seg) => seg.id === 'dock_contact');
    const openIdx = tl.segments.findIndex((seg) => seg.id === 'open_doors');
    const closeIdx = tl.segments.findIndex((seg) => seg.id === 'close_doors');
    const detachIdx = tl.segments.findIndex((seg) => seg.id === 'detach');

    expect(dockIdx).toBeGreaterThan(-1);
    expect(openIdx).toBeGreaterThan(dockIdx);
    expect(closeIdx).toBeGreaterThan(openIdx);
    expect(detachIdx).toBeGreaterThan(closeIdx);
    expect(tl.segments[dockIdx].sample(1).doorOpenAngleDeg).toBe(0);
    expect(tl.segments[openIdx].sample(1).doorOpenAngleDeg).toBe(90);
    expect(tl.segments[closeIdx].sample(1).doorOpenAngleDeg).toBe(0);

    // 90° 半开通道净宽应小于车宽
    const clear90 = computeOpenDoorClearWidthMm(s, 90);
    expect(clear90).toBeLessThan(s.vehicle.overallWidthMm! - 50);

    // 尾板抬高并上倾（lift=0, pitch=-12°）：90° 仓内开门应撞尾板
    s.tailgate.manualLanding = true;
    s.tailgate.liftOffsetMm = 0;
    s.tailgate.pitchDeg = -12;
    const hitGateEval = evaluateDockFit(s);
    expect(
      hitGateEval.fullProcess.allInterferences.some(
        (e) =>
          e.phase === 'open_doors' &&
          [e.partA, e.partB].some((id) => id.startsWith('rear_door')) &&
          [e.partA, e.partB].some((id) => id.startsWith('tailgate')),
      ),
    ).toBe(true);

    // 改回平/下倾尾板并收窄月台开口至 1650 mm：90° 开门应检出撞 dock_opening_*
    s.tailgate.liftOffsetMm = -20;
    s.tailgate.pitchDeg = 2;
    s.bay.openingWidthMm = 1650;
    s.vehicle.parkingDistanceMm = 600;
    const hitFrameEval = evaluateDockFit(s);
    expect(
      hitFrameEval.fullProcess.allInterferences.some(
        (e) =>
          e.phase === 'open_doors' &&
          [e.partA, e.partB].some((id) => id.startsWith('rear_door')) &&
          [e.partA, e.partB].some((id) => id.startsWith('dock_opening_')),
      ),
    ).toBe(true);
  });

  it('卷帘门自动跳过开门阶段，且扫掠后伸距离为 0', () => {
    const s = cloneScenario(createScenarioAPreset());
    s.vehicle.rearDoorType = 'roller';
    const tl = buildMotionTimeline(s);
    expect(tl.segments.some((seg) => seg.id === 'open_doors')).toBe(false);
    expect(tl.segments.some((seg) => seg.id === 'close_doors')).toBe(false);
    expect(computeDoorSweepReachMm(s, 270)).toBe(0);
  });

  it('新后门参数支持测量清单往返，零多余变更', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.vehicle.doorOpenTiming = 'after_dock';
    s.vehicle.doorOpenAngleDeg = 90;
    s.vehicle.doorBottomClearanceMm = 25;
    s.vehicle.doorSafetyMarginMm = 30;
    s.vehicle.doorPrepTailgatePitchDeg = -8.5;

    const text = formatSheet(s);
    expect(text).toContain('仓内后开');
    expect(text).toContain('目标开门角');
    expect(text).toContain('门底离货台高差');
    const parsed = parseSheet(s, text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.changes).toEqual([]);
  });
});
