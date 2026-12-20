import { describe, expect, it } from 'vitest';
import type { SheetData } from '../../../types';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import {
  applyOverridesToBenchmark,
  countBenchmarkSources,
  extractMeasuredPhysicsFromAsset,
  mapAssetSheetToBenchmark,
  mergeImportedBenchmarks,
} from '../engine/assetMapper';

function makeSheet(
  fileName: string,
  rows: Array<{ name: string; value: string; productName?: string }>,
): SheetData {
  return {
    fileName,
    rawHeaders: [],
    data: rows.map((r, i) => ({
      id: `r-${i}`,
      group: '基本参数',
      name: r.name,
      value: r.value,
      unit: '',
      productName: r.productName ?? '测试物流车',
    })),
  };
}

describe('assetMapper', () => {
  const baseline = DEFAULT_WORKSPACE_STATE.vehiclePhysics;

  it('extracts measured physics fields including tire spec radius & percentage efficiency', () => {
    const sheet = makeSheet('van_a.json', [
      { name: '车型名称', value: '九识 Z5 无人车' },
      { name: '整备质量', value: '1250 kg' },
      { name: '额定载重', value: '1000 kg' },
      { name: '轴距', value: '2450 mm' },
      { name: '驱动形式', value: '后置后驱' },
      { name: '峰值功率', value: '45 kW' },
      { name: '峰值扭矩', value: '220 N·m' },
      { name: '主减速比', value: '10.2' },
      { name: '传动效率', value: '93%' },
      { name: '轮胎规格', value: '195/65R15' },
    ]);

    const measured = extractMeasuredPhysicsFromAsset(sheet);
    expect(measured.curbWeightKg).toBe(1250);
    expect(measured.payloadKg).toBe(1000);
    expect(measured.wheelbaseMm).toBe(2450);
    expect(measured.driveType).toBe('RWD');
    expect(measured.motorPeakPowerKw).toBe(45);
    expect(measured.motorPeakTorqueNm).toBe(220);
    expect(measured.gearRatio).toBe(10.2);
    expect(measured.drivetrainEfficiency).toBeCloseTo(0.93, 4);
    expect(typeof measured.wheelRadiusMm).toBe('number');
    expect((measured.wheelRadiusMm as number) > 250).toBe(true);
  });

  it('respects override -> measured -> assumed priority and restores cleanly', () => {
    const sheet = makeSheet('van_b.json', [
      { name: '车型名称', value: '对标车型 B' },
      { name: '整备质量', value: '1400' },
      { name: '峰值扭矩', value: '260' },
    ]);

    const initial = mapAssetSheetToBenchmark(sheet, baseline, undefined, 'asset');
    expect(initial.sources.curbWeightKg).toBe('measured');
    expect(initial.sources.motorPeakTorqueNm).toBe('measured');
    expect(initial.sources.motorMaxRpm).toBe('assumed');
    expect(initial.physics.motorMaxRpm).toBe(baseline.motorMaxRpm);

    // Apply override on both measured and assumed fields
    const overridden = applyOverridesToBenchmark(initial, baseline, {
      curbWeightKg: 1550,
      motorMaxRpm: 12000,
    });
    expect(overridden.physics.curbWeightKg).toBe(1550);
    expect(overridden.sources.curbWeightKg).toBe('override');
    expect(overridden.physics.motorMaxRpm).toBe(12000);
    expect(overridden.sources.motorMaxRpm).toBe('override');

    const counts = countBenchmarkSources(overridden);
    expect(counts.override).toBe(2);
    expect(counts.measured + counts.assumed + counts.override).toBe(20);

    // Clear override restores measured value
    const restored = applyOverridesToBenchmark(overridden, baseline, undefined);
    expect(restored.physics.curbWeightKg).toBe(1400);
    expect(restored.sources.curbWeightKg).toBe('measured');
    expect(restored.sources.motorMaxRpm).toBe('assumed');
  });

  it('deduplicates repeated imports by instanceKey while preserving overrides', () => {
    const sheet1 = makeSheet('van_c.json', [
      { name: '车型名称', value: '车型 C' },
      { name: '整备质量', value: '1300' },
    ]);
    const sheet1Updated = makeSheet('van_c.json', [
      { name: '车型名称', value: '车型 C' },
      { name: '整备质量', value: '1350' },
      { name: '峰值功率', value: '60' },
    ]);

    const first = mergeImportedBenchmarks([], [sheet1], baseline, {}, 'asset');
    expect(first).toHaveLength(1);
    const id = first[0].id;

    const merged = mergeImportedBenchmarks(
      first,
      [sheet1Updated],
      baseline,
      { [id]: { gearRatio: 11.5 } },
      'asset',
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].physics.curbWeightKg).toBe(1350);
    expect(merged[0].physics.motorPeakPowerKw).toBe(60);
    expect(merged[0].physics.gearRatio).toBe(11.5);
    expect(merged[0].sources.gearRatio).toBe('override');
  });
});
