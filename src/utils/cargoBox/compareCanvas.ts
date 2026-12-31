// 货箱多方案「对齐展板」与「自由拖拽叠影」纯 SVG 渲染 + 磁吸对齐引擎（零 Three.js / React 依赖）
// 所有方案共用同一像素比例尺 k 与 drawFace 渲染内核，保证与设计页 2D/3D 外观 100% 一致，开箱即截图。

import { getCargoPalette } from '../../design-tokens';
import { resolveBoxGeometry } from './boxModel';
import { draftingTools, mm, shorten, type Draft } from './dimensionLines';
import { evaluateOpeningMetrics, getFaceDimensions, getStaticClearUv } from './doorKinematics';
import { drawFace, finishes } from './projection';
import { evaluateVolumeEstimate } from './volumeEstimate';
import type {
  CargoScheme,
  CargoStyle,
  ResolvedBoxGeometry,
  WallFace,
} from './types';

export type Compare2DFace = 'right' | 'rear' | 'left' | 'front' | 'top';
export type CompareAlignAnchor = 'front' | 'door_center' | 'center' | 'floor';
export type CompareInlineDim = 'door_width' | 'door_height' | 'outer_dims' | 'heights' | 'outreach';
export type FreeDragPreset = 'stack_door' | 'stack_front' | 'side_floor' | 'overlay_door' | 'overlay_front';

export interface SchemeDragPosition {
  /** 外廓左边缘相对世界原点的水平偏移（mm，向右为正） */
  xMm: number;
  /** 外廓底边缘相对世界原点的竖直偏移（mm，向上为正） */
  yMm: number;
}

export interface SnapGuideLine {
  orientation: 'v' | 'h';
  coordMm: number;
  label: string;
}

export interface PrimaryFaceDoorInfo {
  doorId: string;
  code: string;
  /** 屏幕左缘相对箱体外廓左缘的偏移（mm，已处理 left/front 镜像） */
  screenLeftMm: number;
  screenRightMm: number;
  screenCenterMm: number;
  /** 门洞净口底缘相对箱体外廓底缘的偏移（mm） */
  screenBottomMm: number;
  screenTopMm: number;
  clearWidthMm: number;
  clearHeightMm: number;
  effectiveWidthMm: number;
  effectiveHeightMm: number;
  outreachMm: number;
}

function withSyncedOpenRatio(scheme: CargoScheme, ratio: number): CargoScheme {
  return {
    ...scheme,
    doors: scheme.doors.map((d) => ({
      ...d,
      leaves: d.leaves.map((l) => ({ ...l, openRatio: ratio })),
    })),
  };
}

function toWallFace(view: Compare2DFace): WallFace {
  return view === 'top' ? 'roof' : view;
}

function fmtSignedDiff(diff: number): string {
  const r = Math.round(diff);
  if (r === 0) return '';
  return r > 0 ? `+${r}` : `−${Math.abs(r)}`;
}

export function getPrimaryFaceDoor(
  scheme: CargoScheme,
  geo: ResolvedBoxGeometry,
  view: Compare2DFace,
  syncOpenRatio = 1,
): PrimaryFaceDoorInfo | null {
  const face = toWallFace(view);
  const reverse = face === 'left' || face === 'front';
  const f = getFaceDimensions(face, geo);
  const synced = withSyncedOpenRatio(scheme, syncOpenRatio);
  const visible = synced.doors.filter((d) => d.face === face && !d.hidden);
  if (visible.length === 0) return null;

  const list = visible.map((d) => {
    const uv = getStaticClearUv(d, geo);
    const metrics = evaluateOpeningMetrics(d, geo);
    const screenLeftMm = reverse
      ? f.outerSpanMm - (f.innerOffsetStartMm + uv.clear.uMax)
      : f.innerOffsetStartMm + uv.clear.uMin;
    const screenRightMm = screenLeftMm + uv.widthMm;
    const screenBottomMm = f.innerFloorOffsetMm + uv.clear.vMin;
    const screenTopMm = f.innerFloorOffsetMm + uv.clear.vMax;
    return {
      doorId: d.id,
      code: d.code,
      screenLeftMm,
      screenRightMm,
      screenCenterMm: (screenLeftMm + screenRightMm) / 2,
      screenBottomMm,
      screenTopMm,
      clearWidthMm: uv.widthMm,
      clearHeightMm: uv.heightMm,
      effectiveWidthMm: metrics.effectiveClearWidthMm,
      effectiveHeightMm: metrics.effectiveClearHeightMm,
      outreachMm: metrics.maxOutreachMm,
    };
  });

  return list.reduce((best, cur) =>
    cur.clearWidthMm > best.clearWidthMm ? cur : best,
  );
}

/** 直接在货箱图面上绘制门宽/门高/外廓/货台车高/外伸工程尺寸线 */
function renderInlineCompareDimensions(
  d: Draft,
  scheme: CargoScheme,
  refScheme: CargoScheme | null,
  geo: ResolvedBoxGeometry,
  refGeo: ResolvedBoxGeometry | null,
  view: Compare2DFace,
  boxX: number,
  boxY: number,
  k: number,
  dims: CompareInlineDim[],
  syncOpenRatio: number,
  isRef: boolean,
): void {
  const { pal, dimension, path, text } = d;
  const face = toWallFace(view);
  const reverse = face === 'left' || face === 'front';
  const f = getFaceDimensions(face, geo);
  const boxW = f.outerSpanMm * k;
  const boxH = f.outerHeightMm * k;
  const synced = withSyncedOpenRatio(scheme, syncOpenRatio);
  const refPrimary =
    !isRef && refScheme && refGeo
      ? getPrimaryFaceDoor(refScheme, refGeo, view, syncOpenRatio)
      : null;

  const has = (id: CompareInlineDim) => dims.includes(id);

  const visibleDoors = synced.doors.filter((dr) => dr.face === face && !dr.hidden);
  const primary = getPrimaryFaceDoor(synced, geo, view, syncOpenRatio);

  if (has('door_width') || has('door_height') || has('outreach')) {
    visibleDoors.forEach((door, doorIdx) => {
      const uv = getStaticClearUv(door, geo);
      const metrics = evaluateOpeningMetrics(door, geo);
      const screenLeftMm = reverse
        ? f.outerSpanMm - (f.innerOffsetStartMm + uv.clear.uMax)
        : f.innerOffsetStartMm + uv.clear.uMin;
      const sx = boxX + screenLeftMm * k;
      const syTop = boxY + boxH - (f.innerFloorOffsetMm + uv.clear.vMax) * k;
      const syBot = boxY + boxH - (f.innerFloorOffsetMm + uv.clear.vMin) * k;
      const sw = uv.widthMm * k;
      const sh = uv.heightMm * k;

      const isPrimaryDoor = primary?.doorId === door.id;

      if (has('door_width')) {
        const val = Math.round(
          syncOpenRatio > 0 && metrics.effectiveClearWidthMm > 0
            ? metrics.effectiveClearWidthMm
            : uv.widthMm,
        );
        const refVal =
          isPrimaryDoor && refPrimary
            ? Math.round(
                syncOpenRatio > 0 && refPrimary.effectiveWidthMm > 0
                  ? refPrimary.effectiveWidthMm
                  : refPrimary.clearWidthMm,
              )
            : null;
        const diffText = refVal !== null ? fmtSignedDiff(val - refVal) : '';
        const label = `${door.code} 宽 ${val}${diffText ? ` (${diffText})` : ''}`;
        const dimColor = diffText ? pal.doorSelected : pal.dimLine;
        // 多门时微调错开高度避免标注互相压叠
        const rowLift = (doorIdx % 2) * 20;
        const distToTop = syTop - boxY;
        const offset = -(distToTop + 26 + rowLift);
        dimension(sx, syTop, sw, false, label, offset, dimColor, 13);
      }

      if (has('door_height') && sh > 18) {
        const hVal = Math.round(
          syncOpenRatio > 0 && metrics.effectiveClearHeightMm > 0
            ? metrics.effectiveClearHeightMm
            : uv.heightMm,
        );
        const hRefVal =
          isPrimaryDoor && refPrimary
            ? Math.round(
                syncOpenRatio > 0 && refPrimary.effectiveHeightMm > 0
                  ? refPrimary.effectiveHeightMm
                  : refPrimary.clearHeightMm,
              )
            : null;
        const hDiff = hRefVal !== null ? fmtSignedDiff(hVal - hRefVal) : '';
        const hLabel = `高 ${hVal}${hDiff ? ` (${hDiff})` : ''}`;
        // 靠右放置门高标尺，窄门放门内中央避免溢出
        dimension(sx + sw, syBot, sh, true, hLabel, sw > 68 ? -18 : 20, pal.doorSelected, 12);
      }

      if (has('outreach') && syncOpenRatio > 0 && metrics.maxOutreachMm > 1) {
        const outTxt = `外伸 ${Math.round(metrics.maxOutreachMm)} mm`;
        const oy = boxY + boxH + 46 + (doorIdx % 2) * 16;
        path(`M${sx} ${oy - 4}H${sx + sw}`, pal.warnStroke, '4 3', 1.2);
        text(sx + sw / 2, oy + 10, outTxt, 12, pal.warnStroke, 'middle', 600);
      }
    });
  }

  if (has('outer_dims')) {
    const refSpan = refGeo ? getFaceDimensions(face, refGeo).outerSpanMm : null;
    const spanDiff = !isRef && refSpan !== null ? fmtSignedDiff(f.outerSpanMm - refSpan) : '';
    const spanLabel = `${mm(f.outerSpanMm)}${spanDiff ? ` (${spanDiff})` : ''}`;
    dimension(boxX, boxY + boxH, boxW, false, spanLabel, 24, pal.dimMuted, 12);
    const refOuterH = refGeo ? getFaceDimensions(face, refGeo).outerHeightMm : null;
    const hDiff = !isRef && refOuterH !== null ? fmtSignedDiff(f.outerHeightMm - refOuterH) : '';
    const hLabel = `${mm(f.outerHeightMm)}${hDiff ? ` (${hDiff})` : ''}`;
    dimension(boxX, boxY + boxH, boxH, true, hLabel, -22, pal.dimMuted, 12);
  }

  if (has('heights') && face !== 'roof') {
    const est = evaluateVolumeEstimate(scheme);
    const rx = boxX + boxW + 14;
    const floorY = boxY + boxH - f.innerFloorOffsetMm * k;
    path(`M${boxX + boxW + 2} ${boxY}H${rx + 6} M${boxX + boxW + 2} ${floorY}H${rx + 6}`, pal.dimMuted, '3 2', 0.9);
    text(rx + 8, boxY + 4, `车高 ${Math.round(est.unloadedVehicleHeightMm)}`, 12, pal.textPrimary, 'start', 600);
    text(rx + 8, floorY + 4, `货台 ${Math.round(est.platformHeightMm)}`, 12, pal.textSecondary, 'start', 500);
  }
}

export interface CompareBoardParams {
  schemes: CargoScheme[];
  view: Compare2DFace;
  layout: 'stack' | 'side';
  align: CompareAlignAnchor;
  dims: CompareInlineDim[];
  syncOpenRatio: number;
  style: CargoStyle;
  isDark: boolean;
  showChassis?: boolean;
}

export interface CompareBoardResult {
  svg: string;
  width: number;
  height: number;
  scale: number;
}

/** 生成统一比例尺的「对齐展板」SVG（上下叠排比门宽 / 左右并排比高度，带跨方案虚线对齐引导线） */
export function buildCompareBoardSvg(params: CompareBoardParams): CompareBoardResult {
  const { schemes, view, layout, align, dims, syncOpenRatio, style, isDark } = params;
  const pal = getCargoPalette(isDark);
  const paper = isDark ? pal.studioBg : pal.white;
  const d = draftingTools(pal, paper);
  const { parts, rect, path, text } = d;

  if (schemes.length === 0) {
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 320" width="800" height="320"></svg>`,
      width: 800,
      height: 320,
      scale: 0.15,
    };
  }

  const face = toWallFace(view);
  const entries = schemes.map((s, idx) => {
    const synced = withSyncedOpenRatio(s, syncOpenRatio);
    const geo = resolveBoxGeometry(synced.box);
    const f = getFaceDimensions(face, geo);
    const primary = getPrimaryFaceDoor(synced, geo, view, syncOpenRatio);
    return { scheme: synced, geo, f, primary, isRef: idx === 0, idx };
  });
  const ref = entries[0];

  const padLeft = 72;
  const padRight = dims.includes('heights') ? 136 : 56;
  const padTop = 58;
  const padBottom = 46;
  const rowGap = dims.includes('door_width') ? 76 : 44;
  const colGap = 72;
  const headerBandH = 26;

  // 统一计算单一比例尺 k，确保全部方案绝对同比例尺
  const maxSpanMm = Math.max(...entries.map((e) => e.f.outerSpanMm), 1000);
  const maxHeightMm = Math.max(...entries.map((e) => e.f.outerHeightMm), 1000);
  const sumSpanMm = entries.reduce((sum, e) => sum + e.f.outerSpanMm, 0);
  const sumHeightMm = entries.reduce((sum, e) => sum + e.f.outerHeightMm, 0);

  let width: number;
  let height: number;
  let k: number;

  if (layout === 'stack') {
    width = 1120;
    // 为门中线对齐预留左右余量
    const availW = Math.max(400, width - padLeft - padRight - (align === 'door_center' ? 140 : 0));
    k = Math.min(availW / maxSpanMm, 0.24);
    height = Math.max(
      360,
      Math.round(
        padTop +
          padBottom +
          sumHeightMm * k +
          entries.length * headerBandH +
          Math.max(0, entries.length - 1) * rowGap,
      ),
    );
  } else {
    width = Math.max(1040, entries.length * 420);
    const availW = Math.max(420, width - padLeft - padRight - Math.max(0, entries.length - 1) * colGap);
    const availH = 380;
    k = Math.min(availW / sumSpanMm, availH / maxHeightMm, 0.22);
    height = Math.round(padTop + padBottom + headerBandH + maxHeightMm * k + 24);
  }

  parts.push('<defs>');
  finishes(d);
  parts.push('</defs>');
  rect(0, 0, width, height, paper);

  const viewLabelMap: Record<Compare2DFace, string> = {
    right: '右视 · 前→后',
    left: '左视 · 后→前',
    rear: '后视 · 左→右',
    front: '前视 · 右→左',
    top: '俯视 · 前→后',
  };
  const alignLabelMap: Record<CompareAlignAnchor, string> = {
    front: '前壁对齐',
    door_center: '主门中线对齐',
    center: '箱体居中对齐',
    floor: '货台/底面对齐',
  };

  text(20, 24, `同比例尺对齐展板 · ${viewLabelMap[view]} · ${alignLabelMap[align]}`, 14, pal.textPrimary, 'start', 650);
  text(
    width - 20,
    24,
    `开度 ${Math.round(syncOpenRatio * 100)}% · 比例 1:${Math.round(1 / Math.max(k, 0.001))} (mm)`,
    12,
    pal.textSecondary,
    'end',
    500,
  );
  path(`M16 34H${width - 16}`, pal.gridMajor, '', 1);

  // 计算各方案绘制左上角 (boxX, boxY)
  const placements: Array<{ boxX: number; boxY: number; boxW: number; boxH: number }> = [];
  if (layout === 'stack') {
    let minRelX = Infinity;
    const relXs = entries.map((e) => {
      let rx = 0;
      if (align === 'center') {
        rx = (maxSpanMm - e.f.outerSpanMm) / 2;
      } else if (align === 'door_center' && ref.primary && e.primary) {
        rx = ref.primary.screenCenterMm - e.primary.screenCenterMm;
      }
      minRelX = Math.min(minRelX, rx);
      return rx;
    });
    const shiftX = padLeft + Math.max(0, -minRelX * k);
    let cursorY = padTop + headerBandH;
    entries.forEach((e, i) => {
      const boxW = e.f.outerSpanMm * k;
      const boxH = e.f.outerHeightMm * k;
      const boxX = shiftX + relXs[i] * k;
      placements.push({ boxX, boxY: cursorY, boxW, boxH });
      cursorY += boxH + rowGap + headerBandH;
    });
  } else {
    const baseBottomY = padTop + headerBandH + maxHeightMm * k;
    let cursorX = padLeft;
    entries.forEach((e) => {
      const boxW = e.f.outerSpanMm * k;
      const boxH = e.f.outerHeightMm * k;
      const boxY =
        align === 'floor'
          ? baseBottomY - boxH
          : padTop + headerBandH + (maxHeightMm * k - boxH) / 2;
      placements.push({ boxX: cursorX, boxY, boxW, boxH });
      cursorX += boxW + colGap;
    });
  }

  // 先画跨方案虚线对齐引导线（置于货箱底层，不压门扇与文字）
  const refP = placements[0];
  if (entries.length > 1) {
    if (layout === 'stack') {
      const yTop = refP.boxY - 12;
      const yBot = placements[placements.length - 1].boxY + placements[placements.length - 1].boxH + 18;
      if (align === 'door_center' && ref.primary) {
        const dLeft = refP.boxX + ref.primary.screenLeftMm * k;
        const dRight = refP.boxX + ref.primary.screenRightMm * k;
        const dCenter = refP.boxX + ref.primary.screenCenterMm * k;
        path(`M${dLeft} ${yTop}V${yBot}`, pal.doorSelected, '5 4', 1.1);
        path(`M${dRight} ${yTop}V${yBot}`, pal.doorSelected, '5 4', 1.1);
        path(`M${dCenter} ${yTop}V${yBot}`, pal.warnStroke, '3 4', 0.9);
      } else {
        const refEdge = align === 'center' ? refP.boxX + refP.boxW / 2 : refP.boxX;
        path(`M${refEdge} ${yTop}V${yBot}`, pal.doorSelected, '5 4', 1.1);
        if (ref.primary) {
          path(`M${refP.boxX + ref.primary.screenLeftMm * k} ${yTop}V${yBot}`, pal.dimMuted, '4 4', 0.9);
          path(`M${refP.boxX + ref.primary.screenRightMm * k} ${yTop}V${yBot}`, pal.dimMuted, '4 4', 0.9);
        }
      }
    } else {
      const xLeft = refP.boxX - 10;
      const xRight = placements[placements.length - 1].boxX + placements[placements.length - 1].boxW + 14;
      const floorLineY = refP.boxY + refP.boxH;
      path(`M${xLeft} ${floorLineY}H${xRight}`, pal.dimMuted, '5 4', 1.0);
      path(`M${xLeft} ${refP.boxY}H${xRight}`, pal.doorSelected, '5 4', 1.0);
      if (ref.primary) {
        const doorTopY = refP.boxY + refP.boxH - ref.primary.screenTopMm * k;
        path(`M${xLeft} ${doorTopY}H${xRight}`, pal.warnStroke, '4 4', 0.95);
      }
    }
  }

  // 绘制各方案货箱 + 标题 + 原位尺寸线
  entries.forEach((e, idx) => {
    const p = placements[idx];
    const titleY = p.boxY - (dims.includes('door_width') ? 46 : 12);
    const badge = e.isRef ? '（基准）' : '';
    const refDoorW = ref.primary ? Math.round(ref.primary.clearWidthMm) : null;
    const curDoorW = e.primary ? Math.round(e.primary.clearWidthMm) : null;
    const doorDiff = !e.isRef && refDoorW !== null && curDoorW !== null ? fmtSignedDiff(curDoorW - refDoorW) : '';
    const lenDiff = !e.isRef ? fmtSignedDiff(e.f.outerSpanMm - ref.f.outerSpanMm) : '';
    const titleSummary = [
      `${shorten(e.scheme.name, 22)}${badge}`,
      curDoorW !== null ? `主门宽 ${curDoorW}${doorDiff ? `(${doorDiff})` : ''}` : null,
      `总${face === 'rear' || face === 'front' ? '宽' : '长'} ${Math.round(e.f.outerSpanMm)}${lenDiff ? `(${lenDiff})` : ''}`,
    ]
      .filter(Boolean)
      .join('  ·  ');

    rect(p.boxX, titleY - 11, 3, 13, e.isRef ? pal.dimMuted : pal.doorSelected);
    text(p.boxX + 8, titleY, titleSummary, 13, e.isRef ? pal.textPrimary : pal.doorSelected, 'start', 650, width - p.boxX - 24);

    drawFace(
      d,
      e.scheme,
      e.geo,
      face,
      p.boxX,
      p.boxY,
      k,
      {
        style,
        isDark,
        preset: 'basic',
        idPrefix: `cb${idx}-`,
      },
      false,
      {
        hideDefaultDimensions: true,
        hideDoorCenterText: dims.includes('door_width') || dims.includes('door_height'),
        idPrefix: `cb${idx}-`,
      },
    );

    renderInlineCompareDimensions(
      d,
      e.scheme,
      ref.scheme,
      e.geo,
      ref.geo,
      view,
      p.boxX,
      p.boxY,
      k,
      dims,
      syncOpenRatio,
      e.isRef,
    );
  });

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="system-ui,sans-serif">${parts.join('')}</svg>`,
    width,
    height,
    scale: k,
  };
}

/** 计算自由拖拽画布快捷排版预设位置（mm，向右 X+、向上 Y+） */
export function computeFreeDragPresets(
  schemes: CargoScheme[],
  view: Compare2DFace,
  preset: FreeDragPreset,
  syncOpenRatio = 1,
): Record<string, SchemeDragPosition> {
  const out: Record<string, SchemeDragPosition> = {};
  if (schemes.length === 0) return out;
  const face = toWallFace(view);
  const infos = schemes.map((s) => {
    const geo = resolveBoxGeometry(s.box);
    const f = getFaceDimensions(face, geo);
    const primary = getPrimaryFaceDoor(s, geo, view, syncOpenRatio);
    return { id: s.id, f, primary };
  });
  const ref = infos[0];
  out[ref.id] = { xMm: 0, yMm: 0 };

  let stackCursorY = 0;
  let sideCursorX = ref.f.outerSpanMm + 600;

  for (let i = 1; i < infos.length; i++) {
    const cur = infos[i];
    if (preset === 'stack_door') {
      stackCursorY -= cur.f.outerHeightMm + 950;
      const xMm =
        ref.primary && cur.primary
          ? ref.primary.screenCenterMm - cur.primary.screenCenterMm
          : 0;
      out[cur.id] = { xMm: Math.round(xMm), yMm: Math.round(stackCursorY) };
    } else if (preset === 'stack_front') {
      stackCursorY -= cur.f.outerHeightMm + 950;
      out[cur.id] = { xMm: 0, yMm: Math.round(stackCursorY) };
    } else if (preset === 'side_floor') {
      out[cur.id] = { xMm: Math.round(sideCursorX), yMm: 0 };
      sideCursorX += cur.f.outerSpanMm + 600;
    } else if (preset === 'overlay_door') {
      const xMm =
        ref.primary && cur.primary
          ? ref.primary.screenCenterMm - cur.primary.screenCenterMm
          : 0;
      out[cur.id] = { xMm: Math.round(xMm), yMm: 0 };
    } else {
      // overlay_front
      out[cur.id] = { xMm: 0, yMm: 0 };
    }
  }
  return out;
}

/** 自由拖拽磁吸计算：独立吸附水平与竖直关键基准线并输出辅助线标签 */
export function computeDragSnap(
  movingScheme: CargoScheme,
  rawPos: SchemeDragPosition,
  staticEntries: Array<{ scheme: CargoScheme; pos: SchemeDragPosition }>,
  view: Compare2DFace,
  syncOpenRatio = 1,
  thresholdMm = 70,
): { xMm: number; yMm: number; guides: SnapGuideLine[] } {
  const face = toWallFace(view);
  const mGeo = resolveBoxGeometry(movingScheme.box);
  const mF = getFaceDimensions(face, mGeo);
  const mPrimary = getPrimaryFaceDoor(movingScheme, mGeo, view, syncOpenRatio);

  const mAnchorsV: Array<{ rel: number; label: string }> = [
    { rel: 0, label: '前壁' },
    { rel: mF.outerSpanMm, label: '后壁' },
    { rel: mF.outerSpanMm / 2, label: '箱体中线' },
  ];
  if (mPrimary) {
    mAnchorsV.push(
      { rel: mPrimary.screenLeftMm, label: '主门左缘' },
      { rel: mPrimary.screenRightMm, label: '主门右缘' },
      { rel: mPrimary.screenCenterMm, label: '主门中线' },
    );
  }

  const mAnchorsH: Array<{ rel: number; label: string }> = [
    { rel: 0, label: '底面' },
    { rel: mF.outerHeightMm, label: '顶面' },
  ];
  if (mPrimary) {
    mAnchorsH.push(
      { rel: mPrimary.screenBottomMm, label: '门底' },
      { rel: mPrimary.screenTopMm, label: '门顶' },
    );
  }

  let bestDx = Infinity;
  let bestVGuide: SnapGuideLine | null = null;
  let bestDy = Infinity;
  let bestHGuide: SnapGuideLine | null = null;

  for (const st of staticEntries) {
    const sGeo = resolveBoxGeometry(st.scheme.box);
    const sF = getFaceDimensions(face, sGeo);
    const sPrimary = getPrimaryFaceDoor(st.scheme, sGeo, view, syncOpenRatio);

    const sAnchorsV: Array<{ abs: number; label: string }> = [
      { abs: st.pos.xMm, label: '前壁对齐' },
      { abs: st.pos.xMm + sF.outerSpanMm, label: '后壁对齐' },
      { abs: st.pos.xMm + sF.outerSpanMm / 2, label: '箱体中线对齐' },
    ];
    if (sPrimary) {
      sAnchorsV.push(
        { abs: st.pos.xMm + sPrimary.screenLeftMm, label: '主门左缘对齐' },
        { abs: st.pos.xMm + sPrimary.screenRightMm, label: '主门右缘对齐' },
        { abs: st.pos.xMm + sPrimary.screenCenterMm, label: '主门中线对齐' },
      );
    }

    const sAnchorsH: Array<{ abs: number; label: string }> = [
      { abs: st.pos.yMm, label: '底面对齐' },
      { abs: st.pos.yMm + sF.outerHeightMm, label: '顶面对齐' },
    ];
    if (sPrimary) {
      sAnchorsH.push(
        { abs: st.pos.yMm + sPrimary.screenBottomMm, label: '门底对齐' },
        { abs: st.pos.yMm + sPrimary.screenTopMm, label: '门顶对齐' },
      );
    }

    for (const ma of mAnchorsV) {
      const mAbs = rawPos.xMm + ma.rel;
      for (const sa of sAnchorsV) {
        const diff = sa.abs - mAbs;
        if (Math.abs(diff) <= thresholdMm && Math.abs(diff) < Math.abs(bestDx)) {
          bestDx = diff;
          bestVGuide = { orientation: 'v', coordMm: sa.abs, label: sa.label };
        }
      }
    }

    for (const ma of mAnchorsH) {
      const mAbs = rawPos.yMm + ma.rel;
      for (const sa of sAnchorsH) {
        const diff = sa.abs - mAbs;
        if (Math.abs(diff) <= thresholdMm && Math.abs(diff) < Math.abs(bestDy)) {
          bestDy = diff;
          bestHGuide = { orientation: 'h', coordMm: sa.abs, label: sa.label };
        }
      }
    }
  }

  const guides: SnapGuideLine[] = [];
  if (bestVGuide) guides.push(bestVGuide);
  if (bestHGuide) guides.push(bestHGuide);

  return {
    xMm: Math.round(Number.isFinite(bestDx) ? rawPos.xMm + bestDx : rawPos.xMm),
    yMm: Math.round(Number.isFinite(bestDy) ? rawPos.yMm + bestDy : rawPos.yMm),
    guides,
  };
}

/** 生成自由拖拽画布内单方案局部 SVG 片段（boxX=0, boxY=0 对应外廓左上角） */
export function buildFreeStageModelSvg(params: {
  scheme: CargoScheme;
  refScheme: CargoScheme | null;
  view: Compare2DFace;
  scale: number;
  dims: CompareInlineDim[];
  syncOpenRatio: number;
  style: CargoStyle;
  isDark: boolean;
  isRef: boolean;
  idPrefix: string;
}): { markup: string; widthMm: number; heightMm: number } {
  const { scheme, refScheme, view, scale, dims, syncOpenRatio, style, isDark, isRef, idPrefix } = params;
  const pal = getCargoPalette(isDark);
  const paper = isDark ? pal.studioBg : pal.white;
  const d = draftingTools(pal, paper);
  const face = toWallFace(view);
  const synced = withSyncedOpenRatio(scheme, syncOpenRatio);
  const geo = resolveBoxGeometry(synced.box);
  const refSynced = refScheme ? withSyncedOpenRatio(refScheme, syncOpenRatio) : null;
  const refGeo = refSynced ? resolveBoxGeometry(refSynced.box) : null;
  const f = getFaceDimensions(face, geo);

  d.parts.push('<defs>');
  finishes(d, idPrefix);
  d.parts.push('</defs>');

  drawFace(
    d,
    synced,
    geo,
    face,
    0,
    0,
    scale,
    { style, isDark, preset: 'basic', idPrefix },
    false,
    {
      hideDefaultDimensions: true,
      hideDoorCenterText: dims.includes('door_width') || dims.includes('door_height'),
      idPrefix,
    },
  );

  renderInlineCompareDimensions(
    d,
    synced,
    refSynced,
    geo,
    refGeo,
    view,
    0,
    0,
    scale,
    dims,
    syncOpenRatio,
    isRef,
  );

  const labelText = `${shorten(scheme.name, 18)}${isRef ? '（基准）' : ''}`;
  d.text(6, -10, labelText, 12, isRef ? pal.textPrimary : pal.doorSelected, 'start', 650);

  return {
    markup: d.parts.join(''),
    widthMm: f.outerSpanMm,
    heightMm: f.outerHeightMm,
  };
}

/** 序列化整个自由拖拽画布为可独立导出/复制的 PNG-ready SVG */
export function exportFreeStageSvg(params: {
  schemes: CargoScheme[];
  positions: Record<string, SchemeDragPosition>;
  guides: SnapGuideLine[];
  view: Compare2DFace;
  dims: CompareInlineDim[];
  syncOpenRatio: number;
  style: CargoStyle;
  isDark: boolean;
  overlayOpacity: number;
  scale?: number;
}): string {
  const { schemes, positions, guides, view, dims, syncOpenRatio, style, isDark, overlayOpacity } = params;
  const k = params.scale ?? 0.2;
  const pal = getCargoPalette(isDark);
  const bg = isDark ? pal.studioBg : pal.white;
  const face = toWallFace(view);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  schemes.forEach((s) => {
    const geo = resolveBoxGeometry(s.box);
    const f = getFaceDimensions(face, geo);
    const p = positions[s.id] ?? { xMm: 0, yMm: 0 };
    minX = Math.min(minX, p.xMm);
    maxX = Math.max(maxX, p.xMm + f.outerSpanMm);
    minY = Math.min(minY, p.yMm);
    maxY = Math.max(maxY, p.yMm + f.outerHeightMm);
  });

  if (!Number.isFinite(minX)) return '';
  const padMm = 450;
  const viewMinX = minX - padMm;
  const viewMaxX = maxX + padMm;
  const viewMinY = minY - padMm * 0.8;
  const viewMaxY = maxY + padMm * 1.1;

  const width = Math.max(820, Math.round((viewMaxX - viewMinX) * k));
  const height = Math.max(460, Math.round((viewMaxY - viewMinY) * k));
  const toSvgX = (xm: number) => (xm - viewMinX) * k;
  const toSvgY = (ym: number) => (viewMaxY - ym) * k;

  const ref = schemes[0] ?? null;
  const chunks: string[] = [
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${bg}"/>`,
  ];

  schemes.forEach((s, idx) => {
    const isRef = idx === 0;
    const p = positions[s.id] ?? { xMm: 0, yMm: 0 };
    const built = buildFreeStageModelSvg({
      scheme: s,
      refScheme: ref,
      view,
      scale: k,
      dims,
      syncOpenRatio,
      style,
      isDark,
      isRef,
      idPrefix: `ex${idx}-`,
    });
    const tx = toSvgX(p.xMm);
    const ty = toSvgY(p.yMm + built.heightMm);
    const op = isRef ? 1 : overlayOpacity;
    chunks.push(`<g transform="translate(${tx} ${ty})" opacity="${op}">${built.markup}</g>`);
  });

  for (const g of guides) {
    if (g.orientation === 'v') {
      const gx = toSvgX(g.coordMm);
      chunks.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="${height}" stroke="${pal.doorSelected}" stroke-width="1.2" stroke-dasharray="5 4"/>`);
    } else {
      const gy = toSvgY(g.coordMm);
      chunks.push(`<line x1="0" y1="${gy}" x2="${width}" y2="${gy}" stroke="${pal.doorSelected}" stroke-width="1.2" stroke-dasharray="5 4"/>`);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="system-ui,sans-serif">${chunks.join('')}</svg>`;
}
