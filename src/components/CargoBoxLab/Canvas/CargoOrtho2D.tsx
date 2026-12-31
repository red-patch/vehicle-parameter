// 交互式 2D 正投影 / 展开 / 三向剖面 SVG 视图：支持拖拉门洞（pointerdown/pointerup/Escape 撤销事务）、
// 整车预览 L 型底盘与标准外廓叠加、4 档标注与剖切数据展示。

import { CargoDrawingReadout } from './CargoDrawingReadout';
import { CargoDrawing } from './CargoDrawing';
import { useRef, useState } from 'react';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  buildCargoOrthoSvg,
  type CargoStyle,
  type CargoScheme,
  type CargoViewMode,
  type ChassisPreviewResult,
  type DoorOpening,
  type ResolvedBoxGeometry,
  type SliceState,
} from '../../../utils/cargoBox';
import { projectCargo } from '../../../utils/cargoBox/projection';
import type { SelectedEntity } from '../useCargoBoxState';

interface CargoOrtho2DProps {
  compact?: boolean;
  style: CargoStyle;
  overview: string;
  onView?: (view: CargoViewMode) => void;
  scheme: CargoScheme;
  boxGeo: ResolvedBoxGeometry;
  viewMode: Exclude<CargoViewMode, '3d'>;
  slice: SliceState;
  previewMode: 'box' | 'vehicle';
  chassisResult: ChassisPreviewResult | null;
  selected: SelectedEntity;
  highlightedMeasureKey: string | null;
  onSelect: (entity: SelectedEntity) => void;
  onBeginDrag: () => void;
  onCommitDrag: () => void;
  onMoveDoor: (doorId: string, hOffsetMm: number, vOffsetMm: number) => void;
}

export function CargoOrtho2D({
  compact,
  boxGeo,
  onView,
  scheme,
  style,
  overview,
  viewMode,
  slice,
  previewMode,
  selected,
  onSelect,
  onBeginDrag,
  onCommitDrag,
  onMoveDoor,
}: CargoOrtho2DProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<{
    door: DoorOpening;
    startClientX: number;
    startClientY: number;
    origH: number;
    origV: number;
    scale: number;
  } | null>(null);

  if (viewMode === 'summary' || viewMode === 'section_x' || viewMode === 'section_y' || viewMode === 'section_z') {
    const svg = buildCargoOrthoSvg(scheme, viewMode, { slice, isDark, style, overview });
    const drawing = <CargoDrawing svg={svg} summary={viewMode === 'summary'} background={pal.canvasBg} />;
    if (!compact) return drawing;
    return (
      <div className="cargo-touch-sheet">
        {drawing}
        <CargoDrawingReadout view={viewMode} scheme={scheme} boxGeo={boxGeo} slice={slice} onView={onView} />
      </div>
    );
  }

  const {
    svg,
    width: W,
    height: H,
    targets,
  } = projectCargo(scheme, viewMode, { style, isDark, showChassis: previewMode === 'vehicle' });
  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const dxMm = (e.clientX - dragging.startClientX) / dragging.scale;
    const dyMm = -(e.clientY - dragging.startClientY) / dragging.scale;
    const { door } = dragging;
    const mirror = viewMode === 'left' || viewMode === 'front';
    const end = ['right', 'rear', 'outer_right', 'outer_rear'].includes(door.hAnchor);
    const top = ['roof', 'outer_top'].includes(door.vAnchor);
    onMoveDoor(
      door.id,
      Math.round(dragging.origH + (mirror !== end ? -dxMm : dxMm)),
      Math.round(dragging.origV + (top ? -dyMm : dyMm)),
    );
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(null);
    onCommitDrag();
  };

  return (
    <div className="w-full h-full flex items-center justify-center" style={{ background: pal.canvasBg }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-full max-w-[960px] select-none"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onClick={() => onSelect({ kind: 'box' })}
      >
        <image width={W} height={H} href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} />
        {targets.map(({ door: d, x, y, w: dw, h: dh, scale }) => {
          const isSel = selected?.kind === 'door' && selected.id === d.id;
          return (
            <g
              key={d.id}
              className="cursor-move"
              onClick={(e) => {
                e.stopPropagation();
                onSelect({ kind: 'door', id: d.id });
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect({ kind: 'door', id: d.id });
                if (viewMode === 'unfold') return;
                onBeginDrag();
                setDragging({
                  door: d,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origH: d.hOffsetMm,
                  origV: d.vOffsetMm,
                  scale: scale * (svgRef.current?.getScreenCTM()?.a ?? 1),
                });
              }}
            >
              <rect
                x={x}
                y={y}
                width={dw}
                height={dh}
                fill="transparent"
                stroke={isSel ? pal.doorSelected : 'none'}
                strokeWidth={isSel ? 2.2 : 1.4}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
