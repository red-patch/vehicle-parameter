import { describe, it, expect } from 'vitest';
import type { SheetData } from '../../../types';
import { deriveAllMetrics, INITIAL_PARAMS } from '../deriveParams';
import {
  buildAssetParametersFromDesign,
  extractDesignerParamsFromAsset,
} from '../engine/assetBridge';

describe('assetBridge：车型资产与概念设计双向转换', () => {
  it('可从标准车型资产表中自动识别外廓尺寸、轴距、电量、轮胎与载重', () => {
    const sheet: SheetData = {
      fileName: 'mock-l4.json',
      rawHeaders: [],
      data: [
        { id: '1', group: '整车', name: '外廓尺寸(长×宽×高)', value: '4120×1560×2180' },
        { id: '2', group: '底盘', name: '轴距', value: '2450' },
        { id: '3', group: '底盘', name: '轮距', value: '1340mm' },
        { id: '4', group: '底盘', name: '轮胎规格', value: '215/75R16LT' },
        { id: '5', group: '三电', name: '储能装置总储电量(kWh)', value: '50.2' },
        { id: '6', group: '质量', name: '额定载质量(kg)', value: '1250' },
      ],
    };

    const { patch, matchedFields } = extractDesignerParamsFromAsset(sheet);
    expect(patch.chassisLength).toBe(4120);
    expect(patch.cargoWidth).toBe(1560);
    expect(patch.overallHeight).toBe(2180);
    expect(patch.wheelbase).toBe(2450);
    expect(patch.trackWidth).toBe(1340);
    expect(patch.wheelRadius).toBe(364);
    expect(patch.batteryKwh).toBe(50.2);
    expect(patch.payloadKg).toBe(1250);
    expect(matchedFields.length).toBeGreaterThanOrEqual(7);
  });

  it('设计方案导出为资产参数表后可重新被提取还原关键参数', () => {
    const derived = deriveAllMetrics(INITIAL_PARAMS);
    const paramsList = buildAssetParametersFromDesign(INITIAL_PARAMS, derived, '城配5方概念车');
    expect(paramsList.length).toBeGreaterThan(25);
    expect(paramsList.every(p => p.editedBy === 'manual')).toBe(true);

    const { patch } = extractDesignerParamsFromAsset({
      fileName: 'draft.json',
      rawHeaders: [],
      data: paramsList,
    });
    expect(patch.wheelbase).toBe(INITIAL_PARAMS.wheelbase);
    expect(patch.batteryKwh).toBe(INITIAL_PARAMS.batteryKwh);
    expect(patch.payloadKg).toBe(INITIAL_PARAMS.payloadKg);
  });
});
