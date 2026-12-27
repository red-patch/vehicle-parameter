import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 本环境里 Node 的 --localstorage-file 留了个没有 setItem 的空壳 localStorage，
// settingsStore 的 persist 写盘会抛错。zustand 的 createJSONStorage(() => localStorage)
// 在 store 创建时就解析并存下该对象，所以必须在 import 之前替换——用 vi.hoisted。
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

const { useSettingsStore } = await import('../../../store/settingsStore');

// 各 section 依赖的 store：给最小可用的 mock，避免把真实 persist / Tauri 逻辑拉进 jsdom。
vi.mock('../../../store/themeStore', () => ({
    useThemeStore: () => ({
        isDarkMode: false,
        followSystem: true,
        setDarkMode: vi.fn(),
        setFollowSystem: vi.fn(),
        toggleDarkMode: vi.fn(),
    }),
}));

const vehicleState = { assetLibraryPath: null as string | null, setAssetLibraryPath: vi.fn() };
vi.mock('../../../store/vehicleStore', () => ({
    useVehicleStore: (selector: (s: typeof vehicleState) => unknown) => selector(vehicleState),
}));

const regulationState = { rootPath: '', setRootPath: vi.fn(), load: vi.fn() };
vi.mock('../../../store/regulationStore', () => ({
    useRegulationStore: (selector: (s: typeof regulationState) => unknown) => selector(regulationState),
}));

import SettingsModal from '../SettingsModal';
import { formatAppVersion, formatDesktopBuildBadge } from '../../../constants/app';
import { version as pkgVersion } from '../../../../package.json';

/** 每个用例前把 store 复位——SettingsModal 直接读它，不通过 props */
function resetStore() {
    useSettingsStore.setState({
        isOpen: false,
        activeSection: 'appearance',
        fontSize: 'medium',
    });
}

describe('SettingsModal', () => {
    beforeEach(resetStore);
    afterEach(cleanup);

    it('isOpen 为 false 时不渲染内容', () => {
        render(<SettingsModal />);
        expect(screen.queryByText('路径与位置')).not.toBeInTheDocument();
    });

    it('打开后默认展示外观分类，可切到其他分类', () => {
        useSettingsStore.setState({ isOpen: true, activeSection: 'appearance' });
        render(<SettingsModal />);

        // 左导航六个分类都在
        expect(screen.getByRole('tab', { name: /外观/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /路径与位置/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /快捷键/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /手机查看/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Agent 接入/ })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /数据与危险操作/ })).toBeInTheDocument();

        // 默认在外观：主题单选可见
        expect(screen.getByText('主题')).toBeInTheDocument();

        // 切到快捷键分类：注册表渲染出「全局」分组
        fireEvent.click(screen.getByRole('tab', { name: /快捷键/ }));
        expect(useSettingsStore.getState().activeSection).toBe('shortcuts');
        expect(screen.getByText('全局')).toBeInTheDocument();

        // 切到 Agent 接入分类：一句话安装提示词卡片出现
        fireEvent.click(screen.getByRole('tab', { name: /Agent 接入/ }));
        expect(useSettingsStore.getState().activeSection).toBe('agent');
        expect(screen.getByText('一句话给其他 Agent 安装')).toBeInTheDocument();

        // 切到数据分类：危险操作按钮出现
        fireEvent.click(screen.getByRole('tab', { name: /数据与危险操作/ }));
        expect(useSettingsStore.getState().activeSection).toBe('data');
        expect(screen.getByRole('button', { name: /重置本地数据/ })).toBeInTheDocument();
    });

    it('Cmd/Ctrl + , 打开面板', () => {
        render(<SettingsModal />);
        expect(useSettingsStore.getState().isOpen).toBe(false);

        fireEvent.keyDown(window, { key: ',', metaKey: true });
        expect(useSettingsStore.getState().isOpen).toBe(true);
    });

    it('macOS 菜单事件 open-settings 打开面板并支持直达指定分区', async () => {
        // 模拟 Tauri：__TAURI_INTERNALS__ 存在时 useSettingsHotkey 才去订阅事件
        (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {};

        let handler: ((event?: { payload?: unknown }) => void) | undefined;
        vi.doMock('@tauri-apps/api/event', () => ({
            listen: vi.fn(async (_event: string, cb: (event?: { payload?: unknown }) => void) => {
                handler = cb;
                return () => {};
            }),
        }));

        const { default: Modal } = await import('../SettingsModal');
        render(<Modal />);

        // 等 useEffect 中的动态 import 完成订阅
        await vi.waitFor(() => expect(handler).toBeTypeOf('function'));
        handler?.();
        expect(useSettingsStore.getState().isOpen).toBe(true);
        expect(useSettingsStore.getState().activeSection).toBe('appearance');

        useSettingsStore.setState({ isOpen: false, activeSection: 'appearance' });
        handler?.({ payload: 'mobile' });
        expect(useSettingsStore.getState().isOpen).toBe(true);
        expect(useSettingsStore.getState().activeSection).toBe('mobile');

        delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
        vi.doUnmock('@tauri-apps/api/event');
    });

    it('formatAppVersion 带 commit 时显示短哈希，空 commit 时回退为纯版本号', () => {
        expect(formatAppVersion('4.16.0', '329a5ba')).toBe('v4.16.0 (329a5ba)');
        expect(formatAppVersion('4.16.0', '  329a5ba  ')).toBe('v4.16.0 (329a5ba)');
        expect(formatAppVersion('4.16.0', '')).toBe('v4.16.0');
    });

    it('formatDesktopBuildBadge 带 buildId 时显示构建号，空值时回退纯版本号', () => {
        expect(formatDesktopBuildBadge('4.17.0', '1227-1600')).toBe('v4.17.0 · 1227-1600');
        expect(formatDesktopBuildBadge('4.17.0', '  1227-1600.1  ')).toBe('v4.17.0 · 1227-1600.1');
        expect(formatDesktopBuildBadge('4.17.0', '')).toBe('v4.17.0');
    });

    it('侧栏底栏渲染格式化后的版本号', () => {
        useSettingsStore.setState({ isOpen: true, activeSection: 'appearance' });
        render(<SettingsModal />);
        expect(screen.getByText(formatAppVersion(pkgVersion))).toBeInTheDocument();
    });
});
