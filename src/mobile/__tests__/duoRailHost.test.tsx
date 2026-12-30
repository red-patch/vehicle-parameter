import type { ComponentType } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SpaceRail } from '../components/ModuleSwitcher';
import type { MobileLabHostProps } from '../labs/MobileLabHost';

let MobileLabHostComp: ComponentType<MobileLabHostProps>;

beforeAll(async () => {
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
  ({ default: MobileLabHostComp } = await import('../labs/MobileLabHost'));
});

afterEach(() => {
  cleanup();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('iPhone Duo 右侧垂直轨与宿主精简', () => {
  it('SpaceRail 在传入 labContext 时展示模块/导入/全屏及全局空间并触发回调', () => {
    const onOpenSwitcher = vi.fn();
    const onOpenImport = vi.fn();
    const onToggleFullscreen = vi.fn();
    const onSelect = vi.fn();
    const onSettings = vi.fn();

    render(
      <SpaceRail
        active="labs"
        onSelect={onSelect}
        onSettings={onSettings}
        labContext={{
          activeLabLabel: '月台适配',
          showImport: true,
          showFullscreen: true,
          isFullscreen: false,
          onOpenSwitcher,
          onOpenImport,
          onToggleFullscreen,
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /切换模块，当前 月台适配/ }));
    fireEvent.click(screen.getByRole('button', { name: '导入车型' }));
    fireEvent.click(screen.getByRole('button', { name: '全屏' }));
    fireEvent.click(screen.getByRole('button', { name: '查数' }));
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    expect(onOpenSwitcher).toHaveBeenCalledTimes(1);
    expect(onOpenImport).toHaveBeenCalledTimes(1);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('lookup');
    expect(onSettings).toHaveBeenCalledTimes(1);
  });

  it('MobileLabHost 在 hasRightRail=true 且 expanded 下标记 data-rail-hosted 且不渲染窄屏提示蓝条', () => {
    const { container } = render(
      <MobileLabHostComp
        activeLab="dock-fit"
        hostActive={true}
        tier="expanded"
        themePref="light"
        switcherTrigger={<button type="button">切换</button>}
        hasRightRail={true}
        resolvedAssets={[]}
        offlineSnapshots={{}}
        onSelectLab={vi.fn()}
        onSelectSpace={vi.fn()}
        onAuthRevoked={vi.fn()}
        onNotify={vi.fn()}
      />,
    );

    const host = container.querySelector('.m-lab-host');
    expect(host?.getAttribute('data-rail-hosted')).toBe('true');
    expect(screen.queryByText('展开内屏可查看完整画布')).toBeNull();
  });
});
