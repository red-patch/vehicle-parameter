import { GRAVITY_MS2 } from './constants';
import { evaluateBrakingMode } from './brakingModel';
import type {
  BrakingEnvParams,
  MassAndCgState,
  SizingBrakeMode,
  VehiclePhysicsParams,
} from '../types';

export interface IsoDecelReference {
  g: number;
  label: string;
  isRegulatory?: boolean;
}

/** 等减速度参考线（含 ECE R13-H / GB 21670 0 型试验 MFDD 0.65g 法规下限） */
export const ISO_DECEL_REFS: readonly IsoDecelReference[] = [
  { g: 0.4, label: '0.40g' },
  { g: 0.65, label: '0.65g (ECE R13-H)', isRegulatory: true },
  { g: 0.8, label: '0.80g' },
  { g: 0.9, label: '0.90g' },
];

export const ECE_R13H_MIN_G = 0.65;

export interface BrakingSpecPoint {
  id: string;
  speedKmh: number;
  distanceM: number;
}

export interface EvaluatedSpecPoint {
  id: string;
  speedKmh: number;
  distanceM: number;
  vMs: number;
  avgDecelMs2: number;
  avgDecelG: number;
  equivTimeSec: number;
  meetsEceR13H: boolean;
}

export interface BrakingFitResult {
  valid: boolean;
  reason?: string;
  t0Sec: number;
  t0Ms: number;
  aSteadyMs2: number;
  aSteadyG: number;
  rmseM: number;
  clampedT0: boolean;
  points: EvaluatedSpecPoint[];
  avgDistanceM: number;
  avgDecelMs2: number;
  avgDecelG: number;
  avgEquivTimeSec: number;
}

export interface ModelCheckpointRow {
  speedKmh: number;
  stopDistanceM: number | null;
  sSysM: number;
  sRiseM: number;
  sFullM: number;
  delaySharePct: number;
  avgDecelMs2: number | null;
  avgDecelG: number | null;
  equivTimeSec: number | null;
  meetsEceR13H: boolean;
}

export interface BrakingDiagnosticItem {
  tone: 'info' | 'success' | 'warning' | 'danger';
  text: string;
}

/** 默认示例：典型 L4 无人车原稿（A 组）与修订（B 组）制动距离规格对照 */
export const DEFAULT_SPEC_GROUP_A: BrakingSpecPoint[] = [
  { id: 'a-10', speedKmh: 10, distanceM: 1.0 },
  { id: 'a-15', speedKmh: 15, distanceM: 1.5 },
  { id: 'a-20', speedKmh: 20, distanceM: 2.0 },
  { id: 'a-40', speedKmh: 40, distanceM: 7.0 },
];

export const DEFAULT_SPEC_GROUP_B: BrakingSpecPoint[] = [
  { id: 'b-10', speedKmh: 10, distanceM: 1.2 },
  { id: 'b-15', speedKmh: 15, distanceM: 1.8 },
  { id: 'b-20', speedKmh: 20, distanceM: 2.4 },
  { id: 'b-40', speedKmh: 40, distanceM: 9.6 },
];

/** 等减速度抛物线 s = v² / (2 * gFactor * g) */
export function computeIsoDecelDistanceM(speedKmh: number, gFactor: number): number {
  if (speedKmh <= 0 || gFactor <= 0) return 0;
  const vMs = speedKmh / 3.6;
  return (vMs * vMs) / (2 * gFactor * GRAVITY_MS2);
}

/** 由拟合参数预测给定初速下的制动距离 s = t0*v + v²/(2a) */
export function predictFittedDistanceM(
  speedKmh: number,
  t0Sec: number,
  aSteadyMs2: number,
): number {
  if (speedKmh <= 0 || aSteadyMs2 <= 0) return 0;
  const vMs = speedKmh / 3.6;
  return Math.max(0, t0Sec * vMs + (vMs * vMs) / (2 * aSteadyMs2));
}

/** 单点反算平均减速度 a = v²/(2s) 与等价制动时间 t = 2s/v */
export function evaluateBrakingSpecPoint(
  point: BrakingSpecPoint,
): EvaluatedSpecPoint | null {
  if (
    !Number.isFinite(point.speedKmh) ||
    !Number.isFinite(point.distanceM) ||
    point.speedKmh <= 0 ||
    point.distanceM <= 0
  ) {
    return null;
  }
  const vMs = point.speedKmh / 3.6;
  const avgDecelMs2 = (vMs * vMs) / (2 * point.distanceM);
  const avgDecelG = avgDecelMs2 / GRAVITY_MS2;
  const equivTimeSec = (2 * point.distanceM) / vMs;
  return {
    id: point.id,
    speedKmh: point.speedKmh,
    distanceM: point.distanceM,
    vMs,
    avgDecelMs2,
    avgDecelG,
    equivTimeSec,
    meetsEceR13H: avgDecelG >= ECE_R13H_MIN_G - 1e-6,
  };
}

/**
 * 最小二乘反推拟合：s = t0 * v + v^2 / (2 * a)
 * 令 k = 1 / (2a)，直接最小化距离平方误差 Σ(s_i - t0*v_i - k*v_i^2)^2。
 */
export function fitBrakingKinematics(
  rawPoints: BrakingSpecPoint[],
): BrakingFitResult {
  const evaluated = rawPoints
    .map(evaluateBrakingSpecPoint)
    .filter((p): p is EvaluatedSpecPoint => p !== null)
    .sort((a, b) => a.speedKmh - b.speedKmh);

  const emptyBase: BrakingFitResult = {
    valid: false,
    t0Sec: 0,
    t0Ms: 0,
    aSteadyMs2: 0,
    aSteadyG: 0,
    rmseM: 0,
    clampedT0: false,
    points: evaluated,
    avgDistanceM: 0,
    avgDecelMs2: 0,
    avgDecelG: 0,
    avgEquivTimeSec: 0,
  };

  if (evaluated.length < 2) {
    return { ...emptyBase, reason: '至少需要 2 个不同初速的有效规格点' };
  }

  const uniqueSpeeds = new Set(evaluated.map((p) => p.speedKmh));
  if (uniqueSpeeds.size < 2) {
    return { ...emptyBase, reason: '需要至少 2 个不同初速点才能分离延迟与减速度' };
  }

  let sVV = 0;
  let sVV2 = 0;
  let sV2V2 = 0;
  let sVS = 0;
  let sV2S = 0;

  for (const p of evaluated) {
    const v = p.vMs;
    const v2 = v * v;
    sVV += v * v;
    sVV2 += v * v2;
    sV2V2 += v2 * v2;
    sVS += v * p.distanceM;
    sV2S += v2 * p.distanceM;
  }

  const det = sVV * sV2V2 - sVV2 * sVV2;
  if (Math.abs(det) <= 1e-12) {
    return { ...emptyBase, reason: '数据点共线，无法唯一求解拟合参数' };
  }

  let t0Sec = (sVS * sV2V2 - sV2S * sVV2) / det;
  let k = (sVV * sV2S - sVV2 * sVS) / det;
  let clampedT0 = false;

  if (t0Sec < 0) {
    clampedT0 = true;
    t0Sec = 0;
    k = sV2S / sV2V2;
  }

  if (k <= 1e-6) {
    return {
      ...emptyBase,
      reason: '数据随车速增长过缓，无法拟合出正的稳态减速度',
    };
  }

  const aSteadyMs2 = 1 / (2 * k);
  const aSteadyG = aSteadyMs2 / GRAVITY_MS2;

  let sqErr = 0;
  let sumDist = 0;
  let sumDecel = 0;
  let sumTime = 0;
  for (const p of evaluated) {
    const pred = t0Sec * p.vMs + k * p.vMs * p.vMs;
    const err = p.distanceM - pred;
    sqErr += err * err;
    sumDist += p.distanceM;
    sumDecel += p.avgDecelMs2;
    sumTime += p.equivTimeSec;
  }

  const n = evaluated.length;
  const rmseM = Math.sqrt(sqErr / n);
  const avgDecelMs2 = sumDecel / n;

  return {
    valid: true,
    t0Sec,
    t0Ms: t0Sec * 1000,
    aSteadyMs2,
    aSteadyG,
    rmseM,
    clampedT0,
    points: evaluated,
    avgDistanceM: sumDist / n,
    avgDecelMs2,
    avgDecelG: avgDecelMs2 / GRAVITY_MS2,
    avgEquivTimeSec: sumTime / n,
  };
}

const STANDARD_CHECKPOINT_SPEEDS = [10, 15, 20, 30, 40, 50, 60];

/** 按典型验收初速生成当前模型（默认 AEB）的制动验收速查表 */
export function buildModelCheckpointRows(
  mode: SizingBrakeMode,
  physics: VehiclePhysicsParams,
  brakingEnv: BrakingEnvParams,
  massState: MassAndCgState,
): ModelCheckpointRow[] {
  const speedSet = new Set<number>(STANDARD_CHECKPOINT_SPEEDS);
  if (
    brakingEnv.brakeInitialSpeedKmh >= 5 &&
    brakingEnv.brakeInitialSpeedKmh <= 120
  ) {
    speedSet.add(Math.round(brakingEnv.brakeInitialSpeedKmh));
  }
  const speeds = Array.from(speedSet).sort((a, b) => a - b);

  return speeds.map((speedKmh) => {
    const res = evaluateBrakingMode(mode, speedKmh, physics, brakingEnv, massState);
    if (res.status === 'runaway' || res.stopDistanceM === null || res.stopDistanceM <= 0) {
      return {
        speedKmh,
        stopDistanceM: null,
        sSysM: res.sSysM,
        sRiseM: res.sRiseM,
        sFullM: res.sFullM,
        delaySharePct: 0,
        avgDecelMs2: null,
        avgDecelG: null,
        equivTimeSec: null,
        meetsEceR13H: false,
      };
    }

    const vMs = speedKmh / 3.6;
    const avgDecelMs2 = (vMs * vMs) / (2 * res.stopDistanceM);
    const avgDecelG = avgDecelMs2 / GRAVITY_MS2;
    const equivTimeSec = (2 * res.stopDistanceM) / vMs;
    const delaySharePct = ((res.sSysM + res.sRiseM) / res.stopDistanceM) * 100;

    return {
      speedKmh,
      stopDistanceM: res.stopDistanceM,
      sSysM: res.sSysM,
      sRiseM: res.sRiseM,
      sFullM: res.sFullM,
      delaySharePct,
      avgDecelMs2,
      avgDecelG,
      equivTimeSec,
      meetsEceR13H: avgDecelG >= ECE_R13H_MIN_G - 1e-6,
    };
  });
}

/** 为典型初速模型验收表生成自动工程诊断结论 */
export function generateModelDiagnostics(
  rows: ModelCheckpointRow[],
  brakingEnv: BrakingEnvParams,
): BrakingDiagnosticItem[] {
  const items: BrakingDiagnosticItem[] = [];
  const row20 = rows.find((r) => r.speedKmh === 20);
  const row40 = rows.find((r) => r.speedKmh === 40);

  if (row20 && row20.stopDistanceM !== null && row20.delaySharePct >= 45) {
    items.push({
      tone: 'info',
      text: `低速段（20 km/h）延迟与建压距离占比达 ${row20.delaySharePct.toFixed(0)}%：该速度段主要受感知/执行/建压时间主导，优化卡钳制动力收效有限，应优先压缩系统总延迟（当前 ${(brakingEnv.senseDelayMs + brakingEnv.actDelayMs + brakingEnv.pressureRiseMs * 0.5).toFixed(0)} ms 等效延迟）。`,
    });
  }

  if (row40 && row40.avgDecelG !== null) {
    if (row40.avgDecelG >= ECE_R13H_MIN_G) {
      items.push({
        tone: 'success',
        text: `40 km/h 反算平均减速度为 ${row40.avgDecelG.toFixed(2)}g（${row40.avgDecelMs2?.toFixed(2)} m/s²），满足 ECE R13-H / GB 21670 0.65g 法规下限。`,
      });
    } else {
      items.push({
        tone: 'warning',
        text: `40 km/h 反算平均减速度仅 ${row40.avgDecelG.toFixed(2)}g（低于 0.65g 法规下限），需检查路面附着、建压延迟或提高目标减速度。`,
      });
    }
  }

  return items;
}

/** 为规格/实测点反推结果生成自动工程体检结论 */
export function generateSpecAuditDiagnostics(
  fitA: BrakingFitResult,
  fitB: BrakingFitResult | null,
  roadFrictionMu: number,
  labelA = 'A 组',
  labelB = 'B 组',
): BrakingDiagnosticItem[] {
  const items: BrakingDiagnosticItem[] = [];

  const auditOne = (fit: BrakingFitResult, name: string) => {
    if (!fit.valid) return;
    if (fit.aSteadyG > roadFrictionMu + 0.05) {
      items.push({
        tone: 'danger',
        text: `${name}拟合稳态减速度高达 ${fit.aSteadyG.toFixed(2)}g（t₀=${fit.t0Ms.toFixed(0)} ms），已超出当前路面附着上限 μ=${roadFrictionMu.toFixed(2)}，常规轮胎难以物理实现，存在验收风险。`,
      });
    } else if (fit.aSteadyG > 0.95) {
      items.push({
        tone: 'warning',
        text: `${name}拟合稳态减速度为 ${fit.aSteadyG.toFixed(2)}g（t₀=${fit.t0Ms.toFixed(0)} ms），指标偏激进，需确认轮胎抓地力与满载稳定性。`,
      });
    } else {
      items.push({
        tone: 'success',
        text: `${name}拟合稳态减速度 ${fit.aSteadyG.toFixed(2)}g（${fit.aSteadyMs2.toFixed(2)} m/s²）、等效延迟 t₀=${fit.t0Ms.toFixed(0)} ms，处于合理工程区间。`,
      });
    }

    const lowPts = fit.points.filter((p) => p.speedKmh <= 20);
    if (lowPts.length >= 2) {
      const times = lowPts.map((p) => p.equivTimeSec);
      const mean = times.reduce((a, b) => a + b, 0) / times.length;
      const maxDev = Math.max(...times.map((t) => Math.abs(t - mean)));
      if (mean > 0 && maxDev / mean < 0.08) {
        items.push({
          tone: 'info',
          text: `${name}低速段（≤20 km/h）等价制动时间近乎恒定在 ${mean.toFixed(2)} s，说明低速指标本质为时间约束，真正考验制动能力的是最高速点（${fit.points[fit.points.length - 1].speedKmh} km/h，反算 ${fit.points[fit.points.length - 1].avgDecelG.toFixed(2)}g）。`,
        });
      }
    }
  };

  auditOne(fitA, labelA);
  if (fitB && fitB.valid) {
    auditOne(fitB, labelB);

    const lastA = fitA.points[fitA.points.length - 1];
    const lastB = fitB.points[fitB.points.length - 1];
    if (fitA.valid && lastA && lastB && lastA.speedKmh === lastB.speedKmh) {
      const ratio = lastB.distanceM / lastA.distanceM;
      const diffPct = Math.abs(ratio - 1) * 100;
      if (diffPct >= 5) {
        items.push({
          tone: 'warning',
          text: `${labelA}与${labelB}在 ${lastA.speedKmh} km/h 处距离相差 ${diffPct.toFixed(0)}%（${lastA.distanceM.toFixed(1)}m vs ${lastB.distanceM.toFixed(1)}m），验收前务必锁定唯一基准版本。`,
        });
      }
    }
  }

  return items;
}
