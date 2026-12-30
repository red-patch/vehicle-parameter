import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NavigationHistory } from '../NavigationHistory';
import { matchModules, MODULES } from '../navigation';

afterEach(cleanup);

it('跨页按实际落点记一次，后退后去新模块会截断前进路径', () => {
    const navigate = vi.fn();
    const controls = (activeTab: string) => <NavigationHistory activeTab={activeTab} onNavigate={navigate} />;
    const { rerender } = render(controls('pool'));
    expect(screen.getByLabelText('返回')).toBeDisabled();
    rerender(controls('cargo-box'));
    rerender(controls('dock-fit'));
    rerender(controls('dock-fit'));
    fireEvent.click(screen.getByLabelText('返回货箱设计'));
    expect(navigate).toHaveBeenLastCalledWith('cargo-box');
    rerender(controls('cargo-box'));
    expect(screen.getByLabelText('返回车型资产')).toBeEnabled();
    fireEvent.click(screen.getByLabelText('前进到月台适配'));
    rerender(controls('dock-fit'));
    fireEvent.click(screen.getByLabelText('返回货箱设计'));
    rerender(controls('cargo-box'));
    rerender(controls('compare'));
    expect(screen.getByLabelText('前进')).toBeDisabled();
    expect(screen.getByLabelText('返回货箱设计')).toBeEnabled();
    expect(navigate.mock.calls).toEqual([['cargo-box'], ['dock-fit'], ['cargo-box']]);
});

it('所有可见模块可按名称直达，匹配用途时不生成重复入口', () => {
    for (const item of MODULES) expect(matchModules(item.label)[0]).toBe(item);
    expect(matchModules('整车bom')[0].key).toBe('bom');
    expect(matchModules('货箱').map(item => item.key)).toEqual(['cargo-box']);
    expect(matchModules('招标')[0].key).toBe('fill');
});
