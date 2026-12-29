import { getCargoPalette } from '../../design-tokens';
import { draftingTools, mm, pair, shorten } from './dimensionLines';
import { drawSection } from './sectionDrawing';
import { buildPanels } from './panels';
import { resolveBoxGeometry } from './boxModel';
import { getFaceDimensions, getStaticClearUv } from './doorKinematics';
import { computeMeasurementReport, computeSectionSlice, resolveSchemeScope } from './measurements';
import type { AnnotationPreset, AxisKey, CargoScheme, ResolvedBoxGeometry, SliceState } from './types';

const axes = ['x', 'y', 'z'] as const;
const titles = { x: '横剖', y: '纵剖', z: '水平剖' };
const directions = { x: '宽 × 高', y: '长 × 高', z: '长 × 宽' };
const faces = { right: '右视', left: '左视', rear: '后视', front: '前视', roof: '俯视' };
export function sectionRange(scheme: CargoScheme, geo: ResolvedBoxGeometry, axis: AxisKey, slice?: SliceState) {
  const { bounds } = resolveSchemeScope(scheme, geo);
  const min = axis === 'x' ? bounds.minX : 0;
  const max = axis === 'x' ? bounds.maxX : axis === 'y' ? bounds.maxY : bounds.maxZ;
  const requested = slice?.axis === axis ? slice.positionMm : slice?.positions?.[axis];
  const position = Math.min(max, Math.max(min, requested ?? (min + max) / 2));
  return { min, max, position };
}

/** 屏幕、剪贴板、文件共用独立 SVG。单图以测量范围为原点绘制，坐标读数仍相对内厢。 */
export function buildDrawingSvg(
  scheme: CargoScheme,
  view: 'summary' | `section_${AxisKey}`,
  options?: { slice?: SliceState; preset?: AnnotationPreset; isDark?: boolean; width?: number; height?: number },
) {
  const geo = resolveBoxGeometry(scheme.box);
  const pal = getCargoPalette(Boolean(options?.isDark));
  const summary = view === 'summary';
  const preset = options?.preset ?? scheme.annotationPreset;
  const detail = summary || preset === 'detailed' || preset === 'custom';
  const dims = summary || preset !== 'clean';
  const scope = resolveSchemeScope(scheme, geo);
  const report = detail ? computeMeasurementReport(scheme, geo) : null;
  const volume = (key: 'body' | 'geometric') => report?.rows.find(r => r.key === key)?.volumeM3.toFixed(3);
  const inner = geo.inner;
  const sections = axes.filter(axis => summary || view === 'section_' + axis).map(axis =>
    computeSectionSlice(scheme, geo, axis, sectionRange(scheme, geo, axis, options?.slice).position));
  const paper = options?.isDark ? pal.studioBg : pal.white;
  const draft = draftingTools(pal, paper);
  const { parts, rect, path, text, dimension } = draft;
  const panels = buildPanels(scheme, geo);
  const width = summary ? 1536 : 1260;
  const doors = scheme.doors.map(d => ({ ...d, ...getStaticClearUv(d, geo) }));
  const mainHeight = Math.max(628, detail && !summary ? 330 + sections[0].occupiedRects.length * 78 : 0);
  const height = summary ? 942 + 30*Math.max(0,Math.ceil(doors.length/4)-1) :
    detail ? Math.max(mainHeight+88, 622+doors.length*28) : 716;
  const lines = pal.gridMajor;
  const ink = pal.dimLine;
  const accent = pal.doorSelected;
  const envelope = `全厢内空  ${pair(inner.length, inner.width)} × ${mm(inner.height)}`;
  const estimated = report?.rows.find(r => r.key === 'geometric')?.isEstimate;
  const capacity = `${shorten(scope.label,8)}毛 / 净容积  ${volume('body')} / ${estimated ? '≈' : ''}${volume('geometric')} m³`;
  const sectionTitle = (s: typeof sections[number]) => `${titles[s.axis]}    ${s.axis.toUpperCase()}=${mm(s.positionMm)} mm`;
  const doorTitle = (d: typeof doors[number]) => `${faces[d.face]}  ${shorten(d.code,7)}   ${pair(d.widthMm,d.heightMm)}`;
  parts.push('<defs>');
  for (const [id,fill,stroke] of [['steel',pal.panelCut,pal.dimMuted],['member',pal.memberRailFill,pal.memberRail]]) {
    parts.push(`<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`);
    rect(0,0,6,6,fill);
    path('M0 0V6',stroke,'',1.5);
    parts.push('</pattern>');
  }
  parts.push('</defs>');
  if (dims) {
    rect(16,16,width-32,height-32,'none',ink,1.3);
    path(`M16 85H${width-16}`,ink);
    rect(36,35,5,30,accent);
    text(56,58,summary ? '货箱汇总图纸' : sectionTitle(sections[0]),24,pal.textPrimary,'start',650);
    text(376,58,shorten(scheme.name,27),19,pal.textSecondary,'start',500,534);
    text(width-36,56,summary ? '尺寸 mm   /   各图独立缩放' : directions[sections[0].axis]+'    /    尺寸 mm',16,ink,'end');
  }
  if (!summary) {
    const sec = sections[0];
    drawSection(draft,sec,geo,panels,doors,detail ? 483 : 630,dims ? 370 : 358,
      !dims ? 'clean' : detail ? 'detail' : 'basic');
    if (dims) {
      const base = height-80;
      path(`M16 ${base}H1244`,ink);
      text(40,base+38,'主通道净距   '+pair(sec.minSpanU,sec.minSpanV)+' mm',18,accent,'start',600);
      text(405,base+38,envelope,16,ink);
      if (detail) text(780,base+38,capacity,16,ink,'start',500,433);
    }
    if (detail) {
      path(`M952 85V${height-80}`,ink);
      const label = (y: number, str: string) => text(974,y,str,17,ink,'start',600);
      label(118,'剖切位置');
      // 横剖、纵剖看俯视定位，水平剖看侧视定位。
      const planH = sec.axis === 'z' ? inner.height : inner.width;
      const k = Math.min(208/inner.length,110/planH);
      const a = 1098-inner.length*k/2;
      const b = 217-planH*k/2;
      const bw = inner.length*k;
      const bh = planH*k;
      rect(a,b,bw,bh,pal.panelInner,ink,1.4);
      rect(a+4,b+4,bw-8,bh-8,'none',lines);
      text(a,149,'前',14,pal.textSecondary);
      text(a+bw,149,'后',14,pal.textSecondary,'end');
      const vertical = sec.axis === 'x';
      const px = a+sec.positionMm*k;
      const py = b+bh-sec.positionMm*k;
      path(vertical ? `M${px} ${b-9}v${bh+18}` : `M${a-9} ${py}h${bw+18}`,accent,'16 3 3 3',2.4);
      text(1098,299,sectionTitle(sec),16,accent,'middle',600);
      path('M952 317H1244 M952 458H1244',lines);
      label(349,'截面面积');
      ['毛面积','构件实占','净面积'].forEach((name,i) => {
        text(974,380+i*30,name,16,pal.textSecondary);
        text(1222,380+i*30,[sec.grossAreaM2,sec.occupiedAreaM2,sec.netAreaM2][i].toFixed(3)+' m²',17,
          i === 2 ? accent : ink,'end',600);
      });
      label(491,'全厢门洞 · 静态净口');
      if (!doors.length) text(974,524,'无门洞',16,pal.dimMuted);
      doors.forEach((d,i) => text(974,522+i*28,doorTitle(d),16,ink,'start',500,250));
      path('M42 114h33',pal.sliceLine,'10 3 2 3',1.3);
      text(83,119,'中心净空',15,pal.sliceLine,'start',600);
      path('M42 141h33',accent,'',1.3);
      text(83,146,'主通道净距',15,accent,'start',600);
      text(924,119,'构件尺寸 / 左下角坐标',15,pal.dimMuted,'end');
    }
  } else {
    text(36,122,envelope,17,ink);
    text(530,122,capacity,17,ink);
    text(1500,122,'原点  内厢前左下角',16,pal.textSecondary,'end');
    path('M16 144H1520 M16 565H1520 M517 144V565 M1019 144V565',ink);
    sections.forEach((sec,i) => {
      const cx = 267+i*501;
      text(cx-226,180,sectionTitle(sec),20,ink,'start',600);
      text(cx+226,180,directions[sec.axis],16,pal.textSecondary,'end');
      drawSection(draft,sec,geo,panels,doors,cx,348,'sheet');
      text(cx,530,`净面积  ${sec.netAreaM2.toFixed(3)} m²    /    实占  ${sec.occupiedAreaM2.toFixed(3)} m²`,16,ink,'middle');
    });
    (['right', 'left', 'rear', 'front'] as const).forEach((face, i) => {
      const f = getFaceDimensions(face, geo);
      const cx = 210 + i * 376;
      const scale = Math.min(265/f.outerSpanMm,155/f.outerHeightMm);
      const w = f.outerSpanMm * scale;
      const h = f.outerHeightMm * scale;
      const x = cx-w/2;
      const y = 701+h/2;
      text(cx,598,faces[face],18,ink,'middle',600);
      rect(x,y-h,w,h,pal.panelInner,ink,1.6);
      rect(x+3,y-h+3,w-6,h-6,'none',lines);
      for (const d of doors.filter(d => d.face === face)) {
        const u = face === 'left' || face === 'front'
          ? f.outerSpanMm - f.innerOffsetStartMm - d.struct.uMax : f.innerOffsetStartMm + d.struct.uMin;
        const top = y - (f.innerFloorOffsetMm + d.struct.vMax) * scale;
        const dw = d.structWidthMm * scale;
        const dh = d.structHeightMm * scale;
        rect(x+u*scale,top,dw,dh,pal.doorSelectedFill,accent);
        const offset = face === 'left' || face === 'front' ? d.frame.rightMm : d.frame.leftMm;
        rect(x+(u+offset)*scale,top+d.frame.topMm*scale,d.widthMm*scale,d.heightMm*scale,paper,accent);
        if (dw > 42 && dh > 22) {
          text(x+u*scale+dw/2,top+dh/2+5,shorten(d.code,4),16,accent,'middle',600);
          if (dh > 64) text(x+u*scale+dw/2,top+dh/2+26,pair(d.widthMm,d.heightMm),14,ink,'middle',500,dw-12);
        }
      }
      dimension(x,y,w,false,String(mm(f.outerSpanMm)),29);
      dimension(x,y,h,true,String(mm(f.outerHeightMm)),-26);
    });
    path('M16 839H1520',ink);
    text(36,873,'全厢门洞 · 静态净口',17,ink,'start',600);
    text(1500,873,'蓝色尺寸为主通道净距，橙色斜线为构件截面',16,pal.textSecondary,'end');
    (doors.length ? doors.map(doorTitle) : ['无门洞']).forEach((row,i) =>
      text(36+i%4*374,906+Math.floor(i/4)*30,row,16,ink));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${options?.width ?? width}" height="${options?.height ?? height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,sans-serif" style="font-variant-numeric:tabular-nums"><rect width="100%" height="100%" fill="${paper}"/>${parts.join('')}</svg>`;
}
