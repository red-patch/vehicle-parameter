import { describe, expect, it } from 'vitest';
import {
  adaptDoorForType,
  BUILTIN_CARGO_TEMPLATES,
  evaluateOpeningMetrics,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
  validateScheme,
} from '../index';

describe('adaptDoorForType 门型与所在面适配', () => {
  const makeSampleScheme = () =>
    instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');

  it('S1 飞翼门切换为对开门后拆分为两扇前/后铰链门并保持零校验错误', () => {
    const scheme = makeSampleScheme();
    const boxGeo = resolveBoxGeometry(scheme.box);
    const s1 = scheme.doors.find((d) => d.code === 'S1');
    expect(s1).toBeDefined();
    expect(s1!.doorType).toBe('gullwing');
    expect(s1!.leaves).toHaveLength(1);

    const adapted = adaptDoorForType(s1!, 'swing_double');
    expect(adapted.doorType).toBe('swing_double');
    expect(adapted.face).toBe('right');
    expect(adapted.leaves).toHaveLength(2);
    expect(adapted.leaves[0].hingeSide).toBe('front');
    expect(adapted.leaves[1].hingeSide).toBe('rear');
    expect(adapted.leaves[0].maxOpenAngleDeg).toBe(180);
    expect(adapted.leaves[1].maxOpenAngleDeg).toBe(180);
    expect(adapted.leaves[0].label).toBe('前扇');
    expect(adapted.leaves[1].label).toBe('后扇');

    const metrics = evaluateOpeningMetrics(adapted, boxGeo);
    expect(metrics.leafPoses).toHaveLength(2);
    const expectedEach = metrics.staticClearWidthMm / 2;
    const widths = metrics.leafPoses.map((lp) => {
      const poly = lp.polyhedra[0];
      return poly.aabb.maxX - poly.aabb.minX;
    });
    expect(widths[0]).toBeCloseTo(expectedEach, 1);
    expect(widths[1]).toBeCloseTo(expectedEach, 1);

    const nextScheme = {
      ...scheme,
      doors: scheme.doors.map((d) => (d.id === adapted.id ? adapted : d)),
    };
    const errors = validateScheme(nextScheme, boxGeo).filter((i) => i.severity === 'error');
    expect(errors).toEqual([]);
  });

  it('对开门依次切换至其余 6 种门型且再切回对开门不残留 0° 开角', () => {
    const scheme = makeSampleScheme();
    const rearDouble = scheme.doors.find((d) => d.code === 'R1')!;
    expect(rearDouble.leaves).toHaveLength(2);

    const single = adaptDoorForType(rearDouble, 'swing_single');
    expect(single.leaves).toHaveLength(1);
    expect(single.leaves[0].hingeSide).toBe('left');
    expect(single.leaves[0].maxOpenAngleDeg).toBe(270);

    const sliding = adaptDoorForType(rearDouble, 'sliding');
    expect(sliding.leaves).toHaveLength(1);
    expect(sliding.leaves[0].hingeSide).toBe('top');
    expect(sliding.leaves[0].maxOpenAngleDeg).toBe(0);
    expect(sliding.leaves[0].slideDirection).toBe(1);

    const roller = adaptDoorForType(rearDouble, 'roller');
    expect(roller.leaves).toHaveLength(1);
    expect(roller.leaves[0].hingeSide).toBe('top');
    expect(roller.leaves[0].rollerHousing).toEqual({
      type: 'internal_top',
      depthMm: 220,
      heightMm: 240,
    });

    const flipUp = adaptDoorForType(rearDouble, 'flip_up');
    expect(flipUp.leaves).toHaveLength(1);
    expect(flipUp.leaves[0].hingeSide).toBe('top');
    expect(flipUp.leaves[0].maxOpenAngleDeg).toBe(95);

    const dropDown = adaptDoorForType(rearDouble, 'drop_down');
    expect(dropDown.leaves).toHaveLength(1);
    expect(dropDown.leaves[0].hingeSide).toBe('bottom');
    expect(dropDown.leaves[0].maxOpenAngleDeg).toBe(90);

    const gullwing = adaptDoorForType(rearDouble, 'gullwing');
    expect(gullwing.leaves).toHaveLength(1);
    expect(gullwing.leaves[0].hingeSide).toBe('top');
    expect(gullwing.leaves[0].maxOpenAngleDeg).toBe(90);
    expect(gullwing.leaves[0].roofParticipationMm).toBe(450);
    expect(gullwing.leaves[0].gullwingHingeAtOuterRoof).toBe(true);

    const backToDouble = adaptDoorForType(sliding, 'swing_double');
    expect(backToDouble.leaves).toHaveLength(2);
    expect(backToDouble.leaves[0].maxOpenAngleDeg).toBe(270);
    expect(backToDouble.leaves[1].maxOpenAngleDeg).toBe(270);
  });

  it('对开门切换所在面（right → rear）后铰链与默认扇名同步转换', () => {
    const scheme = makeSampleScheme();
    const s1 = scheme.doors.find((d) => d.code === 'S1')!;
    const sideDouble = adaptDoorForType(s1, 'swing_double');
    expect(sideDouble.leaves.map((l) => l.hingeSide)).toEqual(['front', 'rear']);

    const movedToRear = adaptDoorForType(sideDouble, 'swing_double', 'rear');
    expect(movedToRear.face).toBe('rear');
    expect(movedToRear.leaves).toHaveLength(2);
    expect(movedToRear.leaves[0].id).toBe(sideDouble.leaves[0].id);
    expect(movedToRear.leaves[1].id).toBe(sideDouble.leaves[1].id);
    expect(movedToRear.leaves.map((l) => l.hingeSide)).toEqual(['left', 'right']);
    expect(movedToRear.leaves.map((l) => l.label)).toEqual(['左扇', '右扇']);
  });
});
