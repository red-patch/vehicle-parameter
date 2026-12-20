import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as XLSX from 'xlsx';
import { mergeTargetPriceLookup, parseBomExcelWorkbook } from '../engine/bomExcelImporter';
import { computeRoundCostBridge, DEFAULT_BRIDGE_CONFIG } from '../engine/bomEngine';

describe('bomExcelImporter Excel 导入与真实 P01 样表集成测试', () => {
  it('能正确解析纵向合并单元格打包组、公式空缓存回退与尾部空行跳过', () => {
    const wb = XLSX.utils.book_new();
    const aoa: unknown[][] = [
      ['P01 测试车型 BOM 清单', null, null, null, null, null, null],
      ['子系统', '零件名称', '型号规格', '属性', '用量', '含税单价', '含税总价'],
      ['线控底盘', '线控底盘总成', '1.2t', '自制', 1, 22600, 22600],
      ['感知硬件', '待核价雷达', '128线', '外购', 2, null, null],
      ['车身覆盖件', '主货箱', '铝蜂窝', '开模', 1, null, 11300],
      ['车身覆盖件', '前保险杠', 'ABS', '开模', 1, null, null],
      ['车身覆盖件', '传感器顶盖', 'SMC', '开模', 1, null, null],
      [null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // 模拟标题合并 A1:G1 与车身打包组 G5:G7（0-indexed 行 4..6 列 6）
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
      { s: { r: 4, c: 6 }, e: { r: 6, c: 6 } },
    ];
    // 模拟第 4 行（0-indexed r=3）单价单元格存在公式但无缓存值（SheetJS 用空字符串缓存模拟未求值公式）
    ws['F4'] = { t: 's', f: 'E4*1000', v: '' };
    XLSX.utils.book_append_sheet(wb, ws, 'BOM清单');

    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const parsed = parseBomExcelWorkbook(buf, 'synthetic.xlsx', {
      sourcePricesAreTaxed: true,
      sourceTaxRate: 0.13,
    });

    expect(parsed.sheets).toHaveLength(1);
    const sheet = parsed.sheets[0];
    expect(sheet.role).toBe('bom_detail');
    expect(sheet.headerRowIndex).toBe(1);
    expect(sheet.validRowCount).toBe(5);
    expect(sheet.mergedPackageGroupCount).toBe(1);
    expect(sheet.formulaMissingCount).toBe(1);

    const pendingRow = sheet.items.find((i) => i.name === '待核价雷达')!;
    expect(pendingRow.status).toBe('pending_verify');
    expect(pendingRow.formulaCacheMissing).toBe(true);

    const masterRow = sheet.items.find((i) => i.name === '主货箱')!;
    const members = sheet.items.filter((i) => i.pricingMode === 'package_member');
    expect(masterRow.pricingMode).toBe('package_master');
    expect(members).toHaveLength(2);

    // 验证不含税总额：22600/1.13 + 11300/1.13 = 20000 + 10000 = 30000
    const bridge = computeRoundCostBridge(
      {
        id: 'r-test',
        name: '测试轮',
        date: '2026-12-12',
        kind: 'itemized',
        items: sheet.items,
        bridgeSnapshot: { ...DEFAULT_BRIDGE_CONFIG, profitValue: 0 },
        createdAt: '2026-12-12T00:00:00.000Z',
      },
      'zero',
    );
    expect(bridge.bomSubtotalUntaxed).toBe(30000);
    expect(bridge.taxedTotal).toBe(33900);
  });

  it('真实样表 P01项目BOM整理.xlsx 端到端解析零崩溃且正确识别三类 Sheet 与打包合并区', () => {
    const excelPath = path.resolve(process.cwd(), 'P01项目BOM整理.xlsx');
    if (!fs.existsSync(excelPath)) {
      // CI 环境中若未携带本地私密样表则优雅跳过
      return;
    }
    const raw = fs.readFileSync(excelPath);
    const u8 = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const parsed = parseBomExcelWorkbook(u8, 'P01项目BOM整理.xlsx', {
      sourcePricesAreTaxed: true,
      sourceTaxRate: 0.13,
    });

    expect(parsed.sheets.length).toBeGreaterThanOrEqual(3);
    expect(parsed.recommendedBomSheet).toBeTruthy();

    const bomSheet = parsed.sheets.find((s) => s.sheetName === parsed.recommendedBomSheet)!;
    expect(bomSheet.validRowCount).toBeGreaterThan(20);
    expect(bomSheet.mergedPackageGroupCount).toBeGreaterThanOrEqual(1);

    // 验证合并目标价表不报错且能成功计算整车成本桥
    const merged = mergeTargetPriceLookup(bomSheet.items, parsed.targetPriceLookup);
    const bridge = computeRoundCostBridge(
      {
        id: 'r-p01',
        name: bomSheet.sheetName,
        date: '2026-12-04',
        kind: 'itemized',
        items: merged.items,
        bridgeSnapshot: DEFAULT_BRIDGE_CONFIG,
        createdAt: '2026-12-04T00:00:00.000Z',
      },
      'zero',
    );
    expect(bridge.bomSubtotalUntaxed).toBeGreaterThan(0);
    expect(bridge.taxedTotal).toBeGreaterThan(bridge.untaxedTotal);
    expect(Number.isFinite(bridge.taxedTotal)).toBe(true);
  });
});
