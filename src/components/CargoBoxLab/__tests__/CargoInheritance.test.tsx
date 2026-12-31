import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  deriveVariantScheme,
  instantiateSchemeFromTemplate,
  setParamCertainty,
  type CargoProject,
  type CargoScheme,
} from '../../../utils/cargoBox';
import { CargoInheritanceBar } from '../CargoInheritanceBar';
import { CargoDeriveVariantModal } from '../modals/CargoDeriveVariantModal';
import { CargoBatchSyncModal } from '../modals/CargoBatchSyncModal';

afterEach(() => {
  cleanup();
});

function makeProjectsAndSchemes(): {
  projects: CargoProject[];
  base: CargoScheme;
  variant: CargoScheme;
  crossScheme: CargoScheme;
} {
  const now = new Date().toISOString();
  const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[0], 'p1', '母本方案', 's-base');
  base.box.floorHeightMm = 850;
  const variant = deriveVariantScheme(base, { name: '对开门变体', id: 's-var' });
  let crossScheme = instantiateSchemeFromTemplate(
    BUILTIN_CARGO_TEMPLATES[1],
    'p2',
    '跨项目方案',
    's-cross',
  );
  crossScheme.box.floorHeightMm = 890;
  crossScheme = setParamCertainty(crossScheme, 'box.floorHeightMm', 'locked');

  const projects: CargoProject[] = [
    {
      schemaVersion: 1,
      id: 'p1',
      name: '项目一',
      description: '',
      createdAt: now,
      updatedAt: now,
      schemeIds: [base.id, variant.id],
    },
    {
      schemaVersion: 1,
      id: 'p2',
      name: '项目二',
      description: '',
      createdAt: now,
      updatedAt: now,
      schemeIds: [crossScheme.id],
    },
  ];
  return { projects, base, variant, crossScheme };
}

describe('CargoInheritance UI 组件', () => {
  it('CargoInheritanceBar 正确展示变体模块状态并支持切换模块与脱离继承', () => {
    const { base, variant } = makeProjectsAndSchemes();
    const onUpdateInheritance = vi.fn();
    const onSwitchToScheme = vi.fn();

    render(
      <CargoInheritanceBar
        scheme={variant}
        baseScheme={base}
        childVariants={[]}
        onSwitchToScheme={onSwitchToScheme}
        onUpdateInheritance={onUpdateInheritance}
        onOpenDeriveVariant={vi.fn()}
        onOpenBatchSync={vi.fn()}
      />,
    );

    expect(screen.getByText(/继承自「母本方案」/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /箱体与板厚/ }));
    expect(onUpdateInheritance).toHaveBeenCalledWith('s-var', ['chassis', 'members', 'env']);

    fireEvent.click(screen.getByRole('button', { name: /切回母本/ }));
    expect(onSwitchToScheme).toHaveBeenCalledWith('s-base');

    fireEvent.click(screen.getByRole('button', { name: /全部脱离/ }));
    expect(onUpdateInheritance).toHaveBeenCalledWith('s-var', []);
  });

  it('CargoInheritanceBar 在母本视图展示已联动变体数量并触发派生/批量同步', () => {
    const { base, variant } = makeProjectsAndSchemes();
    const onDerive = vi.fn();
    const onSync = vi.fn();

    render(
      <CargoInheritanceBar
        scheme={base}
        baseScheme={null}
        childVariants={[variant]}
        onSwitchToScheme={vi.fn()}
        onUpdateInheritance={vi.fn()}
        onOpenDeriveVariant={onDerive}
        onOpenBatchSync={onSync}
      />,
    );

    expect(screen.getByText(/基准母本/)).toBeTruthy();
    expect(screen.getByText(/对开门变体/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /派生变体/ }));
    expect(onDerive).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /批量同步/ }));
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  it('CargoDeriveVariantModal 支持预设切换并提交派生配置', () => {
    const { base, variant } = makeProjectsAndSchemes();
    const onConfirm = vi.fn();

    render(
      <CargoDeriveVariantModal
        open
        projectSchemes={[base, variant]}
        defaultBaseSchemeId={base.id}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '只比内部构件' }));
    fireEvent.click(screen.getByRole('button', { name: /创建变体/ }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        baseSchemeId: 's-base',
        inheritedGroups: ['box', 'chassis', 'doors', 'env'],
        addToCompare: true,
      }),
    );
  });

  it('CargoBatchSyncModal 展示跨项目差异预览与锁死保护，且可切换保护开关确认同步', () => {
    const { projects, base, variant, crossScheme } = makeProjectsAndSchemes();
    const onConfirm = vi.fn();

    render(
      <CargoBatchSyncModal
        open
        projects={projects}
        schemes={[base, variant, crossScheme]}
        activeProjectId="p1"
        defaultSourceSchemeId={base.id}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByText(/差异预览/)).toBeTruthy();
    expect(screen.getByText(/跳过锁死 货台高/)).toBeTruthy();

    // 默认开启锁死保护时，跨项目方案的货台高被保护，因此没有有效变更
    expect(screen.getByRole('button', { name: /无可同步项/ })).toBeTruthy();

    // 关闭锁死保护后，即可看到 890 mm -> 850 mm 并允许确认同步
    const protectSwitch = screen.getByRole('switch');
    fireEvent.click(protectSwitch);
    expect(screen.getByText('890 mm')).toBeTruthy();
    expect(screen.getByText('850 mm')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /同步 1 个方案/ }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSchemeId: 's-base',
        targetIds: ['s-cross'],
        respectLocked: false,
      }),
    );
  });
});
