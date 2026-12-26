import {
  buildExportPathPlan,
  computeWorkingDimensions,
  formatProjectRootFolderName,
  generateIndexMarkdown,
  mediaNeedsBakedAnnotation,
  renderAnnotationsToCanvas,
  writeZipStoreStream,
  type DimensionAnnotation,
  type SurveyManifestV1,
  type SurveyPin,
  type ZipStoreEntryInput,
} from '../../utils/fieldSurvey';
import {
  createZipStageSink,
  readMediaBlob,
  readMediaSliceable,
  type StagedZipHandle,
} from './mediaVault';

/** 超过 200 MB 时提示 iOS WebKit Share Sheet 内存风险并提供轻包导出兜底 */
export const LARGE_PACKAGE_THRESHOLD_BYTES = 200 * 1024 * 1024;

/** 将原始底片与图钉/尺寸线烘焙为 <= 2560px 且严守 WebKit 面积上限的高清 JPEG */
export async function bakeAnnotatedPhotoBlob(
  origBlob: Blob,
  pins: SurveyPin[],
  dimensions: DimensionAnnotation[],
): Promise<Blob> {
  const url = URL.createObjectURL(origBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法解码图片用于带标图合成'));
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

    const out = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
    );
    if (!out) throw new Error('带标图 JPEG 编码失败');
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface BuildPackageOptions {
  /** 轻包模式：排除大视频原片（保留全部带标图、截图、长录音、索引与元数据） */
  lightPack?: boolean;
  onProgress?: (stage: string, pct: number) => void;
}

export interface BuiltSurveyPackage {
  handle: StagedZipHandle;
  lightPack: boolean;
  skippedVideoCount: number;
  updatedManifest: SurveyManifestV1;
}

/**
 * 第一步：异步烘焙带标图 + 生成 INDEX.md / survey_manifest.json + 流式 STORE 写入 OPFS ZIP。
 * 完成后由第二步按钮零延迟同步触发 navigator.share，避开 iOS 用户手势超时限制。
 */
export async function buildSurveyZipPackage(
  manifest: SurveyManifestV1,
  options: BuildPackageOptions = {},
): Promise<BuiltSurveyPackage> {
  const lightPack = Boolean(options.lightPack);
  const report = (stage: string, pct: number) => options.onProgress?.(stage, Math.min(100, Math.max(0, Math.round(pct))));

  report('规划导出目录与命名…', 5);
  const plan = buildExportPathPlan(manifest);
  const rootFolder = formatProjectRootFolderName(manifest);
  const nowMs = Date.now();

  // 收集每张底图关联的图钉
  const pinsByMediaId = new Map<string, SurveyPin[]>();
  for (const subject of manifest.subjects) {
    for (const view of subject.anchorViews) {
      if (view.pins.length > 0) {
        pinsByMediaId.set(view.mediaId, view.pins);
      }
    }
  }

  // 生成写入导出路径后的 manifest 快照（轻包跳过大视频时不写 exportedRelPath，避免 INDEX.md 出现死链）
  const updatedMedia: SurveyManifestV1['media'] = {};
  for (const [id, item] of Object.entries(manifest.media)) {
    if (lightPack && item.kind === 'video' && !item.excluded) {
      updatedMedia[id] = {
        ...item,
        exportedRelPath: undefined,
        originalBackupRelPath: undefined,
        omittedInLightPack: true,
      };
    } else {
      updatedMedia[id] = {
        ...item,
        exportedRelPath: plan.mediaExportedPaths[id],
        omittedInLightPack: undefined,
      };
    }
  }
  const updatedRecordings = manifest.recordings.map((r) => ({
    ...r,
    exportedRelPath: plan.recordingExportedPaths[r.id],
  }));
  const updatedManifest: SurveyManifestV1 = {
    ...manifest,
    exportedAtMs: nowMs,
    media: updatedMedia,
    recordings: updatedRecordings,
  };

  const entries: ZipStoreEntryInput[] = [];
  let skippedVideoCount = 0;

  const activeMediaIds = Object.keys(plan.mediaExportedPaths);
  const totalItems = Math.max(1, activeMediaIds.length + updatedRecordings.length);
  let processed = 0;

  for (const mediaId of activeMediaIds) {
    const item = updatedManifest.media[mediaId];
    if (!item || item.excluded) continue;

    if (lightPack && item.kind === 'video') {
      skippedVideoCount++;
      processed++;
      report(`轻包跳过大视频 (${processed}/${totalItems})`, 10 + (processed / totalItems) * 65);
      continue;
    }

    const relPath = plan.mediaExportedPaths[mediaId];
    const origBackupPath = plan.mediaOriginalBackupPaths[mediaId];
    const needsBake = mediaNeedsBakedAnnotation(mediaId, updatedManifest);

    if (needsBake) {
      report(`合成高清带标图 (${processed + 1}/${totalItems})…`, 10 + (processed / totalItems) * 65);
      const origBlob = await readMediaBlob(manifest.id, mediaId);
      if (origBlob) {
        const pins = pinsByMediaId.get(mediaId) ?? [];
        const bakedBlob = await bakeAnnotatedPhotoBlob(origBlob, pins, item.dimensions);
        const bakedBytes = new Uint8Array(await bakedBlob.arrayBuffer());
        entries.push({
          path: `${rootFolder}/${relPath}`,
          data: bakedBytes,
          mtimeMs: item.capturedAtMs,
        });
        const origSliceable = await readMediaSliceable(manifest.id, mediaId);
        if (origSliceable && origBackupPath) {
          entries.push({
            path: `${rootFolder}/${origBackupPath}`,
            data: origSliceable,
            mtimeMs: item.capturedAtMs,
          });
          updatedMedia[mediaId] = {
            ...updatedMedia[mediaId],
            originalBackupRelPath: origBackupPath,
          };
        }
      }
    } else {
      const sliceable = await readMediaSliceable(manifest.id, mediaId);
      if (sliceable) {
        entries.push({
          path: `${rootFolder}/${relPath}`,
          data: sliceable,
          mtimeMs: item.capturedAtMs,
        });
      }
    }

    processed++;
    report(`准备媒体 (${processed}/${totalItems})…`, 10 + (processed / totalItems) * 65);
  }

  for (const rec of updatedRecordings) {
    const recPath = plan.recordingExportedPaths[rec.id];
    const sliceable = await readMediaSliceable(manifest.id, rec.id);
    if (sliceable && recPath) {
      entries.push({
        path: `${rootFolder}/${recPath}`,
        data: sliceable,
        mtimeMs: rec.startedAtMs,
      });
    }
    processed++;
    report(`加入长录音 (${processed}/${totalItems})…`, 10 + (processed / totalItems) * 65);
  }

  report('生成 INDEX.md 与清单…', 80);
  const indexMd = generateIndexMarkdown(updatedManifest);
  entries.unshift(
    {
      path: `${rootFolder}/INDEX.md`,
      data: indexMd,
      mtimeMs: nowMs,
    },
    {
      path: `${rootFolder}/survey_manifest.json`,
      data: JSON.stringify(updatedManifest, null, 2),
      mtimeMs: nowMs,
    },
  );

  const zipFileName = `${rootFolder}${lightPack ? '_轻包' : ''}.vpwsurvey.zip`;
  report('流式封包 .vpwsurvey.zip（STORE 零重压缩）…', 88);
  const sink = await createZipStageSink(manifest.id, zipFileName);
  const totalBytes = await writeZipStoreStream(entries, sink.writeChunk);
  const handle = await sink.finalize(totalBytes);

  report('调研包已就绪，点击下方按钮分享', 100);
  return {
    handle,
    lightPack,
    skippedVideoCount,
    updatedManifest,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
