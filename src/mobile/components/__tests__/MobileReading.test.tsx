import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CompareReadingBar from '../CompareReadingBar';
import RecordingReturn from '../RecordingReturn';

afterEach(cleanup);

it('阅读时可直接筛差异、搜索、加车和分享，组管理需展开', () => {
    const props = {
        name: '对比 1', query: '', diff: 22, onlyDiff: true,
        onToggle: vi.fn(), onQuery: vi.fn(), onDiff: vi.fn(), onAdd: vi.fn(), onShare: vi.fn(),
    };
    const { rerender } = render(<CompareReadingBar {...props} />);
    const button = (name: RegExp) => screen.getByRole('button', { name });
    expect(screen.queryByText('清空')).toBeNull();
    expect(button(/仅差异/)).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button(/仅差异/));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '轴距' } });
    fireEvent.click(button(/加车/));
    fireEvent.click(button(/分享/));
    fireEvent.click(button(/展开对比组/));
    expect(props.onQuery).toHaveBeenCalledWith('轴距');
    for (const fn of [props.onDiff, props.onAdd, props.onShare, props.onToggle]) {
        expect(fn).toHaveBeenCalledTimes(1);
    }
    rerender(<CompareReadingBar {...props} query="轴距" diff={0} onlyDiff={false} />);
    expect(button(/全部一致/)).toBeDisabled();
    expect(screen.getByRole('searchbox')).toHaveValue('轴距');
});

it('其他空间显示录音状态，暂停后仍可返回，保存完释放底部', () => {
    const onReturn = vi.fn();
    const { rerender } = render(<RecordingReturn status="recording" onReturn={onReturn} />);
    expect(screen.getByRole('button')).toHaveTextContent('现场录音中');
    rerender(<RecordingReturn status="paused" onReturn={onReturn} />);
    fireEvent.click(screen.getByRole('button', { name: /录音已暂停.*返回调研/ }));
    expect(onReturn).toHaveBeenCalledTimes(1);
    rerender(<RecordingReturn status="saving" onReturn={onReturn} />);
    expect(screen.getByRole('button')).toHaveTextContent('正在保存录音');
    rerender(<RecordingReturn status="idle" onReturn={onReturn} />);
    expect(screen.queryByRole('button')).toBeNull();
});
