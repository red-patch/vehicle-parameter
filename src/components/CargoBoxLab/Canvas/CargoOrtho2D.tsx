// 交互式 2D 正投影 / 展开 / 三向剖面 SVG 视图：支持拖拉门洞（pointerdown/pointerup/Escape 撤销事务）、
// 整车预览 L 型底盘与标准外廓叠加、4 档标注与剖切数据展示。

import { useRef, useState } from 'react';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  buildCargoOrthoSvg,
  getFaceDimensions,
  getStaticClearUv,
  type CargoScheme,
  type CargoViewMode,
  type ChassisPreviewResult,
  type DoorOpening,
  type ResolvedBoxGeometry,
  type SliceState,
  type WallFace,
} from '../../../utils/cargoBox';
import type { SelectedEntity } from '../useCargoBoxState';

interface CargoOrtho2DProps {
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
  scheme,
  boxGeo,
  viewMode,
  slice,
  previewMode,
  chassisResult,
  selected,
  onSelect,
  onBeginDrag,
  onCommitDrag,
  onMoveDoor,
}: CargoOrtho2DProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [dragging, setDragging] = useState<{
    door: DoorOpening;
    startClientX: number;
    startClientY: number;
    origH: number;
    origV: number;
    scale: number;
  } | null>(null);

  const W = 820;
  const H = 480;
  const pad = 74;
  const showDims = scheme.annotationPreset !== 'clean';
  const showDetail = scheme.annotationPreset === 'detailed' || scheme.annotationPreset === 'custom';

  if (viewMode === 'summary' || viewMode === 'section_x' || viewMode === 'section_y' || viewMode === 'section_z') {
    const svg = buildCargoOrthoSvg(scheme, viewMode, { slice, isDark });
    return (
      <button type="button" className={`cargo-drawing ${zoomed ? 'is-zoomed' : ''}`}
        title={zoomed ? '适应画布' : '放大查看'} onClick={() => setZoomed(!zoomed)}
        style={{ background: pal.canvasBg }}>
        <img
          alt={viewMode === 'summary' ? '货箱汇总图纸' : '货箱剖面图'}
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
        />
      </button>
    );
  }

  // 同尺度展开图
  if (viewMode === 'unfold') {
    const L = boxGeo.outer.length;
    const BW = boxGeo.outer.width;
    const BH = boxGeo.outer.height;
    const scale = Math.min((W - pad * 2) / (L + BW * 2 + 120), (H - pad * 2) / (BH * 2 + BW + 120));
    const ox = (W - (BW + L + BW) * scale) / 2;
    const oy = (H - (BH + BW + BH) * scale) / 2;
    const s = (n: number) => n * scale;

    const renderFaceDoors = (face: WallFace, fx: number, fy: number, fW: number, fH: number) => {
      const f = getFaceDimensions(face, boxGeo);
      return scheme.doors
        .filter((d) => d.face === face)
        .map((d) => {
          const uv = getStaticClearUv(d, boxGeo);
          const dx = fx + ((uv.struct.uMin + f.innerOffsetStartMm) / f.outerSpanMm) * fW;
          const dy = fy + fH - ((uv.struct.vMax + f.innerFloorOffsetMm) / f.outerHeightMm) * fH;
          const dw = (d.structWidthMm / f.outerSpanMm) * fW;
          const dh = (d.structHeightMm / f.outerHeightMm) * fH;
          return (
            <g key={d.id} onClick={() => onSelect({ kind: 'door', id: d.id })} className="cursor-pointer">
              <rect x={dx} y={dy} width={dw} height={dh} fill={pal.doorSelectedFill} stroke={pal.doorLeafStroke} strokeWidth={1.2} />
              {showDims && (
                <text x={dx + dw / 2} y={dy + dh / 2 + 4} textAnchor="middle" fill={pal.textPrimary} fontSize={11} fontWeight={600}>{d.code}</text>
              )}
            </g>
          );
        });
    };

    return (
      <div className="w-full h-full flex items-center justify-center" style={{ background: pal.canvasBg }}>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full max-w-[960px]">
          <rect x={ox + s(BW)} y={oy + s(BH)} width={s(L)} height={s(BW)} fill={pal.panelInner} stroke={pal.panelEdge} />
          <rect x={ox + s(BW)} y={oy} width={s(L)} height={s(BH)} fill={pal.panelOuter} stroke={pal.panelEdge} />
          <rect x={ox + s(BW)} y={oy + s(BH + BW)} width={s(L)} height={s(BH)} fill={pal.panelOuter} stroke={pal.panelEdge} />
          <rect x={ox} y={oy + s(BH)} width={s(BW)} height={s(BH)} fill={pal.panelOuter} stroke={pal.panelEdge} />
          <rect x={ox + s(BW + L)} y={oy + s(BH)} width={s(BW)} height={s(BH)} fill={pal.panelOuter} stroke={pal.panelEdge} />
          {renderFaceDoors('left', ox + s(BW), oy, s(L), s(BH))}
          {renderFaceDoors('right', ox + s(BW), oy + s(BH + BW), s(L), s(BH))}
          {renderFaceDoors('front', ox, oy + s(BH), s(BW), s(BH))}
          {renderFaceDoors('rear', ox + s(BW + L), oy + s(BH), s(BW), s(BH))}
          {showDims && (
            <>
              <text x={ox + s(BW + L / 2)} y={oy + s(BH + BW / 2) + 4} textAnchor="middle" fill={pal.textSecondary} fontSize={11}>顶面</text>
              <text x={ox + s(BW + L / 2)} y={oy + s(BH / 2) - 4} textAnchor="middle" fill={pal.textSecondary} fontSize={11}>左侧面</text>
              <text x={ox + s(BW + L / 2)} y={oy + s(BH + BW + BH / 2) - 4} textAnchor="middle" fill={pal.textSecondary} fontSize={11}>右侧面</text>
              <text x={ox + s(BW / 2)} y={oy + s(BH + BH / 2)} textAnchor="middle" fill={pal.textSecondary} fontSize={11}>前</text>
              <text x={ox + s(BW + L + BW / 2)} y={oy + s(BH + BH / 2)} textAnchor="middle" fill={pal.textSecondary} fontSize={11}>后</text>
            </>
          )}
        </svg>
      </div>
    );
  }

  // 四向正投影与俯视（支持拖动门洞）
  const face: WallFace = viewMode === 'top' ? 'roof' : viewMode;
  const f = getFaceDimensions(face, boxGeo);
  const scale = Math.min((W - pad * 2) / Math.max(1, f.outerSpanMm), (H - pad * 2) / Math.max(1, f.outerHeightMm));
  const ox = (W - f.outerSpanMm * scale) / 2;
  const oy = (H + f.outerHeightMm * scale) / 2;
  const faceDoors = scheme.doors.filter((d) => d.face === face && !d.hidden);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const dxMm = (e.clientX - dragging.startClientX) / dragging.scale;
    const dyMm = -(e.clientY - dragging.startClientY) / dragging.scale;
    onMoveDoor(dragging.door.id, Math.round(dragging.origH + dxMm), Math.round(dragging.origV + dyMm));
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
        {/* 外轮廓 */}
        <rect
          x={ox}
          y={oy - f.outerHeightMm * scale}
          width={f.outerSpanMm * scale}
          height={f.outerHeightMm * scale}
          fill={pal.panelOuter}
          stroke={pal.panelEdge}
          strokeWidth={2}
        />
        {/* 内轮廓 */}
        <rect
          x={ox + f.innerOffsetStartMm * scale}
          y={oy - (f.innerFloorOffsetMm + f.innerHeightMm) * scale}
          width={f.innerSpanMm * scale}
          height={f.innerHeightMm * scale}
          fill={pal.panelInner}
          stroke={pal.frame}
          strokeDasharray="5 4"
          strokeWidth={1.1}
        />

        {/* 门洞可拖放 */}
        {faceDoors.map((d) => {
          const uv = getStaticClearUv(d, boxGeo);
          const x = ox + (f.innerOffsetStartMm + uv.struct.uMin) * scale;
          const y = oy - (f.innerFloorOffsetMm + uv.struct.vMax) * scale;
          const dw = d.structWidthMm * scale;
          const dh = d.structHeightMm * scale;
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
                fill={isSel ? pal.doorSelectedFill : pal.ground}
                stroke={isSel ? pal.doorSelected : pal.doorLeafStroke}
                strokeWidth={isSel ? 2.2 : 1.4}
              />
              {showDims && (
                <>
                  <text x={x + dw / 2} y={y + dh / 2 - (showDetail ? 4 : -4)} textAnchor="middle" fill={pal.textPrimary} fontSize={12} fontWeight={600}>
                    {d.code}
                  </text>
                  {showDetail && (
                    <text x={x + dw / 2} y={y + dh / 2 + 12} textAnchor="middle" fill={pal.textSecondary} fontSize={11}>
                      净 {Math.round(uv.widthMm)}×{Math.round(uv.heightMm)}
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}

        {/* 标注线 */}
        {showDims && (
          <>
            <line x1={ox} y1={oy + 28} x2={ox + f.outerSpanMm * scale} y2={oy + 28} stroke={pal.dimLine} strokeWidth={1} />
            <text x={ox + (f.outerSpanMm * scale) / 2} y={oy + 44} textAnchor="middle" fill={pal.textPrimary} fontSize={11}>
              外 {Math.round(f.outerSpanMm)} / 内 {Math.round(f.innerSpanMm)} mm
            </text>
            <text x={ox - 12} y={oy - (f.outerHeightMm * scale) / 2} textAnchor="end" fill={pal.textPrimary} fontSize={11}>
              {Math.round(f.outerHeightMm)}
            </text>
            <text x={W - 18} y={24} textAnchor="end" fill={pal.textSecondary} fontSize={11}>
              {viewMode === 'right' ? '车头 ← | → 车尾' : viewMode === 'left' ? '车尾 ← | → 车头' : viewMode === 'rear' ? '左 ← | → 右' : viewMode === 'front' ? '右 ← | → 左' : '俯视（车头在左）'}
            </text>
          </>
        )}

        {/* 整车预览叠加摘要 */}
        {previewMode === 'vehicle' && scheme.chassisPreview.enabled && chassisResult && showDims && (
          <text x={18} y={24} fill={chassisResult.exceedHeightMm > 0 ? pal.exceedStroke : pal.standardEnvelope} fontSize={11} fontWeight={600}>
            整车预览：前 {Math.round(chassisResult.boxOuterFrontXMm)} / 尾 {Math.round(chassisResult.boxOuterRearXMm)} / 内地板离地 {Math.round(chassisResult.innerFloorHeightMm)} / 厢顶 {Math.round(chassisResult.boxTopHeightMm)} mm
            {chassisResult.exceedHeightMm > 0 ? `（顶部超 ${Math.round(chassisResult.exceedHeightMm)}）` : ''}
          </text>
        )}
      </svg>
    </div>
  );
}
