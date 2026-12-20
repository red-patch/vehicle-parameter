// ============================================================================
// VPW 出版级工业 CAD 图纸：PLAN & SECTION E 塑料大罩壳 CTE 热膨胀补偿与典型连接
// 焦点映射：0 = 1基准圆孔+递增腰型孔热膨胀释放 | 1 = 金属防压溃衬套防蠕变 | 2 = 热熔铜螺母 / 闭口拉铆螺母连接剖面
// ============================================================================

import React, { useId } from 'react';
import { BlueprintCallout, BlueprintShell, type BlueprintLegendItem } from './BlueprintShell';
import type { BlueprintInteractiveProps } from './BlindSpotBracketBlueprint';

const LEGEND: readonly BlueprintLegendItem[] = [
  { pattern: 'steel', label: '钢/铝结构骨架' },
  { pattern: 'plastic', label: 'ASA/PC 大罩壳' },
  { pattern: 'alu', label: '防压溃金属衬套' },
  { pattern: 'copper', label: '热熔滚花铜螺母' },
];

const EnclosureCteBlueprint: React.FC<BlueprintInteractiveProps> = ({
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
      ariaLabel="大罩壳 CTE 热膨胀腰型孔与防压溃衬套 PLAN & SECTION E 出版级工程图"
      sectionCode="PLAN & SEC. E"
      dwgTitle="DWG. VPW-L4-05 · 塑料罩壳 ΔCTE 热膨胀补偿与典型紧固节点"
      specText="SCALE 1:2 · ΔL = L·ΔCTE·ΔT"
      legendItems={LEGEND}
    >
      {/* ================================================================= */}
      {/* 上半幅 PLAN VIEW：1 个基准圆孔 (Datum A) + 递增腰型孔 (Focus 0) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
        <text x="24" y="44" fill="var(--text-2)" className="font-mono text-[8.8px] font-semibold">
          PLAN VIEW · 1 基准圆孔 + 方向指向基准孔的递增腰型孔
        </text>

        {/* 塑料大罩壳俯视外框 */}
        <rect
          x="44"
          y="54"
          width="632"
          height="94"
          rx="6"
          fill="var(--surface-elevated)"
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.25"
        />
        {/* 塑料壳体微斜纹顶带 */}
        <rect x="44" y="54" width="632" height="16" rx="4" fill={`url(#bp-plastic-${uid})`} opacity="0.6" />
        <text x="360" y="65" textAnchor="middle" fill="var(--text-2)" className="font-mono text-[8.8px]">
          ASA / PC 外罩壳（CTE ≈ 75×10⁻⁶/°C）vs 钢/铝骨架（CTE ≈ 12–23×10⁻⁶/°C）
        </text>

        {/* 热膨胀释放主轴中心线 */}
        <line
          x1="72"
          y1="108"
          x2="652"
          y2="108"
          stroke="var(--text-3)"
          strokeWidth="0.75"
          strokeDasharray="14 3.5 2 3.5"
        />

        {/* 1. 唯一基准圆孔 + GD&T Datum A */}
        <g>
          <line x1="126" y1="84" x2="126" y2="134" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-2)'} strokeWidth="0.8" strokeDasharray="6 2 2 2" />
          <circle
            cx="126"
            cy="108"
            r="12"
            fill={isFocused(0) ? 'var(--brand-weak)' : 'var(--surface-2)'}
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth="1.4"
          />
          <circle cx="126" cy="108" r="5" fill="var(--surface-canvas)" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          {/* Datum A */}
          <polygon points="126,120 122,126 130,126" fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} />
          <rect x="119" y="128" width="14" height="13" rx="1.5" fill="var(--surface-elevated)" stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1" />
          <text x="126" y="135" textAnchor="middle" dominantBaseline="central" fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} className="font-mono text-[8.8px] font-bold">
            A
          </text>
        </g>

        {/* 2. 中间腰型孔 + 中心防压溃衬套 */}
        <g>
          <rect
            x="336"
            y="98"
            width="48"
            height="20"
            rx="10"
            fill={isFocused(0) ? 'var(--brand-weak)' : 'var(--surface-2)'}
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth="1.35"
          />
          <circle cx="360" cy="108" r="7" fill="var(--surface-elevated)" stroke="var(--text-1)" strokeWidth="1.1" />
          <circle cx="360" cy="108" r="3" fill="var(--text-1)" />
        </g>

        {/* 3. 远端加长腰型孔（ΔL₂ > ΔL₁） */}
        <g>
          <rect
            x="556"
            y="98"
            width="68"
            height="20"
            rx="10"
            fill={isFocused(0) ? 'var(--brand-weak)' : 'var(--surface-2)'}
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth="1.35"
          />
          <circle cx="590" cy="108" r="7" fill="var(--surface-elevated)" stroke="var(--text-1)" strokeWidth="1.1" />
          <circle cx="590" cy="108" r="3" fill="var(--text-1)" />
        </g>

        {/* 热膨胀释放尺寸链（全场克制的唯一信号色箭头） */}
        <line x1="142" y1="108" x2="332" y2="108" stroke="var(--brand)" strokeWidth="1.1" />
        <polygon points="334,108 327,105.5 327,110.5" fill="var(--brand)" />
        <rect x="192" y="99" width="92" height="16" rx="2" fill="var(--surface-elevated)" />
        <text x="238" y="107.5" textAnchor="middle" dominantBaseline="central" fill="var(--brand)" className="font-mono text-[8.8px] font-semibold">
          ΔL₁ 自由滑动 →
        </text>

        <line x1="388" y1="108" x2="552" y2="108" stroke="var(--brand)" strokeWidth="1.1" />
        <polygon points="554,108 547,105.5 547,110.5" fill="var(--brand)" />
        <rect x="424" y="99" width="96" height="16" rx="2" fill="var(--surface-elevated)" />
        <text x="472" y="107.5" textAnchor="middle" dominantBaseline="central" fill="var(--brand)" className="font-mono text-[8.8px] font-semibold">
          ΔL₂ 递增释放 →
        </text>
      </g>

      {/* 上下分隔虚线 */}
      <line x1="20" y1="158" x2="700" y2="158" stroke="var(--border-default)" strokeWidth="0.8" strokeDasharray="4 4" />

      {/* ================================================================= */}
      {/* 下左幅 SECTION E-E：塑料通孔金属防压溃衬套 (Focus 1) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(1)}>
        <text x="24" y="174" fill="var(--text-2)" className="font-mono text-[8.8px] font-semibold">
          SECTION E-E · 防压溃金属衬套（防塑料蠕变松动）
        </text>

        {/* 底部金属骨架 */}
        <rect x="48" y="242" width="184" height="22" fill={`url(#bp-steel-${uid})`} stroke="var(--text-1)" strokeWidth="1.2" />
        {/* 塑料罩壳安装耳（带腰型间隙） */}
        <rect x="48" y="216" width="66" height="20" fill={`url(#bp-plastic-${uid})`} stroke="var(--text-1)" strokeWidth="1.15" />
        <rect x="166" y="216" width="66" height="20" fill={`url(#bp-plastic-${uid})`} stroke="var(--text-1)" strokeWidth="1.15" />

        {/* 金属防压溃衬套（高度略高于塑料厚度 0.2mm，顶住大垫片与骨架） */}
        <rect
          x="124"
          y="213"
          width="32"
          height="29"
          fill={isFocused(1) ? `url(#bp-alu-hi-${uid})` : `url(#bp-alu-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.5' : '1.25'}
        />
        {/* 顶部大外径压紧垫片 + M6 螺栓 */}
        <rect x="112" y="208" width="56" height="5" rx="1" fill="var(--surface-2)" stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.1" />
        <rect x="132" y="198" width="16" height="10" rx="1" fill="var(--surface-elevated)" stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.1" />
        <rect x="136" y="208" width="8" height="60" fill="var(--surface-elevated)" stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.05" />
        {/* 0.2mm 热滑移微间隙提示 */}
        <text x="140" y="274" textAnchor="middle" fill="var(--text-3)" className="font-mono text-[8.3px]">
          轴向压紧力全由金属衬套承担 · 塑料零蠕变
        </text>
      </g>

      {/* ================================================================= */}
      {/* 下右幅 DETAIL F：热熔滚花铜螺母 + 闭口防转拉铆螺母对比 (Focus 2) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
        <text x="382" y="174" fill="var(--text-2)" className="font-mono text-[8.8px] font-semibold">
          TYPICAL JOINTS · 热熔铜螺母 / 闭口防转拉铆螺母
        </text>

        {/* 左子图：塑料 Boss 柱 + 热熔滚花铜螺母 */}
        <g transform="translate(396, 190)">
          {/* Boss 柱（外径 ≥ 2.2D） */}
          <path
            d="M 10 66 L 10 18 L 28 18 L 28 52 L 52 52 L 52 18 L 70 18 L 70 66 Z"
            fill={`url(#bp-plastic-${uid})`}
            stroke="var(--text-1)"
            strokeWidth="1.15"
          />
          {/* 滚花铜螺母 */}
          <rect
            x="28"
            y="20"
            width="24"
            height="32"
            fill={`url(#bp-copper-${uid})`}
            stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth={isFocused(2) ? '1.45' : '1.2'}
          />
          {/* 滚花倒钩锯齿 */}
          <line x1="26" y1="26" x2="30" y2="26" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          <line x1="26" y1="36" x2="30" y2="36" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          <line x1="50" y1="26" x2="54" y2="26" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          <line x1="50" y1="36" x2="54" y2="36" stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.2" />
          {/* 内螺纹通道 */}
          <rect x="35" y="20" width="10" height="32" fill="var(--surface-canvas)" stroke="var(--text-2)" strokeWidth="0.8" />
          <text x="40" y="79" textAnchor="middle" fill="var(--text-2)" className="font-sans text-[8.5px]">
            热熔铜螺母 (Boss≥2.2D)
          </text>
        </g>

        {/* 右子图：薄板密闭腔 + 闭口六角防转拉铆螺母 */}
        <g transform="translate(534, 190)">
          {/* 薄板骨架 */}
          <rect x="0" y="26" width="96" height="10" fill={`url(#bp-steel-${uid})`} stroke="var(--text-1)" strokeWidth="1.15" />
          {/* 闭口拉铆螺母（膨胀铆接鼓包 + 底部封闭防水） */}
          <path
            d="M 32 22 L 64 22 L 64 26 L 56 26 L 61 36 L 56 44 L 56 62 L 40 62 L 40 44 L 35 36 L 40 26 L 32 26 Z"
            fill="var(--surface-elevated)"
            stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth={isFocused(2) ? '1.45' : '1.2'}
          />
          <rect x="44" y="22" width="8" height="32" fill="var(--surface-canvas)" stroke="var(--text-2)" strokeWidth="0.8" />
          <text x="48" y="79" textAnchor="middle" fill="var(--text-2)" className="font-sans text-[8.5px]">
            闭口防转拉铆螺母 (防水)
          </text>
        </g>
      </g>

      {/* ================================================================= */}
      {/* 瑞士无框编号标注 01 / 02 / 03 */}
      {/* ================================================================= */}
      <BlueprintCallout
        index={0}
        ax={590}
        ay={98}
        kx={568}
        ky={46}
        endX={696}
        textX={486}
        title="基准圆孔 + 递增腰型孔"
        subtitle="1.5m 罩壳温差 60°C ≈ 6mm 膨胀"
        focused={isFocused(0)}
        dimmed={hasFocus && !isFocused(0)}
        onEnter={() => onHoverFocus?.(0)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={1}
        ax={156}
        ay={218}
        kx={244}
        ky={208}
        endX={362}
        textX={246}
        title="金属防压溃衬套"
        subtitle="隔离轴向预紧力防松"
        focused={isFocused(1)}
        dimmed={hasFocus && !isFocused(1)}
        onEnter={() => onHoverFocus?.(1)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={2}
        ax={582}
        ay={214}
        kx={620}
        ky={190}
        endX={696}
        textX={586}
        title="4 类场景连接"
        subtitle="热熔 / 闭口拉铆"
        focused={isFocused(2)}
        dimmed={hasFocus && !isFocused(2)}
        onEnter={() => onHoverFocus?.(2)}
        onLeave={() => onHoverFocus?.(null)}
      />
    </BlueprintShell>
  );
};

export default EnclosureCteBlueprint;
