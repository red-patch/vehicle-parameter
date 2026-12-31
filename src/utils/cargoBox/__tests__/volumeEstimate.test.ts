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
  it('精确复现口径 A 下三套城配方案标高、门框恒等式、容积与反算内宽', () => {
    const s1 = makeUrbanScheme('s1', '方案一', { platformHeightMm: 850, innerHeightMm: 1770 });
    const s2 = makeUrbanScheme('s2', '方案二', { platformHeightMm: 870, innerHeightMm: 1770 });
    const s3 = makeUrbanScheme('s3', '方案三', { platformHeightMm: 870, innerHeightMm: 1830 });

    const e1 = evaluateVolumeEstimate(s1);
    const e2 = evaluateVolumeEstimate(s2);
    const e3 = evaluateVolumeEstimate(s3);

    // 口径 A：货台 = 花纹地板上表面（底板料厚 2mm 位于货台下，不再重复叠加）
    // 方案一：850 + 1770 + 20 + 30 = 2670，底盘承载面 848，门框 1720（1720+70=1790=1770+20）
    expect(e1.innerFloorElevationMm).toBe(850);
    expect(e1.subframeElevationMm).toBe(848);
    expect(e1.unloadedVehicleHeightMm).toBe(2670);
    expect(e1.doorClearHeightMm).toBe(1720);
    expect(e1.doorHeaderDropIntoCavityMm).toBe(50);
    expect(e1.doorIdentityLeftMm).toBe(1790);
    expect(e1.doorIdentityRightMm).toBe(1790);
    expect(e1.nominalVolumeM3).toBeCloseTo(4.2 * 1.73 * 1.77, 4);
    expect(e1.overallStatus).toBe('fail'); // 货台 850 < 870

    // 方案二：870 + 1770 + 20 + 30 = 2690
    expect(e2.unloadedVehicleHeightMm).toBe(2690);
    expect(e2.doorClearHeightMm).toBe(1720);
    expect(e2.overallStatus).toBe('pass');

    // 方案三：870 + 1830 + 20 + 30 = 2750，门框 1780（+60），容积 13.30
    expect(e3.unloadedVehicleHeightMm).toBe(2750);
    expect(e3.doorClearHeightMm).toBe(1780);
    expect(e3.doorIdentityLeftMm).toBe(1850);
    expect(e3.doorIdentityRightMm).toBe(1850);
    expect(e3.nominalVolumeM3).toBeCloseTo(4.2 * 1.73 * 1.83, 6);
    expect(e3.suggestions.widthForTargetMm).toBe(Math.floor((12.9 * 1e9) / (4200 * 1830)));
    expect(e3.overallStatus).toBe('fail'); // 容积 13.30 > 12.9

    // 验证关联门洞的 3D/2D 净高及底盘承载面已精确同步
    const rearDoor = s3.doors.find((d) => d.id === e3.linkedDoorId)!;
    const clearUv = getStaticClearUv(rearDoor, resolveBoxGeometry(s3.box));
    expect(Math.round(clearUv.heightMm)).toBe(1780);
    expect(s3.box.floorHeightMm).toBe(870);
    expect(s3.chassisPreview.chassis.platformHeightMm).toBe(868);
    expect(s3.box.thickness.floor).toBe(2);
    expect(s3.box.thickness.roof).toBe(50);

    // 验证对齐表基准差值 (+20 / +60)、序号列与双排列逻辑（按物理堆叠 / 按对象分类）
    const table = buildAlignmentTable([s1, s2, s3], 's1', 'physical_stack');
    const doorRow = table.rows.find((r) => r.key === 'doorClearHeight')!;
    expect(doorRow.cells[2].valueText).toBe('1780 (+60)');
    const platformRow = table.rows.find((r) => r.key === 'platformHeight')!;
    expect(platformRow.cells[1].valueText).toBe('870 (+20)');
    expect(table.rows[0].key).toBe('platformHeight');
    expect(table.rows[0].orderIndex).toBe(1);
    const md = formatAlignmentMarkdown(table);
    expect(md).toContain('| 序号 | 尺寸项 |');
    expect(md).not.toContain('优先级');
    expect(md).toContain('1780 (+60)');
    expect(md).toContain('4.2×1.73×1.83');
    const tsv = formatAlignmentTsv(table);
    expect(tsv.split('\n')[0]).toContain('序号\t尺寸项\t方案一（基准）\t方案二\t方案三\t');

    const objTable = buildAlignmentTable([s1, s2, s3], 's1', 'by_object');
    expect(objTable.rows[0].key).toBe('vehicleHeight');
    expect(objTable.rows[0].objectGroupLabel).toBe('整车与高度红线');
    const objMd = formatAlignmentMarkdown(objTable);
    expect(objMd).toContain('| 序号 | 对象分类 | 尺寸项 |');
    expect(objTable.rows.some((r) => r.key === 'railDepth')).toBe(true);
    expect(objTable.rows.some((r) => r.key === 'minChannelVolume')).toBe(true);
  });

  it('口径 A：改动底板料厚不改变内地板标高与空载整车高，仅下移底盘承载面', () => {
    const base = makeUrbanScheme('s-floor', '底板厚', { platformHeightMm: 870, innerHeightMm: 1830 });
    const est0 = evaluateVolumeEstimate(base);
    const thickFloor = applyVolumeBreakdownToScheme(base, { ...est0.breakdown, floorSheetMm: 50 });
    const est1 = evaluateVolumeEstimate(thickFloor);

    expect(est1.platformHeightMm).toBe(870);
    expect(est1.innerFloorElevationMm).toBe(870);
    expect(est1.subframeElevationMm).toBe(820);
    expect(est1.unloadedVehicleHeightMm).toBe(2750);
    expect(thickFloor.box.floorHeightMm).toBe(870);
    expect(thickFloor.chassisPreview.chassis.platformHeightMm).toBe(820);
  });

  it('门沿下沉（负值）不扣减门洞净高，上凸门槛（正值）扣减净高', () => {
    const flush = makeUrbanScheme('s-flush', '齐平', { platformHeightMm: 870, innerHeightMm: 1800, sillMm: 0 });
    const recessed = makeUrbanScheme('s-recessed', '下沉', { platformHeightMm: 870, innerHeightMm: 1800, sillMm: -20 });
    const raised = makeUrbanScheme('s-raised', '上凸', { platformHeightMm: 870, innerHeightMm: 1800, sillMm: 20 });

    const eFlush = evaluateVolumeEstimate(flush);
    const eRec = evaluateVolumeEstimate(recessed);
    const eRai = evaluateVolumeEstimate(raised);

    // 下沉 -20：净高与齐平一致，标高低于货台 20mm，恒等式成立
    expect(eRec.doorSillMm).toBe(-20);
    expect(eRec.effectiveSillDeductMm).toBe(0);
    expect(eRec.sillElevationMm).toBe(850);
    expect(eRec.doorClearHeightMm).toBe(eFlush.doorClearHeightMm);
    expect(eRec.doorIdentityLeftMm).toBe(eRec.doorIdentityRightMm);

    // 关联门洞写回后，frame.sillHeightMm = -20，bottomMm = 0，净高仍为 1750
    const recDoor = recessed.doors.find((d) => d.id === eRec.linkedDoorId)!;
    expect(recDoor.frame.sillHeightMm).toBe(-20);
    expect(recDoor.frame.bottomMm).toBe(0);
    expect(Math.round(getStaticClearUv(recDoor, resolveBoxGeometry(recessed.box)).heightMm)).toBe(1750);

    // 上凸 +20：正常扣减净高 20mm
    expect(eRai.effectiveSillDeductMm).toBe(20);
    expect(eRai.sillElevationMm).toBe(890);
    expect(eRai.doorClearHeightMm).toBe(eFlush.doorClearHeightMm - 20);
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
    const updated = applyVolumeBreakdownToScheme(scheme, est0.breakdown, { doorClearHeightMm: 1780 });
    const est1 = evaluateVolumeEstimate(updated);
    expect(est1.doorClearHeightMm).toBe(1780);
    expect(est1.innerHeightMm).toBe(1830);
    expect(est1.unloadedVehicleHeightMm).toBe(2750);
  });

  it('四个一键卡线求解器工作准确', () => {
    const base = makeUrbanScheme('s-solve', '求解', { platformHeightMm: 870, innerHeightMm: 1770 });

    const rMaxH = solveMaxHeightFromVehicleCap(base);
    expect(rMaxH.ok).toBe(true);
    expect(evaluateVolumeEstimate(rMaxH.scheme).innerHeightMm).toBe(1830);
    expect(evaluateVolumeEstimate(rMaxH.scheme).doorClearHeightMm).toBe(1780);

    const rMinDoor = solveMinHeightFromDoorCap(rMaxH.scheme);
    expect(rMinDoor.ok).toBe(true);
    expect(evaluateVolumeEstimate(rMinDoor.scheme).doorClearHeightMm).toBe(1720);
    expect(evaluateVolumeEstimate(rMinDoor.scheme).innerHeightMm).toBe(1770);

    const rWidth = solveWidthForTargetVolume(rMaxH.scheme);
    expect(rWidth.ok).toBe(true);
    expect(evaluateVolumeEstimate(rWidth.scheme).innerWidthMm).toBe(
      Math.floor((12.9 * 1e9) / (4200 * 1830)),
    );

    const rLen = solveLengthForTargetVolume(rMaxH.scheme);
    expect(rLen.ok).toBe(true);
    expect(evaluateVolumeEstimate(rLen.scheme).innerLengthMm).toBe(
      Math.floor((12.9 * 1e9) / (1730 * 1830)),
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
    expect(estConflict.ranges.innerHeight.maxMm).toBe(1730);
    expect(estConflict.ranges.innerHeight.minMm).toBe(1800);
    expect(estConflict.ranges.innerHeight.conflictMm).toBe(70);

    const preset = VOLUME_ESTIMATE_PRESETS.find((p) => p.id === 'urban-2750')!;
    const built = preset.build(scheme);
    expect(built.breakdown.platformHeightMm).toBe(870);
    expect(built.innerHeightMm).toBe(1830);
    expect(built.breakdown.roofCorrugationNote).toContain('30mm');
  });

  it('comparison.ts 无门洞时顶部离地高等于货台 + 内高 + 顶板（口径 A）', () => {
    const base = makeUrbanScheme('s-nodoor', '无门洞', { platformHeightMm: 870, innerHeightMm: 1830 });
    const noDoor: CargoScheme = { ...base, doors: [] };
    const [col] = buildComparisonColumns([noDoor]);
    // 货台（内地板面）870 + 内高 1830 + 顶板 50 = 2750；最低点 = 底盘承载面 870 - 2 = 868
    expect(col.maxGroundHeightMm).toBe(2750);
    expect(col.minGroundHeightMm).toBe(868);
  });
});
