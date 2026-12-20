// 通用多传感器套件 Zod v4 校验契约与跨字段不变量。

import { z } from 'zod';
import type { SensorFovModel, SensorKitConfig, SensorModality, SensorNode } from './types';

export const MAX_MOUNT_GROUPS = 16;
export const MAX_SENSORS = 48;
export const MAX_SENSOR_KIT_JSON_BYTES = 256 * 1024;
export const RECTILINEAR_MAX_HFOV_DEG = 165;
export const RECTILINEAR_MAX_VFOV_HALF_DEG = 80;

export function resolveEffectiveFovModel(
  sensor: Pick<SensorNode, 'modality' | 'fovModel' | 'hFovDeg' | 'vFovUpDeg' | 'vFovDownDeg'>,
): SensorFovModel {
  if (sensor.fovModel) return sensor.fovModel;
  if (sensor.modality === 'lidar' || sensor.modality === 'radar') return 'spherical';
  if (
    sensor.hFovDeg > RECTILINEAR_MAX_HFOV_DEG ||
    sensor.vFovUpDeg > RECTILINEAR_MAX_VFOV_HALF_DEG ||
    sensor.vFovDownDeg > RECTILINEAR_MAX_VFOV_HALF_DEG
  ) {
    return 'fisheye';
  }
  return 'rectilinear';
}

export function resolveDetectsLowStatic(
  sensor: Pick<SensorNode, 'modality' | 'detectsLowStatic'>,
): boolean {
  if (typeof sensor.detectsLowStatic === 'boolean') return sensor.detectsLowStatic;
  return sensor.modality !== 'radar';
}

const vec3Schema = z.tuple([z.number(), z.number(), z.number()]);

const positiveSizeMmSchema = z.tuple([
  z.number().positive(),
  z.number().positive(),
  z.number().positive(),
]);

const sensorModalitySchema: z.ZodType<SensorModality> = z.enum(['lidar', 'camera', 'radar']);

const sensorFovModelSchema: z.ZodType<SensorFovModel> = z.enum([
  'spherical',
  'rectilinear',
  'fisheye',
]);

const sensorMountAnchorSchema = z.enum([
  'roof_front',
  'roof_center',
  'roof_rear',
  'front_bumper',
  'rear_bumper',
  'side_left_top',
  'side_right_top',
  'vehicle_origin',
]);

const sensorMountGroupShapeSchema = z.enum(['roof_pod_bar', 'roof_dome', 'bracket', 'none']);

export const sensorMountGroupSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(80),
    shape: sensorMountGroupShapeSchema,
    anchor: sensorMountAnchorSchema,
    offsetMm: vec3Schema,
    sizeMm: positiveSizeMmSchema.optional(),
    orientationDeg: vec3Schema.optional(),
  })
  .superRefine((group, ctx) => {
    if (group.shape !== 'none' && !group.sizeMm) {
      ctx.addIssue({
        code: 'custom',
        path: ['sizeMm'],
        message: '实体载体（shape !== "none"）必须提供正值 sizeMm [L, W, H]',
      });
    }
  });

const sensorMountBindingSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('group'),
    groupId: z.string().trim().min(1).max(64),
    localOffsetMm: vec3Schema,
  }),
  z.object({
    kind: z.literal('anchor'),
    anchor: sensorMountAnchorSchema,
    offsetMm: vec3Schema,
  }),
]);

export const sensorNodeSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    code: z.string().trim().min(1).max(24),
    name: z.string().trim().min(1).max(80),
    modality: sensorModalitySchema,
    fovModel: sensorFovModelSchema.optional(),
    detectsLowStatic: z.boolean().optional(),
    enabled: z.boolean(),
    mount: sensorMountBindingSchema,
    orientationDeg: vec3Schema,
    hFovDeg: z.number().gt(0).lte(360),
    vFovUpDeg: z.number().gte(0).lte(90),
    vFovDownDeg: z.number().gte(0).lte(90),
    minRangeM: z.number().gte(0).lt(500),
    maxRangeM: z.number().gt(0).lte(500),
    specNote: z.string().max(240).optional(),
  })
  .superRefine((node, ctx) => {
    const vSum = node.vFovUpDeg + node.vFovDownDeg;
    if (vSum <= 0 || vSum > 180) {
      ctx.addIssue({
        code: 'custom',
        path: ['vFovDownDeg'],
        message: '垂直视场角上下之和必须满足 0 < vFovUpDeg + vFovDownDeg <= 180',
      });
    }
    if (node.minRangeM >= node.maxRangeM) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxRangeM'],
        message: '有效测距必须满足 minRangeM < maxRangeM',
      });
    }
    const effectiveModel = resolveEffectiveFovModel(node);
    if (effectiveModel === 'rectilinear') {
      if (node.hFovDeg > RECTILINEAR_MAX_HFOV_DEG) {
        ctx.addIssue({
          code: 'custom',
          path: ['hFovDeg'],
          message: `rectilinear 针孔模型要求 hFovDeg <= ${RECTILINEAR_MAX_HFOV_DEG}°`,
        });
      }
      if (node.vFovUpDeg > RECTILINEAR_MAX_VFOV_HALF_DEG) {
        ctx.addIssue({
          code: 'custom',
          path: ['vFovUpDeg'],
          message: `rectilinear 针孔模型要求 vFovUpDeg <= ${RECTILINEAR_MAX_VFOV_HALF_DEG}°`,
        });
      }
      if (node.vFovDownDeg > RECTILINEAR_MAX_VFOV_HALF_DEG) {
        ctx.addIssue({
          code: 'custom',
          path: ['vFovDownDeg'],
          message: `rectilinear 针孔模型要求 vFovDownDeg <= ${RECTILINEAR_MAX_VFOV_HALF_DEG}°`,
        });
      }
    }
  });

export const sensorKitConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(80),
    vendorTag: z.string().max(64).optional(),
    summary: z.string().max(240).optional(),
    mountGroups: z.array(sensorMountGroupSchema).max(MAX_MOUNT_GROUPS),
    sensors: z.array(sensorNodeSchema).max(MAX_SENSORS),
  })
  .superRefine((kit, ctx) => {
    const groupIds = new Set<string>();
    const allIds = new Set<string>();

    kit.mountGroups.forEach((g, idx) => {
      if (allIds.has(g.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['mountGroups', idx, 'id'],
          message: `重复的载体 ID: ${g.id}`,
        });
      }
      allIds.add(g.id);
      groupIds.add(g.id);
    });

    kit.sensors.forEach((s, idx) => {
      if (allIds.has(s.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sensors', idx, 'id'],
          message: `重复的传感器 ID: ${s.id}`,
        });
      }
      allIds.add(s.id);

      if (s.mount.kind === 'group' && !groupIds.has(s.mount.groupId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sensors', idx, 'mount', 'groupId'],
          message: `引用的载体 ID 不存在: ${s.mount.groupId}`,
        });
      }
    });
  });

export interface SensorKitParseResult {
  ok: true;
  data: SensorKitConfig;
}

export interface SensorKitParseError {
  ok: false;
  error: string;
}

export function validateSensorKitConfig(
  raw: unknown,
): SensorKitParseResult | SensorKitParseError {
  const parsed = sensorKitConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const path = first?.path?.length ? `${first.path.join('.')}: ` : '';
    return {
      ok: false,
      error: `${path}${first?.message ?? '传感器套件格式校验失败'}`,
    };
  }
  return { ok: true, data: parsed.data as SensorKitConfig };
}

export function parseSensorKitJson(
  jsonText: string,
): SensorKitParseResult | SensorKitParseError {
  const byteLength = new TextEncoder().encode(jsonText).length;
  if (byteLength > MAX_SENSOR_KIT_JSON_BYTES) {
    return {
      ok: false,
      error: `JSON 文件体积超过上限（最大 ${Math.round(MAX_SENSOR_KIT_JSON_BYTES / 1024)} KB）`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 语法错误: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return validateSensorKitConfig(parsed);
}
