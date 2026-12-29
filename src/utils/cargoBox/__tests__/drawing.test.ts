import { expect, it } from 'vitest';
import { buildPanels } from '../panels';
import {
  buildCargoOrthoSvg, BUILTIN_CARGO_TEMPLATES, computeSectionSlice,
  instantiateSchemeFromTemplate, resolveBoxGeometry,
} from '../index';

const sample = () => instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p', '测试<&>');

it('穿过中心的实心隔断不把两边拼成主通道', () => {
  const s = sample();
  const geo = resolveBoxGeometry(s.box);
  s.members = [{ ...s.members[0], side: 'center', xBinding: 'full_length', depthMm: 80,
    zBottomMm: 0, heightMm: geo.inner.height, count: 1 }];
  const section = computeSectionSlice(s, geo, 'x', 500);
  expect(section.minSpanU).toBe(0);
  expect(section.minSpanV).toBe(0);
});

it('其他轴坐标不可串用，纯净、基础、详细逐级显示', () => {
  const s = sample();
  const draw = (preset: 'clean' | 'basic' | 'detailed') =>
    buildCargoOrthoSvg(s, 'section_y', { preset, slice: { axis: 'x', positionMm: 37 } });
  expect(draw('clean')).not.toContain('<text');
  expect(draw('basic')).not.toContain('Y=37');
  expect(draw('basic')).toContain('主通道');
  expect(draw('basic')).not.toContain('净面积');
  expect(draw('detailed')).toContain('净面积');
  expect(draw('detailed')).toContain('中心净空');
});

it('汇总图保留各轴位置，展示四向投影、门洞和去重容积，方案名按 XML 转义', () => {
  const s = sample();
  const svg = buildCargoOrthoSvg(s, 'summary', {
    slice: { axis: 'z', positionMm: 850, positions: { x: 1910, y: 120, z: 10 } },
  });
  for (const value of ['X=1910', 'Y=120', 'Z=850', '右视', '左视', '前视', '后视', '13.895', '静态净口', '测试&lt;&amp;&gt;']) {
    expect(svg).toContain(value);
  }
  expect(svg).not.toContain('测试<&>');
});

it('分仓剖切限定在仓内，水平剖中心净空量至左右管货槽', () => {
  const s = sample();
  s.box.compartments = [{ id: 'b', label: '后仓', xStartMm: 2000, xEndMm: 3500 }];
  s.measurement.scopeId = 'b';
  const sec = computeSectionSlice(s, resolveBoxGeometry(s.box), 'z', 850);
  expect(sec.uOrigin).toBe(2000);
  expect(sec.minSpanU).toBe(1500);
  expect(sec.centerClearance).toEqual({ left: 750, right: 750, top: 950, bottom: 950 });
  expect(buildCargoOrthoSvg(s, 'section_x', { preset: 'basic' })).toContain('X=2750');
});

it('横剖尺寸界线落在管货槽内侧和顶面，不落在外壁', () => {
  const s = sample();
  const sec = computeSectionSlice(s, resolveBoxGeometry(s.box), 'x', 1750);
  expect(sec.channelU).toEqual({ start: 100, end: 2000, at: 850 });
  expect(sec.channelV).toEqual({ start: 900, end: 1900, at: 50 });
  expect(sec.minSpanU).toBe(1900);
  expect(sec.minSpanV).toBe(1000);
});

it('飞翼门的净口和活动顶板不残留墙板，中柱和门框保留', () => {
  const s = sample();
  const panels = buildPanels(s, resolveBoxGeometry(s.box));
  const contains = (x: number, y: number, z: number) => panels.find(p =>
    p.minX < x && x < p.maxX && p.minY < y && y < p.maxY && p.minZ < z && z < p.maxZ);
  expect(contains(600, 2120, 1000)).toBeUndefined();
  expect(contains(600, 1880, 1920)).toBeUndefined();
  expect(contains(1750, 2120, 1000)?.face).toBe('right');
  expect(contains(160, 2120, 1000)?.frame).toBe(true);
  expect(contains(600, 1200, 1920)?.face).toBe('roof');
});

it('图内净口尺寸随剖切位置变化，三向均可解析为独立矢量图', () => {
  const s = sample();
  const draw = (axis: 'x'|'y'|'z', positionMm: number) => {
    const svg = buildCargoOrthoSvg(s, `section_${axis}`, { preset: 'detailed', slice: { axis, positionMm } });
    expect(svg).not.toMatch(/NaN|Infinity/);
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelectorAll('pattern')).toHaveLength(2);
    return Array.from(doc.querySelectorAll('text'), t => t.textContent);
  };
  expect(draw('x', 600)).toContain('S1  1795');
  expect(draw('x', 1750)).not.toContain('S1  1795');
  expect(draw('y', 1050)).toContain('R1  1790');
  expect(draw('z', 850)).toEqual(expect.arrayContaining(['S1  1430','S2  1430','R1  1920']));
});
