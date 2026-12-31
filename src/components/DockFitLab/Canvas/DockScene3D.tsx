// 亮色工程 3D 视口（三点影棚光 + 程序化材质 + 透视/轨迹/槽口特写 + 3D 点击反向定位参数）
// 移除动态 <Html> DOM 标牌，改用纯 3D 几何与固定角落 HUD，根除 React 19 removeChild 竞争报错。

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import {
  ContactShadows,
  Edges,
  Environment,
  Grid,
  Lightformer,
  Line,
  OrbitControls,
  PerspectiveCamera,
} from '@react-three/drei';
import { Button, Space } from 'antd';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { LIGHT_DOCK_PALETTE } from '../../../design-tokens';
import { buildSceneProxies, type ConvexPolyhedron } from '../../../utils/dockFit/geometryProxy';
import { evaluatePoseAt } from '../../../utils/dockFit/kinematics';
import { armAngle } from '../../../utils/dockFit/linkage';
import { isSwingDoor } from '../../../utils/dockFit/rearDoor';
import { toThreeVec3, transformPoint } from '../../../utils/dockFit/math3d';
import { noTailgate, plainDockMode, rampEnd, site, slotMode, truck, wheelLimit } from '../../../utils/dockFit/ramp';
import type {
  DockFitScenario,
  DockPoseSnapshot,
  InterferenceEvent,
  MotionTimeline,
  OverlapMetrics,
  PassabilityMetrics,
  Vec3Tuple,
} from '../../../utils/dockFit/types';
import {
  getConcreteTexture,
  getFloorTileTexture,
  getTreadBumpTexture,
} from './dockTextures';
import { HydraulicLift } from './HydraulicLift';
import { SceneDimensions3D } from './Dimension3D';
import { ManualMeasure3D, MeasureHudCard } from './MeasureTool3D';
import { buildMeasurePick, type MeasurePick } from './measurePick';
import { buildMeasureGuide } from './measureGuides';
import { VehicleTrim } from './VehicleTrim';

const P = LIGHT_DOCK_PALETTE;

const PART_LABELS: Record<ConvexPolyhedron['category'], string> = {
  dock_structure: '月台结构',
  bumper: '防撞块',
  deck: '月台主板',
  lip: '主板板舌',
  lip_bump: '铰链凸起',
  vehicle_floor: '车厢货台',
  vehicle_body: '车厢轮廓',
  rear_door: '后门',
  tailgate: '液压尾板',
  tailgate_rib: '加强筋',
  mechanism: '连杆机构',
};

export interface DockScene3DProps {
  scenario: DockFitScenario;
  pose: DockPoseSnapshot;
  timeline?: MotionTimeline;
  overlap: OverlapMetrics;
  passability: PassabilityMetrics;
  activeInterferences: InterferenceEvent[];
  focusedFieldKey: string | null;
  ySliceMm: number;
  showSlicePlane: boolean;
  xrayDock?: boolean;
  showTrajectory?: boolean;
  showDimensions?: boolean;
  measureMode?: boolean;
  recording?: boolean;
  onExitMeasureMode?: () => void;
  onSelectPart?: (category: ConvexPolyhedron['category']) => void;
}

type CameraPreset = 'slot' | 'lift' | 'iso' | 'side' | 'top';

function makePolyGeometry(poly: ConvexPolyhedron): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const vs = poly.vertices.map((v) => toThreeVec3(v));

  if (vs.length === 8) {
    const idx = [
      0, 2, 1, 0, 3, 2,
      4, 5, 6, 4, 6, 7,
      0, 1, 5, 0, 5, 4,
      2, 3, 7, 2, 7, 6,
      0, 4, 7, 0, 7, 3,
      1, 2, 6, 1, 6, 5,
    ];
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vs.flat()), 3));
    geom.setIndex(idx);
    geom.computeVertexNormals();
    // 盒面简易 UV 供混凝土/花纹钢板纹理映射
    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1]);
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return geom;
  }

  if (vs.length === 10) {
    const idx: number[] = [];
    const n = 5;
    for (let i = 1; i < n - 1; i++) {
      idx.push(0, 2 * i, 2 * (i + 1));
      idx.push(1, 2 * (i + 1) + 1, 2 * i + 1);
    }
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const a0 = 2 * i, a1 = 2 * i + 1, b0 = 2 * next, b1 = 2 * next + 1;
      idx.push(a0, b0, b1, a0, b1, a1);
    }
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vs.flat()), 3));
    geom.setIndex(idx);
    geom.computeVertexNormals();
    return geom;
  }

  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vs.flat()), 3));
  geom.computeVertexNormals();
  return geom;
}

function getProxyStyle(poly: ConvexPolyhedron, xrayDock: boolean) {
  if (poly.category === 'mechanism') {
    return { color: P.interference, edge: P.interference, opacity: 0.65, transparent: true, roughness: 0.4, metalness: 0.3 };
  }
  if (/^(rail|slope)_/.test(poly.id)) {
    return { color: P.vehicleStroke, edge: P.guide, opacity: 1, transparent: false, roughness: 0.46, metalness: 0.58 };
  }
  switch (poly.category) {
    case 'dock_structure': {
      if (poly.id.startsWith('dock_opening_')) {
        return {
          color: P.interference,
          edge: P.interference,
          opacity: 0.35,
          transparent: true,
          roughness: 0.7,
          metalness: 0.05,
        };
      }
      const isShoulder = poly.id.startsWith('dock_shoulder') || poly.id === 'dock_back_slab';
      return {
        color: P.concrete,
        edge: P.concreteStroke,
        opacity: xrayDock && isShoulder ? 0.24 : 1,
        transparent: xrayDock && isShoulder,
        roughness: 0.88,
        metalness: 0.04,
      };
    }
    case 'bumper':
      return { color: P.bumperBody, edge: P.bumperStroke, opacity: 1, transparent: false, roughness: 0.86, metalness: 0.08 };
    case 'deck':
      return { color: P.deckBody, edge: P.deckStroke, opacity: 1, transparent: false, roughness: 0.48, metalness: 0.42 };
    case 'lip':
      return { color: P.lipBody, edge: P.lipStroke, opacity: 1, transparent: false, roughness: 0.42, metalness: 0.35 };
    case 'lip_bump':
      return { color: P.hingeBump, edge: P.bumperStroke, opacity: 1, transparent: false, roughness: 0.4, metalness: 0.5 };
    case 'vehicle_floor':
      return { color: P.vehicleFrame, edge: P.vehicleStroke, opacity: 1, transparent: false, roughness: 0.54, metalness: 0.4 };
    case 'vehicle_body':
      return {
        color: P.vehicleBody,
        edge: P.vehicleStroke,
        opacity: xrayDock ? 0.2 : 0.78,
        transparent: true,
        roughness: 0.26,
        metalness: 0.08,
      };
    case 'rear_door':
      return {
        color: P.rearDoor,
        edge: P.rearDoorStroke,
        opacity: xrayDock ? 0.35 : 0.96,
        transparent: xrayDock,
        roughness: 0.34,
        metalness: 0.22,
      };
    case 'tailgate':
      return { color: P.tailgateBody, edge: P.tailgateStroke, opacity: 1, transparent: false, roughness: 0.36, metalness: 0.52 };
    case 'tailgate_rib':
      return { color: P.ribBody, edge: P.ribStroke, opacity: 1, transparent: false, roughness: 0.46, metalness: 0.48 };
    default:
      return { color: P.concrete, edge: P.concreteStroke, opacity: 0.95, transparent: false, roughness: 0.8, metalness: 0.05 };
  }
}

const PolyMesh = ({
  poly,
  hitIds,
  xrayDock,
  treadTex,
  concreteTex,
  measureMode,
  onPickMeasure,
  onHoverMeasure,
  onSelectPart,
}: {
  poly: ConvexPolyhedron;
  hitIds: Set<string>;
  xrayDock: boolean;
  treadTex: THREE.CanvasTexture | null;
  concreteTex: THREE.CanvasTexture | null;
  measureMode: boolean;
  onPickMeasure?: (pick: MeasurePick) => void;
  onHoverMeasure?: (pick: MeasurePick | null) => void;
  onSelectPart?: (category: ConvexPolyhedron['category']) => void;
}) => {
  const geom = useMemo(() => makePolyGeometry(poly), [poly]);
  useEffect(() => () => geom.dispose(), [geom]);
  const style = getProxyStyle(poly, xrayDock);
  const isSchematic = Boolean(poly.meta?.isSchematic);
  const isHit = hitIds.has(poly.id);
  const useConcrete = poly.category === 'dock_structure' && !style.transparent;
  const useTread = poly.category === 'deck' || poly.category === 'tailgate';

  return (
    <mesh
      geometry={geom}
      castShadow={!style.transparent && !isSchematic}
      receiveShadow
      onPointerMove={
        measureMode
          ? (e) => {
              e.stopPropagation();
              onHoverMeasure?.(buildMeasurePick(e, poly.label));
            }
          : undefined
      }
      onClick={(e) => {
        if (e.delta > 4) return;
        e.stopPropagation();
        if (measureMode) {
          onPickMeasure?.(buildMeasurePick(e, poly.label));
          return;
        }
        onSelectPart?.(poly.category);
      }}
    >
      <meshStandardMaterial
        color={isHit && (poly.category === 'tailgate' || poly.category === 'mechanism') ? P.interference : style.color}
        map={useConcrete && concreteTex ? concreteTex : undefined}
        bumpMap={useTread && treadTex ? treadTex : undefined}
        bumpScale={useTread ? 0.012 : 0}
        roughness={style.roughness}
        metalness={style.metalness}
        transparent={style.transparent || isSchematic}
        opacity={isSchematic ? 0.42 : style.opacity}
        side={THREE.DoubleSide}
      />
      <Edges
        threshold={18}
        color={isHit ? P.interference : isSchematic ? P.schematicStroke : style.edge}
        lineWidth={isHit ? 2 : 1}
      />
    </mesh>
  );
};

const WheelPair = ({
  pose,
  scenario,
  measureMode,
  onPickMeasure,
  onHoverMeasure,
}: {
  pose: DockPoseSnapshot;
  scenario: DockFitScenario;
  measureMode: boolean;
  onPickMeasure?: (pick: MeasurePick) => void;
  onHoverMeasure?: (pick: MeasurePick | null) => void;
}) => {
  const r = scenario.vehicle.wheelRadiusMm / 1000;
  const w = truck(scenario).tireWidthMm / 1000;
  return (
    <group
      onPointerMove={
        measureMode
          ? (e) => {
              e.stopPropagation();
              onHoverMeasure?.(buildMeasurePick(e, '车轮'));
            }
          : undefined
      }
      onClick={(e) => {
        if (!measureMode || e.delta > 4) return;
        e.stopPropagation();
        onPickMeasure?.(buildMeasurePick(e, '车轮'));
      }}
    >
      {pose.wheels.map((pt, i) => (
        <group key={i} position={toThreeVec3(pt)} rotation={[0, (pose.vehicleYawDeg * Math.PI) / 180, 0]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[r, r, w, 28]} />
            <meshStandardMaterial color={P.vehicleWheel} roughness={0.86} metalness={0.05} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[r * 0.56, r * 0.56, w + 0.012, 20]} />
            <meshStandardMaterial color={P.vehicleWheelRim} roughness={0.28} metalness={0.78} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[r * 0.24, r * 0.24, w + 0.026, 16]} />
            <meshStandardMaterial color={P.hazardDark} roughness={0.4} metalness={0.62} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

/** 工程语义叠层：尾板槽净空虚线框 + 后轮钢台止步红线 + 板尖/根轴运动轨迹弧 */
const EngineeringOverlays = ({
  scenario,
  timeline,
}: {
  scenario: DockFitScenario;
  timeline?: MotionTimeline;
}) => {
  const b = site(scenario);
  const slot = slotMode(scenario);
  const stopX = wheelLimit(scenario, scenario.vehicle.yawDeg) / 1000;
  const rampH = b.rampHeightMm / 1000;
  const railSpan = b.railTrackMm / 1000 + b.railWidthMm / 1000;

  const { tipPts, rootPts } = useMemo(() => {
    if (!timeline) return { tipPts: [] as Vec3Tuple[], rootPts: [] as Vec3Tuple[] };
    const samples = 44;
    const tArr: Vec3Tuple[] = [];
    const rArr: Vec3Tuple[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = (timeline.totalDurationSec * i) / samples;
      const { segment, overrides } = timeline.sampleAt(t);
      const p = evaluatePoseAt(scenario, overrides, segment.id, t, false);
      tArr.push(toThreeVec3(noTailgate(scenario) ? p.lipTip : p.tailgateTip));
      if (!noTailgate(scenario)) rArr.push(toThreeVec3(p.tailgateRoot));
    }
    return { tipPts: tArr, rootPts: rArr };
  }, [scenario, timeline]);

  const slotEdges = useMemo(() => {
    if (!slot) return [] as Array<[Vec3Tuple, Vec3Tuple]>;
    const x0 = 0;
    const x1 = -b.slotDepthMm / 1000;
    const y0 = b.slotWidthMm / 2000;
    const y1 = -b.slotWidthMm / 2000;
    const z0 = b.slotBottomMm / 1000;
    const z1 = (b.slotBottomMm + b.slotHeightMm) / 1000;
    const c = (x: number, y: number, z: number): Vec3Tuple => [x, z, -y];
    const v = [
      c(x0, y0, z0), c(x1, y0, z0), c(x1, y1, z0), c(x0, y1, z0),
      c(x0, y0, z1), c(x1, y0, z1), c(x1, y1, z1), c(x0, y1, z1),
    ];
    return [
      [v[0], v[1]], [v[1], v[2]], [v[2], v[3]], [v[3], v[0]],
      [v[4], v[5]], [v[5], v[6]], [v[6], v[7]], [v[7], v[4]],
      [v[0], v[4]], [v[1], v[5]], [v[2], v[6]], [v[3], v[7]],
    ] as Array<[Vec3Tuple, Vec3Tuple]>;
  }, [slot, b.slotDepthMm, b.slotWidthMm, b.slotBottomMm, b.slotHeightMm]);

  return (
    <group>
      {/* 尾板槽净空边界虚线框 */}
      {slotEdges.map(([a, e], idx) => (
        <Line
          key={`slot-${idx}`}
          points={[a, e]}
          color={P.slotCage}
          lineWidth={1.6}
          dashed
          dashSize={0.08}
          gapSize={0.05}
        />
      ))}

      {/* 后轮钢台止步红线 */}
      {rampH > 0 && stopX > 0 && (
        <Line
          points={[
            [stopX, rampH + 0.015, -railSpan / 2],
            [stopX, rampH + 0.015, railSpan / 2],
          ]}
          color={P.stopLine}
          lineWidth={3}
        />
      )}

      {/* 板尖与根轴全过程轨迹弧 */}
      {tipPts.length >= 2 && (
        <Line
          points={tipPts}
          color={P.tipArc}
          lineWidth={1.8}
          dashed
          dashSize={0.06}
          gapSize={0.04}
          transparent
          opacity={0.78}
        />
      )}
      {rootPts.length >= 2 && (
        <Line
          points={rootPts}
          color={P.armArc}
          lineWidth={1.6}
          dashed
          dashSize={0.05}
          gapSize={0.04}
          transparent
          opacity={0.78}
        />
      )}
    </group>
  );
}

const cameraFit = ({ width, height }: { width: number; height: number }) =>
  Math.max(1, (1.44 * height) / width);

const CameraRig = ({
  extent,
  pose,
  presetSignal,
}: {
  extent: number;
  pose: DockPoseSnapshot;
  presetSignal: { preset: CameraPreset; seq: number };
}) => {
  const { camera, size, gl } = useThree();
  const sizeRef = useRef(size);
  const compact = !!gl.domElement.closest('.dock-workspace[data-compact="true"]');

  const center = presetSignal.preset === 'lift' ? pose.vehicleRearCenter : null;
  const cx = (center?.[0] ?? 0) / 1000;
  const cy = (center?.[2] ?? 0) / 1000;
  const cz = -(center?.[1] ?? 0) / 1000;
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const hasSize = size.width > 0 && size.height > 0;

  // 移动端旋转或收起侧栏时，按画幅变化调整距离，保留用户旋转的角度。
  useEffect(() => {
    const prev = sizeRef.current;
    sizeRef.current = size;
    const ctrl = controlsRef.current;
    if (!ctrl || !hasSize || !prev.width || !prev.height || presetSignal.preset === 'slot') return;
    if (!gl.domElement.closest('.m-lab-host')) return;
    const ratio = cameraFit(size) / cameraFit(prev);
    if (ratio === 1) return;
    camera.position.sub(ctrl.target).multiplyScalar(ratio).add(ctrl.target);
    ctrl.update();
  }, [camera, gl, hasSize, presetSignal.preset, size]);

  useEffect(() => {
    const ctrl = controlsRef.current;
    const { width, height } = sizeRef.current;
    if (!ctrl || width <= 0 || height <= 0) return;
    const fit = cameraFit(sizeRef.current);
    if (presetSignal.preset === 'slot') {
      ctrl.target.set(-0.35, 0.55, 0);
      camera.position.set(1.85, 0.92, 2.85);
    } else if (presetSignal.preset === 'lift') {
      ctrl.target.set(cx + 0.14, cy - 0.26, cz);
      camera.position.set(cx - 0.76, cy - 0.38, cz + 2.38);
    } else if (presetSignal.preset === 'iso') {
      camera.position.set(-2.3, 3.15, 5.15);
      ctrl.target.set(0.25, 0.95, 0);
    } else if (presetSignal.preset === 'side') {
      camera.position.set(0.2, 1.25, 6.2);
      ctrl.target.set(0.2, 1.0, 0);
    } else {
      camera.position.set(0.2, 7.2, 0.01);
      ctrl.target.set(0.2, 1.0, 0);
    }
    // 手机等轴视角同时容纳倒车起点和月台边缘，播放时不随车移动镜头。
    if (compact && !extent && presetSignal.preset === 'iso') {
      ctrl.target.set(1.7, 1.1, 0);
      camera.position.set(-2.3, 4.8, 7.4);
    }
    if (extent && presetSignal.preset !== 'lift' && presetSignal.preset !== 'slot') {
      const dx = Math.max(1.2, extent / 2 - 1);
      ctrl.target.x += dx;
      camera.position.setX(camera.position.x + dx);
      if (presetSignal.preset === 'iso') {
        camera.position.set(dx + 2.1, 2.45, 6.4);
      }
    }
    if (presetSignal.preset !== 'slot') {
      camera.position
        .sub(ctrl.target)
        .multiplyScalar(fit * (extent && presetSignal.preset !== 'lift' ? Math.max(1.22, (extent + 2.8) / 6) : 1))
        .add(ctrl.target);
    }
    ctrl.update();
  }, [extent, camera, presetSignal, hasSize, cx, cy, cz, compact]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={1.0}
      maxDistance={compact ? 40 : 20}
    />
  );
};

const DockSceneContent = ({
  scenario,
  pose,
  timeline,
  overlap,
  passability,
  activeInterferences,
  focusedFieldKey,
  ySliceMm,
  showSlicePlane,
  xrayDock = false,
  showTrajectory = false,
  showDimensions = true,
  measureMode = false,
  inspectedPart,
  measurePts,
  hoverPick,
  onPickMeasure,
  onHoverMeasure,
  onInspectPart,
  onSelectPart,
  presetSignal,
}: DockScene3DProps & {
  presetSignal: { preset: CameraPreset; seq: number };
  inspectedPart: ConvexPolyhedron['category'] | null;
  measurePts: MeasurePick[];
  hoverPick: MeasurePick | null;
  onPickMeasure: (pick: MeasurePick) => void;
  onHoverMeasure: (pick: MeasurePick | null) => void;
  onInspectPart: (cat: ConvexPolyhedron['category'] | null) => void;
}) => {
  const proxies = useMemo(() => buildSceneProxies(scenario, pose), [scenario, pose]);
  const treadTex = useMemo(() => getTreadBumpTexture(), []);
  const concreteTex = useMemo(() => getConcreteTexture(), []);
  const floorTex = useMemo(() => getFloorTileTexture(), []);

  const hitIds = useMemo(() => {
    const s = new Set<string>();
    for (const e of activeInterferences) {
      s.add(e.partA);
      s.add(e.partB);
    }
    return s;
  }, [activeInterferences]);

  const lower =
    overlap.lowerPartId === 'dock_plain_slab'
      ? {
          origin: [0, 0, scenario.bay.dockHeightMm ?? 980] as Vec3Tuple,
          ux: [1, 0, 0] as Vec3Tuple,
          uy: [0, 1, 0] as Vec3Tuple,
          uz: [0, 0, 1] as Vec3Tuple,
        }
      : overlap.lowerPartId === 'vehicle_floor'
        ? pose.vehicleTransform
        : overlap.lowerPartId === 'deck'
          ? pose.deckTransform
          : pose.tailgateTransform;
  const outline = overlap.overlapPolygon2D.map(([x, y]) => toThreeVec3(transformPoint(lower, [x, y, 0])));
  const guide = useMemo(() => buildMeasureGuide(scenario, pose, focusedFieldKey), [scenario, pose, focusedFieldKey]);

  return (
    <>
      <color attach="background" args={[P.studioBg]} />
      <PerspectiveCamera makeDefault position={[2.4, 2.7, 5.2]} fov={36} near={0.05} far={80} />
      <CameraRig extent={rampEnd(scenario) / 1000} pose={pose} presetSignal={presetSignal} />

      {/* 三点工业影棚光：拉开明暗体积感与镀铬金属反光 */}
      <hemisphereLight args={[P.white, P.concreteGrain, 0.48]} />
      <ambientLight intensity={0.34} />
      <directionalLight
        position={[6.5, 11, 6.5]}
        intensity={1.42}
        shadow-normalBias={0.01}
        shadow-bias={-0.00025}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-6}
        shadow-camera-right={7}
        shadow-camera-top={6}
        shadow-camera-bottom={-4}
      />
      <directionalLight position={[-6, 4.5, -5.5]} intensity={0.58} color={P.steelHighlight} />

      <Environment resolution={256}>
        <group rotation={[-Math.PI / 3, 0, 0.7]}>
          <Lightformer form="rect" intensity={2.8} position={[4, 6, 4]} scale={[6, 2.4, 1]} />
          <Lightformer form="ring" intensity={1.6} position={[0, 8, 0]} scale={[8, 8, 1]} />
          <Lightformer form="rect" intensity={1.3} position={[-5, 3, -3]} scale={[5, 2, 1]} />
        </group>
      </Environment>

      {/* 仓储环氧地坪 */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.002, 0]}
        receiveShadow
        onPointerMove={
          measureMode
            ? (e) => {
                e.stopPropagation();
                onHoverMeasure(buildMeasurePick(e, '地坪', '顶面 (Z=0)'));
              }
            : undefined
        }
        onClick={(e) => {
          if (e.delta > 4) return;
          if (measureMode) {
            e.stopPropagation();
            onPickMeasure(buildMeasurePick(e, '地坪', '顶面 (Z=0)'));
          } else {
            onInspectPart(null);
          }
        }}
      >
        <planeGeometry args={[32, 32]} />
        <meshStandardMaterial
          map={floorTex ?? undefined}
          color={floorTex ? P.white : P.floorTile}
          roughness={0.85}
          metalness={0.02}
        />
      </mesh>
      <Grid
        position={[0, 0.001, 0]}
        args={[24, 24]}
        cellSize={0.5}
        cellThickness={0.45}
        cellColor={P.gridMinor}
        sectionSize={1}
        sectionThickness={0.9}
        sectionColor={P.gridMajor}
        fadeDistance={18}
        fadeStrength={1}
      />
      <ContactShadows position={[0, 0.004, 0]} opacity={0.38} scale={16} blur={1.6} far={4} />

      {/* 坐标系三轴 */}
      <group position={[0, 0.012, 0]}>
        <Line points={[[0, 0, 0], [0.65, 0, 0]]} color={P.axisX} lineWidth={2} />
        <Line points={[[0, 0, 0], [0, 0, -0.65]]} color={P.axisY} lineWidth={2} />
        <Line points={[[0, 0, 0], [0, 0.65, 0]]} color={P.axisZ} lineWidth={2} />
      </group>

      {proxies
        .filter(
          (poly) =>
            poly.id !== 'ground' &&
            (poly.category !== 'mechanism' || hitIds.has(poly.id)) &&
            (!poly.id.startsWith('dock_opening_') || hitIds.has(poly.id)),
        )
        .map((poly) => (
          <PolyMesh
            key={poly.id}
            poly={poly}
            hitIds={hitIds}
            xrayDock={xrayDock}
            treadTex={treadTex}
            concreteTex={concreteTex}
            measureMode={measureMode}
            onPickMeasure={onPickMeasure}
            onHoverMeasure={onHoverMeasure}
            onSelectPart={(cat) => {
              onInspectPart(cat);
              onSelectPart?.(cat);
            }}
          />
        ))}

      <HydraulicLift scenario={scenario} pose={pose} />
      <VehicleTrim pose={pose} scenario={scenario} xray={xrayDock} />
      <WheelPair
        pose={pose}
        scenario={scenario}
        measureMode={measureMode}
        onPickMeasure={onPickMeasure}
        onHoverMeasure={onHoverMeasure}
      />

      {showTrajectory && <EngineeringOverlays scenario={scenario} timeline={timeline} />}

      {showSlicePlane && (
        <mesh position={[0, 1.15, -ySliceMm / 1000]}>
          <planeGeometry args={[6.4, 2.4]} />
          <meshBasicMaterial color={P.sliceLine} transparent opacity={0.09} side={THREE.DoubleSide} />
        </mesh>
      )}

      {pose.phase === 'loading' && outline.length >= 3 && (
        <Line
          points={[...outline, outline[0]]}
          color={P.guide}
          lineWidth={2}
          dashed
          dashSize={0.045}
          gapSize={0.025}
          depthTest={false}
          transparent
          renderOrder={5}
        />
      )}

      {activeInterferences.map((hit) => (
        <group key={hit.id} position={toThreeVec3(hit.contactPoint)}>
          <mesh renderOrder={9}>
            <sphereGeometry args={[0.048, 16, 16]} />
            <meshBasicMaterial color={P.interference} depthTest={false} transparent opacity={0.92} />
          </mesh>
          <mesh renderOrder={8}>
            <sphereGeometry args={[0.085, 16, 16]} />
            <meshBasicMaterial color={P.interference} depthTest={false} transparent opacity={0.22} />
          </mesh>
        </group>
      ))}

      <SceneDimensions3D
        scenario={scenario}
        pose={pose}
        overlap={overlap}
        passability={passability}
        activeInterferences={activeInterferences}
        guide={guide}
        inspectedPart={inspectedPart}
        showDimensions={showDimensions}
      />

      <ManualMeasure3D points={measurePts} hover={measureMode ? hoverPick : null} />
    </>
  );
};

const DockScene3D: React.FC<DockScene3DProps> = (props) => {
  const {
    scenario,
    pose,
    overlap,
    passability,
    activeInterferences,
    focusedFieldKey,
    measureMode = false,
    recording = false,
    onExitMeasureMode,
  } = props;
  const presetSeqRef = useRef(0);
  const [signal, setSignal] = useState<{ preset: CameraPreset; seq: number }>({ preset: 'iso', seq: 0 });
  const [inspectedPart, setInspectedPart] = useState<ConvexPolyhedron['category'] | null>(null);
  const [measurePts, setMeasurePts] = useState<MeasurePick[]>([]);
  const [hoverPick, setHoverPick] = useState<MeasurePick | null>(null);
  const [prevMeasureMode, setPrevMeasureMode] = useState(measureMode);

  if (prevMeasureMode !== measureMode) {
    setPrevMeasureMode(measureMode);
    if (!measureMode) {
      setMeasurePts([]);
      setHoverPick(null);
    }
  }

  const triggerCamera = (preset: CameraPreset) => {
    presetSeqRef.current += 1;
    setSignal({ preset, seq: presetSeqRef.current });
  };
  const handlePickMeasure = (pick: MeasurePick) => {
    setMeasurePts((prev) => (prev.length >= 2 ? [pick] : [...prev, pick]));
  };
  const handleHoverMeasure = (next: MeasurePick | null) => {
    setHoverPick((prev) => {
      if (!next) return null;
      if (!prev) return next;
      if (prev.partLabel !== next.partLabel || prev.faceLabel !== next.faceLabel) return next;
      const dist = Math.hypot(
        next.point[0] - prev.point[0],
        next.point[1] - prev.point[1],
        next.point[2] - prev.point[2],
      );
      return dist >= 4 ? next : prev;
    });
  };
  const guide = useMemo(() => buildMeasureGuide(scenario, pose, focusedFieldKey), [scenario, pose, focusedFieldKey]);
  const primaryHit = activeInterferences[0] ?? null;

  const isPlain = plainDockMode(scenario);
  const direct = noTailgate(scenario);
  const dockH = scenario.bay.dockHeightMm ?? (isPlain ? 980 : 1100);
  const floorH = scenario.vehicle.cargoFloorHeightMm ?? 1010;
  const deltaH = Math.round(floorH - dockH);
  const deckPct = (Math.tan((pose.deckPitchDeg * Math.PI) / 180) * 100).toFixed(1);
  const tgRelDeg = pose.tailgatePitchDeg - pose.vehiclePitchDeg;
  const tgPct = (Math.tan((tgRelDeg * Math.PI) / 180) * 100).toFixed(1);

  const recordDpr = recording
    ? Math.min(3, Math.max(2, (typeof window !== 'undefined' ? window.devicePixelRatio : 2) * 1.5))
    : undefined;

  return (
    <div
      className={`relative w-full h-full ${measureMode ? 'cursor-crosshair' : ''}`}
      style={{ background: P.studioBg }}
    >
      <Canvas
        shadows
        dpr={recordDpr ?? [1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true }}
        onPointerLeave={() => setHoverPick(null)}
        onPointerMissed={() => {
          if (!measureMode) setInspectedPart(null);
        }}
      >
        <Suspense fallback={null}>
          <DockSceneContent
            {...props}
            presetSignal={signal}
            inspectedPart={inspectedPart}
            measurePts={measurePts}
            hoverPick={hoverPick}
            onPickMeasure={handlePickMeasure}
            onHoverMeasure={handleHoverMeasure}
            onInspectPart={setInspectedPart}
          />
        </Suspense>
      </Canvas>

      {/* 右侧快捷机位（避开顶部工具胶囊，防止窄画布撞车） */}
      <div
        className="dock-cameras absolute top-12 right-2.5 flex items-center gap-0.5 p-1 rounded-md border border-default"
        style={{ background: 'var(--surface-elevated)', zIndex: 'var(--z-sticky)' }}
      >
        <Space size={0}>
          <Button size="small" type="text" className="!px-1.5" onClick={() => triggerCamera('iso')}>等轴</Button>
          {slotMode(scenario) && (
            <Button size="small" type="text" className="!px-1.5" onClick={() => triggerCamera('slot')}>槽口</Button>
          )}
          {!direct && scenario.tailgate.kinematicsMode === 'cantilever_four_bar' && (
            <Button size="small" type="text" className="!px-1.5" onClick={() => triggerCamera('lift')}>机构</Button>
          )}
          <Button size="small" type="text" className="!px-1.5" onClick={() => triggerCamera('side')}>侧视</Button>
          <Button size="small" type="text" className="!px-1.5" onClick={() => triggerCamera('top')}>俯视</Button>
        </Space>
      </div>

      {/* 稳定 2D HUD 姿态/坡度/高差与告警/测距读数（替代 3D Html 标牌，根除 DOM removeChild 报错） */}
      <div
        className="pointer-events-none absolute top-12 left-2.5 flex flex-col gap-1.5"
        style={{ zIndex: 'var(--z-sticky)', fontSize: 'var(--fs-caption)' }}
      >
        <div
          className="dock-readings px-2.5 py-1.5 rounded-md border border-default font-mono tabular-nums text-2 leading-snug"
          style={{ background: 'var(--surface-elevated)' }}
        >
          <div>
            月台 {Math.round(dockH)} · 货台 {Math.round(floorH)} · 高差 {deltaH >= 0 ? '+' : ''}{deltaH} mm
          </div>
          <div>
            {isPlain
              ? `水泥月台 · 尾板 ${tgRelDeg.toFixed(1)}° (${tgPct}%)`
              : `主板 ${pose.deckPitchDeg.toFixed(1)}° (${deckPct}%) · 板舌 ${pose.lipFlipAngleDeg.toFixed(1)}°${direct ? '' : ` · 尾板 ${tgRelDeg.toFixed(1)}°`}`}
          </div>
          <div>
            {!direct && `升降 ${Math.round(pose.tailgateLiftOffsetMm)} mm`}
            {!direct && scenario.tailgate.kinematicsMode === 'cantilever_four_bar' &&
              ` · 摆角 ${armAngle(scenario.tailgate, pose.tailgateLiftOffsetMm).toFixed(1)}°`}
            {isSwingDoor(scenario) &&
              ` · ${pose.doorOpenAngleDeg < 0.5 ? '对开门 关闭' : `对开门 ${pose.doorOpenAngleDeg.toFixed(1)}°`}`}
            {pose.phase === 'loading' && overlap.isProjectedOverlapping && (
              <span className="text-brand font-semibold">
                {` · 搭接 ${Math.round(overlap.longitudinalOverlapMm)} mm · 最大坡度 ${passability.maxAbsSlopePct}%`}
              </span>
            )}
          </div>
        </div>

        {!measureMode && inspectedPart && (
          <div
            className="pointer-events-auto inline-flex items-center gap-1.5 self-start px-2 py-0.5 rounded-md border border-brand text-brand font-medium"
            style={{ background: 'var(--surface-elevated)' }}
          >
            <span>已选部件：{PART_LABELS[inspectedPart]} · 点空白复原</span>
            <button
              type="button"
              aria-label="清除部件选中"
              className="text-3 hover:text-1 px-0.5"
              onClick={() => setInspectedPart(null)}
            >
              ×
            </button>
          </div>
        )}

        <MeasureHudCard
          measureMode={measureMode}
          points={measurePts}
          hover={hoverPick}
          onClear={() => setMeasurePts([])}
          onExit={() => {
            setMeasurePts([]);
            setHoverPick(null);
            onExitMeasureMode?.();
          }}
        />

        {primaryHit && (
          <div
            className="px-2.5 py-1 rounded-md border border-danger text-danger-text font-medium"
            style={{ background: 'var(--danger-weak)' }}
          >
            干涉：{primaryHit.partALabel} × {primaryHit.partBLabel}（{primaryHit.penetrationMm} mm）
          </div>
        )}
        {!primaryHit && guide && (
          <div
            className="px-2.5 py-1 rounded-md border border-default text-brand font-medium font-mono"
            style={{ background: 'var(--surface-elevated)' }}
          >
            {guide.label}：{guide.valueText}
          </div>
        )}
      </div>

      {/* 左下角极简图例 */}
      <div
        className="dock-legend absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-3 px-2.5 py-1 rounded-md border border-default text-2"
        style={{ background: 'var(--surface-elevated)', fontSize: 'var(--fs-caption)', zIndex: 'var(--z-sticky)' }}
      >
        {!isPlain && (
          <>
            <span className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: P.deckBody }} />主板</span>
            <span className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: P.lipBody }} />板舌</span>
          </>
        )}
        {!direct && <>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: P.tailgateBody }} />尾板</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: P.ribBody }} />加强筋</span>
        </>}
        <span className="inline-flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: P.interference }} />干涉</span>
        {props.showTrajectory && (
          <>
            <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-0.5" style={{ background: P.tipArc }} /> {direct ? '板舌轨迹' : '板尖轨迹'}</span>
            <span className="inline-flex items-center gap-1"><span className="inline-block w-3 h-0.5" style={{ background: P.stopLine }} />止步线</span>
          </>
        )}
      </div>
    </div>
  );
};

export default DockScene3D;
