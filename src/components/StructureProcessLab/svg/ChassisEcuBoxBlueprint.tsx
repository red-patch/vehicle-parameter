// ============================================================================
// VPW 出版级工业 CAD 剖面图：SECTION C-C 底盘域控 / 高压盒舱内安装剖面
// 焦点映射：0 = 高位 ePTFE 防水透气阀+挡水檐 | 1 = 4点弹性减振垫+金属限位防脱套 | 2 = 等电位接地柱+底面导热平面度
// ============================================================================

import React, { useId } from 'react';
import { BlueprintCallout, BlueprintShell, type BlueprintLegendItem } from './BlueprintShell';
import type { BlueprintInteractiveProps } from './BlindSpotBracketBlueprint';

const LEGEND: readonly BlueprintLegendItem[] = [
  { pattern: 'steel', label: '底盘安装横梁' },
  { pattern: 'alu', label: 'ADC12 压铸铝壳' },
  { pattern: 'epdm', label: '弹性减振垫/密封圈' },
  { pattern: 'copper', label: '镀锡铜等电位带' },
];

const ChassisEcuBoxBlueprint: React.FC<BlueprintInteractiveProps> = ({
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
      ariaLabel="底盘域控与高压盒 IP67 安装 SECTION C-C 出版级工程剖面图"
      sectionCode="SECTION C-C"
      dwgTitle="DWG. VPW-L4-03 · IP67 域控 / 高压配电盒舱内安装剖面"
      specText="SCALE 1:2 · IP67 · 等电位 ≤ 0.1Ω"
      legendItems={LEGEND}
    >
      {/* 垂直对称中心线 */}
      <g opacity="0.52">
        <line
          x1="360"
          y1="34"
          x2="360"
          y2="272"
          stroke="var(--text-3)"
          strokeWidth="0.75"
          strokeDasharray="14 3.5 2 3.5"
        />
        <text x="364" y="42" fill="var(--text-3)" className="font-mono text-[8.5px]">
          CL
        </text>
      </g>

      {/* ================================================================= */}
      {/* 1. 底盘空心闭口安装横梁 + 4 点弹性减振垫 + 金属限位防脱套 (Focus 1) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(1)}>
        {/* 底盘空心横梁（仅壁厚剖面线） */}
        <path
          d="M 114 232 L 606 232 L 606 264 L 114 264 Z M 122 239 L 122 257 L 598 257 L 598 239 Z"
          fillRule="evenodd"
          fill="var(--surface-2)"
        />
        <path
          d="M 122 239 L 122 257 L 598 257 L 598 239 Z M 114 232 L 606 232 L 606 264 L 114 264 Z"
          fillRule="evenodd"
          fill={`url(#bp-steel-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.45' : '1.25'}
        />
        <text
          x="360"
          y="248.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-2)"
          className="font-sans text-caption"
        >
          底盘承载横梁 · 4 点弹性减振 + 防压溃限位套
        </text>

        {/* 左右对称减振垫 + 贯通金属防压溃限位套筒 + M8 螺栓 + 顶部大防脱垫片 */}
        {[248, 472].map((mx) => (
          <g key={`mount-${mx}`}>
            {/* 弹性减振橡胶块（上/下双层阶梯） */}
            <rect
              x={mx - 20}
              y="196"
              width="40"
              height="36"
              rx="3"
              fill={isFocused(1) ? 'var(--brand-weak)' : 'var(--surface-2)'}
            />
            <rect
              x={mx - 20}
              y="196"
              width="40"
              height="36"
              rx="3"
              fill={`url(#bp-epdm-${uid})`}
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1.15"
            />
            {/* 内部金属限位防压溃套筒（顶天立地防压死橡胶） */}
            <rect
              x={mx - 7}
              y="192"
              width="14"
              height="40"
              fill="var(--surface-elevated)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1.1"
            />
            {/* 顶部防脱大垫片 + M8 螺栓 */}
            <rect
              x={mx - 15}
              y="188"
              width="30"
              height="4"
              rx="0.8"
              fill="var(--surface-2)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1"
            />
            <rect
              x={mx - 3.2}
              y="182"
              width="6.4"
              height="84"
              fill="var(--surface-elevated)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1"
            />
            <rect
              x={mx - 6}
              y="181"
              width="12"
              height="6"
              rx="0.8"
              fill="var(--surface-elevated)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1"
            />
            {/* 底部锁母 */}
            <rect
              x={mx - 7}
              y="264"
              width="14"
              height="6"
              rx="0.8"
              fill="var(--surface-2)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="0.95"
            />
          </g>
        ))}
      </g>

      {/* ================================================================= */}
      {/* 2. ADC12 压铸铝 IP67 盒体（双壁壳体 + 散热翅片 + PCB + O型圈沟槽） */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={hasFocus && activeFocus === 1 ? 0.6 : 1}>
        {/* 顶部密集散热翅片 */}
        {[222, 236, 250, 264, 278, 292, 306, 320, 334, 348, 372, 386, 400, 414, 428, 442, 456, 470, 484, 498].map((fx) => (
          <rect
            key={fx}
            x={fx - 2}
            y="54"
            width="4"
            height="14"
            rx="0.8"
            fill="var(--surface-3)"
            stroke="var(--text-2)"
            strokeWidth="0.8"
          />
        ))}

        {/* 压铸铝壳体壁厚（evenodd 镂空内腔） */}
        <path
          d="M 208 68 L 512 68 L 512 188 L 208 188 Z M 222 82 L 222 174 L 498 174 L 498 82 Z"
          fillRule="evenodd"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 208 68 L 512 68 L 512 188 L 208 188 Z M 222 82 L 222 174 L 498 174 L 498 82 Z"
          fillRule="evenodd"
          fill={`url(#bp-alu-${uid})`}
          stroke="var(--text-1)"
          strokeWidth="1.35"
        />

        {/* 上盖合模线与左右 O 型圈沟槽点 */}
        <line x1="208" y1="88" x2="222" y2="88" stroke="var(--text-2)" strokeWidth="0.9" />
        <line x1="498" y1="88" x2="512" y2="88" stroke="var(--text-2)" strokeWidth="0.9" />
        <circle cx="215" cy="88" r="2.6" fill="var(--surface-canvas)" stroke="var(--text-1)" strokeWidth="1" />
        <circle cx="505" cy="88" r="2.6" fill="var(--surface-canvas)" stroke="var(--text-1)" strokeWidth="1" />

        {/* 内部主控 PCB + 导热硅脂垫贴合底部 */}
        <rect x="242" y="138" width="236" height="8" rx="1" fill="var(--surface-2)" stroke="var(--text-2)" strokeWidth="0.9" />
        {/* 功率芯片 */}
        <rect x="278" y="124" width="44" height="14" rx="1" fill="var(--surface-elevated)" stroke="var(--text-1)" strokeWidth="1" />
        <rect x="386" y="124" width="52" height="14" rx="1" fill="var(--surface-elevated)" stroke="var(--text-1)" strokeWidth="1" />
        {/* 底部导热界面垫 */}
        <rect x="256" y="167" width="208" height="7" fill="var(--brand-weak)" stroke="var(--brand)" strokeWidth="0.8" strokeDasharray="3 2" />

        <text x="360" y="106" textAnchor="middle" fill="var(--text-1)" className="font-sans text-[10.5px] font-semibold">
          IP67 域控 / 高压配电盒
        </text>
        <text x="360" y="159" textAnchor="middle" fill="var(--text-3)" className="font-mono text-[8.5px]">
          导热底面平面度 ≤ 0.15 mm · 局部遮蔽禁喷粉
        </text>
      </g>

      {/* ================================================================= */}
      {/* 3. 右侧高位 ePTFE 防水透气阀 + 挡水檐 (Focus 0) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
        {/* 挡水檐 L 型护罩 */}
        <path
          d="M 512 92 L 548 92 L 558 106 L 552 106 L 544 97 L 512 97 Z"
          fill="var(--surface-2)"
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(0) ? '1.4' : '1.15'}
        />
        {/* M12×1.5 ePTFE 透气阀螺纹本体 */}
        <rect
          x="506"
          y="104"
          width="32"
          height="20"
          rx="2"
          fill="var(--surface-elevated)"
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(0) ? '1.5' : '1.25'}
        />
        {/* 内部疏水微孔膜竖线 */}
        {[518, 523, 528, 533].map((vx) => (
          <line
            key={vx}
            x1={vx}
            y1="108"
            x2={vx}
            y2="120"
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-2)'}
            strokeWidth="0.95"
          />
        ))}
        {/* 气压平衡双向微流线（唯一主信号强调） */}
        <path
          d="M 484 114 L 556 114"
          stroke="var(--brand)"
          strokeWidth={isFocused(0) ? '1.3' : '0.9'}
          strokeDasharray="3 2.5"
        />
        <polygon points="558,114 552,111.5 552,116.5" fill="var(--brand)" />
        <polygon points="482,114 488,111.5 488,116.5" fill="var(--brand)" />
      </g>

      {/* ================================================================= */}
      {/* 4. 左侧独立等电位接地柱 + 镀锡铜编织带 (Focus 2) */}
      {/* ================================================================= */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
        {/* 导电氧化遮蔽凸台 */}
        <rect
          x="196"
          y="144"
          width="12"
          height="20"
          rx="1"
          fill={`url(#bp-copper-${uid})`}
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(2) ? '1.45' : '1.15'}
        />
        {/* M6 接地螺栓与齿形垫圈 */}
        <circle
          cx="196"
          cy="154"
          r="5"
          fill="var(--surface-elevated)"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.2"
        />
        <circle cx="196" cy="154" r="2" fill={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} />
        {/* 镀锡铜编织接地带直连底盘横梁 */}
        <path
          d="M 191 154 C 154 156, 146 194, 146 232"
          fill="none"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="3.2"
          strokeDasharray="4 2"
        />
        {/* 车架端接地螺栓与 IEC 接地符号 */}
        <circle cx="146" cy="232" r="3" fill={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} />
        <g
          transform="translate(128, 206)"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-2)'}
          strokeWidth="1"
        >
          <line x1="0" y1="0" x2="0" y2="8" />
          <line x1="-6" y1="8" x2="6" y2="8" />
          <line x1="-4" y1="11" x2="4" y2="11" />
          <line x1="-2" y1="14" x2="2" y2="14" />
        </g>
        {/* 聚焦时高亮底部导热平面度基准线 */}
        {isFocused(2) && (
          <line x1="222" y1="188" x2="498" y2="188" stroke="var(--brand)" strokeWidth="2" />
        )}
      </g>

      {/* ================================================================= */}
      {/* 5. 瑞士无框编号标注 01 / 02 / 03 */}
      {/* ================================================================= */}
      <BlueprintCallout
        index={0}
        ax={538}
        ay={114}
        kx={564}
        ky={62}
        endX={696}
        textX={542}
        title="高位 ePTFE 透气阀"
        subtitle="带挡水檐 · 消负压虹吸"
        focused={isFocused(0)}
        dimmed={hasFocus && !isFocused(0)}
        onEnter={() => onHoverFocus?.(0)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={1}
        ax={490}
        ay={214}
        kx={552}
        ky={206}
        endX={696}
        textX={542}
        title="4 点减振 + 限位套"
        subtitle="金属防压溃 · 防冲击拉脱"
        focused={isFocused(1)}
        dimmed={hasFocus && !isFocused(1)}
        onEnter={() => onHoverFocus?.(1)}
        onLeave={() => onHoverFocus?.(null)}
      />
      <BlueprintCallout
        index={2}
        ax={194}
        ay={152}
        kx={154}
        ky={62}
        endX={22}
        textX={22}
        title="等电位接地柱与导热面"
        subtitle="禁喷粉 · R ≤ 0.1Ω · 平面度 0.15"
        focused={isFocused(2)}
        dimmed={hasFocus && !isFocused(2)}
        onEnter={() => onHoverFocus?.(2)}
        onLeave={() => onHoverFocus?.(null)}
      />
    </BlueprintShell>
  );
};

export default ChassisEcuBoxBlueprint;
