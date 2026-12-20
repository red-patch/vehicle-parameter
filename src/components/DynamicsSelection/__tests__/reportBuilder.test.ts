import { describe, expect, it } from 'vitest';
import type { SheetData } from '../../../types';
import { mapAssetSheetToBenchmark } from '../engine/assetMapper';
import { computeBrakingAnalysis } from '../engine/brakingModel';
import { DEFAULT_WORKSPACE_STATE } from '../engine/constants';
import { solveInverseSizing } from '../engine/inverseSolver';
import { computeLongitudinalEnvelope, resolveLoadAlpha } from '../engine/longitudinalModel';
import {
  buildDynamicsCsvContent,
  buildDynamicsHtmlReport,
  buildDynamicsMarkdownReport,
} from '../engine/reportBuilder';
import { buildDefaultAxisRange, computeSensitivityGrid } from '../engine/sensitivityGrid';
import type { BenchmarkVehicle, SensitivityAxisKey } from '../types';

function makeBenchmark(): BenchmarkVehicle {
  const sheet: SheetData = {
    fileName: 'bench_a.json',
    rawHeaders: [],
    data: [
      { id: '1', group: '基本', name: '车型名称', value: '对标车型 <A>', productName: '对标车型 <A>' },
      { id: '2', group: '质量', name: '整备质量', value: '1320', productName: '对标车型 <A>' },
      { id: '3', group: '动力', name: '峰值功率', value: '55', productName: '对标车型 <A>' },
    ],
  };
  return mapAssetSheetToBenchmark(sheet, DEFAULT_WORKSPACE_STATE.vehiclePhysics, {
    gearRatio: 11.2,
  });
}

describe('reportBuilder', () => {
  const workspace = DEFAULT_WORKSPACE_STATE;
  const alpha = resolveLoadAlpha(workspace.loadView);
  const longitudinal = computeLongitudinalEnvelope(
    workspace.vehiclePhysics,
    workspace.brakingEnv.roadFrictionMu,
    alpha,
  );
  const braking = computeBrakingAnalysis(workspace.vehiclePhysics, workspace.brakingEnv, alpha, 100);
  const inverse = solveInverseSizing(workspace);
  const sensitivityGrid = computeSensitivityGrid(
    workspace,
    buildDefaultAxisRange(workspace, 'totalMassKg'),
    buildDefaultAxisRange(workspace, 'motorPeakTorqueNm'),
    20,
  );
  const benchmark = makeBenchmark();

  const getBenchmarkAxisValue = (v: BenchmarkVehicle, key: SensitivityAxisKey) => {
    if (key === 'totalMassKg') return v.physics.curbWeightKg + alpha * v.physics.payloadKg;
    if (key === 'motorPeakTorqueNm') return v.physics.motorPeakTorqueNm;
    if (key === 'motorPeakPowerKw') return v.physics.motorPeakPowerKw;
    if (key === 'gearRatio') return v.physics.gearRatio;
    if (key === 'motorMaxRpm') return v.physics.motorMaxRpm;
    return workspace.brakingEnv.brakeAebDecelMs2;
  };

  it('builds self-contained HTML with 5 forced-light static SVGs (incl. battery charts) and zero var(--*) inside SVG', () => {
    const html = buildDynamicsHtmlReport({
      workspace,
      longitudinal,
      braking,
      inverse,
      sensitivityGrid,
      benchmarks: [benchmark],
      getBenchmarkAxisValue,
      now: new Date('2026-12-12T10:00:00Z'),
    });

    const svgMatches = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(svgMatches).toHaveLength(5);
    for (const svg of svgMatches) {
      expect(svg).not.toContain('var(--');
    }
    expect(html).toContain('L4 动力制动选型研究报告');
    expect(html).toContain('电池选型与工况续航分析');
    expect(html).toContain('六维能耗构成拆解');
    expect(html).toContain('对标车型 &lt;A&gt;');
  });

  it('builds Markdown summary with inverse sizing, benchmark tables, and battery range section', () => {
    const md = buildDynamicsMarkdownReport({
      workspace,
      longitudinal,
      braking,
      inverse,
      sensitivityGrid,
      benchmarks: [benchmark],
      getBenchmarkAxisValue,
      now: new Date('2026-12-12T10:00:00Z'),
    });

    expect(md).toContain('# L4 动力制动选型研究结论');
    expect(md).toContain('## 反向选型硬件边界');
    expect(md).toContain('## 对标实车汇总');
    expect(md).toContain('## 电池选型与工况续航分析');
    expect(md).toContain('### 主工况速度分段表');
    expect(md).toContain('### 多电池 × 多工况续航矩阵');
    expect(md).toContain('对标车型 <A>');
  });

  it('builds UTF-8 BOM CSV preserving measured/assumed/override source tags and battery range matrix', () => {
    const csv = buildDynamicsCsvContent({
      workspace,
      longitudinal,
      braking,
      inverse,
      sensitivityGrid,
      benchmarks: [benchmark],
      getBenchmarkAxisValue,
    });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('measured(实测)');
    expect(csv).toContain('assumed(假设)');
    expect(csv).toContain('override(覆写)');
    expect(csv).toContain('当前研究方案');
    expect(csv).toContain('对标车型 <A>');
    expect(csv).toContain('电池与工况续航矩阵-工况');
    expect(csv).toContain('城市配送（常温）');
  });
});
