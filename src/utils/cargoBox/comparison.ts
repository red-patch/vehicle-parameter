// 多方案与跨版本差异对比表计算（纯 TS，零 Three.js）

import { resolveBoxGeometry } from './boxModel';
import { computeMaxContinuousOpeningWidth, evaluateOpeningMetrics } from './doorKinematics';
import { computeMeasurementReport, solveMaxInscribedCuboid } from './measurements';
import type { CargoScheme, WallFace } from './types';

export interface ComparisonColumn {
  schemeId: string;
  label: string;
  isReference: boolean;
  bodyVolumeM3: number;
  maxAxisVolumeM3: number;
  minAxisVolumeM3: number;
  geometricVolumeM3: number;
  maxCuboidVolumeM3: number;
  targetDeltaGeoM3: number | null;
  rightOpenAreaM2: number;
  rightFaceRatioPct: number;
  rightMaxContWidthMm: number;
  leftOpenAreaM2: number;
  rearOpenAreaM2: number;
  rearFaceRatioPct: number;
  rearMaxContWidthMm: number;
  maxOutreachRightMm: number;
  maxOutreachRearMm: number;
  maxGroundHeightMm: number;
  minGroundHeightMm: number;
  doorCount: number;
  measurementScopeLabel: string;
}

export interface ComparisonRowSpec {
  key: keyof Omit<ComparisonColumn, 'schemeId' | 'label' | 'isReference' | 'measurementScopeLabel'>;
  label: string;
  unit: string;
  note: string;
  digits?: number;
}

export const COMPARISON_ROWS: ComparisonRowSpec[] = [
  { key: 'bodyVolumeM3', label: '主体内容积', unit: 'm³', note: '按内表面 L×W×H', digits: 3 },
  { key: 'maxAxisVolumeM3', label: '各轴最大值乘积', unit: 'm³', note: '各轴独立最长净距乘积', digits: 3 },
  { key: 'minAxisVolumeM3', label: '主通道最小乘积', unit: 'm³', note: '按所选最小净距口径', digits: 3 },
  { key: 'geometricVolumeM3', label: '实际几何容积', unit: 'm³', note: '扣除内部实体并集', digits: 3 },
  { key: 'maxCuboidVolumeM3', label: '最大可容纳长方体', unit: 'm³', note: '与三轴平行完整空腔', digits: 3 },
  { key: 'rightOpenAreaM2', label: '右侧净开口面积', unit: 'm²', note: '当前开度静态净口', digits: 2 },
  { key: 'rightFaceRatioPct', label: '右侧开口占面比', unit: '%', note: '分母为右侧内表面面积', digits: 1 },
  { key: 'rightMaxContWidthMm', label: '右侧最大连续开口宽', unit: 'mm', note: '固定中柱两侧不合并', digits: 0 },
  { key: 'leftOpenAreaM2', label: '左侧净开口面积', unit: 'm²', note: '当前开度静态净口', digits: 2 },
  { key: 'rearOpenAreaM2', label: '尾部净开口面积', unit: 'm²', note: '当前开度静态净口', digits: 2 },
  { key: 'rearFaceRatioPct', label: '尾部开口占面比', unit: '%', note: '分母为尾面内表面面积', digits: 1 },
  { key: 'rearMaxContWidthMm', label: '尾部最大连续开口宽', unit: 'mm', note: '当前有效连续宽度', digits: 0 },
  { key: 'maxOutreachRightMm', label: '右侧最大外伸', unit: 'mm', note: '相对箱体外壁', digits: 0 },
  { key: 'maxOutreachRearMm', label: '尾部最大外伸', unit: 'mm', note: '相对箱体外壁', digits: 0 },
  { key: 'maxGroundHeightMm', label: '开门最高点离地高', unit: 'mm', note: '含地板离地高', digits: 0 },
  { key: 'minGroundHeightMm', label: '开门最低点离地高', unit: 'mm', note: '含地板离地高', digits: 0 },
  { key: 'doorCount', label: '门洞数量', unit: '个', note: '独立矩形门洞总数', digits: 0 },
];

export function buildComparisonColumns(
  schemes: CargoScheme[],
  referenceSchemeId?: string,
  syncOpenRatio?: number,
): ComparisonColumn[] {
  return schemes.map((scheme, idx) => {
    const boxGeo = resolveBoxGeometry(scheme.box);
    const ratioOverrides =
      syncOpenRatio !== undefined
        ? Object.fromEntries(
            scheme.doors.flatMap((d) => d.leaves.map((l) => [l.id, syncOpenRatio])),
          )
        : undefined;
    const openings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo, ratioOverrides));
    const report = computeMeasurementReport(scheme, boxGeo);
    const cuboid = solveMaxInscribedCuboid(scheme, boxGeo);

    const byKey = (k: string) => report.rows.find((r) => r.key === k)?.volumeM3 ?? 0;
    const sumFaceArea = (face: WallFace) =>
      openings.filter((o) => o.face === face).reduce((s, o) => s + o.staticClearAreaM2, 0);
    const sumFaceRatio = (face: WallFace) =>
      openings.filter((o) => o.face === face).reduce((s, o) => s + o.faceAreaRatio, 0) * 100;
    const maxOutFace = (face: WallFace) =>
      Math.max(0, ...openings.filter((o) => o.face === face).map((o) => o.maxOutreachMm));

    const maxGround =
      openings.length > 0
        ? Math.max(...openings.map((o) => o.maxGroundHeightMm))
        : boxGeo.floorHeightMm + boxGeo.inner.height + boxGeo.thickness.roof;
    const minGround =
      openings.length > 0
        ? Math.min(...openings.map((o) => o.minGroundHeightMm))
        : Math.max(0, boxGeo.floorHeightMm - boxGeo.thickness.floor);

    const geoRow = report.rows.find((r) => r.key === 'geometric');

    return {
      schemeId: scheme.id,
      label: scheme.name,
      isReference: referenceSchemeId ? scheme.id === referenceSchemeId : idx === 0,
      bodyVolumeM3: byKey('body'),
      maxAxisVolumeM3: byKey('max'),
      minAxisVolumeM3: byKey('min'),
      geometricVolumeM3: byKey('geometric'),
      maxCuboidVolumeM3: cuboid.volumeM3,
      targetDeltaGeoM3: geoRow?.deltaM3 ?? null,
      rightOpenAreaM2: sumFaceArea('right'),
      rightFaceRatioPct: sumFaceRatio('right'),
      rightMaxContWidthMm: computeMaxContinuousOpeningWidth(openings, 'right'),
      leftOpenAreaM2: sumFaceArea('left'),
      rearOpenAreaM2: sumFaceArea('rear'),
      rearFaceRatioPct: sumFaceRatio('rear'),
      rearMaxContWidthMm: computeMaxContinuousOpeningWidth(openings, 'rear'),
      maxOutreachRightMm: maxOutFace('right'),
      maxOutreachRearMm: maxOutFace('rear'),
      maxGroundHeightMm: maxGround,
      minGroundHeightMm: minGround,
      doorCount: scheme.doors.length,
      measurementScopeLabel: report.scopeLabel,
    };
  });
}
