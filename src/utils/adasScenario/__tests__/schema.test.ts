import { describe, expect, it } from 'vitest';
import {
  AdasSceneSchema,
  AssetFileNameSchema,
  getAdasSceneJsonSchema,
  isPresetScenarioId,
  isValidAssetFileName,
  isValidScenarioId,
  normalizeAssetFileName,
  sanitizeUserScenarioId,
  stripPresetPrefix,
  ThresholdConditionSchema,
  ThresholdRuleSchema,
  TrajectoryPrimitiveSchema,
} from '../schema';
import { ADAS_PRESET_SCENES } from '../presets';

describe('ADAS Scenario Scene DSL v1 Schema', () => {
  it('validates all built-in Ticket 01 presets', () => {
    expect(ADAS_PRESET_SCENES.length).toBeGreaterThanOrEqual(2);
    for (const preset of ADAS_PRESET_SCENES) {
      const parsed = AdasSceneSchema.safeParse(preset);
      expect(parsed.success, `Preset ${preset.id} failed schema validation`).toBe(true);
      expect(isPresetScenarioId(preset.id)).toBe(true);
    }
  });

  it('generates JSON Schema via Zod v4 native z.toJSONSchema()', () => {
    const jsonSchema = getAdasSceneJsonSchema();
    expect(jsonSchema).toBeTypeOf('object');
    expect(jsonSchema).toHaveProperty('type', 'object');
    expect(jsonSchema).toHaveProperty('properties');
  });

  describe('Scenario ID & Windows reserved name guards', () => {
    it('accepts valid lowercase alphanumeric / hyphen / underscore IDs', () => {
      expect(isValidScenarioId('a')).toBe(true);
      expect(isValidScenarioId('preset-parking-posture')).toBe(true);
      expect(isValidScenarioId('custom_scene_01')).toBe(true);
    });

    it('rejects path traversal, uppercase, leading symbols, empty and Windows reserved names', () => {
      const invalidIds = [
        '',
        '../escape',
        'foo/bar',
        'foo\\bar',
        '.hidden',
        '-leading-dash',
        '_leading_under',
        'UpperCase',
        'con',
        'prn',
        'aux',
        'nul',
        'com1',
        'com9',
        'lpt1',
        'lpt9',
        'a'.repeat(65),
      ];
      for (const id of invalidIds) {
        expect(isValidScenarioId(id), `Expected "${id}" to be rejected`).toBe(false);
      }
    });

    it('iteratively strips preset- prefix and re-validates', () => {
      expect(stripPresetPrefix('preset-preset-parking')).toBe('parking');
      expect(sanitizeUserScenarioId('preset-preset-my_scene')).toBe('my_scene');
      expect(sanitizeUserScenarioId('preset-')).toBeNull();
      expect(sanitizeUserScenarioId('preset-con')).toBeNull();
      expect(sanitizeUserScenarioId('preset-_bad')).toBeNull();
    });
  });

  describe('Asset fileName normalization & traversal guards', () => {
    it('normalizes uppercase extensions and accepts valid filenames', () => {
      const normalized = normalizeAssetFileName('Render-Isometric.PNG');
      expect(normalized).toBe('render-isometric.png');
      expect(AssetFileNameSchema.safeParse(normalized).success).toBe(true);
      expect(isValidAssetFileName('Render-Isometric.PNG')).toBe(true);
      expect(isValidAssetFileName('ref_01.v2.webp')).toBe(true);
      expect(isValidAssetFileName('photo.jpeg')).toBe(true);
    });

    it('rejects dotfiles, double dots, path separators, disallowed extensions, and reserved stems', () => {
      const invalidFiles = [
        '.env.png',
        '..hidden.png',
        'a..b.png',
        '../escape.png',
        'sub/file.png',
        'sub\\file.png',
        'script.svg',
        'payload.html',
        'con.png',
        'aux.v1.jpg',
        'COM1.webp',
        'nul.jpeg',
      ];
      for (const f of invalidFiles) {
        expect(isValidAssetFileName(f), `Expected "${f}" to be rejected`).toBe(false);
        expect(AssetFileNameSchema.safeParse(f).success).toBe(false);
      }
    });
  });

  describe('Trajectory & Threshold structural invariants', () => {
    it('rejects arc with non-positive radiusM', () => {
      const badArc = {
        id: 't-arc-0',
        type: 'arc',
        center: { x: 0, y: 0 },
        radiusM: 0,
        startAngleDeg: 0,
        endAngleDeg: 90,
        sweepDirection: 'ccw',
      };
      expect(TrajectoryPrimitiveSchema.safeParse(badArc).success).toBe(false);
    });

    it('enforces cubic bezier point count >= 4 and (n - 1) % 3 === 0', () => {
      const valid4 = {
        id: 'b4',
        type: 'bezier',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 2, y: 1 },
          { x: 3, y: 1 },
        ],
      };
      const valid7 = {
        ...valid4,
        id: 'b7',
        points: [...valid4.points, { x: 4, y: 1 }, { x: 5, y: 2 }, { x: 6, y: 2 }],
      };
      const invalid5 = {
        ...valid4,
        id: 'b5',
        points: [...valid4.points, { x: 4, y: 1 }],
      };
      expect(TrajectoryPrimitiveSchema.safeParse(valid4).success).toBe(true);
      expect(TrajectoryPrimitiveSchema.safeParse(valid7).success).toBe(true);
      expect(TrajectoryPrimitiveSchema.safeParse(invalid5).success).toBe(false);
    });

    it('rejects inverted between bounds and empty ThresholdRule.when', () => {
      expect(
        ThresholdConditionSchema.safeParse({
          metricKey: 'gap',
          op: 'between',
          value: [1.5, 0.5],
        }).success,
      ).toBe(false);

      expect(
        ThresholdRuleSchema.safeParse({
          id: 'r1',
          score: 100,
          level: 'pass',
          text: 'empty when',
          when: {},
        }).success,
      ).toBe(false);

      expect(
        ThresholdRuleSchema.safeParse({
          id: 'r2',
          score: 100,
          level: 'pass',
          text: 'empty arrays',
          when: { all: [] },
        }).success,
      ).toBe(false);
    });
  });
});
