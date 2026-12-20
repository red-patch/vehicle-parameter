import { useId, useMemo } from 'react';
import { useThemeStore } from '../../../store/themeStore';
import { deriveAllMetrics } from '../deriveParams';
import { resolveSensorKitWorldPoses } from '../sensorKit/blindSpotEngine';
import type { SensorKitConfig, SideSliceGrid } from '../sensorKit/types';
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
  uid: string;
  p: VehicleParams;
  derived: DerivedMetrics;
  palette: CadPalette;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  slotIndex?: number;
  sideSliceGrid?: SideSliceGrid | null;
  activeKit?: SensorKitConfig;
  evalHeightM?: number;
  selectedSensorId?: string | null;
  onSelectSensor?: (id: string | null) => void;
}

const SideVehicleContent = ({
  uid,
  p,
  derived,
  palette,
  overlays,
  viewDimensions,
  groundY,
  slotIndex = 0,
  sideSliceGrid,
  activeKit,
  evalHeightM = 0,
  selectedSensorId,
  onSelectSensor,
}: SideBodyProps) => {
  const usableW = Math.max(360, viewDimensions.width - 170);
  const usableH = Math.max(220, groundY - 68);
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
    ? { strokeDasharray: '6,4', fill: 'none', stroke: overlayColor, strokeWidth: 1.6, opacity: 0.78 }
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
      {/* 底盘车架（钢材剖面斜纹 + 墨线轮廓） */}
      <rect
        x={chassisRX}
        y={pY}
        width={safeVal(chassisLen * scale)}
        height={Math.max(4, cBY - pY)}
        rx={1.5}
        fill={isOverlay ? 'none' : 'var(--surface-2)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.45}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={chassisRX}
          y={pY}
          width={safeVal(chassisLen * scale)}
          height={Math.max(4, cBY - pY)}
          rx={1.5}
          fill={`url(#vd-steel-${uid})`}
          pointerEvents="none"
        />
      )}

      {/* 电池包剖视 */}
      {!isOverlay && overlays.battery && (
        <g>
          <rect
            x={rWX + safeVal(p.wheelbase * 0.16 * scale)}
            y={cBY - safeVal(derived.batteryPackThicknessMm * scale)}
            width={safeVal(p.wheelbase * 0.68 * scale)}
            height={Math.max(6, safeVal(derived.batteryPackThicknessMm * scale))}
            rx={1.5}
            fill="var(--brand-weak)"
            stroke="var(--brand)"
            strokeWidth={1.2}
          />
          <text
            x={(rWX + fWX) / 2}
            y={cBY - safeVal(derived.batteryPackThicknessMm * scale) / 2 + 3.2}
            textAnchor="middle"
            fill="var(--brand)"
            className="font-mono text-[9.5px] font-semibold"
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
        rx={2.5}
        fill={isOverlay ? 'none' : 'var(--surface-elevated)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.65}
        {...strokeStyle}
      />
      {!isOverlay && (
        <rect
          x={cRX + safeVal(p.cargoWallThickness * scale)}
          y={cTY + safeVal(p.cargoWallThickness * scale)}
          width={Math.max(4, safeVal(p.innerCargoLength * scale))}
          height={Math.max(4, safeVal(p.innerCargoHeight * scale))}
          fill="none"
          stroke="var(--text-3)"
          strokeWidth={0.95}
          strokeDasharray="4,2.5"
          opacity={0.75}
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
                  fill="var(--surface-2)"
                  stroke="var(--text-2)"
                  strokeWidth={0.85}
                  rx={1}
                />
              );
            }),
          )}
        </g>
      )}

      {/* 智驾前舱 + 顶部主雷达 */}
      <path
        d={`M ${fMRX} ${pY} L ${vFX} ${pY} L ${vFX} ${fMTY + 10} L ${vFX - 10} ${fMTY} L ${fMRX} ${fMTY} Z`}
        fill={isOverlay ? 'none' : 'var(--surface-2)'}
        stroke={isOverlay ? overlayColor : 'var(--text-1)'}
        strokeWidth={1.6}
        strokeLinejoin="round"
        {...strokeStyle}
      />
      {!isOverlay && (
        <>
          <rect
            x={lidarX - 8}
            y={lidarY - 6}
            width={16}
            height={6}
            rx={1.5}
            fill="var(--brand)"
            stroke="var(--surface-canvas)"
            strokeWidth={0.6}
          />
          {p.hasFrontBlindLidar && (
            <circle
              cx={vFX}
              cy={pY - 12}
              r={3.5}
              fill="var(--brand)"
              stroke="var(--surface-canvas)"
              strokeWidth={0.8}
            />
          )}
        </>
      )}

      {/* 车轮（精密胎壁 + 金属轮毂 + 轮心十字准线） */}
      {[rWX, fWX].map((wx, idx) => {
        const wr = Math.max(6, p.wheelRadius * scale);
        return (
          <g key={idx}>
            <circle
              cx={wx}
              cy={wY}
              r={wr}
              fill={isOverlay ? 'none' : 'var(--surface-canvas)'}
              stroke={isOverlay ? overlayColor : 'var(--text-1)'}
              strokeWidth={1.65}
              {...strokeStyle}
            />
            {!isOverlay && (
              <>
                <circle
                  cx={wx}
                  cy={wY}
                  r={Math.max(3, wr * 0.58)}
                  fill="var(--surface-2)"
                  stroke="var(--text-2)"
                  strokeWidth={1.1}
                />
                <line x1={wx - wr * 0.35} y1={wY} x2={wx + wr * 0.35} y2={wY} stroke="var(--text-3)" strokeWidth={0.75} />
                <line x1={wx} y1={wY - wr * 0.35} x2={wx} y2={wY + wr * 0.35} stroke="var(--text-3)" strokeWidth={0.75} />
                <circle cx={wx} cy={wY} r={1.8} fill="var(--text-1)" />
              </>
            )}
          </g>
        );
      })}

      {/* 感知盲区（多传感器 2D 纵剖面 / 旧版单雷达降级） */}
      {!isOverlay && overlays.perception && (
        <SideBlindSpotOverlay
          uid={uid}
          p={p}
          derived={derived}
          vFX={vFX}
          cRX={cRX}
          cTY={cTY}
          lidarX={lidarX}
          lidarY={lidarY}
          blindHitX={blindHitX}
          groundY={groundY}
          scale={scale}
          viewDimensions={viewDimensions}
          sideSliceGrid={sideSliceGrid}
          activeKit={activeKit}
          evalHeightM={evalHeightM}
          selectedSensorId={selectedSensorId}
          onSelectSensor={onSelectSensor}
        />
      )}

      {!isOverlay && (
        <g stroke="var(--text-2)" strokeWidth={0.95} strokeDasharray="4,3.5" opacity={0.8}>
          <line x1={fWX} y1={groundY} x2={frontRay.x2} y2={frontRay.y2} />
          <line x1={rWX} y1={groundY} x2={rearRay.x2} y2={rearRay.y2} />
          <text
            x={fWX + 34}
            y={groundY - 11}
            stroke="none"
            fill="var(--text-2)"
            className="font-mono text-[9.5px] font-semibold"
          >
            α {p.approachAngle}°
          </text>
          <text
            x={rWX - 66}
            y={groundY - 11}
            stroke="none"
            fill="var(--text-2)"
            className="font-mono text-[9.5px] font-semibold"
          >
            β {p.departureAngle}°
          </text>
        </g>
      )}

      {/* 分层工程尺寸标注（单色石墨次尺寸 + 信号色主总尺寸） */}
      {!isOverlay && overlays.dimensions && (
        <g>
          <DimensionLine
            x1={cRX}
            y1={cTY}
            x2={cFX}
            y2={cTY}
            text={`厢长 ${Math.round(p.cargoLength)}`}
            offset={-24}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={fMRX}
            y1={fMTY}
            x2={vFX}
            y2={fMTY}
            text={`智驾 ${Math.round(p.frontModuleLength)}`}
            offset={-24}
            color="var(--text-2)"
          />

          <DimensionLine
            x1={chassisRX}
            y1={groundY}
            x2={rWX}
            y2={groundY}
            text={`后悬 ${Math.round(p.chassisOverhangRear)}`}
            offset={30}
            color={p.chassisOverhangRear < 300 ? 'var(--danger)' : 'var(--text-2)'}
          />
          <DimensionLine
            x1={rWX}
            y1={groundY}
            x2={fWX}
            y2={groundY}
            text={`轴距 ${Math.round(p.wheelbase)}`}
            offset={30}
            color="var(--text-1)"
          />
          <DimensionLine
            x1={fWX}
            y1={groundY}
            x2={vFX}
            y2={groundY}
            text={`前悬 ${Math.round(p.chassisOverhangFront)}`}
            offset={30}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={chassisRX}
            y1={groundY}
            x2={vFX}
            y2={groundY}
            text={`底盘长 ${Math.round(chassisLen)}`}
            offset={56}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={vRX}
            y1={groundY}
            x2={vFX}
            y2={groundY}
            text={`整车总长 ${Math.round(p.actualOverallLength)}`}
            offset={82}
            color="var(--brand)"
            isOverall
          />

          <DimensionLine
            x1={vRX - 24}
            y1={groundY}
            x2={vRX - 24}
            y2={pY}
            text={`货台 ${p.platformHeight}`}
            vertical
            offset={0}
            color="var(--text-2)"
          />
          <DimensionLine
            x1={vRX - 68}
            y1={groundY}
            x2={vRX - 68}
            y2={cTY}
            text={`车高 ${Math.round(p.overallHeight)}`}
            vertical
            offset={0}
            color="var(--brand)"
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
            color="var(--text-2)"
          />
        </g>
      )}
    </g>
  );
};

interface SideBlindSpotOverlayProps {
  uid: string;
  p: VehicleParams;
  derived: DerivedMetrics;
  vFX: number;
  cRX: number;
  cTY: number;
  lidarX: number;
  lidarY: number;
  blindHitX: number;
  groundY: number;
  scale: number;
  viewDimensions: { width: number; height: number };
  sideSliceGrid?: SideSliceGrid | null;
  activeKit?: SensorKitConfig;
  evalHeightM?: number;
  selectedSensorId?: string | null;
  onSelectSensor?: (id: string | null) => void;
}

const SideBlindSpotOverlay = ({
  uid,
  p,
  derived,
  vFX,
  cRX,
  cTY,
  lidarX,
  lidarY,
  blindHitX,
  groundY,
  scale,
  viewDimensions,
  sideSliceGrid,
  activeKit,
  evalHeightM = 0,
  selectedSensorId,
  onSelectSensor,
}: SideBlindSpotOverlayProps) => {
  const halfLM = p.overallLength / 2000;
  const blindRects = useMemo(() => {
    if (!sideSliceGrid) return [];
    const { cols, rows, originX, originZ, stepM, counts } = sideSliceGrid;
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const stepPx = stepM * 1000 * scale;
    for (let iz = 0; iz < rows; iz++) {
      const zTop = originZ + (iz + 1) * stepM;
      const svgY = groundY - zTop * 1000 * scale;
      if (svgY + stepPx < 30 || svgY > groundY) continue;
      let runStart = -1;
      for (let ix = 0; ix <= cols; ix++) {
        const isBlind = ix < cols && counts[iz * cols + ix] === 0;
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
  }, [sideSliceGrid, groundY, halfLM, scale, vFX, viewDimensions.width]);

  const sensors = useMemo(
    () => (activeKit ? resolveSensorKitWorldPoses(p, activeKit).sensors.filter(s => s.sensor.enabled) : []),
    [p, activeKit],
  );

  if (!sideSliceGrid) {
    return (
      <g>
        <polygon
          points={`${lidarX},${lidarY} ${vFX},${groundY} ${Math.min(viewDimensions.width - 20, blindHitX)},${groundY}`}
          fill={`url(#vd-blind-${uid})`}
          stroke="var(--danger)"
          strokeWidth={0.95}
          strokeDasharray="4,3"
        />
        <line
          x1={lidarX}
          y1={lidarY}
          x2={Math.min(viewDimensions.width - 20, blindHitX)}
          y2={groundY}
          stroke="var(--brand)"
          strokeWidth={1.3}
        />
        <text
          x={(vFX + Math.min(viewDimensions.width - 28, blindHitX)) / 2}
          y={groundY - 8}
          textAnchor="middle"
          fill="var(--danger)"
          className="font-mono text-[9.5px] font-semibold"
        >
          盲区 {derived.frontBlindSpotM}m
        </text>
        {derived.rearLidarBlocked && (
          <line
            x1={lidarX}
            y1={lidarY}
            x2={cRX - 24}
            y2={cTY - 8}
            stroke="var(--danger)"
            strokeWidth={1.2}
            strokeDasharray="5,3"
          />
        )}
      </g>
    );
  }

  const sliceLineY = groundY - evalHeightM * 1000 * scale;

  return (
    <g>
      <g opacity={0.65}>
        {blindRects.map((r, idx) => (
          <rect
            key={idx}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            fill={`url(#vd-blind-${uid})`}
          />
        ))}
      </g>
      {evalHeightM > 0 && (
        <g>
          <line
            x1={14}
            y1={sliceLineY}
            x2={viewDimensions.width - 14}
            y2={sliceLineY}
            stroke="var(--brand)"
            strokeWidth={0.9}
            strokeDasharray="5,4"
            opacity={0.7}
          />
          <text
            x={viewDimensions.width - 20}
            y={sliceLineY - 4}
            textAnchor="end"
            fill="var(--brand)"
            className="font-mono"
            style={{ fontSize: 'var(--fs-caption)' }}
          >
            切片 Z={evalHeightM}m
          </text>
        </g>
      )}
      <text
        x={Math.min(viewDimensions.width - 42, vFX + 42)}
        y={groundY - 8}
        textAnchor="middle"
        fill="var(--danger)"
        className="font-mono font-semibold"
        style={{ fontSize: 'var(--fs-caption)' }}
      >
        前盲区 {derived.frontBlindSpotM}m
      </text>
      {sensors.map(s => {
        const sx = vFX + (s.positionIsoM[0] - halfLM) * 1000 * scale;
        const sy = groundY - s.positionIsoM[2] * 1000 * scale;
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
              r={isSel ? 5 : 3}
              fill={isSel ? 'var(--brand)' : 'var(--surface-elevated)'}
              stroke={isSel ? 'var(--surface-canvas)' : 'var(--brand)'}
              strokeWidth={1.15}
            />
            {(isSel || s.sensor.modality === 'lidar') && (
              <text
                x={sx + 5}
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

interface SideViewProps {
  params: VehicleParams;
  derived: DerivedMetrics;
  overlays: CanvasOverlays;
  viewDimensions: { width: number; height: number };
  groundY: number;
  selectedSlots?: SavedConfig[];
  sideSliceGrid?: SideSliceGrid | null;
  activeKit?: SensorKitConfig;
  evalHeightM?: number;
  selectedSensorId?: string | null;
  onSelectSensor?: (id: string | null) => void;
}

const SideView = ({
  params,
  derived,
  overlays,
  viewDimensions,
  groundY,
  selectedSlots = [],
  sideSliceGrid,
  activeKit,
  evalHeightM,
  selectedSensorId,
  onSelectSensor,
}: SideViewProps) => {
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
        <pattern id={`vd-dot-side-${uid}`} width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="8" cy="8" r="0.55" fill="var(--border-control)" opacity="0.45" />
        </pattern>
        <pattern
          id={`vd-steel-${uid}`}
          width="5.5"
          height="5.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="5.5" stroke="var(--text-2)" strokeWidth="0.65" opacity="0.38" />
        </pattern>
        <pattern
          id={`vd-ground-${uid}`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--text-3)" strokeWidth="0.7" opacity="0.45" />
        </pattern>
        <pattern
          id={`vd-blind-${uid}`}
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
        fill={`url(#vd-dot-side-${uid})`}
        stroke="var(--border-strong)"
        strokeWidth="0.85"
      />

      {/* 顶部图号标题栏 */}
      <g opacity="0.88">
        <line x1="8" y1="28" x2={W - 8} y2="28" stroke="var(--border-default)" strokeWidth="0.7" />
        <text x="18" y="21" fill="var(--text-1)" className="font-mono text-[9.5px] font-semibold tracking-wider">
          SIDE ELEVATION
        </text>
        <text x="122" y="21" fill="var(--text-3)" className="font-mono text-caption">
          侧视图 · 整车总布置与通过性剖面
        </text>
        <text x={W - 18} y="21" textAnchor="end" fill="var(--text-3)" className="font-mono text-caption">
          UNIT: MM · DATUM: GROUND Z=0
        </text>
      </g>

      {/* 地面基准线 + 建筑地坪斜纹带 */}
      <rect x="8" y={groundY} width={Math.max(10, W - 16)} height="8" fill={`url(#vd-ground-${uid})`} />
      <line x1="8" y1={groundY} x2={W - 8} y2={groundY} stroke="var(--text-1)" strokeWidth={1.35} />

      {selectedSlots.map((slot, idx) => (
        <SideVehicleContent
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

      <SideVehicleContent
        uid={uid}
        p={params}
        derived={derived}
        palette={palette}
        overlays={overlays}
        viewDimensions={viewDimensions}
        groundY={groundY}
        slotIndex={0}
        sideSliceGrid={sideSliceGrid}
        activeKit={activeKit}
        evalHeightM={evalHeightM}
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

export default SideView;
