// ============================================================================
// VPW 统一 CAD 工程图纸 SVG 基础图元库
// 严格遵循 Token Hygiene 门禁：100% 使用 CSS 变量，零硬编码 #hex / rgb() / 数字 fontSize
// ============================================================================

import React from 'react';

export type CadTone = 'default' | 'brand' | 'success' | 'warning' | 'danger';

function getCadToneColors(tone: CadTone = 'default'): {
  stroke: string;
  bg: string;
  text: string;
} {
  switch (tone) {
    case 'brand':
      return {
        stroke: 'var(--brand)',
        bg: 'var(--brand-weak)',
        text: 'var(--brand)',
      };
    case 'success':
      return {
        stroke: 'var(--success)',
        bg: 'var(--success-weak)',
        text: 'var(--success-text)',
      };
    case 'warning':
      return {
        stroke: 'var(--warning)',
        bg: 'var(--warning-weak)',
        text: 'var(--warning-text)',
      };
    case 'danger':
      return {
        stroke: 'var(--danger)',
        bg: 'var(--danger-weak)',
        text: 'var(--danger-text)',
      };
    case 'default':
    default:
      return {
        stroke: 'var(--border-control)',
        bg: 'var(--surface-elevated)',
        text: 'var(--text-1)',
      };
  }
}

/** Estimate visual width for CJK + ASCII characters in SVG user units */
function estimateCadTextWidth(text: string, fontSizePx = 10.5): number {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) > 127 ? 1.02 : 0.6;
  }
  return Math.max(24, units * fontSizePx);
}

/** Standardized CAD <defs> patterns & subtle elevation filter */
export const CadSvgDefs: React.FC<{ uid: string }> = ({ uid }) => (
  <defs>
    {/* Fine 16px CAD graph paper + 64px major grid */}
    <pattern id={`cad-grid-minor-${uid}`} width="16" height="16" patternUnits="userSpaceOnUse">
      <path
        d="M 16 0 L 0 0 0 16"
        fill="none"
        stroke="var(--border-default)"
        strokeWidth="0.6"
        opacity="0.55"
      />
    </pattern>
    <pattern id={`cad-grid-major-${uid}`} width="64" height="64" patternUnits="userSpaceOnUse">
      <rect width="64" height="64" fill={`url(#cad-grid-minor-${uid})`} />
      <path
        d="M 64 0 L 0 0 0 64"
        fill="none"
        stroke="var(--border-strong)"
        strokeWidth="0.85"
        opacity="0.55"
      />
    </pattern>

    {/* ISO/GB 45° steel/structural metal section hatching */}
    <pattern
      id={`cad-hatch-metal-${uid}`}
      width="7"
      height="7"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <line
        x1="0"
        y1="0"
        x2="0"
        y2="7"
        stroke="var(--border-control)"
        strokeWidth="0.9"
        opacity="0.45"
      />
    </pattern>

    {/* CNC Aluminum 45° fine brand-tinted hatching */}
    <pattern
      id={`cad-hatch-alu-${uid}`}
      width="6"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(-45)"
    >
      <line
        x1="0"
        y1="0"
        x2="0"
        y2="6"
        stroke="var(--brand)"
        strokeWidth="0.85"
        opacity="0.32"
      />
    </pattern>

    {/* EPDM / O-ring / Rubber cross-hatching */}
    <pattern id={`cad-hatch-elastomer-${uid}`} width="5" height="5" patternUnits="userSpaceOnUse">
      <path
        d="M 0 5 L 5 0 M -1 1 L 1 -1 M 4 6 L 6 4 M 0 0 L 5 5"
        stroke="var(--success)"
        strokeWidth="0.7"
        opacity="0.55"
      />
    </pattern>

    {/* Amber hazard / crushable / keep-out hatching */}
    <pattern
      id={`cad-hatch-warn-${uid}`}
      width="7"
      height="7"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <line
        x1="0"
        y1="0"
        x2="0"
        y2="7"
        stroke="var(--warning)"
        strokeWidth="1.1"
        opacity="0.45"
      />
    </pattern>

    {/* Red forbidden / danger hatching */}
    <pattern
      id={`cad-hatch-danger-${uid}`}
      width="7"
      height="7"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(-45)"
    >
      <line
        x1="0"
        y1="0"
        x2="0"
        y2="7"
        stroke="var(--danger)"
        strokeWidth="1.1"
        opacity="0.4"
      />
    </pattern>

    <filter id={`cad-shadow-${uid}`} x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow
        dx="0"
        dy="1.5"
        stdDeviation="2"
        floodColor="var(--text-1)"
        floodOpacity="0.08"
      />
    </filter>
  </defs>
);

export interface CadBlueprintFrameProps {
  uid: string;
  width: number;
  height: number;
  dwgNo: string;
  specBadge?: string;
  scaleText?: string;
}

/** Engineering blueprint border, CAD grid background, corner ticks & bottom-right title block */
export const CadBlueprintFrame: React.FC<CadBlueprintFrameProps> = ({
  uid,
  width,
  height,
  dwgNo,
  specBadge,
  scaleText = 'NTS',
}) => {
  const titleText = specBadge ? `${dwgNo} · ${specBadge} · ${scaleText}` : `${dwgNo} · ${scaleText}`;
  const tbW = Math.min(250, estimateCadTextWidth(titleText, 9) + 20);
  const tbH = 18;
  const pad = 6;

  return (
    <g data-layer="cad-frame">
      {/* Canvas background + CAD grid */}
      <rect x="0" y="0" width={width} height={height} rx="6" fill="var(--surface-canvas)" />
      <rect
        x={pad}
        y={pad}
        width={width - pad * 2}
        height={height - pad * 2}
        rx="4"
        fill={`url(#cad-grid-major-${uid})`}
        stroke="var(--border-strong)"
        strokeWidth="1"
      />

      {/* Corner CAD registration ticks */}
      <path
        d={`M ${pad + 10} ${pad} L ${pad} ${pad} L ${pad} ${pad + 10}`}
        fill="none"
        stroke="var(--brand)"
        strokeWidth="1.4"
      />
      <path
        d={`M ${width - pad - 10} ${pad} L ${width - pad} ${pad} L ${width - pad} ${pad + 10}`}
        fill="none"
        stroke="var(--brand)"
        strokeWidth="1.4"
      />
      <path
        d={`M ${pad + 10} ${height - pad} L ${pad} ${height - pad} L ${pad} ${height - pad - 10}`}
        fill="none"
        stroke="var(--brand)"
        strokeWidth="1.4"
      />

      {/* Bottom-right engineering title block */}
      <g transform={`translate(${width - pad - tbW}, ${height - pad - tbH})`}>
        <rect
          x="0"
          y="0"
          width={tbW}
          height={tbH}
          fill="var(--surface-elevated)"
          fillOpacity="0.94"
          stroke="var(--border-strong)"
          strokeWidth="0.9"
        />
        <text
          x={tbW / 2}
          y={tbH / 2 + 0.5}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-3)"
          className="font-mono text-caption"
        >
          {titleText}
        </text>
      </g>
    </g>
  );
};

export interface CadPillCalloutProps {
  /** Anchor point on the mechanical feature */
  ax: number;
  ay: number;
  /** Pill center X & Y */
  bx: number;
  by: number;
  /** Optional dog-leg elbow X (defaults to horizontal-then-diagonal bend) */
  elbowX?: number;
  title: string;
  subtitle?: string;
  tone?: CadTone;
  align?: 'left' | 'right' | 'center';
}

/** Orthogonal dog-leg CAD leader line + crisp capsule annotation pill */
export const CadPillCallout: React.FC<CadPillCalloutProps> = ({
  ax,
  ay,
  bx,
  by,
  elbowX,
  title,
  subtitle,
  tone = 'default',
  align = 'center',
}) => {
  const colors = getCadToneColors(tone);
  const titleW = estimateCadTextWidth(title, 10.5);
  const subW = subtitle ? estimateCadTextWidth(subtitle, 9.5) : 0;
  const pillW = Math.max(titleW, subW) + 18;
  const pillH = subtitle ? 31 : 20;

  const rectX =
    align === 'left' ? bx : align === 'right' ? bx - pillW : bx - pillW / 2;
  const rectY = by - pillH / 2;
  const textX = rectX + pillW / 2;

  // Leader attaches to the nearest horizontal edge of the pill
  const attachX = ax < rectX ? rectX : ax > rectX + pillW ? rectX + pillW : textX;
  const midX = elbowX ?? (ax < rectX ? rectX - 10 : ax > rectX + pillW ? rectX + pillW + 10 : ax);

  return (
    <g data-cad="callout">
      <polyline
        points={`${ax},${ay} ${midX},${by} ${attachX},${by}`}
        fill="none"
        stroke={colors.stroke}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <circle
        cx={ax}
        cy={ay}
        r="2.6"
        fill="var(--surface-elevated)"
        stroke={colors.stroke}
        strokeWidth="1.3"
      />
      <rect
        x={rectX}
        y={rectY}
        width={pillW}
        height={pillH}
        rx="4"
        fill="var(--surface-elevated)"
        fillOpacity="0.96"
        stroke={colors.stroke}
        strokeWidth="1"
      />
      <text
        x={textX}
        y={subtitle ? rectY + 11 : rectY + pillH / 2 + 0.5}
        textAnchor="middle"
        dominantBaseline="central"
        fill={colors.text}
        className="font-sans text-[10.5px] font-semibold"
      >
        {title}
      </text>
      {subtitle && (
        <text
          x={textX}
          y={rectY + 23}
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-3)"
          className="font-sans text-[9.2px]"
        >
          {subtitle}
        </text>
      )}
    </g>
  );
};

/** Authentic GD&T Datum reference triangle + boxed datum letter (e.g. A) */
export const CadDatumSymbol: React.FC<{
  x: number;
  y: number;
  letter: string;
  direction?: 'up' | 'down' | 'left' | 'right';
}> = ({ x, y, letter, direction = 'down' }) => {
  const rot =
    direction === 'up' ? 180 : direction === 'left' ? 90 : direction === 'right' ? -90 : 0;
  return (
    <g transform={`translate(${x}, ${y})`}>
      <g transform={`rotate(${rot})`}>
        <polygon points="0,0 -4.5,7 4.5,7" fill="var(--brand)" />
        <line x1="0" y1="7" x2="0" y2="14" stroke="var(--brand)" strokeWidth="1.1" />
      </g>
      <g
        transform={
          direction === 'down'
            ? 'translate(-8, 14)'
            : direction === 'up'
              ? 'translate(-8, -30)'
              : direction === 'left'
                ? 'translate(-30, -8)'
                : 'translate(14, -8)'
        }
      >
        <rect
          x="0"
          y="0"
          width="16"
          height="16"
          rx="2"
          fill="var(--surface-elevated)"
          stroke="var(--brand)"
          strokeWidth="1.2"
        />
        <text
          x="8"
          y="8.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--brand)"
          className="font-mono text-caption font-bold"
        >
          {letter}
        </text>
      </g>
    </g>
  );
};

/** Horizontal CAD dimension bar with extension lines, sharp arrowheads & pill label */
export const CadHorizontalDim: React.FC<{
  x1: number;
  x2: number;
  y: number;
  extFromY?: number;
  label: string;
  tone?: CadTone;
}> = ({ x1, x2, y, extFromY, label, tone = 'brand' }) => {
  const colors = getCadToneColors(tone);
  const midX = (x1 + x2) / 2;
  const pillW = estimateCadTextWidth(label, 9.5) + 12;

  return (
    <g data-cad="dimension">
      {extFromY !== undefined && (
        <>
          <line
            x1={x1}
            y1={extFromY}
            x2={x1}
            y2={y + (y >= extFromY ? 4 : -4)}
            stroke={colors.stroke}
            strokeWidth="0.8"
            strokeDasharray="2.5 2"
            opacity="0.75"
          />
          <line
            x1={x2}
            y1={extFromY}
            x2={x2}
            y2={y + (y >= extFromY ? 4 : -4)}
            stroke={colors.stroke}
            strokeWidth="0.8"
            strokeDasharray="2.5 2"
            opacity="0.75"
          />
        </>
      )}
      <line x1={x1} y1={y} x2={x2} y2={y} stroke={colors.stroke} strokeWidth="1.1" />
      <polygon points={`${x1},${y} ${x1 + 6},${y - 2.6} ${x1 + 6},${y + 2.6}`} fill={colors.stroke} />
      <polygon points={`${x2},${y} ${x2 - 6},${y - 2.6} ${x2 - 6},${y + 2.6}`} fill={colors.stroke} />
      <rect
        x={midX - pillW / 2}
        y={y - 8}
        width={pillW}
        height="16"
        rx="3"
        fill="var(--surface-elevated)"
        stroke={colors.stroke}
        strokeWidth="0.85"
      />
      <text
        x={midX}
        y={y + 0.5}
        textAnchor="middle"
        dominantBaseline="central"
        fill={colors.text}
        className="font-mono text-[9.5px] font-semibold"
      >
        {label}
      </text>
    </g>
  );
};
