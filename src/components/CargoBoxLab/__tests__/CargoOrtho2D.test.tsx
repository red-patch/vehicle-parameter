import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
} from '../../../utils/cargoBox';
import { CargoOrtho2D } from '../Canvas/CargoOrtho2D';

afterEach(() => {
  cleanup();
});

describe('CargoOrtho2D 汇总图纸缩放交互', () => {
  it('单击立体总览区域时切换放大与适应画布，不误跳转到 3D', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    const boxGeo = resolveBoxGeometry(scheme.box);
    const onView = vi.fn();

    render(
      <CargoOrtho2D
        style="realistic"
        overview=""
        onView={onView}
        scheme={scheme}
        boxGeo={boxGeo}
        viewMode="summary"
        slice={{ axis: 'x', positionMm: boxGeo.inner.length / 2 }}
        previewMode="box"
        chassisResult={null}
        selected={null}
        highlightedMeasureKey={null}
        onSelect={vi.fn()}
        onBeginDrag={vi.fn()}
        onCommitDrag={vi.fn()}
        onMoveDoor={vi.fn()}
      />,
    );

    const img = screen.getByRole('img', { name: '货箱汇总图纸' });
    Object.defineProperty(img, 'naturalWidth', { value: 2520, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 2006, configurable: true });
    vi.spyOn(img, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 1260,
      height: 1003,
      right: 1260,
      bottom: 1003,
      toJSON: () => ({}),
    });

    const button = screen.getByRole('button');
    fireEvent.click(button, { clientX: 300, clientY: 250 });

    expect(onView).not.toHaveBeenCalled();
    expect(button.classList.contains('is-zoomed')).toBe(true);
    expect(button.getAttribute('title')).toBe('适应画布');

    fireEvent.click(button, { clientX: 300, clientY: 250 });

    expect(onView).not.toHaveBeenCalled();
    expect(button.classList.contains('is-zoomed')).toBe(false);
    expect(button.getAttribute('title')).toBe('放大查看');
  });
});
