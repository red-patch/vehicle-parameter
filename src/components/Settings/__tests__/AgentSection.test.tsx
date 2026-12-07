import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const copyMock = vi.fn(async (_text: string) => true);
vi.mock('../../../utils/mobileAccessInfo', async () => {
    const actual = await vi.importActual<typeof import('../../../utils/mobileAccessInfo')>(
        '../../../utils/mobileAccessInfo',
    );
    return {
        ...actual,
        copyPlainText: copyMock,
    };
});

const vehicleState = { assetLibraryPath: '/Users/ethan/车型数据库' as string | null };
vi.mock('../../../store/vehicleStore', () => ({
    useVehicleStore: (selector: (s: typeof vehicleState) => unknown) => selector(vehicleState),
}));

const { useSettingsStore } = await import('../../../store/settingsStore');
const { default: AgentSection } = await import('../sections/AgentSection');

describe('AgentSection', () => {
    beforeEach(() => {
        useSettingsStore.setState({ mcpRepoPath: '/Users/ethan/code/vehicle-parameter' });
        copyMock.mockClear();
    });

    afterEach(cleanup);

    it('renders one-line prompt and copies it on primary button click', async () => {
        render(<AgentSection />);
        expect(screen.getByText('一句话给其他 Agent 安装')).toBeInTheDocument();
        expect(screen.getByText(/权限模式为「严格只读」/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /复制一句话安装提示词/ }));
        await vi.waitFor(() => expect(copyMock).toHaveBeenCalledTimes(1));
        expect(copyMock.mock.calls[0]?.[0]).toContain('/Users/ethan/code/vehicle-parameter/mcp/dist/vpw-mcp.mjs');
    });

    it('updates prompt when switching governance scope and enforces read-only on remote mode', () => {
        render(<AgentSection />);

        fireEvent.click(screen.getByText('含软退役 Tier 1+2'));
        expect(screen.getByText(/--governance-scope tier1,tier2/)).toBeInTheDocument();
        expect(screen.getByText(/6 道防误删护栏/)).toBeInTheDocument();

        fireEvent.click(screen.getByText('远程只读'));
        expect(screen.getByText(/远程模式依据 ADR-0004 强制严格只读/)).toBeInTheDocument();
        expect(screen.getByText(/禁止加 --allow-governance/)).toBeInTheDocument();
    });

    it('persists repoPath changes to settingsStore', () => {
        render(<AgentSection />);
        const input = screen.getByPlaceholderText(/例如 \/Users/);
        fireEvent.change(input, { target: { value: '/tmp/new-vpw' } });
        expect(useSettingsStore.getState().mcpRepoPath).toBe('/tmp/new-vpw');
    });
});
