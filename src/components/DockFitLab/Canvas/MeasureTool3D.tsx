// 3D 手动两点测距独立模块：实时表面/朝向识别、悬停平面环与法向指针、打点预览连线、异面提醒 HUD
// 颜色全部取自 LIGHT_DOCK_PALETTE，纯 WebGL Sprite + Line，零 DOM <Html> Portal。

import { useMemo } from 'react';
import * as THREE from 'three';
import { Line } from '@react-three/drei';
import { Button } from 'antd';
import { LIGHT_DOCK_PALETTE } from '../../../design-tokens';
import { toThreeVec3 } from '../../../utils/dockFit/math3d';
import type { Vec3Tuple } from '../../../utils/dockFit/types';
import { LabelSprite } from './Dimension3D';
import type { MeasurePick } from './measurePick';

const P = LIGHT_DOCK_PALETTE;

const _zAxis = new THREE.Vector3(0, 0, 1);

function normalToQuaternion(normalThree: Vec3Tuple): THREE.Quaternion {
  const n = new THREE.Vector3(normalThree[0], normalThree[1], normalThree[2]);
  if (n.lengthSq() < 1e-6) return new THREE.Quaternion();
  n.normalize();
  return new THREE.Quaternion().setFromUnitVectors(_zAxis, n);
}

function offsetAlongNormal(posThree: Vec3Tuple, normalThree: Vec3Tuple, distM: number): Vec3Tuple {
  return [
    posThree[0] + normalThree[0] * distM,
    posThree[1] + normalThree[1] * distM,
    posThree[2] + normalThree[2] * distM,
  ];
}

function fmtSigned(v: number): string {
  const r = Math.round(v);
  return `${r >= 0 ? '+' : ''}${r}`;
}

/** 悬停平面环 + 法向指针 + 浮动「部件 · 面朝向」标牌 + P1→当前指针预览虚线 */
export const MeasureHoverMarker3D = ({
  hover,
  anchorP1,
}: {
  hover: MeasurePick | null;
  anchorP1: MeasurePick | null;
}) => {
  const quat = useMemo(
    () => (hover ? normalToQuaternion(hover.normalThree) : new THREE.Quaternion()),
    [hover],
  );

  if (!hover) return null;

  const base = toThreeVec3(hover.point);
  const ringPos = offsetAlongNormal(base, hover.normalThree, 0.004);
  const tipPos = offsetAlongNormal(base, hover.normalThree, 0.07);
  const labelPos = offsetAlongNormal(base, hover.normalThree, 0.095);

  return (
    <group>
      {/* 贴合目标面的平面环与内盘 */}
      <group position={ringPos} quaternion={quat}>
        <mesh renderOrder={14}>
          <ringGeometry args={[0.026, 0.044, 24]} />
          <meshBasicMaterial
            color={P.sliceLine}
            transparent
            opacity={0.9}
            side={THREE.DoubleSide}
            depthTest={false}
          />
        </mesh>
        <mesh renderOrder={13}>
          <circleGeometry args={[0.026, 24]} />
          <meshBasicMaterial
            color={P.sliceLine}
            transparent
            opacity={0.22}
            side={THREE.DoubleSide}
            depthTest={false}
          />
        </mesh>
      </group>

      {/* 法向短指针 */}
      <Line
        points={[ringPos, tipPos]}
        color={P.sliceLine}
        lineWidth={1.8}
        depthTest={false}
        renderOrder={14}
      />

      {/* 浮动「部件 · 朝向」标牌 */}
      <LabelSprite
        position={labelPos}
        text={`${hover.partLabel} · ${hover.faceLabel}`}
        tone="measure"
        targetPx={20}
      />

      {/* 已选 P1 时绘制到当前鼠标点的实时预览虚线 */}
      {anchorP1 && (
        <Line
          points={[toThreeVec3(anchorP1.point), base]}
          color={P.sliceLine}
          lineWidth={1.8}
          dashed
          dashSize={0.05}
          gapSize={0.04}
          transparent
          opacity={0.75}
          depthTest={false}
          renderOrder={12}
        />
      )}
    </group>
  );
};

const PickAnchorMarker = ({ pick, label }: { pick: MeasurePick; label: string }) => {
  const quat = useMemo(() => normalToQuaternion(pick.normalThree), [pick.normalThree]);
  const pos = toThreeVec3(pick.point);
  const ringPos = offsetAlongNormal(pos, pick.normalThree, 0.004);
  const labelPos = offsetAlongNormal(pos, pick.normalThree, 0.085);

  return (
    <group>
      <group position={ringPos} quaternion={quat}>
        <mesh renderOrder={14}>
          <ringGeometry args={[0.02, 0.032, 20]} />
          <meshBasicMaterial
            color={P.sliceLine}
            transparent
            opacity={0.85}
            side={THREE.DoubleSide}
            depthTest={false}
          />
        </mesh>
      </group>
      <mesh position={pos} renderOrder={15}>
        <sphereGeometry args={[0.02, 12, 12]} />
        <meshBasicMaterial color={P.sliceLine} depthTest={false} />
      </mesh>
      <LabelSprite position={labelPos} text={label} tone="measure" targetPx={20} />
    </group>
  );
};

/** 3D 两点手动测距：悬停平面识别 + P1/P2 贴面环 + 直连线 L + 正交 ΔX / ΔY / ΔZ 分解虚线 */
export const ManualMeasure3D = ({
  points,
  hover = null,
}: {
  points: MeasurePick[];
  hover?: MeasurePick | null;
}) => {
  const p1 = points[0] ?? null;
  const p2 = points[1] ?? null;

  if (!p1) {
    return hover ? <MeasureHoverMarker3D hover={hover} anchorP1={null} /> : null;
  }

  if (!p2) {
    return (
      <group>
        <PickAnchorMarker pick={p1} label="P1" />
        {hover && <MeasureHoverMarker3D hover={hover} anchorP1={p1} />}
      </group>
    );
  }

  const a3 = toThreeVec3(p1.point);
  const b3 = toThreeVec3(p2.point);
  const dx = p2.point[0] - p1.point[0];
  const dy = p2.point[1] - p1.point[1];
  const dz = p2.point[2] - p1.point[2];
  const dist = Math.hypot(dx, dy, dz);

  const c1: Vec3Tuple = [p2.point[0], p1.point[1], p1.point[2]];
  const c2: Vec3Tuple = [p2.point[0], p2.point[1], p1.point[2]];
  const c13 = toThreeVec3(c1);
  const c23 = toThreeVec3(c2);

  return (
    <group>
      <PickAnchorMarker pick={p1} label="P1" />
      <PickAnchorMarker pick={p2} label="P2" />

      {/* 直连距离 L */}
      <Line
        points={[a3, b3]}
        color={P.sliceLine}
        lineWidth={2.4}
        depthTest={false}
        renderOrder={12}
      />
      <LabelSprite
        position={toThreeVec3([
          (p1.point[0] + p2.point[0]) / 2,
          (p1.point[1] + p2.point[1]) / 2,
          (p1.point[2] + p2.point[2]) / 2 + 70,
        ])}
        text={`L ${Math.round(dist)} mm`}
        tone="measure"
        emphasized
      />

      {/* 正交分量 ΔX / ΔY / ΔZ */}
      {Math.abs(dx) >= 15 && (
        <>
          <Line
            points={[a3, c13]}
            color={P.axisX}
            lineWidth={1.6}
            dashed
            dashSize={0.05}
            gapSize={0.04}
            depthTest={false}
            renderOrder={11}
          />
          <LabelSprite
            position={toThreeVec3([
              (p1.point[0] + c1[0]) / 2,
              (p1.point[1] + c1[1]) / 2,
              (p1.point[2] + c1[2]) / 2,
            ])}
            text={`ΔX ${Math.round(dx)} mm`}
            tone="axisX"
          />
        </>
      )}
      {Math.abs(dy) >= 15 && (
        <>
          <Line
            points={[c13, c23]}
            color={P.axisY}
            lineWidth={1.6}
            dashed
            dashSize={0.05}
            gapSize={0.04}
            depthTest={false}
            renderOrder={11}
          />
          <LabelSprite
            position={toThreeVec3([
              (c1[0] + c2[0]) / 2,
              (c1[1] + c2[1]) / 2,
              (c1[2] + c2[2]) / 2,
            ])}
            text={`ΔY ${Math.round(dy)} mm`}
            tone="axisY"
          />
        </>
      )}
      {Math.abs(dz) >= 15 && (
        <>
          <Line
            points={[c23, b3]}
            color={P.axisZ}
            lineWidth={1.6}
            dashed
            dashSize={0.05}
            gapSize={0.04}
            depthTest={false}
            renderOrder={11}
          />
          <LabelSprite
            position={toThreeVec3([
              (c2[0] + p2.point[0]) / 2,
              (c2[1] + p2.point[1]) / 2,
              (c2[2] + p2.point[2]) / 2,
            ])}
            text={`ΔZ ${Math.round(dz)} mm`}
            tone="axisZ"
          />
        </>
      )}
    </group>
  );
};

interface MeasureHudCardProps {
  measureMode: boolean;
  points: MeasurePick[];
  hover: MeasurePick | null;
  onClear: () => void;
  onExit: () => void;
}

/** 测距 HUD 卡片：实时指向面 + P1/P2 平面归属 + 异面提醒 + L / ΔX / ΔY / ΔZ 预览与结果 */
export const MeasureHudCard = ({
  measureMode,
  points,
  hover,
  onClear,
  onExit,
}: MeasureHudCardProps) => {
  const p1 = points[0] ?? null;
  const p2 = points[1] ?? null;
  const isPreview = !p2 && Boolean(p1 && hover);
  const targetB = p2 ?? (isPreview ? hover : null);

  const summary = useMemo(() => {
    if (!p1 || !targetB) return null;
    const dx = targetB.point[0] - p1.point[0];
    const dy = targetB.point[1] - p1.point[1];
    const dz = targetB.point[2] - p1.point[2];
    const dist = Math.hypot(dx, dy, dz);
    const distXY = Math.hypot(dx, dy);
    const slopePct = distXY > 1 ? ((dz / distXY) * 100).toFixed(1) : '∞';
    const slopeDeg = ((Math.atan2(dz, distXY) * 180) / Math.PI).toFixed(1);
    return { dx, dy, dz, dist, distXY, slopePct, slopeDeg };
  }, [p1, targetB]);

  if (!measureMode && points.length === 0) return null;

  const sameFace = Boolean(p1 && p2 && p1.faceLabel === p2.faceLabel);

  return (
    <div
      className="pointer-events-auto px-2.5 py-1.5 rounded-md border border-default font-mono tabular-nums text-1 leading-snug space-y-1"
      style={{ background: 'var(--surface-elevated)', fontSize: 'var(--fs-caption)' }}
    >
      {/* 实时光标指向面提醒 */}
      {measureMode && (
        <div className="text-2">
          {hover ? (
            <>
              当前指向：
              <span className="font-semibold" style={{ color: P.sliceLine }}>
                {hover.partLabel} · {hover.faceLabel}
              </span>
              {` (${Math.round(hover.point[0])}, ${Math.round(hover.point[1])}, ${Math.round(hover.point[2])})`}
            </>
          ) : (
            `3D 测距：移动鼠标到模型表面选第 ${points.length < 2 ? points.length + 1 : 1} 点`
          )}
        </div>
      )}

      {/* 已打点所在平面记录 */}
      {p1 && (
        <div className="space-y-0.5 text-2">
          <div>
            <span className="font-semibold text-1">P1</span>：{p1.partLabel} · {p1.faceLabel}
          </div>
          {p2 && (
            <div>
              <span className="font-semibold text-1">P2</span>：{p2.partLabel} · {p2.faceLabel}
            </div>
          )}
          {p2 && (
            <div
              className="font-sans font-medium"
              style={{ color: sameFace ? P.contactOk : P.warning }}
            >
              {sameFace
                ? `同向平面（${p1.faceLabel}）`
                : `注意：两点位于不同朝向平面（${p1.faceLabel} → ${p2.faceLabel}）`}
            </div>
          )}
        </div>
      )}

      {/* 距离与正交分解（实测结果或实时预览） */}
      {summary && (
        <div className="space-y-0.5 pt-0.5 border-t border-default">
          <div className="font-semibold" style={{ color: P.sliceLine }}>
            {isPreview ? '预览 ' : ''}L {Math.round(summary.dist)} mm · 水平{' '}
            {Math.round(summary.distXY)} mm · 坡度 {summary.slopePct}% ({summary.slopeDeg}°)
          </div>
          <div className="flex items-center gap-2">
            <span style={{ color: P.axisX }}>ΔX {fmtSigned(summary.dx)}</span>
            <span style={{ color: P.axisY }}>ΔY {fmtSigned(summary.dy)}</span>
            <span style={{ color: P.axisZ }}>ΔZ {fmtSigned(summary.dz)}</span>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 pt-0.5">
        {points.length > 0 && (
          <Button size="small" onClick={onClear}>
            清除
          </Button>
        )}
        <Button size="small" onClick={onExit}>
          退出
        </Button>
      </div>
    </div>
  );
};
