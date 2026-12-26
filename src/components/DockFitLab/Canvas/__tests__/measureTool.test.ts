import { describe, expect, it } from 'vitest';
import { fromThreeVec3, toThreeVec3 } from '../../../../utils/dockFit/math3d';
import type { Vec3Tuple } from '../../../../utils/dockFit/types';
import { classifyFaceLabel } from '../measurePick';

describe('MeasureTool3D helpers', () => {
  it('classifies all 6 cardinal normals and oblique slopes accurately', () => {
    expect(classifyFaceLabel([0, 0, 1])).toBe('顶面');
    expect(classifyFaceLabel([0, 0, -1])).toBe('底面');
    expect(classifyFaceLabel([1, 0, 0])).toBe('外端面 (+X)');
    expect(classifyFaceLabel([-1, 0, 0])).toBe('内端面 (-X)');
    expect(classifyFaceLabel([0, 1, 0])).toBe('左侧面 (+Y)');
    expect(classifyFaceLabel([0, -1, 0])).toBe('右侧面 (-Y)');
    expect(classifyFaceLabel([0.6, 0.2, 0.65])).toBe('斜面');
  });

  it('round-trips world coordinates via toThreeVec3 / fromThreeVec3', () => {
    const samples: Vec3Tuple[] = [
      [0, 0, 0],
      [1580, 0, 1010],
      [-450, 920, 1300],
      [2200, -780, 200],
    ];
    for (const v of samples) {
      const three = toThreeVec3(v);
      const back = fromThreeVec3({ x: three[0], y: three[1], z: three[2] });
      expect(back[0]).toBeCloseTo(v[0], 6);
      expect(back[1]).toBeCloseTo(v[1], 6);
      expect(back[2]).toBeCloseTo(v[2], 6);
    }
  });
});
