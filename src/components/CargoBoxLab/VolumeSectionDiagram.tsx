// 双列对齐结构剖面图：直观拆解「货箱内部截面」vs「门框/门洞截面」的每一段高度、标高与落差

import { useRef } from 'react';
import { Button, Space, message } from 'antd';
import { DownloadOutlined, FileImageOutlined } from '@ant-design/icons';
import { getCargoPalette } from '../../design-tokens';
import { useThemeStore } from '../../store/themeStore';
import { rasterizeSvgToPng, type VolumeEstimateResult } from '../../utils/cargoBox';

interface VolumeSectionDiagramProps {
  estimate: VolumeEstimateResult;
  schemeName: string;
}

export function VolumeSectionDiagram({ estimate, schemeName }: VolumeSectionDiagramProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const width = 760;
  const height = 430;
  const padTop = 58;
  const padBottom = 46;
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

  // 为了让 2mm 地板料厚、20mm 顶横梁、30mm 瓦楞、70mm 门框上梁在图上都看得清，
  // 真实比例为主，极薄层在视觉绘制时保留最小像素高度，文字始终标真实 mm 数值。
  const mmToY = (mm: number) => groundY - (Math.max(0, mm) / topScaleMm) * plotH;

  const leftColX = 112;
  const colW = 148;
  const rightColX = 472;

  const yGround = mmToY(0);
  const yPlatform = mmToY(estimate.platformHeightMm);
  const yInnerFloorReal = mmToY(estimate.innerFloorElevationMm);
  const yInnerFloorDraw = Math.min(yInnerFloorReal, yPlatform - (estimate.floorSheetMm > 0 ? 4 : 0));
  const yInnerCeiling = mmToY(estimate.innerCeilingElevationMm);
  const yRoofBeamTopDraw = Math.min(
    mmToY(estimate.roofBeamTopElevationMm),
    yInnerCeiling - (estimate.roofBeamMm > 0 ? 11 : 0),
  );
  const yVehicleTopDraw = Math.min(
    mmToY(estimate.unloadedVehicleHeightMm),
    yRoofBeamTopDraw - (estimate.roofCorrugationMm > 0 ? 13 : 0),
  );

  // 右列（门框/门洞截面）与左列严格对齐地面/内地板/顶横梁顶面（或箱内顶面）
  const ySillTopDraw =
    estimate.doorSillMm > 0
      ? Math.min(mmToY(estimate.innerFloorElevationMm + estimate.doorSillMm), yInnerFloorDraw - 8)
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
      ? estimate.doorSillMm > 0
        ? `上梁 ${estimate.doorFrameHeaderMm} − 顶横梁 ${estimate.roofBeamMm} + 门槛 ${estimate.doorSillMm}`
        : `上梁 ${estimate.doorFrameHeaderMm} − 顶横梁 ${estimate.roofBeamMm}`
      : estimate.doorSillMm > 0
        ? `上梁 ${estimate.doorFrameHeaderMm} + 门槛 ${estimate.doorSillMm}`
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
          {/* 标题与列头 */}
          <text x={leftColX + colW / 2} y={24} textAnchor="middle" fill={pal.textPrimary} fontSize="13" fontWeight="600">
            货箱内部截面
          </text>
          <text x={leftColX + colW / 2} y={40} textAnchor="middle" fill={pal.textSecondary} fontSize="10">
            内高 {estimate.innerHeightMm} · 空载车高 {estimate.unloadedVehicleHeightMm} mm
          </text>

          <text x={rightColX + colW / 2} y={24} textAnchor="middle" fill={pal.textPrimary} fontSize="13" fontWeight="600">
            门框 / 门洞截面
          </text>
          <text x={rightColX + colW / 2} y={40} textAnchor="middle" fill={pal.textSecondary} fontSize="10">
            净高 {estimate.doorClearHeightMm}
            {estimate.linkedDoorCode ? `（${estimate.linkedDoorCode}）` : ''} mm
          </text>

          {/* 水平参考基准线 */}
          <line x1={30} y1={yGround} x2={width - 28} y2={yGround} stroke={pal.ground} strokeWidth="2" />
          <text x={32} y={yGround + 16} fill={pal.textSecondary} fontSize="10">
            地面 0 mm
          </text>

          {/* 内地板面虚线基准 */}
          <line
            x1={leftColX}
            y1={yInnerFloorDraw}
            x2={rightColX + colW}
            y2={yInnerFloorDraw}
            stroke={pal.dimMuted}
            strokeWidth="1"
            strokeDasharray="4 4"
          />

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
          {/* 货台（空载底盘承载面） */}
          <rect
            x={leftColX}
            y={yPlatform}
            width={colW}
            height={Math.max(0, yGround - yPlatform)}
            fill={pal.chassisFill}
            stroke={pal.chassisStroke}
            strokeWidth="1"
          />
          <text
            x={leftColX + colW / 2}
            y={(yGround + yPlatform) / 2 + 4}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="11"
          >
            货台 {estimate.platformHeightMm}
          </text>

          {/* 地板料厚 */}
          <rect
            x={leftColX}
            y={yInnerFloorDraw}
            width={colW}
            height={Math.max(0, yPlatform - yInnerFloorDraw)}
            fill={pal.floorTop}
            stroke={pal.panelEdge}
            strokeWidth="1"
          />
          <line
            x1={leftColX + colW}
            y1={(yPlatform + yInnerFloorDraw) / 2}
            x2={leftColX + colW + 22}
            y2={(yPlatform + yInnerFloorDraw) / 2}
            stroke={pal.dimLine}
            strokeWidth="1"
          />
          <text x={leftColX + colW + 25} y={(yPlatform + yInnerFloorDraw) / 2 + 4} fill={pal.textSecondary} fontSize="10">
            地板料厚 {estimate.floorSheetMm}
          </text>

          {/* 货厢内腔 */}
          <rect
            x={leftColX}
            y={yInnerCeiling}
            width={colW}
            height={Math.max(0, yInnerFloorDraw - yInnerCeiling)}
            fill={pal.panelInner}
            stroke={pal.panelEdge}
            strokeWidth="1.5"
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
            {estimate.innerHeightMm} mm
          </text>

          {/* 顶部横梁高 */}
          <rect
            x={leftColX}
            y={yRoofBeamTopDraw}
            width={colW}
            height={Math.max(0, yInnerCeiling - yRoofBeamTopDraw)}
            fill={pal.panelCut}
            stroke={pal.panelEdge}
            strokeWidth="1"
          />
          <text
            x={leftColX + colW / 2}
            y={(yInnerCeiling + yRoofBeamTopDraw) / 2 + 3.5}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="9.5"
          >
            顶横梁 {estimate.roofBeamMm}
          </text>

          {/* 瓦楞高 */}
          <rect
            x={leftColX}
            y={yVehicleTopDraw}
            width={colW}
            height={Math.max(0, yRoofBeamTopDraw - yVehicleTopDraw)}
            fill={pal.panelOuter}
            stroke={pal.panelEdge}
            strokeWidth="1"
          />
          <text
            x={leftColX + colW / 2}
            y={(yRoofBeamTopDraw + yVehicleTopDraw) / 2 + 3.5}
            textAnchor="middle"
            fill={pal.textPrimary}
            fontSize="9.5"
          >
            瓦楞高 {estimate.roofCorrugationMm}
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
            {estimate.unloadedVehicleHeightMm}
          </text>

          {/* ---- 右列：门框 / 门洞截面 ---- */}
          {/* 底部支撑（同货台+地板） */}
          <rect
            x={rightColX}
            y={yInnerFloorDraw}
            width={colW}
            height={Math.max(0, yGround - yInnerFloorDraw)}
            fill={pal.chassisFill}
            stroke={pal.chassisStroke}
            strokeWidth="1"
            opacity="0.55"
          />
          <text
            x={rightColX + colW / 2}
            y={(yGround + yInnerFloorDraw) / 2 + 4}
            textAnchor="middle"
            fill={pal.textSecondary}
            fontSize="10"
          >
            内地板标高 {estimate.innerFloorElevationMm}
          </text>

          {/* 下门槛 */}
          {estimate.doorSillMm > 0 && (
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
            fill={pal.frame}
            stroke={pal.panelEdge}
            strokeWidth="1.2"
          />
          <text
            x={rightColX + colW / 2}
            y={(doorFrameTopDraw + yDoorClearTopDraw) / 2 + 4}
            textAnchor="middle"
            fill={pal.white}
            fontSize="10"
            fontWeight="600"
          >
            门框上梁 {estimate.doorFrameHeaderMm}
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
          {estimate.doorSillMm > 0 && (
            <text
              x={rightColX + colW + 34}
              y={ySillTopDraw + 4}
              fill={pal.textSecondary}
              fontSize="10"
            >
              门槛 +{estimate.doorSillMm}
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
                y1={mmToY(estimate.innerFloorElevationMm + estimate.doorSillMm + minDoorCap)}
                x2={width - 28}
                y2={mmToY(estimate.innerFloorElevationMm + estimate.doorSillMm + minDoorCap)}
                stroke={doorUnder ? pal.exceedStroke : pal.warnStroke}
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x={width - 30}
                y={mmToY(estimate.innerFloorElevationMm + estimate.doorSillMm + minDoorCap) + 12}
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
              ? `对齐恒等式：内高 ${estimate.innerHeightMm} + 顶横梁 ${estimate.roofBeamMm} = ${estimate.doorIdentityLeftMm}  |  门框净高 ${estimate.doorClearHeightMm} + 上梁 ${estimate.doorFrameHeaderMm}${estimate.doorSillMm > 0 ? ` + 门槛 ${estimate.doorSillMm}` : ''} = ${estimate.doorIdentityRightMm}`
              : `对齐恒等式：内高 ${estimate.innerHeightMm} = 门框净高 ${estimate.doorClearHeightMm} + 上梁 ${estimate.doorFrameHeaderMm}${estimate.doorSillMm > 0 ? ` + 门槛 ${estimate.doorSillMm}` : ''} = ${estimate.doorIdentityRightMm}`}
          </text>
        </svg>
      </div>
    </div>
  );
}
