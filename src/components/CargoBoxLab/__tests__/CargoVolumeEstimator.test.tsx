import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyVolumeBreakdownToScheme,
  BUILTIN_CARGO_TEMPLATES,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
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

  it('点击「卡车高上限」会把内高推到 1828、门框推到 1778', () => {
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
    expect(updated.box.innerInput.height).toBe(1828);
    expect(updated.box.floorHeightMm).toBe(872);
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
    fireEvent.change(doorInput, { target: { value: '1778' } });
    fireEvent.blur(doorInput);
    expect(onUpdate).toHaveBeenCalled();
    expect(updated.box.innerInput.height).toBe(1828);
  });
});
