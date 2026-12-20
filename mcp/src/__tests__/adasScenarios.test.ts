import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  handleGetAdasScenario,
  handleGetAdasSceneSchema,
  handleListAdasScenarios,
  handleSaveAdasScenario,
} from '../tools/adasScenarios';

const SAMPLE_PNG_B64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]).toString('base64');
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_B64}`;

function makeValidScene(id: string) {
  return {
    schemaVersion: 1,
    id,
    title: 'MCP 测试场景',
    summary: '由 MCP 工具写入的标准测试场景',
    category: 'narrow_road',
    oddTags: ['园区内部路', '窄路会车'],
    viewport: { widthM: 20, heightM: 12, center: { x: 0, y: 0 } },
    variants: [
      {
        id: 'v1',
        title: '默认工况',
        roads: [
          {
            id: 'r1',
            type: 'straight',
            start: { x: -10, y: 0 },
            end: { x: 10, y: 0 },
            lanesForward: 1,
            lanesBackward: 0,
            laneWidthM: 3.2,
          },
        ],
        actors: [
          {
            id: 'ego-1',
            type: 'ego',
            bindVpwVehicle: true,
            pose: { x: 0, y: 0, headingDeg: 0 },
          },
        ],
      },
    ],
  };
}

describe('vpw-mcp adasScenarios tools', () => {
  const tempDirs: string[] = [];

  const createTempScenariosDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'vpw-adas-mcp-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns Zod v4 JSON Schema and prompt guide from get_adas_scene_schema', () => {
    const res = handleGetAdasSceneSchema();
    expect(res.schemaVersion).toBe(1);
    expect(res.jsonSchema).toBeTypeOf('object');
    expect(res.promptGuide).toContain('Scene DSL v1');
  });

  it('saves, lists, and reads a valid custom scenario with attachment atomically', () => {
    const dir = createTempScenariosDir();
    const saveRes = handleSaveAdasScenario(dir, {
      scene: makeValidScene('mcp-narrow-01'),
      attachments: [
        {
          fileName: 'Render-Top.PNG',
          base64DataUrl: SAMPLE_PNG_DATA_URL,
          kind: 'ai_render',
          title: 'AI 渲染图',
        },
      ],
    });
    expect(saveRes.ok).toBe(true);
    if (!saveRes.ok) return;
    expect(saveRes.data.savedId).toBe('mcp-narrow-01');
    expect(saveRes.data.savedAssets).toEqual(['render-top.png']);

    // Verify no .tmp.* files remain
    const sceneDirFiles = readdirSync(join(dir, 'mcp-narrow-01'));
    expect(sceneDirFiles.some((f) => f.startsWith('.tmp.'))).toBe(false);

    // List with and without presets
    const customOnly = handleListAdasScenarios(dir, { category: 'narrow_road' });
    expect(customOnly.count).toBe(1);
    expect(customOnly.scenarios[0].id).toBe('mcp-narrow-01');
    expect(customOnly.scenarios[0].assetCount).toBe(1);

    const withPresets = handleListAdasScenarios(dir, { includePresets: true });
    expect(withPresets.count).toBe(7); // 1 custom + 6 presets

    // Get back full scene + assetFiles
    const getRes = handleGetAdasScenario(dir, 'mcp-narrow-01');
    expect(getRes.ok).toBe(true);
    if (getRes.ok) {
      expect(getRes.data.scene.id).toBe('mcp-narrow-01');
      expect(getRes.data.assetFiles).toEqual(['render-top.png']);
    }

    // Overwrite guard
    const dupRes = handleSaveAdasScenario(dir, { scene: makeValidScene('mcp-narrow-01') });
    expect(dupRes.ok).toBe(false);
    if (!dupRes.ok) expect(dupRes.code).toBe('ALREADY_EXISTS');

    const overwriteRes = handleSaveAdasScenario(dir, {
      scene: makeValidScene('mcp-narrow-01'),
      overwrite: true,
    });
    expect(overwriteRes.ok).toBe(true);
  });

  it('enforces PRESET_READONLY, INVALID_ID, NOT_FOUND, INVALID_SCHEMA, and ASSET_TOO_LARGE', () => {
    const dir = createTempScenariosDir();

    // PRESET_READONLY
    const presetRes = handleSaveAdasScenario(dir, {
      scene: makeValidScene('preset-narrow-curbside'),
    });
    expect(presetRes.ok).toBe(false);
    if (!presetRes.ok) expect(presetRes.code).toBe('PRESET_READONLY');

    // INVALID_ID (path traversal & Windows reserved name)
    const badIdSave = handleSaveAdasScenario(dir, { scene: makeValidScene('../escape') });
    expect(badIdSave.ok).toBe(false);
    if (!badIdSave.ok) expect(badIdSave.code).toBe('INVALID_ID');

    const winReserved = handleGetAdasScenario(dir, 'con');
    expect(winReserved.ok).toBe(false);
    if (!winReserved.ok) expect(winReserved.code).toBe('INVALID_ID');

    // NOT_FOUND
    const missing = handleGetAdasScenario(dir, 'non-existent-scene');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('NOT_FOUND');

    // INVALID_SCHEMA
    const badSchema = handleSaveAdasScenario(dir, {
      scene: { id: 'valid-id', schemaVersion: 1, title: 'missing required fields' },
    });
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok && 'issues' in badSchema) {
      expect(badSchema.code).toBe('INVALID_SCHEMA');
      expect(badSchema.issues?.length ?? 0).toBeGreaterThan(0);
    }

    // ASSET_TOO_LARGE (> 10 MiB decoded)
    const oversizedBuf = Buffer.alloc(10 * 1024 * 1024 + 64, 0x41);
    const oversizedUrl = `data:image/png;base64,${oversizedBuf.toString('base64')}`;
    const tooBig = handleSaveAdasScenario(dir, {
      scene: makeValidScene('too-big-asset'),
      attachments: [
        {
          fileName: 'huge.png',
          base64DataUrl: oversizedUrl,
          kind: 'real_photo',
          title: 'Huge',
        },
      ],
    });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.code).toBe('ASSET_TOO_LARGE');
  });
});
