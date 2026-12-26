import { describe, expect, it } from 'vitest';
import {
  buildMotionTimeline,
  computeTailgateRootLocalOffset,
  evaluatePoseAt,
} from '../kinematics';
import { toThreeVec3, vecCross, vecDot } from '../math3d';
import { cloneScenario, createScenarioAPreset, createScenarioBPreset } from '../presets';

describe('dockFit kinematics & right-handed coordinate system', () => {
  it('V1 用例 1：主板长 2000、水平退距 250、齐平上表面、下倾 -10° → 退距 ≈ 280.4，下降 ≈ 347.3，防撞块静止', () => {
    const s = cloneScenario(createScenarioAPreset());
    s.bay.dockHeightMm = 1100;
    s.deck.lengthMm = 2000;
    s.deck.setbackMm = 250;
    s.deck.measuredHingeXMm = null;
    s.deck.measuredHingeZMm = null;
    s.deck.pitchDeg = -10;
    s.lip.hingeOffsetXMm = 0;
    s.lip.hingeOffsetZMm = 0;

    const pose0 = evaluatePoseAt(s, { deckPitchDeg: 0 });
    expect(pose0.deckHinge[0]).toBeCloseTo(-2250, 4);
    expect(pose0.deckFront[0]).toBeCloseTo(-250, 4);
    expect(pose0.deckFront[2]).toBeCloseTo(1100, 4);

    const poseNeg10 = evaluatePoseAt(s, { deckPitchDeg: -10 });
    // 前缘退距 = -frontX ≈ 280.38 mm
    expect(-poseNeg10.deckFront[0]).toBeCloseTo(280.38, 1);
    // 上表面下降 = 1100 - frontZ ≈ 347.30 mm
    expect(1100 - poseNeg10.deckFront[2]).toBeCloseTo(347.30, 1);
    // 板舌随前轴移动
    expect(poseNeg10.lipHinge[0]).toBeCloseTo(poseNeg10.deckFront[0], 4);
    expect(poseNeg10.lipHinge[2]).toBeCloseTo(poseNeg10.deckFront[2], 4);
    // 防撞块属于固定坐标，不随主板转动偏移（通过原点基准验证）
    expect(poseNeg10.deckHinge[0]).toBeCloseTo(pose0.deckHinge[0], 4);
  });

  it('右手系与 Three.js 映射保持无镜像（行列式 +1）', () => {
    const ex = toThreeVec3([1000, 0, 0]);
    const ey = toThreeVec3([0, 1000, 0]);
    const ez = toThreeVec3([0, 0, 1000]);
    expect(ex).toEqual([1, 0, 0]);
    expect(ey).toEqual([0, 0, -1]);
    expect(ez).toEqual([0, 1, 0]);
    expect(vecDot(vecCross(ex, ey), ez)).toBeCloseTo(1, 6);
  });

  it('悬臂四连杆圆弧升降中途产生向 -X（月台侧）外凸，水平直轨 X 恒定', () => {
    const s = cloneScenario(createScenarioBPreset());
    s.tailgate.kinematicsMode = 'cantilever_four_bar';
    s.tailgate.lowerPivotOffsetZMm = -450;
    s.tailgate.armLengthMm = 700;

    const atFloor = computeTailgateRootLocalOffset(s, 0);
    const atMidArc = computeTailgateRootLocalOffset(s, -450); // 与下铰点齐平时水平伸出最大
    expect(atMidArc.reachable).toBe(true);
    expect(atMidArc.offsetX).toBeLessThan(atFloor.offsetX - 100);

    // 超出臂长标记不可达
    const tooHigh = computeTailgateRootLocalOffset(s, 400);
    expect(tooHigh.reachable).toBe(false);

    s.tailgate.kinematicsMode = 'vertical_rail';
    const railMid = computeTailgateRootLocalOffset(s, -450);
    expect(railMid.offsetX).toBeCloseTo(atFloor.offsetX, 6);
  });

  it('退距与实测后铰轴冲突时生成复测告警', () => {
    const s = cloneScenario(createScenarioAPreset());
    s.deck.setbackMm = 250;
    s.deck.lengthMm = 2000;
    s.deck.measuredHingeXMm = -2320; // 与推算 -2250 偏差 70 mm

    const pose = evaluatePoseAt(s);
    expect(pose.deckHingeConflictNote).toContain('复测');
  });

  it('两种策略 × 场景 A/B 均能生成完整单调时间轴', () => {
    for (const preset of [createScenarioAPreset(), createScenarioBPreset()]) {
      for (const strategy of ['park_then_deploy', 'deploy_then_reverse'] as const) {
        const s = cloneScenario(preset);
        s.strategy = strategy;
        const tl = buildMotionTimeline(s);
        expect(tl.totalDurationSec).toBeGreaterThan(5);
        expect(tl.segments.length).toBeGreaterThanOrEqual(5);
        for (let i = 1; i < tl.segments.length; i++) {
          expect(tl.segments[i].startSec).toBeCloseTo(tl.segments[i - 1].endSec, 6);
        }
      }
    }
  });
});
