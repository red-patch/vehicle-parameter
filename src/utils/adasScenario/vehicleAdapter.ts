import type { SheetData } from '../../types';
import type { VehicleSnapshot } from '../../types/adasScenario';
import {
  createPresetVehicle,
  TURNING_PRESETS,
  type FieldSource,
  type TurningPresetId,
} from '../turningGeometry';
import { extractTurningConfigFromAsset } from '../assetGeometryBridge';

export interface LongitudinalQuad {
  lengthM: number;
  wheelbaseM: number;
  frontOverhangM: number;
  rearOverhangM: number;
}

export interface EgoVehicleOverride {
  name?: string;
  sourceVehicleId?: string;
  lengthM?: number;
  widthM?: number;
  wheelbaseM?: number;
  frontOverhangM?: number;
  rearOverhangM?: number;
  minTurningRadiusM?: number;
}

export interface VehicleDiagnostic {
  code:
    | 'INVALID_LONGITUDINAL_QUAD'
    | 'INVALID_WIDTH'
    | 'PARTIAL_QUAD_RECOMPUTED';
  message: string;
  tier: FieldSource;
}

export interface ResolvedEgoVehicle {
  sourceVehicleId?: string;
  name: string;
  lengthM: number;
  widthM: number;
  wheelbaseM: number;
  frontOverhangM: number;
  rearOverhangM: number;
  minTurningRadiusM: number;
  quadSource: FieldSource;
  widthSource: FieldSource;
  diagnostics: VehicleDiagnostic[];
  hasWarning: boolean;
}

export interface VehicleOption {
  id: string;
  label: string;
  group: 'vpw_asset' | 'preset';
  override: EgoVehicleOverride;
}

const INVARIANT_TOL = 1e-6;

export function isValidLongitudinalQuad(q: LongitudinalQuad): boolean {
  if (
    !Number.isFinite(q.lengthM) ||
    !Number.isFinite(q.wheelbaseM) ||
    !Number.isFinite(q.frontOverhangM) ||
    !Number.isFinite(q.rearOverhangM)
  ) {
    return false;
  }
  if (!(q.lengthM > q.wheelbaseM && q.wheelbaseM > 0)) return false;
  if (q.frontOverhangM < 0 || q.rearOverhangM < 0) return false;
  return Math.abs(q.frontOverhangM + q.wheelbaseM + q.rearOverhangM - q.lengthM) <= INVARIANT_TOL;
}

function getDefaultUnmannedCampus(): {
  quad: LongitudinalQuad;
  widthM: number;
  minTurningRadiusM: number;
  name: string;
} {
  const base = createPresetVehicle('unmanned_campus');
  const spec = TURNING_PRESETS.unmanned_campus;
  const lengthM = Number(
    (base.frontOverhangM + base.wheelbaseM + base.rearOverhangM).toFixed(6),
  );
  return {
    name: spec.label,
    quad: {
      lengthM,
      wheelbaseM: base.wheelbaseM,
      frontOverhangM: base.frontOverhangM,
      rearOverhangM: base.rearOverhangM,
    },
    widthM: base.bodyWidthM,
    minTurningRadiusM: spec.redlineWheelOuterM,
  };
}

function hasAnyQuadField(o?: EgoVehicleOverride): boolean {
  if (!o) return false;
  return (
    o.lengthM !== undefined ||
    o.wheelbaseM !== undefined ||
    o.frontOverhangM !== undefined ||
    o.rearOverhangM !== undefined
  );
}

/**
 * Attempts to apply a tier's longitudinal overrides on top of the current valid quad.
 * Per spec §5.1 & R5-01:
 * - Never blindly stitches invalid fields across tiers.
 * - When `rearOverhangM` is NOT explicitly supplied by this tier, recomputes
 *   `rearOverhangM = lengthM - wheelbaseM - frontOverhangM` to absorb residual.
 * - When `rearOverhangM` IS explicitly supplied by this tier, validates the full
 *   quad directly against `Math.abs(fo + wb + ro - L) <= 1e-6`.
 * - On any invariant violation, rejects the entire tier quad and falls back to `prevQuad`.
 */
function applyQuadTier(
  prevQuad: LongitudinalQuad,
  tierOverride: EgoVehicleOverride | undefined,
  tier: FieldSource,
  diagnostics: VehicleDiagnostic[],
): { quad: LongitudinalQuad; accepted: boolean } {
  if (!tierOverride || !hasAnyQuadField(tierOverride)) {
    return { quad: prevQuad, accepted: false };
  }

  const hasL = tierOverride.lengthM !== undefined;
  const hasWb = tierOverride.wheelbaseM !== undefined;
  const hasFo = tierOverride.frontOverhangM !== undefined;
  const hasRo = tierOverride.rearOverhangM !== undefined;

  const lengthM = hasL ? tierOverride.lengthM! : prevQuad.lengthM;
  let wheelbaseM = hasWb ? tierOverride.wheelbaseM! : prevQuad.wheelbaseM;
  let frontOverhangM = hasFo ? tierOverride.frontOverhangM! : prevQuad.frontOverhangM;
  let rearOverhangM = hasRo ? tierOverride.rearOverhangM! : prevQuad.rearOverhangM;

  // Pure length-only override (e.g. estimated tier): derive proportional wb/fo/ro
  if (hasL && !hasWb && !hasFo && !hasRo && Number.isFinite(lengthM) && lengthM > 0) {
    if (tier === 'estimated') {
      wheelbaseM = Number((0.62 * lengthM).toFixed(6));
      frontOverhangM = Number((0.18 * lengthM).toFixed(6));
      rearOverhangM = Number((lengthM - wheelbaseM - frontOverhangM).toFixed(6));
    } else {
      rearOverhangM = Number((lengthM - wheelbaseM - frontOverhangM).toFixed(6));
    }
  } else if (!hasRo) {
    // R5-01: only absorb residual into rearOverhangM when ro was not explicitly specified
    rearOverhangM = Number((lengthM - wheelbaseM - frontOverhangM).toFixed(6));
  }

  const candidate: LongitudinalQuad = {
    lengthM,
    wheelbaseM,
    frontOverhangM,
    rearOverhangM,
  };

  if (isValidLongitudinalQuad(candidate)) {
    return { quad: candidate, accepted: true };
  }

  diagnostics.push({
    code: 'INVALID_LONGITUDINAL_QUAD',
    tier,
    message: `层级 ${tier} 的纵向四元组（L=${lengthM}, wb=${wheelbaseM}, fo=${frontOverhangM}, ro=${rearOverhangM}）违反物理不变量，已整组回退至上一有效层级`,
  });
  return { quad: prevQuad, accepted: false };
}

/**
 * 4-tier vehicle adapter (`manual` > `asset` > `estimated` > `unmanned_campus`)
 * with atomic longitudinal quad validation and physical invariant checks.
 */
export function resolveEgoVehicle(options: {
  manual?: EgoVehicleOverride;
  asset?: EgoVehicleOverride;
  estimated?: EgoVehicleOverride;
}): ResolvedEgoVehicle {
  const diagnostics: VehicleDiagnostic[] = [];
  const base = getDefaultUnmannedCampus();

  let quad: LongitudinalQuad = base.quad;
  let quadSource: FieldSource = 'estimated';
  let widthM = base.widthM;
  let widthSource: FieldSource = 'estimated';
  let minTurningRadiusM = base.minTurningRadiusM;
  let name = base.name;
  let sourceVehicleId: string | undefined;

  const tiers: Array<{ tier: FieldSource; data?: EgoVehicleOverride }> = [
    { tier: 'estimated', data: options.estimated },
    { tier: 'asset', data: options.asset },
    { tier: 'manual', data: options.manual },
  ];

  for (const { tier, data } of tiers) {
    if (!data) continue;
    if (data.name) name = data.name;
    if (data.sourceVehicleId) sourceVehicleId = data.sourceVehicleId;
    if (
      data.minTurningRadiusM !== undefined &&
      Number.isFinite(data.minTurningRadiusM) &&
      data.minTurningRadiusM > 0
    ) {
      minTurningRadiusM = data.minTurningRadiusM;
    }

    if (data.widthM !== undefined) {
      if (Number.isFinite(data.widthM) && data.widthM > 0) {
        widthM = data.widthM;
        widthSource = tier;
      } else {
        diagnostics.push({
          code: 'INVALID_WIDTH',
          tier,
          message: `层级 ${tier} 的车宽 widthM=${data.widthM} 非法，已回退上一有效层级`,
        });
      }
    }

    const res = applyQuadTier(quad, data, tier, diagnostics);
    if (res.accepted) {
      quad = res.quad;
      quadSource = tier;
    }
  }

  return {
    sourceVehicleId,
    name,
    lengthM: quad.lengthM,
    widthM,
    wheelbaseM: quad.wheelbaseM,
    frontOverhangM: quad.frontOverhangM,
    rearOverhangM: quad.rearOverhangM,
    minTurningRadiusM,
    quadSource,
    widthSource,
    diagnostics,
    hasWarning: diagnostics.length > 0,
  };
}

export function extractEgoOverrideFromSheet(
  sheet: SheetData,
  productName?: string,
): EgoVehicleOverride {
  const extracted = extractTurningConfigFromAsset(sheet, { productName });
  const input = extracted.input;
  const lengthM = Number(
    (input.frontOverhangM + input.wheelbaseM + input.rearOverhangM).toFixed(3),
  );
  return {
    sourceVehicleId: extracted.sourceAssetKey,
    name: input.name,
    lengthM,
    widthM: input.bodyWidthM,
    wheelbaseM: input.wheelbaseM,
    frontOverhangM: input.frontOverhangM,
    rearOverhangM: input.rearOverhangM,
    minTurningRadiusM: extracted.nominalTurningRadiusM ?? undefined,
  };
}

export function buildVehicleOptions(
  assetFiles: readonly SheetData[],
  uploadedFiles: readonly SheetData[] = [],
): VehicleOption[] {
  const options: VehicleOption[] = [];
  const seenKeys = new Set<string>();

  const appendSheets = (sheets: readonly SheetData[]) => {
    for (const sheet of sheets) {
      const products = Array.from(
        new Set(sheet.data.map((row) => row.productName || sheet.fileName)),
      );
      for (const prod of products) {
        const key = `${sheet.fileName}::${prod}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const override = extractEgoOverrideFromSheet(sheet, prod);
        options.push({
          id: key,
          label: `${override.name}（${override.lengthM?.toFixed(2)}×${override.widthM?.toFixed(2)}m）`,
          group: 'vpw_asset',
          override,
        });
      }
    }
  };

  appendSheets(assetFiles);
  appendSheets(uploadedFiles);

  const presetIds: TurningPresetId[] = ['unmanned_campus', 'unmanned_urban', 'mid_van', 'large_van'];
  for (const pid of presetIds) {
    const spec = TURNING_PRESETS[pid];
    const d = spec.defaults;
    const lengthM = Number((d.frontOverhangM + d.wheelbaseM + d.rearOverhangM).toFixed(3));
    options.push({
      id: `turning-preset::${pid}`,
      label: `${spec.label}（${lengthM.toFixed(2)}×${d.bodyWidthM.toFixed(2)}m）`,
      group: 'preset',
      override: {
        sourceVehicleId: `turning-preset::${pid}`,
        name: spec.label,
        lengthM,
        widthM: d.bodyWidthM,
        wheelbaseM: d.wheelbaseM,
        frontOverhangM: d.frontOverhangM,
        rearOverhangM: d.rearOverhangM,
        minTurningRadiusM: spec.redlineWheelOuterM,
      },
    });
  }

  return options;
}

export function toVehicleSnapshot(resolved: ResolvedEgoVehicle): VehicleSnapshot {
  return {
    sourceVehicleId: resolved.sourceVehicleId,
    name: resolved.name,
    lengthM: resolved.lengthM,
    widthM: resolved.widthM,
    wheelbaseM: resolved.wheelbaseM,
    frontOverhangM: resolved.frontOverhangM,
    rearOverhangM: resolved.rearOverhangM,
    minTurningRadiusM: resolved.minTurningRadiusM,
  };
}
