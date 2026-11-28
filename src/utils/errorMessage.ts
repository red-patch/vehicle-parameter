/**
 * 用户面向的错误文案归一工具。
 *
 * 避免直接把原始 `String(err)` / `[object Object]` / 多行堆栈透传给用户：
 * - 提取人类可读的单行原因（去掉冗余 `Error:` 前缀）；
 * - 过滤无意义的 `[object Object]` 或过长底层堆栈；
 * - 统一使用全角冒号 `：` 拼接「动作 + 原因」。
 */

const MAX_DETAIL_LENGTH = 120;

export function extractErrorDetail(error: unknown): string {
    if (error == null) return '';

    let raw = '';
    if (error instanceof Error) {
        raw = error.message || '';
    } else if (typeof error === 'string') {
        raw = error;
    } else if (typeof error === 'object') {
        const record = error as Record<string, unknown>;
        if (typeof record.message === 'string') {
            raw = record.message;
        } else if (typeof record.error === 'string') {
            raw = record.error;
        }
    }

    const firstLine = raw
        .replace(/^\s*Error:\s*/i, '')
        .split(/\r?\n/)[0]
        ?.trim() ?? '';

    if (!firstLine || firstLine === '[object Object]') return '';
    if (firstLine.length > MAX_DETAIL_LENGTH) {
        return `${firstLine.slice(0, MAX_DETAIL_LENGTH)}…`;
    }
    return firstLine;
}

/**
 * 格式化面向用户的错误提示。
 * 示例：`formatErrorMessage('保存失败', err)` → `'保存失败：权限不足'`；
 * 无可用详情时返回 `'保存失败，请稍后重试'`（或自定义兜底提示）。
 */
export function formatErrorMessage(
    action: string,
    error?: unknown,
    fallbackHint = '请稍后重试',
): string {
    const cleanAction = action.replace(/[:：]\s*$/, '').trim();
    const detail = extractErrorDetail(error);
    if (detail) {
        return `${cleanAction}：${detail}`;
    }
    return fallbackHint ? `${cleanAction}，${fallbackHint}` : cleanAction;
}
