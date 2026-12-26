import { useCallback, useEffect, useState } from 'react';
import type { SurveyManifestV1 } from '../../utils/fieldSurvey';
import {
  buildSurveyZipPackage,
  formatBytesCompact,
  type BuiltSurveyPackage,
} from './exportPackager';
import { estimateProjectMediaBytes } from './mediaVault';
import { upsertSurveyManifest } from './surveyStore';

interface UseSurveyExportOptions {
  activeProject: SurveyManifestV1 | null;
  enabled: boolean;
  onManifestsUpdated: (list: SurveyManifestV1[]) => void;
  onNotify: (msg: string) => void;
}

export function useSurveyExport({
  activeProject,
  enabled,
  onManifestsUpdated,
  onNotify,
}: UseSurveyExportOptions) {
  const [estimatedBytes, setEstimatedBytes] = useState(0);
  const [lightPack, setLightPack] = useState(false);
  const [buildProgress, setBuildProgress] = useState<{ stage: string; pct: number } | null>(null);
  const [stagedPkg, setStagedPkg] = useState<BuiltSurveyPackage | null>(null);

  useEffect(() => {
    if (!activeProject || !enabled) return;
    let alive = true;
    const keys = [
      ...Object.values(activeProject.media)
        .filter((m) => !m.excluded && !(lightPack && m.kind === 'video'))
        .map((m) => m.id),
      ...activeProject.recordings.map((r) => r.id),
    ];
    void estimateProjectMediaBytes(activeProject.id, keys).then((bytes) => {
      if (alive) setEstimatedBytes(bytes);
    });
    return () => {
      alive = false;
    };
  }, [activeProject, enabled, lightPack]);

  const clearStagedPkg = useCallback(() => setStagedPkg(null), []);

  const toggleLightPack = useCallback((next: boolean) => {
    setLightPack(next);
    setStagedPkg(null);
  }, []);

  const buildPackage = useCallback(async () => {
    if (!activeProject) return;
    setBuildProgress({ stage: '正在初始化打包…', pct: 2 });
    setStagedPkg(null);
    try {
      const built = await buildSurveyZipPackage(activeProject, {
        lightPack,
        onProgress: (stage, pct) => setBuildProgress({ stage, pct }),
      });
      const res = upsertSurveyManifest(built.updatedManifest);
      onManifestsUpdated(res.list);
      setStagedPkg(built);
      onNotify(`调研包已生成（${formatBytesCompact(built.handle.sizeBytes)}），请点击分享按钮`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包失败');
    } finally {
      setBuildProgress(null);
    }
  }, [activeProject, lightPack, onManifestsUpdated, onNotify]);

  const shareStagedPackage = useCallback(async () => {
    if (!stagedPkg) return;
    try {
      const file = await stagedPkg.handle.getFile();
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({ files: [file], title: stagedPkg.handle.fileName });
        onNotify('已调起系统分享面板');
        return;
      }
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      onNotify('已开始下载调研包');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      onNotify(err instanceof Error ? err.message : '分享失败，请重试');
    }
  }, [stagedPkg, onNotify]);

  return {
    estimatedBytes,
    lightPack,
    buildProgress,
    stagedPkg,
    clearStagedPkg,
    toggleLightPack,
    buildPackage,
    shareStagedPackage,
  };
}
