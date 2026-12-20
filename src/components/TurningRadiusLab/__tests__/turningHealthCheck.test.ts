import { describe, expect, it } from 'vitest';
import { calculateTurningGeometry, createPresetVehicle } from '../../../utils/turningGeometry';
import { runTurningHealthCheck } from '../turningHealthCheck';

describe('turningHealthCheck', () => {
  it('默认园区无人车预设应无 fail 异常', () => {
    const input = createPresetVehicle('unmanned_campus');
    const result = calculateTurningGeometry(input);
    const checks = runTurningHealthCheck({ input, result, envelopeMode: 'safety' });
    expect(checks).toHaveLength(6);
    expect(checks.filter((c) => c.status === 'fail')).toHaveLength(0);
  });

  it('超大轴距配极小转角应触发 GB 1589 不通过与族群红线告警', () => {
    const input = {
      ...createPresetVehicle('light_truck'),
      wheelbaseM: 6.5,
      frontSteerDeg: 18,
    };
    const result = calculateTurningGeometry(input);
    const checks = runTurningHealthCheck({ input, result, envelopeMode: 'regulation' });
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(byId.gb1589_compliance.status).toBe('fail');
    expect(byId.family_redline.status).toBe('warn');
  });

  it('工程精校模式下内前轮角小于外前轮角应触发反阿克曼 fail', () => {
    const input = {
      ...createPresetVehicle('unmanned_campus'),
      inputMode: 'engineering' as const,
      frontInnerDeg: 28,
      frontOuterDeg: 35,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    };
    const result = calculateTurningGeometry(input);
    const checks = runTurningHealthCheck({ input, result, envelopeMode: 'safety' });
    const ack = checks.find((c) => c.id === 'ackermann_or_arch');
    expect(ack?.status).toBe('fail');
  });
});
