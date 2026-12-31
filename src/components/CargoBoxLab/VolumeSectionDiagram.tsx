// 双列对齐结构剖面图：直观拆解「货箱内部截面」vs「门框/门洞截面」的每一段高度、标高与落差

import { useRef } from 'react';
import { Button, Space, message } from 'antd';
import { DownloadOutlined, FileImageOutlined } from '@ant-design/icons';
import { getCargoPalette } from '../../design-tokens';
import { useThemeStore } from '../../store/themeStore';
import {
  getDependentUncertainKeys,
  hasAnyLockedParam,
  hasAnyUncertainParam,
  isParamLocked,
  isParamUncertain,
  rasterizeSvgToPng,
  type CargoScheme,
  type VolumeEstimateResult,
} from '../../utils/cargoBox';

interface VolumeSectionDiagramProps {
  estimate: VolumeEstimateResult;
  schemeName: string;
  scheme?: CargoScheme;
}

export function VolumeSectionDiagram({ estimate, schemeName, scheme }: VolumeSectionDiagramProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const anyUnc = hasAnyUncertainParam(scheme);
  const anyLocked = hasAnyLockedParam(scheme);
  const uPlatform = isParamUncertain(scheme, 'box.floorHeightMm');
  const lPlatform = isParamLocked(scheme, 'box.floorHeightMm');
  const uFloorSheet = isParamUncertain(scheme, 'box.thickness.floor');
  const lFloorSheet = isParamLocked(scheme, 'box.thickness.floor');
  const uInnerH = isParamUncertain(scheme, 'box.inner.height');
  const lInnerH = isParamLocked(scheme, 'box.inner.height');
  const uRoofBeam = isParamUncertain(scheme, 'volume.roofBeamMm');
  const lRoofBeam = isParamLocked(scheme, 'volume.roofBeamMm');
  const uRoofCorr = isParamUncertain(scheme, 'volume.roofCorrugationMm');
  const lRoofCorr = isParamLocked(scheme, 'volume.roofCorrugationMm');
  const uHeader = isParamUncertain(scheme, 'volume.doorFrameHeaderMm');
  const lHeader = isParamLocked(scheme, 'volume.doorFrameHeaderMm');
  const uSill = isParamUncertain(scheme, 'volume.doorSillMm');
  const lSill = isParamLocked(scheme, 'volume.doorSillMm');
  const vehicleAffected = getDependentUncertainKeys(scheme, 'vehicleHeight').length > 0;
  const doorAffected = getDependentUncertainKeys(scheme, 'doorClearHeight').length > 0;
  const tagOf = (unc: boolean, locked: boolean) => (unc ? '?' : locked ? ' [锁]' : '');

  const width = 760;
  const height = 476;
  const padTop = 76;
  const padBottom = 56;
  const plotH = height - padTop - padBottom;
  const groundY = padTop + plotH;

  const maxVehicleCap = estimate.breakdown.constraints.maxVehicleHeightMm;
  const minDoorCap = estimate.breakdown.constraints.minDoorClearHeightMm;
  const topScaleMm = Math.max(
    estimate.unloadedVehicleHeightMm,
    estimate.doorFrameTopElevationMm,
    maxVehicleCap ?? 0,
    2400,
  ) * 1.09;

  // 为了让地板料厚、顶横梁、瓦楞、门框上梁与下沉门沿在图上都看得清，
  // 真实比例为主，极薄层在视觉绘制时保留最小像素高度，文字始终标真实 mm 数值。
  const mmToY = (mm: number) => groundY - (Math.max(0, mm) / topScaleMm) * plotH;

  const leftColX = 112;
  const colW = 148;
  const rightColX = 472;

  const yGround = mmToY(0);
  // 口径 A：货台高度 = 地面 → 花纹地板上表面（内地板标高）；底板料厚位于货台面下方
  const yPlatformDraw = mmToY(estimate.platformHeightMm);
  const yInnerFloorDraw = yPlatformDraw;
  const ySubframeDraw =
    estimate.floorSheetMm > 0
      ? Math.min(yGround - 12, Math.max(mmToY(estimate.subframeElevationMm), yPlatformDraw + 7))
      : yPlatformDraw;
  const yInnerCeiling = mmToY(estimate.innerCeilingElevationMm);
  const yRoofBeamTopDraw = Math.min(
    mmToY(estimate.roofBeamTopElevationMm),
    yInnerCeiling - (estimate.roofBeamMm > 0 ? 11 : 0),
  );
  const yVehicleTopDraw = Math.min(
    mmToY(estimate.unloadedVehicleHeightMm),
    yRoofBeamTopDraw - (estimate.roofCorrugationMm > 0 ? 13 : 0),
  );

  // 右列（门框/门洞截面）与左列严格对齐地面 / 货台（内地板）面 / 顶横梁顶面（或箱内顶面）
  // 门沿下沉（< 0）：位于货台面下方，有效净高底边仍在货台面（不扣净高）
  // 门槛上凸（> 0）：位于货台面上方，扣减门洞净高
  const isRecessedSill = estimate.doorSillMm < 0;
  const isRaisedSill = estimate.doorSillMm > 0;
  const ySillTopDraw = isRaisedSill
    ? Math.min(mmToY(estimate.innerFloorElevationMm + estimate.effectiveSillDeductMm), yInnerFloorDraw - 10)
    : yInnerFloorDraw;
  const yDoorLipDraw = isRecessedSill
    ? Math.min(yGround - 14, Math.max(mmToY(estimate.sillElevationMm), yInnerFloorDraw + 16))
    : isRaisedSill
      ? ySillTopDraw
      : yInnerFloorDraw;

  const frameTopAnchorY =
    estimate.overlapMode === 'cover_roof_beam' ? yRoofBeamTopDraw : yInnerCeiling;
  const headerMinPx = estimate.doorFrameHeaderMm > 0 ? 22 : 0;
  const yDoorClearTopDraw = Math.min(
    mmToY(estimate.doorClearTopElevationMm),
    frameTopAnchorY + headerMinPx,
  );
  const doorFrameTopDraw =
    estimate.overlapMode === 'cover_roof_beam'
      ? yRoofBeamTopDraw
      : Math.min(yInnerCeiling, yDoorClearTopDraw - headerMinPx);

  const vehicleOver =
    maxVehicleCap !== null && estimate.unloadedVehicleHeightMm > maxVehicleCap + 1e-6;
  const doorUnder =
    minDoorCap !== null && estimate.doorClearHeightMm < minDoorCap - 1e-6;

  const dropFormula =
    estimate.overlapMode === 'cover_roof_beam'
      ? isRaisedSill
        ? `上梁 ${estimate.doorFrameHeaderMm} − 顶横梁 ${estimate.roofBeamMm} + 门槛 ${estimate.effectiveSillDeductMm}`
        : `上梁 ${estimate.doorFrameHeaderMm} − 顶横梁 ${estimate.roofBeamMm}`
      : isRaisedSill
        ? `上梁 ${estimate.doorFrameHeaderMm} + 门槛 ${estimate.effectiveSillDeductMm}`
        : `上梁 ${estimate.doorFrameHeaderMm}（挂顶梁下）`;

  const serializeSvg = (): string | null => {
    const el = svgRef.current;
    if (!el) return null;
    const raw = new XMLSerializer().serializeToString(el);
    return raw.startsWith('<?xml') ? raw : `<?xml version="1.0" encoding="UTF-8"?>${raw}`;
  };

  const handleDownloadSvg = () => {
    const svg = serializeSvg();
    if (!svg) return;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${schemeName}-箱内与门框结构剖面.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = async () => {
    const svg = serializeSvg();
    if (!svg) return;
    try {
      const pngBlob = await rasterizeSvgToPng(svg);
      const url = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${schemeName}-箱内与门框结构剖面.png`;
      a.click();
      URL.revokeObjectURL(url);
      message.success('已导出结构剖面 PNG');
    } catch {
      message.warning('PNG 导出失败，请改用导出 SVG');
    }
  };

  const midBridgeX = (leftColX + colW + rightColX) / 2;

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-line">
        <div className="flex flex-wrap items-center gap-2 text-caption">
          <span className="font-semibold text-1">箱内 vs 门框结构剖面</span>
          <span className="text-3">
            {estimate.overlapMode === 'cover_roof_beam'
              ? '门框上梁覆盖顶横梁'
              : '门框位于顶横梁下方'}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-surface-3 text-1 tabular-nums">
            高度落差 {estimate.doorVsInnerHeightDeltaMm} mm（{dropFormula}）
          </span>
          {anyLocked && (
            <span className="cargo-locked-tag">蓝实线 [锁] = 锁死</span>
          )}
          {anyUnc && (
            <span className="cargo-uncertain-tag">橙色虚线 = 待确认尺寸</span>
          )}
        </div>
        <Space size={6}>
          <Button size="small" icon={<DownloadOutlined />} onClick={handleDownloadSvg}>
            导出 SVG
          </Button>
          <Button size="small" icon={<FileImageOutlined />} onClick={handleDownloadPng}>
            导出 PNG
          </Button>
        </Space>
      </div>

      <div className="w-full overflow-x-auto p-2" style={{ background: pal.canvasBg }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block"
          role="img"
          aria-label="货箱内部与门框结构剖面对比图"
          style={{ background: pal.canvasBg }}
        >
          {/* 独立图例行（置于最顶部，与两列标题彻底分行，绝不重叠） */}
          {(anyUnc || anyLocked) && (
            <g>
              {anyLocked && (
                <>
                  <rect
                    x={width - (anyUnc ? 286 : 122)}
                    y={10}
                    width={14}
                    height={10}
                    rx="2"
                    fill={pal.doorSelectedFill}
                    stroke={pal.doorSelected}
                    strokeWidth="1.6"
                  />
                  <text
                    x={width - (anyUnc ? 267 : 103)}
                    y={19}
                    fill={pal.doorSelected}
                    fontSize="10"
                    fontWeight="600"
                  >
                    蓝实线 = 锁死
                  </text>
                </>
              )}
              {anyUnc && (
                <>
                  <rect
                    x={width - 172}
                    y={10}
                    width={14}
                    height={10}
                    rx="2"
                    fill={pal.obstacleFill}
                    stroke={pal.warnStroke}
                    strokeWidth="1.2"
                    strokeDasharray="3 2"
                  />
                  <text
                    x={width - 153}
                    y={19}
                    fill={pal.warnStroke}
                    fontSize="10"
                    fontWeight="600"
                  >
                    橙色虚线 = 待确认尺寸
                  </text>
                </>
              )}
            </g>
          )}

          {/* 标题与列头（位于独立图例行下方） */}
          <text x={leftColX + colW / 2} y={40} textAnchor="middle" fill={pal.textPrimary} fontSize="13" fontWeight="600">
            货箱内部截面
          </text>
          <text x={leftColX + colW / 2} y={56} textAnchor="middle" fill={pal.textSecondary} fontSize="10">
            内高 {estimate.innerHeightMm}{tagOf(uInnerH, lInnerH)} · 空载车高 {vehicleAffected ? '~' : ''}{estimate.unloadedVehicleHeightMm} mm
          </text>

          <text x={rightColX + colW / 2} y={40} textAnchor="middle" fill={pal.textPrimary} fontSize="13" fontWeight="600">
            门框 / 门洞截面
          </text>
          <text x={rightColX + colW / 2} y={56} textAnchor="middle" fill={pal.textSecondary} fontSize="10">
            净高 {doorAffected ? '~' : ''}{estimate.doorClearHeightMm}
            {estimate.linkedDoorCode ? `（${estimate.linkedDoorCode}）` : ''} mm
          </text>

          {/* 水平参考基准线 */}
          <line x1={30} y1={yGround} x2={width - 28} y2={yGround} stroke={pal.ground} strokeWidth="2" />
          <text x={32} y={yGround + 16} fill={pal.textSecondary} fontSize="10">
            地面 0 mm
          </text>

          {/* 货台面（花纹地板上表面 / 内地板标高）基准线 */}
          <line
            x1={leftColX - 8}
            y1={yPlatformDraw}
            x2={rightColX + colW + 8}
            y2={yPlatformDraw}
            stroke={uPlatform ? pal.warnStroke : lPlatform ? pal.doorSelected : pal.panelEdge}
            strokeWidth={lPlatform ? '2' : '1.5'}
            strokeDasharray={lPlatform ? undefined : '5 3'}
          />
          <rect
            x={midBridgeX - 50}
            y={yPlatformDraw - 22}
            width={100}
            height={16}
            rx="3"
            fill={pal.dimLabelBg}
          />
          <text
            x={midBridgeX}
            y={yPlatformDraw - 10}
            textAnchor="middle"
            fill={uPlatform ? pal.warnStroke : lPlatform ? pal.doorSelected : pal.textPrimary}
            fontSize="10"
            fontWeight="600"
          >
            货台面 {estimate.platformHeightMm}{tagOf(uPlatform, lPlatform)}
          </text>

          {/* 顶横梁顶面 / 箱内顶面基准 */}
          <line
            x1={leftColX}
            y1={frameTopAnchorY}
            x2={rightColX + colW}
            y2={frameTopAnchorY}
            stroke={pal.dimMuted}
            strokeWidth="1"
            strokeDasharray="4 4"
          />
          <line
            x1={leftColX + colW}
            y1={yInnerCeiling}
            x2={rightColX}
            y2={yInnerCeiling}
            stroke={pal.measureHighlight}
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* ---- 左列：货箱内部截面 ---- */}
          {/* 底盘 / 副车架承载面（位于地板料厚下方） */}
          <rect
            x={leftColX}
            y={ySubframeDraw}
            width={colW}
            height={Math.max(0, yGround - ySubframeDraw)}
            fill={pal.chassisFill}
            stroke={pal.chassisStroke}
            strokeWidth="1"
          />
          <text
            x={leftColX + colW / 2}
            y={(yGround + ySubframeDraw) / 2 + 4}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="10.5"
          >
            {estimate.floorSheetMm > 0
              ? `底盘/副车架 ${estimate.subframeElevationMm}`
              : `货台下空间 ${estimate.platformHeightMm}`}
          </text>

          {/* 地板料厚（位于货台面下方，口径 A） */}
          {estimate.floorSheetMm > 0 && (
            <>
              <rect
                x={leftColX}
                y={yPlatformDraw}
                width={colW}
                height={Math.max(0, ySubframeDraw - yPlatformDraw)}
                fill={uFloorSheet ? pal.obstacleFill : lFloorSheet ? pal.doorSelectedFill : pal.floorTop}
                stroke={uFloorSheet ? pal.warnStroke : lFloorSheet ? pal.doorSelected : pal.panelEdge}
                strokeWidth={uFloorSheet || lFloorSheet ? '1.6' : '1'}
                strokeDasharray={uFloorSheet ? '5 3' : undefined}
              />
              <path
                d={`M${leftColX + colW} ${(yPlatformDraw + ySubframeDraw) / 2} L${leftColX + colW + 10} ${Math.min(yGround - 14, ySubframeDraw + 14)} H${leftColX + colW + 20}`}
                fill="none"
                stroke={uFloorSheet ? pal.warnStroke : lFloorSheet ? pal.doorSelected : pal.dimLine}
                strokeWidth="1"
              />
              <text
                x={leftColX + colW + 24}
                y={Math.min(yGround - 10, ySubframeDraw + 18)}
                fill={uFloorSheet ? pal.warnStroke : lFloorSheet ? pal.doorSelected : pal.textSecondary}
                fontSize="10"
                fontWeight={uFloorSheet || lFloorSheet ? '600' : undefined}
              >
                地板料厚 {estimate.floorSheetMm}{tagOf(uFloorSheet, lFloorSheet)}（货台下）
              </text>
            </>
          )}

          {/* 货厢内腔 */}
          <rect
            x={leftColX}
            y={yInnerCeiling}
            width={colW}
            height={Math.max(0, yInnerFloorDraw - yInnerCeiling)}
            fill={pal.panelInner}
            stroke={uInnerH ? pal.warnStroke : lInnerH ? pal.doorSelected : pal.panelEdge}
            strokeWidth={lInnerH ? '2' : '1.5'}
            strokeDasharray={uInnerH ? '5 3' : undefined}
          />
          <text
            x={leftColX + colW / 2}
            y={(yInnerCeiling + yInnerFloorDraw) / 2 - 4}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="13"
            fontWeight="600"
          >
            货厢内高
          </text>
          <text
            x={leftColX + colW / 2}
            y={(yInnerCeiling + yInnerFloorDraw) / 2 + 14}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="12"
          >
            {estimate.innerHeightMm}{tagOf(uInnerH, lInnerH)} mm
          </text>

          {/* 顶部横梁高 */}
          <rect
            x={leftColX}
            y={yRoofBeamTopDraw}
            width={colW}
            height={Math.max(0, yInnerCeiling - yRoofBeamTopDraw)}
            fill={uRoofBeam ? pal.obstacleFill : lRoofBeam ? pal.doorSelectedFill : pal.panelCut}
            stroke={uRoofBeam ? pal.warnStroke : lRoofBeam ? pal.doorSelected : pal.panelEdge}
            strokeWidth={uRoofBeam || lRoofBeam ? '1.6' : '1'}
            strokeDasharray={uRoofBeam ? '5 3' : undefined}
          />
          <text
            x={leftColX + colW / 2}
            y={(yInnerCeiling + yRoofBeamTopDraw) / 2 + 3.5}
            textAnchor="middle"
            fill={uRoofBeam ? pal.warnStroke : lRoofBeam ? pal.doorSelected : pal.textPrimary}
            fontSize="9.5"
            fontWeight={uRoofBeam || lRoofBeam ? '600' : undefined}
          >
            顶横梁 {estimate.roofBeamMm}{tagOf(uRoofBeam, lRoofBeam)}
          </text>

          {/* 瓦楞高 */}
          <rect
            x={leftColX}
            y={yVehicleTopDraw}
            width={colW}
            height={Math.max(0, yRoofBeamTopDraw - yVehicleTopDraw)}
            fill={uRoofCorr ? pal.obstacleFill : lRoofCorr ? pal.doorSelectedFill : pal.panelOuter}
            stroke={uRoofCorr ? pal.warnStroke : lRoofCorr ? pal.doorSelected : pal.panelEdge}
            strokeWidth={uRoofCorr || lRoofCorr ? '1.6' : '1'}
            strokeDasharray={uRoofCorr ? '5 3' : undefined}
          />
          <text
            x={leftColX + colW / 2}
            y={(yRoofBeamTopDraw + yVehicleTopDraw) / 2 + 3.5}
            textAnchor="middle"
            fill={uRoofCorr ? pal.warnStroke : lRoofCorr ? pal.doorSelected : pal.textPrimary}
            fontSize="9.5"
            fontWeight={uRoofCorr || lRoofCorr ? '600' : undefined}
          >
            瓦楞高 {estimate.roofCorrugationMm}{tagOf(uRoofCorr, lRoofCorr)}
          </text>

          {/* 左侧总高标尺 */}
          <line
            x1={76}
            y1={yGround}
            x2={76}
            y2={yVehicleTopDraw}
            stroke={vehicleOver ? pal.exceedStroke : pal.dimLine}
            strokeWidth="1.5"
          />
          <line x1={70} y1={yGround} x2={82} y2={yGround} stroke={vehicleOver ? pal.exceedStroke : pal.dimLine} strokeWidth="1.5" />
          <line x1={70} y1={yVehicleTopDraw} x2={82} y2={yVehicleTopDraw} stroke={vehicleOver ? pal.exceedStroke : pal.dimLine} strokeWidth="1.5" />
          <rect x={28} y={(yGround + yVehicleTopDraw) / 2 - 20} width={96} height={40} rx="4" fill={pal.dimLabelBg} stroke={vehicleOver ? pal.exceedStroke : pal.dimMuted} strokeWidth="1" />
          <text x={76} y={(yGround + yVehicleTopDraw) / 2 - 4} textAnchor="middle" fill={vehicleOver ? pal.exceedStroke : pal.textPrimary} fontSize="10">
            空载整车高
          </text>
          <text x={76} y={(yGround + yVehicleTopDraw) / 2 + 12} textAnchor="middle" fill={vehicleOver ? pal.exceedStroke : pal.textPrimary} fontSize="12" fontWeight="600">
            {vehicleAffected ? '~' : ''}{estimate.unloadedVehicleHeightMm}
          </text>

          {/* ---- 右列：门框 / 门洞截面 ---- */}
          {/* 底部支撑（下沉时到门沿底面，其余到货台面） */}
          <rect
            x={rightColX}
            y={isRecessedSill ? yDoorLipDraw : yInnerFloorDraw}
            width={colW}
            height={Math.max(0, yGround - (isRecessedSill ? yDoorLipDraw : yInnerFloorDraw))}
            fill={pal.chassisFill}
            stroke={pal.chassisStroke}
            strokeWidth="1"
            opacity="0.55"
          />
          <text
            x={rightColX + colW / 2}
            y={(yGround + (isRecessedSill ? yDoorLipDraw : yInnerFloorDraw)) / 2 + 4}
            textAnchor="middle"
            fill={pal.textSecondary}
            fontSize="10"
          >
            {isRecessedSill
              ? `门沿标高 ${estimate.sillElevationMm}`
              : isRaisedSill
                ? `内地板标高 ${estimate.platformHeightMm}`
                : `内地板/门沿齐平 ${estimate.platformHeightMm}`}
          </text>

          {/* 门沿下沉台阶（位于货台面下方，不扣门洞净高） */}
          {isRecessedSill && (
            <>
              <rect
                x={rightColX}
                y={yInnerFloorDraw}
                width={colW}
                height={Math.max(0, yDoorLipDraw - yInnerFloorDraw)}
                fill={uSill ? pal.obstacleFill : lSill ? pal.doorSelectedFill : pal.sill}
                fillOpacity={uSill || lSill ? '0.9' : '0.45'}
                stroke={uSill ? pal.warnStroke : lSill ? pal.doorSelected : pal.frame}
                strokeWidth={lSill ? '1.6' : '1.2'}
                strokeDasharray={lSill ? undefined : '4 2'}
              />
              <text
                x={rightColX + colW / 2}
                y={(yInnerFloorDraw + yDoorLipDraw) / 2 + 3.5}
                textAnchor="middle"
                fill={uSill ? pal.warnStroke : lSill ? pal.doorSelected : pal.textPrimary}
                fontSize="9.5"
                fontWeight="600"
              >
                门沿下沉 −{Math.abs(estimate.doorSillMm)}{tagOf(uSill, lSill)} mm
              </text>
              {/* 货台面 vs 下沉门沿 差值标尺（中间桥底部） */}
              <line
                x1={midBridgeX}
                y1={yInnerFloorDraw}
                x2={midBridgeX}
                y2={yDoorLipDraw}
                stroke={pal.measureHighlight}
                strokeWidth="2"
              />
              <line
                x1={midBridgeX - 6}
                y1={yInnerFloorDraw}
                x2={midBridgeX + 6}
                y2={yInnerFloorDraw}
                stroke={pal.measureHighlight}
                strokeWidth="2"
              />
              <line
                x1={midBridgeX - 6}
                y1={yDoorLipDraw}
                x2={midBridgeX + 6}
                y2={yDoorLipDraw}
                stroke={pal.measureHighlight}
                strokeWidth="2"
              />
              <line
                x1={midBridgeX}
                y1={yDoorLipDraw}
                x2={rightColX}
                y2={yDoorLipDraw}
                stroke={pal.measureHighlight}
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <rect
                x={midBridgeX - 88}
                y={Math.min(yGround - 48, yDoorLipDraw + 10)}
                width={176}
                height={38}
                rx="5"
                fill={pal.dimLabelBg}
                stroke={pal.measureHighlight}
                strokeWidth="1"
              />
              <text
                x={midBridgeX}
                y={Math.min(yGround - 32, yDoorLipDraw + 26)}
                textAnchor="middle"
                fill={pal.textPrimary}
                fontSize="10"
                fontWeight="600"
              >
                货台高出门沿 {Math.abs(estimate.doorSillMm)} mm
              </text>
              <text
                x={midBridgeX}
                y={Math.min(yGround - 18, yDoorLipDraw + 40)}
                textAnchor="middle"
                fill={pal.textSecondary}
                fontSize="9.5"
              >
                门沿下沉（不扣净高）
              </text>
            </>
          )}

          {/* 上凸门槛（位于货台面上方，扣减门洞净高） */}
          {isRaisedSill && (
            <rect
              x={rightColX}
              y={ySillTopDraw}
              width={colW}
              height={Math.max(0, yInnerFloorDraw - ySillTopDraw)}
              fill={pal.sill}
              stroke={pal.frame}
              strokeWidth="1"
            />
          )}

          {/* 门洞净高 */}
          <rect
            x={rightColX}
            y={yDoorClearTopDraw}
            width={colW}
            height={Math.max(0, ySillTopDraw - yDoorClearTopDraw)}
            fill={pal.doorLeaf}
            fillOpacity="0.22"
            stroke={doorUnder ? pal.exceedStroke : pal.doorLeafStroke}
            strokeWidth="1.5"
          />
          <text
            x={rightColX + colW / 2}
            y={(yDoorClearTopDraw + ySillTopDraw) / 2 - 4}
            textAnchor="middle"
            fill={doorUnder ? pal.exceedStroke : pal.textPrimary}
            fontSize="13"
            fontWeight="600"
          >
            门框净高
          </text>
          <text
            x={rightColX + colW / 2}
            y={(yDoorClearTopDraw + ySillTopDraw) / 2 + 14}
            textAnchor="middle"
            fill={doorUnder ? pal.exceedStroke : pal.textPrimary}
            fontSize="12"
          >
            {estimate.doorClearHeightMm} mm
          </text>

          {/* 门框上梁厚度 */}
          <rect
            x={rightColX}
            y={doorFrameTopDraw}
            width={colW}
            height={Math.max(0, yDoorClearTopDraw - doorFrameTopDraw)}
            fill={uHeader ? pal.obstacleFill : lHeader ? pal.doorSelectedFill : pal.frame}
            stroke={uHeader ? pal.warnStroke : lHeader ? pal.doorSelected : pal.panelEdge}
            strokeWidth={uHeader || lHeader ? '1.8' : '1.2'}
            strokeDasharray={uHeader ? '5 3' : undefined}
          />
          <text
            x={rightColX + colW / 2}
            y={(doorFrameTopDraw + yDoorClearTopDraw) / 2 + 4}
            textAnchor="middle"
            fill={uHeader ? pal.warnStroke : lHeader ? pal.doorSelected : pal.white}
            fontSize="10"
            fontWeight="600"
          >
            门框上梁 {estimate.doorFrameHeaderMm}{tagOf(uHeader, lHeader)}
          </text>

          {/* 门框顶部瓦楞（与左列示意对齐） */}
          {estimate.roofCorrugationMm > 0 && (
            <rect
              x={rightColX}
              y={yVehicleTopDraw}
              width={colW}
              height={Math.max(0, doorFrameTopDraw - yVehicleTopDraw)}
              fill={pal.panelOuter}
              fillOpacity="0.45"
              stroke={pal.panelEdge}
              strokeWidth="1"
              strokeDasharray="3 2"
            />
          )}

          {/* 右侧总门高标注 */}
          <line
            x1={rightColX + colW + 26}
            y1={ySillTopDraw}
            x2={rightColX + colW + 26}
            y2={yDoorClearTopDraw}
            stroke={doorUnder ? pal.exceedStroke : pal.dimLine}
            strokeWidth="1.5"
          />
          <text
            x={rightColX + colW + 34}
            y={(ySillTopDraw + yDoorClearTopDraw) / 2 + 4}
            fill={doorUnder ? pal.exceedStroke : pal.textSecondary}
            fontSize="10"
          >
            门洞净高 {estimate.doorClearHeightMm}
          </text>
          {isRaisedSill && (
            <text
              x={rightColX + colW + 34}
              y={ySillTopDraw + 4}
              fill={pal.textSecondary}
              fontSize="10"
            >
              门槛 +{estimate.effectiveSillDeductMm}（高出货台）
            </text>
          )}
          {isRecessedSill && (
            <text
              x={rightColX + colW + 34}
              y={(yInnerFloorDraw + yDoorLipDraw) / 2 + 4}
              fill={pal.measureHighlight}
              fontSize="10"
              fontWeight="600"
            >
              门沿 −{Math.abs(estimate.doorSillMm)}（差值）
            </text>
          )}

          {/* ---- 中间落差桥（核心研发对齐信息） ---- */}
          <line
            x1={midBridgeX}
            y1={yInnerCeiling}
            x2={midBridgeX}
            y2={yDoorClearTopDraw}
            stroke={pal.measureHighlight}
            strokeWidth="2"
          />
          <line x1={midBridgeX - 6} y1={yInnerCeiling} x2={midBridgeX + 6} y2={yInnerCeiling} stroke={pal.measureHighlight} strokeWidth="2" />
          <line x1={midBridgeX - 6} y1={yDoorClearTopDraw} x2={midBridgeX + 6} y2={yDoorClearTopDraw} stroke={pal.measureHighlight} strokeWidth="2" />
          <line
            x1={midBridgeX}
            y1={yDoorClearTopDraw}
            x2={rightColX}
            y2={yDoorClearTopDraw}
            stroke={pal.measureHighlight}
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          <rect
            x={midBridgeX - 86}
            y={Math.min(yDoorClearTopDraw + 14, yInnerFloorDraw - 70)}
            width={172}
            height={54}
            rx="6"
            fill={pal.dimLabelBg}
            stroke={pal.measureHighlight}
            strokeWidth="1.2"
          />
          <text
            x={midBridgeX}
            y={Math.min(yDoorClearTopDraw + 32, yInnerFloorDraw - 52)}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="11"
            fontWeight="600"
          >
            上梁下探 {estimate.doorHeaderDropIntoCavityMm} mm
          </text>
          <text
            x={midBridgeX}
            y={Math.min(yDoorClearTopDraw + 48, yInnerFloorDraw - 36)}
            textAnchor="middle"
            fill={pal.textSecondary}
            fontSize="10"
          >
            总落差 {estimate.doorVsInnerHeightDeltaMm} mm
          </text>
          <text
            x={midBridgeX}
            y={Math.min(yDoorClearTopDraw + 61, yInnerFloorDraw - 23)}
            textAnchor="middle"
            fill={pal.textSecondary}
            fontSize="9.5"
          >
            {dropFormula}
          </text>

          {/* 红线：空载整车高度上限 */}
          {maxVehicleCap !== null && (
            <g>
              <line
                x1={30}
                y1={mmToY(maxVehicleCap)}
                x2={width - 28}
                y2={mmToY(maxVehicleCap)}
                stroke={vehicleOver ? pal.exceedStroke : pal.okStroke}
                strokeWidth="1.5"
                strokeDasharray="6 4"
              />
              <text
                x={width - 30}
                y={mmToY(maxVehicleCap) - 5}
                textAnchor="end"
                fill={vehicleOver ? pal.exceedStroke : pal.okStroke}
                fontSize="10"
                fontWeight="600"
              >
                整车限高 {maxVehicleCap} mm
                {vehicleOver
                  ? `（超 ${estimate.unloadedVehicleHeightMm - maxVehicleCap}）`
                  : `（余 ${maxVehicleCap - estimate.unloadedVehicleHeightMm}）`}
              </text>
            </g>
          )}

          {/* 红线：门框净高下限 */}
          {minDoorCap !== null && (
            <g>
              <line
                x1={rightColX - 18}
                y1={mmToY(estimate.innerFloorElevationMm + estimate.effectiveSillDeductMm + minDoorCap)}
                x2={width - 28}
                y2={mmToY(estimate.innerFloorElevationMm + estimate.effectiveSillDeductMm + minDoorCap)}
                stroke={doorUnder ? pal.exceedStroke : pal.warnStroke}
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x={width - 30}
                y={mmToY(estimate.innerFloorElevationMm + estimate.effectiveSillDeductMm + minDoorCap) + 12}
                textAnchor="end"
                fill={doorUnder ? pal.exceedStroke : pal.textSecondary}
                fontSize="9.5"
              >
                门框下限 {minDoorCap} mm
              </text>
            </g>
          )}

          {/* 底部恒等式 */}
          <text x={width / 2} y={height - 14} textAnchor="middle" fill={pal.textSecondary} fontSize="10.5">
            {estimate.overlapMode === 'cover_roof_beam'
              ? `对齐恒等式：内高 ${estimate.innerHeightMm} + 顶横梁 ${estimate.roofBeamMm} = ${estimate.doorIdentityLeftMm}  |  门框净高 ${estimate.doorClearHeightMm} + 上梁 ${estimate.doorFrameHeaderMm}${isRaisedSill ? ` + 门槛 ${estimate.effectiveSillDeductMm}` : ''} = ${estimate.doorIdentityRightMm}${isRecessedSill ? `（门沿下沉 ${Math.abs(estimate.doorSillMm)} mm，不扣净高）` : ''}`
              : `对齐恒等式：内高 ${estimate.innerHeightMm} = 门框净高 ${estimate.doorClearHeightMm} + 上梁 ${estimate.doorFrameHeaderMm}${isRaisedSill ? ` + 门槛 ${estimate.effectiveSillDeductMm}` : ''} = ${estimate.doorIdentityRightMm}${isRecessedSill ? `（门沿下沉 ${Math.abs(estimate.doorSillMm)} mm，不扣净高）` : ''}`}
          </text>
        </svg>
      </div>
    </div>
  );
}
