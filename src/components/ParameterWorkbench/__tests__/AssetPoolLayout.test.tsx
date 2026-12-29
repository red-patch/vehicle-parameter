import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// zustand persist 依赖 localStorage；本环境 Node 的 --localstorage-file 桩缺 setItem，
// 且必须早于 vehicleStore 的 import 生效 → 用 vi.hoisted 提升到 import 之前。
const memLocalStorage = vi.hoisted(() => {
    const store = new Map<string, string>();
    const impl = {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); },
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        get length() { return store.size; },
    };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: impl });
    return impl;
});

const files = new Map<string, string>();
let libSeq = 0;
let LIB = '/lib-0';

vi.mock('@tauri-apps/plugin-fs', () => ({
    readTextFile: vi.fn(async (path: string) => {
        if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
        return files.get(path)!;
    }),
    writeTextFile: vi.fn(async (path: string, content: string) => { files.set(path, content); }),
    exists: vi.fn(async (path: string) => files.has(path) || path === LIB),
    readDir: vi.fn(async (path: string) => Array.from(files.keys())
        .filter(p => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
        .map(p => ({ name: p.slice(path.length + 1), isDirectory: false, isFile: true }))),
    remove: vi.fn(async (path: string) => { files.delete(path); }),
    rename: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
}));

vi.mock('@tauri-apps/api/path', () => ({
    join: vi.fn(async (...p: string[]) => p.join('/').replace(/\/+/g, '/')),
}));

import AssetPoolLayout from '../AssetPool/AssetPoolLayout';
import { useVehicleStore } from '../../../store/vehicleStore';
import { buildVehicleInstanceKey } from '../../../utils/vehicleInstance';

const cardFor = (fileName: string) =>
    document.querySelector(`[data-asset-file="${fileName}"]`);

const keyOf = (fileName: string, productName: string) =>
    buildVehicleInstanceKey('asset', fileName, productName);

const beginTestLib = () => {
    libSeq += 1;
    LIB = `/lib-${libSeq}`;
    files.clear();
};

const resetStore = () => {
    vi.clearAllMocks();
    memLocalStorage.clear();
    useVehicleStore.setState({
        assetLibraryPath: LIB,
        assetVersion: libSeq,
        assetTagGroupsVersion: libSeq,
        activeAssets: [],
        selectedProductNames: [],
        currentCompareProducts: [],
        currentPurifyProduct: null,
        currentSmartFillProduct: null,
    });
};

// 卸载组件树并让出一个 check 阶段，防止异步 effect 在 jsdom 销毁后触发 React 19 Scheduler 报错
afterEach(async () => {
    cleanup();
    await new Promise<void>(resolve => {
        const realSetImmediate = (globalThis as { setImmediate?: (cb: () => void) => unknown }).setImmediate;
        if (realSetImmediate) realSetImmediate(resolve);
        else setTimeout(resolve, 0);
    });
});

describe('批量字段维护写受控属性：词表归一与就地收词', () => {
    const seed = () => {
        beginTestLib();
        files.set(`${LIB}/a.json`, JSON.stringify({
            productName: 'A 车型',
            parameters: [{ id: 'g::整车生产企业', group: 'g', name: '整车生产企业', value: '' }],
        }));
        files.set(`${LIB}/_asset_tags.json`, JSON.stringify({}));
    };

    const openFieldEditor = async () => {
        render(<AssetPoolLayout />);
        await waitFor(() => expect(cardFor('a.json')).toBeTruthy());
        fireEvent.click(await screen.findByLabelText('展开导航'));
        fireEvent.click(await screen.findByText('治理体检'));
        await waitFor(() => expect(screen.getByText(/打开批量字段维护/)).toBeInTheDocument());
        fireEvent.click(screen.getByText(/打开批量字段维护/));
        await waitFor(() => expect(document.querySelector('.ant-drawer .ant-table')).toBeTruthy());
        await new Promise(r => setTimeout(r, 100));
    };

    const enterManufacturerAndSave = async (value: string) => {
        const drawer = document.querySelector('.ant-drawer') as HTMLElement;
        const fieldSelect = drawer.querySelector('.ant-select') as HTMLElement;
        fireEvent.mouseDown(within(fieldSelect).getByRole('combobox'));
        const opt = Array.from(document.querySelectorAll('.ant-select-item-option'))
            .find(o => o.textContent === '主机厂');
        expect(opt).toBeTruthy();
        fireEvent.click(opt!);

        const valueCombo = drawer.querySelectorAll('.ant-select')[1];
        const valueInput = valueCombo.querySelector('input') as HTMLInputElement;
        fireEvent.change(valueInput, { target: { value } });
        await new Promise(r => setTimeout(r, 50));

        const saveBtn = Array.from(drawer.querySelectorAll('button'))
            .find(b => (b.textContent || '').includes('预览并保存')) as HTMLButtonElement | undefined;
        expect(saveBtn?.disabled).toBe(false);
        fireEvent.click(saveBtn!);
        await waitFor(() => expect(files.get(`${LIB}/_facet_values.json`)).toBeTruthy());
    };

    const savedManufacturer = () =>
        JSON.parse(files.get(`${LIB}/_facet_values.json`)!).assetLevel['a.json']?.manufacturer;

    const vocabManufacturers = () =>
        JSON.parse(files.get(`${LIB}/_facet_vocab.json`)!).manufacturer as { name: string }[];

    beforeEach(() => {
        seed();
        resetStore();
    });

    it('输入词表别名时落盘的是规范名，不是原文', async () => {
        await openFieldEditor();
        await enterManufacturerAndSave('上汽大通');
        expect(savedManufacturer()).toBe('上汽大通汽车有限公司');
    });

    it('输入词表外新值时就地收词', async () => {
        await openFieldEditor();
        await enterManufacturerAndSave('新主机厂XYZ');
        expect(savedManufacturer()).toBe('新主机厂XYZ');
        expect(vocabManufacturers().some(e => e.name === '新主机厂XYZ')).toBe(true);
    });
});

describe('资产池空状态', () => {
    beforeEach(() => {
        beginTestLib();
        files.set(`${LIB}/a.json`, JSON.stringify({
            productName: 'A 车型', parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '1980' }],
        }));
        files.set(`${LIB}/b.json`, JSON.stringify({
            productName: 'B 车型', parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '2100' }],
        }));
        files.set(`${LIB}/_asset_tags.json`, JSON.stringify({ 'a.json': ['已有标签'] }));
        resetStore();
    });

    it('状态筛选筛空时提示「没有匹配的资产」而非「资产库空空如也」，并可一键清除筛选', async () => {
        render(<AssetPoolLayout />);
        await waitFor(() => expect(cardFor('a.json')).toBeTruthy());

        fireEvent.click(screen.getByText('状态'));
        fireEvent.click(await screen.findByText('已废弃'));

        await waitFor(() => expect(screen.getByText('没有匹配的资产')).toBeInTheDocument());
        expect(screen.queryByText(/空空如也/)).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
        await waitFor(() => expect(cardFor('a.json')).toBeTruthy());
        expect(cardFor('b.json')).toBeTruthy();
    });
});

describe('浮动购物车一键清空', () => {
    beforeEach(() => {
        beginTestLib();
        files.set(`${LIB}/a.json`, JSON.stringify({
            productName: 'A 车型', parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '1980' }],
        }));
        files.set(`${LIB}/b.json`, JSON.stringify({
            productName: 'B 车型', parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '2100' }],
        }));
        resetStore();
    });

    it('胶囊上有清空入口，点一次即清空工作集', async () => {
        useVehicleStore.setState({
            activeAssets: ['a.json', 'b.json'],
            selectedProductNames: [keyOf('a.json', 'A 车型'), keyOf('b.json', 'B 车型')],
            currentCompareProducts: [keyOf('a.json', 'A 车型')],
        });
        render(<AssetPoolLayout />);

        const clearButton = await screen.findByRole('button', { name: '清空工作集' });
        expect(screen.getByText('2 台车')).toBeInTheDocument();

        fireEvent.click(clearButton);

        const state = useVehicleStore.getState();
        expect(state.selectedProductNames).toEqual([]);
        expect(state.activeAssets).toEqual([]);
        expect(state.currentCompareProducts).toEqual([]);
        await waitFor(() => expect(screen.queryByText('2 台车')).toBeNull());
    });

    it('清空后可在 toast 里撤销，工作集原样恢复', async () => {
        const keys = [keyOf('a.json', 'A 车型'), keyOf('b.json', 'B 车型')];
        useVehicleStore.setState({ activeAssets: ['a.json', 'b.json'], selectedProductNames: keys });
        render(<AssetPoolLayout />);

        fireEvent.click(await screen.findByRole('button', { name: '清空工作集' }));
        expect(useVehicleStore.getState().selectedProductNames).toEqual([]);

        fireEvent.click(await screen.findByRole('button', { name: '撤销' }));
        expect(useVehicleStore.getState().selectedProductNames).toEqual(keys);
        expect(useVehicleStore.getState().activeAssets).toEqual(['a.json', 'b.json']);
    });

    it('无选中时胶囊不渲染（清空入口只在有内容时存在）', async () => {
        render(<AssetPoolLayout />);
        await waitFor(() => expect(cardFor('a.json')).toBeTruthy());
        expect(screen.queryByRole('button', { name: '清空工作集' })).toBeNull();
    });

    it('胶囊上的「去对比」点一次即同步工作集并直达对比（无需先展开浮层）', async () => {
        const keys = [keyOf('a.json', 'A 车型'), keyOf('b.json', 'B 车型')];
        useVehicleStore.setState({
            activeAssets: ['a.json', 'b.json'],
            selectedProductNames: keys,
            currentCompareProducts: [keyOf('a.json', 'A 车型')],
        });
        const onGoCompare = vi.fn();
        render(<AssetPoolLayout onGoCompare={onGoCompare} />);

        const goCompareBtn = await screen.findByRole('button', { name: '去对比' });
        fireEvent.click(goCompareBtn);

        expect(onGoCompare).toHaveBeenCalledTimes(1);
        expect(useVehicleStore.getState().currentCompareProducts).toEqual(keys);
    });
});

describe('批量打标签后的列表回显', () => {
    const applyTag = (tag: string) => {
        const input = screen.getByPlaceholderText(/回车应用到已选/);
        fireEvent.change(input, { target: { value: tag } });
        fireEvent.keyDown(input, { key: 'Enter' });
    };

    beforeEach(() => {
        beginTestLib();
        files.set(`${LIB}/a.json`, JSON.stringify({
            productName: 'A 车型', parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '1980' }],
        }));
        files.set(`${LIB}/b.json`, JSON.stringify({
            productName: 'B 车型', parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '2100' }],
        }));
        files.set(`${LIB}/_asset_tags.json`, JSON.stringify({ 'a.json': ['已有标签'] }));
        resetStore();
    });

    it('应用标签后，卡片立即显示新标签（无需刷新）', async () => {
        render(<AssetPoolLayout />);

        await waitFor(() => expect(cardFor('a.json')).toBeTruthy());
        fireEvent.contextMenu(cardFor('a.json') as HTMLElement);
        fireEvent.click(await screen.findByText('批量选择'));

        await waitFor(() => expect(screen.getByText(/^已选 1 \/ 2$/)).toBeInTheDocument());
        applyTag('公告数据');

        await waitFor(() => {
            const stored = JSON.parse(files.get(`${LIB}/_asset_tags.json`)!);
            expect(stored['a.json']).toContain('公告数据');
        });

        await waitFor(() => {
            expect(within(cardFor('a.json') as HTMLElement).getByText('公告数据')).toBeInTheDocument();
        });
    });
});

describe('组头「对比本组」', () => {
    const A = 'V6E 宁德时代新能源科技股份有限公司 41.86 AAA111 Ⅱ.json';
    const B = 'V6E 宁德时代新能源科技股份有限公司 41.86 BBB222 Ⅱ.json';

    beforeEach(() => {
        beginTestLib();
        files.set(`${LIB}/${A}`, JSON.stringify({
            productName: 'V6E 宁德时代新能源科技股份有限公司 41.86 AAA111 Ⅱ',
            parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '1980' }],
        }));
        files.set(`${LIB}/${B}`, JSON.stringify({
            productName: 'V6E 宁德时代新能源科技股份有限公司 41.86 BBB222 Ⅱ',
            parameters: [{ id: 'g::整备质量', group: 'g', name: '整备质量', value: '2100' }],
        }));
        resetStore();
    });

    it('把组内文件加入工作集，并切到对比页', async () => {
        const onGoCompare = vi.fn();
        render(<AssetPoolLayout onGoCompare={onGoCompare} />);

        const entry = await screen.findByLabelText('对比本组');
        fireEvent.click(entry);

        await waitFor(() => expect(onGoCompare).toHaveBeenCalledTimes(1));

        const state = useVehicleStore.getState();
        const keys = [
            keyOf(A, 'V6E 宁德时代新能源科技股份有限公司 41.86 AAA111 Ⅱ'),
            keyOf(B, 'V6E 宁德时代新能源科技股份有限公司 41.86 BBB222 Ⅱ'),
        ];
        expect(state.activeAssets.sort()).toEqual([A, B].sort());
        expect(state.selectedProductNames.sort()).toEqual(keys.sort());
        expect(state.currentCompareProducts.sort()).toEqual(keys.sort());
    });
});
