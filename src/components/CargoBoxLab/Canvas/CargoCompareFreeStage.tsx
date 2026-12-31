// 自由拖拽叠影对比画布：同一比例尺下自由拖拽任意方案到任意位置（上下/左右/直接叠影），
// 实时磁吸关键基准线（前壁/后壁/箱体中线/主门左缘/右缘/中线/底面/顶面/门底/门顶）并支持一键复制对比图。

import { useMemo, useRef, useState } from 'react';
import { Button, Slider, Space, Tooltip } from 'antd';
import { CopyOutlined, ReloadOutlined } from '@ant-design/icons';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  buildFreeStageModelSvg,
  computeDragSnap,
  computeFreeDragPresets,
  exportFreeStageSvg,
  getFaceDimensions,
  resolveBoxGeometry,
  type CargoScheme,
  type CargoStyle,
  type Compare2DFace,
  type CompareInlineDim,
  type FreeDragPreset,
  type SchemeDragPosition,
  type SnapGuideLine,
} from '../../../utils/cargoBox';

interface CargoCompareFreeStageProps {
  schemes: CargoScheme[];
  view: Compare2DFace;
  dims: CompareInlineDim[];
  syncOpenRatio: number;
  style: CargoStyle;
  initialPreset?: FreeDragPreset;
  initialOpacity?: number;
  onCopySvg: (svg: string) => void;
}

const SCALE = 0.2;

export function CargoCompareFreeStage({
  schemes,
  view,
  dims,
  syncOpenRatio,
  style,
  initialPreset = 'stack_door',
  initialOpacity = 1,
  onCopySvg,
}: CargoCompareFreeStageProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [activePreset, setActivePreset] = useState<FreeDragPreset>(initialPreset);
  const [overlayOpacity, setOverlayOpacity] = useState<number>(initialOpacity);
  const [positions, setPositions] = useState<Record<string, SchemeDragPosition>>(() =>
    computeFreeDragPresets(schemes, view, initialPreset, syncOpenRatio),
  );
  const [guides, setGuides] = useState<SnapGuideLine[]>([]);
  const [dragging, setDragging] = useState<{
    schemeId: string;
    startClientX: number;
    startClientY: number;
    origPos: SchemeDragPosition;
    pxPerMm: number;
  } | null>(null);

  // 确保新增/切换方案时有默认位置
  const resolvedPositions = useMemo(() => {
    const defaults = computeFreeDragPresets(schemes, view, activePreset, syncOpenRatio);
    const merged: Record<string, SchemeDragPosition> = {};
    schemes.forEach((s) => {
      merged[s.id] = positions[s.id] ?? defaults[s.id] ?? { xMm: 0, yMm: 0 };
    });
    return merged;
  }, [schemes, view, activePreset, syncOpenRatio, positions]);

  const applyPreset = (preset: FreeDragPreset) => {
    setActivePreset(preset);
    setGuides([]);
    setPositions(computeFreeDragPresets(schemes, view, preset, syncOpenRatio));
    if (preset === 'overlay_door' || preset === 'overlay_front') {
      setOverlayOpacity((prev) => (prev > 0.85 ? 0.55 : prev));
    } else {
      setOverlayOpacity(1);
    }
  };

  const face = view === 'top' ? 'roof' : view;
  const { viewMinX, viewMaxY, svgW, svgH } = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    schemes.forEach((s) => {
      const f = getFaceDimensions(face, resolveBoxGeometry(s.box));
      const p = resolvedPositions[s.id] ?? { xMm: 0, yMm: 0 };
      minX = Math.min(minX, p.xMm);
      maxX = Math.max(maxX, p.xMm + f.outerSpanMm);
      minY = Math.min(minY, p.yMm);
      maxY = Math.max(maxY, p.yMm + f.outerHeightMm);
    });
    if (!Number.isFinite(minX)) {
      return { viewMinX: -400, viewMaxY: 2400, svgW: 960, svgH: 520 };
    }
    const padX = 720;
    const padYTop = 620;
    const padYBot = 520;
    const vMinX = minX - padX;
    const vMaxX = maxX + padX;
    const vMinY = minY - padYBot;
    const vMaxY = maxY + padYTop;
    return {
      viewMinX: vMinX,
      viewMaxY: vMaxY,
      svgW: Math.max(960, Math.round((vMaxX - vMinX) * SCALE)),
      svgH: Math.max(500, Math.round((vMaxY - vMinY) * SCALE)),
    };
  }, [schemes, face, resolvedPositions]);

  const toSvgX = (xm: number) => (xm - viewMinX) * SCALE;
  const toSvgY = (ym: number) => (viewMaxY - ym) * SCALE;

  const refScheme = schemes[0] ?? null;
  const builtModels = useMemo(
    () =>
      schemes.map((s, idx) => ({
        scheme: s,
        isRef: idx === 0,
        built: buildFreeStageModelSvg({
          scheme: s,
          refScheme,
          view,
          scale: SCALE,
          dims,
          syncOpenRatio,
          style,
          isDark,
          isRef: idx === 0,
          idPrefix: `fd${idx}-`,
        }),
      })),
    [schemes, refScheme, view, dims, syncOpenRatio, style, isDark],
  );

  const handlePointerDown = (schemeId: string, e: React.PointerEvent<SVGGElement>) => {
    e.stopPropagation();
    const svgEl = svgRef.current;
    const ctmScale = svgEl?.getScreenCTM?.()?.a ?? 1;
    const pxPerMm = SCALE * Math.max(0.05, ctmScale);
    (e.currentTarget as SVGGElement).setPointerCapture?.(e.pointerId);
    setDragging({
      schemeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPos: resolvedPositions[schemeId] ?? { xMm: 0, yMm: 0 },
      pxPerMm,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragging) return;
    const moving = schemes.find((s) => s.id === dragging.schemeId);
    if (!moving) return;
    const dxMm = (e.clientX - dragging.startClientX) / dragging.pxPerMm;
    const dyMm = -(e.clientY - dragging.startClientY) / dragging.pxPerMm;
    const rawPos: SchemeDragPosition = {
      xMm: dragging.origPos.xMm + dxMm,
      yMm: dragging.origPos.yMm + dyMm,
    };
    const statics = schemes
      .filter((s) => s.id !== moving.id)
      .map((s) => ({ scheme: s, pos: resolvedPositions[s.id] ?? { xMm: 0, yMm: 0 } }));
    const snapped = computeDragSnap(moving, rawPos, statics, view, syncOpenRatio, 75);
    setPositions((prev) => ({
      ...prev,
      [moving.id]: { xMm: snapped.xMm, yMm: snapped.yMm },
    }));
    setGuides(snapped.guides);
  };

  const handlePointerUp = () => {
    if (!dragging) return;
    setDragging(null);
    setGuides([]);
  };

  const refPos = refScheme ? resolvedPositions[refScheme.id] ?? { xMm: 0, yMm: 0 } : { xMm: 0, yMm: 0 };
  const secondScheme = schemes[1];
  const secondPos = secondScheme ? resolvedPositions[secondScheme.id] : null;
  const relDx = secondPos ? Math.round(secondPos.xMm - refPos.xMm) : 0;
  const relDy = secondPos ? Math.round(secondPos.yMm - refPos.yMm) : 0;

  return (
    <div className="cargo-compare-free-stage" style={{ background: isDark ? pal.studioBg : pal.white }}>
      <div className="cargo-compare-drag-bar">
        <Space size={6} wrap>
          <span className="text-caption text-3">快捷排版</span>
          <Button
            size="small"
            type={activePreset === 'stack_door' ? 'primary' : 'default'}
            onClick={() => applyPreset('stack_door')}
          >
            上下比门宽
          </Button>
          <Button
            size="small"
            type={activePreset === 'stack_front' ? 'primary' : 'default'}
            onClick={() => applyPreset('stack_front')}
          >
            上下对齐前壁
          </Button>
          <Button
            size="small"
            type={activePreset === 'side_floor' ? 'primary' : 'default'}
            onClick={() => applyPreset('side_floor')}
          >
            左右比高度
          </Button>
          <Button
            size="small"
            type={activePreset === 'overlay_door' ? 'primary' : 'default'}
            onClick={() => applyPreset('overlay_door')}
          >
            重叠叠影
          </Button>
        </Space>

        <Space size={10} wrap>
          <div className="flex items-center gap-1.5 text-caption">
            <span className="text-2">叠影透明度</span>
            <Slider
              className="w-[88px] m-0"
              min={30}
              max={100}
              value={Math.round(overlayOpacity * 100)}
              onChange={(v) => setOverlayOpacity(v / 100)}
            />
            <span className="w-[34px] tabular-nums">{Math.round(overlayOpacity * 100)}%</span>
          </div>
          {secondScheme && (
            <span className="text-caption text-3 tabular-nums">
              相对基准 ΔX {relDx} / ΔY {relDy} mm
            </span>
          )}
          <Tooltip title="重置为当前排版预设">
            <Button size="small" icon={<ReloadOutlined />} onClick={() => applyPreset(activePreset)}>
              重置
            </Button>
          </Tooltip>
          <Button
            size="small"
            type="primary"
            icon={<CopyOutlined />}
            onClick={() =>
              onCopySvg(
                exportFreeStageSvg({
                  schemes,
                  positions: resolvedPositions,
                  guides,
                  view,
                  dims,
                  syncOpenRatio,
                  style,
                  isDark,
                  overlayOpacity,
                  scale: SCALE,
                }),
              )
            }
          >
            复制对比图
          </Button>
        </Space>
      </div>

      <div className="cargo-compare-drag-canvas">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-full select-none"
          aria-label="自由拖拽叠影对比画布"
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <rect x={0} y={0} width={svgW} height={svgH} fill={isDark ? pal.studioBg : pal.white} />
          {/* 磁吸辅助线（拖拽时实时出现） */}
          {guides.map((g, i) => {
            if (g.orientation === 'v') {
              const gx = toSvgX(g.coordMm);
              return (
                <g key={`gv-${i}`}>
                  <line
                    x1={gx}
                    y1={0}
                    x2={gx}
                    y2={svgH}
                    stroke={pal.doorSelected}
                    strokeWidth={1.3}
                    strokeDasharray="5 4"
                  />
                  <text
                    x={gx + 6}
                    y={20}
                    fill={pal.doorSelected}
                    fontSize={12}
                    fontWeight={600}
                  >
                    {g.label}
                  </text>
                </g>
              );
            }
            const gy = toSvgY(g.coordMm);
            return (
              <g key={`gh-${i}`}>
                <line
                  x1={0}
                  y1={gy}
                  x2={svgW}
                  y2={gy}
                  stroke={pal.doorSelected}
                  strokeWidth={1.3}
                  strokeDasharray="5 4"
                />
                <text
                  x={12}
                  y={gy - 6}
                  fill={pal.doorSelected}
                  fontSize={12}
                  fontWeight={600}
                >
                  {g.label}
                </text>
              </g>
            );
          })}

          {builtModels.map(({ scheme, isRef, built }) => {
            const p = resolvedPositions[scheme.id] ?? { xMm: 0, yMm: 0 };
            const tx = toSvgX(p.xMm);
            const ty = toSvgY(p.yMm + built.heightMm);
            const op = isRef ? 1 : overlayOpacity;
            const isActiveDrag = dragging?.schemeId === scheme.id;
            return (
              <g
                key={scheme.id}
                data-scheme-drag={scheme.id}
                transform={`translate(${tx} ${ty})`}
                opacity={op}
                style={{ cursor: isActiveDrag ? 'grabbing' : 'grab' }}
                onPointerDown={(e) => handlePointerDown(scheme.id, e)}
                dangerouslySetInnerHTML={{ __html: built.markup }}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
