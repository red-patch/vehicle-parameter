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
  color = '#64748B',
  bgColor = '#FFFFFF',
  isOverall = false,
  showDimensions = true,
}: DimensionLineProps) => {
  if (!showDimensions || Number.isNaN(x1) || Number.isNaN(x2) || Number.isNaN(y1) || Number.isNaN(y2)) {
    return null;
  }
  const nx = vertical ? offset : 0;
  const ny = vertical ? 0 : offset;
  const midX = (x1 + x2) / 2 + nx;
  const midY = (y1 + y2) / 2 + ny;
  const strokeW = isOverall ? 1.8 : 1.1;
  const label = text || '';
  const estWidth = Math.max(24, label.length * 6.8 + 8);

  return (
    <g style={{ stroke: color, fill: color }}>
      <line
        x1={x1}
        y1={y1}
        x2={x1 + nx}
        y2={y1 + ny}
        strokeWidth={0.7}
        strokeDasharray="2,2"
        opacity={0.45}
      />
      <line
        x1={x2}
        y1={y2}
        x2={x2 + nx}
        y2={y2 + ny}
        strokeWidth={0.7}
        strokeDasharray="2,2"
        opacity={0.45}
      />
      <line x1={x1 + nx} y1={y1 + ny} x2={x2 + nx} y2={y2 + ny} strokeWidth={strokeW} />
      <path
        d={`M ${x1 + nx} ${y1 + ny} l ${vertical ? -2.5 : -4} ${vertical ? -4 : 2.5} l ${vertical ? 5 : 0} ${vertical ? 0 : -5} z`}
        stroke="none"
      />
      <path
        d={`M ${x2 + nx} ${y2 + ny} l ${vertical ? -2.5 : 4} ${vertical ? 4 : -2.5} l ${vertical ? 5 : 0} ${vertical ? 0 : 5} z`}
        stroke="none"
      />
      {label && (
        <>
          <rect
            x={midX - estWidth / 2}
            y={midY - 8.5}
            width={estWidth}
            height={16}
            fill={bgColor}
            stroke="none"
            rx={3}
          />
          <text
            x={midX}
            y={midY + 3.5}
            textAnchor="middle"
            stroke="none"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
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
