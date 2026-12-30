import { describe, expect, it } from 'vitest';
import {
  adaptDoorsToBoxResize,
  BUILTIN_CARGO_TEMPLATES,
  clampDoorToFace,
  convertDoorAnchor,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
  resolveOpeningUvBounds,
  validateScheme,
} from '../index';

const makeSchemeWithInner = (length: number, width: number, height: number, tplIdx = 0) => {
  const s = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[tplIdx], 'proj-1', '测试');
  s.box.driveMode = 'inner';
  s.box.innerInput = { length, width, height };
  return s;
};

describe('doorBoxLinkage 箱体尺寸与门洞联动', () => {
  it('尾门 R1（满宽满高）随箱宽和箱高双向缩放并保边距，零越界报错', () => {
    const scheme = makeSchemeWithInner(3500, 2100, 1900);
    const oldGeo = resolveBoxGeometry(scheme.box);

    // 缩宽 2100 -> 1800
    const narrowBox = { ...scheme.box, innerInput: { ...scheme.box.innerInput, width: 1800 } };
    const narrowGeo = resolveBoxGeometry(narrowBox);
    const narrowDoors = adaptDoorsToBoxResize(scheme.doors, oldGeo, narrowGeo);
    const rNarrow = narrowDoors.find((d) => d.code === 'R1')!;
    expect(rNarrow.structWidthMm).toBe(1700);
    expect(rNarrow.hOffsetMm).toBe(50);

    // 拉宽 1800 -> 2200
    const wideBox = { ...narrowBox, innerInput: { ...narrowBox.innerInput, width: 2200 } };
    const wideGeo = resolveBoxGeometry(wideBox);
    const wideDoors = adaptDoorsToBoxResize(narrowDoors, narrowGeo, wideGeo);
    const rWide = wideDoors.find((d) => d.code === 'R1')!;
    expect(rWide.structWidthMm).toBe(2100);
    expect(rWide.hOffsetMm).toBe(50);

    // 降高 1900 -> 1600
    const lowBox = { ...wideBox, innerInput: { ...wideBox.innerInput, height: 1600 } };
    const lowGeo = resolveBoxGeometry(lowBox);
    const lowDoors = adaptDoorsToBoxResize(wideDoors, wideGeo, lowGeo);
    const rLow = lowDoors.find((d) => d.code === 'R1')!;
    expect(rLow.structHeightMm).toBe(1550);
    expect(rLow.vOffsetMm).toBe(0);

    const errors = validateScheme({ ...scheme, box: lowBox, doors: lowDoors }, lowGeo).filter(
      (i) => i.severity === 'error',
    );
    expect(errors).toEqual([]);
  });

  it('右侧双小飞翼 S1 + S2（同面满排多门）随内长等比联动且不重叠不越界', () => {
    const scheme = makeSchemeWithInner(3500, 2100, 1900);
    const oldGeo = resolveBoxGeometry(scheme.box);

    const longGeo = resolveBoxGeometry({
      ...scheme.box,
      innerInput: { ...scheme.box.innerInput, length: 4200 },
    });
    const longDoors = adaptDoorsToBoxResize(scheme.doors, oldGeo, longGeo);
    const s1Long = longDoors.find((d) => d.code === 'S1')!;
    const s2Long = longDoors.find((d) => d.code === 'S2')!;
    expect(s1Long.structWidthMm).toBe(1800);
    expect(s1Long.hOffsetMm).toBe(180);
    expect(s2Long.structWidthMm).toBe(1800);
    expect(s2Long.hOffsetMm).toBe(2220);

    const shortGeo = resolveBoxGeometry({
      ...scheme.box,
      innerInput: { ...scheme.box.innerInput, length: 2800 },
    });
    const shortDoors = adaptDoorsToBoxResize(longDoors, longGeo, shortGeo);
    const s1Short = shortDoors.find((d) => d.code === 'S1')!;
    const s2Short = shortDoors.find((d) => d.code === 'S2')!;
    expect(s1Short.structWidthMm).toBe(1200);
    expect(s1Short.hOffsetMm).toBe(120);
    expect(s2Short.structWidthMm).toBe(1200);
    expect(s2Short.hOffsetMm).toBe(1480);
  });

  it('局部单侧门拉长保持尺寸与基准，缩到放不下时自动收进面内', () => {
    const scheme = makeSchemeWithInner(3500, 2100, 1900);
    const onlyS1 = [scheme.doors.find((d) => d.code === 'S1')!];
    const oldGeo = resolveBoxGeometry(scheme.box);

    const longerGeo = resolveBoxGeometry({
      ...scheme.box,
      innerInput: { ...scheme.box.innerInput, length: 4500 },
    });
    const [kept] = adaptDoorsToBoxResize(onlyS1, oldGeo, longerGeo);
    expect(kept.structWidthMm).toBe(1500);
    expect(kept.hOffsetMm).toBe(150);

    const tinyGeo = resolveBoxGeometry({
      ...scheme.box,
      innerInput: { ...scheme.box.innerInput, length: 1200 },
    });
    const [clamped] = adaptDoorsToBoxResize(onlyS1, oldGeo, tinyGeo);
    const uv = resolveOpeningUvBounds(clamped, tinyGeo);
    expect(uv.uMin).toBeGreaterThanOrEqual(0);
    expect(uv.uMax).toBeLessThanOrEqual(1200);
    expect(clamped.structWidthMm).toBe(1200);
  });

  it('上掀 + 下翻叠门（tpl-wing-and-drop）：改箱长不水平缩放，改箱高竖向联动', () => {
    const tplIdx = BUILTIN_CARGO_TEMPLATES.findIndex((t) => t.id === 'tpl-wing-and-drop');
    expect(tplIdx).toBeGreaterThanOrEqual(0);
    const scheme = makeSchemeWithInner(3500, 2100, 1900, tplIdx);
    const oldGeo = resolveBoxGeometry(scheme.box);

    const longerGeo = resolveBoxGeometry({
      ...scheme.box,
      innerInput: { ...scheme.box.innerInput, length: 4500 },
    });
    const afterLen = adaptDoorsToBoxResize(scheme.doors, oldGeo, longerGeo);
    expect(afterLen.find((d) => d.code === 'S1')!.structWidthMm).toBe(2200);
    expect(afterLen.find((d) => d.code === 'S2')!.structWidthMm).toBe(2200);

    const tallerGeo = resolveBoxGeometry({
      ...scheme.box,
      innerInput: { ...scheme.box.innerInput, height: 2280 },
    });
    const afterH = adaptDoorsToBoxResize(scheme.doors, oldGeo, tallerGeo);
    expect(afterH.find((d) => d.code === 'S1')!.structHeightMm).toBeGreaterThan(950);
    expect(afterH.find((d) => d.code === 'S2')!.structHeightMm).toBeGreaterThan(750);
  });

  it('convertDoorAnchor 切换定位基准时物理边界保持一致', () => {
    const scheme = makeSchemeWithInner(3500, 2100, 1900);
    const geo = resolveBoxGeometry(scheme.box);
    const s1 = scheme.doors.find((d) => d.code === 'S1')!;
    const originUv = resolveOpeningUvBounds(s1, geo);

    const byRear = convertDoorAnchor(s1, geo, 'rear', undefined);
    expect(resolveOpeningUvBounds(byRear, geo)).toEqual(originUv);
    expect(byRear.hOffsetMm).toBe(1850);

    const byRoof = convertDoorAnchor(byRear, geo, undefined, 'roof');
    expect(resolveOpeningUvBounds(byRoof, geo)).toEqual(originUv);
    expect(byRoof.vOffsetMm).toBe(50);

    const byCenter = convertDoorAnchor(byRoof, geo, 'center', 'center');
    expect(resolveOpeningUvBounds(byCenter, geo)).toEqual(originUv);
  });

  it('clampDoorToFace 将越界门洞收进所属面内', () => {
    const scheme = makeSchemeWithInner(3500, 1800, 1900);
    const geo = resolveBoxGeometry(scheme.box);
    const r1 = { ...scheme.doors.find((d) => d.code === 'R1')!, hOffsetMm: 50, structWidthMm: 2000 };
    const clamped = clampDoorToFace(r1, geo);
    expect(clamped.hOffsetMm).toBe(0);
    expect(clamped.structWidthMm).toBe(1800);
  });
});
