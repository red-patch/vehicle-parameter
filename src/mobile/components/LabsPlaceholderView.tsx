import React from 'react';
import type { ViewportTier } from '../hooks/useMobileViewport';
import { getLabMeta, MOBILE_LABS } from '../navigation';
import type { MobileLabId, MobileSpace } from '../storage';
import { IconAssets, IconFlask, IconSurvey } from './Icons';

interface LabsPlaceholderViewProps {
    activeLab: MobileLabId;
    tier: ViewportTier;
    switcherTrigger: React.ReactNode;
    onSelectLab: (labId: MobileLabId) => void;
    onSelectSpace: (space: MobileSpace) => void;
}

const LabsPlaceholderView: React.FC<LabsPlaceholderViewProps> = ({
    activeLab,
    tier,
    switcherTrigger,
    onSelectLab,
    onSelectSpace,
}) => {
    const meta = getLabMeta(activeLab);
    const designLabs = MOBILE_LABS.filter((l) => l.group === 'design');
    const engineeringLabs = MOBILE_LABS.filter((l) => l.group === 'engineering');

    return (
        <div className="m-lab-host">
            <header className="m-lab-host-topbar">
                <div className="m-lab-host-left">{switcherTrigger}</div>
                <div className="m-lab-host-right">
                    <span className="m-tag-mini m-tag-mini-brand">
                        {meta.batch === 1 ? '第一批接入' : '第二批接入'}
                    </span>
                </div>
            </header>

            {tier === 'compact' && meta.needsWideHint && (
                <div className="m-status-strip m-status-strip-info" role="note">
                    <span>建议展开内屏（≥640px）以获得完整画布体验</span>
                </div>
            )}

            <main className="m-content m-content-wide m-lab-placeholder-main">
                <section className="m-card m-lab-hero-card">
                    <div className="m-lab-hero-head">
                        <span className="m-lab-hero-icon">
                            <IconFlask size={20} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                            <h1 className="m-title" style={{ whiteSpace: 'normal' }}>
                                {meta.name}
                            </h1>
                            <div className="m-subtitle" style={{ marginTop: 3 }}>
                                {meta.description}
                            </div>
                        </div>
                    </div>

                    <div className="m-lab-hero-note">
                        当前为 <strong>Phase 1</strong> 移动端壳层占位视图：已就绪全屏极薄顶栏、模块切换与三态视口适配，
                        真实交互模块将在 <strong>Phase {meta.batch === 1 ? '2' : '3'}</strong> 以按需懒加载方式接入，
                        首屏核心壳保持零重依赖秒开。
                    </div>

                    <div className="m-actions-row" style={{ flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            className="m-btn m-btn-soft"
                            onClick={() => onSelectSpace('lookup')}
                        >
                            <IconAssets size={14} />
                            <span>返回查数与资料</span>
                        </button>
                        <button
                            type="button"
                            className="m-btn"
                            onClick={() => onSelectSpace('survey')}
                        >
                            <IconSurvey size={14} />
                            <span>前往现场调研</span>
                        </button>
                    </div>
                </section>

                <section className="m-lab-grid-section">
                    <div className="m-switcher-sec-label">设计与仿真（6）</div>
                    <div className="m-lab-cards-grid">
                        {designLabs.map((lab) => {
                            const active = lab.id === activeLab;
                            return (
                                <button
                                    key={lab.id}
                                    type="button"
                                    className={`m-lab-select-card ${active ? 'm-lab-select-card-active' : ''}`}
                                    onClick={() => onSelectLab(lab.id)}
                                >
                                    <div className="m-lab-select-head">
                                        <span className="m-lab-select-title">{lab.shortName}</span>
                                        <span className="m-tag-mini">
                                            {lab.batch === 1 ? '第一批' : '第二批'}
                                        </span>
                                    </div>
                                    <div className="m-subtitle">{lab.description}</div>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section className="m-lab-grid-section">
                    <div className="m-switcher-sec-label">工程与成本（2）</div>
                    <div className="m-lab-cards-grid">
                        {engineeringLabs.map((lab) => {
                            const active = lab.id === activeLab;
                            return (
                                <button
                                    key={lab.id}
                                    type="button"
                                    className={`m-lab-select-card ${active ? 'm-lab-select-card-active' : ''}`}
                                    onClick={() => onSelectLab(lab.id)}
                                >
                                    <div className="m-lab-select-head">
                                        <span className="m-lab-select-title">{lab.shortName}</span>
                                        <span className="m-tag-mini">第二批</span>
                                    </div>
                                    <div className="m-subtitle">{lab.description}</div>
                                </button>
                            );
                        })}
                    </div>
                </section>
            </main>
        </div>
    );
};

export default LabsPlaceholderView;
