import { noTailgate, plainDockMode, site, slotMode } from './ramp';
import { mechanismLinks } from './linkage';
import { vecDist } from './math3d';
import { gateSections, invalidCut, cutSides, shoulderGap } from './notch';
import { buildRearDoorSpecs } from './rearDoor';
// 刚体碰撞代理生成（OBB 与带斜面楔形凸多面体，零 Three.js 依赖）
// 所有承载板件局部 Z=0 为上表面，厚度与加强筋沿局部 -Z 延伸。

import { transformPoint, transformVector, vecCross, vecSub, vecNormalize } from './math3d';
import type { DockFitScenario, DockPoseSnapshot, Transform3D, Vec3Tuple } from './types';

export interface Aabb3 {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface ConvexPolyhedron {
  id: string;
  /** 逻辑部件分类（用于允许接触对匹配与高亮） */
  category:
    | 'mechanism'
    | 'dock_structure'
    | 'bumper'
    | 'deck'
    | 'lip'
    | 'lip_bump'
    | 'vehicle_floor'
    | 'vehicle_body'
    | 'rear_door'
    | 'tailgate'
    | 'tailgate_rib';
  label: string;
  vertices: Vec3Tuple[];
  /** 用于 3D SAT 的唯一面法向（单位向量） */
  uniqueNormals: Vec3Tuple[];
  /** 用于 3D SAT 边叉积测试的唯一边方向（单位向量） */
  uniqueEdges: Vec3Tuple[];
  aabb: Aabb3;
  /** 最薄特征厚度（mm），用于计算动态干涉安全步长 */
  minThicknessMm: number;
  /** 局部变换与尺寸元数据（供渲染与剖面视图复用） */
  meta?: {
    isBevel?: boolean;
    yCenterMm?: number;
    widthMm?: number;
    heightMm?: number;
    lengthMm?: number;
    ribId?: string;
    isSchematic?: boolean;
  };
}

export function computeAabb(vertices: Vec3Tuple[]): Aabb3 {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const v of vertices) {
    if (v[0] < minX) minX = v[0];
    if (v[0] > maxX) maxX = v[0];
    if (v[1] < minY) minY = v[1];
    if (v[1] > maxY) maxY = v[1];
    if (v[2] < minZ) minZ = v[2];
    if (v[2] > maxZ) maxZ = v[2];
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

export function aabbIntersects(a: Aabb3, b: Aabb3, margin = 0): boolean {
  return (
    a.minX - margin <= b.maxX &&
    a.maxX + margin >= b.minX &&
    a.minY - margin <= b.maxY &&
    a.maxY + margin >= b.minY &&
    a.minZ - margin <= b.maxZ &&
    a.maxZ + margin >= b.minZ
  );
}

export function mergeAabb(a: Aabb3, b: Aabb3): Aabb3 {
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minY: Math.min(a.minY, b.minY),
    maxY: Math.max(a.maxY, b.maxY),
    minZ: Math.min(a.minZ, b.minZ),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

const IDENTITY_TRANSFORM: Transform3D = {
  origin: [0, 0, 0],
  ux: [1, 0, 0],
  uy: [0, 1, 0],
  uz: [0, 0, 1],
};

/** 构造世界或局部 OBB 凸多面体 */
export function buildObbPolyhedron(
  id: string,
  category: ConvexPolyhedron['category'],
  label: string,
  tf: Transform3D,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  isSchematic = false,
): ConvexPolyhedron {
  const localVerts: Vec3Tuple[] = [
    [minX, minY, minZ],
    [maxX, minY, minZ],
    [maxX, maxY, minZ],
    [minX, maxY, minZ],
    [minX, minY, maxZ],
    [maxX, minY, maxZ],
    [maxX, maxY, maxZ],
    [minX, maxY, maxZ],
  ];
  const vertices = localVerts.map((v) => transformPoint(tf, v));
  const ux = vecNormalize(tf.ux);
  const uy = vecNormalize(tf.uy);
  const uz = vecNormalize(tf.uz);
  const sizeX = Math.abs(maxX - minX);
  const sizeY = Math.abs(maxY - minY);
  const sizeZ = Math.abs(maxZ - minZ);

  return {
    id,
    category,
    label,
    vertices,
    uniqueNormals: [ux, uy, uz],
    uniqueEdges: [ux, uy, uz],
    aabb: computeAabb(vertices),
    minThicknessMm: Math.max(5, Math.min(sizeX, sizeY, sizeZ)),
    meta: {
      lengthMm: sizeX,
      widthMm: sizeY,
      heightMm: sizeZ,
      yCenterMm: (minY + maxY) / 2,
      isSchematic,
    },
  };
}

/** 构造带端部斜面（位于局部 -X 端）的尾板主体凸多面体 */
export function buildBevelTailgatePolyhedron(
  id: string,
  label: string,
  tf: Transform3D,
  lengthMm: number,
  widthMm: number,
  thicknessMm: number,
  bevelLengthMm: number,
  bevelTipThicknessMm: number,
): ConvexPolyhedron {
  const hw = widthMm / 2;
  const effBevelL = Math.max(0, Math.min(bevelLengthMm, lengthMm * 0.4));
  const effTipT = Math.max(4, Math.min(bevelTipThicknessMm, thicknessMm));

  if (effBevelL < 1 || thicknessMm - effTipT < 1) {
    return buildObbPolyhedron(id, 'tailgate', label, tf, -lengthMm, 0, -hw, hw, -thicknessMm, 0);
  }

  // (X, Z) 侧面 5 顶点凸轮廓（逆时针），局部 Z=0 为上表面，-X 为板尖
  const profile: Array<[number, number]> = [
    [0, 0],
    [-lengthMm, 0],
    [-lengthMm, -effTipT],
    [-lengthMm + effBevelL, -thicknessMm],
    [0, -thicknessMm],
  ];

  const vertices: Vec3Tuple[] = [];
  for (const [px, pz] of profile) {
    vertices.push(transformPoint(tf, [px, -hw, pz]));
    vertices.push(transformPoint(tf, [px, hw, pz]));
  }

  // 斜面法向：从 (-L, -tipT) 指向 (-L + bevelL, -T) 的外法向
  const slopeDx = effBevelL;
  const slopeDz = -(thicknessMm - effTipT);
  const bevelEdgeLocal = vecNormalize([slopeDx, 0, slopeDz]);
  // 向下的外法向（垂直于斜面且指向 -Z）
  const bevelNormalLocal = vecNormalize([slopeDz, 0, -slopeDx]);

  const ux = vecNormalize(tf.ux);
  const uy = vecNormalize(tf.uy);
  const uz = vecNormalize(tf.uz);
  const bevelNormal = vecNormalize(transformVector(tf, bevelNormalLocal));
  const bevelEdge = vecNormalize(transformVector(tf, bevelEdgeLocal));

  return {
    id,
    category: 'tailgate',
    label,
    vertices,
    uniqueNormals: [ux, uy, uz, bevelNormal],
    uniqueEdges: [ux, uy, uz, bevelEdge],
    aabb: computeAabb(vertices),
    minThicknessMm: Math.max(5, Math.min(thicknessMm, effTipT)),
    meta: {
      isBevel: true,
      lengthMm,
      widthMm,
      heightMm: thicknessMm,
      yCenterMm: 0,
    },
  };
}

/**
 * 由单时刻姿态快照生成全场景刚体碰撞代理列表。
 * 保证 3D 渲染、侧视剖面、俯视投影与动态干涉检测 100% 同源。
 */
export function buildSceneProxies(scenario: DockFitScenario, pose: DockPoseSnapshot): ConvexPolyhedron[] {
  const proxies: ConvexPolyhedron[] = [];
  const schematicSet = new Set(pose.schematicFallbackFields);

  const dockH = scenario.bay.dockHeightMm ?? 1100;
  const deckL = scenario.deck.lengthMm ?? 2000;
  const deckW = scenario.deck.widthMm ?? 1900;
  const deckT = scenario.deck.thicknessMm ?? 140;
  const lipL = scenario.lip.lengthMm ?? 400;
  const lipW = scenario.lip.widthMm ?? deckW;
  const lipT = scenario.lip.thicknessMm ?? 22;
  const pitDepth = Math.max(
    deckL + (scenario.deck.setbackMm ?? 250) + 120,
    scenario.bay.underClearanceDepthMm ?? 2400,
  );
  const pitHeight = Math.max(deckT + 350, scenario.bay.underClearanceHeightMm ?? 600);
  const bayOpenW = scenario.bay.openingWidthMm ?? 2600;
  const wallHalfW = Math.max(
    bayOpenW / 2 + 600,
    1800,
    shoulderGap(scenario) / 2 + Math.abs(scenario.deck.lateralOffsetMm) + 600,
  );

  // 1. 固定月台结构（普货水泥台为整体实心混凝土，无地坑/无活动主板）
  const isPlainDock = plainDockMode(scenario);
  const deckHalfW = shoulderGap(scenario) / 2;
  const bottom = slotMode(scenario)
    ? site(scenario).slotBottomMm + site(scenario).slotHeightMm + 35
    : Math.max(50, dockH - pitHeight);
  if (isPlainDock) {
    proxies.push(
      buildObbPolyhedron(
        'dock_plain_slab',
        'dock_structure',
        '固定水泥月台',
        IDENTITY_TRANSFORM,
        -pitDepth - 800,
        0,
        -wallHalfW,
        wallHalfW,
        0,
        dockH,
      ),
    );
  } else {
    if (!slotMode(scenario))
      proxies.push(
        buildObbPolyhedron(
          'dock_pit_floor',
          'dock_structure',
          '月台地坑底板',
          IDENTITY_TRANSFORM,
          -pitDepth - 800,
          0,
          -wallHalfW,
          wallHalfW,
          0,
          bottom,
        ),
      );
    // 仓内后侧实体墙
    proxies.push(
      buildObbPolyhedron(
        'dock_back_slab',
        'dock_structure',
        '仓内月台楼板',
        IDENTITY_TRANSFORM,
        -pitDepth - 800,
        pose.deckHinge[0] - 40,
        -wallHalfW,
        wallHalfW,
        bottom,
        dockH,
      ),
    );
    // 地坑两侧肩部实体（主板两侧月台）
    if (wallHalfW > deckHalfW + 10) {
      proxies.push(
        buildObbPolyhedron(
          'dock_shoulder_left',
          'dock_structure',
          '月台左侧肩台',
          IDENTITY_TRANSFORM,
          pose.deckHinge[0] - 40,
          0,
          deckHalfW + scenario.deck.lateralOffsetMm,
          wallHalfW,
          bottom,
          dockH,
        ),
      );
      proxies.push(
        buildObbPolyhedron(
          'dock_shoulder_right',
          'dock_structure',
          '月台右侧肩台',
          IDENTITY_TRANSFORM,
          pose.deckHinge[0] - 40,
          0,
          -wallHalfW,
          -deckHalfW + scenario.deck.lateralOffsetMm,
          bottom,
          dockH,
        ),
      );
    }
  }

  // 2. 左右防撞块（固定在月台前沿 X=0，+X 向车突出）
  const innerGap = scenario.bumper.innerGapMm ?? 2060;
  const protrusion = scenario.bumper.protrusionMm ?? 120;
  const bumpW = Math.max(40, scenario.bumper.widthMm);
  const bumpH = Math.max(40, scenario.bumper.heightMm);
  const bumpTopZ = scenario.bumper.topZMm ?? dockH - 20;
  if (protrusion > 0) {
    proxies.push(
      buildObbPolyhedron(
        'bumper_left',
        'bumper',
        '左侧防撞块',
        IDENTITY_TRANSFORM,
        0,
        protrusion,
        innerGap / 2,
        innerGap / 2 + bumpW,
        bumpTopZ - bumpH,
        bumpTopZ,
        schematicSet.has('bumper.protrusionMm'),
      ),
    );
    proxies.push(
      buildObbPolyhedron(
        'bumper_right',
        'bumper',
        '右侧防撞块',
        IDENTITY_TRANSFORM,
        0,
        protrusion,
        -innerGap / 2 - bumpW,
        -innerGap / 2,
        bumpTopZ - bumpH,
        bumpTopZ,
        schematicSet.has('bumper.protrusionMm'),
      ),
    );
  }

  // 3. 主板（普货水泥台无活动主板与板舌）
  if (!isPlainDock) {
    proxies.push(
      buildObbPolyhedron(
        'deck',
        'deck',
        '月台主板',
        pose.deckTransform,
        0,
        deckL,
        -deckW / 2,
        deckW / 2,
        -deckT,
        0,
        schematicSet.has('deck.lengthMm') || schematicSet.has('deck.setbackMm'),
      ),
    );
  }

  // 4. 板舌（场景 A/C 必建；场景 B 若勾带垂挂板舌亦建；普货水泥台不建）
  const showLip = !isPlainDock && (scenario.scenarioType !== 'B_tailgate_on_deck' || scenario.lip.hangingInScenarioB);
  if (showLip) {
    proxies.push(
      buildObbPolyhedron(
        'lip',
        'lip',
        '主板板舌',
        pose.lipTransform,
        0,
        lipL,
        -lipW / 2,
        lipW / 2,
        -lipT,
        0,
        schematicSet.has('lip.lengthMm'),
      ),
    );
    if (scenario.lip.hingeBumpHeightMm > 2) {
      proxies.push(
        buildObbPolyhedron(
          'lip_hinge_bump',
          'lip_bump',
          '板舌铰链凸起',
          pose.deckTransform,
          deckL - 35,
          deckL + 15,
          -lipW / 2,
          lipW / 2,
          0,
          scenario.lip.hingeBumpHeightMm,
        ),
      );
    }
  }

  // 5. 车辆底板与后框（局部系：原点为车厢地板后缘中点，+X 指向车头方向）
  const vehW = scenario.vehicle.overallWidthMm ?? 1920;
  const cargoL = Math.max(800, scenario.vehicle.cargoLengthMm);
  const cargoH = Math.max(600, scenario.vehicle.cargoHeightMm);
  const floorT = 90;
  const rearProt = Math.max(0, scenario.vehicle.rearProtrusionMm);

  proxies.push(
    buildObbPolyhedron(
      'vehicle_floor',
      'vehicle_floor',
      '车厢地板',
      pose.vehicleTransform,
      slotMode(scenario) || noTailgate(scenario) ? 0 : -rearProt,
      cargoL,
      -vehW / 2,
      vehW / 2,
      -floorT,
      0,
      schematicSet.has('vehicle.cargoFloorHeightMm') || schematicSet.has('vehicle.parkingDistanceMm'),
    ),
  );

  // 货厢左右侧壁后沿（避免尾板或板舌穿入侧壁门框）
  const wallT = 65;
  const clearDoorW = Math.min(vehW - 2 * wallT, scenario.vehicle.rearDoorClearWidthMm ?? vehW - 180);
  const doorSideSpan = Math.max(wallT, (vehW - clearDoorW) / 2);
  proxies.push(
    buildObbPolyhedron(
      'vehicle_wall_left',
      'vehicle_body',
      '左侧车厢后框',
      pose.vehicleTransform,
      noTailgate(scenario) ? -rearProt : 0,
      cargoL,
      clearDoorW / 2,
      clearDoorW / 2 + doorSideSpan,
      0,
      cargoH,
    ),
  );
  proxies.push(
    buildObbPolyhedron(
      'vehicle_wall_right',
      'vehicle_body',
      '右侧车厢后框',
      pose.vehicleTransform,
      noTailgate(scenario) ? -rearProt : 0,
      cargoL,
      -clearDoorW / 2 - doorSideSpan,
      -clearDoorW / 2,
      0,
      cargoH,
    ),
  );

  // 货厢对开门（按当前开合角 φ 精确旋转的 3D 刚体包络）
  for (const spec of buildRearDoorSpecs(scenario, pose.vehicleTransform, pose.doorOpenAngleDeg)) {
    proxies.push(
      buildObbPolyhedron(
        spec.id,
        'rear_door',
        spec.label,
        spec.transform,
        spec.minX,
        spec.maxX,
        spec.minY,
        spec.maxY,
        spec.minZ,
        spec.maxZ,
      ),
    );
  }

  // 月台门洞左右侧框（用于检测 90°/180°/270° 门扇撞击窄月台开口）
  if (scenario.bay.openingWidthMm !== null && scenario.bay.openingWidthMm > 0) {
    const openHalf = scenario.bay.openingWidthMm / 2;
    const frameThick = 220;
    const frameTopZ = dockH + 2500;
    proxies.push(
      buildObbPolyhedron(
        'dock_opening_left',
        'dock_structure',
        '月台门洞左侧框',
        IDENTITY_TRANSFORM,
        -240,
        0,
        openHalf,
        openHalf + frameThick,
        dockH,
        frameTopZ,
      ),
      buildObbPolyhedron(
        'dock_opening_right',
        'dock_structure',
        '月台门洞右侧框',
        IDENTITY_TRANSFORM,
        -240,
        0,
        -openHalf - frameThick,
        -openHalf,
        dockH,
        frameTopZ,
      ),
    );
  }

  if (noTailgate(scenario)) {
    addFacility(proxies, scenario, pose, wallHalfW);
    return proxies;
  }

  // 6. 液压尾板主体（含端部斜面楔形）
  const tgL = scenario.tailgate.lengthMm ?? 1500;
  const tgW = scenario.tailgate.widthMm ?? 1840;
  const tgT = scenario.tailgate.thicknessMm ?? 42;
  if (!invalidCut(scenario.tailgate) && cutSides(scenario.tailgate).some((side) => side.w)) {
    gateSections(scenario.tailgate).forEach((local, i) => {
      const vertices = local.map((v) => transformPoint(pose.tailgateTransform, v));
      const edge = (a: number, b: number) => vecNormalize(vecSub(vertices[b], vertices[a]));
      const normal = (a: number, b: number, c: number) => vecNormalize(vecCross(edge(a, b), edge(a, c)));
      proxies.push({
        id: i ? 'tailgate_' + i : 'tailgate',
        category: 'tailgate',
        label: '液压尾板',
        vertices,
        uniqueEdges: [edge(0, 1), edge(3, 2), edge(4, 5), edge(7, 6), edge(0, 3), edge(0, 4)],
        uniqueNormals: [normal(0, 1, 3), normal(4, 5, 7), normal(0, 3, 4), normal(0, 1, 4), normal(3, 2, 7)],
        aabb: computeAabb(vertices),
        minThicknessMm: Math.max(
          5,
          Math.min(tgT, scenario.tailgate.bevelTipThicknessMm, local[1][0] - local[0][0]),
        ),
      });
    });
  } else
    proxies.push(
      buildBevelTailgatePolyhedron(
        'tailgate',
        '液压尾板',
        pose.tailgateTransform,
        tgL,
        tgW,
        tgT,
        scenario.tailgate.bevelLengthMm,
        scenario.tailgate.bevelTipThicknessMm,
      ),
    );

  // 7. 尾板底部加强筋列表
  for (const rib of scenario.tailgate.ribs) {
    if (rib.heightMm <= 0 || rib.widthMm <= 0) continue;
    const xMin = -Math.min(tgL, Math.max(rib.xStartFromRootMm, rib.xEndFromRootMm));
    const xMax = -Math.max(0, Math.min(rib.xStartFromRootMm, rib.xEndFromRootMm));
    if (xMax - xMin < 5) continue;
    const hw = rib.widthMm / 2;
    const poly = buildObbPolyhedron(
      `tailgate_rib_${rib.id}`,
      'tailgate_rib',
      `尾板加强筋 (${Math.round(rib.yCenterMm)})`,
      pose.tailgateTransform,
      xMin,
      xMax,
      rib.yCenterMm - hw,
      rib.yCenterMm + hw,
      -tgT - rib.heightMm,
      -tgT,
    );
    poly.meta = {
      ...poly.meta,
      ribId: rib.id,
      yCenterMm: rib.yCenterMm,
      widthMm: rib.widthMm,
      heightMm: rib.heightMm,
      lengthMm: xMax - xMin,
    };
    proxies.push(poly);
  }

  addFacility(proxies, scenario, pose, wallHalfW);
  return proxies;
}

function addFacility(out: ConvexPolyhedron[], s: DockFitScenario, p: DockPoseSnapshot, wall: number) {
  const b = site(s),
    h = b.rampHeightMm;
  if (h > 0)
    for (const side of [-1, 1]) {
      const y = (side * b.railTrackMm) / 2,
        w = b.railWidthMm / 2,
        x = b.rampOffsetMm,
        end = x + b.rampFlatMm;
      const label = side > 0 ? '左' : '右';
      out.push(
        buildObbPolyhedron(
          'rail_' + side,
          'dock_structure',
          label + '钢台',
          IDENTITY_TRANSFORM,
          x,
          end,
          y - w,
          y + w,
          0,
          h,
        ),
      );
      const wedge = buildObbPolyhedron(
        'slope_' + side,
        'dock_structure',
        label + '坡道',
        IDENTITY_TRANSFORM,
        end,
        end + b.rampRunMm,
        y - w,
        y + w,
        0,
        h,
      );
      wedge.vertices[5][2] = wedge.vertices[6][2] = 0;
      wedge.uniqueEdges = [...wedge.uniqueEdges, vecNormalize([b.rampRunMm, 0, -h])];
      wedge.uniqueNormals = [...wedge.uniqueNormals, vecNormalize([h, 0, b.rampRunMm])];
      out.push(wedge);
    }
  if (slotMode(s)) {
    const a = b.slotWidthMm / 2,
      z = b.slotBottomMm,
      d = b.slotDepthMm,
      top = z + b.slotHeightMm;
    const box = (
      id: string,
      label: string,
      x1: number,
      x2: number,
      y1: number,
      y2: number,
      z1: number,
      z2: number,
    ) => {
      if (x2 > x1 && y2 > y1 && z2 > z1)
        out.push(
          buildObbPolyhedron(
            'slot_' + id,
            'dock_structure',
            label,
            IDENTITY_TRANSFORM,
            x1,
            x2,
            y1,
            y2,
            z1,
            z2,
          ),
        );
    };
    const back = Math.min(-d - 300, p.deckHinge[0] - 600);
    const half = Math.max(wall, a + 300);
    box('bottom', '槽底', -d, 0, -a, a, 0, z);
    box('back', '槽后壁', back, -d, -half, half, 0, top);
    box('left', '槽左壁', -d, 0, a, half, 0, top);
    box('right', '槽右壁', -d, 0, -half, -a, 0, top);
    box('top', '槽顶', back, 0, -half, half, top, top + 35);
  }
  out.push(
    buildObbPolyhedron(
      'ground',
      'dock_structure',
      '停车地面',
      IDENTITY_TRANSFORM,
      -30000,
      30000,
      -20000,
      20000,
      -2000,
      0,
    ),
  );
  mechanismLinks(s, p).forEach(({ a, b, kind }, i) => {
    const ux = vecNormalize(vecSub(b, a));
    const uy = kind === 'beam' ? p.vehicleTransform.ux : p.vehicleTransform.uy;
    const uz = vecNormalize(vecCross(ux, uy));
    const r = kind === 'beam' ? 53 : kind === 'bracket' ? 31 : 38;
    const label = { arm: '举升臂', beam: '安装横梁', bracket: '铰座', lift: '举升缸', tilt: '翻转缸' }[kind];
    out.push(
      buildObbPolyhedron(
        'link_' + i,
        'mechanism',
        label,
        { origin: a, ux, uy, uz },
        -r,
        vecDist(a, b) + r,
        -(kind === 'arm' ? 56 : r),
        kind === 'arm' ? 56 : r,
        -r,
        r,
      ),
    );
  });
}
