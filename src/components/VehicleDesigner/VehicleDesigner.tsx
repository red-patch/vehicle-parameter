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
import { buildDockFitTransferFromDesigner } from '../../utils/dockFit/assetBridge';
import { buildCargoTransferFromDesigner } from '../../utils/cargoBox/bridge';
import { exportDesignHtmlReport, exportDesignMarkdownReport } from './engine/designReport';
import { evaluateHealth } from './engine/healthChecks';
import { mapDesignerToDynamics, resolveDesignerTransferPatch } from '../DynamicsSelection/engine/designerBridge';
import { BODY_TYPE_META } from './engine/presets';
import CompareDrawer from './modals/CompareDrawer';
import ImportAssetModal from './modals/ImportAssetModal';
import ImportText from './modals/ImportText';
import SaveConfigModal from './modals/SaveConfigModal';
import ParameterPanel from './ParameterPanel';
import ResultPanel from './ResultPanel';
import { useSensorBlindSpot } from './sensorKit/useSensorBlindSpot';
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
    recentDeltas,
    highlightedKeys,
    activeDomain,
    setActiveDomain,
    focusedParamKey,
    locateParam,
    isDragging,
    previewChange,
    commitSlider,
    commitChange,
    previewSensorKit,
    commitSensorKit,
    handleTireChange,
    applyPreset,
    solveTargetVolume,
    applyQuickFix,
    applyAssetPatch,
    applyDynamicsTransferPatch,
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

  const {
    assetLibraryPath,
    bumpAssetVersion,
    addActiveAsset,
    pendingDesignerTransfer,
    setPendingDesignerTransfer,
    setPendingDynamicsTransfer,
    setLatestDesignerSnapshot,
    setPendingTurningTransfer,
    setLatestTurningSnapshot,
    setPendingDockFitTransfer,
    setLatestDockFitSnapshot,
    setPendingCargoBoxTransfer,
    setLatestCargoBoxSnapshot,
  } = useVehicleStore(
    useShallow(s => ({
      assetLibraryPath: s.assetLibraryPath,
      bumpAssetVersion: s.bumpAssetVersion,
      addActiveAsset: s.addActiveAsset,
      pendingDesignerTransfer: s.pendingDesignerTransfer,
      setPendingDesignerTransfer: s.setPendingDesignerTransfer,
      setPendingDynamicsTransfer: s.setPendingDynamicsTransfer,
      setLatestDesignerSnapshot: s.setLatestDesignerSnapshot,
      setPendingTurningTransfer: s.setPendingTurningTransfer,
      setLatestTurningSnapshot: s.setLatestTurningSnapshot,
      setPendingDockFitTransfer: s.setPendingDockFitTransfer,
      setLatestDockFitSnapshot: s.setLatestDockFitSnapshot,
      setPendingCargoBoxTransfer: s.setPendingCargoBoxTransfer,
      setLatestCargoBoxSnapshot: s.setLatestCargoBoxSnapshot,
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

  // 双层解耦多传感器盲区仿真引擎
  const {
    activeKit,
    hudState,
    updateHud,
    focusedCompareId,
    setFocusedCompareId,
    canonicalSummary,
    canonicalFrontBlindSpotM,
    hudGrid,
    hudSummary,
    sideSliceGrid,
    compareGrids,
  } = useSensorBlindSpot({
    params,
    selectedSlots,
    isDragging,
    needSideSlice: activeView === 'side' && overlays.perception,
  });

  const effectiveDerived = useMemo(
    () => ({
      ...derived,
      frontBlindSpotM: canonicalFrontBlindSpotM,
    }),
    [derived, canonicalFrontBlindSpotM],
  );

  const effectiveHealthIssues = useMemo(
    () => evaluateHealth(params, effectiveDerived, canonicalSummary.occlusionDiagnostics),
    [params, effectiveDerived, canonicalSummary.occlusionDiagnostics],
  );

  const handleSelectSensorFromView = useCallback(
    (sensorId: string | null) => {
      updateHud({ selectedSensorId: sensorId });
      if (sensorId) setActiveDomain('perception');
    },
    [updateHud, setActiveDomain],
  );

  // 3D 场景 100ms 节流
  const [params3D, setParams3D] = useState<VehicleParams>(params);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    timerRef.current = setTimeout(() => setParams3D(params), 100);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [params]);

  useEffect(() => {
    setLatestDesignerSnapshot(
      mapDesignerToDynamics(params, effectiveDerived, `整车设计·${BODY_TYPE_META[params.bodyType].label}`),
    );
    setLatestTurningSnapshot({
      name: `整车设计·${BODY_TYPE_META[params.bodyType].label}`,
      wheelbaseM: parseFloat((params.wheelbase / 1000).toFixed(3)),
      trackWidthM: parseFloat((params.trackWidth / 1000).toFixed(3)),
      frontOverhangM: parseFloat((params.chassisOverhangFront / 1000).toFixed(3)),
      rearOverhangM: parseFloat((effectiveDerived.effectiveRearOverhang / 1000).toFixed(3)),
      bodyWidthM: parseFloat((params.overallWidth / 1000).toFixed(3)),
      tireWidthM: parseFloat((effectiveDerived.tireWidth / 1000).toFixed(3)),
      maxSteerAngleDeg: params.maxSteerAngleDeg,
      isFourWheelSteer: params.isFourWheelSteer,
    });
    setLatestDockFitSnapshot(
      buildDockFitTransferFromDesigner(
        params,
        effectiveDerived,
        `整车设计·${BODY_TYPE_META[params.bodyType].label}`,
      ),
    );
    setLatestCargoBoxSnapshot(
      buildCargoTransferFromDesigner(
        params,
        `整车设计·${BODY_TYPE_META[params.bodyType].label}`,
      ),
    );
  }, [params, effectiveDerived, setLatestDesignerSnapshot, setLatestTurningSnapshot, setLatestDockFitSnapshot, setLatestCargoBoxSnapshot]);

  useEffect(() => {
    if (!pendingDesignerTransfer) return;
    const isPatchMode = pendingDesignerTransfer.mode === 'patch';
    const resolved = resolveDesignerTransferPatch(params, effectiveDerived, pendingDesignerTransfer);
    applyDynamicsTransferPatch(resolved.finalPatch, pendingDesignerTransfer.sourceLabel);
    const sourceName = pendingDesignerTransfer.sourceLabel || (isPatchMode ? '转弯半径研究' : '动力制动选型');
    message.success(
      `已从${sourceName}${isPatchMode ? '局部回写' : '同步'} ${resolved.appliedFieldLabels.length} 项参数${resolved.tireSpecCleared ? '（已清除不匹配的轮胎规格文本）' : ''}`,
    );
    if (pendingDesignerTransfer.ignoredNotes && pendingDesignerTransfer.ignoredNotes.length > 0) {
      message.info(`未同步的扩展字段已保留原值：${pendingDesignerTransfer.ignoredNotes.join('、')}`, 5);
    }
    if (resolved.curbWeightWarning) {
      message.warning(resolved.curbWeightWarning, 5);
    }
    setPendingDesignerTransfer(null);
  }, [pendingDesignerTransfer, params, effectiveDerived, applyDynamicsTransferPatch, setPendingDesignerTransfer]);

  const handleSendToDynamics = useCallback(() => {
    setPendingDynamicsTransfer(
      mapDesignerToDynamics(params, effectiveDerived, `整车设计·${BODY_TYPE_META[params.bodyType].label}`),
    );
  }, [params, effectiveDerived, setPendingDynamicsTransfer]);

  const handleSendToTurning = useCallback(() => {
    setPendingTurningTransfer({
      name: `整车设计·${BODY_TYPE_META[params.bodyType].label}`,
      wheelbaseM: parseFloat((params.wheelbase / 1000).toFixed(3)),
      trackWidthM: parseFloat((params.trackWidth / 1000).toFixed(3)),
      frontOverhangM: parseFloat((params.chassisOverhangFront / 1000).toFixed(3)),
      rearOverhangM: parseFloat((derived.effectiveRearOverhang / 1000).toFixed(3)),
      bodyWidthM: parseFloat((params.overallWidth / 1000).toFixed(3)),
      tireWidthM: parseFloat((derived.tireWidth / 1000).toFixed(3)),
      maxSteerAngleDeg: params.maxSteerAngleDeg,
      isFourWheelSteer: params.isFourWheelSteer,
    });
  }, [params, derived, setPendingTurningTransfer]);

  const handleSendToDockFit = useCallback(() => {
    setPendingDockFitTransfer(
      buildDockFitTransferFromDesigner(
        params,
        effectiveDerived,
        `整车设计·${BODY_TYPE_META[params.bodyType].label}`,
      ),
    );
  }, [params, effectiveDerived, setPendingDockFitTransfer]);

  const handleSendToCargoBox = useCallback(() => {
    setPendingCargoBoxTransfer(
      buildCargoTransferFromDesigner(
        params,
        `整车设计·${BODY_TYPE_META[params.bodyType].label}`,
      ),
    );
  }, [params, setPendingCargoBoxTransfer]);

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
      effectiveDerived,
      effectiveHealthIssues,
      BODY_TYPE_META[params.bodyType].label,
      svgMarkup,
    );
  };

  const handleExportMarkdown = () => {
    exportDesignMarkdownReport(
      params,
      effectiveDerived,
      effectiveHealthIssues,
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
    () => buildAssetParametersFromDesign(params, effectiveDerived, assetDraftName),
    [assetDraftName, effectiveDerived, params],
  );

  const overlayChips: Array<{ key: keyof CanvasOverlays; label: string; tip: string; icon: React.ReactNode }> = [
    { key: 'dimensions', label: '尺寸标注', tip: '在画布中显示整车长宽高、轴距与离地间隙标注', icon: <ColumnWidthOutlined /> },
    { key: 'perception', label: '感知盲区', tip: '显示激光雷达与传感器的近场感知盲区', icon: <AimOutlined /> },
    { key: 'turning', label: '转弯轨迹', tip: '叠加显示当前转向角下的最小转弯圆弧', icon: <CarOutlined /> },
    { key: 'packing', label: '装载排布', tip: '显示货箱内标准托盘或包裹的排布示意', icon: <AppstoreOutlined /> },
    { key: 'battery', label: '电池剖视', tip: '透视底盘电池包布置位置与离地间隙', icon: <ThunderboltOutlined /> },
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
        onSendToDynamics={handleSendToDynamics}
        onSendToTurning={handleSendToTurning}
        onSendToDockFit={handleSendToDockFit}
        onSendToCargoBox={handleSendToCargoBox}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <ParameterPanel
          params={params}
          derived={effectiveDerived}
          activeDomain={activeDomain}
          onDomainChange={setActiveDomain}
          focusedParamKey={focusedParamKey}
          recentDeltas={recentDeltas}
          highlightedKeys={highlightedKeys}
          healthIssues={effectiveHealthIssues}
          onPreview={previewChange}
          onCommitSlider={commitSlider}
          onCommitChange={commitChange}
          onTireChange={handleTireChange}
          onSolveTargetVolume={solveTargetVolume}
          selectedSensorId={hudState.selectedSensorId}
          onSelectSensor={id => updateHud({ selectedSensorId: id })}
          onPreviewSensorKit={previewSensorKit}
          onCommitSensorKit={commitSensorKit}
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
                  <Tooltip key={chip.key} mouseEnterDelay={0.5} title={chip.tip}>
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
                derived={effectiveDerived}
                overlays={overlays}
                viewDimensions={viewDimensions}
                groundY={groundY}
                selectedSlots={selectedSlots}
                sideSliceGrid={sideSliceGrid}
                activeKit={activeKit}
                evalHeightM={hudState.evalHeightM}
                selectedSensorId={hudState.selectedSensorId}
                onSelectSensor={handleSelectSensorFromView}
              />
            </div>

            <div style={{ display: activeView === 'top' ? 'block' : 'none', width: '100%', height: '100%' }}>
              <TopView
                params={params}
                derived={effectiveDerived}
                overlays={overlays}
                viewDimensions={viewDimensions}
                selectedSlots={selectedSlots}
                blindSpotGrid={hudGrid}
                activeKit={activeKit}
                selectedSensorId={hudState.selectedSensorId}
                onSelectSensor={handleSelectSensorFromView}
              />
            </div>

            <div style={{ display: activeView === 'front' ? 'block' : 'none', width: '100%', height: '100%' }}>
              <FrontView
                params={params}
                derived={effectiveDerived}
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
                  <Vehicle3D
                    params={params3D}
                    overlays={overlays}
                    selectedSlots={selectedSlots}
                    hudState={hudState}
                    onUpdateHud={updateHud}
                    compareGrids={compareGrids}
                    focusedCompareId={focusedCompareId}
                    onChangeFocusedCompareId={setFocusedCompareId}
                  />
                </Suspense>
              )}
            </div>
          </div>
        </div>

        <ResultPanel
          params={params}
          derived={effectiveDerived}
          healthIssues={effectiveHealthIssues}
          recentDeltas={recentDeltas}
          highlightedKeys={highlightedKeys}
          onLocateParam={locateParam}
          onApplyQuickFix={applyQuickFix}
          hudSummary={hudSummary}
          canonicalSummary={canonicalSummary}
          evalHeightM={hudState.evalHeightM}
          onSelectSensor={handleSelectSensorFromView}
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
