import { describe, expect, it } from 'vitest';
import type { SheetData } from '../../../types';
import {
  buildVehicleOptions,
  extractEgoOverrideFromSheet,
  isValidLongitudinalQuad,
  resolveEgoVehicle,
  toVehicleSnapshot,
} from '../vehicleAdapter';

describe('adasScenario vehicleAdapter — 4-tier merge & atomic quad validation', () => {
  it('defaults to unmanned_campus preset when no tiers are provided', () => {
    const resolved = resolveEgoVehicle({});
    expect(resolved.hasWarning).toBe(false);
    expect(resolved.diagnostics).toHaveLength(0);
    expect(
      isValidLongitudinalQuad({
        lengthM: resolved.lengthM,
        wheelbaseM: resolved.wheelbaseM,
        frontOverhangM: resolved.frontOverhangM,
        rearOverhangM: resolved.rearOverhangM,
      }),
    ).toBe(true);
    expect(resolved.widthM).toBeGreaterThan(0);
  });

  it('merges tiers in priority order manual > asset > estimated', () => {
    const resolved = resolveEgoVehicle({
      estimated: { lengthM: 3.0, widthM: 1.3 },
      asset: {
        name: 'Asset Van',
        lengthM: 3.6,
        wheelbaseM: 2.2,
        frontOverhangM: 0.65,
        rearOverhangM: 0.75,
        widthM: 1.5,
      },
      manual: {
        widthM: 1.42,
      },
    });
    expect(resolved.hasWarning).toBe(false);
    expect(resolved.quadSource).toBe('asset');
    expect(resolved.widthSource).toBe('manual');
    expect(resolved.lengthM).toBeCloseTo(3.6, 6);
    expect(resolved.widthM).toBeCloseTo(1.42, 6);
  });

  it('absorbs residual into rearOverhangM when rearOverhangM is omitted by a tier', () => {
    const resolved = resolveEgoVehicle({
      asset: {
        lengthM: 4.0,
        wheelbaseM: 2.5,
        frontOverhangM: 0.7,
        // rearOverhangM omitted -> should become 0.8
      },
    });
    expect(resolved.hasWarning).toBe(false);
    expect(resolved.rearOverhangM).toBeCloseTo(0.8, 6);
    expect(resolved.quadSource).toBe('asset');
  });

  it('rejects entire quad and falls back when explicit rearOverhangM violates L = fo + wb + ro (R5-01)', () => {
    const resolved = resolveEgoVehicle({
      asset: {
        lengthM: 3.6,
        wheelbaseM: 2.2,
        frontOverhangM: 0.65,
        rearOverhangM: 0.75,
        widthM: 1.5,
      },
      manual: {
        lengthM: 4.5,
        wheelbaseM: 2.2,
        frontOverhangM: 0.65,
        rearOverhangM: 0.75, // explicit ro: 0.65 + 2.2 + 0.75 = 3.6 != 4.5
      },
    });
    expect(resolved.hasWarning).toBe(true);
    expect(resolved.diagnostics.some((d) => d.code === 'INVALID_LONGITUDINAL_QUAD' && d.tier === 'manual')).toBe(
      true,
    );
    // Entire quad falls back cleanly to asset tier
    expect(resolved.quadSource).toBe('asset');
    expect(resolved.lengthM).toBeCloseTo(3.6, 6);
  });

  it('extracts ego override from VPW SheetData and builds snapshot', () => {
    const sheet: SheetData = {
      fileName: 'Z5.json',
      rawHeaders: ['参数名', 'Z5'],
      data: [
        { id: '1', group: '尺寸', name: '轴距', value: '2100', productName: 'Z5' },
        { id: '2', group: '尺寸', name: '整车宽度', value: '1320', productName: 'Z5' },
        { id: '3', group: '尺寸', name: '整车长度', value: '3350', productName: 'Z5' },
      ],
    };
    const override = extractEgoOverrideFromSheet(sheet, 'Z5');
    expect(override.widthM).toBeCloseTo(1.32, 3);
    expect(override.wheelbaseM).toBeCloseTo(2.1, 3);

    const options = buildVehicleOptions([sheet], []);
    expect(options.some((o) => o.group === 'vpw_asset')).toBe(true);
    expect(options.some((o) => o.group === 'preset')).toBe(true);

    const resolved = resolveEgoVehicle({ asset: override });
    const snap = toVehicleSnapshot(resolved);
    expect(snap.lengthM).toBeCloseTo(resolved.lengthM, 6);
    expect(snap.widthM).toBeCloseTo(resolved.widthM, 6);
  });
});
