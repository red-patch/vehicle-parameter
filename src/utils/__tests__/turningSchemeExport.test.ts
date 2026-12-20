import { describe, expect, it } from 'vitest';
import {
  MAX_TURNING_SCHEMES,
  TURNING_SCHEMES_STORAGE_KEY,
  loadTurningSchemes,
  saveTurningScheme,
} from '../../components/TurningRadiusLab/schemeStorage';
import { buildTurningMarkdownReport } from '../../components/TurningRadiusLab/exportUtils';
import { PRIMARY_COLOR, type TurningSlotConfig } from '../../components/TurningRadiusLab/types';
import { calculateTurningGeometry, createPresetVehicle } from '../turningGeometry';

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
};

const makePrimarySlot = (): TurningSlotConfig => ({
  id: 'primary',
  role: 'primary',
  color: PRIMARY_COLOR,
  visible: true,
  input: createPresetVehicle('unmanned_campus', '测试无人车A'),
  fieldSources: {
    frontOverhangM: 'estimated',
    rearOverhangM: 'derived',
    frontSteerDeg: 'estimated',
  },
  nominalTurningRadiusM: null,
  nominalRadiusType: 'wheel_outer',
  nominalSteerWarning: null,
  missingRequired: [],
});

describe('turningSchemeExport - 方案存档持久化与 Markdown 导出', () => {
  it('1. 存档与重载应完整保留 fieldSources 的 [估]/[推] 状态', () => {
    const storage = createMemoryStorage();
    const slot = makePrimarySlot();
    const res = saveTurningScheme(
      {
        name: '园区方案1',
        scenario: 'l_turn_90',
        roadWidthM: 3.8,
        filletRadiusM: 1.0,
        envelopeMode: 'safety',
        primaryVehicle: slot,
        competitors: [],
      },
      { storage },
    );
    expect(res.ok).toBe(true);

    const loaded = loadTurningSchemes(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].primaryVehicle.fieldSources.frontOverhangM).toBe('estimated');
    expect(loaded[0].primaryVehicle.fieldSources.rearOverhangM).toBe('derived');
    expect(loaded[0].scenario).toBe('l_turn_90');
    expect(loaded[0].roadWidthM).toBe(3.8);
  });

  it('2. 达到 50 套上限时阻断新增（不静默淘汰），但允许同名覆盖', () => {
    const storage = createMemoryStorage();
    const slot = makePrimarySlot();
    for (let i = 0; i < MAX_TURNING_SCHEMES; i++) {
      const r = saveTurningScheme(
        {
          name: `方案-${i}`,
          scenario: 'icr',
          roadWidthM: 7.0,
          filletRadiusM: 0,
          envelopeMode: 'safety',
          primaryVehicle: slot,
          competitors: [],
        },
        { storage },
      );
      expect(r.ok).toBe(true);
    }

    const blocked = saveTurningScheme(
      {
        name: '第51套方案',
        scenario: 'icr',
        roadWidthM: 7.0,
        filletRadiusM: 0,
        envelopeMode: 'safety',
        primaryVehicle: slot,
        competitors: [],
      },
      { storage },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe('LIMIT_REACHED');
    }

    // 同名覆盖应允许
    const overwritten = saveTurningScheme(
      {
        name: '方案-0',
        scenario: 'u_turn_180',
        roadWidthM: 8.5,
        filletRadiusM: 0,
        envelopeMode: 'regulation',
        primaryVehicle: slot,
        competitors: [],
      },
      { storage, overwriteExisting: true },
    );
    expect(overwritten.ok).toBe(true);
    expect(loadTurningSchemes(storage)).toHaveLength(MAX_TURNING_SCHEMES);
  });

  it('3. 捕获 QuotaExceededError 返回明确错误码', () => {
    const storage = createMemoryStorage();
    storage.setItem = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
    const res = saveTurningScheme(
      {
        name: '超限测试',
        scenario: 'icr',
        roadWidthM: 7.0,
        filletRadiusM: 0,
        envelopeMode: 'safety',
        primaryVehicle: makePrimarySlot(),
        competitors: [],
      },
      { storage },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('QUOTA_EXCEEDED');
    }
    expect(storage.getItem(TURNING_SCHEMES_STORAGE_KEY)).toBeNull();
  });

  it('4. Markdown 评审简报保留 [估] 标注与估算来源声明', () => {
    const slot = makePrimarySlot();
    const md = buildTurningMarkdownReport({
      evaluatedSlots: [{ slot, result: calculateTurningGeometry(slot.input) }],
      envelopeMode: 'safety',
      scenario: 'u_turn_180',
      roadWidthM: 7.5,
      filletRadiusM: 0,
    });
    expect(md).toContain('# 转弯半径评审简报：测试无人车A');
    expect(md).toContain('[估]');
    expect(md).toContain('估算来源声明');
    expect(md).toContain('GB 1589');
  });
});
