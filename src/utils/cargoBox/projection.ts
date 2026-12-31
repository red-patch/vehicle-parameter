import { getCargoPalette } from '../../design-tokens';
import { computeChassisPreview, resolveBoxGeometry } from './boxModel';
import { draftingTools, mm, pair, type Draft } from './dimensionLines';
import { getFaceDimensions, getStaticClearUv, evaluateOpeningMetrics } from './doorKinematics';
import {
  lerpHexColor,
  resolveDoorAccentColor,
  resolveDoorLeafVisualSpec,
} from './doorVisualSpec';
import {
  getDoorCertaintyStatus,
  hasAnyAnnotatedParam,
  isFaceLocked,
  isFaceUncertain,
} from './paramCertainty';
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
  idPrefix?: string;
}

export interface DrawFaceCompareOptions {
  hideDefaultDimensions?: boolean;
  hideDoorCenterText?: boolean;
  idPrefix?: string;
}

export function finishes({ pal, parts }: Draft, idPrefix = '') {
  const finish = getCargoPalette(false);
  for (const [name, a, b, c] of [
    ['alloy', finish.panelCut, finish.panelInner, finish.floorTop],
    ['leaf', finish.panelCut, finish.panelInner, finish.gridMinor],
    ['recess', pal.gridMajor, pal.panelInner, pal.gridMinor],
  ])
    parts.push(
      `<linearGradient id="${idPrefix}${name}" x2="0.24" y2="1"><stop stop-color="${a}"/><stop offset=".37" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`,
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
  compareOptions?: DrawFaceCompareOptions,
) {
  const { pal, rect, path, text, dimension, parts, paper } = d;
  const finish = getCargoPalette(false);
  const pfx = compareOptions?.idPrefix ?? options.idPrefix ?? '';
  const real = options.style === 'realistic';
  const preset = options.preset ?? scheme.annotationPreset;
  const dims = !compareOptions?.hideDefaultDimensions && preset !== 'clean';
  const detail = preset === 'detailed' || preset === 'custom';
  const reverse = !unfold && (face === 'left' || face === 'front');
  const f = getFaceDimensions(face, geo);
  const w = f.outerSpanMm * k,
    h = f.outerHeightMm * k;
  const X = (u: number, span: number) =>
    x + (reverse ? w - (f.innerOffsetStartMm + u + span) * k : (f.innerOffsetStartMm + u) * k);
  const showState =
    scheme.layerVisibility.highlightUncertain !== false && hasAnyAnnotatedParam(scheme);
  const faceUnc = showState && isFaceUncertain(scheme, face);
  const faceLocked = showState && !faceUnc && isFaceLocked(scheme, face);
  if (faceUnc) parts.push('<g stroke-dasharray="7 4">');
  rect(
    x,
    y,
    w,
    h,
    real ? `url(#${pfx}alloy)` : paper,
    faceUnc ? pal.warnStroke : faceLocked ? pal.doorSelected : pal.dimLine,
    faceUnc || faceLocked ? 2.4 : 2,
  );
  if (faceUnc) parts.push('</g>');

  // 拟物模式下补齐与 3D 一致的底梁收口与左右立柱包角
  if (real && !unfold && face !== 'roof') {
    const sillH = Math.max(0, f.innerFloorOffsetMm * k);
    if (sillH > 1) {
      rect(x, y + h - sillH, w, sillH, finish.sill, pal.panelEdge, 0.8);
    }
    const postLeftW = Math.max(0, (reverse ? f.outerSpanMm - f.innerOffsetStartMm - f.innerSpanMm : f.innerOffsetStartMm) * k);
    const postRightW = Math.max(0, (reverse ? f.innerOffsetStartMm : f.outerSpanMm - f.innerOffsetStartMm - f.innerSpanMm) * k);
    const postH = Math.max(0, h - sillH);
    if (postLeftW > 1 && postH > 1) rect(x, y, postLeftW, postH, finish.sill, pal.panelEdge, 0.7);
    if (postRightW > 1 && postH > 1) rect(x + w - postRightW, y, postRightW, postH, finish.sill, pal.panelEdge, 0.7);
  }

  const ix = X(0, f.innerSpanMm),
    iy = y + h - (f.innerFloorOffsetMm + f.innerHeightMm) * k;
  parts.push('<g stroke-dasharray="' + (real ? 'none' : '6 4') + '">');
  rect(
    ix,
    iy,
    f.innerSpanMm * k,
    f.innerHeightMm * k,
    real ? `url(#${pfx}leaf)` : 'none',
    real ? finish.panelEdge : pal.dimMuted,
    real ? 0.8 : 1,
  );
  parts.push('</g>');
  const targets: Target[] = [];
  const leafGradCache = new Set<string>();
  for (const door of scheme.doors.filter((a) => a.face === face && !a.hidden)) {
    const uv = getStaticClearUv(door, geo);
    const dx = X(uv.struct.uMin, door.structWidthMm),
      dy = y + h - (f.innerFloorOffsetMm + uv.struct.vMax) * k;
    const dw = door.structWidthMm * k,
      dh = door.structHeightMm * k;
    targets.push({ door, x: dx, y: dy, w: dw, h: dh, scale: k, reverse });
    const doorStatus = showState ? getDoorCertaintyStatus(scheme, door.id) : 'confirmed';
    const doorFrameUnc = doorStatus === 'uncertain';
    const doorFrameLocked = doorStatus === 'locked';
    if (doorFrameUnc) parts.push('<g stroke-dasharray="5 3">');
    rect(
      dx,
      dy,
      dw,
      dh,
      doorFrameUnc ? pal.obstacleFill : doorFrameLocked ? pal.doorSelectedFill : real ? finish.frame : pal.panelCut,
      doorFrameUnc ? pal.warnStroke : doorFrameLocked ? pal.doorSelected : pal.dimLine,
      doorFrameUnc || doorFrameLocked ? 2 : 1.6,
    );
    if (doorFrameUnc) parts.push('</g>');
    const top = y + h - (f.innerFloorOffsetMm + uv.clear.vMax) * k;
    const clearX = X(uv.clear.uMin, uv.widthMm);
    rect(clearX, top, uv.widthMm * k, uv.heightMm * k, real ? `url(#${pfx}recess)` : paper, pal.dimLine);
    // 门扇以实际运动后顶点投影，外观与五金严格遵循 doorVisualSpec 与 3D 保持 100% 一致
    const metrics = evaluateOpeningMetrics(door, geo);
    for (const pose of metrics.leafPoses) {
      const rawLeaf = door.leaves.find((lv) => lv.id === pose.leafId);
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

        if (!real) {
          parts.push(`<g stroke-dasharray="${pose.openRatio ? '6 3' : 'none'}">`);
          rect(left, edge, width, height, paper, pal.dimLine, 1.4);
          parts.push('</g>');
          continue;
        }

        const accent = resolveDoorAccentColor(door.doorType, doorStatus, false, finish, poly.partKind);
        const baseFinish = lerpHexColor(finish.panelInner, accent, 0.4);
        const gradKey = `${pfx}lf-${door.doorType}-${doorStatus}-${poly.partKind}`;
        if (!leafGradCache.has(gradKey)) {
          leafGradCache.add(gradKey);
          const hi = lerpHexColor(baseFinish, finish.white, 0.2);
          const lo = lerpHexColor(baseFinish, finish.sill, 0.16);
          parts.push(
            `<defs><linearGradient id="${gradKey}" x1="0" y1="0" x2="0.2" y2="1">` +
              `<stop offset="0%" stop-color="${hi}"/>` +
              `<stop offset="45%" stop-color="${baseFinish}"/>` +
              `<stop offset="100%" stop-color="${lo}"/>` +
              `</linearGradient></defs>`,
          );
        }

        const spec = resolveDoorLeafVisualSpec({
          doorType: door.doorType,
          hingeSide: rawLeaf?.hingeSide,
          slideDirection: rawLeaf?.slideDirection,
          widthMm: r - l,
          heightMm: high - low,
          reverseScreenX: reverse,
        });

        const rx = Math.min(3, Math.max(1, 9 * k));
        parts.push(`<g stroke-dasharray="${pose.openRatio ? '6 3' : 'none'}">`);
        // 门扇外包边（与 3D 相同使用 sill 金属边框）
        parts.push(
          `<rect x="${left}" y="${edge}" width="${width}" height="${height}" rx="${rx}" ` +
            `fill="${poly.partKind === 'leaf' && spec.showDetail ? finish.sill : `url(#${gradKey})`}" ` +
            `stroke="${pal.panelEdge}" stroke-width="1.1"/>`,
        );

        if (poly.partKind === 'leaf' && spec.showDetail && width > 14 && height > 22) {
          const outerInset = Math.max(1.8, spec.outerFrameInsetMm * k);
          const innerInset = Math.max(3, spec.innerPanelInsetMm * k);
          // 黑色密封胶条槽（与 3D wheelFill 对应）
          parts.push(
            `<rect x="${left + outerInset}" y="${edge + outerInset}" ` +
              `width="${Math.max(1, width - outerInset * 2)}" height="${Math.max(1, height - outerInset * 2)}" ` +
              `rx="${Math.max(1, rx * 0.6)}" fill="${finish.wheelFill}"/>`,
          );
          // 门扇内板喷涂金属面（与 3D meshPhysicalMaterial 对应）
          parts.push(
            `<rect x="${left + innerInset}" y="${edge + innerInset}" ` +
              `width="${Math.max(1, width - innerInset * 2)}" height="${Math.max(1, height - innerInset * 2)}" ` +
              `rx="${Math.max(1, rx * 0.7)}" fill="url(#${gradKey})" stroke="${finish.panelEdge}" stroke-width="0.6"/>`,
          );

          // 压筋 / 卷帘板条（与 3D 完全同位置）
          if (spec.ribKind === 'slats') {
            const slatCount = Math.max(5, Math.min(12, Math.floor((high - low) / 160)));
            const slatW = Math.max(4, width - innerInset * 2 - 4);
            for (let i = 1; i < slatCount; i++) {
              const sy = edge + height * (i / slatCount);
              rect(left + (width - slatW) / 2, sy - 0.8, slatW, Math.max(1.2, 10 * k), finish.frame);
            }
          } else {
            const ribW = Math.max(6, width - Math.min(width * 0.24, 160 * k));
            const ribH = Math.max(2, 22 * k);
            const ribHighlight = lerpHexColor(baseFinish, finish.white, 0.34);
            const ribShade = lerpHexColor(baseFinish, finish.wheelFill, 0.18);
            for (const frac of spec.ribYFractions) {
              const ry = edge + height * (0.5 - frac) - ribH / 2;
              parts.push(
                `<rect x="${left + (width - ribW) / 2}" y="${ry}" width="${ribW}" height="${ribH}" ` +
                  `rx="${Math.max(1, ribH * 0.3)}" fill="${baseFinish}" stroke="${ribShade}" stroke-width="0.7"/>`,
              );
              path(`M${left + (width - ribW) / 2 + 1} ${ry + 0.8}h${ribW - 2}`, ribHighlight, '', 0.8);
            }
          }

          // 侧滑门顶部滑轨
          if (spec.hasSlideRail) {
            const railW = Math.max(8, width - 10);
            const railH = Math.max(2.5, 32 * k);
            rect(left + (width - railW) / 2, edge + Math.max(2, 24 * k), railW, railH, finish.frame, finish.panelEdge, 0.6);
          }

          // 仅平开门绘制 3 副金属合页（与 3D hingeSide 一致且支持左右镜像）
          if (spec.hasSwingHinges) {
            const hPlateW = Math.max(5, 125 * k);
            const hPlateH = Math.max(3, 52 * k);
            const hCx = left + width / 2 + spec.hingeScreenSignX * Math.max(0, width / 2 - spec.hingeInsetMm * k);
            const pinW = Math.max(2, 28 * k);
            const pinH = Math.max(5, 84 * k);
            const pinCx = hCx + spec.hingeScreenSignX * Math.max(1, 53 * k);
            for (const frac of spec.hingeYFractions) {
              const hCy = edge + height * (0.5 - frac);
              parts.push(
                `<rect x="${hCx - hPlateW / 2}" y="${hCy - hPlateH / 2}" width="${hPlateW}" height="${hPlateH}" ` +
                  `rx="1.2" fill="${finish.floorTop}" stroke="${finish.panelEdge}" stroke-width="0.7"/>`,
              );
              parts.push(
                `<rect x="${pinCx - pinW / 2}" y="${hCy - pinH / 2}" width="${pinW}" height="${pinH}" ` +
                  `rx="${pinW / 2}" fill="${finish.frame}" stroke="${finish.panelEdge}" stroke-width="0.6"/>`,
              );
            }
          }

          // 把手（与 3D doorVisualSpec 完全同位置、同横竖朝向）
          const isVert = spec.handlePos.orientation === 'vertical';
          const boxW = Math.max(isVert ? 4 : 8, (isVert ? 72 : 148) * k);
          const boxH = Math.max(isVert ? 8 : 4, (isVert ? 160 : 86) * k);
          const hdx = left + width / 2 + spec.handlePos.screenXOffsetMm * k;
          const hdy = edge + height / 2 - spec.handlePos.yOffsetMm * k;
          parts.push(
            `<rect x="${hdx - boxW / 2}" y="${hdy - boxH / 2}" width="${boxW}" height="${boxH}" ` +
              `rx="${Math.max(1, Math.min(boxW, boxH) * 0.16)}" fill="${finish.chassisStroke}" stroke="${finish.wheelFill}" stroke-width="0.7"/>`,
          );
          const barW = Math.max(isVert ? 1.8 : 5, (isVert ? 20 : 100) * k);
          const barH = Math.max(isVert ? 5 : 1.8, (isVert ? 110 : 21) * k);
          const barCy = isVert ? hdy : hdy - Math.max(0.8, 12 * k);
          parts.push(
            `<rect x="${hdx - barW / 2}" y="${barCy - barH / 2}" width="${barW}" height="${barH}" ` +
              `rx="${Math.max(0.8, Math.min(barW, barH) * 0.4)}" fill="${finish.floorTop}" stroke="${finish.panelEdge}" stroke-width="0.4"/>`,
          );
        }
        parts.push('</g>');
      }
    }
    if (dims && !compareOptions?.hideDoorCenterText && dw > 28 && dh > 24) {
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
