// ============================================================================
// VPW Phase 2「结构工艺」团队标准件优选白名单 Store（Zustand persist）
// - 存储键：vpw:process:whitelist:v1（schemaVersion: 1, payloadType: 'vpw-process-whitelist'）
// - QuotaExceededError 防护 + JSON 备份导入严格校验
// ============================================================================

import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type {
  StandardPartWhitelistItem,
  WhitelistWorkspaceState,
} from './types';

export const WHITELIST_STORAGE_KEY = 'vpw:process:whitelist:v1';

let lastWhitelistQuotaExceeded = false;

const safeWhitelistStorage: StateStorage = {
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
      lastWhitelistQuotaExceeded = false;
    } catch (err) {
      const isQuota =
        err instanceof DOMException &&
        (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      if (isQuota) lastWhitelistQuotaExceeded = true;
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

export function createSeedWhitelistItems(): StandardPartWhitelistItem[] {
  const now = '2026-12-13';
  return [
    {
      id: 'wl-bolt-m8-109',
      category: 'bolt',
      name: '内六角圆柱头高强螺栓',
      standardNo: 'DIN 912 / ISO 4762',
      sizeSpec: 'M8 × 25',
      materialGrade: '10.9 级合金钢',
      surfaceFinish: '达克罗（银灰 ≥720h 盐雾）',
      torqueNm: '25 ± 2 N·m',
      typicalUse: '车顶主雷达底座、底盘域控主承重支架',
      remark: '高振底盘必配 Nord-Lock 楔形垫圈并做防松划线',
      updatedAt: now,
    },
    {
      id: 'wl-bolt-m6-88',
      category: 'bolt',
      name: '六角法兰面光面螺栓',
      standardNo: 'DIN 6921',
      sizeSpec: 'M6 × 20',
      materialGrade: '8.8 级碳钢',
      surfaceFinish: '锌镍合金（黑色钝化）',
      torqueNm: '9.5 ± 1 N·m',
      typicalUse: '车身补盲支架、铝件/喷漆件固定（非锯齿防啃伤）',
      remark: '配 Loctite 243 中强度螺纹胶',
      updatedAt: now,
    },
    {
      id: 'wl-washer-nordlock',
      category: 'washer',
      name: '楔形防松垫圈',
      standardNo: 'DIN 25201 / Nord-Lock NL8',
      sizeSpec: 'M8（成对预装）',
      materialGrade: '254 SMO / 碳钢达克罗',
      surfaceFinish: 'Delta Protekt 涂覆',
      torqueNm: '随对应螺栓等级',
      typicalUse: '底盘高振悬架、激光雷达塔架关键防松位',
      remark: '替代已禁用的 DIN 127 普通开口弹垫',
      updatedAt: now,
    },
    {
      id: 'wl-nut-allmetal',
      category: 'nut',
      name: '全金属六角锁紧螺母',
      standardNo: 'DIN 980V',
      sizeSpec: 'M8',
      materialGrade: '10 级碳钢',
      surfaceFinish: '达克罗',
      torqueNm: '25 ± 2 N·m',
      typicalUse: '高温或高振底盘锁紧位（替代尼龙锁母）',
      updatedAt: now,
    },
    {
      id: 'wl-insert-brass',
      category: 'insert',
      name: '热熔斜纹滚花铜螺母',
      standardNo: '企标 / PEM IUT',
      sizeSpec: 'M4 × 6 × OD6.3',
      materialGrade: 'H59 环保黄铜',
      surfaceFinish: '本色',
      torqueNm: '1.8 ± 0.2 N·m',
      typicalUse: 'ASA / PC+ABS 塑料外壳与内部支架连接',
      remark: 'Boss 柱外径须 ≥ 2.2 × 嵌件外径',
      updatedAt: now,
    },
    {
      id: 'wl-vent-eptfe',
      category: 'vent_valve',
      name: 'ePTFE 防水透气阀',
      standardNo: 'IP67 / IP68 / IP6K9K',
      sizeSpec: 'M12 × 1.5（螺纹旋入）',
      materialGrade: 'PA66+GF / 疏油 ePTFE 膜',
      surfaceFinish: '黑色耐候',
      torqueNm: '1.2 ± 0.2 N·m',
      typicalUse: '底盘域控、高压配电盒侧面高位防负压进水',
      remark: '安装口外侧须带挡水檐，避免高压水枪直冲膜面',
      updatedAt: now,
    },
    {
      id: 'wl-gland-m20',
      category: 'cable_gland',
      name: 'IP68 电缆防水接头（带抗拉爪）',
      standardNo: 'EN 62444 / M20×1.5',
      sizeSpec: '适用线径 Ø6–12 mm',
      materialGrade: 'PA66 阻燃 V0 + EPDM 密封圈',
      surfaceFinish: '黑色抗 UV',
      torqueNm: '3.5 ± 0.5 N·m',
      typicalUse: '车顶雷达舱与底盘控制盒单根屏蔽线束过孔',
      remark: '单孔仅穿单根圆缆，入口前预留 U 型滴水弯',
      updatedAt: now,
    },
    {
      id: 'wl-forbid-din127',
      category: 'washer',
      name: '普通开口弹簧垫圈（高振禁用警示）',
      standardNo: 'DIN 127 / GB 93',
      sizeSpec: '全规格',
      materialGrade: '65Mn / 304',
      surfaceFinish: '发黑 / 本色',
      typicalUse: '严禁用于底盘高振与关键感知支架（依 DIN 25201）',
      forbidden: true,
      remark: '请改用 Nord-Lock 楔形垫圈或 Loctite 243',
      updatedAt: now,
    },
  ];
}

export function validateWhitelistJson(raw: unknown): {
  valid: boolean;
  workspace?: WhitelistWorkspaceState;
  error?: string;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'JSON 备份格式无效（根对象缺失）。' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.payloadType !== 'vpw-process-whitelist') {
    return {
      valid: false,
      error: `备份类型不匹配：期望 vpw-process-whitelist，实际为 ${String(obj.payloadType ?? '未知')}。`,
    };
  }
  if (typeof obj.schemaVersion !== 'number' || obj.schemaVersion > 1 || obj.schemaVersion < 1) {
    return {
      valid: false,
      error: `不支持的备份版本号（schemaVersion=${String(obj.schemaVersion)}），当前仅支持 v1。`,
    };
  }
  if (!Array.isArray(obj.items)) {
    return { valid: false, error: '备份缺少 items 数组字段。' };
  }

  const validItems: StandardPartWhitelistItem[] = [];
  for (const row of obj.items) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.name !== 'string' || typeof r.standardNo !== 'string') {
      continue;
    }
    validItems.push({
      id: r.id,
      category: (typeof r.category === 'string' ? r.category : 'bolt') as StandardPartWhitelistItem['category'],
      name: r.name,
      standardNo: r.standardNo,
      sizeSpec: typeof r.sizeSpec === 'string' ? r.sizeSpec : '',
      materialGrade: typeof r.materialGrade === 'string' ? r.materialGrade : '',
      surfaceFinish: typeof r.surfaceFinish === 'string' ? r.surfaceFinish : '',
      torqueNm: typeof r.torqueNm === 'string' ? r.torqueNm : undefined,
      typicalUse: typeof r.typicalUse === 'string' ? r.typicalUse : '',
      forbidden: Boolean(r.forbidden),
      remark: typeof r.remark === 'string' ? r.remark : undefined,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : new Date().toISOString().slice(0, 10),
    });
  }

  return {
    valid: true,
    workspace: {
      schemaVersion: 1,
      payloadType: 'vpw-process-whitelist',
      items: validItems,
    },
  };
}

export interface WhitelistStore extends WhitelistWorkspaceState {
  storageQuotaWarning: boolean;
  clearStorageQuotaWarning: () => void;
  upsertItem: (item: StandardPartWhitelistItem) => void;
  deleteItem: (id: string) => void;
  exportSnapshot: () => WhitelistWorkspaceState;
  importJson: (raw: unknown) => { ok: boolean; error?: string };
  resetToSeed: () => void;
}

function createInitialWhitelistState(): WhitelistWorkspaceState {
  return {
    schemaVersion: 1,
    payloadType: 'vpw-process-whitelist',
    items: createSeedWhitelistItems(),
  };
}

export const useWhitelistStore = create<WhitelistStore>()(
  persist(
    (set, get) => ({
      ...createInitialWhitelistState(),
      storageQuotaWarning: false,
      clearStorageQuotaWarning: () => set({ storageQuotaWarning: false }),

      upsertItem: (item) =>
        set((state) => {
          const exists = state.items.some((x) => x.id === item.id);
          const nextItems = exists
            ? state.items.map((x) => (x.id === item.id ? item : x))
            : [item, ...state.items];
          return {
            items: nextItems,
            storageQuotaWarning: lastWhitelistQuotaExceeded || state.storageQuotaWarning,
          };
        }),

      deleteItem: (id) =>
        set((state) => ({
          items: state.items.filter((x) => x.id !== id),
        })),

      exportSnapshot: () => ({
        schemaVersion: 1,
        payloadType: 'vpw-process-whitelist',
        items: get().items,
      }),

      importJson: (raw) => {
        const res = validateWhitelistJson(raw);
        if (!res.valid || !res.workspace) {
          return { ok: false, error: res.error ?? '白名单 JSON 校验失败' };
        }
        set({
          ...res.workspace,
          storageQuotaWarning: lastWhitelistQuotaExceeded,
        });
        return { ok: true };
      },

      resetToSeed: () => set({ ...createInitialWhitelistState(), storageQuotaWarning: false }),
    }),
    {
      name: WHITELIST_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeWhitelistStorage),
      partialize: (state): WhitelistWorkspaceState => ({
        schemaVersion: 1,
        payloadType: 'vpw-process-whitelist',
        items: state.items,
      }),
      migrate: (persistedState: unknown) => {
        const check = validateWhitelistJson(persistedState);
        return check.valid && check.workspace ? check.workspace : createInitialWhitelistState();
      },
    },
  ),
);
