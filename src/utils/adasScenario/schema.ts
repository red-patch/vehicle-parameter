import { z } from 'zod';

/**
 * Pure self-contained leaf module for ADAS Scenario Scene DSL v1.
 * Shared by both the VPW desktop renderer and `vpw-mcp` server.
 * Zero relative imports, zero DOM/React/Tauri dependencies, zero TS `enum`.
 */

export const ADAS_SCENE_SCHEMA_VERSION = 1 as const;
export const ADAS_BUNDLE_VERSION = 1 as const;

export const MAX_SINGLE_ASSET_BYTES = 10 * 1024 * 1024; // 10 MiB decoded
export const MAX_TOTAL_ASSETS_BYTES = 20 * 1024 * 1024; // 20 MiB decoded
export const MAX_BUNDLE_JSON_BYTES = 30 * 1024 * 1024;  // 30 MiB raw JSON

export const SCENARIO_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const ASSET_FILENAME_REGEX =
  /^(?!\.)(?!.*\.\.)[a-z0-9][a-z0-9._-]{0,127}\.(png|jpg|jpeg|webp)$/;

const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

export function isWindowsReservedName(name: string): boolean {
  return WINDOWS_RESERVED_NAMES.has(name.toLowerCase());
}

export function isValidScenarioId(id: string): boolean {
  return SCENARIO_ID_REGEX.test(id) && !isWindowsReservedName(id);
}

export function isPresetScenarioId(id: string): boolean {
  return id.startsWith('preset-');
}

/**
 * Iteratively strips leading `preset-` prefixes to prevent `preset-preset-foo` bypasses.
 */
export function stripPresetPrefix(id: string): string {
  let current = id.trim().toLowerCase();
  while (current.startsWith('preset-')) {
    current = current.slice('preset-'.length);
  }
  return current;
}

/**
 * Normalizes a candidate user scenario ID: strips leading `preset-` prefixes and
 * re-validates against the strict ID regex and Windows reserved device names.
 * Returns `null` if the resulting ID is still invalid.
 */
export function sanitizeUserScenarioId(rawId: string): string | null {
  const stripped = stripPresetPrefix(rawId);
  return isValidScenarioId(stripped) ? stripped : null;
}

export function normalizeAssetFileName(fileName: string): string {
  return fileName.trim().toLowerCase();
}

export function isValidAssetFileName(fileName: string): boolean {
  const normalized = normalizeAssetFileName(fileName);
  if (!ASSET_FILENAME_REGEX.test(normalized)) {
    return false;
  }
  const dotIdx = normalized.indexOf('.');
  const stem = dotIdx === -1 ? normalized : normalized.slice(0, dotIdx);
  return !isWindowsReservedName(stem);
}

const FiniteNumberSchema = z.number().finite();

export const ScenarioIdSchema = z
  .string()
  .refine(isValidScenarioId, {
    message:
      '场景 ID 仅允许小写字母、数字、连字符或下划线（1-64位，首字符为字母或数字），且不能为 Windows 保留设备名',
  });

export const AssetFileNameSchema = z
  .string()
  .refine(isValidAssetFileName, {
    message:
      '资产文件名仅允许小写字母、数字、点、下划线或连字符，须以 .png/.jpg/.jpeg/.webp 结尾，禁止路径穿越与 Windows 保留名',
  });

export const NumericValueSchema = z.union([
  FiniteNumberSchema,
  z.object({ $param: z.string().min(1) }).strict(),
  z.object({ $expr: z.string().min(1) }).strict(),
]);

export const Point2DSchema = z
  .object({
    x: NumericValueSchema,
    y: NumericValueSchema,
  })
  .strict();

export const Pose2DSchema = z
  .object({
    x: NumericValueSchema,
    y: NumericValueSchema,
    headingDeg: NumericValueSchema,
  })
  .strict();

export const VisibilityConditionSchema = z
  .object({
    paramKey: z.string().min(1),
    equals: z.union([z.string(), FiniteNumberSchema, z.boolean()]),
  })
  .strict();

const PrimitiveBaseFields = {
  id: z.string().min(1),
  label: z.string().optional(),
  visibleWhen: VisibilityConditionSchema.optional(),
};

export const ScenarioCategorySchema = z.enum([
  'parking',
  'intersection',
  'roundabout',
  'narrow_road',
  'mapping',
  'odd_special',
]);

export const ThresholdLevelSchema = z.enum(['pass', 'warn', 'fail']);

export const ThresholdConditionSchema = z.discriminatedUnion('op', [
  z
    .object({
      metricKey: z.string().min(1),
      op: z.literal('<='),
      value: FiniteNumberSchema,
      epsilon: FiniteNumberSchema.positive().optional(),
    })
    .strict(),
  z
    .object({
      metricKey: z.string().min(1),
      op: z.literal('>='),
      value: FiniteNumberSchema,
      epsilon: FiniteNumberSchema.positive().optional(),
    })
    .strict(),
  z
    .object({
      metricKey: z.string().min(1),
      op: z.literal('<'),
      value: FiniteNumberSchema,
      epsilon: FiniteNumberSchema.positive().optional(),
    })
    .strict(),
  z
    .object({
      metricKey: z.string().min(1),
      op: z.literal('>'),
      value: FiniteNumberSchema,
      epsilon: FiniteNumberSchema.positive().optional(),
    })
    .strict(),
  z
    .object({
      metricKey: z.string().min(1),
      op: z.literal('=='),
      value: FiniteNumberSchema,
      epsilon: FiniteNumberSchema.positive().optional(),
    })
    .strict(),
  z
    .object({
      metricKey: z.string().min(1),
      op: z.literal('between'),
      value: z.tuple([FiniteNumberSchema, FiniteNumberSchema]),
      inclusive: z.tuple([z.boolean(), z.boolean()]).optional(),
    })
    .strict()
    .refine((c) => c.value[0] <= c.value[1], {
      message: 'between 条件要求 value[0] <= value[1]',
      path: ['value'],
    }),
]);

export const ThresholdRuleSchema = z
  .object({
    id: z.string().min(1),
    score: FiniteNumberSchema,
    level: ThresholdLevelSchema,
    text: z.string().min(1),
    when: z
      .object({
        all: z.array(ThresholdConditionSchema).min(1).optional(),
        any: z.array(ThresholdConditionSchema).min(1).optional(),
      })
      .strict()
      .refine((w) => (w.all && w.all.length > 0) || (w.any && w.any.length > 0), {
        message: '规则 when 必须至少包含一个非空 all 或非空 any 条件列表',
      }),
  })
  .strict();

export const ThresholdGroupSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    matchMode: z.enum(['first_match', 'highest_score']),
    rules: z.array(ThresholdRuleSchema),
    fallback: z
      .object({
        score: FiniteNumberSchema,
        level: ThresholdLevelSchema,
        text: z.string().min(1),
      })
      .strict(),
  })
  .strict();

const RoadArmSchema = z
  .object({
    angleDeg: FiniteNumberSchema,
    lanesIn: z.number().int().min(0),
    lanesOut: z.number().int().min(0),
    laneWidthM: NumericValueSchema,
    lengthM: NumericValueSchema,
    label: z.string().optional(),
  })
  .strict();

export const RoadPrimitiveSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('straight'),
      start: Point2DSchema,
      end: Point2DSchema,
      lanesForward: z.number().int().min(0),
      lanesBackward: z.number().int().min(0),
      laneWidthM: NumericValueSchema,
      divider: z.enum(['dashed', 'solid', 'double_solid', 'none']).optional(),
    })
    .strict()
    .refine((r) => r.lanesForward + r.lanesBackward >= 1, {
      message: '直道至少需要 1 条车道',
      path: ['lanesForward'],
    }),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('intersection'),
      center: Point2DSchema,
      arms: z.array(RoadArmSchema).min(2),
      cornerRadiusM: NumericValueSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('roundabout'),
      center: Point2DSchema,
      islandRadiusM: NumericValueSchema,
      laneCount: z.number().int().min(1),
      laneWidthM: NumericValueSchema,
      arms: z.array(RoadArmSchema).min(2),
    })
    .strict()
    .refine(
      (r) => typeof r.islandRadiusM !== 'number' || r.islandRadiusM > 0,
      {
        message: '环岛中心岛半径 islandRadiusM 必须大于 0',
        path: ['islandRadiusM'],
      },
    ),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('curve'),
      controlPoints: z.array(Point2DSchema).min(3),
      widthM: NumericValueSchema,
      dashedCenterline: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('zone'),
      zoneKind: z.enum([
        'fence',
        'reverse_area',
        'hd_map_boundary',
        'puddle',
        'no_parking',
      ]),
      points: z.array(Point2DSchema).min(3),
      style: z.enum(['dashed', 'hatched', 'filled']).optional(),
    })
    .strict(),
]);

export const FacilityPrimitiveSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('parkingBay'),
      center: Point2DSchema,
      headingDeg: NumericValueSchema,
      lengthM: NumericValueSchema,
      widthM: NumericValueSchema,
      bayType: z.enum(['perpendicular', 'parallel', 'angled']),
      entryDirection: z.enum(['head_in', 'tail_in']).optional(),
      occupied: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('poi'),
      position: Point2DSchema,
      variant: z.enum(['primary', 'fallback', 'candidate']).optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('signal'),
      position: Point2DSchema,
      headingDeg: FiniteNumberSchema,
      state: z.enum(['red', 'yellow', 'green', 'flashing_yellow', 'off']),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('gate'),
      pivot: Point2DSchema,
      lengthM: NumericValueSchema,
      headingDeg: FiniteNumberSchema,
      state: z.enum(['open', 'closed']),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('stopLine'),
      start: Point2DSchema,
      end: Point2DSchema,
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('crosswalk'),
      center: Point2DSchema,
      headingDeg: FiniteNumberSchema,
      widthM: NumericValueSchema,
      lengthM: NumericValueSchema,
    })
    .strict(),
]);

const RangeBoxSchema = z
  .object({
    front: FiniteNumberSchema.min(0),
    rear: FiniteNumberSchema.min(0),
    side: FiniteNumberSchema.min(0),
  })
  .strict();

export const TurnSignalSchema = z.enum(['none', 'left', 'right', 'hazard']);

export const ActorPrimitiveSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('ego'),
      bindVpwVehicle: z.boolean(),
      pose: Pose2DSchema,
      lengthM: NumericValueSchema.optional(),
      widthM: NumericValueSchema.optional(),
      wheelbaseM: NumericValueSchema.optional(),
      frontOverhangM: NumericValueSchema.optional(),
      rearOverhangM: NumericValueSchema.optional(),
      turnSignal: TurnSignalSchema.optional(),
      showBlindZone: z.boolean().optional(),
      blindZoneM: RangeBoxSchema.optional(),
      showDetectRange: z.boolean().optional(),
      detectRangeM: RangeBoxSchema.optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('agent'),
      agentKind: z.enum(['car', 'truck', 'ebike', 'pedestrian']),
      pose: Pose2DSchema,
      lengthM: NumericValueSchema,
      widthM: NumericValueSchema,
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('obstacle'),
      obstacleKind: z.enum([
        'cone',
        'ground_lock',
        'parcel_pile',
        'stall',
        'low_canopy',
        'manhole',
      ]),
      position: Point2DSchema,
      widthM: NumericValueSchema,
      lengthM: NumericValueSchema,
      headingDeg: NumericValueSchema.optional(),
    })
    .strict(),
]);

const TrajectoryCommonFields = {
  ...PrimitiveBaseFields,
  actorId: z.string().min(1).optional(),
  direction: z.enum(['forward', 'reverse']).optional(),
  strokeStyle: z.enum(['solid', 'dashed']).optional(),
  sweptEnvelope: z
    .object({
      enabled: z.boolean(),
      widthM: NumericValueSchema.optional(),
      opacity: FiniteNumberSchema.min(0).max(1).optional(),
    })
    .strict()
    .optional(),
};

export const TrajectoryPrimitiveSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...TrajectoryCommonFields,
      type: z.literal('polyline'),
      points: z.array(Point2DSchema).min(2),
    })
    .strict(),
  z
    .object({
      ...TrajectoryCommonFields,
      type: z.literal('arc'),
      center: Point2DSchema,
      radiusM: NumericValueSchema,
      startAngleDeg: NumericValueSchema,
      endAngleDeg: NumericValueSchema,
      sweepDirection: z.enum(['ccw', 'cw']),
    })
    .strict()
    .refine(
      (t) => typeof t.radiusM !== 'number' || t.radiusM > 0,
      {
        message: '圆弧轨迹半径 radiusM 必须大于 0',
        path: ['radiusM'],
      },
    ),
  z
    .object({
      ...TrajectoryCommonFields,
      type: z.literal('bezier'),
      points: z.array(Point2DSchema).min(4),
    })
    .strict()
    .refine(
      (t) => t.points.length >= 4 && (t.points.length - 1) % 3 === 0,
      {
        message: '分段三次贝塞尔轨迹点数须满足 >= 4 且 (points.length - 1) % 3 === 0',
        path: ['points'],
      },
    ),
]);

export const AnnotationPrimitiveSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('dimension'),
      from: Point2DSchema,
      to: Point2DSchema,
      offsetM: FiniteNumberSchema.optional(),
      text: z.string().optional(),
      thresholdId: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('callout'),
      anchor: Point2DSchema,
      offset: z
        .object({
          x: FiniteNumberSchema,
          y: FiniteNumberSchema,
        })
        .strict()
        .optional(),
      text: z.string().min(1),
      tone: z.enum(['info', 'warn', 'danger', 'success']).optional(),
    })
    .strict(),
  z
    .object({
      ...PrimitiveBaseFields,
      type: z.literal('conflict'),
      position: Point2DSchema,
      radiusM: NumericValueSchema,
      text: z.string().optional(),
    })
    .strict(),
]);

export const StepActorStateSchema = z
  .object({
    actorId: z.string().min(1),
    trajectoryId: z.string().min(1).optional(),
    progress: FiniteNumberSchema.min(0).max(1).optional(),
    poseOverride: Pose2DSchema.optional(),
    visible: z.boolean().optional(),
    turnSignal: TurnSignalSchema.optional(),
  })
  .strict();

export const StepFrameSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    narration: z.string(),
    conditionTag: z.string().optional(),
    actorStates: z.array(StepActorStateSchema).optional(),
    highlightIds: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const SceneVariantSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().optional(),
    roads: z.array(RoadPrimitiveSchema),
    facilities: z.array(FacilityPrimitiveSchema).optional(),
    actors: z.array(ActorPrimitiveSchema),
    trajectories: z.array(TrajectoryPrimitiveSchema).optional(),
    annotations: z.array(AnnotationPrimitiveSchema).optional(),
    steps: z.array(StepFrameSchema).optional(),
  })
  .strict();

export const SceneAssetRefSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['ai_render', 'real_photo', 'system_ui']),
    title: z.string().min(1),
    fileName: AssetFileNameSchema,
    createdAt: z.string().min(1),
    prompt: z.string().optional(),
    model: z.string().optional(),
    variantId: z.string().optional(),
  })
  .strict();

export const VehicleSnapshotSchema = z
  .object({
    sourceVehicleId: z.string().optional(),
    name: z.string().min(1),
    lengthM: FiniteNumberSchema.positive(),
    widthM: FiniteNumberSchema.positive(),
    wheelbaseM: FiniteNumberSchema.positive(),
    frontOverhangM: FiniteNumberSchema.min(0),
    rearOverhangM: FiniteNumberSchema.min(0),
    minTurningRadiusM: FiniteNumberSchema.positive().optional(),
  })
  .strict();

export const TunableParamSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    type: z.enum(['number', 'boolean', 'select']),
    value: z.union([FiniteNumberSchema, z.boolean(), z.string()]),
    min: FiniteNumberSchema.optional(),
    max: FiniteNumberSchema.optional(),
    step: FiniteNumberSchema.positive().optional(),
    unit: z.string().optional(),
    options: z
      .array(
        z
          .object({
            label: z.string().min(1),
            value: z.string(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const ComputedMetricDefSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    unit: z.enum(['m', 'cm', 's', 'deg']),
    expr: z.string().min(1),
  })
  .strict();

export const ScoringRefSchema = z
  .object({
    abilityGroup: z.enum(['基础能力', '高级功能', '卓越能力']),
    itemName: z.string().min(1),
    thresholds: z.array(ThresholdGroupSchema),
  })
  .strict();

export const ViewportSchema = z
  .object({
    widthM: FiniteNumberSchema.positive(),
    heightM: FiniteNumberSchema.positive(),
    center: z
      .object({
        x: FiniteNumberSchema,
        y: FiniteNumberSchema,
      })
      .strict(),
    gridStepM: FiniteNumberSchema.positive().optional(),
  })
  .strict();

export const AdasSceneSchema = z
  .object({
    schemaVersion: z.literal(ADAS_SCENE_SCHEMA_VERSION),
    id: ScenarioIdSchema,
    forkedFromPresetId: ScenarioIdSchema.optional(),
    title: z.string().min(1),
    summary: z.string(),
    category: ScenarioCategorySchema,
    oddTags: z.array(z.string()),
    variantCompareMode: z.enum(['tabs', 'side_by_side']).optional(),
    viewport: ViewportSchema,
    vehicleSnapshot: VehicleSnapshotSchema.optional(),
    tunableParams: z.array(TunableParamSchema).optional(),
    computedMetrics: z.array(ComputedMetricDefSchema).optional(),
    scoringRef: ScoringRefSchema.optional(),
    variants: z.array(SceneVariantSchema).min(1),
    assets: z.array(SceneAssetRefSchema).optional(),
  })
  .strict();

export const VpwSceneBundleSchema = z
  .object({
    bundleVersion: z.literal(ADAS_BUNDLE_VERSION),
    scene: AdasSceneSchema,
    embeddedAssets: z.record(AssetFileNameSchema, z.string()).optional(),
  })
  .strict();

export function getAdasSceneJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(AdasSceneSchema) as Record<string, unknown>;
}
