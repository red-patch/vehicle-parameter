// 基于公共 geometry3d SAT 核的门扇全程中途碰撞检测（含邻接豁免与 270° 物理止位区分）
// 纯 TS，零 Three.js / React 依赖

import { buildBoxPolyhedron } from '../geometry3d/math3d';
import { testConvexSat } from '../geometry3d/sat';
import type { ConvexPolyhedronBase } from '../geometry3d/types';
import { evaluateOpeningMetrics } from './doorKinematics';
import { expandInternalSolids } from './measurements';
import type {
  CargoScheme,
  DoorCollisionEvent,
  DoorCollisionScanResult,
  DoorOpening,
  ResolvedBoxGeometry,
} from './types';

export interface CollisionScanOptions {
  /** 角度采样步长（°），默认 5° */
  angleStepDeg?: number;
  /** 平移采样步长（mm），默认 50mm */
  travelStepMm?: number;
  /** 只检查特定门 ID；未传则检查全部门 */
  doorIds?: string[];
  /** 是否检查 270° 贴靠箱体外侧壁 */
  detectBoxStop?: boolean;
}

/**
 * 判断两个几何体是否属于「邻接豁免」对（避免 0° 关门态与自身门框/门槛/对开中缝误报自碰）。
 */
function isAdjacentExempt(
  door: DoorOpening,
  leafId: string,
  otherKind: 'door' | 'member' | 'obstacle' | 'ground' | 'box_stop',
  otherDoorId: string | undefined,
  ratio: number,
): boolean {
  // 自身门洞内的不同门扇在 0°~2° 关闭起始段互为中缝邻接，豁免
  if (otherKind === 'door' && otherDoorId === door.id && ratio <= 0.02) {
    return true;
  }
  // 同门洞下自身内置卷筒箱不算外部碰撞
  if (otherKind === 'member' && otherDoorId === `roller-drum-${door.id}`) {
    return true;
  }
  void leafId;
  return false;
}

/** 构造外部障碍与内部构件的碰撞代理 */
function buildStaticObstacles(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
): Array<{
  id: string;
  label: string;
  kind: 'member' | 'obstacle' | 'ground';
  poly: ConvexPolyhedronBase;
}> {
  const list: Array<{
    id: string;
    label: string;
    kind: 'member' | 'obstacle' | 'ground';
    poly: ConvexPolyhedronBase;
  }> = [];

  for (const s of expandInternalSolids(scheme, boxGeo)) {
    list.push({
      id: s.memberId,
      label: s.label,
      kind: 'member',
      poly: buildBoxPolyhedron(s.memberId, s.label, s.aabb),
    });
  }

  for (const env of scheme.envObjects) {
    if (!env.isObstacle) continue;
    const halfL = env.lengthMm / 2;
    const halfW = env.widthMm / 2;
    list.push({
      id: env.id,
      label: env.label,
      kind: 'obstacle',
      poly: buildBoxPolyhedron(env.id, env.label, {
        minX: env.xMm - halfL,
        maxX: env.xMm + halfL,
        minY: env.yMm - halfW,
        maxY: env.yMm + halfW,
        minZ: env.zMm,
        maxZ: env.zMm + env.heightMm,
      }),
    });
  }

  // 地面碰撞代理（Z <= -floorHeightMm）
  const gz = -boxGeo.floorHeightMm;
  list.push({
    id: 'ground-plane',
    label: '地面',
    kind: 'ground',
    poly: buildBoxPolyhedron('ground-plane', '地面', {
      minX: -10000,
      maxX: boxGeo.inner.length + 10000,
      minY: -10000,
      maxY: boxGeo.inner.width + 10000,
      minZ: gz - 500,
      maxZ: gz,
    }),
  });

  return list;
}

/**
 * 扫描单扇 / 整组 / 全部门从 0 到目标开度（100% 或当前 openRatio）的中途碰撞与物理止位。
 */
export function scanDoorCollisions(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
  options?: CollisionScanOptions,
): DoorCollisionScanResult {
  const angleStepDeg = Math.max(1, options?.angleStepDeg ?? 5);
  const travelStepMm = Math.max(10, options?.travelStepMm ?? 50);
  const targetDoorIds = options?.doorIds ? new Set(options.doorIds) : null;
  const detectBoxStop = options?.detectBoxStop !== false;

  const staticObstacles = buildStaticObstacles(scheme, boxGeo);
  const boxOuterPoly = buildBoxPolyhedron('box-outer-stop', '箱体外侧壁（物理止位）', {
    minX: boxGeo.outerAabb.minX,
    maxX: boxGeo.outerAabb.maxX,
    minY: boxGeo.outerAabb.minY,
    maxY: boxGeo.outerAabb.maxY,
    minZ: boxGeo.outerAabb.minZ,
    maxZ: boxGeo.outerAabb.maxZ,
  });

  // 预计算其他门在当前设置开度下的静态代理
  const currentOpenings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo));

  const events: DoorCollisionEvent[] = [];
  const maxSafeAngleByLeaf: Record<string, number> = {};
  const maxSafeTravelByLeaf: Record<string, number> = {};
  const maxSafeRatioByLeaf: Record<string, number> = {};
  let stepCount = 0;

  for (const door of scheme.doors) {
    if (targetDoorIds && !targetDoorIds.has(door.id)) continue;

    for (const leaf of door.leaves) {
      const targetAngle = leaf.maxOpenAngleDeg;
      const targetTravel = leaf.maxTravelMm > 0 ? leaf.maxTravelMm : Math.max(door.structWidthMm, door.structHeightMm);
      const isTranslational = door.doorType === 'sliding' || door.doorType === 'roller';
      const steps = isTranslational
        ? Math.max(4, Math.ceil(targetTravel / travelStepMm))
        : Math.max(4, Math.ceil(targetAngle / angleStepDeg));

      let safeRatio = 1;
      let hitFound = false;

      for (let i = 1; i <= steps; i++) {
        stepCount++;
        const ratio = i / steps;
        const override = { [leaf.id]: ratio };
        const metrics = evaluateOpeningMetrics(door, boxGeo, override);
        const pose = metrics.leafPoses.find((p) => p.leafId === leaf.id);
        if (!pose) continue;

        const leafPolys = pose.polyhedra.filter((p) => p.partKind !== 'roller_drum');

        // 1. 检测静态障碍、内部构件、地面
        for (const lp of leafPolys) {
          for (const obs of staticObstacles) {
            if (isAdjacentExempt(door, leaf.id, obs.kind, obs.id, ratio)) continue;
            const sat = testConvexSat(lp, obs.poly);
            if (sat.intersects && sat.penetrationMm > 1.5) {
              // 忽略 0°~2° 关门时紧贴地面的小偏差仅针对非地面或真穿透
              events.push({
                doorId: door.id,
                leafId: leaf.id,
                leafLabel: `${door.code} ${leaf.label}`,
                hitObjectId: obs.id,
                hitObjectLabel: obs.label,
                hitKind: obs.kind,
                isPhysicalStop: false,
                angleDeg: pose.currentAngleDeg,
                travelMm: pose.currentTravelMm,
                ratio,
                contactPoint: sat.contactPoint,
                penetrationMm: sat.penetrationMm,
              });
              safeRatio = Math.max(0, (i - 1) / steps);
              hitFound = true;
              break;
            }
          }
          if (hitFound) break;

          // 2. 检测与其他门扇相撞
          for (const otherOpening of currentOpenings) {
            for (const otherPose of otherOpening.leafPoses) {
              if (otherPose.leafId === leaf.id) continue;
              if (isAdjacentExempt(door, leaf.id, 'door', otherOpening.doorId, ratio)) continue;
              for (const op of otherPose.polyhedra) {
                if (op.partKind === 'roller_drum') continue;
                const sat = testConvexSat(lp, op);
                if (sat.intersects && sat.penetrationMm > 1.5) {
                  events.push({
                    doorId: door.id,
                    leafId: leaf.id,
                    leafLabel: `${door.code} ${leaf.label}`,
                    hitObjectId: otherPose.leafId,
                    hitObjectLabel: `${otherOpening.code} ${otherPose.label}`,
                    hitKind: 'door',
                    isPhysicalStop: false,
                    angleDeg: pose.currentAngleDeg,
                    travelMm: pose.currentTravelMm,
                    ratio,
                    contactPoint: sat.contactPoint,
                    penetrationMm: sat.penetrationMm,
                  });
                  safeRatio = Math.max(0, (i - 1) / steps);
                  hitFound = true;
                  break;
                }
              }
              if (hitFound) break;
            }
            if (hitFound) break;
          }
          if (hitFound) break;

          // 3. 270° 门扇贴靠箱体外侧壁视作物理止位（与外部障碍干涉分开）
          if (
            detectBoxStop &&
            (door.doorType === 'swing_single' || door.doorType === 'swing_double') &&
            pose.currentAngleDeg >= 200
          ) {
            const satStop = testConvexSat(lp, boxOuterPoly);
            if (satStop.intersects && satStop.penetrationMm > 1.0) {
              events.push({
                doorId: door.id,
                leafId: leaf.id,
                leafLabel: `${door.code} ${leaf.label}`,
                hitObjectId: boxOuterPoly.id,
                hitObjectLabel: boxOuterPoly.label,
                hitKind: 'box_stop',
                isPhysicalStop: true,
                angleDeg: pose.currentAngleDeg,
                travelMm: pose.currentTravelMm,
                ratio,
                contactPoint: satStop.contactPoint,
                penetrationMm: satStop.penetrationMm,
              });
              safeRatio = Math.max(0, (i - 1) / steps);
              hitFound = true;
              break;
            }
          }
        }
        if (hitFound) break;
      }

      maxSafeRatioByLeaf[leaf.id] = safeRatio;
      maxSafeAngleByLeaf[leaf.id] = isTranslational ? 0 : Math.round(safeRatio * targetAngle * 10) / 10;
      maxSafeTravelByLeaf[leaf.id] = isTranslational ? Math.round(safeRatio * targetTravel) : 0;
    }
  }

  return {
    events,
    maxSafeAngleByLeaf,
    maxSafeTravelByLeaf,
    maxSafeRatioByLeaf,
    stepCount,
    angleStepDeg,
    travelStepMm,
    hasObstacleCollision: events.some((e) => !e.isPhysicalStop),
  };
}
