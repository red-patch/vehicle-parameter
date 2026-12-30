import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_CARGO_TEMPLATES,
  CARGO_BOX_SCHEMA_VERSION,
  instantiateSchemeFromTemplate,
  type CargoProject,
} from '../../../utils/cargoBox';
import { CargoTopBar } from '../CargoTopBar';

afterEach(() => {
  cleanup();
});

function makeFixture() {
  const now = new Date().toISOString();
  const scheme = instantiateSchemeFromTemplate(
    BUILTIN_CARGO_TEMPLATES[0],
    'proj-default',
    '样车 V1',
    'scheme-1',
  );
  const project: CargoProject = {
    schemaVersion: CARGO_BOX_SCHEMA_VERSION,
    id: 'proj-default',
    name: '默认项目',
    description: '',
    createdAt: now,
    updatedAt: now,
    schemeIds: [scheme.id],
  };
  return { project, scheme };
}

describe('CargoTopBar 项目与方案管理及自动保存提示', () => {
  it('支持重命名项目、新建项目（回车提交）和重命名方案', async () => {
    const { project, scheme } = makeFixture();
    const onCreateProject = vi.fn();
    const onRenameProject = vi.fn();
    const onRenameScheme = vi.fn();

    render(
      <CargoTopBar
        projects={[project]}
        projectSchemes={[scheme]}
        activeProjectId={project.id}
        activeScheme={scheme}
        workspaceMode="design"
        previewMode="box"
        saveStatus="saved"
        canUndo={false}
        canRedo={false}
        playingViews={false}
        onSelectProject={vi.fn()}
        onSelectScheme={vi.fn()}
        onCreateProject={onCreateProject}
        onRenameProject={onRenameProject}
        onRenameScheme={onRenameScheme}
        onDeleteScheme={vi.fn()}
        onModeChange={vi.fn()}
        onPreviewModeChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onOpenImport={vi.fn()}
        onDuplicate={vi.fn()}
        onSaveVersion={vi.fn()}
        onRestoreVersion={vi.fn()}
        onSaveView={vi.fn()}
        onTogglePlayViews={vi.fn()}
        onSendToDockFit={vi.fn()}
        exportItems={[]}
      />,
    );

    // 1. 重命名当前项目
    fireEvent.click(screen.getByRole('button', { name: '项目管理' }));
    fireEvent.click(await screen.findByText('重命名当前项目'));
    const renameProjectInput = await screen.findByDisplayValue('默认项目');
    fireEvent.change(renameProjectInput, { target: { value: 'T5 试制项目' } });
    fireEvent.click(screen.getByRole('button', { name: /确\s*定/ }));
    expect(onRenameProject).toHaveBeenCalledWith('proj-default', 'T5 试制项目');

    // 2. 新建项目（回车提交）
    fireEvent.click(screen.getByRole('button', { name: '项目管理' }));
    fireEvent.click(await screen.findByText('新建项目'));
    const createProjectInput = await screen.findByPlaceholderText('如：T5 试制货箱');
    fireEvent.change(createProjectInput, { target: { value: '冷链新箱' } });
    fireEvent.keyDown(createProjectInput, { key: 'Enter', code: 'Enter' });
    expect(onCreateProject).toHaveBeenCalledWith('冷链新箱');

    // 3. 重命名当前方案
    fireEvent.click(screen.getByRole('button', { name: '方案管理' }));
    fireEvent.click(await screen.findByText('重命名当前方案'));
    const renameSchemeInput = await screen.findByDisplayValue('样车 V1');
    fireEvent.change(renameSchemeInput, { target: { value: '双对开方案' } });
    fireEvent.click(screen.getByRole('button', { name: /确\s*定/ }));
    expect(onRenameScheme).toHaveBeenCalledWith('scheme-1', '双对开方案');
  });

  it('按 saveStatus 显示已自动保存 / 保存中… / 保存失败', () => {
    const { project, scheme } = makeFixture();
    const baseProps = {
      projects: [project],
      projectSchemes: [scheme],
      activeProjectId: project.id,
      activeScheme: scheme,
      workspaceMode: 'design' as const,
      previewMode: 'box' as const,
      canUndo: false,
      canRedo: false,
      playingViews: false,
      onSelectProject: vi.fn(),
      onSelectScheme: vi.fn(),
      onModeChange: vi.fn(),
      onPreviewModeChange: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onOpenImport: vi.fn(),
      onDuplicate: vi.fn(),
      onSaveVersion: vi.fn(),
      onRestoreVersion: vi.fn(),
      onSaveView: vi.fn(),
      onTogglePlayViews: vi.fn(),
      onSendToDockFit: vi.fn(),
      exportItems: [],
    };

    const { rerender } = render(<CargoTopBar {...baseProps} saveStatus="saved" />);
    expect(screen.getByText('已自动保存')).toBeTruthy();

    rerender(<CargoTopBar {...baseProps} saveStatus="saving" />);
    expect(screen.getByText('保存中…')).toBeTruthy();

    rerender(<CargoTopBar {...baseProps} saveStatus="error" />);
    expect(screen.getByText('保存失败')).toBeTruthy();
  });

  it('顶栏提供「容积测算」入口并触发切换回调', () => {
    const { project, scheme } = makeFixture();
    const onModeChange = vi.fn();

    render(
      <CargoTopBar
        projects={[project]}
        projectSchemes={[scheme]}
        activeProjectId={project.id}
        activeScheme={scheme}
        workspaceMode="design"
        previewMode="box"
        canUndo={false}
        canRedo={false}
        playingViews={false}
        onSelectProject={vi.fn()}
        onSelectScheme={vi.fn()}
        onModeChange={onModeChange}
        onPreviewModeChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onOpenImport={vi.fn()}
        onDuplicate={vi.fn()}
        onSaveVersion={vi.fn()}
        onRestoreVersion={vi.fn()}
        onSaveView={vi.fn()}
        onTogglePlayViews={vi.fn()}
        onSendToDockFit={vi.fn()}
        exportItems={[]}
      />,
    );

    fireEvent.click(screen.getByText('容积测算'));
    expect(onModeChange).toHaveBeenCalledWith('estimate');
  });
});
