import type { getStaticClearUv } from './doorKinematics';
import type { DoorOpening, ResolvedBoxGeometry, SectionResult } from './types';
import type { buildPanels } from './panels';
import { type Draft, mm, pair, shorten } from './dimensionLines';

export function drawSection(draft: Draft, sec: SectionResult, geo: ResolvedBoxGeometry,
  panels: ReturnType<typeof buildPanels>, doors: (DoorOpening & ReturnType<typeof getStaticClearUv>)[],
  cx: number, cy: number, mode: 'clean'|'basic'|'detail'|'sheet') {
  const { rect, path, text, dimension, pal, parts, paper } = draft;
  const { axis, widthMm: w, heightMm: h, positionMm, centerClearance: c, channelU: u, channelV: v } = sec;
  const small = mode === 'sheet';
  const detail = mode === 'detail';
  const t = geo.thickness;
  const scale = Math.min((small ? 336 : detail ? 486 : 868) / Math.max(w, 1),
    (small ? 206 : 366) / Math.max(h, 1));
  const x = cx - w * scale/2;
  const right = cx + w * scale/2;
  const top = cy - h * scale/2;
  const y = cy + h * scale/2;
  const X = (a: number) => x + a * scale;
  const Y = (a: number) => y - a * scale;
  const format = (a: number) => String(mm(a));
  const size = small ? 15 : 18;

  // 只绘制切面实际相交的板、门框和门槛。分仓的虚拟边界不加板厚。
  const cut = (a: number, b: number, l: number, r: number, low: number, high: number, frame: boolean) => {
    if (positionMm < a || positionMm > b) return;
    const start = sec.uOrigin > 0 ? Math.max(l, sec.uOrigin) : l;
    const end = axis !== 'x' && sec.uOrigin+w < geo.inner.length ? Math.min(r, sec.uOrigin+w) : r;
    rect(X(start-sec.uOrigin), Y(high-sec.vOrigin), (end-start)*scale, (high-low)*scale,
      frame ? pal.frame : 'url(#steel)', pal.panelEdge, 1.3);
  };
  const before = axis === 'x' ? t.left : sec.uOrigin > 0 ? 0 : t.front;
  const after = axis === 'x' ? t.right : sec.uOrigin+w < geo.inner.length ? 0 : t.rear;
  const below = axis === 'z' ? t.left : t.floor;
  const above = axis === 'z' ? t.right : t.roof;
  if (axis !== 'z') rect(X(-before), y, (w+before+after)*scale, t.floor*scale, 'url(#steel)', pal.panelEdge, 1.4);
  for (const p of panels) {
    if (axis === 'x') cut(p.minX,p.maxX,p.minY,p.maxY,p.minZ,p.maxZ,p.frame);
    if (axis === 'y') cut(p.minY,p.maxY,p.minX,p.maxX,p.minZ,p.maxZ,p.frame);
    if (axis === 'z') cut(p.minZ,p.maxZ,p.minX,p.maxX,p.minY,p.maxY,p.frame);
  }
  parts.push(`<rect x="${x}" y="${top}" width="${w*scale}" height="${h*scale}" stroke="${pal.dimMuted}" stroke-dasharray="7 3" fill="none"/>`);
  for (const r of sec.occupiedRects) {
    rect(X(r.uMin-sec.uOrigin),Y(r.vMax-sec.vOrigin),(r.uMax-r.uMin)*scale,(r.vMax-r.vMin)*scale,
      'url(#member)',pal.memberRail,1.6);
  }
  if (mode === 'clean') return;

  // 内尺寸在上、左。蓝色净距从真正限制通道的两个端点引出。
  const inset = small ? 26 : 34;
  dimension(x,top,w*scale,false,format(w),-inset,pal.dimLine,size);
  dimension(x,y,h*scale,true,format(h),-inset,pal.dimLine,size);
  if (detail) {
    const outerWidth = w + before + after;
    const outerHeight = h + below + above;
    if (before && after) dimension(X(-before),Y(h+above),outerWidth*scale,false,
      format(outerWidth),-70+above*scale,pal.dimLine,17);
    dimension(X(-before),Y(-below),outerHeight*scale,true,
      format(outerHeight),-70+before*scale,pal.dimLine,17);
    // 标注实际限宽构件底面到内地板的高度。
    const limiting = axis !== 'z' && sec.occupiedRects.find(r =>
      r.vMin <= u.at && r.vMax >= u.at && r.uMax-sec.uOrigin === u.start && u.start > 0);
    if (limiting && limiting.vMin*scale > 65 && w*scale > 240) {
      dimension(X(u.start),y,limiting.vMin*scale,true,format(limiting.vMin),42,pal.dimLine,16);
    }
  }
  const gap = small ? 32 : 45;
  const sourceY = sec.minSpanU === w ? y : Y(u.at);
  const sourceX = sec.minSpanV === h ? right : X(v.at);
  if (sec.minSpanU > 0) dimension(X(u.start),sourceY,sec.minSpanU*scale,false,
    '净 '+format(sec.minSpanU),y+gap-sourceY,pal.doorSelected,size);
  else text(cx,y+gap,'净距 0',size,pal.doorSelected,'middle',600);
  if (sec.minSpanV > 0) dimension(sourceX,Y(v.start),sec.minSpanV*scale,true,
    '净 '+format(sec.minSpanV),right+gap-sourceX,pal.doorSelected,size);
  else text(right+gap,cy,'净距 0',size,pal.doorSelected,'middle',600);
  if (!detail) {
    path(`M${cx-12} ${cy}h24 M${cx} ${cy-12}v24`,pal.dimMuted);
    return;
  }

  // 中心四条独立射线。箭头指向第一处障碍或内壁，中心处保留十字基准。
  for (const [length, angle] of [[c.left,180],[c.right,0],[c.top,-90],[c.bottom,90]]) {
    const span = length * scale;
    if (span < 1) continue;
    parts.push(`<g transform="translate(${cx} ${cy}) rotate(${angle})">`);
    path(`M0 0H${span}`,pal.sliceLine,'12 4 2 4',1.2);
    parts.push(`<path d="M${span} 0l-9 -3v6Z" fill="${pal.sliceLine}"/>`);
    if (span > 64) {
      const reverse = angle === 180 || angle === 90;
      parts.push(`<g transform="translate(${span/2} 0) rotate(${reverse ? 180 : 0})" paint-order="stroke" stroke="${paper}" stroke-width="4">`);
      text(0,-7,format(length),17,pal.sliceLine,'middle',600);
      parts.push('</g>');
    }
    parts.push('</g>');
  }
  parts.push(`<circle cx="${cx}" cy="${cy}" r="5" stroke="${pal.sliceLine}" fill="${paper}" stroke-width="1.5"/>`);
  if (Math.min(c.left,c.right,c.top,c.bottom)*scale <= 64) {
    text(cx,y+78,`中心净空   左 ${mm(c.left)}   右 ${mm(c.right)}   上 ${mm(c.top)}   下 ${mm(c.bottom)}`,15,pal.sliceLine,'middle');
  }
  // 只有剖切平面穿过静态净口才标注该门。水平剖标门宽，竖剖标门高。
  for (const door of doors) {
    const side = door.face === 'left' || door.face === 'right';
    const rear = door.face === 'rear';
    const { clear, widthMm, heightMm } = door;
    if (door.face === 'roof' || (axis === 'x' && !side) || (axis === 'y' && side)) continue;
    if (!side && (rear ? after === 0 : before === 0)) continue;
    const plan = axis === 'z';
    if (plan ? positionMm < clear.vMin || positionMm > clear.vMax :
      positionMm < clear.uMin || positionMm > clear.uMax) continue;
    const span = plan ? widthMm : heightMm;
    if (span*scale < 90) continue;
    const label = shorten(door.code,5)+'  '+format(span);
    if (plan && side) {
      if (clear.uMin < sec.uOrigin || clear.uMax > sec.uOrigin+w) continue;
      const left = door.face === 'left';
      dimension(X(clear.uMin-sec.uOrigin),left ? y : top,span*scale,false,label,left ? -34 : 42,pal.dimLine,15);
    } else {
      const atRight = rear || door.face === 'right';
      dimension(atRight ? right : x,Y(plan ? clear.uMin : clear.vMin),span*scale,true,label,
        atRight ? -32 : 40,pal.dimLine,15);
    }
  }

  // 引线在两侧按高度排布，密集时沿图框向下延伸，所有构件都保留名称和位置。
  const members = sec.occupiedRects.map(r => ({
    ...r, px: X((r.uMin+r.uMax)/2-sec.uOrigin), py: Y((r.vMin+r.vMax)/2-sec.vOrigin),
  })).sort((a,b) => a.py-b.py);
  for (const side of [-1,1]) {
    const group = members.filter((r,i) => (r.px === cx ? i%2 ? 1 : -1 : Math.sign(r.px-cx)) === side);
    const first = group[0]?.py ?? cy;
    const startY = Math.min(cy+130,Math.max(cy-140,first+(first >= cy ? 58 : -58)));
    group.forEach((r,i) => {
      const py = Math.max(cy-175, Math.min(startY+i*78,cy+155-(group.length-1-i)*78));
      const labelY = group.length > 5 ? cy-170+i*78 : py;
      const anchor = cx+side*330;
      const edge = cx+side*454;
      const px = side < 0 ? X(r.uMin-sec.uOrigin) : X(r.uMax-sec.uOrigin);
      path(`M${px} ${r.py}L${anchor} ${labelY}H${edge}`,pal.memberRail,'',1.3);
      parts.push(`<circle cx="${px}" cy="${r.py}" r="3.2" fill="${pal.memberRail}"/>`);
      const tx = Math.min(anchor,edge)+3;
      text(tx,labelY-8,shorten(r.label,11),16,pal.textPrimary,'start',600,120);
      text(tx,labelY+19,pair(r.uMax-r.uMin,r.vMax-r.vMin),15,pal.textSecondary,'start',500,120);
      text(tx,labelY+38,`(${mm(r.uMin)}, ${mm(r.vMin)})`,14,pal.dimMuted,'start',400,120);
    });
  }
}
