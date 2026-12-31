import { describe, expect, it } from 'vitest';
import {
  applyVolumeBreakdownToScheme,
  BUILTIN_CARGO_TEMPLATES,
  evaluateGoalSeekMetric,
  instantiateSchemeFromTemplate,
  listGoalSeekVariables,
  setParamCertainty,
  solveVolumeGoalSeek,
  type CargoScheme,
} from '../index';

function makeRailScheme(railDepthMm = 80): CargoScheme {
  const base = instantiateSchemeFromTemplate(
    BUILTIN_CARGO_TEMPLATES[0],
    'proj-1',
    '管货槽反求测试',
    's-rail',
  );
  const withBox = applyVolumeBreakdownToScheme(
    base,
    {
      platformHeightMm: 870,
      floorSheetMm: 2,
      roofBeamMm: 20,
      roofCorrugationMm: 30,
      linkedDoorId: base.doors.find((d) => d.face === 'rear')?.id ?? null,
      doorFrameHeaderMm: 70,
      doorSillMm: 0,
      doorFrameOverlapMode: 'cover_roof_beam',
      constraints: {
        maxVehicleHeightMm: 2750,
        maxOuterWidthMm: 1830,
        maxOuterLengthMm: 4300,
        minPlatformHeightMm: 870,
        minDoorClearHeightMm: 1720,
        minInnerHeightMm: null,
        minVolumeM3: null,
        maxVolumeM3: null,
      },
    },
    { innerLengthMm: 4200, innerWidthMm: 1730, innerHeightMm: 1830 },
  );
  const withRail: CargoScheme = {
    ...withBox,
    members: [
      {
        id: 'rail-1',
        label: '管货槽',
        kind: 'cargo_rail',
        side: 'both',
        xBinding: 'full_length',
        xStartMm: 0,
        xEndMm: 4200,
        yStartMm: 0,
        yEndMm: railDepthMm,
        depthMm: railDepthMm,
        zBottomMm: 800,
        heightMm: 100,
        count: 1,
        verticalGapMm: 0,
      },
    ],
  };
  let locked = setParamCertainty(withRail, 'box.outer.width', 'locked');
  locked = setParamCertainty(locked, 'box.outer.length', 'locked');
  locked = setParamCertainty(locked, 'box.outer.height', 'locked');
  return locked;
}

describe('volumeGoalSeek 目标容积反求引擎', () => {
  it('其他尺寸锁死时，按主通道最小容积反求管货槽厚度并精确达标', () => {
    const scheme = makeRailScheme(80);
    const curMin = evaluateGoalSeekMetric(scheme, 'min_channel').volumeM3;
    const target = Number((curMin + 0.35).toFixed(2));
    const vars = listGoalSeekVariables(scheme, 'min_channel');
    const railVar = vars.find((v) => v.id === 'member:rail-1.depthMm')!;
    expect(railVar.locked).toBe(false);
    expect(railVar.deltaM3Per10Mm).toBeLessThan(0);

    const res = solveVolumeGoalSeek(scheme, {
      targetVolumeM3: target,
      metric: 'min_channel',
      selectedVarIds: ['member:rail-1.depthMm'],
    });
    expect(res.status).toBe('solved');
    expect(res.solvedScheme).not.toBeNull();
    expect(res.achievedVolumeM3).toBeGreaterThanOrEqual(target - 0.002);
    const solvedRailDepth = res.solvedScheme!.members[0].depthMm;
    expect(solvedRailDepth).toBeLessThan(80);
    expect(res.adjustments[0].suggestedMm).toBe(solvedRailDepth);
  });

  it('同时勾选管货槽厚度与左右侧板厚时支持多变量联合反求', () => {
    const scheme = makeRailScheme(80);
    const curMin = evaluateGoalSeekMetric(scheme, 'min_channel').volumeM3;
    const target = Number((curMin + 0.6).toFixed(2));

    const res = solveVolumeGoalSeek(scheme, {
      targetVolumeM3: target,
      metric: 'min_channel',
      selectedVarIds: ['member:rail-1.depthMm', 'wall.y'],
    });
    expect(res.status).toBe('solved');
    expect(res.achievedVolumeM3).toBeGreaterThanOrEqual(target - 0.005);
    expect(res.adjustments.some((a) => a.id === 'member:rail-1.depthMm' && a.deltaMm < 0)).toBe(true);
    expect(res.adjustments.some((a) => a.id === 'wall.y' && a.deltaMm < 0)).toBe(true);
  });

  it('目标超过管货槽归零极限时返回 unreachable 并报告差额与锁死阻断项', () => {
    const scheme = makeRailScheme(40);
    const res = solveVolumeGoalSeek(scheme, {
      targetVolumeM3: 16.0,
      metric: 'min_channel',
      selectedVarIds: ['member:rail-1.depthMm'],
    });
    expect(res.status).toBe('unreachable');
    expect(res.gapM3).toBeGreaterThan(1);
    expect(res.blockers.length).toBeGreaterThan(0);
    expect(res.solvedScheme!.members[0].depthMm).toBe(0);
  });

  it('在理论毛容积口径下只选管货槽厚度返回 no_effect 并提示切换口径', () => {
    const scheme = makeRailScheme(60);
    const res = solveVolumeGoalSeek(scheme, {
      targetVolumeM3: 13.8,
      metric: 'nominal',
      selectedVarIds: ['member:rail-1.depthMm'],
    });
    expect(res.status).toBe('no_effect');
    expect(res.detail).toContain('主通道最小容积');
  });
});
