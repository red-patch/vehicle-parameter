import React from 'react';
import { ConfigProvider, Empty, message, Skeleton, theme } from 'antd';
import ErrorBoundary from './components/ErrorBoundary';
import zhCN from 'antd/locale/zh_CN';
import MainLayout from './components/Layout/MainLayout';
import { ModuleActiveContext } from './hooks/useModuleActive';
import LegacyDiffPanel from './components/DiffViewer/LegacyDiffPanel';
import { useVehicleStore } from './store/vehicleStore';
import { useThemeStore } from './store/themeStore';
import { useSettingsStore, FONT_SCALE_PX } from './store/settingsStore';
import { compareSheets } from './utils/comparator';
import {
  loadLastDesktopTab,
  saveLastDesktopTab,
  WORKBENCH_TABS,
  type WorkbenchTab,
} from './utils/workspaceResume';
import { getThemeConfig } from './theme/themeConfig';
import { useShallow } from 'zustand/react/shallow';

/**
 * 全局构件默认（设计：docs/plans/2026-10-17-列表区统一设计语言-design.md §2）。
 * - 按钮不自动插空格：antd 会把两字中文按钮渲染成「查 询」，与其它按钮字距不一
 * - 空状态一律简版插画：此前 17 处大插画 + 18 处简版混用，同一个「暂无」两种分量
 * 模块级常量，避免 ConfigProvider 每次渲染拿到新对象引用
 */
const BUTTON_CONFIG = { autoInsertSpace: false } as const;
const EMPTY_CONFIG = { image: Empty.PRESENTED_IMAGE_SIMPLE };

const ParameterWorkbench = React.lazy(() => import('./components/ParameterWorkbench/ParameterWorkbench'));
const AnnouncementQuery = React.lazy(() => import('./components/AnnouncementQuery/AnnouncementQuery'));
const RegulationLibrary = React.lazy(() => import('./components/RegulationLibrary/RegulationLibrary'));
const FieldSurveyHub = React.lazy(() => import('./components/FieldSurvey/FieldSurveyHub'));
const ConfigManagerView = React.lazy(() => import('./components/SmartFiller/ConfigManagerView'));
const VehicleDesigner = React.lazy(() => import('./components/VehicleDesigner/VehicleDesigner'));
const CargoBoxLab = React.lazy(() => import('./components/CargoBoxLab/CargoBoxLab'));
const DynamicsSelection = React.lazy(() => import('./components/DynamicsSelection/DynamicsSelection'));
const BatteryRangeLab = React.lazy(() => import('./components/BatteryRangeLab/BatteryRangeLab'));
const TurningRadiusLab = React.lazy(() => import('./components/TurningRadiusLab/TurningRadiusLab'));
const DockFitLab = React.lazy(() => import('./components/DockFitLab/DockFitLab'));
const AdasScenarioLab = React.lazy(() => import('./components/AdasScenarioLab/AdasScenarioLab'));
const UrbanDeliveryLab = React.lazy(() => import('./components/UrbanDeliveryLab/UrbanDeliveryLab'));
const BomCostLab = React.lazy(() => import('./components/BomCostLab/BomCostLab'));
const StructureProcessLab = React.lazy(() => import('./components/StructureProcessLab/StructureProcessLab'));

/**
 * 顶层模块全部 memo 化：activeTab 切换时 App 重渲染只改 display 包装 div，
 * 各模块（独立订阅 store）不再被连带重渲染——这是顶部切换卡顿的主因。
 */
const MemoWorkbench: React.FC<{
  activeTab: WorkbenchTab;
  onTabChange: (key: string) => void;
}> = React.memo(({ activeTab, onTabChange }) => (
  <ParameterWorkbench activeTab={activeTab} onTabChange={onTabChange} showTabs={false} />
));

const MemoAnnouncement: React.FC<{ onOpenWorkbench?: () => void }> = React.memo(({ onOpenWorkbench }) => (
  <AnnouncementQuery onOpenWorkbench={onOpenWorkbench} />
));
const MemoRegulationLibrary = React.memo(() => <RegulationLibrary />);
const MemoFieldSurveyHub = React.memo(() => <FieldSurveyHub />);
const MemoConfigManager = React.memo(() => <ConfigManagerView />);
/** active 只在进出本页时变化：设计器的快捷键据此只在可见时绑定（见 useDesignerHotkeys） */
const MemoVehicleDesigner = React.memo(({ active }: { active: boolean }) => <VehicleDesigner active={active} />);
const MemoCargoBoxLab = React.memo(({ active }: { active: boolean }) => <CargoBoxLab active={active} />);
const MemoDynamicsSelection = React.memo(({ active }: { active: boolean }) => <DynamicsSelection active={active} />);
const MemoBatteryRangeLab = React.memo(({ active }: { active: boolean }) => <BatteryRangeLab active={active} />);
const MemoTurningRadiusLab = React.memo(({ active }: { active: boolean }) => <TurningRadiusLab active={active} />);
const MemoDockFitLab = React.memo(({ active }: { active: boolean }) => <DockFitLab active={active} />);
const MemoAdasScenarioLab = React.memo(({ active }: { active: boolean }) => <AdasScenarioLab active={active} />);
const MemoUrbanDeliveryLab = React.memo(({ active }: { active: boolean }) => <UrbanDeliveryLab active={active} />);
const MemoBomCostLab = React.memo(({ active }: { active: boolean }) => <BomCostLab active={active} />);
const MemoStructureProcessLab = React.memo(({ active, onJumpToBom }: { active: boolean; onJumpToBom: () => void }) => (
  <StructureProcessLab active={active} onJumpToBom={onJumpToBom} />
));

/**
 * 页面外边距已统一收口至 MainLayout `<main>` 的单层 `12px`（--shell-gutter），
 * 各顶层页容器只需 `h-full min-h-0 flex flex-col` 透传视口高度链，不再重复叠加 `p-4`。
 */
const PAGE_PANE_CLASS = 'vp-fade-in h-full min-h-0 flex flex-col';

const App: React.FC = () => {
  const {
    baseFile,
    targetFile,
    setDiffResult,
    compareMode,
    pendingGlobalSearch,
    pendingDynamicsTransfer,
    pendingDesignerTransfer,
    pendingTurningTransfer,
    pendingDockFitTransfer,
    pendingCargoBoxTransfer,
    pendingBatteryTransfer,
    pendingProcessGuideTransfer,
  } = useVehicleStore(useShallow(state => ({
    baseFile: state.baseFile,
    targetFile: state.targetFile,
    setDiffResult: state.setDiffResult,
    compareMode: state.compareMode,
    pendingGlobalSearch: state.pendingGlobalSearch,
    pendingDynamicsTransfer: state.pendingDynamicsTransfer,
    pendingDesignerTransfer: state.pendingDesignerTransfer,
    pendingTurningTransfer: state.pendingTurningTransfer,
    pendingDockFitTransfer: state.pendingDockFitTransfer,
    pendingCargoBoxTransfer: state.pendingCargoBoxTransfer,
    pendingBatteryTransfer: state.pendingBatteryTransfer,
    pendingProcessGuideTransfer: state.pendingProcessGuideTransfer,
  })));
  const { isDarkMode } = useThemeStore();
  const fontSize = useSettingsStore(state => state.fontSize);
  const [initialTabState] = React.useState(() => loadLastDesktopTab());
  const [activeTab, setActiveTab] = React.useState<string>(initialTabState.activeTab);
  // 工作台停留的内部 tab：切到非工作台模块时保持不变，MemoWorkbench 的 props
  // 稳定（不重渲染），回到工作台时状态原样。所有切 tab 入口都走 handleTabChange。
  const [workbenchTab, setWorkbenchTab] = React.useState<WorkbenchTab>(initialTabState.workbenchTab);
  // 顶层模块懒挂载：首次切入时才加载对应 React.lazy chunk 与挂载子树，之后保活（display:none 切换）
  const [mountedTopTabs, setMountedTopTabs] = React.useState<Set<string>>(() => {
    const initial = new Set<string>(['pool']);
    if (!(WORKBENCH_TABS as readonly string[]).includes(initialTabState.activeTab)) {
      initial.add(initialTabState.activeTab);
    }
    return initial;
  });
  React.useEffect(() => {
    saveLastDesktopTab(activeTab, workbenchTab);
  }, [activeTab, workbenchTab]);
  const handleTabChange = React.useCallback((next: string) => {
    setActiveTab(next);
    if ((WORKBENCH_TABS as readonly string[]).includes(next)) {
      setWorkbenchTab(next as WorkbenchTab);
    } else {
      setMountedTopTabs(prev => (prev.has(next) ? prev : new Set([...prev, next])));
    }
  }, []);
  const handleOpenWorkbench = React.useCallback(() => handleTabChange('pool'), [handleTabChange]);

  // 同步暗黑模式到 DOM，并立即清理 index.html 防 FOUC 写入的内联 background-color 交还 CSS 变量
  React.useEffect(() => {
    const root = document.documentElement;
    if (isDarkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.removeProperty('background-color');
  }, [isDarkMode]);

  // 同步界面字号到 DOM：驱动 index.css 的 --fs-* 变量（medium 移除属性即回默认）
  React.useEffect(() => {
    const root = document.documentElement;
    if (fontSize === 'medium') {
      root.removeAttribute('data-font-scale');
    } else {
      root.setAttribute('data-font-scale', fontSize);
    }
  }, [fontSize]);

  // 全局搜索面板（⌘K）的一次性跳转信号：切页即可，预填由各目标页自己消费
  // （pendingGlobalSearch 携带 tab + keyword，目标页 effect 读到后写入自己的搜索框并清空信号）
  React.useEffect(() => {
    if (pendingGlobalSearch) {
      handleTabChange(pendingGlobalSearch.tab);
    }
  }, [pendingGlobalSearch, handleTabChange]);

  // 整车设计 <-> 动力制动选型跨页传输信号：触发目标模块首次懒挂载与切换
  React.useEffect(() => {
    if (pendingDynamicsTransfer) {
      handleTabChange('dynamics');
    }
  }, [pendingDynamicsTransfer, handleTabChange]);

  React.useEffect(() => {
    if (pendingDesignerTransfer) {
      handleTabChange('designer');
    }
  }, [pendingDesignerTransfer, handleTabChange]);

  React.useEffect(() => {
    if (pendingTurningTransfer) {
      handleTabChange('turning');
    }
  }, [pendingTurningTransfer, handleTabChange]);

  React.useEffect(() => {
    if (pendingDockFitTransfer) {
      handleTabChange('dock-fit');
    }
  }, [pendingDockFitTransfer, handleTabChange]);

  React.useEffect(() => {
    if (pendingCargoBoxTransfer) {
      handleTabChange('cargo-box');
    }
  }, [pendingCargoBoxTransfer, handleTabChange]);

  React.useEffect(() => {
    if (pendingBatteryTransfer) {
      handleTabChange('battery');
    }
  }, [pendingBatteryTransfer, handleTabChange]);

  React.useEffect(() => {
    if (pendingProcessGuideTransfer) {
      handleTabChange('process');
    }
  }, [pendingProcessGuideTransfer, handleTabChange]);

  // Auto-run diff when both files are present or mode changes
  React.useEffect(() => {
    if (baseFile && targetFile) {
      try {
        const result = compareSheets(baseFile, targetFile, compareMode);
        setDiffResult(result);
      } catch (err) {
        console.error('Comparison error:', err);
        message.error('比对失败，请检查文件格式或数据完整性');
      }
    }
  }, [baseFile, targetFile, setDiffResult, compareMode]);

  // theme 对象必须 memo：内联字面量会让 ConfigProvider 的 context 在每次
  // activeTab 切换时变化，绕过所有子树的 React.memo 触发全应用 antd 重渲染
  const themeConfig = React.useMemo(() => ({
    ...getThemeConfig(isDarkMode, FONT_SCALE_PX[fontSize]),
    cssVar: {},
    algorithm: isDarkMode ? theme.darkAlgorithm : theme.defaultAlgorithm,
  }), [isDarkMode, fontSize]);

  return (
    <ConfigProvider
      locale={zhCN}
      theme={themeConfig}
      button={BUTTON_CONFIG}
      empty={EMPTY_CONFIG}
    >
      <ErrorBoundary>
        <MainLayout activeTab={activeTab} onTabChange={handleTabChange}>

          {/* 所有模块保持挂载，用 display:none 切换，避免顶层菜单切换的 mount/unmount 开销。
              隐藏期间量不到布局（见 hooks/useModuleActive），故把「本页可见」显式传给页面：
              按视口/容器取高度的 hook 据此在切页时重量。 */}
          <React.Suspense fallback={<Skeleton active />}>
            <ModuleActiveContext.Provider value={(WORKBENCH_TABS as readonly string[]).includes(activeTab)}>
              <div className={PAGE_PANE_CLASS} style={{ display: (WORKBENCH_TABS as readonly string[]).includes(activeTab) ? undefined : 'none' }}>
                <MemoWorkbench activeTab={workbenchTab} onTabChange={handleTabChange} />
              </div>
            </ModuleActiveContext.Provider>
          </React.Suspense>

          {/* Legacy Tabs (Hidden from Menu but logic kept for safety) */}
          {mountedTopTabs.has('diff') && (
            <React.Suspense fallback={<Skeleton active />}>
              <div className={`${PAGE_PANE_CLASS} overflow-y-auto`} style={{ display: activeTab === 'diff' ? undefined : 'none' }}>
                <LegacyDiffPanel />
              </div>
            </React.Suspense>
          )}

          {mountedTopTabs.has('announcement') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'announcement'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'announcement' ? undefined : 'none' }}>
                  <MemoAnnouncement onOpenWorkbench={handleOpenWorkbench} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('regulation') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'regulation'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'regulation' ? undefined : 'none' }}>
                  <MemoRegulationLibrary />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('field-survey') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'field-survey'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'field-survey' ? undefined : 'none' }}>
                  <MemoFieldSurveyHub />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('dict') && (
            <React.Suspense fallback={<Skeleton active />}>
              <div className={`${PAGE_PANE_CLASS} overflow-y-auto`} style={{ display: activeTab === 'dict' ? undefined : 'none' }}>
                <MemoConfigManager />
              </div>
            </React.Suspense>
          )}

          {mountedTopTabs.has('designer') && (
            <React.Suspense fallback={<Skeleton active />}>
              <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'designer' ? undefined : 'none' }}>
                <MemoVehicleDesigner active={activeTab === 'designer'} />
              </div>
            </React.Suspense>
          )}

          {mountedTopTabs.has('cargo-box') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'cargo-box'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'cargo-box' ? undefined : 'none' }}>
                  <MemoCargoBoxLab active={activeTab === 'cargo-box'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('dynamics') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'dynamics'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'dynamics' ? undefined : 'none' }}>
                  <MemoDynamicsSelection active={activeTab === 'dynamics'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('battery') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'battery'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'battery' ? undefined : 'none' }}>
                  <MemoBatteryRangeLab active={activeTab === 'battery'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('turning') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'turning'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'turning' ? undefined : 'none' }}>
                  <MemoTurningRadiusLab active={activeTab === 'turning'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('dock-fit') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'dock-fit'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'dock-fit' ? undefined : 'none' }}>
                  <MemoDockFitLab active={activeTab === 'dock-fit'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('adas-scenario') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'adas-scenario'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'adas-scenario' ? undefined : 'none' }}>
                  <MemoAdasScenarioLab active={activeTab === 'adas-scenario'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('urban-delivery') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'urban-delivery'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'urban-delivery' ? undefined : 'none' }}>
                  <MemoUrbanDeliveryLab active={activeTab === 'urban-delivery'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('bom') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'bom'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'bom' ? undefined : 'none' }}>
                  <MemoBomCostLab active={activeTab === 'bom'} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

          {mountedTopTabs.has('process') && (
            <React.Suspense fallback={<Skeleton active />}>
              <ModuleActiveContext.Provider value={activeTab === 'process'}>
                <div className={PAGE_PANE_CLASS} style={{ display: activeTab === 'process' ? undefined : 'none' }}>
                  <MemoStructureProcessLab active={activeTab === 'process'} onJumpToBom={() => handleTabChange('bom')} />
                </div>
              </ModuleActiveContext.Provider>
            </React.Suspense>
          )}

        </MainLayout>
      </ErrorBoundary>
    </ConfigProvider>
  );
};

export default App;
