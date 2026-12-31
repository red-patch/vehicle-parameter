import type { CargoViewMode } from './cargoBox/types';

export const WORKBENCH_TABS = ['pool', 'compare', 'fill', 'purify'] as const;
export type WorkbenchTab = (typeof WORKBENCH_TABS)[number];

export const RESTORABLE_TOP_TABS = [
  'pool',
  'compare',
  'fill',
  'purify',
  'announcement',
  'regulation',
  'field-survey',
  'dict',
  'designer',
  'cargo-box',
  'dynamics',
  'battery',
  'turning',
  'dock-fit',
  'adas-scenario',
  'urban-delivery',
  'bom',
  'process',
] as const;

const WORKBENCH_TAB_SET = new Set<string>(WORKBENCH_TABS);
const RESTORABLE_TOP_TAB_SET = new Set<string>(RESTORABLE_TOP_TABS);

const LAST_DESKTOP_TAB_KEY = 'vpw.desktop.lastTab.v1';
const CARGO_BOX_RESUME_KEY = 'vpw.desktop.cargoBoxSession.v1';
const DOCK_FIT_RESUME_KEY = 'vpw.desktop.dockFitSession.v1';

const CARGO_VIEW_MODES = new Set<string>([
  '3d',
  'left',
  'right',
  'rear',
  'front',
  'top',
  'unfold',
  'summary',
  'section_x',
  'section_y',
  'section_z',
]);
const CARGO_WORKSPACE_MODES = new Set<string>(['design', 'estimate', 'demo', 'compare']);
const CARGO_PREVIEW_MODES = new Set<string>(['box', 'vehicle']);
const DOCK_VIEW_MODES = new Set<string>(['side', 'top', '3d']);
const DOCK_WORK_MODES = new Set<string>(['playback', 'free_debug']);

function safeGetItem(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // 忽略隐私模式或配额异常
  }
}

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export interface LastDesktopTabState {
  activeTab: string;
  workbenchTab: WorkbenchTab;
}

export function loadLastDesktopTab(): LastDesktopTabState {
  const obj = parseJsonObject(safeGetItem(LAST_DESKTOP_TAB_KEY));
  const rawActive = typeof obj?.activeTab === 'string' ? obj.activeTab : '';
  const rawWorkbench = typeof obj?.workbenchTab === 'string' ? obj.workbenchTab : '';

  const activeTab = RESTORABLE_TOP_TAB_SET.has(rawActive) ? rawActive : 'pool';
  let workbenchTab: WorkbenchTab = WORKBENCH_TAB_SET.has(rawWorkbench)
    ? (rawWorkbench as WorkbenchTab)
    : 'pool';
  if (WORKBENCH_TAB_SET.has(activeTab)) {
    workbenchTab = activeTab as WorkbenchTab;
  }
  return { activeTab, workbenchTab };
}

export function saveLastDesktopTab(activeTab: string, workbenchTab: WorkbenchTab): void {
  const safeActive = RESTORABLE_TOP_TAB_SET.has(activeTab) ? activeTab : 'pool';
  const safeWorkbench: WorkbenchTab = WORKBENCH_TAB_SET.has(safeActive)
    ? (safeActive as WorkbenchTab)
    : WORKBENCH_TAB_SET.has(workbenchTab)
      ? workbenchTab
      : 'pool';
  safeSetItem(
    LAST_DESKTOP_TAB_KEY,
    JSON.stringify({ activeTab: safeActive, workbenchTab: safeWorkbench }),
  );
}

export interface CargoBoxResumeState {
  projectId?: string;
  schemeId?: string;
  viewMode?: CargoViewMode;
  workspaceMode?: 'design' | 'estimate' | 'demo' | 'compare';
  previewMode?: 'box' | 'vehicle';
}

export function loadCargoBoxResume(): CargoBoxResumeState {
  const obj = parseJsonObject(safeGetItem(CARGO_BOX_RESUME_KEY));
  if (!obj) return {};
  const result: CargoBoxResumeState = {};
  if (typeof obj.projectId === 'string' && obj.projectId) result.projectId = obj.projectId;
  if (typeof obj.schemeId === 'string' && obj.schemeId) result.schemeId = obj.schemeId;
  if (typeof obj.viewMode === 'string' && CARGO_VIEW_MODES.has(obj.viewMode)) {
    result.viewMode = obj.viewMode as CargoViewMode;
  }
  if (typeof obj.workspaceMode === 'string' && CARGO_WORKSPACE_MODES.has(obj.workspaceMode)) {
    result.workspaceMode = obj.workspaceMode as 'design' | 'estimate' | 'demo' | 'compare';
  }
  if (typeof obj.previewMode === 'string' && CARGO_PREVIEW_MODES.has(obj.previewMode)) {
    result.previewMode = obj.previewMode as 'box' | 'vehicle';
  }
  return result;
}

export function saveCargoBoxResume(state: CargoBoxResumeState): void {
  const payload: CargoBoxResumeState = {};
  if (typeof state.projectId === 'string' && state.projectId) payload.projectId = state.projectId;
  if (typeof state.schemeId === 'string' && state.schemeId) payload.schemeId = state.schemeId;
  if (state.viewMode && CARGO_VIEW_MODES.has(state.viewMode)) payload.viewMode = state.viewMode;
  if (state.workspaceMode && CARGO_WORKSPACE_MODES.has(state.workspaceMode)) {
    payload.workspaceMode = state.workspaceMode;
  }
  if (state.previewMode && CARGO_PREVIEW_MODES.has(state.previewMode)) {
    payload.previewMode = state.previewMode;
  }
  safeSetItem(CARGO_BOX_RESUME_KEY, JSON.stringify(payload));
}

export interface DockFitResumeState {
  scenarioId?: string;
  viewMode?: 'side' | 'top' | '3d';
  workMode?: 'playback' | 'free_debug';
}

export function loadDockFitResume(): DockFitResumeState {
  const obj = parseJsonObject(safeGetItem(DOCK_FIT_RESUME_KEY));
  if (!obj) return {};
  const result: DockFitResumeState = {};
  if (typeof obj.scenarioId === 'string' && obj.scenarioId) result.scenarioId = obj.scenarioId;
  if (typeof obj.viewMode === 'string' && DOCK_VIEW_MODES.has(obj.viewMode)) {
    result.viewMode = obj.viewMode as 'side' | 'top' | '3d';
  }
  if (typeof obj.workMode === 'string' && DOCK_WORK_MODES.has(obj.workMode)) {
    result.workMode = obj.workMode as 'playback' | 'free_debug';
  }
  return result;
}

export function saveDockFitResume(state: DockFitResumeState): void {
  const payload: DockFitResumeState = {};
  if (typeof state.scenarioId === 'string' && state.scenarioId) {
    payload.scenarioId = state.scenarioId;
  }
  if (state.viewMode && DOCK_VIEW_MODES.has(state.viewMode)) payload.viewMode = state.viewMode;
  if (state.workMode && DOCK_WORK_MODES.has(state.workMode)) payload.workMode = state.workMode;
  safeSetItem(DOCK_FIT_RESUME_KEY, JSON.stringify(payload));
}
