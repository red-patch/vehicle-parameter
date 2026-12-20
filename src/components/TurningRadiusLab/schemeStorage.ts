import { createPresetVehicle } from '../../utils/turningGeometry';
import {
  COMPETITOR_COLORS,
  PRIMARY_COLOR,
  type EnvelopeMode,
  type TurningScenario,
  type TurningSlotConfig,
} from './types';

export const TURNING_SCHEMES_STORAGE_KEY = 'vpw_turning_radius_schemes_v1';
export const MAX_TURNING_SCHEMES = 50;

export interface TurningSchemeSnapshot {
  schemaVersion: 1;
  id: string;
  name: string;
  updatedAt: string;
  scenario: TurningScenario;
  roadWidthM: number;
  filletRadiusM: number;
  envelopeMode: EnvelopeMode;
  primaryVehicle: TurningSlotConfig;
  competitors: TurningSlotConfig[];
}

export type SaveSchemeResult =
  | { ok: true; schemes: TurningSchemeSnapshot[]; overwritten: boolean }
  | { ok: false; code: 'LIMIT_REACHED' | 'QUOTA_EXCEEDED' | 'INVALID_NAME'; message: string };

/** 安全补全单车槽位快照，避免历史字段缺失导致崩溃 */
export function normalizeTurningSlot(
  raw: Partial<TurningSlotConfig> | undefined,
  role: 'primary' | 'competitor',
  fallbackColor: string,
): TurningSlotConfig {
  const baseInput = createPresetVehicle(raw?.input?.presetId ?? 'unmanned_campus');
  return {
    id: raw?.id || (role === 'primary' ? 'primary' : `comp-${Date.now()}`),
    role,
    color: raw?.color || fallbackColor,
    visible: raw?.visible ?? true,
    input: {
      ...baseInput,
      ...(raw?.input ?? {}),
    },
    fieldSources: { ...(raw?.fieldSources ?? {}) },
    nominalTurningRadiusM: raw?.nominalTurningRadiusM ?? null,
    nominalRadiusType: raw?.nominalRadiusType ?? 'wheel_outer',
    nominalSteerWarning: raw?.nominalSteerWarning ?? null,
    missingRequired: Array.isArray(raw?.missingRequired) ? [...raw.missingRequired] : [],
    sourceAssetKey: raw?.sourceAssetKey,
  };
}

/** 安全读取 localStorage 中的全部方案（校验 schemaVersion 并补全缺省字段） */
export function loadTurningSchemes(storage: Storage = window.localStorage): TurningSchemeSnapshot[] {
  try {
    const raw = storage.getItem(TURNING_SCHEMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object' && item.schemaVersion === 1 && item.name)
      .map((item) => ({
        schemaVersion: 1 as const,
        id: String(item.id || `scheme-${Date.now()}`),
        name: String(item.name),
        updatedAt: String(item.updatedAt || new Date().toISOString()),
        scenario: (['icr', 'u_turn_180', 'l_turn_90', 'gb1589'].includes(item.scenario)
          ? item.scenario
          : 'icr') as TurningScenario,
        roadWidthM: typeof item.roadWidthM === 'number' && Number.isFinite(item.roadWidthM) ? item.roadWidthM : 7.5,
        filletRadiusM:
          typeof item.filletRadiusM === 'number' && Number.isFinite(item.filletRadiusM) ? item.filletRadiusM : 0,
        envelopeMode: item.envelopeMode === 'regulation' ? 'regulation' : 'safety',
        primaryVehicle: normalizeTurningSlot(item.primaryVehicle, 'primary', PRIMARY_COLOR),
        competitors: Array.isArray(item.competitors)
          ? item.competitors
              .slice(0, 3)
              .map((c: Partial<TurningSlotConfig>, idx: number) =>
                normalizeTurningSlot(c, 'competitor', COMPETITOR_COLORS[idx % COMPETITOR_COLORS.length]),
              )
          : [],
      }));
  } catch {
    return [];
  }
}

/**
 * 保存方案快照至 localStorage：
 * - 上限 50 套，超限时明确阻断（不静默淘汰）
 * - 同名覆盖由调用方先确认，此处通过 overwriteExisting 控制
 * - 捕获 QuotaExceededError 并友好提示
 */
export function saveTurningScheme(
  payload: Omit<TurningSchemeSnapshot, 'schemaVersion' | 'id' | 'updatedAt'>,
  options: { overwriteExisting?: boolean; storage?: Storage } = {},
): SaveSchemeResult {
  const storage = options.storage ?? window.localStorage;
  const trimmedName = payload.name.trim();
  if (!trimmedName) {
    return { ok: false, code: 'INVALID_NAME', message: '方案名称不能为空' };
  }

  const existing = loadTurningSchemes(storage);
  const dupIdx = existing.findIndex((s) => s.name === trimmedName);

  if (dupIdx === -1 && existing.length >= MAX_TURNING_SCHEMES) {
    return {
      ok: false,
      code: 'LIMIT_REACHED',
      message: `方案存档已达上限（${MAX_TURNING_SCHEMES} 套），请先删除旧方案后再保存`,
    };
  }

  const nowIso = new Date().toISOString();
  const nextItem: TurningSchemeSnapshot = {
    schemaVersion: 1,
    id: dupIdx >= 0 && options.overwriteExisting ? existing[dupIdx].id : `turn-${Date.now()}`,
    name: trimmedName,
    updatedAt: nowIso,
    scenario: payload.scenario,
    roadWidthM: payload.roadWidthM,
    filletRadiusM: payload.filletRadiusM,
    envelopeMode: payload.envelopeMode,
    primaryVehicle: normalizeTurningSlot(payload.primaryVehicle, 'primary', PRIMARY_COLOR),
    competitors: payload.competitors
      .slice(0, 3)
      .map((c, idx) => normalizeTurningSlot(c, 'competitor', COMPETITOR_COLORS[idx % COMPETITOR_COLORS.length])),
  };

  const nextList =
    dupIdx >= 0 && options.overwriteExisting
      ? existing.map((item, i) => (i === dupIdx ? nextItem : item))
      : [nextItem, ...existing];

  try {
    storage.setItem(TURNING_SCHEMES_STORAGE_KEY, JSON.stringify(nextList));
    return { ok: true, schemes: nextList, overwritten: dupIdx >= 0 && Boolean(options.overwriteExisting) };
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    return {
      ok: false,
      code: 'QUOTA_EXCEEDED',
      message: isQuota
        ? '浏览器本地存储空间不足（QuotaExceededError），请先清理部分旧方案后再试'
        : '保存方案失败，请检查浏览器存储权限',
    };
  }
}

export function deleteTurningScheme(
  id: string,
  storage: Storage = window.localStorage,
): TurningSchemeSnapshot[] {
  const next = loadTurningSchemes(storage).filter((s) => s.id !== id);
  try {
    storage.setItem(TURNING_SCHEMES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors on delete
  }
  return next;
}
