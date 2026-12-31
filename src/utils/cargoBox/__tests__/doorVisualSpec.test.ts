import { describe, expect, it } from 'vitest';
import { getCargoPalette } from '../../../design-tokens';
import {
  BUILTIN_CARGO_TEMPLATES,
  instantiateSchemeFromTemplate,
  resolveDoorAccentColor,
  resolveDoorLeafVisualSpec,
} from '../index';
import { projectCargo } from '../projection';

describe('doorVisualSpec 3D 与 2D 外观五金一致规范', () => {
  it('平开门在铰链侧显示 3 副合页，把手在对侧且左右视图镜像一致', () => {
    const rightSpec = resolveDoorLeafVisualSpec({
      doorType: 'swing_single',
      hingeSide: 'front',
      widthMm: 900,
      heightMm: 1800,
      reverseScreenX: false,
    });
    expect(rightSpec.hasSwingHinges).toBe(true);
    expect(rightSpec.hingeSignU).toBe(-1);
    expect(rightSpec.hingeScreenSignX).toBe(-1);
    expect(rightSpec.handlePos.xOffsetMm).toBeGreaterThan(0);
    expect(rightSpec.handlePos.screenXOffsetMm).toBeGreaterThan(0);
    expect(rightSpec.handlePos.orientation).toBe('horizontal');

    const mirroredLeftSpec = resolveDoorLeafVisualSpec({
      doorType: 'swing_single',
      hingeSide: 'front',
      widthMm: 900,
      heightMm: 1800,
      reverseScreenX: true,
    });
    expect(mirroredLeftSpec.hingeScreenSignX).toBe(1);
    expect(mirroredLeftSpec.handlePos.screenXOffsetMm).toBeLessThan(0);
  });

  it('侧滑门无平开合页且有滑轨与竖把手；飞翼/上掀底部居中把手；下翻顶部居中；卷帘为横板条', () => {
    const slide = resolveDoorLeafVisualSpec({
      doorType: 'sliding',
      hingeSide: 'left',
      slideDirection: 1,
      widthMm: 1000,
      heightMm: 1700,
    });
    expect(slide.hasSwingHinges).toBe(false);
    expect(slide.hasSlideRail).toBe(true);
    expect(slide.handlePos.orientation).toBe('vertical');

    const wing = resolveDoorLeafVisualSpec({
      doorType: 'gullwing',
      hingeSide: 'top',
      widthMm: 1400,
      heightMm: 1700,
    });
    expect(wing.hasSwingHinges).toBe(false);
    expect(wing.handlePos.xOffsetMm).toBe(0);
    expect(wing.handlePos.yOffsetMm).toBeLessThan(0);

    const drop = resolveDoorLeafVisualSpec({
      doorType: 'drop_down',
      hingeSide: 'bottom',
      widthMm: 1200,
      heightMm: 900,
    });
    expect(drop.handlePos.xOffsetMm).toBe(0);
    expect(drop.handlePos.yOffsetMm).toBeGreaterThan(0);

    const roller = resolveDoorLeafVisualSpec({
      doorType: 'roller',
      hingeSide: 'top',
      widthMm: 1200,
      heightMm: 1800,
    });
    expect(roller.ribKind).toBe('slats');
  });

  it('resolveDoorAccentColor 按门型与三态返回统一色值，2D 拟物投影无 NaN 且含立柱与门五金', () => {
    const pal = getCargoPalette(false);
    expect(resolveDoorAccentColor('gullwing', 'confirmed', false, pal)).toBe(pal.doorWing);
    expect(resolveDoorAccentColor('sliding', 'confirmed', false, pal)).toBe(pal.doorSliding);
    expect(resolveDoorAccentColor('roller', 'confirmed', false, pal)).toBe(pal.doorRoller);
    expect(resolveDoorAccentColor('swing_double', 'uncertain', false, pal)).toBe(pal.warnStroke);
    expect(resolveDoorAccentColor('swing_double', 'locked', false, pal)).toBe(pal.doorSelected);

    const s = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p1', '外观测试');
    const rightSvg = projectCargo(s, 'right', { style: 'realistic', preset: 'detailed' }).svg;
    const rearSvg = projectCargo(s, 'rear', { style: 'realistic', preset: 'detailed' }).svg;
    const leftSvg = projectCargo(s, 'left', { style: 'realistic', preset: 'detailed' }).svg;
    for (const svg of [rightSvg, rearSvg, leftSvg]) {
      expect(svg).not.toMatch(/NaN|Infinity/);
      expect(svg).toContain('linearGradient');
    }
    // 后视对开门含深色把手底座与亮金属把手杆
    expect(rearSvg).toContain(pal.chassisStroke);
    expect(rearSvg).toContain(pal.floorTop);
  });
});
