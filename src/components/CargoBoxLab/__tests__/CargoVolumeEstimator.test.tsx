import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyVolumeBreakdownToScheme,
  BUILTIN_CARGO_TEMPLATES,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
  type CargoScheme,
} from '../../../utils/cargoBox';
import { CargoVolumeEstimator } from '../CargoVolumeEstimator';

afterEach(() => {
  cleanup();
});

function makeFixture() {
  const base = instantiateSchemeFromTemplate(
    BUILTIN_CARGO_TEMPLATES[0],
    'proj-1',
    '方案一',
    'scheme-1',
  );
  const scheme = applyVolumeBreakdownToScheme(
    base,
    {
      platformHeightMm: 870,
      floorSheetMm: 2,
      roofBeamMm: 20,
      roofCorrugationMm: 30,
      roofCorrugationNote: '浅瓦楞部分兼顾安装 30mm 高度的天线',
      linkedDoorId: base.doors.find((d) => d.face === 'rear')?.id ?? null,
      doorFrameHeaderMm: 70,
      doorSillMm: 0,
      doorFrameOverlapMode: 'cover_roof_beam',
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
    },
    { innerLengthMm: 4200, innerWidthMm: 1730, innerHeightMm: 1770 },
  );
  return scheme;
}

describe('CargoVolumeEstimator 容积测算工作台', () => {
  it('展示双列结构剖面图（箱内 vs 门框）、落差与可行范围', () => {
    const scheme = makeFixture();
    const boxGeo = resolveBoxGeometry(scheme.box);

    render(
      <CargoVolumeEstimator
        scheme={scheme}
        allSchemes={[scheme]}
        compareSchemeIds={[scheme.id]}
        boxGeo={boxGeo}
        report={null}
        cuboid={null}
        onUpdateScheme={vi.fn()}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    expect(screen.getByRole('img', { name: '货箱内部与门框结构剖面对比图' })).toBeTruthy();
    expect(screen.getByText('货箱内部截面')).toBeTruthy();
    expect(screen.getByText('门框 / 门洞截面')).toBeTruthy();
    expect(screen.getByText(/上梁下探 50 mm/)).toBeTruthy();
    expect(screen.getByText('可行尺寸区间与容积范围')).toBeTruthy();
    expect(screen.getByText('复制 Markdown')).toBeTruthy();
    expect(screen.getByText('复制 Excel')).toBeTruthy();
  });

  it('点击「卡车高上限」会把内高推到 1830、门框推到 1780，货台保持 870（口径 A）', () => {
    const scheme = makeFixture();
    const boxGeo = resolveBoxGeometry(scheme.box);
    let updated = scheme;
    const onUpdate = vi.fn((fn: (prev: typeof scheme) => typeof scheme) => {
      updated = fn(updated);
    });

    render(
      <CargoVolumeEstimator
        scheme={scheme}
        allSchemes={[scheme]}
        compareSchemeIds={[scheme.id]}
        boxGeo={boxGeo}
        report={null}
        cuboid={null}
        onUpdateScheme={onUpdate}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /卡车高上限/ }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(updated.box.innerInput.height).toBe(1830);
    expect(updated.box.floorHeightMm).toBe(870);
  });

  it('支持直接修改门框净高并触发反推更新', () => {
    const scheme = makeFixture();
    const boxGeo = resolveBoxGeometry(scheme.box);
    let updated = scheme;
    const onUpdate = vi.fn((fn: (prev: typeof scheme) => typeof scheme) => {
      updated = fn(updated);
    });

    render(
      <CargoVolumeEstimator
        scheme={scheme}
        allSchemes={[scheme]}
        compareSchemeIds={[scheme.id]}
        boxGeo={boxGeo}
        report={null}
        cuboid={null}
        onUpdateScheme={onUpdate}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    const doorInput = screen.getByRole('spinbutton', { name: '门框净高（门洞）' });
    fireEvent.change(doorInput, { target: { value: '1780' } });
    fireEvent.blur(doorInput);
    expect(onUpdate).toHaveBeenCalled();
    expect(updated.box.innerInput.height).toBe(1830);
  });

  it('输入负值门沿时双列剖面图体现门沿下沉、货台差值与不扣净高', () => {
    const base = makeFixture();
    const recessed = applyVolumeBreakdownToScheme(base, {
      ...base.volumeBreakdown!,
      doorSillMm: -20,
    });
    const boxGeo = resolveBoxGeometry(recessed.box);

    render(
      <CargoVolumeEstimator
        scheme={recessed}
        allSchemes={[recessed]}
        compareSchemeIds={[recessed.id]}
        boxGeo={boxGeo}
        report={null}
        cuboid={null}
        onUpdateScheme={vi.fn()}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    const svg = screen.getByRole('img', { name: '货箱内部与门框结构剖面对比图' });
    expect(svg.textContent).toContain('货台面 870');
    expect(svg.textContent).toContain('门沿下沉 −20 mm');
    expect(svg.textContent).toContain('货台高出门沿 20 mm');
    expect(svg.textContent).toContain('不扣净高');
  });

  it('标记顶横梁为待定时显示自动推算提示与橙色虚线图例，点击一键采纳触发回写', () => {
    const base = makeFixture();
    const withUncertain = {
      ...applyVolumeBreakdownToScheme(base, { ...base.volumeBreakdown!, roofBeamMm: 35 }, { innerHeightMm: 1830 }),
      paramCertainty: { 'volume.roofBeamMm': { status: 'uncertain' as const } },
    };
    const boxGeo = resolveBoxGeometry(withUncertain.box);
    let updated: typeof base = withUncertain;
    const onUpdate = vi.fn((fn: (prev: typeof base) => typeof base) => {
      updated = fn(updated);
    });

    render(
      <CargoVolumeEstimator
        scheme={withUncertain}
        allSchemes={[withUncertain]}
        compareSchemeIds={[withUncertain.id]}
        boxGeo={boxGeo}
        report={null}
        cuboid={null}
        onUpdateScheme={onUpdate}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('待定参数自动推算')).toBeTruthy();
    expect(screen.getByText(/顶横梁超出整车限高：最多 20 mm/)).toBeTruthy();
    const svg = screen.getByRole('img', { name: '货箱内部与门框结构剖面对比图' });
    expect(svg.textContent).toContain('顶横梁 35?');
    expect(svg.textContent).toContain('橙色虚线 = 待确认尺寸');

    fireEvent.click(screen.getByRole('button', { name: /一键采纳/ }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(updated.volumeBreakdown?.roofBeamMm).toBe(20);
  });

  it('同时存在锁死与待定标注时，图例行与「门框 / 门洞截面」标题垂直错开不重叠', () => {
    const base = makeFixture();
    const annotated = {
      ...base,
      paramCertainty: {
        'box.floorHeightMm': { status: 'locked' as const },
        'volume.doorFrameHeaderMm': { status: 'uncertain' as const },
      },
    };
    render(
      <CargoVolumeEstimator
        scheme={annotated}
        allSchemes={[annotated]}
        compareSchemeIds={[annotated.id]}
        boxGeo={resolveBoxGeometry(annotated.box)}
        report={null}
        cuboid={null}
        onUpdateScheme={vi.fn()}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    const svg = screen.getByRole('img', { name: '货箱内部与门框结构剖面对比图' });
    const texts = Array.from(svg.querySelectorAll('text'));
    const legendLock = texts.find((t) => t.textContent?.includes('蓝实线 = 锁死'))!;
    const legendUnc = texts.find((t) => t.textContent?.includes('橙色虚线 = 待确认尺寸'))!;
    const colTitle = texts.find((t) => t.textContent?.includes('门框 / 门洞截面'))!;

    expect(legendLock).toBeTruthy();
    expect(legendUnc).toBeTruthy();
    expect(colTitle).toBeTruthy();
    expect(Number(colTitle.getAttribute('y')) - Number(legendLock.getAttribute('y'))).toBeGreaterThanOrEqual(15);
    expect(Number(colTitle.getAttribute('y')) - Number(legendUnc.getAttribute('y'))).toBeGreaterThanOrEqual(15);
  });

  it('展示主通道最小容积与管货槽厚度反求，支持一键应用并切换对齐表两种排列逻辑（序号替代优先级）', () => {
    const base = makeFixture();
    const withRail: CargoScheme = {
      ...base,
      members: [
        {
          id: 'rail-1',
          label: '管货槽',
          kind: 'cargo_rail',
          side: 'both',
          xBinding: 'full_length',
          xStartMm: 0,
          xEndMm: 4200,
          yStartMm: 0,
          yEndMm: 80,
          depthMm: 80,
          zBottomMm: 800,
          heightMm: 100,
          count: 1,
          verticalGapMm: 0,
        },
      ],
    };
    let updated: CargoScheme = withRail;
    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      updated = fn(updated);
    });

    render(
      <CargoVolumeEstimator
        scheme={withRail}
        allSchemes={[withRail]}
        compareSchemeIds={[withRail.id]}
        boxGeo={resolveBoxGeometry(withRail.box)}
        report={null}
        cuboid={null}
        onUpdateScheme={onUpdate}
        onSaveAsCompareScheme={vi.fn()}
        onCompareSchemeIdsChange={vi.fn()}
        onSendToDockFit={vi.fn()}
      />,
    );

    expect(screen.getByText('主通道最小容积（扣管货槽）')).toBeTruthy();
    expect(screen.getByText('内部构件 / 管货槽厚度')).toBeTruthy();
    expect(screen.getByLabelText('目标容积反求')).toBeTruthy();
    // 对齐表已去掉优先级列并改为序号
    expect(screen.getByRole('columnheader', { name: '序号' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: '优先级' })).toBeNull();

    // 切换按对象分类显示分类标题行
    fireEvent.click(screen.getByText('按对象分类'));
    expect(screen.getByText('整车与高度红线')).toBeTruthy();
    expect(screen.getByText('门框与门沿')).toBeTruthy();

    // 修改目标容积并点击一键应用反求结果（管货槽变薄）
    const targetInput = screen.getByRole('spinbutton', { name: '目标容积值' });
    fireEvent.change(targetInput, { target: { value: '12.20' } });
    fireEvent.blur(targetInput);
    fireEvent.click(screen.getByRole('button', { name: /一键应用反求结果/ }));
    expect(onUpdate).toHaveBeenCalled();
    expect(updated.members[0].depthMm).toBeLessThan(80);
  });
});
