// 板材按洞口分块，3D 和剖面共用同一组实体。尺寸均相对内厢原点，单位 mm。
import { getStaticClearUv, resolveLeafWidths } from './doorKinematics';
import type { CargoScheme, ResolvedBoxGeometry, WallFace } from './types';

interface Rect { uMin: number; uMax: number; vMin: number; vMax: number }
function subtract(panel: Rect, cut: Rect): Rect[] {
  const lo = Math.max(panel.uMin, cut.uMin);
  const hi = Math.min(panel.uMax, cut.uMax);
  const bottom = Math.max(panel.vMin, cut.vMin);
  const top = Math.min(panel.vMax, cut.vMax);
  if (lo >= hi || bottom >= top) return [panel];
  return [
    { ...panel, uMax: lo },
    { ...panel, uMin: hi },
    { ...panel, uMin: lo, uMax: hi, vMax: bottom },
    { ...panel, uMin: lo, uMax: hi, vMin: top },
  ].filter(r => r.uMax > r.uMin && r.vMax > r.vMin);
}

export function buildPanels(scheme: CargoScheme, geo: ResolvedBoxGeometry) {
  const { length: L, width: W, height: H } = geo.inner;
  const t = geo.thickness;
  const roofCuts: Rect[] = [];
  const faces: WallFace[] = ['front', 'rear', 'left', 'right', 'roof'];
  return faces.flatMap(face => {
    const side = face === 'left' || face === 'right';
    const roof = face === 'roof';
    const base = {
      uMin: side ? 0 : roof ? -t.front : -t.left,
      uMax: side ? L : roof ? L + t.rear : W + t.right,
      vMin: roof ? -t.left : 0, vMax: roof ? W + t.right : H,
    };
    let wall = [base];
    const frames: Rect[] = [];
    for (const door of scheme.doors.filter(d => d.face === face)) {
      const { struct, clear, widthMm } = getStaticClearUv(door, geo);
      const wing = side && door.doorType === 'gullwing';
      if (wing) {
        struct.vMax = clear.vMax = H;
        let u = clear.uMin;
        resolveLeafWidths(door, widthMm).forEach((width, i) => {
          const depth = door.leaves[i].roofParticipationMm ?? 450;
          const edge = face === 'left' ? -t.left : W + t.right;
          roofCuts.push({ uMin: u, uMax: u + width,
            vMin: face === 'left' ? edge : edge - depth,
            vMax: face === 'left' ? edge + depth : edge });
          u += width;
        });
      }
      wall = wall.flatMap(r => subtract(r, struct));
      frames.push(...subtract(struct, clear));
    }
    if (roof) for (const cut of roofCuts) wall = wall.flatMap(r => subtract(r, cut));
    const start = { front: -t.front, rear: L, left: -t.left, right: W, roof: H }[face];
    return [...wall, ...frames].map(({ uMin, uMax, vMin, vMax }, i) => ({
      face, frame: i >= wall.length,
      minX: side || roof ? uMin : start, maxX: side || roof ? uMax : start + t[face],
      minY: side ? start : roof ? vMin : uMin, maxY: side ? start + t[face] : roof ? vMax : uMax,
      minZ: roof ? H : vMin, maxZ: roof ? H + t.roof : vMax,
    }));
  });
}
