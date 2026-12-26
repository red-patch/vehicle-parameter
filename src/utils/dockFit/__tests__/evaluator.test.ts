import { describe, expect, it } from 'vitest';
import { evaluateDockFit } from '../evaluator';
import { evaluatePoseAt } from '../kinematics';
import { computeOverlapMetrics, computePassabilityMetrics } from '../overlapAndPass';
import { cloneScenario, createScenarioAPreset, createScenarioBPreset } from '../presets';
import { solveContactLanding } from '../satCollision';

describe('dockFit evaluator & 5 V1 review test cases', () => {
  it('V1 用例 2a：场景 A 板舌与尾板投影重叠但竖向净距 > 3 mm 时，不得判为已支撑', () => {
    const s = cloneScenario(createScenarioAPreset());
    // 抬高主板使板舌明显悬空在尾板上方
    const hoverPose = evaluatePoseAt(s, {
      parkingDistanceMm: 1580,
      deckPitchDeg: 5,
      lipFlipAngleDeg: 0,
      tailgateLiftOffsetMm: 0,
      tailgatePitchDeg: 0,
    });
    const overlap = computeOverlapMetrics(s, hoverPose);
    expect(overlap.isProjectedOverlapping).toBe(true);
    expect(overlap.verticalGapMm).toBeGreaterThan(3);
    expect(overlap.isSupportedContact).toBe(false);
    expect(overlap.supportStatusNote).toContain('悬空');

    // 接触截停求解后净距 ≤ 3 mm 且穿透 ≤ 1 mm
    const solved = solveContactLanding(s);
    expect(solved.contactStopInfo.contacted).toBe(true);
    const landedPose = evaluatePoseAt(s, solved.overrides);
    const landedOverlap = computeOverlapMetrics(s, landedPose);
    expect(landedOverlap.verticalGapMm).toBeLessThanOrEqual(3);
    expect(landedOverlap.penetrationMm).toBeLessThanOrEqual(1);
    expect(landedOverlap.isSupportedContact).toBe(true);
  });

  it('V1 用例 2b：场景 B 两板同坡（角差为 0）但存在端部台阶时，仍准确报出台阶', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.tailgate.ribs = [];
    // 两板均设为 -6° 同坡，且抬高尾板使上层板端高于主板 65 mm
    const sameSlopePose = evaluatePoseAt(s, {
      deckPitchDeg: -6,
      tailgatePitchDeg: -6,
      tailgateLiftOffsetMm: 60,
      parkingDistanceMm: 1120,
    });
    const overlap = computeOverlapMetrics(s, sameSlopePose);
    const pass = computePassabilityMetrics(s, sameSlopePose, overlap);
    const joint = pass.joints.find((j) => j.id === 'deck_to_tailgate');
    expect(joint?.deltaDeg).toBeCloseTo(0, 2);
    expect(joint?.stepHeightMm ?? 0).toBeGreaterThan(20);
  });

  it('V1 用例 3：尾板翻转/四连杆圆弧升降途中扫过防撞块，帧率无关且直拖末端仍能捕获同一干涉事件及 Y 截面', () => {
    const s = cloneScenario(createScenarioBPreset());
    // 把防撞块做得非常宽且突出、位置恰好卡在尾板圆弧升降/翻转包络中，但最终尾板搭接态在防撞块内侧安全位置
    s.bumper.innerGapMm = 1500;
    s.bumper.protrusionMm = 320;
    s.bumper.widthMm = 260;
    s.bumper.heightMm = 500;
    s.bumper.topZMm = 1350;
    s.vehicle.parkingDistanceMm = 1480;
    s.tailgate.kinematicsMode = 'cantilever_four_bar';

    const eval1 = evaluateDockFit(s);
    const eval2 = evaluateDockFit(s); // 重复运行验证确定性（独立于播放倍速/帧率）

    expect(eval1.fullProcess.firstInterference).not.toBeNull();
    expect(eval1.fullProcess.firstInterference?.tSec).toBeCloseTo(
      eval2.fullProcess.firstInterference?.tSec ?? -1,
      3,
    );
    expect(eval1.fullProcess.firstInterference?.partA).toBe(
      eval2.fullProcess.firstInterference?.partA,
    );
    expect(eval1.fullProcess.firstInterference?.ySliceMm).toBe(
      eval2.fullProcess.firstInterference?.ySliceMm,
    );
    expect(Math.abs(eval1.fullProcess.firstInterference?.ySliceMm ?? 0)).toBeGreaterThan(500);
    expect(eval1.overallVerdict).toBe('fail');
  });

  it('V1 用例 4：主板承载姿态未核实不得通过；清空关键几何量退距且无轴位替代判无法判断', () => {
    const s = cloneScenario(createScenarioAPreset());
    s.defaultQuality = 'measured';
    s.fieldMeta = {};
    s.deck.supportVerified = false;
    s.tailgate.loadVerified = true;

    const evalUnverified = evaluateDockFit(s);
    expect(evalUnverified.overallVerdict).not.toBe('pass');
    expect(
      evalUnverified.finalDocking.reasons.some((r) => r.title.includes('主板承载姿态未核实')),
    ).toBe(true);

    // 清空关键几何量退距且无实测后轴替代
    s.deck.setbackMm = null;
    s.deck.measuredHingeXMm = null;
    const evalMissing = evaluateDockFit(s);
    expect(evalMissing.missingCriticalFields.some((f) => f.includes('退距'))).toBe(true);
    expect(evalMissing.overallVerdict === 'indeterminate' || evalMissing.overallVerdict === 'fail').toBe(true);
    expect(evalMissing.finalDocking.reasons.some((r) => r.status === 'indeterminate')).toBe(true);
  });

  it('V1 用例 5：单段安全步数超过预算时标为待确认（步数受限，无法排除漏检）', () => {
    const s = cloneScenario(createScenarioAPreset());
    s.defaultQuality = 'measured';
    s.fieldMeta = {};

    const evalBudget = evaluateDockFit(s, { maxStepsPerSegment: 3 });
    expect(evalBudget.fullProcess.budgetExceededSegments.length).toBeGreaterThan(0);
    expect(
      evalBudget.fullProcess.reasons.some((r) => r.title.includes('步数受限')),
    ).toBe(true);
    expect(evalBudget.overallVerdict).not.toBe('pass');
  });
});
