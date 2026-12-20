import { describe, expect, it } from 'vitest';
import { AdasSceneSchema } from '../schema';
import { ADAS_PRESET_SCENES, PRESET_NARROW_CURBSIDE } from '../presets';
import { evaluateSceneSet } from '../evaluator';
import { resolveEgoVehicle } from '../vehicleAdapter';

describe('adasScenario presets — 6 benchmark scenarios', () => {
  it('provides all 6 read-only presets with preset-* IDs passing AdasSceneSchema', () => {
    expect(ADAS_PRESET_SCENES).toHaveLength(6);
    for (const preset of ADAS_PRESET_SCENES) {
      expect(preset.id.startsWith('preset-')).toBe(true);
      const parsed = AdasSceneSchema.safeParse(preset);
      expect(parsed.success, `Preset ${preset.id} schema failed`).toBe(true);
    }
  });

  it('evaluates every preset with zero evaluator diagnostics', () => {
    const ego = resolveEgoVehicle({});
    for (const preset of ADAS_PRESET_SCENES) {
      const resolved = evaluateSceneSet(preset, {}, ego, 0);
      expect(resolved.diagnostics, `Preset ${preset.id} diagnostics`).toHaveLength(0);
      expect(resolved.variants.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('flips Preset 4 thresholds dynamically between pass / warn / fail on slider updates', () => {
    const ego = resolveEgoVehicle({
      manual: { lengthM: 2.8, widthM: 1.25, wheelbaseM: 1.75, frontOverhangM: 0.5, rearOverhangM: 0.55 },
    });

    // Pass: (3.2 - 0.85 - 1.25)/2 = 0.55 >= 0.50; curbGapM = 0.25 <= 0.30
    const passRes = evaluateSceneSet(
      PRESET_NARROW_CURBSIDE,
      { laneWidthM: 3.2, obsWidthM: 0.85, curbGapM: 0.25 },
      ego,
      0,
    );
    expect(passRes.variants[0].computedMetrics.netClearanceM).toBeCloseTo(0.55, 6);
    expect(passRes.variants[0].thresholdResults['th-narrow-clearance']?.level).toBe('pass');
    expect(passRes.variants[0].thresholdResults['th-curbside']?.level).toBe('pass');

    // Warn: (2.9 - 0.85 - 1.25)/2 = 0.40 in [0.3, 0.5); curbGapM = 0.40 in (0.3, 0.5]
    const warnRes = evaluateSceneSet(
      PRESET_NARROW_CURBSIDE,
      { laneWidthM: 2.9, obsWidthM: 0.85, curbGapM: 0.4 },
      ego,
      0,
    );
    expect(warnRes.variants[0].thresholdResults['th-narrow-clearance']?.level).toBe('warn');
    expect(warnRes.variants[0].thresholdResults['th-curbside']?.level).toBe('warn');

    // Fail: (2.5 - 0.85 - 1.25)/2 = 0.20 < 0.30; curbGapM = 0.60 > 0.50
    const failRes = evaluateSceneSet(
      PRESET_NARROW_CURBSIDE,
      { laneWidthM: 2.5, obsWidthM: 0.85, curbGapM: 0.6 },
      ego,
      0,
    );
    expect(failRes.variants[0].thresholdResults['th-narrow-clearance']?.level).toBe('fail');
    expect(failRes.variants[0].thresholdResults['th-curbside']?.level).toBe('fail');
  });
});
