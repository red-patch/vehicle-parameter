import { alignedPivot } from './linkage';
// 预设演示场景（A 华润万家配送中心 / B 雪峰冷链深圳物流园）
// 所有初始尺寸均明确标注为估算值，原始照片不入库。

import { DOCK_FIT_SCHEMA_VERSION, type DockFitScenario } from './types';

const NOW_ISO = '2026-12-25T00:00:00.000Z';

export function createScenarioAPreset(): DockFitScenario {
  return {
    schemaVersion: DOCK_FIT_SCHEMA_VERSION,
    id: 'preset-scene-a',
    name: '场景 A · 华润万家配送中心（估算）',
    scenarioType: 'A_lip_on_tailgate',
    strategy: 'park_then_deploy',
    updatedAt: NOW_ISO,
    defaultQuality: 'estimated',
    groupQuality: {},
    fieldMeta: {
      'bay.dockHeightMm': { quality: 'estimated', source: '访谈示例高度 1100 mm' },
      'vehicle.cargoFloorHeightMm': { quality: 'estimated', source: '示例城配无人车估算' },
    },
    bay: {
      stationName: '华润万家配送中心（示意）',
      bayCode: 'B-01',
      dockHeightMm: 1100,
      openingWidthMm: 2600,
      underClearanceDepthMm: 2400,
      underClearanceHeightMm: 600,
      measuredDate: '',
      photoNote: '仓内视角：主板前端铰链展开后可见深色尾板（原图未入库）',
    },
    deck: {
      lengthMm: 2000,
      widthMm: 1900,
      thicknessMm: 140,
      setbackMm: 250,
      pitchDeg: -2.0,
      measuredHingeXMm: null,
      measuredHingeZMm: null,
      lateralOffsetMm: 0,
      minPitchDeg: -10,
      maxPitchDeg: 10,
      supportVerified: true,
      supportNote: '待现场确认液压主缸锁止与下倾支承条件',
    },
    lip: {
      lengthMm: 420,
      widthMm: 1900,
      thicknessMm: 22,
      flipAngleDeg: 0,
      hingeOffsetXMm: 0,
      hingeOffsetZMm: 0,
      lateralOffsetMm: 0,
      hingeBumpHeightMm: 18,
      minFlipDeg: -95,
      maxFlipDeg: 5,
      hangingInScenarioB: false,
    },
    bumper: {
      innerGapMm: 2060,
      protrusionMm: 120,
      widthMm: 200,
      heightMm: 260,
      topZMm: 1080,
    },
    vehicle: {
      modelLabel: 'L4 城配无人车（估算示例）',
      sourceNote: '预设估算初值，可从整车设计或车型资产导入',
      cargoFloorHeightMm: 1010,
      rearDoorClearWidthMm: 1700,
      overallWidthMm: 1920,
      parkingDistanceMm: 1580,
      lateralOffsetMm: 0,
      yawDeg: 0,
      parkingToleranceMm: 80,
      rearOverhangMm: 780,
      cargoHeightMm: 1850,
      cargoLengthMm: 3200,
      wheelRadiusMm: 295,
      rearGroundClearanceMm: 260,
      rearDoorType: 'swing_270',
      doorThicknessMm: 50,
      doorHeightMm: 1750,
      rearProtrusionMm: 40,
    },
    tailgate: {
      lengthMm: 1500,
      widthMm: 1840,
      thicknessMm: 42,
      stowMode: 'vertical_cantilever',
      kinematicsMode: 'cantilever_four_bar',
      liftOffsetMm: 0,
      pitchDeg: 0,
      rootBaseOffsetXMm: -30,
      lateralOffsetMm: 0,
      lowerPivotOffsetXMm: alignedPivot(720, -460, -30),
      stowedPitchDeg: -90,
      lowerPivotOffsetZMm: -460,
      armLengthMm: 720,
      bevelLengthMm: 90,
      bevelTipThicknessMm: 14,
      ribs: [
        {
          id: 'rib-left',
          yCenterMm: -520,
          widthMm: 60,
          heightMm: 38,
          xStartFromRootMm: 100,
          xEndFromRootMm: 1180,
        },
        {
          id: 'rib-right',
          yCenterMm: 520,
          widthMm: 60,
          heightMm: 38,
          xStartFromRootMm: 100,
          xEndFromRootMm: 1180,
        },
      ],
      minLiftOffsetMm: -900,
      maxLiftOffsetMm: 100,
      minPitchDeg: -15,
      maxPitchDeg: 15,
      loadVerified: true,
      ratedLoadKg: 1000,
      typeNote: '1T 悬臂式估算',
    },
    equipment: {
      type: 'electric_pallet_jack',
      label: '电动地牛（常规）',
      wheelDiameterMm: 82,
      wheelbaseMm: 1180,
      groundClearanceMm: 35,
      maxSlopePct: 10,
      maxBreakoverDeg: 8,
      maxStepMm: 15,
      minOverlapMm: 150,
      minSideClearanceMm: 60,
      thresholdSource: '经验初始限值（待设备手册确认）',
    },
  };
}

export function createScenarioBPreset(): DockFitScenario {
  return {
    schemaVersion: DOCK_FIT_SCHEMA_VERSION,
    id: 'preset-scene-b',
    name: '场景 B · 雪峰冷链深圳物流园（估算）',
    scenarioType: 'B_tailgate_on_deck',
    strategy: 'park_then_deploy',
    updatedAt: NOW_ISO,
    defaultQuality: 'estimated',
    groupQuality: {},
    fieldMeta: {
      'bay.dockHeightMm': { quality: 'estimated', source: '访谈示例高月台 1300 mm' },
      'vehicle.cargoFloorHeightMm': { quality: 'estimated', source: '低货台冷链无人车估算' },
      'deck.supportVerified': { quality: 'estimated', source: '顺坡搭接须核实主板支承' },
    },
    bay: {
      stationName: '雪峰冷链深圳物流园（示意）',
      bayCode: 'C-04',
      dockHeightMm: 1300,
      openingWidthMm: 2700,
      underClearanceDepthMm: 2500,
      underClearanceHeightMm: 820,
      measuredDate: '',
      photoNote: '灰色尾板带底部加强筋，落下覆盖蓝色主板前沿（原图未入库）',
    },
    deck: {
      lengthMm: 2100,
      widthMm: 2000,
      thicknessMm: 150,
      setbackMm: 250,
      pitchDeg: -6.5,
      measuredHingeXMm: null,
      measuredHingeZMm: null,
      lateralOffsetMm: 0,
      minPitchDeg: -12,
      maxPitchDeg: 10,
      supportVerified: true,
      supportNote: '须确认低货台顺坡工况下主板独立支承能力',
    },
    lip: {
      lengthMm: 400,
      widthMm: 2000,
      thicknessMm: 22,
      flipAngleDeg: -90,
      hingeOffsetXMm: 0,
      hingeOffsetZMm: 0,
      lateralOffsetMm: 0,
      hingeBumpHeightMm: 20,
      minFlipDeg: -95,
      maxFlipDeg: 5,
      hangingInScenarioB: true,
    },
    bumper: {
      innerGapMm: 2120,
      protrusionMm: 130,
      widthMm: 210,
      heightMm: 280,
      topZMm: 1280,
    },
    vehicle: {
      modelLabel: 'L4 冷链低货台无人车（估算示例）',
      sourceNote: '预设估算初值，可从整车设计或车型资产导入',
      cargoFloorHeightMm: 930,
      rearDoorClearWidthMm: 1740,
      overallWidthMm: 1960,
      parkingDistanceMm: 1120,
      lateralOffsetMm: 0,
      yawDeg: 0,
      parkingToleranceMm: 70,
      rearOverhangMm: 800,
      cargoHeightMm: 1900,
      cargoLengthMm: 3300,
      wheelRadiusMm: 295,
      rearGroundClearanceMm: 240,
      rearDoorType: 'swing_270',
      doorThicknessMm: 70,
      doorHeightMm: 1800,
      rearProtrusionMm: 55,
    },
    tailgate: {
      lengthMm: 1750,
      widthMm: 1900,
      thicknessMm: 46,
      stowMode: 'vertical_cantilever',
      kinematicsMode: 'cantilever_four_bar',
      liftOffsetMm: -20,
      pitchDeg: -4.5,
      rootBaseOffsetXMm: -30,
      lateralOffsetMm: 0,
      lowerPivotOffsetXMm: alignedPivot(740, -480, -30),
      stowedPitchDeg: -90,
      lowerPivotOffsetZMm: -480,
      armLengthMm: 740,
      bevelLengthMm: 110,
      bevelTipThicknessMm: 12,
      ribs: [
        {
          id: 'rib-left',
          yCenterMm: -540,
          widthMm: 75,
          heightMm: 48,
          xStartFromRootMm: 120,
          xEndFromRootMm: 1480,
        },
        {
          id: 'rib-mid',
          yCenterMm: 0,
          widthMm: 65,
          heightMm: 44,
          xStartFromRootMm: 120,
          xEndFromRootMm: 1420,
        },
        {
          id: 'rib-right',
          yCenterMm: 540,
          widthMm: 75,
          heightMm: 48,
          xStartFromRootMm: 120,
          xEndFromRootMm: 1480,
        },
      ],
      minLiftOffsetMm: -900,
      maxLiftOffsetMm: 80,
      minPitchDeg: -16,
      maxPitchDeg: 15,
      loadVerified: true,
      ratedLoadKg: 1500,
      typeNote: '1.5T 加强筋悬臂式估算',
    },
    equipment: {
      type: 'manual_pallet_jack',
      label: '手动地牛（常规）',
      wheelDiameterMm: 80,
      wheelbaseMm: 1150,
      groundClearanceMm: 32,
      maxSlopePct: 8,
      maxBreakoverDeg: 7,
      maxStepMm: 12,
      minOverlapMm: 160,
      minSideClearanceMm: 60,
      thresholdSource: '经验初始限值（待设备手册确认）',
    },
  };
}

export function createSlotPreset(long = false): DockFitScenario {
  const s = createScenarioAPreset();
  s.id = long ? 'preset-slot-long' : 'preset-slot-short';
  s.name = long ? '场景 C · 长钢台入槽（估算）' : '场景 C · 短钢台入槽（估算）';
  s.scenarioType = 'C_slot';
  s.strategy = 'deploy_then_reverse';
  s.fieldMeta = {};
  Object.assign(s.bay, {
    stationName: '双钢台演示',
    bayCode: 'C',
    photoNote: '示例尺寸，待实测',
    dockHeightMm: 1300,
    rampHeightMm: long ? 300 : 200,
    rampFlatMm: long ? 4500 : 1600,
  });
  Object.assign(s.deck, { setbackMm: 110, pitchDeg: -1 });
  Object.assign(s.lip, { lengthMm: 470, widthMm: 1580 });
  Object.assign(s.vehicle, {
    parkingDistanceMm: 180,
    cargoFloorHeightMm: 980,
    parkingToleranceMm: 40,
    cargoLengthMm: 4300,
  });
  Object.assign(s.bumper, { topZMm: 1300 });
  Object.assign(s.tailgate, {
    liftOffsetMm: -650,
    pitchDeg: long ? 0 : 3.5,
    lowerStartMm: long ? 4050 : 3050,
    lowerEndMm: 2000,
  });
  return s;
}
/** 标准演示 A：板舌搭尾板（全流程零干涉 + 最终搭接通过） */
export function createPassingDemoAPreset(): DockFitScenario {
  const s = cloneScenario(createScenarioAPreset());
  s.id = 'preset-demo-pass-a';
  s.name = '标准演示 A · 板舌搭尾板（可通行）';
  s.defaultQuality = 'measured';
  s.fieldMeta = {};
  Object.assign(s.bay, {
    stationName: '标准月台演示（板舌搭尾板）',
    dockHeightMm: 1150,
  });
  Object.assign(s.bumper, { topZMm: 1130 });
  Object.assign(s.deck, { setbackMm: 200 });
  Object.assign(s.lip, { lengthMm: 460, thicknessMm: 12 });
  Object.assign(s.vehicle, {
    cargoFloorHeightMm: 950,
    parkingDistanceMm: 1550,
    rearDoorType: 'roller',
  });
  return s;
}

/** 标准演示 B：尾板搭主板（全流程零干涉 + 最终搭接通过） */
export function createPassingDemoBPreset(): DockFitScenario {
  const s = cloneScenario(createScenarioBPreset());
  s.id = 'preset-demo-pass-b';
  s.name = '标准演示 B · 尾板搭主板（可通行）';
  s.defaultQuality = 'measured';
  s.fieldMeta = {};
  Object.assign(s.bay, {
    stationName: '标准月台演示（尾板搭主板）',
    dockHeightMm: 1150,
  });
  Object.assign(s.bumper, { topZMm: 1130 });
  Object.assign(s.deck, { pitchDeg: -4.0 });
  Object.assign(s.lip, { hangingInScenarioB: true, hingeBumpHeightMm: 0 });
  Object.assign(s.vehicle, {
    cargoFloorHeightMm: 1035,
    parkingDistanceMm: 1250,
    rearDoorType: 'roller',
  });
  Object.assign(s.tailgate, {
    lengthMm: 1650,
    thicknessMm: 30,
    bevelLengthMm: 240,
    bevelTipThicknessMm: 8,
    liftOffsetMm: 0,
    pitchDeg: -2.0,
    approachPitchDeg: -18,
    ribs: [
      {
        id: 'rib-left',
        yCenterMm: -540,
        widthMm: 60,
        heightMm: 28,
        xStartFromRootMm: 100,
        xEndFromRootMm: 1080,
      },
      {
        id: 'rib-right',
        yCenterMm: 540,
        widthMm: 60,
        heightMm: 28,
        xStartFromRootMm: 100,
        xEndFromRootMm: 1080,
      },
    ],
  });
  return s;
}

/** 标准演示 C：双钢台尾板入槽（全流程零干涉 + 最终搭接通过） */
export function createPassingDemoCPreset(): DockFitScenario {
  const s = cloneScenario(createSlotPreset(true));
  s.id = 'preset-demo-pass-c';
  s.name = '标准演示 C · 双钢台尾板入槽（可通行）';
  s.defaultQuality = 'measured';
  s.fieldMeta = {};
  Object.assign(s.bay, {
    stationName: '标准双钢台入槽演示',
    dockHeightMm: 1300,
    rampHeightMm: 220,
  });
  Object.assign(s.bumper, { topZMm: 1300 });
  Object.assign(s.lip, { thicknessMm: 12 });
  Object.assign(s.vehicle, {
    cargoFloorHeightMm: 940,
    parkingDistanceMm: 200,
    rearDoorType: 'roller',
  });
  return s;
}

/** 标准演示 D：普货水泥月台（无活动主板/板舌/地坑，尾板直搭固定水泥台，零干涉可通行） */
export function createPassingDemoDPreset(): DockFitScenario {
  const s = cloneScenario(createScenarioBPreset());
  s.id = 'preset-demo-pass-d';
  s.name = '标准演示 D · 普货水泥月台（可通行）';
  s.scenarioType = 'D_plain_dock';
  s.strategy = 'park_then_deploy';
  s.defaultQuality = 'measured';
  s.fieldMeta = {};
  Object.assign(s.bay, {
    stationName: '普货水泥月台演示',
    bayCode: 'D-01',
    dockHeightMm: 980,
    photoNote: '固定水泥月台（无主板、无板舌、无地坑）',
  });
  Object.assign(s.bumper, {
    protrusionMm: 100,
    topZMm: 960,
  });
  Object.assign(s.lip, {
    flipAngleDeg: -90,
    hangingInScenarioB: false,
    hingeBumpHeightMm: 0,
  });
  Object.assign(s.vehicle, {
    modelLabel: 'L4 普货厢式无人车',
    cargoFloorHeightMm: 1120,
    parkingDistanceMm: 1400,
    rearDoorType: 'roller',
  });
  Object.assign(s.tailgate, {
    lengthMm: 1650,
    thicknessMm: 28,
    bevelLengthMm: 300,
    bevelTipThicknessMm: 8,
    liftOffsetMm: 0,
    pitchDeg: 0,
    approachPitchDeg: -18,
    ribs: [
      {
        id: 'rib-left',
        yCenterMm: -540,
        widthMm: 60,
        heightMm: 28,
        xStartFromRootMm: 100,
        xEndFromRootMm: 1080,
      },
      {
        id: 'rib-right',
        yCenterMm: 540,
        widthMm: 60,
        heightMm: 28,
        xStartFromRootMm: 100,
        xEndFromRootMm: 1080,
      },
    ],
  });
  return s;
}

export function createPassingDemoEPreset(): DockFitScenario {
  const s = createPassingDemoAPreset();
  s.id = 'preset-demo-pass-e';
  s.name = '标准演示 E · 无尾板直搭（冷藏车）';
  s.scenarioType = 'E_direct_floor';
  s.bay.stationName = '冷链月台演示';
  s.bay.bayCode = 'E-01';
  s.bay.photoNote = '无尾板直搭示例，尺寸仅用于演示';
  s.vehicle.modelLabel = '无尾板冷藏车';
  s.vehicle.parkingDistanceMm = 200;
  s.deck.setbackMm = 80;
  s.lip.widthMm = 1500;
  return s;
}

export const DOCK_FIT_PASSING_PRESETS: readonly DockFitScenario[] = [
  createPassingDemoAPreset(),
  createPassingDemoBPreset(),
  createPassingDemoCPreset(),
  createPassingDemoDPreset(),
  createPassingDemoEPreset(),
];

export const DOCK_FIT_DIAGNOSTIC_PRESETS: readonly DockFitScenario[] = [
  createScenarioAPreset(),
  createScenarioBPreset(),
  createSlotPreset(),
  createSlotPreset(true),
];

export const DOCK_FIT_PRESETS: readonly DockFitScenario[] = [
  ...DOCK_FIT_PASSING_PRESETS,
  ...DOCK_FIT_DIAGNOSTIC_PRESETS,
];

export function cloneScenario(scenario: DockFitScenario): DockFitScenario {
  return JSON.parse(JSON.stringify(scenario)) as DockFitScenario;
}
