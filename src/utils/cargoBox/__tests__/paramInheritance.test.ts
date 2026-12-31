import { describe, expect, it } from 'vitest';
import {
  applyFieldSync,
  BUILTIN_CARGO_TEMPLATES,
  cleanupChildrenOnBaseDelete,
  deriveVariantScheme,
  detectChangedGroups,
  instantiateSchemeFromTemplate,
  previewBatchSync,
  propagateFromBase,
  resolveBoxGeometry,
  setParamCertainty,
  type CargoScheme,
} from '../index';

function makeBase(id = 's-base', projectId = 'p1', name = '母本A'): CargoScheme {
  return instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], projectId, name, id);
}

describe('paramInheritance 两层参数共享与同步引擎', () => {
  it('deriveVariantScheme 默认继承箱体/底盘/构件/参照物并独立门型，且将二次派生拍平到根母本', () => {
    const base = makeBase('s-root', 'p1', '根母本');
    const v1 = deriveVariantScheme(base, { name: '变体1', id: 's-v1' });
    expect(v1.inheritance).toEqual({
      baseSchemeId: 's-root',
      inheritedGroups: ['box', 'chassis', 'members', 'env'],
    });

    const v2 = deriveVariantScheme(v1, { name: '变体2', id: 's-v2' });
    expect(v2.inheritance?.baseSchemeId).toBe('s-root');
    expect(v2.inheritance?.inheritedGroups).toEqual(['box', 'chassis', 'members', 'env']);
  });

  it('detectChangedGroups 忽略门扇预览开度 openRatio，避免开关门演示误触发继承编辑弹窗', () => {
    const base = makeBase();
    const previewed: CargoScheme = {
      ...base,
      doors: base.doors.map((d) => ({
        ...d,
        leaves: d.leaves.map((l) => ({ ...l, openRatio: 1 })),
      })),
    };
    expect(detectChangedGroups(base, previewed)).toEqual([]);

    const editedDoor: CargoScheme = {
      ...base,
      doors: base.doors.map((d, i) => (i === 0 ? { ...d, structWidthMm: d.structWidthMm + 100 } : d)),
    };
    expect(detectChangedGroups(base, editedDoor)).toEqual(['doors']);
  });

  it('propagateFromBase 自动传播母本箱体修改给派生变体，保持变体独立门型且保护其锁死参数', () => {
    const base = makeBase('s-base', 'p1', '母本');
    let variant = deriveVariantScheme(base, { name: '变体对开', id: 's-v1' });
    // 变体独立调整了第一扇门宽度，并锁死了货台高
    variant = {
      ...variant,
      doors: variant.doors.map((d, idx) =>
        idx === 0 ? { ...d, label: '变体专属门', structWidthMm: 1100 } : d,
      ),
    };
    variant = setParamCertainty(variant, 'box.floorHeightMm', 'locked');

    const origFloorHeight = variant.box.floorHeightMm;
    const updatedBase: CargoScheme = {
      ...base,
      box: {
        ...base.box,
        innerInput: { ...base.box.innerInput, length: base.box.innerInput.length + 300 },
        outerInput: { ...base.box.outerInput, length: base.box.outerInput.length + 300 },
        floorHeightMm: origFloorHeight + 50,
      },
    };

    const changed = detectChangedGroups(base, updatedBase);
    expect(changed).toContain('box');

    const prop = propagateFromBase([updatedBase, variant], updatedBase, changed);
    expect(prop.updatedSchemes).toHaveLength(1);
    expect(prop.skippedLockCount).toBe(1);

    const syncedVariant = prop.nextSchemes.find((s) => s.id === 's-v1')!;
    expect(resolveBoxGeometry(syncedVariant.box).inner.length).toBe(
      resolveBoxGeometry(updatedBase.box).inner.length,
    );
    // 锁死的货台高未被母本覆盖
    expect(syncedVariant.box.floorHeightMm).toBe(origFloorHeight);
    // 变体独立门型名称保留
    expect(syncedVariant.doors[0].label).toBe('变体专属门');
  });

  it('applyFieldSync 跨项目同步货台高与外宽，尊重锁死与目标自身板厚规则', () => {
    const source = makeBase('s-src', 'p1', '来源方案');
    source.box.floorHeightMm = 850;
    source.box.outerInput = { ...source.box.outerInput, width: 1850 };
    source.box.driveMode = 'outer';

    const targetUnlocked = makeBase('s-t1', 'p2', '目标可改');
    targetUnlocked.box.floorHeightMm = 870;
    targetUnlocked.box.driveMode = 'outer';
    targetUnlocked.box.outerInput = { ...targetUnlocked.box.outerInput, width: 1800 };

    let targetLocked = makeBase('s-t2', 'p2', '目标锁货台');
    targetLocked.box.floorHeightMm = 890;
    targetLocked = setParamCertainty(targetLocked, 'box.floorHeightMm', 'locked');

    const res1 = applyFieldSync(source, targetUnlocked, ['box.floorHeightMm', 'box.outer.width'], {
      respectLocked: true,
    });
    expect(res1.scheme.box.floorHeightMm).toBe(850);
    expect(resolveBoxGeometry(res1.scheme.box).outer.width).toBe(1850);
    expect(res1.skippedLockedFields).toHaveLength(0);

    const res2 = applyFieldSync(source, targetLocked, ['box.floorHeightMm'], {
      respectLocked: true,
    });
    expect(res2.scheme.box.floorHeightMm).toBe(890);
    expect(res2.skippedLockedFields).toHaveLength(1);
    expect(res2.skippedLockedFields[0].label).toBe('货台高');

    const preview = previewBatchSync(
      source,
      [targetUnlocked, targetLocked],
      { p1: '项目一', p2: '项目二' },
      { mode: 'fields', groups: [], fields: ['box.floorHeightMm'] },
      { respectLocked: true },
    );
    expect(preview).toHaveLength(2);
    expect(preview[0].projectName).toBe('项目二');
    expect(preview[0].result.changedFields[0]).toMatchObject({
      label: '货台高',
      oldValue: '870 mm',
      newValue: '850 mm',
    });
    expect(preview[1].result.skippedLockedFields).toHaveLength(1);
  });

  it('cleanupChildrenOnBaseDelete 在母本删除后自动脱离变体且保留其几何', () => {
    const base = makeBase('s-base', 'p1', '母本');
    const variant = deriveVariantScheme(base, { name: '变体', id: 's-v1' });
    const { nextSchemes, detachedSchemes } = cleanupChildrenOnBaseDelete([variant], 's-base');
    expect(detachedSchemes).toHaveLength(1);
    expect(nextSchemes[0].inheritance).toBeUndefined();
    expect(nextSchemes[0].box.innerInput).toEqual(variant.box.innerInput);
  });
});
