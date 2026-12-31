import { mm, type Draft } from './dimensionLines';
import { isFaceLocked, isFaceUncertain, isParamLocked, isParamUncertain } from './paramCertainty';
import type { CargoScheme, DoorOpening, ResolvedBoxGeometry, SectionResult } from './types';
import type { getStaticClearUv } from './doorKinematics';

type Opening = DoorOpening & ReturnType<typeof getStaticClearUv>;
type Chain = { label: string; length: number; spans: [number, number][] };

// 沿限制测线和各构件中心取样，去除相同的尺寸链。区间裁剪到当前仓。
export function sectionChains(s: SectionResult, doors: Opening[], geo: ResolvedBoxGeometry) {
  const rows: Chain[] = [];
  for (const vertical of [false, true]) {
    const length = vertical ? s.heightMm : s.widthMm;
    const boxes = s.occupiedRects.map((r) => {
      const a = r.uMin - s.uOrigin,
        b = r.uMax - s.uOrigin,
        c = r.vMin - s.vOrigin,
        d = r.vMax - s.vOrigin;
      return vertical ? [c, d, a, b] : [a, b, c, d];
    });
    const seen = new Set<string>();
    const samples = [(vertical ? s.channelV : s.channelU).at, ...boxes.map((b) => (b[2] + b[3]) / 2)];
    for (const at of samples) {
      const spans = boxes
        .filter((b) => b[2] <= at && at <= b[3])
        .map(([a, b]): [number, number] => [a, b])
        .sort((a, b) => a[0] - b[0]);
      const key = JSON.stringify(spans);
      if (!spans.length || seen.has(key)) continue;
      seen.add(key);
      const label = vertical ? (s.axis === 'z' ? '左 → 右' : '底 → 顶') : s.axis === 'x' ? '左 → 右' : '前 → 后';
      const axis = vertical ? (s.axis === 'x' ? 'Y' : 'X') : s.axis === 'z' ? 'Y' : 'Z';
      rows.push({ label: label + '   ' + axis + '=' + mm(at + (vertical ? s.uOrigin : s.vOrigin)), length, spans });
    }
  }
  if (s.axis === 'z')
    for (const face of ['left', 'right']) {
      const spans = doors
        .filter((d) => d.face === face && d.struct.vMin <= s.positionMm && d.struct.vMax >= s.positionMm)
        .map((d): [number, number] => [d.struct.uMin - s.uOrigin, d.struct.uMax - s.uOrigin])
        .filter(([a, b]) => a < s.widthMm && b > 0);
      if (spans.length) rows.push({ label: (face === 'left' ? '左' : '右') + '侧结构洞口', length: s.widthMm, spans });
    }
  if (s.axis !== 'z')
    for (const d of doors) {
      const side = d.face === 'left' || d.face === 'right';
      if (d.face === 'roof' || side !== (s.axis === 'x') || s.positionMm < d.clear.uMin || s.positionMm > d.clear.uMax)
        continue;
      if (d.face === 'rear' && s.uOrigin + s.widthMm < geo.inner.length) continue;
      if (d.face === 'front' && s.uOrigin > 0) continue;
      const sill = d.frame.sillHeightMm;
      const sillTag = sill < 0 ? `门檐 -${mm(Math.abs(sill))}` : sill > 0 ? `门槛 +${mm(sill)}` : '槛';
      rows.push({ label: `${d.code}   ${sillTag} / 净高 / 顶`, length: s.heightMm, spans: [[d.clear.vMin, d.clear.vMax]] });
    }
  return rows;
}

export function drawChains(
  d: Draft,
  rows: Chain[],
  y: number,
  s: SectionResult,
  geo: ResolvedBoxGeometry,
  wide: boolean,
  scheme?: CargoScheme,
) {
  const t = geo.thickness;
  const mark = (face: 'front' | 'rear' | 'left' | 'right' | 'floor' | 'roof') =>
    isFaceUncertain(scheme, face) ? '?' : isFaceLocked(scheme, face) ? '[锁]' : '';
  const edges =
    s.axis === 'x'
      ? `左 ${t.left}${mark('left')}   右 ${t.right}${mark('right')}`
      : [
          s.uOrigin === 0 ? `前 ${t.front}${mark('front')}` : '',
          s.uOrigin + s.widthMm === geo.inner.length ? `后 ${t.rear}${mark('rear')}` : '',
        ].join('   ');
  const floorMark = isParamUncertain(scheme, 'box.floorHeightMm')
    ? '?'
    : isParamLocked(scheme, 'box.floorHeightMm')
      ? '[锁]'
      : '';
  const levels =
    s.axis === 'z'
      ? `左 ${t.left}${mark('left')}   右 ${t.right}${mark('right')}`
      : `底 ${t.floor}${mark('floor')}   顶 ${t.roof}${mark('roof')}   货台 ${mm(geo.floorHeightMm)}${floorMark}`;
  const headerText = '板厚    ' + edges + '   ' + levels;
  const headerHasUnc = headerText.includes('?');
  const headerHasLocked = headerText.includes('[锁]');
  d.path(`M42 ${y - 28}H${wide ? 1218 : 922}`, d.pal.gridMajor);
  d.text(42, y, headerText, 16, headerHasUnc ? d.pal.warnStroke : headerHasLocked ? d.pal.doorSelected : d.pal.dimLine);
  d.text(wide ? 1218 : 922, y, '截面   ' + mm(s.widthMm) + ' × ' + mm(s.heightMm), 16, d.pal.dimLine, 'end');
  let baseline = y + 10;
  for (const { label, length, spans } of rows) {
    const ends = [...new Set([0, length, ...spans.flat().filter((x) => x > 0 && x < length)])].sort((a, b) => a - b);
    const X = (a: number) => 225 + ((wide ? 972 : 675) * a) / Math.max(1, length);
    const lanes: number[] = [];
    baseline += 34;
    d.text(42, baseline, label, 15, d.pal.dimLine, 'start', 500, 160);
    for (let i = 1; i < ends.length; i++) {
      const a = ends[i - 1],
        b = ends[i],
        x = X(a),
        w = X(b) - x,
        mid = x + w / 2;
      const occupied = spans.some(([l, r]) => l < b && r > a);
      const color = occupied ? d.pal.memberRail : d.pal.dimLine;
      if (occupied) d.rect(x, baseline - 3, w, 6, d.pal.memberRailFill);
      d.path(`M${x} ${baseline}h${w} M${x} ${baseline - 6}v12 M${x + w} ${baseline - 6}v12`, color, '', 1.4);
      const value = String(mm(b - a));
      const half = value.length * 5 + 5;
      let lane = 0;
      while (lanes[lane] > mid - half) lane++;
      lanes[lane] = mid + half;
      if (lane) d.path(`M${mid} ${baseline}v${lane * 19 - 4}`, color);
      d.text(mid, baseline + (lane ? lane * 19 + 9 : -6), value, 15, color, 'middle', 600);
    }
    if (lanes.length > 1) baseline += lanes.length * 19;
  }
  return baseline;
}
