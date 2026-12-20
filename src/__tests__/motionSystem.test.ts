import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getThemeConfig } from '../theme/themeConfig';
import { useValueChanged } from '../hooks/useValueChanged';
import { useDelayedUnmount } from '../hooks/useDelayedUnmount';

const readRepoFile = async (relPath: string): Promise<string> => {
    const fsModule = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
        readFileSync: (path: string, encoding: 'utf8') => string;
    };
    const cwd = (globalThis as unknown as { process: { cwd: () => string } }).process.cwd();
    return readFileSync(`${cwd}/${relPath}`, 'utf8');
};

describe('Apple 级统一动效系统护栏', () => {
    it('index.html 不再包含冲突的 !important 过渡时长覆写', async () => {
        const html = await readRepoFile('index.html');
        expect(html).not.toContain('--ag-transition-duration');
        expect(html).not.toMatch(/transition-duration:[^;]*!important/);
    });

    it('src/styles/tokens.generated.css + src/index.css 完整定义统一动效 Token、原语与减动效媒体查询', async () => {
        const css =
            (await readRepoFile('src/styles/tokens.generated.css')) +
            '\n' +
            (await readRepoFile('src/index.css'));
        const requiredTokens = [
            '--ease-ui',
            '--ease-exit',
            '--ease-spring',
            '--duration-micro',
            '--duration-fast',
            '--duration-base',
            '--duration-exit',
            '--duration-emphasis',
        ];
        for (const token of requiredTokens) {
            expect(css, `缺少动效 token ${token}`).toContain(token);
        }

        const requiredPrimitives = [
            'vp-fade-in',
            'vp-section-enter',
            'vp-reveal-down',
            'vp-pop-in',
            'vp-sheet-origin-br',
            'vp-icon-pop',
            'vp-icon-spin-in',
            'vp-count-bump',
            'vp-shake',
            'vp-dot-pulse',
            'vp-pressable',
            'vp-caret',
            'vp-sidebar',
            'vp-drawer-left',
            'vp-command-modal',
            'vp-locate-flash',
        ];
        for (const name of requiredPrimitives) {
            expect(css, `缺少动效原语 ${name}`).toContain(name);
        }

        expect(css).toContain('@media (prefers-reduced-motion: reduce)');
        expect(css).toContain('.vp-dot-pulse::after');
    });

    it('themeConfig 明暗两套配置同步导出 AntD 统一动效 Token', () => {
        for (const isDark of [false, true]) {
            const cfg = getThemeConfig(isDark, 13);
            expect(cfg.token?.motionDurationFast).toBe('0.1s');
            expect(cfg.token?.motionDurationMid).toBe('0.18s');
            expect(cfg.token?.motionDurationSlow).toBe('0.24s');
            expect(cfg.token?.motionEaseOut).toBe('cubic-bezier(0.23, 1, 0.32, 1)');
            expect(cfg.token?.motionEaseOutCirc).toBe('cubic-bezier(0.23, 1, 0.32, 1)');
            expect(cfg.token?.motionEaseOutBack).toBe('cubic-bezier(0.34, 1.38, 0.64, 1)');
        }
    });

    it('useValueChanged 首屏不触发跳动，值变化后递增序号', () => {
        const { result, rerender } = renderHook(({ v }: { v: number }) => useValueChanged(v), {
            initialProps: { v: 2 },
        });
        expect(result.current).toBe(0);

        // 相同值重渲染不递增
        rerender({ v: 2 });
        expect(result.current).toBe(0);

        // 值改变后递增
        act(() => {
            rerender({ v: 3 });
        });
        expect(result.current).toBe(1);

        act(() => {
            rerender({ v: 1 });
        });
        expect(result.current).toBe(2);
    });

    it('useDelayedUnmount 关闭后延迟卸载，退场中重新打开可打断恢复', () => {
        vi.useFakeTimers();
        try {
            const { result, rerender } = renderHook(({ open }: { open: boolean }) => useDelayedUnmount(open, 180), {
                initialProps: { open: false },
            });
            expect(result.current).toBe(false);

            rerender({ open: true });
            expect(result.current).toBe(true);

            // 开始关闭：退场期间仍保持挂载
            rerender({ open: false });
            expect(result.current).toBe(true);

            // 90ms 时打断重新打开：不卸载
            act(() => {
                vi.advanceTimersByTime(90);
            });
            rerender({ open: true });
            expect(result.current).toBe(true);

            // 再次关闭并走完 180ms 才卸载
            rerender({ open: false });
            act(() => {
                vi.advanceTimersByTime(180);
            });
            expect(result.current).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });
});
