import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// zustand persist 依赖 localStorage；本环境 Node 的 --localstorage-file 桩缺 setItem，
// 且必须早于 store 的 import 生效 → 用 vi.hoisted 提升到 import 之前。
vi.hoisted(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
            setItem: (k: string, v: string) => { store.set(k, String(v)); },
            removeItem: (k: string) => { store.delete(k); },
            clear: () => { store.clear(); },
            key: (i: number) => Array.from(store.keys())[i] ?? null,
            get length() { return store.size; },
        },
    });
});

import RegulationLibrary from '../RegulationLibrary';
import { useRegulationStore } from '../../../store/regulationStore';
import { useVehicleStore } from '../../../store/vehicleStore';

const ASSET_ROOT = '/tmp/vpw-root';
const DERIVED_REG_ROOT = '/tmp/vpw-root/法规标准';

const seed = (over: Partial<ReturnType<typeof useRegulationStore.getState>> = {}) => {
    useVehicleStore.setState({ assetLibraryPath: ASSET_ROOT });
    useRegulationStore.setState({
        rootPath: DERIVED_REG_ROOT,
        legacyRootPath: null,
        sidecar: {
            version: '1.0',
            rootPath: DERIVED_REG_ROOT,
            records: [
                {
                    version: '1.0',
                    standardNo: 'GB 44495', year: '2024', title: '汽车整车信息安全技术要求',
                    level: '国标', domains: ['安全'], publishedAt: '2024-08-23', effectiveAt: '2026-01-01',
                    status: '现行', statusOverridden: false, replaces: [], note: '',
                    fileName: 'GB44495-2024.pdf', fileSize: 1024, textLayer: 'has',
                    fileMissing: false, notDownloaded: false, knowledgeCards: [],
                    updatedAt: '2026-01-01T00:00:00Z',
                },
            ],
            vocab: { levels: ['国标', '行标'], domains: ['安全', '环保'] },
            sites: [],
            ignoredFiles: [],
        },
        scan: { rootExists: true, records: [], unregistered: [], sidecarExists: true, ignoredCount: 0 },
        loading: false,
        error: null,
        ...over,
    });
};

afterEach(() => {
    cleanup();
    useVehicleStore.setState({ assetLibraryPath: null });
    useRegulationStore.setState({ rootPath: '', legacyRootPath: null, scan: null, error: null });
});

describe('法规标准 工具条与统一根目录', () => {
    it('用 ListToolbar 作外壳，副标题显示派生后的 {资产库}/法规标准 路径', () => {
        seed();
        const { container } = render(<RegulationLibrary />);
        const bar = container.querySelector('.surface-container.border.rounded-lg');
        expect(bar).not.toBeNull();
        expect(bar!.querySelector('[data-slot="list-title"]')?.textContent).toBe('法规标准');
        expect(bar!.querySelector('[data-slot="list-count"]')?.textContent).toBe('1');
        expect(bar!.querySelector('[data-slot="list-subtitle"]')?.textContent).toContain(DERIVED_REG_ROOT);
    });

    it('未配置资产库目录时展示统一引导空态与「去设置」入口', () => {
        useVehicleStore.setState({ assetLibraryPath: null });
        useRegulationStore.setState({ rootPath: '', scan: null, error: null });
        render(<RegulationLibrary />);
        expect(screen.getByText('还没有设置资产库目录')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: '去设置' })).toBeInTheDocument();
    });

    it('检测到历史独立目录时展示一次性安全迁移横幅', () => {
        seed({ legacyRootPath: '/Users/ethan/old-reg-lib' });
        render(<RegulationLibrary />);
        expect(screen.getByText(/检测到旧版独立法规标准库目录/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /一键迁移到根目录/ })).toBeInTheDocument();
    });

    it('搜索走 SearchInput，全仓不再有 Input.Search（控件唯一形态）', () => {
        seed();
        render(<RegulationLibrary />);
        expect(screen.queryByText('搜索：')).toBeNull();
        const icon = document.querySelector('.ant-input-affix-wrapper .anticon-search');
        expect(icon).not.toBeNull();
    });

    it('层级与状态用 FacetChips，不再用 Checkbox.Group（规范禁项）', () => {
        seed();
        const { container } = render(<RegulationLibrary />);
        expect(screen.getAllByText('层级：').length).toBeGreaterThan(0);
        expect(screen.getAllByText('状态：').length).toBeGreaterThan(0);
        expect(container.querySelectorAll('.ant-tag.chip-md').length).toBeGreaterThan(0);
        expect(container.querySelector('.ant-checkbox-group')).toBeNull();
    });

    it('标题行无 primary——本页主任务是浏览治理（§5.1 Q19）', () => {
        seed();
        const { container } = render(<RegulationLibrary />);
        const bar = container.querySelector('.surface-container.border.rounded-lg');
        const head = bar!.children[0];
        expect(head.querySelectorAll('.ant-btn-primary')).toHaveLength(0);
    });

    it('工具栏提供导入法规与国标核验，移除冗余保存按钮，刷新为纯图标按钮', () => {
        seed();
        const { container } = render(<RegulationLibrary />);
        const bar = container.querySelector('.surface-container.border.rounded-lg');
        const head = bar!.children[0];
        expect(head.textContent).toContain('导入法规');
        expect(head.textContent).toContain('核验国标');
        expect(head.textContent).not.toContain('保存');
        expect(head.textContent).not.toContain('选择目录');
        expect(head.querySelector('button[aria-label="更多操作"]')).not.toBeNull();
        const reloadBtn = head.querySelector('.anticon-reload')!.closest('button')!;
        expect(reloadBtn.textContent ?? '').not.toContain('刷新');
    });

    it('列表行内提供快捷打开原件与复制 PDF 文件按钮（RowActions）', () => {
        seed();
        render(<RegulationLibrary />);
        expect(screen.getByRole('button', { name: '打开原件' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /复制 PDF 文件/ })).toBeInTheDocument();
    });
});
