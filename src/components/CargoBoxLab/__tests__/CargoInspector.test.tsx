import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  evaluateOpeningMetrics,
  instantiateSchemeFromTemplate,
  resolveBoxGeometry,
  type CargoScheme,
} from '../../../utils/cargoBox';
import { CargoInspector } from '../CargoInspector';

afterEach(() => {
  cleanup();
});

describe('CargoInspector 门型切换', () => {
  it('把飞翼门 S1 切换为对开门时回调更新为 2 扇 swing_double', async () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    const boxGeo = resolveBoxGeometry(scheme.box);
    const openings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo));
    const s1 = scheme.doors.find((d) => d.code === 'S1')!;
    let nextScheme: CargoScheme = scheme;

    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    render(
      <CargoInspector
        scheme={scheme}
        boxGeo={boxGeo}
        openings={openings}
        chassisResult={null}
        issues={[]}
        selected={{ kind: 'door', id: s1.id }}
        onUpdate={onUpdate}
        onSelect={vi.fn()}
        onMirrorDoor={vi.fn()}
        onDuplicateDoor={vi.fn()}
        onDistributeFace={vi.fn()}
      />,
    );

    const doorTypeSelect = screen.getByText('飞翼门');
    fireEvent.mouseDown(doorTypeSelect);
    const doubleOption = await screen.findByText('对开门');
    fireEvent.click(doubleOption);

    expect(onUpdate).toHaveBeenCalledTimes(1);
    const updatedS1 = nextScheme.doors.find((d) => d.id === s1.id)!;
    expect(updatedS1.doorType).toBe('swing_double');
    expect(updatedS1.leaves).toHaveLength(2);
    expect(updatedS1.leaves.map((l) => l.hingeSide)).toEqual(['front', 'rear']);
  });
});

describe('CargoInspector 箱体联动与 XYZ 轴标注', () => {
  it('修改主体内宽 (Y) 从 2100 改为 1800 时联动尾门 R1 为 1700 宽 / 50 偏距', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    const boxGeo = resolveBoxGeometry(scheme.box);
    const openings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo));
    let nextScheme: CargoScheme = scheme;

    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    render(
      <CargoInspector
        scheme={scheme}
        boxGeo={boxGeo}
        openings={openings}
        chassisResult={null}
        issues={[]}
        selected={{ kind: 'box' }}
        onUpdate={onUpdate}
        onSelect={vi.fn()}
        onMirrorDoor={vi.fn()}
        onDuplicateDoor={vi.fn()}
        onDistributeFace={vi.fn()}
      />,
    );

    const widthInput = screen.getByDisplayValue('2100');
    fireEvent.change(widthInput, { target: { value: '1800' } });

    expect(onUpdate).toHaveBeenCalled();
    const r1 = nextScheme.doors.find((d) => d.code === 'R1')!;
    expect(r1.structWidthMm).toBe(1700);
    expect(r1.hOffsetMm).toBe(50);
  });

  it('右侧门 S1 与尾门 R1 按所在面显式展示 X / Y / Z 轴位置与贴壁轴', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    const boxGeo = resolveBoxGeometry(scheme.box);
    const openings = scheme.doors.map((d) => evaluateOpeningMetrics(d, boxGeo));
    const s1 = scheme.doors.find((d) => d.code === 'S1')!;
    const r1 = scheme.doors.find((d) => d.code === 'R1')!;

    const { rerender } = render(
      <CargoInspector
        scheme={scheme}
        boxGeo={boxGeo}
        openings={openings}
        chassisResult={null}
        issues={[]}
        selected={{ kind: 'door', id: s1.id }}
        onUpdate={vi.fn()}
        onSelect={vi.fn()}
        onMirrorDoor={vi.fn()}
        onDuplicateDoor={vi.fn()}
        onDistributeFace={vi.fn()}
      />,
    );

    expect(screen.getByText('X 向位置（前↔后）')).toBeTruthy();
    expect(screen.getByText('Z 向位置（底↔顶）')).toBeTruthy();
    expect(screen.getByText(/Y 向：贴右侧壁/)).toBeTruthy();

    rerender(
      <CargoInspector
        scheme={scheme}
        boxGeo={boxGeo}
        openings={openings}
        chassisResult={null}
        issues={[]}
        selected={{ kind: 'door', id: r1.id }}
        onUpdate={vi.fn()}
        onSelect={vi.fn()}
        onMirrorDoor={vi.fn()}
        onDuplicateDoor={vi.fn()}
        onDistributeFace={vi.fn()}
      />,
    );

    expect(screen.getByText('Y 向位置（左↔右）')).toBeTruthy();
    expect(screen.getByText('Z 向位置（底↔顶）')).toBeTruthy();
    expect(screen.getByText(/X 向：贴尾壁/)).toBeTruthy();
  });
});
