// 纯 WebGL 3D CAD 尺寸标注与两点手动测距组件（Line + 屏幕等像素 CanvasTexture Sprite，零 DOM <Html> Portal）
// 颜色全部取自 LIGHT_DOCK_PALETTE，缩放随视角距离与 FOV 恒定像素，绝不因拉近而遮挡画面。

import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { LIGHT_DOCK_PALETTE } from '../../../design-tokens';
import type { ConvexPolyhedron } from '../../../utils/dockFit/geometryProxy';
import { toThreeVec3, transformPoint } from '../../../utils/dockFit/math3d';
import { rampEnd, site, slotMode } from '../../../utils/dockFit/ramp';
import type {
  DockFitScenario,
  DockPoseSnapshot,
  InterferenceEvent,
  OverlapMetrics,
  PassabilityMetrics,
  Vec3Tuple,
} from '../../../utils/dockFit/types';
import type { MeasureGuide } from './measureGuides';

const P = LIGHT_DOCK_PALETTE;

export type DimensionTone =
  | 'muted'
  | 'slot'
  | 'brand'
  | 'danger'
  | 'measure'
  | 'axisX'
  | 'axisY'
  | 'axisZ';

interface ToneStyle {
  line: string;
  text: string;
  border: string;
  bg: string;
}

const TONE_STYLES: Record<DimensionTone, ToneStyle> = {
  muted: {
    line: P.dimLine,
    text: P.textPrimary,
    border: P.gridMajor,
    bg: P.guideBg,
  },
  slot: {
    line: P.slotCage,
    text: P.slotCage,
    border: P.slotCage,
    bg: P.guideBg,
  },
  brand: {
    line: P.guide,
    text: P.guide,
    border: P.guide,
    bg: P.guideBg,
  },
  danger: {
    line: P.interference,
    text: P.interference,
    border: P.interference,
    bg: P.white,
  },
  measure: {
    line: P.sliceLine,
    text: P.sliceLine,
    border: P.sliceLine,
    bg: P.white,
  },
  axisX: {
    line: P.axisX,
    text: P.axisX,
    border: P.axisX,
    bg: P.guideBg,
  },
  axisY: {
    line: P.axisY,
    text: P.axisY,
    border: P.axisY,
    bg: P.guideBg,
  },
  axisZ: {
    line: P.axisZ,
    text: P.axisZ,
    border: P.axisZ,
    bg: P.guideBg,
  },
};

interface CachedSpriteEntry {
  texture: THREE.CanvasTexture;
  aspect: number;
}

const MAX_CACHE = 128;
const labelCache = new Map<string, CachedSpriteEntry>();

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function getLabelSpriteTexture(
  text: string,
  tone: DimensionTone,
  emphasized: boolean,
): CachedSpriteEntry | null {
  if (typeof document === 'undefined') return null;
  const key = `${tone}|${emphasized ? '1' : '0'}|${text}`;
  const hit = labelCache.get(key);
  if (hit) {
    labelCache.delete(key);
    labelCache.set(key, hit);
    return hit;
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const fontSpec = emphasized
    ? '700 34px "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif'
    : '600 31px "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.font = fontSpec;

  const metrics = ctx.measureText(text);
  const padX = 18;
  const height = 72;
  const width = Math.max(78, Math.ceil(metrics.width + padX * 2));

  canvas.width = width;
  canvas.height = height;

  const style = TONE_STYLES[tone];
  const inset = 3;
  drawRoundedRect(ctx, inset, inset, width - inset * 2, height - inset * 2, 15);
  ctx.fillStyle = style.bg;
  ctx.fill();
  ctx.lineWidth = emphasized ? 3.2 : 2.4;
  ctx.strokeStyle = style.border;
  ctx.stroke();

  ctx.font = fontSpec;
  ctx.fillStyle = style.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2 + 0.5);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const entry: CachedSpriteEntry = { texture, aspect: width / height };
  labelCache.set(key, entry);

  if (labelCache.size > MAX_CACHE) {
    const oldestKey = labelCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = labelCache.get(oldestKey);
      labelCache.delete(oldestKey);
      oldest?.texture.dispose();
    }
  }

  return entry;
}

interface LabelSpriteProps {
  position: Vec3Tuple;
  text: string;
  tone: DimensionTone;
  emphasized?: boolean;
  targetPx?: number;
}

export const LabelSprite = ({
  position,
  text,
  tone,
  emphasized = false,
  targetPx,
}: LabelSpriteProps) => {
  const spriteRef = useRef<THREE.Sprite | null>(null);
  const worldVec = useRef(new THREE.Vector3());
  const cached = useMemo(
    () => getLabelSpriteTexture(text, tone, emphasized),
    [text, tone, emphasized],
  );

  useFrame(({ camera, size }) => {
    const sprite = spriteRef.current;
    if (!sprite || !cached || size.height <= 0) return;
    sprite.getWorldPosition(worldVec.current);
    const dist = camera.position.distanceTo(worldVec.current);
    const fovRad =
      camera instanceof THREE.PerspectiveCamera
        ? THREE.MathUtils.degToRad(camera.fov)
        : THREE.MathUtils.degToRad(36);
    const visibleWorldH = 2 * dist * Math.tan(fovRad / 2);
    const px = targetPx ?? (emphasized ? 24 : 19);
    const h = (px / size.height) * visibleWorldH;
    sprite.scale.set(h * cached.aspect, h, 1);
  });

  if (!cached) return null;

  return (
    <sprite
      ref={spriteRef}
      position={position}
      renderOrder={emphasized ? 14 : 12}
    >
      <spriteMaterial
        map={cached.texture}
        transparent
        depthTest={false}
        depthWrite={false}
      />
    </sprite>
  );
};

function slopePctStr(deg: number): string {
  return (Math.tan((deg * Math.PI) / 180) * 100).toFixed(1);
}

function fmtSignedMm(v: number): string {
  const r = Math.round(v);
  return `${r >= 0 ? '+' : ''}${r}`;
}

export interface DimensionLine3DProps {
  p1: Vec3Tuple;
  p2: Vec3Tuple;
  anchor1?: Vec3Tuple;
  anchor2?: Vec3Tuple;
  label: string;
  tone?: DimensionTone;
  labelOffsetMm?: Vec3Tuple;
  emphasized?: boolean;
}

export const DimensionLine3D = ({
  p1,
  p2,
  anchor1,
  anchor2,
  label,
  tone = 'muted',
  labelOffsetMm = [0, 0, 0],
  emphasized = false,
}: DimensionLine3DProps) => {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const dz = p2[2] - p1[2];
  if (Math.hypot(dx, dy, dz) < 5) return null;

  const a = toThreeVec3(p1);
  const b = toThreeVec3(p2);
  const midWorld: Vec3Tuple = [
    (p1[0] + p2[0]) / 2 + labelOffsetMm[0],
    (p1[1] + p2[1]) / 2 + labelOffsetMm[1],
    (p1[2] + p2[2]) / 2 + labelOffsetMm[2],
  ];
  const mid = toThreeVec3(midWorld);
  const style = TONE_STYLES[tone];
  const dotR = emphasized ? 0.022 : 0.014;

  return (
    <group>
      {anchor1 && Math.hypot(p1[0] - anchor1[0], p1[1] - anchor1[1], p1[2] - anchor1[2]) >= 10 && (
        <Line
          points={[toThreeVec3(anchor1), a]}
          color={style.line}
          lineWidth={1}
          dashed
          dashSize={0.05}
          gapSize={0.04}
          transparent
          opacity={0.5}
        />
      )}
      {anchor2 && Math.hypot(p2[0] - anchor2[0], p2[1] - anchor2[1], p2[2] - anchor2[2]) >= 10 && (
        <Line
          points={[toThreeVec3(anchor2), b]}
          color={style.line}
          lineWidth={1}
          dashed
          dashSize={0.05}
          gapSize={0.04}
          transparent
          opacity={0.5}
        />
      )}

      <Line
        points={[a, b]}
        color={style.line}
        lineWidth={emphasized ? 2.4 : 1.4}
        depthTest={!emphasized}
        renderOrder={emphasized ? 11 : 6}
      />

      <mesh position={a} renderOrder={emphasized ? 11 : 6}>
        <sphereGeometry args={[dotR, 10, 10]} />
        <meshBasicMaterial color={style.line} depthTest={!emphasized} />
      </mesh>
      <mesh position={b} renderOrder={emphasized ? 11 : 6}>
        <sphereGeometry args={[dotR, 10, 10]} />
        <meshBasicMaterial color={style.line} depthTest={!emphasized} />
      </mesh>

      <LabelSprite position={mid} text={label} tone={tone} emphasized={emphasized} />
    </group>
  );
};

export interface SceneDimensions3DProps {
  scenario: DockFitScenario;
  pose: DockPoseSnapshot;
  overlap: OverlapMetrics;
  passability: PassabilityMetrics;
  activeInterferences: InterferenceEvent[];
  guide: MeasureGuide | null;
  inspectedPart: ConvexPolyhedron['category'] | null;
  showDimensions: boolean;
}

export const SceneDimensions3D = ({
  scenario,
  pose,
  overlap,
  passability,
  activeInterferences,
  guide,
  inspectedPart,
  showDimensions,
}: SceneDimensions3DProps) => {
  const b = site(scenario);
  const isSlot = slotMode(scenario);
  const dockH = scenario.bay.dockHeightMm ?? 1100;
  const floorH = scenario.vehicle.cargoFloorHeightMm ?? 1010;
  const deltaH = Math.round(floorH - dockH);
  const vehHalfW = (scenario.vehicle.overallWidthMm ?? 2100) / 2;
  const bayHalfW = Math.max(scenario.bay.openingWidthMm ?? 2600, scenario.vehicle.overallWidthMm ?? 2100) / 2;
  const yNear = -(Math.max(vehHalfW, bayHalfW) + 220);
  const rearX = pose.vehicleRearCenter[0];
  const deckL = scenario.deck.lengthMm ?? 2000;
  const lipL = scenario.lip.lengthMm ?? 400;
  const setback = scenario.deck.setbackMm ?? 0;
  const tgWidth = scenario.tailgate.widthMm ?? 2000;
  const tgLength = scenario.tailgate.lengthMm ?? 1500;
  const deckWidth = scenario.deck.widthMm ?? 2000;
  const yGate = -(tgWidth / 2 + 180);
  const yDeck = -(deckWidth / 2 + 160);
  const innerGap = scenario.bumper.innerGapMm ?? 2060;
  const bumpProt = scenario.bumper.protrusionMm ?? 120;
  const bumpTop = scenario.bumper.topZMm ?? dockH - 20;

  const overlapSpan = useMemo<{ x1: number; x2: number; z: number } | null>(() => {
    if (pose.phase !== 'loading' || !overlap.isProjectedOverlapping || overlap.longitudinalOverlapMm <= 0) {
      return null;
    }
    const zTop = Math.max(pose.deckFront[2], pose.tailgateTip[2], pose.lipTip[2]) + 180;
    if (overlap.overlapPolygon2D.length >= 2) {
      const lowerTf =
        overlap.lowerPartId === 'dock_plain_slab'
          ? {
              origin: [0, 0, dockH] as Vec3Tuple,
              ux: [1, 0, 0] as Vec3Tuple,
              uy: [0, 1, 0] as Vec3Tuple,
              uz: [0, 0, 1] as Vec3Tuple,
            }
          : overlap.lowerPartId === 'vehicle_floor'
            ? pose.vehicleTransform
            : overlap.lowerPartId === 'deck'
              ? pose.deckTransform
              : pose.tailgateTransform;
      let minX = Infinity;
      let maxX = -Infinity;
      for (const [lx, ly] of overlap.overlapPolygon2D) {
        const wp = transformPoint(lowerTf, [lx, ly, 0]);
        if (wp[0] < minX) minX = wp[0];
        if (wp[0] > maxX) maxX = wp[0];
      }
      if (Number.isFinite(minX) && Number.isFinite(maxX) && maxX - minX >= 5) {
        return { x1: minX, x2: maxX, z: zTop };
      }
    }
    return { x1: pose.deckFront[0], x2: pose.tailgateTip[0], z: zTop };
  }, [pose, overlap, dockH]);

  const primaryHit = activeInterferences[0] ?? null;

  const renderInspectedPart = () => {
    if (!inspectedPart) return null;

    if (inspectedPart === 'deck' || inspectedPart === 'lip' || inspectedPart === 'lip_bump') {
      return (
        <>
          <DimensionLine3D
            p1={[pose.deckHinge[0], yDeck, pose.deckHinge[2] + 60]}
            p2={[pose.deckFront[0], yDeck, pose.deckFront[2] + 60]}
            anchor1={pose.deckHinge}
            anchor2={pose.deckFront}
            label={`主板 ${Math.round(deckL)} mm · ${pose.deckPitchDeg.toFixed(1)}° (${slopePctStr(pose.deckPitchDeg)}%)`}
            tone="brand"
            labelOffsetMm={[0, 0, 75]}
            emphasized
          />
          <DimensionLine3D
            p1={[pose.lipHinge[0], yDeck, pose.lipHinge[2] + 150]}
            p2={[pose.lipTip[0], yDeck, pose.lipTip[2] + 150]}
            anchor1={pose.lipHinge}
            anchor2={pose.lipTip}
            label={`板舌 ${Math.round(lipL)} mm · ${pose.lipFlipAngleDeg.toFixed(1)}°`}
            tone="muted"
            labelOffsetMm={[0, 0, 70]}
          />
          {setback > 0 && (
            <DimensionLine3D
              p1={[-setback, yDeck, dockH + 170]}
              p2={[0, yDeck, dockH + 170]}
              anchor1={[-setback, yDeck, dockH]}
              anchor2={[0, yDeck, dockH]}
              label={`退距 ${Math.round(setback)} mm`}
              tone="muted"
              labelOffsetMm={[-40, 0, 65]}
            />
          )}
        </>
      );
    }

    if (
      inspectedPart === 'tailgate' ||
      inspectedPart === 'tailgate_rib' ||
      inspectedPart === 'mechanism'
    ) {
      return (
        <>
          <DimensionLine3D
            p1={[pose.tailgateRoot[0], yGate, pose.tailgateRoot[2]]}
            p2={[pose.tailgateTip[0], yGate, pose.tailgateTip[2]]}
            anchor1={pose.tailgateRoot}
            anchor2={pose.tailgateTip}
            label={`尾板 ${Math.round(tgLength)} mm · ${pose.tailgatePitchDeg.toFixed(1)}° (${slopePctStr(pose.tailgatePitchDeg)}%)`}
            tone="brand"
            labelOffsetMm={[0, -40, -90]}
            emphasized
          />
          {Math.abs(pose.tailgateLiftOffsetMm) >= 10 && (
            <DimensionLine3D
              p1={[pose.tailgateRoot[0], yGate, pose.vehicleRearCenter[2]]}
              p2={[pose.tailgateRoot[0], yGate, pose.tailgateRoot[2]]}
              label={`升降 ${fmtSignedMm(pose.tailgateLiftOffsetMm)} mm`}
              tone="muted"
              labelOffsetMm={[95, 0, 0]}
            />
          )}
          {overlapSpan && (
            <DimensionLine3D
              p1={[overlapSpan.x1, 0, overlapSpan.z]}
              p2={[overlapSpan.x2, 0, overlapSpan.z]}
              label={`搭接 ${Math.round(overlap.longitudinalOverlapMm)} mm · 坡度 ${passability.maxAbsSlopePct}%`}
              tone="brand"
              labelOffsetMm={[0, 0, 75]}
              emphasized
            />
          )}
        </>
      );
    }

    if (
      inspectedPart === 'vehicle_floor' ||
      inspectedPart === 'vehicle_body' ||
      inspectedPart === 'rear_door'
    ) {
      return (
        <>
          <DimensionLine3D
            p1={[rearX + 160, yNear, 0]}
            p2={[rearX + 160, yNear, floorH]}
            anchor1={[rearX, -vehHalfW, 0]}
            anchor2={[rearX, -vehHalfW, floorH]}
            label={`货台高 ${Math.round(floorH)} mm`}
            tone="brand"
            labelOffsetMm={[100, 0, 0]}
            emphasized
          />
          {Math.abs(deltaH) >= 5 && (
            <DimensionLine3D
              p1={[Math.max(40, rearX * 0.5), yNear, Math.min(dockH, floorH)]}
              p2={[Math.max(40, rearX * 0.5), yNear, Math.max(dockH, floorH)]}
              label={`高差 ${fmtSignedMm(deltaH)} mm`}
              tone="brand"
              labelOffsetMm={[0, -40, 70]}
              emphasized
            />
          )}
          <DimensionLine3D
            p1={[0, yNear, 70]}
            p2={[rearX, yNear, 70]}
            anchor1={[0, -bayHalfW, 70]}
            anchor2={[rearX, -vehHalfW, 70]}
            label={`停车 ${Math.round(rearX)} mm`}
            tone="muted"
            labelOffsetMm={[0, -50, -30]}
          />
        </>
      );
    }

    // dock_structure / bumper
    return (
      <>
        <DimensionLine3D
          p1={[-40, yNear, 0]}
          p2={[-40, yNear, dockH]}
          anchor1={[-40, -bayHalfW, 0]}
          anchor2={[-40, -bayHalfW, dockH]}
          label={`月台高 ${Math.round(dockH)} mm`}
          tone="brand"
          labelOffsetMm={[-90, 0, Math.round(dockH * 0.25)]}
          emphasized
        />
        {isSlot ? (
          <>
            <DimensionLine3D
              p1={[-b.slotDepthMm, -(b.slotWidthMm / 2 + 110), b.slotBottomMm + b.slotHeightMm + 70]}
              p2={[0, -(b.slotWidthMm / 2 + 110), b.slotBottomMm + b.slotHeightMm + 70]}
              anchor1={[-b.slotDepthMm, -(b.slotWidthMm / 2), b.slotBottomMm + b.slotHeightMm]}
              anchor2={[0, -(b.slotWidthMm / 2), b.slotBottomMm + b.slotHeightMm]}
              label={`槽深 ${Math.round(b.slotDepthMm)} mm`}
              tone="slot"
              labelOffsetMm={[0, 0, 65]}
            />
            <DimensionLine3D
              p1={[-120, -(b.slotWidthMm / 2 + 110), b.slotBottomMm]}
              p2={[-120, -(b.slotWidthMm / 2 + 110), b.slotBottomMm + b.slotHeightMm]}
              anchor1={[-120, -(b.slotWidthMm / 2), b.slotBottomMm]}
              anchor2={[-120, -(b.slotWidthMm / 2), b.slotBottomMm + b.slotHeightMm]}
              label={`槽高 ${Math.round(b.slotHeightMm)} mm`}
              tone="slot"
              labelOffsetMm={[-85, 0, -25]}
            />
            {b.rampHeightMm > 0 && (
              <DimensionLine3D
                p1={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2 + 160), 0]}
                p2={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2 + 160), b.rampHeightMm]}
                anchor1={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2), 0]}
                anchor2={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2), b.rampHeightMm]}
                label={`钢台高 ${Math.round(b.rampHeightMm)} mm`}
                tone="slot"
                labelOffsetMm={[95, 0, -15]}
              />
            )}
          </>
        ) : (
          <DimensionLine3D
            p1={[bumpProt + 40, -innerGap / 2, bumpTop]}
            p2={[bumpProt + 40, innerGap / 2, bumpTop]}
            label={`防撞块净距 ${Math.round(innerGap)} mm`}
            tone="muted"
            labelOffsetMm={[60, 0, 65]}
          />
        )}
      </>
    );
  };

  return (
    <group>
      {/* 优先级 1：左侧栏悬停/聚焦参数（独占显示，杜绝重叠） */}
      {guide ? (
        <DimensionLine3D
          p1={guide.p1}
          p2={guide.p2}
          label={`${guide.label} ${guide.valueText}`}
          tone="brand"
          emphasized
        />
      ) : showDimensions && inspectedPart ? (
        /* 优先级 2：点哪显哪（点击 3D 部件展示局部角度/坡度/高差尺寸） */
        <group>{renderInspectedPart()}</group>
      ) : showDimensions ? (
        /* 优先级 3：克制总览（最多 3–4 项互不遮挡的核心尺寸） */
        <group>
          <DimensionLine3D
            p1={[0, yNear, 70]}
            p2={[rearX, yNear, 70]}
            anchor1={[0, -bayHalfW, 70]}
            anchor2={[rearX, -vehHalfW, 70]}
            label={`停车 ${Math.round(rearX)} mm`}
            tone="muted"
            labelOffsetMm={[0, -50, -30]}
          />
          <DimensionLine3D
            p1={[rearX + 160, yNear, 0]}
            p2={[rearX + 160, yNear, floorH]}
            anchor1={[rearX, -vehHalfW, 0]}
            anchor2={[rearX, -vehHalfW, floorH]}
            label={`货台 ${Math.round(floorH)} · ΔH ${fmtSignedMm(deltaH)}`}
            tone="muted"
            labelOffsetMm={[110, 0, Math.round(floorH * 0.25)]}
          />
          {isSlot && (
            <>
              <DimensionLine3D
                p1={[-b.slotDepthMm, -(b.slotWidthMm / 2 + 110), b.slotBottomMm + b.slotHeightMm + 70]}
                p2={[0, -(b.slotWidthMm / 2 + 110), b.slotBottomMm + b.slotHeightMm + 70]}
                anchor1={[-b.slotDepthMm, -(b.slotWidthMm / 2), b.slotBottomMm + b.slotHeightMm]}
                anchor2={[0, -(b.slotWidthMm / 2), b.slotBottomMm + b.slotHeightMm]}
                label={`槽深 ${Math.round(b.slotDepthMm)} mm`}
                tone="slot"
                labelOffsetMm={[0, 0, 65]}
              />
              {b.rampHeightMm > 0 && (
                <DimensionLine3D
                  p1={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2 + 160), 0]}
                  p2={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2 + 160), b.rampHeightMm]}
                  anchor1={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2), 0]}
                  anchor2={[rampEnd(scenario) - 80, -(b.railTrackMm / 2 + b.railWidthMm / 2), b.rampHeightMm]}
                  label={`钢台 ${Math.round(b.rampHeightMm)} mm`}
                  tone="slot"
                  labelOffsetMm={[95, 0, -15]}
                />
              )}
            </>
          )}
          {overlapSpan && (
            <DimensionLine3D
              p1={[overlapSpan.x1, 0, overlapSpan.z]}
              p2={[overlapSpan.x2, 0, overlapSpan.z]}
              label={`搭接 ${Math.round(overlap.longitudinalOverlapMm)} mm · 坡度 ${passability.maxAbsSlopePct}%`}
              tone="brand"
              labelOffsetMm={[0, 0, 75]}
              emphasized
            />
          )}
        </group>
      ) : null}

      {/* 常驻告警：主干涉点穿透深度引线标牌（guide 激活时错开偏移防重叠） */}
      {primaryHit && (
        <group>
          <Line
            points={[
              toThreeVec3(primaryHit.contactPoint),
              toThreeVec3([
                primaryHit.contactPoint[0],
                primaryHit.contactPoint[1] + (guide ? -120 : 0),
                primaryHit.contactPoint[2] + (guide ? 220 : 180),
              ]),
            ]}
            color={P.interference}
            lineWidth={1.8}
            depthTest={false}
            renderOrder={11}
          />
          <LabelSprite
            position={toThreeVec3([
              primaryHit.contactPoint[0],
              primaryHit.contactPoint[1] + (guide ? -120 : 0),
              primaryHit.contactPoint[2] + (guide ? 240 : 195),
            ])}
            text={`干涉 ${primaryHit.penetrationMm} mm`}
            tone="danger"
            emphasized
          />
        </group>
      )}
    </group>
  );
};
