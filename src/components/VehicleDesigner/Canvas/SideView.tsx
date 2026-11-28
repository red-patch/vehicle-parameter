import { useThemeStore } from '../../../store/themeStore';
import { deriveAllMetrics } from '../deriveParams';
import type { CanvasOverlays, DerivedMetrics, SavedConfig, VehicleParams } from '../types';
import { getCadPalette, type CadPalette } from './cadTheme';
import DimensionLine from './DimensionLine';

const safeVal = (v: number): number => (Number.isNaN(v) ? 0 : v);

const getAngleLine = (
  originX: number,
  angle: number,
  isFront: boolean,
  groundY: number,
  len: number,
): { x2: number; y2: number } => {
  const rad = (angle || 0) * (Math.PI / 180);
  const dx = len * Math.cos(rad);
  const dy = len * Math.sin(rad);
  return { x2: isFront ? originX + dx : originX - dx, y2: groundY - dy };
};

interface SideBodyProps {
  p: VehicleParams;
  derived: DerivedMetrics;
  palette: CadPalette;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  slotIndex?: number;
}

const SideVehicleContent = ({
  p,
  derived,
  palette,
  overlays,
  viewDimensions,
  groundY,
  slotIndex = 0,
}: SideBodyProps) => {
  const usableW = Math.max(360, viewDimensions.width - 170);
  const usableH = Math.max(220, groundY - 60);
  const scaleW = usableW / Math.max(3200, p.actualOverallLength);
  const scaleH = usableH / Math.max(2200, Math.max(p.overallHeight, p.sensorTopHeight));
  const scale = Math.min(Math.max(Math.min(scaleW, scaleH), 0.065), 0.19);

  const vizLen = safeVal(p.actualOverallLength) * scale;
  const sX = (viewDimensions.width - vizLen) / 2;
  const vRX = sX;
  const vFX = sX + vizLen;

  const chassisLen = safeVal(p.chassisLength || p.actualOverallLength);
  const chassisRX = vFX - chassisLen * scale;
  const fWX = vFX - safeVal(p.chassisOverhangFront) * scale;
  const rWX = fWX - safeVal(p.wheelbase) * scale;
  const wY = groundY - safeVal(p.wheelRadius) * scale;
  const pY = groundY - safeVal(p.platformHeight) * scale;
  const cBY = groundY - safeVal(p.chassisGroundClearance) * scale;

  const fMRX = vFX - safeVal(p.frontModuleLength) * scale;
  const fMTY = pY - safeVal(p.frontModuleHeight) * scale;
  const cFX = fMRX - safeVal(p.cargoGap) * scale;
  const cRX = cFX - safeVal(p.cargoLength) * scale;
  const cTY = pY - safeVal(p.cargoHeight) * scale;

  const isOverlay = slotIndex > 0;
  const overlayColor = isOverlay
    ? palette.slotColors[(slotIndex - 1) % palette.slotColors.length]
    : undefined;

  const strokeStyle = isOverlay
    ? { strokeDasharray: '6,4', fill: 'none', stroke: overlayColor, strokeWidth: 1.8, opacity: 0.78 }
    : {};

  // 感知盲区坐标计算
  const lidarX = vFX - safeVal(p.lidarSetbackMm) * scale;
  const lidarY = groundY - safeVal(p.sensorTopHeight) * scale;
  const blindHitX = lidarX + safeVal(derived.frontBlindSpotM * 1000) * scale;
  const rayLen = Math.min(viewDimensions.width * 0.12, 85);
  const frontRay = getAngleLine(fWX, p.approachAngle, true, groundY, rayLen);
  const rearRay = getAngleLine(rWX, p.departureAngle, false, groundY, rayLen);

  return (
    <g className={isOverlay ? 'pointer-events-none' : ''}>
      {/* 底盘车架 */}
      <rect
        x={chassisRX}
        y={pY}
        width={safeVal(chassisLen * scale)}
        height={Math.max(4, cBY - pY)}
        rx={2}
        fill={isOverlay ? 'none' : palette.chassisFill}
        stroke={isOverlay ? overlayColor : palette.chassisStroke}
        strokeWidth={1.6}
        {...strokeStyle}
      />

      {/* 电池包剖视 */}
      {!isOverlay && overlays.battery && (
        <g>
          <rect
            x={rWX + safeVal(p.wheelbase * 0.16 * scale)}
            y={cBY - safeVal(derived.batteryPackThicknessMm * scale)}
            width={safeVal(p.wheelbase * 0.68 * scale)}
            height={Math.max(5, safeVal(derived.batteryPackThicknessMm * scale))}
            rx={2}
            fill={palette.batteryFill}
            stroke={palette.batteryStroke}
            strokeWidth={1.2}
          />
          <text
            x={(rWX + fWX) / 2}
            y={cBY - safeVal(derived.batteryPackThicknessMm * scale) / 2 + 3.5}
            textAnchor="middle"
            fill={palette.batteryStroke}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 600 }}
          >
            {p.batteryKwh}kWh · {derived.batteryPackThicknessMm}mm
          </text>
        </g>
      )}

      {/* 货厢外廓 + 内空虚线 */}
      <rect
        x={cRX}
        y={cTY}
        width={safeVal(p.cargoLength * scale)}
        height={Math.max(8, safeVal(p.cargoHeight * scale))}
        rx={3}
        fill={isOverlay ? 'none' : palette.cargoFill}
        stroke={isOverlay ? overlayColor : palette.cargoStroke}
        strokeWidth={1.8}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={cRX + safeVal(p.cargoWallThickness * scale)}
          y={cTY + safeVal(p.cargoWallThickness * scale)}
          width={Math.max(4, safeVal(p.innerCargoLength * scale))}
          height={Math.max(4, safeVal(p.innerCargoHeight * scale))}
          fill="none"
          stroke={palette.cargoInnerStroke}
          strokeWidth={1}
          strokeDasharray="4,2"
          opacity={0.65}
        />
      )}

      {/* 标准载具侧视装载排布 */}
      {!isOverlay && overlays.packing && derived.packingTotal > 0 && (
        <g>
          {Array.from({ length: derived.packingCols }).map((_, col) =>
            Array.from({ length: derived.packingLayers }).map((__, layer) => {
              const unitLen = derived.packingRotated ? derived.unitDimsMm[1] : derived.unitDimsMm[0];
              const unitH = derived.unitDimsMm[2];
              const bx = cRX + safeVal((p.cargoWallThickness + col * unitLen + 8) * scale);
              const by =
                pY - safeVal((p.cargoWallThickness + (layer + 1) * unitH) * scale) + 1;
              return (
                <rect
                  key={`${col}-${layer}`}
                  x={bx}
                  y={by}
                  width={Math.max(3, safeVal((unitLen - 16) * scale))}
                  height={Math.max(3, safeVal((unitH - 12) * scale))}
                  fill={palette.packingFill}
                  stroke={palette.packingStroke}
                  strokeWidth={0.9}
                  rx={1}
                />
              );
            }),
          )}
        </g>
      )}

      {/* 智驾前舱 + 顶部主雷达 */}
      <path
        d={`M ${fMRX} ${pY} L ${vFX} ${pY} L ${vFX} ${fMTY + 8} L ${vFX - 8} ${fMTY} L ${fMRX} ${fMTY} Z`}
        fill={isOverlay ? 'none' : palette.sensorFill}
        stroke={isOverlay ? overlayColor : palette.sensorStroke}
        strokeWidth={1.8}
        {...strokeStyle}
      />
      {!isOverlay && (
        <>
          <rect
            x={lidarX - 7}
            y={lidarY - 6}
            width={14}
            height={6}
            rx={2}
            fill={palette.lidarFill}
          />
          {p.hasFrontBlindLidar && (
            <circle
              cx={vFX}
              cy={pY - 12}
              r={4}
              fill={palette.visionStroke}
            />
          )}
        </>
      )}

      {/* 车轮（胎壁 + 金属轮毂） */}
      {[rWX, fWX].map((wx, idx) => (
        <g key={idx}>
          <circle
            cx={wx}
            cy={wY}
            r={Math.max(6, p.wheelRadius * scale)}
            fill={isOverlay ? 'none' : palette.wheelFill}
            stroke={isOverlay ? overlayColor : palette.wheelStroke}
            strokeWidth={1.6}
            {...strokeStyle}
          />
          {!isOverlay && (
            <circle
              cx={wx}
              cy={wY}
              r={Math.max(3, p.wheelRadius * 0.52 * scale)}
              fill="none"
              stroke={palette.wheelRim}
              strokeWidth={1.4}
            />
          )}
        </g>
      ))}

      {/* 感知盲区锥 & 通过性射线 */}
      {!isOverlay && overlays.perception && (
        <g>
          {/* 车头近场红色盲区三角形 */}
          <polygon
            points={`${lidarX},${lidarY} ${vFX},${groundY} ${Math.min(viewDimensions.width - 20, blindHitX)},${groundY}`}
            fill={palette.blindFill}
            stroke={palette.blindStroke}
            strokeWidth={1}
            strokeDasharray="4,3"
          />
          <line
            x1={lidarX}
            y1={lidarY}
            x2={Math.min(viewDimensions.width - 20, blindHitX)}
            y2={groundY}
            stroke={palette.visionStroke}
            strokeWidth={1.4}
          />
          <text
            x={(vFX + Math.min(viewDimensions.width - 28, blindHitX)) / 2}
            y={groundY - 8}
            textAnchor="middle"
            fill={palette.blindStroke}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700 }}
          >
            盲区 {derived.frontBlindSpotM}m
          </text>

          {/* 若货厢高于主雷达，绘制后向遮挡角示意 */}
          {derived.rearLidarBlocked && (
            <line
              x1={lidarX}
              y1={lidarY}
              x2={cRX - 24}
              y2={cTY - 8}
              stroke={palette.sensorStroke}
              strokeWidth={1.4}
              strokeDasharray="5,3"
            />
          )}
        </g>
      )}

      {!isOverlay && (
        <g stroke={palette.blindStroke} strokeWidth={1} strokeDasharray="4,4" opacity={0.75}>
          <line x1={fWX} y1={groundY} x2={frontRay.x2} y2={frontRay.y2} />
          <line x1={rWX} y1={groundY} x2={rearRay.x2} y2={rearRay.y2} />
          <text
            x={fWX + 34}
            y={groundY - 12}
            stroke="none"
            fill={palette.blindStroke}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 600 }}
          >
            α {p.approachAngle}°
          </text>
          <text
            x={rWX - 68}
            y={groundY - 12}
            stroke="none"
            fill={palette.blindStroke}
            style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 600 }}
          >
            β {p.departureAngle}°
          </text>
        </g>
      )}

      {/* 分层工程尺寸标注 */}
      {!isOverlay && overlays.dimensions && (
        <g>
          <DimensionLine
            x1={cRX}
            y1={cTY}
            x2={cFX}
            y2={cTY}
            text={`厢长 ${Math.round(p.cargoLength)}`}
            offset={-24}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={fMRX}
            y1={fMTY}
            x2={vFX}
            y2={fMTY}
            text={`智驾 ${Math.round(p.frontModuleLength)}`}
            offset={-24}
            color={palette.sensorStroke}
            bgColor={palette.dimLabelBg}
          />

          {/* 地面三层不重叠 */}
          <DimensionLine
            x1={chassisRX}
            y1={groundY}
            x2={rWX}
            y2={groundY}
            text={`后悬 ${Math.round(p.chassisOverhangRear)}`}
            offset={30}
            color={p.chassisOverhangRear < 300 ? palette.blindStroke : palette.dimSecondary}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={rWX}
            y1={groundY}
            x2={fWX}
            y2={groundY}
            text={`轴距 ${Math.round(p.wheelbase)}`}
            offset={30}
            color={palette.dimPrimary}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={fWX}
            y1={groundY}
            x2={vFX}
            y2={groundY}
            text={`前悬 ${Math.round(p.chassisOverhangFront)}`}
            offset={30}
            color={palette.dimSecondary}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={chassisRX}
            y1={groundY}
            x2={vFX}
            y2={groundY}
            text={`底盘长 ${Math.round(chassisLen)}`}
            offset={56}
            color={palette.dimSecondary}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={vRX}
            y1={groundY}
            x2={vFX}
            y2={groundY}
            text={`整车总长 ${Math.round(p.actualOverallLength)}`}
            offset={82}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
            isOverall
          />

          {/* 左侧整车高 / 货台高（外部独立通道，绝不压进货厢） */}
          <DimensionLine
            x1={vRX - 24}
            y1={groundY}
            x2={vRX - 24}
            y2={pY}
            text={`货台 ${p.platformHeight}`}
            vertical
            offset={0}
            color={palette.dimSecondary}
            bgColor={palette.dimLabelBg}
          />
          <DimensionLine
            x1={vRX - 68}
            y1={groundY}
            x2={vRX - 68}
            y2={cTY}
            text={`车高 ${Math.round(p.overallHeight)}`}
            vertical
            offset={0}
            color={palette.dimBrand}
            bgColor={palette.dimLabelBg}
            isOverall
          />
          <DimensionLine
            x1={vFX + 32}
            y1={groundY}
            x2={vFX + 32}
            y2={fMTY}
            text={`智驾高 ${Math.round(p.sensorTopHeight)}`}
            vertical
            offset={0}
            color={palette.sensorStroke}
            bgColor={palette.dimLabelBg}
          />
        </g>
      )}
    </g>
  );
};

interface SideViewProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  selectedSlots?: SavedConfig[];
}

const SideView = ({
  params,
  derived,
  overlays,
  viewDimensions,
  groundY,
  selectedSlots = [],
}: SideViewProps) => {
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
        <pattern id="cad-grid-side" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke={palette.gridMinor} strokeWidth="1" />
        </pattern>
        <pattern id="cad-grid-side-major" width="200" height="200" patternUnits="userSpaceOnUse">
          <rect width="200" height="200" fill="url(#cad-grid-side)" />
          <path d="M 200 0 L 0 0 0 200" fill="none" stroke={palette.gridMajor} strokeWidth="1" />
        </pattern>
      </defs>

      <rect width="100%" height="100%" fill="url(#cad-grid-side-major)" />
      <line x1={0} y1={groundY} x2={viewDimensions.width} y2={groundY} stroke={palette.ground} strokeWidth={1.8} />

      <text
        x={18}
        y={26}
        fill={palette.axisText}
        style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em' }}
      >
        侧视图 · SIDE ELEVATION
      </text>

      {selectedSlots.map((slot, idx) => (
        <SideVehicleContent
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

      <SideVehicleContent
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

export default SideView;
