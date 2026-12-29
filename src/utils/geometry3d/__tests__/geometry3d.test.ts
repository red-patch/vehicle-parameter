import { describe, expect, it } from 'vitest';
import {
  buildBoxPolyhedron,
  buildObbPolyhedron,
  makeIdentityTransform,
  rotateAroundAxis,
  testConvexSat,
} from '../index';

describe('geometry3d', () => {
  it('rotateAroundAxis rotates 90° around Z accurately', () => {
    const out = rotateAroundAxis([1, 0, 0], [0, 0, 0], [0, 0, 1], 90);
    expect(out[0]).toBeCloseTo(0, 5);
    expect(out[1]).toBeCloseTo(1, 5);
    expect(out[2]).toBeCloseTo(0, 5);
  });

  it('testConvexSat detects intersecting and separated boxes', () => {
    const a = buildBoxPolyhedron('a', 'A', { minX: 0, maxX: 100, minY: 0, maxY: 100, minZ: 0, maxZ: 100 });
    const b = buildBoxPolyhedron('b', 'B', { minX: 80, maxX: 200, minY: 0, maxY: 100, minZ: 0, maxZ: 100 });
    const c = buildObbPolyhedron('c', 'C', makeIdentityTransform([150, 0, 0]), 0, 50, 0, 50, 0, 50);

    const hit = testConvexSat(a, b);
    expect(hit.intersects).toBe(true);
    expect(hit.penetrationMm).toBeCloseTo(20, 3);

    const miss = testConvexSat(a, c);
    expect(miss.intersects).toBe(false);
    expect(miss.separationMm).toBeCloseTo(50, 3);
  });
});
