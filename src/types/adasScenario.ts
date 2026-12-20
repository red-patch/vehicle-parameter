import type { z } from 'zod';
import type {
  ActorPrimitiveSchema,
  AdasSceneSchema,
  AnnotationPrimitiveSchema,
  ComputedMetricDefSchema,
  FacilityPrimitiveSchema,
  NumericValueSchema,
  Point2DSchema,
  Pose2DSchema,
  RoadPrimitiveSchema,
  ScenarioCategorySchema,
  SceneAssetRefSchema,
  SceneVariantSchema,
  ScoringRefSchema,
  StepActorStateSchema,
  StepFrameSchema,
  ThresholdConditionSchema,
  ThresholdGroupSchema,
  ThresholdLevelSchema,
  ThresholdRuleSchema,
  TrajectoryPrimitiveSchema,
  TunableParamSchema,
  TurnSignalSchema,
  VehicleSnapshotSchema,
  ViewportSchema,
  VisibilityConditionSchema,
  VpwSceneBundleSchema,
} from '../utils/adasScenario/schema';

export type ScenarioCategory = z.infer<typeof ScenarioCategorySchema>;
export type NumericValue = z.infer<typeof NumericValueSchema>;
export type Point2D = z.infer<typeof Point2DSchema>;
export type Pose2D = z.infer<typeof Pose2DSchema>;
export type VisibilityCondition = z.infer<typeof VisibilityConditionSchema>;
export type ThresholdLevel = z.infer<typeof ThresholdLevelSchema>;
export type ThresholdCondition = z.infer<typeof ThresholdConditionSchema>;
export type ThresholdRule = z.infer<typeof ThresholdRuleSchema>;
export type ThresholdGroup = z.infer<typeof ThresholdGroupSchema>;
export type RoadPrimitive = z.infer<typeof RoadPrimitiveSchema>;
export type FacilityPrimitive = z.infer<typeof FacilityPrimitiveSchema>;
export type TurnSignal = z.infer<typeof TurnSignalSchema>;
export type ActorPrimitive = z.infer<typeof ActorPrimitiveSchema>;
export type TrajectoryPrimitive = z.infer<typeof TrajectoryPrimitiveSchema>;
export type AnnotationPrimitive = z.infer<typeof AnnotationPrimitiveSchema>;
export type StepActorState = z.infer<typeof StepActorStateSchema>;
export type StepFrame = z.infer<typeof StepFrameSchema>;
export type SceneVariant = z.infer<typeof SceneVariantSchema>;
export type SceneAssetRef = z.infer<typeof SceneAssetRefSchema>;
export type VehicleSnapshot = z.infer<typeof VehicleSnapshotSchema>;
export type TunableParam = z.infer<typeof TunableParamSchema>;
export type ComputedMetricDef = z.infer<typeof ComputedMetricDefSchema>;
export type ScoringRef = z.infer<typeof ScoringRefSchema>;
export type SceneViewport = z.infer<typeof ViewportSchema>;
export type AdasSceneDocument = z.infer<typeof AdasSceneSchema>;
export type VpwSceneBundle = z.infer<typeof VpwSceneBundleSchema>;
