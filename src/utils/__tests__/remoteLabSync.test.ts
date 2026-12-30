import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  if (typeof (globalThis.localStorage as Storage | undefined)?.setItem !== 'function') {
    const mem = new Map<string, string>();
    const fake: Storage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => void mem.set(k, String(v)),
      removeItem: (k) => void mem.delete(k),
      clear: () => mem.clear(),
      key: (i) => Array.from(mem.keys())[i] ?? null,
      get length() {
        return mem.size;
      },
    };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fake });
    Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fake });
  }
});

import {
  REMOTE_LAB_CSRF_HEADER,
  REMOTE_LAB_EXPECTED_UPDATED_AT_HEADER,
  RemoteLabConflictError,
  remoteDeleteLabItem,
  remotePutLabJson,
} from '../remoteLabSync';
import {
  DOCK_FIT_LOCAL_STORAGE_KEY,
  deleteDockFitScenario,
  listDockFitScenarios,
  saveDockFitScenario,
} from '../dockFit/storage';
import { createPassingDemoAPreset } from '../dockFit/presets';
import {
  deleteCargoScheme,
  loadCargoWorkspace,
  saveCargoProject,
  saveCargoScheme,
} from '../cargoBox/storage';
import {
  CARGO_BOX_SCHEMA_VERSION,
  type CargoProject,
} from '../cargoBox/types';
import { BUILTIN_CARGO_TEMPLATES, instantiateSchemeFromTemplate } from '../cargoBox/templates';

function setMobileMode(on: boolean) {
  (window as { __VPW_MOBILE_MODE__?: boolean }).__VPW_MOBILE_MODE__ = on;
}

describe('remoteLabSync 工具函数', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setMobileMode(true);
  });

  afterEach(() => {
    setMobileMode(false);
    vi.unstubAllGlobals();
  });

  it('remotePutLabJson 携带 CSRF 头与乐观锁头，200 返回 synced', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(init?.method).toBe('PUT');
      expect(headers[REMOTE_LAB_CSRF_HEADER]).toBe('1');
      expect(headers[REMOTE_LAB_EXPECTED_UPDATED_AT_HEADER]).toBe('2026-12-29T10:00:00.000Z');
      return new Response(JSON.stringify({ id: 'a1', ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await remotePutLabJson<{ id: string }>('./api/dock-fit/scenarios/a1', { id: 'a1' }, {
      expectedUpdatedAt: '2026-12-29T10:00:00.000Z',
    });
    expect(res.outcome).toBe('synced');
    expect(res.data?.id).toBe('a1');
  });

  it('remotePutLabJson 遇到 409 抛出 RemoteLabConflictError 并保留 serverUpdatedAt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ error: '桌面端已更新', serverUpdatedAt: '2026-12-29T12:00:00.000Z' }),
          { status: 409 },
        ),
      ),
    );
    await expect(
      remotePutLabJson('./api/dock-fit/scenarios/a1', { id: 'a1' }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof RemoteLabConflictError &&
        err.serverUpdatedAt === '2026-12-29T12:00:00.000Z',
    );
  });

  it('remotePutLabJson 与 remoteDeleteLabItem 正确区分 403 disabled 与离线 fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    expect((await remotePutLabJson('./api/dock-fit/scenarios/a1', {})).outcome).toBe('disabled_local');
    expect(await remoteDeleteLabItem('./api/dock-fit/scenarios/a1')).toBe('disabled_local');

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    expect((await remotePutLabJson('./api/dock-fit/scenarios/a1', {})).outcome).toBe('offline_local');
    expect(await remoteDeleteLabItem('./api/dock-fit/scenarios/a1')).toBe('offline_local');
  });
});

describe('月台适配与货箱设计远程受控写回', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setMobileMode(true);
  });

  afterEach(() => {
    setMobileMode(false);
    vi.unstubAllGlobals();
  });

  it('月台适配：远程同步成功后清理本地缓存，合并时新 updatedAt 胜出', async () => {
    const preset = createPassingDemoAPreset();
    const staleLocal = {
      ...preset,
      id: 'sc-sync',
      name: '旧本地版',
      updatedAt: '2026-12-28T00:00:00.000Z',
    };
    window.localStorage.setItem(DOCK_FIT_LOCAL_STORAGE_KEY, JSON.stringify([staleLocal]));

    const newerRemote = {
      ...preset,
      id: 'sc-sync',
      name: '新桌面版',
      updatedAt: '2026-12-29T10:00:00.000Z',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'PUT' && url.includes('/api/dock-fit/scenarios/sc-sync')) {
          return new Response(init.body as string, { status: 200 });
        }
        if (init?.method === 'DELETE' && url.includes('/api/dock-fit/scenarios/sc-sync')) {
          return new Response(JSON.stringify({ ok: true, deleted: true }), { status: 200 });
        }
        return new Response(JSON.stringify([newerRemote]), { status: 200 });
      }),
    );

    const listed = await listDockFitScenarios();
    expect(listed.find((s) => s.id === 'sc-sync')?.name).toBe('新桌面版');

    let outcome = '';
    const saved = await saveDockFitScenario(newerRemote, {
      onSyncOutcome: (o) => {
        outcome = o;
      },
    });
    expect(outcome).toBe('synced');
    expect(saved.id).toBe('sc-sync');
    expect(JSON.parse(window.localStorage.getItem(DOCK_FIT_LOCAL_STORAGE_KEY) || '[]')).toHaveLength(0);

    let delOutcome = '';
    await deleteDockFitScenario('sc-sync', {
      onSyncOutcome: (o) => {
        delOutcome = o;
      },
    });
    expect(delOutcome).toBe('synced');
  });

  it('月台适配：服务端返回 409 冲突时向上抛出而非静默覆盖', async () => {
    const preset = createPassingDemoAPreset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: '冲突', serverUpdatedAt: '2026-12-29T12:00:00.000Z' }), { status: 409 }),
      ),
    );
    await expect(
      saveDockFitScenario({ ...preset, id: 'sc-conflict', updatedAt: '2026-12-29T09:00:00.000Z' }),
    ).rejects.toBeInstanceOf(RemoteLabConflictError);
  });

  it('货箱设计：项目/方案 PUT 与方案 DELETE 走受控写回', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${String(input)}`);
        if (method === 'GET') {
          return new Response(JSON.stringify({ projects: [], schemes: [] }), { status: 200 });
        }
        return new Response(typeof init?.body === 'string' ? init.body : '{"ok":true}', { status: 200 });
      }),
    );

    const project: CargoProject = {
      schemaVersion: CARGO_BOX_SCHEMA_VERSION,
      id: 'proj-remote',
      name: '远程项目',
      description: '',
      createdAt: '2026-12-29T10:00:00.000Z',
      updatedAt: '2026-12-29T10:00:00.000Z',
      schemeIds: ['sch-remote'],
    };
    const scheme = instantiateSchemeFromTemplate(
      BUILTIN_CARGO_TEMPLATES[0],
      'proj-remote',
      '远程方案',
      'sch-remote',
    );

    await loadCargoWorkspace();
    await saveCargoProject(project);
    await saveCargoScheme(scheme);
    await deleteCargoScheme('proj-remote', 'sch-remote');

    expect(calls).toContain('PUT ./api/cargo-box/projects/proj-remote');
    expect(calls).toContain('PUT ./api/cargo-box/projects/proj-remote/schemes/sch-remote');
    expect(calls).toContain('DELETE ./api/cargo-box/projects/proj-remote/schemes/sch-remote');
  });
});
