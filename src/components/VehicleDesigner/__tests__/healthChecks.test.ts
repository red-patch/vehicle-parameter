import { describe, it, expect } from 'vitest';
import { deriveAllMetrics, INITIAL_PARAMS } from '../deriveParams';
import { VEHICLE_PRESETS } from '../engine/presets';
import { evaluateHealth } from '../engine/healthChecks';

describe('evaluateHealth：工程冲突与法规红线体检', () => {
  it('默认主力车型与全套内置预设均无严重阻塞错误', () => {
    const derived = deriveAllMetrics(INITIAL_PARAMS);
    const issues = evaluateHealth(INITIAL_PARAMS, derived);
    expect(issues.filter(i => i.severity === 'error')).toEqual([]);

    for (const preset of VEHICLE_PRESETS) {
      const pIssues = evaluateHealth(preset.params, deriveAllMetrics(preset.params));
      expect(
        pIssues.filter(i => i.severity === 'error'),
        `预设「${preset.name}」存在阻塞错误`,
      ).toEqual([]);
    }
  });

  it('货台过低触发轮包干涉并提供一键抬升修复补丁', () => {
    const bad = { ...INITIAL_PARAMS, platformHeight: 520 };
    const issues = evaluateHealth(bad, deriveAllMetrics(bad));
    const wheelIssue = issues.find(i => i.id === 'wheel-conflict');
    expect(wheelIssue).toBeDefined();
    expect(wheelIssue?.quickFix).toBeDefined();

    const fixed = { ...bad, ...wheelIssue!.quickFix!.patch };
    const afterIssues = evaluateHealth(fixed, deriveAllMetrics(fixed));
    expect(afterIssues.find(i => i.id === 'wheel-conflict')).toBeUndefined();
  });

  it('电池电量拉大后识别垂直布置空间不足并给出修复方案', () => {
    const highKwh = { ...INITIAL_PARAMS, batteryKwh: 120, platformHeight: 500 };
    const issues = evaluateHealth(highKwh, deriveAllMetrics(highKwh));
    const batIssue = issues.find(i => i.id === 'battery-pack-conflict');
    expect(batIssue).toBeDefined();
    expect(batIssue?.quickFix?.patch.platformHeight).toBeGreaterThan(500);
  });

  it('货厢高于主雷达时发出后向遮挡预警并支持一键抬高雷达', () => {
    const blocked = { ...INITIAL_PARAMS, overallHeight: 2450, sensorTopHeight: 2150 };
    const issues = evaluateHealth(blocked, deriveAllMetrics(blocked));
    const lidarIssue = issues.find(i => i.id === 'rear-lidar-blocked');
    expect(lidarIssue).toBeDefined();

    const fixed = { ...blocked, ...lidarIssue!.quickFix!.patch };
    const after = evaluateHealth(fixed, deriveAllMetrics(fixed));
    expect(after.find(i => i.id === 'rear-lidar-blocked')).toBeUndefined();
  });

  it('切到非机动车道法规红线时对超长超宽超重车报 error', () => {
    const over = { ...INITIAL_PARAMS, regulationProfile: 'non_motor' as const, payloadKg: 1500 };
    const issues = evaluateHealth(over, deriveAllMetrics(over));
    expect(issues.some(i => i.id === 'regulation-width')).toBe(true);
    expect(issues.some(i => i.id === 'regulation-gvw')).toBe(true);
  });
});
