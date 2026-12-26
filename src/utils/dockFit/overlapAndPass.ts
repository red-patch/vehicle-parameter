import { shoulderGap, tipBounds } from './notch';
import { plainDockMode, tailgateOnTopMode } from './ramp';
import { computeOpenDoorClearWidthMm, isSwingDoor } from './rearDoor';
// 搭接投影裁剪（Sutherland-Hodgman 2D 多边形裁剪）与通行设备 V1 解析近似计算（零 Three.js 依赖）

import { radToDeg, transformPoint, worldToLocalPoint } from './math3d';
import {
  DOCK_TOLERANCES,
  type DockFitScenario,
  type DockPoseSnapshot,
  type OverlapMetrics,
  type PassabilityMetrics,
  type Transform3D,
  type Vec3Tuple,
} from './types';

type Point2D = [number, number];

/** 沿半平面（由边 a->b 的左侧）裁剪凸多边形 */
function clipPolygonHalfPlane(poly: Point2D[], a: Point2D, b: Point2D): Point2D[] {
  if (poly.length === 0) return [];
  const out: Point2D[] = [];
  const cross = (p: Point2D) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const curIn = cross(cur) >= -1e-6;
    const prevIn = cross(prev) >= -1e-6;

    if (curIn) {
      if (!prevIn) {
        const inter = intersectSegLine(prev, cur, a, b);
        if (inter) out.push(inter);
      }
      out.push(cur);
    } else if (prevIn) {
      const inter = intersectSegLine(prev, cur, a, b);
      if (inter) out.push(inter);
    }
  }
  return out;
}

function intersectSegLine(p1: Point2D, p2: Point2D, a: Point2D, b: Point2D): Point2D | null {
  const dx1 = p2[0] - p1[0];
  const dy1 = p2[1] - p1[1];
  const dx2 = b[0] - a[0];
  const dy2 = b[1] - a[1];
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((a[0] - p1[0]) * dy2 - (a[1] - p1[1]) * dx2) / denom;
  return [p1[0] + t * dx1, p1[1] + t * dy1];
}

/** 逆时针矩形与任意凸多边形裁剪 */
export function clipConvex2D(subject: Point2D[], clipRectCCW: Point2D[]): Point2D[] {
  let result = subject;
  for (let i = 0; i < clipRectCCW.length; i++) {
    const a = clipRectCCW[i];
    const b = clipRectCCW[(i + 1) % clipRectCCW.length];
    result = clipPolygonHalfPlane(result, a, b);
    if (result.length === 0) break;
  }
  return result;
}

function getPolygonBounds(poly: Point2D[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

/** 在指定局部坐标平面计算两板搭接投影、竖向间距、穿透、台阶及加强筋首触判断 */
export function computeOverlapMetrics(scenario: DockFitScenario, pose: DockPoseSnapshot): OverlapMetrics {
  const direct = scenario.scenarioType === 'C_slot';
  const isPlain = plainDockMode(scenario);
  const isSceneA = !tailgateOnTopMode(scenario);

  const deckL = scenario.deck.lengthMm ?? 2000;
  const deckW = scenario.deck.widthMm ?? 1900;
  const lipL = scenario.lip.lengthMm ?? 400;
  const lipW = scenario.lip.widthMm ?? deckW;
  const lipT = scenario.lip.thicknessMm ?? 22;
  const tgL = scenario.tailgate.lengthMm ?? 1500;
  // 以全长连续可用的板尖内接带计算保守搭接，不将已去除的角计入通行。
  const { lo, hi } = tipBounds(scenario.tailgate);
  const tgT = scenario.tailgate.thicknessMm ?? 42;

  let upperPartId: string;
  let lowerPartId: string;
  let upperPartLabel: string;
  let lowerPartLabel: string;
  let lowerTf: Transform3D;
  let upperTf: Transform3D;
  let lowerRectLocal: Point2D[];
  let upperTopCornersLocal: Vec3Tuple[];
  let upperBottomSamplesLocal: Array<{ pt: Vec3Tuple; label: string; isRib: boolean }>;

  if (isSceneA) {
    // 场景 A：板舌（上）搭在尾板（下）上表面
    upperPartId = 'lip';
    lowerPartId = 'tailgate';
    upperPartLabel = '主板板舌';
    lowerPartLabel = '液压尾板';
    lowerTf = pose.tailgateTransform;
    upperTf = pose.lipTransform;
    lowerRectLocal = [
      [-tgL, lo],
      [0, lo],
      [0, hi],
      [-tgL, hi],
    ];
    if (direct) {
      lowerPartId = 'vehicle_floor';
      lowerPartLabel = '车厢地板';
      lowerTf = pose.vehicleTransform;
      const w = (scenario.vehicle.rearDoorClearWidthMm ?? 1700) / 2,
        l = scenario.vehicle.cargoLengthMm;
      lowerRectLocal = [
        [0, -w],
        [l, -w],
        [l, w],
        [0, w],
      ];
    }
    upperTopCornersLocal = [
      [0, -lipW / 2, 0],
      [lipL, -lipW / 2, 0],
      [lipL, lipW / 2, 0],
      [0, lipW / 2, 0],
    ];
    upperBottomSamplesLocal = [
      { pt: [lipL, -lipW / 2, -lipT], label: '板舌右前缘', isRib: false },
      { pt: [lipL, 0, -lipT], label: '板舌前缘中点', isRib: false },
      { pt: [lipL, lipW / 2, -lipT], label: '板舌左前缘', isRib: false },
      { pt: [0, -lipW / 2, -lipT], label: '板舌右根缘', isRib: false },
      { pt: [0, lipW / 2, -lipT], label: '板舌左根缘', isRib: false },
    ];
  } else {
    // 场景 B / D：尾板（上，含加强筋）搭在主板或固定水泥月台（下）上表面
    upperPartId = 'tailgate';
    upperPartLabel = '液压尾板';
    upperTf = pose.tailgateTransform;
    if (isPlain) {
      const dockH = scenario.bay.dockHeightMm ?? 1020;
      const pitDepth = Math.max(800, scenario.bay.underClearanceDepthMm ?? 2400);
      const bayOpenW = scenario.bay.openingWidthMm ?? 2600;
      const deckHalfW = shoulderGap(scenario) / 2;
      const wallHalfW = Math.max(
        bayOpenW / 2 + 600,
        1800,
        deckHalfW + Math.abs(scenario.deck.lateralOffsetMm) + 600,
      );
      lowerPartId = 'dock_plain_slab';
      lowerPartLabel = '固定水泥月台';
      lowerTf = {
        origin: [0, 0, dockH],
        ux: [1, 0, 0],
        uy: [0, 1, 0],
        uz: [0, 0, 1],
      };
      lowerRectLocal = [
        [-pitDepth - 800, -wallHalfW],
        [0, -wallHalfW],
        [0, wallHalfW],
        [-pitDepth - 800, wallHalfW],
      ];
    } else {
      lowerPartId = 'deck';
      lowerPartLabel = '月台主板';
      lowerTf = pose.deckTransform;
      lowerRectLocal = [
        [0, -deckW / 2],
        [deckL, -deckW / 2],
        [deckL, deckW / 2],
        [0, deckW / 2],
      ];
    }
    upperTopCornersLocal = [
      [-tgL, lo, 0],
      [0, lo, 0],
      [0, hi, 0],
      [-tgL, hi, 0],
    ];
    const bevelTipT = Math.max(4, Math.min(scenario.tailgate.bevelTipThicknessMm, tgT));
    const bevelStart = Math.max(0, Math.min(scenario.tailgate.bevelLengthMm, tgL * 0.4));
    upperBottomSamplesLocal = [
      { pt: [-tgL, lo, -bevelTipT], label: '尾板尖端右侧', isRib: false },
      { pt: [-tgL, (lo + hi) / 2, -bevelTipT], label: '尾板尖端中点', isRib: false },
      { pt: [-tgL, hi, -bevelTipT], label: '尾板尖端左侧', isRib: false },
      { pt: [-tgL + bevelStart, lo, -tgT], label: '尾板底面右侧', isRib: false },
      { pt: [-tgL + bevelStart, hi, -tgT], label: '尾板底面左侧', isRib: false },
      { pt: [0, 0, -tgT], label: '尾板根部底面', isRib: false },
    ];
    // 将底部加强筋最低点纳入触地采样
    for (const rib of scenario.tailgate.ribs) {
      if (rib.heightMm <= 0) continue;
      const xTipEnd = -Math.min(tgL, Math.max(rib.xStartFromRootMm, rib.xEndFromRootMm));
      const xRootEnd = -Math.max(0, Math.min(rib.xStartFromRootMm, rib.xEndFromRootMm));
      upperBottomSamplesLocal.push({
        pt: [xTipEnd, rib.yCenterMm, -tgT - rib.heightMm],
        label: `加强筋(${Math.round(rib.yCenterMm)})前端`,
        isRib: true,
      });
      upperBottomSamplesLocal.push({
        pt: [xRootEnd, rib.yCenterMm, -tgT - rib.heightMm],
        label: `加强筋(${Math.round(rib.yCenterMm)})后端`,
        isRib: true,
      });
    }
  }

  // 上板顶面四角投影到下板局部平面 (x, y)
  const upperProj2D: Point2D[] = upperTopCornersLocal.map((lp) => {
    const wp = transformPoint(upperTf, lp);
    const lInLower = worldToLocalPoint(lowerTf, wp);
    return [lInLower[0], lInLower[1]];
  });

  // 确保主体多边形是逆时针
  const clipped = clipConvex2D(upperProj2D, lowerRectLocal);
  const isProjectedOverlapping = clipped.length >= 3;

  let longitudinalOverlapMm = 0;
  let effectiveWidthMm = 0;
  let narrowestPassWidthMm = 0;

  if (isProjectedOverlapping) {
    const b = getPolygonBounds(clipped);
    longitudinalOverlapMm = Math.max(0, b.maxX - b.minX);
    effectiveWidthMm = Math.max(0, b.maxY - b.minY);
    // 偏航收缩最窄通行有效宽度
    const yawRad = Math.abs((pose.vehicleYawDeg * Math.PI) / 180);
    const doorClear = scenario.vehicle.rearDoorClearWidthMm ?? effectiveWidthMm;
    const openDoorClear =
      isSwingDoor(scenario) && pose.doorOpenAngleDeg > 5 && pose.doorOpenAngleDeg < 150
        ? computeOpenDoorClearWidthMm(scenario, pose.doorOpenAngleDeg)
        : Infinity;
    narrowestPassWidthMm = Math.max(
      0,
      Math.min(
        effectiveWidthMm,
        direct ? Infinity : (hi - lo) * Math.cos(yawRad),
        doorClear * Math.cos(yawRad),
        openDoorClear * Math.cos(yawRad),
      ),
    );
  }

  // 在下板平面内投影的底面采样点，求最小竖向间隙与最大穿透量
  if (direct) {
    // 板舌下表面在地板后缘处也可能先接触，采样裁剪后各顶点。
    const bottom = upperTopCornersLocal.map(([x, y]) =>
      worldToLocalPoint(lowerTf, transformPoint(upperTf, [x, y, -lipT])),
    );
    const surface = clipConvex2D(
      bottom.map(([x, y]): Point2D => [x, y]),
      lowerRectLocal,
    );
    for (const [x, y] of surface) {
      const a = worldToLocalPoint(upperTf, transformPoint(lowerTf, [x, y, 0]));
      const b = worldToLocalPoint(upperTf, transformPoint(lowerTf, [x, y, 1]));
      if (Math.abs(b[2] - a[2]) < 1e-6) continue;
      const z = (-lipT - a[2]) / (b[2] - a[2]);
      upperBottomSamplesLocal.push({
        pt: worldToLocalPoint(upperTf, transformPoint(lowerTf, [x, y, z])),
        label: '地板接触边',
        isRib: false,
      });
    }
  }
  const lowerBounds = getPolygonBounds(lowerRectLocal);
  let minZ = Infinity;
  let clearanceSample: OverlapMetrics['clearanceSample'];
  let firstContactLabel: string | undefined;
  let ribFirstContact = false;
  let anyInside = false;

  for (const s of upperBottomSamplesLocal) {
    const wp = transformPoint(upperTf, s.pt);
    const localPt = worldToLocalPoint(lowerTf, wp);
    const inside =
      localPt[0] >= lowerBounds.minX - 10 &&
      localPt[0] <= lowerBounds.maxX + 10 &&
      localPt[1] >= lowerBounds.minY - 10 &&
      localPt[1] <= lowerBounds.maxY + 10;
    if (!inside) continue;
    anyInside = true;
    if (localPt[2] < minZ) {
      minZ = localPt[2];
      clearanceSample = { upper: wp, lower: transformPoint(lowerTf, [localPt[0], localPt[1], 0]) };
      firstContactLabel = s.label;
      ribFirstContact = s.isRib;
    }
  }

  // 如果投影重合但没有任何顶点落在下板内（例如宽板跨窄板），回退检查中心线交点高度
  if (!anyInside && isProjectedOverlapping) {
    const midSample = upperBottomSamplesLocal[Math.floor(upperBottomSamplesLocal.length / 2)];
    if (midSample) {
      const wp = transformPoint(upperTf, midSample.pt);
      const localPt = worldToLocalPoint(lowerTf, wp);
      minZ = localPt[2];
      clearanceSample = { upper: wp, lower: transformPoint(lowerTf, [localPt[0], localPt[1], 0]) };
      firstContactLabel = midSample.label;
      ribFirstContact = midSample.isRib;
      anyInside = true;
    }
  }

  const verticalGapMm = anyInside ? Math.max(0, minZ) : 999;
  const penetrationMm = anyInside ? Math.max(0, -minZ) : 0;

  // 接缝台阶：上层板端上表面相对下层板上表面的高差（即使两板同坡也可形成台阶）
  const stepEndSampleLocal: Vec3Tuple = isSceneA ? [lipL, 0, 0] : [-tgL, 0, 0];
  const stepEndWorld = transformPoint(upperTf, stepEndSampleLocal);
  const stepEndInLower = worldToLocalPoint(lowerTf, stepEndWorld);
  const stepHeightMm = anyInside
    ? Math.abs(stepEndInLower[2])
    : Math.abs(stepEndWorld[2] - lowerTf.origin[2]);

  // 接缝水平缝隙：无搭接时为正间距，有搭接时为 0
  let seamGapMm = 0;
  if (!isProjectedOverlapping) {
    if (isSceneA) {
      seamGapMm = Math.max(0, (direct ? pose.vehicleRearCenter[0] : pose.tailgateTip[0]) - pose.lipTip[0]);
    } else {
      seamGapMm = Math.max(0, pose.tailgateTip[0] - pose.deckFront[0]);
    }
  }

  const edgeOnlyContact =
    isProjectedOverlapping &&
    longitudinalOverlapMm > 0 &&
    longitudinalOverlapMm < Math.max(DOCK_TOLERANCES.edgeContactMm, scenario.equipment.minOverlapMm * 0.4);

  const isSupportedContact =
    isProjectedOverlapping &&
    verticalGapMm <= DOCK_TOLERANCES.contactGapMm &&
    penetrationMm <= DOCK_TOLERANCES.contactPenetrationMm;

  let supportStatusNote = '有效搭接支撑';
  if (!isProjectedOverlapping) {
    supportStatusNote = `未形成有效投影搭接（水平空隙 ${Math.round(seamGapMm)} mm）`;
  } else if (verticalGapMm > DOCK_TOLERANCES.contactGapMm) {
    supportStatusNote = `投影重叠但竖向悬空 ${verticalGapMm.toFixed(1)} mm（> ${DOCK_TOLERANCES.contactGapMm} mm），不可判为已支撑`;
  } else if (penetrationMm > DOCK_TOLERANCES.contactPenetrationMm) {
    supportStatusNote = `接触穿透 ${penetrationMm.toFixed(1)} mm（> ${DOCK_TOLERANCES.contactPenetrationMm} mm），存在穿模`;
  } else if (ribFirstContact) {
    supportStatusNote = `底部加强筋先接触（${firstContactLabel ?? '加强筋'}），非板面均匀承重`;
  } else if (edgeOnlyContact) {
    supportStatusNote = `仅边缘搭接（纵向仅 ${Math.round(longitudinalOverlapMm)} mm）`;
  }

  return {
    upperPartId,
    lowerPartId,
    upperPartLabel,
    lowerPartLabel,
    longitudinalOverlapMm: Number(longitudinalOverlapMm.toFixed(1)),
    effectiveWidthMm: Number(effectiveWidthMm.toFixed(1)),
    narrowestPassWidthMm: Number(narrowestPassWidthMm.toFixed(1)),
    verticalGapMm: Number((verticalGapMm === 999 ? 999 : verticalGapMm).toFixed(1)),
    penetrationMm: Number(penetrationMm.toFixed(1)),
    stepHeightMm: Number(stepHeightMm.toFixed(1)),
    seamGapMm: Number(seamGapMm.toFixed(1)),
    ribFirstContact,
    clearanceSample,
    firstContactLabel,
    edgeOnlyContact,
    isProjectedOverlapping,
    isSupportedContact,
    overlapPolygon2D: clipped,
    supportStatusNote,
  };
}

/** 逐段坡度、相邻坡角差 Δθ、接缝台阶及通行设备 V1 解析近似计算 */
export function computePassabilityMetrics(
  scenario: DockFitScenario,
  pose: DockPoseSnapshot,
  overlap: OverlapMetrics,
): PassabilityMetrics {
  const deckL = scenario.deck.lengthMm ?? 2000;
  const lipL = scenario.lip.lengthMm ?? 400;
  const tgL = scenario.tailgate.lengthMm ?? 1500;
  const degToPct = (deg: number) => Math.abs(Math.tan((deg * Math.PI) / 180) * 100);

  const segments: PassabilityMetrics['segments'] = [];
  const joints: PassabilityMetrics['joints'] = [];

  if (plainDockMode(scenario)) {
    segments.push({
      id: 'tailgate',
      label: '液压尾板',
      slopeDeg: Number(pose.tailgatePitchDeg.toFixed(2)),
      slopePct: Number(degToPct(pose.tailgatePitchDeg).toFixed(1)),
      lengthMm: tgL,
    });
    const d1 = pose.tailgatePitchDeg;
    const d2 = pose.vehiclePitchDeg - pose.tailgatePitchDeg;
    const rootStep = Math.abs(pose.tailgateRoot[2] - pose.vehicleRearCenter[2]);
    joints.push(
      {
        id: 'dock_to_tailgate',
        label: '水泥月台→尾板',
        deltaDeg: Number(d1.toFixed(2)),
        isConvexCrest: d1 < -0.1,
        stepHeightMm: overlap.stepHeightMm,
        seamGapMm: overlap.seamGapMm,
      },
      {
        id: 'tailgate_to_floor',
        label: '尾板→货台',
        deltaDeg: Number(d2.toFixed(2)),
        isConvexCrest: d2 < -0.1,
        stepHeightMm: Number(rootStep.toFixed(1)),
        seamGapMm: Math.max(0, Math.round(Math.abs(pose.tailgateOffsetX))),
      },
    );
  } else if (!tailgateOnTopMode(scenario)) {
    segments.push(
      {
        id: 'deck',
        label: '月台主板',
        slopeDeg: Number(pose.deckPitchDeg.toFixed(2)),
        slopePct: Number(degToPct(pose.deckPitchDeg).toFixed(1)),
        lengthMm: deckL,
      },
      {
        id: 'lip',
        label: '主板板舌',
        slopeDeg: Number(pose.lipWorldPitchDeg.toFixed(2)),
        slopePct: Number(degToPct(pose.lipWorldPitchDeg).toFixed(1)),
        lengthMm: lipL,
      },
      {
        id: 'tailgate',
        label: '液压尾板',
        slopeDeg: Number(pose.tailgatePitchDeg.toFixed(2)),
        slopePct: Number(degToPct(pose.tailgatePitchDeg).toFixed(1)),
        lengthMm: tgL,
      },
    );

    const d1 = pose.lipWorldPitchDeg - pose.deckPitchDeg;
    const d2 = pose.tailgatePitchDeg - pose.lipWorldPitchDeg;
    const d3 = pose.vehiclePitchDeg - pose.tailgatePitchDeg; // 尾板→水平货台
    const rootStep = Math.abs(pose.tailgateRoot[2] - pose.vehicleRearCenter[2]);

    joints.push(
      {
        id: 'deck_to_lip',
        label: '主板→板舌',
        deltaDeg: Number(d1.toFixed(2)),
        isConvexCrest: d1 < -0.1,
        stepHeightMm: 0,
        seamGapMm: 0,
      },
      {
        id: 'lip_to_tailgate',
        label: '板舌→尾板',
        deltaDeg: Number(d2.toFixed(2)),
        isConvexCrest: d2 < -0.1,
        stepHeightMm: overlap.stepHeightMm,
        seamGapMm: overlap.seamGapMm,
      },
      {
        id: 'tailgate_to_floor',
        label: '尾板→货台',
        deltaDeg: Number(d3.toFixed(2)),
        isConvexCrest: d3 < -0.1,
        stepHeightMm: Number(rootStep.toFixed(1)),
        seamGapMm: Math.max(0, Math.round(Math.abs(pose.tailgateOffsetX))),
      },
    );
  } else {
    segments.push(
      {
        id: 'deck',
        label: '月台主板',
        slopeDeg: Number(pose.deckPitchDeg.toFixed(2)),
        slopePct: Number(degToPct(pose.deckPitchDeg).toFixed(1)),
        lengthMm: deckL,
      },
      {
        id: 'tailgate',
        label: '液压尾板',
        slopeDeg: Number(pose.tailgatePitchDeg.toFixed(2)),
        slopePct: Number(degToPct(pose.tailgatePitchDeg).toFixed(1)),
        lengthMm: tgL,
      },
    );

    const d1 = pose.tailgatePitchDeg - pose.deckPitchDeg;
    const d2 = pose.vehiclePitchDeg - pose.tailgatePitchDeg;
    const rootStep = Math.abs(pose.tailgateRoot[2] - pose.vehicleRearCenter[2]);

    joints.push(
      {
        id: 'deck_to_tailgate',
        label: '主板→尾板',
        deltaDeg: Number(d1.toFixed(2)),
        isConvexCrest: d1 < -0.1,
        stepHeightMm: overlap.stepHeightMm,
        seamGapMm: overlap.seamGapMm,
      },
      {
        id: 'tailgate_to_floor',
        label: '尾板→货台',
        deltaDeg: Number(d2.toFixed(2)),
        isConvexCrest: d2 < -0.1,
        stepHeightMm: Number(rootStep.toFixed(1)),
        seamGapMm: Math.max(0, Math.round(Math.abs(pose.tailgateOffsetX))),
      },
    );
  }

  if (scenario.scenarioType === 'C_slot') {
    const delta = pose.vehiclePitchDeg - pose.lipWorldPitchDeg;
    segments[2] = {
      id: 'floor',
      label: '车厢地板',
      slopeDeg: pose.vehiclePitchDeg,
      slopePct: degToPct(pose.vehiclePitchDeg),
      lengthMm: scenario.vehicle.cargoLengthMm,
    };
    joints.pop();
    joints[1] = {
      ...joints[1],
      id: 'lip_to_floor',
      label: '板舌→货台',
      deltaDeg: delta,
      isConvexCrest: delta < -0.1,
    };
  }
  const maxAbsSlopePct = Math.max(0, ...segments.map((s) => s.slopePct));
  const maxAbsDeltaDeg = Math.max(0, ...joints.map((j) => Math.abs(j.deltaDeg)));
  const maxConvexCrestDeg = Math.max(
    0,
    ...joints.filter((j) => j.isConvexCrest).map((j) => Math.abs(j.deltaDeg)),
  );
  const maxStepMm = Math.max(0, ...joints.map((j) => j.stepHeightMm));

  // V1 解析近似：凸折角托底上限 θ_max = 2 * arctan(2h / L)
  const h = Math.max(1, scenario.equipment.groundClearanceMm);
  const L = Math.max(100, scenario.equipment.wheelbaseMm);
  const allowableConvexCrestDeg = Number(radToDeg(2 * Math.atan((2 * h) / L)).toFixed(1));

  // 基于轮径的越障台阶建议限值（保守工程经验：不超过轮径的 18%，且与配置 maxStepMm 共同呈现）
  const allowableStepByWheelMm = Number((scenario.equipment.wheelDiameterMm * 0.18).toFixed(1));

  return {
    segments,
    joints,
    maxAbsSlopePct: Number(maxAbsSlopePct.toFixed(1)),
    maxConvexCrestDeg: Number(maxConvexCrestDeg.toFixed(1)),
    maxAbsDeltaDeg: Number(maxAbsDeltaDeg.toFixed(1)),
    maxStepMm: Number(maxStepMm.toFixed(1)),
    allowableConvexCrestDeg,
    allowableStepByWheelMm,
  };
}
