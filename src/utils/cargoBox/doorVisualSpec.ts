// 3D 与 2D 正投影共用的门扇外观与五金定位规范（纯 TS，零 Three.js / React 依赖）
// 保证「设计 3D / 2D 右视 / 左视 / 后视 / 前视 / 对比展板」的门色、包边、压筋、铰链、把手位置 100% 一致。

import type { CargoBoxPalette } from '../../design-tokens';
import type { CargoParamCertainty, DoorType, HingeSide } from './types';

function expandShortHex(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 3) {
    return `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`;
  }
  return clean.slice(0, 6).padEnd(6, '0');
}

export function lerpHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const a = expandShortHex(hexA);
  const b = expandShortHex(hexB);
  const ar = parseInt(a.slice(0, 2), 16);
  const ag = parseInt(a.slice(2, 4), 16);
  const ab = parseInt(a.slice(4, 6), 16);
  const br = parseInt(b.slice(0, 2), 16);
  const bg = parseInt(b.slice(2, 4), 16);
  const bb = parseInt(b.slice(4, 6), 16);
  const r = Math.round(ar + (br - ar) * clamped);
  const g = Math.round(ag + (bg - ag) * clamped);
  const bl = Math.round(ab + (bb - ab) * clamped);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

export function resolveDoorAccentColor(
  doorType: DoorType,
  state: CargoParamCertainty,
  selected: boolean,
  pal: CargoBoxPalette,
  partKind?: string,
): string {
  if (selected) return pal.doorSelected;
  if (state === 'uncertain') return pal.warnStroke;
  if (state === 'locked') return pal.doorSelected;
  if (partKind === 'wing_roof') return pal.doorWingTop;
  if (doorType === 'gullwing') return pal.doorWing;
  if (doorType === 'sliding') return pal.doorSliding;
  if (doorType === 'roller') return pal.doorRoller;
  if (doorType === 'flip_up' || doorType === 'drop_down') return pal.doorFlip;
  return pal.doorLeaf;
}

export interface DoorLeafVisualSpec {
  showDetail: boolean;
  outerFrameInsetMm: number;
  innerPanelInsetMm: number;
  ribKind: 'ribs3' | 'slats';
  /** 归一化 Y 偏移（相对门扇中心，[-0.5, +0.5]，向上为正） */
  ribYFractions: readonly number[];
  hasSwingHinges: boolean;
  /** 模型 +u 坐标下铰链侧：-1 靠近 uMin（left/front），+1 靠近 uMax（right/rear） */
  hingeSignU: -1 | 1;
  /** 屏幕 X 方向下铰链侧（考虑 left/front 视图水平镜像）：-1 屏幕左缘，+1 屏幕右缘 */
  hingeScreenSignX: -1 | 1;
  hingeYFractions: readonly number[];
  hingeInsetMm: number;
  hasSlideRail: boolean;
  handlePos: {
    /** 相对门扇中心 X（模型局部 +u 系，归一化） */
    xNormFromCenter: number;
    /** 相对门扇中心 X（屏幕右向为正，归一化） */
    screenXNormFromCenter: number;
    /** 相对门扇中心 Y（向上为正，归一化） */
    yNormFromCenter: number;
    /** 距离门扇最近垂直边的内缩（mm） */
    xInsetMm: number;
    /** 相对门扇中心的垂直偏移（mm，向上为正） */
    yOffsetMm: number;
    /** 相对门扇中心的水平偏移（mm，模型 +u 系） */
    xOffsetMm: number;
    /** 相对门扇中心的水平偏移（mm，屏幕右向为正） */
    screenXOffsetMm: number;
    orientation: 'horizontal' | 'vertical';
  };
}

export function resolveDoorLeafVisualSpec(input: {
  doorType: DoorType;
  hingeSide?: HingeSide;
  slideDirection?: 1 | -1;
  widthMm: number;
  heightMm: number;
  reverseScreenX?: boolean;
}): DoorLeafVisualSpec {
  const { doorType, hingeSide, slideDirection, widthMm, heightMm, reverseScreenX = false } = input;
  const w = Math.max(1, widthMm);
  const h = Math.max(1, heightMm);
  const showDetail = w > 320 && h > 450;

  const isSwingType = doorType === 'swing_single' || doorType === 'swing_double';
  const hasHorizontalSideHinge =
    hingeSide === 'left' || hingeSide === 'front' || hingeSide === 'right' || hingeSide === 'rear';
  const hasSwingHinges = isSwingType && hasHorizontalSideHinge;
  const hingeSignU: -1 | 1 = hingeSide === 'left' || hingeSide === 'front' ? -1 : 1;
  const hingeScreenSignX: -1 | 1 = reverseScreenX ? (hingeSignU === -1 ? 1 : -1) : hingeSignU;

  const xInsetMm = 113;
  let xOffsetMm = 0;
  let yOffsetMm = -h / 2 + 140;
  let orientation: 'horizontal' | 'vertical' = 'horizontal';

  if (isSwingType && hasHorizontalSideHinge) {
    xOffsetMm = -hingeSignU * Math.max(0, w / 2 - xInsetMm);
    yOffsetMm = -h * 0.14;
    orientation = 'horizontal';
  } else if (doorType === 'sliding') {
    const leadSign: -1 | 1 = slideDirection === -1 ? 1 : -1;
    xOffsetMm = leadSign * Math.max(0, w / 2 - xInsetMm);
    yOffsetMm = -h * 0.14;
    orientation = 'vertical';
  } else if (doorType === 'drop_down' || hingeSide === 'bottom') {
    xOffsetMm = 0;
    yOffsetMm = Math.max(0, h / 2 - 140);
    orientation = 'horizontal';
  } else {
    // gullwing / flip_up / roller：底部居中横把手
    xOffsetMm = 0;
    yOffsetMm = -Math.max(0, h / 2 - 140);
    orientation = 'horizontal';
  }

  const screenXOffsetMm = reverseScreenX ? -xOffsetMm : xOffsetMm;

  return {
    showDetail,
    outerFrameInsetMm: 21,
    innerPanelInsetMm: 32,
    ribKind: doorType === 'roller' ? 'slats' : 'ribs3',
    ribYFractions: [-0.31, 0, 0.31],
    hasSwingHinges,
    hingeSignU,
    hingeScreenSignX,
    hingeYFractions: [-0.38, 0, 0.38],
    hingeInsetMm: 65,
    hasSlideRail: doorType === 'sliding',
    handlePos: {
      xNormFromCenter: xOffsetMm / w,
      screenXNormFromCenter: screenXOffsetMm / w,
      yNormFromCenter: yOffsetMm / h,
      xInsetMm,
      xOffsetMm,
      screenXOffsetMm,
      yOffsetMm,
      orientation,
    },
  };
}
