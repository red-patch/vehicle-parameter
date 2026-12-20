import { describe, expect, it } from 'vitest';
import getThemeConfig, { FONT_LADDER, FONT_SANS, TABLE_DENSITY } from '../themeConfig';
import { DENSITY_SCALES, resolveFontScale } from '../../design-tokens';

/**
 * 主题单测（v5 精工曜蓝 Pro）：
 * 验证 AntD v6 配置与 src/styles/tokens.generated.css 同源同步，
 * 并验证桌面三档「字号 + 密度联动」与 Z-index 协作契约。
 */

const readGeneratedTokensCss = async (): Promise<string> => {
    const fsModule = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
        readFileSync: (path: string, encoding: 'utf8') => string;
    };
    const cwd = (globalThis as unknown as { process: { cwd: () => string } }).process.cwd();
    return readFileSync(`${cwd}/src/styles/tokens.generated.css`, 'utf8');
};

const cssVar = (css: string, name: string): string => {
    const m = css.match(new RegExp(`${name}:\\s*([^;]+);`));
    return (m?.[1] ?? '').replace(/\s+/g, ' ').trim();
};

describe('桌面三档「字号 + 密度联动」契约（v5 Phase 2）', () => {
    it.each([12, 13, 15])('字号 %ipx：表格内边距、控件高与卡片留白随档位联动', fs => {
        const expected = resolveFontScale(fs).density;
        const cfg = getThemeConfig(false, fs);
        const t = cfg.components?.Table as Record<string, unknown>;

        expect(t.cellPaddingBlock).toBe(expected.cellPy);
        expect(t.cellPaddingBlockMD).toBe(expected.cellPy);
        expect(t.cellPaddingBlockSM).toBe(Math.max(expected.cellPy - 2, 4));
        expect(t.cellPaddingInline).toBe(expected.cellPx);
        expect(t.cellPaddingInlineMD).toBe(expected.cellPx);
        expect(t.cellPaddingInlineSM).toBe(expected.cellPx);
        for (const k of ['cellFontSize', 'cellFontSizeMD', 'cellFontSizeSM']) {
            expect(t[k], k).toBe(fs);
        }

        expect(cfg.token?.controlHeight).toBe(expected.controlH);
        expect(cfg.token?.controlHeightSM).toBe(expected.controlSmH);
        const card = cfg.components?.Card as Record<string, unknown>;
        expect(card.paddingLG).toBe(expected.cardPad);
    });

    it('默认 medium 档维持 40px 行高 / 32px 主控件与 TABLE_DENSITY 常量一致', () => {
        expect(TABLE_DENSITY.cellPaddingBlock).toBe(DENSITY_SCALES.medium.density.cellPy);
        expect(TABLE_DENSITY.cellPaddingInline).toBe(DENSITY_SCALES.medium.density.cellPx);
        const cfg = getThemeConfig(false, 13);
        expect(cfg.token?.zIndexPopupBase).toBe(1000);
        expect((cfg.components?.Message as Record<string, unknown>)?.zIndexPopup).toBe(1300);
        expect((cfg.components?.Notification as Record<string, unknown>)?.zIndexPopup).toBe(1300);
    });
});

describe('字号阶梯与生成 CSS 同源', () => {
    it.each([12, 13, 15])('字号 %ipx：fontSizeSM = aux 档，Card 标题 = title 档', fs => {
        const cfg = getThemeConfig(false, fs);
        expect(cfg.token?.fontSizeSM).toBe(FONT_LADDER[fs].aux);
        const card = cfg.components?.Card as Record<string, unknown>;
        expect(card.headerFontSize).toBe(FONT_LADDER[fs].title);
    });

    it('FONT_LADDER 与 tokens.generated.css 的 --fs-aux / --fs-title 三档一致', async () => {
        const css = await readGeneratedTokensCss();
        expect(cssVar(css, '--fs-aux')).toBe(`${FONT_LADDER[13].aux}px`);
        expect(cssVar(css, '--fs-title')).toBe(`${FONT_LADDER[13].title}px`);
        for (const fs of [12, 15]) {
            expect(css).toContain(`--fs-aux: ${FONT_LADDER[fs].aux}px`);
            expect(css).toContain(`--fs-title: ${FONT_LADDER[fs].title}px`);
        }
    });
});

describe('token 与 tokens.generated.css 变量同源', () => {
    it('亮色 info 色 = --info（不再撞品牌主色）', async () => {
        const css = await readGeneratedTokensCss();
        const light = getThemeConfig(false, 13);
        expect(light.token?.colorInfo?.toLowerCase()).toBe(cssVar(css, '--info').toLowerCase());
        expect(light.token?.colorInfo).not.toBe(light.token?.colorPrimary);
    });

    it('fontFamily = --font-sans', async () => {
        const css = await readGeneratedTokensCss();
        expect(getThemeConfig(false, 13).token?.fontFamily).toBe(FONT_SANS);
        expect(FONT_SANS.replace(/\s+/g, ' ').trim()).toBe(cssVar(css, '--font-sans'));
    });

    it('明暗主题核心语义色与 tokens.generated.css 同值同步（防双写漂移）', async () => {
        const css = await readGeneratedTokensCss();
        const darkIdx = css.indexOf('\n.dark,');
        expect(darkIdx).toBeGreaterThan(0);
        const lightBlock = css.slice(0, darkIdx);
        const darkBlock = css.slice(darkIdx);

        const light = getThemeConfig(false, 13).token!;
        const dark = getThemeConfig(true, 13).token!;

        const pairs: Array<[keyof typeof light, string]> = [
            ['colorPrimary', '--brand'],
            ['colorInfo', '--info'],
            ['colorSuccess', '--success'],
            ['colorWarning', '--warning'],
            ['colorError', '--danger'],
            ['colorBgLayout', '--surface-1'],
            ['colorBgContainer', '--surface-2'],
            ['colorBgElevated', '--surface-elevated'],
            ['colorBorder', '--border-control'],
            ['colorBorderSecondary', '--border-default'],
            ['colorText', '--text-1'],
            ['colorTextSecondary', '--text-2'],
            ['colorTextTertiary', '--text-3'],
        ];

        for (const [tokenKey, cssName] of pairs) {
            expect(String(light[tokenKey]).toLowerCase(), `light ${tokenKey}`).toBe(cssVar(lightBlock, cssName).toLowerCase());
            expect(String(dark[tokenKey]).toLowerCase(), `dark ${tokenKey}`).toBe(cssVar(darkBlock, cssName).toLowerCase());
        }
    });

    it('v5 光学表面、交互态、间距、圆角与 9 级 Z-index token 齐备', async () => {
        const css = await readGeneratedTokensCss();
        const darkIdx = css.indexOf('\n.dark,');
        const lightBlock = css.slice(0, darkIdx);
        const darkBlock = css.slice(darkIdx);

        const pairedVars = [
            '--surface-sidebar',
            '--surface-glass',
            '--surface-hover',
            '--surface-active',
            '--surface-selected',
            '--surface-selected-hover',
            '--border-hover',
            '--elevation-top-highlight',
            '--state-editing-border',
            '--state-dirty-bar',
            '--diff-subtle-bg',
            '--shadow-sticky-x',
        ];
        for (const name of pairedVars) {
            expect(cssVar(lightBlock, name), `light ${name}`).not.toBe('');
            expect(cssVar(darkBlock, name), `dark ${name}`).not.toBe('');
        }

        const structuralVars = [
            '--space-1',
            '--space-7',
            '--space-8',
            '--shell-gutter',
            '--panel-gap',
            '--topbar-height',
            '--sidebar-width',
            '--sidebar-rail-width',
            '--radius-xs',
            '--radius-sm',
            '--radius-md',
            '--radius-lg',
            '--radius-xl',
            '--duration-fast',
            '--duration-base',
            '--z-sticky',
            '--z-sidebar',
            '--z-topbar',
            '--z-dock',
            '--z-drawer',
            '--z-modal',
            '--z-popover',
            '--z-context-menu',
            '--z-toast',
        ];
        for (const name of structuralVars) {
            expect(cssVar(lightBlock, name), name).not.toBe('');
        }
    });
});
