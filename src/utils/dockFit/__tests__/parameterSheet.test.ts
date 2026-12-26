import { it, expect } from 'vitest';
import { formatSheet, parseSheet, debugSheet } from '../parameterSheet';
import { createScenarioAPreset, createScenarioBPreset } from '../presets';

for (const create of [createScenarioAPreset, createScenarioBPreset]) {
  it(create.name + ' 清单含测量基准，完整往返不修改数据', () => {
    const s = create();
    s.bay.photoNote = '现场 #1\n角度："测量"';
    const text = formatSheet(s);
    expect(text).toContain('主板水平时');
    expect(text).toContain('板舌宽度');
    expect(text).toContain('工作摆角');
    expect(parseSheet(s, text)).toEqual({ errors: [], changes: [], next: s });
  });
}
it('部分修改保留其他字段，换算长度和负角，区分实测与估算', () => {
  const s = createScenarioAPreset();
  const r = parseSheet(s, '月台高度：1.3米 [实测]\n主板退距 = 22 cm\n主板坡角 = −6.5°');
  expect(r.errors).toEqual([]);
  expect(r.changes).toHaveLength(3);
  expect(r.next.bay.dockHeightMm).toBe(1300);
  expect(r.next.fieldMeta['bay.dockHeightMm'].quality).toBe('measured');
  expect(r.next.deck.setbackMm).toBe(220);
  expect(r.next.deck.pitchDeg).toBe(-6.5);
  expect(r.next.vehicle).toEqual(s.vehicle);
  expect(s.bay.dockHeightMm).toBe(1100);
});
it('整单跨模式覆盖几何，保留当前场景身份', () => {
  const s = createScenarioAPreset(),
    b = createScenarioBPreset();
  const r = parseSheet(s, formatSheet(b));
  expect(r.errors).toEqual([]);
  expect(r.next.id).toBe(s.id);
  expect(r.next.scenarioType).toBe(b.scenarioType);
  expect(r.next.tailgate.ribs).toEqual(
    b.tailgate.ribs.map((rib, i) => ({ ...rib, id: r.next.tailgate.ribs[i].id })),
  );
  expect(r.next.lip.flipAngleDeg).toBe(b.lip.flipAngleDeg);
  expect(parseSheet(r.next, formatSheet(b)).changes).toEqual([]);
});
it.each([
  '月台高度=1200',
  '主板长度=1°',
  '主板宽度=-1',
  '主板宽度=',
  '主板最小坡角=15°',
  '主板退巨=200',
  '加强筋=1,2,3,5,4',
  '工作摆角=10°\n尾板升降量=20',
])('阻止整批错误 %s', (line) => {
  const s = createScenarioAPreset();
  const result = parseSheet(s, '月台高度=1200\n' + line);
  expect(result.errors.length).toBeGreaterThan(0);
  expect(result.next).toBe(s);
});
it('工作摆角使用同时修改的臂长，调试姿态可复制', () => {
  const s = createScenarioBPreset();
  const result = parseSheet(s, '工作摆角=30°\n举升臂长度=800');
  expect(result.next.tailgate.liftOffsetMm).toBeCloseTo(-80);
  const debug = debugSheet(s, {
    parkingDistanceMm: 1800,
    lateralOffsetMm: 5,
    yawDeg: 2,
    deckPitchDeg: -4,
    lipFlipAngleDeg: -90,
    tailgateLiftOffsetMm: -55,
    tailgatePitchDeg: 0,
  });
  expect(formatSheet(debug)).toContain('尾板升降量 = -55 mm');
  expect(s.tailgate.liftOffsetMm).toBe(-20);
});
