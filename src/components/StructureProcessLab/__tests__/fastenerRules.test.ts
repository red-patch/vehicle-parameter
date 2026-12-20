// ============================================================================
// VPW Phase 2「结构工艺」标准件防错规则引擎与白名单校验单元测试（对应定稿 §5.3）
// ============================================================================

import { describe, expect, it } from 'vitest';
import { evaluateFastenerRules } from '../engine/fastenerRules';
import { createSeedWhitelistItems, validateWhitelistJson } from '../useWhitelistStore';

describe('fastenerRules - 5 条确定性防错硬规则', () => {
  it('1. 底盘高振（chassis_high）依 DIN 25201 严禁推荐 DIN 127 普通弹垫，并推荐 Nord-Lock/Loctite 243', () => {
    const res = evaluateFastenerRules({
      vibration: 'chassis_high',
      serviceFrequency: 'once',
      tempClass: 'ambient',
      loadClass: 'structural',
      environment: 'outdoor_rain',
      materialPair: 'carbon_steel_dacromet_on_steel',
    });

    expect(res.forbiddenItems.some((s) => s.includes('DIN 127'))).toBe(true);
    expect(res.recommendedAntiLoose.some((s) => s.includes('DIN 127'))).toBe(false);
    expect(res.recommendedAntiLoose.some((s) => s.includes('Nord-Lock'))).toBe(true);
    expect(res.alerts.some((a) => a.id === 'rule-din25201-chassis-high' && a.severity === 'danger')).toBe(true);
  });

  it('2. 频繁拆装或高温工况禁用一次性尼龙锁母（DIN 985）与永久螺纹胶', () => {
    const frequentRes = evaluateFastenerRules({
      vibration: 'body_medium',
      serviceFrequency: 'frequent',
      tempClass: 'ambient',
      loadClass: 'non_structural',
      environment: 'outdoor_rain',
      materialPair: 'carbon_steel_dacromet_on_steel',
    });
    expect(frequentRes.forbiddenItems.some((s) => s.includes('DIN 985'))).toBe(true);
    expect(frequentRes.recommendedAntiLoose.some((s) => s.includes('DIN 985'))).toBe(false);

    const highTempRes = evaluateFastenerRules({
      vibration: 'body_medium',
      serviceFrequency: 'once',
      tempClass: 'high',
      loadClass: 'secondary',
      environment: 'indoor_dry',
      materialPair: 'carbon_steel_dacromet_on_steel',
    });
    expect(highTempRes.forbiddenItems.some((s) => s.includes('DIN 985'))).toBe(true);
    expect(highTempRes.alerts.some((a) => a.id === 'rule-frequent-or-hightemp')).toBe(true);
  });

  it('3. 不锈钢 + 不锈钢（304+304 / 316+316）必然触发冷焊咬死（Galling）强警告', () => {
    const res = evaluateFastenerRules({
      vibration: 'body_medium',
      serviceFrequency: 'periodic',
      tempClass: 'ambient',
      loadClass: 'secondary',
      environment: 'outdoor_rain',
      materialPair: 'ss304_on_ss304',
    });
    expect(res.alerts.some((a) => a.id === 'rule-ss-galling' && a.title.includes('冷焊咬死'))).toBe(true);
  });

  it('4. 主承重结构位误用 304/316 不锈钢必触发强度等级不足（A2-70 vs 8.8/10.9）红灯警告', () => {
    const res = evaluateFastenerRules({
      vibration: 'chassis_high',
      serviceFrequency: 'once',
      tempClass: 'ambient',
      loadClass: 'structural',
      environment: 'salt_spray',
      materialPair: 'ss316_on_al',
    });
    expect(res.alerts.some((a) => a.id === 'rule-structural-strength' && a.severity === 'danger')).toBe(true);
    expect(res.alerts.some((a) => a.id === 'rule-galvanic-corrosion')).toBe(true);
  });

  it('5. 铝件/喷漆件表面提示慎用锯齿法兰防啃伤防腐层', () => {
    const res = evaluateFastenerRules({
      vibration: 'chassis_high',
      serviceFrequency: 'periodic',
      tempClass: 'ambient',
      loadClass: 'secondary',
      environment: 'outdoor_rain',
      materialPair: 'carbon_steel_dacromet_on_al',
      paintedOrSoftSurface: true,
    });
    expect(res.recommendedAntiLoose.some((s) => s.includes('防啃伤防腐层'))).toBe(true);
  });
});

describe('useWhitelistStore - JSON 备份校验', () => {
  it('校验合法 v1 备份通过，拒绝错误 payloadType 或高版本 schemaVersion', () => {
    const ok = validateWhitelistJson({
      schemaVersion: 1,
      payloadType: 'vpw-process-whitelist',
      items: createSeedWhitelistItems(),
    });
    expect(ok.valid).toBe(true);
    expect(ok.workspace?.items.length).toBeGreaterThanOrEqual(7);

    const wrongType = validateWhitelistJson({
      schemaVersion: 1,
      payloadType: 'vpw-bom-workspace',
      items: [],
    });
    expect(wrongType.valid).toBe(false);

    const futureVersion = validateWhitelistJson({
      schemaVersion: 2,
      payloadType: 'vpw-process-whitelist',
      items: [],
    });
    expect(futureVersion.valid).toBe(false);
  });
});
