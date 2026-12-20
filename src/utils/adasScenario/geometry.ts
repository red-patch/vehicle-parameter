import type { NumericValue, Point2D, SceneViewport } from '../../types/adasScenario';

export interface Vec2 {
  x: number;
  y: number;
}

export interface SampledPose {
  x: number;
  y: number;
  headingDeg: number;
}

export interface WorldBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export interface SvgViewBox {
  minX: number;
  minY: number;
  width: number;
  height: number;
  attr: string;
}

export interface StraightRoadGeometry {
  corners: [Vec2, Vec2, Vec2, Vec2];
  lengthM: number;
  totalWidthM: number;
  angleDeg: number;
  centerlineStart: Vec2;
  centerlineEnd: Vec2;
  laneLineOffsetsM: number[];
  dividerOffsetM: number | null;
  unitDir: Vec2;
  unitLeft: Vec2;
}

export interface RoundaboutArmGeometry {
  angleDeg: number;
  corners: [Vec2, Vec2, Vec2, Vec2];
  dividerStart: Vec2 | null;
  dividerEnd: Vec2 | null;
  labelPos: Vec2;
  label?: string;
}

export interface RoundaboutGeometry {
  center: Vec2;
  islandRadiusM: number;
  outerRadiusM: number;
  laneDividerRadiiM: number[];
  arms: RoundaboutArmGeometry[];
}

export interface IntersectionGeometry {
  center: Vec2;
  coreRadiusM: number;
  arms: RoundaboutArmGeometry[];
}

export interface DimensionLayout {
  from: Vec2;
  to: Vec2;
  dimFrom: Vec2;
  dimTo: Vec2;
  midpoint: Vec2;
  distanceM: number;
  angleDeg: number;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function resolveNumericLiteral(value: NumericValue | undefined, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

export function resolvePointLiteral(point: Point2D): Vec2 {
  return {
    x: resolveNumericLiteral(point.x, 0),
    y: resolveNumericLiteral(point.y, 0),
  };
}

export function computeWorldBounds(viewport: SceneViewport): WorldBounds {
  const halfW = viewport.widthM / 2;
  const halfH = viewport.heightM / 2;
  return {
    minX: viewport.center.x - halfW,
    maxX: viewport.center.x + halfW,
    minY: viewport.center.y - halfH,
    maxY: viewport.center.y + halfH,
    width: viewport.widthM,
    height: viewport.heightM,
  };
}

export function computeSvgViewBox(viewport: SceneViewport): SvgViewBox {
  const bounds = computeWorldBounds(viewport);
  const minX = bounds.minX;
  const minY = -bounds.maxY;
  const width = bounds.width;
  const height = bounds.height;
  return {
    minX,
    minY,
    width,
    height,
    attr: `${minX} ${minY} ${width} ${height}`,
  };
}

export function worldToSvgPoint(pt: Vec2): Vec2 {
  return { x: pt.x, y: -pt.y };
}

export function computeRectCorners(
  center: Vec2,
  lengthM: number,
  widthM: number,
  headingDeg: number,
): [Vec2, Vec2, Vec2, Vec2] {
  const rad = degToRad(headingDeg);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const halfL = lengthM / 2;
  const halfW = widthM / 2;

  const toWorld = (localX: number, localY: number): Vec2 => ({
    x: center.x + localX * cos - localY * sin,
    y: center.y + localX * sin + localY * cos,
  });

  return [
    toWorld(halfL, halfW),
    toWorld(halfL, -halfW),
    toWorld(-halfL, -halfW),
    toWorld(-halfL, halfW),
  ];
}

export function pointsToSvgPolygon(points: readonly Vec2[]): string {
  return points.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(' ');
}

export function pointsToSvgPath(points: readonly Vec2[], closed = false): string {
  if (points.length === 0) return '';
  const cmds = points.map(
    (p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(4)} ${p.y.toFixed(4)}`,
  );
  if (closed) cmds.push('Z');
  return cmds.join(' ');
}

export function computeStraightRoadGeometry(
  start: Vec2,
  end: Vec2,
  lanesForward: number,
  lanesBackward: number,
  laneWidthM: number,
): StraightRoadGeometry | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthM = Math.hypot(dx, dy);
  const totalLanes = lanesForward + lanesBackward;
  if (!Number.isFinite(lengthM) || lengthM <= 1e-6 || totalLanes <= 0 || laneWidthM <= 0) {
    return null;
  }

  const unitDir: Vec2 = { x: dx / lengthM, y: dy / lengthM };
  const unitLeft: Vec2 = { x: -unitDir.y, y: unitDir.x };
  const totalWidthM = totalLanes * laneWidthM;
  const halfW = totalWidthM / 2;

  const offsetPoint = (p: Vec2, leftOffset: number): Vec2 => ({
    x: p.x + unitLeft.x * leftOffset,
    y: p.y + unitLeft.y * leftOffset,
  });

  const corners: [Vec2, Vec2, Vec2, Vec2] = [
    offsetPoint(start, halfW),
    offsetPoint(end, halfW),
    offsetPoint(end, -halfW),
    offsetPoint(start, -halfW),
  ];

  const dividerOffsetM =
    lanesForward > 0 && lanesBackward > 0
      ? -halfW + lanesForward * laneWidthM
      : null;

  const laneLineOffsetsM: number[] = [];
  for (let i = 1; i < totalLanes; i += 1) {
    const offset = -halfW + i * laneWidthM;
    if (dividerOffsetM !== null && Math.abs(offset - dividerOffsetM) < 1e-6) {
      continue;
    }
    laneLineOffsetsM.push(offset);
  }

  return {
    corners,
    lengthM,
    totalWidthM,
    angleDeg: radToDeg(Math.atan2(dy, dx)),
    centerlineStart: start,
    centerlineEnd: end,
    laneLineOffsetsM,
    dividerOffsetM,
    unitDir,
    unitLeft,
  };
}

export function computeRoundaboutGeometry(
  center: Vec2,
  islandRadiusM: number,
  laneCount: number,
  laneWidthM: number,
  arms: ReadonlyArray<{
    angleDeg: number;
    lanesIn: number;
    lanesOut: number;
    laneWidthM: number;
    lengthM: number;
    label?: string;
  }>,
): RoundaboutGeometry | null {
  if (
    !Number.isFinite(islandRadiusM) ||
    islandRadiusM <= 0 ||
    laneCount < 1 ||
    !Number.isFinite(laneWidthM) ||
    laneWidthM <= 0
  ) {
    return null;
  }

  const outerRadiusM = islandRadiusM + laneCount * laneWidthM;
  const laneDividerRadiiM: number[] = [];
  for (let i = 1; i < laneCount; i += 1) {
    laneDividerRadiiM.push(islandRadiusM + i * laneWidthM);
  }

  const armGeoms: RoundaboutArmGeometry[] = [];
  for (const arm of arms) {
    const totalLanes = arm.lanesIn + arm.lanesOut;
    if (totalLanes <= 0 || arm.laneWidthM <= 0 || arm.lengthM <= 0) {
      continue;
    }
    const rad = degToRad(arm.angleDeg);
    const dir: Vec2 = { x: Math.cos(rad), y: Math.sin(rad) };
    const left: Vec2 = { x: -dir.y, y: dir.x };
    const halfW = (totalLanes * arm.laneWidthM) / 2;
    const startR = Math.max(islandRadiusM, outerRadiusM - arm.laneWidthM * 0.35);
    const endR = outerRadiusM + arm.lengthM;

    const pt = (r: number, lat: number): Vec2 => ({
      x: center.x + dir.x * r + left.x * lat,
      y: center.y + dir.y * r + left.y * lat,
    });

    const corners: [Vec2, Vec2, Vec2, Vec2] = [
      pt(startR, halfW),
      pt(endR, halfW),
      pt(endR, -halfW),
      pt(startR, -halfW),
    ];

    let dividerStart: Vec2 | null = null;
    let dividerEnd: Vec2 | null = null;
    if (arm.lanesIn > 0 && arm.lanesOut > 0) {
      const dividerLat = -halfW + arm.lanesOut * arm.laneWidthM;
      dividerStart = pt(outerRadiusM, dividerLat);
      dividerEnd = pt(endR, dividerLat);
    }

    const labelPos = pt(endR - Math.min(2.2, arm.lengthM * 0.3), halfW + 1.1);
    armGeoms.push({
      angleDeg: arm.angleDeg,
      corners,
      dividerStart,
      dividerEnd,
      labelPos,
      label: arm.label,
    });
  }

  return {
    center,
    islandRadiusM,
    outerRadiusM,
    laneDividerRadiiM,
    arms: armGeoms,
  };
}

export function computeIntersectionGeometry(
  center: Vec2,
  arms: ReadonlyArray<{
    angleDeg: number;
    lanesIn: number;
    lanesOut: number;
    laneWidthM: number;
    lengthM: number;
    label?: string;
  }>,
  cornerRadiusM = 1.5,
): IntersectionGeometry | null {
  if (arms.length < 2) return null;
  let maxHalfW = 0;
  for (const arm of arms) {
    const hw = ((arm.lanesIn + arm.lanesOut) * arm.laneWidthM) / 2;
    if (hw > maxHalfW) maxHalfW = hw;
  }
  if (maxHalfW <= 0) return null;
  const coreRadiusM = maxHalfW + Math.max(0, cornerRadiusM * 0.4);

  const armGeoms: RoundaboutArmGeometry[] = [];
  for (const arm of arms) {
    const totalLanes = arm.lanesIn + arm.lanesOut;
    if (totalLanes <= 0 || arm.laneWidthM <= 0 || arm.lengthM <= 0) continue;
    const rad = degToRad(arm.angleDeg);
    const dir: Vec2 = { x: Math.cos(rad), y: Math.sin(rad) };
    const left: Vec2 = { x: -dir.y, y: dir.x };
    const halfW = (totalLanes * arm.laneWidthM) / 2;
    const endR = coreRadiusM + arm.lengthM;

    const pt = (r: number, lat: number): Vec2 => ({
      x: center.x + dir.x * r + left.x * lat,
      y: center.y + dir.y * r + left.y * lat,
    });

    const corners: [Vec2, Vec2, Vec2, Vec2] = [
      pt(0, halfW),
      pt(endR, halfW),
      pt(endR, -halfW),
      pt(0, -halfW),
    ];

    let dividerStart: Vec2 | null = null;
    let dividerEnd: Vec2 | null = null;
    if (arm.lanesIn > 0 && arm.lanesOut > 0) {
      const dividerLat = -halfW + arm.lanesOut * arm.laneWidthM;
      dividerStart = pt(coreRadiusM, dividerLat);
      dividerEnd = pt(endR, dividerLat);
    }

    const labelPos = pt(endR - Math.min(2.0, arm.lengthM * 0.3), halfW + 1.0);
    armGeoms.push({
      angleDeg: arm.angleDeg,
      corners,
      dividerStart,
      dividerEnd,
      labelPos,
      label: arm.label,
    });
  }

  return { center, coreRadiusM, arms: armGeoms };
}

export function computeDimensionLayout(
  from: Vec2,
  to: Vec2,
  offsetM = 0,
): DimensionLayout {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distanceM = Math.hypot(dx, dy);
  const angleDeg = distanceM > 1e-6 ? radToDeg(Math.atan2(dy, dx)) : 0;
  const nx = distanceM > 1e-6 ? -dy / distanceM : 0;
  const ny = distanceM > 1e-6 ? dx / distanceM : 1;

  const dimFrom: Vec2 = { x: from.x + nx * offsetM, y: from.y + ny * offsetM };
  const dimTo: Vec2 = { x: to.x + nx * offsetM, y: to.y + ny * offsetM };
  const midpoint: Vec2 = {
    x: (dimFrom.x + dimTo.x) / 2,
    y: (dimFrom.y + dimTo.y) / 2,
  };

  return {
    from,
    to,
    dimFrom,
    dimTo,
    midpoint,
    distanceM,
    angleDeg,
  };
}

export function computeGridLines(
  bounds: WorldBounds,
  stepM: number,
): { xs: number[]; ys: number[] } {
  const safeStep = Number.isFinite(stepM) && stepM > 0 ? stepM : 2;
  const xs: number[] = [];
  const ys: number[] = [];

  const startX = Math.ceil(bounds.minX / safeStep) * safeStep;
  for (let x = startX; x <= bounds.maxX + 1e-6; x += safeStep) {
    xs.push(Number(x.toFixed(4)));
  }

  const startY = Math.ceil(bounds.minY / safeStep) * safeStep;
  for (let y = startY; y <= bounds.maxY + 1e-6; y += safeStep) {
    ys.push(Number(y.toFixed(4)));
  }

  return { xs, ys };
}

// ==================== Trajectory Sampling & Swept Envelopes ====================

/**
 * Samples a polyline at normalized arc-length `progress` ∈ [0, 1].
 */
export function samplePolylineAt(points: readonly Vec2[], progress: number): SampledPose | null {
  if (points.length === 0) return null;
  if (points.length === 1) {
    return { x: points[0].x, y: points[0].y, headingDeg: 0 };
  }

  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const cumLen: number[] = [0];
  for (let i = 1; i < points.length; i += 1) {
    const seg = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    cumLen.push(cumLen[i - 1] + seg);
  }
  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen <= 1e-9) {
    return { x: points[0].x, y: points[0].y, headingDeg: 0 };
  }

  const targetDist = p * totalLen;
  for (let i = 1; i < points.length; i += 1) {
    if (targetDist <= cumLen[i] + 1e-9 || i === points.length - 1) {
      const segLen = cumLen[i] - cumLen[i - 1];
      const localT = segLen > 1e-9 ? Math.max(0, Math.min(1, (targetDist - cumLen[i - 1]) / segLen)) : 0;
      const a = points[i - 1];
      const b = points[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      return {
        x: a.x + dx * localT,
        y: a.y + dy * localT,
        headingDeg: radToDeg(Math.atan2(dy, dx)),
      };
    }
  }
  return { x: points[0].x, y: points[0].y, headingDeg: 0 };
}

/**
 * Computes signed angular sweep (deg) for an arc trajectory.
 * When `startAngleDeg === endAngleDeg`, returns 0 (zero-length degeneration per §4.4).
 */
export function computeArcSweepDeg(
  startAngleDeg: number,
  endAngleDeg: number,
  sweepDirection: 'ccw' | 'cw',
): number {
  if (Math.abs(startAngleDeg - endAngleDeg) <= 1e-9) {
    return 0;
  }
  const diff = ((endAngleDeg - startAngleDeg) % 360 + 360) % 360;
  if (sweepDirection === 'ccw') {
    return diff === 0 ? 0 : diff;
  }
  return diff === 0 ? 0 : -(360 - diff);
}

export function flattenArcPoints(
  center: Vec2,
  radiusM: number,
  startAngleDeg: number,
  endAngleDeg: number,
  sweepDirection: 'ccw' | 'cw',
  segments = 36,
): Vec2[] {
  if (!Number.isFinite(radiusM) || radiusM <= 0) return [];
  const sweep = computeArcSweepDeg(startAngleDeg, endAngleDeg, sweepDirection);
  if (Math.abs(sweep) <= 1e-9) {
    const rad = degToRad(startAngleDeg);
    return [{ x: center.x + radiusM * Math.cos(rad), y: center.y + radiusM * Math.sin(rad) }];
  }
  const steps = Math.max(4, Math.ceil((Math.abs(sweep) / 360) * segments));
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = degToRad(startAngleDeg + (sweep * i) / steps);
    pts.push({
      x: center.x + radiusM * Math.cos(a),
      y: center.y + radiusM * Math.sin(a),
    });
  }
  return pts;
}

export function sampleArcAt(
  center: Vec2,
  radiusM: number,
  startAngleDeg: number,
  endAngleDeg: number,
  sweepDirection: 'ccw' | 'cw',
  progress: number,
): SampledPose | null {
  if (!Number.isFinite(radiusM) || radiusM <= 0) return null;
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const sweep = computeArcSweepDeg(startAngleDeg, endAngleDeg, sweepDirection);
  const angleDeg = startAngleDeg + sweep * p;
  const rad = degToRad(angleDeg);
  const tangentDeg = sweep >= 0 ? angleDeg + 90 : angleDeg - 90;
  return {
    x: center.x + radiusM * Math.cos(rad),
    y: center.y + radiusM * Math.sin(rad),
    headingDeg: tangentDeg,
  };
}

/**
 * Flattens a piecewise cubic Bezier curve (`points.length >= 4 && (n - 1) % 3 === 0`)
 * into dense polyline vertices for rendering and arc-length sampling.
 */
export function flattenCubicBezierPoints(points: readonly Vec2[], stepsPerSegment = 24): Vec2[] {
  if (points.length < 4 || (points.length - 1) % 3 !== 0) return [];
  const out: Vec2[] = [];
  const segCount = (points.length - 1) / 3;

  for (let s = 0; s < segCount; s += 1) {
    const p0 = points[s * 3];
    const p1 = points[s * 3 + 1];
    const p2 = points[s * 3 + 2];
    const p3 = points[s * 3 + 3];
    const startI = s === 0 ? 0 : 1;
    for (let i = startI; i <= stepsPerSegment; i += 1) {
      const t = i / stepsPerSegment;
      const u = 1 - t;
      const x =
        u * u * u * p0.x +
        3 * u * u * t * p1.x +
        3 * u * t * t * p2.x +
        t * t * t * p3.x;
      const y =
        u * u * u * p0.y +
        3 * u * u * t * p1.y +
        3 * u * t * t * p2.y +
        t * t * t * p3.y;
      out.push({ x, y });
    }
  }
  return out;
}

export function flattenQuadraticCurvePoints(controlPoints: readonly Vec2[], stepsPerSeg = 20): Vec2[] {
  if (controlPoints.length < 3) return [...controlPoints];
  const out: Vec2[] = [];
  for (let i = 0; i < controlPoints.length - 2; i += 2) {
    const p0 = controlPoints[i];
    const p1 = controlPoints[i + 1];
    const p2 = controlPoints[Math.min(i + 2, controlPoints.length - 1)];
    const startJ = i === 0 ? 0 : 1;
    for (let j = startJ; j <= stepsPerSeg; j += 1) {
      const t = j / stepsPerSeg;
      const u = 1 - t;
      out.push({
        x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
        y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
      });
    }
  }
  return out;
}

/**
 * Builds a closed swept-envelope ribbon polygon of `widthM` around a polyline path.
 */
export function computeSweptEnvelopePolygon(points: readonly Vec2[], widthM: number): Vec2[] {
  if (points.length < 2 || !Number.isFinite(widthM) || widthM <= 0) return [];
  const halfW = widthM / 2;
  const leftEdge: Vec2[] = [];
  const rightEdge: Vec2[] = [];

  for (let i = 0; i < points.length; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-9) continue;
    const nx = -dy / len;
    const ny = dx / len;
    leftEdge.push({ x: points[i].x + nx * halfW, y: points[i].y + ny * halfW });
    rightEdge.push({ x: points[i].x - nx * halfW, y: points[i].y - ny * halfW });
  }

  if (leftEdge.length < 2) return [];
  return [...leftEdge, ...rightEdge.reverse()];
}
