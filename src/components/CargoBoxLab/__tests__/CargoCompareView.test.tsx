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

  it('支持切换「2D 剖面 / 投影」与「结构高度剖面」多维度并排对比', () => {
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

    fireEvent.click(screen.getByText('2D 剖面 / 投影'));
    expect(screen.getByAltText('方案A section_x 对比图')).toBeTruthy();
    expect(screen.getByAltText('方案B section_x 对比图')).toBeTruthy();

    fireEvent.click(screen.getByText('后视'));
    expect(screen.getByAltText('方案A rear 对比图')).toBeTruthy();
    expect(screen.getByAltText('方案B rear 对比图')).toBeTruthy();

    fireEvent.click(screen.getByText('结构高度剖面'));
    expect(screen.getAllByRole('img', { name: '货箱内部与门框结构剖面对比图' })).toHaveLength(2);
  });
});
