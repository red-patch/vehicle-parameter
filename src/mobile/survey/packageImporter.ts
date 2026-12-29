import {
  blobToSliceable,
  ensurePlayableBlobMime,
  extractZipEntryBlob,
  extractZipEntryText,
  FIELD_SURVEY_SCHEMA_VERSION,
  inferMimeFromPath,
  readZipDirectory,
  type SurveyManifestV1,
  type ZipCentralDirEntry,
} from '../../utils/fieldSurvey';
import { saveMediaBlob } from './mediaVault';
import { createId, markProjectCacheCleared, upsertSurveyManifest } from './surveyStore';

export interface ImportSurveyPackageResult {
  manifest: SurveyManifestV1;
  restoredMediaCount: number;
  restoredRecordingCount: number;
  missingMediaCount: number;
  renamedFromConflict: boolean;
}

function isValidSurveyManifest(raw: unknown): raw is SurveyManifestV1 {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<SurveyManifestV1>;
  return (
    obj.schemaVersion === FIELD_SURVEY_SCHEMA_VERSION &&
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    typeof obj.title === 'string' &&
    Boolean(obj.media && typeof obj.media === 'object') &&
    Array.isArray(obj.subjects) &&
    Array.isArray(obj.recordings)
  );
}

/**
 * 从导出的 `.vpwsurvey.zip` 调研包完整恢复项目到当前浏览器沙箱（Safari → 主屏幕、跨域名迁移或换机恢复）。
 * - 优先还原 `originalBackupRelPath` 原片，避免二次导出重复叠加烘焙图钉；
 * - 若当前本机已存在同 ID 项目，自动分配新 ID 并补「（导入恢复）」后缀，绝不静默覆盖既有数据。
 */
export async function importSurveyZipPackage(
  file: File,
  existingProjects: SurveyManifestV1[],
  onProgress?: (stage: string, pct: number) => void,
): Promise<ImportSurveyPackageResult> {
  const report = (stage: string, pct: number) =>
    onProgress?.(stage, Math.min(100, Math.max(0, Math.round(pct))));

  report('正在读取调研包目录…', 5);
  const entries = await readZipDirectory(blobToSliceable(file));
  const manifestEntry = entries.find(
    (e) => e.path === 'survey_manifest.json' || e.path.endsWith('/survey_manifest.json'),
  );
  if (!manifestEntry) {
    throw new Error('压缩包内未找到 survey_manifest.json，请确认这是 VPW 导出的调研包');
  }

  const rootPrefix = manifestEntry.path.slice(
    0,
    manifestEntry.path.length - 'survey_manifest.json'.length,
  );

  report('正在解析调研元数据…', 12);
  const manifestText = await extractZipEntryText(file, manifestEntry);
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText);
  } catch {
    throw new Error('survey_manifest.json 格式损坏，无法解析');
  }
  if (!isValidSurveyManifest(parsed)) {
    throw new Error('调研包版本不兼容或元数据字段缺失');
  }

  const hasConflict = existingProjects.some((p) => p.id === parsed.id);
  const targetId = hasConflict ? createId('srv') : parsed.id;
  const targetTitle = hasConflict ? `${parsed.title}（导入恢复）` : parsed.title;

  const entryByRelPath = new Map<string, ZipCentralDirEntry>();
  const entryByLowerRelPath = new Map<string, ZipCentralDirEntry>();
  for (const e of entries) {
    const rel = rootPrefix && e.path.startsWith(rootPrefix) ? e.path.slice(rootPrefix.length) : e.path;
    entryByRelPath.set(rel, e);
    entryByLowerRelPath.set(rel.toLowerCase(), e);
  }

  const findEntry = (relPath: string | undefined): ZipCentralDirEntry | undefined => {
    if (!relPath) return undefined;
    const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    return entryByRelPath.get(clean) ?? entryByLowerRelPath.get(clean.toLowerCase());
  };

  const mediaItems = Object.values(parsed.media).filter((m) => !m.excluded);
  const recordings = parsed.recordings;
  const totalCount = Math.max(1, mediaItems.length + recordings.length);
  let doneCount = 0;
  let restoredMediaCount = 0;
  let restoredRecordingCount = 0;
  let missingMediaCount = 0;

  for (const item of mediaItems) {
    // 优先还原无损原片，确保图钉和尺寸线仍可二次编辑
    const entry = findEntry(item.originalBackupRelPath) ?? findEntry(item.exportedRelPath);
    if (entry) {
      const hintPath = entry.path || item.originalRelPath;
      const guessedMime = inferMimeFromPath(hintPath);
      const rawBlob = await extractZipEntryBlob(file, entry, guessedMime);
      const kindHint = item.kind === 'photo' ? 'image' : item.kind;
      const playableBlob = rawBlob.type
        ? rawBlob
        : await ensurePlayableBlobMime(rawBlob, { hintPath, kindHint });
      await saveMediaBlob(targetId, item.id, playableBlob);
      restoredMediaCount++;
    } else {
      missingMediaCount++;
    }
    doneCount++;
    report(
      `正在恢复素材 (${doneCount}/${totalCount})…`,
      15 + (doneCount / totalCount) * 78,
    );
  }

  for (const rec of recordings) {
    const entry = findEntry(rec.exportedRelPath);
    if (entry) {
      const hintPath = entry.path || rec.originalRelPath;
      const guessedMime = inferMimeFromPath(hintPath);
      const rawBlob = await extractZipEntryBlob(file, entry, guessedMime);
      const playableBlob = rawBlob.type
        ? rawBlob
        : await ensurePlayableBlobMime(rawBlob, { hintPath, kindHint: 'audio' });
      await saveMediaBlob(targetId, rec.id, playableBlob);
      restoredRecordingCount++;
    } else {
      missingMediaCount++;
    }
    doneCount++;
    report(
      `正在恢复录音 (${doneCount}/${totalCount})…`,
      15 + (doneCount / totalCount) * 78,
    );
  }

  const restoredManifest: SurveyManifestV1 = {
    ...parsed,
    id: targetId,
    title: targetTitle,
    updatedAtMs: Date.now(),
  };

  report('正在写入本机索引…', 96);
  const saveRes = upsertSurveyManifest(restoredManifest);
  if (!saveRes.ok && saveRes.error) {
    // 即使 localStorage 超配额，IndexedDB 兜底也已触发写入，不阻断恢复结果返回
  }
  markProjectCacheCleared(targetId, false);
  report('恢复完成', 100);

  return {
    manifest: restoredManifest,
    restoredMediaCount,
    restoredRecordingCount,
    missingMediaCount,
    renamedFromConflict: hasConflict,
  };
}
