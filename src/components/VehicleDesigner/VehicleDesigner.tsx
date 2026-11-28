import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal, Tooltip, message } from 'antd';
import {
  AimOutlined,
  AppstoreOutlined,
  CarOutlined,
  ColumnWidthOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useShallow } from 'zustand/react/shallow';
import { useViewportPaneHeight } from '../../hooks/useViewportPaneHeight';
import { useVehicleStore } from '../../store/vehicleStore';
import { saveAssetFile } from '../../utils/assetManager';
import { warnLibraryPathMissing } from '../../utils/libraryPathPrompt';
import SaveAssetModal from '../AssetLibrary/SaveAssetModal';
import BottomBar from './BottomBar';
import { FrontView, SideView, TopView } from './Canvas';
import { buildAssetParametersFromDesign } from './engine/assetBridge';
import { exportDesignHtmlReport, exportDesignMarkdownReport } from './engine/designReport';
import { BODY_TYPE_META } from './engine/presets';
import CompareDrawer from './modals/CompareDrawer';
import ImportAssetModal from './modals/ImportAssetModal';
import ImportText from './modals/ImportText';
import SaveConfigModal from './modals/SaveConfigModal';
import ParameterPanel from './ParameterPanel';
import ResultPanel from './ResultPanel';
import TopBar from './TopBar';
import type { CanvasOverlays, DesignerView, SavedConfig, VehicleParams } from './types';
import { useDesignerHotkeys } from './useDesignerHotkeys';
import { useResponsiveCanvas } from './useResponsiveCanvas';
import { useSavedConfigs } from './useSavedConfigs';
import { useVehicleParams } from './useVehicleParams';

const Vehicle3D = lazy(() => import('./Vehicle3D'));

interface VehicleDesignerProps {
  /** 是否为当前可见页面（App 按顶层 activeTab 传入）；控制快捷键是否绑定 */
  active?: boolean;
}

const DEFAULT_OVERLAYS: CanvasOverlays = {
  dimensions: true,
  perception: true,
  turning: true,
  packing: true,
  battery: true,
};

/**
 * VehicleDesigner 2.0 — 面向 L4 无人车产品经理的正向概念设计与参数推演工作台
 */
const VehicleDesigner = ({ active = true }: VehicleDesignerProps) => {
  const {
    params,
    setParams,
    derived,
    healthIssues,
    recentDeltas,
    highlightedKeys,
    activeDomain,
    setActiveDomain,
    focusedParamKey,
    locateParam,
    previewChange,
    commitSlider,
    commitChange,
    handleTireChange,
    applyPreset,
    solveTargetVolume,
    applyQuickFix,
    applyAssetPatch,
    parseAndApplyConfig,
    validateImportLines,
    copyToClipboard,
    resetParams,
    undo,
    redo,
    canUndo,
    canRedo,
    pushHistory,
  } = useVehicleParams();

  const {
    savedConfigs,
    showSaveModal,
    setShowSaveModal,
    saveName,
    setSaveName,
    selectedSlots,
    saveCurrentConfig,
    restoreConfig,
    renameConfig,
    duplicateConfig,
    deleteConfig,
    exportConfigsToCSV,
    toggleSlot,
    getSlotIndex,
  } = useSavedConfigs(params);

  const { assetLibraryPath, bumpAssetVersion, addActiveAsset } = useVehicleStore(
    useShallow(s => ({
      assetLibraryPath: s.assetLibraryPath,
      bumpAssetVersion: s.bumpAssetVersion,
      addActiveAsset: s.addActiveAsset,
    })),
  );

  const { containerRef, viewDimensions } = useResponsiveCanvas();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasBoxRef = useRef<HTMLDivElement>(null);
  const paneHeight = useViewportPaneHeight(rootRef);

  const [activeView, setActiveView] = useState<DesignerView>('side');
  const [hasVisited3D, setHasVisited3D] = useState(false);
  const [overlays, setOverlays] = useState<CanvasOverlays>(DEFAULT_OVERLAYS);

  const [showTextImport, setShowTextImport] = useState(false);
  const [showAssetImport, setShowAssetImport] = useState(false);
  const [showCompareDrawer, setShowCompareDrawer] = useState(false);
  const [showSaveAssetModal, setShowSaveAssetModal] = useState(false);

  const [importText, setImportText] = useState('');
  const [parseErrors, setParseErrors] = useState<Set<number>>(new Set());

  // 3D 场景 100ms 节流
  const [params3D, setParams3D] = useState<VehicleParams>(params);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    timerRef.current = setTimeout(() => setParams3D(params), 100);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [params]);

  const groundY = Math.min(viewDimensions.height * 0.78, viewDimensions.height - 112);

  const handleViewChange = useCallback((view: DesignerView) => {
    if (view === '3d') setHasVisited3D(true);
    setActiveView(view);
  }, []);

  useDesignerHotkeys({
    enabled: active,
    onSelectView: handleViewChange,
    onUndo: undo,
    onRedo: redo,
  });

  const handleParseImport = () => {
    const result = parseAndApplyConfig(importText);
    setParseErrors(result.errorLines);
    if (result.count > 0) {
      message.success(
        `已更新 ${result.count} 个参数${result.errorLines.size > 0 ? `（${result.errorLines.size} 行未能解析）` : ''}`,
      );
      setShowTextImport(false);
    } else {
      message.warning('未识别到有效参数，请检查粘贴格式');
    }
  };

  const handleImportTextChange = (val: string) => {
    setImportText(val);
    const { errorLines } = validateImportLines(val);
    setParseErrors(errorLines);
  };

  const handleLoadConfig = (config: SavedConfig) => {
    pushHistory(params);
    restoreConfig(config, setParams);
    message.success(`已切换预览「${config.name}」`);
  };

  const toggleOverlayFlag = (key: keyof CanvasOverlays) => {
    setOverlays(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportHtml = () => {
    const svgEl = canvasBoxRef.current?.querySelector('svg');
    const svgMarkup = activeView !== '3d' && svgEl ? svgEl.outerHTML : undefined;
    exportDesignHtmlReport(
      params,
      derived,
      healthIssues,
      BODY_TYPE_META[params.bodyType].label,
      svgMarkup,
    );
  };

  const handleExportMarkdown = () => {
    exportDesignMarkdownReport(
      params,
      derived,
      healthIssues,
      BODY_TYPE_META[params.bodyType].label,
    );
  };

  const handleTriggerSaveAsset = () => {
    if (!assetLibraryPath) {
      warnLibraryPathMissing('warning');
      return;
    }
    setShowSaveAssetModal(true);
  };

  const assetDraftName = `L4概念_${BODY_TYPE_META[params.bodyType].label}`;
  const assetDraftParams = useMemo(
    () => buildAssetParametersFromDesign(params, derived, assetDraftName),
    [assetDraftName, derived, params],
  );

  const overlayChips: Array<{ key: keyof CanvasOverlays; label: string; icon: React.ReactNode }> = [
    { key: 'dimensions', label: '尺寸标注', icon: <ColumnWidthOutlined /> },
    { key: 'perception', label: '感知盲区', icon: <AimOutlined /> },
    { key: 'turning', label: '转弯轨迹', icon: <CarOutlined /> },
    { key: 'packing', label: '装载排布', icon: <AppstoreOutlined /> },
    { key: 'battery', label: '电池剖视', icon: <ThunderboltOutlined /> },
  ];

  return (
    <div
      ref={rootRef}
      className="h-full min-h-0 flex flex-col surface-container text-1 rounded-lg border border-default overflow-hidden font-sans"
      style={paneHeight ? { height: paneHeight } : undefined}
    >
      <TopBar
        activeView={activeView}
        onViewChange={handleViewChange}
        onSelectPreset={applyPreset}
        onOpenAssetImport={() => setShowAssetImport(true)}
        onOpenTextImport={() => setShowTextImport(true)}
        onOpenCompare={() => setShowCompareDrawer(true)}
        compareCount={selectedSlots.length}
        onReset={resetParams}
        onCopy={copyToClipboard}
        onExportCSV={exportConfigsToCSV}
        onExportHtmlReport={handleExportHtml}
        onExportMarkdownReport={handleExportMarkdown}
        onSaveAsAsset={handleTriggerSaveAsset}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <ParameterPanel
          params={params}
          derived={derived}
          activeDomain={activeDomain}
          onDomainChange={setActiveDomain}
          focusedParamKey={focusedParamKey}
          recentDeltas={recentDeltas}
          highlightedKeys={highlightedKeys}
          healthIssues={healthIssues}
          onPreview={previewChange}
          onCommitSlider={commitSlider}
          onCommitChange={commitChange}
          onTireChange={handleTireChange}
          onSolveTargetVolume={solveTargetVolume}
        />

        {/* 中栏工程画布 */}
        <div className="flex-1 min-w-0 surface-inset p-3 flex flex-col relative" ref={containerRef}>
          <div
            ref={canvasBoxRef}
            className="flex-1 rounded-lg border border-default overflow-hidden relative"
          >
            {/* 悬浮叠层控制胶囊 */}
            <div
              className="flex flex-wrap items-center gap-1 p-1 rounded-lg border popover-surface"
              style={{
                position: 'absolute',
                top: 10,
                left: 10,
                zIndex: 'var(--z-sticky)',
              }}
            >
              {overlayChips.map(chip => {
                const activeFlag = overlays[chip.key];
                return (
                  <Tooltip key={chip.key} title={`切换画布${chip.label}叠层`}>
                    <Button
                      size="small"
                      type={activeFlag ? 'primary' : 'text'}
                      icon={chip.icon}
                      onClick={() => toggleOverlayFlag(chip.key)}
                      style={{ fontSize: 'var(--fs-caption)', height: 24, padding: '0 8px' }}
                    >
                      {chip.label}
                    </Button>
                  </Tooltip>
                );
              })}
            </div>

            <div style={{ display: activeView === 'side' ? 'block' : 'none', width: '100%', height: '100%' }}>
              <SideView
                params={params}
                derived={derived}
                overlays={overlays}
                viewDimensions={viewDimensions}
                groundY={groundY}
                selectedSlots={selectedSlots}
              />
            </div>

            <div style={{ display: activeView === 'top' ? 'block' : 'none', width: '100%', height: '100%' }}>
              <TopView
                params={params}
                derived={derived}
                overlays={overlays}
                viewDimensions={viewDimensions}
                selectedSlots={selectedSlots}
              />
            </div>

            <div style={{ display: activeView === 'front' ? 'block' : 'none', width: '100%', height: '100%' }}>
              <FrontView
                params={params}
                derived={derived}
                overlays={overlays}
                viewDimensions={viewDimensions}
                groundY={groundY}
                selectedSlots={selectedSlots}
              />
            </div>

            <div style={{ display: activeView === '3d' ? 'block' : 'none', width: '100%', height: '100%' }}>
              {hasVisited3D && (
                <Suspense
                  fallback={
                    <div className="w-full h-full flex items-center justify-center surface-inset text-3 text-sm">
                      正在加载 3D 工程视图…
                    </div>
                  }
                >
                  <Vehicle3D params={params3D} overlays={overlays} selectedSlots={selectedSlots} />
                </Suspense>
              )}
            </div>
          </div>
        </div>

        <ResultPanel
          params={params}
          derived={derived}
          healthIssues={healthIssues}
          recentDeltas={recentDeltas}
          highlightedKeys={highlightedKeys}
          onLocateParam={locateParam}
          onApplyQuickFix={applyQuickFix}
        />
      </div>

      <BottomBar
        savedConfigs={savedConfigs}
        selectedSlots={selectedSlots}
        onLoadConfig={handleLoadConfig}
        onToggleOverlay={toggleSlot}
        onRenameConfig={renameConfig}
        onDuplicateConfig={duplicateConfig}
        onDeleteConfig={deleteConfig}
        onSaveCurrent={() => setShowSaveModal(true)}
        onOpenCompare={() => setShowCompareDrawer(true)}
        getSlotIndex={getSlotIndex}
      />

      {/* 弹窗与抽屉 */}
      <SaveConfigModal
        show={showSaveModal}
        onClose={() => setShowSaveModal(false)}
        saveName={saveName}
        onSaveNameChange={setSaveName}
        onSave={saveCurrentConfig}
      />

      <Modal
        title="粘贴参数文本批量导入"
        open={showTextImport}
        onCancel={() => setShowTextImport(false)}
        footer={null}
        destroyOnHidden
        width={420}
      >
        <div className="pt-2">
          <ImportText
            importText={importText}
            onImportTextChange={handleImportTextChange}
            onParseImport={handleParseImport}
            parseErrors={parseErrors}
          />
        </div>
      </Modal>

      <ImportAssetModal
        open={showAssetImport}
        onClose={() => setShowAssetImport(false)}
        onApply={applyAssetPatch}
      />

      <CompareDrawer
        open={showCompareDrawer}
        onClose={() => setShowCompareDrawer(false)}
        currentParams={params}
        selectedSlots={selectedSlots}
        savedConfigs={savedConfigs}
      />

      <SaveAssetModal
        visible={showSaveAssetModal}
        onClose={() => setShowSaveAssetModal(false)}
        defaultName={assetDraftName}
        defaultTags={['概念设计', 'L4无人车']}
        parameters={assetDraftParams}
        onSave={async fileName => {
          if (!assetLibraryPath) return;
          await saveAssetFile(assetLibraryPath, fileName, fileName, assetDraftParams);
          addActiveAsset(`${fileName}.json`, fileName);
          bumpAssetVersion();
          message.success(`已将概念设计「${fileName}」保存为资产草稿`);
        }}
      />
    </div>
  );
};

export default VehicleDesigner;
