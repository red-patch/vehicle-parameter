import { describe, expect, it } from 'vitest';
import type { SheetData } from '../../types';
import {
  countEstimatedFields,
  extractTurningConfigFromAsset,
} from '../assetGeometryBridge';
import { calculateTurningGeometry } from '../turningGeometry';

const makeSheet = (fileName: string, rows: Array<{ name: string; value: string | number; productName?: string }>): SheetData => ({
  fileName,
  rawHeaders: ['参数名', '参数值'],
  data: rows.map((r, i) => ({
    id: `row-${i}`,
    group: '基础参数',
    name: r.name,
    value: r.value,
    productName: r.productName ?? '测试车型A',
  })),
});

describe('assetGeometryBridge - 只读资产几何抽离与缺失估算', () => {
  it('1. 完整轻卡资产：精确抽取前/后悬斜杠、前/后轮距、胎宽及最小转弯直径(÷2)', () => {
    const sheet = makeSheet('light_truck.json', [
      { name: '车型族群', value: '轻卡' },
      { name: '外廓尺寸(长×宽×高)', value: '5995×2150×2950' },
      { name: '轴距(mm)', value: 3360 },
      { name: '前悬/后悬(mm)', value: '1080/1555' },
      { name: '轮距(前/后)', value: '1700/1680' },
      { name: '轮胎规格', value: '215/75R16LT' },
      { name: '最小转弯直径(m)', value: 14.0 },
    ]);

    const extracted = extractTurningConfigFromAsset(sheet);
    expect(extracted.missingRequired).toEqual([]);
    expect(extracted.input.presetId).toBe('light_truck');
    expect(extracted.input.wheelbaseM).toBeCloseTo(3.36, 3);
    expect(extracted.input.frontOverhangM).toBeCloseTo(1.08, 3);
    expect(extracted.input.rearOverhangM).toBeCloseTo(1.555, 3);
    expect(extracted.input.frontTrackM).toBeCloseTo(1.7, 3);
    expect(extracted.input.rearTrackM).toBeCloseTo(1.68, 3);
    expect(extracted.input.tireWidthM).toBeCloseTo(0.215, 3);
    expect(extracted.nominalTurningRadiusM).toBeCloseTo(7.0, 3);
    expect(extracted.fieldSources.frontSteerDeg).toBe('derived');
    expect(countEstimatedFields(extracted.fieldSources)).toBe(0);

    // 验证反推转角回代误差 <= 0.02m
    const res = calculateTurningGeometry(extracted.input);
    expect(Math.abs((res.wheelOuterRadiusM ?? 0) - 7.0)).toBeLessThan(0.02);
  });

  it('2. 缺单悬（仅有前悬）：精确反算后悬并标记 derived', () => {
    const sheet = makeSheet('van_single_oh.json', [
      { name: '车型族群', value: '大面' },
      { name: '整车长度(mm)', value: 5490 },
      { name: '整车宽度(mm)', value: 1980 },
      { name: '轴距(mm)', value: 3450 },
      { name: '前悬(mm)', value: 920 },
    ]);

    const extracted = extractTurningConfigFromAsset(sheet);
    expect(extracted.missingRequired).toEqual([]);
    expect(extracted.input.frontOverhangM).toBeCloseTo(0.92, 3);
    expect(extracted.input.rearOverhangM).toBeCloseTo(5.49 - 3.45 - 0.92, 3);
    expect(extracted.fieldSources.frontOverhangM).toBe('asset');
    expect(extracted.fieldSources.rearOverhangM).toBe('derived');
    // 轮距按 1.98 * 0.84 估算
    expect(extracted.input.frontTrackM).toBeCloseTo(1.98 * 0.84, 2);
    expect(extracted.fieldSources.frontTrackM).toBe('estimated');
    expect(extracted.fieldSources.frontSteerDeg).toBe('estimated');
  });

  it('3. 双悬均缺失：按族群比例分配并标记 estimated，不崩溃', () => {
    const sheet = makeSheet('unmanned_minimal.json', [
      { name: '车型族群', value: '无人车' },
      { name: '整车长', value: 3600 },
      { name: '整车宽', value: 1450 },
      { name: '轴距', value: 2300 },
    ]);

    const extracted = extractTurningConfigFromAsset(sheet);
    expect(extracted.missingRequired).toEqual([]);
    expect(extracted.input.presetId).toBe('unmanned_campus');
    // 无人车前后悬比例 0.5 / 0.5 -> (3.6 - 2.3) / 2 = 0.65m
    expect(extracted.input.frontOverhangM).toBeCloseTo(0.65, 3);
    expect(extracted.input.rearOverhangM).toBeCloseTo(0.65, 3);
    expect(extracted.fieldSources.frontOverhangM).toBe('estimated');
    expect(extracted.fieldSources.rearOverhangM).toBe('estimated');
  });

  it('4. 缺失必填字段（轴距）：返回 missingRequired 且不崩溃、不污染源数据', () => {
    const sheet = makeSheet('broken_asset.json', [
      { name: '整车长', value: 4800 },
      { name: '整车宽', value: 1800 },
    ]);
    const snapshotBefore = JSON.stringify(sheet);
    const extracted = extractTurningConfigFromAsset(sheet);
    expect(extracted.missingRequired).toContain('轴距');
    expect(JSON.stringify(sheet)).toBe(snapshotBefore);
  });

  it('5. 标称半径口径切换（wheel_outer vs body_outer）应得到不同反推转角', () => {
    const sheet = makeSheet('caliber_test.json', [
      { name: '车型族群', value: '中面' },
      { name: '外廓尺寸', value: '4900×1720×1990' },
      { name: '轴距', value: 3050 },
      { name: '最小转弯半径', value: 6.2 },
    ]);
    const asWheel = extractTurningConfigFromAsset(sheet, { nominalRadiusType: 'wheel_outer' });
    const asBody = extractTurningConfigFromAsset(sheet, { nominalRadiusType: 'body_outer' });
    // 同一个标称 6.2m，若是车身外廓口径，需要更大的转角才能把外前角压到 6.2m
    expect(asBody.input.frontSteerDeg).toBeGreaterThan(asWheel.input.frontSteerDeg);
  });
});
