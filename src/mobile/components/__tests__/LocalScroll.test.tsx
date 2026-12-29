import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CompareAddVehicleModal from '../CompareAddVehicleModal';
import GlobalQuickSearch from '../GlobalQuickSearch';
import SettingsView from '../SettingsView';
import SurveyCaptureMenu from '../SurveyCaptureMenu';

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function simulateOffset(section: HTMLElement) {
    const panel = section.closest<HTMLElement>('.m-content')!;
    panel.scrollTop = 300;
    panel.style.paddingTop = '12px';
    panel.getBoundingClientRect = () => new DOMRect(0, 80, 340, 400);
    section.getBoundingClientRect = () => new DOMRect(0, 92 - panel.scrollTop, 340, 120);
    section.scrollIntoView = vi.fn();
    return panel;
}

it('反复点连接仅复位设置正文，不向上滚动导航和文档', () => {
    render(<SettingsView device={null} connectionState="online" themePref="system" offlineEnabled={false}
        snapshots={{}} onChangeTheme={vi.fn()} onToggleOfflineEnabled={vi.fn()} onOpenSnapshot={vi.fn()}
        onRemoveSnapshot={vi.fn()} onPurgeAllSnapshots={vi.fn()} onReconnect={vi.fn()} onOpenPerfDiagnostics={vi.fn()} />);
    const target = document.getElementById('pref-0')!;
    const panel = simulateOffset(target);
    const button = screen.getByRole('button', { name: '连接' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(panel.scrollTop).toBe(0);
});

it('查看录音草稿只移动时间轴，不带动外层页面', () => {
    render(<main className="m-content">
        <SurveyCaptureMenu busy={false} starting={false} hasDraft resume={false}
            onCapturePhoto={vi.fn()} onCaptureVideo={vi.fn()} onStartRecording={vi.fn()}
            onImportGallery={vi.fn()} onImportAudio={vi.fn()} />
        <section id="survey-draft" />
    </main>);
    const target = document.getElementById('survey-draft')!;
    const panel = simulateOffset(target);
    fireEvent.click(screen.getByRole('button', { name: '查看未保存录音' }));
    expect(target.scrollIntoView).not.toHaveBeenCalled();
    expect(panel.scrollTop).toBe(0);
});

it.each(['快搜', '加车'])('%s 弹层只在打开时聚焦一次，更新数据不再抢焦点', (mode) => {
    vi.useFakeTimers();
    const focus = vi.spyOn(HTMLInputElement.prototype, 'focus');
    const panel = () => {
        const shared = {
            open: true, resolvedAssets: [], compareList: [], starred: new Set<string>(), recentAssets: [],
            onClose: vi.fn(), onToggleCompare: vi.fn(),
        };
        return mode === '加车' ? <CompareAddVehicleModal {...shared} groupName="对比 1" /> :
            <GlobalQuickSearch {...shared} announcements={[]} regulations={[]} knowledgeLoading={false}
                onEnsureKnowledgeLoaded={vi.fn()} onSelectAsset={vi.fn()} onSelectAnnouncement={vi.fn()}
                onSelectRegulation={vi.fn()} onSelectLab={vi.fn()} />;
    };
    const { rerender } = render(panel());
    vi.advanceTimersByTime(60);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    rerender(panel());
    vi.advanceTimersByTime(60);
    expect(focus).toHaveBeenCalledTimes(1);
});
