import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CargoDrawing } from '../Canvas/CargoDrawing';

afterEach(cleanup);

it('放大时按实际图幅定位，忽略两侧留白，Escape 返回适应画布', () => {
  render(<CargoDrawing svg="<svg/>" summary background="transparent" />);
  const button = screen.getByRole('button');
  const img = screen.getByRole('img');
  Object.defineProperties(img, {
    naturalWidth: { value: 2000 },
    naturalHeight: { value: 1600 },
    getBoundingClientRect: { value: () => ({ left: 0, top: 0, width: 1200, height: 800 }) },
  });
  Object.defineProperties(button, {
    scrollWidth: { value: 2000 },
    scrollHeight: { value: 1600 },
    clientWidth: { value: 1200 },
    clientHeight: { value: 800 },
  });
  fireEvent.click(img, { clientX: 750, clientY: 550, detail: 1 });
  expect(button.scrollLeft).toBe(700);
  expect(button.scrollTop).toBe(700);
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
});
