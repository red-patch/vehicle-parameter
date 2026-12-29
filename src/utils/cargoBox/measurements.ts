// 货箱内部空间计算内核：精确并集容积、六口径测量、主通道最小净距、局部瓶颈归因、三向剖切与最大可容纳长方体
// 纯 TS，零 Three.js / React 依赖

import type { Aabb3, Vec3Tuple } from '../geometry3d/types';
import type {
  AxisKey,
  CargoScheme,
  InternalMember,
  MaxCuboidResult,
  MeasurementConfig,
  MeasurementLineResult,
  MeasurementReport,
  NarrowestBottleneck,
  ResolvedBoxGeometry,
  SectionResult,
  VolumeDeductionItem,
  VolumeRowResult,
} from './types';

export interface ExpandedSolid {
  memberId: string;
  label: string;
  kind: InternalMember['kind'];
  aabb: Aabb3;
  isIrregular: boolean;
  slopeCutMm?: number;
}

/** 将内部构件（含 count 多排重复、通长随动、左右对称及内置卷帘卷筒）展开为与内腔相交的矩形 AABB 列表 */
export function expandInternalSolids(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
): ExpandedSolid[] {
  const solids: ExpandedSolid[] = [];
  const L = boxGeo.inner.length;
  const W = boxGeo.inner.width;
  const H = boxGeo.inner.height;

  const clipToInner = (a: Aabb3): Aabb3 | null => {
    const minX = Math.max(0, a.minX);
    const maxX = Math.min(L, a.maxX);
    const minY = Math.max(0, a.minY);
    const maxY = Math.min(W, a.maxY);
    const minZ = Math.max(0, a.minZ);
    const maxZ = Math.min(H, a.maxZ);
    if (maxX <= minX + 1e-6 || maxY <= minY + 1e-6 || maxZ <= minZ + 1e-6) return null;
    return { minX, maxX, minY, maxY, minZ, maxZ };
  };

  // 注意：m.hidden === true 仅隐藏渲染，不改变测量结果！
  for (const m of scheme.members) {
    let x0 = m.xStartMm;
    let x1 = m.xEndMm;
    if (m.xBinding === 'full_length') {
      x0 = 0;
      x1 = L;
    } else if (m.xBinding === 'flush_front') {
      const span = Math.max(0, m.xEndMm - m.xStartMm);
      x0 = 0;
      x1 = span;
    } else if (m.xBinding === 'flush_rear') {
      const span = Math.max(0, m.xEndMm - m.xStartMm);
      x1 = L;
      x0 = Math.max(0, L - span);
    }

    const count = Math.max(1, Math.floor(m.count ?? 1));
    const gap = Math.max(0, m.verticalGapMm ?? 0);

    for (let i = 0; i < count; i++) {
      const z0 = m.zBottomMm + i * (m.heightMm + gap);
      const z1 = z0 + m.heightMm;

      const pushY = (suffix: string, y0: number, y1: number) => {
        const clipped = clipToInner({ minX: x0, maxX: x1, minY: y0, maxY: y1, minZ: z0, maxZ: z1 });
        if (!clipped) return;
        solids.push({
          memberId: m.id,
          label: `${m.label}${suffix}`,
          kind: m.kind,
          aabb: clipped,
          isIrregular: Boolean(m.isIrregular || m.kind === 'sloped_prism'),
          slopeCutMm: m.slopeCutMm,
        });
      };

      if (m.side === 'left') {
        pushY(count > 1 ? `#${i + 1}` : '', 0, m.depthMm);
      } else if (m.side === 'right') {
        pushY(count > 1 ? `#${i + 1}` : '', W - m.depthMm, W);
      } else if (m.side === 'both') {
        pushY(count > 1 ? `左#${i + 1}` : '(左)', 0, m.depthMm);
        pushY(count > 1 ? `右#${i + 1}` : '(右)', W - m.depthMm, W);
      } else if (m.side === 'center') {
        const y0 = (W - m.depthMm) / 2;
        pushY(count > 1 ? `#${i + 1}` : '', y0, y0 + m.depthMm);
      } else {
        pushY(count > 1 ? `#${i + 1}` : '', m.yStartMm, m.yEndMm);
      }
    }
  }

  // 内置顶挂卷帘门卷筒箱作为固定内部构件参与扣除
  for (const door of scheme.doors) {
    if (door.doorType !== 'roller') continue;
    const leaf = door.leaves[0];
    if (!leaf?.rollerHousing || leaf.rollerHousing.type !== 'internal_top') continue;
    const d = Math.max(0, leaf.rollerHousing.depthMm);
    const h = Math.max(0, leaf.rollerHousing.heightMm);
    let aabb: Aabb3 | null = null;
    if (door.face === 'rear') {
      aabb = clipToInner({ minX: L - d, maxX: L, minY: 0, maxY: W, minZ: H - h, maxZ: H });
    } else if (door.face === 'front') {
      aabb = clipToInner({ minX: 0, maxX: d, minY: 0, maxY: W, minZ: H - h, maxZ: H });
    } else if (door.face === 'right') {
      aabb = clipToInner({ minX: 0, maxX: L, minY: W - d, maxY: W, minZ: H - h, maxZ: H });
    } else if (door.face === 'left') {
      aabb = clipToInner({ minX: 0, maxX: L, minY: 0, maxY: d, minZ: H - h, maxZ: H });
    }
    if (aabb) {
      solids.push({
        memberId: `roller-drum-${door.id}`,
        label: `${door.code} 内置卷筒箱`,
        kind: 'roof_beam',
        aabb,
        isIrregular: false,
      });
    }
  }

  return solids;
}

/** 根据测量范围返回选定仓的边界 */
export function resolveScopeBounds(
  boxGeo: ResolvedBoxGeometry,
  scopeId: string,
): { bounds: Aabb3; label: string } {
  const comps = boxGeo.inner && scopeId !== 'all' ? scopeId : 'all';
  if (comps === 'all') {
    return { bounds: { ...boxGeo.innerAabb }, label: '全厢' };
  }
  return { bounds: { ...boxGeo.innerAabb }, label: scopeId };
}

export function resolveSchemeScope(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
): { bounds: Aabb3; label: string } {
  const scopeId = scheme.measurement.scopeId;
  if (scopeId === 'all' || !scheme.box.compartments?.length) {
    return { bounds: { ...boxGeo.innerAabb }, label: '全厢' };
  }
  const hit = scheme.box.compartments.find((c) => c.id === scopeId);
  if (!hit) return { bounds: { ...boxGeo.innerAabb }, label: '全厢' };
  return {
    bounds: {
      minX: Math.max(0, hit.xStartMm),
      maxX: Math.min(boxGeo.inner.length, hit.xEndMm),
      minY: 0,
      maxY: boxGeo.inner.width,
      minZ: 0,
      maxZ: boxGeo.inner.height,
    },
    label: hit.label,
  };
}

function uniqueSortedCoords(vals: number[]): number[] {
  const sorted = [...vals].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1] > 1e-6) {
      out.push(v);
    }
  }
  return out;
}

function clipSolidsToScope(solids: ExpandedSolid[], scope: Aabb3): ExpandedSolid[] {
  const out: ExpandedSolid[] = [];
  for (const s of solids) {
    const minX = Math.max(scope.minX, s.aabb.minX);
    const maxX = Math.min(scope.maxX, s.aabb.maxX);
    const minY = Math.max(scope.minY, s.aabb.minY);
    const maxY = Math.min(scope.maxY, s.aabb.maxY);
    const minZ = Math.max(scope.minZ, s.aabb.minZ);
    const maxZ = Math.min(scope.maxZ, s.aabb.maxZ);
    if (maxX > minX + 1e-6 && maxY > minY + 1e-6 && maxZ > minZ + 1e-6) {
      out.push({ ...s, aabb: { minX, maxX, minY, maxY, minZ, maxZ } });
    }
  }
  return out;
}

/** 精确计算所有矩形实体并集体积（mm³），重叠部分只扣一次 */
export function computeUnionVolumeMm3(solids: ExpandedSolid[]): number {
  if (solids.length === 0) return 0;
  const xs = uniqueSortedCoords(solids.flatMap((s) => [s.aabb.minX, s.aabb.maxX]));
  const ys = uniqueSortedCoords(solids.flatMap((s) => [s.aabb.minY, s.aabb.maxY]));
  const zs = uniqueSortedCoords(solids.flatMap((s) => [s.aabb.minZ, s.aabb.maxZ]));
  let total = 0;

  for (let ix = 0; ix < xs.length - 1; ix++) {
    const xm = (xs[ix] + xs[ix + 1]) / 2;
    const dx = xs[ix + 1] - xs[ix];
    const xSolids = solids.filter((s) => s.aabb.minX <= xm && s.aabb.maxX >= xm);
    if (xSolids.length === 0) continue;
    for (let iy = 0; iy < ys.length - 1; iy++) {
      const ym = (ys[iy] + ys[iy + 1]) / 2;
      const dy = ys[iy + 1] - ys[iy];
      const xySolids = xSolids.filter((s) => s.aabb.minY <= ym && s.aabb.maxY >= ym);
      if (xySolids.length === 0) continue;
      for (let iz = 0; iz < zs.length - 1; iz++) {
        const zm = (zs[iz] + zs[iz + 1]) / 2;
        if (xySolids.some((s) => s.aabb.minZ <= zm && s.aabb.maxZ >= zm)) {
          total += dx * dy * (zs[iz + 1] - zs[iz]);
        }
      }
    }
  }
  return total;
}

interface FreeSegment {
  start: number;
  end: number;
  length: number;
  hitIds: string[];
}

/** 计算一条平行于 axis 的射线在 (u, v) 坐标处被实体切分后的连续净空段 */
function computeRaySegments(
  axis: AxisKey,
  u: number,
  v: number,
  scope: Aabb3,
  solids: ExpandedSolid[],
): FreeSegment[] {
  const [lo, hi] =
    axis === 'x'
      ? [scope.minX, scope.maxX]
      : axis === 'y'
        ? [scope.minY, scope.maxY]
        : [scope.minZ, scope.maxZ];

  const blocked: Array<{ a: number; b: number; id: string }> = [];
  for (const s of solids) {
    if (axis === 'x') {
      if (u >= s.aabb.minY - 1e-6 && u <= s.aabb.maxY + 1e-6 && v >= s.aabb.minZ - 1e-6 && v <= s.aabb.maxZ + 1e-6) {
        blocked.push({ a: s.aabb.minX, b: s.aabb.maxX, id: s.memberId });
      }
    } else if (axis === 'y') {
      if (u >= s.aabb.minX - 1e-6 && u <= s.aabb.maxX + 1e-6 && v >= s.aabb.minZ - 1e-6 && v <= s.aabb.maxZ + 1e-6) {
        blocked.push({ a: s.aabb.minY, b: s.aabb.maxY, id: s.memberId });
      }
    } else {
      if (u >= s.aabb.minX - 1e-6 && u <= s.aabb.maxX + 1e-6 && v >= s.aabb.minY - 1e-6 && v <= s.aabb.maxY + 1e-6) {
        blocked.push({ a: s.aabb.minZ, b: s.aabb.maxZ, id: s.memberId });
      }
    }
  }

  blocked.sort((p, q) => p.a - q.a);
  const segs: FreeSegment[] = [];
  let cursor = lo;
  let prevHit: string | null = null;
  for (const b of blocked) {
    if (b.a > cursor + 1e-6) {
      const hits = [prevHit, b.id].filter((x): x is string => Boolean(x));
      segs.push({ start: cursor, end: Math.min(b.a, hi), length: Math.min(b.a, hi) - cursor, hitIds: hits });
    }
    if (b.b > cursor) {
      cursor = Math.min(b.b, hi);
      prevHit = b.id;
    }
  }
  if (hi > cursor + 1e-6) {
    segs.push({ start: cursor, end: hi, length: hi - cursor, hitIds: prevHit ? [prevHit] : [] });
  }
  return segs;
}

function makeEndpoint(axis: AxisKey, t: number, u: number, v: number): Vec3Tuple {
  if (axis === 'x') return [t, u, v];
  if (axis === 'y') return [u, t, v];
  return [u, v, t];
}

function getCrossSampleCoords(
  axis: AxisKey,
  scope: Aabb3,
  solids: ExpandedSolid[],
): { us: number[]; vs: number[] } {
  const [uLo, uHi, vLo, vHi] =
    axis === 'x'
      ? [scope.minY, scope.maxY, scope.minZ, scope.maxZ]
      : axis === 'y'
        ? [scope.minX, scope.maxX, scope.minZ, scope.maxZ]
        : [scope.minX, scope.maxX, scope.minY, scope.maxY];

  const uBounds = uniqueSortedCoords([
    uLo,
    uHi,
    (uLo + uHi) / 2,
    ...solids.flatMap((s) =>
      axis === 'x' ? [s.aabb.minY, s.aabb.maxY] : [s.aabb.minX, s.aabb.maxX],
    ),
  ]);
  const vBounds = uniqueSortedCoords([
    vLo,
    vHi,
    (vLo + vHi) / 2,
    ...solids.flatMap((s) =>
      axis === 'z' ? [s.aabb.minY, s.aabb.maxY] : [s.aabb.minZ, s.aabb.maxZ],
    ),
  ]);

  const midpoints = (arr: number[]) =>
    arr.length <= 1 ? arr : arr.slice(0, -1).map((a, i) => (a + arr[i + 1]) / 2);

  return { us: midpoints(uBounds), vs: midpoints(vBounds) };
}

function measureAxisAt(
  axis: AxisKey,
  u: number,
  v: number,
  scope: Aabb3,
  solids: ExpandedSolid[],
  label: string,
  preferredSegIndex?: number,
): MeasurementLineResult {
  const segs = computeRaySegments(axis, u, v, scope, solids);
  if (segs.length === 0) {
    return {
      axis,
      label,
      lengthMm: 0,
      start: makeEndpoint(axis, 0, u, v),
      end: makeEndpoint(axis, 0, u, v),
      hitMemberIds: [],
      segmentCount: 0,
      selectedSegmentIndex: 0,
      multiSegmentWarning: '该测线完全位于实体内部',
    };
  }
  const idx =
    preferredSegIndex !== undefined
      ? Math.max(0, Math.min(segs.length - 1, preferredSegIndex))
      : segs.reduce((best, s, i) => (s.length > segs[best].length ? i : best), 0);
  const seg = segs[idx];
  return {
    axis,
    label,
    lengthMm: seg.length,
    start: makeEndpoint(axis, seg.start, u, v),
    end: makeEndpoint(axis, seg.end, u, v),
    hitMemberIds: seg.hitIds,
    segmentCount: segs.length,
    selectedSegmentIndex: idx,
    multiSegmentWarning: segs.length > 1 ? `存在 ${segs.length} 段净空（已选第 ${idx + 1} 段），可指定测线` : undefined,
  };
}

/** 各轴最长连续净距 */
function measureAxisMax(
  axis: AxisKey,
  scope: Aabb3,
  solids: ExpandedSolid[],
  label: string,
): MeasurementLineResult {
  const { us, vs } = getCrossSampleCoords(axis, scope, solids);
  let best: MeasurementLineResult | null = null;
  for (const u of us) {
    for (const v of vs) {
      const segs = computeRaySegments(axis, u, v, scope, solids);
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (!best || s.length > best.lengthMm + 1e-6) {
          best = {
            axis,
            label,
            lengthMm: s.length,
            start: makeEndpoint(axis, s.start, u, v),
            end: makeEndpoint(axis, s.end, u, v),
            hitMemberIds: s.hitIds,
            segmentCount: segs.length,
            selectedSegmentIndex: i,
          };
        }
      }
    }
  }
  return best ?? measureAxisAt(axis, 0, 0, scope, solids, label);
}

/** 主通道最小净距（默认仅考察穿过轴中点的那一段）或按构件投影扣除 */
function measureAxisMin(
  axis: AxisKey,
  scope: Aabb3,
  solids: ExpandedSolid[],
  label: string,
  mode: MeasurementConfig['minClearanceMode'],
): MeasurementLineResult {
  const [lo, hi] =
    axis === 'x'
      ? [scope.minX, scope.maxX]
      : axis === 'y'
        ? [scope.minY, scope.maxY]
        : [scope.minZ, scope.maxZ];
  const mid = (lo + hi) / 2;

  if (mode === 'member_projection') {
    const { us, vs } = getCrossSampleCoords(axis, scope, solids);
    let minLen = hi - lo;
    let bestLine: MeasurementLineResult | null = null;
    for (const u of us) {
      for (const v of vs) {
        const segs = computeRaySegments(axis, u, v, scope, solids);
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          if (s.length > 1e-6 && s.length < minLen - 1e-6) {
            minLen = s.length;
            bestLine = {
              axis,
              label,
              lengthMm: s.length,
              start: makeEndpoint(axis, s.start, u, v),
              end: makeEndpoint(axis, s.end, u, v),
              hitMemberIds: s.hitIds,
              segmentCount: segs.length,
              selectedSegmentIndex: i,
              multiSegmentWarning: segs.length > 1 ? '多段（需指定测线）' : undefined,
            };
          }
        }
      }
    }
    return bestLine ?? measureAxisAt(axis, (scope.minY + scope.maxY) / 2, (scope.minZ + scope.maxZ) / 2, scope, solids, label);
  }

  // 主通道口径：仅考察穿过该轴中点 mid 的那一段连续净距（排除侧面管货槽切出的短竖段）
  const { us, vs } = getCrossSampleCoords(axis, scope, solids);
  let best: MeasurementLineResult | null = null;
  for (const u of us) {
    for (const v of vs) {
      const segs = computeRaySegments(axis, u, v, scope, solids);
      const centerSegIdx = segs.findIndex((s) => s.start <= mid && s.end >= mid);
      if (centerSegIdx === -1) continue;
      const seg = segs[centerSegIdx];
      if (!best || seg.length < best.lengthMm - 1e-6) {
        best = {
          axis,
          label,
          lengthMm: seg.length,
          start: makeEndpoint(axis, seg.start, u, v),
          end: makeEndpoint(axis, seg.end, u, v),
          hitMemberIds: seg.hitIds,
          segmentCount: segs.length,
          selectedSegmentIndex: centerSegIdx,
          multiSegmentWarning: segs.length > 1 ? '多段（需指定测线）' : undefined,
        };
      }
    }
  }
  return (
    best ??
    measureAxisAt(
      axis,
      axis === 'x' ? (scope.minY + scope.maxY) / 2 : (scope.minX + scope.maxX) / 2,
      axis === 'z' ? (scope.minY + scope.maxY) / 2 : (scope.minZ + scope.maxZ) / 2,
      scope,
      solids,
      label,
    )
  );
}

/** 按引发构件归因的局部最窄瓶颈清单 */
function collectBottlenecks(
  scope: Aabb3,
  solids: ExpandedSolid[],
): NarrowestBottleneck[] {
  const results: NarrowestBottleneck[] = [];
  const axisDims: Record<AxisKey, number> = {
    x: scope.maxX - scope.minX,
    y: scope.maxY - scope.minY,
    z: scope.maxZ - scope.minZ,
  };
  const midCoords: Record<AxisKey, number> = {
    x: (scope.minX + scope.maxX) / 2,
    y: (scope.minY + scope.maxY) / 2,
    z: (scope.minZ + scope.maxZ) / 2,
  };

  for (const s of solids) {
    // 宽度瓶颈（Y 向）
    const xM = (s.aabb.minX + s.aabb.maxX) / 2;
    const zM = (s.aabb.minZ + s.aabb.maxZ) / 2;
    const ySegs = computeRaySegments('y', xM, zM, scope, solids);
    const yMid = ySegs.find((seg) => seg.start <= midCoords.y && seg.end >= midCoords.y);
    if (yMid && yMid.length < axisDims.y - 0.5) {
      results.push({
        id: `bn-y-${s.memberId}-${Math.round(zM)}`,
        axis: 'y',
        label: `${s.label}处净宽`,
        clearanceMm: yMid.length,
        memberId: s.memberId,
        memberLabel: s.label,
        start: [xM, yMid.start, zM],
        end: [xM, yMid.end, zM],
        sliceCoordMm: zM,
      });
    }
    // 高度瓶颈（Z 向）
    const yM = (s.aabb.minY + s.aabb.maxY) / 2;
    const zSegs = computeRaySegments('z', xM, yM, scope, solids);
    const zMid = zSegs.find((seg) => seg.start <= midCoords.z && seg.end >= midCoords.z);
    if (zMid && zMid.length < axisDims.z - 0.5) {
      results.push({
        id: `bn-z-${s.memberId}-${Math.round(xM)}`,
        axis: 'z',
        label: `${s.label}处净高`,
        clearanceMm: zMid.length,
        memberId: s.memberId,
        memberLabel: s.label,
        start: [xM, yM, zMid.start],
        end: [xM, yM, zMid.end],
        sliceCoordMm: xM,
      });
    }
  }

  // 去重（按 axis + memberId + clearance）
  const seen = new Set<string>();
  return results.filter((b) => {
    const key = `${b.axis}|${b.memberId}|${Math.round(b.clearanceMm)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function deltaFromTarget(volM3: number, target: number | null): number | null {
  if (target === null || !Number.isFinite(target)) return null;
  return volM3 - target;
}

/** 生成完整的六口径空间测量报告 */
export function computeMeasurementReport(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
): MeasurementReport {
  const { bounds: scope, label: scopeLabel } = resolveSchemeScope(scheme, boxGeo);
  const allSolids = expandInternalSolids(scheme, boxGeo);
  const solids = clipSolidsToScope(allSolids, scope);
  const cfg = scheme.measurement;

  const L = Math.max(0, scope.maxX - scope.minX);
  const W = Math.max(0, scope.maxY - scope.minY);
  const H = Math.max(0, scope.maxZ - scope.minZ);
  const bodyVolM3 = (L * W * H) / 1e9;
  const target = cfg.targetVolumeM3;

  const bodyRow: VolumeRowResult = {
    key: 'body',
    label: '主体内尺寸',
    lengthMm: L,
    widthMm: W,
    heightMm: H,
    formulaText: `${Math.round(L)} × ${Math.round(W)} × ${Math.round(H)}`,
    volumeM3: bodyVolM3,
    deltaM3: deltaFromTarget(bodyVolM3, target),
    lines: {
      x: { axis: 'x', label: '主体内长', lengthMm: L, start: [scope.minX, W / 2, H / 2], end: [scope.maxX, W / 2, H / 2], hitMemberIds: [], segmentCount: 1, selectedSegmentIndex: 0 },
      y: { axis: 'y', label: '主体内宽', lengthMm: W, start: [L / 2, scope.minY, H / 2], end: [L / 2, scope.maxY, H / 2], hitMemberIds: [], segmentCount: 1, selectedSegmentIndex: 0 },
      z: { axis: 'z', label: '主体内高', lengthMm: H, start: [L / 2, W / 2, scope.minZ], end: [L / 2, W / 2, scope.maxZ], hitMemberIds: [], segmentCount: 1, selectedSegmentIndex: 0 },
    },
  };

  const maxX = measureAxisMax('x', scope, solids, '最大内长');
  const maxY = measureAxisMax('y', scope, solids, '最大内宽');
  const maxZ = measureAxisMax('z', scope, solids, '最大内高');
  const maxVolM3 = (maxX.lengthMm * maxY.lengthMm * maxZ.lengthMm) / 1e9;
  const maxRow: VolumeRowResult = {
    key: 'max',
    label: '各轴最大净距',
    lengthMm: maxX.lengthMm,
    widthMm: maxY.lengthMm,
    heightMm: maxZ.lengthMm,
    formulaText: `${Math.round(maxX.lengthMm)} × ${Math.round(maxY.lengthMm)} × ${Math.round(maxZ.lengthMm)}`,
    volumeM3: maxVolM3,
    deltaM3: deltaFromTarget(maxVolM3, target),
    lines: { x: maxX, y: maxY, z: maxZ },
  };

  const minX = measureAxisMin('x', scope, solids, '最小内长', cfg.minClearanceMode);
  const minY = measureAxisMin('y', scope, solids, '最小内宽', cfg.minClearanceMode);
  const minZ = measureAxisMin('z', scope, solids, '最小内高', cfg.minClearanceMode);
  const minVolM3 = (minX.lengthMm * minY.lengthMm * minZ.lengthMm) / 1e9;
  const minWarnings = [minX.multiSegmentWarning, minY.multiSegmentWarning, minZ.multiSegmentWarning].filter(Boolean);
  const minRow: VolumeRowResult = {
    key: 'min',
    label: cfg.minClearanceMode === 'primary_channel' ? '最小内尺寸（主通道）' : '最小内尺寸（投影扣除）',
    lengthMm: minX.lengthMm,
    widthMm: minY.lengthMm,
    heightMm: minZ.lengthMm,
    formulaText: `${Math.round(minX.lengthMm)} × ${Math.round(minY.lengthMm)} × ${Math.round(minZ.lengthMm)}`,
    volumeM3: minVolM3,
    deltaM3: deltaFromTarget(minVolM3, target),
    lines: { x: minX, y: minY, z: minZ },
    warning: minWarnings.length > 0 ? minWarnings.join('；') : undefined,
  };

  const sp = cfg.specifiedLine;
  const spX = measureAxisAt('x', sp.xLineY, sp.xLineZ, scope, solids, '指定长测线', sp.segmentIndex?.x);
  const spY = measureAxisAt('y', sp.yLineX, sp.yLineZ, scope, solids, '指定宽测线', sp.segmentIndex?.y);
  const spZ = measureAxisAt('z', sp.zLineX, sp.zLineY, scope, solids, '指定高测线', sp.segmentIndex?.z);
  const spVolM3 = (spX.lengthMm * spY.lengthMm * spZ.lengthMm) / 1e9;
  const spRow: VolumeRowResult = {
    key: 'specified',
    label: '指定位置测线',
    lengthMm: spX.lengthMm,
    widthMm: spY.lengthMm,
    heightMm: spZ.lengthMm,
    formulaText: `${Math.round(spX.lengthMm)} × ${Math.round(spY.lengthMm)} × ${Math.round(spZ.lengthMm)}`,
    volumeM3: spVolM3,
    deltaM3: deltaFromTarget(spVolM3, target),
    lines: { x: spX, y: spY, z: spZ },
  };

  const unionMm3 = computeUnionVolumeMm3(solids);
  const geoVolM3 = Math.max(0, bodyVolM3 - unionMm3 / 1e9);
  const hasIrregularMember = solids.some((s) => s.isIrregular);
  const rawDeductions = solids.map<VolumeDeductionItem>((s) => {
    const vol =
      ((s.aabb.maxX - s.aabb.minX) *
        (s.aabb.maxY - s.aabb.minY) *
        (s.aabb.maxZ - s.aabb.minZ)) /
      1e9;
    return {
      memberId: s.memberId,
      memberLabel: s.label,
      kind: s.kind,
      rawVolumeM3: vol,
      effectiveUniqueNote: s.isIrregular ? `保守外包近似（网格步长 ${cfg.irregularGridStepMm} mm）` : undefined,
    };
  });
  const rawSumM3 = rawDeductions.reduce((a, d) => a + d.rawVolumeM3, 0);
  const unionM3 = unionMm3 / 1e9;
  const overlapNote =
    rawSumM3 - unionM3 > 1e-6
      ? `构件原始合计 ${rawSumM3.toFixed(3)} m³，去重重叠 ${(rawSumM3 - unionM3).toFixed(3)} m³，实际净扣 ${unionM3.toFixed(3)} m³`
      : undefined;

  const geoRow: VolumeRowResult = {
    key: 'geometric',
    label: '实际几何容积',
    formulaText: `${bodyVolM3.toFixed(3)} − ${unionM3.toFixed(3)}`,
    volumeM3: geoVolM3,
    deltaM3: deltaFromTarget(geoVolM3, target),
    isEstimate: hasIrregularMember,
    estimateNote: hasIrregularMember ? `含异形构件保守包络（步长 ${cfg.irregularGridStepMm} mm）` : undefined,
  };

  const pickAxis = (axis: AxisKey, method: MeasurementConfig['customAxes']['x']) => {
    if (method === 'body') return bodyRow.lines![axis]!;
    if (method === 'max') return maxRow.lines![axis]!;
    if (method === 'min') return minRow.lines![axis]!;
    return spRow.lines![axis]!;
  };
  const cx = pickAxis('x', cfg.customAxes.x);
  const cy = pickAxis('y', cfg.customAxes.y);
  const cz = pickAxis('z', cfg.customAxes.z);
  const cVolM3 = (cx.lengthMm * cy.lengthMm * cz.lengthMm) / 1e9;
  const customRow: VolumeRowResult = {
    key: 'custom',
    label: '自定义组合口径',
    lengthMm: cx.lengthMm,
    widthMm: cy.lengthMm,
    heightMm: cz.lengthMm,
    formulaText: `${Math.round(cx.lengthMm)} × ${Math.round(cy.lengthMm)} × ${Math.round(cz.lengthMm)}`,
    volumeM3: cVolM3,
    deltaM3: deltaFromTarget(cVolM3, target),
    lines: { x: cx, y: cy, z: cz },
  };

  const outerBasisBanner =
    boxGeo.outerBasisNotices.length > 0
      ? `按实测外尺寸推算内腔：${boxGeo.outerBasisNotices.map((n) => `${n.label}（实测内 ${n.measuredInnerMm} vs 建模内 ${n.modeledInnerMm} mm）`).join('，')}`
      : undefined;

  return {
    scopeId: cfg.scopeId,
    scopeLabel,
    scopeBounds: scope,
    rows: [bodyRow, maxRow, minRow, specifiedRowOrFallback(spRow), geoRow, customRow],
    bottlenecks: collectBottlenecks(scope, solids),
    deductions: rawDeductions,
    totalMemberOverlapNote: overlapNote,
    outerBasisBanner,
    activeMemberCount: solids.length,
    hasIrregularMember,
  };
}

function specifiedRowOrFallback(row: VolumeRowResult): VolumeRowResult {
  return row;
}

/** 计算三向剖切截面结果 */
export function computeSectionSlice(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
  axis: AxisKey,
  positionMm: number,
): SectionResult {
  const { bounds: scope } = resolveSchemeScope(scheme, boxGeo);
  const solids = clipSolidsToScope(expandInternalSolids(scheme, boxGeo), scope);
  const [uMin, uMax, vMin, vMax] =
    axis === 'x'
      ? [scope.minY, scope.maxY, scope.minZ, scope.maxZ]
      : axis === 'y'
        ? [scope.minX, scope.maxX, scope.minZ, scope.maxZ]
        : [scope.minX, scope.maxX, scope.minY, scope.maxY];

  const widthMm = Math.max(0, uMax - uMin);
  const heightMm = Math.max(0, vMax - vMin);
  const occupiedRects: SectionResult['occupiedRects'] = [];

  for (const s of solids) {
    const inside =
      axis === 'x'
        ? s.aabb.minX <= positionMm && s.aabb.maxX >= positionMm
        : axis === 'y'
          ? s.aabb.minY <= positionMm && s.aabb.maxY >= positionMm
          : s.aabb.minZ <= positionMm && s.aabb.maxZ >= positionMm;
    if (!inside) continue;
    if (axis === 'x') {
      occupiedRects.push({ memberId: s.memberId, label: s.label, kind: s.kind, uMin: s.aabb.minY, uMax: s.aabb.maxY, vMin: s.aabb.minZ, vMax: s.aabb.maxZ });
    } else if (axis === 'y') {
      occupiedRects.push({ memberId: s.memberId, label: s.label, kind: s.kind, uMin: s.aabb.minX, uMax: s.aabb.maxX, vMin: s.aabb.minZ, vMax: s.aabb.maxZ });
    } else {
      occupiedRects.push({ memberId: s.memberId, label: s.label, kind: s.kind, uMin: s.aabb.minX, uMax: s.aabb.maxX, vMin: s.aabb.minY, vMax: s.aabb.maxY });
    }
  }

  // 2D 坐标离散化求精确并集占用面积
  const us = uniqueSortedCoords([uMin, uMax, ...occupiedRects.flatMap((r) => [r.uMin, r.uMax])]);
  const vs = uniqueSortedCoords([vMin, vMax, ...occupiedRects.flatMap((r) => [r.vMin, r.vMax])]);
  let occMm2 = 0;
  for (let i = 0; i < us.length - 1; i++) {
    const um = (us[i] + us[i + 1]) / 2;
    const du = us[i + 1] - us[i];
    for (let j = 0; j < vs.length - 1; j++) {
      const vm = (vs[j] + vs[j + 1]) / 2;
      if (occupiedRects.some((r) => r.uMin <= um && r.uMax >= um && r.vMin <= vm && r.vMax >= vm)) {
        occMm2 += du * (vs[j + 1] - vs[j]);
      }
    }
  }

  // 主通道连续净距
  const midU = (uMin + uMax) / 2;
  const midV = (vMin + vMax) / 2;
  // 只量穿过轴中点的连续线段。中心落入实体时该测线净距为零。
  function clearance(horizontal: boolean, at: number) {
    const mid = horizontal ? midU : midV;
    let lo = horizontal ? uMin : vMin;
    let hi = horizontal ? uMax : vMax;
    for (const r of occupiedRects) {
      if (horizontal ? at < r.vMin || at > r.vMax : at < r.uMin || at > r.uMax) continue;
      const start = horizontal ? r.uMin : r.vMin;
      const end = horizontal ? r.uMax : r.vMax;
      if (end <= mid) lo = Math.max(lo, end);
      else if (start >= mid) hi = Math.min(hi, start);
      else return [0, 0];
    }
    return [mid - lo, hi - mid];
  }
  const [left, right] = clearance(true, midV);
  const [bottom, top] = clearance(false, midU);
  function narrowest(horizontal: boolean, cuts: number[]) {
    // 从中心测线开始，扫过其他有主通道的测线。整条落在侧轨内的测线不属于通道。
    const mid = horizontal ? widthMm / 2 : heightMm / 2;
    let start = mid - (horizontal ? left : bottom);
    let end = mid + (horizontal ? right : top);
    let at = horizontal ? heightMm / 2 : widthMm / 2;
    for (let i = 1; i < cuts.length; i++) {
      const [a, b] = clearance(horizontal, (cuts[i - 1] + cuts[i]) / 2);
      if (a + b > 0 && a + b < end - start) {
        start = mid - a;
        end = mid + b;
        at = (cuts[i - 1] + cuts[i]) / 2 - (horizontal ? vMin : uMin);
      }
    }
    return { start, end, at };
  }
  const channelU = narrowest(true, vs);
  const channelV = narrowest(false, us);

  const grossAreaM2 = (widthMm * heightMm) / 1e6;
  const occupiedAreaM2 = occMm2 / 1e6;
  return {
    axis,
    positionMm,
    widthMm,
    heightMm,
    grossAreaM2,
    occupiedAreaM2,
    netAreaM2: Math.max(0, grossAreaM2 - occupiedAreaM2),
    occupiedRects,
    uOrigin: uMin,
    vOrigin: vMin,
    centerClearance: { left, right, bottom, top },
    channelU,
    channelV,
    minSpanU: channelU.end - channelU.start,
    minSpanV: channelV.end - channelV.start,
  };
}

/**
 * 求解选定仓剩余空间内的最大轴对齐空长方体：
 * 共面边界去重 + 选择去重段数最少的轴做外层枚举 + 二维直方图最大空矩形（按真实边长面积最大化）
 */
export function solveMaxInscribedCuboid(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
  options?: { maxIterations?: number; shouldCancel?: () => boolean },
): MaxCuboidResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { bounds: scope } = resolveSchemeScope(scheme, boxGeo);
  const solids = clipSolidsToScope(expandInternalSolids(scheme, boxGeo), scope);
  const hasIrregular = solids.some((s) => s.isIrregular);
  const target = scheme.measurement.targetVolumeM3;
  const maxIter = options?.maxIterations ?? 2_000_000;

  if (solids.length === 0) {
    const lengthMm = Math.max(0, scope.maxX - scope.minX);
    const widthMm = Math.max(0, scope.maxY - scope.minY);
    const heightMm = Math.max(0, scope.maxZ - scope.minZ);
    const volumeM3 = (lengthMm * widthMm * heightMm) / 1e9;
    return {
      found: volumeM3 > 0,
      xMin: scope.minX,
      xMax: scope.maxX,
      yMin: scope.minY,
      yMax: scope.maxY,
      zMin: scope.minZ,
      zMax: scope.maxZ,
      lengthMm,
      widthMm,
      heightMm,
      volumeM3,
      deltaM3: deltaFromTarget(volumeM3, target),
      isEstimate: false,
      computeMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
    };
  }

  const xs = uniqueSortedCoords([scope.minX, scope.maxX, ...solids.flatMap((s) => [s.aabb.minX, s.aabb.maxX])]);
  const ys = uniqueSortedCoords([scope.minY, scope.maxY, ...solids.flatMap((s) => [s.aabb.minY, s.aabb.maxY])]);
  const zs = uniqueSortedCoords([scope.minZ, scope.maxZ, ...solids.flatMap((s) => [s.aabb.minZ, s.aabb.maxZ])]);

  // 选择去重段数最少的轴做外层枚举以最小化 O(n^4) 开销
  const axisCandidates: Array<{ axis: AxisKey; coords: number[] }> = ([
    { axis: 'x' as const, coords: xs },
    { axis: 'y' as const, coords: ys },
    { axis: 'z' as const, coords: zs },
  ]).sort((a, b) => a.coords.length - b.coords.length);

  const outerAxis = axisCandidates[0].axis;
  const oCoords = outerAxis === 'x' ? xs : outerAxis === 'y' ? ys : zs;
  const uCoords = outerAxis === 'x' ? ys : xs;
  const vCoords = outerAxis === 'z' ? ys : zs;

  const nu = uCoords.length - 1;
  const nv = vCoords.length - 1;
  const no = oCoords.length - 1;

  // 预计算每个体素是否被占用（1 = 占用, 0 = 空）
  const occ = new Uint8Array(no * nu * nv);
  const idxOf = (io: number, iu: number, iv: number) => (io * nu + iu) * nv + iv;

  for (let io = 0; io < no; io++) {
    const om = (oCoords[io] + oCoords[io + 1]) / 2;
    for (let iu = 0; iu < nu; iu++) {
      const um = (uCoords[iu] + uCoords[iu + 1]) / 2;
      for (let iv = 0; iv < nv; iv++) {
        const vm = (vCoords[iv] + vCoords[iv + 1]) / 2;
        const [xm, ym, zm] =
          outerAxis === 'x'
            ? [om, um, vm]
            : outerAxis === 'y'
              ? [um, om, vm]
              : [um, vm, om];
        for (const s of solids) {
          if (
            s.aabb.minX <= xm && s.aabb.maxX >= xm &&
            s.aabb.minY <= ym && s.aabb.maxY >= ym &&
            s.aabb.minZ <= zm && s.aabb.maxZ >= zm
          ) {
            occ[idxOf(io, iu, iv)] = 1;
            break;
          }
        }
      }
    }
  }

  let bestVol = 0;
  let bestRect = { o0: 0, o1: 0, u0: 0, u1: 0, v0: 0, v1: 0 };
  let iterations = 0;
  let cancelled = false;
  let budgetExceeded = false;

  const blockedSlice = new Uint8Array(nu * nv);
  const heights = new Float64Array(nv);

  // 外层枚举 [oStart, oEnd) 区间
  for (let oStart = 0; oStart < no && !cancelled && !budgetExceeded; oStart++) {
    blockedSlice.fill(0);
    for (let oEnd = oStart; oEnd < no; oEnd++) {
      if (options?.shouldCancel?.()) {
        cancelled = true;
        break;
      }
      const oLen = oCoords[oEnd + 1] - oCoords[oStart];
      // 合并本层占用到二维投影
      for (let iu = 0; iu < nu; iu++) {
        for (let iv = 0; iv < nv; iv++) {
          if (occ[idxOf(oEnd, iu, iv)]) {
            blockedSlice[iu * nv + iv] = 1;
          }
        }
      }
      // 在 (u, v) 平面求按真实边长面积最大的全空矩形
      heights.fill(0);
      for (let iu = 0; iu < nu; iu++) {
        const du = uCoords[iu + 1] - uCoords[iu];
        for (let iv = 0; iv < nv; iv++) {
          heights[iv] = blockedSlice[iu * nv + iv] ? 0 : heights[iv] + du;
        }
        // 以真实宽度求每对 (v0, v1) 最大连续矩形（nv 通常较小，精确且支持非均匀权重）
        for (let v0 = 0; v0 < nv; v0++) {
          let minH = heights[v0];
          if (minH <= 1e-6) continue;
          for (let v1 = v0; v1 < nv; v1++) {
            iterations++;
            if (iterations > maxIter) {
              budgetExceeded = true;
              break;
            }
            if (heights[v1] < minH) minH = heights[v1];
            if (minH <= 1e-6) break;
            const vLen = vCoords[v1 + 1] - vCoords[v0];
            const vol = oLen * minH * vLen;
            if (vol > bestVol) {
              bestVol = vol;
              // 反推 uStart
              let u0 = iu;
              let acc = uCoords[iu + 1] - uCoords[iu];
              while (u0 > 0 && acc + 1e-6 < minH) {
                u0--;
                acc += uCoords[u0 + 1] - uCoords[u0];
              }
              bestRect = {
                o0: oStart,
                o1: oEnd + 1,
                u0,
                u1: iu + 1,
                v0,
                v1: v1 + 1,
              };
            }
          }
          if (budgetExceeded) break;
        }
        if (budgetExceeded) break;
      }
    }
  }

  const oMin = oCoords[bestRect.o0];
  const oMax = oCoords[bestRect.o1];
  const uMin = uCoords[bestRect.u0];
  const uMax = uCoords[bestRect.u1];
  const vMin = vCoords[bestRect.v0];
  const vMax = vCoords[bestRect.v1];

  const [xMin, xMax, yMin, yMax, zMin, zMax] =
    outerAxis === 'x'
      ? [oMin, oMax, uMin, uMax, vMin, vMax]
      : outerAxis === 'y'
        ? [uMin, uMax, oMin, oMax, vMin, vMax]
        : [uMin, uMax, vMin, vMax, oMin, oMax];

  const lengthMm = Math.max(0, xMax - xMin);
  const widthMm = Math.max(0, yMax - yMin);
  const heightMm = Math.max(0, zMax - zMin);
  const volumeM3 = bestVol / 1e9;

  return {
    found: bestVol > 0,
    xMin,
    xMax,
    yMin,
    yMax,
    zMin,
    zMax,
    lengthMm,
    widthMm,
    heightMm,
    volumeM3,
    deltaM3: deltaFromTarget(volumeM3, target),
    isEstimate: hasIrregular,
    estimateNote: hasIrregular
      ? `含异形构件保守矩形包络近似（网格步长 ${scheme.measurement.irregularGridStepMm} mm）`
      : undefined,
    cancelled,
    budgetExceeded,
    computeMs: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  };
}
