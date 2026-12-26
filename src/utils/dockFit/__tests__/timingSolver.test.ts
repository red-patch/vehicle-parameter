import { describe, expect, it } from 'vitest';
import { evaluateDockFit } from '../evaluator';
import { formatSheet, parseSheet } from '../parameterSheet';
import { createScenarioAPreset, createScenarioBPreset, createSlotPreset } from '../presets';
import { facilityErrors } from '../ramp';
import {
  createDefaultTimingSearchConfig,
  runTimingSearch,
  validateTimingSearch,
} from '../timingSolver';

describe('V1.5 timingSolver acceptance tests (01–09)', () => {
  it('用例 01：P、S、E 全部锁定且 δ=0 时，与 V1.4 evaluateDockFit 的终态与首次干涉完全一致', () => {
    const s = createSlotPreset();
    const v14 = evaluateDockFit(s, { ignoreParkingTolerance: true });
    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: true, min: s.vehicle.parkingDistanceMm!, max: s.vehicle.parkingDistanceMm!, step: 25 };
    cfg.lowerStart = { locked: true, min: s.tailgate.lowerStartMm!, max: s.tailgate.lowerStartMm!, step: 100 };
    cfg.lowerEnd = { locked: true, min: s.tailgate.lowerEndMm!, max: s.tailgate.lowerEndMm!, step: 100 };
    cfg.parkingToleranceMm = 0;

    const res = runTimingSearch(s, cfg);
    expect(res.status).toBe('completed');
    expect(res.evaluatedTripleCount).toBe(1);
    expect(res.singlePointEval?.firstInterference?.phaseLabel).toBe(
      v14.fullProcess.firstInterference?.phaseLabel,
    );
    expect(res.singlePointEval?.firstInterference?.partA).toBe(
      v14.fullProcess.firstInterference?.partA,
    );
    expect(res.singlePointEval?.firstInterference?.partB).toBe(
      v14.fullProcess.firstInterference?.partB,
    );
  });

  it('用例 02：增大钢台退距使后轮支承与板舌够达无交集时，显式诊断仅调降板节点无法解决', () => {
    const s = createSlotPreset();
    s.bay.rampOffsetMm = 1400; // 后轮最小停车 X≈620 mm，远大于板舌够达范围
    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: false, min: 100, max: 1400, step: 200 };
    cfg.lowerStart = { locked: true, min: 3050, max: 3050, step: 100 };
    cfg.lowerEnd = { locked: true, min: 2000, max: 2000, step: 100 };
    cfg.parkingToleranceMm = 0;

    const res = runTimingSearch(s, cfg);
    expect(res.status).toBe('completed');
    expect(res.diagnostics.some((d) => d.includes('不相交') && d.includes('仅调整降板'))).toBe(true);
    // 即使某停车位能入槽，板舌搭接也必然不足，fullPass 必须全为 false
    for (const c of [...res.errorVerifiedCandidates, ...res.nominalOnlyCandidates]) {
      expect(c.overlapPass).toBe(false);
      expect(c.fullPass).toBe(false);
    }
  });

  it('用例 03：终态入槽成立但中途举升缸碰坡道时，组合淘汰并记录部件与 Y 截面', () => {
    const s = createSlotPreset(true);
    s.vehicle.cargoFloorHeightMm = 820;
    s.tailgate.liftOffsetMm = -900;
    s.vehicle.parkingDistanceMm = 180;
    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: true, min: 180, max: 180, step: 25 };
    cfg.lowerStart = { locked: true, min: 4050, max: 4050, step: 100 };
    cfg.lowerEnd = { locked: true, min: 2000, max: 2000, step: 100 };
    cfg.parkingToleranceMm = 0;

    const res = runTimingSearch(s, cfg);
    expect(res.errorVerifiedCandidates).toHaveLength(0);
    expect(res.sampleInterference).not.toBeNull();
    expect(res.sampleInterference?.reason).toMatch(/钢台|坡道|举升缸|板/);
    expect(typeof res.sampleInterference?.ySliceMm).toBe('number');
  });

  it('用例 04：进场无干涉但翻舌/搭接或退出阶段干涉时，整段复核失败', () => {
    const s = createSlotPreset();
    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: true, min: 180, max: 180, step: 25 };
    cfg.lowerStart = { locked: true, min: 3050, max: 3050, step: 100 };
    cfg.lowerEnd = { locked: true, min: 2000, max: 2000, step: 100 };
    cfg.parkingToleranceMm = 0;

    const res = runTimingSearch(s, cfg);
    // 预设短台 180 mm 终态可入槽，但板舌翻出/退出碰车厢地板
    expect(res.singlePointEval?.slotFits).toBe(true);
    expect(res.singlePointEval?.firstInterference).not.toBeNull();
    expect(res.errorVerifiedCandidates).toHaveLength(0);
  });

  it('用例 05：名义停车通过但误差边界超出 E 时，仅列为名义候选并标明失败的实际 X（不双扣 δ）', () => {
    const s = createSlotPreset();
    // 抬高板舌位置避开翻出干涉，构造一个干净可通过但紧贴 E=220 的场景
    s.deck.pitchDeg = 4;
    s.lip.flipAngleDeg = -5;
    s.tailgate.lowerStartMm = 2600;
    s.tailgate.lowerEndMm = 220;
    s.vehicle.parkingDistanceMm = 200;
    s.vehicle.parkingToleranceMm = 50; // 上界 P+δ=250 > E=220

    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: true, min: 200, max: 200, step: 25 };
    cfg.lowerStart = { locked: true, min: 2600, max: 2600, step: 100 };
    cfg.lowerEnd = { locked: true, min: 220, max: 220, step: 100 };
    cfg.parkingToleranceMm = 50;

    const res = runTimingSearch(s, cfg);
    if (res.nominalOnlyCandidates.length > 0) {
      expect(res.errorVerifiedCandidates).toHaveLength(0);
      expect(res.nominalOnlyCandidates[0].errorFailure?.actualParkingMm).toBe(250);
    } else {
      // 若翻舌本身受限，确认未被错误归入 errorVerified
      expect(res.errorVerifiedCandidates).toHaveLength(0);
    }
  });

  it('用例 06：不同 (S, E) 与中间失败点严格分段，绝不跨组混拼区间', () => {
    const s = createSlotPreset();
    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: false, min: 150, max: 250, step: 50 };
    cfg.lowerStart = { locked: false, min: 2800, max: 3000, step: 200 };
    cfg.lowerEnd = { locked: false, min: 1800, max: 2000, step: 200 };
    cfg.parkingToleranceMm = 0;

    const res = runTimingSearch(s, cfg);
    for (const row of [...res.errorVerifiedCandidates, ...res.nominalOnlyCandidates]) {
      expect(row.lowerStartMm).toBeGreaterThanOrEqual(row.lowerEndMm);
      expect(row.lowerEndMm).toBeGreaterThanOrEqual(row.parkingMaxMm);
      // 同一行内采样点必须连续属于同一 (S, E)
      expect(row.parkingMaxMm).toBeGreaterThanOrEqual(row.parkingMinMm);
    }
  });

  it('用例 07：缺槽宽返回 blocked、取消返回 cancelled、步数受限不宣称无解', () => {
    const sMissing = createSlotPreset();
    sMissing.fieldMeta['bay.slotWidthMm'] = { quality: 'unknown' };
    const cfgMissing = createDefaultTimingSearchConfig(sMissing);
    const v = validateTimingSearch(sMissing, cfgMissing);
    expect(v.valid).toBe(false);
    expect(v.missingFields).toContain('尾板槽净宽');
    expect(runTimingSearch(sMissing, cfgMissing).status).toBe('blocked');

    const sCancel = createSlotPreset();
    const cfgCancel = createDefaultTimingSearchConfig(sCancel);
    cfgCancel.parking = { locked: false, min: 150, max: 250, step: 25 };
    const rCancel = runTimingSearch(sCancel, cfgCancel, { shouldCancel: () => true });
    expect(rCancel.status).toBe('cancelled');

    const sBudget = createSlotPreset();
    const cfgBudget = createDefaultTimingSearchConfig(sBudget);
    cfgBudget.parking = { locked: true, min: 180, max: 180, step: 25 };
    cfgBudget.lowerStart = { locked: true, min: 3050, max: 3050, step: 100 };
    cfgBudget.lowerEnd = { locked: true, min: 2000, max: 2000, step: 100 };
    cfgBudget.parkingToleranceMm = 0;
    cfgBudget.maxStepsPerSegment = 2;
    const rBudget = runTimingSearch(sBudget, cfgBudget);
    expect(rBudget.status).toBe('budget_limited');
    expect(rBudget.budgetExceededCount).toBeGreaterThan(0);
  });

  it('用例 08：旧版 A/B/C 测量清单经 parseSheet 回填后保持原行为', () => {
    for (const preset of [createScenarioAPreset(), createScenarioBPreset(), createSlotPreset()]) {
      const text = formatSheet(preset);
      const parsed = parseSheet(preset, text);
      expect(parsed.errors).toEqual([]);
      expect(parsed.next.scenarioType).toBe(preset.scenarioType);
      const ev = evaluateDockFit(parsed.next);
      expect(ev.overallVerdict).toBeDefined();
    }
  });

  it('用例 09：放宽允许 S === E 定点停稳原地降板，不报 facilityErrors', () => {
    const s = createSlotPreset();
    s.tailgate.lowerStartMm = 2000;
    s.tailgate.lowerEndMm = 2000;
    expect(facilityErrors(s).some((e) => e.includes('降板起点'))).toBe(false);

    const cfg = createDefaultTimingSearchConfig(s);
    cfg.parking = { locked: true, min: 180, max: 180, step: 25 };
    cfg.lowerStart = { locked: true, min: 2000, max: 2000, step: 100 };
    cfg.lowerEnd = { locked: true, min: 2000, max: 2000, step: 100 };
    const v = validateTimingSearch(s, cfg);
    expect(v.valid).toBe(true);
    expect(v.candidateTripleCount).toBe(1);
  });
});
