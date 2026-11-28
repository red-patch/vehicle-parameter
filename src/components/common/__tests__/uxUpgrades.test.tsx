import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from 'antd';
import { DeleteOutlined, EyeOutlined } from '@ant-design/icons';
import FacetChips from '../FacetChips';
import CellText from '../CellText';
import RowActions from '../RowActions';

describe('通用交互原语升级回归测试', () => {
    afterEach(() => {
        Modal.destroyAll();
        cleanup();
    });

    it('FacetChips 支持键盘聚焦与 Enter / Space 切换', () => {
        const onChange = vi.fn();
        render(
            <FacetChips
                clearable
                value=""
                onChange={onChange}
                options={[
                    { value: 'a', label: '选项A' },
                    { value: 'b', label: '选项B', disabled: true },
                ]}
            />,
        );

        const chipA = screen.getByRole('button', { name: '选项A' });
        const chipB = screen.getByRole('button', { name: '选项B' });
        expect(chipA).toHaveAttribute('tabindex', '0');
        expect(chipB).toHaveAttribute('tabindex', '-1');

        fireEvent.keyDown(chipA, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledWith('a');

        fireEvent.keyDown(chipA, { key: ' ' });
        expect(onChange).toHaveBeenCalledTimes(2);

        fireEvent.keyDown(chipB, { key: 'Enter' });
        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('CellText 编辑态按 Escape 还原原值并退出编辑', () => {
        const onChange = vi.fn();
        const onEndEdit = vi.fn();

        const { rerender } = render(
            <CellText
                value="原始值"
                editing={true}
                onChange={onChange}
                onStartEdit={vi.fn()}
                onEndEdit={onEndEdit}
            />,
        );

        // 模拟用户修改到新值
        rerender(
            <CellText
                value="修改后的草稿"
                editing={true}
                onChange={onChange}
                onStartEdit={vi.fn()}
                onEndEdit={onEndEdit}
            />,
        );

        const input = screen.getByDisplayValue('修改后的草稿');
        fireEvent.keyDown(input, { key: 'Escape' });

        expect(onChange).toHaveBeenCalledWith('原始值');
        expect(onEndEdit).toHaveBeenCalledTimes(1);
    });

    it('RowActions 折叠进「更多」的破坏性确认动作不跳过二次确认', async () => {
        const onDelete = vi.fn();
        render(
            <RowActions
                maxVisible={1}
                actions={[
                    { key: 'a', label: '动作1', icon: <EyeOutlined />, onClick: vi.fn() },
                    { key: 'b', label: '动作2', icon: <EyeOutlined />, onClick: vi.fn() },
                    {
                        key: 'del',
                        label: '删除记录',
                        icon: <DeleteOutlined />,
                        danger: true,
                        confirm: '确认删除这条记录？',
                        onClick: onDelete,
                    },
                ]}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: '更多操作' }));
        const menuItem = await screen.findByText('删除记录');
        fireEvent.click(menuItem);

        // 不能静默立即执行，应弹出确认框
        expect(onDelete).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.getAllByText('确认删除这条记录？').length).toBeGreaterThan(0));
    });
});
