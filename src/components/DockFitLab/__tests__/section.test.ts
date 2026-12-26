import { describe, expect, it } from 'vitest';
import { buildSceneProxies } from '../../../utils/dockFit/geometryProxy';
import { evaluatePoseAt } from '../../../utils/dockFit/kinematics';
import { computeOverlapMetrics } from '../../../utils/dockFit/overlapAndPass';
import { createScenarioAPreset, createScenarioBPreset } from '../../../utils/dockFit/presets';
import { solveContactLanding } from '../../../utils/dockFit/satCollision';
import { slicePolygonXZ } from '../Canvas/section';

describe('月台剖面与画面标注', () => {
  it('车辆偏航时，中心截面不能包含车厢两侧的投影', () => {
    const scenario = createScenarioAPreset();
    const pose = evaluatePoseAt(scenario, { yawDeg: 10, lateralOffsetMm: 0 });
    const floor = buildSceneProxies(scenario, pose).find((p) => p.id === 'vehicle_floor')!;
    const outline = slicePolygonXZ(floor, 0)!;
    expect(Math.min(...outline.map(([x]) => x))).toBeCloseTo(
      pose.vehicleRearCenter[0] - Math.max(0, scenario.vehicle.rearProtrusionMm) / Math.cos(Math.PI / 18),
      4,
    );
    expect(slicePolygonXZ(floor, floor.aabb.maxY + 1)).toBeNull();
  });

  it.each([createScenarioAPreset(), createScenarioBPreset()])('$name 净距引线来自实际采样点', (scenario) => {
    const pose = evaluatePoseAt(scenario, solveContactLanding(scenario).overrides);
    const { clearanceSample, verticalGapMm, penetrationMm } = computeOverlapMetrics(scenario, pose);
    const { upper, lower } = clearanceSample!;
    expect(Math.hypot(...upper.map((v, i) => v - lower[i]))).toBeCloseTo(verticalGapMm + penetrationMm, 1);
  });
});
