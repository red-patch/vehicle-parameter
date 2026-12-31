// 货箱尺寸基准、实测按轴建模、驱动模式预览、整车预览（L 型底盘）与校验（纯 TS，零 Three.js）

import type {
  AxisKey,
  AxisTriple,
  BoxDimensions,
  CargoScheme,
  ChassisPreviewConfig,
  ChassisPreviewResult,
  DriveMode,
  ResolvedBoxGeometry,
  ValidationIssue,
} from './types';

export const DEFAULT_CHASSIS_DIMENSIONS = {
  frontModuleLengthMm: 320,
  frontModuleHeightMm: 1550,
  frontModuleWidthMm: 1850,
  cargoGapMm: 20,
  platformHeightMm: 750,
  platformLengthMm: 3400,
  platformWidthMm: 2000,
  wheelbaseMm: 2500,
  frontOverhangMm: 620,
  wheelRadiusMm: 280,
  wheelWidthMm: 195,
  trackWidthMm: 1620,
  sourceLabel: '默认简化底盘',
};

export function createDefaultChassisPreview(): ChassisPreviewConfig {
  return {
    enabled: false,
    visible: true,
    opacity: 0.15,
    showStandardEnvelope: false,
    chassis: { ...DEFAULT_CHASSIS_DIMENSIONS },
    standardEnvelope: {
      lengthMm: null,
      widthMm: null,
      heightMm: null,
    },
  };
}

export function createDefaultBoxDimensions(
  inner: AxisTriple = { length: 3500, width: 2100, height: 1900 },
): BoxDimensions {
  const thickness = { front: 50, rear: 50, left: 50, right: 50, floor: 50, roof: 50 };
  const outer: AxisTriple = {
    length: inner.length + thickness.front + thickness.rear,
    width: inner.width + thickness.left + thickness.right,
    height: inner.height + thickness.floor + thickness.roof,
  };
  return {
    driveMode: 'inner',
    innerInput: { ...inner },
    outerInput: { ...outer },
    measuredInner: { ...inner },
    measuredOuter: { ...outer },
    modelingBasis: { x: 'inner', y: 'inner', z: 'inner' },
    thickness,
    floorHeightMm: 800,
    compartments: [],
  };
}

/** 按驱动模式与 X/Y/Z 独立 modelingBasis 解析建模几何、残差与物理矛盾 */
export function resolveBoxGeometry(dims: BoxDimensions): ResolvedBoxGeometry {
  const t = dims.thickness;
  const tx = t.front + t.rear;
  const ty = t.left + t.right;
  const tz = t.floor + t.roof;

  const physicalErrors: string[] = [];
  const checkPositive = (label: string, val: number) => {
    if (!Number.isFinite(val) || val <= 0) {
      physicalErrors.push(`${label}必须大于 0 mm`);
    }
  };
  const checkNonNegative = (label: string, val: number) => {
    if (!Number.isFinite(val) || val < 0) {
      physicalErrors.push(`${label}不能为负数`);
    }
  };

  checkNonNegative('前板厚', t.front);
  checkNonNegative('后板厚', t.rear);
  checkNonNegative('左板厚', t.left);
  checkNonNegative('右板厚', t.right);
  checkNonNegative('底板厚', t.floor);
  checkNonNegative('顶板厚', t.roof);
  checkNonNegative('地板离地高', dims.floorHeightMm);

  let inner: AxisTriple;
  let outer: AxisTriple;
  let residuals = { x: 0, y: 0, z: 0 };
  const outerBasisNotices: ResolvedBoxGeometry['outerBasisNotices'] = [];

  if (dims.driveMode === 'inner') {
    inner = { ...dims.innerInput };
    outer = {
      length: inner.length + tx,
      width: inner.width + ty,
      height: inner.height + tz,
    };
    checkPositive('主体内长', inner.length);
    checkPositive('主体内宽', inner.width);
    checkPositive('主体内高', inner.height);
  } else if (dims.driveMode === 'outer') {
    outer = { ...dims.outerInput };
    inner = {
      length: outer.length - tx,
      width: outer.width - ty,
      height: outer.height - tz,
    };
    checkPositive('外长', outer.length);
    checkPositive('外宽', outer.width);
    checkPositive('外高', outer.height);
    if (inner.length <= 0) physicalErrors.push(`外长 (${outer.length}) 不足以容纳前后板厚 (${tx})`);
    if (inner.width <= 0) physicalErrors.push(`外宽 (${outer.width}) 不足以容纳左右板厚 (${ty})`);
    if (inner.height <= 0) physicalErrors.push(`外高 (${outer.height}) 不足以容纳底顶板厚 (${tz})`);
  } else {
    const mi = dims.measuredInner;
    const mo = dims.measuredOuter;
    checkPositive('实测内长', mi.length);
    checkPositive('实测内宽', mi.width);
    checkPositive('实测内高', mi.height);
    checkPositive('实测外长', mo.length);
    checkPositive('实测外宽', mo.width);
    checkPositive('实测外高', mo.height);

    // 物理矛盾拦截：外尺寸 < 内尺寸 或 < 内尺寸 + 单侧板厚
    const checkMeasuredAxis = (
      axisLabel: string,
      mIn: number,
      mOut: number,
      tA: number,
      tB: number,
    ) => {
      if (mOut < mIn) {
        physicalErrors.push(`${axisLabel}物理矛盾：实测外尺寸 (${mOut}) 小于实测内尺寸 (${mIn})`);
      } else if (mOut < mIn + Math.min(tA, tB)) {
        physicalErrors.push(
          `${axisLabel}物理矛盾：实测外尺寸 (${mOut}) 小于实测内尺寸 (${mIn}) 加单侧板厚 (${Math.min(tA, tB)})`,
        );
      }
    };
    checkMeasuredAxis('长度', mi.length, mo.length, t.front, t.rear);
    checkMeasuredAxis('宽度', mi.width, mo.width, t.left, t.right);
    checkMeasuredAxis('高度', mi.height, mo.height, t.floor, t.roof);

    residuals = {
      x: Number((mo.length - mi.length - tx).toFixed(3)),
      y: Number((mo.width - mi.width - ty).toFixed(3)),
      z: Number((mo.height - mi.height - tz).toFixed(3)),
    };

    const resolveAxis = (
      axis: AxisKey,
      axisLabel: string,
      mIn: number,
      mOut: number,
      tSum: number,
    ): [number, number] => {
      const basis = dims.modelingBasis[axis] ?? 'inner';
      if (basis === 'outer') {
        const derivedIn = mOut - tSum;
        if (derivedIn <= 0) {
          physicalErrors.push(`${axisLabel}以外尺寸建模时推导内尺寸非正 (${derivedIn})`);
        }
        if (Math.abs(derivedIn - mIn) > 1e-6) {
          outerBasisNotices.push({
            axis,
            label: axisLabel,
            measuredInnerMm: mIn,
            modeledInnerMm: derivedIn,
          });
        }
        return [Math.max(0, derivedIn), mOut];
      }
      return [mIn, mIn + tSum];
    };

    const [lx, ox] = resolveAxis('x', '长度', mi.length, mo.length, tx);
    const [ly, oy] = resolveAxis('y', '宽度', mi.width, mo.width, ty);
    const [lz, oz] = resolveAxis('z', '高度', mi.height, mo.height, tz);
    inner = { length: lx, width: ly, height: lz };
    outer = { length: ox, width: oy, height: oz };
  }

  const hasResidual =
    Math.abs(residuals.x) > 1e-6 ||
    Math.abs(residuals.y) > 1e-6 ||
    Math.abs(residuals.z) > 1e-6;

  return {
    inner,
    outer,
    thickness: { ...t },
    floorHeightMm: dims.floorHeightMm,
    residuals,
    hasResidual,
    physicalErrors,
    outerBasisNotices,
    innerAabb: {
      minX: 0,
      maxX: inner.length,
      minY: 0,
      maxY: inner.width,
      minZ: 0,
      maxZ: inner.height,
    },
    outerAabb: {
      minX: -t.front,
      maxX: inner.length + t.rear,
      minY: -t.left,
      maxY: inner.width + t.right,
      minZ: -t.floor,
      maxZ: inner.height + t.roof,
    },
  };
}

export interface DriveModePreviewDelta {
  field: string;
  prev: number;
  next: number;
}

/** 切换驱动模式前预览哪些建模数值将发生改变 */
export function previewDriveModeSwitch(
  dims: BoxDimensions,
  targetMode: DriveMode,
): DriveModePreviewDelta[] {
  const before = resolveBoxGeometry(dims);
  const nextDims: BoxDimensions = {
    ...dims,
    driveMode: targetMode,
    innerInput: targetMode === 'inner' ? { ...before.inner } : dims.innerInput,
    outerInput: targetMode === 'outer' ? { ...before.outer } : dims.outerInput,
  };
  const after = resolveBoxGeometry(nextDims);
  const deltas: DriveModePreviewDelta[] = [];
  const check = (field: string, prev: number, next: number) => {
    if (Math.abs(prev - next) > 1e-6) deltas.push({ field, prev, next });
  };
  check('主体内长', before.inner.length, after.inner.length);
  check('主体内宽', before.inner.width, after.inner.width);
  check('主体内高', before.inner.height, after.inner.height);
  check('外长', before.outer.length, after.outer.length);
  check('外宽', before.outer.width, after.outer.width);
  check('外高', before.outer.height, after.outer.height);
  return deltas;
}

/** 计算「整车预览｜L 型底盘」装车定位与标准外廓对照（不修改原方案任何数据） */
export function computeChassisPreview(
  boxGeo: ResolvedBoxGeometry,
  preview: ChassisPreviewConfig,
): ChassisPreviewResult {
  const c = preview.chassis;
  const std = preview.standardEnvelope;

  const boxOuterFrontXMm = c.frontModuleLengthMm + c.cargoGapMm;
  const boxOuterRearXMm = boxOuterFrontXMm + boxGeo.outer.length;
  const platformRearXMm = c.frontModuleLengthMm + c.platformLengthMm;
  const rearOverhangVsPlatformMm = boxOuterRearXMm - platformRearXMm;

  const innerFloorHeightMm = c.platformHeightMm + boxGeo.thickness.floor;
  const boxTopHeightMm = c.platformHeightMm + boxGeo.outer.height;

  const frontAxleXMm = c.frontOverhangMm;
  const rearAxleXMm = c.frontOverhangMm + c.wheelbaseMm;
  const rearWheelEndXMm = rearAxleXMm + c.wheelRadiusMm;
  const wheelOuterWidthMm = c.trackWidthMm + c.wheelWidthMm;

  const combinedLengthMm = Math.max(boxOuterRearXMm, platformRearXMm, rearWheelEndXMm);
  const combinedWidthMm = Math.max(
    boxGeo.outer.width,
    c.platformWidthMm,
    c.frontModuleWidthMm,
    wheelOuterWidthMm,
  );
  const combinedHeightMm = Math.max(boxTopHeightMm, c.frontModuleHeightMm);

  const marginLengthMm =
    std.lengthMm !== null && Number.isFinite(std.lengthMm) ? std.lengthMm - combinedLengthMm : null;
  const marginWidthMm =
    std.widthMm !== null && Number.isFinite(std.widthMm) ? std.widthMm - combinedWidthMm : null;
  const marginHeightMm =
    std.heightMm !== null && Number.isFinite(std.heightMm) ? std.heightMm - combinedHeightMm : null;

  return {
    boxOuterFrontXMm,
    boxOuterRearXMm,
    platformRearXMm,
    rearOverhangVsPlatformMm,
    innerFloorHeightMm,
    boxTopHeightMm,
    combinedLengthMm,
    combinedWidthMm,
    combinedHeightMm,
    marginLengthMm,
    marginWidthMm,
    marginHeightMm,
    exceedLengthMm: marginLengthMm !== null && marginLengthMm < 0 ? -marginLengthMm : 0,
    exceedWidthMm: marginWidthMm !== null && marginWidthMm < 0 ? -marginWidthMm : 0,
    exceedHeightMm: marginHeightMm !== null && marginHeightMm < 0 ? -marginHeightMm : 0,
    frontAxleXMm,
    rearAxleXMm,
  };
}

/** 校验方案：区分阻断错误（error）与允许存草案的告警（warning） */
export function validateScheme(
  scheme: CargoScheme,
  boxGeo: ResolvedBoxGeometry,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const msg of boxGeo.physicalErrors) {
    issues.push({
      id: `box-err-${issues.length}`,
      severity: 'error',
      code: 'BOX_PHYSICAL',
      message: msg,
      objectType: 'box',
      affectedMetrics: ['容积', '净开口', '最大长方体'],
    });
  }

  if (boxGeo.hasResidual) {
    issues.push({
      id: 'box-residual',
      severity: 'warning',
      code: 'MEASURED_RESIDUAL',
      message: `实测尺寸残差：X=${boxGeo.residuals.x} / Y=${boxGeo.residuals.y} / Z=${boxGeo.residuals.z} mm（未静默分摊）`,
      objectType: 'box',
    });
  }

  // 检查双侧飞翼顶板参与宽之和 + 顶中梁宽 ≤ 外宽
  let maxLeftRoof = 0;
  let maxRightRoof = 0;
  for (const door of scheme.doors) {
    if (door.structWidthMm <= 0 || door.structHeightMm <= 0) {
      issues.push({
        id: `door-nonpos-${door.id}`,
        severity: 'error',
        code: 'DOOR_NON_POSITIVE',
        message: `${door.code}「${door.label}」结构开口宽/高必须大于 0`,
        objectId: door.id,
        objectType: 'door',
      });
    }
    const f = door.frame;
    const bottomDeduct = Math.max(0, f.bottomMm, f.sillHeightMm);
    const clearW = door.structWidthMm - f.leftMm - f.rightMm;
    const clearH = door.structHeightMm - f.topMm - bottomDeduct;
    if (clearW <= 0 || clearH <= 0) {
      issues.push({
        id: `door-negclear-${door.id}`,
        severity: 'error',
        code: 'DOOR_NEG_CLEAR',
        message: `${door.code}「${door.label}」扣除门框/门槛后净口非正（${clearW}×${clearH} mm）`,
        objectId: door.id,
        objectType: 'door',
        affectedMetrics: ['净开口面积', '有效通行尺寸'],
      });
    }
    if (door.doorType === 'gullwing') {
      const rp = Math.max(...door.leaves.map((l) => l.roofParticipationMm ?? 0), 0);
      if (door.face === 'left') maxLeftRoof = Math.max(maxLeftRoof, rp);
      if (door.face === 'right') maxRightRoof = Math.max(maxRightRoof, rp);
    }
    for (const leaf of door.leaves) {
      if (leaf.thicknessMm <= 0) {
        issues.push({
          id: `leaf-thick-${leaf.id}`,
          severity: 'error',
          code: 'LEAF_THICKNESS',
          message: `${door.code} 门扇「${leaf.label}」厚度必须大于 0`,
          objectId: leaf.id,
          objectType: 'leaf',
        });
      }
      if (door.doorType !== 'sliding' && door.doorType !== 'roller' && leaf.maxOpenAngleDeg <= 0) {
        issues.push({
          id: `leaf-angle-${leaf.id}`,
          severity: 'error',
          code: 'LEAF_ANGLE',
          message: `${door.code} 门扇「${leaf.label}」最大开启角度必须大于 0°`,
          objectId: leaf.id,
          objectType: 'leaf',
        });
      }
    }
  }

  const roofCenterBeamMinMm = 120;
  if (maxLeftRoof + maxRightRoof > 0 && maxLeftRoof + maxRightRoof + roofCenterBeamMinMm > boxGeo.outer.width) {
    issues.push({
      id: 'gullwing-roof-overlap',
      severity: 'error',
      code: 'GULLWING_ROOF_WIDTH',
      message: `双侧飞翼顶板参与宽之和 (${maxLeftRoof + maxRightRoof} mm) + 顶中梁 (${roofCenterBeamMinMm} mm) 超过外宽 (${boxGeo.outer.width} mm)`,
      objectType: 'door',
    });
  }

  // 内部构件检查
  for (const m of scheme.members) {
    if (m.heightMm <= 0 || m.depthMm <= 0) {
      issues.push({
        id: `member-nonpos-${m.id}`,
        severity: 'error',
        code: 'MEMBER_NON_POSITIVE',
        message: `内部构件「${m.label}」高度或凸深必须大于 0`,
        objectId: m.id,
        objectType: 'member',
      });
    }
    if (m.zBottomMm < 0 || m.zBottomMm + m.heightMm > boxGeo.inner.height) {
      issues.push({
        id: `member-oob-z-${m.id}`,
        severity: 'warning',
        code: 'MEMBER_OOB',
        message: `内部构件「${m.label}」竖向超出主体内高范围`,
        objectId: m.id,
        objectType: 'member',
      });
    }
  }

  return issues;
}
