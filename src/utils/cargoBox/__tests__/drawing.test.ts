import { expect, it } from 'vitest';
import { buildPanels } from '../panels';
import {
  buildCargoOrthoSvg,
  BUILTIN_CARGO_TEMPLATES,
  computeSectionSlice,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
} from '../index';

const sample = () => instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p', '测试<&>');

it('穿过中心的实心隔断不把两边拼成主通道', () => {
  const s = sample();
  const geo = resolveBoxGeometry(s.box);
  s.members = [
    {
      ...s.members[0],
      side: 'center',
      xBinding: 'full_length',
      depthMm: 80,
      zBottomMm: 0,
      heightMm: geo.inner.height,
      count: 1,
    },
  ];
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
  for (const value of [
    'X=1910',
    'Y=120',
    'Z=850',
    '右视',
    '左视',
    '前视',
    '后视',
    '13.895',
    '静态净口',
    '测试&lt;&amp;&gt;',
  ]) {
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
  const contains = (x: number, y: number, z: number) =>
    panels.find((p) => p.minX < x && x < p.maxX && p.minY < y && y < p.maxY && p.minZ < z && z < p.maxZ);
  expect(contains(600, 2120, 1000)).toBeUndefined();
  expect(contains(600, 1880, 1920)).toBeUndefined();
  expect(contains(1750, 2120, 1000)?.face).toBe('right');
  expect(contains(160, 2120, 1000)?.frame).toBe(true);
  expect(contains(600, 1200, 1920)?.face).toBe('roof');
});

it('图内净口尺寸随剖切位置变化，三向均可解析为独立矢量图', () => {
  const s = sample();
  const draw = (axis: 'x' | 'y' | 'z', positionMm: number) => {
    const svg = buildCargoOrthoSvg(s, `section_${axis}`, { preset: 'detailed', slice: { axis, positionMm } });
    expect(svg).not.toMatch(/NaN|Infinity/);
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelectorAll('pattern')).toHaveLength(2);
    return Array.from(doc.querySelectorAll('text'), (t) => t.textContent);
  };
  expect(draw('x', 600)).toContain('S1  1795');
  expect(draw('x', 1750)).not.toContain('S1  1795');
  expect(draw('y', 1050)).toContain('R1  1790');
  expect(draw('z', 850)).toEqual(expect.arrayContaining(['S1  1430', 'S2  1430', 'R1  1920']));
});

it('飞翼关闭时有效高度为零，半开取门扇下沿，全开受静态净口限制', async () => {
  const { evaluateOpeningMetrics } = await import('../doorKinematics');
  const s = sample(),
    geo = resolveBoxGeometry(s.box);
  const wing = s.doors.find((d) => d.doorType === 'gullwing')!;
  const heights = [0, 0.4, 1].map((openRatio) => {
    wing.leaves[0].openRatio = openRatio;
    return evaluateOpeningMetrics(wing, geo).effectiveClearHeightMm;
  });
  expect(heights[0]).toBe(0);
  expect(heights[1]).toBeGreaterThan(0);
  expect(heights[1]).toBeLessThan(heights[2]);
  expect(heights[2]).toBe(1795);
});

it('汇总保留单图尺寸链，纯净隐藏统计，基础保留净口和净距', () => {
  const s = sample();
  const slice = { axis: 'z' as const, positionMm: 850 };
  const draw = (preset: 'basic' | 'clean' | 'detailed') => buildCargoOrthoSvg(s, 'summary', { slice, preset });
  expect(draw('clean')).toContain('A–A');
  expect(draw('clean')).not.toMatch(/mm|净口|净面积|净宽/);
  expect(draw('basic')).toContain('S1  1430');
  expect(draw('basic')).not.toContain('净面积');
  const detail = draw('detailed');
  expect(detail).toContain('有效净口');
  for (const axis of ['x', 'y', 'z'] as const) {
    const svg = buildCargoOrthoSvg(s, `section_${axis}`, { slice, preset: 'detailed' });
    const parse = (xml: string) => new DOMParser().parseFromString(xml, 'image/svg+xml');
    const doc = parse(svg);
    expect(parse(detail).querySelector('parsererror')).toBeNull();
    for (const t of doc.querySelectorAll('text'))
      if (t.getAttribute('fill') && t.textContent?.includes(' → ') && !t.textContent.includes('mm'))
        expect(detail).toContain(t.textContent);
  }
});

it('水平切片随高度退出管货槽，两种风格尺寸相同', () => {
  const s = sample();
  for (const style of ['realistic', 'drawing'] as const) {
    const draw = (positionMm: number) =>
      buildCargoOrthoSvg(s, 'section_z', { slice: { axis: 'z', positionMm }, style });
    expect(draw(850)).toContain('净宽 1900');
    expect(draw(950)).toContain('净宽 2100');
    expect(draw(850)).toContain('右侧结构洞口');
  }
});

it('分仓不标仓外尾门，非对称板厚和不同安装高度各自标注', () => {
  const s = sample();
  s.box.thickness.left = 42;
  s.box.thickness.right = 65;
  s.members.push({ ...s.members[0], id: 'upper', label: '上槽', side: 'right', zBottomMm: 1200 });
  const cut = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed' });
  expect(cut).toContain('左 42   右 65');
  expect(cut).toContain('上槽');
  expect(cut).toContain('1200');
  s.box.compartments = [{ id: 'a', label: '前仓', xStartMm: 0, xEndMm: 1500 }];
  s.measurement.scopeId = 'a';
  const svg = buildCargoOrthoSvg(s, 'section_y', { preset: 'detailed' });
  expect(svg).not.toContain('R1   槛');
  expect(svg).toContain('前仓');
});

it('汇总只排一次全厢门洞，分列三张剖面的面积', () => {
  const svg = buildCargoOrthoSvg(sample(), 'summary', { preset: 'detailed' });
  expect(svg.match(/静态净口/g)).toHaveLength(1);
  expect(svg).toContain('实占');
  expect(svg).toContain('净面积');
});

it('十六个构件采用紧凑引线及编号明细，保留每个构件的安装位置', () => {
  const s = sample();
  Object.assign(s.members[0], { count: 8, verticalGapMm: 90, zBottomMm: 110 });
  const svg = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed' });
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelectorAll('[data-member-row]')).toHaveLength(16);
  expect(Number(doc.documentElement.getAttribute('height'))).toBeLessThan(1300);
  for (const side of ['左', '右']) for (let n = 1; n <= 8; n++) expect(svg).toContain('管货槽' + side + '#' + n);
});

it('横剖体现货台、门檐与中间差值（下沉与上凸两种情况）', () => {
  const s = sample();
  s.box.floorHeightMm = 870;
  const sideDoor = s.doors.find((d) => d.face === 'right')!;
  sideDoor.frame.bottomMm = 0;
  sideDoor.frame.sillHeightMm = -20;

  const dropSvg = buildCargoOrthoSvg(s, 'section_x', {
    preset: 'basic',
    slice: { axis: 'x', positionMm: 600 },
  });
  expect(dropSvg).not.toMatch(/NaN|Infinity|undefined/);
  expect(new DOMParser().parseFromString(dropSvg, 'image/svg+xml').querySelector('parsererror')).toBeNull();
  expect(dropSvg).toContain('货台 870');
  expect(dropSvg).toContain('门檐 850');
  expect(dropSvg).toContain('差值 -20');

  // 汇总图 A-A 横剖同样体现
  const summarySvg = buildCargoOrthoSvg(s, 'summary', {
    preset: 'detailed',
    slice: { axis: 'x', positionMm: 600 },
  });
  expect(summarySvg).toContain('货台 870');
  expect(summarySvg).toContain('门檐 850');
  expect(summarySvg).toContain('差值 -20');

  // 上凸门槛 +20
  sideDoor.frame.sillHeightMm = 20;
  const raiseSvg = buildCargoOrthoSvg(s, 'section_x', {
    preset: 'basic',
    slice: { axis: 'x', positionMm: 600 },
  });
  expect(raiseSvg).toContain('货台 870');
  expect(raiseSvg).toContain('门檐 +20');
  expect(raiseSvg).toContain('差值 +20');
});

it('标为待定的板厚与门沿在横剖用橙色虚线、斜纹与 ? 标记清晰区分', () => {
  const s = sample();
  const sideDoor = s.doors.find((d) => d.face === 'right')!;
  sideDoor.frame.bottomMm = 0;
  sideDoor.frame.sillHeightMm = -20;

  // 默认全已定时仍只有 2 个 pattern
  const cleanSvg = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed', slice: { axis: 'x', positionMm: 600 } });
  expect(new DOMParser().parseFromString(cleanSvg, 'image/svg+xml').querySelectorAll('pattern')).toHaveLength(2);
  expect(cleanSvg).not.toContain('url(#uncertain)');

  // 标记右侧板厚与门沿为待定
  s.paramCertainty = {
    'box.thickness.right': { status: 'uncertain', note: '待厢厂确认' },
    [`door:${sideDoor.id}.frame.sillHeightMm`]: { status: 'uncertain' },
  };
  const uncSvg = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed', slice: { axis: 'x', positionMm: 600 } });
  expect(uncSvg).not.toMatch(/NaN|Infinity|undefined/);
  const doc = new DOMParser().parseFromString(uncSvg, 'image/svg+xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  expect(doc.querySelectorAll('pattern')).toHaveLength(3);
  expect(uncSvg).toContain('url(#uncertain)');
  expect(uncSvg).toContain('橙色虚线 = 待定尺寸');
  expect(uncSvg).toContain('差值 -20?');

  // 标为锁死的尺寸用蓝实线 [锁] 标记，且仅锁死时不增加第 3 个 pattern
  s.paramCertainty = {
    'box.outer.width': { status: 'locked' },
    'box.floorHeightMm': { status: 'locked' },
  };
  const lockSvg = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed', slice: { axis: 'x', positionMm: 600 } });
  const lockDoc = new DOMParser().parseFromString(lockSvg, 'image/svg+xml');
  expect(lockDoc.querySelector('parsererror')).toBeNull();
  expect(lockDoc.querySelectorAll('pattern')).toHaveLength(2);
  expect(lockSvg).toContain('蓝实线 [锁] = 锁死');
  expect(lockSvg).toContain('[锁]');

  // 管货槽标为待定 / 锁死同样在横剖截面与引线标注上体现
  const rail = s.members[0];
  s.paramCertainty = {
    [`member:${rail.id}.depthMm`]: { status: 'uncertain' },
  };
  const railUncSvg = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed', slice: { axis: 'x', positionMm: 600 } });
  expect(railUncSvg).toContain('url(#uncertain)');
  expect(railUncSvg).toContain('?');
  s.paramCertainty = {
    [`member:${rail.id}.depthMm`]: { status: 'locked' },
  };
  const railLockSvg = buildCargoOrthoSvg(s, 'section_x', { preset: 'detailed', slice: { axis: 'x', positionMm: 600 } });
  expect(railLockSvg).toContain('[锁]');
  expect(new DOMParser().parseFromString(railLockSvg, 'image/svg+xml').querySelectorAll('pattern')).toHaveLength(2);
});
