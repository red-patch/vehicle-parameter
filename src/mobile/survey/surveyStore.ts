import {
  FIELD_SURVEY_SCHEMA_VERSION,
  formatYYYYMMDD,
  type SurveyManifestV1,
} from '../../utils/fieldSurvey';

const SURVEY_MANIFESTS_KEY = 'vpw_field_survey_manifests_v1';
const SURVEY_CACHE_CLEARED_KEY = 'vpw_field_survey_cache_cleared_v1';

export function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function loadSurveyManifests(): SurveyManifestV1[] {
  try {
    const raw = localStorage.getItem(SURVEY_MANIFESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return (parsed as SurveyManifestV1[])
      .filter((m) => m && m.schemaVersion === FIELD_SURVEY_SCHEMA_VERSION && typeof m.id === 'string')
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

export function saveSurveyManifests(manifests: SurveyManifestV1[]): void {
  try {
    localStorage.setItem(SURVEY_MANIFESTS_KEY, JSON.stringify(manifests));
  } catch {
    // 忽略配额异常
  }
}

export function upsertSurveyManifest(manifest: SurveyManifestV1): SurveyManifestV1[] {
  const list = loadSurveyManifests();
  const nextItem: SurveyManifestV1 = { ...manifest, updatedAtMs: Date.now() };
  const idx = list.findIndex((m) => m.id === manifest.id);
  const next = idx >= 0 ? list.map((m, i) => (i === idx ? nextItem : m)) : [nextItem, ...list];
  const sorted = next.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  saveSurveyManifests(sorted);
  return sorted;
}

export function removeSurveyManifest(projectId: string): SurveyManifestV1[] {
  const next = loadSurveyManifests().filter((m) => m.id !== projectId);
  saveSurveyManifests(next);
  return next;
}

export function createEmptySurveyProject(title?: string, locationLabel?: string): SurveyManifestV1 {
  const now = Date.now();
  return {
    schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
    id: createId('srv'),
    title: (title ?? '').trim() || `现场调研 ${formatYYYYMMDD(now)}`,
    surveyDate: formatYYYYMMDD(now),
    locationLabel: locationLabel?.trim() || undefined,
    createdAtMs: now,
    updatedAtMs: now,
    subjects: [],
    inboxMediaIds: [],
    recordings: [],
    media: {},
  };
}

export function loadCacheClearedProjectIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SURVEY_CACHE_CLEARED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function markProjectCacheCleared(projectId: string, cleared: boolean): Set<string> {
  const next = loadCacheClearedProjectIds();
  if (cleared) next.add(projectId);
  else next.delete(projectId);
  try {
    localStorage.setItem(SURVEY_CACHE_CLEARED_KEY, JSON.stringify([...next]));
  } catch {
    // ignore
  }
  return next;
}
