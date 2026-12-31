import { getCargoPalette } from '../../design-tokens';
import { computeChassisPreview, resolveBoxGeometry } from './boxModel';
import { draftingTools, mm, pair, type Draft } from './dimensionLines';
import { getFaceDimensions, getStaticClearUv, evaluateOpeningMetrics } from './doorKinematics';
import { getDoorCertaintyStatus, isFaceLocked, isFaceUncertain } from './paramCertainty';
import type {
  AnnotationPreset,
  CargoScheme,
  CargoStyle,
  DoorOpening,
  ResolvedBoxGeometry,
  SliceState,
  WallFace,
} from './types';

export interface DrawingOptions {
  isDark?: boolean;
  preset?: AnnotationPreset;
  slice?: SliceState;
  width?: number;
  height?: number;
  showChassis?: boolean;
  style?: CargoStyle;
  overview?: string;
}

export function finishes({ pal, parts }: Draft) {
  for (const [name, a, b, c] of [
    ['alloy', pal.panelCut, pal.panelInner, pal.floorTop],
    ['leaf', pal.panelCut, pal.panelInner, pal.gridMinor],
    ['recess', pal.gridMajor, pal.panelInner, pal.gridMinor],
  ])
    parts.push(
      `<linearGradient id="${name}" x2="0.24" y2="1"><stop stop-color="${a}"/><stop offset=".37" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`,
    );
}

type Target = { door: DoorOpening; x: number; y: number; w: number; h: number; scale: number; reverse: boolean };
const names = {
  left: '左视 · 后 → 前',
  right: '右视 · 前 → 后',
  rear: '后视 · 左 → 右',
  front: '前视 · 右 → 左',
  roof: '俯视 · 前 → 后',
};
export function drawFace(
  d: Draft,
  scheme: CargoScheme,
  geo: ResolvedBoxGeometry,
  face: WallFace,
  x: number,
  y: number,
  k: number,
  options: DrawingOptions,
  unfold = false,
) {
  const { pal, rect, path, text, dimension, parts, paper } = d;
  const real = options.style === 'realistic';
  const preset = options.preset ?? scheme.annotationPreset;
  const dims = preset !== 'clean';
  const detail = preset === 'detailed' || preset === 'custom';
  const reverse = !unfold && (face === 'left' || face === 'front');
  const f = getFaceDimensions(face, geo);
  const w = f.outerSpanMm * k,
    h = f.outerHeightMm * k;
  const X = (u: number, span: number) =>
    x + (reverse ? w - (f.innerOffsetStartMm + u + span) * k : (f.innerOffsetStartMm + u) * k);
  const faceUnc = isFaceUncertain(scheme, face);
  const faceLocked = !faceUnc && isFaceLocked(scheme, face);
  if (faceUnc) parts.push('<g stroke-dasharray="7 4">');
  rect(
    x,
    y,
    w,
    h,
    real ? 'url(#alloy)' : paper,
    faceUnc ? pal.warnStroke : faceLocked ? pal.doorSelected : pal.dimLine,
    faceUnc || faceLocked ? 2.4 : 2,
  );
  if (faceUnc) parts.push('</g>');
  const ix = X(0, f.innerSpanMm),
    iy = y + h - (f.innerFloorOffsetMm + f.innerHeightMm) * k;
  parts.push('<g stroke-dasharray="' + (real ? 'none' : '6 4') + '">');
  rect(ix, iy, f.innerSpanMm * k, f.innerHeightMm * k, real ? 'url(#leaf)' : 'none', pal.dimMuted);
  parts.push('</g>');
  const targets: Target[] = [];
  for (const door of scheme.doors.filter((a) => a.face === face && !a.hidden)) {
    const uv = getStaticClearUv(door, geo);
    const dx = X(uv.struct.uMin, door.structWidthMm),
      dy = y + h - (f.innerFloorOffsetMm + uv.struct.vMax) * k;
    const dw = door.structWidthMm * k,
      dh = door.structHeightMm * k;
    targets.push({ door, x: dx, y: dy, w: dw, h: dh, scale: k, reverse });
    const doorStatus = getDoorCertaintyStatus(scheme, door.id);
    const doorFrameUnc = doorStatus === 'uncertain';
    const doorFrameLocked = doorStatus === 'locked';
    if (doorFrameUnc) parts.push('<g stroke-dasharray="5 3">');
    rect(
      dx,
      dy,
      dw,
      dh,
      doorFrameUnc ? pal.obstacleFill : doorFrameLocked ? pal.doorSelectedFill : real ? pal.frame : pal.panelCut,
      doorFrameUnc ? pal.warnStroke : doorFrameLocked ? pal.doorSelected : pal.dimLine,
      doorFrameUnc || doorFrameLocked ? 2 : 1.6,
    );
    if (doorFrameUnc) parts.push('</g>');
    const top = y + h - (f.innerFloorOffsetMm + uv.clear.vMax) * k;
    const clearX = X(uv.clear.uMin, uv.widthMm);
    rect(clearX, top, uv.widthMm * k, uv.heightMm * k, real ? 'url(#recess)' : paper, pal.dimLine);
    // 门扇以实际运动后顶点投影，展开只画本面范围，避免压到邻面。
    const metrics = evaluateOpeningMetrics(door, geo);
    for (const pose of metrics.leafPoses) {
      for (const poly of pose.polyhedra) {
        const b = poly.aabb;
        const end = face === 'front' || face === 'rear';
        const l = Math.max(uv.clear.uMin, end ? b.minY : b.minX);
        const r = Math.min(uv.clear.uMax, end ? b.maxY : b.maxX);
        const low = Math.max(uv.clear.vMin, face === 'roof' ? b.minY : b.minZ);
        const high = Math.min(uv.clear.vMax, face === 'roof' ? b.maxY : b.maxZ);
        if (r <= l || high <= low) continue;
        const left = X(l, r - l),
          width = (r - l) * k,
          height = (high - low) * k;
        const edge = y + h - (f.innerFloorOffsetMm + high) * k;
        parts.push(`<g stroke-dasharray="${pose.openRatio ? '6 3' : 'none'}">`);
        rect(left, edge, width, height, real ? 'url(#leaf)' : paper, pal.dimLine, 1.4);
        parts.push('</g>');
        if (real && width > 18 && height > 30) {
          rect(left + 3, edge + 3, width - 6, height - 6, 'none', pal.frame, 1.5);
          for (const fraction of [0.15, 0.85]) {
            const px = left + width * fraction;
            path(`M${px} ${edge + height * 0.07}v${height * 0.86}`, pal.gridMajor, '', 2);
            path(`M${px + 1} ${edge + height * 0.07}v${height * 0.86}`, pal.panelInner);
          }
          rect(
            left + width * 0.42,
            edge + height * 0.87,
            width * 0.16,
            Math.min(6, height * 0.05),
            pal.frame,
            pal.panelEdge,
          );
        }
      }
    }
    if (dims && dw > 28 && dh > 24) {
      if (door.leaves.some((l) => l.openRatio > 0)) {
        path(
          `M${clearX} ${top}h${uv.widthMm * k}v${uv.heightMm * k}h${-uv.widthMm * k}Z`,
          pal.doorSelected,
          '6 4',
          1.45,
        );
      }
      parts.push(`<g paint-order="stroke" stroke="${paper}" stroke-width="4">`);
      const dTag = doorFrameUnc ? '?' : doorFrameLocked ? ' [锁]' : '';
      text(
        dx + dw / 2,
        dy + dh / 2,
        door.code + dTag,
        17,
        doorFrameUnc ? pal.warnStroke : pal.doorSelected,
        'middle',
        650,
        dw - 6,
      );
      if (detail && dh > 48)
        text(
          dx + dw / 2,
          dy + dh / 2 + 20,
          '净 ' + pair(uv.widthMm, uv.heightMm),
          15,
          pal.dimLine,
          'middle',
          500,
          dw - 6,
        );
      if (detail && dh > 95 && door.leaves.some((l) => l.openRatio > 0))
        text(
          dx + dw / 2,
          dy + dh / 2 + 40,
          '有效 ' + pair(metrics.effectiveClearWidthMm, metrics.effectiveClearHeightMm),
          15,
          pal.doorSelected,
          'middle',
          500,
          dw - 6,
        );
      parts.push('</g>');
    }
  }
  if (dims && !unfold) {
    dimension(x, y + h, w, false, String(mm(f.outerSpanMm)), 31);
    dimension(x, y + h, h, true, String(mm(f.outerHeightMm)), -26);
    if (detail) {
      dimension(ix, iy, f.innerSpanMm * k, false, String(mm(f.innerSpanMm)), -25, pal.doorSelected);
      dimension(
        ix + f.innerSpanMm * k,
        iy + f.innerHeightMm * k,
        f.innerHeightMm * k,
        true,
        String(mm(f.innerHeightMm)),
        31,
        pal.doorSelected,
      );
    }
  }
  return targets;
}

export function projectCargo(
  scheme: CargoScheme,
  view: Exclude<WallFace, 'roof'> | 'top' | 'unfold',
  options: DrawingOptions = {},
) {
  const geo = resolveBoxGeometry(scheme.box);
  const pal = getCargoPalette(Boolean(options.isDark));
  const d = draftingTools(pal, options.isDark ? pal.studioBg : pal.white);
  const { parts, rect, text } = d;
  const width = options.width ?? 960,
    height = options.height ?? 560;
  const dims = (options.preset ?? scheme.annotationPreset) !== 'clean';
  const targets: Target[] = [];
  finishes(d);
  rect(0, 0, width, height, d.paper);
  const face = view === 'top' ? 'roof' : view;
  if (dims) {
    text(20, 28, scheme.name, 17, pal.textPrimary, 'start', 600, width * 0.54);
    text(width - 18, 28, (face === 'unfold' ? '展开 · 同尺度' : names[face]) + '    /    mm', 15, pal.dimLine, 'end');
  }
  if (face === 'unfold') {
    const { length: l, width: w, height: h } = geo.outer;
    const k = Math.min((width - 70) / (l + 2 * w), (height - 94) / (h * 2 + w));
    const x = (width - l * k) / 2,
      y = (height - w * k) / 2;
    const panels = [
      ['roof', x, y, '顶面'],
      ['left', x, y - h * k, '左侧面'],
      ['right', x, y + w * k, '右侧面'],
      ['front', x - w * k, y, '前面'],
      ['rear', x + l * k, y, '后面'],
    ] as const;
    for (const [wall, a, b, label] of panels) {
      targets.push(...drawFace(d, scheme, geo, wall, a, b, k, options, true));
      if (dims) text(a + 5, b + 15, label, 13, pal.dimLine);
    }
    if (dims) text(width / 2, height - 12, '外廓  ' + pair(l, w) + ' × ' + mm(h), 15, pal.dimLine, 'middle');
  } else {
    const f = getFaceDimensions(face, geo);
    const k = Math.min((width - 150) / f.outerSpanMm, (height - 162) / f.outerHeightMm);
    targets.push(
      ...drawFace(
        d,
        scheme,
        geo,
        face,
        (width - f.outerSpanMm * k) / 2,
        (height - f.outerHeightMm * k) / 2,
        k,
        options,
      ),
    );
    if (dims && options.showChassis && scheme.chassisPreview.enabled) {
      const c = computeChassisPreview(geo, scheme.chassisPreview);
      text(
        width / 2,
        height - 14,
        `整车预览   前 ${mm(c.boxOuterFrontXMm)}   尾 ${mm(c.boxOuterRearXMm)}   内地板离地 ${mm(c.innerFloorHeightMm)}   厢顶 ${mm(c.boxTopHeightMm)}` +
          (c.exceedHeightMm > 0 ? '   超高 ' + mm(c.exceedHeightMm) : ''),
        15,
        c.exceedHeightMm > 0 ? pal.exceedStroke : pal.dimLine,
        'middle',
      );
    }
  }
  return {
    targets,
    width,
    height,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="system-ui,sans-serif">${parts.join('')}</svg>`,
  };
}
