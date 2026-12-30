import { describe, expect, it } from 'vitest';
import {
  assertDockSubPath,
  deleteDockFitScenario,
  listDockFitScenarios,
  saveDockFitScenario,
  type DockFitFsDriver,
} from '../storage';
import { createScenarioAPreset, createPassingDemoEPreset } from '../presets';

function createMemoryDriver(): { driver: DockFitFsDriver; files: Map<string, string> } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const driver: DockFitFsDriver = {
    join: (...parts) => parts.join('/').replace(/\/+/g, '/'),
    exists: async (p) => dirs.has(p) || files.has(p),
    mkdir: async (p) => {
      dirs.add(p);
    },
    readDir: async (dir) => {
      const out: Array<{ name: string; isFile: boolean }> = [];
      for (const k of files.keys()) {
        if (k.startsWith(`${dir}/`)) {
          const rest = k.slice(dir.length + 1);
          if (!rest.includes('/')) out.push({ name: rest, isFile: true });
        }
      }
      return out;
    },
    readTextFile: async (p) => {
      const val = files.get(p);
      if (val === undefined) throw new Error(`ENOENT: ${p}`);
      return val;
    },
    writeTextFile: async (p, content) => {
      files.set(p, content);
    },
    rename: async (oldP, newP) => {
      const val = files.get(oldP);
      if (val === undefined) throw new Error(`ENOENT: ${oldP}`);
      files.set(newP, val);
      files.delete(oldP);
    },
    remove: async (p) => {
      files.delete(p);
    },
  };
  return { driver, files };
}

describe('dockFit storage driver', () => {
  it('原子保存、重开读取与删除场景，保留 schemaVersion', async () => {
    const { driver } = createMemoryDriver();
    const dir = '/mock-lib/dock-fit';
    const scenario = { ...createScenarioAPreset(), id: 'site-alpha-01', name: '测试泊位 A1' };

    const saved = await saveDockFitScenario(scenario, { driver, dir });
    expect(saved.schemaVersion).toBe(1);
    expect(saved.id).toBe('site-alpha-01');

    const loaded = await listDockFitScenarios({ driver, dir });
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('测试泊位 A1');
    expect(loaded[0].bay.dockHeightMm).toBe(scenario.bay.dockHeightMm);

    await deleteDockFitScenario('site-alpha-01', { driver, dir });
    expect(await listDockFitScenarios({ driver, dir })).toHaveLength(0);
  });

  it('无尾板直搭场景保存并重开后仍以货台为搭接面', async () => {
    const { driver } = createMemoryDriver();
    const dir = '/mock-lib/dock-fit';
    await saveDockFitScenario({ ...createPassingDemoEPreset(), id: 'site-e' }, { driver, dir });
    const [saved] = await listDockFitScenarios({ driver, dir });
    expect(saved.scenarioType).toBe('E_direct_floor');
    expect(saved.vehicle.parkingDistanceMm).toBe(200);
  });

  it('原子写入不使用前导点隐藏临时文件，兼容 Tauri fs:scope 权限拦截', async () => {
    const { driver, files } = createMemoryDriver();
    const guardDot = (p: string) => {
      if ((p.split('/').pop() ?? '').startsWith('.')) {
        throw new Error(`forbidden path: ${p}`);
      }
    };
    const scopedDriver: DockFitFsDriver = {
      ...driver,
      writeTextFile: async (p, c) => {
        guardDot(p);
        await driver.writeTextFile(p, c);
      },
      rename: async (o, n) => {
        guardDot(o);
        guardDot(n);
        await driver.rename(o, n);
      },
    };
    const dir = '/mock-lib/dock-fit';
    await saveDockFitScenario({ ...createScenarioAPreset(), id: 'scoped-ok', name: '权限兼容测试' }, { driver: scopedDriver, dir });
    for (const key of files.keys()) {
      expect(key).not.toContain('__tmp_');
      expect((key.split('/').pop() ?? '').startsWith('.')).toBe(false);
    }
    const loaded = await listDockFitScenarios({ driver: scopedDriver, dir });
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('权限兼容测试');
  });

  it('拦截路径穿越访问', () => {
    expect(() => assertDockSubPath('/root/dock-fit', '/root/dock-fit/../secret.json')).toThrow();
    expect(() => assertDockSubPath('/root/dock-fit', '/root/dock-fit2/a.json')).toThrow();
    expect(() => assertDockSubPath('/root/dock-fit', '/root/dock-fit/ok.json')).not.toThrow();
  });
});
