import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AdasSceneDocument } from '../../../types/adasScenario';
import { validateGeneratedSceneDsl } from '../aiClient';
import { evaluateSceneSet } from '../evaluator';
import { buildMultiVariantCollageSvg, serializeStandaloneSvg } from '../exportUtils';
import { ADAS_PRESET_SCENES, PRESET_MAPPING_FENCE_DIFF } from '../presets';
import {
  detectExternalChange,
  encodeBytesToDataUrl,
  exportSceneBundle,
  listCustomScenarios,
  loadScenario,
  parseSceneBundle,
  readAssetAsDataUrl,
  saveScenario,
  type AdasFsDriver,
} from '../storage';
import { ADAS_SVG_THEME, resolveCssColor } from '../svgTheme';
import { resolveEgoVehicle } from '../vehicleAdapter';

const REPO_ROOT = path.resolve(process.cwd());

function createNodeFsDriver(): AdasFsDriver {
  return {
    join: (...parts) => path.join(...parts),
    exists: async (p) => {
      try {
        await fs.access(p);
        return true;
      } catch {
        return false;
      }
    },
    mkdir: async (p, opts) => {
      await fs.mkdir(p, { recursive: opts?.recursive ?? true });
    },
    readDir: async (p) => {
      const entries = await fs.readdir(p, { withFileTypes: true });
      return entries.map((e) => ({
        name: e.name,
        isDirectory: e.isDirectory(),
        isFile: e.isFile(),
      }));
    },
    readTextFile: async (p) => fs.readFile(p, 'utf8'),
    writeTextFile: async (p, content) => fs.writeFile(p, content, 'utf8'),
    readFile: async (p) => new Uint8Array(await fs.readFile(p)),
    writeFile: async (p, data) => fs.writeFile(p, data),
    rename: async (oldPath, newPath) => fs.rename(oldPath, newPath),
    remove: async (p, opts) => fs.rm(p, { recursive: opts?.recursive ?? false, force: true }),
    stat: async (p) => {
      const s = await fs.stat(p);
      return { size: s.size, mtimeMs: s.mtimeMs };
    },
  };
}

function parseTokensCss(css: string): { light: Record<string, string>; dark: Record<string, string> } {
  const light: Record<string, string> = {};
  const dark: Record<string, string> = {};
  const blockRe = /([^{]+)\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(css)) !== null) {
    const selector = m[1].trim();
    const body = m[2];
    const target = /dark/i.test(selector) ? dark : light;
    const varRe = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g;
    let vm: RegExpExecArray | null;
    while ((vm = varRe.exec(body)) !== null) {
      target[vm[1]] = vm[2].trim();
    }
  }
  return { light, dark: { ...light, ...dark } };
}

describe('ADAS Scenario Visualizer — Ticket 06 E2E Integration & Theme Audit', () => {
  it('validates and evaluates all 6 benchmark presets end-to-end with zero errors', () => {
    expect(ADAS_PRESET_SCENES).toHaveLength(6);

    for (const preset of ADAS_PRESET_SCENES) {
      const validation = validateGeneratedSceneDsl(JSON.stringify(preset));
      expect(validation.ok, `Preset ${preset.id} failed DSL validation`).toBe(true);

      const ego = resolveEgoVehicle({ manual: preset.vehicleSnapshot });
      const evalSet = evaluateSceneSet(preset, {}, ego, 0);
      expect(evalSet.diagnostics, `Preset ${preset.id} evaluator diagnostics`).toHaveLength(0);
      expect(evalSet.variants.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('persists real reference PNGs on disk, detects external MCP-style updates, and round-trips .vpwscene.json', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vpw-adas-e2e-'));
    const scenariosRoot = path.join(tmpRoot, 'adas-scenarios');
    const nodeFs = createNodeFsDriver();

    try {
      // Use a self-contained PNG fixture (>100 bytes) so CI does not depend on local reference docs
      const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const refPngBytes = new Uint8Array(128);
      refPngBytes.set(pngHeader, 0);
      expect(refPngBytes.byteLength).toBeGreaterThan(100);

      const customScene: AdasSceneDocument = {
        ...PRESET_MAPPING_FENCE_DIFF,
        id: 'e2e-fence-check',
        forkedFromPresetId: PRESET_MAPPING_FENCE_DIFF.id,
        assets: [
          {
            id: 'ref-fence',
            kind: 'system_ui',
            title: '倒车区规划围栏实景参考',
            fileName: 'fence-ref.png',
            createdAt: '2026-12-15T00:00:00Z',
          },
        ],
      };

      const saved = await saveScenario(
        scenariosRoot,
        customScene,
        { pendingAssets: { 'fence-ref.png': refPngBytes } },
        nodeFs,
      );
      expect(saved.savedAssets).toEqual(['fence-ref.png']);

      const listed = await listCustomScenarios(scenariosRoot, nodeFs);
      expect(listed.scenes.map((s) => s.id)).toEqual(['e2e-fence-check']);

      const loaded = await loadScenario(scenariosRoot, 'e2e-fence-check', nodeFs);
      const dataUrl = await readAssetAsDataUrl(scenariosRoot, 'e2e-fence-check', 'fence-ref.png', nodeFs);
      expect(dataUrl).toBe(encodeBytesToDataUrl(refPngBytes, 'fence-ref.png'));

      // Simulate external MCP tool updating scene.json on disk
      const updatedDoc: AdasSceneDocument = {
        ...loaded.scene,
        title: '倒车区围栏（MCP 外部修订）',
      };
      await fs.writeFile(
        path.join(scenariosRoot, 'e2e-fence-check', 'scene.json'),
        JSON.stringify(updatedDoc, null, 2),
        'utf8',
      );

      const change = await detectExternalChange(scenariosRoot, 'e2e-fence-check', loaded.fingerprint, nodeFs);
      expect(change.status).toBe('modified');

      // Export to .vpwscene.json and round-trip import
      const bundleJson = exportSceneBundle(updatedDoc, { 'fence-ref.png': dataUrl ?? '' });
      expect(bundleJson).not.toContain('apiKey');
      const parsed = parseSceneBundle(bundleJson);
      expect(parsed.scene.id).toBe('e2e-fence-check');
      expect(parsed.missingAssets).toHaveLength(0);
      expect(parsed.embeddedAssets['fence-ref.png']?.byteLength).toBe(refPngBytes.byteLength);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('resolves all ADAS_SVG_THEME tokens in both Light and Dark themes and exports lossless collage SVGs', async () => {
    const css = await fs.readFile(path.join(REPO_ROOT, 'src/styles/tokens.generated.css'), 'utf8');
    const { light, dark } = parseTokensCss(css);

    for (const [modeName, tokenMap] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const reader = (prop: string) => tokenMap[prop] ?? '';

      for (const [key, tokenExpr] of Object.entries(ADAS_SVG_THEME)) {
        const resolved = resolveCssColor(tokenExpr, reader, 'UNRESOLVED');
        expect(resolved, `Token ${key} (${tokenExpr}) unresolved in ${modeName} theme`).not.toBe('UNRESOLVED');
        expect(resolved, `Token ${key} still contains var(-- in ${modeName} theme`).not.toContain('var(--');
      }

      const rawPanel =
        `<svg width="480" height="320" viewBox="0 0 480 320">` +
        `<rect width="480" height="320" fill="${ADAS_SVG_THEME.roadSurface}" stroke="${ADAS_SVG_THEME.roadEdge}" />` +
        `<rect x="100" y="100" width="80" height="40" fill="${ADAS_SVG_THEME.egoFill}" stroke="${ADAS_SVG_THEME.egoStroke}" />` +
        `<text x="140" y="124" fill="${ADAS_SVG_THEME.textOnBrand}">EGO</text>` +
        `</svg>`;

      const standalone = serializeStandaloneSvg(rawPanel, {
        styleReader: reader,
        includeHeader: true,
        title: PRESET_MAPPING_FENCE_DIFF.title,
        vehicleBadge: '无人配送车 2.80×1.25m',
      });
      expect(standalone).not.toContain('var(--');
      expect(standalone).toContain('xmlns="http://www.w3.org/2000/svg"');

      const collage = buildMultiVariantCollageSvg(
        [
          { title: '修图前（原高精图）', svgSource: rawPanel },
          { title: '修图后（补规划围栏）', svgSource: rawPanel },
        ],
        {
          sceneTitle: PRESET_MAPPING_FENCE_DIFF.title,
          styleReader: reader,
        },
      );
      expect(collage.cols).toBe(2);
      expect(collage.rows).toBe(1);
      expect(collage.svg).not.toContain('var(--');
    }
  });
});
