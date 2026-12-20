// ============================================================================
// VPW 出版级工业 CAD 图纸：ELEVATION & SEC. F 快拆检修舱门与压缩锁止结构
// 焦点映射：0 = 1/4转压缩快锁与禁用尼龙锁母 | 1 = 可拆卸插销铰链+防脱拉绳(≥105°) | 2 = 钢芯夹持式 EPDM 压缩密封条
// ============================================================================

import React, { useId } from 'react';
import { BlueprintCallout, BlueprintShell, type BlueprintLegendItem } from './BlueprintShell';
import type { BlueprintInteractiveProps } from './BlindSpotBracketBlueprint';

const LEGEND: readonly BlueprintLegendItem[] = [
  { pattern: 'steel', label: '车身舱口框架' },
  { pattern: 'alu', label: '5052 折弯舱门' },
  { pattern: 'epdm', label: '钢芯 EPDM 发泡条' },
  { pattern: 'warn', label: '禁用 DIN 985 警示' },
];

const QuickAccessDoorBlueprint: React.FC<BlueprintInteractiveProps> = ({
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
      ariaLabel="快拆检修舱门与锁止结构 ELEVATION & SECTION F 出版级工程图"
      sectionCode="ELEV. & SEC. F"
      dwgTitle="DWG. VPW-L4-06 · 快拆检修舱门 · 1/4 转压缩锁与钢芯密封条"
      specText="SCALE 1:3 · IP55 / IP65 · 开启 ≥ 105°"
      legendItems={LEGEND}
    >
      {/* ================================================================= */}
      {/* 1. 车身舱口外框 + 周边钢芯夹持式 EPDM 发泡密封条 (Focus 2) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
        {/* 车身舱口金属外框（evenodd 镂空） */}
        <path
          d="M 52 54 L 464 54 L 464 246 L 52 246 Z M 78 76 L 78 224 L 438 224 L 438 76 Z"
          fillRule="evenodd"
          fill="var(--surface-2)"
        />
        <path
          d="M 52 54 L 464 54 L 464 246 L 52 246 Z M 78 76 L 78 224 L 438 224 L 438 76 Z"
          fillRule="evenodd"
          fill={`url(#bp-steel-${uid})`}
          stroke="var(--text-1)"
          strokeWidth="1.2"
        />

        {/* 周边钢芯夹持式 EPDM 密封条（双线压缩环带） */}
        <rect
          x="74"
          y="72"
          width="368"
          height="156"
          rx="5"
          fill="none"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(2) ? '4.5' : '3.5'}
          strokeDasharray="6 3"
        />
      </g>

      {/* ================================================================= */}
      {/* 2. 检修舱门本体（正视图）+ 底部红线警示（禁用一次性尼龙锁母） */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={hasFocus && activeFocus === 2 ? 0.5 : 1}>
        <rect
          x="84"
          y="82"
          width="348"
          height="136"
          rx="3"
          fill="var(--surface-elevated)"
          stroke="var(--text-1)"
          strokeWidth="1.35"
        />
        {/* 舱门内部折弯加强筋虚线 */}
        <rect
          x="96"
          y="94"
          width="324"
          height="112"
          rx="2"
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="0.8"
          strokeDasharray="6 4"
        />
        {/* 中心十字参考线 */}
        <line x1="258" y1="88" x2="258" y2="212" stroke="var(--text-3)" strokeWidth="0.65" strokeDasharray="10 3 2 3" opacity="0.5" />
        <line x1="92" y1="150" x2="424" y2="150" stroke="var(--text-3)" strokeWidth="0.65" strokeDasharray="10 3 2 3" opacity="0.5" />

        <text x="258" y="124" textAnchor="middle" fill="var(--text-1)" className="font-sans text-[10.5px] font-semibold">
          快拆检修舱门（5052 铝板折弯加强）
        </text>
        <text x="258" y="140" textAnchor="middle" fill="var(--text-3)" className="font-mono text-[8.8px]">
          单手戴手套 30s 内完成解锁与压缩锁闭
        </text>

        {/* 工程红线警示条（归属 Focus 0：禁用不可复用尼龙锁母） */}
        <g opacity={focusOpacity(0)}>
          <rect
            x="132"
            y="168"
            width="252"
            height="24"
            rx="2"
            fill={`url(#bp-warn-${uid})`}
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-2)'}
            strokeWidth={isFocused(0) ? '1.35' : '1'}
          />
          <rect x="148" y="172" width="220" height="16" rx="1.5" fill="var(--surface-elevated)" fillOpacity="0.95" />
          <text
            x="258"
            y="180.5"
            textAnchor="middle"
            dominantBaseline="central"
            fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            className="font-mono text-caption font-semibold"
          >
            禁止使用一次性尼龙锁母（DIN 985）
          </text>
        </g>
      </g>

      {/* ================================================================= */}
      {/* 3. 左侧双可拆卸插销铰链 + 304 防脱限位拉绳 (Focus 1) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(1)}>
        {[106, 174].map((hy) => (
          <g key={`hinge-${hy}`}>
            <rect
              x="68"
              y={hy}
              width="24"
              height="20"
              rx="1.5"
              fill={isFocused(1) ? `url(#bp-alu-hi-${uid})` : `url(#bp-alu-${uid})`}
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth={isFocused(1) ? '1.45' : '1.2'}
            />
            {/* 可拆卸插销轴 */}
            <line
              x1="80"
              y1={hy - 4}
              x2="80"
              y2={hy + 24}
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </g>
        ))}
        {/* 防脱限位钢丝拉绳（虚线悬链） */}
        <path
          d="M 80 144 Q 112 152 104 166"
          fill="none"
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-2)'}
          strokeWidth="1.2"
          strokeDasharray="3 2"
        />
        <circle cx="104" cy="166" r="2.2" fill={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} />
      </g>

      {/* ================================================================= */}
      {/* 4. 右侧 1/4 转压缩快锁 + SECTION F-F 局部压缩行程剖面 (Focus 0 & 2) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
        {/* 舱门正面 1/4 转快锁手柄 */}
        <circle
          cx="402"
          cy="150"
          r="13"
          fill={isFocused(0) ? 'var(--brand-weak)' : 'var(--surface-2)'}
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(0) ? '1.5' : '1.25'}
        />
        <circle cx="402" cy="150" r="7" fill="var(--surface-elevated)" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1" />
        <line x1="396" y1="150" x2="408" y2="150" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="2" strokeLinecap="round" />
        {/* 90° 旋转行程弧 */}
        <path d="M 402 132 A 18 18 0 0 1 420 150" fill="none" stroke="var(--brand)" strokeWidth="1.1" strokeDasharray="3 2" />
        <polygon points="420,152 417.5,146 422.5,146" fill="var(--brand)" />
      </g>

      {/* 右侧独立局部剖面框：SECTION F-F（压缩锁舌 + ≥4mm 压缩行程 + EPDM 泡管压合） */}
      <g>
        <line x1="484" y1="34" x2="484" y2="272" stroke="var(--border-strong)" strokeWidth="0.85" strokeDasharray="5 4" />
        <text x="498" y="44" fill="var(--text-2)" className="font-mono text-[8.8px] font-semibold">
          SECTION F-F · 锁舌拉紧压合剖面
        </text>

        {/* 舱口翻边与钢芯 EPDM 发泡密封条（Focus 2） */}
        <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
          {/* 车身翻边 */}
          <path d="M 508 176 L 568 176 L 568 148 L 578 148 L 578 186 L 508 186 Z" fill={`url(#bp-steel-${uid})`} stroke="var(--text-1)" strokeWidth="1.15" />
          {/* 钢芯 U 型夹持边 + 顶部空心 EPDM 发泡管 */}
          <rect x="564" y="138" width="18" height="16" rx="2" fill="var(--surface-2)" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.1" />
          <ellipse
            cx="573"
            cy="131"
            rx="10"
            ry="6.5"
            fill={isFocused(2) ? 'var(--brand-weak)' : 'var(--surface-2)'}
          />
          <ellipse
            cx="573"
            cy="131"
            rx="10"
            ry="6.5"
            fill={`url(#bp-epdm-${uid})`}
            stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth={isFocused(2) ? '1.5' : '1.2'}
          />
          <ellipse cx="573" cy="131" rx="4.5" ry="2.2" fill="var(--surface-canvas)" stroke="var(--text-2)" strokeWidth="0.6" />
        </g>

        {/* 舱门面板与 1/4 转压缩锁舌机构（Focus 0） */}
        <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
          {/* 舱门板 */}
          <rect x="508" y="114" width="164" height="10" fill={`url(#bp-alu-${uid})`} stroke="var(--text-1)" strokeWidth="1.2" />
          {/* 锁芯与锁舌 */}
          <rect x="618" y="104" width="20" height="44" rx="1.5" fill="var(--surface-elevated)" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          {/* 锁舌拉紧臂 */}
          <rect x="578" y="142" width="54" height="7" rx="1" fill="var(--surface-2)" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          {/* ≥ 4mm 垂直拉紧压缩行程箭头 */}
          <line x1="654" y1="128" x2="654" y2="152" stroke="var(--brand)" strokeWidth="1.2" />
          <polygon points="654,125 651.5,131 656.5,131" fill="var(--brand)" />
          <polygon points="654,155 651.5,149 656.5,149" fill="var(--brand)" />
          <text x="662" y="143" fill="var(--brand)" className="font-mono text-[8.5px] font-semibold">
            ≥4mm
          </text>
        </g>
      </g>

      {/* ================================================================= */}
      {/* 瑞士无框编号标注 01 / 02 / 03 */}
      {/* ================================================================= */}
      <BlueprintCallout
        index={0}
        ax={628}
        ay={104}
        kx={596}
        ky={76}
        endX={696}
        textX={512}
        title="1/4 转压缩快锁 / Captive"
        subtitle="可复用 · 严禁一次性尼龙锁母"
        focused={isFocused(0)}
        dimmed={hasFocus && !isFocused(0)}
        onEnter={() => onHoverFocus?.(0)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={1}
        ax={80}
        ay={198}
        kx={112}
        ky={258}
        endX={22}
        textX={22}
        title="可拆卸插销铰链 + 防脱绳"
        subtitle="开启角 ≥ 105° · 维保不碰头"
        focused={isFocused(1)}
        dimmed={hasFocus && !isFocused(1)}
        onEnter={() => onHoverFocus?.(1)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={2}
        ax={573}
        ay={138}
        kx={542}
        ky={232}
        endX={696}
        textX={512}
        title="钢芯夹持 EPDM 密封条"
        subtitle="压缩行程 ≥ 4mm · 关门即防水"
        focused={isFocused(2)}
        dimmed={hasFocus && !isFocused(2)}
        onEnter={() => onHoverFocus?.(2)}
        onLeave={() => onHoverFocus?.(null)}
      />
    </BlueprintShell>
  );
};

export default QuickAccessDoorBlueprint;
