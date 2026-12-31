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

  it('设计联动下同时显示内外尺寸，直接改外宽与内高双向实时联动且无确认弹窗', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    let nextScheme: CargoScheme = scheme;

    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    const makeProps = (s: CargoScheme) => {
      const geo = resolveBoxGeometry(s.box);
      return {
        scheme: s,
        boxGeo: geo,
        openings: s.doors.map((d) => evaluateOpeningMetrics(d, geo)),
        chassisResult: null,
        issues: [],
        selected: { kind: 'box' as const },
        onUpdate,
        onSelect: vi.fn(),
        onMirrorDoor: vi.fn(),
        onDuplicateDoor: vi.fn(),
        onDistributeFace: vi.fn(),
      };
    };

    const { rerender } = render(<CargoInspector {...makeProps(nextScheme)} />);

    expect(screen.getByText('设计联动')).toBeTruthy();
    expect(screen.getByText('实测录入')).toBeTruthy();
    expect(screen.queryByText('内尺寸驱动')).toBeNull();
    expect(screen.queryByText('外尺寸驱动')).toBeNull();

    const outerWidthInput = screen.getByLabelText('外宽 (Y)');
    fireEvent.change(outerWidthInput, { target: { value: '1800' } });
    expect(screen.queryByText('确认切换')).toBeNull();
    expect(nextScheme.box.driveMode).toBe('outer');
    expect(nextScheme.box.outerInput.width).toBe(1800);
    expect(nextScheme.box.innerInput.width).toBe(1700);

    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    const innerHeightInput = screen.getByLabelText('主体内高 (Z)');
    fireEvent.change(innerHeightInput, { target: { value: '1950' } });
    expect(screen.queryByText('确认切换')).toBeNull();
    expect(nextScheme.box.driveMode).toBe('inner');
    expect(nextScheme.box.innerInput.height).toBe(1950);
    expect(nextScheme.box.outerInput.height).toBe(2050);
  });

  it('详细模式下支持切换改板厚保持基准（保外尺寸 / 保内尺寸）', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    let nextScheme: CargoScheme = scheme;

    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    const makeProps = (s: CargoScheme) => {
      const geo = resolveBoxGeometry(s.box);
      return {
        scheme: s,
        boxGeo: geo,
        openings: s.doors.map((d) => evaluateOpeningMetrics(d, geo)),
        chassisResult: null,
        issues: [],
        selected: { kind: 'box' as const },
        onUpdate,
        onSelect: vi.fn(),
        onMirrorDoor: vi.fn(),
        onDuplicateDoor: vi.fn(),
        onDistributeFace: vi.fn(),
      };
    };

    const { rerender } = render(<CargoInspector {...makeProps(nextScheme)} />);
    fireEvent.click(screen.getByText('详细'));

    // 切换为保外尺寸，改左板厚 50 → 80：外宽维持 2200，内宽从 2100 降为 2070
    fireEvent.click(screen.getByText('保外尺寸'));
    expect(nextScheme.box.driveMode).toBe('outer');

    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    const thicknessInputs = screen.getAllByDisplayValue('50');
    // thickness 顺序：前/后/左/右/底/顶
    fireEvent.change(thicknessInputs[2], { target: { value: '80' } });
    expect(nextScheme.box.outerInput.width).toBe(2200);
    expect(nextScheme.box.innerInput.width).toBe(2070);

    // 切回保内尺寸，改右板厚 50 → 70：内宽维持 2070，外宽从 2200 增至 2220
    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    fireEvent.click(screen.getByText('保内尺寸'));
    expect(nextScheme.box.driveMode).toBe('inner');

    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    const rightThickInputs = screen.getAllByDisplayValue('50');
    fireEvent.change(rightThickInputs[2], { target: { value: '70' } });
    expect(nextScheme.box.innerInput.width).toBe(2070);
    expect(nextScheme.box.outerInput.width).toBe(2220);
  });

  it('设计联动与实测录入切换：无数值变化直接切换，有差异时弹出预览确认', () => {
    const scheme = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    let nextScheme: CargoScheme = scheme;

    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    const makeProps = (s: CargoScheme) => {
      const geo = resolveBoxGeometry(s.box);
      return {
        scheme: s,
        boxGeo: geo,
        openings: s.doors.map((d) => evaluateOpeningMetrics(d, geo)),
        chassisResult: null,
        issues: [],
        selected: { kind: 'box' as const },
        onUpdate,
        onSelect: vi.fn(),
        onMirrorDoor: vi.fn(),
        onDuplicateDoor: vi.fn(),
        onDistributeFace: vi.fn(),
      };
    };

    const { rerender } = render(<CargoInspector {...makeProps(nextScheme)} />);

    // 数值一致 → 实测录入直接切换，不弹预览
    fireEvent.click(screen.getByText('实测录入'));
    expect(nextScheme.box.driveMode).toBe('measured');
    expect(screen.queryByText('确认切换')).toBeNull();

    // 实测内长改为 3550（与 innerInput 3500 不同），先无损切回设计联动（沿用当前建模尺寸 3550），
    // 再把 innerInput 改回 3400 后切向「实测录入」→ 真实存在建模差异，弹出预览确认
    nextScheme = {
      ...nextScheme,
      box: {
        ...nextScheme.box,
        measuredInner: { length: 3550, width: 2100, height: 1900 },
        measuredOuter: { length: 3650, width: 2200, height: 2000 },
      },
    };
    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    fireEvent.click(screen.getByText('设计联动'));
    expect(nextScheme.box.driveMode).toBe('inner');
    expect(nextScheme.box.innerInput.length).toBe(3550);
    expect(screen.queryByText('确认切换')).toBeNull();

    nextScheme = {
      ...nextScheme,
      box: {
        ...nextScheme.box,
        innerInput: { length: 3400, width: 2100, height: 1900 },
        outerInput: { length: 3500, width: 2200, height: 2000 },
      },
    };
    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    fireEvent.click(screen.getByText('实测录入'));
    expect(screen.getByText('确认切换')).toBeTruthy();
    expect(screen.getByText('主体内长')).toBeTruthy();
    expect(screen.queryByText('当前建模数值无变化')).toBeNull();

    fireEvent.click(screen.getByText('确认切换'));
    expect(nextScheme.box.driveMode).toBe('measured');
    expect(resolveBoxGeometry(nextScheme.box).inner.length).toBe(3550);
  });

  it('外宽已定且左右板厚标为待定时，修改内宽锁死外宽并自动调板厚且展示提示', () => {
    const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    let nextScheme: CargoScheme = {
      ...base,
      box: {
        ...base.box,
        driveMode: 'outer',
        outerInput: { ...base.box.outerInput, width: 1800 },
        innerInput: { ...base.box.innerInput, width: 1700 },
        thickness: { ...base.box.thickness, left: 50, right: 50 },
      },
      paramCertainty: {
        'box.thickness.left': { status: 'uncertain' },
        'box.thickness.right': { status: 'uncertain' },
      },
    };

    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    const makeProps = (s: CargoScheme) => {
      const geo = resolveBoxGeometry(s.box);
      return {
        scheme: s,
        boxGeo: geo,
        openings: s.doors.map((d) => evaluateOpeningMetrics(d, geo)),
        chassisResult: null,
        issues: [],
        selected: { kind: 'box' as const },
        onUpdate,
        onSelect: vi.fn(),
        onMirrorDoor: vi.fn(),
        onDuplicateDoor: vi.fn(),
        onDistributeFace: vi.fn(),
      };
    };

    const { rerender } = render(<CargoInspector {...makeProps(nextScheme)} />);
    const innerWidthInput = screen.getByLabelText('主体内宽 (Y)');
    fireEvent.change(innerWidthInput, { target: { value: '1730' } });

    const geo = resolveBoxGeometry(nextScheme.box);
    expect(geo.outer.width).toBe(1800);
    expect(geo.inner.width).toBe(1730);
    expect(geo.thickness.left).toBe(35);
    expect(geo.thickness.right).toBe(35);

    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    expect(screen.getByText(/外宽 1800 已定 → 已自动将待定左\/右板厚调为 35 \/ 35 mm/)).toBeTruthy();
  });

  it('单击参数状态按钮切为「锁死」并禁用对应输入框，再点切为「待定」恢复可编辑', () => {
    const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    let nextScheme: CargoScheme = base;
    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    const makeProps = (s: CargoScheme) => {
      const geo = resolveBoxGeometry(s.box);
      return {
        scheme: s,
        boxGeo: geo,
        openings: s.doors.map((d) => evaluateOpeningMetrics(d, geo)),
        chassisResult: null,
        issues: [],
        selected: { kind: 'box' as const },
        onUpdate,
        onSelect: vi.fn(),
        onMirrorDoor: vi.fn(),
        onDuplicateDoor: vi.fn(),
        onDistributeFace: vi.fn(),
      };
    };

    const { rerender } = render(<CargoInspector {...makeProps(nextScheme)} />);
    const toggleBtn = screen.getByLabelText('外宽 (Y)确定状态');
    const outerWidthInput = screen.getByLabelText('外宽 (Y)') as HTMLInputElement;
    expect(outerWidthInput.disabled).toBe(false);

    // 点 1 次 → 锁死，输入框禁用
    fireEvent.click(toggleBtn);
    expect(nextScheme.paramCertainty?.['box.outer.width']?.status).toBe('locked');
    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    expect((screen.getByLabelText('外宽 (Y)') as HTMLInputElement).disabled).toBe(true);

    // 点第 2 次 → 待定，恢复可编辑
    fireEvent.click(screen.getByLabelText('外宽 (Y)确定状态'));
    expect(nextScheme.paramCertainty?.['box.outer.width']?.status).toBe('uncertain');
    rerender(<CargoInspector {...makeProps(nextScheme)} />);
    expect((screen.getByLabelText('外宽 (Y)') as HTMLInputElement).disabled).toBe(false);
  });

  it('管货槽与门洞同样支持三态切换（锁死禁改 / 待定可编辑）', () => {
    const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'proj-1', '测试样车');
    const rail = base.members[0];
    const s1 = base.doors.find((d) => d.code === 'S1')!;
    let nextScheme: CargoScheme = base;
    const onUpdate = vi.fn((fn: (prev: CargoScheme) => CargoScheme) => {
      nextScheme = fn(nextScheme);
    });

    const makeProps = (s: CargoScheme, selected: { kind: 'member' | 'door'; id: string }) => {
      const geo = resolveBoxGeometry(s.box);
      return {
        scheme: s,
        boxGeo: geo,
        openings: s.doors.map((d) => evaluateOpeningMetrics(d, geo)),
        chassisResult: null,
        issues: [],
        selected,
        onUpdate,
        onSelect: vi.fn(),
        onMirrorDoor: vi.fn(),
        onDuplicateDoor: vi.fn(),
        onDistributeFace: vi.fn(),
      };
    };

    // 管货槽：凸出深度点 1 次 → 锁死，点 2 次 → 待定
    const { rerender } = render(<CargoInspector {...makeProps(nextScheme, { kind: 'member', id: rail.id })} />);
    fireEvent.click(screen.getByLabelText('凸出深度确定状态'));
    expect(nextScheme.paramCertainty?.[`member:${rail.id}.depthMm`]?.status).toBe('locked');
    rerender(<CargoInspector {...makeProps(nextScheme, { kind: 'member', id: rail.id })} />);
    expect(screen.getByText('本构件：锁 1 / 待 0')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('凸出深度确定状态'));
    expect(nextScheme.paramCertainty?.[`member:${rail.id}.depthMm`]?.status).toBe('uncertain');

    // 门洞 S1：水平定位锁死
    rerender(<CargoInspector {...makeProps(nextScheme, { kind: 'door', id: s1.id })} />);
    fireEvent.click(screen.getByLabelText('X 向位置（前↔后）确定状态'));
    expect(nextScheme.paramCertainty?.[`door:${s1.id}.hOffsetMm`]?.status).toBe('locked');
  });
});
