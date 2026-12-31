import { describe, expect, it } from 'vitest';
import {
  adaptDoorsPreservingLocked,
  applyCertaintyAwareAxisEdit,
  applyInferredValues,
  applyVolumeBreakdownToScheme,
  buildAlignmentTable,
  BUILTIN_CARGO_TEMPLATES,
  clearAllParamCertainty,
  clearAllUncertainParams,
  cycleParamCertainty,
  formatAlignmentMarkdown,
  formatAlignmentTsv,
  getDoorCertaintyStatus,
  getEntityCertaintySummary,
  getMemberCertaintyStatus,
  getParamCertainty,
  getQuickThicknessAndFrameKeys,
  inferUncertainParams,
  instantiateSchemeFromTemplate,
  isParamLocked,
  listLockedParams,
  listUncertainParams,
  resolveBoxGeometry,
  setParamCertainty,
  setParamCertaintyBatch,
  type CargoScheme,
} from '../index';

function makeBaseScheme(): CargoScheme {
  const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p1', '待定测试', 's-cert');
  const rearId = base.doors.find((d) => d.face === 'rear')?.id ?? null;
  return applyVolumeBreakdownToScheme(
    base,
    {
      platformHeightMm: 870,
      floorSheetMm: 2,
      roofBeamMm: 20,
      roofCorrugationMm: 30,
      linkedDoorId: rearId,
      doorFrameHeaderMm: 70,
      doorSillMm: 0,
      doorFrameOverlapMode: 'cover_roof_beam',
      constraints: {
        maxVehicleHeightMm: 2750,
        maxOuterWidthMm: 2100,
        maxOuterLengthMm: 4300,
        minPlatformHeightMm: 870,
        minDoorClearHeightMm: 1720,
        minInnerHeightMm: null,
        minVolumeM3: null,
        maxVolumeM3: 12.9,
      },
    },
    { innerLengthMm: 4200, innerWidthMm: 2000, innerHeightMm: 1830 },
  );
}

describe('参数确定度（已定 / 待定）与自动推算引擎', () => {
  it('默认全为已确定且无推算提示，快捷批量标定与清空准确', () => {
    const s = makeBaseScheme();
    const report = inferUncertainParams(s);
    expect(report.uncertainCount).toBe(0);
    expect(getParamCertainty(s, 'box.thickness.left')).toBe('confirmed');

    const keys = getQuickThicknessAndFrameKeys(s);
    expect(keys.length).toBeGreaterThan(8);
    const marked = setParamCertaintyBatch(s, keys, 'uncertain');
    expect(inferUncertainParams(marked).uncertainCount).toBeGreaterThan(0);

    const cleared = clearAllUncertainParams(marked);
    expect(inferUncertainParams(cleared).uncertainCount).toBe(0);
  });

  it('Y 轴宽度链：单侧板厚待定时推算允许上限并支持一键采纳', () => {
    let s = makeBaseScheme();
    // 外宽上限 2100, 内宽 2000, 左板厚 45（已定）, 右板厚 80（待定 -> 超限 25）
    s = {
      ...s,
      box: { ...s.box, thickness: { ...s.box.thickness, left: 45, right: 80 } },
    };
    s = setParamCertainty(s, 'box.thickness.right', 'uncertain');
    const report = inferUncertainParams(s);
    const yItem = report.items.find((i) => i.chain === 'width' && i.kind === 'bound')!;
    expect(yItem).toBeTruthy();
    expect(yItem.severity).toBe('warning');
    expect(yItem.suggestedValues).toEqual({ 'box.thickness.right': 55 });

    const applied = applyInferredValues(s, yItem.suggestedValues!, { markConfirmed: true });
    expect(applied.box.thickness.right).toBe(55);
    expect(getParamCertainty(applied, 'box.thickness.right')).toBe('confirmed');
    expect(resolveBoxGeometry(applied.box).outer.width).toBe(2100);
  });

  it('Y 轴宽度链：双侧板厚均待定时推算合计余量与均分建议', () => {
    let s = makeBaseScheme();
    s = {
      ...s,
      box: { ...s.box, thickness: { ...s.box.thickness, left: 60, right: 60 } },
    };
    s = setParamCertaintyBatch(s, ['box.thickness.left', 'box.thickness.right'], 'uncertain');
    const item = inferUncertainParams(s).items.find((i) => i.chain === 'width' && i.kind === 'budget')!;
    expect(item).toBeTruthy();
    expect(item.title).toContain('上限 100 mm');
    expect(item.suggestedValues).toEqual({ 'box.thickness.left': 50, 'box.thickness.right': 50 });

    const applied = applyInferredValues(s, item.suggestedValues!);
    expect(applied.box.thickness.left).toBe(50);
    expect(applied.box.thickness.right).toBe(50);
  });

  it('Z 轴口径 A 高度链：顶横梁待定时自动反推最大允许厚度，全定超限时报警冲突', () => {
    let s = makeBaseScheme();
    // 货台 870 + 内高 1830 + 瓦楞 30 = 2730，车高上限 2750 → 顶横梁最多 20
    s = applyVolumeBreakdownToScheme(s, { ...s.volumeBreakdown!, roofBeamMm: 35 });
    const conflictItem = inferUncertainParams(s).items.find((i) => i.chain === 'height' && i.kind === 'conflict');
    expect(conflictItem).toBeTruthy();

    s = setParamCertainty(s, 'volume.roofBeamMm', 'uncertain');
    const boundItem = inferUncertainParams(s).items.find((i) => i.chain === 'height' && i.kind === 'bound')!;
    expect(boundItem).toBeTruthy();
    expect(boundItem.suggestedValues).toEqual({ 'volume.roofBeamMm': 20 });

    const applied = applyInferredValues(s, boundItem.suggestedValues!, { markConfirmed: true });
    expect(applied.volumeBreakdown?.roofBeamMm).toBe(20);
    expect(getParamCertainty(applied, 'volume.roofBeamMm')).toBe('confirmed');
  });

  it('门框垂向链与跨模块确定度联动（volume.doorSillMm ↔ 关联门洞 sillHeightMm）', () => {
    let s = makeBaseScheme();
    const rearId = s.volumeBreakdown!.linkedDoorId!;
    s = setParamCertainty(s, 'volume.doorSillMm', 'uncertain');
    expect(getParamCertainty(s, `door:${rearId}.frame.sillHeightMm`)).toBe('uncertain');

    // 上梁设为 150（超限）并标为待定 → 覆盖顶横梁模式下允许上限 = 1830 + 20 - 1720 = 130
    s = applyVolumeBreakdownToScheme(s, { ...s.volumeBreakdown!, doorFrameHeaderMm: 150 });
    s = setParamCertainty(s, 'volume.doorFrameHeaderMm', 'uncertain');
    const headerItem = inferUncertainParams(s).items.find((i) => i.id === 'door-header-bound')!;
    expect(headerItem).toBeTruthy();
    expect(headerItem.suggestedValues).toEqual({ 'volume.doorFrameHeaderMm': 130 });
  });

  it('目标容积链：仅内宽待定时自动反推目标内宽，且对齐表/导出含待定与约值标记', () => {
    let s = makeBaseScheme();
    s = setParamCertainty(s, 'box.inner.width', 'uncertain');
    const volItem = inferUncertainParams(s).items.find((i) => i.chain === 'volume')!;
    expect(volItem).toBeTruthy();
    expect(volItem.suggestedValues?.['box.inner.width']).toBe(Math.floor((12.9 * 1e9) / (4200 * 1830)));

    const table = buildAlignmentTable([s], s.id);
    const widthRow = table.rows.find((r) => r.key === 'innerWidth')!;
    const volRow = table.rows.find((r) => r.key === 'volume')!;
    expect(widthRow.cells[0].isUncertain).toBe(true);
    expect(volRow.cells[0].isAffectedByUncertain).toBe(true);

    const md = formatAlignmentMarkdown(table);
    expect(md).toContain('[待定]');
    expect(md).toContain('~');
    const tsv = formatAlignmentTsv(table);
    expect(tsv).toContain('[待定]');
  });

  it('确定度感知联动：外宽 1800 已定且板厚待定时，内宽改到 1730 锁死外宽并自动调板厚为 35/35', () => {
    let s = makeBaseScheme();
    s = {
      ...s,
      box: {
        ...s.box,
        driveMode: 'outer',
        outerInput: { ...s.box.outerInput, width: 1800 },
        innerInput: { ...s.box.innerInput, width: 1700 },
        thickness: { ...s.box.thickness, left: 50, right: 50 },
      },
    };
    s = setParamCertaintyBatch(s, ['box.thickness.left', 'box.thickness.right'], 'uncertain');

    // 正向：改内宽 1700 → 1730，外宽锁死 1800，左/右板厚自动均分 35 / 35
    const r1 = applyCertaintyAwareAxisEdit(s, { kind: 'inner', axis: 'width', value: 1730 });
    const g1 = resolveBoxGeometry(r1.scheme.box);
    expect(g1.outer.width).toBe(1800);
    expect(g1.inner.width).toBe(1730);
    expect(g1.thickness.left).toBe(35);
    expect(g1.thickness.right).toBe(35);
    expect(r1.autoAdjustedNote).toContain('外宽 1800 已定');
    expect(r1.autoAdjustedNote).toContain('35 / 35');

    // 反向：内宽 1730 已定、板厚待定时，外宽从 1800 改到 1810，内宽锁死 1730，左/右板厚自动 40 / 40
    const r2 = applyCertaintyAwareAxisEdit(r1.scheme, { kind: 'outer', axis: 'width', value: 1810 });
    const g2 = resolveBoxGeometry(r2.scheme.box);
    expect(g2.inner.width).toBe(1730);
    expect(g2.outer.width).toBe(1810);
    expect(g2.thickness.left).toBe(40);
    expect(g2.thickness.right).toBe(40);
    expect(r2.autoAdjustedNote).toContain('内宽 1730 已定');

    // 单侧待定：左板厚 40 已定、右板厚 50 待定、外宽 1800 已定 → 内宽 1730 时左仍 40、右自动变 30
    let single = setParamCertainty(s, 'box.thickness.left', 'confirmed');
    single = {
      ...single,
      box: { ...single.box, thickness: { ...single.box.thickness, left: 40, right: 50 } },
    };
    const r3 = applyCertaintyAwareAxisEdit(single, { kind: 'inner', axis: 'width', value: 1730 });
    const g3 = resolveBoxGeometry(r3.scheme.box);
    expect(g3.outer.width).toBe(1800);
    expect(g3.thickness.left).toBe(40);
    expect(g3.thickness.right).toBe(30);

    // 改单侧板厚由对侧待定板厚吸收，内/外双双不变
    const r4 = applyCertaintyAwareAxisEdit(r1.scheme, {
      kind: 'thickness',
      side: 'left',
      value: 40,
      fallbackAnchor: 'inner',
    });
    const g4 = resolveBoxGeometry(r4.scheme.box);
    expect(g4.inner.width).toBe(1730);
    expect(g4.outer.width).toBe(1800);
    expect(g4.thickness.left).toBe(40);
    expect(g4.thickness.right).toBe(30);

    // 外长自身待定时，改内长不乱动板厚，直接顺延外长
    const uncOuter = setParamCertaintyBatch(
      s,
      ['box.outer.length', 'box.thickness.front', 'box.thickness.rear'],
      'uncertain',
    );
    const r5 = applyCertaintyAwareAxisEdit(uncOuter, { kind: 'inner', axis: 'length', value: 4100 });
    const g5 = resolveBoxGeometry(r5.scheme.box);
    expect(g5.inner.length).toBe(4100);
    expect(g5.outer.length).toBe(4200);
    expect(g5.thickness.front).toBe(50);
    expect(g5.thickness.rear).toBe(50);
    expect(r5.autoAdjustedNote).toBeNull();
  });

  it('设计联动无外廓红线时，内/外均已定且板厚待定也主动给出预算提示', () => {
    let s = makeBaseScheme();
    s = applyVolumeBreakdownToScheme(s, {
      ...s.volumeBreakdown!,
      constraints: { ...s.volumeBreakdown!.constraints, maxOuterWidthMm: null },
    });
    s = setParamCertaintyBatch(s, ['box.thickness.left', 'box.thickness.right'], 'uncertain');
    const item = inferUncertainParams(s).items.find((i) => i.id === 'y-linked-budget');
    expect(item).toBeTruthy();
    expect(item?.title).toContain('左板厚 + 右板厚合计 100 mm');
  });

  it('三态循环（需求 → 锁死 → 待定 → 需求）与硬锁防破坏保护', () => {
    let s = makeBaseScheme();
    s = {
      ...s,
      box: {
        ...s.box,
        driveMode: 'outer',
        outerInput: { ...s.box.outerInput, width: 1800 },
        innerInput: { ...s.box.innerInput, width: 1700 },
        thickness: { ...s.box.thickness, left: 50, right: 50 },
      },
    };

    // 三态循环：confirmed → locked → uncertain → confirmed
    const s1 = cycleParamCertainty(s, 'box.outer.width');
    expect(getParamCertainty(s1, 'box.outer.width')).toBe('locked');
    expect(isParamLocked(s1, 'box.outer.width')).toBe(true);
    const s2 = cycleParamCertainty(s1, 'box.outer.width');
    expect(getParamCertainty(s2, 'box.outer.width')).toBe('uncertain');
    const s3 = cycleParamCertainty(s2, 'box.outer.width');
    expect(getParamCertainty(s3, 'box.outer.width')).toBe('confirmed');

    // 直接改已锁死的外宽被拒绝
    const directBlocked = applyCertaintyAwareAxisEdit(s1, { kind: 'outer', axis: 'width', value: 1900 });
    expect(directBlocked.scheme).toBe(s1);
    expect(directBlocked.warning).toContain('已锁死');

    // 外宽 1800 锁死（即便板厚仍为常规未标待定），改内宽 1730 → 锁死外宽并自动调板厚为 35/35
    const autoFromLock = applyCertaintyAwareAxisEdit(s1, { kind: 'inner', axis: 'width', value: 1730 });
    const gAuto = resolveBoxGeometry(autoFromLock.scheme.box);
    expect(gAuto.outer.width).toBe(1800);
    expect(gAuto.inner.width).toBe(1730);
    expect(gAuto.thickness.left).toBe(35);
    expect(gAuto.thickness.right).toBe(35);
    expect(autoFromLock.autoAdjustedNote).toContain('外宽 1800 已锁死');

    // 外宽 + 左右板厚全部锁死 → 改内宽被坚决拒绝，外宽不被破坏
    const allLocked = setParamCertaintyBatch(
      s1,
      ['box.thickness.left', 'box.thickness.right'],
      'locked',
    );
    const blocked = applyCertaintyAwareAxisEdit(allLocked, { kind: 'inner', axis: 'width', value: 1730 });
    expect(blocked.scheme).toBe(allLocked);
    expect(blocked.warning).toContain('均已锁死');
    expect(resolveBoxGeometry(blocked.scheme.box).outer.width).toBe(1800);

    // applyInferredValues 绝不修改锁死字段；对齐表输出 [锁死]
    const withLockedHeight = setParamCertainty(s1, 'box.floorHeightMm', 'locked');
    const inferred = applyInferredValues(withLockedHeight, { 'box.floorHeightMm': 999 });
    expect(inferred.box.floorHeightMm).toBe(withLockedHeight.box.floorHeightMm);
    expect(inferUncertainParams(withLockedHeight).lockedCount).toBe(2);

    const md = formatAlignmentMarkdown(buildAlignmentTable([withLockedHeight], withLockedHeight.id));
    expect(md).toContain('[锁死]');

    const reset = clearAllParamCertainty(withLockedHeight);
    expect(inferUncertainParams(reset).lockedCount).toBe(0);
  });

  it('门洞、管货槽、底盘与参照物均支持三态汇总，且改箱体保留已锁死门洞宽高', () => {
    let s = makeBaseScheme();
    const rear = s.doors.find((d) => d.face === 'rear')!;
    const rail = s.members[0];

    s = setParamCertainty(s, `door:${rear.id}.structWidthMm`, 'locked');
    s = setParamCertainty(s, `member:${rail.id}.depthMm`, 'uncertain');
    s = setParamCertainty(s, `member:${rail.id}.zBottomMm`, 'locked');
    s = setParamCertainty(s, 'chassis.wheelbaseMm', 'locked');

    expect(getDoorCertaintyStatus(s, rear.id)).toBe('locked');
    expect(getMemberCertaintyStatus(s, rail.id)).toBe('uncertain');
    expect(getEntityCertaintySummary(s, { kind: 'member', id: rail.id })).toEqual({ locked: 1, uncertain: 1 });
    expect(getEntityCertaintySummary(s, { kind: 'chassis' })).toEqual({ locked: 1, uncertain: 0 });
    expect(listLockedParams(s).map((x) => x.label)).toEqual(
      expect.arrayContaining([`${rear.code} 结构洞宽`, `${rail.label} 离地板高度`, '底盘轴距']),
    );
    expect(listUncertainParams(s).map((x) => x.label)).toContain(`${rail.label} 凸出深度`);

    // 缩小箱体内宽 2000 → 1800 时，已锁死尾门 R1 的结构洞宽不被联动压缩
    const oldGeo = resolveBoxGeometry(s.box);
    const shrunkBox = {
      ...s.box,
      driveMode: 'inner' as const,
      innerInput: { ...oldGeo.inner, width: 1800 },
      outerInput: { ...oldGeo.outer, width: 1800 + oldGeo.thickness.left + oldGeo.thickness.right },
    };
    const newGeo = resolveBoxGeometry(shrunkBox);
    const nextDoors = adaptDoorsPreservingLocked(s, oldGeo, newGeo);
    expect(nextDoors.find((d) => d.id === rear.id)?.structWidthMm).toBe(rear.structWidthMm);
  });
});
