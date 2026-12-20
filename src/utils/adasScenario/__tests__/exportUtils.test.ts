import { describe, expect, it } from 'vitest';
import {
  buildMultiVariantCollageSvg,
  inlineSvgTokensInString,
  serializeStandaloneSvg,
} from '../exportUtils';

const MOCK_TOKENS: Record<string, string> = {
  '--surface-canvas': '#0b1020',
  '--surface-2': '#151c30',
  '--border-strong': '#334155',
  '--brand': '#2563eb',
  '--brand-fill': 'var(--brand)',
  '--text-1': '#f8fafc',
  '--text-2': '#94a3b8',
};

const mockStyleReader = (prop: string): string => MOCK_TOKENS[prop] ?? '';

describe('adasScenario exportUtils — lossless SVG & multi-variant collage', () => {
  it('inlines nested var(--...) CSS tokens leaving zero var(--...) references', () => {
    const raw =
      '<svg width="400" height="300" viewBox="0 0 400 300">' +
      '<rect fill="var(--brand-fill)" stroke="var(--border-strong)" />' +
      '<text fill="var(--missing-token, var(--text-1))">Hello</text>' +
      '</svg>';

    const inlined = inlineSvgTokensInString(raw, mockStyleReader);
    expect(inlined).not.toContain('var(--');
    expect(inlined).toContain('fill="#2563eb"');
    expect(inlined).toContain('stroke="#334155"');
    expect(inlined).toContain('fill="#f8fafc"');
  });

  it('produces standalone SVG with xmlns, solid background rect, and optional title header', () => {
    const raw =
      '<svg width="800" height="500" viewBox="0 0 800 500">' +
      '<rect fill="var(--surface-2)" />' +
      '</svg>';

    const standalone = serializeStandaloneSvg(raw, {
      styleReader: mockStyleReader,
      includeHeader: true,
      title: '窄路会车场景',
      vehicleBadge: '无人配送车 2.80×1.25m',
    });

    expect(standalone).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(standalone).not.toContain('var(--');
    expect(standalone).toContain('#0b1020');
    expect(standalone).toContain('窄路会车场景');
    expect(standalone).toContain('无人配送车 2.80×1.25m');
  });

  it('lays out <=3 variants as 1xN horizontal row and >=4 variants as 2xceil(N/2) grid', () => {
    const makePanel = (title: string) => ({
      title,
      svgSource: '<svg width="400" height="300" viewBox="0 0 400 300"><rect fill="var(--brand)" /></svg>',
    });

    const three = buildMultiVariantCollageSvg(
      [makePanel('V1'), makePanel('V2'), makePanel('V3')],
      { sceneTitle: '三变体对比', styleReader: mockStyleReader },
    );
    expect(three.cols).toBe(3);
    expect(three.rows).toBe(1);
    expect(three.svg).not.toContain('var(--');

    const five = buildMultiVariantCollageSvg(
      [makePanel('V1'), makePanel('V2'), makePanel('V3'), makePanel('V4'), makePanel('V5')],
      { sceneTitle: '五变体对比', styleReader: mockStyleReader },
    );
    expect(five.cols).toBe(3);
    expect(five.rows).toBe(2);
    expect(five.svg).not.toContain('var(--');
  });
});
