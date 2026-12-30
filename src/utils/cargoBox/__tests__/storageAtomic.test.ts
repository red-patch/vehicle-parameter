import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  CARGO_BOX_SCHEMA_VERSION,
  instantiateSchemeFromTemplate,
  loadCargoWorkspace,
  saveCargoProject,
  saveCargoScheme,
  saveCargoTemplates,
  type CargoFsDriver,
  type CargoProject,
} from '../index';

function assertNoLeadingDotSegment(path: string): void {
  const name = path.split('/').pop() ?? '';
  if (name.startsWith('.')) {
    throw new Error(`forbidden path: ${path}`);
  }
}

function createTauriScopedMemoryDriver(): {
  driver: CargoFsDriver;
  files: Map<string, string>;
} {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const driver: CargoFsDriver = {
    join: (...parts) => parts.join('/').replace(/\/+/g, '/'),
    exists: async (p) => dirs.has(p) || files.has(p),
    mkdir: async (p) => {
      dirs.add(p);
    },
    readDir: async (dir) => {
      const seen = new Map<string, boolean>();
      const prefix = `${dir}/`;
      for (const k of [...dirs, ...files.keys()]) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx === -1) {
          seen.set(rest, files.has(k));
        } else {
          seen.set(rest.slice(0, slashIdx), false);
        }
      }
      return [...seen.entries()].map(([name, isFile]) => ({
        name,
        isFile,
        isDirectory: !isFile,
      }));
    },
    readTextFile: async (p) => {
      assertNoLeadingDotSegment(p);
      const val = files.get(p);
      if (val === undefined) throw new Error(`ENOENT: ${p}`);
      return val;
    },
    writeTextFile: async (p, content) => {
      assertNoLeadingDotSegment(p);
      files.set(p, content);
    },
    rename: async (oldP, newP) => {
      assertNoLeadingDotSegment(oldP);
      assertNoLeadingDotSegment(newP);
      const val = files.get(oldP);
      if (val === undefined) throw new Error(`ENOENT: ${oldP}`);
      files.set(newP, val);
      files.delete(oldP);
    },
    remove: async (p) => {
      assertNoLeadingDotSegment(p);
      files.delete(p);
    },
  };
  return { driver, files };
}

describe('cargoBox storage Tauri fs:scope 兼容性', () => {
  it('原子写入不使用前导点隐藏临时文件，项目/方案/模板可落盘并重启读回', async () => {
    const { driver, files } = createTauriScopedMemoryDriver();
    const dir = '/mock-lib/cargo-box';
    const now = new Date().toISOString();
    const scheme = instantiateSchemeFromTemplate(
      BUILTIN_CARGO_TEMPLATES[0],
      'proj-custom',
      '新方案 V1',
      'scheme-custom-1',
    );
    const project: CargoProject = {
      schemaVersion: CARGO_BOX_SCHEMA_VERSION,
      id: 'proj-custom',
      name: 'T5 试制项目',
      description: '',
      createdAt: now,
      updatedAt: now,
      schemeIds: [scheme.id],
    };

    await saveCargoProject(project, { driver, dir });
    await saveCargoScheme(scheme, { driver, dir });
    await saveCargoTemplates([BUILTIN_CARGO_TEMPLATES[0]], { driver, dir });

    for (const key of files.keys()) {
      expect(key).not.toContain('__tmp_');
      expect(key.split('/').pop()!.startsWith('.')).toBe(false);
    }

    const loaded = await loadCargoWorkspace({ driver, dir });
    expect(loaded.projects).toHaveLength(1);
    expect(loaded.projects[0].name).toBe('T5 试制项目');
    expect(loaded.schemes).toHaveLength(1);
    expect(loaded.schemes[0].name).toBe('新方案 V1');
    expect(loaded.templates).toHaveLength(1);
  });
});
