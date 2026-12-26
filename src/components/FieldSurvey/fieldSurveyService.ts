import {
  buildExportPathPlan,
  computeWorkingDimensions,
  FIELD_SURVEY_SCHEMA_VERSION,
  generateIndexMarkdown,
  mediaNeedsBakedAnnotation,
  renderAnnotationsToCanvas,
  type SurveyManifestV1,
  type SurveyPin,
} from '../../utils/fieldSurvey';

export interface FieldSurveySummary {
  dirName: string;
  absPath: string;
  id: string;
  title: string;
  surveyDate?: string | null;
  locationLabel?: string | null;
  createdAtMs: number;
  updatedAtMs: number;
  exportedAtMs?: number | null;
  subjectCount: number;
  mediaCount: number;
  photoCount: number;
  videoCount: number;
  recordingCount: number;
  riskCount: number;
  pendingScaleCount: number;
  uncalibratedRecordingCount: number;
  reportFiles: string[];
  hasReport: boolean;
}

export interface SurveyInboxCandidate {
  fileName: string;
  absPath: string;
  sizeBytes: number;
  modifiedAtMs: number;
}

const INBOX_PREF_KEY = 'vpw_field_survey_inbox_path_v1';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function loadSurveyInboxPath(): string {
  try {
    return localStorage.getItem(INBOX_PREF_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveSurveyInboxPath(path: string): void {
  try {
    const trimmed = path.trim();
    if (trimmed) localStorage.setItem(INBOX_PREF_KEY, trimmed);
    else localStorage.removeItem(INBOX_PREF_KEY);
  } catch {
    // 忽略浏览器存储异常
  }
}

function guessMimeType(relPath: string): string {
  const lower = relPath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return 'image/jpeg';
}

function joinFsPath(base: string, rel: string): string {
  const cleanBase = base.replace(/[\\/]+$/, '');
  const cleanRel = rel.replace(/^[\\/]+/, '');
  return `${cleanBase}/${cleanRel}`;
}

// ==================== dev:mock 演示数据兜底（无 Tauri 时可完整预览交互） ====================

const DEMO_DIR = '/mock/field-surveys/2026-12-25_示例冷库月台调研';

function createMockManifest(): SurveyManifestV1 {
  const t0 = Date.parse('2026-12-25T14:05:00+08:00');
  return {
    schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
    id: 'mock_srv_1',
    title: '示例冷库月台调研',
    surveyDate: '2026-12-25',
    locationLabel: '演示物流园（dev:mock）',
    createdAtMs: t0,
    updatedAtMs: t0 + 180_000,
    exportedAtMs: t0 + 300_000,
    subjects: [
      {
        id: 'mock_sub_1',
        order: 1,
        name: '1号泊位',
        conditionTag: '满载',
        anchorViews: [
          {
            id: 'mock_view_1',
            title: '正面全景',
            mediaId: 'mock_m1',
            pins: [
              {
                id: 'mock_pin_1',
                number: 1,
                xNorm: 0.42,
                yNorm: 0.62,
                title: '防撞胶块',
                note: '边缘已有轻微磨损',
                tags: ['risk'],
                mediaIds: ['mock_m2'],
              },
            ],
          },
        ],
        looseMediaIds: [],
      },
    ],
    inboxMediaIds: [],
    recordings: [],
    media: {
      mock_m1: {
        id: 'mock_m1',
        kind: 'photo',
        contentFingerprint: 'mock_fp_1',
        originalRelPath: 'IMG_001.JPG',
        exportedRelPath: '01_1号泊位_满载/001_140512_全景.jpg',
        capturedAtMs: t0 + 12_000,
        capturedTimeSource: 'exif',
        role: 'overview',
        caption: '正面全景示例图',
        tags: [],
        dimensions: [],
        orderIndex: 0,
      },
      mock_m2: {
        id: 'mock_m2',
        kind: 'photo',
        contentFingerprint: 'mock_fp_2',
        originalRelPath: 'IMG_002.JPG',
        exportedRelPath: '01_1号泊位_满载/002_140538_#1_特写_待看尺读数_风险.jpg',
        capturedAtMs: t0 + 38_000,
        capturedTimeSource: 'exif',
        subjectId: 'mock_sub_1',
        pinId: 'mock_pin_1',
        role: 'closeup',
        caption: '防撞胶块厚度特写',
        tags: ['risk'],
        dimensions: [
          {
            id: 'mock_d1',
            p1: { xNorm: 0.25, yNorm: 0.55 },
            p2: { xNorm: 0.72, yNorm: 0.55 },
            label: '防撞块突出厚度',
            value: null,
            unit: 'mm',
            confidence: 'pending_scale_read',
            createdAtMs: t0 + 40_000,
          },
        ],
        orderIndex: 1,
      },
    },
  };
}

let mockManifestCache: SurveyManifestV1 = createMockManifest();

function makeMockDemoImageBlob(label: string): Promise<Blob> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--surface-3').trim() || 'Canvas';
      const fg = getComputedStyle(document.documentElement).getPropertyValue('--text-2').trim() || 'CanvasText';
      const border = getComputedStyle(document.documentElement).getPropertyValue('--border-strong').trim() || 'GrayText';
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = border;
      ctx.lineWidth = 4;
      ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
      ctx.fillStyle = fg;
      ctx.font = '600 30px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, canvas.width / 2, canvas.height / 2);
    }
    canvas.toBlob((b) => resolve(b ?? new Blob()), 'image/jpeg', 0.85);
  });
}

// ==================== 公共 API ====================

export async function scanFieldSurveys(libraryPath: string): Promise<FieldSurveySummary[]> {
  if (!isTauriRuntime()) {
    const mediaList = Object.values(mockManifestCache.media).filter((m) => !m.excluded);
    return [
      {
        dirName: '2026-12-25_示例冷库月台调研',
        absPath: DEMO_DIR,
        id: mockManifestCache.id,
        title: mockManifestCache.title,
        surveyDate: mockManifestCache.surveyDate,
        locationLabel: mockManifestCache.locationLabel,
        createdAtMs: mockManifestCache.createdAtMs,
        updatedAtMs: mockManifestCache.updatedAtMs,
        exportedAtMs: mockManifestCache.exportedAtMs,
        subjectCount: mockManifestCache.subjects.length,
        mediaCount: mediaList.length,
        photoCount: mediaList.filter((m) => m.kind === 'photo').length,
        videoCount: mediaList.filter((m) => m.kind === 'video').length,
        recordingCount: mockManifestCache.recordings.length,
        riskCount: mediaList.filter((m) => m.tags.includes('risk')).length,
        pendingScaleCount: mediaList.reduce(
          (sum, m) => sum + m.dimensions.filter((d) => d.confidence === 'pending_scale_read').length,
          0,
        ),
        uncalibratedRecordingCount: mockManifestCache.recordings.filter((r) => r.needsCalibration).length,
        reportFiles: [],
        hasReport: false,
      },
    ];
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<FieldSurveySummary[]>('scan_field_surveys', { libraryPath });
}

export async function importFieldSurveyZip(
  libraryPath: string,
  zipPath: string,
): Promise<FieldSurveySummary> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<FieldSurveySummary>('import_field_survey_zip', { libraryPath, zipPath });
}

export async function scanSurveyInbox(inboxPath: string): Promise<SurveyInboxCandidate[]> {
  if (!isTauriRuntime() || !inboxPath.trim()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<SurveyInboxCandidate[]>('scan_survey_inbox', { inboxPath });
}

export async function deleteFieldSurvey(libraryPath: string, dirName: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('delete_field_survey', { libraryPath, dirName });
}

export async function pickSurveyZipFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    directory: false,
    title: '选择现场调研包 (.vpwsurvey.zip)',
    filters: [{ name: 'VPW 调研包', extensions: ['zip'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickSurveyInboxDir(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    directory: true,
    title: '选择调研包收件箱目录（如 iCloud Drive 文件夹）',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function openFsPath(absPath: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const { openPath } = await import('@tauri-apps/plugin-opener');
  await openPath(absPath);
}

export async function readSurveyManifest(absDirPath: string): Promise<SurveyManifestV1> {
  if (!isTauriRuntime()) return structuredClone(mockManifestCache);
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  const raw = await readTextFile(joinFsPath(absDirPath, 'survey_manifest.json'));
  return JSON.parse(raw) as SurveyManifestV1;
}

export async function readSurveyReportText(absDirPath: string, relPath: string): Promise<string> {
  if (!isTauriRuntime()) {
    return '# 示例报告\n\n当前处于 dev:mock 预览模式。';
  }
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  return readTextFile(joinFsPath(absDirPath, relPath));
}

export async function readSurveyMediaBlob(
  absDirPath: string,
  relPath: string,
): Promise<Blob> {
  if (!isTauriRuntime()) {
    return makeMockDemoImageBlob(relPath.split('/').pop() ?? '示例图片');
  }
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const bytes = await readFile(joinFsPath(absDirPath, relPath));
  return new Blob([bytes], { type: guessMimeType(relPath) });
}

async function bakeCanvasJpeg(
  origBlob: Blob,
  pins: SurveyPin[],
  dimensions: SurveyManifestV1['media'][string]['dimensions'],
): Promise<Uint8Array> {
  const url = URL.createObjectURL(origBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法解码原始底片'));
      el.src = url;
    });
    const { width, height } = computeWorkingDimensions(
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 上下文不可用');
    ctx.drawImage(img, 0, 0, width, height);
    renderAnnotationsToCanvas(ctx, width, height, { pins, dimensions });
    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
    );
    if (!outBlob) throw new Error('带标图编码失败');
    return new Uint8Array(await outBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 保存桌面端微调结果：
 * - 对 dirtyPhotoIds 中的照片从 _originals/ 底片无损重烘焙成品带标图写回主目录；
 * - 首次加标时先备份原片至 _originals/ 并写入 originalBackupRelPath；
 * - 原子重写 INDEX.md 与 survey_manifest.json。
 */
export async function saveEditedSurveyProject(
  absDirPath: string,
  manifest: SurveyManifestV1,
  dirtyPhotoIds: readonly string[],
): Promise<SurveyManifestV1> {
  const nextManifest: SurveyManifestV1 = {
    ...structuredClone(manifest),
    updatedAtMs: Date.now(),
  };

  if (!isTauriRuntime()) {
    mockManifestCache = nextManifest;
    return nextManifest;
  }

  const fs = await import('@tauri-apps/plugin-fs');
  const plan = buildExportPathPlan(nextManifest);

  const pinsByMediaId = new Map<string, SurveyPin[]>();
  for (const subject of nextManifest.subjects) {
    for (const view of subject.anchorViews) {
      if (view.pins.length > 0) {
        pinsByMediaId.set(view.mediaId, view.pins);
      }
    }
  }

  const uniqueDirty = [...new Set(dirtyPhotoIds)];
  for (const mediaId of uniqueDirty) {
    const item = nextManifest.media[mediaId];
    if (!item || item.kind !== 'photo' || item.excluded) continue;

    const targetRel = item.exportedRelPath || plan.mediaExportedPaths[mediaId];
    if (!targetRel) continue;
    const targetAbs = joinFsPath(absDirPath, targetRel);
    const needsBake = mediaNeedsBakedAnnotation(mediaId, nextManifest);
    const backupRel = item.originalBackupRelPath || plan.mediaOriginalBackupPaths[mediaId];
    const backupAbs = backupRel ? joinFsPath(absDirPath, backupRel) : null;

    let srcBytes: Uint8Array | null = null;
    if (backupAbs && (await fs.exists(backupAbs))) {
      srcBytes = await fs.readFile(backupAbs);
    } else if (await fs.exists(targetAbs)) {
      srcBytes = await fs.readFile(targetAbs);
      if (needsBake && backupAbs && backupRel) {
        await fs.mkdir(joinFsPath(absDirPath, '_originals'), { recursive: true });
        await fs.writeFile(backupAbs, srcBytes);
        item.originalBackupRelPath = backupRel;
      }
    }

    if (!srcBytes) continue;
    if (needsBake) {
      const baked = await bakeCanvasJpeg(
        new Blob([new Uint8Array(srcBytes)], { type: guessMimeType(backupRel || targetRel) }),
        pinsByMediaId.get(mediaId) ?? [],
        item.dimensions,
      );
      await fs.writeFile(targetAbs, baked);
    } else if (backupAbs && (await fs.exists(backupAbs))) {
      await fs.writeFile(targetAbs, srcBytes);
    }
  }

  const indexMd = generateIndexMarkdown(nextManifest);
  await fs.writeTextFile(joinFsPath(absDirPath, 'INDEX.md'), indexMd);
  await fs.writeTextFile(
    joinFsPath(absDirPath, 'survey_manifest.json'),
    JSON.stringify(nextManifest, null, 2),
  );
  return nextManifest;
}

export async function rewriteSurveyIndexOnly(
  absDirPath: string,
  manifest: SurveyManifestV1,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const { writeTextFile } = await import('@tauri-apps/plugin-fs');
  await writeTextFile(joinFsPath(absDirPath, 'INDEX.md'), generateIndexMarkdown(manifest));
}

export function formatSurveyBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
