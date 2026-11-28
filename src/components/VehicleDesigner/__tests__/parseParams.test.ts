import { describe, it, expect } from 'vitest';
import {
  parseTireSpec,
  parseTireDetails,
  validateImportLines,
  parseConfigText,
} from '../parseParams';

describe('parseTireSpec / parseTireDetails', () => {
  it('解析 215/75R16LT → 半径与胎宽', () => {
    expect(parseTireSpec('215/75R16LT')).toBe(364);
    expect(parseTireDetails('215/75R16LT')).toEqual({ radius: 364, width: 215 });
  });

  it('非法规格返回 null', () => {
    expect(parseTireSpec('invalid')).toBeNull();
    expect(parseTireDetails('')).toBeNull();
  });
});

describe('validateImportLines', () => {
  it('识别有效行（含 L4 新增键），标记无效行', () => {
    const { validLines, errorLines } = validateImportLines(
      '整车=4600*1500*2200\n轴距:2200\n电量=52\n载重=1200\n这不是参数\n',
    );
    expect(validLines.has(0)).toBe(true);
    expect(validLines.has(1)).toBe(true);
    expect(validLines.has(2)).toBe(true);
    expect(validLines.has(3)).toBe(true);
    expect(errorLines.has(4)).toBe(true);
  });
});

describe('parseConfigText', () => {
  it('整车尺寸 → chassisLength + overallHeight', () => {
    const { updates } = parseConfigText('整车=4600*1500*2200');
    expect(updates.chassisLength).toBe(4600);
    expect(updates.overallHeight).toBe(2200);
  });

  it('轮胎规格联动轮径与胎宽', () => {
    const { updates } = parseConfigText('轮胎=215/75R16LT');
    expect(updates.tireSpec).toBe('215/75R16LT');
    expect(updates.wheelRadius).toBe(364);
    expect(updates.tireWidth).toBe(215);
  });

  it('支持电量/载重/车速/智驾功耗解析', () => {
    const { updates } = parseConfigText('电量=60\n载重=1500\n车速=35\n智驾功耗=600');
    expect(updates.batteryKwh).toBe(60);
    expect(updates.payloadKg).toBe(1500);
    expect(updates.cruiseSpeedKmh).toBe(35);
    expect(updates.autonomousPowerW).toBe(600);
  });

  it('无有效内容返回空 updates', () => {
    const { updates } = parseConfigText('hello world');
    expect(Object.keys(updates).length).toBe(0);
  });
});
