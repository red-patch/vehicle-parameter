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

describe('CargoCompareView 多维度对齐展板与自由拖拽对比', () => {
  it('默认打开「对齐展板」同比例尺上下叠排，带一键复制对比图与图内尺寸开关', () => {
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

    expect(screen.getByAltText('同比例尺对齐展板对比图')).toBeTruthy();
    expect(screen.getByRole('button', { name: /复制对比图/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: '门宽' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '侧门宽' }));
    expect(onRatioChange).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: /纯图截图/ }));
    expect(screen.getByRole('button', { name: /显示指标表/ })).toBeTruthy();
  });

  it('支持切换「自由拖拽」模式、快捷排版与叠影透明度', () => {
    const schemes = makeSchemes();

    render(
      <CargoCompareView
        style="realistic"
        active
        schemes={schemes}
        selectedIds={['s-a', 's-b']}
        syncOpenRatio={1}
        onSelectedIdsChange={vi.fn()}
        onSyncOpenRatioChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('自由拖拽'));
    expect(screen.getByLabelText('自由拖拽叠影对比画布')).toBeTruthy();
    expect(screen.getByRole('button', { name: '上下比门宽' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '重叠叠影' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重叠叠影' }));
    expect(screen.getByText('55%')).toBeTruthy();
  });

  it('支持切换「3D 联动」干净视口与「结构高度」剖面对比', () => {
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

    fireEvent.click(screen.getByText('3D 联动'));
    expect(screen.getAllByTestId('drei-view')).toHaveLength(2);
    expect(screen.getByText('正右侧')).toBeTruthy();
    expect(screen.getAllByText(/右净口/).length).toBe(2);
    expect(screen.queryByLabelText('图内对比参数')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '100%' }));
    expect(onRatioChange).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByText('结构高度'));
    expect(screen.getAllByRole('img', { name: '货箱内部与门框结构剖面对比图' })).toHaveLength(2);
  });
});
