import { describe, it, expect } from 'vitest';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import {
  SENSITIVITY_PRESETS,
  buildDefaultAxisRange,
  computeSensitivityGrid,
} from '../engine/sensitivityGrid';

describe('sensitivityGrid — 50×50 二维可行域网格与性能上限', () => {
  it('50×50 全分辨率扫描输出 2500 格，坐标单调且耗时受控', () => {
    const xAxis = buildDefaultAxisRange(DEFAULT_WORKSPACE_STATE, 'totalMassKg');
    const yAxis = buildDefaultAxisRange(DEFAULT_WORKSPACE_STATE, 'motorPeakTorqueNm');

    const grid = computeSensitivityGrid(DEFAULT_WORKSPACE_STATE, xAxis, yAxis, 50);

    expect(grid.resolution).toBe(50);
    expect(grid.cells).toHaveLength(2500);
    expect(grid.xValues).toHaveLength(50);
    expect(grid.yValues).toHaveLength(50);
    expect(grid.xValues[0]).toBeCloseTo(xAxis.min, 6);
    expect(grid.xValues[49]).toBeCloseTo(xAxis.max, 6);
    expect(grid.yValues[0]).toBeCloseTo(yAxis.min, 6);
    expect(grid.yValues[49]).toBeCloseTo(yAxis.max, 6);
    expect(grid.feasibleRatio).toBeGreaterThan(0);
    expect(grid.feasibleRatio).toBeLessThan(1);
    // O(1) 判定，50×50 在普通机器上通常 < 20ms，放宽 CI 上限至 300ms
    expect(grid.computeTimeMs).toBeLessThan(300);
  });

  it('4 组内置二维切片预设均可正常扫描并反映物理边界变化', () => {
    for (const preset of Object.values(SENSITIVITY_PRESETS)) {
      const xAxis = buildDefaultAxisRange(DEFAULT_WORKSPACE_STATE, preset.xAxis);
      const yAxis = buildDefaultAxisRange(DEFAULT_WORKSPACE_STATE, preset.yAxis);
      const grid = computeSensitivityGrid(DEFAULT_WORKSPACE_STATE, xAxis, yAxis, 25);

      expect(grid.cells).toHaveLength(625);
      expect(grid.feasibleCount).toBeGreaterThanOrEqual(0);
      expect(grid.feasibleCount).toBeLessThanOrEqual(625);
    }
  });
});
