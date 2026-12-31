// 货箱设计 3D 视口（R3F）：支持透视/正交切换、门扇直点开关、L 型底盘整车预览（默认 15% 不透明度、raycast 穿透）、
// 虚线标准外廓、内部构件与最大可容纳长方体、剖切面及 active=false 暂停渲染循环。

import { CargoOverview } from './CargoOverview';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Spherical } from 'three';
import { Canvas, useThree } from '@react-three/fiber';
import {
  CameraControls,
  ContactShadows,
  Edges,
  Grid,
  Environment,
  Lightformer,
  RoundedBoxGeometry,
} from '@react-three/drei';
import { Button } from 'antd';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  expandInternalSolids,
  getDoorCertaintyStatus,
  getEnvCertaintyStatus,
  getMemberCertaintyStatus,
  hasAnyAnnotatedParam,
  isDoorFrameLocked,
  isDoorFrameUncertain,
  isFaceLocked,
  isFaceUncertain,
  type CargoScheme,
  type CargoStyle,
  type AxisKey,
  type ChassisPreviewResult,
  type MaxCuboidResult,
  type OpeningMetrics,
  type ResolvedBoxGeometry,
  type SliceState,
} from '../../../utils/cargoBox';
import { buildPanels } from '../../../utils/cargoBox/panels';
import { CargoDoorMesh } from './CargoDoorMesh';
import type { SelectedEntity } from '../useCargoBoxState';

const DrawingContext = createContext(false);

function AabbBoxMesh({
  minX,
  maxX,
  minY,
  maxY,
  minZ,
  maxZ,
  color,
  edgeColor,
  opacity = 1,
  transparent = false,
  wireframe = false,
  noRaycast = false,
  onClick,
}: {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  color: string;
  edgeColor?: string;
  opacity?: number;
  transparent?: boolean;
  wireframe?: boolean;
  noRaycast?: boolean;
  onClick?: () => void;
}) {
  const drawing = useContext(DrawingContext);
  const ink = getCargoPalette(false);
  const sx = Math.max(0.002, (maxX - minX) / 1000);
  const sy = Math.max(0.002, (maxZ - minZ) / 1000);
  const sz = Math.max(0.002, (maxY - minY) / 1000);
  const cx = (minX + maxX) / 2000;
  const cy = (minZ + maxZ) / 2000;
  const cz = -(minY + maxY) / 2000;

  return (
    <mesh
      castShadow={opacity >= 0.8}
      receiveShadow={opacity >= 0.8}
      position={[cx, cy, cz]}
      raycast={noRaycast ? () => null : undefined}
      onClick={(e) => {
        if (onClick && e.delta < 5) {
          e.stopPropagation();
          onClick();
        }
      }}
    >
      {!drawing && opacity === 1 && !wireframe ? (
        <RoundedBoxGeometry args={[sx, sy, sz]} radius={Math.min(0.006, sx / 4, sy / 4, sz / 4)} smoothness={2} />
      ) : (
        <boxGeometry args={[sx, sy, sz]} />
      )}
      {drawing ? (
        <>
          <meshBasicMaterial
            toneMapped={false}
            color={opacity < 1 ? color : ink.panelCut}
            transparent={opacity < 1}
            opacity={opacity}
            depthWrite={opacity >= 1}
            polygonOffset
            polygonOffsetFactor={1}
            polygonOffsetUnits={1}
          />
          <Edges color={ink.dimLine} transparent opacity={opacity < 1 ? 0.45 : 1} />
        </>
      ) : (
        <>
          <meshStandardMaterial
            color={color}
            transparent={transparent || opacity < 1}
            opacity={opacity}
            wireframe={wireframe}
            depthWrite={opacity >= 0.99 && !transparent}
            roughness={0.39}
            metalness={0.32}
          />
          {edgeColor && <Edges color={edgeColor} threshold={15} transparent opacity={opacity < 0.5 ? 0.32 : 0.62} />}
        </>
      )}
    </mesh>
  );
}

export interface CargoSceneContentProps {
  scheme: CargoScheme;
  boxGeo: ResolvedBoxGeometry;
  openings: OpeningMetrics[];
  cuboid: MaxCuboidResult | null;
  chassisResult: ChassisPreviewResult | null;
  previewMode: 'box' | 'vehicle';
  selected: SelectedEntity;
  slice: SliceState;
  isDemo: boolean;
  onSelect: (entity: SelectedEntity) => void;
  onToggleLeafOpen: (doorId: string, leafId: string) => void;
}

export function CargoSceneContent({ style, ...props }: CargoSceneContentProps & { style?: CargoStyle }) {
  return (
    <DrawingContext.Provider value={style === 'drawing'}>
      <CargoModel {...props} />
    </DrawingContext.Provider>
  );
}

function CargoModel({
  scheme,
  boxGeo,
  openings,
  cuboid,
  chassisResult,
  previewMode,
  selected,
  isDemo,
  onSelect,
  onToggleLeafOpen,
}: CargoSceneContentProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const drawing = useContext(DrawingContext);
  const L = boxGeo.inner.length;
  const W = boxGeo.inner.width;
  const H = boxGeo.inner.height;
  const t = boxGeo.thickness;
  const vis = scheme.layerVisibility;
  const solids = useMemo(() => expandInternalSolids(scheme, boxGeo), [scheme, boxGeo]);

  // 整车预览时仅变换显示基准，不改动原方案数据
  const showChassis =
    previewMode === 'vehicle' && scheme.chassisPreview.enabled && scheme.chassisPreview.visible && chassisResult;
  const groundZ =
    previewMode === 'vehicle' && scheme.chassisPreview.enabled && chassisResult
      ? -(scheme.chassisPreview.chassis.platformHeightMm + t.floor)
      : -t.floor - 60;

  const panels = useMemo(() => buildPanels(scheme, boxGeo), [scheme, boxGeo]);
  const panelOpacity = vis.frameOnly ? 0.06 : vis.semiTransparent ? 0.16 : 1;
  const finish = getCargoPalette(false);
  const showState3D = vis.highlightUncertain !== false && hasAnyAnnotatedParam(scheme);
  const floorUncertain = showState3D && isFaceUncertain(scheme, 'floor');
  const floorLocked = showState3D && !floorUncertain && isFaceLocked(scheme, 'floor');
  const hideFace = (f: 'left' | 'right' | 'rear' | 'front' | 'roof') =>
    vis.hideFaces.includes(f) || (f === 'roof' && vis.hideRoof);

  return (
    <>
      {!drawing && (
        <>
          <hemisphereLight args={[pal.white, pal.gridMajor, isDark ? 0.88 : 0.98]} />
          <directionalLight
            position={[6, 7, -2]}
            intensity={1.65}
            castShadow
            shadow-mapSize={[2048, 2048]}
            shadow-radius={5}
            shadow-bias={-0.0004}
            shadow-normalBias={0.018}
            shadow-camera-left={-8}
            shadow-camera-right={8}
            shadow-camera-top={8}
            shadow-camera-bottom={-8}
          />
          <directionalLight position={[-5, 4, 3]} intensity={0.85} />
          <mesh
            position={[L / 2000, groundZ / 1000 - 0.002, -W / 2000]}
            rotation={[-Math.PI / 2, 0, 0]}
            receiveShadow
            raycast={() => null}
          >
            <planeGeometry args={[40, 40]} />
            <shadowMaterial transparent opacity={0.12} />
          </mesh>

          <Grid
            position={[L / 2000, groundZ / 1000, -W / 2000]}
            args={[14, 14]}
            cellSize={0.5}
            sectionSize={1}
            cellColor={pal.gridMinor}
            sectionColor={pal.gridMajor}
            infiniteGrid
            fadeDistance={9}
            fadeStrength={1.5}
          />
        </>
      )}
      {/* 六面箱体外壳 */}
      <group>
        {/* 地板 */}
        <AabbBoxMesh
          minX={-t.front}
          maxX={L + t.rear}
          minY={-t.left}
          maxY={W + t.right}
          minZ={-t.floor}
          maxZ={0}
          color={floorUncertain ? pal.warnStroke : floorLocked ? pal.doorSelected : finish.sill}
          edgeColor={floorUncertain ? pal.warnStroke : floorLocked ? pal.doorSelected : pal.panelEdge}
          opacity={vis.semiTransparent ? 0.5 : floorUncertain || floorLocked ? 0.85 : 1}
          onClick={() => onSelect({ kind: 'box' })}
        />
        {/* 立柱包角与底梁收口，隐藏面和透视模式下不挡内部构件。 */}
        {panelOpacity === 1 &&
          (['front', 'rear'] as const).map((end) =>
            (['left', 'right'] as const).map((side) => {
              if (hideFace(end) || hideFace(side) || !t[end] || !t[side]) return null;
              const x = end === 'front' ? -t.front : L;
              const y = side === 'left' ? -t.left : W;
              return (
                <AabbBoxMesh
                  key={end + side}
                  minX={x - 1}
                  maxX={x + t[end] + 1}
                  minY={y - 1}
                  maxY={y + t[side] + 1}
                  minZ={0}
                  maxZ={H}
                  color={finish.sill}
                />
              );
            }),
          )}
        {panels.map(({ face, frame, ...bounds }, index) => {
          if (hideFace(face)) return null;
          const isUncPanel =
            showState3D &&
            (frame
              ? scheme.doors.some((d) => d.face === face && isDoorFrameUncertain(scheme, d.id))
              : isFaceUncertain(scheme, face));
          const isLockedPanel =
            showState3D &&
            !isUncPanel &&
            (frame
              ? scheme.doors.some((d) => d.face === face && isDoorFrameLocked(scheme, d.id))
              : isFaceLocked(scheme, face));
          return (
            <AabbBoxMesh
              key={index}
              {...bounds}
              color={
                isUncPanel
                  ? pal.warnStroke
                  : isLockedPanel
                    ? pal.doorSelected
                    : frame
                      ? finish.frame
                      : face === 'roof'
                        ? finish.floor
                        : finish.panelCut
              }
              edgeColor={
                isUncPanel
                  ? pal.warnStroke
                  : isLockedPanel
                    ? pal.doorSelected
                    : panelOpacity < 1
                      ? pal.panelEdge
                      : undefined
              }
              opacity={
                frame && !vis.frameOnly
                  ? isUncPanel || isLockedPanel
                    ? 0.85
                    : 1
                  : isUncPanel
                    ? Math.min(panelOpacity, 0.72)
                    : isLockedPanel
                      ? Math.min(panelOpacity, 0.82)
                      : panelOpacity
              }
            />
          );
        })}
      </group>

      {/* 门洞门扇（与碰撞检测共用同一 convex polyhedra） */}
      {!vis.hideLeaves &&
        openings.map((op) => {
          const rawDoor = scheme.doors.find((d) => d.id === op.doorId);
          if (rawDoor?.hidden) return null;
          const isSel = selected?.kind === 'door' && selected.id === op.doorId;
          const doorState = showState3D ? getDoorCertaintyStatus(scheme, op.doorId) : 'confirmed';
          const leafColor = isSel
            ? pal.doorSelected
            : doorState === 'uncertain'
              ? pal.warnStroke
              : doorState === 'locked'
                ? pal.doorSelected
                : op.doorType === 'gullwing'
                  ? pal.doorWing
                  : op.doorType === 'sliding'
                    ? pal.doorSliding
                    : op.doorType === 'roller'
                      ? pal.doorRoller
                      : op.doorType === 'flip_up' || op.doorType === 'drop_down'
                        ? pal.doorFlip
                        : pal.doorLeaf;
          return op.leafPoses.map((lp) =>
            lp.polyhedra.map((poly) => (
              <CargoDoorMesh
                key={poly.id}
                drawing={drawing}
                poly={poly}
                hinge={rawDoor?.leaves.find((l) => l.id === lp.leafId)?.hingeSide}
                color={poly.partKind === 'wing_roof' ? pal.doorWingTop : leafColor}
                selected={isSel}
                ghost={vis.semiTransparent || vis.frameOnly}
                onClick={() => {
                  if (isDemo) onToggleLeafOpen(op.doorId, lp.leafId);
                  else onSelect({ kind: 'door', id: op.doorId });
                }}
              />
            )),
          );
        })}

      {/* 内部构件 */}
      {solids.map((s) => {
        const raw = scheme.members.find((m) => m.id === s.memberId);
        if (raw?.hidden) return null;
        const isSel = selected?.kind === 'member' && selected.id === s.memberId;
        const mState = showState3D ? getMemberCertaintyStatus(scheme, s.memberId) : 'confirmed';
        const color =
          isSel || mState === 'locked'
            ? pal.doorSelected
            : mState === 'uncertain'
              ? pal.warnStroke
              : s.kind === 'partition'
                ? pal.memberPartition
                : s.kind === 'cargo_rail'
                  ? pal.memberRail
                  : pal.memberBox;
        const edge =
          mState === 'uncertain'
            ? pal.warnStroke
            : mState === 'locked'
              ? pal.doorSelected
              : pal.panelEdge;
        return (
          <AabbBoxMesh
            key={`${s.memberId}-${s.label}`}
            {...s.aabb}
            color={color}
            edgeColor={edge}
            opacity={0.92}
            onClick={() => onSelect({ kind: 'member', id: s.memberId })}
          />
        );
      })}

      {/* 最大可容纳长方体半透明框 */}
      {vis.showCuboid && cuboid?.found && (
        <AabbBoxMesh
          minX={cuboid.xMin}
          maxX={cuboid.xMax}
          minY={cuboid.yMin}
          maxY={cuboid.yMax}
          minZ={cuboid.zMin}
          maxZ={cuboid.zMax}
          color={pal.cuboidStroke}
          edgeColor={pal.cuboidStroke}
          opacity={0.14}
          transparent
          noRaycast
        />
      )}

      {/* 作业环境参照物与障碍 */}
      {vis.showObstacles &&
        scheme.envObjects.map((ev) => {
          if (ev.hidden) return null;
          const eState = showState3D ? getEnvCertaintyStatus(scheme, ev.id) : 'confirmed';
          const eColor =
            eState === 'uncertain'
              ? pal.warnStroke
              : eState === 'locked'
                ? pal.doorSelected
                : pal.obstacleStroke;
          return (
            <AabbBoxMesh
              key={ev.id}
              minX={ev.xMm - ev.lengthMm / 2}
              maxX={ev.xMm + ev.lengthMm / 2}
              minY={ev.yMm - ev.widthMm / 2}
              maxY={ev.yMm + ev.widthMm / 2}
              minZ={ev.zMm}
              maxZ={ev.zMm + ev.heightMm}
              color={eColor}
              edgeColor={eColor}
              opacity={ev.isObstacle ? 0.45 : 0.25}
              transparent
              onClick={() => onSelect({ kind: 'env', id: ev.id })}
            />
          );
        })}

      {/* 整车预览：L 型底盘（默认 15% 不透明度，raycast 穿透不拦截门扇点击） */}
      {showChassis &&
        chassisResult &&
        (() => {
          const c = scheme.chassisPreview.chassis;
          const opacity = scheme.chassisPreview.opacity;
          // 货箱外前面位于 -t.front，车头最前端 X_front = -t.front - cargoGap - frontModuleLength
          const headX = -t.front - c.cargoGapMm - c.frontModuleLengthMm;
          const platYMin = W / 2 - c.platformWidthMm / 2;
          const platYMax = W / 2 + c.platformWidthMm / 2;
          const fmYMin = W / 2 - c.frontModuleWidthMm / 2;
          const fmYMax = W / 2 + c.frontModuleWidthMm / 2;
          const platTopZ = -t.floor;
          const platBotZ = platTopZ - 140;
          const wheelZ = groundZ + c.wheelRadiusMm;
          const wheelXs = [headX + chassisResult.frontAxleXMm, headX + chassisResult.rearAxleXMm];
          const wheelYs = [W / 2 - c.trackWidthMm / 2, W / 2 + c.trackWidthMm / 2];

          const std = scheme.chassisPreview.standardEnvelope;
          const showStd =
            scheme.chassisPreview.showStandardEnvelope && std.lengthMm && std.widthMm && std.heightMm && !isDemo;

          return (
            <group>
              {/* 前部立柱/前模块 */}
              <AabbBoxMesh
                minX={headX}
                maxX={headX + c.frontModuleLengthMm}
                minY={fmYMin}
                maxY={fmYMax}
                minZ={groundZ + 220}
                maxZ={groundZ + c.frontModuleHeightMm}
                color={pal.chassisFill}
                edgeColor={pal.chassisStroke}
                opacity={opacity}
                transparent
                noRaycast
              />
              {/* 水平承载平台 */}
              <AabbBoxMesh
                minX={headX + c.frontModuleLengthMm}
                maxX={headX + c.frontModuleLengthMm + c.platformLengthMm}
                minY={platYMin}
                maxY={platYMax}
                minZ={platBotZ}
                maxZ={platTopZ}
                color={pal.chassisFill}
                edgeColor={pal.chassisStroke}
                opacity={opacity}
                transparent
                noRaycast
              />
              {/* 简化车轮 */}
              {wheelXs.map((wx, xi) =>
                wheelYs.map((wy, yi) => (
                  <mesh
                    key={`${xi}-${yi}`}
                    position={[wx / 1000, wheelZ / 1000, -wy / 1000]}
                    rotation={[Math.PI / 2, 0, 0]}
                    raycast={() => null}
                  >
                    <cylinderGeometry
                      args={[c.wheelRadiusMm / 1000, c.wheelRadiusMm / 1000, c.wheelWidthMm / 1000, 20]}
                    />
                    <meshStandardMaterial
                      color={pal.wheelFill}
                      transparent
                      opacity={Math.max(opacity, 0.18)}
                      depthWrite={false}
                    />
                  </mesh>
                )),
              )}
              {/* 标准外廓虚线框 */}
              {showStd && (
                <AabbBoxMesh
                  minX={headX}
                  maxX={headX + std.lengthMm!}
                  minY={W / 2 - std.widthMm! / 2}
                  maxY={W / 2 + std.widthMm! / 2}
                  minZ={groundZ}
                  maxZ={groundZ + std.heightMm!}
                  color={
                    chassisResult.exceedHeightMm > 0 ||
                    chassisResult.exceedLengthMm > 0 ||
                    chassisResult.exceedWidthMm > 0
                      ? pal.exceedStroke
                      : pal.standardEnvelope
                  }
                  edgeColor={
                    chassisResult.exceedHeightMm > 0 ||
                    chassisResult.exceedLengthMm > 0 ||
                    chassisResult.exceedWidthMm > 0
                      ? pal.exceedStroke
                      : pal.standardEnvelope
                  }
                  opacity={0.04}
                  transparent
                  wireframe
                  noRaycast
                />
              )}
            </group>
          );
        })()}
    </>
  );
}

export interface CargoScene3DProps extends CargoSceneContentProps {
  style: CargoStyle;
  capture: React.RefObject<((clean?: boolean) => string) | null>;
  current: boolean;
  summary: boolean;
  onOverview: (svg: string) => void;
  onSection: (axis: AxisKey) => void;
  active: boolean;
  projection: 'perspective' | 'ortho';
}

function CameraRig({ scene, reset }: { scene: CargoScene3DProps; reset: number }) {
  const controls = useRef<CameraControls>(null);
  const size = useThree((state) => state.size);
  const { boxGeo, chassisResult, scheme, previewMode, projection } = scene;
  const vehicle =
    previewMode === 'vehicle' && scheme.chassisPreview.visible && scheme.chassisPreview.enabled ? chassisResult : null;
  const { length, width, height } = boxGeo.outer;
  const x = vehicle
    ? vehicle.combinedLengthMm / 2000 - (vehicle.boxOuterFrontXMm + boxGeo.thickness.front) / 1000
    : boxGeo.inner.length / 2000;
  const y = vehicle
    ? (vehicle.combinedHeightMm / 2 - vehicle.innerFloorHeightMm) / 1000
    : boxGeo.inner.height / 2000 - 0.14;
  const z = -boxGeo.inner.width / 2000;
  const span = Math.hypot(vehicle?.combinedLengthMm ?? length, vehicle?.combinedWidthMm ?? width) / 1000;
  const rise = (vehicle?.combinedHeightMm ?? height) / 1000;
  const frame = Math.max((span * size.height) / Math.max(1, size.width), rise + span * 0.36) * 1.34;
  // 开门时沿当前视线后退，保留用户旋转角度和缩放比例。
  const reach = Math.max(0, ...scene.openings.map((op) => op.maxOutreachMm)) / 1000;
  const fit = frame + Math.max(0, reach - 0.2) * 0.58;
  const initialized = useRef({ key: '', fit: 0, height: 0 });
  useLayoutEffect(() => {
    const rig = controls.current;
    if (!rig || !scene.active || !size.width || !size.height) return;
    const key = [projection, reset, x, y, z, span, rise].join();
    const prev = initialized.current;
    const animate = Boolean(prev.key) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    initialized.current = { key, fit, height: size.height };
    if (prev.key === key) {
      if (prev.fit !== fit || prev.height !== size.height) {
        // 连续折叠、转屏会在过渡结束前再次改变尺寸。透视取目标距离，正交同步更新投影。
        if (projection === 'ortho') {
          void rig.zoomTo((rig.camera.zoom * size.height * prev.fit) / (prev.height * fit), false);
        } else {
          const target = rig.getSpherical(new Spherical(), true).radius;
          void rig.dollyTo((target * fit) / prev.fit, animate && size.height === prev.height);
        }
      }
      return;
    }
    const distance = fit / (2 * Math.tan(Math.PI / 10));
    void rig.setLookAt(x + distance * 0.57, y + distance * 0.39, z - distance * 0.73, x, y, z, animate);
    if (projection === 'ortho') void rig.zoomTo(size.height / fit, animate);
  }, [fit, projection, reset, size.width, size.height, x, y, z, span, rise, scene.active]);
  return <CameraControls ref={controls} makeDefault smoothTime={0.24} minDistance={0.3} maxDistance={60} />;
}

export function CargoScene3D(props: CargoScene3DProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const drawing = props.style === 'drawing';
  const overlay = useRef<SVGSVGElement>(null);
  const [reset, setReset] = useState(0);
  return (
    <div
      className="relative w-full h-full"
      style={{ background: drawing ? pal.canvasBg : `linear-gradient(${pal.studioBg}, ${pal.canvasBg})` }}
    >
      <Canvas
        key={props.projection}
        orthographic={props.projection === 'ortho'}
        camera={{ position: [6, 4, -6], fov: 36, near: 0.02, far: 120 }}
        shadows
        frameloop={props.active ? 'always' : 'demand'}
        dpr={[1, 2]}
        onPointerMissed={() => props.onSelect(null)}
      >
        {!drawing && props.previewMode === 'box' && (
          <ContactShadows
            frames={1}
            key={JSON.stringify(props.boxGeo.outer)}
            position={[
              props.boxGeo.inner.length / 2000,
              -props.boxGeo.thickness.floor / 1000 - 0.06,
              -props.boxGeo.inner.width / 2000,
            ]}
            scale={[props.boxGeo.outer.length / 1000 + 2, props.boxGeo.outer.width / 1000 + 2]}
            color={getCargoPalette(false).textPrimary}
            opacity={isDark ? 0.7 : 0.52}
            blur={5}
            far={0.6}
          />
        )}
        <Environment resolution={128} frames={1}>
          <Lightformer intensity={3} position={[2, 6, 0]} rotation-x={Math.PI / 2} scale={[12, 5, 1]} />
          <Lightformer intensity={2} position={[1, 2, -6]} scale={[10, 1.5, 1]} />
          <Lightformer intensity={3} position={[7, 2, 0]} rotation-y={-Math.PI / 2} scale={[2, 8, 1]} />
          <Lightformer intensity={1.6} position={[-5, 1, 3]} rotation-y={Math.PI / 2} scale={[6, 6, 1]} />
        </Environment>
        <CameraRig scene={props} reset={reset} />
        <CargoSceneContent {...props} />
        <CargoOverview model={props} overlay={overlay} dark={isDark} />
      </Canvas>
      <svg
        ref={overlay}
        className="absolute inset-0 w-full h-full pointer-events-none"
        onClick={(event) => {
          const axis = (event.target as Element).closest('[data-axis]')?.getAttribute('data-axis');
          if (axis === 'x' || axis === 'y' || axis === 'z') props.onSection(axis);
        }}
      />
      <div className="absolute top-3 right-3">
        <Button size="small" onClick={() => setReset((n) => n + 1)}>
          回正视角
        </Button>
      </div>
      <span className="cargo-gesture-hint absolute bottom-3 left-3 pointer-events-none text-caption" style={{ color: pal.textSecondary }}>
        拖动旋转 · <span className="cargo-wheel-hint">滚轮缩放</span><span className="cargo-pinch-hint">双指缩放</span> · {props.isDemo ? '点门开关' : '点选编辑'}
      </span>
    </div>
  );
}
