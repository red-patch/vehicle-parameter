import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  loadCargoBoxResume,
  loadDockFitResume,
  loadLastDesktopTab,
  saveCargoBoxResume,
  saveDockFitResume,
  saveLastDesktopTab,
} from '../workspaceResume';

beforeAll(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
    clear: () => {
      storage.clear();
    },
  });
});

afterEach(() => {
  window.localStorage.clear();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('workspaceResume 持久化与兜底', () => {
  it('保存并恢复顶层页面与工作台子页', () => {
    saveLastDesktopTab('cargo-box', 'compare');
    expect(loadLastDesktopTab()).toEqual({ activeTab: 'cargo-box', workbenchTab: 'compare' });

    saveLastDesktopTab('fill', 'pool');
    expect(loadLastDesktopTab()).toEqual({ activeTab: 'fill', workbenchTab: 'fill' });
  });

  it('非法或隐藏的旧页面 key（如 diff）自动回退 pool', () => {
    window.localStorage.setItem(
      'vpw.desktop.lastTab.v1',
      JSON.stringify({ activeTab: 'diff', workbenchTab: 'invalid' }),
    );
    expect(loadLastDesktopTab()).toEqual({ activeTab: 'pool', workbenchTab: 'pool' });

    window.localStorage.setItem('vpw.desktop.lastTab.v1', '{broken json');
    expect(loadLastDesktopTab()).toEqual({ activeTab: 'pool', workbenchTab: 'pool' });
  });

  it('保存并校验货箱设计会话状态', () => {
    saveCargoBoxResume({
      projectId: 'proj-a',
      schemeId: 'scheme-1',
      viewMode: 'summary',
      workspaceMode: 'design',
      previewMode: 'vehicle',
    });
    expect(loadCargoBoxResume()).toEqual({
      projectId: 'proj-a',
      schemeId: 'scheme-1',
      viewMode: 'summary',
      workspaceMode: 'design',
      previewMode: 'vehicle',
    });

    window.localStorage.setItem(
      'vpw.desktop.cargoBoxSession.v1',
      JSON.stringify({ projectId: 'p', viewMode: 'bogus', workspaceMode: 'bad' }),
    );
    expect(loadCargoBoxResume()).toEqual({ projectId: 'p' });
  });

  it('保存并校验月台适配会话状态', () => {
    saveDockFitResume({
      scenarioId: 'custom-1',
      viewMode: 'side',
      workMode: 'free_debug',
    });
    expect(loadDockFitResume()).toEqual({
      scenarioId: 'custom-1',
      viewMode: 'side',
      workMode: 'free_debug',
    });

    window.localStorage.setItem('vpw.desktop.dockFitSession.v1', 'not-json');
    expect(loadDockFitResume()).toEqual({});
  });
});
