import { describe, expect, it } from 'vitest';
import {
  buildCompareBoardSvg,
  BUILTIN_CARGO_TEMPLATES,
  computeDragSnap,
  computeFreeDragPresets,
  exportFreeStageSvg,
  getPrimaryFaceDoor,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
  type CargoScheme,
} from '../index';

function makePair(): [CargoScheme, CargoScheme] {
  const s1 = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p1', '方案A', 's-a');
  const s2 = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'p1', '方案B', 's-b');
  return [s1, s2];
}

describe('compareCanvas 同比例尺对齐展板与自由拖拽磁吸引擎', () => {
  it('buildCompareBoardSvg 生成同比例尺上下叠排展板，包含门宽原位尺寸线与跨方案对齐引导线', () => {
    const [s1, s2] = makePair();
    const res = buildCompareBoardSvg({
      schemes: [s1, s2],
      view: 'right',
      layout: 'stack',
      align: 'door_center',
      dims: ['door_width', 'door_height'],
      syncOpenRatio: 1,
      style: 'realistic',
      isDark: false,
    });
    expect(res.svg).not.toMatch(/NaN|Infinity/);
    expect(res.svg).toContain('同比例尺对齐展板');
    expect(res.svg).toContain('主门中线对齐');
    expect(res.svg).toContain('宽 ');
    expect(res.svg).toContain('cb0-');
    expect(res.svg).toContain('cb1-');

    const sideRes = buildCompareBoardSvg({
      schemes: [s1, s2],
      view: 'rear',
      layout: 'side',
      align: 'floor',
      dims: ['door_width', 'heights'],
      syncOpenRatio: 1,
      style: 'realistic',
      isDark: false,
    });
    expect(sideRes.svg).not.toMatch(/NaN|Infinity/);
    expect(sideRes.svg).toContain('货台');
    expect(sideRes.svg).toContain('车高');
  });

  it('computeFreeDragPresets 正确计算上下比门宽、左右比高度与重叠叠影初始坐标', () => {
    const [s1, s2] = makePair();
    const stackDoor = computeFreeDragPresets([s1, s2], 'right', 'stack_door', 1);
    expect(stackDoor['s-a']).toEqual({ xMm: 0, yMm: 0 });
    expect(stackDoor['s-b'].yMm).toBeLessThan(-1000);

    const sideFloor = computeFreeDragPresets([s1, s2], 'rear', 'side_floor', 1);
    expect(sideFloor['s-b'].xMm).toBeGreaterThan(1500);
    expect(sideFloor['s-b'].yMm).toBe(0);

    const overlayDoor = computeFreeDragPresets([s1, s2], 'right', 'overlay_door', 1);
    expect(overlayDoor['s-b'].yMm).toBe(0);
    const d1 = getPrimaryFaceDoor(s1, resolveBoxGeometry(s1.box), 'right', 1);
    const d2 = getPrimaryFaceDoor(s2, resolveBoxGeometry(s2.box), 'right', 1);
    if (d1 && d2) {
      expect(Math.round(overlayDoor['s-b'].xMm + d2.screenCenterMm)).toBeCloseTo(
        Math.round(d1.screenCenterMm),
        0,
      );
    }
  });

  it('computeDragSnap 在阈值内磁吸前壁与底面并返回带标签的辅助线', () => {
    const [s1, s2] = makePair();
    const snapped = computeDragSnap(
      s2,
      { xMm: 35, yMm: -28 },
      [{ scheme: s1, pos: { xMm: 0, yMm: 0 } }],
      'right',
      1,
      70,
    );
    expect(snapped.xMm).toBe(0);
    expect(snapped.yMm).toBe(0);
    expect(snapped.guides.some((g) => g.label === '前壁对齐')).toBe(true);
    expect(snapped.guides.some((g) => g.label === '底面对齐')).toBe(true);

    const exported = exportFreeStageSvg({
      schemes: [s1, s2],
      positions: { 's-a': { xMm: 0, yMm: 0 }, 's-b': { xMm: snapped.xMm, yMm: snapped.yMm } },
      guides: snapped.guides,
      view: 'right',
      dims: ['door_width'],
      syncOpenRatio: 1,
      style: 'realistic',
      isDark: false,
      overlayOpacity: 0.6,
    });
    expect(exported).not.toMatch(/NaN|Infinity/);
    expect(exported).toContain('<svg');
  });
});
