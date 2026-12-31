import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import UrbanDeliveryLab from '../UrbanDeliveryLab';

function ensureLocalStorage(): void {
  if (typeof (globalThis.localStorage as Storage | undefined)?.clear === 'function') return;
  const map = new Map<string, string>();
  const fake: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fake });
  Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fake });
}

describe('UrbanDeliveryLab 冒烟测试', () => {
  beforeAll(() => {
    ensureLocalStorage();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('默认展示 6 个内置城配场景，支持切换深度对比、场景解剖、素材图鉴与配置工作区', async () => {
    const user = userEvent.setup();
    render(<UrbanDeliveryLab active />);

    expect(screen.getByTestId('urban-delivery-lab')).toBeInTheDocument();
    expect(screen.getByText('快递分拨驳运')).toBeInTheDocument();
    expect(screen.getByText('商超区域统配')).toBeInTheDocument();
    expect(screen.getByText('便利店夜配')).toBeInTheDocument();
    expect(screen.getByText('前置仓极速补货')).toBeInTheDocument();
    expect(screen.getByText('快消城配 B2B')).toBeInTheDocument();
    expect(screen.getByText('餐饮生鲜 B2B')).toBeInTheDocument();

    // 切换深度对比
    await user.click(screen.getByText('深度对比'));
    expect(screen.getByText('无人车切入分段')).toBeInTheDocument();

    // 切换场景解剖
    await user.click(screen.getByText('场景解剖'));
    expect(screen.getByText('在工作区编辑')).toBeInTheDocument();

    // 切换素材图鉴
    await user.click(screen.getByText('素材图鉴'));
    expect(screen.getByText('车型模板 15')).toBeInTheDocument();

    // 切换配置工作区并新增场景
    await user.click(screen.getByText('配置工作区'));
    expect(screen.getAllByText('01 运输链路').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText('实时预览')).toBeInTheDocument();

    await user.click(screen.getByText('新增场景'));
    expect(screen.getAllByText('新场景').length).toBeGreaterThanOrEqual(1);

    // 编辑并切换到研究判断模块验证预览同步
    await user.click(screen.getByText('05 研究判断'));
    expect(screen.getByText('典型任务与定义')).toBeInTheDocument();
  });
});
