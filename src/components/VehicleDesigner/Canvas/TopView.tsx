import { useThemeStore } from '../../../store/themeStore';
import { deriveAllMetrics } from '../deriveParams';
import type { CanvasOverlays, DerivedMetrics, SavedConfig, VehicleParams } from '../types';
import { getCadPalette, type CadPalette } from './cadTheme';
import DimensionLine from './DimensionLine';

interface TopBodyProps {
  p: VehicleParams;
  derived: DerivedMetrics;
  palette: CadPalette;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  slotIndex?: number;
}

const TopVehicleContent = ({
  p,
  derived,
  palette,
  overlays,
  viewDimensions,
  slotIndex = 0,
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
    ? { strokeDasharray: '6,4', fill: 'none', stroke: overlayColor, strokeWidth: 1.8, opacity: 0.78 }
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
      {/* 转弯圆轨迹叠层 */}
      {!isOverlay && overlays.turning && (
        <g>
          <circle
            cx={turnCenterX}
            cy={turnCenterY}
            r={outerRpx}
            fill="none"
            stroke={palette.turnStroke}
            strokeWidth={1.3}
            strokeDasharray="6,4"
            opacity={0.55}
          />
          <circle
            cx={turnCenterX}
            cy={turnCenterY}
            r={innerRpx}
            fill="none"
            stroke={palette.dimSecondary}
            strokeWidth={1}
            strokeDasharray="3,3"
            opacity={0.45}
          />
          <line
            x1={turnCenterX}
            y1={cy}
            x2={vFX}
            y2={cy + (p.overallWidth / 2) * scale}
            stroke={palette.turnStroke}
            strokeWidth={1}
            opacity={0.4}
          />
          <text
            x={vFX + 12}
            y={cy - (p.overallWidth / 2) * scale - 14}
            fill={palette.turnStroke}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700 }}
          >
            R_min = {derived.turningRadiusOuterM}m · 通道 {derived.uTurnCorridorM}m ({p.isFourWheelSteer ? '4WS' : '2WS'})
          </text>
        </g>
      )}

      {/* 水平感知视野与盲区 */}
      {!isOverlay && overlays.perception && (
        <g>
          <rect
            x={vFX}
            y={cy - chassisW * 0.45}
            width={Math.min(180, derived.frontBlindSpotM * 1000 * scale)}
            height={chassisW * 0.9}
            fill={palette.blindFill}
            stroke={palette.blindStroke}
            strokeWidth={1}
            strokeDasharray="3,3"
          />
          <path
            d={`M ${vFX - p.lidarSetbackMm * scale} ${cy} L ${vFX + 140} ${cy - 110} L ${vFX + 140} ${cy + 110} Z`}
            fill={palette.visionStroke}
            opacity={0.08}
          />
        </g>
      )}

      {/* 底盘车架轮廓 */}
      <rect
        x={chassisRX}
        y={cy - chassisW / 2}
        width={chassisLen}
        height={chassisW}
        rx={4}
        fill={isOverlay ? 'none' : palette.chassisFill}
        stroke={isOverlay ? overlayColor : palette.chassisStroke}
        strokeWidth={1.4}
        opacity={isOverlay ? 0.78 : 0.45}
        {...strokeStyle}
      />

      {/* 四轮（含转向角与 4WS 后轮反偏） */}
      {[
        { x: fWX, y: cy - hTrack, angle: -steerVisualDeg },
        { x: fWX, y: cy + hTrack, angle: -steerVisualDeg },
        { x: rWX, y: cy - hTrack, angle: -rearSteerVisualDeg },
        { x: rWX, y: cy + hTrack, angle: -rearSteerVisualDeg },
      ].map((w, idx) => (
        <rect
          key={idx}
          x={w.x - wheelLen / 2}
          y={w.y - wheelW / 2}
          width={wheelLen}
          height={wheelW}
          rx={2}
          transform={`rotate(${w.angle}, ${w.x}, ${w.y})`}
          fill={isOverlay ? 'none' : palette.wheelFill}
          stroke={isOverlay ? overlayColor : palette.wheelStroke}
          strokeWidth={1.3}
          {...strokeStyle}
        />
      ))}

      {/* 智驾前舱 */}
      <rect
        x={fmRX}
        y={cy - chassisW / 2}
        width={fmLen}
        height={chassisW}
        rx={3}
        fill={isOverlay ? 'none' : palette.sensorFill}
        stroke={isOverlay ? overlayColor : palette.sensorStroke}
        strokeWidth={1.6}
        {...strokeStyle}
      />
      {!isOverlay && (
        <circle
          cx={vFX - p.lidarSetbackMm * scale}
          cy={cy}
          r={5}
          fill={palette.lidarFill}
        />
      )}

      {/* 货厢外廓与内空 */}
      <rect
        x={cargoRX}
        y={cy - cargoW / 2}
        width={cargoLen}
        height={cargoW}
        rx={3}
        fill={isOverlay ? 'none' : palette.cargoFill}
        stroke={isOverlay ? overlayColor : palette.cargoStroke}
        strokeWidth={1.8}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={cargoRX + wallPx}
          y={cy - cargoW / 2 + wallPx}
          width={Math.max(6, p.innerCargoLength * scale)}
          height={Math.max(6, p.innerCargoWidth * scale)}
          fill="none"
          stroke={palette.cargoInnerStroke}
          strokeWidth={1}
          strokeDasharray="4,2"
          opacity={0.7}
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
                rx={2}
                fill={palette.packingFill}
                stroke={palette.packingStroke}
                strokeWidth={1}
              />
            )),
          )}
          <text
            x={(cargoRX + cargoFX) / 2}
            y={cy + 4}
            textAnchor="middle"
            fill={palette.dimBrand}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700 }}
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
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={vRX}
            y1={cy + Math.max(cargoW / 2, hTrack + wheelW / 2)}
            x2={vFX}
            y2={cy + Math.max(cargoW / 2, hTrack + wheelW / 2)}
            text={`整车总长 ${Math.round(p.actualOverallLength)}`}
            offset={34}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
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
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={vFX + 36}
            y1={cy - (p.overallWidth / 2) * scale}
            x2={vFX + 36}
            y2={cy + (p.overallWidth / 2) * scale}
            text={`整车宽 ${Math.round(p.overallWidth)}`}
            vertical
            offset={0}
            color={palette.dimPrimary}
            bgColor={palette.dimLabelBg}
            isOverall
          />
        </g>
      )}
    </g>
  );
};

interface TopViewProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  selectedSlots?: SavedConfig[];
}

const TopView = ({
  params,
  derived,
  overlays,
  viewDimensions,
  selectedSlots = [],
}: TopViewProps) => {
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
        <pattern id="cad-grid-top" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke={palette.gridMinor} strokeWidth="1" />
        </pattern>
        <pattern id="cad-grid-top-major" width="200" height="200" patternUnits="userSpaceOnUse">
          <rect width="200" height="200" fill="url(#cad-grid-top)" />
          <path d="M 200 0 L 0 0 0 200" fill="none" stroke={palette.gridMajor} strokeWidth="1" />
        </pattern>
      </defs>

      <rect width="100%" height="100%" fill="url(#cad-grid-top-major)" />

      {/* 纵向中心参考线 */}
      <line
        x1={0}
        y1={viewDimensions.height * 0.52}
        x2={viewDimensions.width}
        y2={viewDimensions.height * 0.52}
        stroke={palette.gridMajor}
        strokeDasharray="8,4"
        strokeWidth={1}
      />

      <text
        x={18}
        y={26}
        fill={palette.axisText}
        style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em' }}
      >
        俯视图 · TOP PLAN (转弯轨迹与装载矩阵)
      </text>

      {selectedSlots.map((slot, idx) => (
        <TopVehicleContent
          key={slot.id}
          p={slot.params}
          derived={deriveAllMetrics(slot.params)}
          palette={palette}
          overlays={overlays}
          viewDimensions={viewDimensions}
          slotIndex={idx + 1}
        />
      ))}

      <TopVehicleContent
        p={params}
        derived={derived}
        palette={palette}
        overlays={overlays}
        viewDimensions={viewDimensions}
        slotIndex={0}
      />
    </svg>
  );
};

export default TopView;
