import { describe, expect, it } from 'vitest';
import {
  applyInferredValues,
  applyVolumeBreakdownToScheme,
  buildAlignmentTable,
  BUILTIN_CARGO_TEMPLATES,
  clearAllUncertainParams,
  formatAlignmentMarkdown,
  formatAlignmentTsv,
  getParamCertainty,
  getQuickThicknessAndFrameKeys,
  inferUncertainParams,
  instantiateSchemeFromTemplate,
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
});
