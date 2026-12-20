// ============================================================================
// VPW 出版级工业 CAD 剖面图：SECTION B-B 77GHz 补盲雷达与防碰护框水平剖面
// 焦点映射：0 = 77GHz 透波罩与 FOV 净空 | 1 = 外侧低刚度防碰溃缩护框 | 2 = 高强支架与长圆调节齿纹
// ============================================================================

import React, { useId } from 'react';
import { BlueprintCallout, BlueprintShell, type BlueprintLegendItem } from './BlueprintShell';

export interface BlueprintInteractiveProps {
  activeFocus?: number | null;
  onHoverFocus?: (index: number | null) => void;
}

const LEGEND: readonly BlueprintLegendItem[] = [
  { pattern: 'steel', label: '车身侧梁骨架' },
  { pattern: 'alu', label: '6061/5052 支架' },
  { pattern: 'plastic', label: 'ASA/PC 透波罩' },
  { pattern: 'warn', label: '溃缩防碰护框' },
];

const BlindSpotBracketBlueprint: React.FC<BlueprintInteractiveProps> = ({
  activeFocus = null,
  onHoverFocus,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const hasFocus = activeFocus !== null;
  const focusOpacity = (idx: number) => (!hasFocus || activeFocus === idx ? 1 : 0.32);
  const isFocused = (idx: number) => activeFocus === idx;

  return (
    <BlueprintShell
      uid={uid}
      ariaLabel="77GHz 补盲雷达与防碰护框 SECTION B-B 出版级工程剖面图"
      sectionCode="SECTION B-B"
      dwgTitle="DWG. VPW-L4-02 · 77GHz 补盲雷达罩与防碰支架水平剖面"
      specText="SCALE 1:2 · 77GHz · IP67"
      legendItems={LEGEND}
      extraDefs={
        <linearGradient id={`rf-beam-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.24" />
          <stop offset="65%" stopColor="var(--brand)" stopOpacity="0.06" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </linearGradient>
      }
    >
      {/* 雷达光轴水平中心线 */}
      <g opacity="0.55">
        <line
          x1="34"
          y1="156"
          x2="686"
          y2="156"
          stroke="var(--text-3)"
          strokeWidth="0.75"
          strokeDasharray="14 3.5 2 3.5"
        />
        <text x="676" y="151" textAnchor="end" fill="var(--text-3)" className="font-mono text-[8.5px]">
          CL · 0°
        </text>
      </g>

      {/* ================================================================= */}
      {/* 1. 车身侧梁空心方管骨架 + L 型高强加强筋支架 + 长圆齿纹调节槽 (Focus 2) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
        {/* 空心侧梁闭口方管 */}
        <path
          d="M 52 72 L 96 72 L 96 244 L 52 244 Z M 60 80 L 60 236 L 88 236 L 88 80 Z"
          fillRule="evenodd"
          fill="var(--surface-2)"
        />
        <path
          d="M 52 72 L 96 72 L 96 244 L 52 244 Z M 60 80 L 60 236 L 88 236 L 88 80 Z"
          fillRule="evenodd"
          fill={`url(#bp-steel-${uid})`}
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(2) ? '1.45' : '1.25'}
        />
        <text
          x="74"
          y="158"
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-2)"
          className="font-sans text-caption"
          transform="rotate(-90 74 158)"
        >
          车身侧梁骨架
        </text>

        {/* L 型折弯加强筋金属支架 */}
        <path
          d="M 96 126 L 236 126 L 236 196 L 222 196 L 222 140 L 96 140 Z"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 96 126 L 236 126 L 236 196 L 222 196 L 222 140 L 96 140 Z"
          fill={isFocused(2) ? `url(#bp-alu-hi-${uid})` : `url(#bp-alu-${uid})`}
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(2) ? '1.55' : '1.3'}
          strokeLinejoin="round"
        />
        {/* 三角抗振加强筋 */}
        <polygon
          points="182,140 222,140 222,178"
          fill="var(--surface-2)"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1"
        />

        {/* 长圆调节槽 + 锁止齿纹 + M6 紧固螺栓 */}
        <rect
          x="116"
          y="129.5"
          width="42"
          height="7"
          rx="3.5"
          fill="var(--surface-canvas)"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="0.95"
        />
        {/* 锁止锯齿纹 */}
        {[120, 125, 130, 135, 140, 145, 150, 154].map((tx) => (
          <line
            key={tx}
            x1={tx}
            y1="126.5"
            x2={tx}
            y2="129"
            stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-2)'}
            strokeWidth="0.8"
          />
        ))}
        {/* 贯穿侧梁的 M6 螺栓 */}
        <rect x="82" y="130" width="22" height="6" rx="1" fill="var(--surface-elevated)" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1" />
        <rect x="133" y="124" width="8" height="18" rx="1" fill="var(--surface-elevated)" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1" />
      </g>

      {/* ================================================================= */}
      {/* 2. 77GHz 毫米波雷达模块本体（带阵列天线板 + 后端防水接插件） */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={hasFocus && activeFocus === 1 ? 0.55 : 1}>
        <rect
          x="236"
          y="112"
          width="74"
          height="88"
          rx="3"
          fill="var(--surface-elevated)"
          stroke="var(--text-1)"
          strokeWidth="1.4"
        />
        {/* 后端接插件（朝向舱内/后方避免泥水正冲） */}
        <rect x="220" y="156" width="16" height="22" rx="1.5" fill="var(--surface-2)" stroke="var(--text-2)" strokeWidth="1" />
        {/* 内部微带阵列天线板 */}
        <rect x="300" y="120" width="8" height="72" rx="1" fill="var(--brand-weak)" stroke="var(--brand)" strokeWidth="1" />
        {[126, 138, 150, 162, 174, 186].map((ay) => (
          <line key={ay} x1="302" y1={ay} x2="306" y2={ay} stroke="var(--brand)" strokeWidth="1.2" />
        ))}
        <text x="268" y="150" textAnchor="middle" fill="var(--text-1)" className="font-mono text-[10.5px] font-bold">
          77GHz
        </text>
        <text x="268" y="164" textAnchor="middle" fill="var(--text-3)" className="font-sans text-[8.8px]">
          毫米波雷达
        </text>
      </g>

      {/* ================================================================= */}
      {/* 3. 77GHz 主波束 FOV 净空 + 等壁厚半波长透波雷达罩 (Focus 0) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
        {/* FOV 发射扇区（全场唯一克制的信号强调色） */}
        <polygon points="310,132 664,54 664,258 310,180" fill={`url(#rf-beam-${uid})`} />
        <line
          x1="310"
          y1="132"
          x2="664"
          y2="54"
          stroke="var(--brand)"
          strokeWidth={isFocused(0) ? '1.3' : '0.9'}
          strokeDasharray="6 3.5"
        />
        <line
          x1="310"
          y1="180"
          x2="664"
          y2="258"
          stroke="var(--brand)"
          strokeWidth={isFocused(0) ? '1.3' : '0.9'}
          strokeDasharray="6 3.5"
        />
        {/* 电磁波弧线 */}
        {[382, 434, 486].map((rx) => (
          <path
            key={rx}
            d={`M ${rx} ${156 - (rx - 310) * 0.16} Q ${rx + 12} 156 ${rx} ${156 + (rx - 310) * 0.16}`}
            fill="none"
            stroke="var(--brand)"
            strokeWidth="0.9"
            opacity={isFocused(0) ? '0.85' : '0.45'}
          />
        ))}

        {/* 等壁厚双曲线透波雷达罩（无玻纤 ASA / PC，半波长厚度） */}
        <path
          d="M 346 84 Q 372 156 346 228 L 336 225 Q 360 156 336 87 Z"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 346 84 Q 372 156 346 228 L 336 225 Q 360 156 336 87 Z"
          fill={`url(#bp-plastic-${uid})`}
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(0) ? '1.6' : '1.3'}
        />

        {/* 壁厚局部尺寸标注 */}
        <line x1="358" y1="156" x2="386" y2="156" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-2)'} strokeWidth="0.8" />
        <rect x="404" y="145" width="212" height="22" rx="2" fill="var(--surface-elevated)" fillOpacity="0.92" stroke={isFocused(0) ? 'var(--brand)' : 'var(--border-strong)'} strokeWidth="0.8" />
        <text x="510" y="156.5" textAnchor="middle" dominantBaseline="central" fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} className="font-mono text-caption font-semibold">
          FOV 净空包络 · 禁放筋条 / 玻纤 / 金属漆
        </text>
      </g>

      {/* ================================================================= */}
      {/* 4. 外侧低刚度防碰溃缩护框（位于 FOV 外缘）(Focus 1) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(1)}>
        {/* 上防碰护框 */}
        <path
          d="M 288 46 L 352 46 L 352 72 L 340 72 L 340 58 L 288 58 Z"
          fill="var(--surface-2)"
        />
        <path
          d="M 288 46 L 352 46 L 352 72 L 340 72 L 340 58 L 288 58 Z"
          fill={`url(#bp-warn-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.5' : '1.2'}
        />
        {/* 下防碰护框 */}
        <path
          d="M 288 266 L 352 266 L 352 240 L 340 240 L 340 254 L 288 254 Z"
          fill="var(--surface-2)"
        />
        <path
          d="M 288 266 L 352 266 L 352 240 L 340 240 L 340 254 L 288 254 Z"
          fill={`url(#bp-warn-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.5' : '1.2'}
        />
        {/* 聚焦时示意低速剐蹭吸能方向 */}
        {isFocused(1) && (
          <g stroke="var(--brand)" fill="var(--brand)">
            <line x1="382" y1="54" x2="358" y2="54" strokeWidth="1.3" strokeDasharray="3 2" />
            <polygon points="354,54 361,51 361,57" />
            <line x1="382" y1="258" x2="358" y2="258" strokeWidth="1.3" strokeDasharray="3 2" />
            <polygon points="354,258 361,255 361,261" />
          </g>
        )}
      </g>

      {/* ================================================================= */}
      {/* 5. 瑞士无框编号标注 01 / 02 / 03 */}
      {/* ================================================================= */}
      <BlueprintCallout
        index={0}
        ax={350}
        ay={102}
        kx={424}
        ky={62}
        endX={694}
        textX={436}
        title="半波长等壁厚透波罩"
        subtitle="ASA/PC/PBT · t=1.2 / 2.4mm (±0.05)"
        focused={isFocused(0)}
        dimmed={hasFocus && !isFocused(0)}
        onEnter={() => onHoverFocus?.(0)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={1}
        ax={346}
        ay={256}
        kx={424}
        ky={256}
        endX={694}
        textX={436}
        title="外侧低刚度防碰溃缩护框"
        subtitle="FOV 外缘布置 · 剐蹭优先吸能护本体"
        focused={isFocused(1)}
        dimmed={hasFocus && !isFocused(1)}
        onEnter={() => onHoverFocus?.(1)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={2}
        ax={142}
        ay={127}
        kx={182}
        ky={62}
        endX={22}
        textX={22}
        title="高强支架 + 齿纹调节槽"
        subtitle="5052/6061 加强筋 · 角度微调防松"
        focused={isFocused(2)}
        dimmed={hasFocus && !isFocused(2)}
        onEnter={() => onHoverFocus?.(2)}
        onLeave={() => onHoverFocus?.(null)}
      />
    </BlueprintShell>
  );
};

export default BlindSpotBracketBlueprint;
