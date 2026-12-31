import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  computeSectionSlice,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
} from '../../../utils/cargoBox';
import { CargoDrawingReadout } from '../Canvas/CargoDrawingReadout';

afterEach(cleanup);

describe('手机货箱图纸读数', () => {
  const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'proj', '样车');
  const boxGeo = resolveBoxGeometry(scheme.box);
  const slice = { axis: 'x' as const, positionMm: 1234, positions: { y: 680 } };
  const props = { scheme, boxGeo, slice };

  it('纯净隐藏读数，基础显示尺寸和通道，详细跟随剖切位置显示面积', () => {
    const section = (annotationPreset: 'clean' | 'basic' | 'detailed', positionMm = 1234) => (
      <CargoDrawingReadout {...props} view="section_x"
        scheme={{ ...scheme, annotationPreset }} slice={{ ...slice, positionMm }} />
    );
    const { rerender } = render(section('clean'));
    expect(screen.queryByLabelText('当前截面读数')).toBeNull();
    rerender(section('basic'));
    expect(screen.getByRole('heading').textContent).toBe('横剖 · X = 1234 mm');
    expect(screen.getByText('截面宽 × 高')).toBeTruthy();
    expect(screen.getByText('主通道净距')).toBeTruthy();
    expect(screen.queryByText('净剩面积')).toBeNull();
    rerender(section('detailed', 530));
    const sec = computeSectionSlice(scheme, boxGeo, 'x', 530);
    expect(screen.getByRole('heading').textContent).toBe('横剖 · X = 530 mm');
    expect(screen.getByText('净剩面积').nextElementSibling?.textContent).toBe(sec.netAreaM2.toFixed(3) + ' m²');
    expect(screen.getByText('构件占用').nextElementSibling?.textContent).toBe(sec.occupiedAreaM2.toFixed(3) + ' m²');
  });

  it('汇总索引保留各轴坐标，点击可直达对应剖面', () => {
    const onView = vi.fn();
    render(<CargoDrawingReadout {...props} scheme={{ ...scheme, annotationPreset: 'basic' }}
      view="summary" onView={onView} />);
    expect(screen.getByText('X = 1234 mm')).toBeTruthy();
    expect(screen.getByText('Y = 680 mm')).toBeTruthy();
    for (const label of ['横剖', '纵剖', '水平剖']) fireEvent.click(screen.getByText(label));
    expect(onView.mock.calls).toEqual([['section_x'], ['section_y'], ['section_z']]);
  });
});
