import { describe, expect, it } from 'vitest';
import {
  applyVolumeBreakdownToScheme,
  buildAlignmentTable,
  buildComparisonColumns,
  BUILTIN_CARGO_TEMPLATES,
  evaluateVolumeEstimate,
  formatAlignmentMarkdown,
  formatAlignmentTsv,
  getStaticClearUv,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
  solveLengthForTargetVolume,
  solveMaxHeightFromVehicleCap,
  solveMinHeightFromDoorCap,
  solveWidthForTargetVolume,
  VOLUME_ESTIMATE_PRESETS,
  type CargoScheme,
} from '../index';

function makeUrbanScheme(
  id: string,
  name: string,
  opts: { platformHeightMm: number; innerHeightMm: number; innerWidthMm?: number; innerLengthMm?: number; sillMm?: number; overlapMode?: 'cover_roof_beam' | 'below_roof_beam' },
): CargoScheme {
  const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', name, id);
  const rearDoorId = base.doors.find((d) => d.face === 'rear')?.id ?? base.doors[0]?.id ?? null;
  return applyVolumeBreakdownToScheme(
    base,
    {
      platformHeightMm: opts.platformHeightMm,
      floorSheetMm: 2,
      roofBeamMm: 20,
      roofCorrugationMm: 30,
      roofCorrugationNote: '浅瓦楞部分兼顾安装 30mm 高度的天线',
      linkedDoorId: rearDoorId,
      doorFrameHeaderMm: 70,
      doorSillMm: opts.sillMm ?? 0,
      doorFrameOverlapMode: opts.overlapMode ?? 'cover_roof_beam',
      constraints: {
        maxVehicleHeightMm: 2750,
        maxOuterWidthMm: null,
        maxOuterLengthMm: null,
        minPlatformHeightMm: 870,
        minDoorClearHeightMm: 1720,
        minInnerHeightMm: null,
        minVolumeM3: null,
        maxVolumeM3: 12.9,
      },
      itemNotes: {
        doorClearHeight: { priority: 'P0-1', note: '限制托盘货物进入高度' },
        platformHeight: { priority: 'P0-1', note: '870 可满足 1100mm 尾板搭接' },
      },
    },
    {
      innerLengthMm: opts.innerLengthMm ?? 4200,
      innerWidthMm: opts.innerWidthMm ?? 1730,
      innerHeightMm: opts.innerHeightMm,
    },
  );
}

describe('容积测算引擎（结构拆解、门框落差、红线与对齐表）', () => {
  it('精确复现三套城配方案全部标高、门框恒等式、容积与反算内宽', () => {
    const s1 = makeUrbanScheme('s1', '方案一', { platformHeightMm: 850, innerHeightMm: 1770 });
    const s2 = makeUrbanScheme('s2', '方案二', { platformHeightMm: 870, innerHeightMm: 1770 });
    const s3 = makeUrbanScheme('s3', '方案三', { platformHeightMm: 870, innerHeightMm: 1828 });

    const e1 = evaluateVolumeEstimate(s1);
    const e2 = evaluateVolumeEstimate(s2);
    const e3 = evaluateVolumeEstimate(s3);

    // 方案一：850 + 2 + 1770 + 20 + 30 = 2672，门框 1720（1720+70=1790=1770+20）
    expect(e1.unloadedVehicleHeightMm).toBe(2672);
    expect(e1.doorClearHeightMm).toBe(1720);
    expect(e1.doorHeaderDropIntoCavityMm).toBe(50);
    expect(e1.doorIdentityLeftMm).toBe(1790);
    expect(e1.doorIdentityRightMm).toBe(1790);
    expect(e1.nominalVolumeM3).toBeCloseTo(4.2 * 1.73 * 1.77, 4);
    expect(e1.overallStatus).toBe('fail'); // 货台 850 < 870

    // 方案二：870 + 2 + 1770 + 20 + 30 = 2692
    expect(e2.unloadedVehicleHeightMm).toBe(2692);
    expect(e2.doorClearHeightMm).toBe(1720);
    expect(e2.overallStatus).toBe('pass');

    // 方案三：870 + 2 + 1828 + 20 + 30 = 2750，门框 1778（+58），容积 13.28
    expect(e3.unloadedVehicleHeightMm).toBe(2750);
    expect(e3.doorClearHeightMm).toBe(1778);
    expect(e3.doorIdentityLeftMm).toBe(1848);
    expect(e3.doorIdentityRightMm).toBe(1848);
    expect(e3.nominalVolumeM3).toBeCloseTo(4.2 * 1.73 * 1.828, 6);
    expect(e3.suggestions.widthForTargetMm).toBe(1680);
    expect(e3.overallStatus).toBe('fail'); // 容积 13.28 > 12.9

    // 验证关联门洞的 3D/2D 净高已精确同步
    const rearDoor = s3.doors.find((d) => d.id === e3.linkedDoorId)!;
    const clearUv = getStaticClearUv(rearDoor, resolveBoxGeometry(s3.box));
    expect(Math.round(clearUv.heightMm)).toBe(1778);
    expect(s3.box.floorHeightMm).toBe(872);
    expect(s3.box.thickness.floor).toBe(2);
    expect(s3.box.thickness.roof).toBe(50);

    // 验证对齐表基准差值 (+20 / +58) 与导出格式
    const table = buildAlignmentTable([s1, s2, s3], 's1');
    const doorRow = table.rows.find((r) => r.key === 'doorClearHeight')!;
    expect(doorRow.cells[2].valueText).toBe('1778 (+58)');
    const platformRow = table.rows.find((r) => r.key === 'platformHeight')!;
    expect(platformRow.cells[1].valueText).toBe('870 (+20)');
    const md = formatAlignmentMarkdown(table);
    expect(md).toContain('| 优先级 | 产品优先级说明 | 尺寸项 |');
    expect(md).toContain('1778 (+58)');
    expect(md).toContain('4.2×1.73×1.828');
    const tsv = formatAlignmentTsv(table);
    expect(tsv.split('\n')[0]).toContain('\t方案一（基准）\t方案二\t方案三\t');
  });

  it('支持门框位于顶横梁下方模式与下门槛扣除', () => {
    const scheme = makeUrbanScheme('s-below', '下挂门框', {
      platformHeightMm: 870,
      innerHeightMm: 1800,
      sillMm: 25,
      overlapMode: 'below_roof_beam',
    });
    const est = evaluateVolumeEstimate(scheme);
    expect(est.doorHeaderDropIntoCavityMm).toBe(70);
    expect(est.doorClearHeightMm).toBe(1800 - 70 - 25);
    expect(est.doorVsInnerHeightDeltaMm).toBe(95);
    expect(est.doorIdentityLeftMm).toBe(1800);
    expect(est.doorIdentityRightMm).toBe(1800);
  });

  it('直接改门框净高会反向推导货厢内高', () => {
    const scheme = makeUrbanScheme('s-rev', '反推', { platformHeightMm: 870, innerHeightMm: 1770 });
    const est0 = evaluateVolumeEstimate(scheme);
    const updated = applyVolumeBreakdownToScheme(scheme, est0.breakdown, { doorClearHeightMm: 1778 });
    const est1 = evaluateVolumeEstimate(updated);
    expect(est1.doorClearHeightMm).toBe(1778);
    expect(est1.innerHeightMm).toBe(1828);
    expect(est1.unloadedVehicleHeightMm).toBe(2750);
  });

  it('四个一键卡线求解器工作准确', () => {
    const base = makeUrbanScheme('s-solve', '求解', { platformHeightMm: 870, innerHeightMm: 1770 });

    const rMaxH = solveMaxHeightFromVehicleCap(base);
    expect(rMaxH.ok).toBe(true);
    expect(evaluateVolumeEstimate(rMaxH.scheme).innerHeightMm).toBe(1828);
    expect(evaluateVolumeEstimate(rMaxH.scheme).doorClearHeightMm).toBe(1778);

    const rMinDoor = solveMinHeightFromDoorCap(rMaxH.scheme);
    expect(rMinDoor.ok).toBe(true);
    expect(evaluateVolumeEstimate(rMinDoor.scheme).doorClearHeightMm).toBe(1720);
    expect(evaluateVolumeEstimate(rMinDoor.scheme).innerHeightMm).toBe(1770);

    const rWidth = solveWidthForTargetVolume(rMaxH.scheme);
    expect(rWidth.ok).toBe(true);
    expect(evaluateVolumeEstimate(rWidth.scheme).innerWidthMm).toBe(1680);

    const rLen = solveLengthForTargetVolume(rMaxH.scheme);
    expect(rLen.ok).toBe(true);
    expect(evaluateVolumeEstimate(rLen.scheme).innerLengthMm).toBe(
      Math.floor((12.9 * 1e9) / (1730 * 1828)),
    );
  });

  it('检测上下限冲突并能正确套用预设', () => {
    const scheme = makeUrbanScheme('s-conflict', '冲突', { platformHeightMm: 870, innerHeightMm: 1770 });
    const est0 = evaluateVolumeEstimate(scheme);
    const conflictScheme = applyVolumeBreakdownToScheme(scheme, {
      ...est0.breakdown,
      constraints: {
        ...est0.breakdown.constraints,
        maxVehicleHeightMm: 2650,
        minDoorClearHeightMm: 1750,
      },
    });
    const estConflict = evaluateVolumeEstimate(conflictScheme);
    expect(estConflict.ranges.innerHeight.maxMm).toBe(1728);
    expect(estConflict.ranges.innerHeight.minMm).toBe(1800);
    expect(estConflict.ranges.innerHeight.conflictMm).toBe(72);

    const preset = VOLUME_ESTIMATE_PRESETS.find((p) => p.id === 'urban-2750')!;
    const built = preset.build(scheme);
    expect(built.breakdown.platformHeightMm).toBe(870);
    expect(built.breakdown.roofCorrugationNote).toContain('30mm');
  });

  it('comparison.ts 无门洞时顶部离地高不重复计入底板厚', () => {
    const base = makeUrbanScheme('s-nodoor', '无门洞', { platformHeightMm: 870, innerHeightMm: 1828 });
    const noDoor: CargoScheme = { ...base, doors: [] };
    const [col] = buildComparisonColumns([noDoor]);
    // 货台 870 + 地板 2 + 内高 1828 + 顶板 50 = 2750（旧公式 outer.height + floorHeightMm 会错算成 2752）
    expect(col.maxGroundHeightMm).toBe(2750);
    expect(col.minGroundHeightMm).toBe(870);
  });
});
