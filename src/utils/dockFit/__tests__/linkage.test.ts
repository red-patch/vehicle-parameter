import { expect, it } from 'vitest';
import { buildMotionTimeline, computeTailgateRootLocalOffset } from '../kinematics';
import { createScenarioAPreset, createScenarioBPreset } from '../presets';

it('底盘铰点水平移动时，尾板根轴按相同距离移动', () => {
  const s = createScenarioAPreset();
  const before = computeTailgateRootLocalOffset(s, -150);
  s.tailgate.lowerPivotOffsetXMm += 40;
  expect(computeTailgateRootLocalOffset(s, -150).offsetX - before.offsetX).toBeCloseTo(40);
});

it('两种桥接和两种停车顺序中每个动作首尾连续，翻转前根轴先离框', () => {
  for (const s of [createScenarioAPreset(), createScenarioBPreset()]) {
    for (const strategy of ['park_then_deploy', 'deploy_then_reverse'] as const) {
      s.strategy = strategy;
      const { segments } = buildMotionTimeline(s);
      expect(segments.find((p) => p.id === 'deploy_gate')!.sample(0).tailgateLiftOffsetMm).toBeLessThan(-50);
      for (let i = 1; i < segments.length; i++) {
        const from = segments[i - 1].sample(1);
        const to = segments[i].sample(0);
        for (const key of [
          'tailgateLiftOffsetMm',
          'tailgatePitchDeg',
          'deckPitchDeg',
          'lipFlipAngleDeg',
          'parkingDistanceMm',
        ] as const)
          expect(to[key], segments[i].id + key).toBeCloseTo(from[key]!, 6);
      }
    }
  }
});

import { armAngle, liftFromAngle, mechanismLinks, withBridge, normalizeMechanism } from '../linkage';
import { evaluatePoseAt } from '../kinematics';
import { vecSub } from '../math3d';

it('同一泊位切换搭接保留车端与停车策略，恢复各自板舌角', () => {
  const a = createScenarioAPreset();
  a.lip.flipAngleDeg = -3;
  const b = withBridge(a, 'B_tailgate_on_deck');
  expect(b.lip.flipAngleDeg).toBe(-90);
  expect(b.vehicle).toEqual(a.vehicle);
  expect(b.deck).toEqual(a.deck);
  expect(b.strategy).toBe(a.strategy);
  expect(withBridge(b, 'A_lip_on_tailgate').lip.flipAngleDeg).toBe(-3);
});
it('摆角与行程互逆，偏停车身两侧平行臂等长，升降和翻板油缸独立', () => {
  const s = createScenarioAPreset();
  s.vehicle.yawDeg = 9;
  const links = (z: number, deg: number) => {
    expect(liftFromAngle(s.tailgate, armAngle(s.tailgate, z))).toBeCloseTo(z);
    const pose = evaluatePoseAt(s, { tailgateLiftOffsetMm: z, tailgatePitchDeg: deg });
    const kit = mechanismLinks(s, pose);
    const len = ({ a, b }: (typeof kit)[number]) => Math.hypot(...vecSub(a, b));
    const arms = kit.filter((l) => l.kind === 'arm');
    expect(arms).toHaveLength(4);
    arms.forEach((l) => expect(len(l)).toBeCloseTo(s.tailgate.armLengthMm));
    return { lift: len(kit.find((l) => l.kind === 'lift')!), tilt: len(kit.find((l) => l.kind === 'tilt')!) };
  };
  const closed = links(0, -90),
    open = links(0, 0),
    low = links(-400, 0);
  expect(closed.lift).toBeCloseTo(open.lift);
  expect(closed.tilt).not.toBeCloseTo(open.tilt);
  expect(low.lift).not.toBeCloseTo(open.lift);
  expect(low.tilt).toBeCloseTo(open.tilt);
});
it('旧配置按原始齐平位置换算安装点，直轨切换不跳位', () => {
  const s = createScenarioBPreset();
  delete s.tailgate.stowedPitchDeg;
  s.tailgate.lowerPivotOffsetXMm = 270;
  const migrated = normalizeMechanism(s);
  expect(computeTailgateRootLocalOffset(migrated, 0).offsetX).toBeCloseTo(-30);
  expect(s.tailgate.lowerPivotOffsetXMm).toBe(270);
});

import { evaluateDockFit } from '../evaluator';
it('尾板搭主板可按输入角停止；超工作限位或离框超过行程必须提示', () => {
  const s = createScenarioBPreset();
  s.tailgate.manualLanding = true;
  s.tailgate.pitchDeg = -19;
  s.tailgate.deployLiftMm = -970;
  const result = evaluateDockFit(s);
  expect(result.finalDocking.pose.tailgatePitchDeg).toBe(-19);
  expect(result.finalDocking.reasons.some((r) => r.detail.includes('超出工作限位'))).toBe(true);
  expect(result.fullProcess.reasons.some((r) => r.detail.includes('超出行程'))).toBe(true);
});

it('尾板搭主板时，收起尾板再复位主板，避免主板提前上抬', () => {
  const s = createScenarioBPreset();
  const tl = buildMotionTimeline(s);
  const stow = tl.segments.find((seg) => seg.id === 'stow_gate')!;
  expect(stow.sample(0).deckPitchDeg).toBe(s.deck.pitchDeg);
  expect(stow.sample(1).deckPitchDeg).toBe(s.deck.pitchDeg);
  expect(tl.segments.at(-1)!.sample(1).deckPitchDeg).toBe(0);
});
