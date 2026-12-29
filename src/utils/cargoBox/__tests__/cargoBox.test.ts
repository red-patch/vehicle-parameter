import { describe, expect, it } from 'vitest';
import {
  applyCargoTransfer,
  buildCargoTransferFromDesigner,
  buildDockFitTransferFromCargoBox,
  buildStandaloneInteractiveHtml,
  BUILTIN_CARGO_TEMPLATES,
  computeChassisPreview,
  computeMeasurementReport,
  computeSectionSlice,
  evaluateOpeningMetrics,
  instantiateSchemeFromTemplate,
  mirrorDoorOpening,
  parseImportedSchemeJson,
  resolveBoxGeometry,
  sanitizeSchemeForExport,
  saveCargoProject,
  saveCargoScheme,
  loadCargoWorkspace,
  scanDoorCollisions,
  solveMaxInscribedCuboid,
  validateScheme,
  type CargoFsDriver,
} from '../index';
import { INITIAL_PARAMS } from '../../../components/VehicleDesigner/deriveParams';

function createMemoryFs(): CargoFsDriver {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const norm = (p: string) => p.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
  return {
    join: (...parts) => norm(parts.join('/')),
    exists: async (p) => {
      const k = norm(p);
      return files.has(k) || dirs.has(k);
    },
    mkdir: async (p) => {
      const parts = norm(p).split('/').filter(Boolean);
      let cur = '';
      for (const part of parts) {
        cur += `/${part}`;
        dirs.add(cur);
      }
    },
    readDir: async (p) => {
      const prefix = `${norm(p)}/`;
      const children = new Map<string, { isFile: boolean; isDirectory: boolean }>();
      for (const f of files.keys()) {
        if (f.startsWith(prefix)) {
          const rest = f.slice(prefix.length);
          if (!rest.includes('/')) children.set(rest, { isFile: true, isDirectory: false });
          else children.set(rest.split('/')[0], { isFile: false, isDirectory: true });
        }
      }
      for (const d of dirs) {
        if (d.startsWith(prefix)) {
          const rest = d.slice(prefix.length);
          if (!rest.includes('/')) children.set(rest, { isFile: false, isDirectory: true });
        }
      }
      return [...children.entries()].map(([name, info]) => ({ name, ...info }));
    },
    readTextFile: async (p) => {
      const k = norm(p);
      if (!files.has(k)) throw new Error(`ENOENT: ${k}`);
      return files.get(k)!;
    },
    writeTextFile: async (p, content) => {
      files.set(norm(p), content);
    },
    rename: async (o, n) => {
      const ko = norm(o);
      const kn = norm(n);
      if (!files.has(ko)) throw new Error(`ENOENT: ${ko}`);
      files.set(kn, files.get(ko)!);
      files.delete(ko);
    },
    remove: async (p) => {
      files.delete(norm(p));
    },
  };
}

describe('cargoBox domain kernel', () => {
  it('recomputes sample vehicle 3500x2100x1900 with dual cargo rails accurately', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '验收样车');
    const geo = resolveBoxGeometry(scheme.box);
    const report = computeMeasurementReport(scheme, geo);
    const cuboid = solveMaxInscribedCuboid(scheme, geo);

    const byKey = (k: string) => report.rows.find((r) => r.key === k)!;
    expect(byKey('body').volumeM3).toBeCloseTo(13.965, 6);
    expect(byKey('body').deltaM3).toBeCloseTo(0.965, 6);
    expect(byKey('max').volumeM3).toBeCloseTo(13.965, 6);
    expect(byKey('specified').volumeM3).toBeCloseTo(12.635, 6);
    expect(byKey('specified').deltaM3).toBeCloseTo(-0.365, 6);
    expect(byKey('geometric').volumeM3).toBeCloseTo(13.895, 6);
    expect(byKey('geometric').deltaM3).toBeCloseTo(0.895, 6);

    // 在高 950 mm 处净宽恢复 2100 mm
    const sec950 = computeSectionSlice(scheme, geo, 'z', 950);
    expect(sec950.occupiedRects.length).toBe(0);
    expect(sec950.minSpanV).toBeCloseTo(2100, 3);

    // 最大可容纳长方体 = 12.635 m³
    expect(cuboid.found).toBe(true);
    expect(cuboid.volumeM3).toBeCloseTo(12.635, 6);

    // 隐藏构件不改变测量结果
    scheme.members[0].hidden = true;
    const reportHidden = computeMeasurementReport(scheme, geo);
    expect(reportHidden.rows.find((r) => r.key === 'geometric')!.volumeM3).toBeCloseTo(13.895, 6);
  });

  it('deduplicates overlapping internal members only once in union volume', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'proj-1', '重叠构件');
    scheme.members = [
      {
        id: 'm1',
        label: '槽1',
        kind: 'cargo_rail',
        side: 'left',
        xBinding: 'full_length',
        xStartMm: 0,
        xEndMm: 3500,
        yStartMm: 0,
        yEndMm: 100,
        depthMm: 100,
        zBottomMm: 800,
        heightMm: 100,
      },
      {
        id: 'm2',
        label: '槽2重叠',
        kind: 'custom_box',
        side: 'left',
        xBinding: 'full_length',
        xStartMm: 0,
        xEndMm: 3500,
        yStartMm: 0,
        yEndMm: 100,
        depthMm: 100,
        zBottomMm: 800,
        heightMm: 100,
      },
    ];
    const geo = resolveBoxGeometry(scheme.box);
    const report = computeMeasurementReport(scheme, geo);
    const expected = 13.965 - (3500 * 100 * 100) / 1e9;
    expect(report.rows.find((r) => r.key === 'geometric')!.volumeM3).toBeCloseTo(expected, 6);
    expect(report.totalMemberOverlapNote).toBeTruthy();
  });

  it('computes chassis preview sample without mutating cargo scheme', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'proj-1', '整车预览');
    scheme.box.driveMode = 'outer';
    scheme.box.outerInput = { length: 3600, width: 2100, height: 2050 };
    scheme.box.thickness = { front: 50, rear: 50, left: 50, right: 50, floor: 100, roof: 50 };
    scheme.box.floorHeightMm = 800;
    scheme.chassisPreview = {
      enabled: true,
      visible: true,
      opacity: 0.15,
      showStandardEnvelope: true,
      chassis: {
        frontModuleLengthMm: 320,
        frontModuleHeightMm: 1500,
        frontModuleWidthMm: 1850,
        cargoGapMm: 20,
        platformHeightMm: 750,
        platformLengthMm: 3400,
        platformWidthMm: 2000,
        wheelbaseMm: 2500,
        frontOverhangMm: 600,
        wheelRadiusMm: 280,
        wheelWidthMm: 195,
        trackWidthMm: 1620,
      },
      standardEnvelope: { lengthMm: 4200, widthMm: 2200, heightMm: 2750 },
    };

    const geo = resolveBoxGeometry(scheme.box);
    const prev = computeChassisPreview(geo, scheme.chassisPreview);
    expect(prev.boxOuterFrontXMm).toBe(340);
    expect(prev.boxOuterRearXMm).toBe(3940);
    expect(prev.innerFloorHeightMm).toBe(850);
    expect(prev.boxTopHeightMm).toBe(2800);
    expect(prev.exceedHeightMm).toBe(50);
    // 原方案数据不被覆盖
    expect(scheme.box.floorHeightMm).toBe(800);
  });

  it('handles measured mode per-axis modelingBasis and physical contradictions', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], 'proj-1', '实测冲突');
    scheme.box.driveMode = 'measured';
    scheme.box.measuredInner = { length: 3500, width: 2100, height: 1900 };
    scheme.box.measuredOuter = { length: 3620, width: 2200, height: 2000 }; // X 残差 +20
    scheme.box.thickness = { front: 50, rear: 50, left: 50, right: 50, floor: 50, roof: 50 };
    scheme.box.modelingBasis = { x: 'outer', y: 'inner', z: 'inner' };

    const geo = resolveBoxGeometry(scheme.box);
    expect(geo.physicalErrors).toEqual([]);
    expect(geo.residuals.x).toBe(20);
    expect(geo.inner.length).toBe(3520); // outer 3620 - 100
    expect(geo.outerBasisNotices.length).toBe(1);

    // 物理矛盾：外 < 内
    scheme.box.measuredOuter.width = 2050;
    const badGeo = resolveBoxGeometry(scheme.box);
    expect(badGeo.physicalErrors.length).toBeGreaterThan(0);
  });

  it('checks door frame overlap, gullwing roof constraint, mirror, and SAT collisions', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '样车');
    const geo = resolveBoxGeometry(scheme.box);
    const rear = scheme.doors.find((d) => d.face === 'rear')!;
    const rm = evaluateOpeningMetrics(rear, geo);
    // 下框 20 与门槛 20 重叠只扣一次
    expect(rm.staticClearHeightMm).toBe(1850 - 40 - 20);

    // 90° 开态扣除门厚侵入
    const rm90 = evaluateOpeningMetrics(rear, geo, { [rear.leaves[0].id]: 90 / 270, [rear.leaves[1].id]: 90 / 270 });
    expect(rm90.effectiveClearWidthMm).toBeLessThan(rm.staticClearWidthMm);

    // 镜像翻转面
    const rightWing = scheme.doors.find((d) => d.face === 'right')!;
    const mirrored = mirrorDoorOpening(rightWing);
    expect(mirrored.face).toBe('left');

    // 双侧飞翼顶板参与宽之和 + 中梁 > 外宽触发错误
    scheme.doors.push(mirrored);
    scheme.doors.forEach((d) => {
      if (d.doorType === 'gullwing') d.leaves[0].roofParticipationMm = 1100;
    });
    const issues = validateScheme(scheme, geo);
    expect(issues.some((i) => i.code === 'GULLWING_ROOF_WIDTH')).toBe(true);

    // 无障碍时 0° 关闭态不误报自碰
    const cleanScheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[2], 'proj-1', '纯尾对开');
    const scan = scanDoorCollisions(cleanScheme, resolveBoxGeometry(cleanScheme.box), { detectBoxStop: false });
    expect(scan.hasObstacleCollision).toBe(false);
  });

  it('persists workspace via atomic fs driver and round-trips JSON safely', async () => {
    const fs = createMemoryFs();
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-test', '落盘测试');
    const proj = {
      schemaVersion: 1 as const,
      id: 'proj-test',
      name: '测试项目',
      description: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      schemeIds: [scheme.id],
    };
    await saveCargoProject(proj, { driver: fs, dir: '/lib/cargo-box' });
    await saveCargoScheme(scheme, { driver: fs, dir: '/lib/cargo-box' });
    const loaded = await loadCargoWorkspace({ driver: fs, dir: '/lib/cargo-box' });
    expect(loaded.projects.length).toBe(1);
    expect(loaded.schemes.length).toBe(1);
    expect(loaded.schemes[0].id).toBe(scheme.id);

    const parsed = parseImportedSchemeJson(JSON.stringify(sanitizeSchemeForExport(scheme)));
    expect(parsed.scheme?.id).toBe(scheme.id);
    expect(parsed.error).toBeUndefined();
  });

  it('converts VehicleDesigner floorHeight and exports sanitized offline HTML', () => {
    const payload = buildCargoTransferFromDesigner(INITIAL_PARAMS, '整车设计·城配');
    expect(payload.floorHeightMm).toBe(INITIAL_PARAMS.platformHeight + INITIAL_PARAMS.cargoWallThickness);

    const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-b', '桥接');
    base.sourceNote = '导入自 /Users/ethan/secret/file.xlsx';
    const { scheme: chassisOnlyScheme } = applyCargoTransfer(base, payload, 'chassis_only');
    // chassis_only 保留原货箱内尺寸
    expect(chassisOnlyScheme.box.innerInput.length).toBe(base.box.innerInput.length);
    expect(chassisOnlyScheme.chassisPreview.enabled).toBe(true);

    const { payload: dockPayload } = buildDockFitTransferFromCargoBox(base);
    expect(dockPayload.rearDoorClearWidthMm).toBe(1920);
    expect(dockPayload.rearDoorType).toBe('swing_270');

    const html = buildStandaloneInteractiveHtml([base]);
    expect(html).not.toContain('https://');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('/Users/ethan');
  });
});
