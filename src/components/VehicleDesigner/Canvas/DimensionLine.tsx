interface DimensionLineProps {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  text?: string;
  offset?: number;
  vertical?: boolean;
  color?: string;
  bgColor?: string;
  isOverall?: boolean;
  showDimensions?: boolean;
}

const DimensionLine = ({
  x1,
  y1,
  x2,
  y2,
  text,
  offset = 20,
  vertical = false,
  color = 'var(--text-2)',
  bgColor = 'var(--surface-canvas)',
  isOverall = false,
  showDimensions = true,
}: DimensionLineProps) => {
  if (!showDimensions || Number.isNaN(x1) || Number.isNaN(x2) || Number.isNaN(y1) || Number.isNaN(y2)) {
    return null;
  }
  const nx = vertical ? offset : 0;
  const ny = vertical ? 0 : offset;
  const dx1 = x1 + nx;
  const dy1 = y1 + ny;
  const dx2 = x2 + nx;
  const dy2 = y2 + ny;

  // 延长线微小超出量（4px）与起止点留白（2px），符合 ISO/DIN 工程制图规范
  const extSign = offset >= 0 ? 1 : -1;
  const extGap = offset === 0 ? 0 : 2.5 * extSign;
  const extOver = offset === 0 ? 0 : 4 * extSign;

  const midX = (dx1 + dx2) / 2;
  const midY = (dy1 + dy2) / 2;
  const strokeW = isOverall ? 1.25 : 0.9;
  const label = text || '';
  const estWidth = Math.max(28, label.length * 6.4 + 10);

  // 箭头朝向根据端点顺序自适应
  const dirX = dx2 >= dx1 ? 1 : -1;
  const dirY = dy2 >= dy1 ? 1 : -1;

  return (
    <g style={{ stroke: color, fill: color }}>
      {/* 尺寸界线（实细线，符合工程图纸规范） */}
      {offset !== 0 && (
        <>
          <line
            x1={vertical ? x1 + extGap : x1}
            y1={vertical ? y1 : y1 + extGap}
            x2={vertical ? dx1 + extOver : dx1}
            y2={vertical ? dy1 : dy1 + extOver}
            strokeWidth={0.65}
            opacity={0.45}
          />
          <line
            x1={vertical ? x2 + extGap : x2}
            y1={vertical ? y2 : y2 + extGap}
            x2={vertical ? dx2 + extOver : dx2}
            y2={vertical ? dy2 : dy2 + extOver}
            strokeWidth={0.65}
            opacity={0.45}
          />
        </>
      )}

      {/* 主尺寸线 */}
      <line x1={dx1} y1={dy1} x2={dx2} y2={dy2} strokeWidth={strokeW} />

      {/* 细长工程实心箭头（6.5 × 3.6） */}
      {vertical ? (
        <>
          <polygon
            points={`${dx1},${dy1} ${dx1 - 2},${dy1 + 6 * dirY} ${dx1 + 2},${dy1 + 6 * dirY}`}
            stroke="none"
          />
          <polygon
            points={`${dx2},${dy2} ${dx2 - 2},${dy2 - 6 * dirY} ${dx2 + 2},${dy2 - 6 * dirY}`}
            stroke="none"
          />
        </>
      ) : (
        <>
          <polygon
            points={`${dx1},${dy1} ${dx1 + 6 * dirX},${dy1 - 2} ${dx1 + 6 * dirX},${dy1 + 2}`}
            stroke="none"
          />
          <polygon
            points={`${dx2},${dy2} ${dx2 - 6 * dirX},${dy2 - 2} ${dx2 - 6 * dirX},${dy2 + 2}`}
            stroke="none"
          />
        </>
      )}

      {/* 断线留白数字标牌 */}
      {label && (
        <>
          <rect
            x={midX - estWidth / 2}
            y={midY - 7.5}
            width={estWidth}
            height={15}
            fill={bgColor}
            stroke="none"
            rx={2}
          />
          <text
            x={midX}
            y={midY + 3.2}
            textAnchor="middle"
            stroke="none"
            className="font-mono text-caption"
            style={{
              fontWeight: isOverall ? 700 : 500,
            }}
          >
            {label}
          </text>
        </>
      )}
    </g>
  );
};

export default DimensionLine;
