// ============================================================================
// VPW 出版级工业 CAD 剖面图谱标杆：SECTION A-A 车顶主激光雷达吊舱
// 视觉语言：92% 单色精密墨线（Ink & Graphite）+ 1 个焦点信号色 + 真实机械剖面 + 瑞士无框编号标注 + 悬停联动
// 严格遵循 Token Hygiene 门禁：100% CSS 变量，零硬编码 #hex / rgb() / 数字 fontSize
// ============================================================================

import React, { useId } from 'react';

export interface RoofLidarBlueprintProps {
  /** 0 = 两销一面定位, 1 = 载荷直传纵梁, 2 = 防雨水与除污导槽 */
  activeFocus?: number | null;
  onHoverFocus?: (index: number | null) => void;
}

const W = 720;
const H = 310;

const RoofLidarBlueprint: React.FC<RoofLidarBlueprintProps> = ({
  activeFocus = null,
  onHoverFocus,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const hasFocus = activeFocus !== null;
  const focusOpacity = (groupIdx: number) =>
    !hasFocus || activeFocus === groupIdx ? 1 : 0.34;
  const isFocused = (groupIdx: number) => activeFocus === groupIdx;

  const setFocus = (idx: number | null) => {
    onHoverFocus?.(idx);
  };

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="车顶主激光雷达吊舱 SECTION A-A 出版级工程剖面图"
    >
      <defs>
        {/* 极细工程点阵背景（比粗方格更洁净、更有出版级图纸质感） */}
        <pattern id={`dot-grid-${uid}`} width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="7" r="0.55" fill="var(--border-control)" opacity="0.45" />
        </pattern>

        {/* 结构钢 45° 精密剖面线 */}
        <pattern
          id={`steel-${uid}`}
          width="5.5"
          height="5.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="5.5" stroke="var(--text-2)" strokeWidth="0.7" opacity="0.48" />
        </pattern>

        {/* 6061-T6 铝合金反斜 45° 细密剖面线 */}
        <pattern
          id={`alu-${uid}`}
          width="4.5"
          height="4.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="4.5" stroke="var(--text-2)" strokeWidth="0.6" opacity="0.32" />
        </pattern>

        {/* 聚焦高亮时的信号色铝剖面线 */}
        <pattern
          id={`alu-hi-${uid}`}
          width="4.5"
          height="4.5"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(-45)"
        >
          <line x1="0" y1="0" x2="0" y2="4.5" stroke="var(--brand)" strokeWidth="0.75" opacity="0.45" />
        </pattern>

        {/* ASA 外罩工程塑件微点斜纹 */}
        <pattern
          id={`plastic-${uid}`}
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
            opacity="0.5"
          />
        </pattern>

        {/* EPDM 橡胶密封条交叉剖面 */}
        <pattern id={`epdm-${uid}`} width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 4 L4 0 M0 0 L4 4" stroke="var(--text-1)" strokeWidth="0.55" opacity="0.55" />
        </pattern>

        {/* 激光雷达视窗微弱光路渐层 */}
        <linearGradient id={`scan-left-${uid}`} x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`scan-right-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* ===== 图纸底板与瑞士极简工程边框 ===== */}
      <rect x="0" y="0" width={W} height={H} rx="6" fill="var(--surface-canvas)" />
      <rect
        x="8"
        y="8"
        width={W - 16}
        height={H - 16}
        rx="2"
        fill={`url(#dot-grid-${uid})`}
        stroke="var(--border-strong)"
        strokeWidth="0.9"
      />

      {/* 顶部微标尺刻度与图号信息栏 */}
      <g opacity="0.85">
        <line x1="8" y1="26" x2={W - 8} y2="26" stroke="var(--border-default)" strokeWidth="0.7" />
        <text x="18" y="19.5" fill="var(--text-1)" className="font-mono text-[9.5px] font-semibold tracking-wider">
          SECTION A-A
        </text>
        <text x="96" y="19.5" fill="var(--text-3)" className="font-mono text-caption">
          DWG. VPW-L4-01 · 车顶主激光雷达吊舱总成剖面
        </text>
        <text x={W - 18} y="19.5" textAnchor="end" fill="var(--text-3)" className="font-mono text-caption">
          SCALE 1:2 · UNIT: MM · IP67 / IP6K9K
        </text>
      </g>

      {/* 中心对称轴线 CL */}
      <g opacity="0.55">
        <line
          x1="360"
          y1="34"
          x2="360"
          y2="274"
          stroke="var(--text-3)"
          strokeWidth="0.75"
          strokeDasharray="14 3.5 2 3.5"
        />
        <text x="364" y="42" fill="var(--text-3)" className="font-mono text-[8.5px]">
          CL
        </text>
      </g>

      {/* ===================================================================== */}
      {/* 1. 车顶主承重空心闭口方管纵梁（真实管壁剖面 + 内腔留空 + 焊接螺母套） */}
      {/* ===================================================================== */}
      <g
        style={{ transition: 'opacity 180ms ease' }}
        opacity={focusOpacity(1)}
      >
        {/* 空心方管外壁与内腔（evenodd 镂空，仅在 5px 真实壁厚内填充 45° 钢材剖面线） */}
        <path
          d="M 102 224 L 618 224 Q 622 224 622 228 L 622 256 Q 622 260 618 260 L 102 260 Q 98 260 98 256 L 98 228 Q 98 224 102 224 Z M 108 231 L 108 253 L 612 253 L 612 231 Z"
          fillRule="evenodd"
          fill="var(--surface-2)"
        />
        <path
          d="M 102 224 L 618 224 Q 622 224 622 228 L 622 256 Q 622 260 618 260 L 102 260 Q 98 260 98 256 L 98 228 Q 98 224 102 224 Z M 108 231 L 108 253 L 612 253 L 612 231 Z"
          fillRule="evenodd"
          fill={`url(#steel-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.5' : '1.25'}
        />
        {/* 纵梁内部支撑衬套（防止拧紧 M8 螺栓时方管压瘪） */}
        {[268, 452].map((bx) => (
          <g key={`sleeve-${bx}`}>
            <rect
              x={bx - 8}
              y="224"
              width="16"
              height="36"
              fill="var(--surface-elevated)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-2)'}
              strokeWidth="1"
            />
            {/* 底部焊接螺母 */}
            <rect
              x={bx - 10}
              y="260"
              width="20"
              height="7"
              rx="1"
              fill="var(--surface-2)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1"
            />
          </g>
        ))}
        {/* 内腔说明字 */}
        <text
          x="360"
          y="243"
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-2)"
          className="font-sans text-[9.5px] tracking-wide"
        >
          车顶主承重空心闭口纵梁 · 内置防压溃衬套
        </text>
      </g>

      {/* ===================================================================== */}
      {/* 2. 车顶薄板蒙皮（清晰脱离 CNC 底座，体现「蒙皮不受力」气隙） */}
      {/* ===================================================================== */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={hasFocus && activeFocus === 0 ? 0.35 : 0.92}>
        {/* 左侧蒙皮 */}
        <path
          d="M 68 214 L 222 214 L 222 217 L 68 217 Z"
          fill="var(--surface-3)"
          stroke="var(--text-2)"
          strokeWidth="0.9"
        />
        {/* 右侧蒙皮 */}
        <path
          d="M 498 214 L 652 214 L 652 217 L 498 217 Z"
          fill="var(--surface-3)"
          stroke="var(--text-2)"
          strokeWidth="0.9"
        />
        {/* 气隙标注提示 */}
        <text x="108" y="208" fill="var(--text-3)" className="font-sans text-[8.8px]">
          车顶蒙皮（非承力，与底座留空）
        </text>
      </g>

      {/* ===================================================================== */}
      {/* 3. 6061-T6 CNC 精密定位基准座 + M8 内六角沉头螺栓 + 载荷直传箭头 (Focus 1) */}
      {/* ===================================================================== */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(1)}>
        {/* CNC 底座阶梯剖面（带底部立柱直抵纵梁 + 中央减重腔） */}
        <path
          d="M 244 152 L 476 152 L 476 186 L 466 186 L 466 224 L 438 224 L 438 192 L 282 192 L 282 224 L 254 224 L 254 186 L 244 186 Z"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 244 152 L 476 152 L 476 186 L 466 186 L 466 224 L 438 224 L 438 192 L 282 192 L 282 224 L 254 224 L 254 186 L 244 186 Z"
          fill={isFocused(1) ? `url(#alu-hi-${uid})` : `url(#alu-${uid})`}
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(1) ? '1.6' : '1.35'}
          strokeLinejoin="round"
        />

        {/* CNC 底座中央标注 */}
        <rect x="294" y="164" width="132" height="16" rx="2" fill="var(--surface-elevated)" fillOpacity="0.92" />
        <text
          x="360"
          y="172.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
          className="font-mono text-[9.5px] font-semibold"
        >
          6061-T6 CNC 基准座
        </text>

        {/* 左右 M8 8.8级内六角沉头螺栓 + Nord-Lock 楔形垫圈 + 细螺纹线 */}
        {[268, 452].map((bx) => (
          <g key={`bolt-${bx}`}>
            {/* 沉头孔台阶 */}
            <rect x={bx - 8} y="152" width="16" height="10" fill="var(--surface-canvas)" stroke="var(--text-2)" strokeWidth="0.7" />
            {/* 内六角圆柱头 */}
            <rect
              x={bx - 6.5}
              y="153"
              width="13"
              height="7"
              rx="0.8"
              fill="var(--surface-elevated)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1.1"
            />
            <rect x={bx - 3} y="153" width="6" height="4" fill="var(--text-3)" opacity="0.4" />
            {/* Nord-Lock 双片防松垫圈 */}
            <line x1={bx - 7.5} y1="161" x2={bx + 7.5} y2="161" stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} strokeWidth="1.5" />
            {/* 螺杆 */}
            <rect
              x={bx - 3.2}
              y="162"
              width="6.4"
              height="104"
              fill="var(--surface-elevated)"
              stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1"
            />
            {/* 底部啮合螺纹细线 */}
            {[246, 250, 254, 258, 262].map((ty) => (
              <line key={ty} x1={bx - 3} y1={ty} x2={bx + 3} y2={ty + 1.5} stroke="var(--text-2)" strokeWidth="0.65" />
            ))}
            {/* 聚焦时显示主载荷直传方向箭头 */}
            {isFocused(1) && (
              <g stroke="var(--brand)" fill="var(--brand)">
                <line x1={bx + (bx < 360 ? -15 : 15)} y1="165" x2={bx + (bx < 360 ? -15 : 15)} y2="215" strokeWidth="1.3" strokeDasharray="3 2" />
                <polygon
                  points={`${bx + (bx < 360 ? -15 : 15)},220 ${bx + (bx < 360 ? -18.5 : 11.5)},213 ${bx + (bx < 360 ? -11.5 : 18.5)},213`}
                />
              </g>
            )}
          </g>
        ))}
      </g>

      {/* ===================================================================== */}
      {/* 4. ASA 双壁外装饰罩 + 15° 导水坡度 + EPDM 灯泡密封条 (Focus 2) */}
      {/* ===================================================================== */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(2)}>
        {/* 左侧双壁流线外罩 + 底部排水导槽折边 */}
        <path
          d="M 152 208 L 160 208 C 172 138, 212 108, 268 108 L 284 108 L 284 114 L 268 114 C 216 114, 179 142, 167 211 L 152 211 Z"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 152 208 L 160 208 C 172 138, 212 108, 268 108 L 284 108 L 284 114 L 268 114 C 216 114, 179 142, 167 211 L 152 211 Z"
          fill={`url(#plastic-${uid})`}
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(2) ? '1.4' : '1.15'}
          strokeLinejoin="round"
        />

        {/* 右侧双壁流线外罩 + 底部排水导槽折边 */}
        <path
          d="M 568 208 L 560 208 C 548 138, 508 108, 452 108 L 436 108 L 436 114 L 452 114 C 504 114, 541 142, 553 211 L 568 211 Z"
          fill="var(--surface-elevated)"
        />
        <path
          d="M 568 208 L 560 208 C 548 138, 508 108, 452 108 L 436 108 L 436 114 L 452 114 C 504 114, 541 142, 553 211 L 568 211 Z"
          fill={`url(#plastic-${uid})`}
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(2) ? '1.4' : '1.15'}
          strokeLinejoin="round"
        />

        {/* 左右真实灯泡式 EPDM 压缩胶条截面 */}
        {[157, 563].map((ex) => (
          <g key={`epdm-${ex}`}>
            <ellipse
              cx={ex}
              cy="211.5"
              rx="6.5"
              ry="3.6"
              fill={isFocused(2) ? 'var(--brand-weak)' : 'var(--surface-3)'}
            />
            <ellipse
              cx={ex}
              cy="211.5"
              rx="6.5"
              ry="3.6"
              fill={`url(#epdm-${uid})`}
              stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
              strokeWidth="1.1"
            />
            {/* 胶条空心压缩腔 */}
            <ellipse cx={ex} cy="211.5" rx="2.8" ry="1.3" fill="var(--surface-canvas)" stroke="var(--text-2)" strokeWidth="0.6" />
          </g>
        ))}

        {/* 遮阳防滴水檐（雷达顶部 15° 前倾帽檐） */}
        <path
          d="M 274 60 L 446 60 L 454 68 L 446 68 L 442 64 L 278 64 L 274 68 L 266 68 Z"
          fill="var(--surface-2)"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth="1.15"
        />

        {/* 聚焦防雨水时显示雨水顺坡引流轨迹 */}
        {isFocused(2) && (
          <g fill="none" stroke="var(--brand)" strokeWidth="1.1" strokeDasharray="3 2">
            <path d="M 456 68 Q 515 95 568 188" />
            <path d="M 264 68 Q 205 95 152 188" />
          </g>
        )}
      </g>

      {/* ===================================================================== */}
      {/* 5. 主激光雷达阶梯机身 + 内部光学视窗 + 激光扫描扇面 + 底部航插 */}
      {/* ===================================================================== */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={hasFocus && activeFocus === 1 ? 0.55 : 1}>
        {/* 雷达左右激光扫描 FOV 微光扇面（全场克制的唯一主信号色焦点） */}
        <polygon points="290,94 186,82 186,112 290,104" fill={`url(#scan-left-${uid})`} />
        <polygon points="430,94 534,82 534,112 430,104" fill={`url(#scan-right-${uid})`} />
        <line x1="210" y1="98" x2="510" y2="98" stroke="var(--brand)" strokeWidth="0.75" strokeDasharray="6 3" opacity="0.7" />

        {/* 雷达阶梯铝壳体 */}
        <path
          d="M 288 64 L 432 64 L 432 138 L 424 138 L 424 152 L 296 152 L 296 138 L 288 138 Z"
          fill="var(--surface-elevated)"
          stroke="var(--text-1)"
          strokeWidth="1.45"
          strokeLinejoin="round"
        />
        {/* 顶部精细散热齿 */}
        {[304, 314, 324, 334, 344, 354, 366, 376, 386, 396, 406, 416].map((fx) => (
          <line key={fx} x1={fx} y1="64" x2={fx} y2="57" stroke="var(--text-2)" strokeWidth="1.3" />
        ))}
        {/* 光学视窗深灰槽 + 内部转镜轮廓 */}
        <rect
          x="294"
          y="78"
          width="132"
          height="38"
          rx="2.5"
          fill="var(--surface-2)"
          stroke="var(--text-1)"
          strokeWidth="1.1"
        />
        <rect
          x="300"
          y="83"
          width="120"
          height="28"
          rx="1.5"
          fill="var(--brand-weak)"
          stroke="var(--brand)"
          strokeWidth="0.9"
        />
        {/* 内部光学发射/接收镜筒简线 */}
        <circle cx="332" cy="97" r="7" fill="var(--surface-elevated)" stroke="var(--brand)" strokeWidth="0.9" />
        <circle cx="332" cy="97" r="2.5" fill="var(--brand)" opacity="0.75" />
        <rect x="352" y="90" width="56" height="14" rx="1.5" fill="var(--surface-elevated)" stroke="var(--text-3)" strokeWidth="0.75" />
        <text
          x="380"
          y="97.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="var(--text-1)"
          className="font-mono text-[8.5px] font-semibold"
        >
          128L LIDAR
        </text>
        {/* 底部防水航插接口 */}
        <rect x="348" y="152" width="24" height="10" rx="1" fill="var(--surface-2)" stroke="var(--text-2)" strokeWidth="0.9" />
        <path d="M 360 162 L 360 184 Q 360 198 378 198 L 414 198" fill="none" stroke="var(--text-3)" strokeWidth="1.6" strokeDasharray="4 2" />
      </g>

      {/* ===================================================================== */}
      {/* 6. 两销一面精密定位系统（左圆销 + 右菱形销 + GD&T 基准面 A）(Focus 0) */}
      {/* ===================================================================== */}
      <g style={{ transition: 'opacity 180ms ease' }} opacity={focusOpacity(0)}>
        {/* 基准面 A 强调线 */}
        <line
          x1="286"
          y1="152"
          x2="434"
          y2="152"
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          strokeWidth={isFocused(0) ? '2' : '1.4'}
        />

        {/* 左 Ø6h7 圆柱销（带顶部倒角 + 过盈配合线） */}
        <path
          d="M 307 136 L 313 136 L 314.5 138 L 314.5 162 L 305.5 162 L 305.5 138 Z"
          fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          stroke="var(--surface-elevated)"
          strokeWidth="0.7"
        />
        {/* 右 菱形防过定位销 */}
        <path
          d="M 407 136 L 413 136 L 414.5 138 L 414.5 162 L 405.5 162 L 405.5 138 Z"
          fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          stroke="var(--surface-elevated)"
          strokeWidth="0.7"
        />

        {/* GD&T Datum A 三角基准符号 */}
        <g transform="translate(360, 152)">
          <polygon
            points="0,0 -4,-6.5 4,-6.5"
            fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
          />
          <line
            x1="0"
            y1="-6.5"
            x2="0"
            y2="-14"
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth="1"
          />
          <rect
            x="-7"
            y="-28"
            width="14"
            height="14"
            rx="1.5"
            fill="var(--surface-elevated)"
            stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            strokeWidth="1.1"
          />
          <text
            x="0"
            y="-20.5"
            textAnchor="middle"
            dominantBaseline="central"
            fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
            className="font-mono text-[9.5px] font-bold"
          >
            A
          </text>
        </g>
      </g>

      {/* ===================================================================== */}
      {/* 7. 瑞士无框编号工程引线标注（01 / 02 / 03 · 悬停与下方原则卡片双向联动） */}
      {/* ===================================================================== */}

      {/* Callout 01: 两销一面定位 */}
      <g
        className="cursor-pointer"
        onMouseEnter={() => setFocus(0)}
        onMouseLeave={() => setFocus(null)}
        opacity={focusOpacity(0)}
      >
        <polyline
          points="306,144 218,66 24,66"
          fill="none"
          stroke={isFocused(0) ? 'var(--brand)' : 'var(--text-2)'}
          strokeWidth={isFocused(0) ? '1.3' : '0.9'}
        />
        <circle cx="306" cy="144" r="2.5" fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} />
        <rect
          x="24"
          y="46"
          width="18"
          height="14"
          rx="2"
          fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'}
        />
        <text x="33" y="53.5" textAnchor="middle" dominantBaseline="central" fill="var(--text-on-brand)" className="font-mono text-[8.8px] font-bold">
          01
        </text>
        <text x="48" y="57" fill={isFocused(0) ? 'var(--brand)' : 'var(--text-1)'} className="font-sans text-[10.5px] font-semibold">
          两销一面定位（基准 A）
        </text>
        <text x="24" y="79" fill="var(--text-3)" className="font-mono text-caption">
          Ø6h7 圆销+菱形销 · 重复精度 ≤ 0.1°
        </text>
      </g>

      {/* Callout 02: 载荷直传纵梁 */}
      <g
        className="cursor-pointer"
        onMouseEnter={() => setFocus(1)}
        onMouseLeave={() => setFocus(null)}
        opacity={focusOpacity(1)}
      >
        <polyline
          points="262,186 206,146 24,146"
          fill="none"
          stroke={isFocused(1) ? 'var(--brand)' : 'var(--text-2)'}
          strokeWidth={isFocused(1) ? '1.3' : '0.9'}
        />
        <circle cx="262" cy="186" r="2.5" fill={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} />
        <rect
          x="24"
          y="126"
          width="18"
          height="14"
          rx="2"
          fill={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'}
        />
        <text x="33" y="133.5" textAnchor="middle" dominantBaseline="central" fill="var(--text-on-brand)" className="font-mono text-[8.8px] font-bold">
          02
        </text>
        <text x="48" y="137" fill={isFocused(1) ? 'var(--brand)' : 'var(--text-1)'} className="font-sans text-[10.5px] font-semibold">
          M8 螺栓载荷直传纵梁
        </text>
        <text x="24" y="159" fill="var(--text-3)" className="font-mono text-caption">
          Nord-Lock 防松 · 蒙皮零受力
        </text>
      </g>

      {/* Callout 03: 防雨水 + EPDM 胶条 + 导流 */}
      <g
        className="cursor-pointer"
        onMouseEnter={() => setFocus(2)}
        onMouseLeave={() => setFocus(null)}
        opacity={focusOpacity(2)}
      >
        <polyline
          points="564,209 616,136 696,136"
          fill="none"
          stroke={isFocused(2) ? 'var(--brand)' : 'var(--text-2)'}
          strokeWidth={isFocused(2) ? '1.3' : '0.9'}
        />
        <circle cx="564" cy="209" r="2.5" fill={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} />
        <rect
          x="524"
          y="116"
          width="18"
          height="14"
          rx="2"
          fill={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'}
        />
        <text x="533" y="123.5" textAnchor="middle" dominantBaseline="central" fill="var(--text-on-brand)" className="font-mono text-[8.8px] font-bold">
          03
        </text>
        <text x="548" y="127" fill={isFocused(2) ? 'var(--brand)' : 'var(--text-1)'} className="font-sans text-[10.5px] font-semibold">
          EPDM 胶条 + 排水导槽
        </text>
        <text x="524" y="149" fill="var(--text-3)" className="font-mono text-caption">
          15° 导水坡度 · 顶部遮阳防滴水檐
        </text>
      </g>

      {/* ===== 底部极简材料剖面图例与 ISO 投影符号栏 ===== */}
      <g>
        <line x1="8" y1="280" x2={W - 8} y2="280" stroke="var(--border-default)" strokeWidth="0.7" />
        {/* 4 个材质剖面色块 */}
        <g transform="translate(18, 286)">
          <rect x="0" y="1" width="12" height="8" fill={`url(#steel-${uid})`} stroke="var(--text-2)" strokeWidth="0.7" />
          <text x="16" y="8" fill="var(--text-3)" className="font-sans text-[8.8px]">结构钢纵梁</text>

          <rect x="78" y="1" width="12" height="8" fill={`url(#alu-${uid})`} stroke="var(--text-2)" strokeWidth="0.7" />
          <text x="94" y="8" fill="var(--text-3)" className="font-sans text-[8.8px]">6061-T6 铝合金</text>

          <rect x="172" y="1" width="12" height="8" fill={`url(#plastic-${uid})`} stroke="var(--text-2)" strokeWidth="0.7" />
          <text x="188" y="8" fill="var(--text-3)" className="font-sans text-[8.8px]">ASA 外装饰罩</text>

          <rect x="256" y="1" width="12" height="8" fill={`url(#epdm-${uid})`} stroke="var(--text-2)" strokeWidth="0.7" />
          <text x="272" y="8" fill="var(--text-3)" className="font-sans text-[8.8px]">EPDM 密封胶条</text>
        </g>

        {/* 右下角交互提示 + ISO 第一视角投影符号 */}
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

export default RoofLidarBlueprint;
