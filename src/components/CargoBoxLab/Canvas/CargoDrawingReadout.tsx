import { RightOutlined } from '@ant-design/icons';
import { computeSectionSlice, type AxisKey, type CargoScheme, type CargoViewMode,
  type ResolvedBoxGeometry, type SliceState } from '../../../utils/cargoBox';
import { mm } from '../../../utils/cargoBox/dimensionLines';
import { sectionRange } from '../../../utils/cargoBox/drawing';

interface Props {
  view: 'summary' | `section_${AxisKey}`;
  scheme: CargoScheme;
  boxGeo: ResolvedBoxGeometry;
  slice: SliceState;
  onView?: (view: CargoViewMode) => void;
}

const planes = {
  x: { label: '横剖', span: '宽 × 高' },
  y: { label: '纵剖', span: '长 × 高' },
  z: { label: '水平剖', span: '长 × 宽' },
};

export function CargoDrawingReadout({ view, scheme, boxGeo, slice, onView }: Props) {
  const preset = scheme.annotationPreset;
  const detail = preset === 'detailed' || preset === 'custom';
  const position = (axis: AxisKey) => sectionRange(scheme, boxGeo, axis, slice).position;
  if (view === 'summary') {
    return (
      <nav className="cargo-sheet-index" aria-label="查看单张剖面">
        {(['x', 'y', 'z'] as const).map(axis => (
          <button key={axis} type="button" onClick={() => onView?.(`section_${axis}`)}>
            <strong>{planes[axis].label}</strong>
            {preset !== 'clean' && <span>{axis.toUpperCase()} = {mm(position(axis))} mm</span>}
            <RightOutlined />
          </button>
        ))}
      </nav>
    );
  }
  if (preset === 'clean') return null;
  const axis = view.slice(-1) as AxisKey;
  const sec = computeSectionSlice(scheme, boxGeo, axis, position(axis));
  return (
    <section className="cargo-section-readout" aria-label="当前截面读数">
      <h3>{planes[axis].label} · {axis.toUpperCase()} = {mm(sec.positionMm)} mm</h3>
      <dl>
        <div><dt>截面{planes[axis].span}</dt><dd>{mm(sec.widthMm)} × {mm(sec.heightMm)} mm</dd></div>
        <div><dt>主通道净距</dt><dd>{mm(sec.minSpanU)} / {mm(sec.minSpanV)} mm</dd></div>
        {detail && <>
          <div><dt>截面毛面积</dt><dd>{sec.grossAreaM2.toFixed(3)} m²</dd></div>
          <div><dt>构件占用</dt><dd>{sec.occupiedAreaM2.toFixed(3)} m²</dd></div>
          <div><dt>净剩面积</dt><dd>{sec.netAreaM2.toFixed(3)} m²</dd></div>
          {sec.occupiedRects.length > 0 && (
            <div><dt>相交构件</dt><dd>{[...new Set(sec.occupiedRects.map(r => r.label))].join('、')}</dd></div>
          )}
        </>}
      </dl>
    </section>
  );
}
