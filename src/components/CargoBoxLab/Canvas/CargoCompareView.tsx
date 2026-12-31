// 多维度同屏对比工作台：
// 1）3D 整箱 / 开门（单 <Canvas> + 多 <View>，同比例尺自动框选 + 6 视角预设 + 真联动旋转 + 门开度动态演示 + HUD 差值）
// 2）2D 剖面 / 投影（横剖/纵剖/水平剖/右视/后视/俯视/展开，同步开度驱动有效净口）
// 3）结构高度剖面（并排对比货台/内高/门框/三态标注与红线余量）

import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, View } from '@react-three/drei';
import { Button, Checkbox, Segmented, Slider, Space, Switch, Tooltip } from 'antd';
import {
  CompressOutlined,
  ExpandOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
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

function withSyncedOpenRatio(scheme: CargoScheme, ratio: number): CargoScheme {
  return {
    ...scheme,
    doors: scheme.doors.map((d) => ({
      ...d,
      leaves: d.leaves.map((l) => ({ ...l, openRatio: ratio })),
    })),
  };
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

interface CargoCompareViewProps {
  style: CargoStyle;
  active: boolean;
  schemes: CargoScheme[];
  selectedIds: string[];
  syncOpenRatio: number;
  onSelectedIdsChange: (ids: string[]) => void;
  onSyncOpenRatioChange: (ratio: number) => void;
}

export function CargoCompareView({
  style,
  active,
  schemes,
  selectedIds,
  syncOpenRatio,
  onSelectedIdsChange,
  onSyncOpenRatioChange,
}: CargoCompareViewProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [dimension, setDimension] = useState<CompareDimension>('3d');
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('rear_right');
  const [view2D, setView2D] = useState<Compare2DView>('section_x');
  const [preset2D, setPreset2D] = useState<'basic' | 'detailed'>('detailed');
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

  // 计算共享包围球距离：所有方案使用完全一致的比例尺，模型自动占满约 70% 视口
  const sharedDist = useMemo(() => {
    let maxL = 2.4;
    let maxW = 1.6;
    let maxH = 1.6;
    for (const s of visibleSchemes) {
      const geo = resolveBoxGeometry(s.box);
      const extraChassis = showChassis && s.chassisPreview.enabled ? s.chassisPreview.chassis.frontModuleLengthMm / 1000 : 0;
      maxL = Math.max(maxL, geo.outer.length / 1000 + extraChassis * 0.4);
      maxW = Math.max(maxW, geo.outer.width / 1000);
      maxH = Math.max(maxH, geo.outer.height / 1000);
    }
    const radius = Math.hypot(maxL, maxW, maxH) * 0.5;
    const halfFovRad = (34 * Math.PI) / 360;
    return Math.max(3.2, (radius / Math.sin(halfFovRad)) * 0.96);
  }, [visibleSchemes, showChassis]);

  const initialPreset = CAMERA_PRESETS.find((p) => p.id === cameraPreset) ?? CAMERA_PRESETS[0];
  const initialDir = normalizeVec(initialPreset.dir);
  const syncRef = useRef<SharedCameraSync>({
    version: 0,
    sourceId: '__preset__',
    relOffset: [initialDir[0] * sharedDist, initialDir[1] * sharedDist, initialDir[2] * sharedDist],
    relTarget: [0, 0, 0],
  });

  // 切换视角预设时广播给全部 3D 视口
  const handleSelectCameraPreset = (presetId: CameraPresetId) => {
    setCameraPreset(presetId);
    const preset = CAMERA_PRESETS.find((p) => p.id === presetId) ?? CAMERA_PRESETS[0];
    const dir = normalizeVec(preset.dir);
    syncRef.current = {
      version: syncRef.current.version + 1,
      sourceId: '__preset__',
      relOffset: [dir[0] * sharedDist, dir[1] * sharedDist, dir[2] * sharedDist],
      relTarget: [0, 0, 0],
    };
  };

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

  const displayedRows = useMemo(() => {
    if (tableTab === 'doors') return COMPARISON_ROWS.filter((r) => DOOR_METRIC_KEYS.has(r.key));
    if (tableTab === 'volume') return COMPARISON_ROWS.filter((r) => VOLUME_METRIC_KEYS.has(r.key));
    return COMPARISON_ROWS;
  }, [tableTab]);

  const gridColsStyle = { gridTemplateColumns: `repeat(${Math.max(1, visibleSchemes.length)}, minmax(0, 1fr))` };

  return (
    <div className="flex flex-col gap-2 h-full min-h-0 overflow-y-auto pb-2">
      {/* 顶部控制条：两行紧凑组织（方案 + 对比维度 + 场景工具） */}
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
              onChange={(v) => setDimension(v as CompareDimension)}
              options={[
                { label: '3D 整箱 / 开门', value: '3d' },
                { label: '2D 剖面 / 投影', value: '2d' },
                { label: '结构高度剖面', value: 'structure' },
              ]}
            />
            <Button
              size="small"
              icon={expanded ? <CompressOutlined /> : <ExpandOutlined />}
              onClick={() => setExpanded((e) => !e)}
            >
              {expanded ? '显示指标表' : '展开大图'}
            </Button>
          </Space>
        </div>

        {/* 场景专属工具栏 */}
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
                    onChange={(v) => setView2D(v as Compare2DView)}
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

      {/* 主对比画布区：3D 大图多视口 / 2D 剖面投影并排 / 高度结构剖面并排 */}
      {dimension === '3d' && (
        <div
          ref={stageRef}
          className={`cargo-compare-stage${expanded ? ' is-expanded' : ''}`}
          style={{ background: pal.canvasBg }}
        >
          <div className="grid gap-1.5 p-1.5" style={gridColsStyle}>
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
                    <span className="truncate text-1">
                      {s.name}
                      {isRef ? '（基准）' : ''}
                    </span>
                    <span className="text-3 font-normal tabular-nums shrink-0">
                      {Math.round(boxGeo.outer.length)}×{Math.round(boxGeo.outer.width)}×{Math.round(boxGeo.outer.height)}
                    </span>
                  </div>

                  <View className="cargo-compare-viewport">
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

                  {/* 门开度专项 HUD（当前开度实时净口 / 外伸 / 相对基准差值） */}
                  {col && refCol && (
                    <div className="cargo-compare-hud">
                      <span>
                        右净口 <strong>{col.rightOpenAreaM2.toFixed(2)}</strong> m²
                        {!isRef && (
                          <span className="text-brand">{fmtSignedDelta(col.rightOpenAreaM2 - refCol.rightOpenAreaM2, 2)}</span>
                        )}
                      </span>
                      <span>
                        尾净口 <strong>{col.rearOpenAreaM2.toFixed(2)}</strong> m²
                        {!isRef && (
                          <span className="text-brand">{fmtSignedDelta(col.rearOpenAreaM2 - refCol.rearOpenAreaM2, 2)}</span>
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
            const openScheme = withSyncedOpenRatio(s, syncOpenRatio);
            const svg = buildCargoOrthoSvg(openScheme, view2D, {
              preset: preset2D,
              isDark,
              style,
              showChassis: showChassis && s.chassisPreview.enabled,
            });
            return (
              <div key={s.id} className="flex flex-col rounded-md border border-line/70 overflow-hidden">
                <div className="flex items-center justify-between px-2.5 py-1 text-caption font-medium bg-surface-2 border-b border-line">
                  <span className="truncate text-1">
                    {s.name}
                    {idx === 0 ? '（基准）' : ''}
                  </span>
                  <span className="text-3 font-normal tabular-nums">开度 {Math.round(syncOpenRatio * 100)}%</span>
                </div>
                <div className="cargo-compare-svg-wrap" style={{ background: pal.canvasBg }}>
                  <img
                    alt={`${s.name} ${view2D} 对比图`}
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
          {visibleSchemes.map((s) => {
            const est = evaluateVolumeEstimate(s);
            return <VolumeSectionDiagram key={s.id} estimate={est} schemeName={s.name} scheme={s} />;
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
