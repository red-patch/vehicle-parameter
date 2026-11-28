import { useThemeStore } from '../../../store/themeStore';
import { deriveAllMetrics } from '../deriveParams';
import type { CanvasOverlays, DerivedMetrics, SavedConfig, VehicleParams } from '../types';
import { getCadPalette, type CadPalette } from './cadTheme';
import DimensionLine from './DimensionLine';

interface FrontBodyProps {
  p: VehicleParams;
  derived: DerivedMetrics;
  palette: CadPalette;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  slotIndex?: number;
}

const FrontVehicleContent = ({
  p,
  derived,
  palette,
  overlays,
  viewDimensions,
  groundY,
  slotIndex = 0,
}: FrontBodyProps) => {
  const usableW = Math.max(300, viewDimensions.width - 180);
  const usableH = Math.max(220, groundY - 65);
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
    ? { strokeDasharray: '6,4', fill: 'none', stroke: overlayColor, strokeWidth: 1.8, opacity: 0.78 }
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
        rx={3}
        fill={isOverlay ? 'none' : palette.cargoFill}
        stroke={isOverlay ? overlayColor : palette.cargoStroke}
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
          stroke={palette.cargoInnerStroke}
          strokeWidth={1}
          strokeDasharray="4,2"
          opacity={0.65}
        />
      )}

      {/* 智驾前舱 + 顶置雷达 */}
      <rect
        x={center - hChassisW}
        y={fMTY}
        width={hChassisW * 2}
        height={Math.max(8, p.frontModuleHeight * scale)}
        rx={3}
        fill={isOverlay ? 'none' : palette.sensorFill}
        stroke={isOverlay ? overlayColor : palette.sensorStroke}
        strokeWidth={1.6}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={center - 10}
          y={fMTY - 7}
          width={20}
          height={7}
          rx={2}
          fill={palette.lidarFill}
        />
      )}

      {/* 底盘车架与电池包 */}
      <rect
        x={center - hChassisW}
        y={pY}
        width={hChassisW * 2}
        height={Math.max(4, cBY - pY)}
        rx={2}
        fill={isOverlay ? 'none' : palette.chassisFill}
        stroke={isOverlay ? overlayColor : palette.chassisStroke}
        strokeWidth={1.5}
        {...strokeStyle}
      />
      {!isOverlay && overlays.battery && (
        <rect
          x={center - hChassisW * 0.72}
          y={cBY - derived.batteryPackThicknessMm * scale}
          width={hChassisW * 1.44}
          height={Math.max(4, derived.batteryPackThicknessMm * scale)}
          rx={2}
          fill={palette.batteryFill}
          stroke={palette.batteryStroke}
          strokeWidth={1.2}
        />
      )}

      {/* 左右轮胎 */}
      {[center - hT - wW / 2, center + hT - wW / 2].map((wx, idx) => (
        <rect
          key={idx}
          x={wx}
          y={groundY - wH}
          width={wW}
          height={wH}
          rx={3}
          fill={isOverlay ? 'none' : palette.wheelFill}
          stroke={isOverlay ? overlayColor : palette.wheelStroke}
          strokeWidth={1.4}
          {...strokeStyle}
        />
      ))}

      {/* 质心 CG 与侧倾稳定三角 */}
      {!isOverlay && (
        <g>
          <polygon
            points={`${center - hT},${groundY} ${center + hT},${groundY} ${center},${cgY}`}
            fill="none"
            stroke={palette.cgColor}
            strokeWidth={1}
            strokeDasharray="3,3"
            opacity={0.75}
          />
          <circle cx={center} cy={cgY} r={4.5} fill={palette.cgColor} />
          <text
            x={center + 8}
            y={cgY + 3}
            fill={palette.cgColor}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700 }}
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
            color={palette.dimSecondary}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={center - (p.overallWidth / 2) * scale}
            y1={groundY}
            x2={center + (p.overallWidth / 2) * scale}
            y2={groundY}
            text={`整车总宽 ${Math.round(p.overallWidth)}`}
            offset={62}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
            isOverall
          />
          <DimensionLine
            x1={center - hCW}
            y1={cTY}
            x2={center + hCW}
            y2={cTY}
            text={`厢宽 ${Math.round(p.cargoWidth)}`}
            offset={-24}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={center + Math.max(hCW, hT + wW / 2) + 38}
            y1={groundY}
            x2={center + Math.max(hCW, hT + wW / 2) + 38}
            y2={cTY}
            text={`车高 ${Math.round(p.overallHeight)}`}
            vertical
            offset={0}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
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
  const isDark = useThemeStore(s => s.isDarkMode);
  const palette = getCadPalette(isDark);

  return (
    <svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${viewDimensions.width} ${viewDimensions.height}`}
      style={{ background: palette.bg, display: 'block' }}
    >
      <defs>
        <pattern id="cad-grid-front" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke={palette.gridMinor} strokeWidth="1" />
        </pattern>
        <pattern id="cad-grid-front-major" width="200" height="200" patternUnits="userSpaceOnUse">
          <rect width="200" height="200" fill="url(#cad-grid-front)" />
          <path d="M 200 0 L 0 0 0 200" fill="none" stroke={palette.gridMajor} strokeWidth="1" />
        </pattern>
      </defs>

      <rect width="100%" height="100%" fill="url(#cad-grid-front-major)" />
      <line x1={0} y1={groundY} x2={viewDimensions.width} y2={groundY} stroke={palette.ground} strokeWidth={1.8} />

      <text
        x={18}
        y={26}
        fill={palette.axisText}
        style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em' }}
      >
        前视图 · FRONT ELEVATION
      </text>

      {selectedSlots.map((slot, idx) => (
        <FrontVehicleContent
          key={slot.id}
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
        p={params}
        derived={derived}
        palette={palette}
        overlays={overlays}
        viewDimensions={viewDimensions}
        groundY={groundY}
        slotIndex={0}
      />
    </svg>
  );
};

export default FrontView;
