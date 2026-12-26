import type { DockFitScenario, TailgateParams, Vec3Tuple } from './types';

export function shoulderGap(s: DockFitScenario) {
  return s.bay.shoulderGapMm ?? (s.deck.widthMm ?? 1900) + 50;
}
export function cutSides(t: TailgateParams) {
  const active = t.notchShape && t.notchShape !== 'none';
  return [
    { label: '左', sign: 1, w: active ? (t.leftCutMm ?? 0) : 0, d: active ? (t.leftDepthMm ?? 0) : 0 },
    { label: '右', sign: -1, w: active ? (t.rightCutMm ?? 0) : 0, d: active ? (t.rightDepthMm ?? 0) : 0 },
  ];
}
export function invalidCut(t: TailgateParams) {
  const [a, b] = cutSides(t);
  if (a.w + b.w >= (t.widthMm ?? 1840)) return '左右缺口总宽必须小于尾板宽度';
  for (const side of [a, b]) {
    if (side.d >= (t.lengthMm ?? 1500)) return side.label + '侧缺口深度必须小于板长';
    if (Boolean(side.w) !== Boolean(side.d)) return side.label + '侧宽度和深度须同时填写或同时归零';
  }
}
export function tipBounds(t: TailgateParams) {
  const half = (t.widthMm ?? 1840) / 2;
  const [a, b] = cutSides(t);
  return invalidCut(t) ? { lo: -half, hi: half } : { lo: -half + b.w, hi: half - a.w };
}
export function ribConflicts(t: TailgateParams) {
  return t.ribs.filter((r) =>
    cutSides(t).some(({ sign, w, d }) => {
      const fromTip = Math.max(0, (t.lengthMm ?? 1500) - r.xEndFromRootMm);
      if (fromTip >= d || !w) return false;
      const cut = t.notchShape === 'diagonal' ? w * (1 - fromTip / d) : w;
      return sign * r.yCenterMm + r.widthMm / 2 > (t.widthMm ?? 1840) / 2 - cut;
    }),
  );
}

// 局部 X 从 -板长到 0。分段后侧边、下表面都为平面，八点顺序与 OBB 一致。
export function gateSections(t: TailgateParams) {
  const L = t.lengthMm ?? 1500,
    h = (t.widthMm ?? 1840) / 2,
    T = t.thicknessMm ?? 42;
  const tip = Math.max(4, Math.min(t.bevelTipThicknessMm, T));
  const bevel = T - tip < 1 ? 0 : Math.min(t.bevelLengthMm, L * 0.4);
  const sides = cutSides(t);
  const breaks = [...new Set([0, L, ...sides.map((s) => s.d), bevel >= 1 ? bevel : 0])].sort((a, b) => a - b);
  return breaks.slice(1).map((end, i) => {
    const start = breaks[i];
    const points = (u: number, top: boolean): Vec3Tuple[] => {
      const [left, right] = sides.map(({ d, w }) =>
        start >= d ? 0 : t.notchShape === 'diagonal' ? w * (1 - u / d) : w,
      );
      const z = top ? 0 : -(u < bevel && bevel >= 1 ? tip + ((T - tip) * u) / bevel : T);
      return [
        [u - L, -h + right, z],
        [u - L, h - left, z],
      ];
    };
    const vertices: Vec3Tuple[] = [];
    for (const top of [false, true]) {
      const [a, b] = points(start, top),
        [c, d] = points(end, top);
      vertices.push(a, c, d, b);
    }
    return vertices;
  });
}
