import type {
  ActorPrimitive,
  AdasSceneDocument,
  AnnotationPrimitive,
  FacilityPrimitive,
  NumericValue,
  Point2D,
  RoadPrimitive,
  SceneVariant,
  SceneViewport,
  StepFrame,
  ThresholdCondition,
  ThresholdGroup,
  ThresholdLevel,
  TrajectoryPrimitive,
  TurnSignal,
  VisibilityCondition,
} from '../../types/adasScenario';
import type { ResolvedEgoVehicle } from './vehicleAdapter';
import {
  flattenArcPoints,
  flattenCubicBezierPoints,
  sampleArcAt,
  samplePolylineAt,
  type SampledPose,
  type Vec2,
} from './geometry';

export type ParamValuesMap = Record<string, number | boolean | string>;

export interface EvalDiagnostic {
  code:
    | 'EXPR_SYNTAX_ERROR'
    | 'EXPR_UNKNOWN_IDENT'
    | 'EXPR_NON_FINITE'
    | 'METRIC_CYCLE'
    | 'SWEPT_WIDTH_MISSING'
    | 'GEOMETRY_DEGENERATE';
  message: string;
  sourceId?: string;
}

export interface ResolvedThresholdResult {
  groupId: string;
  label: string;
  score: number;
  level: ThresholdLevel;
  text: string;
  matchedRuleId: string | null;
}

export interface ResolvedPoint {
  x: number;
  y: number;
}

export interface ResolvedPose {
  x: number;
  y: number;
  headingDeg: number;
}

export interface ResolvedRoad {
  raw: RoadPrimitive;
  id: string;
  label?: string;
  type: RoadPrimitive['type'];
  // Resolved numeric fields per variant
  start?: ResolvedPoint;
  end?: ResolvedPoint;
  center?: ResolvedPoint;
  laneWidthM?: number;
  islandRadiusM?: number;
  cornerRadiusM?: number;
  widthM?: number;
  points?: ResolvedPoint[];
  arms?: Array<{
    angleDeg: number;
    lanesIn: number;
    lanesOut: number;
    laneWidthM: number;
    lengthM: number;
    label?: string;
  }>;
}

export interface ResolvedFacility {
  raw: FacilityPrimitive;
  id: string;
  label?: string;
  type: FacilityPrimitive['type'];
  center?: ResolvedPoint;
  position?: ResolvedPoint;
  pivot?: ResolvedPoint;
  start?: ResolvedPoint;
  end?: ResolvedPoint;
  headingDeg?: number;
  lengthM?: number;
  widthM?: number;
}

export interface ResolvedActor {
  raw: ActorPrimitive;
  id: string;
  label?: string;
  type: ActorPrimitive['type'];
  visible: boolean;
  pose?: ResolvedPose;
  position?: ResolvedPoint;
  lengthM: number;
  widthM: number;
  headingDeg?: number;
  turnSignal?: TurnSignal;
}

export interface ResolvedTrajectory {
  raw: TrajectoryPrimitive;
  id: string;
  label?: string;
  type: TrajectoryPrimitive['type'];
  actorId?: string;
  direction: 'forward' | 'reverse';
  strokeStyle: 'solid' | 'dashed';
  sampledPoints: Vec2[];
  sweptEnvelope?: {
    enabled: boolean;
    widthM: number;
    opacity: number;
  };
}

export interface ResolvedAnnotation {
  raw: AnnotationPrimitive;
  id: string;
  label?: string;
  type: AnnotationPrimitive['type'];
  from?: ResolvedPoint;
  to?: ResolvedPoint;
  anchor?: ResolvedPoint;
  position?: ResolvedPoint;
  radiusM?: number;
  offsetM?: number;
  offset?: { x: number; y: number };
  text?: string;
  tone?: 'info' | 'warn' | 'danger' | 'success';
  thresholdId?: string;
  thresholdLevel?: ThresholdLevel;
}

export interface ResolvedVariant {
  id: string;
  title: string;
  subtitle?: string;
  roads: ResolvedRoad[];
  facilities: ResolvedFacility[];
  actors: ResolvedActor[];
  trajectories: ResolvedTrajectory[];
  annotations: ResolvedAnnotation[];
  steps: StepFrame[];
  effectiveStepIndex: number;
  activeStep: StepFrame | null;
  reachedLastStep: boolean;
  highlightIds: Set<string>;
  computedMetrics: Record<string, number | null>;
  thresholdResults: Record<string, ResolvedThresholdResult>;
}

export interface ResolvedSceneSet {
  sceneId: string;
  variants: ResolvedVariant[];
  unifiedViewport: SceneViewport;
  diagnostics: EvalDiagnostic[];
}

// ==================== Safe Recursive-Descent Expression Parser ====================

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

const ALLOWED_EGO_FIELDS = new Set([
  'lengthM',
  'widthM',
  'wheelbaseM',
  'frontOverhangM',
  'rearOverhangM',
]);

function tokenizeExpr(expr: string): { tokens: Token[]; error?: string } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      let dots = 0;
      while (end < expr.length && /[0-9.]/.test(expr[end])) {
        if (expr[end] === '.') dots += 1;
        end += 1;
      }
      if (dots > 1) {
        return { tokens: [], error: `非法数字字面量: ${expr.slice(i, end)}` };
      }
      const num = Number(expr.slice(i, end));
      if (!Number.isFinite(num)) {
        return { tokens: [], error: `非有限数字: ${expr.slice(i, end)}` };
      }
      tokens.push({ kind: 'num', value: num });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i;
      while (end < expr.length && /[a-zA-Z0-9_.]/.test(expr[end])) {
        end += 1;
      }
      tokens.push({ kind: 'ident', value: expr.slice(i, end) });
      i = end;
      continue;
    }
    return { tokens: [], error: `表达式包含不允许的字符: "${ch}"` };
  }
  return { tokens };
}

export function extractExprMetricDependencies(expr: string): string[] {
  const { tokens } = tokenizeExpr(expr);
  const deps = new Set<string>();
  for (const t of tokens) {
    if (t.kind === 'ident' && t.value.startsWith('metric.')) {
      deps.add(t.value.slice('metric.'.length));
    }
  }
  return Array.from(deps);
}

export interface ExprEvalContext {
  params: ParamValuesMap;
  ego: ResolvedEgoVehicle;
  metrics: Record<string, number | null>;
}

/**
 * Evaluates a pure arithmetic `$expr` with strict namespace whitelisting
 * (`param.*`, `ego.*`, `metric.*`) and Strict Null Propagation.
 */
export function evaluateSafeExpr(
  expr: string,
  ctx: ExprEvalContext,
  diagnostics: EvalDiagnostic[],
  sourceId?: string,
): number | null {
  const { tokens, error } = tokenizeExpr(expr);
  if (error || tokens.length === 0) {
    diagnostics.push({
      code: 'EXPR_SYNTAX_ERROR',
      sourceId,
      message: error ?? '表达式为空',
    });
    return null;
  }

  let pos = 0;
  let failed = false;
  let nullPropagated = false;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token | undefined => tokens[pos++];

  const resolveIdent = (ident: string): number | null => {
    const dot = ident.indexOf('.');
    if (dot <= 0 || dot === ident.length - 1) {
      failed = true;
      diagnostics.push({
        code: 'EXPR_UNKNOWN_IDENT',
        sourceId,
        message: `表达式标识符 "${ident}" 缺少合法命名空间（仅允许 param.* / ego.* / metric.*）`,
      });
      return null;
    }
    const ns = ident.slice(0, dot);
    const key = ident.slice(dot + 1);

    if (ns === 'param') {
      const val = ctx.params[key];
      if (typeof val === 'number' && Number.isFinite(val)) return val;
      failed = true;
      diagnostics.push({
        code: 'EXPR_UNKNOWN_IDENT',
        sourceId,
        message: `未找到数值参数 param.${key}`,
      });
      return null;
    }

    if (ns === 'ego') {
      if (!ALLOWED_EGO_FIELDS.has(key)) {
        failed = true;
        diagnostics.push({
          code: 'EXPR_UNKNOWN_IDENT',
          sourceId,
          message: `不允许访问 ego.${key}`,
        });
        return null;
      }
      const val = ctx.ego[key as keyof Pick<
        ResolvedEgoVehicle,
        'lengthM' | 'widthM' | 'wheelbaseM' | 'frontOverhangM' | 'rearOverhangM'
      >];
      return Number.isFinite(val) ? val : null;
    }

    if (ns === 'metric') {
      if (!(key in ctx.metrics)) {
        failed = true;
        diagnostics.push({
          code: 'EXPR_UNKNOWN_IDENT',
          sourceId,
          message: `未定义的衍生指标 metric.${key}`,
        });
        return null;
      }
      const val = ctx.metrics[key];
      if (val === null) {
        // Strict Null Propagation: never coerce null -> 0
        nullPropagated = true;
        return null;
      }
      return val;
    }

    failed = true;
    diagnostics.push({
      code: 'EXPR_UNKNOWN_IDENT',
      sourceId,
      message: `不允许的命名空间 "${ns}"（仅允许 param / ego / metric）`,
    });
    return null;
  };

  const parseAddSub = (): number | null => {
    let left = parseMulDiv();
    while (!failed && !nullPropagated) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseMulDiv();
        if (left === null || right === null) return null;
        left = tok.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseMulDiv = (): number | null => {
    let left = parseUnary();
    while (!failed && !nullPropagated) {
      const tok = peek();
      if (tok?.kind === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parseUnary();
        if (left === null || right === null) return null;
        if (tok.value === '/') {
          if (Math.abs(right) <= 1e-12) {
            failed = true;
            diagnostics.push({
              code: 'EXPR_NON_FINITE',
              sourceId,
              message: `表达式 "${expr}" 发生除零`,
            });
            return null;
          }
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): number | null => {
    const tok = peek();
    if (tok?.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const operand = parseUnary();
      if (operand === null) return null;
      return tok.value === '-' ? -operand : operand;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const tok = consume();
    if (!tok) {
      failed = true;
      diagnostics.push({
        code: 'EXPR_SYNTAX_ERROR',
        sourceId,
        message: `表达式 "${expr}" 意外结束`,
      });
      return null;
    }
    if (tok.kind === 'num') return tok.value;
    if (tok.kind === 'ident') {
      // Disallow function calls such as foo(...)
      if (peek()?.kind === 'lparen') {
        failed = true;
        diagnostics.push({
          code: 'EXPR_SYNTAX_ERROR',
          sourceId,
          message: `表达式禁止函数调用: ${tok.value}(...)`,
        });
        return null;
      }
      return resolveIdent(tok.value);
    }
    if (tok.kind === 'lparen') {
      const inner = parseAddSub();
      if (failed || nullPropagated) return null;
      const close = consume();
      if (close?.kind !== 'rparen') {
        failed = true;
        diagnostics.push({
          code: 'EXPR_SYNTAX_ERROR',
          sourceId,
          message: `表达式 "${expr}" 缺少右括号 ")"`,
        });
        return null;
      }
      return inner;
    }
    failed = true;
    diagnostics.push({
      code: 'EXPR_SYNTAX_ERROR',
      sourceId,
      message: `表达式 "${expr}" 遇到非法 Token`,
    });
    return null;
  };

  const result = parseAddSub();
  if (failed || nullPropagated || result === null) {
    return null;
  }
  if (pos < tokens.length) {
    diagnostics.push({
      code: 'EXPR_SYNTAX_ERROR',
      sourceId,
      message: `表达式 "${expr}" 存在未消费的尾随 Token`,
    });
    return null;
  }
  if (!Number.isFinite(result)) {
    diagnostics.push({
      code: 'EXPR_NON_FINITE',
      sourceId,
      message: `表达式 "${expr}" 求值结果非有限数`,
    });
    return null;
  }
  return result;
}

export function resolveNumericValue(
  value: NumericValue | undefined,
  ctx: ExprEvalContext,
  diagnostics: EvalDiagnostic[],
  fallback: number,
  sourceId?: string,
): number {
  if (value === undefined) return fallback;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if ('$param' in value) {
    const ref = value.$param;
    const expr = ref.includes('.') ? ref : `param.${ref}`;
    const v = evaluateSafeExpr(expr, ctx, diagnostics, sourceId);
    return v !== null && Number.isFinite(v) ? v : fallback;
  }
  const v = evaluateSafeExpr(value.$expr, ctx, diagnostics, sourceId);
  return v !== null && Number.isFinite(v) ? v : fallback;
}

function resolvePoint(
  pt: Point2D,
  ctx: ExprEvalContext,
  diagnostics: EvalDiagnostic[],
  sourceId?: string,
): ResolvedPoint {
  return {
    x: resolveNumericValue(pt.x, ctx, diagnostics, 0, sourceId),
    y: resolveNumericValue(pt.y, ctx, diagnostics, 0, sourceId),
  };
}

// ==================== Computed Metrics Kahn Topological Sort ====================

export function evaluateComputedMetrics(
  defs: AdasSceneDocument['computedMetrics'],
  params: ParamValuesMap,
  ego: ResolvedEgoVehicle,
  diagnostics: EvalDiagnostic[],
): Record<string, number | null> {
  const results: Record<string, number | null> = {};
  if (!defs || defs.length === 0) return results;

  const byKey = new Map(defs.map((d) => [d.key, d]));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const d of defs) {
    inDegree.set(d.key, 0);
    dependents.set(d.key, []);
  }

  for (const d of defs) {
    const deps = extractExprMetricDependencies(d.expr);
    for (const dep of deps) {
      if (byKey.has(dep)) {
        inDegree.set(d.key, (inDegree.get(d.key) ?? 0) + 1);
        dependents.get(dep)!.push(d.key);
      }
    }
  }

  const queue: string[] = [];
  for (const d of defs) {
    if ((inDegree.get(d.key) ?? 0) === 0) {
      queue.push(d.key);
    }
  }

  const ordered: string[] = [];
  while (queue.length > 0) {
    const key = queue.shift()!;
    ordered.push(key);
    for (const next of dependents.get(key) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }

  if (ordered.length < defs.length) {
    const cyclicKeys = defs
      .map((d) => d.key)
      .filter((k) => !ordered.includes(k));
    diagnostics.push({
      code: 'METRIC_CYCLE',
      message: `computedMetrics 存在循环依赖: ${cyclicKeys.join(', ')}`,
    });
    for (const k of cyclicKeys) {
      results[k] = null;
    }
  }

  for (const key of ordered) {
    const def = byKey.get(key)!;
    const val = evaluateSafeExpr(
      def.expr,
      { params, ego, metrics: results },
      diagnostics,
      `metric:${key}`,
    );
    results[key] = val;
  }

  return results;
}

// ==================== Threshold Rules Evaluation ====================

const DEFAULT_EQ_EPSILON = 1e-6;

export function evaluateThresholdCondition(
  cond: ThresholdCondition,
  metrics: Record<string, number | null>,
): boolean {
  const val = metrics[cond.metricKey];
  if (val === undefined || val === null || !Number.isFinite(val)) {
    return false;
  }
  const eps = cond.op !== 'between' ? (cond.epsilon ?? DEFAULT_EQ_EPSILON) : DEFAULT_EQ_EPSILON;
  switch (cond.op) {
    case '<=':
      return val <= cond.value + eps;
    case '>=':
      return val >= cond.value - eps;
    case '<':
      return val < cond.value - eps;
    case '>':
      return val > cond.value + eps;
    case '==':
      return Math.abs(val - cond.value) <= eps;
    case 'between': {
      const [min, max] = cond.value;
      const [incMin, incMax] = cond.inclusive ?? [true, true];
      const lowOk = incMin ? val >= min - eps : val > min + eps;
      const highOk = incMax ? val <= max + eps : val < max - eps;
      return lowOk && highOk;
    }
  }
}

export function evaluateThresholdGroup(
  group: ThresholdGroup,
  metrics: Record<string, number | null>,
): ResolvedThresholdResult {
  const matched = group.rules.filter((rule) => {
    const allOk =
      rule.when.all !== undefined
        ? rule.when.all.every((c) => evaluateThresholdCondition(c, metrics))
        : true;
    const anyOk =
      rule.when.any !== undefined
        ? rule.when.any.some((c) => evaluateThresholdCondition(c, metrics))
        : true;
    return allOk && anyOk;
  });

  if (matched.length === 0) {
    return {
      groupId: group.id,
      label: group.label,
      score: group.fallback.score,
      level: group.fallback.level,
      text: group.fallback.text,
      matchedRuleId: null,
    };
  }

  let winner = matched[0];
  if (group.matchMode === 'highest_score') {
    for (let i = 1; i < matched.length; i += 1) {
      // Strictly greater preserves declaration-order tie-breaking
      if (matched[i].score > winner.score) {
        winner = matched[i];
      }
    }
  }

  return {
    groupId: group.id,
    label: group.label,
    score: winner.score,
    level: winner.level,
    text: winner.text,
    matchedRuleId: winner.id,
  };
}

// ==================== Step Index & Visibility Helpers ====================

export function computeEffectiveStepIndex(
  activeStepIndex: number,
  stepsLength: number,
): number {
  if (stepsLength <= 0) return -1;
  const safeIndex = Number.isFinite(activeStepIndex) ? Math.trunc(activeStepIndex) : 0;
  return Math.max(0, Math.min(safeIndex, stepsLength - 1));
}

export function isVisibleByCondition(
  cond: VisibilityCondition | undefined,
  params: ParamValuesMap,
): boolean {
  if (!cond) return true;
  return params[cond.paramKey] === cond.equals;
}

export function buildDefaultParamValues(doc: AdasSceneDocument): ParamValuesMap {
  const map: ParamValuesMap = {};
  for (const p of doc.tunableParams ?? []) {
    map[p.key] = p.value;
  }
  return map;
}

// ==================== Full Scene Set Evaluation Pipeline ====================

function evaluateVariant(
  variant: SceneVariant,
  ctx: ExprEvalContext,
  thresholdResults: Record<string, ResolvedThresholdResult>,
  activeStepIndex: number,
  diagnostics: EvalDiagnostic[],
): ResolvedVariant {
  const steps = variant.steps ?? [];
  const effectiveStepIndex = computeEffectiveStepIndex(activeStepIndex, steps.length);
  const activeStep = effectiveStepIndex >= 0 ? steps[effectiveStepIndex] : null;
  const reachedLastStep =
    steps.length > 0 &&
    Number.isFinite(activeStepIndex) &&
    Math.trunc(activeStepIndex) > steps.length - 1;
  const highlightIds = new Set<string>(activeStep?.highlightIds ?? []);

  // 1. Roads
  const roads: ResolvedRoad[] = [];
  for (const road of variant.roads) {
    if (!isVisibleByCondition(road.visibleWhen, ctx.params)) continue;
    if (road.type === 'straight') {
      roads.push({
        raw: road,
        id: road.id,
        label: road.label,
        type: 'straight',
        start: resolvePoint(road.start, ctx, diagnostics, road.id),
        end: resolvePoint(road.end, ctx, diagnostics, road.id),
        laneWidthM: resolveNumericValue(road.laneWidthM, ctx, diagnostics, 3.2, road.id),
      });
    } else if (road.type === 'intersection') {
      roads.push({
        raw: road,
        id: road.id,
        label: road.label,
        type: 'intersection',
        center: resolvePoint(road.center, ctx, diagnostics, road.id),
        cornerRadiusM: resolveNumericValue(road.cornerRadiusM, ctx, diagnostics, 1.5, road.id),
        arms: road.arms.map((a) => ({
          angleDeg: a.angleDeg,
          lanesIn: a.lanesIn,
          lanesOut: a.lanesOut,
          laneWidthM: resolveNumericValue(a.laneWidthM, ctx, diagnostics, 3.2, road.id),
          lengthM: resolveNumericValue(a.lengthM, ctx, diagnostics, 10, road.id),
          label: a.label,
        })),
      });
    } else if (road.type === 'roundabout') {
      roads.push({
        raw: road,
        id: road.id,
        label: road.label,
        type: 'roundabout',
        center: resolvePoint(road.center, ctx, diagnostics, road.id),
        islandRadiusM: resolveNumericValue(road.islandRadiusM, ctx, diagnostics, 5, road.id),
        laneWidthM: resolveNumericValue(road.laneWidthM, ctx, diagnostics, 3.5, road.id),
        arms: road.arms.map((a) => ({
          angleDeg: a.angleDeg,
          lanesIn: a.lanesIn,
          lanesOut: a.lanesOut,
          laneWidthM: resolveNumericValue(a.laneWidthM, ctx, diagnostics, 3.5, road.id),
          lengthM: resolveNumericValue(a.lengthM, ctx, diagnostics, 10, road.id),
          label: a.label,
        })),
      });
    } else if (road.type === 'curve') {
      roads.push({
        raw: road,
        id: road.id,
        label: road.label,
        type: 'curve',
        points: road.controlPoints.map((p) => resolvePoint(p, ctx, diagnostics, road.id)),
        widthM: resolveNumericValue(road.widthM, ctx, diagnostics, 3.5, road.id),
      });
    } else if (road.type === 'zone') {
      roads.push({
        raw: road,
        id: road.id,
        label: road.label,
        type: 'zone',
        points: road.points.map((p) => resolvePoint(p, ctx, diagnostics, road.id)),
      });
    }
  }

  // 2. Facilities
  const facilities: ResolvedFacility[] = [];
  for (const fac of variant.facilities ?? []) {
    if (!isVisibleByCondition(fac.visibleWhen, ctx.params)) continue;
    if (fac.type === 'parkingBay') {
      facilities.push({
        raw: fac,
        id: fac.id,
        label: fac.label,
        type: 'parkingBay',
        center: resolvePoint(fac.center, ctx, diagnostics, fac.id),
        headingDeg: resolveNumericValue(fac.headingDeg, ctx, diagnostics, 0, fac.id),
        lengthM: resolveNumericValue(fac.lengthM, ctx, diagnostics, 4.0, fac.id),
        widthM: resolveNumericValue(fac.widthM, ctx, diagnostics, 2.4, fac.id),
      });
    } else if (fac.type === 'poi') {
      facilities.push({
        raw: fac,
        id: fac.id,
        label: fac.label,
        type: 'poi',
        position: resolvePoint(fac.position, ctx, diagnostics, fac.id),
      });
    } else if (fac.type === 'signal') {
      facilities.push({
        raw: fac,
        id: fac.id,
        label: fac.label,
        type: 'signal',
        position: resolvePoint(fac.position, ctx, diagnostics, fac.id),
        headingDeg: fac.headingDeg,
      });
    } else if (fac.type === 'gate') {
      facilities.push({
        raw: fac,
        id: fac.id,
        label: fac.label,
        type: 'gate',
        pivot: resolvePoint(fac.pivot, ctx, diagnostics, fac.id),
        lengthM: resolveNumericValue(fac.lengthM, ctx, diagnostics, 3.5, fac.id),
        headingDeg: fac.headingDeg,
      });
    } else if (fac.type === 'stopLine') {
      facilities.push({
        raw: fac,
        id: fac.id,
        label: fac.label,
        type: 'stopLine',
        start: resolvePoint(fac.start, ctx, diagnostics, fac.id),
        end: resolvePoint(fac.end, ctx, diagnostics, fac.id),
      });
    } else if (fac.type === 'crosswalk') {
      facilities.push({
        raw: fac,
        id: fac.id,
        label: fac.label,
        type: 'crosswalk',
        center: resolvePoint(fac.center, ctx, diagnostics, fac.id),
        headingDeg: fac.headingDeg,
        widthM: resolveNumericValue(fac.widthM, ctx, diagnostics, 3.0, fac.id),
        lengthM: resolveNumericValue(fac.lengthM, ctx, diagnostics, 6.0, fac.id),
      });
    }
  }

  // 3. Base actors (before step overrides, needed for trajectory sweptEnvelope width resolution)
  const baseActors: ResolvedActor[] = [];
  const actorWidthById = new Map<string, number>();

  for (const actor of variant.actors) {
    if (!isVisibleByCondition(actor.visibleWhen, ctx.params)) continue;
    if (actor.type === 'ego') {
      const lengthM = actor.bindVpwVehicle
        ? ctx.ego.lengthM
        : resolveNumericValue(actor.lengthM, ctx, diagnostics, ctx.ego.lengthM, actor.id);
      const widthM = actor.bindVpwVehicle
        ? ctx.ego.widthM
        : resolveNumericValue(actor.widthM, ctx, diagnostics, ctx.ego.widthM, actor.id);
      actorWidthById.set(actor.id, widthM);
      baseActors.push({
        raw: actor,
        id: actor.id,
        label: actor.label,
        type: 'ego',
        visible: true,
        pose: {
          x: resolveNumericValue(actor.pose.x, ctx, diagnostics, 0, actor.id),
          y: resolveNumericValue(actor.pose.y, ctx, diagnostics, 0, actor.id),
          headingDeg: resolveNumericValue(actor.pose.headingDeg, ctx, diagnostics, 0, actor.id),
        },
        lengthM,
        widthM,
        turnSignal: actor.turnSignal ?? 'none',
      });
    } else if (actor.type === 'agent') {
      const lengthM = resolveNumericValue(actor.lengthM, ctx, diagnostics, 4.2, actor.id);
      const widthM = resolveNumericValue(actor.widthM, ctx, diagnostics, 1.8, actor.id);
      actorWidthById.set(actor.id, widthM);
      baseActors.push({
        raw: actor,
        id: actor.id,
        label: actor.label,
        type: 'agent',
        visible: true,
        pose: {
          x: resolveNumericValue(actor.pose.x, ctx, diagnostics, 0, actor.id),
          y: resolveNumericValue(actor.pose.y, ctx, diagnostics, 0, actor.id),
          headingDeg: resolveNumericValue(actor.pose.headingDeg, ctx, diagnostics, 0, actor.id),
        },
        lengthM,
        widthM,
      });
    } else if (actor.type === 'obstacle') {
      const lengthM = resolveNumericValue(actor.lengthM, ctx, diagnostics, 0.8, actor.id);
      const widthM = resolveNumericValue(actor.widthM, ctx, diagnostics, 0.8, actor.id);
      actorWidthById.set(actor.id, widthM);
      baseActors.push({
        raw: actor,
        id: actor.id,
        label: actor.label,
        type: 'obstacle',
        visible: true,
        position: resolvePoint(actor.position, ctx, diagnostics, actor.id),
        lengthM,
        widthM,
        headingDeg: resolveNumericValue(actor.headingDeg, ctx, diagnostics, 0, actor.id),
      });
    }
  }

  // 4. Trajectories
  const trajectories: ResolvedTrajectory[] = [];
  const trajectoryById = new Map<string, { resolved: ResolvedTrajectory; sample: (p: number) => SampledPose | null }>();

  for (const traj of variant.trajectories ?? []) {
    if (!isVisibleByCondition(traj.visibleWhen, ctx.params)) continue;
    let sampledPoints: Vec2[] = [];
    let sampleFn: (p: number) => SampledPose | null = () => null;

    if (traj.type === 'polyline') {
      const pts = traj.points.map((p) => resolvePoint(p, ctx, diagnostics, traj.id));
      sampledPoints = pts;
      sampleFn = (p) => samplePolylineAt(pts, p);
    } else if (traj.type === 'arc') {
      const center = resolvePoint(traj.center, ctx, diagnostics, traj.id);
      const radiusM = resolveNumericValue(traj.radiusM, ctx, diagnostics, 0, traj.id);
      const startDeg = resolveNumericValue(traj.startAngleDeg, ctx, diagnostics, 0, traj.id);
      const endDeg = resolveNumericValue(traj.endAngleDeg, ctx, diagnostics, 0, traj.id);
      if (radiusM <= 0) {
        diagnostics.push({
          code: 'GEOMETRY_DEGENERATE',
          sourceId: traj.id,
          message: `圆弧轨迹 ${traj.id} 半径 radiusM=${radiusM} 非正，已跳过`,
        });
        continue;
      }
      sampledPoints = flattenArcPoints(center, radiusM, startDeg, endDeg, traj.sweepDirection);
      sampleFn = (p) => sampleArcAt(center, radiusM, startDeg, endDeg, traj.sweepDirection, p);
    } else if (traj.type === 'bezier') {
      const ctrl = traj.points.map((p) => resolvePoint(p, ctx, diagnostics, traj.id));
      sampledPoints = flattenCubicBezierPoints(ctrl);
      sampleFn = (p) => samplePolylineAt(sampledPoints, p);
    }

    // Swept envelope width chain: explicit > actor.widthM > ego.widthM
    let sweptEnvelope: ResolvedTrajectory['sweptEnvelope'];
    if (traj.sweptEnvelope?.enabled) {
      let widthM: number | undefined;
      if (traj.sweptEnvelope.widthM !== undefined) {
        const w = resolveNumericValue(traj.sweptEnvelope.widthM, ctx, diagnostics, 0, traj.id);
        if (w > 0) widthM = w;
      }
      if (widthM === undefined && traj.actorId) {
        const aw = actorWidthById.get(traj.actorId);
        if (aw && aw > 0) widthM = aw;
      }
      if (widthM === undefined && ctx.ego.widthM > 0) {
        widthM = ctx.ego.widthM;
      }
      if (widthM && widthM > 0) {
        sweptEnvelope = {
          enabled: true,
          widthM,
          opacity: traj.sweptEnvelope.opacity ?? 0.35,
        };
      } else {
        diagnostics.push({
          code: 'SWEPT_WIDTH_MISSING',
          sourceId: traj.id,
          message: `轨迹 ${traj.id} 启用了扫掠包络但无法解析有效宽度`,
        });
      }
    }

    const resolvedTraj: ResolvedTrajectory = {
      raw: traj,
      id: traj.id,
      label: traj.label,
      type: traj.type,
      actorId: traj.actorId,
      direction: traj.direction ?? 'forward',
      strokeStyle: traj.strokeStyle ?? 'solid',
      sampledPoints,
      sweptEnvelope,
    };
    trajectories.push(resolvedTraj);
    trajectoryById.set(traj.id, { resolved: resolvedTraj, sample: sampleFn });
  }

  // 5. Apply StepFrame snapshot semantics to actors
  const actors: ResolvedActor[] = baseActors.map((actor) => {
    if (!activeStep?.actorStates) return actor;
    const state = activeStep.actorStates.find((s) => s.actorId === actor.id);
    if (!state) return actor;

    const next: ResolvedActor = { ...actor };
    if (state.visible !== undefined) next.visible = state.visible;
    if (state.turnSignal !== undefined) next.turnSignal = state.turnSignal;

    if (state.poseOverride) {
      next.pose = {
        x: resolveNumericValue(state.poseOverride.x, ctx, diagnostics, actor.pose?.x ?? 0, actor.id),
        y: resolveNumericValue(state.poseOverride.y, ctx, diagnostics, actor.pose?.y ?? 0, actor.id),
        headingDeg: resolveNumericValue(
          state.poseOverride.headingDeg,
          ctx,
          diagnostics,
          actor.pose?.headingDeg ?? 0,
          actor.id,
        ),
      };
    } else if (state.progress !== undefined) {
      const targetTraj =
        (state.trajectoryId ? trajectoryById.get(state.trajectoryId) : undefined) ??
        Array.from(trajectoryById.values()).find((t) => t.resolved.actorId === actor.id);
      if (targetTraj) {
        const sampled = targetTraj.sample(state.progress);
        if (sampled) {
          next.pose = {
            x: sampled.x,
            y: sampled.y,
            headingDeg:
              targetTraj.resolved.direction === 'reverse'
                ? sampled.headingDeg + 180
                : sampled.headingDeg,
          };
        }
      }
    }
    return next;
  });

  // 6. Annotations
  const annotations: ResolvedAnnotation[] = [];
  for (const ann of variant.annotations ?? []) {
    if (!isVisibleByCondition(ann.visibleWhen, ctx.params)) continue;
    if (ann.type === 'dimension') {
      const thresholdResult = ann.thresholdId ? thresholdResults[ann.thresholdId] : undefined;
      annotations.push({
        raw: ann,
        id: ann.id,
        label: ann.label,
        type: 'dimension',
        from: resolvePoint(ann.from, ctx, diagnostics, ann.id),
        to: resolvePoint(ann.to, ctx, diagnostics, ann.id),
        offsetM: ann.offsetM ?? 0,
        text: ann.text,
        thresholdId: ann.thresholdId,
        thresholdLevel: thresholdResult?.level,
      });
    } else if (ann.type === 'callout') {
      annotations.push({
        raw: ann,
        id: ann.id,
        label: ann.label,
        type: 'callout',
        anchor: resolvePoint(ann.anchor, ctx, diagnostics, ann.id),
        offset: ann.offset,
        text: ann.text,
        tone: ann.tone ?? 'info',
      });
    } else if (ann.type === 'conflict') {
      annotations.push({
        raw: ann,
        id: ann.id,
        label: ann.label,
        type: 'conflict',
        position: resolvePoint(ann.position, ctx, diagnostics, ann.id),
        radiusM: resolveNumericValue(ann.radiusM, ctx, diagnostics, 1.2, ann.id),
        text: ann.text,
      });
    }
  }

  return {
    id: variant.id,
    title: variant.title,
    subtitle: variant.subtitle,
    roads,
    facilities,
    actors,
    trajectories,
    annotations,
    steps,
    effectiveStepIndex,
    activeStep,
    reachedLastStep,
    highlightIds,
    computedMetrics: { ...ctx.metrics },
    thresholdResults: { ...thresholdResults },
  };
}

/**
 * Pure top-level evaluation pipeline (`evaluateSceneSet`).
 */
export function evaluateSceneSet(
  doc: AdasSceneDocument,
  activeParamValues: ParamValuesMap,
  resolvedEgoVehicle: ResolvedEgoVehicle,
  activeStepIndex = 0,
): ResolvedSceneSet {
  const diagnostics: EvalDiagnostic[] = [];
  const mergedParams: ParamValuesMap = {
    ...buildDefaultParamValues(doc),
    ...activeParamValues,
  };

  const computedMetrics = evaluateComputedMetrics(
    doc.computedMetrics,
    mergedParams,
    resolvedEgoVehicle,
    diagnostics,
  );

  const thresholdResults: Record<string, ResolvedThresholdResult> = {};
  for (const group of doc.scoringRef?.thresholds ?? []) {
    thresholdResults[group.id] = evaluateThresholdGroup(group, computedMetrics);
  }

  const ctx: ExprEvalContext = {
    params: mergedParams,
    ego: resolvedEgoVehicle,
    metrics: computedMetrics,
  };

  const variants = doc.variants.map((variant) =>
    evaluateVariant(variant, ctx, thresholdResults, activeStepIndex, diagnostics),
  );

  return {
    sceneId: doc.id,
    variants,
    unifiedViewport: doc.viewport,
    diagnostics,
  };
}
