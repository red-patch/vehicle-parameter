import { useId, useMemo } from 'react';
import { useThemeStore } from '../../../store/themeStore';
import { deriveAllMetrics } from '../deriveParams';
import { resolveSensorKitWorldPoses } from '../sensorKit/blindSpotEngine';
import type { BlindSpotGrid, SensorKitConfig } from '../sensorKit/types';
import type { CanvasOverlays, DerivedMetrics, SavedConfig, VehicleParams } from '../types';
import { getCadPalette, type CadPalette } from './cadTheme';
import DimensionLine from './DimensionLine';

interface TopBodyProps {
  uid: string;
  p: VehicleParams;
  derived: DerivedMetrics;
  palette: CadPalette;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  slotIndex?: number;
  blindSpotGrid?: BlindSpotGrid | null;
  activeKit?: SensorKitConfig;
  selectedSensorId?: string | null;
  onSelectSensor?: (id: string | null) => void;
}

const TopVehicleContent = ({
  uid,
  p,
  derived,
  palette,
  overlays,
  viewDimensions,
  slotIndex = 0,
  blindSpotGrid,
  activeKit,
  selectedSensorId,
  onSelectSensor,
}: TopBodyProps) => {
  const usableW = Math.max(360, viewDimensions.width - 180);
  const usableH = Math.max(220, viewDimensions.height - 150);
  const scale = Math.min(
    Math.max(Math.min(usableW / Math.max(3500, p.actualOverallLength), usableH / Math.max(2000, p.overallWidth * 1.4)), 0.055),
    0.17,
  );

  const cx = viewDimensions.width / 2;
  const cy = viewDimensions.height * 0.52;

  const totalLenPx = p.actualOverallLength * scale;
  const vFX = cx + totalLenPx / 2;
  const vRX = cx - totalLenPx / 2;
  const chassisLen = (p.chassisLength || p.actualOverallLength) * scale;
  const chassisRX = vFX - chassisLen;
  const chassisW = (p.chassisWidth || p.overallWidth) * scale;

  const fWX = vFX - p.chassisOverhangFront * scale;
  const rWX = fWX - p.wheelbase * scale;
  const hTrack = (p.trackWidth / 2) * scale;
  const wheelLen = Math.max(14, p.wheelRadius * 2 * scale * 0.72);
  const wheelW = Math.max(6, derived.tireWidth * scale);

  const fmLen = p.frontModuleLength * scale;
  const fmRX = vFX - fmLen;
  const cargoFX = fmRX - p.cargoGap * scale;
  const cargoLen = p.cargoLength * scale;
  const cargoRX = cargoFX - cargoLen;
  const cargoW = p.cargoWidth * scale;
  const wallPx = p.cargoWallThickness * scale;

  const isOverlay = slotIndex > 0;
  const overlayColor = isOverlay
    ? palette.slotColors[(slotIndex - 1) % palette.slotColors.length]
    : undefined;
  const strokeStyle = isOverlay
    ? { strokeDasharray: '6,4', fill: 'none', stroke: overlayColor, strokeWidth: 1.6, opacity: 0.78 }
    : {};

  // 转向角视觉示意（按最大转角的 45% 展示典型转弯态）
  const steerVisualDeg = p.maxSteerAngleDeg * 0.45;
  const rearSteerVisualDeg = p.isFourWheelSteer ? -steerVisualDeg : 0;

  // 最小转弯圆在画布上的弧线（向上转弯示意）
  const turnCenterY = cy - derived.turningRadiusCenterM * 1000 * scale;
  const turnCenterX = p.isFourWheelSteer ? (rWX + fWX) / 2 : rWX;
  const outerRpx = derived.turningRadiusOuterM * 1000 * scale;
  const innerRpx = derived.turningRadiusInnerM * 1000 * scale;

  const unitL = derived.packingRotated ? derived.unitDimsMm[1] : derived.unitDimsMm[0];
  const unitW = derived.packingRotated ? derived.unitDimsMm[0] : derived.unitDimsMm[1];

  return (
    <g className={isOverlay ? 'pointer-events-none' : ''}>
      {/* 转弯圆轨迹叠层（单色墨线内圆 + 信号色外扫掠圆） */}
      {!isOverlay && overlays.turning && (
        <g>
          <circle
            cx={turnCenterX}
            cy={turnCenterY}
            r={outerRpx}
            fill="none"
            stroke="var(--brand)"
            strokeWidth={1.3}
            strokeDasharray="6,4"
            opacity={0.72}
          />
          <circle
            cx={turnCenterX}
            cy={turnCenterY}
            r={innerRpx}
            fill="none"
            stroke="var(--text-2)"
            strokeWidth={1}
            strokeDasharray="3,3"
            opacity={0.55}
          />
          <line
            x1={turnCenterX}
            y1={cy}
            x2={vFX}
            y2={cy + (p.overallWidth / 2) * scale}
            stroke="var(--brand)"
            strokeWidth={0.95}
            opacity={0.45}
          />
          <text
            x={vFX + 12}
            y={cy - (p.overallWidth / 2) * scale - 14}
            fill="var(--brand)"
            className="font-mono text-[9.5px] font-semibold"
          >
            R_min = {derived.turningRadiusOuterM}m · 通道 {derived.uTurnCorridorM}m ({p.isFourWheelSteer ? '4WS' : '2WS'})
          </text>
        </g>
      )}

      {/* 水平感知视野与多传感器 2D CAD 盲区网格 */}
      {!isOverlay && overlays.perception && (
        <TopBlindSpotOverlay
          uid={uid}
          p={p}
          derived={derived}
          vFX={vFX}
          cy={cy}
          chassisW={chassisW}
          scale={scale}
          viewDimensions={viewDimensions}
          blindSpotGrid={blindSpotGrid}
          activeKit={activeKit}
          selectedSensorId={selectedSensorId}
          onSelectSensor={onSelectSensor}
        />
      )}

      {/* 底盘车架轮廓 */}
      <rect
        x={chassisRX}
        y={cy - chassisW / 2}
        width={chassisLen}
        height={chassisW}
        rx={3}
        fill={isOverlay ? 'none' : 'var(--surface-2)'}
        stroke={isOverlay ? overlayColor : 'var(--text-2)'}
        strokeWidth={1.25}
        opacity={isOverlay ? 0.78 : 0.65}
        {...strokeStyle}
      />

      {/* 前后车桥连线 */}
      {!isOverlay && (
        <g stroke="var(--text-3)" strokeWidth={1.1} opacity={0.65}>
          <line x1={fWX} y1={cy - hTrack} x2={fWX} y2={cy + hTrack} />
          <line x1={rWX} y1={cy - hTrack} x2={rWX} y2={cy + hTrack} />
        </g>
      )}

      {/* 四轮（含转向角与 4WS 后轮反偏） */}
      {[
        { x: fWX, y: cy - hTrack, angle: -steerVisualDeg },
        { x: fWX, y: cy + hTrack, angle: -steerVisualDeg },
        { x: rWX, y: cy - hTrack, angle: -rearSteerVisualDeg },
        { x: rWX, y: cy + hTrack, angle: -rearSteerVisualDeg },
      ].map((w, idx) => (
        <g key={idx} transform={`rotate(${w.angle}, ${w.x}, ${w.y})`}>
          <rect
            x={w.x - wheelLen / 2}
            y={w.y - wheelW / 2}
            width={wheelLen}
            height={wheelW}
            rx={2}
            fill={isOverlay ? 'none' : 'var(--text-1)'}
            stroke={isOverlay ? overlayColor : 'var(--surface-canvas)'}
            strokeWidth={1}
            {...strokeStyle}
          />
          {!isOverlay && (
            <line
              x1={w.x - wheelLen * 0.28}
              y1={w.y}
              x2={w.x + wheelLen * 0.28}
              y2={w.y}
              stroke="var(--surface-canvas)"
              strokeWidth={0.7}
              opacity={0.45}
            />
          )}
        </g>
      ))}

      {/* 智驾前舱 + 车顶雷达微符号 */}
      <rect
        x={fmRX}
        y={cy - chassisW / 2}
        width={fmLen}
        height={chassisW}
        rx={2.5}
        fill={isOverlay ? 'none' : 'var(--surface-2)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.55}
        {...strokeStyle}
      />
      {!isOverlay && (
        <g>
          <circle
            cx={vFX - p.lidarSetbackMm * scale}
            cy={cy}
            r={5.5}
            fill="var(--brand-weak)"
            stroke="var(--brand)"
            strokeWidth={1.2}
          />
          <circle cx={vFX - p.lidarSetbackMm * scale} cy={cy} r={2} fill="var(--brand)" />
          {/* 前进方向小三角 */}
          <polygon
            points={`${vFX + 9},${cy} ${vFX + 2},${cy - 4} ${vFX + 2},${cy + 4}`}
            fill="var(--brand)"
          />
        </g>
      )}

      {/* 货厢外廓与内空 */}
      <rect
        x={cargoRX}
        y={cy - cargoW / 2}
        width={cargoLen}
        height={cargoW}
        rx={2.5}
        fill={isOverlay ? 'none' : 'var(--surface-elevated)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.65}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={cargoRX + wallPx}
          y={cy - cargoW / 2 + wallPx}
          width={Math.max(6, p.innerCargoLength * scale)}
          height={Math.max(6, p.innerCargoWidth * scale)}
          fill="none"
          stroke="var(--text-3)"
          strokeWidth={0.95}
          strokeDasharray="4,2.5"
          opacity={0.75}
        />
      )}

      {/* 标准载具俯视矩阵排布 */}
      {!isOverlay && overlays.packing && derived.packingTotal > 0 && (
        <g>
          {Array.from({ length: derived.packingCols }).map((_, col) =>
            Array.from({ length: derived.packingRows }).map((__, row) => (
              <rect
                key={`${col}-${row}`}
                x={cargoRX + wallPx + col * unitL * scale + 2}
                y={cy - cargoW / 2 + wallPx + row * unitW * scale + 2}
                width={Math.max(4, unitL * scale - 4)}
                height={Math.max(4, unitW * scale - 4)}
                rx={1.5}
                fill="var(--surface-2)"
                stroke="var(--text-2)"
                strokeWidth={0.85}
              />
            )),
          )}
          <rect
            x={(cargoRX + cargoFX) / 2 - 74}
            y={cy - 9}
            width={148}
            height={18}
            rx={2}
            fill="var(--surface-elevated)"
            fillOpacity={0.92}
            stroke="var(--border-strong)"
            strokeWidth={0.7}
          />
          <text
            x={(cargoRX + cargoFX) / 2}
            y={cy + 3.5}
            textAnchor="middle"
            fill="var(--brand)"
            className="font-mono text-[9.5px] font-semibold"
          >
            {derived.packingCols}×{derived.packingRows}×{derived.packingLayers} = {derived.packingTotal} 件 ({derived.packingUtilizationPct}%)
          </text>
        </g>
      )}

      {/* 尺寸标注 */}
      {!isOverlay && overlays.dimensions && (
        <g>
          <DimensionLine
            x1={cargoRX}
            y1={cy - cargoW / 2}
            x2={cargoFX}
            y2={cy - cargoW / 2}
            text={`厢长 ${Math.round(p.cargoLength)}`}
            offset={-26}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={vRX}
            y1={cy + Math.max(cargoW / 2, hTrack + wheelW / 2)}
            x2={vFX}
            y2={cy + Math.max(cargoW / 2, hTrack + wheelW / 2)}
            text={`整车总长 ${Math.round(p.actualOverallLength)}`}
            offset={34}
            color="var(--brand)"
            isOverall
          />
          <DimensionLine
            x1={cargoRX - 32}
            y1={cy - cargoW / 2}
            x2={cargoRX - 32}
            y2={cy + cargoW / 2}
            text={`厢宽 ${Math.round(p.cargoWidth)}`}
            vertical
            offset={0}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={vFX + 36}
            y1={cy - (p.overallWidth / 2) * scale}
            x2={vFX + 36}
            y2={cy + (p.overallWidth / 2) * scale}
            text={`整车宽 ${Math.round(p.overallWidth)}`}
            vertical
            offset={0}
            color="var(--brand)"
            isOverall
          />
        </g>
      )}
    </g>
  );
};

interface TopBlindSpotOverlayProps {
  uid: string;
  p: VehicleParams;
  derived: DerivedMetrics;
  vFX: number;
  cy: number;
  chassisW: number;
  scale: number;
  viewDimensions: { width: number; height: number };
  blindSpotGrid?: BlindSpotGrid | null;
  activeKit?: SensorKitConfig;
  selectedSensorId?: string | null;
  onSelectSensor?: (id: string | null) => void;
}

const TopBlindSpotOverlay = ({
  uid,
  p,
  derived,
  vFX,
  cy,
  chassisW,
  scale,
  viewDimensions,
  blindSpotGrid,
  activeKit,
  selectedSensorId,
  onSelectSensor,
}: TopBlindSpotOverlayProps) => {
  const halfLM = p.overallLength / 2000;
  const blindRects = useMemo(() => {
    if (!blindSpotGrid) return [];
    const { cols, rows, originX, originY, stepM, counts } = blindSpotGrid;
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const stepPx = stepM * 1000 * scale;
    for (let iy = 0; iy < rows; iy++) {
      const yCenter = originY + (iy + 0.5) * stepM;
      const svgY = cy - (yCenter + stepM / 2) * 1000 * scale;
      if (svgY + stepPx < 30 || svgY > viewDimensions.height - 10) continue;
      let runStart = -1;
      for (let ix = 0; ix <= cols; ix++) {
        const isBlind = ix < cols && counts[iy * cols + ix] === 0;
        if (isBlind && runStart < 0) {
          runStart = ix;
        } else if (!isBlind && runStart >= 0) {
          const xStartM = originX + runStart * stepM;
          const runLenM = (ix - runStart) * stepM;
          const svgX = vFX + (xStartM - halfLM) * 1000 * scale;
          const w = runLenM * 1000 * scale;
          if (svgX + w >= 10 && svgX <= viewDimensions.width - 10) {
            rects.push({ x: svgX, y: svgY, w, h: stepPx });
          }
          runStart = -1;
        }
      }
    }
    return rects;
  }, [blindSpotGrid, cy, halfLM, scale, vFX, viewDimensions.height, viewDimensions.width]);

  const sensors = useMemo(
    () => (activeKit ? resolveSensorKitWorldPoses(p, activeKit).sensors.filter(s => s.sensor.enabled) : []),
    [p, activeKit],
  );

  if (!blindSpotGrid) {
    return (
      <g>
        <rect
          x={vFX}
          y={cy - chassisW * 0.45}
          width={Math.min(180, derived.frontBlindSpotM * 1000 * scale)}
          height={chassisW * 0.9}
          fill={`url(#vd-blind-top-${uid})`}
          stroke="var(--danger)"
          strokeWidth={0.95}
          strokeDasharray="3,3"
        />
        <path
          d={`M ${vFX - p.lidarSetbackMm * scale} ${cy} L ${vFX + 140} ${cy - 110} L ${vFX + 140} ${cy + 110} Z`}
          fill="var(--brand)"
          opacity={0.08}
        />
      </g>
    );
  }

  return (
    <g>
      <g opacity={0.68}>
        {blindRects.map((r, idx) => (
          <rect
            key={idx}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            fill={`url(#vd-blind-top-${uid})`}
          />
        ))}
      </g>
      {sensors.map(s => {
        const sx = vFX + (s.positionIsoM[0] - halfLM) * 1000 * scale;
        const sy = cy - s.positionIsoM[1] * 1000 * scale;
        const isSel = selectedSensorId === s.sensor.id;
        return (
          <g
            key={s.sensor.id}
            className={onSelectSensor ? 'cursor-pointer' : undefined}
            onClick={() => onSelectSensor?.(isSel ? null : s.sensor.id)}
          >
            <circle
              cx={sx}
              cy={sy}
              r={isSel ? 5.5 : 3.5}
              fill={isSel ? 'var(--brand)' : 'var(--surface-elevated)'}
              stroke={isSel ? 'var(--surface-canvas)' : 'var(--brand)'}
              strokeWidth={1.2}
            />
            {(isSel || s.sensor.modality === 'lidar') && (
              <text
                x={sx + 6}
                y={sy - 4}
                fill={isSel ? 'var(--brand)' : 'var(--text-2)'}
                className="font-mono font-semibold"
                style={{ fontSize: 'var(--fs-caption)' }}
              >
                {s.sensor.code}
              </text>
            )}
          </g>
        );
      })}
    </g>
  );
};

interface TopViewProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  selectedSlots?: SavedConfig[];
  blindSpotGrid?: BlindSpotGrid | null;
  activeKit?: SensorKitConfig;
  selectedSensorId?: string | null;
  onSelectSensor?: (id: string | null) => void;
}

const TopView = ({
  params,
  derived,
  overlays,
  viewDimensions,
  selectedSlots = [],
  blindSpotGrid,
  activeKit,
  selectedSensorId,
  onSelectSensor,
}: TopViewProps) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const isDark = useThemeStore(s => s.isDarkMode);
  const palette = getCadPalette(isDark);
  const { width: W, height: H } = viewDimensions;

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${W} ${H}`}
      className="block select-none"
      style={{ background: 'var(--surface-canvas)' }}
    >
      <defs>
        <pattern id={`vd-dot-top-${uid}`} width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="0.55" fill="var(--border-control)" opacity="0.45" />
        </pattern>
        <pattern
          id={`vd-blind-top-${uid}`}
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <rect width="6" height="6" fill="var(--danger-weak)" fillOpacity="0.4" />
          <line x1="0" y1="0" x2="0" y2="6" stroke="var(--danger)" strokeWidth="0.7" opacity="0.45" />
        </pattern>
      </defs>

      {/* 瑞士极简工程图框与点阵底纹 */}
      <rect
        x="8"
        y="8"
        width={Math.max(10, W - 16)}
        height={Math.max(10, H - 16)}
        rx="2"
        fill={`url(#vd-dot-top-${uid})`}
        stroke="var(--border-strong)"
        strokeWidth="0.85"
      />

      {/* 顶部图号标题栏 */}
      <g opacity="0.88">
        <line x1="8" y1="28" x2={W - 8} y2="28" stroke="var(--border-default)" strokeWidth="0.7" />
        <text x="18" y="21" fill="var(--text-1)" className="font-mono text-[9.5px] font-semibold tracking-wider">
          TOP PLAN
        </text>
        <text x="86" y="21" fill="var(--text-3)" className="font-mono text-caption">
          俯视图 · 转弯轨迹与载具装载矩阵
        </text>
        <text x={W - 18} y="21" textAnchor="end" fill="var(--text-3)" className="font-mono text-caption">
          UNIT: MM · SYMMETRY AXIS Y=0
        </text>
      </g>

      {/* 纵向对称中心线 CL */}
      <line
        x1="14"
        y1={H * 0.52}
        x2={W - 14}
        y2={H * 0.52}
        stroke="var(--text-3)"
        strokeDasharray="14 3.5 2 3.5"
        strokeWidth={0.75}
        opacity={0.55}
      />
      <text x="20" y={H * 0.52 - 5} fill="var(--text-3)" className="font-mono text-[8.5px]" opacity={0.7}>
        CL
      </text>

      {selectedSlots.map((slot, idx) => (
        <TopVehicleContent
          key={slot.id}
          uid={uid}
          p={slot.params}
          derived={deriveAllMetrics(slot.params)}
          palette={palette}
          overlays={overlays}
          viewDimensions={viewDimensions}
          slotIndex={idx + 1}
        />
      ))}

      <TopVehicleContent
        uid={uid}
        p={params}
        derived={derived}
        palette={palette}
        overlays={overlays}
        viewDimensions={viewDimensions}
        slotIndex={0}
        blindSpotGrid={blindSpotGrid}
        activeKit={activeKit}
        selectedSensorId={selectedSensorId}
        onSelectSensor={onSelectSensor}
      />

      {/* 右下角 ISO 投影微符号 */}
      <g transform={`translate(${W - 48}, ${H - 22})`} stroke="var(--text-3)" fill="none" strokeWidth="0.75" opacity="0.75">
        <polygon points="0,2.5 13,0.5 13,9.5 0,7.5" />
        <circle cx="22" cy="5" r="4" />
        <circle cx="22" cy="5" r="1.6" />
      </g>
    </svg>
  );
};

export default TopView;
