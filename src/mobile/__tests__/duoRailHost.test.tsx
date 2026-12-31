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

describe('iPhone Duo 右侧一体工程轨与宿主精简', () => {
  it('SpaceRail 在实验室模式下保持 5 键分区，并通过「工具」弹层直达全部上下文操作', () => {
    const onOpenSwitcher = vi.fn();
    const onOpenImport = vi.fn();
    const onToggleLayout = vi.fn();
    const onToggleResult = vi.fn();
    const onToggleFullscreen = vi.fn();
    const onOpenQuickSearch = vi.fn();
    const onSelect = vi.fn();
    const onSettings = vi.fn();

    render(
      <SpaceRail
        active="labs"
        phase="ready"
        hasNewBuild={true}
        onSelect={onSelect}
        onSettings={onSettings}
        onOpenQuickSearch={onOpenQuickSearch}
        labContext={{
          activeLabLabel: '整车设计',
          showImport: true,
          showFullscreen: true,
          isFullscreen: false,
          showLayoutToggle: true,
          layoutToggleLabel: '专注画布',
          layoutToggleActive: false,
          showResultToggle: true,
          resultToggleLabel: '看指标',
          resultToggleActive: false,
          onOpenSwitcher,
          onOpenImport,
          onToggleFullscreen,
          onToggleLayout,
          onToggleResult,
        }}
      />,
    );

    const railNav = screen.getByRole('navigation', { name: '工作空间' });
    expect(railNav.querySelectorAll('button')).toHaveLength(5);
    expect(railNav.querySelector('.m-rail-status-dot-update')).not.toBeNull();

    const openTools = () => fireEvent.click(screen.getByRole('button', { name: /实验室工具，当前 整车设计/ }));

    openTools();
    expect(screen.getByRole('menu', { name: '整车设计 工具' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: '切换实验室' }));
    expect(onOpenSwitcher).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();

    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: '导入车型' }));
    expect(onOpenImport).toHaveBeenCalledTimes(1);

    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: '专注画布' }));
    expect(onToggleLayout).toHaveBeenCalledTimes(1);

    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: '看指标' }));
    expect(onToggleResult).toHaveBeenCalledTimes(1);

    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: '全屏画布' }));
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);

    openTools();
    fireEvent.click(screen.getByRole('menuitem', { name: '全局快搜' }));
    expect(onOpenQuickSearch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '查数' }));
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    expect(onSelect).toHaveBeenCalledWith('lookup');
    expect(onSettings).toHaveBeenCalledTimes(1);
  });

  it('SpaceRail 在查数/调研模式下将「工具」位替换为「快搜」并保留连接状态点', () => {
    const onOpenQuickSearch = vi.fn();
    render(
      <SpaceRail
        active="lookup"
        phase="offline"
        onSelect={vi.fn()}
        onSettings={vi.fn()}
        onOpenQuickSearch={onOpenQuickSearch}
      />,
    );

    const railNav = screen.getByRole('navigation', { name: '工作空间' });
    expect(railNav.querySelectorAll('button')).toHaveLength(5);
    expect(railNav.querySelector('.m-switcher-dot-offline')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '全局快搜' }));
    expect(onOpenQuickSearch).toHaveBeenCalledTimes(1);
  });

  it('MobileLabHost 在 hasRightRail=true 且 expanded 下标记 data-rail-hosted 且支持受控布局切换', () => {
    const onChangeLayoutPref = vi.fn();
    const { container } = render(
      <MobileLabHostComp
        activeLab="designer"
        hostActive={true}
        tier="expanded"
        themePref="light"
        switcherTrigger={<button type="button">切换</button>}
        hasRightRail={true}
        layoutPref="split"
        onChangeLayoutPref={onChangeLayoutPref}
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
    const wrap = container.querySelector('[data-lab-layout]');
    expect(wrap?.getAttribute('data-lab-layout')).toBe('split');
  });
});
