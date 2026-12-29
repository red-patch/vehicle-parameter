// 货箱设计工作台（CargoBoxLab）顶层入口
// 支持设计/演示/多方案对比、货箱/整车预览（L 型底盘）、2D/3D/剖视/展开、Undo/Redo 与跨模块联动。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, InputNumber, Slider, Segmented, Skeleton, Space, Tooltip, message } from 'antd';
import {
  CopyOutlined,
  FileExcelOutlined,
  FileImageOutlined,
  FilePdfOutlined,
  Html5Outlined,
  SaveOutlined,
} from '@ant-design/icons';
import type { ExportActionItem } from '../common/ExportActionButton';
import { useVehicleStore } from '../../store/vehicleStore';
import {
  applyCargoTransfer,
  buildCargoOrthoSvg,
  rasterizeSvgToPng,
  type AxisKey,
  buildDockFitTransferFromCargoBox,
  distributeDoorsEvenly,
  getFaceDimensions,
  instantiateSchemeFromTemplate,
  BUILTIN_CARGO_TEMPLATES,
  mirrorDoorOpening,
  type AnnotationPreset,
  type CargoViewMode,
  type DoorOpening,
  type InternalMember,
  type WallFace,
} from '../../utils/cargoBox';
import { sectionRange } from '../../utils/cargoBox/drawing';
import { useCargoBoxState } from './useCargoBoxState';
import { CargoTopBar } from './CargoTopBar';
import { CargoObjectTree } from './CargoObjectTree';
import { CargoInspector } from './CargoInspector';
import { CargoBottomBar } from './CargoBottomBar';
import { CargoScene3D } from './Canvas/CargoScene3D';
import { CargoOrtho2D } from './Canvas/CargoOrtho2D';
import { CargoCompareView } from './Canvas/CargoCompareView';
import { CargoImportModal } from './modals/CargoImportModal';
import { CargoExportModal } from './modals/CargoExportModal';
import './CargoBoxLab.css';

const VIEW_OPTIONS: Array<{ label: string; value: CargoViewMode }> = [
  { label: '3D', value: '3d' },
  { label: '右视', value: 'right' },
  { label: '左视', value: 'left' },
  { label: '后视', value: 'rear' },
  { label: '前视', value: 'front' },
  { label: '俯视', value: 'top' },
  { label: '展开', value: 'unfold' },
  { label: '横剖', value: 'section_x' },
  { label: '纵剖', value: 'section_y' },
  { label: '水平剖', value: 'section_z' },
  { label: '汇总图纸', value: 'summary' },
];

export interface CargoBoxLabProps {
  active: boolean;
}

export default function CargoBoxLab({ active }: CargoBoxLabProps) {
  const st = useCargoBoxState();
  const pendingCargoBoxTransfer = useVehicleStore((s) => s.pendingCargoBoxTransfer);
  const setPendingCargoBoxTransfer = useVehicleStore((s) => s.setPendingCargoBoxTransfer);
  const setPendingDockFitTransfer = useVehicleStore((s) => s.setPendingDockFitTransfer);

  const [importOpen, setImportOpen] = useState(false);
  const [exportState, setExportState] = useState<{ open: boolean; format: string }>({
    open: false,
    format: 'png',
  });

  // 消费来自「整车设计」等模块的一次性传输信号
  useEffect(() => {
    if (!pendingCargoBoxTransfer || !st.activeScheme) return;
    const mode = pendingCargoBoxTransfer.chassisOnly ? 'chassis_only' : 'full';
    if (mode === 'chassis_only') {
      const { scheme } = applyCargoTransfer(st.activeScheme, pendingCargoBoxTransfer, 'chassis_only');
      st.updateActiveScheme(() => scheme);
      st.setPreviewMode('vehicle');
      message.success(`已从「${pendingCargoBoxTransfer.sourceLabel}」导入底盘与标准外廓`);
    } else {
      const base = instantiateSchemeFromTemplate(
        BUILTIN_CARGO_TEMPLATES[1],
        st.activeProjectId || 'proj-default',
        `导入 · ${pendingCargoBoxTransfer.sourceLabel}`,
      );
      const { scheme } = applyCargoTransfer(base, pendingCargoBoxTransfer, 'full');
      st.addScheme(scheme);
      st.setPreviewMode('vehicle');
      message.success(`已从「${pendingCargoBoxTransfer.sourceLabel}」新建货箱方案`);
    }
    setPendingCargoBoxTransfer(null);
  }, [pendingCargoBoxTransfer, setPendingCargoBoxTransfer, st]);

  // 快捷键（仅 active 时绑定）：Escape 取消拖动，Cmd/Ctrl+Z 撤销，Cmd/Ctrl+Shift+Z 重做
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        st.cancelDrag();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        e.preventDefault();
        if (e.shiftKey) st.redo();
        else st.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, st]);

  const exportItems = useMemo<ExportActionItem[]>(
    () => [
      { key: 'png', icon: <FileImageOutlined />, label: '导出 PNG', onClick: () => setExportState({ open: true, format: 'png' }) },
      { key: 'pdf-single', icon: <FilePdfOutlined />, label: '单方案尺寸 PDF', onClick: () => setExportState({ open: true, format: 'pdf-single' }) },
      { key: 'pdf-compare', icon: <FilePdfOutlined />, label: '多方案对比 PDF', onClick: () => setExportState({ open: true, format: 'pdf-compare' }) },
      { key: 'excel', icon: <FileExcelOutlined />, label: '导出 Excel', onClick: () => setExportState({ open: true, format: 'excel' }) },
      { key: 'html-offline', icon: <Html5Outlined />, label: '离线交互 HTML', onClick: () => setExportState({ open: true, format: 'html-offline' }) },
      { key: 'json', icon: <SaveOutlined />, label: '导出 JSON', onClick: () => setExportState({ open: true, format: 'json' }) },
    ],
    [],
  );

  const handleAddDoor = useCallback(() => {
    if (!st.activeScheme) return;
    const idx = st.activeScheme.doors.length + 1;
    const door: DoorOpening = {
      id: `door-${Date.now()}`,
      code: `D${idx}`,
      label: `门洞 ${idx}`,
      face: 'right',
      doorType: 'swing_single',
      hAnchor: 'front',
      hOffsetMm: 200,
      vAnchor: 'floor',
      vOffsetMm: 0,
      structWidthMm: 1000,
      structHeightMm: 1750,
      frame: { leftMm: 35, rightMm: 35, topMm: 35, bottomMm: 20, sillHeightMm: 20, innerProtrusionMm: 0 },
      leaves: [
        {
          id: `leaf-${Date.now()}`,
          label: '门扇',
          widthRatio: 1,
          thicknessMm: 40,
          hingeSide: 'front',
          hingeOffsetMm: 5,
          openDirection: 'outward',
          maxOpenAngleDeg: 180,
          maxTravelMm: 0,
          openRatio: 0,
        },
      ],
    };
    st.updateActiveScheme((prev) => ({ ...prev, doors: [...prev.doors, door] }));
    st.setSelected({ kind: 'door', id: door.id });
  }, [st]);

  const handleAddMember = useCallback(() => {
    if (!st.activeScheme || !st.boxGeo) return;
    const member: InternalMember = {
      id: `mem-${Date.now()}`,
      label: `管货槽 ${st.activeScheme.members.length + 1}`,
      kind: 'cargo_rail',
      side: 'both',
      xBinding: 'full_length',
      xStartMm: 0,
      xEndMm: st.boxGeo.inner.length,
      yStartMm: 0,
      yEndMm: 100,
      depthMm: 100,
      zBottomMm: 800,
      heightMm: 100,
      count: 1,
      verticalGapMm: 0,
    };
    st.updateActiveScheme((prev) => ({ ...prev, members: [...prev.members, member] }));
    st.setSelected({ kind: 'member', id: member.id });
  }, [st]);

  const handleAddEnv = useCallback(() => {
    if (!st.activeScheme || !st.boxGeo) return;
    const env = {
      id: `env-${Date.now()}`,
      label: `托盘 ${st.activeScheme.envObjects.length + 1}`,
      kind: 'pallet' as const,
      xMm: st.boxGeo.inner.length + 900,
      yMm: st.boxGeo.inner.width / 2,
      zMm: -st.boxGeo.floorHeightMm,
      lengthMm: 1200,
      widthMm: 1000,
      heightMm: 1400,
      isObstacle: true,
    };
    st.updateActiveScheme((prev) => ({ ...prev, envObjects: [...prev.envObjects, env] }));
    st.setSelected({ kind: 'env', id: env.id });
  }, [st]);

  const handleSendToDockFit = useCallback(() => {
    if (!st.activeScheme) return;
    const { payload, unmappedNotes } = buildDockFitTransferFromCargoBox(st.activeScheme);
    setPendingDockFitTransfer(payload);
    message.info(
      unmappedNotes.length > 0
        ? `已发送至月台适配（${unmappedNotes[0]}）`
        : '已发送尾门参数至月台适配',
    );
  }, [setPendingDockFitTransfer, st.activeScheme]);

  if (st.loading || !st.activeScheme || !st.boxGeo) {
    return <Skeleton active className="p-4" />;
  }

  const scheme = st.activeScheme;
  const summary = st.viewMode === 'summary';
  const axis = st.viewMode.startsWith('section_') ? st.viewMode.slice(-1) as AxisKey : null;
  const range = axis && sectionRange(scheme, st.boxGeo, axis, st.slice);
  const drawing = summary || Boolean(axis);
  const copyDrawing = async () => {
    try {
      // WebKit 要求 write 在点击事件中同步调用，图片可异步编码。
      const png = buildCargoOrthoSvg(scheme, 'summary', { slice: st.slice });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': rasterizeSvgToPng(png) })]);
      message.success('汇总图纸已复制，可直接粘贴');
    } catch {
      message.warning('无法写入剪贴板，请从顶部导出 PNG');
    }
  };
  const isDemo = st.workspaceMode === 'demo';
  const isCompare = st.workspaceMode === 'compare';

  return (
    <div className="cargo-box-lab">
      <CargoTopBar
        projects={st.projects}
        projectSchemes={st.projectSchemes}
        activeProjectId={st.activeProjectId}
        activeScheme={scheme}
        workspaceMode={st.workspaceMode}
        previewMode={st.previewMode}
        canUndo={st.canUndo}
        canRedo={st.canRedo}
        playingViews={st.playingViews}
        onSelectProject={(pid) => {
          st.setActiveProjectId(pid);
          const first = st.schemes.find((s) => s.projectId === pid);
          if (first) st.setActiveSchemeId(first.id);
        }}
        onSelectScheme={st.setActiveSchemeId}
        onModeChange={st.switchWorkspaceMode}
        onPreviewModeChange={(m) => {
          st.setPreviewMode(m);
          if (m === 'vehicle' && !scheme.chassisPreview.enabled) {
            st.updateActiveScheme((prev) => ({
              ...prev,
              chassisPreview: { ...prev.chassisPreview, enabled: true, visible: true },
            }));
          }
        }}
        onUndo={st.undo}
        onRedo={st.redo}
        onOpenImport={() => setImportOpen(true)}
        onDuplicate={st.duplicateActiveScheme}
        onSaveVersion={() => st.createVersionSnapshot(`手动快照 ${new Date().toLocaleTimeString()}`)}
        onRestoreVersion={st.restoreVersion}
        onSaveView={() => st.saveCurrentView(`视角 ${scheme.savedViews.length + 1}`)}
        onTogglePlayViews={() => st.setPlayingViews((v) => !v)}
        onSendToDockFit={handleSendToDockFit}
        exportItems={exportItems}
      />

      {isCompare ? (
        <div className="cargo-box-main is-compare">
          <CargoCompareView
            active={active && isCompare}
            schemes={st.schemes}
            selectedIds={st.compareSchemeIds}
            syncOpenRatio={st.syncOpenRatio}
            onSelectedIdsChange={st.setCompareSchemeIds}
            onSyncOpenRatioChange={st.setSyncOpenRatio}
          />
        </div>
      ) : (
        <>
          <div className={`cargo-box-main ${isDemo || drawing ? 'is-demo' : ''}`}>
            {!isDemo && !drawing && (
              <CargoObjectTree
                scheme={scheme}
                selected={st.selected}
                onSelect={st.setSelected}
                onAddDoor={handleAddDoor}
                onAddMember={handleAddMember}
                onAddEnv={handleAddEnv}
                onToggleDoorHidden={(id) =>
                  st.updateActiveScheme((p) => ({
                    ...p,
                    doors: p.doors.map((d) => (d.id === id ? { ...d, hidden: !d.hidden } : d)),
                  }))
                }
                onToggleMemberHidden={(id) =>
                  st.updateActiveScheme((p) => ({
                    ...p,
                    members: p.members.map((m) => (m.id === id ? { ...m, hidden: !m.hidden } : m)),
                  }))
                }
                onDeleteDoor={(id) =>
                  st.updateActiveScheme((p) => ({
                    ...p,
                    doors: p.doors.filter((d) => d.id !== id),
                    annotationOffsets: p.annotationOffsets.map((a) =>
                      a.anchorObjectId === id ? { ...a, invalidated: true } : a,
                    ),
                  }))
                }
                onDeleteMember={(id) =>
                  st.updateActiveScheme((p) => ({ ...p, members: p.members.filter((m) => m.id !== id) }))
                }
                onDeleteEnv={(id) =>
                  st.updateActiveScheme((p) => ({ ...p, envObjects: p.envObjects.filter((e) => e.id !== id) }))
                }
              />
            )}

            <div className="cargo-box-canvas-wrap">
              <div className="cargo-box-canvas-toolbar">
                <Segmented
                  size="small"
                  className="cargo-view-switch"
                  value={st.viewMode}
                  onChange={(v) => st.setViewMode(v as CargoViewMode)}
                  options={VIEW_OPTIONS}
                />
                <Space size={6} wrap>
                  {st.viewMode === '3d' && (
                    <Segmented
                      size="small"
                      value={st.projection}
                      onChange={(v) => st.setProjection(v as 'perspective' | 'ortho')}
                      options={[
                        { label: '透视', value: 'perspective' },
                        { label: '正交', value: 'ortho' },
                      ]}
                    />
                  )}
                  {summary && (
                    <Button size="small" type="primary" icon={<CopyOutlined />} onClick={copyDrawing}>
                      一键复制图纸
                    </Button>
                  )}
                  {axis && range && (
                    <Space size={8}>
                      {axis.toUpperCase()}
                      <Slider style={{ width: 120 }} min={range.min} max={range.max} value={range.position}
                        onChange={(positionMm) => st.setSlice({ axis, positionMm })} />
                      <InputNumber size="small" min={range.min} max={range.max} value={range.position}
                        onChange={(value) => value !== null && st.setSlice({ axis, positionMm: value })} suffix="mm" />
                    </Space>
                  )}
                  {!summary && st.viewMode !== '3d' && <Segmented
                    size="small"
                    value={scheme.annotationPreset}
                    onChange={(v) =>
                      st.updateActiveScheme((p) => ({ ...p, annotationPreset: v as AnnotationPreset }))
                    }
                    options={[
                      { label: '纯净', value: 'clean' },
                      { label: '基础', value: 'basic' },
                      { label: '详细', value: 'detailed' },
                    ]}
                  />}
                  {st.viewMode === '3d' && <Tooltip title="半透明查看箱内构件">
                    <Button
                      size="small"
                      type={scheme.layerVisibility.semiTransparent ? 'primary' : 'default'}
                      onClick={() =>
                        st.updateActiveScheme((p) => ({
                          ...p,
                          layerVisibility: {
                            ...p.layerVisibility,
                            semiTransparent: !p.layerVisibility.semiTransparent,
                          },
                        }))
                      }
                    >
                      透视箱体
                    </Button>
                  </Tooltip>}
                  {st.viewMode === '3d' && st.previewMode === 'vehicle' && (
                    <Button
                      size="small"
                      onClick={() =>
                        st.updateActiveScheme((p) => ({
                          ...p,
                          chassisPreview: {
                            ...p.chassisPreview,
                            visible: !p.chassisPreview.visible,
                          },
                        }))
                      }
                    >
                      {scheme.chassisPreview.visible ? '隐藏底盘' : '显示底盘'}
                    </Button>
                  )}
                </Space>
              </div>

              <div className="cargo-box-canvas-body">
                {st.viewMode === '3d' ? (
                  <CargoScene3D
                    active={active && !isCompare}
                    projection={st.projection}
                    scheme={scheme}
                    boxGeo={st.boxGeo}
                    openings={st.openings}
                    cuboid={st.cuboidResult}
                    chassisResult={st.chassisPreviewResult}
                    previewMode={st.previewMode}
                    selected={st.selected}
                    slice={st.slice}
                    isDemo={isDemo}
                    onSelect={st.setSelected}
                    onToggleLeafOpen={(doorId, leafId) =>
                      st.updateActiveScheme((p) => ({
                        ...p,
                        doors: p.doors.map((d) =>
                          d.id === doorId
                            ? {
                                ...d,
                                leaves: d.leaves.map((l) =>
                                  l.id === leafId
                                    ? { ...l, openRatio: l.openRatio > 0.5 ? 0 : 1 }
                                    : l,
                                ),
                              }
                            : d,
                        ),
                      }))
                    }
                  />
                ) : (
                  <CargoOrtho2D
                    scheme={scheme}
                    boxGeo={st.boxGeo}
                    viewMode={st.viewMode}
                    slice={st.slice}
                    previewMode={st.previewMode}
                    chassisResult={st.chassisPreviewResult}
                    selected={st.selected}
                    highlightedMeasureKey={st.highlightedMeasureKey}
                    onSelect={st.setSelected}
                    onBeginDrag={st.beginDrag}
                    onCommitDrag={st.commitDrag}
                    onMoveDoor={(doorId, hOff, vOff) =>
                      st.updateActiveScheme(
                        (p) => ({
                          ...p,
                          doors: p.doors.map((d) =>
                            d.id === doorId ? { ...d, hOffsetMm: hOff, vOffsetMm: vOff } : d,
                          ),
                        }),
                        { recordUndo: false },
                      )
                    }
                  />
                )}
              </div>
            </div>

            {!isDemo && !drawing && (
              <CargoInspector
                scheme={scheme}
                boxGeo={st.boxGeo}
                openings={st.openings}
                chassisResult={st.chassisPreviewResult}
                issues={st.validationIssues}
                selected={st.selected}
                onUpdate={(fn) => st.updateActiveScheme(fn)}
                onSelect={st.setSelected}
                onDuplicateDoor={(doorId) => {
                  const src = scheme.doors.find((d) => d.id === doorId);
                  if (!src) return;
                  const copy: DoorOpening = {
                    ...structuredClone(src),
                    id: `door-${Date.now()}`,
                    code: `${src.code}C`,
                    hOffsetMm: src.hOffsetMm + src.structWidthMm + 120,
                    leaves: src.leaves.map((l, i) => ({ ...l, id: `leaf-${Date.now()}-${i}` })),
                  };
                  st.updateActiveScheme((p) => ({ ...p, doors: [...p.doors, copy] }));
                }}
                onMirrorDoor={(doorId) => {
                  const src = scheme.doors.find((d) => d.id === doorId);
                  if (!src) return;
                  const mirrored = mirrorDoorOpening(src);
                  st.updateActiveScheme((p) => ({ ...p, doors: [...p.doors, mirrored] }));
                }}
                onDistributeFace={(face: WallFace) => {
                  const f = getFaceDimensions(face, st.boxGeo!);
                  const onFace = scheme.doors.filter((d) => d.face === face);
                  const distributed = distributeDoorsEvenly(onFace, f.innerSpanMm);
                  const map = new Map(distributed.map((d) => [d.id, d]));
                  st.updateActiveScheme((p) => ({
                    ...p,
                    doors: p.doors.map((d) => map.get(d.id) ?? d),
                  }));
                }}
              />
            )}
          </div>

          {!drawing && <CargoBottomBar
            scheme={scheme}
            boxGeo={st.boxGeo}
            report={st.measurementReport}
            cuboid={st.cuboidResult}
            collision={st.collisionResult}
            workerBusy={st.workerBusy}
            slice={st.slice}
            highlightedMeasureKey={st.highlightedMeasureKey}
            onHighlightMeasure={st.setHighlightedMeasureKey}
            onSliceChange={st.setSlice}
            onOpenAllDoors={(ratio) =>
              st.updateActiveScheme((p) => ({
                ...p,
                doors: p.doors.map((d) => ({
                  ...d,
                  leaves: d.leaves.map((l) => ({ ...l, openRatio: ratio })),
                })),
              }))
            }
            onLeafRatioChange={(doorId, leafId, ratio) =>
              st.updateActiveScheme(
                (p) => ({
                  ...p,
                  doors: p.doors.map((d) =>
                    d.id === doorId
                      ? {
                          ...d,
                          leaves: d.leaves.map((l) =>
                            l.id === leafId ? { ...l, openRatio: ratio } : l,
                          ),
                        }
                      : d,
                  ),
                }),
                { recordUndo: false },
              )
            }
            onTargetVolumeChange={(val) =>
              st.updateActiveScheme((p) => ({
                ...p,
                measurement: { ...p.measurement, targetVolumeM3: val },
              }))
            }
            onMinModeChange={(mode) =>
              st.updateActiveScheme((p) => ({
                ...p,
                measurement: { ...p.measurement, minClearanceMode: mode },
              }))
            }
            onScopeChange={(scopeId) =>
              st.updateActiveScheme((p) => ({
                ...p,
                measurement: { ...p.measurement, scopeId },
              }))
            }
          />}
        </>
      )}

      <CargoImportModal
        open={importOpen}
        projectId={st.activeProjectId || 'proj-default'}
        activeScheme={scheme}
        personalTemplates={st.templates}
        onClose={() => setImportOpen(false)}
        onCreateScheme={st.addScheme}
        onUpdateActiveScheme={(next) => st.updateActiveScheme(() => next)}
      />

      <CargoExportModal
        key={String(exportState.open)}
        open={exportState.open}
        defaultFormat={exportState.format}
        activeScheme={scheme}
        compareSchemes={st.schemes.filter((s) => st.compareSchemeIds.includes(s.id))}
        viewMode={st.viewMode}
        slice={st.slice}
        previewVehicle={st.previewMode === 'vehicle'}
        syncOpenRatio={st.syncOpenRatio}
        onClose={() => setExportState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
