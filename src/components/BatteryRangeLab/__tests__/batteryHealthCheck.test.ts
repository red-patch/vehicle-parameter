import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BRAKING_ENV,
  DEFAULT_LOAD_VIEW,
  DEFAULT_VEHICLE_PHYSICS,
  createDefaultBatteryRangeState,
} from '../../DynamicsSelection/engine/constants';
import {
  computeForwardRange,
  solveReverseBatterySizing,
} from '../../DynamicsSelection/engine/rangeModel';
import { evaluateBatteryHealthChecks } from '../batteryHealthCheck';

describe('evaluateBatteryHealthChecks', () => {
  it('默认 2.5t 城配常温方案 7 条体检应全部为 pass', () => {
    const br = createDefaultBatteryRangeState();
    const scenario = br.scenarios[0];
    const forward = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      br,
      scenario,
      br.selectedPackKwh,
    );
    const reverse = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      br,
      scenario,
    );

    const checks = evaluateBatteryHealthChecks({
      batteryRange: br,
      scenario,
      forward,
      reverse,
    });

    expect(checks).toHaveLength(7);
    expect(checks.every((c) => c.status === 'pass')).toBe(true);
  });

  it('低速高效率、高能量密度、低温未折减再生与超重应准确触发对应告警', () => {
    const br = {
      ...createDefaultBatteryRangeState(),
      selectedPackKwh: 80,
      referenceBatteryKwh: 30,
      packEnergyDensityWhKg: 230,
      motorInverterEfficiency: 0.93,
      enableMassCoupling: true,
    };
    const lowSpeedColdScenario = {
      ...br.scenarios[0],
      tempCapacityRatio: 0.78,
      regenPowerScale: 1.0,
      segments: [{ id: 's1', label: '低速巡航', speedKmh: 10, gradePct: 0, timeSharePct: 100 }],
    };
    const forward = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      br,
      lowSpeedColdScenario,
      br.selectedPackKwh,
    );
    const reverse = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      br,
      lowSpeedColdScenario,
    );

    const checks = evaluateBatteryHealthChecks({
      batteryRange: br,
      scenario: lowSpeedColdScenario,
      forward,
      reverse,
    });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c.status]));

    expect(byId.low_speed_motor_eff).toBe('warn');
    expect(byId.energy_density).toBe('warn');
    expect(byId.cold_regen_consistency).toBe('warn');
    expect(byId.gvw_limit).toBe('fail');
  });

  it('分段占比合计不等于 100% 时 weight_sum 应报 fail', () => {
    const br = createDefaultBatteryRangeState();
    const brokenScenario = {
      ...br.scenarios[0],
      segments: [{ id: 's1', label: '巡航', speedKmh: 30, gradePct: 0, timeSharePct: 80 }],
    };
    const forward = computeForwardRange(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      br,
      brokenScenario,
      br.selectedPackKwh,
    );
    const reverse = solveReverseBatterySizing(
      DEFAULT_VEHICLE_PHYSICS,
      DEFAULT_BRAKING_ENV,
      DEFAULT_LOAD_VIEW,
      br,
      brokenScenario,
    );

    const checks = evaluateBatteryHealthChecks({
      batteryRange: br,
      scenario: brokenScenario,
      forward,
      reverse,
    });
    const weightCheck = checks.find((c) => c.id === 'weight_sum');
    expect(weightCheck?.status).toBe('fail');
  });
});
