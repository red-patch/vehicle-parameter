import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BRAKING_ENV,
  DEFAULT_LOAD_VIEW,
  DEFAULT_VEHICLE_PHYSICS,
  createDefaultBatteryRangeState,
} from '../../DynamicsSelection/engine/constants';
import {
  buildBatteryCsvContent,
  buildBatteryHtmlReport,
  buildBatteryMarkdownReport,
} from '../batteryReportBuilder';
import type { BatteryLabWorkspace } from '../useBatteryLabParams';

function makeWorkspace(): BatteryLabWorkspace {
  return {
    vehiclePhysics: { ...DEFAULT_VEHICLE_PHYSICS },
    maxRegenPowerKw: DEFAULT_BRAKING_ENV.maxRegenPowerKw,
    loadView: { ...DEFAULT_LOAD_VIEW },
    batteryRange: createDefaultBatteryRangeState(),
  };
}

describe('batteryReportBuilder', () => {
  const workspace = makeWorkspace();

  it('builds self-contained HTML with 2 forced-light static SVGs and zero var(--*) inside SVG', () => {
    const html = buildBatteryHtmlReport({
      workspace,
      now: new Date('2026-12-12T10:00:00Z'),
    });

    const svgMatches = html.match(/<svg[\s\S]*?<\/svg>/g) ?? [];
    expect(svgMatches).toHaveLength(2);
    for (const svg of svgMatches) {
      expect(svg).not.toContain('var(--');
    }
    expect(html).toContain('电池选型与工况续航研究报告');
    expect(html).toContain('六维能耗构成拆解');
    expect(html).toContain('多电池 × 多工况续航对照矩阵');
  });

  it('builds Markdown summary with duty segments, LV power, reverse sizing, and matrix table', () => {
    const md = buildBatteryMarkdownReport({
      workspace,
      now: new Date('2026-12-12T10:00:00Z'),
    });

    expect(md).toContain('# 电池选型与工况续航研究结论');
    expect(md).toContain('## 主工况速度分段表');
    expect(md).toContain('## 多电池 × 多工况续航矩阵');
    expect(md).toContain('反向选型结论');
  });

  it('builds UTF-8 BOM CSV with full battery × scenario range matrix', () => {
    const csv = buildBatteryCsvContent({ workspace });

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('工况名称');
    expect(csv).toContain('标称电量(kWh)');
    expect(csv).toContain('城市配送（常温）');
  });
});
