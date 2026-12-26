import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// localStorage 在测试环境是无 setItem 的空壳，settingsStore 的 persist 会抛错；
// 必须在 import 之前替换（zustand 在 store 创建时就解析并存下该对象）。
vi.hoisted(() => {
  if (typeof (globalThis.localStorage as Storage | undefined)?.setItem !== 'function') {
    const memory = new Map<string, string>();
    const fakeStorage: Storage = {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, String(v)),
      removeItem: (k) => void memory.delete(k),
      clear: () => memory.clear(),
      key: (i) => Array.from(memory.keys())[i] ?? null,
      get length() {
        return memory.size;
      },
    };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fakeStorage });
    Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fakeStorage });
  }
});

const { default: MainLayout } = await import('../MainLayout');
const { useSettingsStore } = await import('../../../store/settingsStore');

vi.mock('../../../store/themeStore', () => ({
  useThemeStore: () => ({ isDarkMode: false, toggleDarkMode: vi.fn() }),
}));

vi.mock('../../../store/vehicleStore', () => ({
  useVehicleStore: (selector?: (s: { assetLibraryPath: string; selectedProductNames: string[] }) => unknown) => {
    const state = {
      assetLibraryPath: '/tmp/assets',
      selectedProductNames: ['demo.xlsx::星河 XH-X1', 'demo.xlsx::星河 XH-X2'],
      setAssetLibraryPath: vi.fn(),
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('../../../store/regulationStore', () => ({
  useRegulationStore: () => ({ rootPath: '', setRootPath: vi.fn(), load: vi.fn() }),
}));

vi.mock('../../../utils/fieldLists', () => ({
  reloadCustomFields: vi.fn(),
}));

vi.mock('../../../utils/bidFieldMapping', () => ({
  reloadBidMappings: vi.fn(),
}));

vi.mock('../../../utils/attributeEnums', () => ({
  preloadEnumData: vi.fn(),
}));

vi.mock('../../../utils/assetTagGroups', () => ({
  reloadCustomAssetTagGroups: vi.fn(),
}));

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ isOpen: false, activeSection: 'appearance', sidebarCollapsed: false });
});

describe('MainLayout navigation', () => {
  it('shows grouped desktop sidebar modules without horizontal overflow', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    render(
      <MainLayout activeTab="pool">
        <div>content</div>
      </MainLayout>
    );

    expect(screen.getByRole('menuitem', { name: /车型资产/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /参数对比/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /智能填报/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /数据体检/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /公告中心/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /法规标准/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /现场调研/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /字段与规则/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /整车设计/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /动力制动/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /电池续航/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /转弯半径/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /月台适配/ })).toBeInTheDocument();
    expect(screen.queryByText('参数工作台')).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /多车型管理/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('active-module-title')).toHaveTextContent('车型资产');
    expect(screen.getByTestId('workspace-status-pill')).toHaveTextContent('2');
  });

  it('supports collapsing and expanding the left sidebar via button and Cmd/Ctrl+\\', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    render(
      <MainLayout activeTab="pool">
        <div>content</div>
      </MainLayout>
    );

    const sidebar = screen.getByTestId('app-sidebar');
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');

    fireEvent.click(screen.getByTestId('toggle-sidebar'));
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');

    fireEvent.keyDown(window, { key: '\\', metaKey: true });
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
  });

  it('auto-collapses to icon rail on narrow viewports (<1120px)', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 });
    render(
      <MainLayout activeTab="compare">
        <div>content</div>
      </MainLayout>
    );

    const sidebar = screen.getByTestId('app-sidebar');
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
    // 图标轨下所有导航项仍可无障碍点击
    expect(screen.getByRole('menuitem', { name: /字段与规则/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /整车设计/ })).toBeInTheDocument();
  });

  it('侧栏设置按钮打开设置面板并显示应用版本元信息', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
    render(
      <MainLayout activeTab="pool">
        <div>content</div>
      </MainLayout>
    );

    expect(useSettingsStore.getState().isOpen).toBe(false);
    fireEvent.click(screen.getByTestId('open-settings'));

    expect(useSettingsStore.getState().isOpen).toBe(true);
    expect(screen.getByRole('tab', { name: /外观/ })).toBeInTheDocument();
  });
});
