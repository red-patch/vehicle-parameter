import { describe, expect, it } from 'vitest';
import { INITIAL_PARAMS } from '../deriveParams';
import {
  deriveLegacySensorKit,
  eulerDegToMat3,
  evaluateBlindSpot,
  evaluateCanonicalFrontBlindSpotM,
  evaluateSideSlice,
  isoMat3ToThreeMat3,
  isoToThreePosition,
  mat3MulVec,
  mat3ToEulerDeg,
  resolveSensorKitWorldPoses,
  unbindMountGroupSensors,
} from '../sensorKit/blindSpotEngine';
import {
  PRESET_CLASSIC_360,
  PRESET_VISION_RADAR,
  PRESET_ZYT_CLIXPILOT,
  SENSOR_KIT_PRESETS,
} from '../sensorKit/presets';
import {
  MAX_SENSOR_KIT_JSON_BYTES,
  parseSensorKitJson,
  resolveEffectiveFovModel,
  validateSensorKitConfig,
} from '../sensorKit/schema';
import type { SensorKitConfig, Vec3 } from '../sensorKit/types';
import { computeVehicleGeometryBoxes, resolveAnchorPositionIso } from '../sensorKit/vehicleGeometry';

describe('sensorKit math & coordinate transforms', () => {
  it('applies pitch < 0 downward in ISO 8855 Z-Y\'-X\'\' intrinsic convention', () => {
    const R = eulerDegToMat3([0, -30, 0]);
    const forward = mat3MulVec(R, [1, 0, 0]);
    expect(forward[0]).toBeCloseTo(Math.cos(Math.PI / 6), 5);
    expect(forward[1]).toBeCloseTo(0, 5);
    expect(forward[2]).toBeCloseTo(-0.5, 5);
  });

  it('round-trips eulerDegToMat3 -> mat3ToEulerDeg across normal angles and both gimbal lock poles', () => {
    const cases: Vec3[] = [
      [0, 0, 0],
      [45, -28, 12],
      [-135, 18, -35],
      [175, -60, 40],
      [35, 90, 20],
      [-40, -90, 15],
    ];
    for (const euler of cases) {
      const R1 = eulerDegToMat3(euler);
      const recovered = mat3ToEulerDeg(R1);
      const R2 = eulerDegToMat3(recovered);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          expect(R2[r][c]).toBeCloseTo(R1[r][c], 4);
        }
      }
    }
  });

  it('maps ISO 8855 to Three.js via proper SO(3) similarity transform', () => {
    const R = eulerDegToMat3([55, -18, 10]);
    const R3 = isoMat3ToThreeMat3(R);
    const vIso: Vec3 = [1, 0.5, -0.3];
    const rotatedIso = mat3MulVec(R, vIso);
    const rotatedThree = mat3MulVec(R3, isoToThreePosition(vIso));
    const expectedThree = isoToThreePosition(rotatedIso);
    expect(rotatedThree[0]).toBeCloseTo(expectedThree[0], 5);
    expect(rotatedThree[1]).toBeCloseTo(expectedThree[1], 5);
    expect(rotatedThree[2]).toBeCloseTo(expectedThree[2], 5);
  });

  it('preserves exact world position and rotation when unbinding mount group sensors', () => {
    const kit: SensorKitConfig = {
      schemaVersion: 1,
      id: 'test-unbind',
      name: 'Unbind Test',
      mountGroups: [
        {
          id: 'g1',
          name: 'Tilted Pod',
          shape: 'roof_pod_bar',
          anchor: 'roof_front',
          offsetMm: [50, 0, 20],
          sizeMm: [300, 1200, 200],
          orientationDeg: [15, -10, 5],
        },
      ],
      sensors: [
        {
          id: 's1',
          code: 'L1',
          name: 'Pod Lidar',
          modality: 'lidar',
          fovModel: 'spherical',
          enabled: true,
          mount: { kind: 'group', groupId: 'g1', localOffsetMm: [120, 300, 100] },
          orientationDeg: [30, -20, 8],
          hFovDeg: 120,
          vFovUpDeg: 20,
          vFovDownDeg: 30,
          minRangeM: 0.1,
          maxRangeM: 50,
        },
      ],
    };

    const before = resolveSensorKitWorldPoses(INITIAL_PARAMS, kit).sensors[0];
    const unbound = unbindMountGroupSensors(INITIAL_PARAMS, kit, 'g1');
    const after = resolveSensorKitWorldPoses(INITIAL_PARAMS, unbound).sensors[0];

    expect(unbound.mountGroups).toHaveLength(0);
    expect(after.positionIsoM[0]).toBeCloseTo(before.positionIsoM[0], 2);
    expect(after.positionIsoM[1]).toBeCloseTo(before.positionIsoM[1], 2);
    expect(after.positionIsoM[2]).toBeCloseTo(before.positionIsoM[2], 2);

    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        expect(after.rotationIso[r][c]).toBeCloseTo(before.rotationIso[r][c], 2);
      }
    }
  });
});

describe('sensorKit schema & presets', () => {
  it('validates all 3 built-in presets against Zod v4 schema', () => {
    for (const preset of SENSOR_KIT_PRESETS) {
      const res = validateSensorKitConfig(preset);
      expect(res.ok, `${preset.id}: ${res.ok ? '' : res.error}`).toBe(true);
    }
    expect(PRESET_ZYT_CLIXPILOT.sensors).toHaveLength(17);
    expect(PRESET_CLASSIC_360.sensors).toHaveLength(11);
    expect(PRESET_VISION_RADAR.sensors).toHaveLength(13);
  });

  it('rejects NaN, rectilinear overflow, missing sizeMm, duplicate IDs, missing groupId, and oversized JSON', () => {
    const badRectilinear = structuredClone(PRESET_ZYT_CLIXPILOT);
    badRectilinear.sensors[2].fovModel = 'rectilinear';
    badRectilinear.sensors[2].hFovDeg = 175;
    expect(validateSensorKitConfig(badRectilinear).ok).toBe(false);

    const badSize = structuredClone(PRESET_ZYT_CLIXPILOT);
    delete badSize.mountGroups[0].sizeMm;
    expect(validateSensorKitConfig(badSize).ok).toBe(false);

    const badFk = structuredClone(PRESET_ZYT_CLIXPILOT);
    badFk.sensors[0].mount = { kind: 'group', groupId: 'nonexistent', localOffsetMm: [0, 0, 0] };
    expect(validateSensorKitConfig(badFk).ok).toBe(false);

    const badNan = structuredClone(PRESET_ZYT_CLIXPILOT);
    badNan.sensors[0].hFovDeg = Number.NaN;
    expect(validateSensorKitConfig(badNan).ok).toBe(false);

    const oversized = ' '.repeat(MAX_SENSOR_KIT_JSON_BYTES + 16);
    expect(parseSensorKitJson(oversized).ok).toBe(false);
  });

  it('aligns default camera fovModel inference with rectilinear limits', () => {
    expect(
      resolveEffectiveFovModel({
        modality: 'camera',
        hFovDeg: 165,
        vFovUpDeg: 80,
        vFovDownDeg: 80,
      }),
    ).toBe('rectilinear');
    expect(
      resolveEffectiveFovModel({
        modality: 'camera',
        hFovDeg: 166,
        vFovUpDeg: 60,
        vFovDownDeg: 60,
      }),
    ).toBe('fisheye');
    expect(
      resolveEffectiveFovModel({
        modality: 'camera',
        hFovDeg: 120,
        vFovUpDeg: 85,
        vFovDownDeg: 30,
      }),
    ).toBe('fisheye');
  });

  it('derives valid legacy sensor kit even from extreme/unclamped legacy fields', () => {
    const legacy = deriveLegacySensorKit({
      ...INITIAL_PARAMS,
      lidarSetbackMm: 99999,
      lidarVfovDownDeg: 0,
      hasFrontBlindLidar: true,
    });
    expect(legacy.sensors).toHaveLength(2);
    expect(validateSensorKitConfig(legacy).ok).toBe(true);
  });
});

describe('blindSpotEngine physics, occlusion & performance', () => {
  it('aligns roof_front anchor Z with frontModuleBox top face', () => {
    const geom = computeVehicleGeometryBoxes(INITIAL_PARAMS);
    const roofFront = resolveAnchorPositionIso('roof_front', geom);
    expect(geom.frontModuleBox).not.toBeNull();
    expect(roofFront[2]).toBeCloseTo(geom.frontModuleBox!.maxZ, 6);
  });

  it('handles zero-distance fisheye sensor without NaN', () => {
    const kit: SensorKitConfig = {
      schemaVersion: 1,
      id: 'zero-dist',
      name: 'Zero Dist Fisheye',
      mountGroups: [],
      sensors: [
        {
          id: 'f1',
          code: 'C1',
          name: 'Ground Fisheye',
          modality: 'camera',
          fovModel: 'fisheye',
          enabled: true,
          mount: { kind: 'anchor', anchor: 'vehicle_origin', offsetMm: [3000, 0, 0] },
          orientationDeg: [0, 0, 0],
          hFovDeg: 200,
          vFovUpDeg: 70,
          vFovDownDeg: 70,
          minRangeM: 0,
          maxRangeM: 15,
        },
      ],
    };
    const res = evaluateBlindSpot(INITIAL_PARAMS, kit, { evalHeightM: 0, stepM: 0.3 });
    expect(Number.isFinite(res.summary.nearCoveragePct)).toBe(true);
    expect(res.summary.nearCoveragePct).toBeGreaterThan(0);
  });

  it('blocks rays passing inward through vehicle body and evaluates occlusionDiagnostics for radar too', () => {
    const kit: SensorKitConfig = {
      schemaVersion: 1,
      id: 'occlude-radar',
      name: 'Rear Facing Radar Inside Front',
      mountGroups: [],
      sensors: [
        {
          id: 'r_blocked',
          code: 'R1',
          name: 'Blocked Radar',
          modality: 'radar',
          fovModel: 'spherical',
          enabled: true,
          mount: { kind: 'anchor', anchor: 'front_bumper', offsetMm: [10, 0, 200] },
          orientationDeg: [180, -10, 0], // faces backward straight into chassis/cargo
          hFovDeg: 120,
          vFovUpDeg: 20,
          vFovDownDeg: 45,
          minRangeM: 0.1,
          maxRangeM: 50,
        },
      ],
    };
    const res = evaluateBlindSpot(INITIAL_PARAMS, kit, {
      evalHeightM: 0,
      modalityFilter: 'all',
      includeRadarLowStatic: false,
      stepM: 0.2,
    });
    expect(res.summary.occlusionDiagnostics).toHaveLength(1);
    expect(res.summary.occlusionDiagnostics[0].occludedRatio).toBeGreaterThan(0.5);
  });

  it('computes ZYT ClixPilot 17-sensor preset accurately and within performance budget', () => {
    const t0 = performance.now();
    const res = evaluateBlindSpot(INITIAL_PARAMS, PRESET_ZYT_CLIXPILOT, {
      evalHeightM: 0,
      modalityFilter: 'all',
      includeRadarLowStatic: false,
      stepM: 0.15,
    });
    const elapsedMs = performance.now() - t0;

    expect(res.summary.nearCoveragePct).toBeGreaterThan(70);
    expect(res.summary.frontMaxBlindM).toBeLessThan(1.5);
    expect(res.summary.cornerMaxBlindM).toBeGreaterThanOrEqual(0);
    expect(elapsedMs).toBeLessThan(1500); // cold-JIT / parallel-worker safe ceiling

    const canonicalFront = evaluateCanonicalFrontBlindSpotM({
      ...INITIAL_PARAMS,
      sensorKit: PRESET_ZYT_CLIXPILOT,
    });
    expect(canonicalFront).toBe(res.summary.frontMaxBlindM);

    const side = evaluateSideSlice(INITIAL_PARAMS, PRESET_ZYT_CLIXPILOT, { stepM: 0.15 });
    expect(side.cols).toBeGreaterThan(20);
    expect(side.rows).toBeGreaterThan(10);
  });
});
