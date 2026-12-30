import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Box3, OrthographicCamera, Vector3, type Camera } from 'three';
import { getCargoPalette } from '../../../design-tokens';
import { labelPositions } from '../../../utils/cargoBox/sectionLabels';
import { sectionRange } from '../../../utils/cargoBox/drawing';
import { draftingTools, mm, pair, shorten } from '../../../utils/cargoBox/dimensionLines';
import type { CargoScene3DProps } from './CargoScene3D';

const point = (x: number, y: number, z: number) => new Vector3(x, z, -y).multiplyScalar(0.001);

type Geometry = Pick<
  CargoScene3DProps,
  'boxGeo' | 'openings' | 'scheme' | 'slice' | 'previewMode' | 'chassisResult' | 'selected'
>;
function axonometric({ boxGeo, openings, previewMode, chassisResult, scheme }: Geometry, aspect: number) {
  const camera = new OrthographicCamera(-aspect, aspect, 1, -1, 0.01, 150);
  const { length: l, width: w, height: h } = boxGeo.inner,
    t = boxGeo.thickness;
  camera.position.set(32, 22, -42);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const bounds = new Box3();
  const add = (p: Vector3) => bounds.expandByPoint(p.applyMatrix4(camera.matrixWorldInverse));
  for (const x of [-t.front, l + t.rear])
    for (const y of [-t.left, w + t.right]) for (const z of [-t.floor, h + t.roof]) add(point(x, y, z));
  for (const op of openings)
    for (const leaf of op.leafPoses) for (const poly of leaf.polyhedra) for (const v of poly.vertices) add(point(...v));
  if (previewMode === 'vehicle' && chassisResult && scheme.chassisPreview.visible && scheme.chassisPreview.enabled) {
    const c = chassisResult;
    for (const x of [0, c.combinedLengthMm])
      for (const y of [-1, 1])
        for (const z of [0, c.combinedHeightMm])
          add(point(x - c.boxOuterFrontXMm - t.front, w / 2 + (y * c.combinedWidthMm) / 2, z - c.innerFloorHeightMm));
  }
  const center = bounds.getCenter(new Vector3()),
    size = bounds.getSize(new Vector3());
  camera.translateX(center.x);
  camera.translateY(center.y);
  camera.zoom = 1.72 / Math.max(size.x / aspect, size.y);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

function annotations(props: Geometry, camera: Camera, width: number, height: number, dark: boolean) {
  const { scheme, boxGeo, slice, openings } = props;
  if (scheme.annotationPreset === 'clean') return '';
  const pal = getCargoPalette(dark);
  const { parts, path, text } = draftingTools(pal, pal.white);
  const project = (x: number, y: number, z: number) => {
    const p = point(x, y, z).project(camera);
    return [((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2];
  };
  const { length: l, width: w, height: h } = boxGeo.inner;
  const detail = scheme.annotationPreset !== 'basic';
  const tint = pal.doorSelected;
  const paper = dark ? pal.studioBg : pal.white;
  const markers: number[][] = [];
  const symbols: string[] = [];
  const unit = width >= 1000 ? 1.35 : 1;
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
  // 只画朝向观察者的箱面。翻转视角时切线仍落在可见的棱上。
  const toward = camera.getWorldDirection(new Vector3()).negate();
  const sx = toward.x >= 0 ? l : 0,
    sy = toward.z <= 0 ? w : 0,
    sz = toward.y >= 0 ? h : 0;
  if (detail) {
    for (const [axis, id] of [
      ['x', 'A'],
      ['y', 'B'],
      ['z', 'C'],
    ] as const) {
      const pos = sectionRange(scheme, boxGeo, axis, slice).position;
      const [a, b, c] =
        axis === 'x'
          ? [project(pos, sy, h - sz), project(pos, sy, sz), project(pos, w - sy, sz)]
          : axis === 'y'
            ? [project(l - sx, pos, sz), project(sx, pos, sz), project(sx, pos, h - sz)]
            : [project(sx, w - sy, pos), project(sx, sy, pos), project(l - sx, sy, pos)];
      path(`M${a}L${b}L${c}`, paper, '', 2.2 * unit);
      path(`M${a}L${b}L${c}`, tint, '12 4 2 4', 1.3 * unit);
      const angle = Math.atan2(c[1] - b[1], c[0] - b[0]);
      const radius = 13 * unit;
      const x = clamp(c[0] + Math.cos(angle) * 20 * unit, radius + 3, width - radius - 3);
      let y = clamp(c[1] + Math.sin(angle) * 20 * unit, radius + 3, height - radius - 3);
      if (!markers.every(([u, v]) => Math.hypot(u - x, v - y) > 2 * radius + 2)) {
        const step = radius * 2 + 4;
        const slot = [1, -1, 2, -2]
          .map((n) => y + n * step)
          .find(
            (t) =>
              t >= radius &&
              t <= height - radius &&
              markers.every(([u, v]) => Math.hypot(u - x, v - t) > 2 * radius + 2),
          );
        if (slot !== undefined) y = slot;
      }
      markers.push([x, y]);
      const start = parts.length;
      path(`M${c}L${x} ${y}`, tint);
      parts.push(
        `<g data-axis="${axis}" style="pointer-events:auto;cursor:pointer"><title>${id}–${id}  ${axis.toUpperCase()}=${mm(pos)}</title><path transform="translate(${c}) rotate(${(angle * 180) / Math.PI})" fill="${tint}" d="M0 0l-10 -4v8Z"/><circle cx="${x}" cy="${y}" r="${radius}" fill="${tint}" stroke="${paper}"/>`,
      );
      text(x, y + 5 * unit, id, 14 * unit, paper, 'middle', 700);
      parts.push('</g>');
      symbols.push(...parts.splice(start));
    }
  }
  const normal = { rear: toward.x, front: -toward.x, right: -toward.z, left: toward.z, roof: toward.y };
  const labels = openings.flatMap((op) => {
    const door = scheme.doors.find((d) => d.id === op.doorId);
    const focused = props.selected?.kind === 'door' && props.selected.id === op.doorId;
    if (!door || door.hidden || (!focused && normal[op.face] <= 0.015)) return [];
    const center = point((op.xMin + op.xMax) / 2, (op.yMin + op.yMax) / 2, (op.zMin + op.zMax) / 2).project(camera);
    if (Math.abs(center.x) > 1 || Math.abs(center.y) > 1 || Math.abs(center.z) > 1) return [];
    const x = ((1 + center.x) * width) / 2,
      y = ((1 - center.y) * height) / 2;
    return [{ x, y, op, focused }];
  });
  // 尺寸放在两侧留白，细引线指到结构洞口中心，开门后仍可定位。
  const maxCount = Math.max(...[true, false].map((left) => labels.filter((p) => p.x < width / 2 === left).length));
  const full = detail && width >= 435 && maxCount * (44 * unit + 6) <= height - 72;
  const span = (full ? 110 : 44) * unit;
  for (const left of [true, false]) {
    const group = labels.filter((p) => p.x < width / 2 === left).sort((a, b) => a.y - b.y);
    if (!group.length) continue;
    const tx = left ? 14 : width - span - 14;
    const end = left ? tx + span : tx;
    const half = (full ? 22 : 13) * unit;
    const lo = half + 45,
      hi = height - half - 36;
    const obstacles = markers.filter(([x]) => x >= tx - 16 * unit && x <= tx + span + 16 * unit);
    const gap = half * 2 + 6;
    const ys = labelPositions(
      group.map((p) => p.y),
      lo,
      Math.max(lo, hi),
      gap,
    );
    // 避让剖切编号，先找最近的空位。极端窄视口下优先保留可点击的剖切标记。
    for (let i = 0; i < ys.length; i++) {
      const min = i ? ys[i - 1] + gap : lo,
        max = hi - gap * (ys.length - i - 1);
      const available = (v: number) => obstacles.every(([, y]) => Math.abs(y - v) >= half + 15 * unit);
      if (available(ys[i])) continue;
      const slot = obstacles
        .flatMap(([, y]) => [y - half - 16 * unit, y + half + 16 * unit])
        .filter((y) => y >= min && y <= max && available(y))
        .sort((a, b) => Math.abs(a - ys[i]) - Math.abs(b - ys[i]))[0];
      if (slot !== undefined) ys[i] = slot;
    }
    group.forEach(({ x, y, op, focused }, i) => {
      const baseline = ys[i];
      const color = focused ? tint : pal.dimLine;
      const elbow = end + (left ? 1 : -1) * 16;
      const line = `M${x} ${y}L${elbow} ${baseline}H${end}`;
      path(line, paper, '', 2.7 * unit);
      path(line, color, '', unit);
      parts.push(`<circle cx="${x}" cy="${y}" r="${3.5 * unit}" stroke="${paper}" stroke-width="1.4" fill="${tint}"/>`);
      parts.push(
        `<rect x="${tx}" y="${baseline - half}" width="${span}" height="${half * 2}" rx="${4 * unit}" stroke="${focused ? tint : pal.gridMajor}" fill="${paper}"/>`,
      );
      text(
        tx + span / 2,
        baseline + (full ? -3 : 5) * unit,
        shorten(op.code, 6),
        14 * unit,
        tint,
        'middle',
        700,
        span - 8,
      );
      if (full)
        text(
          tx + span / 2,
          baseline + 14 * unit,
          pair(op.staticClearWidthMm, op.staticClearHeightMm),
          13 * unit,
          color,
          'middle',
          550,
          span - 8,
        );
    });
  }
  const selected = props.selected;
  const door = selected?.kind === 'door' && openings.find((o) => o.doorId === selected.id);
  if (detail && door) {
    const angle = door.leafPoses
      .map((p) => (p.currentTravelMm ? mm(p.currentTravelMm) + ' mm' : mm(p.currentAngleDeg) + '°'))
      .join(' / ');
    text(
      18,
      28,
      `${shorten(door.code, 6)}   ${angle}    外伸 ${mm(door.maxOutreachMm)}    离地 ${mm(door.minGroundHeightMm)} – ${mm(door.maxGroundHeightMm)} mm`,
      14,
      pal.dimLine,
      'start',
      600,
      width - 130,
    );
  }
  return parts.concat(symbols).join('');
}

export function CargoOverview({
  model,
  overlay,
  dark,
}: {
  model: CargoScene3DProps;
  overlay: RefObject<SVGSVGElement | null>;
  dark: boolean;
}) {
  const { camera, scene, gl, size } = useThree();
  const last = useRef('');
  // 离开 3D 后工具栏和侧栏会改变画布比例，保留离开时的完整取景。
  const previous = useRef<{ camera: Camera; aspect: number } | null>(null);
  const {
    scheme,
    boxGeo,
    slice,
    openings,
    capture,
    style,
    current,
    summary,
    previewMode,
    selected,
    chassisResult,
    cuboid,
    onOverview,
  } = model;
  useFrame(() => {
    if (!overlay.current || !model.active) return;
    camera.updateMatrixWorld();
    const key = camera.matrixWorld.elements.join() + camera.projectionMatrix.elements.join();
    if (last.current === key) return;
    last.current = key;
    if (!previous.current || previous.current.camera.type !== camera.type)
      previous.current = { camera: camera.clone(), aspect: 1 };
    previous.current.camera.copy(camera);
    previous.current.aspect = size.width / Math.max(1, size.height);
    overlay.current.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    overlay.current.innerHTML = annotations(model, camera, size.width, size.height, dark);
  });
  useLayoutEffect(() => {
    last.current = '';
    if (!capture || !size.width || !size.height) return;
    const geometry = { scheme, boxGeo, slice, openings, previewMode, chassisResult, selected };
    capture.current = (clean = false) => {
      const fixed = summary && !current;
      const saved = summary && current ? previous.current : null;
      const aspect = saved?.aspect ?? size.width / size.height;
      const w = fixed ? 1200 : Math.min(1200, Math.max(1, Math.round(1440 * aspect))),
        h = fixed ? 630 : Math.max(1, Math.round(w / aspect));
      const cam = fixed ? axonometric(geometry, w / h) : (saved?.camera ?? camera);
      const ratio = gl.getPixelRatio();
      try {
        gl.setPixelRatio(2);
        gl.setSize(w, h, false);
        gl.render(scene, cam);
        const image = gl.domElement.toDataURL('image/png');
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" href="${image}"/>${clean ? '' : annotations(geometry, cam, w, h, false)}</svg>`;
      } finally {
        gl.setPixelRatio(ratio);
        gl.setSize(size.width, size.height, false);
        gl.render(scene, camera);
      }
    };
    const frame = requestAnimationFrame(() => {
      if (summary && capture.current) onOverview(capture.current());
    });
    return () => {
      cancelAnimationFrame(frame);
      capture.current = null;
    };
  }, [
    camera,
    scene,
    gl,
    size,
    scheme,
    boxGeo,
    slice,
    openings,
    capture,
    style,
    current,
    summary,
    previewMode,
    selected,
    chassisResult,
    cuboid,
    dark,
    onOverview,
  ]);
  return null;
}
