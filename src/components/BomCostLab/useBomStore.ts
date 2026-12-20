// ============================================================================
// VPW Phase 1「整车 BOM」持久化工作区 Store（Zustand persist）
// - 存储键：vpw:bom:workspace:v1（schemaVersion: 1, payloadType: 'vpw-bom-workspace'）
// - QuotaExceededError 防护：保留内存态并设置 storageQuotaWarning 提示用户导出 JSON
// ============================================================================

import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type {
  BomCostBridgeConfig,
  BomLineItem,
  BomPendingPricingPolicy,
  BomProject,
  BomQuoteRound,
  BomTaxDisplayMode,
  BomWorkspaceState,
  WhatIfAction,
  WhatIfScenario,
} from './types';
import {
  applyPackageMasterRemoval,
  buildCanonicalKey,
  DEFAULT_BRIDGE_CONFIG,
  normalizeLineItemStatus,
  unpackPackageGroup,
  validateBomWorkspaceJson,
} from './engine/bomEngine';
import { createSampleL4BomProject } from './data/sampleL4Bom';

export const BOM_STORAGE_KEY = 'vpw:bom:workspace:v1';

let lastQuotaExceeded = false;

/** 带 QuotaExceededError 捕获的安全 localStorage 适配器 */
const safeBomStorage: StateStorage = {
  getItem: (name) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value);
      lastQuotaExceeded = false;
    } catch (err) {
      const isQuota =
        err instanceof DOMException &&
        (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      if (isQuota) {
        lastQuotaExceeded = true;
      }
      // 绝不抛出异常破坏内存态，由 UI 展示警告条引导导出 JSON 备份
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch {
      // ignore
    }
  },
};

export function consumeStorageQuotaWarning(): boolean {
  return lastQuotaExceeded;
}

export interface BomStore extends BomWorkspaceState {
  storageQuotaWarning: boolean;
  clearStorageQuotaWarning: () => void;

  // 视图全局设置
  setTaxDisplayMode: (mode: BomTaxDisplayMode) => void;
  setPendingPricingPolicy: (policy: BomPendingPricingPolicy) => void;

  // 项目管理
  setActiveProject: (projectId: string) => void;
  createProject: (params: {
    name: string;
    vehicleModel?: string;
    targetVehiclePriceTaxed?: number;
    initialRound?: BomQuoteRound;
  }) => string;
  updateActiveProjectMeta: (patch: Partial<Pick<BomProject, 'name' | 'vehicleModel' | 'description' | 'targetVehiclePriceTaxed'>>) => void;
  deleteProject: (projectId: string) => void;

  // 轮次管理
  setActiveRound: (roundId: string) => void;
  addRoundToActiveProject: (round: BomQuoteRound, setActive?: boolean) => void;
  updateActiveRoundBridge: (patch: Partial<BomCostBridgeConfig>) => void;
  updateActiveRoundMeta: (patch: Partial<Pick<BomQuoteRound, 'name' | 'date' | 'note' | 'lumpSumTaxed'>>) => void;
  deleteRound: (roundId: string) => void;

  // 明细行操作
  upsertLineItem: (item: BomLineItem) => void;
  deleteLineItem: (lineId: string) => void;
  cancelOrDeletePackageMaster: (
    masterId: string,
    strategy: 'cascade_cancel' | 'promote_first_member',
    deleteRow?: boolean,
  ) => void;
  unpackGroup: (packageGroupId: string) => void;

  // What-if 降本方案操作
  setActiveScenario: (scenarioId: string | undefined) => void;
  createScenario: (name: string, baseRoundId: string) => string;
  deleteScenario: (scenarioId: string) => void;
  addWhatIfAction: (scenarioId: string, action: WhatIfAction) => void;
  updateWhatIfAction: (scenarioId: string, actionId: string, patch: Partial<WhatIfAction>) => void;
  removeWhatIfAction: (scenarioId: string, actionId: string) => void;
  toggleWhatIfAction: (scenarioId: string, actionId: string) => void;

  // 工作区备份导入 / 导出 / 重置
  exportWorkspaceSnapshot: () => BomWorkspaceState;
  importWorkspaceJson: (raw: unknown) => { ok: boolean; error?: string };
  resetToSampleWorkspace: () => void;
}

function createInitialWorkspace(): BomWorkspaceState {
  const sample = createSampleL4BomProject();
  return {
    schemaVersion: 1,
    payloadType: 'vpw-bom-workspace',
    projects: [sample],
    activeProjectId: sample.id,
    taxDisplayMode: 'taxed',
    pendingPricingPolicy: 'zero',
  };
}

function mapActiveProject(
  projects: BomProject[],
  activeProjectId: string,
  updater: (p: BomProject) => BomProject,
): BomProject[] {
  const now = new Date().toISOString();
  return projects.map((p) => (p.id === activeProjectId ? { ...updater(p), updatedAt: now } : p));
}

function mapActiveRound(
  project: BomProject,
  updater: (r: BomQuoteRound) => BomQuoteRound,
): BomProject {
  return {
    ...project,
    rounds: project.rounds.map((r) => (r.id === project.activeRoundId ? updater(r) : r)),
  };
}

export const useBomStore = create<BomStore>()(
  persist(
    (set, get) => ({
      ...createInitialWorkspace(),
      storageQuotaWarning: false,
      clearStorageQuotaWarning: () => set({ storageQuotaWarning: false }),

      setTaxDisplayMode: (mode) => set({ taxDisplayMode: mode }),
      setPendingPricingPolicy: (policy) => set({ pendingPricingPolicy: policy }),

      setActiveProject: (projectId) =>
        set((state) => {
          if (!state.projects.some((p) => p.id === projectId)) return {};
          return { activeProjectId: projectId };
        }),

      createProject: ({ name, vehicleModel, targetVehiclePriceTaxed, initialRound }) => {
        const now = new Date().toISOString();
        const projectId = `proj-${Date.now()}`;
        const round: BomQuoteRound = initialRound ?? {
          id: `round-${Date.now()}`,
          name: 'R1 初始报价',
          date: now.slice(0, 10),
          kind: 'itemized',
          items: [],
          bridgeSnapshot: { ...DEFAULT_BRIDGE_CONFIG },
          createdAt: now,
        };
        const newProj: BomProject = {
          id: projectId,
          name: name.trim() || '新建整车 BOM 项目',
          vehicleModel: vehicleModel?.trim() || undefined,
          targetVehiclePriceTaxed,
          rounds: [round],
          activeRoundId: round.id,
          scenarios: [],
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({
          projects: [newProj, ...state.projects],
          activeProjectId: projectId,
          storageQuotaWarning: lastQuotaExceeded || state.storageQuotaWarning,
        }));
        return projectId;
      },

      updateActiveProjectMeta: (patch) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            ...patch,
          })),
        })),

      deleteProject: (projectId) =>
        set((state) => {
          const remaining = state.projects.filter((p) => p.id !== projectId);
          if (remaining.length === 0) {
            const fresh = createSampleL4BomProject();
            return { projects: [fresh], activeProjectId: fresh.id };
          }
          const nextActiveId =
            state.activeProjectId === projectId ? remaining[0].id : state.activeProjectId;
          return { projects: remaining, activeProjectId: nextActiveId };
        }),

      setActiveRound: (roundId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
            p.rounds.some((r) => r.id === roundId) ? { ...p, activeRoundId: roundId } : p,
          ),
        })),

      addRoundToActiveProject: (round, setActive = true) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            rounds: [...p.rounds, round],
            activeRoundId: setActive ? round.id : p.activeRoundId,
          })),
          storageQuotaWarning: lastQuotaExceeded || state.storageQuotaWarning,
        })),

      updateActiveRoundBridge: (patch) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
            mapActiveRound(p, (r) => ({
              ...r,
              bridgeSnapshot: {
                ...r.bridgeSnapshot,
                ...patch,
              },
            })),
          ),
        })),

      updateActiveRoundMeta: (patch) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
            mapActiveRound(p, (r) => ({ ...r, ...patch })),
          ),
        })),

      deleteRound: (roundId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => {
            if (p.rounds.length <= 1) return p;
            const remaining = p.rounds.filter((r) => r.id !== roundId);
            const nextActive = p.activeRoundId === roundId ? remaining[0].id : p.activeRoundId;
            return { ...p, rounds: remaining, activeRoundId: nextActive };
          }),
        })),

      upsertLineItem: (rawItem) =>
        set((state) => {
          const item = normalizeLineItemStatus({
            ...rawItem,
            canonicalKey:
              rawItem.canonicalKey || buildCanonicalKey(rawItem.subsystem, rawItem.name, rawItem.spec),
          });
          return {
            projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
              mapActiveRound(p, (r) => {
                const exists = r.items.some((i) => i.id === item.id);
                let nextItems = exists
                  ? r.items.map((i) => (i.id === item.id ? item : i))
                  : [...r.items, item];

                // 若将打包子行状态修改为 cancelled，自动为同组 package_master 打上黄色预警标记
                if (item.pricingMode === 'package_member' && item.status === 'cancelled' && item.packageGroupId) {
                  nextItems = nextItems.map((x) =>
                    x.packageGroupId === item.packageGroupId && x.pricingMode === 'package_master'
                      ? { ...x, packageMemberCancelledWarning: true }
                      : x,
                  );
                }
                return { ...r, items: nextItems };
              }),
            ),
            storageQuotaWarning: lastQuotaExceeded || state.storageQuotaWarning,
          };
        }),

      deleteLineItem: (lineId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
            mapActiveRound(p, (r) => {
              const target = r.items.find((i) => i.id === lineId);
              let nextItems = r.items.filter((i) => i.id !== lineId);
              if (target?.pricingMode === 'package_member' && target.packageGroupId) {
                nextItems = nextItems.map((x) =>
                  x.packageGroupId === target.packageGroupId && x.pricingMode === 'package_master'
                    ? { ...x, packageMemberCancelledWarning: true }
                    : x,
                );
              }
              return { ...r, items: nextItems };
            }),
          ),
        })),

      cancelOrDeletePackageMaster: (masterId, strategy, deleteRow = false) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
            mapActiveRound(p, (r) => ({
              ...r,
              items: applyPackageMasterRemoval(r.items, masterId, strategy, deleteRow),
            })),
          ),
        })),

      unpackGroup: (packageGroupId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) =>
            mapActiveRound(p, (r) => ({
              ...r,
              items: unpackPackageGroup(r.items, packageGroupId),
            })),
          ),
        })),

      setActiveScenario: (scenarioId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            activeScenarioId: scenarioId,
          })),
        })),

      createScenario: (name, baseRoundId) => {
        const scenarioId = `scen-${Date.now()}`;
        const scenario: WhatIfScenario = {
          id: scenarioId,
          name: name.trim() || '新建降本方案',
          baseRoundId,
          actions: [],
          updatedAt: new Date().toISOString(),
        };
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            scenarios: [...p.scenarios, scenario],
            activeScenarioId: scenarioId,
          })),
        }));
        return scenarioId;
      },

      deleteScenario: (scenarioId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => {
            const remaining = p.scenarios.filter((s) => s.id !== scenarioId);
            return {
              ...p,
              scenarios: remaining,
              activeScenarioId:
                p.activeScenarioId === scenarioId ? remaining[0]?.id : p.activeScenarioId,
            };
          }),
        })),

      addWhatIfAction: (scenarioId, action) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            scenarios: p.scenarios.map((s) =>
              s.id === scenarioId
                ? { ...s, actions: [...s.actions, action], updatedAt: new Date().toISOString() }
                : s,
            ),
          })),
        })),

      updateWhatIfAction: (scenarioId, actionId, patch) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            scenarios: p.scenarios.map((s) =>
              s.id === scenarioId
                ? {
                    ...s,
                    actions: s.actions.map((a) => (a.id === actionId ? { ...a, ...patch } : a)),
                    updatedAt: new Date().toISOString(),
                  }
                : s,
            ),
          })),
        })),

      removeWhatIfAction: (scenarioId, actionId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            scenarios: p.scenarios.map((s) =>
              s.id === scenarioId
                ? {
                    ...s,
                    actions: s.actions.filter((a) => a.id !== actionId),
                    updatedAt: new Date().toISOString(),
                  }
                : s,
            ),
          })),
        })),

      toggleWhatIfAction: (scenarioId, actionId) =>
        set((state) => ({
          projects: mapActiveProject(state.projects, state.activeProjectId, (p) => ({
            ...p,
            scenarios: p.scenarios.map((s) =>
              s.id === scenarioId
                ? {
                    ...s,
                    actions: s.actions.map((a) =>
                      a.id === actionId ? { ...a, enabled: !a.enabled } : a,
                    ),
                    updatedAt: new Date().toISOString(),
                  }
                : s,
            ),
          })),
        })),

      exportWorkspaceSnapshot: () => {
        const s = get();
        return {
          schemaVersion: 1,
          payloadType: 'vpw-bom-workspace',
          projects: s.projects,
          activeProjectId: s.activeProjectId,
          taxDisplayMode: s.taxDisplayMode,
          pendingPricingPolicy: s.pendingPricingPolicy,
        };
      },

      importWorkspaceJson: (raw) => {
        const check = validateBomWorkspaceJson(raw);
        if (!check.valid || !check.workspace) {
          return { ok: false, error: check.error ?? '工作区备份校验失败' };
        }
        set({
          ...check.workspace,
          storageQuotaWarning: lastQuotaExceeded,
        });
        return { ok: true };
      },

      resetToSampleWorkspace: () => {
        set({
          ...createInitialWorkspace(),
          storageQuotaWarning: false,
        });
      },
    }),
    {
      name: BOM_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeBomStorage),
      partialize: (state): BomWorkspaceState => ({
        schemaVersion: 1,
        payloadType: 'vpw-bom-workspace',
        projects: state.projects,
        activeProjectId: state.activeProjectId,
        taxDisplayMode: state.taxDisplayMode,
        pendingPricingPolicy: state.pendingPricingPolicy,
      }),
      migrate: (persistedState: unknown) => {
        const checked = validateBomWorkspaceJson(persistedState);
        if (checked.valid && checked.workspace) {
          return checked.workspace;
        }
        return createInitialWorkspace();
      },
    },
  ),
);
