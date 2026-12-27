import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BidMappingScheme } from '../../../utils/bidFieldMapping';

// 本环境里 Node 的 --localstorage-file 留了个没有 setItem 的空壳 localStorage，
// 真实 store 的 persist 写盘会抛错。zustand 的 createJSONStorage(() => localStorage)
// 在 store 创建时就解析并存下了该对象，所以必须在 import 之前替换——用 vi.hoisted。
vi.hoisted(() => {
    if (typeof (globalThis.localStorage as Storage | undefined)?.setItem !== 'function') {
        const memory = new Map<string, string>();
        const fakeStorage: Storage = {
            getItem: (k) => memory.get(k) ?? null,
            setItem: (k, v) => void memory.set(k, String(v)),
            removeItem: (k) => void memory.delete(k),
            clear: () => memory.clear(),
            key: (i) => Array.from(memory.keys())[i] ?? null,
            get length() {
                return memory.size;
            },
        };
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fakeStorage });
        Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fakeStorage });
    }
});

let currentSchemes: BidMappingScheme[] = [];

vi.mock('../../../utils/bidFieldMapping', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../utils/bidFieldMapping')>();
    return {
        ...actual,
        getBidSchemesSync: () => currentSchemes,
        saveBidMappingsConfig: vi.fn(async () => true),
        reloadBidMappings: vi.fn(async () => undefined),
    };
});

const { default: BidMappingDrawer } = await import('../BidMappingDrawer');
const { default: BidPullView } = await import('../BidPullView');
const { useVehicleStore } = await import('../../../store/vehicleStore');
const { createDefaultBidScheme } = await import('../../../utils/bidFieldMapping');

/** 按文本点按钮（规避 jsdom 对 Tailwind 任意值类 getComputedStyle 选择器报错，同时去除 antd 双字空格） */
const clickButton = (text: string) => {
    const norm = (s: string | null) => (s ?? '').replace(/\s+/g, '');
    const btn = Array.from(document.querySelectorAll('button')).find((b) => norm(b.textContent).includes(norm(text)));
    if (!btn) throw new Error(`未找到按钮：${text}`);
    fireEvent.click(btn);
};

const drawerSchemeTitle = (): string | null =>
    document.querySelector('.ant-drawer .ant-select-content-value')?.getAttribute('title') ?? null;

afterEach(() => {
    cleanup();
    useVehicleStore.setState({
        bidPullSchemeId: null,
        uploadedFiles: [],
        assetFiles: [],
        activeAssets: [],
    });
});

describe('BidMappingDrawer 方案联动与置顶', () => {
    const schemeA = createDefaultBidScheme();
    const schemeB: BidMappingScheme = {
        id: 'bid-scheme-b',
        name: '投标方案 2',
        rules: [
            { id: 'b-1', target: '字段甲', sources: [] },
            { id: 'b-2', target: '字段乙', sources: [] },
            { id: 'b-3', target: '字段丙', sources: [] },
        ],
    };

    const renderedTargets = (): string[] =>
        screen
            .getAllByPlaceholderText('投标字段名，如：外扩尺寸')
            .map((el) => (el as HTMLInputElement).value);

    beforeEach(() => {
        currentSchemes = [schemeA, schemeB];
        useVehicleStore.setState({ assetLibraryPath: '/tmp/library', bidPullSchemeId: null });
    });

    it('落在外部已选方案上，而不是列表首个方案', () => {
        useVehicleStore.setState({ bidPullSchemeId: schemeB.id });
        render(<BidMappingDrawer open onClose={() => {}} />);

        expect(renderedTargets()).toEqual(['字段甲', '字段乙', '字段丙']);
        expect(screen.getByDisplayValue('投标方案 2')).toBeTruthy();
    });

    it('外部未选方案时回退首个方案，且不回写 store', () => {
        useVehicleStore.setState({ bidPullSchemeId: null });
        render(<BidMappingDrawer open onClose={() => {}} />);

        expect(renderedTargets()).toHaveLength(13);
        expect(useVehicleStore.getState().bidPullSchemeId).toBeNull();
    });

    it('在抽屉里切换方案会同步给外部', () => {
        useVehicleStore.setState({ bidPullSchemeId: schemeB.id });
        render(<BidMappingDrawer open onClose={() => {}} />);

        fireEvent.mouseDown(screen.getByRole('combobox'));
        fireEvent.click(screen.getByTitle(`${schemeA.name}（13 项）`));

        expect(useVehicleStore.getState().bidPullSchemeId).toBe(schemeA.id);
    });

    it('点第 2 条的置顶按钮后该规则排到最前', () => {
        useVehicleStore.setState({ bidPullSchemeId: schemeB.id });
        render(<BidMappingDrawer open onClose={() => {}} />);

        expect(renderedTargets()).toEqual(['字段甲', '字段乙', '字段丙']);
        fireEvent.click(screen.getAllByTitle('置顶')[1]);
        expect(renderedTargets()).toEqual(['字段乙', '字段甲', '字段丙']);
    });

    it('首条规则的置顶按钮禁用', () => {
        useVehicleStore.setState({ bidPullSchemeId: schemeB.id });
        render(<BidMappingDrawer open onClose={() => {}} />);

        const [first, second] = screen.getAllByTitle('置顶');
        expect((first as HTMLButtonElement).disabled).toBe(true);
        expect((second as HTMLButtonElement).disabled).toBe(false);
    });
});

describe('BidMappingDrawer 新建/复制方案', () => {
    const persistedScheme = createDefaultBidScheme();

    const openDrawer = async () => {
        clickButton('管理方案');
        await waitFor(() => expect(drawerSchemeTitle()).not.toBeNull());
    };

    beforeEach(() => {
        currentSchemes = [persistedScheme];
        useVehicleStore.setState({ bidPullSchemeId: persistedScheme.id });
    });

    it('新建方案后下拉停留在新方案上（不被兜底效果弹回）', async () => {
        render(<BidPullView />);
        await openDrawer();
        expect(drawerSchemeTitle()).toBe(`${persistedScheme.name}（13 项）`);

        clickButton('新建');

        await waitFor(() => expect(drawerSchemeTitle()).toBe('投标方案 2（0 项）'));
        expect(screen.getByText('暂无字段规则，可批量添加或在下方逐条新增')).toBeTruthy();
    });

    it('复制方案后下拉停留在副本上', async () => {
        render(<BidPullView />);
        await openDrawer();

        clickButton('复制');

        await waitFor(() => expect(drawerSchemeTitle()).toBe(`${persistedScheme.name} 副本（13 项）`));
    });
});

describe('批量添加自动匹配来源', () => {
    const emptyScheme: BidMappingScheme = { id: 'bid-empty', name: '空方案', rules: [] };
    const candidates = ['外形尺寸长', '轴距', '整备质量(kg)'].map((name) => ({
        id: name,
        group: '基础信息',
        name,
        value: '1',
    }));

    const sourceValues = (): string[] =>
        Array.from(document.querySelectorAll('input.ant-select-input'))
            .map((el) => (el as HTMLInputElement).value)
            .filter(Boolean);

    const targetValues = (): string[] =>
        Array.from(document.querySelectorAll('input[placeholder^="投标字段名"]')).map(
            (el) => (el as HTMLInputElement).value
        );

    beforeEach(() => {
        currentSchemes = [emptyScheme, createDefaultBidScheme()];
        useVehicleStore.setState({
            bidPullSchemeId: emptyScheme.id,
            uploadedFiles: [{ fileName: 'pool.xlsx', rawHeaders: [], data: candidates }],
        });
    });

    it('唯一命中的字段自动绑来源；歧义字段留空待手选', async () => {
        render(<BidMappingDrawer open onClose={() => {}} />);
        await waitFor(() => expect(drawerSchemeTitle()).toBe('空方案（0 项）'));

        const textarea = document.querySelector('.ant-drawer textarea') as HTMLTextAreaElement;
        fireEvent.change(textarea, { target: { value: '轴距\n车长\n状态' } });
        clickButton('添加');

        await waitFor(() => expect(targetValues()).toEqual(['轴距', '车长', '状态']));

        expect(sourceValues()).toEqual(['轴距', '外形尺寸长']);
        expect(sourceValues()).not.toContain('整备质量(kg)');
    });
});
