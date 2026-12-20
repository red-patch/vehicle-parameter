// ============================================================================
// VPW 出版级工业 CAD 详图：DETAIL D1 / D2 户外线束过孔与 IP67 防水密封设计
// 焦点映射：0 = O型圈 25%–35% 压缩率+防压溃限位柱 | 1 = IP68 防水格兰头单孔单缆 | 2 = 入口前 U 型滴水弯
// ============================================================================

import React, { useId } from 'react';
import { BlueprintCallout, BlueprintShell, type BlueprintLegendItem } from './BlueprintShell';
import type { BlueprintInteractiveProps } from './BlindSpotBracketBlueprint';

const LEGEND: readonly BlueprintLegendItem[] = [
  { pattern: 'alu', label: '箱体壳壁/上盖' },
  { pattern: 'steel', label: '防压溃金属限位套' },
  { pattern: 'epdm', label: 'EPDM O型圈/内芯' },
  { pattern: 'plastic', label: 'PA66 防水格兰头' },
];

const HarnessIp67Blueprint: React.FC<BlueprintInteractiveProps> = ({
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
      ariaLabel="O型圈压缩率与线束滴水弯 DETAIL D1/D2 出版级工程详图"
      sectionCode="DETAIL D1 / D2"
      dwgTitle="DWG. VPW-L4-04 · 静密封 O 型圈限位与 IP68 线束过孔详图"
      specText="SCALE 2:1 · IP67 / IP68 · Ra ≤ 3.2μm"
      legendItems={LEGEND}
    >
      {/* 中央分幅虚线 */}
      <line
        x1="358"
        y1="30"
        x2="358"
        y2="274"
        stroke="var(--border-strong)"
        strokeWidth="0.9"
        strokeDasharray="5 4"
      />

      {/* ================================================================= */}
      {/* 左幅 DETAIL D1：静密封 O 型圈（25%–35%）+ 金属防压溃限位柱 (Focus 0) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
        <text x="24" y="44" fill="var(--text-2)" className="font-mono text-caption font-semibold">
          DETAIL D1 · O-RING COMPRESSION LIMITER
        </text>

        {/* 上盖（铝剖面） */}
        <rect x="44" y="106" width="278" height="24" rx="1.5" fill="var(--surface-elevated)" />
        <rect
          x="44"
          y="106"
          width="278"
          height="24"
          rx="1.5"
          fill={isFocused(0) ? `url(#bp-alu-hi-${uid})` : `url(#bp-alu-${uid})`}
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.25"
        />

        {/* 下壳体（带梯形/矩形密封沟槽） */}
        <path
          d="M 44 164 L 146 164 L 146 188 L 220 188 L 220 164 L 322 164 L 322 208 L 44 208 Z"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 44 164 L 146 164 L 146 188 L 220 188 L 220 164 L 322 164 L 322 208 L 44 208 Z"
          fill={isFocused(0) ? `url(#bp-alu-hi-${uid})` : `url(#bp-alu-${uid})`}
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.25"
        />

        {/* 左右金属防压溃限位套筒 + M6 内六角螺栓 */}
        {[86, 280].map((bx) => (
          <g key={`lim-${bx}`}>
            {/* 刚性钢制限位柱（硬止挡保证压缩率恒定） */}
            <rect
              x={bx - 9}
              y="130"
              width="18"
              height="34"
              fill={`url(#bp-steel-${uid})`}
              stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1.2"
            />
            {/* M6 内六角沉头螺栓 */}
            <rect
              x={bx - 7}
              y="98"
              width="14"
              height="8"
              rx="1"
              fill="var(--surface-elevated)"
              stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1.1"
            />
            <rect
              x={bx - 3.2}
              y="106"
              width="6.4"
              height="92"
              fill="var(--surface-elevated)"
              stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1"
            />
            {[178, 183, 188, 193].map((ty) => (
              <line key={ty} x1={bx - 3} y1={ty} x2={bx + 3} y2={ty + 1.2} stroke="var(--text-2)" strokeWidth="0.65" />
            ))}
          </g>
        ))}

        {/* 受压椭圆态 EPDM O 型圈 + 沟槽留白膨胀余量 */}
        <ellipse
          cx="183"
          cy="159"
          rx="27"
          ry="18"
          fill={isFocused(0) ? 'var(--brand-weak)' : 'var(--surface-2)'}
        />
        <ellipse
          cx="183"
          cy="159"
          rx="27"
          ry="18"
          fill={`url(#bp-epdm-${uid})`}
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(0) ? '1.6' : '1.35'}
        />
        {/* 原始自由态轮廓虚线（直观表现 25%–35% 压缩量） */}
        <circle
          cx="183"
          cy="159"
          r="23"
          fill="none"
          stroke="var(--brand)"
          strokeWidth="0.95"
          strokeDasharray="3 2.5"
        />

        {/* CAD 尺寸线：压缩率与填充率 */}
        <line x1="146" y1="210" x2="146" y2="232" stroke="var(--text-3)" strokeWidth="0.7" />
        <line x1="220" y1="210" x2="220" y2="232" stroke="var(--text-3)" strokeWidth="0.7" />
        <line x1="146" y1="226" x2="220" y2="226" stroke="var(--brand)" strokeWidth="1" />
        <polygon points="146,226 152,223.8 152,228.2" fill="var(--brand)" />
        <polygon points="220,226 214,223.8 214,228.2" fill="var(--brand)" />
        <text x="183" y="242" textAnchor="middle" fill="var(--brand)" className="font-mono text-caption font-semibold">
          压缩率 25%–35% · 槽填充率 ≤ 80%
        </text>
        <text x="183" y="256" textAnchor="middle" fill="var(--text-3)" className="font-sans text-[8.6px]">
          刚性限位柱硬止挡 · 严禁过拧压死胶圈
        </text>
      </g>

      {/* ================================================================= */}
      {/* 右幅 DETAIL D2：IP68 电缆防水格兰头 (Focus 1) + U 型滴水弯 (Focus 2) */}
      {/* ================================================================= */}
      <text x="376" y="44" fill="var(--text-2)" className="font-mono text-caption font-semibold">
        DETAIL D2 · IP68 CABLE GLAND &amp; DRIP LOOP
      </text>

      {/* 舱壁剖面与室内/户外分区线 */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(1)}>
        {/* 舱壁（上下分段留出过孔） */}
        <rect x="572" y="84" width="18" height="46" fill={`url(#bp-alu-${uid})`} stroke="var(--text-1)" strokeWidth="1.2" />
        <rect x="572" y="162" width="18" height="68" fill={`url(#bp-alu-${uid})`} stroke="var(--text-1)" strokeWidth="1.2" />
        <text x="562" y="96" textAnchor="end" fill="var(--text-3)" className="font-sans text-[8.5px]">户外湿区</text>
        <text x="600" y="96" fill="var(--text-3)" className="font-sans text-[8.5px]">舱内干区</text>

        {/* IP68 防水格兰头总成（迫紧螺帽 + 爪式夹紧套 + 橡胶密封内芯 + 端面O型圈 + 内侧锁母） */}
        {/* 端面 O 型圈 */}
        <rect x="568" y="126" width="4" height="40" rx="1.5" fill={`url(#bp-epdm-${uid})`} stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="0.9" />
        {/* 主体螺纹套 */}
        <rect
          x="546"
          y="130"
          width="58"
          height="32"
          rx="2"
          fill={`url(#bp-plastic-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.5' : '1.25'}
        />
        {/* 左侧六角迫紧帽与应力消除尾套 */}
        <rect
          x="526"
          y="134"
          width="20"
          height="24"
          rx="1.5"
          fill="var(--surface-elevated)"
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.15"
        />
        {/* 内部 EPDM 压缩密封内芯 */}
        <rect
          x="548"
          y="137"
          width="16"
          height="18"
          fill={`url(#bp-epdm-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-2)'}
          strokeWidth="0.9"
        />
        {/* 舱内侧六角锁紧螺母 */}
        <rect
          x="590"
          y="126"
          width="11"
          height="40"
          rx="1"
          fill="var(--surface-2)"
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.1"
        />
      </g>

      {/* 过孔中心水平基准线 */}
      <line
        x1="378"
        y1="146"
        x2="688"
        y2="146"
        stroke="var(--text-3)"
        strokeWidth="0.75"
        strokeDasharray="10 3 2 3"
        opacity="0.55"
      />

      {/* U 型滴水弯线束 + P-Clip 线夹 + 水滴重力落点 (Focus 2) */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
        {/* 舱内直出段 */}
        <line x1="604" y1="146" x2="682" y2="146" stroke="var(--text-1)" strokeWidth="6" strokeLinecap="round" />
        {/* 户外 U 型滴水弯（最低点显著低于过孔中心线） */}
        <path
          d="M 386 146 C 414 146, 422 222, 464 222 C 504 222, 508 146, 526 146"
          fill="none"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="6"
          strokeLinecap="round"
        />
        {/* 线束护套纹路 */}
        <path
          d="M 386 146 C 414 146, 422 222, 464 222 C 504 222, 508 146, 526 146"
          fill="none"
          stroke="var(--surface-canvas)"
          strokeWidth="1.3"
          strokeDasharray="6 6"
          opacity="0.65"
        />
        {/* 防拉脱 P-Clip 线夹 */}
        <rect x="404" y="138" width="8" height="16" rx="1.5" fill="var(--surface-2)" stroke="var(--text-1)" strokeWidth="1" />

        {/* 滴水最低点高度差标注与水滴 */}
        <line x1="464" y1="146" x2="464" y2="218" stroke="var(--brand)" strokeWidth="0.9" strokeDasharray="3 2" />
        <path
          d="M 464 231 Q 470 241 464 246 Q 458 241 464 231 Z"
          fill="var(--brand)"
        />
        <text x="464" y="261" textAnchor="middle" fill={isFocused(2) ? 'var(--brand)' : 'var(--text-2)'} className="font-mono text-[8.8px] font-semibold">
          U 型滴水弯 · 最低点低于过孔防毛细渗水
        </text>
      </g>

      {/* ================================================================= */}
      {/* 瑞士无框编号标注 01 / 02 / 03 */}
      {/* ================================================================= */}
      <BlueprintCallout
        index={0}
        ax={183}
        ay={141}
        kx={142}
        ky={72}
        endX={22}
        textX={22}
        title="O 型圈限位静密封"
        subtitle="25%–35% 压缩 · 金属限位防压溃"
        focused={isFocused(0)}
        dimmed={hasFocus && !isFocused(0)}
        onEnter={() => onHoverFocus?.(0)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={1}
        ax={558}
        ay={130}
        kx={524}
        ky={72}
        endX={696}
        textX={518}
        title="IP68 防水格兰头"
        subtitle="单孔单缆 · 禁多孔直穿打胶"
        focused={isFocused(1)}
        dimmed={hasFocus && !isFocused(1)}
        onEnter={() => onHoverFocus?.(1)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={2}
        ax={442}
        ay={216}
        kx={398}
        ky={206}
        endX={374}
        textX={374}
        title="U 型滴水弯"
        subtitle="阻断雨水沿线皮渗入"
        focused={isFocused(2)}
        dimmed={hasFocus && !isFocused(2)}
        onEnter={() => onHoverFocus?.(2)}
        onLeave={() => onHoverFocus?.(null)}
      />
    </BlueprintShell>
  );
};

export default HarnessIp67Blueprint;
