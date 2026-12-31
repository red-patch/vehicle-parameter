import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  instantiateSchemeFromTemplate,
  type CargoScheme,
} from '../../../utils/cargoBox';

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children?: React.ReactNode }) => <div data-testid="r3f-canvas">{children}</div>,
  useFrame: () => {},
  useThree: () => ({ camera: { position: { x: 0, y: 0, z: 0, set: vi.fn() } } }),
}));

vi.mock('@react-three/drei', () => ({
  OrbitControls: () => null,
  PerspectiveCamera: () => null,
  View: Object.assign(
    ({ children, className }: { children?: React.ReactNode; className?: string }) => (
      <div data-testid="drei-view" className={className}>
        {children}
      </div>
    ),
    { Port: () => null },
  ),
}));

vi.mock('../Canvas/CargoScene3D', () => ({
  CargoSceneContent: ({ scheme }: { scheme: CargoScheme }) => (
    <div data-testid={`scene-${scheme.id}`} />
  ),
}));

import { CargoCompareView } from '../Canvas/CargoCompareView';

afterEach(() => {
  cleanup();
});

function makeSchemes(): [CargoScheme, CargoScheme] {
  const s1 = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p1', '方案A', 's-a');
  const s2 = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'p1', '方案B', 's-b');
  return [s1, s2];
}

describe('CargoCompareView 多维度对比工作台', () => {
  it('默认 3D 大图对比支持视角预设与门开度快捷档位，并实时展示门开度 HUD', () => {
    const schemes = makeSchemes();
    const onRatioChange = vi.fn();

    render(
      <CargoCompareView
        style="realistic"
        active
        schemes={schemes}
        selectedIds={['s-a', 's-b']}
        syncOpenRatio={0.5}
        onSelectedIdsChange={vi.fn()}
        onSyncOpenRatioChange={onRatioChange}
      />,
    );

    expect(screen.getAllByTestId('drei-view')).toHaveLength(2);
    expect(screen.getByText('右后等轴')).toBeTruthy();
    expect(screen.getByText('正俯视')).toBeTruthy();
    expect(screen.getByText('正右侧')).toBeTruthy();
    expect(screen.getByText('正尾部')).toBeTruthy();
    expect(screen.getAllByText(/右净口/).length).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: '100%' }));
    expect(onRatioChange).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByText('正俯视'));
    fireEvent.click(screen.getByRole('button', { name: /展开大图/ }));
    expect(screen.getByRole('button', { name: /显示指标表/ })).toBeTruthy();
  });

  it('点击「侧门宽」场景预设切换为上下叠排 + 正右侧 + 图内直显右连续净宽，并支持「高度结构」回到并排', () => {
    const schemes = makeSchemes();
    const onRatioChange = vi.fn();

    render(
      <CargoCompareView
        style="realistic"
        active
        schemes={schemes}
        selectedIds={['s-a', 's-b']}
        syncOpenRatio={0}
        onSelectedIdsChange={vi.fn()}
        onSyncOpenRatioChange={onRatioChange}
      />,
    );

    // 点击「侧门宽」：自动开到 100%、切换为叠排视口并展示图内直显参数与相对差值
    fireEvent.click(screen.getByRole('button', { name: '侧门宽' }));
    expect(onRatioChange).toHaveBeenCalledWith(1);
    const views = screen.getAllByTestId('drei-view');
    expect(views[0].className).toContain('is-stack');
    expect(screen.getAllByText('同比例尺叠排').length).toBe(2);
    expect(screen.getAllByText('右连续净宽').length).toBe(2);
    expect(screen.getAllByText('作业总占宽').length).toBe(2);

    // 点击「高度结构」：切到结构高度剖面并恢复左右并排
    fireEvent.click(screen.getByRole('button', { name: '高度结构' }));
    expect(screen.getAllByRole('img', { name: '货箱内部与门框结构剖面对比图' })).toHaveLength(2);
    expect(screen.getAllByText('空载车高').length).toBe(2);
    expect(screen.getAllByText('实际几何容积').length).toBe(2);
  });

  it('支持手动切换「上下叠排 / 左右并排」与图内直显参数开关', () => {
    const schemes = makeSchemes();
    render(
      <CargoCompareView
        style="drawing"
        active
        schemes={schemes}
        selectedIds={['s-a', 's-b']}
        syncOpenRatio={1}
        onSelectedIdsChange={vi.fn()}
        onSyncOpenRatioChange={vi.fn()}
      />,
    );

    // 手动切换到上下叠排
    fireEvent.click(screen.getByText('上下叠排'));
    expect(screen.getAllByTestId('drei-view')[0].className).toContain('is-stack');

    // 手动切换到左右并排
    fireEvent.click(screen.getByText('左右并排'));
    expect(screen.getAllByTestId('drei-view')[0].className).not.toContain('is-stack');

    // 开启「容积」图内直显，关闭「开门宽/高」
    fireEvent.click(screen.getByRole('button', { name: '容积' }));
    expect(screen.getAllByText('实际几何容积').length).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: '开门宽/高' }));
    expect(screen.queryByText('右连续净宽')).toBeNull();
  });

  it('支持切换「2D 剖面 / 投影」同比例尺左对齐/底对齐与「容积剖面」场景预设', () => {
    const schemes = makeSchemes();
    render(
      <CargoCompareView
        style="drawing"
        active
        schemes={schemes}
        selectedIds={['s-a', 's-b']}
        syncOpenRatio={1}
        onSelectedIdsChange={vi.fn()}
        onSyncOpenRatioChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '容积剖面' }));
    expect(screen.getByAltText('方案A section_x 对比图')).toBeTruthy();
    expect(screen.getByAltText('方案B section_x 对比图')).toBeTruthy();
    expect(screen.getAllByText('同比例尺左对齐').length).toBe(2);

    fireEvent.click(screen.getByText('左右并排'));
    fireEvent.click(screen.getByText('后视'));
    expect(screen.getByAltText('方案A rear 对比图')).toBeTruthy();
    expect(screen.getByAltText('方案B rear 对比图')).toBeTruthy();
    expect(screen.getAllByText('同比例尺底对齐').length).toBe(2);
  });
});
