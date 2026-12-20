import { describe, expect, it } from 'vitest';
import type {
  AdasSceneDocument,
  ThresholdGroup,
} from '../../../types/adasScenario';
import {
  computeEffectiveStepIndex,
  evaluateComputedMetrics,
  evaluateSafeExpr,
  evaluateSceneSet,
  evaluateThresholdCondition,
  evaluateThresholdGroup,
  type EvalDiagnostic,
} from '../evaluator';
import { resolveEgoVehicle } from '../vehicleAdapter';

const defaultEgo = resolveEgoVehicle({});

describe('adasScenario evaluator — $expr safe arithmetic parser', () => {
  it('evaluates operator precedence, parentheses, and unary +/-', () => {
    const diags: EvalDiagnostic[] = [];
    const ctx = {
      params: { a: 4, b: 1.5 },
      ego: defaultEgo,
      metrics: {},
    };
    expect(evaluateSafeExpr('-(param.a / 2) + +param.b * 2', ctx, diags)).toBeCloseTo(1.0, 6);
    expect(evaluateSafeExpr('(param.a - ego.widthM) / 2', ctx, diags)).toBeCloseTo(
      (4 - defaultEgo.widthM) / 2,
      6,
    );
    expect(diags).toHaveLength(0);
  });

  it('rejects disallowed namespaces, unknown identifiers, and function calls', () => {
    const diags: EvalDiagnostic[] = [];
    const ctx = { params: { x: 2 }, ego: defaultEgo, metrics: {} };

    expect(evaluateSafeExpr('Math.max(1, 2)', ctx, diags)).toBeNull();
    expect(evaluateSafeExpr('window.location', ctx, diags)).toBeNull();
    expect(evaluateSafeExpr('ego.secretField + 1', ctx, diags)).toBeNull();
    expect(evaluateSafeExpr('param.missing + 1', ctx, diags)).toBeNull();
    expect(diags.length).toBeGreaterThanOrEqual(4);
  });

  it('returns null with EXPR_NON_FINITE on division by zero', () => {
    const diags: EvalDiagnostic[] = [];
    const ctx = { params: { denom: 0 }, ego: defaultEgo, metrics: {} };
    expect(evaluateSafeExpr('10 / param.denom', ctx, diags, 'test-div0')).toBeNull();
    expect(diags.some((d) => d.code === 'EXPR_NON_FINITE' && d.sourceId === 'test-div0')).toBe(
      true,
    );
  });

  it('enforces Strict Null Propagation (null metric never coerces to 0)', () => {
    const diags: EvalDiagnostic[] = [];
    const ctx = {
      params: { a: 1 },
      ego: defaultEgo,
      metrics: { bad: null },
    };
    expect(evaluateSafeExpr('metric.bad + param.a', ctx, diags)).toBeNull();
    expect(evaluateSafeExpr('-metric.bad', ctx, diags)).toBeNull();
    // Strict null propagation should not emit false EXPR_UNKNOWN_IDENT errors
    expect(diags).toHaveLength(0);
  });
});

describe('adasScenario evaluator — computedMetrics Kahn topological sort', () => {
  it('resolves out-of-order metric dependencies via Kahn topological sort', () => {
    const diags: EvalDiagnostic[] = [];
    const res = evaluateComputedMetrics(
      [
        { key: 'finalMargin', label: 'Final', unit: 'm', expr: 'metric.halfGap - 0.1' },
        { key: 'halfGap', label: 'Half', unit: 'm', expr: 'metric.rawGap / 2' },
        { key: 'rawGap', label: 'Raw', unit: 'm', expr: 'param.lane - ego.widthM' },
      ],
      { lane: 3.25 },
      defaultEgo,
      diags,
    );
    expect(diags).toHaveLength(0);
    expect(res.rawGap).toBeCloseTo(3.25 - defaultEgo.widthM, 6);
    expect(res.halfGap).toBeCloseTo((3.25 - defaultEgo.widthM) / 2, 6);
    expect(res.finalMargin).toBeCloseTo((3.25 - defaultEgo.widthM) / 2 - 0.1, 6);
  });

  it('detects cyclic dependencies and sets cyclic keys to null with METRIC_CYCLE', () => {
    const diags: EvalDiagnostic[] = [];
    const res = evaluateComputedMetrics(
      [
        { key: 'm1', label: 'M1', unit: 'm', expr: 'metric.m2 + 1' },
        { key: 'm2', label: 'M2', unit: 'm', expr: 'metric.m1 + 1' },
        { key: 'ok', label: 'OK', unit: 'm', expr: 'param.x * 2' },
      ],
      { x: 3 },
      defaultEgo,
      diags,
    );
    expect(res.ok).toBe(6);
    expect(res.m1).toBeNull();
    expect(res.m2).toBeNull();
    expect(diags.some((d) => d.code === 'METRIC_CYCLE')).toBe(true);
  });
});

describe('adasScenario evaluator — threshold rules & conditions', () => {
  it('handles between inclusive/exclusive, == epsilon 1e-6, and null metric -> false', () => {
    expect(
      evaluateThresholdCondition(
        { metricKey: 'd', op: 'between', value: [0.3, 0.5], inclusive: [true, false] },
        { d: 0.3 },
      ),
    ).toBe(true);
    expect(
      evaluateThresholdCondition(
        { metricKey: 'd', op: 'between', value: [0.3, 0.5], inclusive: [true, false] },
        { d: 0.5 },
      ),
    ).toBe(false);
    expect(
      evaluateThresholdCondition(
        { metricKey: 'd', op: '==', value: 0.3 },
        { d: 0.1 + 0.2 },
      ),
    ).toBe(true);
    expect(
      evaluateThresholdCondition(
        { metricKey: 'd', op: '>=', value: 0 },
        { d: null },
      ),
    ).toBe(false);
  });

  it('evaluates all && any combination and declaration-order tie-break in highest_score', () => {
    const group: ThresholdGroup = {
      id: 'g1',
      label: '综合评分',
      matchMode: 'highest_score',
      rules: [
        {
          id: 'r-first',
          score: 80,
          level: 'pass',
          text: '规则一（80分）',
          when: {
            all: [{ metricKey: 'a', op: '>=', value: 1 }],
            any: [
              { metricKey: 'b', op: '>=', value: 5 },
              { metricKey: 'c', op: '<=', value: 2 },
            ],
          },
        },
        {
          id: 'r-tie',
          score: 80,
          level: 'warn',
          text: '规则二（同分 80）',
          when: { all: [{ metricKey: 'a', op: '>=', value: 1 }] },
        },
        {
          id: 'r-high',
          score: 95,
          level: 'pass',
          text: '规则三（95分）',
          when: { all: [{ metricKey: 'a', op: '>=', value: 10 }] },
        },
      ],
      fallback: { score: 0, level: 'fail', text: '不达标' },
    };

    // Tie at 80: r-first wins by declaration order
    const tieRes = evaluateThresholdGroup(group, { a: 2, b: 1, c: 2 });
    expect(tieRes.matchedRuleId).toBe('r-first');
    expect(tieRes.score).toBe(80);

    // Higher score 95 wins
    const highRes = evaluateThresholdGroup(group, { a: 12, b: 1, c: 2 });
    expect(highRes.matchedRuleId).toBe('r-high');
    expect(highRes.score).toBe(95);

    // Fallback when null fails all rules
    const nullRes = evaluateThresholdGroup(group, { a: null, b: 10, c: 0 });
    expect(nullRes.matchedRuleId).toBeNull();
    expect(nullRes.level).toBe('fail');
  });
});

describe('adasScenario evaluator — step index & full evaluateSceneSet', () => {
  it('guards NaN, Infinity, negative, overflow, and empty steps', () => {
    expect(computeEffectiveStepIndex(0, 0)).toBe(-1);
    expect(computeEffectiveStepIndex(Number.NaN, 3)).toBe(0);
    expect(computeEffectiveStepIndex(Number.POSITIVE_INFINITY, 3)).toBe(0);
    expect(computeEffectiveStepIndex(-5, 3)).toBe(0);
    expect(computeEffectiveStepIndex(99, 3)).toBe(2);
    expect(computeEffectiveStepIndex(1.9, 3)).toBe(1);
  });

  it('samples actor pose along polyline trajectory with snapshot semantics', () => {
    const doc: AdasSceneDocument = {
      schemaVersion: 1,
      id: 'test-step-scene',
      title: 'Step Test',
      summary: 'Step test summary',
      category: 'parking',
      oddTags: [],
      viewport: { widthM: 20, heightM: 12, center: { x: 0, y: 0 } },
      variants: [
        {
          id: 'v1',
          title: 'V1',
          roads: [
            {
              id: 'r1',
              type: 'straight',
              start: { x: -10, y: 0 },
              end: { x: 10, y: 0 },
              lanesForward: 1,
              lanesBackward: 0,
              laneWidthM: 3,
            },
          ],
          actors: [
            {
              id: 'ego-1',
              type: 'ego',
              bindVpwVehicle: true,
              pose: { x: 0, y: 0, headingDeg: 0 },
            },
          ],
          trajectories: [
            {
              id: 't1',
              type: 'polyline',
              actorId: 'ego-1',
              direction: 'forward',
              points: [
                { x: 0, y: 0 },
                { x: 10, y: 0 },
              ],
            },
          ],
          steps: [
            {
              id: 's1',
              title: 'Start',
              narration: 'At 50%',
              actorStates: [{ actorId: 'ego-1', trajectoryId: 't1', progress: 0.5 }],
            },
          ],
        },
      ],
    };

    const set = evaluateSceneSet(doc, {}, defaultEgo, 5);
    expect(set.diagnostics).toHaveLength(0);
    expect(set.variants[0].effectiveStepIndex).toBe(0);
    expect(set.variants[0].reachedLastStep).toBe(true);
    expect(set.variants[0].actors[0].pose?.x).toBeCloseTo(5, 4);
    expect(set.variants[0].actors[0].pose?.y).toBeCloseTo(0, 4);
  });
});
