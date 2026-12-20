import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  DEFAULT_LV_ACCESSORY_DEVICES,
  MAX_LV_ACCESSORY_DEVICES,
  parseLvAccessoryWorkbook,
  parsePowerWatts,
  sumLvDevicesContinuousWatts,
} from '../engine/accessoryParser';

function buildFixtureWorkbookBuffer(): ArrayBuffer {
  const wb = XLSX.utils.book_new();

  // 干扰表 Sheet1（不含目标表头，验证动态定位 Sheet2）
  const dummySheet = XLSX.utils.aoa_to_sheet([
    ['说明', '内容'],
    ['版本', 'v1.0'],
  ]);
  XLSX.utils.book_append_sheet(wb, dummySheet, '说明页');

  // 复刻《低压用电功耗.xlsx》Sheet2 的全部脏格式边界
  const rows: unknown[][] = [
    [
      '设备',
      '小类',
      '开启工作档位',
      '工作类型',
      '最大功率\n(w)',
      '额定功耗（w）',
      '连续运行功耗（w）',
    ],
    ['ADC', '10个摄像头、2个雷达', '常电', '连续使用', '385W', 190, 170],
    ['EPS电机', null, '常电', '随机使用', '106A', 360, 36],
    ['EPS控制器', null, 'IGON', '连续使用', null, 3.484, 0.169],
    ['灯具', '近光灯*2', 'IGON', '随机使用', null, 26.6, 26.6],
    [null, '远光灯*2', 'IGON', '随机使用', null, 50.4, null], // G列空白按 0 W 并告警
    [null, '制动灯*2', 'IGON', '随机使用', null, 5.6, 0.28],
    ['电源模块', '1kW测试项', '常电', '连续使用', '1.2kW', '0.5kW', '0.2kW'],
    ['总计', null, null, null, null, 1136.084, 433.049],
    ['表尾备注行', '不应被解析', null, null, null, 999, 999],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet2');

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return out;
}

describe('accessoryParser — 默认 34 项底表与 Excel 纯函数解析契约', () => {
  it('默认 34 项低压设备底表逐项加总严格等于 781.821 W（与原表 G36 一致）', () => {
    expect(DEFAULT_LV_ACCESSORY_DEVICES.length).toBe(34);
    const total = sumLvDevicesContinuousWatts(DEFAULT_LV_ACCESSORY_DEVICES);
    expect(total).toBeCloseTo(781.821, 6);
  });

  it('parsePowerWatts 正确剥离 W/kW 单位并拒绝 A/mA 电流值', () => {
    expect(parsePowerWatts('385W')).toBe(385);
    expect(parsePowerWatts('5.5w')).toBe(5.5);
    expect(parsePowerWatts('1.2 kW')).toBe(1200);
    expect(parsePowerWatts('106A')).toBeNull();
    expect(parsePowerWatts('200mA')).toBeNull();
    expect(parsePowerWatts(null)).toBeNull();
  });

  it('兼容动态定位 Sheet2、全半角换行表头、G列压过D列、灯具跨行继承、G空按0W与总计行 break', () => {
    const buffer = buildFixtureWorkbookBuffer();
    const res = parseLvAccessoryWorkbook(buffer);

    expect(res.valid).toBe(true);
    expect(res.sheetName).toBe('Sheet2');
    // 7 条有效设备，总计行后第 10 行备注被 break 忽略
    expect(res.devices.length).toBe(7);

    // EPS控制器：虽标“连续使用”，仍以 G=0.169 W 为准（不误算为 3.484 W）
    const epsCtrl = res.devices.find((d) => d.name === 'EPS控制器');
    expect(epsCtrl).toBeDefined();
    expect(epsCtrl!.ratedWatts).toBeCloseTo(3.484, 6);
    expect(epsCtrl!.ratedWatts * epsCtrl!.dutyCycle).toBeCloseTo(0.169, 6);

    // 灯具跨行继承 & 远光灯*2 空白按 0 W 并输出告警
    const highBeam = res.devices.find((d) => d.subCategory === '远光灯*2');
    expect(highBeam).toBeDefined();
    expect(highBeam!.name).toBe('灯具');
    expect(highBeam!.dutyCycle).toBe(0);
    expect(res.warnings.some((w) => w.includes('远光灯*2'))).toBe(true);

    // kW 换算：0.2kW => 200W
    const kwItem = res.devices.find((d) => d.name === '电源模块');
    expect(kwItem).toBeDefined();
    expect(kwItem!.ratedWatts).toBeCloseTo(500, 6);
    expect(kwItem!.ratedWatts * kwItem!.dutyCycle).toBeCloseTo(200, 6);

    // 7 项总连续功耗 = 170 + 36 + 0.169 + 26.6 + 0 + 0.28 + 200 = 433.049 W
    expect(res.totalContinuousWatts).toBeCloseTo(433.049, 6);
  });

  it('超过 200 条上限时安全截断并输出 warning', () => {
    const wb = XLSX.utils.book_new();
    const rows: unknown[][] = [['设备', '额定功耗(W)', '连续运行功耗(W)']];
    for (let i = 1; i <= 215; i++) {
      rows.push([`设备${i}`, 10, 5]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Data');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const res = parseLvAccessoryWorkbook(buf);
    expect(res.valid).toBe(true);
    expect(res.devices.length).toBe(MAX_LV_ACCESSORY_DEVICES);
    expect(res.warnings.some((w) => w.includes('200'))).toBe(true);
  });

  it('断言 6：实测解析项目根目录《低压用电功耗.xlsx》，34 项设备加总严格等于 781.821 W', () => {
    const excelPath = path.resolve(process.cwd(), '低压用电功耗.xlsx');
    if (!fs.existsSync(excelPath)) {
      return;
    }
    const raw = fs.readFileSync(excelPath);
    const arrayBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const res = parseLvAccessoryWorkbook(arrayBuffer);

    expect(res.valid).toBe(true);
    expect(res.sheetName).toBe('Sheet2');
    expect(res.devices.length).toBe(34);
    expect(res.totalContinuousWatts).toBeCloseTo(781.821, 6);
    expect(res.totalRatedWatts).toBeCloseTo(2458.492, 3);
    expect(res.warnings.some((w) => w.includes('远光灯*2'))).toBe(true);
  });
});
