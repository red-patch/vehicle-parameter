import { compactLabels, labelPositions } from './sectionLabels';
import {
  getDoorCertaintyStatus,
  getMemberCertaintyStatus,
  isDoorFrameLocked,
  isDoorFrameUncertain,
  isFaceLocked,
  isFaceUncertain,
  isParamLocked,
  isParamUncertain,
} from './paramCertainty';
import type { ExpandedSolid } from './measurements';
import type { evaluateOpeningMetrics, getStaticClearUv } from './doorKinematics';
import type { CargoScheme, DoorOpening, ResolvedBoxGeometry, SectionResult, WallFace } from './types';
import type { buildPanels } from './panels';
import { type Draft, mm, pair, shorten } from './dimensionLines';

export function drawSection(
  draft: Draft,
  sec: SectionResult,
  geo: ResolvedBoxGeometry,
  panels: ReturnType<typeof buildPanels>,
  solids: ExpandedSolid[],
  doors: (DoorOpening & ReturnType<typeof getStaticClearUv> & { metrics: ReturnType<typeof evaluateOpeningMetrics> })[],
  cx: number,
  cy: number,
  mode: 'clean' | 'basic' | 'detail',
  real: boolean,
  wide: boolean,
  scheme?: CargoScheme,
) {
  const { rect, path, text, dimension, pal, parts, paper } = draft;
  const { axis, widthMm: w, heightMm: h, positionMm, centerClearance: c, channelU: u, channelV: v } = sec;

  const detail = mode === 'detail';
  const t = geo.thickness;
  const narrow = detail && !wide;
  const scale = Math.min((narrow ? 486 : detail ? 726 : 756) / Math.max(w, 1), 366 / Math.max(h, 1));
  const x = cx - (w * scale) / 2;
  const right = cx + (w * scale) / 2;
  const top = cy - (h * scale) / 2;
  const y = cy + (h * scale) / 2;
  const X = (a: number) => x + a * scale;
  const Y = (a: number) => y - a * scale;
  const format = (a: number) => String(mm(a));
  const size = 18;

  // 内腔远侧投影仅作背景，不参与切面占用。
  const steel = real ? 'url(#alloy)' : 'url(#steel)';
  rect(x, top, w * scale, h * scale, real ? 'url(#recess)' : paper);
  const far = axis === 'x' ? 'front' : axis === 'y' ? 'left' : null;
  parts.push(`<g opacity="${real ? 0.46 : 0.24}" stroke-dasharray="${real ? 'none' : '6 4'}">`);
  for (const d of doors.filter((d) => d.face === far)) {
    const l = Math.max(0, d.struct.uMin - sec.uOrigin),
      r = Math.min(w, d.struct.uMax - sec.uOrigin);
    if (r <= l) continue;
    rect(
      X(l),
      Y(d.struct.vMax),
      (r - l) * scale,
      d.structHeightMm * scale,
      real ? 'url(#leaf)' : 'none',
      pal.dimMuted,
      2,
    );
    if (d.leaves.length === 2) path(`M${X((l + r) / 2)} ${Y(d.struct.vMin)}V${Y(d.struct.vMax)}`, pal.dimMuted);
  }
  parts.push('</g>');
  // 沿负轴观察。只投影剖切面后方实体，裁至当前仓，不参与测量和标注。
  parts.push(`<g opacity="${real ? 0.54 : 0.32}" stroke-dasharray="${real ? 'none' : '6 4'}">`);
  for (const { aabb: b } of solids) {
    if ((axis === 'x' ? b.maxX : axis === 'y' ? b.maxY : b.maxZ) >= positionMm) continue;
    const l = Math.max(0, (axis === 'x' ? b.minY : b.minX) - sec.uOrigin);
    const r = Math.min(w, (axis === 'x' ? b.maxY : b.maxX) - sec.uOrigin);
    const bottom = (axis === 'z' ? b.minY : b.minZ) - sec.vOrigin;
    const upper = (axis === 'z' ? b.maxY : b.maxZ) - sec.vOrigin;
    rect(X(l), Y(upper), (r - l) * scale, (upper - bottom) * scale, real ? 'url(#alloy)' : 'none', pal.dimMuted, 1.2);
  }
  parts.push('</g>');
  if (real) {
    rect(x, top, w * scale, h * scale, 'url(#shadeX)');
    rect(x, top, w * scale, h * scale, 'url(#shadeY)');
  }
  // 只绘制切面实际相交的板、门框和门槛。分仓的虚拟边界不加板厚。
  const cut = (
    a: number,
    b: number,
    l: number,
    r: number,
    low: number,
    high: number,
    frame: boolean,
    face: WallFace,
  ) => {
    if (positionMm < a || positionMm > b) return;
    const start = sec.uOrigin > 0 ? Math.max(l, sec.uOrigin) : l;
    const end = axis !== 'x' && sec.uOrigin + w < geo.inner.length ? Math.min(r, sec.uOrigin + w) : r;
    const uncertain = frame
      ? Boolean(scheme?.doors.some((d) => d.face === face && isDoorFrameUncertain(scheme, d.id)))
      : isFaceUncertain(scheme, face);
    const locked = !uncertain && (frame
      ? Boolean(scheme?.doors.some((d) => d.face === face && isDoorFrameLocked(scheme, d.id)))
      : isFaceLocked(scheme, face));
    if (uncertain) {
      parts.push('<g stroke-dasharray="5 3">');
      rect(
        X(start - sec.uOrigin),
        Y(high - sec.vOrigin),
        (end - start) * scale,
        (high - low) * scale,
        'url(#uncertain)',
        pal.warnStroke,
        1.6,
      );
      parts.push('</g>');
      return;
    }
    rect(
      X(start - sec.uOrigin),
      Y(high - sec.vOrigin),
      (end - start) * scale,
      (high - low) * scale,
      locked ? pal.doorSelectedFill : frame ? pal.frame : steel,
      locked ? pal.doorSelected : pal.panelEdge,
      locked ? 2 : 1.3,
    );
  };
  const before = axis === 'x' ? t.left : sec.uOrigin > 0 ? 0 : t.front;
  const after = axis === 'x' ? t.right : sec.uOrigin + w < geo.inner.length ? 0 : t.rear;
  const below = axis === 'z' ? t.left : t.floor;
  const above = axis === 'z' ? t.right : t.roof;

  // 计算当前剖切面切到的门沿/门槛偏移（相对货台面 Z = 0，负=门檐下沉，0=齐平，正=上凸门槛）
  const sillOffsetOf = (d: (typeof doors)[number]) =>
    d.frame.sillHeightMm < 0 && d.frame.bottomMm <= 0
      ? d.frame.sillHeightMm
      : Math.max(d.frame.sillHeightMm, d.frame.bottomMm);
  const cutDoorsOnSide =
    axis === 'z'
      ? []
      : doors.filter((d) => {
          if (d.hidden || d.face === 'roof') return false;
          const side = d.face === 'left' || d.face === 'right';
          if (side !== (axis === 'x')) return false;
          if (!side && (d.face === 'rear' ? after === 0 : before === 0)) return false;
          return positionMm >= d.struct.uMin && positionMm <= d.struct.uMax;
        });

  if (axis !== 'z') {
    const floorUnc = isFaceUncertain(scheme, 'floor');
    const floorLocked = !floorUnc && isFaceLocked(scheme, 'floor');
    if (floorUnc) parts.push('<g stroke-dasharray="5 3">');
    rect(
      X(-before),
      y,
      (w + before + after) * scale,
      t.floor * scale,
      floorUnc ? 'url(#uncertain)' : floorLocked ? pal.doorSelectedFill : steel,
      floorUnc ? pal.warnStroke : floorLocked ? pal.doorSelected : pal.panelEdge,
      floorUnc || floorLocked ? 1.8 : 1.4,
    );
    if (floorUnc) parts.push('</g>');
    // 凸显货台面（花纹地板上表面 Z = 0）
    const platUnc = isParamUncertain(scheme, 'box.floorHeightMm');
    const platLocked = isParamLocked(scheme, 'box.floorHeightMm');
    path(
      `M${x} ${y}H${right}`,
      platUnc ? pal.warnStroke : platLocked ? pal.doorSelected : pal.panelEdge,
      platUnc ? '6 3' : '',
      platLocked ? 2.8 : 2.4,
    );
    // 在剖切门洞所在侧绘制门檐下沉台阶或上凸门槛高亮轮廓
    for (const d of cutDoorsOnSide) {
      const sillMm = sillOffsetOf(d);
      const sillUnc = isDoorFrameUncertain(scheme, d.id, 'sill');
      const atRight = d.face === 'right' || d.face === 'rear';
      const edgeThick = Math.max((atRight ? after : before) * scale, 10);
      const edgeX = atRight ? right : x - edgeThick;
      if (sillMm < 0) {
        const dropPx = Math.max(Math.abs(sillMm) * scale, 14);
        const lipY = y + dropPx;
        const slabBottom = y + t.floor * scale;
        // 门檐下沉槽口与包边台阶（先挖出货台面以下至门檐面的台阶缺口，再画下沉门檐实心边梁）
        rect(edgeX, y - 0.5, edgeThick, Math.min(dropPx + 0.5, Math.max(0, slabBottom - y + 0.5)), paper, 'none', 0);
        if (sillUnc) parts.push('<g stroke-dasharray="4 2">');
        rect(
          edgeX,
          lipY,
          edgeThick,
          Math.max(slabBottom - lipY, 6),
          sillUnc ? 'url(#uncertain)' : pal.sill,
          sillUnc ? pal.warnStroke : pal.frame,
          1.5,
        );
        if (sillUnc) parts.push('</g>');
        // 清晰折线：货台面 → 垂直落差 → 下沉门檐面
        const stepX = atRight ? right : x;
        const lipOutX = atRight ? right + edgeThick : x - edgeThick;
        path(`M${stepX} ${y}V${lipY}H${lipOutX}`, sillUnc ? pal.warnStroke : pal.frame, sillUnc ? '4 2' : '', 2.2);
      } else if (sillMm > 0) {
        const risePx = Math.max(sillMm * scale, 8);
        if (sillUnc) parts.push('<g stroke-dasharray="4 2">');
        rect(
          edgeX,
          y - risePx,
          edgeThick,
          risePx,
          sillUnc ? 'url(#uncertain)' : pal.sill,
          sillUnc ? pal.warnStroke : pal.frame,
          1.4,
        );
        if (sillUnc) parts.push('</g>');
      }
    }
  }
  for (const p of panels) {
    if (axis === 'x') cut(p.minX, p.maxX, p.minY, p.maxY, p.minZ, p.maxZ, p.frame, p.face);
    if (axis === 'y') cut(p.minY, p.maxY, p.minX, p.maxX, p.minZ, p.maxZ, p.frame, p.face);
    if (axis === 'z') cut(p.minZ, p.maxZ, p.minX, p.maxX, p.minY, p.maxY, p.frame, p.face);
  }
  parts.push(
    `<rect x="${x}" y="${top}" width="${w * scale}" height="${h * scale}" stroke="${pal.dimMuted}" stroke-dasharray="7 3" fill="none"/>`,
  );
  for (const r of sec.occupiedRects) {
    const mStatus = getMemberCertaintyStatus(scheme, r.memberId);
    if (mStatus === 'uncertain') parts.push('<g stroke-dasharray="5 3">');
    rect(
      X(r.uMin - sec.uOrigin),
      Y(r.vMax - sec.vOrigin),
      (r.uMax - r.uMin) * scale,
      (r.vMax - r.vMin) * scale,
      mStatus === 'uncertain'
        ? 'url(#uncertain)'
        : mStatus === 'locked'
          ? pal.doorSelectedFill
          : real
            ? pal.memberRailFill
            : 'url(#member)',
      mStatus === 'uncertain'
        ? pal.warnStroke
        : mStatus === 'locked'
          ? pal.doorSelected
          : pal.memberRail,
      mStatus === 'locked' ? 2.2 : 1.6,
    );
    if (mStatus === 'uncertain') parts.push('</g>');
  }
  // 凸门扇与剖切面的交线按极角闭合，超出图框的开启轮廓裁在尺寸界线内。
  const clip = 'cut-' + axis;
  parts.push(
    `<clipPath id="${clip}"><rect x="${x - 24}" y="${top - 24}" width="${w * scale + 48}" height="${h * scale + 48}"/></clipPath><g clip-path="url(#${clip})">`,
  );
  const ai = { x: 0, y: 1, z: 2 }[axis];
  for (const door of doors) {
    if (door.hidden) continue;
    const metrics = door.metrics;
    for (const leaf of metrics.leafPoses)
      for (const poly of leaf.polyhedra) {
        const points: number[][] = [];
        for (let i = 0; i < 8; i++)
          for (const j of [Math.floor(i / 4) * 4 + ((i + 1) % 4), i + 4]) {
            const a = poly.vertices[i],
              b = poly.vertices[j];
            if (!a || !b || a[ai] === b[ai]) continue;
            const k = (positionMm - a[ai]) / (b[ai] - a[ai]);
            if (k < 0 || k > 1) continue;
            const p = a.map((v, n) => v + k * (b[n] - v));
            points.push([X(p[axis === 'x' ? 1 : 0] - sec.uOrigin), Y(p[axis === 'z' ? 1 : 2] - sec.vOrigin)]);
          }
        if (points.length < 3) continue;
        const mean = (j: number) => points.reduce((sum, p) => sum + p[j], 0) / points.length;
        const mx = mean(0),
          my = mean(1);
        const angle = (p: number[]) => Math.atan2(p[1] - my, p[0] - mx);
        points.sort((a, b) => angle(a) - angle(b));
        const open = door.leaves.find((l) => l.id === leaf.leafId)?.openRatio;
        parts.push(
          `<polygon points="${points.join(' ')}" fill="${open ? 'none' : steel}" stroke="${pal.doorSelected}" stroke-dasharray="${open ? '5 3' : 'none'}"/>`,
        );
      }
  }
  parts.push('</g>');
  if (mode === 'clean') return;

  // 引线先画，标注文字的底色留白会自然打断穿过数值的线。
  const compact = detail && compactLabels(sec);
  const members = sec.occupiedRects
    .map((r, i) => ({ ...r, number: i + 1 }))
    .filter(
      (r) =>
        detail ||
        r.uMax - sec.uOrigin === u.start ||
        r.uMin - sec.uOrigin === u.end ||
        r.vMax - sec.vOrigin === v.start ||
        r.vMin - sec.vOrigin === v.end,
    )
    .map((r) => ({
      ...r,
      px: X((r.uMin + r.uMax) / 2 - sec.uOrigin),
      py: Y((r.vMin + r.vMax) / 2 - sec.vOrigin),
    }))
    .sort((a, b) => a.py - b.py);
  for (const side of [-1, 1]) {
    const group = members.filter((r, i) => (r.px === cx ? (i % 2 ? 1 : -1) : Math.sign(r.px - cx)) === side);
    const heights = group.map((r) => r.py + (compact ? 0 : r.py >= cy ? 44 : -44));
    const positions = labelPositions(heights, cy - 184, cy + 168, compact ? 30 : 76);
    group.forEach((r, i) => {
      const labelY = positions[i];
      const anchor = cx + side * (narrow ? 330 : 455);
      const edge = cx + side * (narrow ? 454 : 590);
      const px = side < 0 ? X(r.uMin - sec.uOrigin) : X(r.uMax - sec.uOrigin);
      const mStatus = getMemberCertaintyStatus(scheme, r.memberId);
      const mColor =
        mStatus === 'uncertain'
          ? pal.warnStroke
          : mStatus === 'locked'
            ? pal.doorSelected
            : pal.memberRail;
      const mTag = mStatus === 'uncertain' ? '?' : mStatus === 'locked' ? ' [锁]' : '';
      path(`M${px} ${r.py}L${anchor} ${labelY}H${edge}`, mColor, mStatus === 'uncertain' ? '5 3' : '', 1.3);
      parts.push(`<circle cx="${px}" cy="${r.py}" r="3.2" fill="${mColor}"/>`);
      const tx = Math.min(anchor, edge) + 3;
      if (compact) {
        text(
          tx,
          labelY - 6,
          String(r.number).padStart(2, '0') + '  ' + shorten(r.label, 7) + mTag,
          16,
          mStatus === 'confirmed' ? pal.textPrimary : mColor,
          'start',
          600,
          120,
        );
        return;
      }
      text(
        tx,
        labelY - 8,
        shorten(r.label, 11) + mTag,
        16,
        mStatus === 'confirmed' ? pal.textPrimary : mColor,
        'start',
        600,
        120,
      );
      if (!detail) return;
      text(tx, labelY + 19, pair(r.uMax - r.uMin, r.vMax - r.vMin), 15, pal.textSecondary, 'start', 500, 120);
      text(tx, labelY + 38, `(${mm(r.uMin)}, ${mm(r.vMin)})`, 14, pal.dimMuted, 'start', 400, 120);
    });
  }

  // 内尺寸在上、左。蓝色净距从真正限制通道的两个端点引出。
  const inset = 34;
  const wKey = axis === 'x' ? 'box.inner.width' : 'box.inner.length';
  const hKey = axis === 'z' ? 'box.inner.width' : 'box.inner.height';
  const owKey = axis === 'x' ? 'box.outer.width' : 'box.outer.length';
  const ohKey = axis === 'z' ? 'box.outer.width' : 'box.outer.height';
  const wUnc = isParamUncertain(scheme, wKey);
  const wLocked = isParamLocked(scheme, wKey);
  const hUnc = isParamUncertain(scheme, hKey);
  const hLocked = isParamLocked(scheme, hKey);
  dimension(
    x,
    top,
    w * scale,
    false,
    format(w) + (wUnc ? '?' : wLocked ? ' [锁]' : ''),
    -inset,
    wUnc ? pal.warnStroke : wLocked ? pal.doorSelected : pal.dimLine,
    size,
  );
  dimension(
    x,
    y,
    h * scale,
    true,
    format(h) + (hUnc ? '?' : hLocked ? ' [锁]' : ''),
    -inset,
    hUnc ? pal.warnStroke : hLocked ? pal.doorSelected : pal.dimLine,
    size,
  );
  if (detail) {
    const outerWidth = w + before + after;
    const outerHeight = h + below + above;
    const owLocked = isParamLocked(scheme, owKey);
    const ohLocked = isParamLocked(scheme, ohKey);
    const owUnc =
      !owLocked &&
      (isParamUncertain(scheme, owKey) ||
        wUnc ||
        isFaceUncertain(scheme, axis === 'x' ? 'left' : 'front') ||
        isFaceUncertain(scheme, axis === 'x' ? 'right' : 'rear'));
    const ohUnc =
      !ohLocked &&
      (isParamUncertain(scheme, ohKey) ||
        hUnc ||
        isFaceUncertain(scheme, axis === 'z' ? 'left' : 'floor') ||
        isFaceUncertain(scheme, axis === 'z' ? 'right' : 'roof'));
    if (before && after)
      dimension(
        X(-before),
        Y(h + above),
        outerWidth * scale,
        false,
        format(outerWidth) + (owUnc ? '?' : owLocked ? ' [锁]' : ''),
        -70 + above * scale,
        owUnc ? pal.warnStroke : owLocked ? pal.doorSelected : pal.dimLine,
        17,
      );
    dimension(
      X(-before),
      Y(-below),
      outerHeight * scale,
      true,
      format(outerHeight) + (ohUnc ? '?' : ohLocked ? ' [锁]' : ''),
      -70 + before * scale,
      ohUnc ? pal.warnStroke : ohLocked ? pal.doorSelected : pal.dimLine,
      17,
    );
    // 短尺寸从构件边界引出，竖向链沿实际安装侧排布。
    const limit =
      !compactLabels(sec) &&
      sec.occupiedRects.find(
        (r) => r.uMin - sec.uOrigin <= v.at && r.uMax - sec.uOrigin >= v.at && r.vMax - sec.vOrigin === v.start,
      );
    if (limit && axis !== 'z' && w * scale > 230) {
      const left = v.at < w / 2;
      const px = left ? X(limit.uMax - sec.uOrigin) : X(limit.uMin - sec.uOrigin);
      const base = limit.vMin - sec.vOrigin;
      if (base * scale > 52) dimension(px, y, base * scale, true, format(base), left ? 64 : -64, pal.dimLine, 16);
    }
    if (u.start > 0 && u.start * scale < 65) text(x - 5, y + 41, format(u.start), 15, pal.memberRail, 'end', 600);
    if (u.end < w && (w - u.end) * scale < 65)
      text(right + 5, y + 41, format(w - u.end), 15, pal.memberRail, 'start', 600);
  }
  const gap = 45;
  const sourceY = sec.minSpanU === w ? y : Y(u.at);
  const sourceX = sec.minSpanV === h ? right : X(v.at);
  if (sec.minSpanU > 0)
    dimension(
      X(u.start),
      sourceY,
      sec.minSpanU * scale,
      false,
      '净 ' + format(sec.minSpanU),
      y + gap - sourceY,
      pal.doorSelected,
      size,
    );
  else text(cx, y + gap, '净距 0', size, pal.doorSelected, 'middle', 600);
  if (sec.minSpanV > 0)
    dimension(
      sourceX,
      Y(v.start),
      sec.minSpanV * scale,
      true,
      '净 ' + format(sec.minSpanV),
      right + gap - sourceX,
      pal.doorSelected,
      size,
    );
  else text(right + gap, cy, '净距 0', size, pal.doorSelected, 'middle', 600);
  if (!detail) {
    path(`M${cx - 12} ${cy}h24 M${cx} ${cy - 12}v24`, pal.dimMuted);
  } else {
    // 中心四条独立射线。箭头指向第一处障碍或内壁，中心处保留十字基准。
    for (const [length, angle] of [
      [c.left, 180],
      [c.right, 0],
      [c.top, -90],
      [c.bottom, 90],
    ]) {
      const span = length * scale;
      if (span < 1) continue;
      parts.push(`<g transform="translate(${cx} ${cy}) rotate(${angle})">`);
      path(`M0 0H${span}`, pal.sliceLine, '12 4 2 4', 1.2);
      parts.push(`<path d="M${span} 0l-9 -3v6Z" fill="${pal.sliceLine}"/>`);
      if (span > 64) {
        const reverse = angle === 180 || angle === 90;
        parts.push(
          `<g transform="translate(${span / 2} 0) rotate(${reverse ? 180 : 0})" paint-order="stroke" stroke="${paper}" stroke-width="4">`,
        );
        text(0, -7, format(length), 17, pal.sliceLine, 'middle', 600);
        parts.push('</g>');
      }
      parts.push('</g>');
    }
    parts.push(`<circle cx="${cx}" cy="${cy}" r="5" stroke="${pal.sliceLine}" fill="${paper}" stroke-width="1.5"/>`);
    if (Math.min(c.left, c.right, c.top, c.bottom) * scale <= 64) {
      text(
        cx,
        y + 78,
        `中心净空   左 ${mm(c.left)}   右 ${mm(c.right)}   上 ${mm(c.top)}   下 ${mm(c.bottom)}`,
        15,
        pal.sliceLine,
        'middle',
      );
    }
  }
  // 货台、门檐与两者差值标注（横剖及纵剖切到门洞时显示）
  if (axis !== 'z' && geo.floorHeightMm >= 0) {
    const platMm = mm(geo.floorHeightMm);
    const labeledSides = new Set<'left' | 'right'>();
    for (const d of cutDoorsOnSide) {
      const atRight = d.face === 'right' || d.face === 'rear';
      const sideKey: 'left' | 'right' = atRight ? 'right' : 'left';
      if (labeledSides.has(sideKey)) continue;
      labeledSides.add(sideKey);

      const sillMm = sillOffsetOf(d);
      const sillRounded = mm(sillMm);
      const lipElevMm = Math.max(0, mm(geo.floorHeightMm + sillMm));
      const isDrop = sillMm < 0;
      const isRaise = sillMm > 0;
      const platUnc = isParamUncertain(scheme, 'box.floorHeightMm');
      const platLocked = isParamLocked(scheme, 'box.floorHeightMm');
      const sillUnc = isDoorFrameUncertain(scheme, d.id, 'sill');
      const sillLocked = isDoorFrameLocked(scheme, d.id, 'sill');
      const platTag = platUnc ? '?' : platLocked ? ' [锁]' : '';
      const sillTag = sillUnc ? '?' : sillLocked ? ' [锁]' : '';
      const diffColor = sillUnc || platUnc ? pal.warnStroke : sillLocked || platLocked ? pal.doorSelected : pal.measureHighlight;
      const edgeThick = Math.max((atRight ? after : before) * scale, 10);
      const lipY = isDrop
        ? y + Math.max(Math.abs(sillMm) * scale, 14)
        : isRaise
          ? y - Math.max(sillMm * scale, 8)
          : y;
      const markerX = atRight
        ? right + Math.max(after * scale + 18, 66)
        : x - Math.max(before * scale + 18, detail ? 94 : 66);
      const extFromX = atRight ? right + edgeThick : x - edgeThick;
      const textX = atRight ? markerX + 8 : markerX - 8;
      const anchor = atRight ? 'start' : 'end';

      // 货台面与门檐面两条水平延伸虚线 + 竖向差值双端标尺
      path(`M${atRight ? right : x} ${y}H${markerX + (atRight ? 4 : -4)}`, platUnc ? pal.warnStroke : platLocked ? pal.doorSelected : pal.dimLine, '4 3', 1);
      if (isDrop || isRaise) {
        path(`M${extFromX} ${lipY}H${markerX + (atRight ? 4 : -4)}`, diffColor, '4 3', 1);
        path(
          `M${markerX} ${y}V${lipY} M${markerX - 4} ${y}h8 M${markerX - 4} ${lipY}h8`,
          diffColor,
          '',
          1.6,
        );
        const topLabelY = Math.min(y, lipY);
        text(textX, topLabelY + 4, `货台 ${platMm}${platTag}`, 13.5, platUnc ? pal.warnStroke : platLocked ? pal.doorSelected : pal.dimLine, anchor, 600);
        text(
          textX,
          topLabelY + 21,
          (isDrop ? `门檐 ${lipElevMm}` : `门檐 +${sillRounded}`) + sillTag,
          13.5,
          sillUnc ? pal.warnStroke : sillLocked ? pal.doorSelected : pal.textPrimary,
          anchor,
          600,
        );
        text(
          textX,
          topLabelY + 38,
          (isDrop ? `差值 -${Math.abs(sillRounded)}` : `差值 +${sillRounded}`) + (sillUnc || platUnc ? '?' : ''),
          13.5,
          diffColor,
          anchor,
          700,
        );
      } else {
        text(textX, y + 4, `货台 ${platMm}${platTag}`, 13.5, platUnc ? pal.warnStroke : platLocked ? pal.doorSelected : pal.dimLine, anchor, 600);
        text(textX, y + 21, `门檐齐平 (差 0${sillTag})`, 13, sillUnc ? pal.warnStroke : sillLocked ? pal.doorSelected : pal.textSecondary, anchor, 500);
      }
    }

    // 未切到任何门洞时，在货台下方右侧/居中放简洁货台标高基准（避免与 detail 中心净空文本重合）
    if (labeledSides.size === 0 && axis === 'x') {
      const platUnc = isParamUncertain(scheme, 'box.floorHeightMm');
      const platLocked = isParamLocked(scheme, 'box.floorHeightMm');
      const datumX = x + Math.min(36, (w * scale) / 4);
      path(`M${datumX} ${y}l-5 -9h10Z`, platUnc ? pal.warnStroke : platLocked ? pal.doorSelected : pal.dimLine, '', 1.1);
      text(datumX + 10, y - 4, `货台 ${platMm}${platUnc ? '?' : platLocked ? ' [锁]' : ''}`, 13.5, platUnc ? pal.warnStroke : platLocked ? pal.doorSelected : pal.dimLine, 'start', 600);
    }
  }

  // 只有剖切平面穿过静态净口才标注该门。水平剖标门宽，竖剖标门高。
  for (const door of doors) {
    const side = door.face === 'left' || door.face === 'right';
    const rear = door.face === 'rear';
    const { clear, widthMm, heightMm } = door;
    if (door.face === 'roof' || (axis === 'x' && !side) || (axis === 'y' && side)) continue;
    if (!side && (rear ? after === 0 : before === 0)) continue;
    const plan = axis === 'z';
    if (plan ? positionMm < clear.vMin || positionMm > clear.vMax : positionMm < clear.uMin || positionMm > clear.uMax)
      continue;
    const span = plan ? widthMm : heightMm;
    if (span <= 0) continue;
    const dStatus = getDoorCertaintyStatus(scheme, door.id);
    const dColor =
      dStatus === 'uncertain' ? pal.warnStroke : dStatus === 'locked' ? pal.doorSelected : pal.dimLine;
    const dTag = dStatus === 'uncertain' ? '?' : dStatus === 'locked' ? ' [锁]' : '';
    const label = shorten(door.code, 5) + '  ' + format(span) + dTag;
    if (span * scale < 90) {
      // 短洞口尺寸在表中保留，图中用编号定位。
      const mid = plan ? (clear.uMin + clear.uMax) / 2 : (clear.vMin + clear.vMax) / 2;
      if (plan && side && (mid < sec.uOrigin || mid > sec.uOrigin + w)) continue;
      const a = plan && side ? X(mid - sec.uOrigin) : rear || door.face === 'right' ? right - 36 : x + 36;
      const b = plan && side ? (door.face === 'left' ? y - 32 : top + 32) : Y(mid);
      text(a, b, shorten(door.code, 5) + dTag, 15, dColor, 'middle', 600);
      continue;
    }
    if (plan && side) {
      if (clear.uMin < sec.uOrigin || clear.uMax > sec.uOrigin + w) continue;
      const left = door.face === 'left';
      dimension(
        X(clear.uMin - sec.uOrigin),
        left ? y : top,
        span * scale,
        false,
        label,
        left ? -34 : 42,
        dColor,
        15,
      );
    } else {
      const atRight = rear || door.face === 'right';
      dimension(
        atRight ? right : x,
        Y(plan ? clear.uMin : clear.vMin),
        span * scale,
        true,
        label,
        atRight ? -32 : 40,
        dColor,
        15,
      );
    }
  }
}
