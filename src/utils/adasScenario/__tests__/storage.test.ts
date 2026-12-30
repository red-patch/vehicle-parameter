import { describe, expect, it } from 'vitest';
import type { AdasSceneDocument } from '../../../types/adasScenario';
import { PRESET_NARROW_CURBSIDE } from '../presets';
import {
  StorageError,
  assertSubPath,
  deleteScenario,
  detectExternalChange,
  encodeBytesToDataUrl,
  exportSceneBundle,
  listCustomScenarios,
  loadScenario,
  parseSceneBundle,
  readAssetAsDataUrl,
  saveScenario,
  type AdasFsDirEntry,
  type AdasFsDriver,
} from '../storage';

// Minimal valid 1x1 PNG bytes (PNG signature + payload)
const SAMPLE_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function createMemoryFsDriver(): {
  fs: AdasFsDriver;
  files: Map<string, { data: Uint8Array; mtimeMs: number }>;
  dirs: Set<string>;
  failNextRename: boolean;
} {
  const files = new Map<string, { data: Uint8Array; mtimeMs: number }>();
  const dirs = new Set<string>(['/root']);
  let tick = 1000;
  const state = {
    files,
    dirs,
    failNextRename: false,
    fs: {} as AdasFsDriver,
  };

  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '') || '/';

  state.fs = {
    join: (...parts) => norm(parts.join('/')),
    exists: async (p) => {
      const n = norm(p);
      return files.has(n) || dirs.has(n);
    },
    mkdir: async (p) => {
      const n = norm(p);
      const segments = n.split('/').filter(Boolean);
      let cur = '';
      for (const s of segments) {
        cur += `/${s}`;
        dirs.add(cur);
      }
    },
    readDir: async (p) => {
      const base = norm(p);
      const prefix = `${base}/`;
      const seen = new Map<string, AdasFsDirEntry>();

      for (const d of dirs) {
        if (!d.startsWith(prefix)) continue;
        const rest = d.slice(prefix.length);
        if (!rest || rest.includes('/')) continue;
        seen.set(rest, { name: rest, isDirectory: true, isFile: false });
      }
      for (const f of files.keys()) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        if (!rest || rest.includes('/')) continue;
        seen.set(rest, { name: rest, isDirectory: false, isFile: true });
      }
      return Array.from(seen.values());
    },
    readTextFile: async (p) => {
      const entry = files.get(norm(p));
      if (!entry) throw new Error(`ENOENT: ${p}`);
      return new TextDecoder().decode(entry.data);
    },
    writeTextFile: async (p, content) => {
      tick += 10;
      files.set(norm(p), { data: new TextEncoder().encode(content), mtimeMs: tick });
    },
    readFile: async (p) => {
      const entry = files.get(norm(p));
      if (!entry) throw new Error(`ENOENT: ${p}`);
      return entry.data;
    },
    writeFile: async (p, data) => {
      tick += 10;
      files.set(norm(p), { data: new Uint8Array(data), mtimeMs: tick });
    },
    rename: async (oldPath, newPath) => {
      if (state.failNextRename) {
        state.failNextRename = false;
        throw new Error('EEXIST simulated Windows rename failure');
      }
      const oldN = norm(oldPath);
      const newN = norm(newPath);
      const entry = files.get(oldN);
      if (!entry) throw new Error(`ENOENT rename: ${oldPath}`);
      files.delete(oldN);
      tick += 10;
      files.set(newN, { data: entry.data, mtimeMs: tick });
    },
    remove: async (p, opts) => {
      const n = norm(p);
      files.delete(n);
      if (opts?.recursive) {
        dirs.delete(n);
        const prefix = `${n}/`;
        for (const k of Array.from(files.keys())) {
          if (k.startsWith(prefix)) files.delete(k);
        }
        for (const d of Array.from(dirs)) {
          if (d.startsWith(prefix)) dirs.delete(d);
        }
      }
    },
    stat: async (p) => {
      const entry = files.get(norm(p));
      if (!entry) throw new Error(`ENOENT stat: ${p}`);
      return { size: entry.data.byteLength, mtimeMs: entry.mtimeMs };
    },
  };

  return state;
}

function makeCustomScene(id: string, assets?: AdasSceneDocument['assets']): AdasSceneDocument {
  return {
    ...PRESET_NARROW_CURBSIDE,
    id,
    forkedFromPresetId: PRESET_NARROW_CURBSIDE.id,
    assets,
  };
}

describe('adasScenario storage — atomic FS, guards, forkDraft & exchange bundle', () => {
  it('blocks path traversal and prefix spoofing in assertSubPath', () => {
    expect(() => assertSubPath('/root/adas-scenarios', '/root/adas-scenarios/s1/scene.json')).not.toThrow();
    expect(() => assertSubPath('/root/adas-scenarios', '/root/adas-scenarios/../secret')).toThrow(StorageError);
    expect(() => assertSubPath('/root/adas-scenarios', '/root/adas-scenarios-evil/s1')).toThrow(StorageError);
    expect(() => assertSubPath('/root/adas-scenarios', '/root/adas-scenarios')).toThrow(StorageError);
  });

  it('rejects saving or deleting read-only preset-* IDs', async () => {
    const { fs } = createMemoryFsDriver();
    await expect(
      saveScenario('/root/adas-scenarios', PRESET_NARROW_CURBSIDE, {}, fs),
    ).rejects.toMatchObject({ code: 'PRESET_READONLY' });

    await expect(
      deleteScenario('/root/adas-scenarios', PRESET_NARROW_CURBSIDE.id, fs),
    ).rejects.toMatchObject({ code: 'PRESET_READONLY' });
  });

  it('performs atomic write with Windows rename fallback and leaves zero .tmp.* files', async () => {
    const mem = createMemoryFsDriver();
    const doc = makeCustomScene('custom-narrow-01');
    mem.failNextRename = true; // triggers fallback remove+rename path

    const saved = await saveScenario('/root/adas-scenarios', doc, {}, mem.fs);
    expect(saved.scene.id).toBe('custom-narrow-01');

    // No residual temp files anywhere, and no leading-dot temp paths forbidden by Tauri fs:scope
    for (const key of mem.files.keys()) {
      expect(key).not.toContain('.tmp.');
      expect(key).not.toContain('__tmp_');
      expect((key.split('/').pop() ?? '').startsWith('.')).toBe(false);
    }

    const listed = await listCustomScenarios('/root/adas-scenarios', mem.fs);
    expect(listed.scenes).toHaveLength(1);
    expect(listed.scenes[0].id).toBe('custom-narrow-01');
  });

  it('prunes unreferenced forkSourceAssets on Save (R5-04) and cleans up orphan assets', async () => {
    const mem = createMemoryFsDriver();
    const doc = makeCustomScene('forked-case', [
      {
        id: 'a1',
        kind: 'real_photo',
        title: 'Kept photo',
        fileName: 'Kept.PNG', // should normalize to kept.png
        createdAt: '2026-12-14T00:00:00Z',
      },
    ]);

    const res = await saveScenario(
      '/root/adas-scenarios',
      doc,
      {
        forkSourceAssets: {
          'Kept.PNG': SAMPLE_PNG_BYTES,
          'dropped.png': SAMPLE_PNG_BYTES, // unreferenced -> must NOT be written
        },
      },
      mem.fs,
    );

    expect(res.savedAssets).toEqual(['kept.png']);
    expect(mem.files.has('/root/adas-scenarios/forked-case/assets/kept.png')).toBe(true);
    expect(mem.files.has('/root/adas-scenarios/forked-case/assets/dropped.png')).toBe(false);

    const dataUrl = await readAssetAsDataUrl('/root/adas-scenarios', 'forked-case', 'kept.png', mem.fs);
    expect(dataUrl?.startsWith('data:image/png;base64,')).toBe(true);

    // Re-save without assets -> orphan kept.png must be cascade-removed
    await saveScenario('/root/adas-scenarios', makeCustomScene('forked-case', []), {}, mem.fs);
    expect(mem.files.has('/root/adas-scenarios/forked-case/assets/kept.png')).toBe(false);

    // Delete entire scenario directory
    await deleteScenario('/root/adas-scenarios', 'forked-case', mem.fs);
    expect(mem.files.has('/root/adas-scenarios/forked-case/scene.json')).toBe(false);
  });

  it('detects external scene.json modification, asset modification (R5-04), and deletion', async () => {
    const mem = createMemoryFsDriver();
    const doc = makeCustomScene('sync-case', [
      {
        id: 'a1',
        kind: 'ai_render',
        title: 'Render',
        fileName: 'render.png',
        createdAt: '2026-12-14T00:00:00Z',
      },
    ]);
    await saveScenario(
      '/root/adas-scenarios',
      doc,
      { pendingAssets: { 'render.png': SAMPLE_PNG_BYTES } },
      mem.fs,
    );

    const loaded = await loadScenario('/root/adas-scenarios', 'sync-case', mem.fs);
    expect((await detectExternalChange('/root/adas-scenarios', 'sync-case', loaded.fingerprint, mem.fs)).status).toBe(
      'unchanged',
    );

    // External tool updates asset file
    await mem.fs.writeFile('/root/adas-scenarios/sync-case/assets/render.png', new Uint8Array([...SAMPLE_PNG_BYTES, 1]));
    expect((await detectExternalChange('/root/adas-scenarios', 'sync-case', loaded.fingerprint, mem.fs)).status).toBe(
      'modified',
    );

    // External tool deletes scenario directory
    await mem.fs.remove('/root/adas-scenarios/sync-case', { recursive: true });
    expect((await detectExternalChange('/root/adas-scenarios', 'sync-case', loaded.fingerprint, mem.fs)).status).toBe(
      'deleted',
    );
  });

  it('round-trips .vpwscene.json exchange bundle, strips preset-* ID on import, and never leaks apiKey', () => {
    const dataUrl = encodeBytesToDataUrl(SAMPLE_PNG_BYTES, 'ref.png');
    const presetWithAsset: AdasSceneDocument = {
      ...PRESET_NARROW_CURBSIDE,
      assets: [
        {
          id: 'ref-1',
          kind: 'system_ui',
          title: 'NEM Switch',
          fileName: 'ref.png',
          createdAt: '2026-12-14T00:00:00Z',
        },
      ],
    };

    const rawBundle = exportSceneBundle(presetWithAsset, { 'ref.png': dataUrl });
    expect(rawBundle).not.toContain('apiKey');

    const imported = parseSceneBundle(rawBundle);
    expect(imported.wasPresetIdRenamed).toBe(true);
    expect(imported.scene.id.startsWith('preset-')).toBe(false);
    expect(imported.embeddedAssets['ref.png']).toBeInstanceOf(Uint8Array);
    expect(imported.missingAssets).toHaveLength(0);

    // Plain scene.json import without embedded assets reports missingAssets cleanly
    const plainImport = parseSceneBundle(JSON.stringify(presetWithAsset));
    expect(plainImport.missingAssets).toEqual(['ref.png']);
    expect(plainImport.warnings.length).toBeGreaterThanOrEqual(1);
  });
});
