import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Tabs, Skeleton } from 'antd';
import { DatabaseOutlined, DiffOutlined, FormOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import AssetPoolLayout from './AssetPool/AssetPoolLayout';
import { useViewportPaneHeight } from '../../hooks/useViewportPaneHeight';
import { useModuleActive } from '../../hooks/useModuleActive';
import AssetDataSynchronizer from './AssetDataSynchronizer';
import type { RepairSourceModule } from '../../types';

const CompareView = React.lazy(() => import('./CompareView'));
const SmartFillView = React.lazy(() => import('./SmartFillView'));
const DataPurifyView = React.lazy(() => import('../DataPurify/DataPurifyView'));

type WorkbenchTabKey = 'pool' | 'compare' | 'fill' | 'purify';

const repairModuleTabMap: Record<RepairSourceModule, string> = {
    compare: 'compare',
    smart_fill: 'fill',
    multi_vehicle: 'fill',
};

interface ParameterWorkbenchProps {
    activeTab?: WorkbenchTabKey;
    onTabChange?: (key: WorkbenchTabKey) => void;
    showTabs?: boolean;
}

/**
 * 资产管理三栏（设计文档 2026-10-13-asset-panel-redesign-v2）：
 * 左导航（240px）+ 中列表（弹性）+ 右购物车（300px）。
 *
 * 视口锁高（设计 2026-10-01 §3.1，V2 重构时丢失、此处恢复）：
 * 外壳 MainLayout 是 min-h-screen 整页滚动，高度链在 Content 处断开；
 * 这里把面板钉在视口内，让“筛选条/列表头固定、仅列表内部滚动”成立。
 */
const PoolPane: React.FC<{ active: boolean; onGoCompare: () => void; onGoFill: () => void }> = React.memo(({ active, onGoCompare, onGoFill }) => {
    const paneRef = useRef<HTMLDivElement>(null);
    const paneHeight = useViewportPaneHeight(paneRef);
    return (
        <div ref={paneRef} className="h-full" style={paneHeight ? { height: paneHeight } : undefined}>
            <AssetPoolLayout active={active} onGoCompare={onGoCompare} onGoFill={onGoFill} />
        </div>
    );
});

const ComparePane: React.FC<{ onGoRepair: () => void; onGoPool: () => void }> = React.memo(({ onGoRepair, onGoPool }) => (
    <React.Suspense fallback={<Skeleton active />}>
        <CompareView onGoRepair={onGoRepair} onGoPool={onGoPool} />
    </React.Suspense>
));

const SmartFillPane: React.FC<{ onGoRepair: () => void; onGoPool: () => void }> = React.memo(({ onGoRepair, onGoPool }) => (
    <React.Suspense fallback={<Skeleton active />}>
        <SmartFillView onGoRepair={onGoRepair} onGoPool={onGoPool} />
    </React.Suspense>
));

const PurifyPane: React.FC<{ onReturnToSource: (sourceModule: RepairSourceModule) => void; onGoPool: () => void }> = React.memo(({ onReturnToSource, onGoPool }) => (
    <React.Suspense fallback={<Skeleton active />}>
        <DataPurifyView onReturnToSource={onReturnToSource} onGoPool={onGoPool} />
    </React.Suspense>
));

const ParameterWorkbench: React.FC<ParameterWorkbenchProps> = ({
    activeTab: controlledActiveTab,
    onTabChange,
    showTabs = true,
}) => {
    const [innerActiveTab, setInnerActiveTab] = useState<WorkbenchTabKey>('pool');
    const [mountedTabs, setMountedTabs] = useState<Set<string>>(new Set(['pool'])); // 懒挂载：只渲染激活过的 tab
    const moduleActive = useModuleActive();

    const activeTab = controlledActiveTab ?? innerActiveTab;
    const isPoolActive = moduleActive && activeTab === 'pool';
    // useCallback 稳定引用：下游 items/pane 的 memo 依赖链才不会每次 render 失效
    const setActiveTab = useCallback((next: WorkbenchTabKey) => {
        onTabChange?.(next);
        if (controlledActiveTab === undefined) {
            setInnerActiveTab(next);
        }
    }, [onTabChange, controlledActiveTab]);

    const handleGoRepair = useCallback(() => setActiveTab('purify'), [setActiveTab]);
    const handleReturnToModule = useCallback(
        (sourceModule: RepairSourceModule) => {
            setActiveTab(repairModuleTabMap[sourceModule] as WorkbenchTabKey);
        },
        [setActiveTab],
    );
    const handleGoCompare = useCallback(() => setActiveTab('compare'), [setActiveTab]);
    const handleGoFill = useCallback(() => setActiveTab('fill'), [setActiveTab]);
    const handleGoPool = useCallback(() => setActiveTab('pool'), [setActiveTab]);

    const items: { key: WorkbenchTabKey; label: React.ReactNode; children: React.ReactNode }[] = useMemo(() => [
        {
            key: 'pool',
            label: <span className="flex items-center gap-1.5"><DatabaseOutlined /> 车型资产</span>,
            children: <PoolPane active={isPoolActive} onGoCompare={handleGoCompare} onGoFill={handleGoFill} />
        },
        {
            key: 'compare',
            label: <span className="flex items-center gap-1.5"><DiffOutlined /> 版本对比</span>,
            children: <ComparePane onGoRepair={handleGoRepair} onGoPool={handleGoPool} />
        },
        {
            key: 'fill',
            label: <span className="flex items-center gap-1.5"><FormOutlined /> 智能填报</span>,
            children: <SmartFillPane onGoRepair={handleGoRepair} onGoPool={handleGoPool} />
        },
        {
            key: 'purify',
            label: <span className="flex items-center gap-1.5"><SafetyCertificateOutlined /> 数据体检与修复</span>,
            children: <PurifyPane onReturnToSource={handleReturnToModule} onGoPool={handleGoPool} />
        }
        // 注意：只让 PoolPane 感知 isPoolActive（其余 pane memo 依赖保持稳定，不随切页重建）
    ], [isPoolActive, handleGoRepair, handleReturnToModule, handleGoCompare, handleGoFill, handleGoPool]);

    // 懒挂载：激活过的 tab 才渲染，之后保活
    React.useEffect(() => {
        setMountedTabs(prev => {
            if (prev.has(activeTab)) return prev;
            return new Set([...prev, activeTab]);
        });
    }, [activeTab]);

    return (
        <div className="h-full min-h-0 flex flex-col surface-layout">
            <AssetDataSynchronizer />
            {showTabs ? (
                <>
                    <div className="mb-3">
                        <h1 className="text-[28px] font-bold text-1 m-0">参数工作台</h1>
                    </div>
                    <Tabs
                        activeKey={activeTab}
                        onChange={(key) => setActiveTab(key as WorkbenchTabKey)}
                        className="parameter-workbench-tabs"
                        destroyInactiveTabPane={false}
                        items={items}
                    />
                </>
            ) : (
                // 子模块嵌入模式：懒挂载，首次激活后保活；h-full min-h-0 flex flex-col 延续完整高度链
                items.map(item => mountedTabs.has(item.key) ? (
                    <div key={item.key} className="h-full min-h-0 flex flex-col vp-fade-in" style={{ display: item.key === activeTab ? undefined : 'none' }}>
                        {item.children}
                    </div>
                ) : null)
            )}
        </div>
    );
};

export default ParameterWorkbench;
