// 多维度同屏对比工作台：
// 1）对齐展板（默认，开箱即截图）：同一比例尺上下叠排/左右并排 + 跨方案虚线对齐引导线 + 门宽/门高原位尺寸线 + 一键复制对比图
// 2）自由拖拽叠影：任意拖动方案到任意位置（含直接叠影），实时磁吸前壁/主门中线/底面 + 叠影透明度 + 一键复制对比图
// 3）3D 联动：单 <Canvas> + 多 <View>，同比例尺 + 6 视角预设 + 真联动旋转 + 门开度演示（仅保留底部精简 HUD）
// 4）结构高度：并排对比货台/内高/门框/三态标注与红线余量

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, View } from '@react-three/drei';
import { Button, Checkbox, Segmented, Slider, Space, Switch, Tooltip, message } from 'antd';
import {
  BranchesOutlined,
  CompressOutlined,
  CopyOutlined,
  ExpandOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  buildCompareBoardSvg,
  buildComparisonColumns,
  COMPARISON_ROWS,
  computeChassisPreview,
  evaluateOpeningMetrics,
  evaluateVolumeEstimate,
  rasterizeSvgToPng,
  resolveBoxGeometry,
  type CargoScheme,
  type CargoStyle,
  type Compare2DFace,
  type CompareAlignAnchor,
  type CompareInlineDim,
  type ComparisonColumn,
  type FreeDragPreset,
} from '../../../utils/cargoBox';
import { CargoAlignmentTable } from '../CargoAlignmentTable';
import { VolumeSectionDiagram } from '../VolumeSectionDiagram';
import { CargoCompareFreeStage } from './CargoCompareFreeStage';
import { CargoSceneContent } from './CargoScene3D';

type CompareMode = 'board' | 'drag' | '3d' | 'structure';
type CameraPresetId = 'rear_right' | 'front_right' | 'rear_left' | 'right' | 'rear' | 'top';
type TableTab = 'summary' | 'doors' | 'volume' | 'alignment';
type CompareLayoutMode = 'stack' | 'side';
type CompareScenarioId =
  | 'door_width'
  | 'rear_loading'
  | 'aisle_sweep'
  | 'overlay_ghost'
  | 'height_stack';

interface SharedCameraSync {
  version: number;
  sourceId: string;
  relOffset: [number, number, number];
  relTarget: [number, number, number];
}

const CAMERA_PRESETS: Array<{ id: CameraPresetId; label: string; dir: [number, number, number] }> = [
  { id: 'rear_right', label: '右后等轴', dir: [0.68, 0.44, -0.58] },
  { id: 'front_right', label: '右前等轴', dir: [-0.66, 0.44, -0.61] },
  { id: 'rear_left', label: '左后等轴', dir: [0.68, 0.44, 0.58] },
  { id: 'right', label: '正右侧', dir: [0.0, 0.08, -1.0] },
  { id: 'rear', label: '正尾部', dir: [1.0, 0.08, 0.0] },
  { id: 'top', label: '正俯视', dir: [0.01, 1.0, -0.02] },
];

const INLINE_DIM_OPTIONS: Array<{ id: CompareInlineDim; label: string }> = [
  { id: 'door_width', label: '门宽' },
  { id: 'door_height', label: '门高' },
  { id: 'outer_dims', label: '外廓' },
  { id: 'heights', label: '货台/车高' },
  { id: 'outreach', label: '外伸' },
];

const FACE_OPTIONS: Array<{ label: string; value: Compare2DFace }> = [
  { label: '右视', value: 'right' },
  { label: '后视', value: 'rear' },
  { label: '俯视', value: 'top' },
  { label: '左视', value: 'left' },
  { label: '前视', value: 'front' },
];

const DOOR_METRIC_KEYS = new Set([
  'rightOpenAreaM2',
  'rightFaceRatioPct',
  'rightMaxContWidthMm',
  'leftOpenAreaM2',
  'rearOpenAreaM2',
  'rearFaceRatioPct',
  'rearMaxContWidthMm',
  'maxOutreachRightMm',
  'maxOutreachRearMm',
  'maxGroundHeightMm',
  'minGroundHeightMm',
  'doorCount',
]);

const VOLUME_METRIC_KEYS = new Set([
  'bodyVolumeM3',
  'maxAxisVolumeM3',
  'minAxisVolumeM3',
  'geometricVolumeM3',
  'maxCuboidVolumeM3',
  'doorCount',
]);

function normalizeVec(v: [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function fmtSignedDelta(delta: number, digits = 0): string {
  if (Math.abs(delta) < (digits === 0 ? 0.5 : Math.pow(10, -digits) / 2)) return '';
  const sign = delta > 0 ? '+' : '−';
  return ` (${sign}${Math.abs(delta).toFixed(digits)})`;
}

/** 单视口相机同步控制器：基于各方案自身中心偏移，实现真·多视口同步旋转与缩放 */
function SyncedCompareCamera({
  viewId,
  boxCenter,
  linkCamera,
  syncRef,
}: {
  viewId: string;
  boxCenter: [number, number, number];
  linkCamera: boolean;
  syncRef: React.MutableRefObject<SharedCameraSync>;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const lastVersionRef = useRef(-1);
  const applyingRef = useRef(false);

  useFrame(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const sync = syncRef.current;
    const shouldApply =
      sync.version !== lastVersionRef.current &&
      sync.sourceId !== viewId &&
      (sync.sourceId === '__preset__' || linkCamera);
    if (!shouldApply) return;

    applyingRef.current = true;
    const tx = boxCenter[0] + sync.relTarget[0];
    const ty = boxCenter[1] + sync.relTarget[1];
    const tz = boxCenter[2] + sync.relTarget[2];
    controls.target.set(tx, ty, tz);
    camera.position.set(tx + sync.relOffset[0], ty + sync.relOffset[1], tz + sync.relOffset[2]);
    controls.update();
    lastVersionRef.current = sync.version;
    applyingRef.current = false;
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      target={boxCenter}
      onChange={() => {
        if (!linkCamera || applyingRef.current) return;
        const controls = controlsRef.current;
        if (!controls) return;
        const rt: [number, number, number] = [
          controls.target.x - boxCenter[0],
          controls.target.y - boxCenter[1],
          controls.target.z - boxCenter[2],
        ];
        const ro: [number, number, number] = [
          camera.position.x - controls.target.x,
          camera.position.y - controls.target.y,
          camera.position.z - controls.target.z,
        ];
        const prev = syncRef.current;
        const moved =
          Math.hypot(ro[0] - prev.relOffset[0], ro[1] - prev.relOffset[1], ro[2] - prev.relOffset[2]) > 0.015 ||
          Math.hypot(rt[0] - prev.relTarget[0], rt[1] - prev.relTarget[1], rt[2] - prev.relTarget[2]) > 0.015;
        if (!moved) return;
        const nextVer = prev.version + 1;
        syncRef.current = { version: nextVer, sourceId: viewId, relOffset: ro, relTarget: rt };
        lastVersionRef.current = nextVer;
      }}
    />
  );
}

interface CargoCompareViewProps {
  style: CargoStyle;
  active: boolean;
  schemes: CargoScheme[];
  selectedIds: string[];
  syncOpenRatio: number;
  baseSchemeIds?: Set<string>;
  onSelectedIdsChange: (ids: string[]) => void;
  onSyncOpenRatioChange: (ratio: number) => void;
  onOpenDeriveVariant?: () => void;
  onOpenBatchSync?: () => void;
}

export function CargoCompareView({
  style,
  active,
  schemes,
  selectedIds,
  syncOpenRatio,
  baseSchemeIds,
  onSelectedIdsChange,
  onSyncOpenRatioChange,
  onOpenDeriveVariant,
  onOpenBatchSync,
}: CargoCompareViewProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<CompareMode>('board');
  const [face2D, setFace2D] = useState<Compare2DFace>('right');
  const [boardLayout, setBoardLayout] = useState<CompareLayoutMode>('stack');
  const [alignAnchor, setAlignAnchor] = useState<CompareAlignAnchor>('door_center');
  const [inlineDims, setInlineDims] = useState<CompareInlineDim[]>(['door_width', 'door_height', 'outer_dims']);
  const [localStyle, setLocalStyle] = useState<CargoStyle>(style);
  const [dragInit, setDragInit] = useState<{ preset: FreeDragPreset; opacity: number; key: number }>({
    preset: 'stack_door',
    opacity: 1,
    key: 0,
  });

  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('rear_right');
  const [layout3D, setLayout3D] = useState<CompareLayoutMode>('side');
  const [activeScenario, setActiveScenario] = useState<CompareScenarioId | null>('door_width');
  const [linkCamera, setLinkCamera] = useState(true);
  const [semiTransparent, setSemiTransparent] = useState(false);
  const [showChassis, setShowChassis] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [playingOpen, setPlayingOpen] = useState(false);
  const [tableTab, setTableTab] = useState<TableTab>('doors');

  const visibleSchemes = useMemo(() => {
    const picked = schemes.filter((s) => selectedIds.includes(s.id)).slice(0, 3);
    return picked.length > 0 ? picked : schemes.slice(0, 2);
  }, [schemes, selectedIds]);

  const refScheme = visibleSchemes[0];

  // 计算共享包围球距离（3D 模式绝对同比例尺）
  const baseRadius = useMemo(() => {
    let maxL = 2.4;
    let maxW = 1.6;
    let maxH = 1.6;
    for (const s of visibleSchemes) {
      const geo = resolveBoxGeometry(s.box);
      const extraChassis =
        showChassis && s.chassisPreview.enabled
          ? s.chassisPreview.chassis.frontModuleLengthMm / 1000
          : 0;
      maxL = Math.max(maxL, geo.outer.length / 1000 + extraChassis * 0.4);
      maxW = Math.max(maxW, geo.outer.width / 1000);
      maxH = Math.max(maxH, geo.outer.height / 1000);
    }
    return Math.hypot(maxL, maxW, maxH) * 0.5;
  }, [visibleSchemes, showChassis]);

  const computeSharedDist = useCallback(
    (layout: CompareLayoutMode, presetId: CameraPresetId) => {
      const halfFovRad = (34 * Math.PI) / 360;
      const mult = layout === 'stack' && (presetId === 'right' || presetId === 'top') ? 0.84 : 0.96;
      return Math.max(2.9, (baseRadius / Math.sin(halfFovRad)) * mult);
    },
    [baseRadius],
  );

  const sharedDist = computeSharedDist(layout3D, cameraPreset);
  const initialPreset = CAMERA_PRESETS.find((p) => p.id === cameraPreset) ?? CAMERA_PRESETS[0];
  const initialDir = normalizeVec(initialPreset.dir);
  const syncRef = useRef<SharedCameraSync>({
    version: 0,
    sourceId: '__preset__',
    relOffset: [initialDir[0] * sharedDist, initialDir[1] * sharedDist, initialDir[2] * sharedDist],
    relTarget: [0, 0, 0],
  });

  const broadcastPreset = useCallback(
    (presetId: CameraPresetId, layout: CompareLayoutMode) => {
      const preset = CAMERA_PRESETS.find((p) => p.id === presetId) ?? CAMERA_PRESETS[0];
      const dir = normalizeVec(preset.dir);
      const dist = computeSharedDist(layout, presetId);
      syncRef.current = {
        version: syncRef.current.version + 1,
        sourceId: '__preset__',
        relOffset: [dir[0] * dist, dir[1] * dist, dir[2] * dist],
        relTarget: [0, 0, 0],
      };
    },
    [computeSharedDist],
  );

  useEffect(() => {
    if (mode !== '3d') return;
    broadcastPreset(cameraPreset, layout3D);
  }, [mode, cameraPreset, layout3D, broadcastPreset]);

  // 门开度往复动态演示
  const playDirRef = useRef<1 | -1>(1);
  const openRatioRef = useRef(syncOpenRatio);
  useEffect(() => {
    openRatioRef.current = syncOpenRatio;
  }, [syncOpenRatio]);

  useEffect(() => {
    if (!playingOpen || !active || mode === 'structure') return undefined;
    const timer = window.setInterval(() => {
      let next = openRatioRef.current + playDirRef.current * 0.04;
      if (next >= 1) {
        next = 1;
        playDirRef.current = -1;
      } else if (next <= 0) {
        next = 0;
        playDirRef.current = 1;
      }
      onSyncOpenRatioChange(Number(next.toFixed(2)));
    }, 90);
    return () => window.clearInterval(timer);
  }, [playingOpen, active, mode, onSyncOpenRatioChange]);

  const handleCopySvg = useCallback(async (svg: string) => {
    if (!svg) return;
    try {
      const pngBlob = await rasterizeSvgToPng(svg);
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        message.success('对比图已复制到剪贴板，可直接粘贴');
        return;
      }
      const url = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `货箱对比图-${Date.now()}.png`;
      a.click();
      URL.revokeObjectURL(url);
      message.success('已下载对比 PNG 图片');
    } catch {
      message.warning('无法写入剪贴板，请使用导出功能');
    }
  }, []);

  const handleApplyScenario = (scenarioId: CompareScenarioId) => {
    setActiveScenario(scenarioId);
    setPlayingOpen(false);
    if (scenarioId === 'door_width') {
      setMode('board');
      setFace2D('right');
      setBoardLayout('stack');
      setAlignAnchor('door_center');
      setInlineDims(['door_width', 'door_height']);
      setTableTab('doors');
      if (syncOpenRatio < 0.1) onSyncOpenRatioChange(1);
    } else if (scenarioId === 'rear_loading') {
      setMode('board');
      setFace2D('rear');
      setBoardLayout('side');
      setAlignAnchor('floor');
      setInlineDims(['door_width', 'door_height', 'heights']);
      setTableTab('doors');
      if (syncOpenRatio < 0.1) onSyncOpenRatioChange(1);
    } else if (scenarioId === 'aisle_sweep') {
      setMode('board');
      setFace2D('top');
      setBoardLayout('stack');
      setAlignAnchor('front');
      setInlineDims(['door_width', 'outreach', 'outer_dims']);
      setTableTab('doors');
      if (syncOpenRatio < 0.1) onSyncOpenRatioChange(1);
    } else if (scenarioId === 'overlay_ghost') {
      setMode('drag');
      setFace2D('right');
      setInlineDims(['door_width', 'door_height']);
      setDragInit((prev) => ({ preset: 'overlay_door', opacity: 0.55, key: prev.key + 1 }));
      setTableTab('doors');
    } else {
      setMode('structure');
      setTableTab('alignment');
    }
  };

  const toggleInlineDim = (dim: CompareInlineDim) => {
    setInlineDims((prev) =>
      prev.includes(dim) ? prev.filter((item) => item !== dim) : [...prev, dim],
    );
  };

  const boardResult = useMemo(() => {
    if (mode !== 'board') return null;
    return buildCompareBoardSvg({
      schemes: visibleSchemes,
      view: face2D,
      layout: boardLayout,
      align: alignAnchor,
      dims: inlineDims,
      syncOpenRatio,
      style: localStyle,
      isDark,
      showChassis,
    });
  }, [mode, visibleSchemes, face2D, boardLayout, alignAnchor, inlineDims, syncOpenRatio, localStyle, isDark, showChassis]);

  const cols = useMemo<ComparisonColumn[]>(
    () => buildComparisonColumns(visibleSchemes, refScheme?.id, syncOpenRatio),
    [visibleSchemes, refScheme?.id, syncOpenRatio],
  );
  const refCol = cols[0];

  const displayedRows = useMemo(() => {
    if (tableTab === 'doors') return COMPARISON_ROWS.filter((r) => DOOR_METRIC_KEYS.has(r.key));
    if (tableTab === 'volume') return COMPARISON_ROWS.filter((r) => VOLUME_METRIC_KEYS.has(r.key));
    return COMPARISON_ROWS;
  }, [tableTab]);

  const isStack3D = layout3D === 'stack';
  const gridCols3D = isStack3D
    ? { gridTemplateColumns: 'minmax(0, 1fr)' }
    : { gridTemplateColumns: `repeat(${Math.max(1, visibleSchemes.length)}, minmax(0, 1fr))` };
  const gridColsStruct = {
    gridTemplateColumns: `repeat(${Math.max(1, visibleSchemes.length)}, minmax(0, 1fr))`,
  };

  return (
    <div className="flex flex-col gap-2 h-full min-h-0 overflow-y-auto pb-2">
      {/* 顶部控制条 */}
      <div className="cargo-box-topbar flex-col items-stretch gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Space size={8} wrap>
            <span className="text-caption font-medium text-2">对比方案（最多 3 个）：</span>
            {schemes.map((s) => (
              <Checkbox
                key={s.id}
                checked={visibleSchemes.some((v) => v.id === s.id)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...new Set([...selectedIds, s.id])].slice(0, 3)
                    : selectedIds.filter((id) => id !== s.id);
                  onSelectedIdsChange(next);
                }}
              >
                <span className="text-caption">{s.name}</span>
              </Checkbox>
            ))}
          </Space>

          <Space size={8} wrap>
            <Segmented
              size="small"
              aria-label="对比模式"
              value={mode}
              onChange={(v) => {
                setActiveScenario(null);
                setMode(v as CompareMode);
              }}
              options={[
                { label: '对齐展板', value: 'board' },
                { label: '自由拖拽', value: 'drag' },
                { label: '3D 联动', value: '3d' },
                { label: '结构高度', value: 'structure' },
              ]}
            />
            <Button
              size="small"
              icon={expanded ? <CompressOutlined /> : <ExpandOutlined />}
              onClick={() => setExpanded((e) => !e)}
            >
              {expanded ? '显示指标表' : '纯图截图'}
            </Button>
            {onOpenDeriveVariant && (
              <Button size="small" icon={<BranchesOutlined />} onClick={onOpenDeriveVariant}>
                派生变体
              </Button>
            )}
            {onOpenBatchSync && (
              <Button size="small" icon={<SyncOutlined />} onClick={onOpenBatchSync}>
                批量同步
              </Button>
            )}
          </Space>
        </div>

        {/* 快捷工程场景 + 图内原位尺寸线 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-line/60">
          <Space size={6} wrap>
            <span className="text-caption text-3">场景</span>
            {[
              { id: 'door_width' as const, label: '侧门宽' },
              { id: 'rear_loading' as const, label: '尾门高' },
              { id: 'aisle_sweep' as const, label: '俯视外伸' },
              { id: 'overlay_ghost' as const, label: '自由叠影' },
              { id: 'height_stack' as const, label: '高度结构' },
            ].map((sc) => (
              <Button
                key={sc.id}
                size="small"
                type={activeScenario === sc.id ? 'primary' : 'default'}
                onClick={() => handleApplyScenario(sc.id)}
              >
                {sc.label}
              </Button>
            ))}
          </Space>

          {(mode === 'board' || mode === 'drag') && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-3">图内尺寸</span>
              {INLINE_DIM_OPTIONS.map((opt) => {
                const activeChip = inlineDims.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={activeChip}
                    className={`cargo-compare-metric-chip${activeChip ? ' is-active' : ''}`}
                    onClick={() => toggleInlineDim(opt.id)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 模式专属工具栏 */}
        {mode !== 'structure' && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-line/60">
            <Space size={8} wrap>
              {mode === '3d' ? (
                <>
                  <span className="text-caption text-3">视角</span>
                  <Segmented
                    size="small"
                    aria-label="对比视角"
                    value={cameraPreset}
                    onChange={(v) => {
                      const next = v as CameraPresetId;
                      setActiveScenario(null);
                      setCameraPreset(next);
                      broadcastPreset(next, layout3D);
                    }}
                    options={CAMERA_PRESETS.map((p) => ({ label: p.label, value: p.id }))}
                  />
                  <Segmented
                    size="small"
                    aria-label="3D 排列"
                    value={layout3D}
                    onChange={(v) => setLayout3D(v as CompareLayoutMode)}
                    options={[
                      { label: '左右并排', value: 'side' },
                      { label: '上下叠排', value: 'stack' },
                    ]}
                  />
                </>
              ) : (
                <>
                  <span className="text-caption text-3">视图</span>
                  <Segmented
                    size="small"
                    aria-label="对比视图"
                    value={face2D}
                    onChange={(v) => {
                      setActiveScenario(null);
                      setFace2D(v as Compare2DFace);
                    }}
                    options={FACE_OPTIONS}
                  />
                  {mode === 'board' && (
                    <>
                      <Segmented
                        size="small"
                        aria-label="排列方式"
                        value={boardLayout}
                        onChange={(v) => {
                          setActiveScenario(null);
                          setBoardLayout(v as CompareLayoutMode);
                        }}
                        options={[
                          { label: '上下叠排', value: 'stack' },
                          { label: '左右并排', value: 'side' },
                        ]}
                      />
                      <Segmented
                        size="small"
                        aria-label="对齐基准"
                        value={alignAnchor}
                        onChange={(v) => {
                          setActiveScenario(null);
                          setAlignAnchor(v as CompareAlignAnchor);
                        }}
                        options={
                          boardLayout === 'stack'
                            ? [
                                { label: '主门中线', value: 'door_center' },
                                { label: '前壁', value: 'front' },
                                { label: '居中', value: 'center' },
                              ]
                            : [
                                { label: '货台/底面', value: 'floor' },
                                { label: '居中', value: 'center' },
                              ]
                        }
                      />
                    </>
                  )}
                  <Segmented
                    size="small"
                    aria-label="渲染质感"
                    value={localStyle}
                    onChange={(v) => setLocalStyle(v as CargoStyle)}
                    options={[
                      { label: '拟物', value: 'realistic' },
                      { label: '图纸', value: 'drawing' },
                    ]}
                  />
                </>
              )}
            </Space>

            <Space size={10} wrap>
              <div className="flex items-center gap-1.5 text-caption">
                <span className="text-2">门开度</span>
                <Slider
                  className="w-[92px] m-0"
                  min={0}
                  max={100}
                  value={Math.round(syncOpenRatio * 100)}
                  onChange={(v) => onSyncOpenRatioChange(v / 100)}
                />
                <span className="w-[34px] tabular-nums">{Math.round(syncOpenRatio * 100)}%</span>
                <Space size={2}>
                  {[0, 100].map((pct) => (
                    <Button
                      key={pct}
                      size="small"
                      type={Math.round(syncOpenRatio * 100) === pct ? 'primary' : 'default'}
                      className="px-1.5"
                      onClick={() => {
                        setPlayingOpen(false);
                        onSyncOpenRatioChange(pct / 100);
                      }}
                    >
                      {pct}%
                    </Button>
                  ))}
                </Space>
                <Tooltip title={playingOpen ? '暂停开合动画' : '往复播放 0% ↔ 100% 开合动画'}>
                  <Button
                    size="small"
                    icon={playingOpen ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
                    type={playingOpen ? 'primary' : 'default'}
                    onClick={() => setPlayingOpen((p) => !p)}
                  >
                    {playingOpen ? '暂停' : '演示'}
                  </Button>
                </Tooltip>
              </div>

              {mode === 'board' && boardResult && (
                <Button
                  size="small"
                  type="primary"
                  icon={<CopyOutlined />}
                  onClick={() => void handleCopySvg(boardResult.svg)}
                >
                  复制对比图
                </Button>
              )}

              {mode === '3d' && (
                <Space size={8} wrap>
                  <label className="flex items-center gap-1 text-caption">
                    <span className="text-2">联动视角</span>
                    <Switch size="small" checked={linkCamera} onChange={setLinkCamera} />
                  </label>
                  <label className="flex items-center gap-1 text-caption">
                    <span className="text-2">透视</span>
                    <Switch size="small" checked={semiTransparent} onChange={setSemiTransparent} />
                  </label>
                  <label className="flex items-center gap-1 text-caption">
                    <span className="text-2">底盘</span>
                    <Switch size="small" checked={showChassis} onChange={setShowChassis} />
                  </label>
                </Space>
              )}
            </Space>
          </div>
        )}
      </div>

      {/* 主对比画布区 */}
      {mode === 'board' && boardResult && (
        <div
          className={`cargo-compare-board-wrap${expanded ? ' is-expanded' : ''}`}
          style={{ background: isDark ? pal.studioBg : pal.white }}
        >
          <img
            alt="同比例尺对齐展板对比图"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(boardResult.svg)}`}
          />
        </div>
      )}

      {mode === 'drag' && (
        <CargoCompareFreeStage
          key={`${dragInit.key}-${face2D}`}
          schemes={visibleSchemes}
          view={face2D}
          dims={inlineDims}
          syncOpenRatio={syncOpenRatio}
          style={localStyle}
          initialPreset={dragInit.preset}
          initialOpacity={dragInit.opacity}
          onCopySvg={(svg) => void handleCopySvg(svg)}
        />
      )}

      {mode === '3d' && (
        <div
          ref={stageRef}
          className={`cargo-compare-stage${expanded ? ' is-expanded' : ''}`}
          style={{ background: pal.canvasBg }}
        >
          <div className="grid gap-1.5 p-1.5" style={gridCols3D}>
            {visibleSchemes.map((s, idx) => {
              const col = cols[idx];
              const boxGeo = resolveBoxGeometry(s.box);
              const boxCenter: [number, number, number] = [
                boxGeo.inner.length / 2000,
                boxGeo.inner.height / 2000,
                -boxGeo.inner.width / 2000,
              ];
              const dir = normalizeVec(initialPreset.dir);
              const initPos: [number, number, number] = [
                boxCenter[0] + dir[0] * sharedDist,
                boxCenter[1] + dir[1] * sharedDist,
                boxCenter[2] + dir[2] * sharedDist,
              ];
              const renderScheme: CargoScheme = semiTransparent
                ? { ...s, layerVisibility: { ...s.layerVisibility, semiTransparent: true } }
                : s;
              const ratioOverrides = Object.fromEntries(
                s.doors.flatMap((d) => d.leaves.map((l) => [l.id, syncOpenRatio])),
              );
              const openings = s.doors.map((d) => evaluateOpeningMetrics(d, boxGeo, ratioOverrides));
              const chassisRes = computeChassisPreview(boxGeo, s.chassisPreview);
              const isRef = idx === 0;
              return (
                <div key={s.id} className="flex flex-col rounded-md border border-line/70 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1 text-caption font-medium bg-surface-2 border-b border-line">
                    <span className="truncate text-1 inline-flex items-center gap-1.5 min-w-0">
                      <span className="truncate">
                        {s.name}
                        {isRef ? '（基准）' : ''}
                      </span>
                      {s.inheritance ? (
                        <span className="cargo-inheritance-badge is-variant">↳ 继承</span>
                      ) : baseSchemeIds?.has(s.id) ? (
                        <span className="cargo-inheritance-badge is-base">母本</span>
                      ) : null}
                    </span>
                    <span className="text-3 font-normal tabular-nums shrink-0">
                      {Math.round(boxGeo.outer.length)}×{Math.round(boxGeo.outer.width)}×{Math.round(boxGeo.outer.height)}
                    </span>
                  </div>

                  <View className={`cargo-compare-viewport${isStack3D ? ' is-stack' : ''}`}>
                    <PerspectiveCamera makeDefault position={initPos} fov={34} near={0.05} far={120} />
                    <SyncedCompareCamera
                      viewId={s.id}
                      boxCenter={boxCenter}
                      linkCamera={linkCamera}
                      syncRef={syncRef}
                    />
                    <CargoSceneContent
                      style={localStyle}
                      scheme={renderScheme}
                      boxGeo={boxGeo}
                      openings={openings}
                      cuboid={null}
                      chassisResult={chassisRes}
                      previewMode={showChassis && s.chassisPreview.enabled ? 'vehicle' : 'box'}
                      selected={null}
                      slice={{ axis: null, positionMm: 0 }}
                      isDemo={false}
                      onSelect={() => {}}
                      onToggleLeafOpen={() => {}}
                    />
                  </View>

                  {col && refCol && (
                    <div className="cargo-compare-hud">
                      <span>
                        右净口 <strong>{col.rightOpenAreaM2.toFixed(2)}</strong> m²
                        {!isRef && (
                          <span className="text-brand">
                            {fmtSignedDelta(col.rightOpenAreaM2 - refCol.rightOpenAreaM2, 2)}
                          </span>
                        )}
                      </span>
                      <span>
                        尾净口 <strong>{col.rearOpenAreaM2.toFixed(2)}</strong> m²
                        {!isRef && (
                          <span className="text-brand">
                            {fmtSignedDelta(col.rearOpenAreaM2 - refCol.rearOpenAreaM2, 2)}
                          </span>
                        )}
                      </span>
                      <span>
                        外伸 右{Math.round(col.maxOutreachRightMm)}/尾{Math.round(col.maxOutreachRearMm)}
                      </span>
                      <span>
                        高 {Math.round(col.minGroundHeightMm)}–{Math.round(col.maxGroundHeightMm)}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {active && (
            <Canvas
              className="!absolute !inset-0 !pointer-events-none"
              eventSource={stageRef as React.RefObject<HTMLElement>}
              frameloop="always"
              dpr={[1, 2]}
            >
              <View.Port />
            </Canvas>
          )}
        </div>
      )}

      {mode === 'structure' && (
        <div className="grid gap-2" style={gridColsStruct}>
          {visibleSchemes.map((s) => {
            const est = evaluateVolumeEstimate(s);
            return <VolumeSectionDiagram key={s.id} estimate={est} schemeName={s.name} scheme={s} />;
          })}
        </div>
      )}

      {/* 下方多维度指标对比表（可收起纯图截图） */}
      {!expanded && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              size="small"
              aria-label="指标分组"
              value={tableTab}
              onChange={(v) => setTableTab(v as TableTab)}
              options={[
                { label: '开门与装卸', value: 'doors' },
                { label: '容积与净空', value: 'volume' },
                { label: '综合全部指标', value: 'summary' },
                { label: '容积与结构对齐表', value: 'alignment' },
              ]}
            />
            {tableTab !== 'alignment' && (
              <span className="text-caption text-3">
                当前门开度 {Math.round(syncOpenRatio * 100)}% · 括号内为相对「{refCol?.label ?? '基准'}」差值
              </span>
            )}
          </div>
          {tableTab === 'alignment' ? (
            <CargoAlignmentTable
              schemes={schemes}
              selectedIds={selectedIds}
              onSelectedIdsChange={onSelectedIdsChange}
            />
          ) : (
            <div className="rounded-lg border border-line bg-surface-2 p-2.5 overflow-x-auto">
              <table className="w-full text-caption">
                <thead>
                  <tr className="border-b border-line text-3">
                    <th className="text-left py-1.5 pr-2 font-medium whitespace-nowrap">指标</th>
                    <th className="text-left py-1.5 pr-2 font-medium whitespace-nowrap">口径说明</th>
                    {cols.map((c) => (
                      <th key={c.schemeId} className="text-right py-1.5 px-2 font-medium whitespace-nowrap">
                        {c.label}{c.isReference ? '（基准）' : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {displayedRows.map((spec) => {
                    const refVal = refCol ? refCol[spec.key] : null;
                    const digits = spec.digits ?? 2;
                    return (
                      <tr key={spec.key} className="border-b border-line/60">
                        <td className="py-1 pr-2 text-1 whitespace-nowrap">
                          {spec.label} ({spec.unit})
                        </td>
                        <td className="py-1 pr-2 text-3 whitespace-nowrap">{spec.note}</td>
                        {cols.map((c) => {
                          const val = c[spec.key];
                          const deltaText =
                            !c.isReference && typeof val === 'number' && typeof refVal === 'number'
                              ? fmtSignedDelta(val - refVal, digits)
                              : '';
                          return (
                            <td key={c.schemeId} className="py-1 px-2 text-right tabular-nums whitespace-nowrap text-1">
                              {typeof val === 'number' ? val.toFixed(digits) : '—'}
                              {deltaText && <span className="text-brand">{deltaText}</span>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
