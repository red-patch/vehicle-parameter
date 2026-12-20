import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyMobileText } from '../clipboard';

describe('copyMobileText（移动端剪贴板及 HTTP 降级）', () => {
    const originalClipboard = navigator.clipboard;
    const originalExecCommand = document.execCommand;

    afterEach(() => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: originalClipboard,
        });
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            writable: true,
            value: originalExecCommand,
        });
        vi.restoreAllMocks();
    });

    it('空文本直接返回 false', async () => {
        expect(await copyMobileText('')).toBe(false);
    });

    it('安全上下文优先走 navigator.clipboard.writeText', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });

        expect(await copyMobileText('12345')).toBe(true);
        expect(writeText).toHaveBeenCalledWith('12345');
    });

    it('HTTP 非安全上下文（navigator.clipboard 缺失）时降级使用 textarea + execCommand', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: undefined,
        });
        const execCommand = vi.fn().mockReturnValue(true);
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            writable: true,
            value: execCommand,
        });

        expect(await copyMobileText('http-copy-test')).toBe(true);
        expect(execCommand).toHaveBeenCalledWith('copy');
        expect(document.querySelectorAll('textarea')).toHaveLength(0);
    });

    it('Clipboard API 抛错时同样回退到 execCommand', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) },
        });
        const execCommand = vi.fn().mockReturnValue(true);
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            writable: true,
            value: execCommand,
        });

        expect(await copyMobileText('fallback-test')).toBe(true);
        expect(execCommand).toHaveBeenCalledWith('copy');
    });
});
