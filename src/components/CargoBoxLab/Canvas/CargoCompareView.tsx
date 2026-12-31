// 多维度同屏对比工作台：
// 1）高频工程场景一键 presets（侧门宽 / 尾门高 / 俯视外伸 / 高度结构 / 容积剖面）联动维度 + 视角 + 排列 + 图内直显参数
// 2）支持「自动 / 上下叠排（比宽长）/ 左右并排（比高立体）」与图内参数直显（带相对基准差值 + 叠排比例条）
// 3）3D 整箱 / 开门（单 <Canvas> + 多 <View>，同比例尺 + 6 视角预设 + 真联动旋转 + 门开度演示）
// 4）2D 剖面 / 投影（同比例尺左对齐/底对齐 + 同步开度驱动有效净口）
// 5）结构高度剖面（并排/叠排对比货台/内高/门框/三态标注与红线余量）

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, View } from '@react-three/drei';
import { Button, Checkbox, Segmented, Slider, Space, Switch, Tooltip } from 'antd';
import {
  BranchesOutlined,
  CompressOutlined,
  ExpandOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  buildCargoOrthoSvg,
  buildComparisonColumns,
  COMPARISON_ROWS,
  computeChassisPreview,
  evaluateOpeningMetrics,
  evaluateVolumeEstimate,
  resolveBoxGeometry,
  type CargoScheme,
  type CargoStyle,
  type ComparisonColumn,
} from '../../../utils/cargoBox';
import { CargoAlignmentTable } from '../CargoAlignmentTable';
import { VolumeSectionDiagram } from '../VolumeSectionDiagram';
import { CargoSceneContent } from './CargoScene3D';

type CompareDimension = '3d' | '2d' | 'structure';
type Compare2DView = 'section_x' | 'section_y' | 'section_z' | 'right' | 'rear' | 'top' | 'unfold';
type CameraPresetId = 'rear_right' | 'front_right' | 'rear_left' | 'right' | 'rear' | 'top';
type TableTab = 'summary' | 'doors' | 'volume' | 'alignment';
type CompareLayoutMode = 'auto' | 'stack' | 'side';
type CompareScenarioId =
  | 'door_width'
  | 'rear_loading'
  | 'aisle_sweep'
  | 'height_stack'
  | 'volume_section';
type OverlayMetricGroup = 'door_clear' | 'sweep' | 'dims' | 'height' | 'volume';

interface SharedCameraSync {
  version: number;
  sourceId: string;
  relOffset: [number, number, number];
  relTarget: [number, number, number];
}

interface ScenarioPreset {
  id: CompareScenarioId;
  label: string;
  tip: string;
  dimension: CompareDimension;
  cameraPreset: CameraPresetId;
  view2D: Compare2DView;
  layout: 'stack' | 'side';
  overlayMetrics: OverlayMetricGroup[];
  tableTab: TableTab;
  openToFullIfClosed?: boolean;
}

interface SchemeOverlayStat {
  schemeId: string;
  rightMaxContWidthMm: number;
  rightEffW: number;
  rightEffH: number;
  rightOpenAreaM2: number;
  rearMaxContWidthMm: number;
  rearEffW: number;
  rearEffH: number;
  rearOpenAreaM2: number;
  maxOutreachRightMm: number;
  maxOutreachRearMm: number;
  totalOccupyWidthMm: number;
  totalOccupyLengthMm: number;
  innerL: number;
  innerW: number;
  innerH: number;
  outerL: number;
  outerW: number;
  outerH: number;
  unloadedVehicleHeightMm: number;
  platformHeightMm: number;
  doorClearHeightMm: number;
  doorVsInnerHeightDeltaMm: number;
  bodyVolumeM3: number;
  geometricVolumeM3: number;
  maxCuboidVolumeM3: number;
  span2DMm: number;
}

const CAMERA_PRESETS: Array<{ id: CameraPresetId; label: string; dir: [number, number, number] }> = [
  { id: 'rear_right', label: '右后等轴', dir: [0.68, 0.44, -0.58] },
  { id: 'front_right', label: '右前等轴', dir: [-0.66, 0.44, -0.61] },
  { id: 'rear_left', label: '左后等轴', dir: [0.68, 0.44, 0.58] },
  { id: 'right', label: '正右侧', dir: [0.0, 0.08, -1.0] },
  { id: 'rear', label: '正尾部', dir: [1.0, 0.08, 0.0] },
  { id: 'top', label: '正俯视', dir: [0.01, 1.0, -0.02] },
];

const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'door_width',
    label: '侧门宽',
    tip: '上下叠排 + 正右侧视角 + 直显开门宽/高与外伸占宽',
    dimension: '3d',
    cameraPreset: 'right',
    view2D: 'right',
    layout: 'stack',
    overlayMetrics: ['door_clear', 'sweep'],
    tableTab: 'doors',
    openToFullIfClosed: true,
  },
  {
    id: 'rear_loading',
    label: '尾门高',
    tip: '左右并排 + 正尾部视角 + 直显开门宽/高与高度标高',
    dimension: '3d',
    cameraPreset: 'rear',
    view2D: 'rear',
    layout: 'side',
    overlayMetrics: ['door_clear', 'height'],
    tableTab: 'doors',
    openToFullIfClosed: true,
  },
  {
    id: 'aisle_sweep',
    label: '俯视外伸',
    tip: '上下叠排 + 正俯视 + 直显外伸占宽与内外尺寸',
    dimension: '3d',
    cameraPreset: 'top',
    view2D: 'top',
    layout: 'stack',
    overlayMetrics: ['sweep', 'dims'],
    tableTab: 'doors',
    openToFullIfClosed: true,
  },
  {
    id: 'height_stack',
    label: '高度结构',
    tip: '左右并排 + 结构高度剖面 + 直显高度标高与容积',
    dimension: 'structure',
    cameraPreset: 'rear_right',
    view2D: 'section_x',
    layout: 'side',
    overlayMetrics: ['height', 'volume'],
    tableTab: 'alignment',
  },
  {
    id: 'volume_section',
    label: '容积剖面',
    tip: '上下叠排 + 2D 横剖 A–A + 直显容积与内外尺寸',
    dimension: '2d',
    cameraPreset: 'rear_right',
    view2D: 'section_x',
    layout: 'stack',
    overlayMetrics: ['volume', 'dims'],
    tableTab: 'volume',
  },
];

const OVERLAY_METRIC_OPTIONS: Array<{ id: OverlayMetricGroup; label: string }> = [
  { id: 'door_clear', label: '开门宽/高' },
  { id: 'sweep', label: '外伸/占宽' },
  { id: 'dims', label: '内外尺寸' },
  { id: 'height', label: '高度标高' },
  { id: 'volume', label: '容积' },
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

function fmtPlainDelta(delta: number, digits = 0): string {
  if (Math.abs(delta) < (digits === 0 ? 0.5 : Math.pow(10, -digits) / 2)) return '';
  const sign = delta > 0 ? '+' : '−';
  return `${sign}${Math.abs(delta).toFixed(digits)}`;
}

function withSyncedOpenRatio(scheme: CargoScheme, ratio: number): CargoScheme {
  return {
    ...scheme,
    doors: scheme.doors.map((d) => ({
      ...d,
      leaves: d.leaves.map((l) => ({ ...l, openRatio: ratio })),
    })),
  };
}

function resolveAutoLayout(
  dimension: CompareDimension,
  cameraPreset: CameraPresetId,
  view2D: Compare2DView,
): 'stack' | 'side' {
  if (dimension === '3d') {
    return cameraPreset === 'right' || cameraPreset === 'top' ? 'stack' : 'side';
  }
  if (dimension === '2d') {
    return view2D === 'right' || view2D === 'top' || view2D === 'section_x' || view2D === 'section_z'
      ? 'stack'
      : 'side';
  }
  return 'side';
}

function get2DSpanMm(
  view2D: Compare2DView,
  outerL: number,
  outerW: number,
  extraChassisMm: number,
): number {
  if (view2D === 'right' || view2D === 'top' || view2D === 'section_z') {
    return outerL + extraChassisMm;
  }
  if (view2D === 'rear' || view2D === 'section_x' || view2D === 'section_y') {
    return outerW;
  }
  return 1;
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
    // 视角预设触发（sourceId === '__preset__'）无视 linkCamera 强制全部对齐；拖拽仅在 linkCamera 开启时同步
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

/** 图内直显参数浮层 / 顶部条：支持相对基准差值 + 上下叠排横向比例条 */
function CompareOverlayPanel({
  overlayMetrics,
  stat,
  refStat,
  maxStats,
  isRef,
  isStack,
  inline,
}: {
  overlayMetrics: OverlayMetricGroup[];
  stat: SchemeOverlayStat;
  refStat: SchemeOverlayStat;
  maxStats: {
    rightMaxContWidthMm: number;
    rearMaxContWidthMm: number;
    totalOccupyWidthMm: number;
    totalOccupyLengthMm: number;
    unloadedVehicleHeightMm: number;
    geometricVolumeM3: number;
  };
  isRef: boolean;
  isStack: boolean;
  inline: boolean;
}) {
  if (overlayMetrics.length === 0) return null;

  const has = (g: OverlayMetricGroup) => overlayMetrics.includes(g);
  const chipClass = `cargo-compare-overlay-chip${isStack ? ' is-stack' : ''}`;

  const renderBar = (val: number, maxVal: number) => {
    if (!isStack || maxVal <= 0) return null;
    const pct = Math.max(4, Math.min(100, (val / maxVal) * 100));
    return (
      <div className="cargo-compare-bar-track" aria-hidden="true">
        <div
          className={`cargo-compare-bar-fill${isRef ? ' is-ref' : ''}`}
          style={{ width: `${pct.toFixed(1)}%` }}
        />
      </div>
    );
  };

  const renderDelta = (val: number, refVal: number, digits = 0) => {
    if (isRef) return null;
    const txt = fmtPlainDelta(val - refVal, digits);
    return txt ? <span className="cargo-compare-overlay-delta">{txt}</span> : null;
  };

  return (
    <div
      className={inline ? 'cargo-compare-overlay-inline' : 'cargo-compare-overlay'}
      aria-label="图内对比参数"
    >
      {has('door_clear') && (
        <>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">右连续净宽</span>
            <span className="cargo-compare-overlay-val">
              <strong>{Math.round(stat.rightMaxContWidthMm)}</strong> mm
              {renderDelta(stat.rightMaxContWidthMm, refStat.rightMaxContWidthMm, 0)}
            </span>
            {renderBar(stat.rightMaxContWidthMm, maxStats.rightMaxContWidthMm)}
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">右有效净口</span>
            <span className="cargo-compare-overlay-val">
              <strong>
                {Math.round(stat.rightEffW)}×{Math.round(stat.rightEffH)}
              </strong>{' '}
              mm · {stat.rightOpenAreaM2.toFixed(2)} m²
              {renderDelta(stat.rightOpenAreaM2, refStat.rightOpenAreaM2, 2)}
            </span>
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">尾有效净口</span>
            <span className="cargo-compare-overlay-val">
              <strong>
                {Math.round(stat.rearEffW)}×{Math.round(stat.rearEffH)}
              </strong>{' '}
              mm · {stat.rearOpenAreaM2.toFixed(2)} m²
              {renderDelta(stat.rearOpenAreaM2, refStat.rearOpenAreaM2, 2)}
            </span>
            {renderBar(stat.rearMaxContWidthMm, maxStats.rearMaxContWidthMm)}
          </div>
        </>
      )}

      {has('sweep') && (
        <>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">右 / 尾外伸</span>
            <span className="cargo-compare-overlay-val">
              右 <strong>{Math.round(stat.maxOutreachRightMm)}</strong>
              {renderDelta(stat.maxOutreachRightMm, refStat.maxOutreachRightMm, 0)} / 尾{' '}
              <strong>{Math.round(stat.maxOutreachRearMm)}</strong> mm
            </span>
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">作业总占宽</span>
            <span className="cargo-compare-overlay-val">
              <strong>{Math.round(stat.totalOccupyWidthMm)}</strong> mm
              {renderDelta(stat.totalOccupyWidthMm, refStat.totalOccupyWidthMm, 0)}
            </span>
            {renderBar(stat.totalOccupyWidthMm, maxStats.totalOccupyWidthMm)}
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">作业总占长</span>
            <span className="cargo-compare-overlay-val">
              <strong>{Math.round(stat.totalOccupyLengthMm)}</strong> mm
              {renderDelta(stat.totalOccupyLengthMm, refStat.totalOccupyLengthMm, 0)}
            </span>
          </div>
        </>
      )}

      {has('dims') && (
        <>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">内空 L×W×H</span>
            <span className="cargo-compare-overlay-val">
              <strong>
                {Math.round(stat.innerL)}×{Math.round(stat.innerW)}×{Math.round(stat.innerH)}
              </strong>{' '}
              mm
            </span>
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">外廓 L×W×H</span>
            <span className="cargo-compare-overlay-val">
              <strong>
                {Math.round(stat.outerL)}×{Math.round(stat.outerW)}×{Math.round(stat.outerH)}
              </strong>{' '}
              mm
            </span>
          </div>
        </>
      )}

      {has('height') && (
        <>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">空载车高</span>
            <span className="cargo-compare-overlay-val">
              <strong>{Math.round(stat.unloadedVehicleHeightMm)}</strong> mm
              {renderDelta(stat.unloadedVehicleHeightMm, refStat.unloadedVehicleHeightMm, 0)}
            </span>
            {renderBar(stat.unloadedVehicleHeightMm, maxStats.unloadedVehicleHeightMm)}
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">货台高</span>
            <span className="cargo-compare-overlay-val">
              <strong>{Math.round(stat.platformHeightMm)}</strong> mm
              {renderDelta(stat.platformHeightMm, refStat.platformHeightMm, 0)}
            </span>
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">门框净高 / 落差</span>
            <span className="cargo-compare-overlay-val">
              <strong>{Math.round(stat.doorClearHeightMm)}</strong> mm
              {renderDelta(stat.doorClearHeightMm, refStat.doorClearHeightMm, 0)} · 差{' '}
              {Math.round(stat.doorVsInnerHeightDeltaMm)}
            </span>
          </div>
        </>
      )}

      {has('volume') && (
        <>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">主体内容积</span>
            <span className="cargo-compare-overlay-val">
              <strong>{stat.bodyVolumeM3.toFixed(3)}</strong> m³
              {renderDelta(stat.bodyVolumeM3, refStat.bodyVolumeM3, 3)}
            </span>
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">实际几何容积</span>
            <span className="cargo-compare-overlay-val">
              <strong>{stat.geometricVolumeM3.toFixed(3)}</strong> m³
              {renderDelta(stat.geometricVolumeM3, refStat.geometricVolumeM3, 3)}
            </span>
            {renderBar(stat.geometricVolumeM3, maxStats.geometricVolumeM3)}
          </div>
          <div className={chipClass}>
            <span className="cargo-compare-overlay-label">最大长方体</span>
            <span className="cargo-compare-overlay-val">
              <strong>{stat.maxCuboidVolumeM3.toFixed(3)}</strong> m³
              {renderDelta(stat.maxCuboidVolumeM3, refStat.maxCuboidVolumeM3, 3)}
            </span>
          </div>
        </>
      )}
    </div>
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

  const [dimension, setDimension] = useState<CompareDimension>('3d');
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('rear_right');
  const [view2D, setView2D] = useState<Compare2DView>('section_x');
  const [preset2D, setPreset2D] = useState<'basic' | 'detailed'>('detailed');
  const [layoutMode, setLayoutMode] = useState<CompareLayoutMode>('auto');
  const [activeScenario, setActiveScenario] = useState<CompareScenarioId | null>(null);
  const [overlayMetrics, setOverlayMetrics] = useState<OverlayMetricGroup[]>(['door_clear', 'sweep']);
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

  const effectiveLayout: 'stack' | 'side' =
    layoutMode === 'auto' ? resolveAutoLayout(dimension, cameraPreset, view2D) : layoutMode;
  const isStack = effectiveLayout === 'stack';

  // 计算共享包围球距离：所有方案使用完全一致的比例尺；叠排宽视口下适当拉近以撑满横向空间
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
    (layout: 'stack' | 'side', presetId: CameraPresetId) => {
      const halfFovRad = (34 * Math.PI) / 360;
      const mult = layout === 'stack' && (presetId === 'right' || presetId === 'top') ? 0.84 : 0.96;
      return Math.max(2.9, (baseRadius / Math.sin(halfFovRad)) * mult);
    },
    [baseRadius],
  );

  const sharedDist = computeSharedDist(effectiveLayout, cameraPreset);
  const initialPreset = CAMERA_PRESETS.find((p) => p.id === cameraPreset) ?? CAMERA_PRESETS[0];
  const initialDir = normalizeVec(initialPreset.dir);
  const syncRef = useRef<SharedCameraSync>({
    version: 0,
    sourceId: '__preset__',
    relOffset: [initialDir[0] * sharedDist, initialDir[1] * sharedDist, initialDir[2] * sharedDist],
    relTarget: [0, 0, 0],
  });

  const broadcastPreset = useCallback(
    (presetId: CameraPresetId, layout: 'stack' | 'side') => {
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

  // 切换视角预设时广播给全部 3D 视口
  const handleSelectCameraPreset = (presetId: CameraPresetId) => {
    setActiveScenario(null);
    setCameraPreset(presetId);
    const nextLayout = layoutMode === 'auto' ? resolveAutoLayout('3d', presetId, view2D) : layoutMode;
    broadcastPreset(presetId, nextLayout);
  };

  // 一键应用工程对比场景预设
  const handleSelectScenario = (scenario: ScenarioPreset) => {
    setActiveScenario(scenario.id);
    setDimension(scenario.dimension);
    setCameraPreset(scenario.cameraPreset);
    setView2D(scenario.view2D);
    setLayoutMode(scenario.layout);
    setOverlayMetrics(scenario.overlayMetrics);
    setTableTab(scenario.tableTab);
    if (scenario.openToFullIfClosed && syncOpenRatio < 0.1) {
      setPlayingOpen(false);
      onSyncOpenRatioChange(1);
    }
    if (scenario.dimension === '3d') {
      broadcastPreset(scenario.cameraPreset, scenario.layout);
    }
  };

  const toggleOverlayMetric = (id: OverlayMetricGroup) => {
    setOverlayMetrics((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  // 当切换排列方式或显示底盘导致理想相机距离变化时，保持当前视角重新对齐
  useEffect(() => {
    if (dimension !== '3d') return;
    broadcastPreset(cameraPreset, effectiveLayout);
  }, [dimension, cameraPreset, effectiveLayout, broadcastPreset]);

  // 门开度往复动态演示（方便直观对比不同门型的开合扫掠与外伸）
  const playDirRef = useRef<1 | -1>(1);
  const openRatioRef = useRef(syncOpenRatio);
  useEffect(() => {
    openRatioRef.current = syncOpenRatio;
  }, [syncOpenRatio]);

  useEffect(() => {
    if (!playingOpen || !active || dimension === 'structure') return undefined;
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
  }, [playingOpen, active, dimension, onSyncOpenRatioChange]);

  const cols = useMemo<ComparisonColumn[]>(
    () => buildComparisonColumns(visibleSchemes, refScheme?.id, syncOpenRatio),
    [visibleSchemes, refScheme?.id, syncOpenRatio],
  );
  const refCol = cols[0];

  // 计算每方案的图内直显指标、有效净口与 2D 同比例尺跨度
  const { schemeStats, maxStats, max2DSpanMm } = useMemo(() => {
    const stats: SchemeOverlayStat[] = visibleSchemes.map((s, idx) => {
      const col = cols[idx];
      const boxGeo = resolveBoxGeometry(s.box);
      const ratioOverrides = Object.fromEntries(
        s.doors.flatMap((d) => d.leaves.map((l) => [l.id, syncOpenRatio])),
      );
      const openings = s.doors.map((d) => evaluateOpeningMetrics(d, boxGeo, ratioOverrides));
      const est = evaluateVolumeEstimate(s);

      const pickFaceEff = (face: 'right' | 'rear') => {
        const list = openings.filter((o) => o.face === face);
        if (list.length === 0) return { w: 0, h: 0 };
        const best = list.reduce((acc, cur) =>
          cur.effectiveClearWidthMm * cur.effectiveClearHeightMm >
          acc.effectiveClearWidthMm * acc.effectiveClearHeightMm
            ? cur
            : acc,
        );
        return { w: best.effectiveClearWidthMm, h: best.effectiveClearHeightMm };
      };
      const rightEff = pickFaceEff('right');
      const rearEff = pickFaceEff('rear');

      const extraChassisMm =
        showChassis && s.chassisPreview.enabled ? s.chassisPreview.chassis.frontModuleLengthMm : 0;

      return {
        schemeId: s.id,
        rightMaxContWidthMm: col?.rightMaxContWidthMm ?? 0,
        rightEffW: rightEff.w,
        rightEffH: rightEff.h,
        rightOpenAreaM2: col?.rightOpenAreaM2 ?? 0,
        rearMaxContWidthMm: col?.rearMaxContWidthMm ?? 0,
        rearEffW: rearEff.w,
        rearEffH: rearEff.h,
        rearOpenAreaM2: col?.rearOpenAreaM2 ?? 0,
        maxOutreachRightMm: col?.maxOutreachRightMm ?? 0,
        maxOutreachRearMm: col?.maxOutreachRearMm ?? 0,
        totalOccupyWidthMm: boxGeo.outer.width + (col?.maxOutreachRightMm ?? 0),
        totalOccupyLengthMm: boxGeo.outer.length + (col?.maxOutreachRearMm ?? 0),
        innerL: boxGeo.inner.length,
        innerW: boxGeo.inner.width,
        innerH: boxGeo.inner.height,
        outerL: boxGeo.outer.length,
        outerW: boxGeo.outer.width,
        outerH: boxGeo.outer.height,
        unloadedVehicleHeightMm: est.unloadedVehicleHeightMm,
        platformHeightMm: est.platformHeightMm,
        doorClearHeightMm: est.doorClearHeightMm,
        doorVsInnerHeightDeltaMm: est.doorVsInnerHeightDeltaMm,
        bodyVolumeM3: col?.bodyVolumeM3 ?? 0,
        geometricVolumeM3: col?.geometricVolumeM3 ?? 0,
        maxCuboidVolumeM3: col?.maxCuboidVolumeM3 ?? 0,
        span2DMm: get2DSpanMm(view2D, boxGeo.outer.length, boxGeo.outer.width, extraChassisMm),
      };
    });

    const maxOf = (fn: (st: SchemeOverlayStat) => number) =>
      Math.max(0, ...stats.map(fn));

    return {
      schemeStats: stats,
      maxStats: {
        rightMaxContWidthMm: maxOf((x) => x.rightMaxContWidthMm),
        rearMaxContWidthMm: maxOf((x) => x.rearMaxContWidthMm),
        totalOccupyWidthMm: maxOf((x) => x.totalOccupyWidthMm),
        totalOccupyLengthMm: maxOf((x) => x.totalOccupyLengthMm),
        unloadedVehicleHeightMm: maxOf((x) => x.unloadedVehicleHeightMm),
        geometricVolumeM3: maxOf((x) => x.geometricVolumeM3),
      },
      max2DSpanMm: Math.max(1, ...stats.map((x) => x.span2DMm)),
    };
  }, [visibleSchemes, cols, syncOpenRatio, showChassis, view2D]);

  const refStat = schemeStats[0];

  const displayedRows = useMemo(() => {
    if (tableTab === 'doors') return COMPARISON_ROWS.filter((r) => DOOR_METRIC_KEYS.has(r.key));
    if (tableTab === 'volume') return COMPARISON_ROWS.filter((r) => VOLUME_METRIC_KEYS.has(r.key));
    return COMPARISON_ROWS;
  }, [tableTab]);

  const gridColsStyle = isStack
    ? { gridTemplateColumns: 'minmax(0, 1fr)' }
    : { gridTemplateColumns: `repeat(${Math.max(1, visibleSchemes.length)}, minmax(0, 1fr))` };

  const alignLabel = isStack ? '同比例尺左对齐' : '同比例尺底对齐';

  return (
    <div className="flex flex-col gap-2 h-full min-h-0 overflow-y-auto pb-2">
      {/* 顶部控制条：方案 + 场景预设 + 排列/维度 + 图内直显参数 + 视图工具 */}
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
              aria-label="对比维度"
              value={dimension}
              onChange={(v) => {
                setActiveScenario(null);
                setDimension(v as CompareDimension);
              }}
              options={[
                { label: '3D 整箱 / 开门', value: '3d' },
                { label: '2D 剖面 / 投影', value: '2d' },
                { label: '结构高度剖面', value: 'structure' },
              ]}
            />
            <Segmented
              size="small"
              aria-label="排列方式"
              value={layoutMode}
              onChange={(v) => {
                setActiveScenario(null);
                setLayoutMode(v as CompareLayoutMode);
              }}
              options={[
                { label: '自动', value: 'auto' },
                { label: '上下叠排', value: 'stack' },
                { label: '左右并排', value: 'side' },
              ]}
            />
            <Button
              size="small"
              icon={expanded ? <CompressOutlined /> : <ExpandOutlined />}
              onClick={() => setExpanded((e) => !e)}
            >
              {expanded ? '显示指标表' : '展开大图'}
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

        {/* 快捷工程场景预设 + 图内直显参数开关 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-line/60">
          <Space size={6} wrap>
            <span className="text-caption text-3">场景</span>
            {SCENARIO_PRESETS.map((sc) => (
              <Tooltip key={sc.id} title={sc.tip}>
                <Button
                  size="small"
                  type={activeScenario === sc.id ? 'primary' : 'default'}
                  className="cargo-compare-scenario-btn"
                  onClick={() => handleSelectScenario(sc)}
                >
                  {sc.label}
                </Button>
              </Tooltip>
            ))}
          </Space>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-3">图内直显</span>
            {OVERLAY_METRIC_OPTIONS.map((opt) => {
              const activeChip = overlayMetrics.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={activeChip}
                  className={`cargo-compare-metric-chip${activeChip ? ' is-active' : ''}`}
                  onClick={() => toggleOverlayMetric(opt.id)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 视图专属工具栏 */}
        {dimension !== 'structure' && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-line/60">
            <Space size={8} wrap>
              {dimension === '3d' ? (
                <>
                  <span className="text-caption text-3">视角</span>
                  <Segmented
                    size="small"
                    aria-label="对比视角"
                    value={cameraPreset}
                    onChange={(v) => handleSelectCameraPreset(v as CameraPresetId)}
                    options={CAMERA_PRESETS.map((p) => ({ label: p.label, value: p.id }))}
                  />
                </>
              ) : (
                <>
                  <span className="text-caption text-3">2D 视图</span>
                  <Segmented
                    size="small"
                    aria-label="2D 对比视图"
                    value={view2D}
                    onChange={(v) => {
                      setActiveScenario(null);
                      setView2D(v as Compare2DView);
                    }}
                    options={[
                      { label: '横剖 A–A', value: 'section_x' },
                      { label: '纵剖 B–B', value: 'section_y' },
                      { label: '水平剖 C–C', value: 'section_z' },
                      { label: '右视', value: 'right' },
                      { label: '后视', value: 'rear' },
                      { label: '俯视', value: 'top' },
                      { label: '展开', value: 'unfold' },
                    ]}
                  />
                  <Segmented
                    size="small"
                    aria-label="2D 标注等级"
                    value={preset2D}
                    onChange={(v) => setPreset2D(v as 'basic' | 'detailed')}
                    options={[
                      { label: '基础', value: 'basic' },
                      { label: '详细', value: 'detailed' },
                    ]}
                  />
                </>
              )}
            </Space>

            <Space size={10} wrap>
              <div className="flex items-center gap-1.5 text-caption">
                <span className="text-2">门开度</span>
                <Slider
                  className="w-[100px] m-0"
                  min={0}
                  max={100}
                  value={Math.round(syncOpenRatio * 100)}
                  onChange={(v) => onSyncOpenRatioChange(v / 100)}
                />
                <span className="w-[34px] tabular-nums">{Math.round(syncOpenRatio * 100)}%</span>
                <Space size={2}>
                  {[0, 50, 100].map((pct) => (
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
                <Tooltip title={playingOpen ? '暂停开门动态对比' : '往复播放 0% ↔ 100% 开合动画'}>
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

              {dimension === '3d' && (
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

      {/* 主对比画布区：3D 大图多视口 / 2D 剖面投影并排或叠排 / 高度结构剖面 */}
      {dimension === '3d' && (
        <div
          ref={stageRef}
          className={`cargo-compare-stage${expanded ? ' is-expanded' : ''}`}
          style={{ background: pal.canvasBg }}
        >
          <div className="grid gap-1.5 p-1.5" style={gridColsStyle}>
            {visibleSchemes.map((s, idx) => {
              const col = cols[idx];
              const stat = schemeStats[idx];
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
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="cargo-compare-align-badge">
                        {isStack ? '同比例尺叠排' : '同比例尺并排'}
                      </span>
                      <span className="text-3 font-normal tabular-nums">
                        {Math.round(boxGeo.outer.length)}×{Math.round(boxGeo.outer.width)}×{Math.round(boxGeo.outer.height)}
                      </span>
                    </div>
                  </div>

                  <div className="cargo-compare-view-wrap">
                    <View className={`cargo-compare-viewport${isStack ? ' is-stack' : ''}`}>
                      <PerspectiveCamera makeDefault position={initPos} fov={34} near={0.05} far={120} />
                      <SyncedCompareCamera
                        viewId={s.id}
                        boxCenter={boxCenter}
                        linkCamera={linkCamera}
                        syncRef={syncRef}
                      />
                      <CargoSceneContent
                        style={style}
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

                    {stat && refStat && (
                      <CompareOverlayPanel
                        overlayMetrics={overlayMetrics}
                        stat={stat}
                        refStat={refStat}
                        maxStats={maxStats}
                        isRef={isRef}
                        isStack={isStack}
                        inline={false}
                      />
                    )}
                  </div>

                  {/* 门开度专项 HUD（当前开度实时净口 / 外伸 / 相对基准差值） */}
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

      {dimension === '2d' && (
        <div
          className="grid gap-2 rounded-lg border border-line p-2"
          style={{ ...gridColsStyle, background: pal.canvasBg }}
        >
          {visibleSchemes.map((s, idx) => {
            const stat = schemeStats[idx];
            const isRef = idx === 0;
            const openScheme = withSyncedOpenRatio(s, syncOpenRatio);
            const svg = buildCargoOrthoSvg(openScheme, view2D, {
              preset: preset2D,
              isDark,
              style,
              showChassis: showChassis && s.chassisPreview.enabled,
            });
            const widthPct =
              isStack && view2D !== 'unfold' && stat
                ? Math.max(40, (stat.span2DMm / max2DSpanMm) * 100)
                : 100;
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
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="cargo-compare-align-badge">{alignLabel}</span>
                    <span className="text-3 font-normal tabular-nums">开度 {Math.round(syncOpenRatio * 100)}%</span>
                  </div>
                </div>
                {stat && refStat && (
                  <CompareOverlayPanel
                    overlayMetrics={overlayMetrics}
                    stat={stat}
                    refStat={refStat}
                    maxStats={maxStats}
                    isRef={isRef}
                    isStack={isStack}
                    inline
                  />
                )}
                <div
                  className={`cargo-compare-svg-wrap${isStack ? ' is-stack' : ' is-side'}`}
                  style={{ background: pal.canvasBg }}
                >
                  <img
                    alt={`${s.name} ${view2D} 对比图`}
                    style={isStack && view2D !== 'unfold' ? { width: `${widthPct.toFixed(1)}%` } : undefined}
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {dimension === 'structure' && (
        <div className="grid gap-2" style={gridColsStyle}>
          {visibleSchemes.map((s, idx) => {
            const est = evaluateVolumeEstimate(s);
            const stat = schemeStats[idx];
            const isRef = idx === 0;
            return (
              <div key={s.id} className="flex flex-col rounded-lg border border-line overflow-hidden bg-surface-1">
                {stat && refStat && (
                  <CompareOverlayPanel
                    overlayMetrics={overlayMetrics}
                    stat={stat}
                    refStat={refStat}
                    maxStats={maxStats}
                    isRef={isRef}
                    isStack={isStack}
                    inline
                  />
                )}
                <VolumeSectionDiagram estimate={est} schemeName={s.name} scheme={s} />
              </div>
            );
          })}
        </div>
      )}

      {/* 下方多维度指标对比表（可收起以展开全屏大图） */}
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
