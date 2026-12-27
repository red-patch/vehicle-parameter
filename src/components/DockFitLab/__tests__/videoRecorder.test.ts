import { afterEach, expect, it, vi } from 'vitest';
import { DockVideoRecorder } from '../videoRecorder';

const meta = {
  title: '月台', viewLabel: '侧视', phaseLabel: '开始', currentTimeSec: 0,
  totalDurationSec: 10, verdictLabel: '通过', verdictTone: 'pass', metricsText: '搭接',
} as const;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('等待侧视图解码，场景和信息栏合成后才采集视频流', () => {
  const events: string[] = [];
  const img = document.createElement('img');
  Object.defineProperties(img, { naturalWidth: { value: 800 }, naturalHeight: { value: 400 } });
  vi.stubGlobal('Image', class { constructor() { return img; } });
  vi.stubGlobal('MediaRecorder', class { start() { events.push('录制'); } });
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
  const ctx = new Proxy({
    measureText: () => ({ width: 10 }),
    fillText: (text: string) => events.push(text),
    drawImage: () => events.push('场景'),
  }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  const canvas = document.createElement('canvas');
  canvas.captureStream = () => { events.push('采集'); return new MediaStream(); };
  vi.stubGlobal('MediaStream', class {});
  vi.spyOn(document, 'createElement').mockReturnValue(canvas);
  const recorder = new DockVideoRecorder();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  recorder.start(svg, meta);
  expect(events).toEqual([]);
  img.dispatchEvent(new Event('load'));
  recorder.start(svg, meta);
  expect(events).toEqual(['场景', '月台', '侧视', '0.0s / 10.0s', '通过', '当前阶段：开始', '搭接', '采集', '录制']);
});
