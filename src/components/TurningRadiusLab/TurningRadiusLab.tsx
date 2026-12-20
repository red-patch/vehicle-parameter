import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Collapse,
  Input,
  InputNumber,
  Modal,
  Radio,
  Segmented,
  Slider,
  Tooltip,
  message,
} from 'antd';
import {
  CopyOutlined,
  DownloadOutlined,
  FileImageOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from '@ant-design/icons';
import {
  TURNING_PRESETS,
  calculateTurningGeometry,
  createPresetVehicle,
  solveFrontAngleFromRadius,
  type EnvelopeMode,
  type InputMode,
  type SteeringArchitecture,
  type TurningPresetId,
  type TurningVehicleInput,
} from '../../utils/turningGeometry';
import { parseTireDetails } from '../../utils/tireParser';
import type { ExtractedTurningAsset, FieldSource, NominalRadiusType } from '../../utils/assetGeometryBridge';
import { useThemeStore } from '../../store/themeStore';
import { useVehicleStore, type TurningTransferPayload } from '../../store/vehicleStore';
import { runTurningHealthCheck } from './turningHealthCheck';
import TurningTopBar from './TurningTopBar';
import TurningKpiBar from './TurningKpiBar';
import TurningGuideDrawer from './TurningGuideDrawer';
import TurningCanvas, { type TurningCanvasLayers } from './TurningCanvas';
import ReverseSolverPanel from './ReverseSolverPanel';
import VehicleSlotBar from './VehicleSlotBar';
import AssetImportModal from './AssetImportModal';
import ComparisonPanel from './ComparisonPanel';
import SchemeManagerModal from './SchemeManagerModal';
import {
  deleteTurningScheme,
  loadTurningSchemes,
  saveTurningScheme,
  type TurningSchemeSnapshot,
} from './schemeStorage';
import {
  buildTurningMarkdownReport,
  downloadTurningMarkdown,
  exportTurningCanvasPng,
} from './exportUtils';
import {
  COMPETITOR_COLORS,
  PRIMARY_COLOR,
  SCENARIO_META,
  type EvaluatedTurningSlot,
  type TurningScenario,
  type TurningSlotConfig,
} from './types';

interface TurningRadiusLabProps {
  active: boolean;
}

type MainViewKey = 'canvas' | 'comparison';

interface SliderNumberRowProps {
  label: string;
  source?: FieldSource;
  value: number;
  min: number;
  sliderMax: number;
  inputMax?: number;
  step: number;
  unit: string;
  precision?: number;
  onChange: (val: number) => void;
}

const SliderNumberRow: React.FC<SliderNumberRowProps> = ({
  label,
  source,
  value,
  min,
  sliderMax,
  inputMax,
  step,
  unit,
  precision = 3,
  onChange,
}) => (
  <div className="flex flex-col gap-0.5 py-1">
    <div className="flex items-center justify-between gap-2 text-caption">
      <span className="text-2 truncate flex items-center gap-1" title={label}>
        <span>{label}</span>
        {source === 'estimated' && (
          <Tooltip title="按车型族群规则估算，手动修改后自动清除">
            <span className="px-1 rounded surface-inset text-3 text-caption leading-4">估</span>
          </Tooltip>
        )}
        {source === 'derived' && (
          <Tooltip title="由车长/轴距或标称转弯半径精确反算">
            <span className="px-1 rounded surface-inset text-3 text-caption leading-4">推</span>
          </Tooltip>
        )}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <InputNumber
          size="small"
          min={min}
          max={inputMax ?? sliderMax}
          step={step}
          precision={precision}
          value={value}
          style={{ width: 78 }}
          onChange={(v) => {
            if (typeof v === 'number' && Number.isFinite(v)) onChange(v);
          }}
        />
        <span className="text-3 w-6 text-left">{unit}</span>
      </div>
    </div>
    <Slider
      min={min}
      max={sliderMax}
      step={step}
      value={Math.min(Math.max(value, min), sliderMax)}
      tooltip={{ open: false }}
      style={{ margin: '2px 2px 3px' }}
      onChange={(v) => onChange(v)}
    />
  </div>
);

const createInitialPrimarySlot = (): TurningSlotConfig => ({
  id: 'primary',
  role: 'primary',
  color: PRIMARY_COLOR,
  visible: true,
  input: createPresetVehicle('unmanned_campus'),
  fieldSources: {},
  nominalTurningRadiusM: null,
  nominalRadiusType: 'wheel_outer',
  nominalSteerWarning: null,
  missingRequired: [],
});

const applyPayloadToInput = (
  base: TurningVehicleInput,
  payload: TurningTransferPayload,
): TurningVehicleInput => ({
  ...base,
  name: payload.name || base.name,
  wheelbaseM: payload.wheelbaseM ?? base.wheelbaseM,
  frontTrackM: payload.trackWidthM ?? base.frontTrackM,
  rearTrackM: payload.trackWidthM ?? base.rearTrackM,
  frontOverhangM: payload.frontOverhangM ?? base.frontOverhangM,
  rearOverhangM: payload.rearOverhangM ?? base.rearOverhangM,
  bodyWidthM: payload.bodyWidthM ?? base.bodyWidthM,
  tireWidthM: payload.tireWidthM ?? base.tireWidthM,
  inputMode: 'pm_estimate',
  steeringArch: payload.isFourWheelSteer ? '4ws_opposite' : '2ws',
  frontSteerDeg: payload.maxSteerAngleDeg ?? base.frontSteerDeg,
  rearSteerDeg: payload.isFourWheelSteer
    ? -(payload.maxSteerAngleDeg ?? base.frontSteerDeg)
    : 0,
});

const TurningRadiusLab: React.FC<TurningRadiusLabProps> = ({ active }) => {
  const { isDarkMode } = useThemeStore();
  const setPendingTurningTransfer = useVehicleStore((s) => s.setPendingTurningTransfer);
  const setPendingDesignerTransfer = useVehicleStore((s) => s.setPendingDesignerTransfer);
  const latestTurningSnapshot = useVehicleStore((s) => s.latestTurningSnapshot);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [slots, setSlots] = useState<TurningSlotConfig[]>(() => [createInitialPrimarySlot()]);
  const [editingSlotId, setEditingSlotId] = useState<string>('primary');
  const [sidebarTab, setSidebarTab] = useState<'params' | 'solver'>('params');
  const [mainView, setMainView] = useState<MainViewKey>('canvas');
  const [scenario, setScenario] = useState<TurningScenario>('icr');
  const [roadWidthM, setRoadWidthM] = useState<number>(7.5);
  const [filletRadiusM, setFilletRadiusM] = useState<number>(0);
  const [envelopeMode, setEnvelopeMode] = useState<EnvelopeMode>('safety');
  const [tireSpecText, setTireSpecText] = useState('195/70R15LT');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [schemeModalOpen, setSchemeModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [collapseKeys, setCollapseKeys] = useState<string[]>(['geometry', 'steering']);
  const [schemes, setSchemes] = useState<TurningSchemeSnapshot[]>(() => loadTurningSchemes());
  const [layers, setLayers] = useState<TurningCanvasLayers>({
    ackermannRays: true,
    regulationRing: true,
    safetyRing: true,
    tailSwing: true,
  });

  const slotsRef = useRef(slots);
  useEffect(() => {
    slotsRef.current = slots;
  }, [slots]);

  const applyDesignerPayload = useCallback(
    (payload: TurningTransferPayload, target: 'primary' | 'competitor') => {
      if (target === 'primary') {
        setSlots((prev) =>
          prev.map((slot) =>
            slot.id !== 'primary'
              ? slot
              : {
                  ...slot,
                  fieldSources: {},
                  missingRequired: [],
                  nominalTurningRadiusM: null,
                  nominalSteerWarning: null,
                  input: applyPayloadToInput(slot.input, payload),
                },
          ),
        );
        setEditingSlotId('primary');
        message.success('已从整车设计带入主车几何参数');
        return;
      }

      setSlots((prev) => {
        const comps = prev.filter((s) => s.role === 'competitor');
        if (comps.length >= 3) {
          message.warning('竞品槽位已满（最多 3 台）');
          return prev;
        }
        const usedColors = new Set(comps.map((c) => c.color));
        const nextColor = COMPETITOR_COLORS.find((c) => !usedColors.has(c)) ?? COMPETITOR_COLORS[0];
        const newId = `comp-${Date.now()}`;
        setEditingSlotId(newId);
        return [
          ...prev,
          {
            id: newId,
            role: 'competitor',
            color: nextColor,
            visible: true,
            input: applyPayloadToInput(createPresetVehicle('unmanned_campus'), payload),
            fieldSources: {},
            nominalTurningRadiusM: null,
            nominalRadiusType: 'wheel_outer',
            nominalSteerWarning: null,
            missingRequired: [],
          },
        ];
      });
      message.success('已从整车设计加入竞品对比槽位');
    },
    [],
  );

  useEffect(() => {
    const consumeTransfer = (payload: TurningTransferPayload | null) => {
      if (!payload) return;
      setPendingTurningTransfer(null);
      const currentPrimary = slotsRef.current[0];
      const hasManualEdits = Object.values(currentPrimary.fieldSources).includes('manual');
      if (!hasManualEdits) {
        applyDesignerPayload(payload, 'primary');
        return;
      }

      Modal.confirm({
        title: '主车已有未保存的手动编辑',
        content: `收到来自「${payload.name || '整车设计'}」的几何参数，请选择导入方式：`,
        okText: '覆盖主车',
        cancelText: '取消',
        footer: (_, { OkBtn, CancelBtn }) => (
          <>
            <CancelBtn />
            <Button
              onClick={() => {
                Modal.destroyAll();
                applyDesignerPayload(payload, 'competitor');
              }}
            >
              加入对比槽位
            </Button>
            <OkBtn />
          </>
        ),
        onOk: () => applyDesignerPayload(payload, 'primary'),
      });
    };

    const initial = useVehicleStore.getState().pendingTurningTransfer;
    if (initial) {
      queueMicrotask(() => consumeTransfer(useVehicleStore.getState().pendingTurningTransfer));
    }

    return useVehicleStore.subscribe((state, prevState) => {
      if (state.pendingTurningTransfer && state.pendingTurningTransfer !== prevState.pendingTurningTransfer) {
        consumeTransfer(state.pendingTurningTransfer);
      }
    });
  }, [setPendingTurningTransfer, applyDesignerPayload]);

  const evaluatedSlots = useMemo<EvaluatedTurningSlot[]>(
    () => slots.map((slot) => ({ slot, result: calculateTurningGeometry(slot.input) })),
    [slots],
  );

  const primaryEval = evaluatedSlots[0];
  const editingEval =
    evaluatedSlots.find((item) => item.slot.id === editingSlotId) ?? evaluatedSlots[0];
  const editingSlot = editingEval.slot;
  const input = editingSlot.input;
  const result = editingEval.result;

  const healthChecks = useMemo(
    () => runTurningHealthCheck({ input, result, envelopeMode }),
    [input, result, envelopeMode],
  );

  const presetDefaults = (TURNING_PRESETS[input.presetId] ?? TURNING_PRESETS.generic).defaults;
  const safetyModifiedCount = [
    Math.abs(input.sideProtrusionM - presetDefaults.sideProtrusionM) > 1e-4,
    Math.abs(input.safetyMarginM - presetDefaults.safetyMarginM) > 1e-4,
    input.regVehicleClass !== presetDefaults.regVehicleClass,
  ].filter(Boolean).length;

  const updateEditingSlot = (updater: (slot: TurningSlotConfig) => TurningSlotConfig) => {
    setSlots((prev) => prev.map((s) => (s.id === editingSlot.id ? updater(s) : s)));
  };

  const updateField = <K extends keyof TurningVehicleInput>(key: K, val: TurningVehicleInput[K]) => {
    updateEditingSlot((slot) => ({
      ...slot,
      input: { ...slot.input, [key]: val },
      fieldSources: { ...slot.fieldSources, [key]: 'manual' },
      missingRequired: slot.missingRequired.filter((m) => {
        if (key === 'wheelbaseM' && m === '轴距') return false;
        if (key === 'bodyWidthM' && m === '车身宽度') return false;
        return true;
      }),
    }));
  };

  const handlePresetChange = (presetId: TurningPresetId) => {
    updateEditingSlot((slot) => ({
      ...slot,
      input: createPresetVehicle(presetId),
      fieldSources: {},
      nominalTurningRadiusM: null,
      nominalSteerWarning: null,
      missingRequired: [],
    }));
  };

  const handleScenarioChange = (next: TurningScenario) => {
    setScenario(next);
    const meta = SCENARIO_META[next];
    if (next === 'u_turn_180' || next === 'l_turn_90') {
      setRoadWidthM(meta.defaultRoadWidthM);
    }
  };

  const handleAddPresetCompetitor = (presetId: TurningPresetId) => {
    const existingComps = slots.filter((s) => s.role === 'competitor');
    if (existingComps.length >= 3) {
      message.warning('最多支持 1 台主车 + 3 台竞品对比');
      return;
    }
    const usedColors = new Set(existingComps.map((c) => c.color));
    const nextColor = COMPETITOR_COLORS.find((c) => !usedColors.has(c)) ?? COMPETITOR_COLORS[0];
    const newId = `comp-${Date.now()}`;
    const newSlot: TurningSlotConfig = {
      id: newId,
      role: 'competitor',
      color: nextColor,
      visible: true,
      input: createPresetVehicle(presetId),
      fieldSources: {},
      nominalTurningRadiusM: null,
      nominalRadiusType: 'wheel_outer',
      nominalSteerWarning: null,
      missingRequired: [],
    };
    setSlots((prev) => [...prev, newSlot]);
    setEditingSlotId(newId);
  };

  const handleImportAsset = (
    extracted: ExtractedTurningAsset,
    targetRole: 'primary' | 'competitor',
  ) => {
    if (targetRole === 'primary') {
      setSlots((prev) =>
        prev.map((slot) =>
          slot.id !== 'primary'
            ? slot
            : {
                ...slot,
                input: extracted.input,
                fieldSources: extracted.fieldSources,
                nominalTurningRadiusM: extracted.nominalTurningRadiusM,
                nominalRadiusType: extracted.nominalRadiusType,
                nominalSteerWarning: extracted.nominalSteerWarning,
                missingRequired: extracted.missingRequired,
                sourceAssetKey: extracted.sourceAssetKey,
              },
        ),
      );
      setEditingSlotId('primary');
      message.success(`已将「${extracted.input.name}」设为主车（只读副本）`);
      return;
    }

    const existingComps = slots.filter((s) => s.role === 'competitor');
    if (existingComps.length >= 3) {
      message.warning('竞品槽位已满（最多 3 台），请先移除一台');
      return;
    }
    const usedColors = new Set(existingComps.map((c) => c.color));
    const nextColor = COMPETITOR_COLORS.find((c) => !usedColors.has(c)) ?? COMPETITOR_COLORS[0];
    const newId = `comp-${Date.now()}`;
    setSlots((prev) => [
      ...prev,
      {
        id: newId,
        role: 'competitor',
        color: nextColor,
        visible: true,
        input: extracted.input,
        fieldSources: extracted.fieldSources,
        nominalTurningRadiusM: extracted.nominalTurningRadiusM,
        nominalRadiusType: extracted.nominalRadiusType,
        nominalSteerWarning: extracted.nominalSteerWarning,
        missingRequired: extracted.missingRequired,
        sourceAssetKey: extracted.sourceAssetKey,
      },
    ]);
    setEditingSlotId(newId);
    message.success(`已将「${extracted.input.name}」加入竞品对比（只读副本）`);
  };

  const handleSwitchNominalCaliber = (nextType: NominalRadiusType) => {
    if (editingSlot.nominalTurningRadiusM === null) return;
    const solved = solveFrontAngleFromRadius(
      editingSlot.input,
      editingSlot.nominalTurningRadiusM,
      nextType,
    );
    updateEditingSlot((slot) => {
      if (solved.status === 'solved') {
        return {
          ...slot,
          nominalRadiusType: nextType,
          nominalSteerWarning: solved.warning ?? null,
          input: {
            ...slot.input,
            inputMode: 'pm_estimate',
            steeringArch: '2ws',
            frontSteerDeg: parseFloat(solved.value.toFixed(2)),
            rearSteerDeg: 0,
          },
          fieldSources: { ...slot.fieldSources, frontSteerDeg: 'derived' },
        };
      }
      return {
        ...slot,
        nominalRadiusType: nextType,
        nominalSteerWarning: solved.reason,
      };
    });
  };

  const handleWriteBackDesigner = useCallback(() => {
    const pIn = primaryEval.slot.input;
    const pRes = primaryEval.result;
    const is4ws =
      pIn.inputMode === 'pm_estimate'
        ? pIn.steeringArch !== '2ws'
        : Math.abs(pRes.effectiveRearDeg) > 0.1;
    const steerDeg = Math.min(55, Math.max(10, Math.round(Math.abs(pRes.effectiveFrontDeg))));

    const ignoredNotes: string[] = [];
    if (is4ws && Math.abs(Math.abs(pRes.effectiveRearDeg) - Math.abs(pRes.effectiveFrontDeg)) > 0.5) {
      ignoredNotes.push(`非对称后轮角(${pRes.effectiveRearDeg.toFixed(1)}°)`);
    }
    if (pIn.sideProtrusionM > 0) {
      ignoredNotes.push(`单侧突出物(${Math.round(pIn.sideProtrusionM * 1000)}mm)`);
    }
    if (pIn.safetyMarginM > 0) {
      ignoredNotes.push(`安全余量(${Math.round(pIn.safetyMarginM * 1000)}mm)`);
    }

    setPendingDesignerTransfer({
      mode: 'patch',
      sourceLabel: '转弯半径研究',
      patch: {
        wheelbase: Math.round(pIn.wheelbaseM * 1000),
        maxSteerAngleDeg: steerDeg,
        isFourWheelSteer: is4ws,
      },
      ignoredNotes,
    });
  }, [primaryEval, setPendingDesignerTransfer]);

  const handleSaveScheme = (name: string, overwrite: boolean): boolean => {
    const res = saveTurningScheme(
      {
        name,
        scenario,
        roadWidthM,
        filletRadiusM,
        envelopeMode,
        primaryVehicle: slots[0],
        competitors: slots.slice(1),
      },
      { overwriteExisting: overwrite },
    );
    if (!res.ok) {
      message.error(res.message);
      return false;
    }
    setSchemes(res.schemes);
    message.success(res.overwritten ? `已覆盖保存方案「${name}」` : `已保存方案「${name}」`);
    return true;
  };

  const handleLoadScheme = (scheme: TurningSchemeSnapshot) => {
    setSlots([scheme.primaryVehicle, ...scheme.competitors]);
    setEditingSlotId('primary');
    setScenario(scheme.scenario);
    setRoadWidthM(scheme.roadWidthM);
    setFilletRadiusM(scheme.filletRadiusM);
    setEnvelopeMode(scheme.envelopeMode);
    message.success(`已载入方案「${scheme.name}」`);
  };

  const handleDeleteScheme = (id: string) => {
    setSchemes(deleteTurningScheme(id));
    message.success('已删除该方案');
  };

  const handleCopyMarkdown = useCallback(async () => {
    const md = buildTurningMarkdownReport({
      evaluatedSlots,
      envelopeMode,
      scenario,
      roadWidthM,
      filletRadiusM,
    });
    try {
      await navigator.clipboard.writeText(md);
      message.success('已复制 Markdown 评审简报到剪贴板');
    } catch {
      message.warning('剪贴板写入受限，请改用下载 .md 文件');
    }
  }, [evaluatedSlots, envelopeMode, scenario, roadWidthM, filletRadiusM]);

  const handleDownloadMarkdown = useCallback(() => {
    const md = buildTurningMarkdownReport({
      evaluatedSlots,
      envelopeMode,
      scenario,
      roadWidthM,
      filletRadiusM,
    });
    const file = downloadTurningMarkdown(md, primaryEval.slot.input.name);
    message.success(`已导出 ${file}`);
  }, [evaluatedSlots, envelopeMode, scenario, roadWidthM, filletRadiusM, primaryEval]);

  const handleExportPng = useCallback(async () => {
    if (!svgRef.current) {
      message.info('请先切换到「场景画板」视图再导出图纸');
      return;
    }
    try {
      const legendItems = evaluatedSlots
        .filter((s) => s.slot.role === 'primary' || s.slot.visible)
        .map(({ slot }) => ({
          label: slot.role === 'primary' ? `主 · ${slot.input.name}` : slot.input.name,
          color: slot.color,
        }));
      const file = await exportTurningCanvasPng({
        svgElement: svgRef.current,
        primaryName: primaryEval.slot.input.name,
        scenario,
        envelopeMode,
        roadWidthM,
        legendItems,
      });
      message.success(`已导出 2x 白底高清图 ${file}`);
    } catch {
      message.error('导出 PNG 失败，请重试');
    }
  }, [evaluatedSlots, primaryEval, scenario, envelopeMode, roadWidthM]);

  const exportItems = useMemo(
    () => [
      {
        key: 'md_download',
        label: '下载 Markdown 评审简报',
        icon: <DownloadOutlined />,
        onClick: handleDownloadMarkdown,
      },
      {
        key: 'md_copy',
        label: '复制 Markdown 到剪贴板',
        icon: <CopyOutlined />,
        onClick: handleCopyMarkdown,
      },
      {
        key: 'png',
        label: '导出 2x 白底高清 PNG 图纸',
        icon: <FileImageOutlined />,
        disabled: mainView !== 'canvas',
        onClick: handleExportPng,
      },
    ],
    [handleDownloadMarkdown, handleCopyMarkdown, handleExportPng, mainView],
  );

  const handleParseTire = (spec: string) => {
    setTireSpecText(spec);
    const parsed = parseTireDetails(spec);
    if (parsed) {
      updateField('tireWidthM', parseFloat((parsed.width / 1000).toFixed(3)));
    }
  };

  // 汇总当前车型的告警条（单行 Banner，克制不抢视觉）
  const warningMessages = useMemo(() => {
    const list: string[] = [];
    if (editingSlot.missingRequired.length > 0) {
      list.push(`缺少必填尺寸：${editingSlot.missingRequired.join('、')}`);
    }
    result.issues.forEach((i) => list.push(i.message));
    if (result.icrInsideTrack) list.push('ICR 落入轮距内，常规阿克曼机械转向不可实现');
    if (result.reverseAckermannWarning) list.push('反阿克曼告警：内前轮转角幅值小于外前轮');
    if (result.regulationEnvelope?.icrInsideBody) list.push('ICR 落入车体投影内部，无内侧空心区');
    return list;
  }, [editingSlot.missingRequired, result]);

  return (
    <div className="h-full min-h-0 flex flex-col gap-2.5 overflow-hidden">
      {/* 统一 VPW 顶栏 */}
      <TurningTopBar
        activePresetId={input.presetId}
        envelopeMode={envelopeMode}
        competitorCount={slots.length - 1}
        schemeCount={schemes.length}
        hasDesignerSnapshot={Boolean(latestTurningSnapshot)}
        designerSnapshotName={latestTurningSnapshot?.name}
        checks={healthChecks}
        onOpenGuide={() => setGuideOpen(true)}
        onSelectPreset={handlePresetChange}
        onChangeEnvelopeMode={setEnvelopeMode}
        onOpenAssetImport={() => setImportModalOpen(true)}
        onOpenSchemes={() => setSchemeModalOpen(true)}
        onImportFromDesigner={() =>
          latestTurningSnapshot && applyDesignerPayload(latestTurningSnapshot, 'primary')
        }
        onWriteBackDesigner={handleWriteBackDesigner}
        exportItems={exportItems}
      />

      {/* 主体两栏（对齐 DynamicsSelection 黄金比例） */}
      <div className="flex-1 min-h-0 flex gap-2.5 overflow-hidden">
        {/* 左栏：统一单容器参数侧栏（328px，可折叠为 40px 极简导轨） */}
        {sidebarCollapsed ? (
          <div className="shrink-0 w-10 rounded-lg border border-default surface-container flex flex-col items-center py-2">
            <Tooltip placement="right" title="展开参数控制栏">
              <button
                type="button"
                aria-label="展开参数控制栏"
                onClick={() => setSidebarCollapsed(false)}
                className="w-7 h-7 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover"
              >
                <MenuUnfoldOutlined />
              </button>
            </Tooltip>
          </div>
        ) : (
          <aside className="shrink-0 w-[328px] min-h-0 rounded-lg border border-default surface-container flex flex-col overflow-hidden">
            {/* 侧栏顶区：参数 / 反向求解切换 + 折叠按钮 */}
            <div className="shrink-0 p-2.5 border-b border-default flex items-center justify-between gap-2">
              <Segmented
                size="small"
                block
                className="flex-1 min-w-0"
                value={sidebarTab}
                options={[
                  {
                    value: 'params',
                    title: '',
                    label: (
                      <Tooltip mouseEnterDelay={0.5} title="配置车身尺寸、轮距与转向架构参数">
                        <span>几何参数</span>
                      </Tooltip>
                    ),
                  },
                  {
                    value: 'solver',
                    title: '',
                    label: (
                      <Tooltip mouseEnterDelay={0.5} title="给定目标通道或半径，反推所需转角或轴距">
                        <span>反向求解</span>
                      </Tooltip>
                    ),
                  },
                ]}
                onChange={(v) => setSidebarTab(v as 'params' | 'solver')}
              />
              <Tooltip title="折叠参数栏">
                <button
                  type="button"
                  aria-label="折叠参数栏"
                  onClick={() => setSidebarCollapsed(true)}
                  className="w-7 h-7 shrink-0 rounded-md inline-flex items-center justify-center text-2 hover:text-1 hover:bg-surface-hover"
                >
                  <MenuFoldOutlined />
                </button>
              </Tooltip>
            </div>

            {/* 1+3 对比槽位条（无边框嵌套，直接融合在侧栏内） */}
            <VehicleSlotBar
              slots={slots}
              editingSlotId={editingSlot.id}
              onSelectSlot={setEditingSlotId}
              onToggleVisible={(id) =>
                setSlots((prev) =>
                  prev.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)),
                )
              }
              onRemoveCompetitor={(id) => {
                setSlots((prev) => prev.filter((s) => s.id !== id));
                if (editingSlotId === id) setEditingSlotId('primary');
              }}
              onAddPresetCompetitor={handleAddPresetCompetitor}
              onOpenAssetImport={() => setImportModalOpen(true)}
            />

            {/* 资产标称半径口径切换条（仅导入含标称半径的资产时出现） */}
            {editingSlot.nominalTurningRadiusM !== null && (
              <div className="shrink-0 px-2.5 py-2 border-b border-default surface-inset/60 space-y-1.5">
                <div className="flex items-center justify-between text-caption">
                  <span className="font-medium text-1 tabular-nums">
                    资产标称半径 {editingSlot.nominalTurningRadiusM.toFixed(2)} m
                  </span>
                  <Tooltip mouseEnterDelay={0.5} title="按外前轮中心或车身最外角半径反算前轮转角">
                    <span className="text-3">反推口径</span>
                  </Tooltip>
                </div>
                <Segmented
                  block
                  size="small"
                  value={editingSlot.nominalRadiusType}
                  onChange={(v) => handleSwitchNominalCaliber(v as NominalRadiusType)}
                  options={[
                    { title: '', label: <Tooltip mouseEnterDelay={0.5} title="按外前轮接地中心转弯半径反算转角"><span>按轮心 R_fo</span></Tooltip>, value: 'wheel_outer' },
                    { title: '', label: <Tooltip mouseEnterDelay={0.5} title="按车身最外侧轮廓转弯半径反算转角"><span>按外廓 R_body</span></Tooltip>, value: 'body_outer' },
                  ]}
                />
                {editingSlot.nominalSteerWarning && (
                  <div className="text-[11px] text-amber-600 dark:text-amber-400">
                    {editingSlot.nominalSteerWarning}
                  </div>
                )}
              </div>
            )}

            {/* 侧栏滚动主内容 */}
            <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2">
              {sidebarTab === 'solver' ? (
                <ReverseSolverPanel
                  input={input}
                  envelopeMode={envelopeMode}
                  onApplyUpdates={(updates) => {
                    updateEditingSlot((slot) => {
                      const nextSources = { ...slot.fieldSources };
                      (Object.keys(updates) as Array<keyof TurningVehicleInput>).forEach((k) => {
                        nextSources[k] = 'manual';
                      });
                      return {
                        ...slot,
                        input: { ...slot.input, ...updates },
                        fieldSources: nextSources,
                      };
                    });
                    message.success('已将反推结果应用到当前选中车型');
                  }}
                />
              ) : (
                <Collapse
                  size="small"
                  ghost
                  activeKey={collapseKeys}
                  onChange={(keys) =>
                    setCollapseKeys(Array.isArray(keys) ? keys.map(String) : [String(keys)])
                  }
                  items={[
                    {
                      key: 'geometry',
                      label: (
                        <div className="flex items-center justify-between pr-1">
                          <span className="font-medium text-1">车身与底盘几何</span>
                          <span className="text-caption text-3 tabular-nums">
                            总长 {result.overallLengthM.toFixed(2)} m
                          </span>
                        </div>
                      ),
                      children: (
                        <div className="flex flex-col gap-0.5">
                          <SliderNumberRow
                            label="轴距 L"
                            source={editingSlot.fieldSources.wheelbaseM}
                            value={input.wheelbaseM}
                            min={0.8}
                            sliderMax={6.0}
                            inputMax={12.0}
                            step={0.05}
                            unit="m"
                            onChange={(v) => updateField('wheelbaseM', v)}
                          />
                          <SliderNumberRow
                            label="前轮距 B_f"
                            source={editingSlot.fieldSources.frontTrackM}
                            value={input.frontTrackM}
                            min={0.6}
                            sliderMax={2.2}
                            inputMax={3.0}
                            step={0.02}
                            unit="m"
                            onChange={(v) => updateField('frontTrackM', v)}
                          />
                          <SliderNumberRow
                            label="后轮距 B_r"
                            source={editingSlot.fieldSources.rearTrackM}
                            value={input.rearTrackM}
                            min={0.6}
                            sliderMax={2.2}
                            inputMax={3.0}
                            step={0.02}
                            unit="m"
                            onChange={(v) => updateField('rearTrackM', v)}
                          />
                          <SliderNumberRow
                            label="前悬 L_f"
                            source={editingSlot.fieldSources.frontOverhangM}
                            value={input.frontOverhangM}
                            min={0}
                            sliderMax={2.0}
                            inputMax={4.0}
                            step={0.05}
                            unit="m"
                            onChange={(v) => updateField('frontOverhangM', v)}
                          />
                          <SliderNumberRow
                            label="后悬 L_r"
                            source={editingSlot.fieldSources.rearOverhangM}
                            value={input.rearOverhangM}
                            min={0}
                            sliderMax={2.8}
                            inputMax={5.0}
                            step={0.05}
                            unit="m"
                            onChange={(v) => updateField('rearOverhangM', v)}
                          />
                          <SliderNumberRow
                            label="车身宽度 W"
                            source={editingSlot.fieldSources.bodyWidthM}
                            value={input.bodyWidthM}
                            min={0.8}
                            sliderMax={2.55}
                            inputMax={3.5}
                            step={0.02}
                            unit="m"
                            onChange={(v) => updateField('bodyWidthM', v)}
                          />
                          <div className="flex items-center justify-between gap-2 py-1.5 text-caption">
                            <span className="text-2">轮胎规格</span>
                            <Input
                              size="small"
                              value={tireSpecText}
                              onChange={(e) => handleParseTire(e.target.value)}
                              placeholder="如 215/75R16LT"
                              style={{ width: 112 }}
                              className="tabular-nums"
                            />
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'steering',
                      label: (
                        <div className="flex items-center justify-between pr-1">
                          <span className="font-medium text-1">转向架构与转角</span>
                          {input.inputMode === 'engineering' && result.ackermannPct !== null && (
                            <span className="text-caption text-3 tabular-nums">
                              阿克曼 {result.ackermannPct.toFixed(0)}%
                            </span>
                          )}
                        </div>
                      ),
                      children: (
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between py-0.5 text-caption">
                            <span className="text-2">输入模式</span>
                            <Segmented
                              size="small"
                              value={input.inputMode}
                              onChange={(v) => updateField('inputMode', v as InputMode)}
                              options={[
                                { title: '', label: <Tooltip mouseEnterDelay={0.5} title="用等效转角快速估算转弯半径"><span>PM 估算</span></Tooltip>, value: 'pm_estimate' },
                                { title: '', label: <Tooltip mouseEnterDelay={0.5} title="按四轮实测转角精确校核阿克曼特性"><span>工程精校</span></Tooltip>, value: 'engineering' },
                              ]}
                            />
                          </div>

                          {input.inputMode === 'pm_estimate' ? (
                            <>
                              <Segmented
                                block
                                size="small"
                                value={input.steeringArch}
                                onChange={(v) => {
                                  const arch = v as SteeringArchitecture;
                                  updateEditingSlot((slot) => ({
                                    ...slot,
                                    input: {
                                      ...slot.input,
                                      steeringArch: arch,
                                      rearSteerDeg:
                                        arch === '2ws'
                                          ? 0
                                          : arch === '4ws_opposite'
                                            ? -Math.max(5, Math.abs(slot.input.rearSteerDeg) || 10)
                                            : Math.max(5, Math.abs(slot.input.rearSteerDeg) || 10),
                                    },
                                    fieldSources: { ...slot.fieldSources, steeringArch: 'manual' },
                                  }));
                                }}
                                options={[
                                  { title: '', label: <Tooltip mouseEnterDelay={0.5} title="常规前轮转向"><span>2WS</span></Tooltip>, value: '2ws' },
                                  { title: '', label: <Tooltip mouseEnterDelay={0.5} title="四轮反向转向，显著缩小转弯半径"><span>4WS 反相</span></Tooltip>, value: '4ws_opposite' },
                                  { title: '', label: <Tooltip mouseEnterDelay={0.5} title="四轮同向转向，实现斜向平移"><span>4WS 蟹行</span></Tooltip>, value: '4ws_same' },
                                ]}
                              />
                              <SliderNumberRow
                                label="前轴等效转角 δ_f"
                                source={editingSlot.fieldSources.frontSteerDeg}
                                value={input.frontSteerDeg}
                                min={-60}
                                sliderMax={60}
                                inputMax={65}
                                step={0.5}
                                unit="°"
                                precision={2}
                                onChange={(v) => updateField('frontSteerDeg', v)}
                              />
                              {input.steeringArch !== '2ws' && (
                                <SliderNumberRow
                                  label="后轴等效转角 δ_r"
                                  source={editingSlot.fieldSources.rearSteerDeg}
                                  value={Math.abs(input.rearSteerDeg)}
                                  min={0}
                                  sliderMax={45}
                                  step={0.5}
                                  unit="°"
                                  precision={2}
                                  onChange={(v) =>
                                    updateField(
                                      'rearSteerDeg',
                                      input.steeringArch === '4ws_opposite' ? -Math.abs(v) : Math.abs(v),
                                    )
                                  }
                                />
                              )}
                            </>
                          ) : (
                            <div className="space-y-1">
                              <SliderNumberRow
                                label="前内轮实测角"
                                source={editingSlot.fieldSources.frontInnerDeg}
                                value={input.frontInnerDeg}
                                min={-65}
                                sliderMax={65}
                                step={0.1}
                                unit="°"
                                precision={2}
                                onChange={(v) => updateField('frontInnerDeg', v)}
                              />
                              {result.recommendedFrontInnerDeg !== null && (
                                <div className="text-right text-[11px] text-3 tabular-nums">
                                  理想推荐 {result.recommendedFrontInnerDeg.toFixed(2)}°
                                </div>
                              )}
                              <SliderNumberRow
                                label="前外轮实测角"
                                source={editingSlot.fieldSources.frontOuterDeg}
                                value={input.frontOuterDeg}
                                min={-65}
                                sliderMax={65}
                                step={0.1}
                                unit="°"
                                precision={2}
                                onChange={(v) => updateField('frontOuterDeg', v)}
                              />
                              <SliderNumberRow
                                label="后内轮实测角"
                                source={editingSlot.fieldSources.rearInnerDeg}
                                value={input.rearInnerDeg}
                                min={-45}
                                sliderMax={45}
                                step={0.1}
                                unit="°"
                                precision={2}
                                onChange={(v) => updateField('rearInnerDeg', v)}
                              />
                              <SliderNumberRow
                                label="后外轮实测角"
                                source={editingSlot.fieldSources.rearOuterDeg}
                                value={input.rearOuterDeg}
                                min={-45}
                                sliderMax={45}
                                step={0.1}
                                unit="°"
                                precision={2}
                                onChange={(v) => updateField('rearOuterDeg', v)}
                              />
                            </div>
                          )}
                        </div>
                      ),
                    },
                    {
                      key: 'safety',
                      label: (
                        <div className="flex flex-col gap-0.5 pr-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-medium text-1">安全包络与法规设置</span>
                            {safetyModifiedCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-brand-weak text-brand text-[11px] leading-none tabular-nums">
                                已改 {safetyModifiedCount} 项
                              </span>
                            )}
                          </div>
                          {!collapseKeys.includes('safety') && (
                            <span className="text-[11px] text-3 tabular-nums truncate">
                              突出 {Math.round(input.sideProtrusionM * 1000)} + 余量{' '}
                              {Math.round(input.safetyMarginM * 1000)} mm ·{' '}
                              {input.regVehicleClass === 'bus' ? '轻客 0.6m' : '货车 0.8m'}
                            </span>
                          )}
                        </div>
                      ),
                      children: (
                        <div className="flex flex-col gap-1">
                          <SliderNumberRow
                            label="单侧突出物"
                            source={editingSlot.fieldSources.sideProtrusionM}
                            value={Math.round(input.sideProtrusionM * 1000)}
                            min={0}
                            sliderMax={300}
                            inputMax={500}
                            step={10}
                            unit="mm"
                            precision={0}
                            onChange={(v) => updateField('sideProtrusionM', v / 1000)}
                          />
                          <SliderNumberRow
                            label="单侧安全余量"
                            source={editingSlot.fieldSources.safetyMarginM}
                            value={Math.round(input.safetyMarginM * 1000)}
                            min={0}
                            sliderMax={400}
                            inputMax={500}
                            step={10}
                            unit="mm"
                            precision={0}
                            onChange={(v) => updateField('safetyMarginM', v / 1000)}
                          />
                          <div className="flex items-center justify-between gap-2 py-1 text-caption">
                            <span className="text-2">GB 1589 外摆类别</span>
                            <Radio.Group
                              size="small"
                              value={input.regVehicleClass}
                              onChange={(e) => updateField('regVehicleClass', e.target.value)}
                              options={[
                                { label: '货车 0.8m', value: 'truck' },
                                { label: '轻客 0.6m', value: 'bus' },
                              ]}
                            />
                          </div>
                        </div>
                      ),
                    },
                  ]}
                />
              )}
            </div>
          </aside>
        )}

        {/* 右侧主工作区：顶部 5 格 KPI + 视图切换条 + 超大画板 / 宽屏对比 */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2.5 overflow-hidden">
          <TurningKpiBar
            input={input}
            result={result}
            envelopeMode={envelopeMode}
            roleLabel={editingSlot.role === 'primary' ? '主车' : '竞品'}
          />

          {warningMessages.length > 0 && (
            <Alert
              type="warning"
              showIcon
              banner
              message={warningMessages.join('；')}
            />
          )}

          {/* 视图切换 + 场景快速选择 */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
            <Segmented
              value={mainView}
              onChange={(v) => setMainView(v as MainViewKey)}
              options={[
                { title: '', label: <Tooltip mouseEnterDelay={0.5} title="查看转向几何轨迹、掉头与直角弯通过性"><span>场景画板</span></Tooltip>, value: 'canvas' },
                {
                  title: '',
                  label: <Tooltip mouseEnterDelay={0.5} title="多台车型转弯指标横评及 GB 1589 通道圆校核"><span>{`对比与校核 (${slots.length})`}</span></Tooltip>,
                  value: 'comparison',
                },
              ]}
            />

            {mainView === 'canvas' && (
              <Segmented
                size="small"
                value={scenario}
                onChange={(v) => handleScenarioChange(v as TurningScenario)}
                options={[
                  { title: '', label: <Tooltip mouseEnterDelay={0.5} title="显示转向瞬心（ICR）与各轮阿克曼转角关系"><span>纯几何 ICR</span></Tooltip>, value: 'icr' },
                  { title: '', label: '180° 掉头', value: 'u_turn_180' },
                  { title: '', label: '90° 直角弯', value: 'l_turn_90' },
                  { title: '', label: <Tooltip mouseEnterDelay={0.5} title="按国标外圆 12.5m、内圆 5.3m 校验通过性与外摆"><span>GB 1589 通道圆</span></Tooltip>, value: 'gb1589' },
                ]}
              />
            )}
          </div>

          {/* 主视口内容 */}
          {mainView === 'canvas' ? (
            <TurningCanvas
              evaluatedSlots={evaluatedSlots}
              layers={layers}
              onChangeLayers={setLayers}
              scenario={scenario}
              roadWidthM={roadWidthM}
              onChangeRoadWidth={setRoadWidthM}
              filletRadiusM={filletRadiusM}
              onChangeFilletRadius={setFilletRadiusM}
              envelopeMode={envelopeMode}
              active={active}
              svgRef={svgRef}
              onExportPng={handleExportPng}
            />
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
              <ComparisonPanel
                evaluatedSlots={evaluatedSlots}
                editingSlot={editingEval}
                envelopeMode={envelopeMode}
                scenario={scenario}
                roadWidthM={roadWidthM}
                filletRadiusM={filletRadiusM}
                onOpenAssetImport={() => setImportModalOpen(true)}
              />
            </div>
          )}
        </div>
      </div>

      {/* 资产库只读导入弹窗 */}
      <AssetImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        competitorCount={slots.filter((s) => s.role === 'competitor').length}
        onImport={handleImportAsset}
      />

      {/* 方案存档管理弹窗 */}
      <SchemeManagerModal
        open={schemeModalOpen}
        onClose={() => setSchemeModalOpen(false)}
        schemes={schemes}
        defaultName={`${primaryEval.slot.input.name}_${SCENARIO_META[scenario].shortLabel}`}
        onSave={handleSaveScheme}
        onLoad={handleLoadScheme}
        onDelete={handleDeleteScheme}
      />

      <TurningGuideDrawer
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        input={input}
        result={result}
        envelopeMode={envelopeMode}
        checks={healthChecks}
        isDarkMode={isDarkMode}
      />
    </div>
  );
};

export default TurningRadiusLab;
