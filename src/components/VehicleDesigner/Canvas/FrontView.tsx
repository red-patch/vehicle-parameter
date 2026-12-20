import { useId } from 'react';
import { useThemeStore } from '../../../store/themeStore';
import { deriveAllMetrics } from '../deriveParams';
import type { CanvasOverlays, DerivedMetrics, SavedConfig, VehicleParams } from '../types';
import { getCadPalette, type CadPalette } from './cadTheme';
import DimensionLine from './DimensionLine';

interface FrontBodyProps {
  uid: string;
  p: VehicleParams;
  derived: DerivedMetrics;
  palette: CadPalette;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  slotIndex?: number;
}

const FrontVehicleContent = ({
  uid,
  p,
  derived,
  palette,
  overlays,
  viewDimensions,
  groundY,
  slotIndex = 0,
}: FrontBodyProps) => {
  const usableW = Math.max(300, viewDimensions.width - 180);
  const usableH = Math.max(220, groundY - 68);
  const scale = Math.min(
    Math.max(Math.min(usableW / Math.max(2200, p.overallWidth * 1.3), usableH / Math.max(2200, Math.max(p.overallHeight, p.sensorTopHeight))), 0.08),
    0.2,
  );

  const center = viewDimensions.width / 2;
  const hT = (p.trackWidth / 2) * scale;
  const hCW = (p.cargoWidth / 2) * scale;
  const chassisW = p.chassisWidth || p.overallWidth;
  const hChassisW = (chassisW / 2) * scale;
  const wW = Math.max(8, derived.tireWidth * scale);
  const wH = Math.max(12, p.wheelRadius * 2 * scale);

  const pY = groundY - p.platformHeight * scale;
  const cBY = groundY - p.chassisGroundClearance * scale;
  const cTY = pY - p.cargoHeight * scale;
  const fMTY = pY - p.frontModuleHeight * scale;
  const wallPx = p.cargoWallThickness * scale;

  const isOverlay = slotIndex > 0;
  const overlayColor = isOverlay
    ? palette.slotColors[(slotIndex - 1) % palette.slotColors.length]
    : undefined;
  const strokeStyle = isOverlay
    ? { strokeDasharray: '6,4', fill: 'none', stroke: overlayColor, strokeWidth: 1.6, opacity: 0.78 }
    : {};

  const cgY = groundY - derived.cgHeightMm * scale;

  return (
    <g className={isOverlay ? 'pointer-events-none' : ''}>
      {/* 货厢背景轮廓 */}
      <rect
        x={center - hCW}
        y={cTY}
        width={hCW * 2}
        height={Math.max(8, p.cargoHeight * scale)}
        rx={2.5}
        fill={isOverlay ? 'none' : 'var(--surface-elevated)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.6}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={center - hCW + wallPx}
          y={cTY + wallPx}
          width={Math.max(4, p.innerCargoWidth * scale)}
          height={Math.max(4, p.innerCargoHeight * scale)}
          fill="none"
          stroke="var(--text-3)"
          strokeWidth={0.95}
          strokeDasharray="4,2.5"
          opacity={0.75}
        />
      )}

      {/* 智驾前舱 + 顶置雷达 */}
      <rect
        x={center - hChassisW}
        y={fMTY}
        width={hChassisW * 2}
        height={Math.max(8, p.frontModuleHeight * scale)}
        rx={2.5}
        fill={isOverlay ? 'none' : 'var(--surface-2)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.55}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={center - 11}
          y={fMTY - 7}
          width={22}
          height={7}
          rx={1.5}
          fill="var(--brand)"
          stroke="var(--surface-canvas)"
          strokeWidth={0.6}
        />
      )}

      {/* 底盘车架（钢材剖面斜纹）与电池包 */}
      <rect
        x={center - hChassisW}
        y={pY}
        width={hChassisW * 2}
        height={Math.max(4, cBY - pY)}
        rx={1.5}
        fill={isOverlay ? 'none' : 'var(--surface-2)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.45}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={center - hChassisW}
          y={pY}
          width={hChassisW * 2}
          height={Math.max(4, cBY - pY)}
          rx={1.5}
          fill={`url(#vd-steel-front-${uid})`}
          pointerEvents="none"
        />
      )}
      {!isOverlay && overlays.battery && (
        <rect
          x={center - hChassisW * 0.72}
          y={cBY - derived.batteryPackThicknessMm * scale}
          width={hChassisW * 1.44}
          height={Math.max(5, derived.batteryPackThicknessMm * scale)}
          rx={1.5}
          fill="var(--brand-weak)"
          stroke="var(--brand)"
          strokeWidth={1.2}
        />
      )}

      {/* 左右轮胎 */}
      {[center - hT - wW / 2, center + hT - wW / 2].map((wx, idx) => (
        <g key={idx}>
          <rect
            x={wx}
            y={groundY - wH}
            width={wW}
            height={wH}
            rx={2.5}
            fill={isOverlay ? 'none' : 'var(--text-1)'}
            stroke={isOverlay ? overlayColor : 'var(--surface-canvas)'}
            strokeWidth={1}
            {...strokeStyle}
          />
          {!isOverlay && (
            <line
              x1={wx + wW / 2}
              y1={groundY - wH * 0.82}
              x2={wx + wW / 2}
              y2={groundY - wH * 0.18}
              stroke="var(--surface-canvas)"
              strokeWidth={0.75}
              opacity={0.4}
            />
          )}
        </g>
      ))}

      {/* 标准汽车工程四分质心符号 (CG) 与侧倾稳定三角 */}
      {!isOverlay && (
        <g>
          <polygon
            points={`${center - hT},${groundY} ${center + hT},${groundY} ${center},${cgY}`}
            fill="var(--brand)"
            fillOpacity={0.05}
            stroke="var(--brand)"
            strokeWidth={1}
            strokeDasharray="4,3"
            opacity={0.85}
          />
          {/* 经典四分黑白质心符号 */}
          <g transform={`translate(${center}, ${cgY})`}>
            <circle cx="0" cy="0" r="6" fill="var(--surface-elevated)" stroke="var(--brand)" strokeWidth="1.2" />
            <path d="M 0 0 L 0 -6 A 6 6 0 0 1 6 0 Z" fill="var(--brand)" />
            <path d="M 0 0 L 0 6 A 6 6 0 0 1 -6 0 Z" fill="var(--brand)" />
          </g>
          <rect
            x={center + 9}
            y={cgY - 8}
            width={106}
            height={16}
            rx={2}
            fill="var(--surface-elevated)"
            fillOpacity={0.92}
          />
          <text
            x={center + 13}
            y={cgY + 3.2}
            fill="var(--brand)"
            className="font-mono text-[9.5px] font-semibold"
          >
            CG · SSF {derived.staticStabilityFactor}
          </text>
        </g>
      )}

      {/* 尺寸标注 */}
      {!isOverlay && overlays.dimensions && (
        <g>
          <DimensionLine
            x1={center - hT}
            y1={groundY}
            x2={center + hT}
            y2={groundY}
            text={`轮距 ${Math.round(p.trackWidth)}`}
            offset={30}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={center - (p.overallWidth / 2) * scale}
            y1={groundY}
            x2={center + (p.overallWidth / 2) * scale}
            y2={groundY}
            text={`整车总宽 ${Math.round(p.overallWidth)}`}
            offset={62}
            color="var(--brand)"
            isOverall
          />
          <DimensionLine
            x1={center - hCW}
            y1={cTY}
            x2={center + hCW}
            y2={cTY}
            text={`厢宽 ${Math.round(p.cargoWidth)}`}
            offset={-24}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={center + Math.max(hCW, hT + wW / 2) + 38}
            y1={groundY}
            x2={center + Math.max(hCW, hT + wW / 2) + 38}
            y2={cTY}
            text={`车高 ${Math.round(p.overallHeight)}`}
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

interface FrontViewProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  selectedSlots?: SavedConfig[];
}

const FrontView = ({
  params,
  derived,
  overlays,
  viewDimensions,
  groundY,
  selectedSlots = [],
}: FrontViewProps) => {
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
        <pattern id={`vd-dot-front-${uid}`} width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="0.55" fill="var(--border-control)" opacity="0.45" />
        </pattern>
        <pattern
          id={`vd-steel-front-${uid}`}
          width="5.5"
          height="5.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="5.5" stroke="var(--text-2)" strokeWidth="0.65" opacity="0.38" />
        </pattern>
        <pattern
          id={`vd-ground-front-${uid}`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--text-3)" strokeWidth="0.7" opacity="0.45" />
        </pattern>
      </defs>

      {/* 瑞士极简工程图框与点阵底纹 */}
      <rect
        x="8"
        y="8"
        width={Math.max(10, W - 16)}
        height={Math.max(10, H - 16)}
        rx="2"
        fill={`url(#vd-dot-front-${uid})`}
        stroke="var(--border-strong)"
        strokeWidth="0.85"
      />

      {/* 顶部图号标题栏 */}
      <g opacity="0.88">
        <line x1="8" y1="28" x2={W - 8} y2="28" stroke="var(--border-default)" strokeWidth="0.7" />
        <text x="18" y="21" fill="var(--text-1)" className="font-mono text-[9.5px] font-semibold tracking-wider">
          FRONT ELEVATION
        </text>
        <text x="134" y="21" fill="var(--text-3)" className="font-mono text-caption">
          正视图 · 轮距、质心高度与侧倾稳定三角
        </text>
        <text x={W - 18} y="21" textAnchor="end" fill="var(--text-3)" className="font-mono text-caption">
          UNIT: MM · DATUM: GROUND Z=0
        </text>
      </g>

      {/* 垂直对称中心线 CL */}
      <line
        x1={W / 2}
        y1="34"
        x2={W / 2}
        y2={groundY + 14}
        stroke="var(--text-3)"
        strokeDasharray="14 3.5 2 3.5"
        strokeWidth={0.75}
        opacity={0.52}
      />
      <text x={W / 2 + 5} y="42" fill="var(--text-3)" className="font-mono text-[8.5px]" opacity={0.7}>
        CL
      </text>

      {/* 地面基准线 + 建筑地坪斜纹带 */}
      <rect x="8" y={groundY} width={Math.max(10, W - 16)} height="8" fill={`url(#vd-ground-front-${uid})`} />
      <line x1="8" y1={groundY} x2={W - 8} y2={groundY} stroke="var(--text-1)" strokeWidth={1.35} />

      {selectedSlots.map((slot, idx) => (
        <FrontVehicleContent
          key={slot.id}
          uid={uid}
          p={slot.params}
          derived={deriveAllMetrics(slot.params)}
          palette={palette}
          overlays={overlays}
          viewDimensions={viewDimensions}
          groundY={groundY}
          slotIndex={idx + 1}
        />
      ))}

      <FrontVehicleContent
        uid={uid}
        p={params}
        derived={derived}
        palette={palette}
        overlays={overlays}
        viewDimensions={viewDimensions}
        groundY={groundY}
        slotIndex={0}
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

export default FrontView;
