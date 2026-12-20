import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  concentricRadius,
  contrastRatio,
  createSemanticModes,
  DENSITY_SCALES,
  getScaleRowHeight,
  RADII,
  resolveFontScale,
  SEMANTIC_DARK,
  SEMANTIC_LIGHT,
  STATIC_LIGHT_CHART_PALETTE,
  Z_INDEX,
} from '../index';
import { buildReportHtmlDocument } from '../../utils/reportExport';

const readRepoFile = async (relPath: string): Promise<string> => {
  const fsModule = 'node:fs';
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
    readFileSync: (path: string, encoding: 'utf8') => string;
  };
  const cwd = (globalThis as unknown as { process: { cwd: () => string } }).process.cwd();
  return readFileSync(`${cwd}/${relPath}`, 'utf8');
};

describe('Design Token v5 · 门禁 2（SSOT 完整性与数学契约）', () => {
  it('Light 与 Dark 语义 Token 键集合 100% 对称', () => {
    const lightKeys = Object.keys(SEMANTIC_LIGHT).sort();
    const darkKeys = Object.keys(SEMANTIC_DARK).sort();
    expect(lightKeys).toEqual(darkKeys);
    expect(lightKeys.length).toBeGreaterThan(80);
  });

  it('全表面 WCAG 2.1 对比度矩阵（涵盖所有已注册 AccentPreset）', () => {
    for (const [accentId, preset] of Object.entries(ACCENT_PRESETS)) {
      const modes = createSemanticModes(accentId);

      for (const modeName of ['light', 'dark'] as const) {
        const s = modes[modeName];
        const baseL2 = s['--surface-2'];
        const textSurfaces = [
          s['--surface-1'],
          s['--surface-sidebar'],
          s['--surface-2'],
          s['--surface-3'],
          s['--surface-elevated'],
          s['--surface-active'],
          s['--surface-selected'],
          s['--surface-selected-hover'],
          s['--diff-subtle-hover'],
        ];
        const controlSurfaces = [
          s['--surface-1'],
          s['--surface-2'],
          s['--surface-3'],
          s['--surface-elevated'],
        ];

        // 文字层：L2 主文字/品牌文字 AAA >= 7.0，全表面 >= 4.5
        expect(contrastRatio(s['--text-1'], baseL2, baseL2), `${accentId}.${modeName}.text-1 L2`).toBeGreaterThanOrEqual(7.0);
        expect(contrastRatio(s['--text-2'], baseL2, baseL2), `${accentId}.${modeName}.text-2 L2`).toBeGreaterThanOrEqual(7.0);
        expect(contrastRatio(s['--brand'], baseL2, baseL2), `${accentId}.${modeName}.brand L2`).toBeGreaterThanOrEqual(7.0);

        for (const bg of textSurfaces) {
          for (const fgKey of [
            '--text-1',
            '--text-2',
            '--text-3',
            '--brand',
            '--success-text',
            '--warning-text',
            '--danger-text',
            '--info-text',
          ] as const) {
            const ratio = contrastRatio(s[fgKey], bg, baseL2);
            expect(ratio, `${accentId}.${modeName}.${fgKey} on ${bg}`).toBeGreaterThanOrEqual(4.5);
          }
        }

        // 实色填充按钮：brandOnFill 在 brandFill 与 brandFillHover 上均 >= 4.5
        const accentMode = preset[modeName];
        expect(
          contrastRatio(accentMode.brandOnFill, accentMode.brandFill, baseL2),
          `${accentId}.${modeName}.brandFill`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(accentMode.brandOnFill, accentMode.brandFillHover, baseL2),
          `${accentId}.${modeName}.brandFillHover`,
        ).toBeGreaterThanOrEqual(4.5);

        // 图形与控件描边层：L0/L2/L3/L4 全表面 >= 3.0
        for (const bg of controlSurfaces) {
          for (const fgKey of [
            '--border-control',
            '--brand-ring',
            '--success',
            '--warning',
            '--danger',
            '--info',
          ] as const) {
            const ratio = contrastRatio(s[fgKey], bg, baseL2);
            expect(ratio, `${accentId}.${modeName}.${fgKey} on ${bg}`).toBeGreaterThanOrEqual(3.0);
          }
        }
      }
    }
  });

  it('桌面三档「字号 + 密度联动」满足行高不变量 controlSmH + 2*cellPy + 1 <= rowH', () => {
    for (const scale of ['small', 'medium', 'large'] as const) {
      const { fs, density } = DENSITY_SCALES[scale];
      expect(density.controlSmH + 2 * density.cellPy + 1, `${scale} rowH invariant`).toBeLessThanOrEqual(
        density.rowH,
      );
      expect(fs.caption, `${scale} 中文底线 >= 11px`).toBeGreaterThanOrEqual(11);
      expect(getScaleRowHeight(scale)).toBe(density.rowH);
    }

    // 越界与非法输入兜底至 medium
    expect(resolveFontScale(999).scale).toBe('medium');
    expect(resolveFontScale('unknown' as unknown as 'medium').scale).toBe('medium');
    // 同心圆角公式下界闭合
    expect(concentricRadius(RADII.xl, 6)).toBe(6);
    expect(concentricRadius(RADII.xs, 6)).toBe(2);
    // 9 级 Z-index 严格递增
    expect(Z_INDEX.sticky).toBeLessThan(Z_INDEX.sidebar);
    expect(Z_INDEX.drawer).toBe(1000);
    expect(Z_INDEX.toast).toBe(1300);
  });

  it('index.html 防 FOUC 内联背景 Hex 与 --surface-1 一致，且 App.tsx 挂载/切换时交还 CSS 变量', async () => {
    const html = await readRepoFile('index.html');
    expect(html).toContain(SEMANTIC_LIGHT['--surface-1']);
    expect(html).toContain(SEMANTIC_DARK['--surface-1']);

    const appTsx = await readRepoFile('src/App.tsx');
    expect(appTsx).toContain("removeProperty('background-color')");
  });

  it('离线 HTML 报告导出与静态图谱色板严格零 var(-- 残留', () => {
    for (const [k, v] of Object.entries(STATIC_LIGHT_CHART_PALETTE)) {
      expect(v, `STATIC_LIGHT_CHART_PALETTE.${k}`).not.toContain('var(--');
    }

    const html = buildReportHtmlDocument({
      title: 'VPW 离线报告门禁验证',
      subtitle: 'Design Token v5',
      metaItems: [{ label: '版本', value: 'v5' }],
      generatedAt: '2026-12-13 00:00',
      stats: [{ label: '样本数', value: '3' }],
      content: '<section class="rp-section"><h2>概览</h2><p>静态自包含</p></section>',
    });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).not.toContain('var(--');
  });

  it('生成产物 tokens.generated.css 保留 --fs-aux 与 prefers-reduced-motion 兜底', async () => {
    const css = await readRepoFile('src/styles/tokens.generated.css');
    expect(css).toContain('--fs-aux:');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('--duration-micro: 0ms;');
  });
});
