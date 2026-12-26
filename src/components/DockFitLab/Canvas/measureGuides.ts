// 字段聚焦 → 测量起止锚点（世界坐标 mm，右手系 +X 向车 / +Y 向左 / +Z 向上）

import { rampEnd, site } from '../../../utils/dockFit/ramp';
import type { DockFitScenario, DockPoseSnapshot, Vec3Tuple } from '../../../utils/dockFit/types';

export interface MeasureGuide {
  fieldKey: string;
  label: string;
  p1: Vec3Tuple;
  p2: Vec3Tuple;
  valueText: string;
}

export function buildMeasureGuide(
  scenario: DockFitScenario,
  pose: DockPoseSnapshot,
  fieldKey: string | null,
): MeasureGuide | null {
  if (!fieldKey) return null;

  const dockH = scenario.bay.dockHeightMm ?? 1100;
  const setback = scenario.deck.setbackMm ?? 250;
  const deckL = scenario.deck.lengthMm ?? 2000;
  const innerGap = scenario.bumper.innerGapMm ?? 2060;
  const bumpProt = scenario.bumper.protrusionMm ?? 120;
  const bumpTop = scenario.bumper.topZMm ?? dockH - 20;
  const floorH = scenario.vehicle.cargoFloorHeightMm ?? 1010;
  const tgL = scenario.tailgate.lengthMm ?? 1500;
  const lipL = scenario.lip.lengthMm ?? 400;
  const b = site(scenario);

  switch (fieldKey) {
    case 'bay.slotDepthMm':
      return {
        fieldKey,
        label: '尾板槽深',
        p1: [-b.slotDepthMm, 0, b.slotBottomMm + b.slotHeightMm + 40],
        p2: [0, 0, b.slotBottomMm + b.slotHeightMm + 40],
        valueText: `${Math.round(b.slotDepthMm)} mm`,
      };
    case 'bay.slotHeightMm':
      return {
        fieldKey,
        label: '尾板槽高',
        p1: [-b.slotDepthMm - 40, 0, b.slotBottomMm],
        p2: [-b.slotDepthMm - 40, 0, b.slotBottomMm + b.slotHeightMm],
        valueText: `${Math.round(b.slotHeightMm)} mm`,
      };
    case 'bay.slotBottomMm':
      return {
        fieldKey,
        label: '槽底离地',
        p1: [-b.slotDepthMm * 0.5, 0, 0],
        p2: [-b.slotDepthMm * 0.5, 0, b.slotBottomMm],
        valueText: `${Math.round(b.slotBottomMm)} mm`,
      };
    case 'bay.slotWidthMm':
      return {
        fieldKey,
        label: '尾板槽宽',
        p1: [-b.slotDepthMm * 0.5, -b.slotWidthMm / 2, b.slotBottomMm + b.slotHeightMm],
        p2: [-b.slotDepthMm * 0.5, b.slotWidthMm / 2, b.slotBottomMm + b.slotHeightMm],
        valueText: `${Math.round(b.slotWidthMm)} mm`,
      };
    case 'bay.rampHeightMm':
      return {
        fieldKey,
        label: '钢台高度',
        p1: [rampEnd(scenario) - 100, 0, 0],
        p2: [rampEnd(scenario) - 100, 0, b.rampHeightMm],
        valueText: `${Math.round(b.rampHeightMm)} mm`,
      };
    case 'bay.rampFlatMm':
      return {
        fieldKey,
        label: '平台长度',
        p1: [b.rampOffsetMm, 0, b.rampHeightMm + 50],
        p2: [b.rampOffsetMm + b.rampFlatMm, 0, b.rampHeightMm + 50],
        valueText: `${Math.round(b.rampFlatMm)} mm`,
      };
    case 'bay.rampOffsetMm':
      return {
        fieldKey,
        label: '钢台距月台',
        p1: [0, 0, b.rampHeightMm + 50],
        p2: [b.rampOffsetMm, 0, b.rampHeightMm + 50],
        valueText: `${Math.round(b.rampOffsetMm)} mm`,
      };
    case 'tailgate.lowerStartMm': {
      const startMm = scenario.tailgate.lowerStartMm ?? 1500;
      return {
        fieldKey,
        label: '开始降板距离 S',
        p1: [0, 0, 220],
        p2: [startMm, 0, 220],
        valueText: `${Math.round(startMm)} mm`,
      };
    }
    case 'tailgate.lowerEndMm': {
      const endMm = scenario.tailgate.lowerEndMm ?? 750;
      return {
        fieldKey,
        label: '完成降板距离 E',
        p1: [0, 0, 320],
        p2: [endMm, 0, 320],
        valueText: `${Math.round(endMm)} mm`,
      };
    }
    case 'bay.dockHeightMm':
      return {
        fieldKey,
        label: '月台高度',
        p1: [-20, 0, 0],
        p2: [-20, 0, dockH],
        valueText: `${Math.round(dockH)} mm`,
      };
    case 'bay.openingWidthMm': {
      const openW = scenario.bay.openingWidthMm ?? 2600;
      return {
        fieldKey,
        label: '开口净宽',
        p1: [0, -openW / 2, dockH + 80],
        p2: [0, openW / 2, dockH + 80],
        valueText: `${Math.round(openW)} mm`,
      };
    }
    case 'deck.setbackMm':
      return {
        fieldKey,
        label: '水平前端退距',
        p1: [-setback, 0, dockH + 45],
        p2: [0, 0, dockH + 45],
        valueText: `${Math.round(setback)} mm`,
      };
    case 'deck.lengthMm':
      return {
        fieldKey,
        label: '主板长度',
        p1: pose.deckHinge,
        p2: pose.deckFront,
        valueText: `${Math.round(deckL)} mm`,
      };
    case 'deck.pitchDeg':
      return {
        fieldKey,
        label: '主板坡角',
        p1: pose.deckHinge,
        p2: pose.deckFront,
        valueText: `${pose.deckPitchDeg.toFixed(1)}°`,
      };
    case 'lip.lengthMm':
      return {
        fieldKey,
        label: '板舌长度',
        p1: pose.lipHinge,
        p2: pose.lipTip,
        valueText: `${Math.round(lipL)} mm`,
      };
    case 'lip.flipAngleDeg':
      return {
        fieldKey,
        label: '板舌翻转角',
        p1: pose.lipHinge,
        p2: pose.lipTip,
        valueText: `${pose.lipFlipAngleDeg.toFixed(1)}°`,
      };
    case 'bumper.innerGapMm':
      return {
        fieldKey,
        label: '防撞块内净距',
        p1: [bumpProt + 30, -innerGap / 2, bumpTop],
        p2: [bumpProt + 30, innerGap / 2, bumpTop],
        valueText: `${Math.round(innerGap)} mm`,
      };
    case 'bumper.protrusionMm':
      return {
        fieldKey,
        label: '防撞块突出量',
        p1: [0, innerGap / 2 + 60, bumpTop + 20],
        p2: [bumpProt, innerGap / 2 + 60, bumpTop + 20],
        valueText: `${Math.round(bumpProt)} mm`,
      };
    case 'vehicle.cargoFloorHeightMm':
      return {
        fieldKey,
        label: '货台离地高度',
        p1: [pose.vehicleRearCenter[0], 0, 0],
        p2: [pose.vehicleRearCenter[0], 0, floorH],
        valueText: `${Math.round(floorH)} mm`,
      };
    case 'vehicle.parkingDistanceMm':
      return {
        fieldKey,
        label: '停车距离',
        p1: [0, 0, Math.min(dockH, floorH) * 0.45],
        p2: [pose.vehicleRearCenter[0], 0, Math.min(dockH, floorH) * 0.45],
        valueText: `${Math.round(pose.vehicleRearCenter[0])} mm`,
      };
    case 'tailgate.lengthMm':
      return {
        fieldKey,
        label: '尾板长度',
        p1: pose.tailgateTip,
        p2: pose.tailgateRoot,
        valueText: `${Math.round(tgL)} mm`,
      };
    case 'tailgate.liftOffsetMm':
      return {
        fieldKey,
        label: '尾板升降量',
        p1: [pose.tailgateRoot[0], pose.tailgateRoot[1], pose.vehicleRearCenter[2]],
        p2: pose.tailgateRoot,
        valueText: `${Math.round(pose.tailgateLiftOffsetMm)} mm`,
      };
    case 'tailgate.pitchDeg':
      return {
        fieldKey,
        label: '尾板倾角',
        p1: pose.tailgateTip,
        p2: pose.tailgateRoot,
        valueText: `${pose.tailgatePitchDeg.toFixed(1)}°`,
      };
    default:
      return null;
  }
}
