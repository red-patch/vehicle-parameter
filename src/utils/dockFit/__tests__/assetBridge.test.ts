import { describe, expect, it } from 'vitest';
import type { SheetData } from '../../../types';
import { applyExtractedDockAsset, extractDockVehicleFromAsset } from '../assetBridge';
import { createScenarioBPreset } from '../presets';

describe('dockFit assetBridge (read-only)', () => {
  it('提取资产库中的尾门货台高度、尾板规格与额定载荷，不修改原 SheetData', () => {
    const sheet: SheetData = {
      fileName: 'XH-ColdVan.json',
      rawHeaders: ['参数名', '参数值'],
      data: [
        { id: '1', group: '尺寸', name: '尾门货台高度（mm）', value: '960', productName: '星河冷链 V8' },
        { id: '2', group: '尾板', name: '尾板规格', value: '2100*1800', productName: '星河冷链 V8' },
        { id: '3', group: '尾板', name: '尾板额定载荷', value: '1500KG', productName: '星河冷链 V8' },
        { id: '4', group: '尾板', name: '尾板类型', value: '1.5T铝合金', productName: '星河冷链 V8' },
        { id: '5', group: '尺寸', name: '外廓尺寸', value: '5400×1980×2650', productName: '星河冷链 V8' },
      ],
    };
    const snapshotBefore = JSON.stringify(sheet);
    const extracted = extractDockVehicleFromAsset(sheet, '星河冷链 V8');

    expect(extracted.vehiclePatch.cargoFloorHeightMm).toBe(960);
    expect(extracted.tailgatePatch.widthMm).toBe(2100);
    expect(extracted.tailgatePatch.lengthMm).toBe(1800);
    expect(extracted.tailgatePatch.ratedLoadKg).toBe(1500);
    expect(extracted.vehiclePatch.overallWidthMm).toBe(1980);
    expect(extracted.hasTailgateSpec).toBe(true);
    expect(extracted.fieldMeta['vehicle.cargoFloorHeightMm'].quality).toBe('measured');

    const merged = applyExtractedDockAsset(createScenarioBPreset(), extracted);
    expect(merged.vehicle.cargoFloorHeightMm).toBe(960);
    expect(merged.tailgate.lengthMm).toBe(1800);
    expect(JSON.stringify(sheet)).toBe(snapshotBefore);
  });
});
