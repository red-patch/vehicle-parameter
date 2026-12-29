import React from 'react';
import { Modal, Tooltip } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import { version } from '../../../package.json';
import { APP_NAME, APP_TAGLINE, formatAppVersion } from '../../constants/app';
import { useDesktopBuildId } from '../../hooks/useDesktopBuildId';
import { useSettingsStore } from '../../store/settingsStore';
import { SETTINGS_SECTIONS } from './sections';
import { useSettingsHotkey } from './useSettingsHotkey';
import AppearanceSection from './sections/AppearanceSection';
import PathsSection from './sections/PathsSection';
import RegulationOcrSection from './sections/RegulationOcrSection';
import MobileSection from './sections/MobileSection';
import AgentSection from './sections/AgentSection';
import ShortcutsSection from './sections/ShortcutsSection';
import DataSection from './sections/DataSection';

/**
 * 设置面板（设计文档 §2 Q2：居中贴边双栏 Modal，左导航 + 右内容）。
 *
 * 开合由 `settingsStore.isOpen` 单点驱动；三个入口（⌘, / macOS 菜单事件 /
 * 侧栏底部齿轮按钮）都只调 `store.open()`。快捷键监听也挂在这里，因为面板常驻
 * 挂载（`MainLayout` 中），生命周期比任何单个入口长。
 */
const SettingsModal: React.FC = () => {
    const isOpen = useSettingsStore(s => s.isOpen);
    const close = useSettingsStore(s => s.close);
    const activeSection = useSettingsStore(s => s.activeSection);
    const setActiveSection = useSettingsStore(s => s.setActiveSection);
    const desktopBuildId = useDesktopBuildId();

    useSettingsHotkey();

    const activeMeta = React.useMemo(
        () => SETTINGS_SECTIONS.find(s => s.key === activeSection) ?? SETTINGS_SECTIONS[0],
        [activeSection],
    );

    const content = React.useMemo(() => {
        switch (activeSection) {
            case 'appearance': return <AppearanceSection />;
            case 'paths': return <PathsSection />;
            case 'regulationOcr': return <RegulationOcrSection />;
            case 'mobile': return <MobileSection />;
            case 'agent': return <AgentSection />;
            case 'shortcuts': return <ShortcutsSection />;
            case 'data': return <DataSection />;
            default: return null;
        }
    }, [activeSection]);

    return (
        <Modal
            title={null}
            open={isOpen}
            onCancel={close}
            footer={null}
            closable={false}
            centered
            width={760}
            destroyOnHidden
            rootClassName="vp-flush-modal"
            styles={{ container: { padding: 0, overflow: 'hidden' }, body: { padding: 0 } }}
        >
            <div className="flex h-[560px] max-h-[82vh] surface-container">
                {/* 左侧导航栏（贴边贯通，采用第二中性层 surface-sidebar） */}
                <aside className="w-[192px] shrink-0 border-r border-default surface-sidebar flex flex-col justify-between">
                    <div className="p-2.5 flex flex-col gap-1">
                        <div className="px-2.5 pt-2 pb-2 text-title font-semibold text-1">
                            设置
                        </div>
                        <nav
                            role="tablist"
                            aria-label="设置分类"
                            className="flex flex-col gap-0.5"
                        >
                            {SETTINGS_SECTIONS.map(section => {
                                const active = section.key === activeSection;
                                return (
                                    <button
                                        key={section.key}
                                        type="button"
                                        role="tab"
                                        aria-selected={active}
                                        onClick={() => setActiveSection(section.key)}
                                        className={`vp-pressable w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left text-body ${
                                            active
                                                ? 'text-1 font-medium bg-brand-weak'
                                                : 'text-2 hover:text-1 hover:bg-surface-hover'
                                        }`}
                                    >
                                        <span className={`text-[14px] shrink-0 ${active ? 'text-brand' : 'text-3'}`}>
                                            {section.icon}
                                        </span>
                                        <span className="truncate">{section.label}</span>
                                    </button>
                                );
                            })}
                        </nav>
                    </div>

                    <div className="px-4 py-3 border-t border-default text-caption text-3 flex flex-col gap-0.5">
                        <Tooltip placement="right" mouseEnterDelay={0.5} title={APP_TAGLINE}>
                            <div className="truncate font-medium text-2">{APP_NAME}</div>
                        </Tooltip>
                        <div className="font-mono tabular-nums truncate" title={formatAppVersion(version)}>
                            {formatAppVersion(version)}
                        </div>
                        {desktopBuildId && (
                            <div className="font-mono tabular-nums truncate">
                                构建 {desktopBuildId}
                            </div>
                        )}
                        <div className="tabular-nums">© {new Date().getFullYear()} 计皓琛</div>
                    </div>
                </aside>

                {/* 右侧内容区：固定页头 + 独立滚动内容 */}
                <div className="flex-1 min-w-0 flex flex-col surface-container">
                    <header className="h-[52px] shrink-0 px-6 border-b border-default flex items-center justify-between gap-3">
                        <div key={activeSection} className="min-w-0 flex items-baseline gap-2.5 vp-fade-in">
                            <h2 className="m-0 text-title font-semibold text-1 shrink-0">
                                {activeMeta.label}
                            </h2>
                            <span className="text-aux text-3 truncate">
                                {activeMeta.subtitle}
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={close}
                            aria-label="关闭设置"
                            className="vp-pressable w-7 h-7 rounded-md shrink-0 inline-flex items-center justify-center text-3 hover:text-1 hover:bg-surface-hover"
                        >
                            <CloseOutlined className="text-[12px]" />
                        </button>
                    </header>

                    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
                        <div key={activeSection} className="vp-section-enter">
                            {content}
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
};

export default SettingsModal;
