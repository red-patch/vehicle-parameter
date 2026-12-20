// ============================================================================
// VPW 出版级工业 CAD 图纸公共壳层（单色墨线 Ink & Graphite + 单一焦点信号色）
// 100% CSS 变量驱动，零硬编码色值，仅导出 React 组件以符合 React Refresh 规范
// ============================================================================

import React from 'react';

export interface BlueprintLegendItem {
  pattern: 'steel' | 'alu' | 'plastic' | 'epdm' | 'copper' | 'warn';
  label: string;
}

interface BlueprintShellProps {
  uid: string;
  ariaLabel: string;
  sectionCode: string;
  dwgTitle: string;
  specText: string;
  legendItems: readonly BlueprintLegendItem[];
  extraDefs?: React.ReactNode;
  children: React.ReactNode;
}

const W = 720;
const H = 310;

export const BlueprintShell: React.FC<BlueprintShellProps> = ({
  uid,
  ariaLabel,
  sectionCode,
  dwgTitle,
  specText,
  legendItems,
  extraDefs,
  children,
}) => {
  const patternUrl = (p: BlueprintLegendItem['pattern']) => `url(#bp-${p}-${uid})`;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        {/* 极细工程点阵背景 */}
        <pattern id={`bp-dot-${uid}`} width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="7" r="0.55" fill="var(--border-control)" opacity="0.45" />
        </pattern>

        {/* 结构钢 / 车身骨架 45° 精密剖面线 */}
        <pattern
          id={`bp-steel-${uid}`}
          width="5.5"
          height="5.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="5.5" stroke="var(--text-2)" strokeWidth="0.7" opacity="0.48" />
        </pattern>

        {/* 铝合金 / 压铸铝反斜 45° 细密剖面线 */}
        <pattern
          id={`bp-alu-${uid}`}
          width="4.5"
          height="4.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="4.5" stroke="var(--text-2)" strokeWidth="0.6" opacity="0.32" />
        </pattern>

        {/* 聚焦高亮时的信号色铝/金属剖面线 */}
        <pattern
          id={`bp-alu-hi-${uid}`}
          width="4.5"
          height="4.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="4.5" stroke="var(--brand)" strokeWidth="0.75" opacity="0.45" />
        </pattern>

        {/* 工程塑料（ASA / PC / PA66）微点虚斜纹 */}
        <pattern
          id={`bp-plastic-${uid}`}
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="6"
            stroke="var(--text-3)"
            strokeWidth="0.55"
            strokeDasharray="2 2"
            opacity="0.55"
          />
        </pattern>

        {/* EPDM / 硅橡胶交叉网纹 */}
        <pattern id={`bp-epdm-${uid}`} width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 4 L4 0 M0 0 L4 4" stroke="var(--text-1)" strokeWidth="0.55" opacity="0.55" />
        </pattern>

        {/* 铜 / 导电端子双密斜线 */}
        <pattern
          id={`bp-copper-${uid}`}
          width="5"
          height="5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(30)"
        >
          <line x1="0" y1="0" x2="0" y2="5" stroke="var(--text-1)" strokeWidth="0.6" opacity="0.42" />
          <line x1="2.2" y1="0" x2="2.2" y2="5" stroke="var(--text-1)" strokeWidth="0.45" opacity="0.28" />
        </pattern>

        {/* 溃缩区 / 警示斜纹 */}
        <pattern
          id={`bp-warn-${uid}`}
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="6" stroke="var(--text-2)" strokeWidth="1.2" opacity="0.35" />
        </pattern>

        {extraDefs}
      </defs>

      {/* 图纸底板与瑞士极简工程边框 */}
      <rect x="0" y="0" width={W} height={H} rx="6" fill="var(--surface-canvas)" />
      <rect
        x="8"
        y="8"
        width={W - 16}
        height={H - 16}
        rx="2"
        fill={`url(#bp-dot-${uid})`}
        stroke="var(--border-strong)"
        strokeWidth="0.9"
      />

      {/* 顶部图号信息栏 */}
      <g opacity="0.88">
        <line x1="8" y1="26" x2={W - 8} y2="26" stroke="var(--border-default)" strokeWidth="0.7" />
        <text x="18" y="19.5" fill="var(--text-1)" className="font-mono text-[9.5px] font-semibold tracking-wider">
          {sectionCode}
        </text>
        <text x="112" y="19.5" fill="var(--text-3)" className="font-mono text-caption">
          {dwgTitle}
        </text>
        <text x={W - 18} y="19.5" textAnchor="end" fill="var(--text-3)" className="font-mono text-caption">
          {specText}
        </text>
      </g>

      {/* 主体工程图内容 */}
      {children}

      {/* 底部极简材料剖面图例与 ISO 投影符号栏 */}
      <g>
        <line x1="8" y1="280" x2={W - 8} y2="280" stroke="var(--border-default)" strokeWidth="0.7" />
        <g transform="translate(18, 286)">
          {legendItems.map((item, idx) => {
            const xOff = idx * 108;
            return (
              <g key={item.label} transform={`translate(${xOff}, 0)`}>
                <rect
                  x="0"
                  y="1"
                  width="12"
                  height="8"
                  fill={patternUrl(item.pattern)}
                  stroke="var(--text-2)"
                  strokeWidth="0.7"
                />
                <text x="16" y="8" fill="var(--text-3)" className="font-sans text-[8.6px]">
                  {item.label}
                </text>
              </g>
            );
          })}
        </g>

        <text x={W - 62} y="294" textAnchor="end" fill="var(--text-3)" className="font-mono text-[8.5px]">
          悬停 01–03 联动高亮结构
        </text>
        <g transform={`translate(${W - 50}, 286)`} stroke="var(--text-3)" fill="none" strokeWidth="0.75">
          <polygon points="0,2.5 14,0.5 14,9.5 0,7.5" />
          <circle cx="24" cy="5" r="4.2" />
          <circle cx="24" cy="5" r="1.8" />
        </g>
      </g>
    </svg>
  );
};

interface BlueprintCalloutProps {
  /** 01 / 02 / 03 */
  index: number;
  /** 箭头锚点坐标 */
  ax: number;
  ay: number;
  /** 折线拐点坐标 */
  kx: number;
  ky: number;
  /** 水平基准线终点 X */
  endX: number;
  /** 文字块左上角 X */
  textX: number;
  title: string;
  subtitle: string;
  focused: boolean;
  dimmed: boolean;
  onEnter: () => void;
  onLeave: () => void;
}

export const BlueprintCallout: React.FC<BlueprintCalloutProps> = ({
  index,
  ax,
  ay,
  kx,
  ky,
  endX,
  textX,
  title,
  subtitle,
  focused,
  dimmed,
  onEnter,
  onLeave,
}) => {
  const badgeText = `0${index + 1}`;
  return (
    <g
      className="cursor-pointer"
      style={{ transition: 'opacity 180ms ease' }}
      opacity={dimmed ? 0.32 : 1}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <polyline
        points={`${ax},${ay} ${kx},${ky} ${endX},${ky}`}
        fill="none"
        stroke={focused ? 'var(--brand)' : 'var(--text-2)'}
        strokeWidth={focused ? '1.3' : '0.9'}
      />
      <circle cx={ax} cy={ay} r="2.4" fill={focused ? 'var(--brand)' : 'var(--text-1)'} />
      <rect
        x={textX}
        y={ky - 20}
        width="18"
        height="14"
        rx="2"
        fill={focused ? 'var(--brand)' : 'var(--text-1)'}
      />
      <text
        x={textX + 9}
        y={ky - 12.5}
        textAnchor="middle"
        dominantBaseline="central"
        fill="var(--text-on-brand)"
        className="font-mono text-[8.8px] font-bold"
      >
        {badgeText}
      </text>
      <text
        x={textX + 24}
        y={ky - 9}
        fill={focused ? 'var(--brand)' : 'var(--text-1)'}
        className="font-sans text-[10.2px] font-semibold"
      >
        {title}
      </text>
      <text x={textX} y={ky + 12.5} fill="var(--text-3)" className="font-mono text-[8.8px]">
        {subtitle}
      </text>
    </g>
  );
};
