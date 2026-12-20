import { describe, expect, it } from 'vitest';
import {
  computeDimensionLayout,
  computeGridLines,
  computeRectCorners,
  computeRoundaboutGeometry,
  computeStraightRoadGeometry,
  computeSvgViewBox,
  computeWorldBounds,
  worldToSvgPoint,
} from '../geometry';
import { ADAS_SVG_THEME, resolveCssColor } from '../svgTheme';

describe('ADAS Scenario geometry & SVG projection', () => {
  it('computes right-handed world bounds and Y-flipped SVG viewBox', () => {
    const viewport = { widthM: 20, heightM: 10, center: { x: 2, y: 1 } };
    const bounds = computeWorldBounds(viewport);
    expect(bounds).toEqual({
      minX: -8,
      maxX: 12,
      minY: -4,
      maxY: 6,
      width: 20,
      height: 10,
    });

    const vb = computeSvgViewBox(viewport);
    expect(vb.minX).toBe(-8);
    expect(vb.minY).toBe(-6);
    expect(vb.width).toBe(20);
    expect(vb.height).toBe(10);
    expect(vb.attr).toBe('-8 -6 20 10');

    expect(worldToSvgPoint({ x: 3, y: 4 })).toEqual({ x: 3, y: -4 });
  });

  it('computes oriented rectangle corners in right-handed world space', () => {
    const corners = computeRectCorners({ x: 0, y: 0 }, 4, 2, 90);
    // Heading +90 deg (+Y): front-left is (-1, +2), front-right is (+1, +2)
    expect(corners[0].x).toBeCloseTo(-1, 5);
    expect(corners[0].y).toBeCloseTo(2, 5);
    expect(corners[1].x).toBeCloseTo(1, 5);
    expect(corners[1].y).toBeCloseTo(2, 5);
  });

  it('computes straight road polygon and divider offset, returning null on degenerate inputs', () => {
    const geom = computeStraightRoadGeometry({ x: 0, y: 0 }, { x: 10, y: 0 }, 1, 1, 3.0);
    expect(geom).not.toBeNull();
    expect(geom?.lengthM).toBeCloseTo(10, 5);
    expect(geom?.totalWidthM).toBeCloseTo(6, 5);
    expect(geom?.dividerOffsetM).toBeCloseTo(0, 5);
    expect(geom?.laneLineOffsetsM).toEqual([]);

    expect(computeStraightRoadGeometry({ x: 0, y: 0 }, { x: 0, y: 0 }, 1, 1, 3.0)).toBeNull();
  });

  it('computes 2-lane 4-arm roundabout geometry cleanly', () => {
    const geom = computeRoundaboutGeometry({ x: 0, y: 0 }, 5.5, 2, 3.5, [
      { angleDeg: 0, lanesIn: 1, lanesOut: 1, laneWidthM: 3.5, lengthM: 10, label: '东口' },
      { angleDeg: 90, lanesIn: 1, lanesOut: 1, laneWidthM: 3.5, lengthM: 10, label: '北口' },
    ]);
    expect(geom).not.toBeNull();
    expect(geom?.outerRadiusM).toBeCloseTo(12.5, 5);
    expect(geom?.laneDividerRadiiM).toEqual([9]);
    expect(geom?.arms).toHaveLength(2);
    expect(geom?.arms[0].dividerStart).not.toBeNull();
  });

  it('computes dimension layout and metric grid lines', () => {
    const dim = computeDimensionLayout({ x: 0, y: 0 }, { x: 3, y: 4 }, 1);
    expect(dim.distanceM).toBeCloseTo(5, 5);
    expect(dim.midpoint.x).toBeCloseTo(0.7, 5);
    expect(dim.midpoint.y).toBeCloseTo(2.6, 5);

    const grid = computeGridLines(
      { minX: -4, maxX: 4, minY: -2, maxY: 2, width: 8, height: 4 },
      2,
    );
    expect(grid.xs).toEqual([-4, -2, 0, 2, 4]);
    expect(grid.ys).toEqual([-2, 0, 2]);
  });

  it('resolves nested CSS var() tokens via injectable styleReader', () => {
    const table: Record<string, string> = {
      '--surface-canvas': 'var(--surface-1)',
      '--surface-1': 'rgb(246 247 250)',
      '--brand-fill': 'var(--missing-token, var(--fallback-blue, blue))',
    };
    const reader = (prop: string) => table[prop] ?? '';

    expect(resolveCssColor(ADAS_SVG_THEME.canvasBg, reader)).toBe('rgb(246 247 250)');
    expect(resolveCssColor('var(--brand-fill)', reader)).toBe('blue');
    expect(resolveCssColor('var(--totally-unknown)', reader, 'black')).toBe('black');
  });
});
