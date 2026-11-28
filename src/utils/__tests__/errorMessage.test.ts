import { describe, expect, it } from 'vitest';
import { extractErrorDetail, formatErrorMessage } from '../errorMessage';

describe('errorMessage', () => {
    it('extracts clean first line from Error and strips Error: prefix', () => {
        expect(extractErrorDetail(new Error('Error: 权限不足\n  at foo.ts:12'))).toBe('权限不足');
    });

    it('ignores [object Object] and empty inputs', () => {
        expect(extractErrorDetail({})).toBe('');
        expect(extractErrorDetail('[object Object]')).toBe('');
        expect(extractErrorDetail(null)).toBe('');
        expect(extractErrorDetail(undefined)).toBe('');
    });

    it('extracts message field from plain error objects', () => {
        expect(extractErrorDetail({ message: '磁盘空间不足' })).toBe('磁盘空间不足');
        expect(extractErrorDetail({ error: '连接超时' })).toBe('连接超时');
    });

    it('formats action with full-width colon or fallback hint', () => {
        expect(formatErrorMessage('保存失败:', new Error('目录不存在'))).toBe('保存失败：目录不存在');
        expect(formatErrorMessage('导出失败', {})).toBe('导出失败，请稍后重试');
        expect(formatErrorMessage('打开失败', undefined, '请检查文件是否仍存在')).toBe('打开失败，请检查文件是否仍存在');
    });

    it('truncates excessively long raw errors', () => {
        const longText = 'x'.repeat(200);
        const detail = extractErrorDetail(longText);
        expect(detail.length).toBeLessThanOrEqual(121);
        expect(detail.endsWith('…')).toBe(true);
    });
});
